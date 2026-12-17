// These CLIs can authenticate on a headless server and report the active login method.
export const AI_ACCOUNTS = {
  codex: { label: "ChatGPT via Codex", provider: "openai", preset: "codex-login" },
  "claude-code": { label: "Claude via Claude Code", provider: "anthropic", preset: "claude-login" },
  antigravity: { label: "Google via Antigravity", provider: "gemini", preset: "agy-login" }
} as const;

export type AiAccount = keyof typeof AI_ACCOUNTS;

export function isAiAccount(id: unknown): id is AiAccount {
  return typeof id === "string" && Object.hasOwn(AI_ACCOUNTS, id);
}
