# LoadEstimator

Two tools in one repo:

1. **LoadEstimator** (`loadest`) — CLI that estimates latency, throughput, and capacity headroom using M/M/1 queueing theory. No load generated; pure math.
2. **Partition Demo** (`kvnode` + `kvdemo`) — 2-node in-memory KV store with controllable network partition simulation. Demonstrates CP-mode behavior (refuses writes when quorum is unreachable).

---

## Quick Start

```bash
# Install dependencies
npm install

# Run all tests
npm test
```

---

## LoadEstimator CLI

### `loadest estimate`

Estimates latency at a given load using M/M/1 queueing math.

```bash
node bin/loadest.js estimate \
  --rps 500 \
  --nodes 3 \
  --cpu-per-req-ms 4 \
  --replication-factor 2 \
  --p99-target-ms 50
```

Example output:

```
  LoadEstimator — M/M/1 Analysis

+------------------------+----------+------------------+
| Metric                 |    Value | Note             |
+------------------------+----------+------------------+
| Utilization (ρ)        |   0.8889 | OK               |
| Per-node RPS           |    166.7 |                  |
| Service rate μ (req/s) |    250.0 |                  |
| Mean queue length L    |   8.0000 |                  |
| Mean wait W (ms)       |    48.00 |                  |
| p50 latency (ms)       |    33.12 |                  |
| p95 latency (ms)       |   144.00 |                  |
| p99 latency (ms)       |   220.80 | BREACH (> 50ms)  |
| Headroom (%)           |     11.1 |                  |
| Max sustainable RPS    |      338 |                  |
+------------------------+----------+------------------+
```

### `loadest sweep`

Shows how latency blows up as RPS approaches saturation.

```bash
node bin/loadest.js sweep \
  --rps-from 100 \
  --rps-to 900 \
  --step 100 \
  --nodes 3 \
  --cpu-per-req-ms 4 \
  --replication-factor 1
```

Add `--csv` for machine-readable output.

### `loadest explain`

Prints all formulas and assumptions.

```bash
node bin/loadest.js explain
```

---

## Partition Demo

### Architecture

```
                    CLIENT
                      |
         PUT /kv/:key | GET /kv/:key
                      v
              +----------------+
              |  LEADER        |  :3001
              |  (Node A)      |
              +-------+--------+
                      |  POST /internal/replicate
                      |  (synchronous, quorum ack required)
                      v
              +----------------+
              |  FOLLOWER      |  :3002
              |  (Node B)      |
              +----------------+

        POST /partition/on  -> Isolates leader
        POST /partition/off -> Heals partition, reports missed writes
```

### CP Mode Guarantee

```
  Partition OFF (healthy)       Partition ON (isolated)
  ┌──────────┐  replicate       ┌──────────┐  X  ┌──────────┐
  │  leader  │ ──────────────>  │  leader  │     │ follower │
  │  (write) │                  │  (write) │     │          │
  └──────────┘                  └──────────┘     └──────────┘
  Leader waits for follower      Leader returns 503:
  ack before confirming write.   "Write refused — partition active"
  Both nodes have the data.      No partial write to just one node.
```

### Starting the nodes

Open two terminals:

**Terminal 1 — Leader**
```bash
NODE_ROLE=leader NODE_PORT=3001 PEER_URL=http://localhost:3002 node bin/kvnode.js
```

**Terminal 2 — Follower**
```bash
NODE_ROLE=follower NODE_PORT=3002 PEER_URL=http://localhost:3001 node bin/kvnode.js
```

### Using `kvdemo`

```bash
# Write a key
node bin/kvdemo.js put mykey "hello world"

# Read a key
node bin/kvdemo.js get mykey

# Read from follower (may be stale after partition)
node bin/kvdemo.js get mykey --node follower --stale

# Activate partition (leader will refuse writes)
node bin/kvdemo.js partition on

# Heal partition
node bin/kvdemo.js partition off

# Check both nodes status
node bin/kvdemo.js status
```

### Running the scripted scenario

```bash
node bin/kvdemo.js scenario run partition-during-write
```

This runs a 7-phase scripted demo:

