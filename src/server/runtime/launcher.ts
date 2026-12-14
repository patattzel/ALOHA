import net from "node:net";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { runAcpSession, type AcpRunResult } from "../agents/acp-adapter.js";

export interface RuntimeServiceSpec {
  id: "openresty-preview" | "openresty-live";
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

export interface RuntimeOneShotSpec {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  stdin?: string;
  timeoutMs?: number;
}

export interface RuntimeAcpSpec {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  prompt: string;
  timeoutMs?: number;
}

export interface RuntimeOneShotResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface RuntimeBackend {
  readonly kind: "native-isolated" | "local-direct";
  ping(): Promise<boolean>;
  startService(spec: RuntimeServiceSpec): Promise<{ pid: number }>;
  stopService(id: RuntimeServiceSpec["id"]): Promise<void>;
  signalService(id: RuntimeServiceSpec["id"], signal: "HUP" | "TERM" | "QUIT"): Promise<void>;
  getServiceStatus(id: RuntimeServiceSpec["id"]): Promise<{ running: boolean; pid: number | null }>;
  runShortTask(
    spec: RuntimeOneShotSpec,
    onOutput?: (chunk: string) => void
  ): Promise<RuntimeOneShotResult>;
  runAcpTask(spec: RuntimeAcpSpec): Promise<AcpRunResult>;
  shutdown(): Promise<void>;
}

interface LauncherRpcResponse {
  ok: boolean;
  pong?: boolean;
  pid?: number | null;
  running?: boolean;
  exitCode?: number;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
  assistantText?: string;
  rawLog?: string;
  error?: string;
}

export class SocketLauncherBackend implements RuntimeBackend {
  readonly kind = "native-isolated" as const;

  constructor(private readonly socketPath: string) {}

