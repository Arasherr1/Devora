# Devora GitHub App integration

Core registers this module only when an operator supplies the full GitHub App configuration. Its REST routes use the existing browser session and CSRF protections. The single webhook route accepts signed GitHub deliveries. No credentials or live provider access are needed by the tests.

## Setup for an authorized test installation

1. Use one GitHub App for the optional integration. Supply its OAuth client ID and secret as `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. Configure `GITHUB_APP_ID` as the numeric app ID, `GITHUB_APP_SLUG` as the lowercase slug, `GITHUB_PRIVATE_KEY_FILE` as a mounted, read-only RSA private key outside the repository and `GITHUB_WEBHOOK_SECRET` as a random secret of at least 32 bytes. Keep these in the control plane. Never place them in Expo, Vite or workspace configuration.
2. Use the approved Studio HTTPS origin and callback path `/api/v1/auth/github/callback`. The GitHub App user token must belong to the same App as its server credentials. A standalone OAuth client's sign-in does not grant repository access.
3. Grant the App metadata read, contents read, and pull requests write only if enabling PR creation. Choose selected repositories on installation. This integration does not need contents write or administrator privileges.
4. Set the webhook URL to `/api/v1/github/webhook` on the approved API origin and choose JSON. Enable installation, installation repositories, GitHub App authorization and applicable membership and repository events. Deliver original bytes through the proxy. The webhook ingress must still be rate-limited.
5. Apply migrations and sign in. For newly selected repositories or expired access, sign in again. Test with a disposable approved fixture installation. Never perform test publication against an unrelated account.

## Access model

After a successful OAuth flow and identity transaction, `link` checks the immutable GitHub user ID and installation ownership against GitHub using the temporary user token. Discovery intersects the user's visible repositories with active installations of this App. A single sync reads up to three pages of installations, twelve pages of repositories and 500 distinct repositories, with a 20-second deadline. The database stores only access metadata for 15 minutes. Failed sync leaves the platform session usable without repository grants. Suspension, identity unlinking and authorization expiry invalidate access. The GitHub user token is never persisted.

Every branch read, snapshot, PR creation and PR status request requires an unexpired principal-scoped grant. The module verifies the active installation and App ID, creates a one-repository installation token with the required permissions, checks expiry, repository identity and returned scope, verifies the user's current collaborator permission and rechecks the database grant. The App signs its own short-lived JWT through Node's RSA signing API. Installation tokens are discarded after best-effort revocation and never shared with Studio, workspaces, logs or the database. Access fails closed if GitHub omits scope evidence or does not confirm sufficient permission. Public repositories can also be unavailable through this flow when GitHub reports no collaborator role.

The OAuth identity is separate from installation authorization. User deauthorization depends on delivery of GitHub's signed revocation notice until the 15-minute metadata window expires. Access already in flight can race revocation. This cache does not remove copies already imported into persistent workspaces. A target deployment must review these tradeoffs and data deletion procedures.

## Endpoints

| Endpoint                                              | Contract                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /api/v1/github/repositories                       | Returns `repositories` with string IDs, full names, private flags, default branches and push eligibility. Includes the installation-management URL.                                                                                                                         |
| GET /api/v1/github/repositories/:repoId/branches      | Up to 100 supported branch names per page. Optional `page` starts at 1.                                                                                                                                                                                                     |
| POST /api/v1/github/repositories/:repoId/pulls        | Explicit publication of an existing remote branch. Body requires distinct `head`, `base`, a title and exact `confirmRepository` in owner/name form. Description `body` is optional. Current write permission is mandatory. Returns number, URL, state and merge flag.       |
| GET /api/v1/github/repositories/:repoId/pulls/:number | Rechecks access and reads remote status. No merge capability.                                                                                                                                                                                                               |
| POST /api/v1/github/webhook                           | HMAC-SHA-256 over raw JSON, constant-time verification, 1 MiB cap and transactional replay detection by both delivery ID and body hash. Returns 202 for valid deliveries, with `accepted:false` for duplicates. Webhooks can invalidate grants but cannot grant privileges. |

PR approval covers the named remote branches at submission. A branch can advance before GitHub processes the request. The API cannot push local changes, create cross-repository pull requests or merge. A 30-day publication journal records the user, repository, one-way intent fingerprint, state and PR number. Duplicate intent is refused. Failed or interrupted publication can leave an uncertain outcome. Inspect GitHub before issuing another request. No automatic write retries. Webhook digests expire after eight days. A five-minute job purges expired records while the integration is enabled.

## Snapshot transfer

The server-only `archive(userId, repoId, branch)` resolves a supported branch to a fixed commit. It fetches GitHub's tarball redirect with the scoped token and follows one HTTPS redirect only to the matching repository and commit on `codeload.github.com`. The second request forwards no bearer, cookies or referrer. Never log the signed redirect URL. Compressed transfers are capped at 8 MiB and must begin with the gzip signature. All GitHub JSON responses are capped at 2 MiB. The operation has a 25-second network deadline with up to two additional seconds for revocation.

Cloud forwards the untrusted archive to Compute. Only the isolated extraction layer may inspect or unpack it. The compressed limit is insufficient protection against decompression bombs, archive traversal, links or device files. The imported snapshot excludes Git history and credentials. Private Git push and remote tracking are unavailable. Branch validation supports conservative ASCII names up to 200 characters.

Safe GETs retry once on selected transient gateway errors. Explicit GitHub rate limits trigger a bounded process-wide cooldown. Production needs coordinated backpressure, telemetry and live contract checks across all control-plane instances.

## Verification

Run `pnpm exec vitest run services/github`. The suite uses Fastify, PostgreSQL via PGlite, an ephemeral signing key and an injected HTTP transport. It checks identity, installation scope, revocation, replay, permission changes, branch validation, archive routing and size, publication intent, replay suppression and rate limits. No actual GitHub request, webhook delivery, private repository import or remote publication has been verified by this suite.
