ALOHA Studio brings André Staltz's **ALOHA Stack** (Agents, Lapis/Lua, OpenResty, HTMX, Alpine.js) to Cloudron 10+ as a calm, no-jargon workspace for building and hosting live web apps—including full multi-page apps with user login, RBAC, password resets, and email workflows.

### Highlights

- **1 ALOHA Site = 1 Cloudron Installation:** Native Cloudron backups, staging clones, dedicated `sendmail` & `recvmail` mailboxes, and SQLite WAL or PostgreSQL 18 per site.
- **Isolated previews and release checks** keep edits away from production data. Separate Linux users run live apps, CLI agents and tests. Firefox checks interactions on mobile and desktop. Optional Kernbox VMs run Lua and SQL tests.
- **Complex Sites Out of the Box:** Built-in `aloha.auth` (registration, `scrypt` passwords, HTTP-only sessions, CSRF protection, password resets, magic links, admin/member roles), `aloha.mail`, `aloha.http`, `aloha.cron`, and `aloha.storage`.
- **AI account sign-in** supports ChatGPT via Codex, Claude via Claude Code and Google via Antigravity. Use a supported account without a model API key, or choose a provider API or Ollama.
- **Code + DB Time Machine & Appearance Studio:** 2-way restore (*Design & Features Only* vs. *Full incl. Data*), zero-cost CSS token presets, Click-to-Edit inspector, and hardened self-healing with a 3-attempt circuit breaker.
