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

1. Agents edit the preview. Normal Studio saves run validation. Direct terminal edits to Lua, EtLua, CSS, JavaScript, HTML, SVG or JSON trigger a preview probe after 1.2 seconds without edits. A healthy draft can be checkpointed. Use Safe for multi-step changes where intermediate versions could already render.
2. Safe waits for Publish. Turbo automatically stages a checkpoint. Studio validates the exact Git archive, prepares the idle blue or green directory and starts OpenResty on its own Unix socket. A busy slot has five seconds to drain before Studio defers the release.
3. The candidate must serve `GET /` with HTTP 200 or 302 within three seconds. A fixed Nginx health endpoint alone would miss routing and template failures. If the app declares UI checks, they also have to pass. Requests already in flight retain their socket. Studio records the active SHA for recovery after restart. A rejected revision can still exist in Git.
4. Enable **Let the AI review and fix saved code** in site settings for model review. This sends source to the configured agent and may cost money. Studio reviews agent, expert, terminal and repair saves. It skips stale or dirty revisions, empty diffs, diffs over 48 kB, starter initialization, appearance-only edits, restores and review commits. A fix creates one `[auto-review]` checkpoint. A clean review adds no snapshot. The review runs after the change and can itself be wrong. CLI adapters may select their own model.

The switch protects code availability. Preview and release instances still share the database, uploads and service bridges. Use compatible schema migrations, separate test data and Cloudron backups. A code rollback cannot undo a sent email or restore deleted rows. HTML and a later asset request can span releases. Use versioned asset names for incompatible changes. For sensitive workflows keep Safe and exercise critical actions with isolated data before publishing. The homepage probe does not verify every affected route.

## UI tests available to agents

In the app directory run `aloha-ui` to check preview. The Cloudron image bundles Playwright and Firefox. For local development install the browser as described in the README and run `/path/to/ALOHA/scripts/aloha-ui.mjs /path/to/run/sockets/preview.sock` from the app directory.

Without a plan the CLI visits the homepage. To check the user journey, save a root-level `ui-checks.json`. Adapt the selectors to the actual interface. This example opens a menu and checks that a link becomes visible.

```json
[
  { "path": "/", "click": "#menu-toggle", "visible": "#menu-panel", "text": "Projects" },
  { "path": "/login", "visible": "input[type=password]" }
]
```

Each of up to ten checks gets a fresh browser context at 390 and 1366 pixels. The runner detects page exceptions, failed requests, HTTP errors, missing elements and horizontal overflow. Browser requests go through the Unix socket. Tests allow same-origin GET and HEAD only, block service workers and close WebSockets. Avoid side effects even on GET. This covers anonymous, read-only flows. Use the separate end-to-end test with its disposable database for account creation, login, role checks and password reset. Safe agent edits run the plan against preview. Releases run the committed plan against the candidate. Manual CLI runs can be repeated while iterating.

## Where Kernbox fits

[Kernbox](https://github.com/patattzel/kernbox/tree/4bef477) adds identity, managed workspaces, templates and snapshots to [unkernel](https://github.com/pithings/unkernel). It is useful for disposable checks with a different toolchain. Keep native OpenResty on the request path. Moving it into an emulated ARM64 userspace would introduce another storage and networking layer and would not solve partial writes. A VM snapshot does not replace a Cloudron backup. Giving Studio a persistent Kernbox execution token would expand its privileges.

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
