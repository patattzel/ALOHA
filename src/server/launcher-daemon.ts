import net from "node:net";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { chmodSync, chownSync, mkdirSync, rmSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { runAcpSession } from "./agents/acp-adapter.js";
import type { RuntimeAcpSpec, RuntimeOneShotSpec, RuntimeServiceSpec } from "./runtime/launcher.js";

export interface LauncherDaemonOptions {
  socketPath: string;
  appUid: number;
  appGid: number;
  cloudronGid: number;
  useSetpriv: boolean;
  allowedAppRoot: string;
  toolsRoot: string;
}

const SAFE_EXACT_COMMANDS = new Set([
  "openresty",
  "/usr/local/openresty/bin/openresty",
  "/usr/bin/openresty",
  "opencode",
  "/usr/local/bin/opencode",
  "/usr/local/node-24/bin/opencode",
  "claude",
  "codex",
  "gemini",
  "lapis",
  "/usr/local/bin/lapis"
]);

const ALLOWED_APP_ENV_VARS = new Set([
  "ALOHA_DB_PATH",
  "ALOHA_BRIDGE_SOCKET",
  "ALOHA_BRIDGE_TOKEN",
  "ALOHA_CRON_TOKEN",
  "ALOHA_SESSION_SECRET",
  "ALOHA_SAFE_MODE",
  "ALOHA_SITE_NAME",
  "ALOHA_UPLOADS_DIR",
  "ALOHA_LIVE_ORIGIN",
  "CLOUDRON_POSTGRESQL_URL",
  "LAPIS_ENVIRONMENT",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_API_KEY",
  "GEMINI_API_BASE",
  "GOOGLE_GEMINI_BASE_URL",
  "GEMINI_API_KEY",
  "OLLAMA_HOST",
  "LANG",
  "LC_ALL",
  "TERM",
  "NO_COLOR",
  "CI"
]);

function isAllowedCommand(cmd: string, toolsRoot: string): boolean {
  if (!cmd || cmd.includes("\0") || cmd.includes("..")) return false;
  if (SAFE_EXACT_COMMANDS.has(cmd)) return true;
  const toolsBinPrefix = `${resolve(toolsRoot)}/bin/`;
  if (cmd.startsWith(toolsBinPrefix)) {
    const rest = cmd.slice(toolsBinPrefix.length);
    return rest.length > 0 && !rest.includes("/");
  }
  return false;
}

function isAllowedCwd(cwd: string, allowedAppRoot: string): boolean {
  if (!cwd) return false;
  const root = resolve(allowedAppRoot);
  const abs = resolve(cwd);
  if (abs === root) return true;
  const rel = relative(root, abs);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function lookupId(cmd: "id" | "getent", args: string[], fallback: number): number {
  try {
    const out = execFileSync(cmd, args, { encoding: "utf8" }).trim();
    if (cmd === "getent") {
      const parts = out.split(":");
      const n = Number.parseInt(parts[2] ?? "", 10);
      return Number.isFinite(n) && n > 0 ? n : fallback;
    }
    const n = Number.parseInt(out, 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  } catch {
    return fallback;
  }
}

export class LauncherDaemon {
  private server: net.Server | null = null;
  private readonly services = new Map<string, ChildProcessWithoutNullStreams>();

  constructor(readonly options: LauncherDaemonOptions) {}

  private assertValidSandboxIds(): void {
    if (this.options.useSetpriv && (this.options.appUid <= 0 || this.options.appGid <= 0)) {
      throw new Error(
        `Refusing to execute app sandbox with invalid UID/GID (${this.options.appUid}:${this.options.appGid})`
      );
    }
  }

  private buildSpawnCommand(command: string, args: string[]): { bin: string; fullArgs: string[] } {
    this.assertValidSandboxIds();
    if (!this.options.useSetpriv) {
      return { bin: command, fullArgs: args };
    }
    return {
      bin: "setpriv",
      fullArgs: [
        `--reuid=${this.options.appUid}`,
        `--regid=${this.options.appGid}`,
        "--clear-groups",
        "--no-new-privs",
        "--",
        command,
        ...args
      ]
    };
  }

  private sanitizeAppEnv(env: Record<string, string>): NodeJS.ProcessEnv {
    const allowed: Record<string, string> = {};
    for (const [k, v] of Object.entries(env)) {
      if (typeof v === "string" && ALLOWED_APP_ENV_VARS.has(k)) {
        allowed[k] = v;
      }
    }
    allowed.HOME = this.options.allowedAppRoot;
    allowed.TMPDIR = "/tmp";
    allowed.PATH = `${resolve(this.options.toolsRoot)}/bin:/usr/local/node-24/bin:/usr/local/openresty/bin:/usr/local/bin:/usr/bin:/bin`;
    return allowed;
  }

  private async stopService(id: string): Promise<void> {
    const child = this.services.get(id);
    if (!child) return;
    this.services.delete(id);
    await new Promise<void>((resolvePromise) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolvePromise();
      }, 3000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolvePromise();
      });
      child.kill("SIGTERM");
    });
  }

  private async startService(spec: RuntimeServiceSpec): Promise<{ pid: number }> {
    if (!isAllowedCommand(spec.command, this.options.toolsRoot) || !spec.command.includes("openresty")) {
      throw new Error(`Service command not permitted in app sandbox: ${spec.command}`);
    }
    if (!isAllowedCwd(spec.cwd, this.options.allowedAppRoot)) {
      throw new Error(`Service cwd outside allowedAppRoot: ${spec.cwd}`);
    }
    if (
      spec.args.length !== 4 ||
      spec.args[0] !== "-p" ||
      spec.args[2] !== "-c" ||
      spec.args[1].includes("..") ||
      spec.args[3].includes("..")
    ) {
      throw new Error("Invalid OpenResty service args");
    }
    await this.stopService(spec.id);
    const { bin, fullArgs } = this.buildSpawnCommand(spec.command, spec.args);
    const child = spawn(bin, fullArgs, {
      cwd: spec.cwd,
      env: this.sanitizeAppEnv(spec.env),
      stdio: ["pipe", "pipe", "pipe"]
    });
    child.stdout.on("data", () => undefined);
    child.stderr.on("data", () => undefined);
    return await new Promise<{ pid: number }>((resolvePromise, rejectPromise) => {
      let settled = false;
      child.on("error", (err) => {
        if (this.services.get(spec.id) === child) {
          this.services.delete(spec.id);
        }
        if (!settled) {
          settled = true;
          rejectPromise(new Error(`Failed to start ${spec.id} (${spec.command}): ${err.message}`));
        }
      });
      child.once("spawn", () => {
        if (!child.pid) {
          if (!settled) {
            settled = true;
            rejectPromise(new Error(`Failed to start ${spec.id} (${spec.command})`));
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
          resolvePromise({ pid: child.pid });
        }
      });
    });
  }

  private async runTask(spec: RuntimeOneShotSpec): Promise<{
    exitCode: number;
    stdout: string;
    stderr: string;
    timedOut: boolean;
  }> {
    if (!isAllowedCommand(spec.command, this.options.toolsRoot)) {
      throw new Error(`Command not permitted in app sandbox: ${spec.command}`);
    }
    if (!isAllowedCwd(spec.cwd, this.options.allowedAppRoot)) {
      throw new Error(`Task cwd outside allowedAppRoot: ${spec.cwd}`);
    }
    const { bin, fullArgs } = this.buildSpawnCommand(spec.command, spec.args);
    return new Promise((resolvePromise) => {
      const timeoutMs = Math.min(300_000, Math.max(1000, spec.timeoutMs ?? 120_000));
      const child = spawn(bin, fullArgs, {
        cwd: spec.cwd,
        env: this.sanitizeAppEnv(spec.env),
        stdio: ["pipe", "pipe", "pipe"]
      });
      let stdout = "";
      let stderr = "";
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);

      child.stdout.on("data", (d: Buffer) => {
        if (stdout.length < 1_000_000) stdout += d.toString("utf8");
      });
      child.stderr.on("data", (d: Buffer) => {
        if (stderr.length < 250_000) stderr += d.toString("utf8");
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        resolvePromise({ exitCode: 127, stdout, stderr: `${stderr}\n${err.message}`, timedOut });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolvePromise({ exitCode: code ?? 1, stdout, stderr, timedOut });
      });

      if (spec.stdin !== undefined) {
        child.stdin.write(spec.stdin);
      }
      child.stdin.end();
    });
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<Record<string, unknown>> {
    const op = msg.op;
    if (op === "ping") {
      return { ok: true, pong: true };
    }
    if (op === "start_service") {
      const res = await this.startService(msg.spec as RuntimeServiceSpec);
      return { ok: true, ...res };
    }
    if (op === "stop_service") {
      await this.stopService(String(msg.id ?? ""));
      return { ok: true };
    }
    if (op === "signal_service") {
      const id = String(msg.id ?? "");
      const signal = String(msg.signal ?? "HUP");
      const child = this.services.get(id);
      if (child && !child.killed && (signal === "HUP" || signal === "TERM" || signal === "QUIT")) {
        child.kill(`SIG${signal}`);
      }
      return { ok: true };
    }
    if (op === "status") {
      const id = String(msg.id ?? "");
      const child = this.services.get(id);
      return {
        ok: true,
        running: Boolean(child && child.exitCode === null && !child.killed),
        pid: child?.pid ?? null
      };
    }
    if (op === "run_task") {
      const res = await this.runTask(msg.spec as RuntimeOneShotSpec);
      return { ok: true, ...res };
    }
    if (op === "run_acp") {
      const spec = msg.spec as RuntimeAcpSpec;
      if (!isAllowedCommand(spec.command, this.options.toolsRoot)) {
        throw new Error(`ACP command not permitted in app sandbox: ${spec.command}`);
      }
      if (!isAllowedCwd(spec.cwd, this.options.allowedAppRoot)) {
        throw new Error(`ACP cwd outside allowedAppRoot: ${spec.cwd}`);
      }
      const { bin, fullArgs } = this.buildSpawnCommand(spec.command, spec.args);
      const sanitizedEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(this.sanitizeAppEnv(spec.env))) {
        if (typeof v === "string") sanitizedEnv[k] = v;
      }
      const res = await runAcpSession({
        command: bin,
        args: fullArgs,
        cwd: spec.cwd,
        env: sanitizedEnv,
        prompt: spec.prompt,
        timeoutMs: spec.timeoutMs
      });
      return { ok: true, ...res };
    }
    return { ok: false, error: "Unsupported launcher operation" };
  }

  async listen(): Promise<void> {
    this.assertValidSandboxIds();
    mkdirSync(dirname(this.options.socketPath), { recursive: true, mode: 0o755 });
    rmSync(this.options.socketPath, { force: true });

    const server = net.createServer((socket) => {
      let buffer = "";
      socket.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        if (buffer.length > 2_000_000) {
          socket.end(JSON.stringify({ ok: false, error: "Payload too large" }) + "\n");
          return;
        }
        const nl = buffer.indexOf("\n");
        if (nl === -1) return;
        const line = buffer.slice(0, nl);
        buffer = "";
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(line) as Record<string, unknown>;
        } catch {
          socket.end(JSON.stringify({ ok: false, error: "Invalid JSON" }) + "\n");
          return;
        }
        void this.handleMessage(parsed)
          .then((res) => socket.end(JSON.stringify(res) + "\n"))
          .catch((err) => {
            socket.end(
              JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }) + "\n"
            );
          });
      });
    });

    await new Promise<void>((resolvePromise, rejectPromise) => {
      server.once("error", rejectPromise);
      server.listen(this.options.socketPath, () => resolvePromise());
    });

    if (this.options.useSetpriv) {
      chownSync(this.options.socketPath, 0, this.options.cloudronGid);
      chmodSync(this.options.socketPath, 0o660);
    } else {
      chmodSync(this.options.socketPath, 0o600);
    }
    this.server = server;
  }

  async close(): Promise<void> {
    if (this.server) {
      await new Promise<void>((resolvePromise) => this.server?.close(() => resolvePromise()));
      this.server = null;
    }
    await Promise.all([...this.services.keys()].map((id) => this.stopService(id)));
    rmSync(this.options.socketPath, { force: true });
  }
}

