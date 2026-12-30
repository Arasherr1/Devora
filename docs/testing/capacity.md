# Development capacity experiment

Run `pnpm test:load`. The script creates a fresh embedded PostgreSQL database, seeds 200 generated accounts and submits a burst of 50 workspace requests. It uses 50 session identities through Fastify injection in four waves, then reads 40 files, submits 15 offline chat requests and reconciles one interrupted reservation. It asserts capacity before and after recovery. No host is provisioned. The simulation sets virtual capacity to 80 cores and 163,840 MiB.

One local run recorded 40 running rows and 10 queued after 708 ms. Across 240 injected GETs p95 was 130 ms with no failures. All 15 fixture requests were accepted in the burst. Accepted count is not concurrent execution or throughput. On simulated recovery there were 40 running, nine queued and one stopped. Total measured interval was 1,578 ms, with 2,294 ms process CPU, 1,177,216 KiB high-water RSS and 72,660 bytes in measured response bodies. RSS includes embedded database startup. Times depend on competing local work.

This measures orchestration and DB-backed files only. No network latency, actual containers, persisted terminal data, real models, persistent disk IO under contention or transport reconnection were measured in this experiment. Local Docker integration tests run one active fixture. Their results cannot be multiplied to predict fleet performance.

## Planning bounds

At strict reservation without CPU overcommit, 20–40 standard workspaces reserve 40–80 vCPUs and 80–160 GiB of memory before overhead. Keeping 20% free implies 50–100 schedulable host vCPUs and 100–200 GiB before separate infrastructure and failure reserves. At 400 full 10 GiB quotas, 4,000 GiB logical capacity excludes images, snapshots, replication and backups. This is arithmetic on requested profiles. Size actual nodes from measured peaks, CPU steal, IOPS, throughput and p95 startup at target concurrency.

Before a real pilot, measure (1) 50 authenticated WebSocket reconnects during node loss, (2) output bursts with slow readers, (3) preview and hot-reload traffic, (4) file synchronization under concurrent writers, (5) builds at disk and process limits, (6) 15 simultaneous agent executions on approved models. Include failure rates, queue time, disk and network counters, overhead of hardening, memory headroom and interrupted write recovery. Do not infer a production SLA from this report.

## Repeat on 442cecc

A fresh PGlite run with the storage budget and run grant migration in place reported 200 generated accounts, 50 injected clients, 40 running records, ten queued, 1,385 ms for the burst, 240 GETs at 254 ms p95, 72,660 response bytes and zero reported failures. This script counts 429 separately from other failures. It accepted 15 offline requests and reported no AI backpressure. After simulated recovery there were 40 running, nine queued and one stopped. The run lasted 3,282 ms with 4,449 ms of process CPU and 1,219,868 KiB maximum RSS. Host concurrency and WASM startup affect timings. This result cannot size production nodes or establish a network service objective.
