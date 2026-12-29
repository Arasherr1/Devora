# Development monitoring

The Account page displays the signed-in user's authenticated `GET /api/v1/usage` snapshot. All owned records count toward storage, including those in another runtime. Active count and CPU and RAM refer to reservations. Database file bytes exclude Docker volumes, database overhead, checkpoints and backups. AI units measure budgeted text bytes. Daily counters reset at the UTC date boundary. Local examples are unlabeled by price and never imply billing.

The Account administration panel requires the database admin role and shows totals, queue state and audited control actions. A role must be granted through a separately authorized operator procedure. Do not elevate via the application. `GET /api/v1/admin/metrics` uses the same session and role policy and writes an audit event. Keep the endpoint internal. Use manual authenticated inspection in development. Do not configure a scraper with a personal session cookie. A dedicated read-only service identity and private transport are required for continuous collection.

The Prometheus histogram `devora_http_duration_seconds` measures all responses in the API process including errors and slow compute operations. Counters restart with the process. They contain no user IDs, file paths or prompts. The following alert thresholds are initial operator guidance.

- Investigate if errors exceed 1% over five minutes. Check service health, blocked transactions and the last change. Use request IDs to correlate sanitized failures.
- Investigate sustained p95 over 300 ms for ordinary control operations. The process-wide histogram includes compute so cannot establish that target by itself. Check queue depth and per-operation load-test results.
- At 80% of reserved storage check physical headroom and orphaned volumes. Drain before the physical limit, even if allocation counters are low. At queue depth 40, investigate stalled provisioning, reservations and the active user limit. Admission closes at 50 queued requests.
- For a suspected tenant boundary violation, isolate ingress and affected nodes. Retain sanitized audit and deployment metadata, invalidate sessions and tickets, rotate affected credentials, then reproduce and retest before enabling access. Never copy private files or bearer tokens into diagnostics.
