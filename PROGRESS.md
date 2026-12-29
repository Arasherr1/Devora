# Devora checkpoint · DEVORA-FOUNDATION-001

Private origin Arasherr1/Devora had no refs. Bootstrap e64a1ef on main contains only README. All implementation on dev/DEVORA-FOUNDATION-001. No merge or deployment.

Phase 0 recorded architecture, constraints, threats and phase gates. Local environment has Node 24, pnpm 11, Chromium and rootless Docker. Go 1.26 installed separately. No /dev/kvm. Docker accepted limits but a probe saw shared cgroup limits. Only trusted fixture execution is allowed. No production credentials, paid inference or GPU requested.

Phase 1 in progress. Next verify locked install and test PostgreSQL migrations, sessions and lifecycle. CI pending the development PR.

Foundation milestone after 989fda7, draft [PR 1](https://github.com/Arasherr1/Devora/pull/1). PostgreSQL 17.12 via rootless Compose and embedded PGlite each passed two consecutive migrations. Fixed missing local data parent on first run. Local development session, static template allocation, file listing and /health exercised through the real Fastify process. Docker adapter tested independently with a trusted fixture. Intelligence 0d54557 adds explicitly simulated review tasks. Integration, CI and negative tests still pending.

Core and Studio integration after 8d76615 and f4ed3d0. Five API scenarios passed separately on PGlite and PostgreSQL 17, including independent users, origin and CSRF rejection, concurrent writes, agent approval, revocation, capacity, cancellation, idle suspension and recovery. The opt-in scripts/verify-compute.ts passed with the local Go process and real Docker image: session → create Node template → initial commit → save → Git diff and commit → WebSocket PTY → Node server → private preview → offline agent approval/read-back → suspend → preview denied → resume and read. No repository clone or external inference in that test. Mobile typecheck, policy tests and two Metro exports passed. This is not an installed device test. CI and GitHub App validation remain open.

At 030e02d and 1c2f8db the Docker integration (including HTTP/WS preview, tar import, PTY reconnect, resource checks) and two real Chromium storage workflows passed locally. SDK 58 replaces 56 after a high-severity CLI dependency report. Patched fingerprint minimatch clears the two remaining moderate advisories. Local pnpm audit reports no known vulnerabilities. Administrative controls, GitHub App snapshot path, LSP gate and CI are being integrated. A 200-account simulation ran with no failed GETs. See docs/testing/capacity.md for scope and limits.

## Continuation from main 85b6d59

PRs 1–3 had already merged before this session. The private main tree bfeb024 and commit 85b6d59 were verified via the authorized GitHub connector because direct HTTPS Git returned 404. Continued on dev/studio-continuity without bootstrapping main. Node 24.22.3, pnpm 11.25.0, Go 1.26.12, Chromium and Docker 29.9.2 are available. No KVM device. Locked installation succeeded. Baseline formatting check failed on three browser preview files. The existing preview builder also modifies tracked source while building.

Reopened phase 0 for inventory and restored developer onboarding. Next acceptance checks cover a local sample-data demo with no upload or external requests, a normal build with the demo disabled, conflict-safe mobile edits, scoped language diagnostics, Intelligence permissions, real database recovery and CI. Treat all preceding results as historical until repeated. No release or hosted Space is authorized.

### Phase 4 and 12 · local browser demo

[Draft PR 4](https://github.com/Arasherr1/Devora/pull/4) opened at f261ad4. CI run 52559286834 reproduced the three formatting failures. Replaced the source-mutating builder with distinct Vite modes, shared pure templates and a loopback-only static server. Built a local static Space folder with three sample projects. Chromium at 390 × 844 passed the edit, reload, reset, request monitoring and home accessibility scenario. Inspected landing, home and editor captures. No upload. Browser storage is a demonstration boundary and does not supply server authentication or execution. Broader type checks, CI and integration are still pending.

## New base 9deb564 · dev/workspace-protections

GitHub reported PR 4 already merged on resumption. Its final CI run 52560240212 passed at 79eda32. Verified main tree 60e7410 equals the last demo tree, then created a separate development branch. No main write, merge or deployment by this session.

### Phases 2, 3, 6 and 11

Migration 003 rotates per-run grants. Queue admission now accounts for persistent logical storage and rejects impossible profiles and mismatched request replays. Account shows owner-scoped usage. Admin monitoring exposes storage reservations and latency buckets. Fixed offset propagation for context browsing. Real local PostgreSQL 17 passed both migration passes and all six Core scenarios twice, including revoked previews after resume, cross-user denial, idle suspension, directory pagination and storage reservation. The concurrent embedded suite exceeded its startup timeout under CPU contention. Rechecking sequentially. No claim of physical Docker quota enforcement.

### Phase 13 · PostgreSQL recovery drill

At ae1c4d8, admission and metering reached the development branch. Added scripts/backup.sh, scripts/restore.sh and scripts/backup-drill.sh plus docs/operations/recovery.md. A local PostgreSQL 17.12 Compose run took about 23 seconds. Fresh isolated restore preserved owner and file revisions, Unicode file content and suspension. It drained the scheduler, removed sessions, rejected truncated data and an unexpected signer, and cleaned up the drill databases. Verified the migration ledger separately. Docker volume recovery, real key custody and off-host durability remain release gates.

### Phases 7 and 8 · reviewed context

After 2ab472e, added bounded context selection, nested additive .gitignore and .devoraignore exclusions, renewed authorization before reading or writing, and per-file review, rejection and checkpoint controls. The 375 × 810 Chromium scenario passed with two real stored files, a third excluded by policy, separate decisions, a verified restore and an axe review. Inference remains the explicitly enabled offline fixture. A batch is a list of independently authorized edits and has no atomic multi-file guarantee. There is no external model validation.

### Phases 4, 6 and 10 · workspace language tools

Following d805fdc, added a single-document JavaScript and TypeScript language service within trusted Docker, strict per-run WebSocket checks, stale diagnostic filtering and bounded completions. Reviewed stale drafts, deletion recovery, Markdown and project search in a mobile editor. Five editor unit cases and three 360 × 740 Chromium scenarios passed. The Go race suite, vet, build, LSP checks and Docker integration passed. The local VFS daemon could not afford the full Debian image, so a temporary pinned Node 24 Bookworm Slim build with Git, Python and the same helper and compiler was used for these local Docker tests. CI must test the checked-in image separately.

The authenticated API exercise passed cross-account and origin denials, language diagnostics and completions, Git commit and diff, a PTY command, forwarded HTTP, offline agent review, suspension, denied preview and resumed files. No external clone, paid call or private inference. This host lacks KVM and verified per-container memory and process controls. Do not use it for untrusted work.

### Integrated checks at 8693232

Sequential Vitest passed 38 tests across 7 files. Chromium passed 6 storage-backed workflows in one run, including mobile conflict review, deleted-file recovery, inert Markdown, two-file agent decisions, static preview and desktop draft recovery. The initial parallel run exceeded the Intelligence database setup timeout on a busy two-core host. Limited concurrent Vitest workers to one and kept all assertions and checks. Adding CI coverage for the signed backup drill, demo request isolation and full trusted-node workflow. The canonical Docker image and the new CI steps still need remote validation.
