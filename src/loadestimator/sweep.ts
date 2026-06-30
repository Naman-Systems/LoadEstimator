import { compute, QueueingResult } from './queueing';

export interface SweepInput {
  rpsFrom: number;
  rpsTo: number;
  step: number;
  nodes: number;
  cpuPerReqMs: number;
  replicationFactor: number;
}

export interface SweepRow {
  rps: number;
  result: QueueingResult;
}

export function sweep(input: SweepInput): SweepRow[] {
  const rows: SweepRow[] = [];

  for (let rps = input.rpsFrom; rps <= input.rpsTo; rps += input.step) {
    const result = compute({
      rps,
      nodes: input.nodes,
      cpuPerReqMs: input.cpuPerReqMs,
      replicationFactor: input.replicationFactor,
    });
    rows.push({ rps, result });
  }

  return rows;
}
