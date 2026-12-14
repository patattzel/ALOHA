# Changelog

## [0.2.1] - 2026-12-14

- **Full Interactive `xterm.js` TUI Terminal:** Upgraded the Kernbox CLI Terminal modal from a plain `<pre>` buffer to a real `@xterm/xterm` + `@xterm/addon-fit` VT100/256-color terminal with direct keyboard input (`↑`/`↓`/`←`/`→`, `Enter`, `Space`, `Tab`, `Esc`, `Ctrl+C`), automatic PTY resize, and a quick-key navigation bar so full-screen CLI TUIs (`agy`, `claude`, `codex`, `gemini`, `opencode`) work seamlessly.
- **Accurate OAuth URL Detection:** Tightened `extractOAuthUrl` so Terms of Service and Privacy Policy links (such as `https://antigravity.google/terms`) are no longer falsely flagged as sign-in URLs.

## [0.2.0] - 2026-12-14

- **Google Antigravity CLI (`agy`) First-Class Support (Stage 1):** 1-click installation via official `install.sh --dir`, guided headless OAuth sign-in (`agy login --no-browser` URL + code dialog), live status check (`agy login --status`), and native `agy acp` agent execution using your Antigravity account.
- **Kernbox Interactive CLI Web-Terminal (Stage 2):** Built-in PTY terminal modal over authenticated Studio WebSocket with presets for `agy login`, `agy`, `claude`, `codex`, `gemini`, `opencode`, and sandboxed `bash`, plus automatic clickable OAuth URL detection.
- **3-User Credential Isolation:** Dedicated `aloha-agent` (UID/GID `2001`) with persistent `/app/data/agent-home` (`0700`) so personal CLI OAuth tokens survive container restarts/backups while remaining unreachable from both the live OpenResty app (`aloha-app`, UID `2000`) and isolated from Studio secrets (`cloudron`, UID `1000`).
- **Studio UI & ALOHA Craft Overhaul:** Warm tactile linen-and-ink palette inspired by André Staltz's calm, human-scale ALOHA philosophy; eliminated the 2280px preview horizontal blowout (tokens stripped from preview chrome + proper CSS Grid `minmax(0, 1fr)` containment), fixed topbar overflow/overlap at 1024px–1280px, fixed sign-in error wrapping, modal scroll bounds, and slider track styling.

## [0.1.0] - 2026-12-14

- Initial release of ALOHA Studio for Cloudron 10+ Community Apps.
- Dual-origin Cloudron architecture: Studio Control Plane (`httpPort: 3000` with OIDC) + Isolated Live/Preview Origin (`httpPorts.LIVE_DOMAIN: 3001`).
- 2-user `--read-only` container isolation (`cloudron` control plane vs `aloha-app` UID 2000 `--no-new-privs` runner).
- Turnkey `lua/aloha/*` SDK (`aloha.auth`, `aloha.db`, `aloha.mail`, `aloha.http`, `aloha.cron`, `aloha.storage`, `aloha.errors`) supporting complex multi-page login/RBAC apps on SQLite WAL or PostgreSQL 18.
- Pre-Serve Lua & Template Syntax/Security Gate (< 20 ms `luajit -bl`, LuaJIT bytecode block, Safe Mode checks) + Credential-Injecting LLM Proxy + SSRF proxy.
- Bring-Your-Own-CLI adapters (ACP, OpenCode, Claude Code, Codex, Gemini, Direct LLM / Ollama, Custom) + Encrypted AI Profile Export/Import.
- Code + SQLite Time Machine with 2-way restore (*Code Only* vs *Full incl. DB*), Self-Healing Watcher with Circuit Breaker, Post-Commit Auto-Review, and zero-cost ALOHA UI Kit Appearance Studio.
