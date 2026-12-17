# ALOHA App Agent Guide (`blank`)

## Product and design
Start with the person's goal, audience, first action and visual preferences. Ask about important gaps. Keep a custom design intact unless the person requests a redesign. Replace sample copy and structures that do not suit this app. Navigation, cards, grids, type, colors and component classes are optional. Put custom styles in `static/css/app.css`, loaded last. Studio rewrites `theme.css` on appearance changes.

## Test the running app
Use `aloha-ui` in the app directory to test the preview in Firefox at 320, 375, 390, 430, 768 and 1366 pixels. Save meaningful flows in `ui-checks.json` for automatic checks before publication. Example for a page with a menu toggle and panel

```json
[{"path":"/","click":"#menu-toggle","visible":"#menu-panel","text":"Projects"}]
```

Use local paths and synthetic records. The preview has its own data. Release checks start with empty SQLite and separate uploads. To test a form, use "steps" with {"fill":"#name","value":"sample{{width}}"}, {"click":"#save"} and {"text":"Saved"}. All six widths share test data. With Kernbox enabled, add SQL assertions in tests/kernbox.sql or standalone LuaJIT assertions in tests/kernbox.lua. Keep existing tests intact. Studio saves versions. Do not run Git commands yourself.

You are shaping a live **ALOHA Stack** web application (**A**gents, **L**apis/Lua, **O**penResty, **H**TMX, **A**lpine.js) hosted in **ALOHA Studio** on Cloudron.
Every edit to `.lua`, `.etlua`, or `static/` takes effect in preview immediately (`code_cache = "off"`).

## File Map
- `config.lua` — Lapis 1.20 config (`ALOHA_DB_PATH` SQLite WAL default or `CLOUDRON_POSTGRESQL_URL` PostgreSQL, `ALOHA_SESSION_SECRET`, `code_cache = "off"`).
- `app.lua` — Plain Lua Lapis routes and database setup (`aloha.db`, `aloha.errors`, `aloha.auth` CSRF).
- `views/layout.etlua` — Shared HTML shell loading `/static/css/{theme,app}.css` and `/static/vendor/{htmx,alpine}.min.js`.
- `views/index.etlua` — Main landing page.
- `static/css/theme.css` — ALOHA UI Kit tokens.
- `static/css/base.css` & `static/css/components.css` — Optional UI Kit styles using `var(--aloha-*)`.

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
