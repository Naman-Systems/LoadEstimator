export interface QueueingInput {
  rps: number;
  nodes: number;
  cpuPerReqMs: number;
  replicationFactor: number;
}

export interface QueueingResult {
  utilization: number;
  serviceRatePerNode: number;
  meanQueueLength: number;
  meanWaitMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  headroomPct: number;
  maxSustainableRps: number;
  perNodeRps: number;
  warning: string | null;
  error: string | null;
}

export function compute(input: QueueingInput): QueueingResult {
  const { rps, nodes, cpuPerReqMs, replicationFactor } = input;

  if (nodes <= 0) throw new Error('nodes must be > 0');
  if (cpuPerReqMs <= 0) throw new Error('cpuPerReqMs must be > 0');
  if (rps < 0) throw new Error('rps must be >= 0');
  if (replicationFactor < 1) throw new Error('replicationFactor must be >= 1');

  const perNodeRps = rps / nodes;

  // Service rate: requests per second a single node can handle
  const serviceRatePerNode = 1000 / cpuPerReqMs;

  // Utilization: replicationFactor multiplies write load per node
  const utilization = (perNodeRps * replicationFactor) / serviceRatePerNode;

  let warning: string | null = null;
  let error: string | null = null;

  if (utilization >= 1) {
    error = `System is unstable: utilization ρ = ${utilization.toFixed(3)} >= 1.0. Queue grows without bound.`;
  } else if (utilization >= 0.9) {
    warning = `Approaching instability: utilization ρ = ${utilization.toFixed(3)} >= 0.9.`;
  }

  // M/M/1 mean queue length (includes server): L = ρ / (1 - ρ)
  // Clamp to avoid division by zero or negative
  const safeDenom = Math.max(1 - utilization, 0.0001);
  const meanQueueLength = utilization / safeDenom;

  // Mean wait time (Little's Law): W = L / λ_node, converted to ms
  // λ_node = perNodeRps (effective arrival rate at one node)
  const lambdaNode = perNodeRps > 0 ? perNodeRps : 0.0001;
  const meanWaitMs = (meanQueueLength / lambdaNode) * 1000;

  // Percentile approximations (exponential distribution)
  const p50Ms = meanWaitMs * 0.69;
  const p95Ms = meanWaitMs * 3.0;
  const p99Ms = meanWaitMs * 4.6;

  const headroomPct = (1 - utilization) * 100;

  // Max sustainable RPS: at 90% utilization cap, accounting for replication
  const maxSustainableRps = (serviceRatePerNode * 0.9 * nodes) / replicationFactor;

  return {
    utilization,
    serviceRatePerNode,
    meanQueueLength,
    meanWaitMs,
    p50Ms,
    p95Ms,
    p99Ms,
    headroomPct,
    maxSustainableRps,
    perNodeRps,
    warning,
    error,
  };
}