1. Verifies both nodes are reachable
2. Writes 3 keys (alpha, beta, gamma) — all succeed
3. Activates partition
4. Attempts 3 writes (delta, epsilon, zeta) — all fail with 503
5. Heals partition
6. Reads back the 3 pre-partition keys — all readable
7. Prints final status and a summary table

Expected output (abridged):

```
  ===== Scenario: partition-during-write =====

  Phase 1: Verify both nodes are reachable
  [01] [-] STATUS (initial) | 8ms | leader: role=leader partitioned=false ...

  Phase 2: Writing 3 keys (both nodes healthy)
  [02] [+] PUT [alpha=1] | 4ms | Quorum ack received
  [03] [+] PUT [beta=2]  | 3ms | Quorum ack received
  [04] [+] PUT [gamma=3] | 2ms | Quorum ack received

  Phase 3: Activating network partition
  [05] [-] PARTITION ON | 2ms | Partition activated at 2024-...

  Phase 4: Attempting writes during partition (expect 503)
  [06] [X] PUT [delta=4]   | 1ms | CP mode: cannot reach quorum ...
  [07] [X] PUT [epsilon=5] | 1ms | CP mode: cannot reach quorum ...
  [08] [X] PUT [zeta=6]    | 0ms | CP mode: cannot reach quorum ...

  Phase 5: Healing partition
  [09] [-] PARTITION OFF | 2ms | Partition healed, missed: 3

  Phase 6: Verifying pre-partition keys
  [10] [+] GET alpha | 2ms | value="1" matches expected
  [11] [+] GET beta  | 1ms | value="2" matches expected
  [12] [+] GET gamma | 1ms | value="3" matches expected

  ========== SCENARIO SUMMARY ==========

  Total operations : 6
  Successful       : 3
  Failed (expected): 3
  Avg latency      : 3ms
```

---

## Project Structure

```
/
├── src/
│   ├── loadestimator/
│   │   ├── queueing.ts       # M/M/1 math (utilization, L, W, percentiles)
│   │   ├── sweep.ts          # RPS sweep logic
│   │   └── formatter.ts      # ASCII table renderer
│   ├── partitiondemo/
│   │   ├── kvNode.ts         # Express KV server (leader + follower modes)
│   │   ├── replication.ts    # Synchronous leader->follower replication
│   │   └── partitionControl.ts  # Partition toggle, missed write tracking
│   └── cli/
│       ├── loadest.ts        # loadest CLI entry point
│       └── kvdemo.ts         # kvdemo CLI entry point
├── scenarios/
│   └── partitionDuringWrite.ts  # Scripted 7-phase partition demo
├── tests/
│   ├── queueing.test.ts      # M/M/1 unit tests (11 cases)
│   └── partition.test.ts     # KV + replication + CP-mode tests (7 cases)
├── bin/
│   ├── loadest.js            # ts-node shim for loadest CLI
│   ├── kvnode.js             # ts-node shim for KV node server
│   └── kvdemo.js             # ts-node shim for kvdemo CLI
├── package.json
└── tsconfig.json
```

---

## M/M/1 Formulas

| Symbol | Formula | Meaning |
|--------|---------|---------|
| μ | 1000 / cpuPerReqMs | Service rate (req/s per node) |
| λ_node | rps / nodes | Arrival rate per node |
| ρ | (λ_node × replicationFactor) / μ | Utilization |
| L | ρ / (1 - ρ) | Mean queue length |
| W | L / λ_node | Mean wait (seconds) |
| p50 | W × 0.69 | 50th percentile latency |
| p95 | W × 3.0 | 95th percentile latency |
| p99 | W × 4.6 | 99th percentile latency |

**Rule of thumb:** keep ρ < 0.7 in production. At ρ = 0.9 the queue becomes 9x longer than at ρ = 0.5. At ρ ≥ 1 the system is unstable.

---

## Tech Stack

- TypeScript 5.x (strict mode)
- Node.js v20+
- Express 4.x (KV node HTTP server)
- Commander.js (CLI framework)
- Axios (inter-node HTTP, CLI driver)
- Vitest (unit + integration tests)
- ts-node (run TypeScript directly, no build step needed)
