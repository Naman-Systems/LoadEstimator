import axios from 'axios';

export interface ReplicationResult {
  ok: boolean;
  error?: string;
  latencyMs?: number;
}

export async function replicateToPeer(
  peerUrl: string,
  key: string,
  value: string
): Promise<ReplicationResult> {
  const start = Date.now();
  try {
    await axios.post(
      `${peerUrl}/internal/replicate`,
      { key, value },
      { timeout: 2000 }
    );
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg, latencyMs: Date.now() - start };
  }
}
