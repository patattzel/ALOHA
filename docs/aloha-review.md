# ALOHA on Cloudron

## What to keep from Staltz

André Staltz’s [essay](https://staltz.com/aloha-stack.html) and [agent instructions](https://staltz.com/ALOHA.md) describe an experiment with a persisted TodoMVC app. The most useful idea is shortening the time from a request to a working change, including the time to notice and repair failures. The example does not establish that autonomous review catches every serious defect. A minute of exposure can be enough for an irreversible disclosure or a destructive migration.

This review started at [ALOHA 7410334](https://github.com/patattzel/ALOHA/tree/7410334). The technology choices fit the experiment. The release and feedback mechanisms needed changes.

| Area | Initial behavior | Decision |
| --- | --- | --- |
| Editing | Vendored HTMX and Alpine, plain Lapis, no app build. Turbo routed visitors to the editable preview. | Keep immediate preview. Give public requests a complete release, even during file replacement. The Studio build remains independent. |
| Review | The post-save handler reran static checks and reported success even for a blocked result. | Show the actual result. Offer asynchronous agent fixes with a bounded diff and a clean revision check. |
| Repair | A successful agent exit could mark an unchanged or unpublished app healed. A preview homepage response cleared unrelated incidents. | Require changed code and a preview smoke test. Keep pending Safe repairs open. Observe preview reports without triggering paid repairs. |
| Audit | Local Git and SQLite snapshots already fit the workflow. Raw terminal saves could bypass checkpoints. | Checkpoint terminal edits after a quiet period. Keep Git metadata outside the writable app tree. The model behind an interactive terminal is unknown. |
| Design | The custom starter already prescribed a hero, badges, navigation, feature cards and branding. | Ask for the intended audience and first task. Default to a minimal heading. Keep specialized starters optional and app CSS independent from Appearance. |

## How a release works

1. Agents edit the preview. Normal Studio saves run validation. Direct terminal edits to Lua, EtLua, CSS, JavaScript, HTML, SVG, SQL or JSON trigger a preview probe after 1.2 seconds without edits. A healthy draft can be checkpointed. Use Safe for multi-step changes where intermediate versions could already render.
2. Safe waits for Publish. Turbo automatically stages a checkpoint. Studio validates the exact Git archive, prepares the idle blue or green directory and starts OpenResty on its own Unix socket. A busy slot has five seconds to drain before Studio defers the release.
3. The candidate must serve `GET /` with HTTP 200 or 302 within three seconds. A fixed Nginx health endpoint alone would miss routing and template failures. If the app declares UI checks, they also have to pass. Requests already in flight retain their socket. Studio records the active SHA for recovery after restart. A failed draft check blocks the checkpoint. Publishing an existing revision runs the checks again.
4. Enable **Let the AI review and fix saved code** in site settings for model review. This sends source to the configured agent and may cost money. Studio reviews agent, expert, terminal and repair saves. It skips stale or dirty revisions, empty diffs, diffs over 48 kB, starter initialization, appearance-only edits, restores and review commits. A fix creates one `[auto-review]` checkpoint. A clean review adds no snapshot. The review runs after the change and can itself be wrong. CLI adapters may select their own model.

The preview has a separate SQLite file and uploads under `app/preview/`, its own cookie namespace and session secret, and a sandbox bridge. Simulated inbox events arrive there. IMAP events follow the active live slot. Release checks start from empty SQLite and uploads on every run. Only the actual release uses the production database and real mail bridge. The tests check a fresh install. Plan backwards-compatible migrations and back up production data. An empty database cannot predict all migration failures or exercise PostgreSQL-specific behavior. A code rollback cannot undo sent mail or deleted rows. A full data restore explicitly replaces live data and briefly stops live workers after tests pass.


## UI tests available to agents

In the app directory run `aloha-ui` to check preview. The Cloudron image bundles Playwright and Firefox. For local development install the browser as described in the README and run `/path/to/ALOHA/scripts/aloha-ui.mjs /path/to/run/sockets/preview.sock` from the app directory.

Without a plan the CLI visits the homepage. To check the user journey, save a root-level `ui-checks.json`. Adapt the selectors to the actual interface. This example opens a menu and checks that a link becomes visible.

```json
[
  { "path": "/", "click": "#menu-toggle", "visible": "#menu-panel", "text": "Projects" },
  { "path": "/login", "visible": "input[type=password]" }
]
```

Each of up to ten plans gets a fresh browser context at 390 and 1366 pixels. Test pages share a disposable database across both widths. The runner checks page exceptions, failed requests, HTTP errors, missing elements and horizontal overflow. Local form submissions and HTMX writes use the test socket. Browser routing blocks requests to other origins, service workers and WebSockets. CLI runs against the ordinary preview use its persistent test data.

## Automated Kernbox release checks

[AI account sign-in](../README.md#connect-an-ai-account-without-a-model-api-key) lets the agent work without a model API key. Studio uses the separate Kernbox token below to manage disposable VMs.

Use a dedicated [Kernbox 0.16 account](https://github.com/patattzel/kernbox/tree/4bef477) with no secrets, private files, workspaces or shared mounts. Instance creation and deletion require a **full** personal access token. Grant it only to Studio. Rotate it regularly.

1. Set `ALOHA_KERNBOX_URL` to an HTTPS origin such as `https://kernbox.example.org` and `ALOHA_KERNBOX_TOKEN` to the token. Set `ALOHA_KERNBOX_REQUIRED=1` to keep releases blocked if both settings go missing. The URL must resolve to a public address. Only explicit development auth allows HTTP on 127.0.0.1. Studio rejects redirects.
2. Alternatively, on Cloudron store `{"url":"https://kernbox.example.org","token":"REPLACE_ME"}` in `/app/data/studio/kernbox.json` owned by `cloudron`, mode `0600`. Protect backups of this plaintext file. Environment credentials take precedence as a pair. Restart Studio after configuration. Keep credentials out of the app repository, prompts and browser.
3. Choose **Test draft** under **Share & AI**. Check the activity feed for results. The authenticated equivalent is `POST /api/tests/run` with `{}`. **Test and repair with AI** (`{"repair":true}`) can use the configured provider and budget. Safe waits for publication. Turbo publishes a successful repair.
4. Add app-specific checks to the app repository. For example, a form that saves a name in an entries table can use the following `ui-checks.json`.

```json
[{"path":"/","steps":[
  {"fill":"#name","value":"Row{{width}}"},
  {"click":"button[type=submit]"},
  {"text":"Saved Row{{width}}"}
]}]
```

After native OpenResty and Firefox finish, Studio stops the test worker. It uploads a SHA-256 checked archive to a fresh unkernel guest through the Kernbox API. The archive contains Lua/EtLua source, optional test SQL, the synthetic SQLite state and the pinned ARM64 tools. It excludes production databases, uploads, static assets, Git history and environment files. Keep secrets out of source and tests. Source and test data leave the Studio host. Test logs can reach the AI provider for repairs.

The guest has networking and shared storage disabled. It compiles Lua and EtLua, checks database integrity and foreign keys, runs optional `tests/kernbox.sql` with SQLite in bail mode and optional `tests/kernbox.lua` with LuaJIT, then repeats integrity checks. Example SQL for the form above

```sql
CREATE TEMP TABLE verify(rows_saved INTEGER CHECK(rows_saved = 2));
INSERT INTO verify SELECT count(*) FROM entries WHERE name IN ('Row390', 'Row1366');
```

Use Lua `assert` for pure modules, for example `assert(require("calc").add(2, 3) == 5)`. The guest exposes `ALOHA_DB_PATH` and `src/` on the Lua search path. Lapis, ngx, HTTP routing and UI checks run on the native host. Test mail is simulated and the test bridge blocks external HTTP. Only the VM has network isolation. The Cloudron launcher separates live, agent and test privileges. Local direct development uses a single OS user. Review untrusted code accordingly.

Studio deletes the guest even after failed tests. If deletion fails, the next run retries cleanup using the guest ID stored in Studio. After connection loss during instance creation, check the dedicated account for orphaned `aloha-*` guests. API errors, timeouts, truncated output, missing configuration for a declared VM test, and failed checks block release. Restart restores the last published version without depending on Kernbox. Without configuration or declared VM tests, existing sites use local OpenResty checks and run Firefox when a plan exists.

Agent edits can trigger two follow-up repairs under the same workspace lock. The agent receives bounded diagnostics. Subsequent attempts must keep the failing test files unchanged. Infrastructure failures stop the run. Direct terminal and manual edits can be repaired with the Studio button. The optional post-save code review remains independent.

The Docker build prepares the guest runtime. For local integration run `bash scripts/build-kernbox-runtime.sh` with EtLua installed (override `ETLUA_PATH` if needed). Set `ALOHA_TEST_KERNBOX_URL` and `ALOHA_TEST_KERNBOX_TOKEN` for a disposable service account before `npm test`. This enables the real VM scenario with a simulated model provider.

## Manual archive export

For a manual check use **Kernbox check · code only** or the authenticated endpoint `GET /api/export?mode=check`. This bundles regular Lua and EtLua source from the latest saved HEAD and a compiler script. It omits the DB, uploads, Git history, static assets and uncommitted files. Check source for embedded secrets before sharing it. The full standalone export includes the database.

Use a fresh private Kernbox instance with LuaJIT and EtLua installed. Upload the archive to `/work` and run the following in the guest.

```sh
set -eu
dir=$(mktemp -d)
tar -xzf /work/aloha-check.tar.gz -C "$dir"
cd "$dir"/aloha-*
luajit aloha-check.lua
```

The check compiles source without executing app handlers. It cannot verify the Cloudron bridges, database, HTTP routing or UI. For a single local run a network-disabled unkernel guest with a read-only mount is sufficient. A managed VM is worthwhile when sharing a reproducible toolchain across people or projects.
