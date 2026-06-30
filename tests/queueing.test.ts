import { describe, it, expect } from 'vitest';
import { compute } from '../src/loadestimator/queueing';

describe('M/M/1 queueing math', () => {
  it('computes utilization correctly with replication factor', () => {
    // rps=500, nodes=5, cpuPerReqMs=4, rf=2
    // perNodeRps = 100, mu = 250 req/s, rho = (100*2)/250 = 0.8
    const result = compute({ rps: 500, nodes: 5, cpuPerReqMs: 4, replicationFactor: 2 });
    expect(result.utilization).toBeCloseTo(0.8, 5);
  });

  it('computes L=1 and correct W when rho=0.5', () => {
    // rho = 0.5 => L = 0.5/(1-0.5) = 1
    // perNodeRps*replicationFactor = mu*0.5
    // mu = 1000/cpuPerReqMs; let cpuPerReqMs=10 => mu=100 req/s
    // rho = perNodeRps*rf / mu = 0.5 => perNodeRps*rf=50
    // Use rps=50, nodes=1, rf=1, cpuPerReqMs=10 => perNodeRps=50, mu=100, rho=0.5
    const result = compute({ rps: 50, nodes: 1, cpuPerReqMs: 10, replicationFactor: 1 });
    expect(result.utilization).toBeCloseTo(0.5, 5);
    expect(result.meanQueueLength).toBeCloseTo(1.0, 5);
    // W = L / lambda_node = 1 / 50 sec = 20ms
    expect(result.meanWaitMs).toBeCloseTo(20, 1);
  });

  it('sets error when rho >= 1', () => {
    // rps=1000, nodes=1, cpuPerReqMs=2, rf=1 => mu=500, rho=2
    const result = compute({ rps: 1000, nodes: 1, cpuPerReqMs: 2, replicationFactor: 1 });
    expect(result.utilization).toBeGreaterThanOrEqual(1);
    expect(result.error).not.toBeNull();
    expect(result.warning).toBeNull();
  });

  it('sets warning when 0.9 <= rho < 1', () => {
    // rps=180, nodes=1, cpuPerReqMs=5, rf=1 => mu=200, rho=0.9
    const result = compute({ rps: 180, nodes: 1, cpuPerReqMs: 5, replicationFactor: 1 });
    expect(result.utilization).toBeCloseTo(0.9, 5);
    expect(result.warning).not.toBeNull();
    expect(result.error).toBeNull();
  });

  it('shows no warning when rho < 0.9', () => {
    const result = compute({ rps: 100, nodes: 1, cpuPerReqMs: 5, replicationFactor: 1 });
    expect(result.warning).toBeNull();
    expect(result.error).toBeNull();
  });

  it('computes headroom correctly', () => {
    const result = compute({ rps: 50, nodes: 1, cpuPerReqMs: 10, replicationFactor: 1 });
    // rho=0.5, headroom=50%
    expect(result.headroomPct).toBeCloseTo(50, 1);
  });

  it('computes maxSustainableRps correctly', () => {
    // mu=200/s, nodes=2, rf=1 => max = (200 * 0.9 * 2) / 1 = 360
    const result = compute({ rps: 100, nodes: 2, cpuPerReqMs: 5, replicationFactor: 1 });
    expect(result.maxSustainableRps).toBeCloseTo(360, 1);
  });

  it('computes p50/p95/p99 from meanWaitMs', () => {
    const result = compute({ rps: 50, nodes: 1, cpuPerReqMs: 10, replicationFactor: 1 });
    // meanWaitMs ≈ 20ms
    expect(result.p50Ms).toBeCloseTo(20 * 0.69, 1);
    expect(result.p95Ms).toBeCloseTo(20 * 3.0, 1);
    expect(result.p99Ms).toBeCloseTo(20 * 4.6, 1);
  });

  it('throws on invalid nodes', () => {
    expect(() => compute({ rps: 100, nodes: 0, cpuPerReqMs: 5, replicationFactor: 1 })).toThrow();
  });

  it('throws on invalid cpuPerReqMs', () => {
    expect(() => compute({ rps: 100, nodes: 1, cpuPerReqMs: 0, replicationFactor: 1 })).toThrow();
  });

  it('sweep shows increasing latency as rps approaches saturation', () => {
    const inputs = [100, 200, 300, 400].map(r =>
      compute({ rps: r, nodes: 1, cpuPerReqMs: 5, replicationFactor: 1 })
    );
    // mu=200/s, so at rps=100 rho=0.5, rps=200 rho=1 (unstable boundary)
    // latencies should increase monotonically up to near-saturation
    const [r1, r2] = inputs;
    expect(r2.meanWaitMs).toBeGreaterThan(r1.meanWaitMs);
  });
});
