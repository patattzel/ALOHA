# ALOHA App Agent Guide (`volunteer-club`)

## Product and design
Start with the person's goal, audience, first action and visual preferences. Ask about important gaps. Keep a custom design intact unless the person requests a redesign. Replace sample copy and structures that do not suit this app. Navigation, cards, grids, type, colors and component classes are optional. Put custom styles in `static/css/app.css`, loaded last. Studio rewrites `theme.css` on appearance changes.

## Test the running app
Use `aloha-ui` in the app directory to test the preview in Firefox at 320, 375, 390, 430, 768 and 1366 pixels. Save meaningful flows in `ui-checks.json` for automatic checks before publication. Example for a page with a menu toggle and panel

```json
[{"path":"/","click":"#menu-toggle","visible":"#menu-panel","text":"Projects"}]
```

Use local paths and synthetic records. The preview has its own data. Release checks start with empty SQLite and separate uploads. To test a form, use "steps" with {"fill":"#name","value":"sample{{width}}"}, {"click":"#save"} and {"text":"Saved"}. All six widths share test data. With Kernbox enabled, add SQL assertions in tests/kernbox.sql or standalone LuaJIT assertions in tests/kernbox.lua. Keep existing tests intact. Studio saves versions. Do not run Git commands yourself.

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
5. Define custom palette variables in `static/css/app.css`. Existing UI Kit styles are optional.
6. Every form MUST include `<input type="hidden" name="_csrf" value="<%= csrf_token or "" %>" />` and `<label for="...">` inputs.
7. Use `aloha.mail.send`, `aloha.http.request`, `aloha.cron`, `aloha.storage`, `aloha.auth`, and `aloha.errors` instead of raw sockets or custom crypto.

## Mandatory Self-Verification After Every Edit (NEVER skip)
1. Lua syntax check: `luajit -bl app.lua /dev/null`
2. Compile check for all `.etlua` views: `for f in $(find views -name '*.etlua'); do luajit -e "assert(require('etlua').compile(assert(io.open('$f'):read('*a'))))" || exit 1; done`
3. Live OpenResty preview smoke test: `curl -sS --unix-socket /run/aloha/sockets/preview.sock -o /dev/null -w "%{http_code}\n" http://localhost/` — if `500` (or not `200`/`302`), run `tail -n 40 /run/aloha/nginx-preview/logs/error.log`, fix it, and re-test until it passes.
4. NEVER remove `aloha.errors.install(app)` or overwrite `config.lua` unless explicitly asked.
