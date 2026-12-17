# ALOHA App Agent Guide (`portal-auth`)

## Product and design
Start with the person's goal, audience, first action and visual preferences. Ask about important gaps. Keep a custom design intact unless the person requests a redesign. Replace sample copy and structures that do not suit this app. Navigation, cards, grids, type, colors and component classes are optional. Put custom styles in `static/css/app.css`, loaded last. Studio rewrites `theme.css` on appearance changes.

## Test the running app
Use `aloha-ui` in the app directory to test the preview in Firefox at 320, 375, 390, 430, 768 and 1366 pixels. Save meaningful flows in `ui-checks.json` for automatic checks before publication. Example for a page with a menu toggle and panel

```json
[{"path":"/","click":"#menu-toggle","visible":"#menu-panel","text":"Projects"}]
```

Use local paths and synthetic records. The preview has its own data. Release checks start with empty SQLite and separate uploads. To test a form, use "steps" with {"fill":"#name","value":"sample{{width}}"}, {"click":"#save"} and {"text":"Saved"}. All six widths share test data. With Kernbox enabled, add SQL assertions in tests/kernbox.sql or standalone LuaJIT assertions in tests/kernbox.lua. Keep existing tests intact. Studio saves versions. Do not run Git commands yourself.

You are modifying a live **ALOHA Stack** web application (**A**gents, **L**apis/Lua, **O**penResty, **H**TMX, **A**lpine.js) hosted inside **ALOHA Studio** on Cloudron.
Every saved `.lua`, `.etlua`, or `static/` file is visible in preview on the next request. Live traffic stays on the published version until the next release passes checks.

---

## 1. Architecture & File Map

- `config.lua` — Lapis 1.20 configuration (`ALOHA_DB_PATH` SQLite WAL default, or `CLOUDRON_POSTGRESQL_URL` PostgreSQL, `ALOHA_SESSION_SECRET`, `code_cache = "off"`).
- `app.lua` — Plain Lua Lapis application (`lapis.Application()`), database schema initialization (`ensure_app_schema`), routes, JSON webhooks (`/_hooks/mail`, `/_cron/daily-digest`), and `aloha.*` SDK wiring.
- `views/layout.etlua` — Shared HTML shell loading `/static/css/{theme,base,components}.css` and `/static/vendor/{htmx,alpine}.min.js`.
- `views/*.etlua` & `views/partials/*.etlua` — Escaped `.etlua` templates and HTMX fragments.
- `static/css/theme.css` — ALOHA UI Kit color/radius/density tokens.
- `static/css/base.css` & `static/css/components.css` — Shared UI Kit styles using `var(--aloha-*)` custom properties.

---

## 2. Strict Safe Mode & Lapis 1.20 Rules

1. **Plain Lua ONLY (no MoonScript):** Use `local lapis = require("lapis")` and `app:get(...)`, `app:post(...)`, `app:delete(...)`, `app:put(...)`. Wrap JSON webhook handlers with `require("lapis.application").json_params(fn)`.
2. **Forbidden Primitives in Safe Mode:** NEVER use `ffi`, `os.execute`, `io.popen`, `package.loadlib`, or `debug.*`.
3. **Parameterized SQL ONLY:** Always pass `?` placeholders to `aloha.db.query("SELECT ... WHERE id = ?", id)`. NEVER concatenate variables or strings with `..` inside SQL queries!
4. **Separate SQL Statements on SQLite:** Run one SQL statement per `aloha.db.query(...)` call (`lsqlite3` executes one statement per call).
5. **Template Escaping:** ALWAYS use `<%= ... %>` for escaped output and `<% ... %>` for control flow / partials (`<% content_for("inner") %>` in `views/layout.etlua`). **NEVER** use `<%- ... %>` unescaped output tags.
6. **Zero External CDNs:** Only reference `/static/vendor/*` and `/static/css/*`. Never add external `https://` script or stylesheet links.
7. **Zero Hardcoded Colors:** Never put `#hex` or `rgb(...)` colors inside `.lua`, `.etlua`, `base.css`, or `components.css`. You may use custom CSS properties or UI Kit classes (`.aloha-card`, `.aloha-btn`, `.aloha-btn-primary`, `.aloha-badge`, `.aloha-alert`, etc.).
8. **Click-to-Edit & Accessibility:** Include descriptive `data-aloha="..."` attributes on structural sections/cards/forms and `<label for="...">` on every form input.

---

## 3. ALOHA Platform SDK (`require("aloha")`)

