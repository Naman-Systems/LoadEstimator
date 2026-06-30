import { Request, Response, Router } from 'express';

let partitioned = false;
const missedWrites: Array<{ key: string; value: string }> = [];

export function isPartitioned(): boolean {
  return partitioned;
}

export function setPartitioned(value: boolean): void {
  partitioned = value;
}

export function recordMissedWrite(key: string, value: string): void {
  missedWrites.push({ key, value });
}

export function getMissedWrites(): Array<{ key: string; value: string }> {
  return [...missedWrites];
}

export function clearMissedWrites(): void {
  missedWrites.length = 0;
}

export function createPartitionRouter(): Router {
  const router = Router();

  router.post('/partition/on', (_req: Request, res: Response) => {
    partitioned = true;
    console.log('[partition] Partition ENABLED — node is isolated');
    res.json({ ok: true, partitioned: true });
  });

  router.post('/partition/off', async (_req: Request, res: Response) => {
    partitioned = false;
    console.log('[partition] Partition DISABLED — node reconnected');

    // Flush missed writes if any
    const missed = getMissedWrites();
    clearMissedWrites();
    res.json({ ok: true, partitioned: false, missedWritesFlushed: missed.length });
  });

  return router;
}
