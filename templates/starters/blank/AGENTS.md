# ALOHA App Agent Guide (`blank`)

You are shaping a live **ALOHA Stack** web application (**A**gents, **L**apis/Lua, **O**penResty, **H**TMX, **A**lpine.js) hosted in **ALOHA Studio** on Cloudron.
Every edit to `.lua`, `.etlua`, or `static/` takes effect immediately (`code_cache = "off"`).

## File Map
- `config.lua` — Lapis 1.20 config (`ALOHA_DB_PATH` SQLite WAL default or `CLOUDRON_POSTGRESQL_URL` PostgreSQL, `ALOHA_SESSION_SECRET`, `code_cache = "off"`).
- `app.lua` — Plain Lua Lapis routes and database setup (`aloha.db`, `aloha.errors`, `aloha.auth` CSRF).
- `views/layout.etlua` — Shared HTML shell loading `/static/css/{theme,base,components}.css` and `/static/vendor/{htmx,alpine}.min.js`.
- `views/index.etlua` — Main landing page.
- `static/css/theme.css` — ALOHA UI Kit tokens (the **only** file allowed to contain `#hex` colors).
- `static/css/base.css` & `static/css/components.css` — Shared UI Kit styles using `var(--aloha-*)`.

## Strict Safe Mode & Lapis 1.20 Rules
1. Plain Lua ONLY (`local lapis = require("lapis")`, `app:get(...)`, `app:post(...)`, `app:delete(...)`, `app:put(...)`). Never write MoonScript.
2. NEVER use `ffi`, `os.execute`, `io.popen`, `package.loadlib`, or `debug.*`.
3. Parameterized SQL ONLY (`aloha.db.query("SELECT ... WHERE id = ?", id)`). NEVER concatenate SQL strings with `..`. Run one SQL statement per `aloha.db.query` call.
4. Templates MUST use `<%= ... %>` (escaped) or `<% ... %>` (`<% content_for("inner") %>` in `views/layout.etlua`). NEVER use `<%- ... %>`.
5. Never load external CDNs; use `/static/vendor/*` and `/static/css/*` only.
6. Never write `#hex` or `rgb(...)` colors inside `.lua`, `.etlua`, `base.css`, or `components.css`.
7. Add `data-aloha="..."` labels on structural elements and `<label for="...">` on every form input.
8. Include `<input type="hidden" name="_csrf" value="<%= csrf_token or "" %>" />` inside every HTML `<form>`.

## Available Platform SDK (`require("aloha")`)
- `aloha.db` (`setup`, `query`, `select`, `select_one`, `scalar`, `insert`, `update`, `delete`, `transaction`, `paginate`)
- `aloha.auth` (`ensure_schema`, `install`, `mount_routes`, `require_login`, `require_role`)
- `aloha.mail` (`send`, `verify_hook` for `POST /_hooks/mail`)
- `aloha.http` (`request`, `get`, `post`, `put`, `delete` via SSRF proxy)
- `aloha.cron` (`register`, `verify_request` for `POST /_cron/*`)
- `aloha.storage` (`save_upload` under `ALOHA_UPLOADS_DIR`)
- `aloha.errors` (`install` — `APP_ERROR <json>` logging + `/__errortest/{lua,db}`)

## Mandatory Self-Verification After Every Edit (NEVER skip)
1. Lua syntax check: `luajit -bl app.lua /dev/null`
2. Compile check for all `.etlua` views: `for f in $(find views -name '*.etlua'); do luajit -e "assert(require('etlua').compile(assert(io.open('$f'):read('*a'))))" || exit 1; done`
3. Live OpenResty preview smoke test: `curl -sS --unix-socket /run/aloha/sockets/preview.sock -o /dev/null -w "%{http_code}\n" http://localhost/` — if `500` (or not `200`/`302`), run `tail -n 40 /run/aloha/nginx-preview/logs/error.log`, fix it, and re-test until it passes.
4. NEVER remove `aloha.errors.install(app)` or overwrite `config.lua` unless explicitly asked.
