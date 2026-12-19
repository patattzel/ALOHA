# ALOHA Studio — Architecture & Cloudron Specification

This document specifies the optimized architecture for running **André Staltz’s ALOHA Stack** (**A**gents, **L**apis/Lua, **O**penResty, **H**TMX, **A**lpine.js) as a **Cloudron 10+ Community App** tailored for **non-programmers**, with strong security boundaries, Code + Database versioning, native Cloudron features (backup/restore, mail, databases, SSO), and free choice of LLM CLI.

---

## 1. Fundamental Deployment Decision: 1 Site = 1 Cloudron Installation

Cloudron itself is already a rock-solid multi-app orchestrator. Following the proven Cloudron pattern used by WordPress, Ghost, and LAMP, **each Cloudron installation hosts exactly one ALOHA web application together with its Studio**.

### Why 1 Site per Installation Wins on Cloudron

| Dimension | 1 Site per Cloudron Installation (Selected) | Multi-Site Hub inside 1 Container |
| --- | --- | --- |
| **Backup, Restore & Staging Clone** | **Granular & native:** 1-click Cloudron Restore or Clone affects *only* this site (code, Git, DB, uploads, mail config). | Restoring a Cloudron backup rolls back *all* sites at once, causing data loss on unrelated sites. |
| **Email (`sendmail` & `recvmail`)** | **1:1 native:** Every site gets its own configurable sender & inbox address in Cloudron (e.g. `club@example.com`, `tickets@example.com`). | All sites share a single mailbox; routing incoming `recvmail` across sites is brittle. |
| **Database (`SQLite` + `PostgreSQL 18`)** | Dedicated SQLite WAL file *or* dedicated Cloudron PostgreSQL 18 database (`pgvector`, `postgis`) automatically backed up per site. | Complex manual schema/tenant separation; hard to restore one site cleanly. |
| **Isolation & Complexity** | **Docker container boundary per site** provided by Cloudron. Inside the container, four fixed Linux accounts separate Studio, live, CLI and testing. | Requires a custom multi-tenant UID pool, root spawner daemon, per-tenant quotas, and larger blast radius. |
| **Disk & RAM Footprint** | **0 extra disk** for base OS/OpenResty/CLIs (Docker layers are shared across installs). Idle RAM is **~50–90 MiB** per site (CLI agents only run during active prompts). | Lower base RAM only at 20+ tiny throwaway sites. |
| **Cloudron Dashboard & Access** | Each site appears as its own dashboard tile with native Cloudron domain, Let’s Encrypt TLS, memory cap, and user/group access rules. | Requires custom multi-domain routing and custom multi-tenant RBAC. |

### Mitigating Multi-Install Friction
- **Zero Repeated Key Setup:** Built-in **1-Click Encrypted AI Profile Export/Import** copies your LLM CLI selection, model tiering, and budget defaults to any new ALOHA installation in ~5 seconds — or point all installations to a single Cloudron-hosted **LiteLLM / Ollama** endpoint.
- **Pluggable `RuntimeBackend` Interface:** Process execution is abstracted behind a clean interface (`NativeIsolatedRuntime` by default) so an optional `unkernel` Wasm-Linux sandbox backend can be added later without changing upper layers.

---

## 2. System Architecture & Security Boundaries

