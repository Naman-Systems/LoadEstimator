#!/usr/bin/env ts-node
import { Command } from 'commander';
import axios, { AxiosError } from 'axios';
import { runPartitionDuringWrite } from '../../scenarios/partitionDuringWrite';
import { runPartitionDuringWriteAp } from '../../scenarios/partitionDuringWriteAp';

const LEADER_URL = process.env.LEADER_URL ?? 'http://localhost:3001';
const FOLLOWER_URL = process.env.FOLLOWER_URL ?? 'http://localhost:3002';

function nodeUrl(node: string): string {
  return node === 'follower' ? FOLLOWER_URL : LEADER_URL;
}

async function kvPut(key: string, value: string, url: string): Promise<void> {
  const start = Date.now();
  try {
    const res = await axios.put(`${url}/kv/${key}`, { value }, { timeout: 5000 });
    const ms = Date.now() - start;
    console.log(`PUT ${key}=${value} -> ${res.status} OK (${ms}ms)`);
  } catch (err) {
    const ms = Date.now() - start;
    const axErr = err as AxiosError<{ error: string }>;
    const status = axErr.response?.status ?? 'ERR';
    const msg = axErr.response?.data?.error ?? axErr.message;
    console.error(`PUT ${key}=${value} -> ${status} FAILED (${ms}ms): ${msg}`);
  }
}

async function kvGet(key: string, url: string, consistent: boolean, stale: boolean): Promise<void> {
  const start = Date.now();
  try {
    const params = consistent ? '?consistent=true' : stale ? '?consistent=false' : '';
    const res = await axios.get(`${url}/kv/${key}${params}`, { timeout: 5000 });
    const ms = Date.now() - start;
    const { value, role, stale: isStale } = res.data as { value: string; role: string; stale: boolean };
    console.log(`GET ${key} -> "${value}" [role=${role}, stale=${isStale}] (${ms}ms)`);
  } catch (err) {
    const ms = Date.now() - start;
    const axErr = err as AxiosError<{ error: string }>;
    const status = axErr.response?.status ?? 'ERR';
    const msg = axErr.response?.data?.error ?? axErr.message;
    console.error(`GET ${key} -> ${status} NOT FOUND (${ms}ms): ${msg}`);
  }
}

async function partition(action: 'on' | 'off'): Promise<void> {
  try {
    const res = await axios.post(`${LEADER_URL}/partition/${action}`, {}, { timeout: 5000 });
    const data = res.data as Record<string, unknown>;
    if (action === 'on') {
      console.log(`Partition ENABLED. activatedAt=${data['activatedAt']}`);
    } else {
      const missed = (data['missedWritesDuringPartition'] as unknown[]) ?? [];
      console.log(`Partition HEALED. healedAt=${data['healedAt']}, missed writes: ${missed.length}`);
    }
  } catch (err) {
    const axErr = err as AxiosError;
    console.error(`partition ${action} FAILED: ${axErr.message}`);
  }
}

async function mode(value?: string): Promise<void> {
  try {
    if (!value) {
      const res = await axios.get(`${LEADER_URL}/mode`, { timeout: 5000 });
      console.log(`Consistency mode: ${(res.data as { mode: string }).mode.toUpperCase()}`);
      return;
    }
    if (value !== 'cp' && value !== 'ap') {
      console.error('mode must be "cp" or "ap"');
      process.exit(1);
    }
    const res = await axios.post(`${LEADER_URL}/mode/${value}`, {}, { timeout: 5000 });
    console.log(`Consistency mode set to ${(res.data as { mode: string }).mode.toUpperCase()}`);
  } catch (err) {
    const axErr = err as AxiosError;
    console.error(`mode FAILED: ${axErr.message}`);
  }
}

async function status(url: string, nodeName: string): Promise<void> {
  try {
    const res = await axios.get(`${url}/status`, { timeout: 5000 });
    const data = res.data as Record<string, unknown>;
    console.log(`\n  [${nodeName.toUpperCase()}] ${url}`);
    console.log(`  role=${data['role']}  port=${data['port']}  mode=${data['mode'] ?? 'n/a'}  partitioned=${data['partitioned']}`);
    console.log(`  storeSize=${data['storeSize']}  writes=${data['writeCount']}  failedWrites=${data['failedWrites']}`);
    if (data['lastReplicatedAt']) {
      console.log(`  lastReplicatedAt=${data['lastReplicatedAt']}`);
    }
    if (data['replicationStats']) {
      const s = data['replicationStats'] as Record<string, unknown>;
      console.log(`  replication: attempts=${s['totalAttempts']} ok=${s['totalSuccesses']} fail=${s['totalFailures']} p50=${s['p50LatencyMs']}ms`);
    }
    console.log();
  } catch (err) {
    const axErr = err as AxiosError;
    console.error(`status ${nodeName} FAILED: ${axErr.message}`);
  }
}

const program = new Command();

program
  .name('kvdemo')
  .description('CLI driver for the KV partition demo')
  .version('1.0.0');

program
  .command('put <key> <value>')
  .description('Write a key-value pair')
  .option('--node <node>', 'Target node (leader or follower)', 'leader')
  .action(async (key: string, value: string, opts: { node: string }) => {
    await kvPut(key, value, nodeUrl(opts.node));
  });

program
  .command('get <key>')
  .description('Read a value by key')
  .option('--node <node>', 'Target node (leader or follower)', 'leader')
  .option('--consistent', 'Force consistent read', false)
  .option('--stale', 'Allow stale read from follower', false)
  .action(async (key: string, opts: { node: string; consistent: boolean; stale: boolean }) => {
    await kvGet(key, nodeUrl(opts.node), opts.consistent, opts.stale);
  });

program
  .command('partition <action>')
  .description('Toggle network partition (on|off)')
  .action(async (action: string) => {
    if (action !== 'on' && action !== 'off') {
      console.error('action must be "on" or "off"');
      process.exit(1);
    }
    await partition(action as 'on' | 'off');
  });

program
  .command('mode [value]')
  .description('Get or set consistency mode (cp|ap)')
  .action(async (value?: string) => {
    await mode(value);
  });

program
  .command('status')
  .description('Show status of leader and/or follower')
  .option('--node <node>', 'Specific node to query (leader or follower). Default: both')
  .action(async (opts: { node?: string }) => {
    if (!opts.node || opts.node === 'leader') {
      await status(LEADER_URL, 'leader');
    }
    if (!opts.node || opts.node === 'follower') {
      await status(FOLLOWER_URL, 'follower');
    }
  });

program
  .command('scenario <action> <name>')
  .description('Run a scripted demo scenario')
  .action(async (action: string, name: string) => {
    if (action !== 'run') {
      console.error(`Unknown action "${action}". Use: scenario run <name>`);
      process.exit(1);
    }
    if (name === 'partition-during-write') {
      await runPartitionDuringWrite();
    } else if (name === 'partition-during-write-ap') {
      await runPartitionDuringWriteAp();
    } else {
      console.error(`Unknown scenario "${name}". Available: partition-during-write, partition-during-write-ap`);
      process.exit(1);
    }
  });

program.parse(process.argv);
