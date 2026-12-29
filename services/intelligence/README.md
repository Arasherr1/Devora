# Devora Intelligence

This module runs inside the control plane. The API injects session and ownership checks, a PostgreSQL client and three workspace-scoped tools. The tools list the root, read a saved source file and compare a revision while writing. Do not register these routes outside Core's authenticated, rate-limited and CSRF-protected API. Apply `schema.sql` through the root migration command.

## Local exercise

1. Start the API with its explicitly enabled offline mock. No model weights, API credentials or network calls are required.
2. Save a source file containing exactly one occurrence of `Hello`. Keep it open and switch to Intelligence.
3. Chat lists eligible project entries without a selection. With a selection it summarizes the saved file, identifies declarations heuristically and reports TODO lines. The mock ignores chat prompt semantics.
4. Choose Agent and submit `Replace "Hello" with "Greetings"`. The deterministic grammar accepts one literal replacement, without embedded quotes or newlines. Review and reject it or explicitly apply the patch.
5. Check the saved file. Restore the checkpoint from the completed task. A later write invalidates the checkpoint revision and blocks restoration.

The mock supports Auto and Fast. It is displayed as **Offline mock**. Pro, Private and BYOK fail closed if an appropriate implementation is unavailable. No production provider is enabled by default. The current history contains separate tasks, not persistent multi-turn conversations.

## HTTP and recovery

The base is `/api/v1/workspaces/:id/intelligence`. Requests are always scoped to both the authenticated user and an authorized workspace.

| Method | Path relative to base | Result                                                                               |
| ------ | --------------------- | ------------------------------------------------------------------------------------ |
| GET    | /                     | Latest 25 task summaries, enabled modes and usage                                    |
| POST   | /                     | 202 task from `{mode, intent, prompt, file?}`. An agent requires a file.             |
| GET    | /:task                | Latest activity, output, review patch and restoration eligibility                    |
| GET    | /:task/events         | NDJSON snapshots for up to 16 seconds. Reconnect with GET, compare activity lengths. |
| POST   | /:task/cancel         | Stop before a write claim or reject pending changes                                  |
| POST   | /:task/approve        | Claim and apply a stored proposal with an exact revision check                       |
| POST   | /:task/restore        | Restore the checkpoint only if the saved revision still matches                      |

A PostgreSQL statement reserves one of ten slots and enforces one active task per user. Busy workers or exhausted quotas return 429. A unique-index race also rejects admission. Idle reviews release their slots. The API estimates usage in UTF-8 bytes of prompt, selected content or entries, and response JSON. These units exclude transport metadata, system prompts and provider framing. A 22,528-unit reservation covers a 2 KiB prompt, 16 KiB source and 4 KiB response. Completed plans settle at estimated usage. Failed and interrupted plans retain the reservation. Defaults are 300,000 units and 100 requests per UTC day. These estimates must not be used for billing or as vendor token counts.

Planning has a 15-second deadline and no automatic retries. Cancellation can race with a provider response, but the SQL transition requires a live planning claim. Confirmed writes and restores use conditional SQL transitions to prevent replay. Each successful mutation requires a fresh read with matching revision and byte-for-byte contents. This verifies the file mutation only. Compilation, tests and semantic correctness remain unverified. A process crash between a write and verification can leave a changed file. The minute sweep fails workers stale for two minutes. Inspect the workspace and Git diff before retrying an interrupted write.

Review content, prompts, responses and activity are stored in the database for 24 hours. The cleanup job runs on startup and once per minute, with a one-minute grace period for recently updated rows. Daily aggregates expire after 30 days. User and workspace foreign keys cascade on hard deletion. Encrypt storage and backups separately. Further work is required for configurable retention and individual history deletion.

## Model routing and trust

`registerIntelligence` accepts either an explicit mock flag or operator-injected providers. The registry filters on availability, intent, context, output limits and privacy. Auto prioritizes Pro for longer requests and edits, then considers latency. Private only considers self-hosted providers. The included `selfHosted` adapter speaks the OpenAI-compatible chat completions JSON protocol over authenticated HTTPS, refuses redirects and bounds response bytes. Supply a fixed operator-approved endpoint, a deployment-verified model descriptor and server-only token. Restrict egress and DNS at the network layer to an isolated non-billable deployment. The adapter has only been tested against an injected transport. No real inference or GPU throughput is claimed.

The application never accepts a model-selected file path, command, provider endpoint, credential or approval. No shell, Git, network or publication tools are provided. Root entries are bounded. Selected files use a path and extension allowlist, deny common sensitive names, hidden paths, obvious credentials, binary NUL and bidirectional overrides. Filters cannot recognize every secret. Only supply reviewed context. Markdown rendering drops raw HTML, links and remote images. Structured model output is either text alone or a single unambiguous replacement. Chat cannot write. The patch requires separate approval. Unsupported fields and unsafe edits are rejected. Never grant write tools solely on a model recommendation.

Before enabling real inference, add deployment health, measured token accounting, network isolation, model-license review and benchmark evidence. Compare candidate coding and embedding deployments on the same held-out repositories with redacted context. Record exact weights and license, hardware, context length, time to first token, p95 completion latency, tokens per second, memory peak, malformed outputs, successful builds, test pass rate and unauthorized tool attempts. Repeat cold and warm at concurrency 1, 5, 10 and 15 with bounded queues. Block candidates with privacy violations or unsafe tool behavior. No GPU is required by the current workflow.

Run `pnpm exec vitest run services/intelligence` at the repository root. Tests use real Fastify dispatch and PostgreSQL via PGlite with a deterministic revision-aware workspace fixture. They do not test a production runtime, live inference or network isolation.