export function createDefaultLauncherOptions(env: NodeJS.ProcessEnv = process.env): LauncherDaemonOptions {
  const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
  const runDir = env.ALOHA_RUN_DIR || "/run/aloha";
  const dataDir = env.ALOHA_DATA_DIR || "/app/data";
  return {
    socketPath: env.ALOHA_LAUNCHER_SOCKET || `${runDir}/launcher.sock`,
    appUid: Number.parseInt(env.ALOHA_APP_UID || "", 10) || lookupId("id", ["-u", "aloha-app"], 2000),
    appGid: Number.parseInt(env.ALOHA_APP_GID || "", 10) || lookupId("id", ["-g", "aloha-app"], 2000),
    cloudronGid: Number.parseInt(env.ALOHA_CLOUDRON_GID || "", 10) || lookupId("id", ["-g", "cloudron"], 1000),
    useSetpriv: isRoot && env.ALOHA_DISABLE_SETPRIV !== "1",
    allowedAppRoot: `${dataDir}/app`,
    toolsRoot: `${dataDir}/tools`
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const opts = createDefaultLauncherOptions();
  const daemon = new LauncherDaemon(opts);
  await daemon.listen();
  console.log(`[aloha-launcher] Listening on ${opts.socketPath} (setpriv=${opts.useSetpriv}, appUid=${opts.appUid})`);

  const shutdown = async () => {
    await daemon.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
}
