# ADR 0001 · Local-first integration baseline

Accepted for development. Use Node 24 LTS, TypeScript 5.9 for cross-tool compatibility, Fastify 5, pnpm workspaces and a distinct Go compute process. Keep identity, orchestration and Intelligence in one process to avoid distributing transactions. Prefer explicit parameterized PostgreSQL queries to an ORM while locking and recovery protocols evolve. pg and PGlite provide PostgreSQL and embedded WASM development paths. Test against real PostgreSQL before trusting portability.

Do not require Redis, BullMQ, S3, pgvector, a GPU or Kubernetes to edit a file. Introduce durable external workers when a second scheduler is necessary, object storage before large artifacts, and vectors when retrieval evaluation justifies them. Keep the interfaces stable. The mobile shell uses Expo and the same origin-restricted web editor to avoid duplicating syntax and terminal implementations. Native keyboard and device behavior require manual verification.

React, Fastify, CodeMirror, xterm and Expo use permissive MIT licenses. Go and pg use permissive licenses. PostgreSQL has its own permissive license. Review transitive dependencies and redistributed image packages independently. No license is granted on Devora itself.

Docker is an economical fixture runner only. gVisor reduces host syscall exposure without requiring KVM but changes compatibility and performance. MicroVMs add a distinct guest kernel with KVM, image patching, networking and storage costs. Prefer a microVM evaluation for hostile tenants. Reject production until lifecycle, isolation and capacity gates pass. No transparent fallback to Docker.