```mermaid
flowchart TB
    Creator["Site Owner / Non-Programmer (Browser / PWA)"]
    Visitors["Site Visitors (Public, Password, or Cloudron Team)"]

    subgraph Cloudron["Cloudron 10+ Reverse Proxy (Automatic TLS + Domains)"]
        StudioOrigin["Primary Origin (Port 3000): studio-site.example.com (Cloudron OIDC)"]
        LiveOrigin["Secondary httpPorts Origin (Port 3001): site.example.com (Isolated Origin!)"]
    end

    Creator -->|"HTTPS + WS (OIDC __Host- Cookie)"| StudioOrigin
    Visitors -->|"HTTPS (Zero Studio Cookies!)"| LiveOrigin

    subgraph Container["Cloudron Container (cloudron/base:6.0.1, --read-only rootfs)"]
        subgraph ControlPlane["User: cloudron (UID 1000) — Control Plane & Security Gateways"]
            OIDC["Cloudron OIDC Auth + Site Access Gate"]
            Vault["AES-256-GCM Secret Vault (/app/data/studio/vault.enc)"]
            LLMProxy["Credential-Injecting LLM Proxy (Ephemeral Tokens + Budget & Rate Limits)"]
            SSRFProxy["SSRF-Safe Outbound HTTP Proxy (Blocks RFC1918 / Loopback / Cloudron LAN)"]
            MailBridge["Cloudron Mail Bridge (sendmail SMTP + recvmail IMAP -> /_hooks/mail)"]
            AgentOrch["Agent Orchestrator (ACP + CLI Adapters + Serialized Lock)"]
            Loops["Self-Heal Watcher & Post-Commit Auto-Reviewer (Circuit Breaker)"]
            TimeMachine["Time Machine (Audit-Git + zstd SQLite/PG Snapshots)"]
            AppRouter["Preview / Live Router (Atomic Commit Switch + Browser Error Injector)"]
        end

        Launcher["Minimal Privilege Launcher (/run/aloha/launcher.sock, no network sockets)"]

        subgraph AppSandbox["Launcher-managed processes (separate Linux accounts)"]
            OpenRestyLive["OpenResty + Lapis 1.20 (Published Live, Unix Socket)"]
            OpenRestyPreview["OpenResty + Lapis 1.20 (Preview, lua_code_cache off, Unix Socket)"]
            AgentCLI["Short-Lived Agent CLI Process (claude / codex / gemini / opencode / ACP)"]
            AppDB["SQLite WAL (/app/data/app/data/app.db) or Cloudron PostgreSQL 18"]
        end
    end

    StudioOrigin --> OIDC
    LiveOrigin --> AppRouter
    AppRouter -->|"Unix Socket (0660 aloha-app:cloudron)"| OpenRestyLive
    AppRouter -->|"Preview Socket"| OpenRestyPreview
    AgentOrch --> Launcher
    Launcher -->|"setpriv --reuid=2001 --no-new-privs"| AgentCLI
    AgentCLI -->|"Ephemeral Run Token ONLY (Never real API keys!)"| LLMProxy
    OpenRestyLive -->|"aloha.mail / aloha.http"| MailBridge
    OpenRestyLive -->|"SSRF-filtered"| SSRFProxy
    OpenRestyLive -->|"APP_ERROR JSON"| Loops
    Loops --> AgentOrch
    AgentOrch --> TimeMachine
```

### Dual-Origin Isolation via Cloudron `httpPorts`
- **Studio (`httpPort: 3000`)** runs on the primary Cloudron domain (required for Cloudron’s OIDC callback registration) and holds the authenticated `__Host-` session cookie.
- **Live & Preview Site (`httpPorts: LIVE_DOMAIN`, `containerPort: 3001`)** runs on a **strictly separate browser origin** (e.g. `club.example.com` vs. `studio-club.example.com`).
- **Security payoff:** Even if an AI-generated page contains an XSS bug or untrusted user input, it can **never** read Studio OIDC cookies, call Studio APIs, or trigger agent runs.

---

## 3. Defense-in-Depth Security Model

Running AI-generated web code for non-programmers requires strict, automatic guardrails:

1. **Container privilege separation:**
   - `cloudron` (UID 1000) owns `/app/data/studio/` (`0700`): the AES-256-GCM Secret Vault, OAuth tokens, Cloudron SMTP/IMAP credentials, LLM proxy, and Studio server.
   - Live OpenResty runs as `aloha-app` (UID 2000). CLI agents run as `aloha-agent` (2001). Preview uses UID 2002 with group 2001. Disposable OpenResty and Firefox run as `aloha-test` (2002). The launcher clears supplementary groups.
   - Studio storage is private to the control plane. Account sessions belong to the agent user in `/app/data/agent-home/`. Processes and users with agent shell access share those credentials.
