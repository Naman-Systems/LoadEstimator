# Setup & Deployment

How to get LoadEstimator and the partition demo running locally, and how to run
the KV nodes as long-lived services.

## Requirements

- Node.js 20 or newer (`node --version`)
- npm 9 or newer
- A POSIX shell (Linux/macOS) or WSL on Windows

No database, no Docker, and no external services are required.

## Install

```bash
git clone git@github.com:NamanBharsakale/LoadEstimator.git
cd LoadEstimator
npm install
npm test        # 21 tests, all should pass
```

## Build

The CLIs run straight from TypeScript through ts-node, so a build step is
optional. To emit JavaScript to `dist/`:

```bash
npm run build
```

## Running LoadEstimator

```bash
node bin/loadest.js estimate --rps 200 --nodes 3 --replication-factor 2 --cpu-per-req-ms 4
node bin/loadest.js sweep --rps-from 100 --rps-to 900 --step 100 --nodes 3 --cpu-per-req-ms 4
node bin/loadest.js explain
```

This is a pure calculator — it generates no traffic and needs nothing running.

## Running the KV nodes

The demo is two processes: a leader and a follower. Start each in its own
terminal.

```bash
# Terminal 1 — leader
NODE_ROLE=leader NODE_PORT=3001 PEER_URL=http://localhost:3002 node bin/kvnode.js

# Terminal 2 — follower
NODE_ROLE=follower NODE_PORT=3002 PEER_URL=http://localhost:3001 node bin/kvnode.js
```

Then drive them from a third terminal:

```bash
node bin/kvdemo.js put city Pune
node bin/kvdemo.js get city
node bin/kvdemo.js status
node bin/kvdemo.js scenario run partition-during-write
node bin/kvdemo.js scenario run partition-during-write-ap
```

### Environment variables

| Variable | Used by | Default | Purpose |
|----------|---------|---------|---------|
| `NODE_ROLE` | kvnode | `leader` | `leader` or `follower` |
| `NODE_PORT` | kvnode | `3001` | Port the node listens on |
| `PEER_URL` | kvnode | `http://localhost:3002` | URL of the other node |
| `CONSISTENCY_MODE` | kvnode | `cp` | `cp` (reject on partition) or `ap` (queue and replay) |
| `LEADER_URL` | kvdemo, scenarios | `http://localhost:3001` | Where the driver sends writes |
| `FOLLOWER_URL` | kvdemo, scenarios | `http://localhost:3002` | Follower address for reads/status |

## Running as background services

For a demo box that keeps the nodes up, run each one under a process manager.

### systemd (Linux)

Create `/etc/systemd/system/kv-leader.service`:

```ini
[Unit]
Description=KV demo leader
After=network.target

[Service]
WorkingDirectory=/opt/LoadEstimator
Environment=NODE_ROLE=leader
Environment=NODE_PORT=3001
Environment=PEER_URL=http://localhost:3002
ExecStart=/usr/bin/node bin/kvnode.js
Restart=on-failure
User=app

[Install]
WantedBy=multi-user.target
```

Copy it to `kv-follower.service` with `NODE_ROLE=follower`, `NODE_PORT=3002`, and
`PEER_URL=http://localhost:3001`, then:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now kv-leader kv-follower
sudo systemctl status kv-leader kv-follower
```

### pm2

```bash
npm install -g pm2
NODE_ROLE=leader   NODE_PORT=3001 PEER_URL=http://localhost:3002 pm2 start bin/kvnode.js --name kv-leader
NODE_ROLE=follower NODE_PORT=3002 PEER_URL=http://localhost:3001 pm2 start bin/kvnode.js --name kv-follower
pm2 save
```

## Ports

| Port | Service |
|------|---------|
| 3001 | Leader node HTTP |
| 3002 | Follower node HTTP |

Both bind to localhost. If you deploy them on separate hosts, set `PEER_URL`,
`LEADER_URL`, and `FOLLOWER_URL` to the reachable addresses and open the ports on
your firewall.

## Troubleshooting

- **`EADDRINUSE`** — another process holds 3001/3002. Change `NODE_PORT` or stop
  the other process (`lsof -i :3001`).
- **`kvdemo` reports it cannot reach the nodes** — the nodes are not running, or
  `LEADER_URL`/`FOLLOWER_URL` do not match the ports you started them on.
- **Writes fail with 503 during a partition** — expected in CP mode. Switch with
  `node bin/kvdemo.js mode ap` to accept and queue writes instead.
