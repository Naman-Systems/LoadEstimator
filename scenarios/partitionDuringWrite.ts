/**
 * Scenario: partition-during-write
 *
 * Demonstrates CP-mode behavior of the 2-node KV store:
 * 1. Both nodes up — write 3 keys successfully
 * 2. Toggle partition ON
 * 3. Attempt 3 more writes — all should fail with 503
 * 4. Toggle partition OFF (heal)
 * 5. Verify all pre-partition keys are readable
 * 6. Print step-by-step trace with latencies and summary table
 */

import axios, { AxiosError } from 'axios';

const LEADER_URL = process.env.LEADER_URL ?? 'http://localhost:3001';
const FOLLOWER_URL = process.env.FOLLOWER_URL ?? 'http://localhost:3002';

interface TraceEntry {
  step: number;
  action: string;
  key?: string;
  value?: string;
  status: 'OK' | 'FAIL' | 'INFO';
  httpStatus?: number;
  latencyMs: number;
  detail: string;
}

const trace: TraceEntry[] = [];
let step = 0;

function log(entry: TraceEntry): void {
  trace.push(entry);
  const icon = entry.status === 'OK' ? '+' : entry.status === 'FAIL' ? 'X' : '-';
  const keyPart = entry.key ? ` [${entry.key}${entry.value !== undefined ? `=${entry.value}` : ''}]` : '';
  console.log(
    `  [${String(entry.step).padStart(2, '0')}] [${icon}] ${entry.action}${keyPart} | ${entry.latencyMs}ms | ${entry.detail}`
  );
}

async function checkStatus(label: string): Promise<boolean> {
  step++;
  const start = Date.now();
  try {
    const [leaderRes, followerRes] = await Promise.all([
      axios.get(`${LEADER_URL}/status`, { timeout: 3000 }),
      axios.get(`${FOLLOWER_URL}/status`, { timeout: 3000 }),
    ]);
    const latencyMs = Date.now() - start;
    const ld = leaderRes.data as Record<string, unknown>;
    const fd = followerRes.data as Record<string, unknown>;
    log({
      step,
      action: `STATUS (${label})`,
      status: 'INFO',
      latencyMs,
      detail: `leader: role=${ld['role']} partitioned=${ld['partitioned']} writes=${ld['writeCount']} | follower: role=${fd['role']} partitioned=${fd['partitioned']} storeSize=${fd['storeSize']}`,
    });
    return true;
  } catch (err) {
    const axErr = err as AxiosError;
    log({ step, action: `STATUS (${label})`, status: 'FAIL', latencyMs: Date.now() - start, detail: `Cannot reach nodes: ${axErr.message}` });
    return false;
  }
}

async function put(key: string, value: string, expectOk: boolean): Promise<boolean> {
  step++;
  const start = Date.now();
  try {
    const res = await axios.put(`${LEADER_URL}/kv/${key}`, { value }, { timeout: 5000 });
    const latencyMs = Date.now() - start;
    const data = res.data as Record<string, unknown>;
    const ok = res.status === 200;
    log({
      step,
      action: 'PUT',
      key,
      value,
      status: ok ? 'OK' : 'FAIL',
      httpStatus: res.status,
      latencyMs,
      detail: ok ? `Quorum ack received` : `Unexpected status`,
    });
    if (expectOk && !ok) {
      console.warn(`  WARN: Expected OK but got ${res.status}`);
      return false;
    }
    return ok;
  } catch (err) {
    const latencyMs = Date.now() - start;
    const axErr = err as AxiosError<{ error: string }>;
    const httpStatus = axErr.response?.status;
    const msg = axErr.response?.data?.error ?? axErr.message;
    log({
      step,
      action: 'PUT',
      key,
      value,
      status: 'FAIL',
      httpStatus,
      latencyMs,
      detail: msg,
    });
    if (expectOk) {
      console.warn(`  WARN: Expected OK but got ${httpStatus}: ${msg}`);
      return false;
    }
    return !expectOk;
  }
}

async function get(key: string, expectedValue: string): Promise<boolean> {
  step++;
  const start = Date.now();
  try {
    const res = await axios.get(`${LEADER_URL}/kv/${key}`, { timeout: 5000 });
    const latencyMs = Date.now() - start;
    const data = res.data as { value: string; role: string };
    const match = data.value === expectedValue;
    log({
      step,
      action: 'GET',
      key,
      status: match ? 'OK' : 'FAIL',
      httpStatus: res.status,
      latencyMs,
      detail: match
        ? `value="${data.value}" matches expected`
        : `value="${data.value}" does NOT match expected "${expectedValue}"`,
    });
    return match;
  } catch (err) {
    const latencyMs = Date.now() - start;
    const axErr = err as AxiosError<{ error: string }>;
    log({
      step,
      action: 'GET',
      key,
      status: 'FAIL',
      httpStatus: axErr.response?.status,
      latencyMs,
      detail: axErr.response?.data?.error ?? axErr.message,
    });
    return false;
  }
}

