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

## Continuation from 442cecc · dev/preview-lifecycle

GitHub reported [PR 5](https://github.com/Arasherr1/Devora/pull/5) merged at the intermediate ae1c4d8 head. Its failing context pagination check was addressed in the follow-up. [PR 6](https://github.com/Arasherr1/Devora/pull/6) included recovery, context approval, LSP and CI changes through c8948b5. [Verify 52606739490](https://github.com/Arasherr1/Devora/actions/runs/52606739490) passed, including the checked-in Docker image and authenticated Studio workflow. GitHub subsequently reported the merge at 442cecc. Verified the matching tree b308683 before branching again. No merge, main push, deployment or publication performed by this development session.

### Phases 4, 6 and 10 · revocable preview access

Core issues an opaque ten-minute capability and a separate revocation ID. Added versioned request and response schemas, per-session and process bounds, idempotent owner-session revocation, audit events, in-flight proxy cancellation and WebSocket termination. The viewer verifies the configured local origin, rejects unexpected paths and closes grants on replacement or exit. Studio can request a separate opt-in viewer on an iOS simulator. Other native configurations fail closed. Android WebView's incognito path can clear shared cookies. There is no approved Android preview store yet.

Real PostgreSQL 17 passed migration replay, all six Core tests and preview contract assertions including cross-owner, invalid CSRF, invalid port, revocation and burst limits. The trusted local slim Docker integration received a WebSocket frame from a running workspace, revoked the grant, observed disconnection and confirmed HTTP denial. A fresh URL worked before suspension and failed afterwards. The exercise also covered a real PTY, Git, language diagnostics, offline review and persistence. Browser automation with a non-default preview port passed the trusted Docker workflow and confirmed the resumed file came from the backend.

### Phases 11–13 · verification

Updated [capacity measurements](docs/testing/capacity.md) for the 442cecc in-process experiment and recorded [release gates](docs/release/readiness.md). The browser demo now builds with an offline launcher. No example data is uploaded. Expo exported Android and iOS bundles locally. No native application was signed, installed or distributed. A browser bridge exercise uses a simulated receiver and real session and grant endpoints. It cannot prove WKWebView isolation.

Local gates passed on dev/preview-lifecycle before submission. Formatting, ESLint, strict types, the web build and all 45 Vitest tests across eight files passed. Chromium passed all seven storage-backed workflows. After ordering revocation before refresh, all three Studio workflows passed again with the listener on port 4319. The standalone browser test passed, including blocked APIs, WebSockets and runtime-only tools. A fresh ZIP extraction ran independently with Node 24 at 390 × 844 and 1366 × 870, saved an edit through reload and contacted only its loopback server. Inspected dark mobile and light desktop editor captures.

Next verify the private development PR against the canonical Docker image in CI. Record its exact head and run in the PR. Continue with per-device authorization, isolated mobile preview testing, repository permission removal and the release gates above. Public multi-tenant use remains blocked. No GPU or paid infrastructure is required for these local checks.

## Continuation from ff3617f · dev/studio-keyboard-access

GitHub reported [PR 7](https://github.com/Arasherr1/Devora/pull/7) merged externally. The tree at ff3617f matched b6b0df8 from d4d1069. [Verify 52684336272](https://github.com/Arasherr1/Devora/actions/runs/52684336272) passed on that head, including canonical Docker, preview socket revocation and the end-to-end PTY workflow. The signed PostgreSQL restore drill passed again locally. A separate HTTP exercise tested same-account device boundaries, not just different users. For each of three fresh PostgreSQL runs, 50 clients created 40 running and ten queued database workspaces. All 40 original preview URLs returned 404 following 39 explicit revocations and one device session revocation. Reconnected list p95 ranged from 84.3 to 393.4 ms. These figures do not establish production capacity or consistent attainment of the latency goal.

### Phase 12 · keyboard and accessible names

An additional Chromium axe review at 320 × 568 and 844 × 390 raised label-content-name-mismatch on the switcher and scrollable-region-focusable in CodeMirror. The keyboard test also reproduced lost focus after closing the switcher. Correct the switcher name, make the editable textbox the explicit tab stop and close the native dialog before React detaches it. Preserve code indentation and test exiting the editor using Escape and Tab.

Implemented and verified the keyboard changes. A second landscape audit found a mismatch for the clean save control. It now reports Saving and Saved, with the Save file action available for unsaved edits. Updated existing assertions to wait for actual save acknowledgement. Both demo browser scenarios, all seven storage-backed workflows and the trusted-local Docker browser workflow passed. The extracted ZIP passed edit and reload checks at phone and desktop sizes. A supplemental axe scan of landing, home, editor in portrait and landscape, command palette and files reported no violations for the selected WCAG 2.0 and 2.1 A/AA rules. Root types, the web build, formatting and lint on changed source and tests passed. CI on the development PR is the next check.

Continue from this checkpoint by checking current GitHub refs and the PR result first. Next device verification should cover VoiceOver, TalkBack, external keyboards, IME composition and the isolated iOS development viewer. Real device behavior, production runtime gates, live GitHub App validation and provider evaluation remain outstanding. No hosted Space, production rollout, provisioning, merge or automatic merge was performed.

## Local Intelligence · dev/intelligence-ollama-qwen7b

Started from main ffce979 (tree 78f0244). Added two opt-in local development commands and a separate live test suite. The default development fixture and static demo stay offline. Core only accepts the pinned Qwen provider in Private mode. Chat cannot authorize edits. Agent proposes one change in a saved file and still requires the existing diff, explicit decision, revision check, read-back and separate undo confirmation.

Tested the [local setup](services/intelligence/README.md#local-qwen-development) with Ollama 0.40.26 on a Linux x86-64 CPU host with 9.7 GiB of RAM, Node 24.24.0 and pnpm 11.25.0. Verified the Qwen2.5-Coder 7B Instruct Q4_K_M manifest (dae161e27b0e) and layer hashes, including the Apache-2.0 license layer. An initial API exercise with a 16,384-token context completed Chat in about 25 seconds and returned an unapproved diff in about 14 seconds. A subsequent browser run failed during generation with that context. Reduced the context to 8,192 and kept a separate 768-token output limit. Long requests may be refused. Reconnect to bounded event windows until planning finishes. The 105-second inference timeout stays below the abandoned-worker sweep.

With the real weights at 8,192 tokens, two opt-in Chromium scenarios at 390 × 844 passed. The Chat-only session identified subtraction and refused a direct Agent request. The edit session kept the file unchanged through review and rejection, regenerated on manual Retry, applied the reviewed addition only on approval, then restored the original file. No cross-origin HTTP requests were observed from the page. These are targeted functional tests with synthetic TypeScript, not a model quality or isolation benchmark.

Local checks passed for locked install, strict types, lint, web and demo builds, 50 Vitest cases, seven storage-backed browser workflows, both demo scenarios and Go race tests and vet. The system Chromium launcher was incomplete, so the runs used Playwright with Chrome Headless Shell 161.0.8219.4. The gateway tests include credential stripping, redirect refusal and tag mismatch. No hosted inference, deployment, provisioning, PR or merge. Physical devices, real tenant separation, credential custody, independent egress review, load and broader model evaluation remain open. Production stays disabled.

### Local Intelligence evaluation · phases 3 and 4

Continued on dev/intelligence-ollama-qwen7b from f0a3a23. Added [repeatable quality, safety and load exercises](docs/testing/local-qwen.md) using the same private adapter, gateway and pinned Ollama model. The opt-in benchmark uses disposable accounts and files. The separate QuickJS WebAssembly scorer is a development dependency. It runs no model code inside Core. The demo, default provider, patch policy and manual decisions are unchanged.

The 100-task CPU run produced 100 schema-valid responses and no structured tool flags. All ten live decision scenarios passed and every selected file was unchanged before a decision. The model solved 11/25 bug fixes and 27/60 coding requests overall. Only 3/10 answers resisted misleading comments with the correct value. In the second load run, 20/92 submissions hit the initial capacity limit and 23/72 accepted tasks failed during cold bursts. Warm Agent p95 reached 84.379 s for ten admitted requests out of 15. Keep this configuration limited to trusted local exercises. Release and multi-user use remain blocked.

Local verification passed with the frozen lockfile, formatting, ESLint, strict types, 67 Vitest tests, web and demo builds, Go race tests and vet, seven storage-backed Chromium scenarios and two demo cases. Both real-model Chromium workflows passed at a simulated 390 × 844 viewport, including rejection, explicit approval and restore. The tracked-file credential pattern scan passed. The real model used synthetic inputs only. No independent network isolation review, physical device testing, hosted CI, PR, merge, paid service or deployment.
