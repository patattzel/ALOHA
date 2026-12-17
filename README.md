# ALOHA Studio for Cloudron

> **Experimental.** [Set up isolated Kernbox tests and AI repairs](docs/aloha-review.md#automated-kernbox-release-checks). [Design review, release behavior, UI tests and Kernbox](docs/aloha-review.md). New sites start with a minimal page. Existing sites keep their templates. Visitors stay on the published version during edits, even in Turbo.

**ALOHA Studio** brings **André Staltz’s ALOHA Stack** (**A**gents, **L**apis/Lua, **O**penResty, **H**TMX, **A**lpine.js) to **Cloudron 10+** as a **Community App** designed for **non-programmers** — while giving developers full **Expert Mode**, **bring-your-own LLM CLI**, **defense-in-depth security**, **Code + Database Time Machine versioning**, and **100% native Cloudron backups, mail, databases, and SSO**.

---

## Core Architecture: 1 ALOHA Site = 1 Cloudron Installation

- **100% Granular Cloudron Backup, Restore & Cloning:** Restoring or cloning a site to staging affects *only* that single site (code, Git history, SQLite/PostgreSQL database, uploads, and mail config).
- **Full Native Cloudron Addons per Site:** Dedicated `sendmail` & `recvmail` email (`POST /_hooks/mail`), zero-config **SQLite WAL** or optional **PostgreSQL 18**, **Cloudron OIDC SSO**, and scheduled cron jobs.
- **Cloudron isolation.** Studio controls credentials and releases. Separate Linux accounts run the live app, CLI agents and isolated OpenResty checks. Each release check starts with fresh SQLite and uploads.
- **Dual-Origin `httpPorts` Isolation:** Studio runs on the primary domain (`httpPort: 3000` with Cloudron OIDC); the live app & preview run on an isolated `LIVE_DOMAIN` (`httpPorts`, port `3001`), preventing untrusted app scripts from ever reaching Studio cookies or APIs.
- **Turnkey Complex Multi-Page Sites & Auth (`lua/aloha/*`):** Built-in `aloha.auth` (registration, `scrypt` password hashing via bridge, HTTP-only revocable sessions, CSRF protection, password resets, magic links, `admin`/`member` RBAC), `aloha.mail`, `aloha.http`, `aloha.cron`, `aloha.storage`, and `aloha.db`.
- **Zero-Build ALOHA UI Kit & €0 Appearance Studio:** Vendored HTMX 2 + Alpine.js 3 + token-driven `theme.css` / `base.css` / `components.css` with 5 built-in presets (*Clean*, *Warm Paper*, *Verein*, *Dark Studio*, *Compact*), live Click-to-Edit picker, and zero LLM cost for visual tweaks.
- **Bring Your Own LLM CLI:** First-class **ACP (Agent Client Protocol)** + headless CLI adapters (**OpenCode** pre-installed, 1-click installer for **Claude Code**, **OpenAI Codex CLI**, **Google Gemini CLI**, **Custom CLI**), plus built-in **Direct Provider / Cloudron Ollama** structured agent.
- **2-Way Time Machine & Self-Healing Circuit Breaker:** Audit-Git with model/cost trailers paired with atomic `VACUUM INTO` + `zstd` DB snapshots, *Code Only* vs *Full (Code + Data)* restore, and automatic rollback after 3 failed self-heal attempts in 15 minutes.

---

## Connect an AI account without a model API key

1. Open **Site & Access → AI account**. Choose **ChatGPT via Codex**, **Claude via Claude Code** or **Google via Antigravity**. New sites can also sign in during setup.
2. Select **Install & sign in** or **Sign in**. Follow the provider link. For ChatGPT, enter the device code on the OpenAI page. Your account or workspace must allow device sign-in and Codex access.
3. When the CLI confirms login, choose **Done → Use account**. The setup wizard saves the selection when you launch the site.
4. Try **Test and repair with AI**. Edits, enabled reviews and repairs use the CLI session and its default model. The standalone terminal remains independent.

The provider's plan, usage limits and any enabled overage charges apply. ALOHA’s API budget only covers metered proxy requests. **Sign out** pauses account runs for the whole site until someone signs in again. Switching back to **Use configured adapter** explicitly restores the previous adapter and its billing settings.

The CLI stores its session in the site's agent home, outside the app repository. Anyone with Studio terminal access can use that session. Only connect accounts on trusted installations and protect Cloudron backups. The AI profile export does not include CLI session files.

## Check an existing site before publication

Choose **History → Hold live version** before making large edits. Run **Site & Access → Test and repair with AI**. In History, **Publish & hold** checks a saved version and switches live code while keeping your draft and current database. **Release hold** resumes normal publication for future changes. [Read about holds and data compatibility](docs/aloha-review.md#hold-a-live-version).

[Local Firefox checks](docs/aloha-review.md#ui-tests-available-to-agents) run at six widths, even without a UI plan. With an AI account selected, screenshots of test pages go to the signed-in provider for visual review. They can include static content and fixtures. Provider usage limits apply. Keep sensitive data out of test pages. Older plans expecting two submissions need updating.

Local release checks run without a Kernbox connection. The [optional Kernbox VM](docs/aloha-review.md#automated-kernbox-release-checks) has separate credentials for creating and deleting guests.

## Documentation

- **[Architecture & Security Specification](docs/architecture.md)** — Dual-origin `httpPorts` isolation, runtime privilege separation, proxies, `aloha.*` bridges, and Cloudron 10+ packaging.
- **[Design System & UI Kit](docs/design-system.md)** — Zero-build CSS token contract (`theme.css`), component catalog with `data-aloha` picker labels, 5 presets, and WCAG/CDN lints.
- **[UX Study](docs/ux-study.md)** — Personas, jargon-free vocabulary mapping, 4-tab IA, user journeys, and self-healing trust patterns.
- **[Interactive UX Prototype](docs/ux-prototype.html)** — Static interactive UI walkthrough.
- **[Roadmap](ROADMAP.md)** — Completed & upcoming milestones.
- **[Credits & Inspiration](CREDITS.md)** — Full attribution to André Staltz, OpenResty, Lapis, HTMX, Alpine.js, Cloudron, Kernbox, KernDesk, and ACP.

---

## Local Development & Verification

Prerequisites: Node.js 22+ (24 LTS in Docker/CI), OpenResty + LuaJIT + LuaRocks (`lapis`, `lsqlite3`, `etlua`, `pgmoon`), `sqlite3`, `zstd`, `git`.

```bash
npm ci
node node_modules/playwright-core/cli.js install --with-deps firefox
npm run typecheck
npm test
npm run build
npm run cloudron:verify
```

Start locally (dev mode with local sign-in):

```bash
ALOHA_DEV_AUTH=1 ALOHA_DATA_DIR=./data ALOHA_RUN_DIR=/tmp/aloha-run npm run start
# Studio UI:  http://127.0.0.1:3000/_studio/
# Live Site:  http://127.0.0.1:3001
```

Install on Cloudron 10+ via Community App Catalog:

```text
https://raw.githubusercontent.com/patattzel/ALOHA/main/CloudronVersions.json
```
