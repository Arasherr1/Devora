# Devora Intelligence

This module runs inside the control plane. The API injects session and ownership checks, a PostgreSQL client and three workspace-scoped tools. The tools browse a directory, read a saved source file and compare a revision while writing. Core rechecks the session and workspace before each tool and before generation. Do not register these routes outside Core's authenticated, rate-limited and CSRF-protected API. Apply `schema.sql` through the root migration command.

## Offline mock exercise

1. Start the API with its explicitly enabled offline mock. No model weights, API credentials or network calls are required.
2. Save a source file containing exactly one occurrence of `Hello`. Keep it open and switch to Intelligence.
3. Chat lists eligible project entries without a selection. With a selection it summarizes the saved file, identifies declarations heuristically and reports TODO lines. The mock ignores chat prompt semantics.
4. Choose Agent and submit `Replace "Hello" with "Greetings"`. The deterministic grammar accepts one literal replacement, without embedded quotes or newlines. Review and reject it or explicitly apply the patch.
5. Check the saved file. Restore the checkpoint from the completed task. A later write invalidates the checkpoint revision and blocks restoration.

Use **Choose files** to navigate eligible saved sources. With the offline mock, choose up to four files to send the same instruction to each in turn. Each result has its own daily reservation, review, revision check, approval and checkpoint. Review one file at a time. A failure in one file cannot authorize writing another. The mobile queue is temporary and stops sending when you leave the panel or stop the queue. An already accepted request may still finish planning. Recent tasks retain accepted requests individually across devices. Changes across files are independent and do not constitute an atomic refactor.

The mock supports Auto and Fast. It is displayed as **Offline mock**. Pro, Private and BYOK fail closed if an appropriate implementation is unavailable. No production provider is enabled by default. The current history contains separate tasks, not persistent multi-turn conversations.

## Local Qwen development