2. **Zero-Secret-Exposure Credential-Injecting LLM Proxy:**
   - Agent CLI subprocesses **never** receive real `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, or `GEMINI_API_KEY` values in their environment.
   - When an account is selected, Studio checks the CLI login before each attempt and skips the LLM proxy, API credentials and provider-specific model overrides. Authentication failures stop the run. Provider limits apply to subscription usage.
   - For API runs, the Control Plane mints an ephemeral token (`aloha_run_<random>`) and points `ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL` / `GEMINI_API_BASE` to the local proxy.
   - The proxy swaps the ephemeral token for the decrypted key in memory on outbound requests — simultaneously enforcing **model allowlists, rate limits, and hard daily cost budgets**.
3. **< 20 ms Pre-Serve Lua Gate & Safe Mode:**
   - Before any edited `.lua` or `.etlua` file is committed or served, a fast validation gate runs:
     - `luajit -bl` syntax verification (prevents broken saves from triggering 500s).
     - Strict rejection of precompiled LuaJIT bytecode (`\x1bLJ` header, protecting against LuaJIT bytecode sandbox escapes).
     - Static policy checks in **Safe Mode** (default; developers may opt into *Power Mode*): blocks `ffi`, `os.execute`, `io.popen`, unescaped `<%- %>` output, and dynamic SQL concatenation in `db.query` and `db.select`. Fixed string literals can be joined with `..`. Pass values separately, e.g. `db.query("SELECT * FROM users WHERE name LIKE ?", "%" .. term .. "%")`. Use a fixed query per supported sort order. This token check cannot prove that arbitrary SQL construction is safe.
   - Safe Mode removes `ffi`, `os.execute`, and `io.popen` from the Lua runtime globals and exposes safe platform bridges instead.
4. **SSRF-Safe Outbound Networking:**
   - Outbound HTTP requests from both the ALOHA app and agent CLIs route through an internal SSRF-filtering proxy (same numeric IPv4/IPv6 validation philosophy as Kernbox), blocking loopback, RFC1918, link-local/cloud metadata (`169.254.169.254`), IPv6 ULA, and Cloudron Docker subnets by default (with optional admin allowlist entries for e.g. a local Cloudron Ollama service).

---

## 4. Native Cloudron Addons & `aloha.*` Platform Bridges

Instead of asking an LLM to hand-roll fragile authentication, raw SMTP sockets, or cron hacks, ALOHA Studio provides minimal, audited Lua modules (`require("aloha.*")`) backed by local Unix-socket RPCs to the Control Plane (so raw Cloudron addon credentials never enter `aloha-app`):

| Cloudron Addon | Lua Bridge / Hook | What Non-Programmers Can Ask the AI |
| --- | --- | --- |
| **`sendmail`** | `aloha.mail.send({ to, subject, text, html })` | *“Send a confirmation email whenever someone signs up.”* (Uses Cloudron’s configured From-address, SPF/DKIM/DMARC, and built-in rate limits.) |
| **`recvmail`** | `POST /_hooks/mail` (pushed by Control Plane IMAP watcher) | *“When someone emails `tickets@example.com`, automatically create a ticket and save attachments.”* |
| **`localstorage` / `postgresql`** | `lapis.db.sqlite` (default) or `lapis.db.postgres` (`CLOUDRON_POSTGRESQL_URL`) | Zero-config SQLite WAL by default; opt-in PostgreSQL 18 with `pgvector` & `postgis` for larger or AI-search apps. |
| **`oidc`** | Site Access Gate + trusted headers (`X-Aloha-User`, `X-Aloha-Email`, `X-Aloha-Groups`) | 1-click access modes: *Only Me*, *Cloudron Team/Groups*, *Password Protected*, or *Public*. |
| **`scheduler`** | `aloha.cron.register(name, schedule, path)` | *“Email me a weekly summary every Monday at 08:00.”* |
| **SSRF Proxy** | `aloha.http.request(...)` | Safe outbound webhooks and API calls without SSRF risk. |

All available bridges and rules are documented automatically in the app’s `AGENTS.md`.

---

## 5. Bring Your Own LLM CLI (ACP + Headless Adapters)

To let every user choose their preferred AI CLI and subscription without vendor lock-in:

1. **Primary Standard — ACP (Agent Client Protocol):**
   - Native JSON-RPC client over stdio giving structured streaming thoughts, file-edit summaries, permission hooks, and session continuation — translated directly into plain-language UI activity cards.
2. **Built-in Headless CLI Adapters:**
   - **OpenCode** *(pre-installed in Docker image)*: `opencode run --format json -m <provider/model>` — works out of the box on minute 1 with 75+ providers (Anthropic, OpenAI, Google, OpenRouter, DeepSeek, Mistral, and local Cloudron **Ollama / LiteLLM**).
   - **Claude Code**: `claude -p --output-format stream-json --verbose`
   - **OpenAI Codex CLI**: `codex exec --json --skip-git-repo-check --sandbox workspace-write`
   - **Google Gemini CLI**: `gemini -p --output-format stream-json` (or native ACP)
   - **Custom CLI / ACP Template**: Configurable command template stored in `/app/data/studio/agents.json` for Goose, Pi, Qwen Code, or custom wrappers.
3. **Read-Only Rootfs CLI Management (`/app/data/tools/`):**
   - Admins can install or update `claude`, `codex`, `gemini`, or ACP bridges in 1 click directly into `/app/data/tools/` without waiting for a new Docker image.
   - Supports both **API Keys** (AES-256-GCM Vault) and **OAuth / Device-Code subscription logins** via a clean browser modal.

---

## 6. Versioning: Code + Database Time Machine

Pure Git rollbacks break web apps whenever database schemas or rows diverge. ALOHA Studio pairs **Staltz’s Audit-Only Git** with **atomic database snapshots**:

- Every change produces a local Git commit in `/app/data/app/repo/` annotated with structured trailers:
  ```text
  feat: Add date filter and open-slot counter

  Agent: claude-code
  Model: claude-sonnet-4-6 (effort: medium)
  Trigger: user-prompt
  Snapshot-DB: snap_20261214_141108.sqlite.zst
  Cost-USD: 0.04
  ```
- Atomic snapshots via SQLite Online Backup (`VACUUM INTO` + `zstd`) or `pg_dump -Fc` (for PostgreSQL), retained in a bounded ring buffer (e.g. last 50 checkpoints + daily milestones).
- **2-Way Non-Programmer Restore:**
  1. **Design & Features Only (Recommended):** Restores files (`git checkout <sha> -- .`) while preserving all user-submitted database records.
  2. **Full Rollback (Code + Data):** Atomically swaps both Git worktree and database snapshot.
- **2-Tier Backup Safety Net:** Instant per-prompt rollback inside ALOHA Studio *plus* full disaster-recovery backup, restore, and staging-clone at the Cloudron level.

---

## 7. Live releases and feedback

See [ALOHA design review and operations](aloha-review.md) for the runtime contract, test commands and limitations.

- A preview token selects the editable repository. Visitor requests always use the active live socket. Safe requires Publish. Turbo starts a release automatically after a checkpoint.
- [Release checks](aloha-review.md#automated-kernbox-release-checks) run on the exact Git tree with isolated SQLite before publication. With Kernbox configured, Firefox and a disposable VM must pass.
- Studio stages the selected Git archive in the inactive directory under `published/`. After validation a separate OpenResty process serves the candidate. A successful homepage probe and any declared browser tests precede the switch. The previous socket can finish outstanding requests before its directory is reused.
- Studio serializes agent runs and checkpoint operations within one process. Terminal clients can still write directly. After a quiet period the watcher checks preview and checkpoints eligible changes. A CLI write sequence has no explicit transaction boundary.
- Preview errors are diagnostic. Live failures can start a repair on a clean published checkout. Repairs have a cooldown of 30 seconds and a limit of three attempts per fingerprint in 15 minutes. Failed third attempts request a code-only restore. The fallback is the prior publication, which may also contain defects.
- Post-save static review is enabled by default. AI review is opt-in and uses the existing agent adapter, queue and budget. Approval of a revision by the reviewer is never a prerequisite to serving it in Turbo.

---

## 8. Cloudron 10+ Packaging Blueprint

### Draft `CloudronManifest.json`

```json
{
  "id": "org.alohastudio.cloudronapp",
  "title": "ALOHA Studio",
  "tagline": "Build & host self-healing live web apps with your favorite AI CLI",
  "version": "0.1.0",
  "manifestVersion": 2,
  "minBoxVersion": "10.0.0",
  "httpPort": 3000,
  "httpPorts": {
    "LIVE_DOMAIN": {
      "title": "Live App Domain",
      "description": "Dedicated origin for serving your ALOHA web app isolated from Studio OIDC cookies",
      "containerPort": 3001,
      "defaultValue": "app"
    }
  },
  "healthCheckPath": "/health",
  "memoryLimit": 1073741824,
  "addons": {
    "localstorage": {},
    "oidc": {
      "loginRedirectUri": "/auth/callback",
      "logoutRedirectUri": "/"
    },
    "sendmail": {},
    "recvmail": {},
    "postgresql": { "optional": true }
  },
  "tags": ["ai", "nocode", "aloha", "openresty", "lapis", "agents"]
}
```

### Container & `/app/data` Layout (100% Native Cloudron Backup Compatible)

- **Base Image:** `cloudron/base:6.0.1` (Ubuntu 24.04) with official OpenResty APT packages, LuaRocks (`lapis >= 1.20`, `lsqlite3`, `lua-resty-http`), Node.js 24 LTS, Git, `sqlite3`, `zstd`, pre-bundled OpenCode, vendored HTMX 2.x & Alpine.js 3.x starter assets, and pre-created `aloha-app` (UID/GID 2000).
- **Persistent `/app/data` Layout:**
  - `/app/data/studio/` (`0700 cloudron:cloudron`) — `vault.enc`, `config.json`, `agents.json`, `tools/` (installed CLIs), `snapshots/` (zstd DB checkpoints), `events.db` (error queue, budget & audit ledger).
  - `/app/data/app/` (`0751 cloudron:aloha-app`) — `preview/` (isolated preview), `checks/` (disposable release checks), `repo/` (app workspace and `AGENTS.md`), `published/` (blue and green release directories), `data/app.db` (SQLite WAL), `uploads/`.
  - `/app/data/env.sh` — Optional Cloudron admin overrides (daily budget caps, allowed internal hosts such as local Ollama, memory/process limits).
- **Distribution:** Cloudron 10+ Community App catalog via `CloudronVersions.json` served directly from GitHub (`https://raw.githubusercontent.com/patattzel/ALOHA-Studio/main/CloudronVersions.json`) with prebuilt multi-arch GHCR images (`ghcr.io/patattzel/aloha-studio:<version>`).
