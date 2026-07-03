# LoadEstimator + Partition Demo

A small portfolio project to demonstrate distributed systems concepts — specifically queueing theory for capacity estimation and CAP theorem tradeoffs in a partitioned KV store. No cloud infra needed; runs entirely on localhost.

Two tools ship together:

- **`loadest`** — CLI that does M/M/1 queueing math to estimate latency and headroom at a given RPS. Useful for back-of-the-envelope capacity planning.
- **`kvnode` + `kvdemo`** — a two-node in-memory KV store where you can toggle a simulated network partition and watch the system choose consistency (CP mode) over availability.

---

## Getting started

```bash
git clone git@github.com:NamanBharsakale/LoadEstimator.git
cd LoadEstimator
npm install
npm test        # 18 tests, should all pass
```

Node 20+ required. No Docker, no databases, no env setup.

---

## LoadEstimator

The math is M/M/1 queueing theory. You tell it your RPS, node count, replication factor, and service time per request — it gives you estimated latency percentiles and how much headroom you have before the queue explodes.

### Single estimate

```bash
node bin/loadest.js estimate \
  --rps 200 \
  --nodes 3 \
  --replication-factor 2 \
  --cpu-per-req-ms 4
```

```
  LoadEstimator — M/M/1 Analysis

+------------------------+--------+------+
| Metric                 | Value  | Note |
+------------------------+--------+------+
| Utilization (ρ)        | 0.5333 | OK   |
| Per-node RPS           |   66.7 |      |
| Service rate μ (req/s) |  250.0 |      |
| Mean queue length L    | 1.1429 |      |
| Mean wait W (ms)       |  17.14 |      |
| p50 latency (ms)       |  11.83 |      |
| p95 latency (ms)       |  51.43 |      |
| p99 latency (ms)       |  78.86 |      |
| Headroom (%)           |   46.7 |      |
| Max sustainable RPS    |    338 |      |
+------------------------+--------+------+
```

### Sweep (shows latency curve as load increases)

```bash
node bin/loadest.js sweep \
  --rps-from 100 --rps-to 350 --step 50 \
  --nodes 3 --replication-factor 2 --cpu-per-req-ms 4
```

```
+-----+-------+----------+----------+----------+----------+--------+
| RPS | ρ     | p50 (ms) | p95 (ms) | p99 (ms) | Headroom | Status |
+-----+-------+----------+----------+----------+----------+--------+
| 100 | 0.267 |     7.53 |    32.73 |    50.18 |    73.3% | OK     |
| 150 | 0.400 |     9.20 |    40.00 |    61.33 |    60.0% | OK     |
| 200 | 0.533 |    11.83 |    51.43 |    78.86 |    46.7% | OK     |
| 250 | 0.667 |    16.56 |    72.00 |   110.40 |    33.3% | OK     |
| 300 | 0.800 |    27.60 |   120.00 |   184.00 |    20.0% | OK     |
| 350 | 0.933 |    96.60 |   420.00 |   644.00 |     6.7% | WARN   |
+-----+-------+----------+----------+----------+----------+--------+
```

Latency is relatively flat until ρ gets above ~0.8, then it starts climbing fast. At ρ ≥ 1 the queue is unbounded and the system falls over.

### Print the formulas

```bash
node bin/loadest.js explain
```

### Flags

| Flag | Default | Description |
|------|---------|-------------|
| `--rps` | required | Target requests/sec |
| `--nodes` | required | Number of nodes |
| `--replication-factor` | `1` | Multiplies per-node write load |
| `--cpu-per-req-ms` | required | Estimated service time per request |
| `--payload-kb` | — | Payload size (logged, not used in math) |
| `--p99-target-ms` | — | Adds breach warning to output |
| `--queue-model` | `mm1` | Only M/M/1 supported for now |

---

## Partition Demo

### How it works

Two Express servers run on different ports — one leader, one follower. Writes go to the leader, which synchronously replicates to the follower before acking the client (quorum = 2/2, CP mode). If you toggle the partition on, the leader can't reach the follower and refuses writes with a 503.

```
                    CLIENT
                      |
         PUT /kv/:key | GET /kv/:key
                      v
              +----------------+
              |  LEADER        |  :3001
              +-------+--------+
                      |  POST /internal/replicate
                      |  (synchronous before ack)
                      v
              +----------------+
              |  FOLLOWER      |  :3002
              +----------------+

  Partition ON  →  leader returns 503, no partial writes
  Partition OFF →  heals instantly, reports how many writes were missed
```

### Starting the nodes

Open two terminals:

