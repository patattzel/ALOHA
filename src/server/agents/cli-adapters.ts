import { existsSync, mkdirSync } from "node:fs";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import type { AgentAdapterId, CliToolStatus } from "../../shared/types.js";

const execFileAsync = promisify(execFile);

export interface CliToolDefinition {
  id: Exclude<AgentAdapterId, "acp" | "direct-llm" | "custom">;
  name: string;
  binaryName: string;
  npmPackage: string;
  supportsSubscriptionLogin: boolean;
}

export const CLI_DEFINITIONS: CliToolDefinition[] = [
  {
    id: "opencode",
    name: "OpenCode",
    binaryName: "opencode",
    npmPackage: "opencode-ai",
    supportsSubscriptionLogin: true
  },
  {
    id: "claude-code",
    name: "Claude Code",
    binaryName: "claude",
    npmPackage: "@anthropic-ai/claude-code",
    supportsSubscriptionLogin: true
  },
  {
    id: "codex",
    name: "OpenAI Codex CLI",
    binaryName: "codex",
    npmPackage: "@openai/codex",
    supportsSubscriptionLogin: true
  },
  {
    id: "gemini",
    name: "Google Gemini CLI",
    binaryName: "gemini",
    npmPackage: "@google/gemini-cli",
    supportsSubscriptionLogin: true
  }
];

function checkBinaryOnSystem(binary: string): string | null {
  const dirs = (process.env.PATH || "/usr/local/bin:/usr/bin:/bin").split(":");
  for (const dir of dirs) {
    if (!dir) continue;
    const candidate = join(dir, binary);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function resolveCliBinary(
  id: Exclude<AgentAdapterId, "acp" | "direct-llm" | "custom">,
  toolsDir: string
): { path: string | null; source: CliToolStatus["source"] } {
  const def = CLI_DEFINITIONS.find((d) => d.id === id);
  if (!def) return { path: null, source: "missing" };

  const localCandidate = join(toolsDir, "bin", def.binaryName);
  if (existsSync(localCandidate)) {
    return { path: localCandidate, source: "studio-tools" };
  }

  const sysCandidate = checkBinaryOnSystem(def.binaryName);
  if (sysCandidate) {
    return { path: sysCandidate, source: "system" };
  }

  return { path: null, source: "missing" };
}

export function listCliToolStatuses(toolsDir: string): CliToolStatus[] {
  return CLI_DEFINITIONS.map((def) => {
    const resolved = resolveCliBinary(def.id, toolsDir);
    return {
      id: def.id,
      name: def.name,
      installed: resolved.path !== null,
      path: resolved.path,
      source: resolved.source,
      supportsSubscriptionLogin: def.supportsSubscriptionLogin
    };
  });
}

export async function installCliTool(
  id: Exclude<AgentAdapterId, "acp" | "direct-llm" | "custom">,
  toolsDir: string
): Promise<CliToolStatus> {
  const def = CLI_DEFINITIONS.find((d) => d.id === id);
  if (!def) {
    throw new Error(`Unknown CLI tool: ${id}`);
  }
  mkdirSync(toolsDir, { recursive: true, mode: 0o755 });
  await execFileAsync(
    "npm",
    ["install", "--ignore-scripts", "--prefix", toolsDir, "--no-audit", "--no-fund", def.npmPackage],
    {
      timeout: 180_000,
      env: {
        PATH: process.env.PATH || "/usr/local/node-24/bin:/usr/local/bin:/usr/bin:/bin",
        HOME: "/tmp",
        TMPDIR: "/tmp",
        NPM_CONFIG_CACHE: "/tmp/.npm"
      }
    }
  );
  // npm --prefix <dir> installs bins under <dir>/node_modules/.bin/ and when global under <dir>/bin/
  const nmBin = join(toolsDir, "node_modules", ".bin", def.binaryName);
  const binDir = join(toolsDir, "bin");
  mkdirSync(binDir, { recursive: true, mode: 0o755 });
  const targetBin = join(binDir, def.binaryName);
  if (existsSync(nmBin) && !existsSync(targetBin)) {
    const { symlinkSync } = await import("node:fs");
    symlinkSync(nmBin, targetBin);
  }
  const resolved = resolveCliBinary(id, toolsDir);
  return {
    id: def.id,
    name: def.name,
    installed: resolved.path !== null,
    path: resolved.path,
    source: resolved.source,
    supportsSubscriptionLogin: def.supportsSubscriptionLogin
  };
}

export function buildCliInvocation(opts: {
  adapter: AgentAdapterId;
  binaryPath: string;
  prompt: string;
  model: string;
  provider: string;
  customCommand?: string;
}): { command: string; args: string[] } {
  switch (opts.adapter) {
    case "opencode": {
      const modelArg = opts.model.includes("/") ? opts.model : `${opts.provider}/${opts.model}`;
      return {
        command: opts.binaryPath,
        args: ["run", "--format", "json", "-m", modelArg, opts.prompt]
      };
    }
    case "claude-code":
      return {
        command: opts.binaryPath,
        args: ["-p", "--output-format", "stream-json", "--verbose", "--model", opts.model, opts.prompt]
      };
    case "codex":
      return {
        command: opts.binaryPath,
        args: ["exec", "--json", "--sandbox", "workspace-write", "--model", opts.model, opts.prompt]
      };
    case "gemini":
      return {
        command: opts.binaryPath,
        args: ["-p", opts.prompt, "--output-format", "stream-json", "--model", opts.model]
      };
    case "custom": {
      if (!opts.customCommand?.trim()) {
        throw new Error("Custom CLI adapter requires a customCommand template");
      }
      const tokens = opts.customCommand
        .trim()
        .split(/\s+/)
        .map((t) =>
          t
            .replace(/\{prompt\}/g, opts.prompt)
            .replace(/\{model\}/g, opts.model)
            .replace(/\{provider\}/g, opts.provider)
        );
      if (!opts.customCommand.includes("{prompt}")) {
        tokens.push(opts.prompt);
      }
      return { command: tokens[0], args: tokens.slice(1) };
    }
    default:
      throw new Error(`Adapter ${opts.adapter} does not use headless CLI invocation`);
  }
}

export function parseNdjsonAgentLine(line: string): {
  cardTitle?: string;
  cardDetail?: string;
  assistantText?: string;
  costUsd?: number;
} {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return {};
  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    if (typeof obj.total_cost_usd === "number") {
      return { costUsd: obj.total_cost_usd, assistantText: typeof obj.result === "string" ? obj.result : undefined };
    }
    if (obj.type === "tool_use" || obj.type === "tool_call") {
      const name = String(obj.name ?? obj.tool ?? "tool");
      return { cardTitle: `Used tool: ${name}` };
    }
    if (obj.type === "assistant" && obj.message && typeof obj.message === "object") {
      const msg = obj.message as { content?: Array<{ type?: string; text?: string; name?: string }> };
      const textParts = (msg.content ?? []).filter((c) => c.type === "text" && c.text).map((c) => c.text!);
      const toolParts = (msg.content ?? []).filter((c) => c.type === "tool_use" && c.name).map((c) => c.name!);
      if (toolParts.length > 0) {
        return { cardTitle: `Updated workspace (${toolParts.join(", ")})` };
      }
      if (textParts.length > 0) {
        return { assistantText: textParts.join("\n") };
      }
    }
    if (typeof obj.text === "string" && obj.text.trim()) {
      return { assistantText: obj.text };
    }
  } catch {
    // ignore non-json line
  }
  return {};
}
