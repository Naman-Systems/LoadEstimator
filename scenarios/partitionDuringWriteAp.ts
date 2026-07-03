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
    const ld = leaderRes.data as Record<string, unknown>;
    const fd = followerRes.data as Record<string, unknown>;
    log({
      step,
      action: `STATUS (${label})`,
      status: 'INFO',
      latencyMs: Date.now() - start,
      detail: `leader: mode=${ld['mode']} storeSize=${ld['storeSize']} | follower: storeSize=${fd['storeSize']}`,
    });
    return true;
  } catch (err) {
    const axErr = err as AxiosError;
    log({ step, action: `STATUS (${label})`, status: 'FAIL', latencyMs: Date.now() - start, detail: `Cannot reach nodes: ${axErr.message}` });
    return false;
  }
}

async function setMode(value: 'cp' | 'ap'): Promise<void> {
  step++;
  const start = Date.now();
  try {
    await axios.post(`${LEADER_URL}/mode/${value}`, {}, { timeout: 3000 });
    log({ step, action: `SET MODE ${value.toUpperCase()}`, status: 'INFO', latencyMs: Date.now() - start, detail: `Leader now in ${value.toUpperCase()} mode` });
  } catch (err) {
    log({ step, action: `SET MODE ${value.toUpperCase()}`, status: 'FAIL', latencyMs: Date.now() - start, detail: (err as AxiosError).message });
  }
}

async function put(key: string, value: string, expectStatus: number): Promise<boolean> {
  step++;
  const start = Date.now();
  try {
    const res = await axios.put(`${LEADER_URL}/kv/${key}`, { value }, { timeout: 5000, validateStatus: () => true });
    const match = res.status === expectStatus;
    const data = res.data as Record<string, unknown>;
    log({
      step,
      action: 'PUT',
      key,
      value,
      status: match ? 'OK' : 'FAIL',
      httpStatus: res.status,
      latencyMs: Date.now() - start,
      detail: match ? String(data['note'] ?? 'Quorum ack received') : `Expected HTTP ${expectStatus}, got ${res.status}`,
    });
    return match;
  } catch (err) {
    const axErr = err as AxiosError<{ error: string }>;
    log({ step, action: 'PUT', key, value, status: 'FAIL', latencyMs: Date.now() - start, detail: axErr.message });
    return false;
  }
}

async function getFrom(url: string, node: string, key: string, expectPresent: boolean): Promise<boolean> {
  step++;
  const start = Date.now();
  try {
    const res = await axios.get(`${url}/kv/${key}`, { timeout: 5000, validateStatus: () => true });
    const present = res.status === 200;
    const match = present === expectPresent;
    const data = res.data as { value?: string };
    log({
      step,
      action: `GET@${node}`,
      key,
      status: match ? 'OK' : 'FAIL',
      httpStatus: res.status,
      latencyMs: Date.now() - start,
      detail: present
        ? `value="${data.value}"${expectPresent ? '' : ' (expected MISSING)'}`
        : `not found${expectPresent ? ' (expected PRESENT)' : ' — as expected during partition'}`,
    });
    return match;
  } catch (err) {
    log({ step, action: `GET@${node}`, key, status: 'FAIL', latencyMs: Date.now() - start, detail: (err as AxiosError).message });
    return false;
  }
}

async function togglePartition(action: 'on' | 'off'): Promise<void> {
  step++;
  const start = Date.now();
  try {
    const res = await axios.post(`${LEADER_URL}/partition/${action}`, {}, { timeout: 5000 });
    const data = res.data as Record<string, unknown>;
    let detail: string;
    if (action === 'on') {
      detail = `Partition activated at ${data['activatedAt']}`;
    } else {
      const recon = (data['reconciliation'] as unknown[] | null) ?? [];
      detail = `Partition healed, replayed ${recon.length} queued write(s) to follower`;
    }
    log({ step, action: `PARTITION ${action.toUpperCase()}`, status: 'INFO', latencyMs: Date.now() - start, detail });
  } catch (err) {
    log({ step, action: `PARTITION ${action.toUpperCase()}`, status: 'FAIL', latencyMs: Date.now() - start, detail: (err as AxiosError).message });
  }
}

function printSummary(): void {
  const ops = trace.filter(t => t.action.startsWith('PUT') || t.action.startsWith('GET'));
  const ok = ops.filter(t => t.status === 'OK').length;
  const fail = ops.filter(t => t.status === 'FAIL').length;
  const latencies = trace.map(t => t.latencyMs).filter(ms => ms > 0);
  const avgMs = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;

  console.log('\n  ========== SCENARIO SUMMARY ==========\n');
  console.log(`  Total operations : ${ops.length}`);
  console.log(`  As expected      : ${ok}`);
  console.log(`  Unexpected       : ${fail}`);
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

async function runPartitionDuringWriteAp(): Promise<void> {
  console.log('\n  ===== Scenario: partition-during-write-ap =====\n');
  console.log('  This scenario demonstrates AP-mode: during a partition the leader');
  console.log('  accepts writes locally (HTTP 202) and queues them, then replays them');
  console.log('  to the follower on heal. Availability is preserved at the cost of');
  console.log('  temporary inconsistency.\n');

  console.log('  Phase 1: Verify both nodes are reachable, switch leader to AP mode');
  const nodesUp = await checkStatus('initial');
  if (!nodesUp) {
    console.error('\n  ERROR: Nodes are not reachable. Start them first:');
    console.error('    NODE_ROLE=leader   NODE_PORT=3001 PEER_URL=http://localhost:3002 node bin/kvnode.js');
    console.error('    NODE_ROLE=follower NODE_PORT=3002 PEER_URL=http://localhost:3001 node bin/kvnode.js\n');
    process.exit(1);
  }
  await setMode('ap');

  console.log('\n  Phase 2: Writing 2 keys (both nodes healthy)');
  await put('alpha', '1', 200);
  await put('beta', '2', 200);

  console.log('\n  Phase 3: Activating network partition');
  await togglePartition('on');

  console.log('\n  Phase 4: Writing during partition (expect 202 Accepted, queued)');
  await put('gamma', '3', 202);
  await put('delta', '4', 202);

  console.log('\n  Phase 5: Follower has NOT seen the queued writes yet (inconsistency)');
  await getFrom(FOLLOWER_URL, 'follower', 'gamma', false);
  await getFrom(FOLLOWER_URL, 'follower', 'delta', false);

  console.log('\n  Phase 6: Healing partition — queued writes replay to follower');
  await togglePartition('off');

  console.log('\n  Phase 7: Follower is now consistent with the leader');
  await getFrom(FOLLOWER_URL, 'follower', 'gamma', true);
  await getFrom(FOLLOWER_URL, 'follower', 'delta', true);
  await checkStatus('after heal');

  await setMode('cp');
  printSummary();
}

if (require.main === module) {
  runPartitionDuringWriteAp().catch(err => {
    console.error('Scenario failed:', err);
    process.exit(1);
  });
}

export { runPartitionDuringWriteAp };
