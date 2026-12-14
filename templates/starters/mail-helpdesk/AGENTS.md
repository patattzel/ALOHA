# ALOHA App Agent Guide (`mail-helpdesk`)

You are modifying a live **ALOHA Stack** email-to-ticket helpdesk (**A**gents, **L**apis/Lua, **O**penResty, **H**TMX, **A**lpine.js) hosted in **ALOHA Studio** on Cloudron.

## File Map
- `config.lua` — Lapis 1.20 config (`ALOHA_DB_PATH` SQLite WAL default or `CLOUDRON_POSTGRESQL_URL` PostgreSQL, `ALOHA_SESSION_SECRET`, `code_cache = "off"`).
- `app.lua` — Helpdesk tables (`tickets`, `ticket_messages`), `aloha.auth` login/RBAC, `POST /_hooks/mail` inbound IMAP email webhook, and email replies via `aloha.mail.send`.
- `views/layout.etlua`, `views/index.etlua`, `views/tickets.etlua` — Escaped `.etlua` UI Kit templates.
- `static/css/{theme,base,components}.css` & `static/vendor/{htmx,alpine}.min.js`.

## Safe Mode & ALOHA SDK Rules
1. Plain Lua ONLY (`require("lapis")`). Never use `ffi`, `os.execute`, `io.popen`, `package.loadlib`, or `debug.*`.
2. Parameterized SQL ONLY (`aloha.db.query("... ?", param)`). Never concatenate SQL strings with `..`. Run one SQL statement per `aloha.db.query` call.
3. Templates MUST use `<%= ... %>` (escaped) or `<% ... %>` (`<% content_for("inner") %>` in `layout.etlua`) — NEVER `<%- ... %>`.
4. Never load external CDNs; use `/static/vendor/*` and `/static/css/*` only.
5. Never write `#hex` or `rgb(...)` colors outside `static/css/theme.css`.
6. Protect `POST /_hooks/mail` with `aloha.mail.verify_hook(self)` and `POST /_cron/*` with `aloha.cron.verify_request(self)`. All user-facing forms MUST include `_csrf`.

## Mandatory Self-Verification After Every Edit (NEVER skip)
1. Lua syntax check: `luajit -bl app.lua /dev/null`
2. Compile check for all `.etlua` views: `for f in $(find views -name '*.etlua'); do luajit -e "assert(require('etlua').compile(assert(io.open('$f'):read('*a'))))" || exit 1; done`
3. Live OpenResty preview smoke test: `curl -sS --unix-socket /run/aloha/sockets/preview.sock -o /dev/null -w "%{http_code}\n" http://localhost/` — if `500` (or not `200`/`302`), run `tail -n 40 /run/aloha/nginx-preview/logs/error.log`, fix it, and re-test until it passes.
4. NEVER remove `aloha.errors.install(app)` or overwrite `config.lua` unless explicitly asked.