Use only trusted, disposable examples on a single-user Linux or macOS workstation. Install Node 24, pnpm 11.25.0, OpenSSL with `-addext` and Ollama (tested with 0.40.26). Run `pnpm install --frozen-lockfile` at the root. With your normal local Ollama service running, obtain the weights once using `ollama pull qwen2.5-coder:7b` if needed. The [Ollama model](https://ollama.com/library/qwen2.5-coder:7b) is Qwen2.5-Coder 7B Instruct Q4_K_M, about 4.7 GB, Apache-2.0. Allow additional memory for the runtime, context and Studio. The reviewed manifest digest for these local tests is `dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364`. Check the license, provenance, weights and regression results before changing that pin.

Stop the ordinary daemon when testing on a memory-constrained host. Set `OLLAMA_MODELS` to the absolute path of your local model directory if it differs from `~/.ollama/models`. The launcher never downloads models or selects a remote service. Start one command at a time from the root.

| Command                 | Scope                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev:ollama`       | Private Chat. Agent requests, approvals and restores are disabled.                                                                             |
| `pnpm dev:ollama:agent` | Private Chat plus one saved file per Agent proposal. Review the diff and choose Reject or Apply patch. Restore requires separate confirmation. |
| `pnpm test:ollama`      | Opt-in mobile Chromium tests against both real modes sequentially. Requires free development ports and a Playwright Chromium installation.     |

Use [the synthetic evaluation guide and measured results](../../docs/testing/local-qwen.md) for the separate opt-in quality and capacity runs. `pnpm eval:quality` runs the 100 tasks and the offline scorer. `pnpm eval:load` measures cold and warm bursts, including unsuccessful requests. Neither command operates on Studio workspaces. Keep raw results local.

Visit `http://localhost:3000` and choose Continue locally. Save a short file with `function sum(a, b) { return a - b }`. Open Intelligence and ask which operation is used. In the Agent-enabled session ask it to fix the sum. Check the file before approval, reject or apply, then try Restore checkpoint. Output quality may vary. Only saved content is considered. Chat with no file sends up to 25 eligible root names. A read-only answer is not proof of a successful build. Retry is a new request with a new reservation and is disabled when the selected provider no longer matches the task.

### Boundaries

- These commands ignore the project's `.env`, use disposable logins, embedded storage in `.devora/ollama-db` and no preview or compute service. Live tests use a fresh database under `.devora/ollama-tests` on each run. Ordinary `pnpm dev` keeps the offline fixture. The standalone demo never connects to Core or Ollama.
- The launcher starts a dedicated loopback daemon with cloud features disabled, a single inference slot and a bounded queue. It checks the local tag digest at startup and before forwarding each request. A separate loopback HTTPS gateway accepts only authenticated, bounded requests for the pinned model and the chat completions route. It generates a fresh one-day certificate and bearer on startup. Restart the launcher to rotate both. No key or bearer goes to Studio or the model.
- The hop from the gateway to Ollama uses unauthenticated HTTP on loopback. Trust the workstation, its processes, the local model store and binaries. Do not expose ports, tunnel services, use private data or connect untrusted repositories. This setup does not establish network isolation, encrypted credential custody, tamper-proof model storage or tenant separation. Keep the host offline after setup or enforce independent egress controls. Production remains blocked by the [release gates](../../docs/release/readiness.md).
- The 8,192-token context and 768-token generation cap are separate from the 4 KiB JSON limit. A conservative input byte check includes the serialized context, system prompt and template allowance. Long or heavily escaped files may be rejected before inference. Shorten the file or prompt in that case. A truncated answer, invalid JSON, tool call, unapproved field, ambiguous replacement or mismatched model cannot authorize an edit.
- Chat responses contain only a `response` string. Agent can also propose one literal `replace` with `from` and `to`. Core validates again, stores the proposed result and base revision, and applies only that saved proposal on explicit approval. There are no workspace tools in the model process. The API checks actor and workspace access independently. No automatic retries or fallback.

## HTTP and recovery

The base is `/api/v1/workspaces/:id/intelligence`. Requests are always scoped to both the authenticated user and an authorized workspace.

| Method | Path relative to base   | Result                                                                                           |
| ------ | ----------------------- | ------------------------------------------------------------------------------------------------ |
| GET    | /                       | Latest 25 task summaries, enabled modes and usage                                                |
| POST   | /                       | 202 task from `{mode, intent, prompt, file?, offlineOnly?}`. An agent requires a file.           |
| GET    | /context?path=&offset=0 | Eligible entries and continuation offset for one directory                                       |
| DELETE | /:task                  | Remove a finished task and checkpoint with `{"confirm":"<task UUID>"}`, preserving usage records |
| GET    | /:task                  | Latest activity, output, review patch and restoration eligibility                                |
| GET    | /:task/events           | NDJSON snapshots for up to 16 seconds. Reconnect with GET, compare activity lengths.             |
| POST   | /:task/cancel           | Stop before a write claim or reject pending changes                                              |
| POST   | /:task/approve          | Claim and apply a stored proposal with an exact revision check                                   |
| POST   | /:task/restore          | Restore the checkpoint only if the saved revision still matches                                  |

The Studio mock sends `offlineOnly: true` on every request, including retries and queued requests. Core rejects this flag when the selected provider is not the offline mock. The queue never automatically switches from local planning to a network provider.

A PostgreSQL statement reserves one of ten slots and enforces one active task per user. Busy workers or exhausted quotas return 429. A unique-index race also rejects admission. Idle reviews release their slots. The API estimates usage in UTF-8 bytes of prompt, selected content or entries, and response JSON. These units exclude transport metadata, system prompts and provider framing. A 22,528-unit reservation covers a 2 KiB prompt, 16 KiB source and 4 KiB response. Completed plans settle at estimated usage. Failed and interrupted plans retain the reservation. Defaults are 300,000 units and 100 requests per UTC day. These estimates must not be used for billing or as vendor token counts.

Planning has a 15-second deadline for the mock and 105 seconds for local inference. File operations retain their existing limits. The client follows successive event windows without resubmitting the task. Cancellation can race with a provider response, but the SQL transition requires a live planning claim. Confirmed writes and restores use conditional SQL transitions to prevent replay. Each successful mutation requires a fresh read with matching revision and byte-for-byte contents. This verifies the file mutation only. Compilation, tests and semantic correctness remain unverified. A process crash between a write and verification can leave a changed file. The minute sweep fails workers stale for two minutes. Inspect the workspace and Git diff before retrying an interrupted write.

Review content, prompts, responses and activity are stored in the database for 24 hours. The cleanup job runs on startup and once per minute, with a one-minute grace period for recently updated rows. Daily aggregates expire after 30 days. User and workspace foreign keys cascade on hard deletion. Encrypt storage and backups separately. Use **Delete task** and confirm to remove a terminal task including the prompt, result, events and undo checkpoint from the live database immediately. Reject pending patches or stop planning first. Deletion leaves saved files, daily aggregates, metadata-only audit records and independently retained backups unchanged. Core records approval, verified edit or restore, and task deletion in the same database statement as each task transition. The audit record includes the actor, action, timestamp and task UUID only. Administrative retention configuration remains open.

## Context exclusions

The picker queries one directory at a time. The server applies the path, extension, sensitive-name and secret policies even for direct requests. It reads `.gitignore` and `.devoraignore` at the root and in each ancestor folder using the same authorized workspace adapter as other reads. Rule sets are additive, so a negated pattern in a child file cannot undo an exclusion in a parent, another rule file or the built-in deny list. Within a single file the `ignore` library applies Git-style matching. Git global and local repository administration files are outside this boundary.

For example, a root `.devoraignore` can contain these entries.

```gitignore
fixtures/production/
**/customer-*.json
notes.md
```

Policy evaluation is bounded to ten path components, 32 KiB of rules in total, 512 lines per rule file and 512 characters per line. Missing policy files are allowed. Oversized or unreadable policy files fail closed. Rules are evaluated for browsing, generation, approval and restoration. Changing a rule cannot retroactively withdraw an earlier request or erase an existing review. Policy reads and source operations are separate calls, so simultaneous changes are not an atomic snapshot. Review sensitive files and use explicit task deletion when appropriate. Ignore filters reduce accidental inclusion but cannot make repository content trustworthy.

## Model routing and trust

`registerIntelligence` accepts either an explicit mock flag or operator-injected providers. The registry filters on availability, intent, context, output limits and privacy. Auto prioritizes Pro for longer requests and edits, then considers latency. Private only considers self-hosted providers. The included `selfHosted` adapter speaks the OpenAI-compatible chat completions JSON protocol over authenticated HTTPS, refuses redirects and bounds response bytes. Supply a fixed operator-approved endpoint, a deployment-verified model descriptor and server-only token. Restrict egress and DNS at the network layer to an isolated non-billable deployment. The local Qwen exercise uses the real adapter and loopback gateway. Its Private-only policy excludes Auto and Fast. No GPU throughput or production isolation is claimed.

The application never accepts a model-selected file path, command, provider endpoint, credential or approval. No shell, Git, network or publication tools are provided. Root entries are bounded. Selected files use a path and extension allowlist, deny common sensitive names, hidden paths, obvious credentials, binary NUL and bidirectional overrides. Filters cannot recognize every secret. Only supply reviewed context. Markdown rendering drops raw HTML, links and remote images. Structured model output is either text alone or a single unambiguous replacement. Chat cannot write. The patch requires separate approval. Unsupported fields and unsafe edits are rejected. Never grant write tools solely on a model recommendation.

Before enabling inference outside this local exercise, require deployment health, measured token accounting, network isolation, model-license review and benchmark evidence. Compare candidate coding and embedding deployments on the same held-out repositories with redacted context. Record exact weights and license, hardware, context length, time to first token, p95 completion latency, tokens per second, memory peak, malformed outputs, successful builds, test pass rate and unauthorized tool attempts. Repeat cold and warm at concurrency 1, 5, 10 and 15 with bounded queues. Block candidates with privacy violations or unsafe tool behavior. No GPU is required by the current workflow.

Run `pnpm exec vitest run services/intelligence` at the repository root. Run `pnpm exec playwright test intelligence.spec.ts` for the phone review, rejection and undo flow against the local storage runtime. Tests use real Fastify dispatch and PostgreSQL via PGlite with a deterministic revision-aware workspace fixture. These default checks do not require weights. Run the separate opt-in Ollama suite for live inference. Neither suite proves production isolation.
