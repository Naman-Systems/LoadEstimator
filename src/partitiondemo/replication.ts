import axios from 'axios';

export interface ReplicationResult {
  ok: boolean;
  error?: string;
  latencyMs?: number;
}

export interface ReplicationStats {
  totalAttempts: number;
  totalSuccesses: number;
  totalFailures: number;
  lastLatencyMs: number | null;
  p50LatencyMs: number | null;
  maxLatencyMs: number | null;
}

const latencySamples: number[] = [];
let totalAttempts = 0;
let totalSuccesses = 0;
let totalFailures = 0;

function recordLatency(ms: number): void {
  latencySamples.push(ms);
  // Keep last 1000 samples
  if (latencySamples.length > 1000) latencySamples.shift();
}

function percentile(sorted: number[], p: number): number {
  const idx = Math.floor((p / 100) * sorted.length);
  return sorted[Math.min(idx, sorted.length - 1)];
}

export function getReplicationStats(): ReplicationStats {
  if (latencySamples.length === 0) {
    return {
      totalAttempts,
      totalSuccesses,
      totalFailures,
      lastLatencyMs: null,
      p50LatencyMs: null,
      maxLatencyMs: null,
    };
  }
  const sorted = [...latencySamples].sort((a, b) => a - b);
  return {
    totalAttempts,
    totalSuccesses,
    totalFailures,
    lastLatencyMs: latencySamples[latencySamples.length - 1],
    p50LatencyMs: percentile(sorted, 50),
    maxLatencyMs: sorted[sorted.length - 1],
  };
}

export async function replicateToPeer(
  peerUrl: string,
  key: string,
  value: string
): Promise<ReplicationResult> {
  const start = Date.now();
  totalAttempts++;
  try {
    await axios.post(
      `${peerUrl}/internal/replicate`,
      { key, value },
      { timeout: 2000 }
    );
    const latencyMs = Date.now() - start;
    totalSuccesses++;
    recordLatency(latencyMs);
    console.log(`[replication] PUT ${key} -> peer OK (${latencyMs}ms)`);
    return { ok: true, latencyMs };
  } catch (err: unknown) {
    const latencyMs = Date.now() - start;
    totalFailures++;
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[replication] PUT ${key} -> peer FAILED (${latencyMs}ms): ${msg}`);
    return { ok: false, error: msg, latencyMs };
  }
}
