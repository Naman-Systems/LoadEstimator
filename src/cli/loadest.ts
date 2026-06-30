#!/usr/bin/env ts-node
import { Command } from 'commander';
import { compute } from '../loadestimator/queueing';
import { sweep } from '../loadestimator/sweep';
import { renderTable, formatNum } from '../loadestimator/formatter';

const program = new Command();

program
  .name('loadest')
  .description('Load estimator using M/M/1 queueing theory')
  .version('1.0.0');

program
  .command('estimate')
  .description('Estimate latency, throughput, and capacity headroom')
  .requiredOption('--rps <number>', 'Requests per second (total)', parseFloat)
  .requiredOption('--nodes <number>', 'Number of server nodes', parseFloat)
  .requiredOption('--cpu-per-req-ms <number>', 'CPU time per request in milliseconds', parseFloat)
  .option('--replication-factor <number>', 'Replication factor (write load multiplier)', parseFloat, 1)
  .option('--payload-kb <number>', 'Payload size in KB (informational)', parseFloat, 0)
  .option('--p99-target-ms <number>', 'p99 latency target in ms (for SLO check)', parseFloat)
  .option('--queue-model <model>', 'Queue model (currently only mm1)', 'mm1')
  .action((opts) => {
    const result = compute({
      rps: opts.rps,
      nodes: opts.nodes,
      cpuPerReqMs: opts.cpuPerReqMs,
      replicationFactor: opts.replicationFactor,
    });

    if (result.error) {
      console.error(`\nERROR: ${result.error}\n`);
    } else if (result.warning) {
      console.warn(`\nWARN: ${result.warning}\n`);
    }

    const rows = [
      { metric: 'Utilization (ρ)', value: formatNum(result.utilization, 4), note: result.utilization >= 0.9 ? '⚠ HIGH' : 'OK' },
      { metric: 'Per-node RPS', value: formatNum(result.perNodeRps, 1), note: '' },
      { metric: 'Service rate μ (req/s)', value: formatNum(result.serviceRatePerNode, 1), note: '' },
      { metric: 'Mean queue length L', value: formatNum(result.meanQueueLength, 4), note: '' },
      { metric: 'Mean wait W (ms)', value: formatNum(result.meanWaitMs, 2), note: '' },
      { metric: 'p50 latency (ms)', value: formatNum(result.p50Ms, 2), note: '' },
      { metric: 'p95 latency (ms)', value: formatNum(result.p95Ms, 2), note: '' },
      { metric: 'p99 latency (ms)', value: formatNum(result.p99Ms, 2), note: p99Check(result.p99Ms, opts.p99TargetMs) },
      { metric: 'Headroom (%)', value: formatNum(result.headroomPct, 1), note: '' },
      { metric: 'Max sustainable RPS', value: formatNum(result.maxSustainableRps, 0), note: '' },
    ];

    if (opts.payloadKb > 0) {
      const bandwidthMbps = (opts.rps * opts.payloadKb * 8) / 1000;
      rows.push({ metric: 'Est. bandwidth (Mbps)', value: formatNum(bandwidthMbps, 2), note: '' });
    }

    console.log('\n  LoadEstimator — M/M/1 Analysis\n');
    console.log(renderTable(rows, [
      { key: 'metric', label: 'Metric' },
      { key: 'value', label: 'Value', align: 'right' },
      { key: 'note', label: 'Note' },
    ]));
    console.log();
  });

function p99Check(p99Ms: number, target: number | undefined): string {
  if (target == null) return '';
  return p99Ms <= target ? `OK (<= ${target}ms)` : `BREACH (> ${target}ms)`;
}

