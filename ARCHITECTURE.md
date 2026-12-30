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

## Single-node admission and revocation

A row lock on the singleton settings row serializes admission, queue decisions and draining. Each existing Docker workspace consumes its profile's full logical disk reservation through deletion. Each database workspace reserves its 16 MiB source limit. This includes queued, suspended and failed records. Configure `CAPACITY_STORAGE_MB` below actual free space after provision for database overhead, images, builds and backups. Reservations cannot enforce a filesystem quota against shell writes. Database file operations have an independent transactional byte and entry limit. Docker remains restricted to trusted fixtures.

Request keys are scoped to a user. A retry must describe the same input and runtime. A different request under the same key returns 409. CPU and memory are held through stop confirmation. Only one active scheduler may reconcile this database. The deployment needs leases and node fencing before adding control-plane replicas.

Migration 003 adds a per-run UUID. Each successful startup generates a new UUID, so an earlier preview grant cannot regain access after a restart. Socket bridges recheck owner, run, session and suspension every five seconds. A session can remain connected during that interval. Polling alone does not refresh activity. Terminal and language input do. Tickets are local process memory, never persisted. Reload the preview to request a fresh ticket.

## Local preview lifecycle

Studio reads `previewPort` from the Core session when local preview is enabled. The workspace port submitted to `POST /api/v1/workspaces/{id}/preview` is the target inside that workspace. The HTTP listener uses a separate loopback origin. Studio validates this exact origin and the opaque path before opening the viewer. A grant contains a revocation UUID, a secret bearer URL and a ten-minute expiry in Unix milliseconds. Never log or share the URL. Core verifies that the issuing session remains active, the workspace is running and the run UUID still matches. Possession of the URL is sufficient to access the preview during that period. No Studio cookie is required by or forwarded to the application.

Core admits at most eight active grants per session and 256 per process. Authenticated and CSRF-protected `DELETE /api/v1/workspaces/{id}/preview/{ticketId}` is idempotent for the owning session. It removes the grant, aborts pending proxy requests, terminates attached preview WebSockets and records a revocation event. Already delivered bytes cannot be recalled. Studio requests revocation on close, replacement and unmount. Network loss or process death may prevent cleanup. Expiry and server-side run and session checks apply independently.

Web Studio uses a sandboxed iframe. See the [mobile development guide](apps/mobile/README.md) for the separate opt-in iOS viewer. The bridge is tested with a simulated native boundary and requires validation on a device. Origin separation here is for local development only. A production preview service needs its own site, TLS, egress control and tenant isolation review.
