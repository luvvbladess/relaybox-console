import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, parseInput, parseDelivery, liveClient, demoClient } from '../src/api.ts';

test('validates JSON object and lengths', () => {
  assert.deepEqual(parseInput('demo', 'evt-1', '{"paid":true}'), { endpoint: 'demo', payload: { paid: true } });
  assert.throws(() => parseInput('demo', 'evt-1', '[]'), /object/);
  assert.throws(() => parseInput('demo', 'evt-1', '{'), /valid JSON/);
  assert.throws(() => parseInput('', 'evt-1', '{}'), /Endpoint/);
  assert.throws(() => parseInput('demo', '', '{}'), /Idempotency/);
  assert.throws(() => parseInput('demo', 'evt-1', JSON.stringify({ blob: 'é'.repeat(40000) })), /64 KiB/);
});

test('parses the Relaybox status shape and rejects invalid attempts', () => {
  const valid = { id: 'one', endpoint: 'demo', status: 'pending', attempts: [
    { number: 1, outcome: 'retry', http_status: 503, started_at: 4, finished_at: 5 }
  ] };
  assert.deepEqual(parseDelivery(valid), valid);
  assert.throws(() => parseDelivery({ ...valid, attempts: [{ number: 1 }] }), /Invalid attempt/);
});

test('sends exact headers and request body, preserves API errors', async () => {
  const requests: { url: string; init?: RequestInit }[] = [];
  const stub: typeof fetch = async (input, init) => {
    requests.push({ url: String(input), init });
    return new Response(JSON.stringify(requests.length === 1 ? { id: 'one', status: 'pending' } :
      { detail: 'Event not found' }), { status: requests.length === 1 ? 202 : 404 });
  };
  const client = liveClient('sample-test-token', '/api', stub);
  const input = { endpoint: 'demo', payload: { paid: true } };
  assert.equal((await client.enqueue(input, 'event-one')).id, 'one');
  assert.equal(requests[0].url, '/api/events');
  assert.equal(requests[0].init?.method, 'POST');
  assert.deepEqual(requests[0].init?.headers, { Authorization: 'Bearer sample-test-token', 'Content-Type': 'application/json', 'Idempotency-Key': 'event-one' });
  assert.equal(requests[0].init?.body, JSON.stringify(input));
  await assert.rejects(() => client.get('bad/id'), (e: unknown) => e instanceof ApiError && e.status === 404);
  assert.equal(requests[1].url, '/api/events/bad%2Fid');
});

test('demo uses actual status values, retries and idempotency', async () => {
  let now = 100;
  const client = demoClient(() => now);
  const input = { endpoint: 'demo', payload: { paid: true, invoice: 1 } };
  const { id } = await client.enqueue(input, 'one');
  assert.equal((await client.enqueue({ endpoint: 'demo', payload: { invoice: 1, paid: true } }, 'one')).id, id);
  await assert.rejects(() => client.enqueue({ ...input, payload: {} }, 'one'), (e: unknown) => e instanceof ApiError && e.status === 409);
  now = 103;
  assert.equal((await client.get(id)).attempts[0].outcome, 'retry');
  now = 109;
  assert.equal((await client.get(id)).status, 'delivered');
});