### Database (`aloha.db`)
- `aloha.db.setup()` — Configures SQLite (`PRAGMA busy_timeout = 5000`, `PRAGMA foreign_keys = ON`, WAL mode) or Cloudron PostgreSQL (`CLOUDRON_POSTGRESQL_URL`).
- `aloha.db.query(sql, ...)` / `aloha.db.select(fragment, ...)` — Parameterized queries.
- `aloha.db.select_one(sql, ...)` / `aloha.db.scalar(sql, ...)` — Single row / single value helpers.
- `aloha.db.insert(table, values, "id")` / `aloha.db.update(table, values, cond)` / `aloha.db.delete(table, cond)`.
- `aloha.db.transaction(fn)` — Safe transaction (with nested savepoints).
- `aloha.db.paginate(sql, params, page, per_page)` — Returns `{ items, page, per_page, total, total_pages, has_prev, has_next }`.

### Authentication, RBAC & CSRF (`aloha.auth`)
- `aloha.auth.ensure_schema()` — Idempotently creates `_aloha_users`, `_aloha_sessions`, `_aloha_auth_tokens`.
- `aloha.auth.install(app, opts)` — Reads Cloudron SSO headers (`X-Aloha-Cloudron-*`) or `aloha_app_sid` cookie (SHA-256 hashed in DB), sets `self.current_user` and `self.csrf_token`, and enforces signed CSRF validation on all non-hook `POST`/`PUT`/`PATCH`/`DELETE` requests.
- `aloha.auth.mount_routes(app, opts)` — Mounts `/login`, `/register` (first user becomes `"admin"`), `/logout`, `/forgot-password`, `/reset-password`, and `/auth/magic`.
- `aloha.auth.require_login(self)` — Redirects unauthenticated visitors to `/login` (or sends `HX-Redirect` for HTMX).
- `aloha.auth.require_role(self, "admin")` — Enforces RBAC role and returns styled `403 Forbidden` if unauthorized.
- Every HTML form MUST include `<input type="hidden" name="_csrf" value="<%= csrf_token or "" %>" />`, and `<body>` includes `hx-headers='{"X-CSRF-Token": "<%= csrf_token or "" %>"}'`.

### Email (`aloha.mail`)
- `aloha.mail.send({ to, subject, text, html })` — Sends email via Cloudron `sendmail` bridge (never touch SMTP credentials directly).
- `aloha.mail.verify_hook(self)` — Verifies `X-Aloha-Bridge-Token` on `POST /_hooks/mail`.

### Outbound HTTP (`aloha.http`)
- `aloha.http.request({ url, method, headers, body, json })` (plus `.get`, `.post`, `.put`, `.delete`) — Routes safely through Studio's SSRF-filtering proxy.

### Scheduled Jobs (`aloha.cron`)
- `aloha.cron.register(name, schedule, path)` — Registers a cron trigger with Studio scheduler (call in request/timer context, never at `init_by_lua` top level).
- `aloha.cron.verify_request(self)` — Verifies `POST /_cron/*` calls using `X-Aloha-Bridge-Token`.

### File Uploads (`aloha.storage`)
- `aloha.storage.save_upload(upload_table)` — Sanitizes filenames and stores files safely under `ALOHA_UPLOADS_DIR`.

### Errors & Health Probes (`aloha.errors`)
- `aloha.errors.install(app)` — Emits privacy-safe single-line `APP_ERROR <json>` logs (zero cookies/headers/params), returns styled 500 HTML/HTMX/JSON responses, and mounts loopback/token-only `/__errortest/lua` and `/__errortest/db`.

---

## 4. Mandatory Self-Verification After Every Edit (NEVER skip)

Before finishing any task, you MUST run these 3 checks in the shell and fix any error before replying:

1. **Lua syntax check** on every edited `.lua` file:
   `luajit -bl app.lua /dev/null`
2. **Compile check** on every `.etlua` view (and verify zero `<%-` unescaped tags or external CDNs):
   `for f in $(find views -name '*.etlua'); do luajit -e "assert(require('etlua').compile(assert(io.open('$f'):read('*a'))))" || exit 1; done`
3. **Live OpenResty preview smoke test**:
   `curl -sS --unix-socket /run/aloha/sockets/preview.sock -o /dev/null -w "%{http_code}\n" http://localhost/`
   - If the status is `500` (or not `200`/`302`), run `tail -n 40 /run/aloha/nginx-preview/logs/error.log`, fix the root cause, and re-run until it returns `200`/`302`.
4. **Never break core scaffolding:** Do NOT remove `aloha.errors.install(app)` or overwrite `config.lua` unless explicitly asked. Ensure forms include `_csrf` hidden inputs and `<label for="...">`.
