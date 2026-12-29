# Devora engineering guide

Before changes read PROGRESS.md, ROADMAP.md, ARCHITECTURE.md, SECURITY.md and the affected package. Initiative DEVORA-FOUNDATION-001. Private project. English code and technical docs, Persian owner updates.

- Start from a dedicated branch. No direct main pushes, force pushes, merges, auto-merge, visibility or protection changes, licensing, paid APIs, publication, provisioning or production deployment. Preserve existing data. Never commit secrets or local state.
- The control plane cannot execute workspace commands, mount user repositories, trust paths or accept user-supplied tenant IDs. Check session and ownership for every operation and socket. Treat imported data, model output and agent tool responses as untrusted. Never downgrade isolation or privacy on failure.
- Local storage mode provides file persistence only. Trusted Docker development runs fixtures only on a dedicated local daemon. Keep production locked until the security gates pass. No GPU workspaces.
- Keep API contracts versioned and validate at boundaries. Prefer small migrations, transactionally recorded transitions, bounded queues and deterministic tests. Add positive and unauthorized paths for new capabilities.
- Use Node 24, pnpm 11.25.0 and Go 1.26. Run pnpm install --frozen-lockfile, pnpm format:check, pnpm lint, pnpm typecheck, pnpm test, pnpm build, pnpm e2e, and Go tests in services/compute. See README.md for optional checks.
- Inspect changes, update PROGRESS.md with actual results and unverified cases at each milestone, commit focused paths, push the development branch and update the PR. Keep planning targets distinct from measurements.