  private request(payload: Record<string, unknown>, timeoutMs = 180_000): Promise<LauncherRpcResponse> {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ path: this.socketPath });
      let buffer = "";
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new Error(`Launcher RPC timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      sock.on("connect", () => {
        sock.write(JSON.stringify(payload) + "\n");
      });
      sock.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        const nl = buffer.indexOf("\n");
        if (nl !== -1) {
          clearTimeout(timer);
          const line = buffer.slice(0, nl);
          sock.end();
          try {
            const parsed = JSON.parse(line) as LauncherRpcResponse;
            if (!parsed.ok) {
              reject(new Error(parsed.error || "Launcher RPC error"));
            } else {
              resolve(parsed);
            }
          } catch (err) {
            reject(err);
          }
        }
      });
      sock.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.request({ op: "ping" }, 3000);
      return res.pong === true;
    } catch {
      return false;
    }
  }

  async startService(spec: RuntimeServiceSpec): Promise<{ pid: number }> {
    const res = await this.request({ op: "start_service", spec }, 15_000);
    return { pid: res.pid ?? 0 };
  }

  async stopService(id: RuntimeServiceSpec["id"]): Promise<void> {
    await this.request({ op: "stop_service", id }, 10_000);
  }

  async signalService(id: RuntimeServiceSpec["id"], signal: "HUP" | "TERM" | "QUIT"): Promise<void> {
    await this.request({ op: "signal_service", id, signal }, 10_000);
  }

  async getServiceStatus(id: RuntimeServiceSpec["id"]): Promise<{ running: boolean; pid: number | null }> {
    const res = await this.request({ op: "status", id }, 5_000);
    return { running: Boolean(res.running), pid: res.pid ?? null };
  }

  async runShortTask(
    spec: RuntimeOneShotSpec,
    onOutput?: (chunk: string) => void
  ): Promise<RuntimeOneShotResult> {
    const res = await this.request({ op: "run_task", spec }, (spec.timeoutMs ?? 120_000) + 10_000);
    const out = res.stdout ?? "";
    const err = res.stderr ?? "";
    if (onOutput) {
      if (out) onOutput(out);
      if (err) onOutput(err);
    }
    return {
      exitCode: res.exitCode ?? 1,
      stdout: out,
      stderr: err,
      timedOut: Boolean(res.timedOut)
    };
  }

  async runAcpTask(spec: RuntimeAcpSpec): Promise<AcpRunResult> {
    const res = await this.request({ op: "run_acp", spec }, (spec.timeoutMs ?? 120_000) + 10_000);
    return {
      exitCode: res.exitCode ?? 1,
      assistantText: res.assistantText ?? "",
      rawLog: res.rawLog ?? ""
    };
  }

  async shutdown(): Promise<void> {
    await this.stopService("openresty-preview").catch(() => undefined);
    await this.stopService("openresty-live").catch(() => undefined);
  }
}

export class LocalDirectRuntimeBackend implements RuntimeBackend {
  readonly kind = "local-direct" as const;
  private readonly services = new Map<string, ChildProcessWithoutNullStreams>();

  async ping(): Promise<boolean> {
    return true;
  }

  async startService(spec: RuntimeServiceSpec): Promise<{ pid: number }> {
    await this.stopService(spec.id);
    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: { ...process.env, ...spec.env },
      stdio: ["pipe", "pipe", "pipe"]
    });
    child.stdout.on("data", () => undefined);
    child.stderr.on("data", () => undefined);
    return await new Promise<{ pid: number }>((resolve, reject) => {
      let settled = false;
      child.on("error", (err) => {
        if (this.services.get(spec.id) === child) {
          this.services.delete(spec.id);
        }
        if (!settled) {
          settled = true;
          reject(new Error(`Failed to spawn ${spec.id} (${spec.command}): ${err.message}`));
        }
      });
      child.once("spawn", () => {
        if (!child.pid) {
          if (!settled) {
            settled = true;
            reject(new Error(`Failed to spawn ${spec.id} (${spec.command})`));
          }
          return;
        }
        this.services.set(spec.id, child);
        child.once("exit", () => {
          if (this.services.get(spec.id) === child) {
            this.services.delete(spec.id);
          }
        });
        if (!settled) {
          settled = true;
          resolve({ pid: child.pid });
        }
      });
    });
  }

  async stopService(id: RuntimeServiceSpec["id"]): Promise<void> {
    const existing = this.services.get(id);
    if (!existing) return;
    this.services.delete(id);
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        existing.kill("SIGKILL");
        resolve();
      }, 3000);
      existing.once("exit", () => {
        clearTimeout(timeout);
        resolve();
      });
      existing.kill("SIGTERM");
    });
  }

  async signalService(id: RuntimeServiceSpec["id"], signal: "HUP" | "TERM" | "QUIT"): Promise<void> {
    const existing = this.services.get(id);
    if (!existing || existing.killed) return;
    existing.kill(`SIG${signal}`);
  }

  async getServiceStatus(id: RuntimeServiceSpec["id"]): Promise<{ running: boolean; pid: number | null }> {
    const existing = this.services.get(id);
    return {
      running: Boolean(existing && existing.exitCode === null && !existing.killed),
      pid: existing?.pid ?? null
    };
  }

  async runShortTask(
    spec: RuntimeOneShotSpec,
    onOutput?: (chunk: string) => void
  ): Promise<RuntimeOneShotResult> {
    return new Promise((resolve) => {
      const timeoutMs = spec.timeoutMs ?? 120_000;
      const child = spawn(spec.command, spec.args, {
        cwd: spec.cwd,
        env: {
          PATH: spec.env.PATH || "/usr/local/node-24/bin:/usr/local/bin:/usr/bin:/bin",
          HOME: spec.env.HOME || spec.cwd,
          TMPDIR: "/tmp",
          ...spec.env
        },
        stdio: ["pipe", "pipe", "pipe"]
      });

      let stdout = "";
      let stderr = "";
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);

      child.stdout.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        stdout += text;
        onOutput?.(text);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        stderr += text;
        onOutput?.(text);
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({ exitCode: 127, stdout, stderr: `${stderr}\n${err.message}`, timedOut });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ exitCode: code ?? 1, stdout, stderr, timedOut });
      });

      if (spec.stdin !== undefined) {
        child.stdin.write(spec.stdin);
      }
      child.stdin.end();
    });
  }

  async runAcpTask(spec: RuntimeAcpSpec): Promise<AcpRunResult> {
    return await runAcpSession({
      command: spec.command,
      args: spec.args,
      cwd: spec.cwd,
      env: spec.env,
      prompt: spec.prompt,
      timeoutMs: spec.timeoutMs
    });
  }

  async shutdown(): Promise<void> {
    await Promise.all([this.stopService("openresty-preview"), this.stopService("openresty-live")]);
  }
}
