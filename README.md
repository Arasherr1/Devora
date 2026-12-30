# Devora

**Develop anywhere.** Devora is a private, mobile-first cloud IDE under development. Studio uses the same CodeMirror editor and workspace services on mobile web and in the Expo shell. This repository contains a working local development stack. Public multi-tenant use is blocked by the [release gates](SECURITY.md).

## Try the sample projects

After installing dependencies, run `pnpm demo` and open **http://127.0.0.1:7860**. The build writes a local static Space folder to `.devora/space`. No upload, sign-in or external connection is needed to use the built example. Try Orbit Notes, Color Tools and Weather Log. This mode simulates workspace state in the browser. Anyone using that browser profile can see the data. Sign out to clear the samples. Use the full Studio below for server-side features.

To verify the static bundle separately, run `pnpm build:demo` followed by `pnpm test:demo` with port 7860 free. To run the demo on another offline development machine, copy the entire generated folder privately and run `node start.mjs` with Node 24. The launcher resolves assets relative to itself, binds only to loopback and serves an allowlist of browser assets. It never serves the launcher itself or proxies requests to Core.

## Local Studio

Use Linux or macOS, Node 24 and pnpm 11.25.0. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Visit **http://localhost:3000**. Choose **Continue locally**, create an HTML / CSS / JS workspace, edit `index.html`, save, then choose **Preview → Open preview**. Try the project search and suspend and resume from the workspace menu. The API listens on 127.0.0.1:4100 and local previews on 127.0.0.1:4200. Keep all three local. Select **Close preview and revoke access** to invalidate a link. Leaving the preview pane also requests revocation. Treat every live link as a secret. Never tunnel development login or attach an untrusted repository.

This development command opts into disposable accounts, a deterministic offline Intelligence fixture and local previews. The default storage runtime persists text files in embedded PostgreSQL at `.devora/db`, up to 16 MiB and 2,000 entries per workspace. Each local login creates a fresh account. Signing out or losing the session loses access to it. Do not use real credentials, private code or sensitive data for practice. Changes to saved files persist across suspension. Processes and RAM do not.

- Environment settings are documented in [.env.example](.env.example). Keep local overrides out of version control. Use `pnpm db:migrate` to apply or verify checksummed migrations. The API also migrates on startup.
- For PostgreSQL 17, set a random `POSTGRES_PASSWORD` in your shell, run `docker compose -f infrastructure/compose/compose.yaml up -d --wait`, then set `DATABASE_URL` to the loopback database as shown in the example. Use a separate disposable database for tests.
- For a Linux PTY, Git and application servers, follow [Compute](services/compute/README.md) with a dedicated Docker daemon, Go 1.26, Make and trusted fixtures. No shell runs on the API host. A Docker container alone cannot isolate mutually hostile tenants.
- See [mobile](apps/mobile/README.md), [GitHub App](services/github/README.md) and [Intelligence](services/intelligence/README.md) for configuration and limitations. No provider account or GPU is needed for the default workflow.

### Optional local Intelligence

For trusted examples with local Qwen2.5-Coder 7B, follow the [Ollama setup and limits](services/intelligence/README.md#local-qwen-development). `pnpm dev:ollama` enables Chat. `pnpm dev:ollama:agent` adds single-file proposals with manual review. `pnpm test:ollama` runs the two live browser scenarios. These commands require local weights and are separate from the offline demo and default verification.

## Verification

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm e2e
node scripts/secrets.mjs
pnpm audit --audit-level high
(cd services/compute && make test)
```

Run browser tests with the development ports free. Use `TEST_DATABASE_URL` only with a disposable PostgreSQL instance. For measurements and limits, see the [capacity report](docs/testing/capacity.md). An Expo export verifies bundling only. A successful Docker test does not demonstrate production isolation.

## Engineering map

| Path                                       | Responsibility                                                                               |
| ------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `apps/web`, `apps/mobile`, `packages`      | Studio, native shell, shared UI and design tokens                                            |
| `apps/api`, `database/migrations`          | Authentication, lifecycle, scheduling, file storage, private previews and audited operations |
| `services/compute`                         | Go node, Docker adapter and in-workspace helper                                              |
| `services/github`, `services/intelligence` | Repository permissions, provider and agent boundaries                                        |
| `tests`, `scripts`, `infrastructure`       | Integration tests, local checks and development services                                     |

Read [AGENTS](AGENTS.md), [progress](PROGRESS.md), [roadmap](ROADMAP.md), [architecture](ARCHITECTURE.md), [design](DESIGN.md) and [security](SECURITY.md) before changing the project. No production deployment, distribution or license grant is included.

See the [release checklist](docs/release/readiness.md) for outstanding verification. See [recovery](docs/operations/recovery.md) for signed encrypted PostgreSQL backups and a disposable restore drill. See [monitoring](docs/operations/monitoring.md) for usage, metric scope and incident handling.
