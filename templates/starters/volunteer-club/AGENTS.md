# ALOHA App Agent Guide (`volunteer-club`)

You are modifying a live **ALOHA Stack** volunteer shift planner (**A**gents, **L**apis/Lua, **O**penResty, **H**TMX, **A**lpine.js) hosted in **ALOHA Studio** on Cloudron.

## File Map
- `config.lua` — Lapis 1.20 config (`ALOHA_DB_PATH` SQLite WAL default or `CLOUDRON_POSTGRESQL_URL` PostgreSQL, `ALOHA_SESSION_SECRET`, `code_cache = "off"`).
- `app.lua` — Shift & volunteer signup schema (`shifts`, `signups`), live HTMX endpoints, confirmation email via `aloha.mail.send`, and formula-safe CSV export (`/export.csv`).
- `views/layout.etlua` & `views/index.etlua` — UI Kit templates with `<% content_for("inner") %>`, `hx-headers` CSRF token, and `data-aloha="..."` labels.
- `static/css/{theme,base,components}.css` & `static/vendor/{htmx,alpine}.min.js`.

## Safe Mode & ALOHA SDK Rules
1. Plain Lua ONLY (`require("lapis")`). Never use `ffi`, `os.execute`, `io.popen`, `package.loadlib`, or `debug.*`.
2. Parameterized SQL ONLY (`aloha.db.query("... ?", param)`). Never concatenate SQL strings with `..`. Run one SQL statement per `aloha.db.query` call.
3. Templates MUST use `<%= ... %>` (escaped) or `<% ... %>` — NEVER `<%- ... %>`.
4. Never load external CDN scripts or stylesheets; use `/static/vendor/*` and `/static/css/*` only.
5. Never write `#hex` or `rgb(...)` colors outside `static/css/theme.css`. Use `var(--aloha-*)` and UI Kit classes.
6. Every form MUST include `<input type="hidden" name="_csrf" value="<%= csrf_token or "" %>" />` and `<label for="...">` inputs.
7. Use `aloha.mail.send`, `aloha.http.request`, `aloha.cron`, `aloha.storage`, `aloha.auth`, and `aloha.errors` instead of raw sockets or custom crypto.

## Mandatory Self-Verification After Every Edit (NEVER skip)
1. Lua syntax check: `luajit -bl app.lua /dev/null`
2. Compile check for all `.etlua` views: `for f in $(find views -name '*.etlua'); do luajit -e "assert(require('etlua').compile(assert(io.open('$f'):read('*a'))))" || exit 1; done`
3. Live OpenResty preview smoke test: `curl -sS --unix-socket /run/aloha/sockets/preview.sock -o /dev/null -w "%{http_code}\n" http://localhost/` — if `500` (or not `200`/`302`), run `tail -n 40 /run/aloha/nginx-preview/logs/error.log`, fix it, and re-test until it passes.
4. NEVER remove `aloha.errors.install(app)` or overwrite `config.lua` unless explicitly asked.
