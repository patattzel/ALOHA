# Roadmap

## Phase 0 · Concept, Architecture & UX Study (Completed)

- Analyze André Staltz’s ALOHA Stack (`aloha-stack.html` & `ALOHA.md`) and adapt it cleanly to Cloudron 10+ constraints (`--read-only` rootfs, unprivileged containers, native backups, and addons).
- Evaluate **1 Site = 1 Cloudron Installation** vs. Multi-Site Hub and standardize on the Cloudron-native 1-site-per-installation model (granular backup/restore/clone, dedicated `sendmail`/`recvmail`, dedicated DB, Docker-level isolation).
- Define defense-in-depth security model: Dual-Origin `httpPorts` separation, 2-user container isolation (`cloudron` vs. `aloha-app`), Credential-Injecting LLM Proxy, SSRF proxy, and < 20 ms pre-serve Lua syntax & security gate.
- Complete non-programmer UX study ([`docs/ux-study.md`](docs/ux-study.md)) and clickable interactive prototype ([`docs/ux-prototype.html`](docs/ux-prototype.html)).

---

## Phase 1 · Core Cloudron 10+ MVP (Next)

- **Cloudron Packaging Foundation:** `Dockerfile` on `cloudron/base:6.0.1` (Ubuntu 24.04 + official OpenResty APT repo + Lapis 1.20+ + SQLite WAL + Node.js 24 + Git + zstd + vendored HTMX 2 & Alpine.js 3), `CloudronManifest.json` (`localstorage`, `oidc`, `sendmail`, `recvmail`, `httpPorts`), `start.sh`, and `CloudronVersions.json` workflow.
- **2-User Privilege Separation:** Minimal process launcher (`cloudron` control plane vs. `aloha-app` UID 2000 `--no-new-privs` for OpenResty and temporary CLI agent runs) with private Unix sockets under `/run/aloha/`.
- **Dual-Origin Routing & Publishing:** Separate Studio origin (`httpPort: 3000`, Cloudron OIDC) and Live App origin (`httpPorts: 3001`, atomic symlink switch between Preview and Published commits, plus smart default Safe Mode vs. Turbo-ALOHA).
- **Security & Secret Boundaries:** AES-256-GCM Secret Vault (HKDF-SHA256), **Credential-Injecting LLM Proxy** (ephemeral per-run tokens, real-time cost tracking, daily budget caps), SSRF-filtering outbound proxy, and < 20 ms `luajit -bl` + static security pre-serve gate (rejecting LuaJIT bytecode & dangerous primitives in Safe Mode).
- **Bring-Your-Own-CLI Layer:** ACP client + pre-installed **OpenCode** adapter + 1-click `/app/data/tools/` installer/updater for **Claude Code**, **OpenAI Codex CLI**, and **Google Gemini CLI** (API keys, OAuth/device-code login, and encrypted AI profile export/import).
- **Studio UI v1 & Time Machine:** Guided 3-step onboarding wizard, Split-Screen Studio (plain-language activity cards + live preview), Audit-Git commits with model/cost metadata, atomic SQLite snapshots, and 2-way restore (*Design & Features only* vs. *Full incl. Data*).

---

## Phase 2 · Autonomous ALOHA Loops & Non-Programmer UX Polish

- **Hardened Self-Healing Watcher:** Unified `APP_ERROR <json>` ingestion (OpenResty/Nginx 5xx, Lua exceptions, auto-injected browser `POST /__errors` without PII/cookies), fingerprint deduplication, serialized per-app lock, and **Circuit Breaker** (automatic rollback to last known-good commit after 3 failed heal attempts).
- **Post-Commit Auto-Reviewer:** Configurable low-cost review model tier (`[auto-review]` commits, loop prevention, plain-language security summaries).
- **Click-to-Edit Visual Inspector:** Hover/click element picker in the live preview injecting route, CSS selector, and DOM context as a chip into the Studio chat.
- **Data & Mail Inspector:** Airtable-style SQLite/PostgreSQL table viewer (search, inline edit, CSV import/export) + Cloudron `sendmail` / `recvmail` activity feed & incoming-mail webhook (`/_hooks/mail`).
- **Cloudron Platform Bridges (`aloha.*`):** Safe Lua helper modules for `aloha.mail`, `aloha.auth`, `aloha.cron`, `aloha.db`, and `aloha.http`, documented automatically in `AGENTS.md`.
- **Expert Mode Drawer:** Opt-in code viewer/editor, Git diff viewer, `AGENTS.md` editor, and raw CLI stream inspector.

---

## Phase 3 · Ecosystem, PostgreSQL & Optional Isolation Backends

- **Optional Cloudron PostgreSQL 18 (`pgvector`/`postgis`) & Redis Addon Support:** One-click switch from SQLite WAL to Cloudron PostgreSQL with `pg_dump` Time Machine snapshots.
- **Standalone Export & Portability:** 1-click `.zip` / `.aloha.tar.gz` export (complete runnable OpenResty + Lapis + Dockerfile + database bundle — zero vendor lock-in) and optional Git remote push (GitHub/Forgejo/Gitea).
- **Pluggable `RuntimeBackend` Interface:** Keep the runner abstracted so an optional `unkernel` Wasm-Linux execution backend can be enabled in the future for untrusted/public-sandbox deployments.
- **Cloudron Community App Release:** Automated GHCR builds, `CloudronVersions.json` catalog updates, and end-to-end verification of backup, restore, and staging-clone drills on Cloudron 10+.
