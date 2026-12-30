# Private development verification

The project is suitable for development with trusted examples only. **No public release or release candidate is authorized.** Version-specific results are in [PROGRESS.md](../../PROGRESS.md).

## Evidence and outstanding gates

| Area                | Repeatable local or CI evidence                                                                                  | Required before release                                                                                                                                      |
| ------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Studio              | Chromium mobile and desktop editing, draft recovery, accessibility and local demo                                | Physical mid-range Android and iOS devices, IMEs, assistive technology, offline return, signed distribution review                                           |
| Identity and GitHub | Independent sessions, CSRF, OAuth state code, GitHub test fixtures and in-workspace commits                      | Test installation and user OAuth round trips, permission removal, private repository validation, controlled PR publication and native system-browser handoff |
| Execution           | Go race and integration tests, PTY, JavaScript/TypeScript buffer service and server forwarding on trusted Docker | Independent review of hardened hosts, storage and cgroup enforcement, network isolation, admission during failure, fencing, node identity and key rotation   |
| Preview             | Separate development origin and per-run, per-session expiring grants                                             | Production origin separation, private DNS and TLS, egress policy, hostile content review, measured limits and device-level native isolation verification     |
| Intelligence        | Fixture, exclusions, review, restore and [local Qwen tests](../testing/local-qwen.md)                            | Approved models and licenses, real evaluation, encrypted credential lifecycle, private inference isolation, controls for additional tools                    |
| Operations          | Checksummed migrations, signed encrypted local PostgreSQL restore and simulated load                             | Encrypted volume snapshots, off-host restore, expiration and deletion drills, realistic concurrency, alerts, independent security and incident review        |

## Candidate procedure

1. Review the exact commit, workflow pins, dependency and image inventory, secret scan, signed image provenance, vulnerability triage and SBOM. Require a clean run on that revision. Respect repository protection and review rules.
2. Rehearse the migration on a current, protected staging restore. Verify the schema ledger and that revoked sessions do not return. Exercise the [recovery runbook](../operations/recovery.md). Reconcile volumes before enabling admission. Prove rollback before traffic moves.
3. Run the trusted exercise in the isolated target environment, repeat across two tenants and two devices, revoke access mid-session and check storage and queue behavior under exhaustion. Record failed operations and latency distributions alongside the runtime, hardware and network configuration.
4. Keep the service private if any gate is unmet. Production startup currently fails closed. Any production, billing, publication or infrastructure operation requires separate owner approval. Never enable automatic merging or deployment from this checklist.
