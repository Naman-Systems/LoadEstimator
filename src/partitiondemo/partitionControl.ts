import { Request, Response, Router } from 'express';

export type ConsistencyMode = 'cp' | 'ap';

interface StoredWrite {
  key: string;
  value: string;
  timestamp: string;
}

export interface ReconcileEntry {
  key: string;
  value: string;
  ok: boolean;
  latencyMs?: number;
  error?: string;
}

export type ReconcileFn = (writes: StoredWrite[]) => Promise<ReconcileEntry[]>;

interface PartitionState {
  active: boolean;
  mode: ConsistencyMode;
  activatedAt: string | null;
  healedAt: string | null;
  partitionCount: number;
  missedWrites: StoredWrite[];
  refusedWriteCount: number;
}

const state: PartitionState = {
  active: false,
  mode: process.env.CONSISTENCY_MODE === 'ap' ? 'ap' : 'cp',
  activatedAt: null,
  healedAt: null,
  partitionCount: 0,
  missedWrites: [],
  refusedWriteCount: 0,
};

export function isPartitioned(): boolean {
  return state.active;
}

export function getMode(): ConsistencyMode {
  return state.mode;
}

export function setMode(mode: ConsistencyMode): void {
  state.mode = mode;
}

export function setPartitioned(value: boolean): void {
  if (value && !state.active) {
    state.active = true;
    state.activatedAt = new Date().toISOString();
    state.healedAt = null;
    state.partitionCount++;
  } else if (!value && state.active) {
    state.active = false;
    state.healedAt = new Date().toISOString();
  } else {
    state.active = value;
  }
}

export function recordMissedWrite(key: string, value: string): void {
  state.missedWrites.push({ key, value, timestamp: new Date().toISOString() });
}

export function incrementRefusedWrites(): void {
  state.refusedWriteCount++;
}

export function getMissedWrites(): StoredWrite[] {
  return [...state.missedWrites];
}

export function clearMissedWrites(): void {
  state.missedWrites.length = 0;
}

export function getPartitionState(): PartitionState {
  return { ...state, missedWrites: [...state.missedWrites] };
}

export function createPartitionRouter(reconcile?: ReconcileFn): Router {
  const router = Router();

  router.get('/mode', (_req: Request, res: Response) => {
    res.json({ mode: state.mode });
  });

  router.post('/mode/:mode', (req: Request, res: Response) => {
    const mode = req.params.mode;
    if (mode !== 'cp' && mode !== 'ap') {
      res.status(400).json({ error: 'mode must be "cp" or "ap"' });
      return;
    }
    setMode(mode);
    console.log(`[mode] consistency mode set to ${mode.toUpperCase()}`);
    res.json({ ok: true, mode });
  });

  router.post('/partition/on', (_req: Request, res: Response) => {
    if (state.active) {
      res.json({ ok: true, partitioned: true, message: 'Partition already active' });
      return;
    }
    setPartitioned(true);
    console.log(`[partition] ACTIVATED — node is now isolated (partition #${state.partitionCount})`);
    res.json({
      ok: true,
      partitioned: true,
      activatedAt: state.activatedAt,
      partitionCount: state.partitionCount,
    });
  });

  router.post('/partition/off', async (_req: Request, res: Response) => {
    if (!state.active) {
      res.json({ ok: true, partitioned: false, message: 'Partition already healed' });
      return;
    }

    const missed = getMissedWrites();
    setPartitioned(false);

    let reconciliation: ReconcileEntry[] | null = null;
    if (state.mode === 'ap' && reconcile && missed.length > 0) {
      console.log(`[partition] HEALED — replaying ${missed.length} queued write(s) to peer (AP mode)`);
      reconciliation = await reconcile(missed);
      const replayed = reconciliation.filter(r => r.ok).length;
      console.log(`[partition] reconciliation complete: ${replayed}/${reconciliation.length} replayed`);
    } else {
      console.log(`[partition] HEALED — node reconnected. Missed writes: ${missed.length}`);
    }
    clearMissedWrites();

    res.json({
      ok: true,
      partitioned: false,
      mode: state.mode,
      healedAt: state.healedAt,
      missedWritesDuringPartition: missed,
      reconciliation,
    });
  });

  router.get('/partition/status', (_req: Request, res: Response) => {
    res.json(getPartitionState());
  });

  return router;
}