async function togglePartition(action: 'on' | 'off'): Promise<void> {
  step++;
  const start = Date.now();
  try {
    const res = await axios.post(`${LEADER_URL}/partition/${action}`, {}, { timeout: 5000 });
    const latencyMs = Date.now() - start;
    const data = res.data as Record<string, unknown>;
    const detail =
      action === 'on'
        ? `Partition activated at ${data['activatedAt']}`
        : `Partition healed at ${data['healedAt']}, missed: ${(data['missedWritesDuringPartition'] as unknown[]).length}`;
    log({ step, action: `PARTITION ${action.toUpperCase()}`, status: 'INFO', latencyMs, detail });
  } catch (err) {
    const latencyMs = Date.now() - start;
    const axErr = err as AxiosError;
    log({ step, action: `PARTITION ${action.toUpperCase()}`, status: 'FAIL', latencyMs, detail: axErr.message });
  }
}

function printSummary(): void {
  const total = trace.filter(t => t.action.startsWith('PUT') || t.action.startsWith('GET')).length;
  const ok = trace.filter(t => (t.action.startsWith('PUT') || t.action.startsWith('GET')) && t.status === 'OK').length;
  const fail = trace.filter(t => (t.action.startsWith('PUT') || t.action.startsWith('GET')) && t.status === 'FAIL').length;
  const allLatencies = trace.map(t => t.latencyMs).filter(ms => ms > 0);
  const avgMs = allLatencies.length ? Math.round(allLatencies.reduce((a, b) => a + b, 0) / allLatencies.length) : 0;

  console.log('\n  ========== SCENARIO SUMMARY ==========\n');
  console.log(`  Total operations : ${total}`);
  console.log(`  Successful       : ${ok}`);
  console.log(`  Failed (expected): ${fail}`);
  console.log(`  Avg latency      : ${avgMs}ms`);
  console.log('\n  Step trace:');
  console.log('  ' + '-'.repeat(70));
  for (const t of trace) {
    const icon = t.status === 'OK' ? '+' : t.status === 'FAIL' ? 'X' : '-';
    const keyPart = t.key ? ` ${t.key}${t.value !== undefined ? `=${t.value}` : ''}` : '';
    console.log(`  [${String(t.step).padStart(2, '0')}] [${icon}] ${t.action}${keyPart} ${t.httpStatus ? `(HTTP ${t.httpStatus})` : ''} ${t.latencyMs}ms`);
  }
  console.log('  ' + '-'.repeat(70) + '\n');
}

async function runPartitionDuringWrite(): Promise<void> {
  console.log('\n  ===== Scenario: partition-during-write =====\n');
  console.log('  This scenario demonstrates CP-mode: leader refuses writes when');
  console.log('  it cannot confirm replication to the follower.\n');

  // Phase 1: Check both nodes are up
  console.log('  Phase 1: Verify both nodes are reachable');
  const nodesUp = await checkStatus('initial');
  if (!nodesUp) {
    console.error('\n  ERROR: Nodes are not reachable. Start them first:');
    console.error('    NODE_ROLE=leader   NODE_PORT=3001 PEER_URL=http://localhost:3002 node bin/kvnode.js');
    console.error('    NODE_ROLE=follower NODE_PORT=3002 PEER_URL=http://localhost:3001 node bin/kvnode.js\n');
    process.exit(1);
  }

  // Phase 2: Write 3 keys before partition
  console.log('\n  Phase 2: Writing 3 keys (both nodes healthy)');
  await put('alpha', '1', true);
  await put('beta', '2', true);
  await put('gamma', '3', true);

  // Phase 3: Toggle partition ON
  console.log('\n  Phase 3: Activating network partition');
  await togglePartition('on');

  // Phase 4: Attempt 3 writes during partition (all should fail with 503)
  console.log('\n  Phase 4: Attempting writes during partition (expect 503)');
  await put('delta', '4', false);
  await put('epsilon', '5', false);
  await put('zeta', '6', false);

  // Phase 5: Heal partition
  console.log('\n  Phase 5: Healing partition');
  await togglePartition('off');

  // Phase 6: Verify pre-partition keys are readable
  console.log('\n  Phase 6: Verifying pre-partition keys are still readable');
  await get('alpha', '1');
  await get('beta', '2');
  await get('gamma', '3');

  // Status check after heal
  console.log('\n  Phase 7: Final status');
  await checkStatus('after heal');

  printSummary();
}

// Run when called directly
if (require.main === module) {
  runPartitionDuringWrite().catch(err => {
    console.error('Scenario failed:', err);
    process.exit(1);
  });
}

export { runPartitionDuringWrite };
