import express, { Request, Response } from 'express';
import { replicateToPeer, ReplicationResult, getReplicationStats } from './replication';
import { isPartitioned, createPartitionRouter, incrementRefusedWrites, recordMissedWrite } from './partitionControl';

const app = express();
app.use(express.json());

const store = new Map<string, string>();

const NODE_ROLE = (process.env.NODE_ROLE ?? 'leader') as 'leader' | 'follower';
const NODE_PORT = parseInt(process.env.NODE_PORT ?? '3001', 10);
const PEER_URL = process.env.PEER_URL ?? 'http://localhost:3002';

let lastReplicatedAt: string | null = null;
let writeCount = 0;
let failedWrites = 0;

// PUT /kv/:key
app.put('/kv/:key', async (req: Request, res: Response) => {
  const { key } = req.params;
  const { value } = req.body as { value: string };
  const reqStart = Date.now();

  if (typeof value !== 'string') {
    res.status(400).json({ error: 'body.value must be a string' });
    return;
  }

  if (NODE_ROLE === 'leader') {
    if (isPartitioned()) {
      failedWrites++;
      incrementRefusedWrites();
      recordMissedWrite(key, value);
      res.status(503).json({
        error: 'CP mode: cannot reach quorum — partition is active. Write refused.',
        role: NODE_ROLE,
        partitioned: true,
        latencyMs: Date.now() - reqStart,
      });
      return;
    }

    // Replicate to follower synchronously (quorum ack required)
    const repResult: ReplicationResult = await replicateToPeer(PEER_URL, key, value);
    if (!repResult.ok) {
      failedWrites++;
      res.status(503).json({
        error: `CP mode: replication to peer failed — ${repResult.error}. Write refused.`,
        role: NODE_ROLE,
        replicationLatencyMs: repResult.latencyMs,
        latencyMs: Date.now() - reqStart,
      });
      return;
    }

    lastReplicatedAt = new Date().toISOString();
  }

  store.set(key, value);
  writeCount++;

  res.status(200).json({
    ok: true,
    key,
    role: NODE_ROLE,
    latencyMs: Date.now() - reqStart,
  });
});

// GET /kv/:key
app.get('/kv/:key', async (req: Request, res: Response) => {
  const { key } = req.params;
  const consistent = req.query['consistent'] === 'true';

  if (consistent && NODE_ROLE === 'leader' && !isPartitioned()) {
    // Consistent read: serve from local (leader is always authoritative in CP model)
  }

  const value = store.get(key);
  if (value === undefined) {
    res.status(404).json({ error: `Key "${key}" not found`, role: NODE_ROLE });
    return;
  }

  res.status(200).json({
    key,
    value,
    role: NODE_ROLE,
    stale: NODE_ROLE === 'follower' && !consistent,
  });
});

// GET /status
app.get('/status', (_req: Request, res: Response) => {
  const repStats = NODE_ROLE === 'leader' ? getReplicationStats() : null;

  res.json({
    role: NODE_ROLE,
    port: NODE_PORT,
    partitioned: isPartitioned(),
    storeSize: store.size,
    lastReplicatedAt,
    writeCount,
    failedWrites,
    replicationStats: repStats,
  });
});

// POST /internal/replicate — called by leader to sync follower
app.post('/internal/replicate', (req: Request, res: Response) => {
  if (isPartitioned()) {
    res.status(503).json({ error: 'Node is partitioned, refusing replication' });
    return;
  }

  const { key, value } = req.body as { key: string; value: string };
  if (typeof key !== 'string' || typeof value !== 'string') {
    res.status(400).json({ error: 'key and value must be strings' });
    return;
  }

  store.set(key, value);
  console.log(`[follower] Replicated key="${key}" from leader`);
  res.status(200).json({ ok: true, key });
});

// Partition control routes (POST /partition/on, POST /partition/off)
app.use(createPartitionRouter());

export { app, store, NODE_ROLE, NODE_PORT };

// Start server only when run directly (not imported in tests)
if (require.main === module) {
  app.listen(NODE_PORT, () => {
    console.log(`[kvnode] role=${NODE_ROLE} port=${NODE_PORT} peer=${PEER_URL}`);
  });
}
