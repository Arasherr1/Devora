# Devora Compute

A private Go execution node for **trusted, local development fixtures only**. The control plane resolves the authenticated owner and workspace before every request and WebSocket connection. Only the node accesses the Docker daemon. Its bearer grants node-wide access. Keep it out of browsers, previews, logs, containers and repositories. No hosted deployment is enabled.

## Run locally

Use Linux, Go 1.26, GNU Make, a C compiler for race testing, OpenSSL, and a dedicated Linux Docker Engine with API v1.44 and BuildKit. Run as an ordinary user with access to the dedicated Unix socket. Working Docker Hub access or a cached pinned Node image is needed for the build. The image is built for the Go host architecture. The build context contains the compiled helper, Dockerfile, language service entry points and pinned TypeScript runtime, declarations and notices from the root frozen install. Run `pnpm install --frozen-lockfile` from the repository root before building the image. No online package installation occurs inside the Docker build.

From this directory, in the environment that will launch both Compute and the API, run the following commands.

```sh
make test
make test-integration
export COMPUTE_TOKEN="$(openssl rand -hex 32)"
export COMPUTE_MODE=trusted-local
export CAPACITY_CORES=2 CAPACITY_MB=4096 CAPACITY_PIDS=256
export RUNTIME=docker
go run ./cmd/compute
```

Use the **same** generated credential and capacity values for the separate Core process. Keep the token in process configuration. Do not enter it into a Studio terminal. To build only the workspace image, run `make image`. Rebuild it when the helper or its protocol changes. Integration tests build that image, use one small reservation and delete only their own randomly named fixture. Use an otherwise idle dedicated Docker daemon. Ordinary unit tests do not require Docker.

The default daemon socket is `/var/run/docker.sock`. The Makefile pins the local socket for builds. To use another dedicated local socket, set `COMPUTE_SOCKET` to its absolute path and override the Make variable `DOCKER` with the corresponding Docker command. The integration test uses the default socket. The node address defaults to `127.0.0.1:7070` and accepts only numeric loopback hosts. The health probe is `GET /health`. The control plane's default endpoint expects this address.

### Capacity and lifecycle

| Profile  | Reserved cores | MiB RAM | Processes |
| -------- | -------------: | ------: | --------: |
| small    |              1 |    2048 |       128 |
| standard |              2 |    4096 |       256 |
| large    |              4 |    8192 |       512 |

Only one manager may admit work on a daemon. A node lock serializes lifecycle changes, reconstructing reservations from Docker labels on admission. The defaults reserve at most one standard or two small workspaces. Set the limits below verified host capacity with headroom for the OS and other processes. A successful reservation means the declared budget fits. Actual enforcement depends on cgroups and must be independently tested.

Each workspace uses one named volume at `/workspace`, an unprivileged UID, an immutable root filesystem, a small ephemeral `/tmp`, dropped capabilities, no new privileges, no published ports, no host bind mounts and no network by default. Only workspace files persist across stop, suspend and resume. Terminal processes, home directory state and in-memory state can be lost. A node restart can recover running container metadata. It cannot reattach previous node-process PTY handles. Check the workspace and volume labels before any manual reconciliation. Never prune a shared daemon.

## Private API v1

All endpoints below require `Authorization: Bearer <COMPUTE_TOKEN>`. Requests have a 2 MiB envelope limit except repository imports (8 MiB). Errors are JSON objects with an `error` string. IDs and terminal sessions contain 1–64 ASCII letters, digits, underscores or hyphens. The table uses `W` for `/v1/workspaces/{id}`.

