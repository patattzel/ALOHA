ALOHA Studio brings André Staltz's **ALOHA Stack** (Agents, Lapis/Lua, OpenResty, HTMX, Alpine.js) to Cloudron 10+ as a calm, no-jargon workspace for building and hosting live web apps—including full multi-page apps with user login, RBAC, password resets, and email workflows.

### Highlights

- **1 ALOHA Site = 1 Cloudron Installation:** Native Cloudron backups, staging clones, dedicated `sendmail` & `recvmail` mailboxes, and SQLite WAL or PostgreSQL 18 per site.
- **Defense-in-Depth Security:** Dual-origin isolation (`httpPort` 3000 Studio with Cloudron OIDC vs. `httpPorts` 3001 Live App), 2-user container separation (`cloudron` vs. `aloha-app` with `--no-new-privs`), Credential-Injecting LLM Proxy with daily spend caps, SSRF outbound proxy, and a < 20 ms Pre-Serve Lua Gate.
- **Complex Sites Out of the Box:** Built-in `aloha.auth` (registration, `scrypt` passwords, HTTP-only sessions, CSRF protection, password resets, magic links, admin/member roles), `aloha.mail`, `aloha.http`, `aloha.cron`, and `aloha.storage`.
- **Bring Your Own LLM CLI:** OpenCode pre-installed, 1-click installer for Claude Code, Codex CLI, and Gemini CLI, ACP JSON-RPC support, plus built-in Direct Provider / Cloudron Ollama support.
- **Code + DB Time Machine & Appearance Studio:** 2-way restore (*Design & Features Only* vs. *Full incl. Data*), zero-cost CSS token presets, Click-to-Edit inspector, and hardened self-healing with a 3-attempt circuit breaker.
