export type Status = 'pending' | 'processing' | 'delivered' | 'failed';
export type Outcome = 'processing' | 'delivered' | 'retry' | 'failed' | 'lease_expired';

export interface Attempt {
  number: number;
  outcome: Outcome;
  http_status: number | null;
  started_at: number;
  finished_at: number | null;
}
export interface Delivery {
  id: string;
  endpoint: string;
  status: Status;
  attempts: Attempt[];
}
export interface EventInput {
  endpoint: string;
  payload: Record<string, unknown>;
}
export type Receipt = Pick<Delivery, 'id' | 'status'>;

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const status = (v: unknown): v is Status =>
  v === 'pending' || v === 'processing' || v === 'delivered' || v === 'failed';
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const outcome = (v: unknown): v is Outcome =>
  ['processing', 'delivered', 'retry', 'failed', 'lease_expired'].some(x => x === v);

export function parseReceipt(v: unknown): Receipt {
  if (!object(v) || typeof v.id !== 'string' || !status(v.status))
    throw new ApiError(502, 'The service returned an unexpected receipt.');
  return { id: v.id, status: v.status };
}

export function parseDelivery(v: unknown): Delivery {
  const receipt = parseReceipt(v);
  if (!object(v) || typeof v.endpoint !== 'string' || !Array.isArray(v.attempts))
    throw new ApiError(502, 'The service returned an unexpected delivery.');
  const attempts = v.attempts.map((a: unknown): Attempt => {
    if (!object(a) || !finite(a.number) || !outcome(a.outcome) ||
        !finite(a.started_at) || (a.finished_at !== null && !finite(a.finished_at)) ||
        (a.http_status !== null && !finite(a.http_status)))
      throw new ApiError(502, 'Invalid attempt data.');
    return { number: a.number, outcome: a.outcome, started_at: a.started_at,
      finished_at: a.finished_at, http_status: a.http_status };
  });
  return { ...receipt, endpoint: v.endpoint, attempts };
}

export function parseInput(endpoint: string, key: string, json: string): EventInput {
  endpoint = endpoint.trim();
  if (!endpoint || endpoint.length > 100) throw Error('Endpoint must be 1 to 100 characters.');
  if (!key.trim() || key.length > 200) throw Error('Idempotency key must be 1 to 200 characters.');
  let payload: unknown;
  try { payload = JSON.parse(json); }
  catch { throw Error('Payload is not valid JSON.'); }
  if (!object(payload)) throw Error('Payload must be a JSON object.');
  // The backend checks the UTF-8 length after its own JSON serialization.
  // This client-side check only catches obvious oversized requests.
  if (new TextEncoder().encode(JSON.stringify(payload)).length > 65536)
    throw Error('Payload exceeds 64 KiB.');
  return { endpoint, payload };
}

export const isTerminal = (s: Status) => s === 'delivered' || s === 'failed';

export interface Client {
  enqueue(input: EventInput, key: string, signal?: AbortSignal): Promise<Receipt>;
  get(id: string, signal?: AbortSignal): Promise<Delivery>;
}
export function liveClient(token: string, base = '/api', fetcher = fetch): Client {
  async function request(path: string, signal?: AbortSignal, init?: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await fetcher(base + path, {
        ...init, signal, headers: { Authorization: 'Bearer ' + token, ...init?.headers },
        cache: 'no-store', credentials: 'omit',
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new ApiError(0, 'Could not reach Relaybox. Check the proxy and API.');
    }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = object(body) && typeof body.detail === 'string' ? body.detail : response.statusText;
      throw new ApiError(response.status, detail || 'Request failed.');
    }
    return body;
  }
  return {
    enqueue: async (input, key, signal) => parseReceipt(await request('/events', signal, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(input),
    })),
    get: async (id, signal) => parseDelivery(await request('/events/' + encodeURIComponent(id), signal)),
  };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (object(value)) return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

export const demoId = 'c0ffee00-6ee7-4000-8000-000000000001';
export function demoClient(clock = () => Date.now() / 1000): Client {
  const now = clock();
  const records = new Map<string, { input: EventInput; key: string; created: number }>();
  records.set(demoId, { input: { endpoint: 'demo', payload: {} }, key: 'demo-example', created: now - 20 });
  function get(id: string): Delivery {
    const record = records.get(id);
    if (!record) throw new ApiError(404, 'Event not found in this demo.');
    const { created, input } = record;
    const age = clock() - created;
    const attempts: Attempt[] = [];
    if (age >= 1) attempts.push({ number: 1, started_at: created + 1,
      finished_at: age >= 2 ? created + 2 : null,
      outcome: age >= 2 ? 'retry' : 'processing', http_status: age >= 2 ? 503 : null });
    if (age >= 7) attempts.push({ number: 2, started_at: created + 7,
      finished_at: age >= 8 ? created + 8 : null,
      outcome: age >= 8 ? 'delivered' : 'processing', http_status: age >= 8 ? 200 : null });
    return { id, endpoint: input.endpoint, status: age >= 8 ? 'delivered' : age >= 7 || (age >= 1 && age < 2)
      ? 'processing' : 'pending', attempts };
  }
  return {
    async enqueue(input, key) {
      if (input.endpoint !== 'demo') throw new ApiError(422, 'The demo only has an endpoint named demo.');
      for (const [id, r] of records) {
        if (r.key !== key) continue;
        if (canonical(r.input) !== canonical(input))
          throw new ApiError(409, 'Idempotency key already used for a different event');
        return { id, status: get(id).status };
      }
      const id = crypto.randomUUID();
      records.set(id, { input, key, created: clock() });
      return { id, status: 'pending' };
    },
    async get(id) { return get(id); },
  };
}