| Method and path                           | Behavior                                                                                                                                                                                                 |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /v1/capabilities                      | Runtime mode, API version, profiles, reservation totals and available features.                                                                                                                          |
| POST W                                    | Create or start once. Send `{"profile":"small"}`. Conflicting profiles are rejected.                                                                                                                     |
| GET W                                     | Read id, profile, image, running flag and runtime state.                                                                                                                                                 |
| POST W/start, W/resume, W/stop, W/suspend | Idempotent lifecycle operations for an existing container.                                                                                                                                               |
| DELETE W                                  | Delete a stopped container and its managed volume. Core must obtain explicit deletion confirmation first.                                                                                                |
| GET W/files?path=&offset=0                | Up to 200 children and nextOffset, or UTF-8 text, path and SHA-256 revision. Use offset 0 for the first page. A nextOffset of 0 means end.                                                               |
| PUT W/files                               | Send path, content and revision. Use null for a new file. Mismatched revisions fail with 409.                                                                                                            |
| POST W/files                              | Send action mkdir, rename, copy or delete, path, destination to and existing file revision where applicable. Only empty directories can be deleted. Copy supports files.                                 |
| POST W/git                                | Send action init, status, stage, unstage, diff, commit, log, branch, switch, branches, clone, fetch, pull or push. Supply path, staged, branch, message or repository as needed. Returns output as text. |
| POST W/import                             | Import one raw GitHub tar.gz snapshot with Content-Type application/gzip and no Content-Encoding into an empty workspace. Returns files and bytes.                                                       |
| GET W/devcontainer                        | Read-only compatibility check of .devcontainer/devcontainer.json then .devcontainer.json.                                                                                                                |
| GET W/metrics                             | Docker CPU nanoseconds, memory bytes, PID count and a workspace-reported logical storage estimate. Missing Docker counters may be null.                                                                  |
| WS W/lsp?language=typescript              | Single-document JSON-RPC language service. Also accepts javascript. The Core proxy requires ENABLE_LSP=true and a Docker workspace.                                                                      |
| WS W/terminal?session=ID                  | Interactive Bash PTY. Core authenticates the original socket and connects without forwarding browser Origin or cookies.                                                                                  |
| HTTP or WS W/preview/{port}/{path}        | Forward to the selected workspace loopback, ports 1024–65535. No arbitrary host input.                                                                                                                   |

Editor paths use Go's root-scoped filesystem API. Symlinks, special files, .git paths, binary documents and files over 1 MiB are excluded. Writes use sibling temporary files and file and directory synchronization. Editor mutations serialize by workspace. Concurrent terminal writers bypass this lock. A shell save between the revision check and rename can still race an editor save. The storage scan counts logical bytes of regular files, including Git, with a three-second, 100,000-entry and 64-level limit. An incomplete result sets complete to false. This does not enforce disk quotas.

Terminal inputs are JSON messages such as `{"type":"input","data":"pwd\r"}` and `{"type":"resize","cols":90,"rows":30}`. Replies contain type output with UTF-8 data or type exit with a numeric code. A code of -1 indicates unavailable status. Reuse the same session ID on reconnect. One writer, four sessions per workspace, 32 per node, 64 KiB input frames, a 32-chunk output queue and a two-hour shell lifetime bound resource use. Output is backpressured. Acknowledged replay is unavailable. Run `exit` inside the shell to terminate it.

Preview requests use a new Docker exec connection to an in-workspace loopback helper. The proxy allows a small request header set and strips credential and cookie headers. Its TCP lifetime is bounded to 15 minutes. The public-facing gateway must separately enforce preview origin isolation, grant expiration, authenticated WebSocket upgrades, session revocation, redirect policy and bandwidth limits. Never route this endpoint directly to Studio's origin.

### JavaScript and TypeScript language service

Rebuild the workspace image and create a fresh fixture before setting `ENABLE_LSP=true` on Core. Existing containers retain their previous image even if the tag was rebuilt. Use a separate node and fresh IDs for testing. Never discard owner volumes to upgrade the helper.

The workspace runs the pinned TypeScript compiler service (Apache-2.0) under the workspace UID with a 256 MiB V8 old-space limit and a two-hour process lifetime. This limit does not cap all native allocations. The service uses one open document and standard TypeScript library declarations. It does not load workspace configuration, dependencies, plugins, other source files, or a language server chosen by a repository. Unresolved imports and missing framework or Node types are expected. Diagnostics are advisory. This service does not replace project builds or test execution.

Send one JSON-RPC 2.0 object per WebSocket text message. The supported LSP subset uses numeric request IDs, UTF-16 coordinates and absolute file URIs beneath `file:///workspace/`. Send `initialize`, `initialized`, `textDocument/didOpen`, full-buffer `textDocument/didChange` with increasing versions, `textDocument/completion`, `textDocument/didClose`, `shutdown` and `exit`. The server pushes `textDocument/publishDiagnostics` on open, change and close. Close the socket when the editor is no longer active. The server accepts up to 128 KiB of UTF-8 source and returns up to 100 diagnostics or completions per message. The node limits sockets to two per workspace, 16 per node and 30 incoming messages per second per connection, each up to 1 MiB. Slow peers, invalid frames or over-limit connections are closed. Core rechecks session and workspace state while connected.