program
  .command('sweep')
  .description('Sweep RPS range and show latency curve')
  .requiredOption('--rps-from <number>', 'Starting RPS', parseFloat)
  .requiredOption('--rps-to <number>', 'Ending RPS', parseFloat)
  .requiredOption('--step <number>', 'RPS step size', parseFloat)
  .requiredOption('--nodes <number>', 'Number of server nodes', parseFloat)
  .requiredOption('--cpu-per-req-ms <number>', 'CPU time per request in milliseconds', parseFloat)
  .option('--replication-factor <number>', 'Replication factor', parseFloat, 1)
  .option('--csv', 'Output as CSV instead of ASCII table', false)
  .action((opts) => {
    const rows = sweep({
      rpsFrom: opts.rpsFrom,
      rpsTo: opts.rpsTo,
      step: opts.step,
      nodes: opts.nodes,
      cpuPerReqMs: opts.cpuPerReqMs,
      replicationFactor: opts.replicationFactor,
    });

    if (opts.csv) {
      console.log('rps,utilization,p50_ms,p95_ms,p99_ms,headroom_pct,status');
      for (const row of rows) {
        const r = row.result;
        const status = r.error ? 'UNSTABLE' : r.warning ? 'WARN' : 'OK';
        console.log(
          `${row.rps},${formatNum(r.utilization, 4)},${formatNum(r.p50Ms, 2)},${formatNum(r.p95Ms, 2)},${formatNum(r.p99Ms, 2)},${formatNum(r.headroomPct, 1)},${status}`
        );
      }
      return;
    }

    console.log('\n  LoadEstimator — RPS Sweep\n');
    const tableRows = rows.map(row => {
      const r = row.result;
      const status = r.error ? 'UNSTABLE' : r.warning ? 'WARN' : 'OK';
      return {
        rps: row.rps,
        utilization: formatNum(r.utilization, 3),
        p50_ms: formatNum(r.p50Ms, 2),
        p95_ms: formatNum(r.p95Ms, 2),
        p99_ms: formatNum(r.p99Ms, 2),
        headroom: formatNum(r.headroomPct, 1) + '%',
        status,
      };
    });

    console.log(renderTable(tableRows, [
      { key: 'rps', label: 'RPS', align: 'right' },
      { key: 'utilization', label: 'ρ', align: 'right' },
      { key: 'p50_ms', label: 'p50 (ms)', align: 'right' },
      { key: 'p95_ms', label: 'p95 (ms)', align: 'right' },
      { key: 'p99_ms', label: 'p99 (ms)', align: 'right' },
      { key: 'headroom', label: 'Headroom', align: 'right' },
      { key: 'status', label: 'Status' },
    ]));
    console.log();
  });

program
  .command('explain')
  .description('Print the formulas and assumptions used')
  .action(() => {
    console.log(`
  LoadEstimator — Formulas & Assumptions
  ========================================

  Model: M/M/1 (Markovian arrivals, Markovian service, single server per node)

  Inputs:
    rps                  — total incoming requests per second
    nodes                — number of server replicas
    cpuPerReqMs          — mean CPU time to process one request (ms)
    replicationFactor    — each write is replicated to N nodes (multiplies per-node load)

  Derived:
    perNodeRps           = rps / nodes
    μ (service rate)     = 1000 / cpuPerReqMs          [req/s per node]
    ρ (utilization)      = (perNodeRps × replicationFactor) / μ

  M/M/1 queue formulas:
    L (mean queue length) = ρ / (1 - ρ)
    W (mean wait, Little) = L / perNodeRps              [seconds]
                          → converted to ms

  Percentile approximations (exponential service time):
    p50  ≈ W × 0.69
    p95  ≈ W × 3.0
    p99  ≈ W × 4.6

  Stability:
    ρ >= 1.0   → ERROR: queue unbounded, system unstable
    ρ >= 0.9   → WARN: approaching instability
    headroom   = (1 - ρ) × 100%
    maxRPS     = μ × 0.9 × nodes / replicationFactor   [90% utilization cap]

  Assumptions:
    - Poisson arrival process (memoryless, bursty traffic)
    - Exponential service times (real CPUs deviate — use as lower-bound estimate)
    - Single queue per node (no work-stealing across nodes)
    - Replication adds synchronous CPU load on every write
    - No queuing at the network layer modeled
`);
  });

program.parse(process.argv);
