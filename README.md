# ALOHA Studio for Cloudron

> **Status:** Concept, Architecture & UX Study — ready for Phase 1 implementation.

**ALOHA Studio** brings **André Staltz’s ALOHA Stack** (**A**gents, **L**apis/Lua, **O**penResty, **H**TMX, **A**lpine.js) to **Cloudron 10+** as a **Community App** for **non-programmers and web developers** — with **bring-your-own LLM CLI**, **defense-in-depth security**, **Code + Database Time Machine versioning**, and **100% native Cloudron backups, mail, databases, and SSO**.

---

## Core Idea: 1 ALOHA Site = 1 Cloudron Installation

Instead of building a complex multi-tenant site farm inside a single container, **each Cloudron installation hosts one ALOHA web app plus its built-in Studio** — just like WordPress, Ghost, or LAMP on Cloudron:

- **100% Granular Cloudron Backup, Restore & Cloning:** Restoring or cloning a site to staging affects *only* that single site (code, Git history, database, uploads, and mail config) with zero collateral impact on other sites.
- **Full Native Cloudron Addons per Site:** Dedicated `sendmail` & `recvmail` email address (send *and* receive mail directly in your app!), optional **PostgreSQL 18** (with `pgvector`/`postgis`) alongside zero-config **SQLite WAL**, **OIDC SSO**, and **Scheduler**.
- **True Container Isolation + Minimal Complexity:** Docker/Cloudron isolates sites from each other automatically. Inside each container, just **2 fixed Linux users** (`cloudron` for Studio/Vault/Proxies and `aloha-app` for OpenResty + temporary agent CLI runs) keep secrets and credentials strictly unreachable from AI-generated code.
- **Zero-Build Instant Live (`lua_code_cache off`):** Every saved `.lua`, `.etlua`, or `static/` file is live on the next HTTP request with no build steps, no bundlers, and no container restarts.
- **Bring Your Own LLM CLI:** First-class **ACP (Agent Client Protocol)** support plus built-in adapters for **OpenCode** (pre-installed, 75+ providers including local Cloudron Ollama/LiteLLM), **Claude Code**, **OpenAI Codex CLI**, **Google Gemini CLI**, and custom CLI templates.
- **Visual and developer workflows:** Plain-language Split-Screen Studio, **Click-to-Edit** visual element picker, **Airtable-style Data & Mail Inspector**, **2-Way Time Machine** (restore design/code only *or* code + database snapshot), budget guardrails, and a **Code** workspace for editing CSS and `AGENTS.md`, comparing changes, and inspecting the generated HTML, example Lua and CLI activity.

---

## Try the Studio

Download [docs/ux-prototype.html](docs/ux-prototype.html) and open it in a modern browser. Everything needed for the demo is embedded in the file.

- In **Design**, choose **Click to edit**, select the event banner and ask `Change title to "Club Day"`. Sign up for a shift and check the result in **Data & Mail**.
- In **Code** (`</>`), change `--action` in `static/style.css`. The preview updates while you type. Save with Ctrl/⌘ + S, then compare the working copy with the published design in **Changes**.
- In **Time Machine**, try restoring only the design. Check that your signup is still there. Full restore replaces the records too and asks for confirmation.

The prototype runs in memory. Reloading resets the session. Use sample data only. The CSV and demo ZIP downloads work locally. AI responses, checks, mail, access controls, publishing and CLI activity are simulations. The ZIP contains example files and data, without the Cloudron runtime.

## Documentation

- **[Architecture & Security Specification](docs/architecture.md)** — 1-site-per-install architecture, dual-origin `httpPorts` isolation, 2-user privilege separation, Credential-Injecting LLM Proxy, SSRF protection, `aloha.*` Cloudron bridges (`sendmail`/`recvmail`, DB, auth, cron), self-healing circuit breaker, and Cloudron 10+ packaging (`CloudronManifest.json` & `CloudronVersions.json`).
- **[UX Study](docs/ux-study.md)** — Personas, jargon-free vocabulary mapping, 4-tab information architecture, 5 end-to-end user journeys, self-healing trust patterns, mobile layout, and anti-patterns.
- **[Interactive UX Prototype](docs/ux-prototype.html)** — Self-contained clickable HTML prototype (open directly in any browser to test onboarding, Click-to-Edit, self-healing simulation, Time Machine 2-way restore, Data & Mail inspector, and developer tools).
- **[Roadmap](ROADMAP.md)** — Phased implementation plan from Phase 1 Cloudron MVP to full ecosystem release.
- **[Credits & Inspiration](CREDITS.md)** — Full attribution to André Staltz, upstream open-source projects, and Cloudron architecture references.

---

## Credits & Inspiration

ALOHA Studio builds directly on the ideas and work of:

- **André Staltz (André Medeiros)** — Creator of the **ALOHA Stack** ([`staltz.com/aloha-stack.html`](https://staltz.com/aloha-stack.html) & [`staltz.com/ALOHA.md`](https://staltz.com/ALOHA.md)), whose vision of zero-build live OpenResty/Lapis/HTMX/Alpine.js apps, audit-only Git, self-healing error watchers, and post-commit AI review inspired this project.
- **OpenResty**, **Lapis** (Leaf Corcoran), **HTMX** (Big Sky Software), and **Alpine.js** (Caleb Porzio) — The fast, zero-build runtime stack at the heart of ALOHA.
- **Cloudron** ([`cloudron.io`](https://www.cloudron.io)) — Self-hosting platform, Community App `CloudronVersions.json` specification, OIDC, mail (`sendmail`/`recvmail`), PostgreSQL, and backup infrastructure.
- **Agent Client Protocol (ACP)** and the open coding-agent CLI ecosystem (**OpenCode**, **Claude Code**, **OpenAI Codex CLI**, **Google Gemini CLI**, **Goose**, **Pi**).
- **Kernbox** ([`patattzel/kernbox`](https://github.com/patattzel/kernbox)) & **KernDesk** ([`patattzel/kerndesk`](https://github.com/patattzel/kerndesk)) — Cloudron `--read-only` container security patterns (AES-256-GCM Secret Vault, SSRF-safe proxy, OIDC SSO, `setpriv --no-new-privs` privilege separation, and `CloudronVersions.json` publishing).

See [CREDITS.md](CREDITS.md) for full details and references.
