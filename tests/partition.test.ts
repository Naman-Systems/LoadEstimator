import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

// We need supertest — add to devDeps. For now use axios directly against the app.
// Import app directly (not started as a server)
import { app, store } from '../src/partitiondemo/kvNode';
import { setPartitioned, clearMissedWrites, setMode, getMissedWrites } from '../src/partitiondemo/partitionControl';
import * as replication from '../src/partitiondemo/replication';

// Clear store between tests by direct Map manipulation
function clearStore(): void {
  (store as Map<string, string>).clear();
}

beforeEach(() => {
  clearStore();
  setPartitioned(false);
  setMode('cp');
  clearMissedWrites();
  vi.restoreAllMocks();
});

describe('KV node in-memory store', () => {
  it('stores and retrieves a key-value pair', async () => {
    // Directly use the store
    store.set('hello', 'world');
    expect(store.get('hello')).toBe('world');
  });

  it('returns undefined for a missing key', () => {
    expect(store.get('missing')).toBeUndefined();
  });
});

describe('replication logic', () => {
  it('replicates key-value to peer on PUT when not partitioned', async () => {
    const spy = vi.spyOn(replication, 'replicateToPeer').mockResolvedValue({ ok: true, latencyMs: 1 });

    const res = await makeRequest('PUT', '/kv/mykey', { value: 'myval' });

    expect(spy).toHaveBeenCalledWith(expect.any(String), 'mykey', 'myval');
    expect(res.status).toBe(200);
    expect(store.get('mykey')).toBe('myval');
  });

  it('fails write when replication returns error (CP mode)', async () => {
    vi.spyOn(replication, 'replicateToPeer').mockResolvedValue({
      ok: false,
      error: 'connection refused',
    });

    const res = await makeRequest('PUT', '/kv/failkey', { value: 'v' });

    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/replication/i);
    expect(store.has('failkey')).toBe(false);
  });
});

describe('partition control — CP mode', () => {
  it('refuses write with 503 when partition is active', async () => {
    setPartitioned(true);

    const res = await makeRequest('PUT', '/kv/blocked', { value: 'x' });

    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/CP mode/i);
    expect(store.has('blocked')).toBe(false);
  });

  it('allows write after partition is healed', async () => {
    vi.spyOn(replication, 'replicateToPeer').mockResolvedValue({ ok: true, latencyMs: 1 });

    setPartitioned(true);
    const refused = await makeRequest('PUT', '/kv/key1', { value: 'v1' });
    expect(refused.status).toBe(503);

    setPartitioned(false);
    const allowed = await makeRequest('PUT', '/kv/key1', { value: 'v1' });
    expect(allowed.status).toBe(200);
    expect(store.get('key1')).toBe('v1');
  });

  it('pre-partition keys are still readable after heal', async () => {
    vi.spyOn(replication, 'replicateToPeer').mockResolvedValue({ ok: true, latencyMs: 1 });

    // Write before partition
    await makeRequest('PUT', '/kv/pre', { value: 'before' });
    expect(store.get('pre')).toBe('before');

    // Toggle partition
    setPartitioned(true);
    setPartitioned(false);

    // Key should still be there
    const res = await makeRequest('GET', '/kv/pre', null);
    expect(res.status).toBe(200);
    expect(res.body.value).toBe('before');
  });
});

describe('partition control — AP mode', () => {
  it('accepts a write with 202 during partition and applies it locally', async () => {
    setMode('ap');
    setPartitioned(true);

    const res = await makeRequest('PUT', '/kv/apkey', { value: 'v' });

    expect(res.status).toBe(202);
    expect(res.body.queued).toBe(true);
    expect(store.get('apkey')).toBe('v');
  });

  it('queues each accepted write for later replay', async () => {
    setMode('ap');
    setPartitioned(true);

    await makeRequest('PUT', '/kv/one', { value: '1' });
    await makeRequest('PUT', '/kv/two', { value: '2' });

    const queued = getMissedWrites();
    expect(queued.map(w => w.key)).toEqual(['one', 'two']);
  });

  it('replays queued writes to the peer on heal', async () => {
    const spy = vi.spyOn(replication, 'replicateToPeer').mockResolvedValue({ ok: true, latencyMs: 1 });
    setMode('ap');
    setPartitioned(true);
    await makeRequest('PUT', '/kv/queued', { value: 'q' });

    const res = await makeRequest('POST', '/partition/off', null);

    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalledWith(expect.any(String), 'queued', 'q');
    expect(res.body.reconciliation).toHaveLength(1);
    expect(getMissedWrites()).toHaveLength(0);
  });
});

// Minimal HTTP helper using Node's http.IncomingMessage + the express app
async function makeRequest(
  method: string,
  path: string,
  body: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const http = require('http');
    const data = body ? JSON.stringify(body) : '';
    const options: Record<string, unknown> = {
      method,
      path,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
      },
    };

    const server = http.createServer(app);
    server.listen(0, () => {
      const addr = server.address() as { port: number };
      options.port = addr.port;
      options.hostname = '127.0.0.1';

      const req = http.request(options, (res: import('http').IncomingMessage) => {
        let raw = '';
        res.on('data', (chunk: Buffer) => { raw += chunk.toString(); });
        res.on('end', () => {
          server.close();
          try {
            resolve({ status: res.statusCode ?? 0, body: JSON.parse(raw) });
          } catch {
            resolve({ status: res.statusCode ?? 0, body: {} });
          }
        });
      });

      req.on('error', (err: Error) => {
        server.close();
        reject(err);
      });

      if (data) req.write(data);
      req.end();
    });
  });
}
