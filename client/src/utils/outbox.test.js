// Run with: npm test (in client/)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const store = {};
globalThis.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
};
const { queueReport, waitingCount, flushOutbox } = await import('./outbox.js');

beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

test('a report with no internet waits on the phone; a newer one for the same day replaces it', () => {
  queueReport('p1', { day_key: 10, pain: 2 });
  queueReport('p1', { day_key: 10, pain: 4 });
  queueReport('p1', { day_key: 11, pain: 1 });
  assert.equal(waitingCount('p1'), 2);
  assert.equal(waitingCount('p2'), 0);
});

test('sent when the connection is back; still offline keeps it waiting', async () => {
  queueReport('p1', { day_key: 10, pain: 2 });
  const offline = async () => { throw new Error('Network Error'); };
  assert.equal(await flushOutbox(offline), 0);
  assert.equal(waitingCount('p1'), 1);
  const sentBodies = [];
  assert.equal(await flushOutbox(async (url, body) => { sentBodies.push([url, body]); }), 1);
  assert.deepEqual(sentBodies, [['/reports/p1', { day_key: 10, pain: 2 }]]);
  assert.equal(waitingCount('p1'), 0);
});

test('a report the server refuses is dropped, a server error keeps it', async () => {
  queueReport('p1', { day_key: 10 });
  await flushOutbox(async () => { const e = new Error('x'); e.response = { status: 500 }; throw e; });
  assert.equal(waitingCount('p1'), 1);
  await flushOutbox(async () => { const e = new Error('x'); e.response = { status: 403 }; throw e; });
  assert.equal(waitingCount('p1'), 0);
});
