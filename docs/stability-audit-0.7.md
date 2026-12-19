# Stability audit · ALOHA Studio 0.7.0

19 December 2026 · Local Linux, Node 24, OpenResty, SQLite and Playwright Firefox. The objective was to protect a published app during edits, test failures, account changes and upgrades. This is a release engineering review, not a third-party security certification.

## Findings and changes

| Finding | Change | Verification |
| --- | --- | --- |
| A failed preview worker could mark an otherwise healthy Cloudron installation unhealthy. | Cloudron health depends on the launcher and live worker. Report preview status separately and try to bring a stopped preview worker back. | Stopped the preview worker during the upgrade exercise. The next health check reported both workers up. |
| A full SQLite restore copied over the active file and removed its WAL before replacement. | Check for an exact integrity result, stop workers, checkpoint the old WAL and rename a verified file in the same directory. Fail on a busy database. | The portal test recovers a previous SQLite snapshot and checks that a later row disappears. Code-only restore retains the row. |
| A normal login redirect could leave the intercepted browser route. | Re-enter the socket handler for local navigation redirects, including the internal HTTP form of the synthetic hostname. Reject external destinations and unsupported redirects. | The member login at 390 px reproduced the original failure and passed after the fix. |
| Browser icon requests could trigger a model repair for an app without an icon route. | Ignore automatic favicon and touch-icon probes in self-healing. | A synthetic missing-icon event returns without starting an agent. |
| A passing layout could still lose workflows. | Compare control counts, routes, explicit test definitions and sampled screenshots against the published version. Make workflow protection opt-in. | Regression policy, failed drafts, mobile comparisons and private report persistence are covered in the quality tests. |
| Remote clients could otherwise gain broad editing authority. | Require a separate revocable MCP token, reject foreign origins and unlisted tools, and require both opt-in and a live hold for repair. | Requests without a token, an invalid origin, a publish call, unheld repair and revoked credentials are rejected. |

## Upgrade exercise

Started the v0.6.1 server with a temporary data directory and a held public version. Saved a separate unfinished view and a sentinel row in live SQLite. Stopped the old process, started v0.7.0 on the same data and verified the published commit, hold, draft and database row. Ran a passing draft check and a deliberately oversized mobile layout. All 164 sampled HTTP responses during checks returned 200 and the original main content. Request-specific CSRF tokens and the temporary Studio port were excluded from comparison.

The test covers live traffic during draft checks. It does not claim that a Cloudron container update or a **full data restore** is interruption-free. Both restart workers. Back up before updating, schedule full restores during quiet periods and verify that older code remains compatible with the current schema.

## Reproduction and remaining limits

Run the [local build and tests](../README.md#local-development--verification), then run the optional WebKit terminal test from the README. The suite includes actual browser interaction, safe release and restart tests, a capped AI repair loop with local provider fixtures and an existing-site MCP test. The ChatGPT, Claude and Antigravity fixtures exercise the CLI protocols without sending real credentials. Provider availability and billing were not tested. The external Kernbox VM test requires separate credentials.

- Firefox uses synthetic data. A first comparison adds an isolated replay and can take longer. Use explicit journeys for business rules. A large visual difference is a review signal.
- A fresh SQLite database cannot prove compatibility with a populated production schema or PostgreSQL. Check migrations with a private Cloudron clone and a backup.
- The live worker readiness probe is separate from the browser check on the exact candidate. An app-specific failure that depends on production data can still occur.
- The Studio and live app can share an origin on Cloudron. Restrict Studio users, treat deployed scripts as trusted and avoid running arbitrary unreviewed code on a sensitive installation.
- Screenshot retention is limited to the current report and reference data. Older backups and downloaded reports can still contain images. Review sensitive static content before connecting an account.
