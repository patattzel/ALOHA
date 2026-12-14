# Changelog

## [0.1.0] - 2026-12-14

- Initial release of ALOHA Studio for Cloudron 10+ Community Apps.
- Dual-origin Cloudron architecture: Studio Control Plane (`httpPort: 3000` with OIDC) + Isolated Live/Preview Origin (`httpPorts.LIVE_DOMAIN: 3001`).
- 2-user `--read-only` container isolation (`cloudron` control plane vs `aloha-app` UID 2000 `--no-new-privs` runner).
- Turnkey `lua/aloha/*` SDK (`aloha.auth`, `aloha.db`, `aloha.mail`, `aloha.http`, `aloha.cron`, `aloha.storage`, `aloha.errors`) supporting complex multi-page login/RBAC apps on SQLite WAL or PostgreSQL 18.
- Pre-Serve Lua & Template Syntax/Security Gate (< 20 ms `luajit -bl`, LuaJIT bytecode block, Safe Mode checks) + Credential-Injecting LLM Proxy + SSRF proxy.
- Bring-Your-Own-CLI adapters (ACP, OpenCode, Claude Code, Codex, Gemini, Direct LLM / Ollama, Custom) + Encrypted AI Profile Export/Import.
- Code + SQLite Time Machine with 2-way restore (*Code Only* vs *Full incl. DB*), Self-Healing Watcher with Circuit Breaker, Post-Commit Auto-Review, and zero-cost ALOHA UI Kit Appearance Studio.
