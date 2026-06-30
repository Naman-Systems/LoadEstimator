import { Request, Response, Router } from 'express';

interface PartitionState {
  active: boolean;
  activatedAt: string | null;
  healedAt: string | null;
  partitionCount: number;
  missedWrites: Array<{ key: string; value: string; timestamp: string }>;
  refusedWriteCount: number;
}

const state: PartitionState = {
  active: false,
  activatedAt: null,
  healedAt: null,
  partitionCount: 0,
  missedWrites: [],
  refusedWriteCount: 0,
};

export function isPartitioned(): boolean {
  return state.active;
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

export function getMissedWrites(): Array<{ key: string; value: string; timestamp: string }> {
  return [...state.missedWrites];
}

export function clearMissedWrites(): void {
  state.missedWrites.length = 0;
}

export function getPartitionState(): PartitionState {
  return { ...state, missedWrites: [...state.missedWrites] };
}

export function createPartitionRouter(): Router {
  const router = Router();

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

  router.post('/partition/off', (_req: Request, res: Response) => {
    if (!state.active) {
      res.json({ ok: true, partitioned: false, message: 'Partition already healed' });
      return;
    }

    const missed = getMissedWrites();
    setPartitioned(false);
    clearMissedWrites();

    console.log(`[partition] HEALED — node reconnected. Missed writes: ${missed.length}`);
    res.json({
      ok: true,
      partitioned: false,
      healedAt: state.healedAt,
      missedWritesDuringPartition: missed,
    });
  });

  router.get('/partition/status', (_req: Request, res: Response) => {
    res.json(getPartitionState());
  });

  return router;
}
