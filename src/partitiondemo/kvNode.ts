import express, { Request, Response } from 'express';
import { replicateToPeer, ReplicationResult, getReplicationStats } from './replication';
import {
  isPartitioned,
  createPartitionRouter,
  incrementRefusedWrites,
  recordMissedWrite,
  getMode,
  ReconcileEntry,
} from './partitionControl';

const app = express();
app.use(express.json());

const store = new Map<string, string>();

const NODE_ROLE = (process.env.NODE_ROLE ?? 'leader') as 'leader' | 'follower';
const NODE_PORT = parseInt(process.env.NODE_PORT ?? '3001', 10);
const PEER_URL = process.env.PEER_URL ?? 'http://localhost:3002';

let lastReplicatedAt: string | null = null;
let writeCount = 0;
let failedWrites = 0;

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
      if (getMode() === 'ap') {
        store.set(key, value);
        writeCount++;
        recordMissedWrite(key, value);
        res.status(202).json({
          ok: true,
          key,
          role: NODE_ROLE,
          mode: 'ap',
          queued: true,
          note: 'AP mode: applied locally, replication queued until partition heals',
          latencyMs: Date.now() - reqStart,
        });
        return;
      }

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

app.get('/kv/:key', async (req: Request, res: Response) => {
  const { key } = req.params;
  const consistent = req.query['consistent'] === 'true';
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

app.get('/status', (_req: Request, res: Response) => {
  const repStats = NODE_ROLE === 'leader' ? getReplicationStats() : null;

  res.json({
    role: NODE_ROLE,
    port: NODE_PORT,
    mode: getMode(),
    partitioned: isPartitioned(),
    storeSize: store.size,
    lastReplicatedAt,
    writeCount,
    failedWrites,
    replicationStats: repStats,
  });
});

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

async function reconcileWithPeer(
  writes: Array<{ key: string; value: string; timestamp: string }>
): Promise<ReconcileEntry[]> {
  const log: ReconcileEntry[] = [];
  for (const w of writes) {
    const result = await replicateToPeer(PEER_URL, w.key, w.value);
    if (result.ok) lastReplicatedAt = new Date().toISOString();
    log.push({ key: w.key, value: w.value, ok: result.ok, latencyMs: result.latencyMs, error: result.error });
  }
  return log;
}

app.use(createPartitionRouter(NODE_ROLE === 'leader' ? reconcileWithPeer : undefined));

export function start(): void {
  app.listen(NODE_PORT, () => {
    console.log(`[kvnode] role=${NODE_ROLE} port=${NODE_PORT} peer=${PEER_URL}`);
  });
}

export { app, store, NODE_ROLE, NODE_PORT };
