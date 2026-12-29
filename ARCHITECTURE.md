# Devora architecture

Studio (Expo shell and responsive React client) → same-origin /api/v1 → Core (Fastify) → PostgreSQL.
Cloud lifecycle → Compute (Go, loopback bearer in development) → one isolated filesystem per workspace.
Intelligence → authorized file adapter → revision-checked mutations.
Studio → separate private Preview origin → one authorized workspace port or inert file store.

## Boundaries

- The browser holds an HttpOnly session cookie. Core stores a digest, resolves user identity from that cookie, checks CSRF and origin on mutations and validates workspace ownership before selecting any runtime. Repository identity and sign-in identity are different authorities. Neither an OAuth login nor a client-supplied workspace ID confers repository access.
- Cloud persists lifecycle intent before performing side effects. Reserve CPU and RAM before launch. Keep capacity charged until a stop or deletion is confirmed. Recover interrupted transitions on restart. Filesystem persistence does not imply process or memory restoration.
- Compute alone contacts Docker. No host terminal fallback. The development adapter is limited to trusted fixtures. Long term, authenticated node leases, heartbeats and fencing must protect reservations before adding schedulers. No public compute listener.
- Storage mode uses PostgreSQL text rows for bounded, revisioned files without code execution. Its deliberately smaller limits keep the development database usable. Never switch an existing workspace to another backend implicitly.
- Preview is an active-content boundary. Limit grants by principal, session, workspace, port and expiry. Never send Studio cookies upstream. Production needs an independent site and egress controls.
- Intelligence receives scoped tools and bounded project context, never a Docker socket, session token or database credentials in model input. External models and private inference need independent policy and evidence.

See docs/adr/0001-foundation.md and docs/security/threat-model.md. These are design invariants and release requirements. PROGRESS.md records which are actually implemented.