Run `pnpm exec vitest run services/compute/lsp/service.test.ts` from the root for buffer and protocol checks. The Docker integration also checks real diagnostics, updates and completion inside an isolated fixture. With Compute running and its token exported, `pnpm test:compute` exercises the authenticated API bridge, editor writes, local Git, PTY, preview, mock review and lifecycle.

### Repository and Dev Container policy

The pinned Node 24 Bookworm base includes Node, Git, Python 3 and Bash. Git runs only inside this boundary, without automatic credentials or Git hooks. Diff and log output are bounded. The default network is none, so package downloads and remote Git operations are unavailable. Remote operations only accept explicit github.com HTTPS repository URLs. No private installation credentials are implemented here. Authenticated push is unverified and ordinarily fails without a broker.

For a separately administered trusted test network only, `COMPUTE_NETWORK` accepts a pre-existing `devora-egress-*` network. Its name is not a security control. Require independently verified deny-by-default routing, destination policy, metadata blocking and workspace isolation before enabling it. A plain bridge network is unsafe. Never inject host proxy credentials. The evaluation runtime disallows this option.

Core can instead authenticate a GitHub App download and send only the compressed repository bytes to the import endpoint. Never include an installation token, signed URL, or OAuth credential. Import runs inside the container before exposing a workspace to interactive clients. The helper bounds input to 8 MiB compressed, 64 MiB expanded, 8 MiB per file, 10,000 entries and 64 path separators. It validates the entire stream, strips one common root, and rejects links, special files, duplicate paths, .git metadata, traversal and multiple gzip members. Files are created exclusively, with best-effort cleanup of newly created entries on I/O failure. A crash may leave partial files. Keep the workspace unavailable until reconciliation. This snapshot contains no Git history. The import endpoint does not initialize Git or contact GitHub.

The Dev Container preflight accepts strict JSON up to 64 KiB, display name, exact selected image, /workspace, up to 16 candidate forward ports, and compatible CPU and memory requirements in integer mb or gb units. It rejects unknown directives including privilege, mounts, Dockerfile builds, lifecycle commands, Features and environment injection. It never executes configuration or opens ports. Runtime choice and policy stay with the operator.

## Isolation decision and release gates

Ordinary Docker is a development tool. The opt-in `COMPUTE_MODE=gvisor-evaluation` policy requires a digest-pinned `COMPUTE_IMAGE`, network none, a registered runsc runtime, cgroup v2, memory and swap limiting, PID limiting and CPU period and quota controls. For a locally built evaluation image the immutable ID can be obtained with `docker image inspect devora-workspace:local --format '{{.Id}}'`. The node refuses startup or admission if checks fail. It explicitly requests runsc and rejects conflicting container metadata. Before first start and on reuse the node inspects the recorded workspace UID and directory, network and namespace configuration, capabilities, device grants, port bindings, mounts and temporary filesystem. Unexpected settings fail closed. A failed inspection can require operator reconciliation. Preserve the volume and inspect the exact workspace labels before taking any recovery action. There is no automatic fallback. `NODE_ENV=production` is rejected.

gVisor permits an OCI-based compatibility evaluation through the existing daemon interface. It adds syscall compatibility and operational risks and requires independent validation of the installed binary. A microVM alternative would require a separate lifecycle, image pipeline, KVM-capable hosts and additional guest management. Neither path has been validated for public workloads.

Before release verify kernel and runtime integrity, real limits under contention, storage quota enforcement, filesystem backup and restore, network isolation, tenant fencing, hostile-code handling, workload cleanup, image signatures and vulnerability scans on target hosts. The current loopback bearer model needs authenticated node identity, key rotation, heartbeats and fencing before expanding beyond one local node. The helper is inside a workspace and its responses are untrusted. Never treat those responses as authorization, proof of verification or a trusted billing record.

The only direct Go module dependency is Gorilla WebSocket v1.5.3 (BSD-2-Clause), used for frame handling and upgrade validation. Docker image and transitive package licenses remain with their respective owners.