```bash
# Terminal 1
NODE_ROLE=leader NODE_PORT=3001 PEER_URL=http://localhost:3002 node bin/kvnode.js

# Terminal 2
NODE_ROLE=follower NODE_PORT=3002 PEER_URL=http://localhost:3001 node bin/kvnode.js
```

### kvdemo commands

```bash
node bin/kvdemo.js put city "Pune"
node bin/kvdemo.js get city
node bin/kvdemo.js get city --stale          # read from follower, may lag
node bin/kvdemo.js partition on              # activate partition
node bin/kvdemo.js put city "Mumbai"         # fails: 503 CP mode
node bin/kvdemo.js partition off             # heal
node bin/kvdemo.js status                   # show both node states
node bin/kvdemo.js mode                      # show consistency mode
node bin/kvdemo.js mode ap                   # switch to AP mode (see below)
```

### Scripted demo scenario

```bash
node bin/kvdemo.js scenario run partition-during-write
```

Runs through 7 phases automatically and prints a trace + summary. Good for recording a demo or pasting output into a writeup.

```
  ===== Scenario: partition-during-write =====

  Phase 2: Writing 3 keys (both nodes healthy)
  [02] [+] PUT [alpha=1] | 4ms | Quorum ack received
  [03] [+] PUT [beta=2]  | 3ms | Quorum ack received

  Phase 4: Attempting writes during partition (expect 503)
  [06] [X] PUT [delta=4] | 1ms | CP mode: cannot reach quorum

  Phase 6: Verifying pre-partition keys still readable
  [10] [+] GET alpha | 2ms | value="1" matches expected

  ========== SCENARIO SUMMARY ==========
  Total operations : 6   Successful: 3   Failed (expected): 3
```

### AP mode (availability over consistency)

CP mode is the default. Switch the leader to AP mode and, during a partition, it
accepts writes locally (HTTP 202) and queues them instead of refusing. When the
partition heals, the queued writes are replayed to the follower and the two nodes
reconverge — availability is preserved at the cost of temporary inconsistency.

Set the mode at startup with `CONSISTENCY_MODE=ap`, or flip it at runtime:

```bash
node bin/kvdemo.js mode ap
node bin/kvdemo.js scenario run partition-during-write-ap
```

```
  Phase 4: Writing during partition (expect 202 Accepted, queued)
  [06] [+] PUT [gamma=3] | 12ms | AP mode: applied locally, replication queued until partition heals

  Phase 5: Follower has NOT seen the queued writes yet (inconsistency)
  [08] [+] GET@follower [gamma] | 12ms | not found — as expected during partition

  Phase 6: Healing partition — queued writes replay to follower
  [10] [-] PARTITION OFF | 51ms | Partition healed, replayed 2 queued write(s) to follower

  Phase 7: Follower is now consistent with the leader
  [11] [+] GET@follower [gamma] | 11ms | value="3"
```

| Mode | Write during partition | On heal |
|------|------------------------|---------|
| CP (default) | rejected with `503` | nothing to reconcile |
| AP | accepted with `202`, queued locally | queued writes replayed to follower |

---

## Project structure

```
src/
  loadestimator/
    queueing.ts         M/M/1 math
    sweep.ts            RPS sweep logic
    formatter.ts        ASCII table renderer
  partitiondemo/
    kvNode.ts           Express KV server (leader + follower)
    replication.ts      Sync leader→follower replication
    partitionControl.ts Partition state + missed write log
  cli/
    loadest.ts          loadest CLI entry
    kvdemo.ts           kvdemo CLI entry
scenarios/
  partitionDuringWrite.ts     CP-mode scripted scenario
  partitionDuringWriteAp.ts   AP-mode scripted scenario
tests/
  queueing.test.ts      11 unit tests (M/M/1 formulas)
  partition.test.ts     7 tests (KV store, replication, CP mode)
bin/
  loadest.js / kvnode.js / kvdemo.js    ts-node shims
```

---

## M/M/1 quick reference

| Symbol | Formula | What it means |
|--------|---------|---------------|
| μ | 1000 / cpuPerReqMs | Service rate per node (req/s) |
| λ_node | rps / nodes | Arrival rate per node |
| ρ | (λ_node × replicationFactor) / μ | Utilization (keep below 0.7 in prod) |
| L | ρ / (1 − ρ) | Mean queue length |
| W | L / λ_node | Mean wait time |
| p50 | W × 0.69 | Median latency estimate |
| p95 | W × 3.0 | p95 estimate |
| p99 | W × 4.6 | p99 estimate |

---

## Stack

TypeScript 5 / Node 20 / Express 4 / Commander / Axios / Vitest
