import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, demoClient, demoId, isTerminal, liveClient, parseInput, type Delivery } from './api.ts';
import './style.css';

const sample = '{\n  "type": "invoice.paid",\n  "invoice_id": "inv_1042",\n  "amount": 4800,\n  "currency": "USD"\n}';
const display = (value: string) => value.replaceAll('_', ' ');
const time = (value: number) => new Date(value * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const labelError = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong.';
function Badge({ value }: { value: string }) {
  return <span className={'badge ' + value}><i />{display(value)}</span>;
}

function App() {
  const demo = useMemo(() => demoClient(), []);
  const [mode, setMode] = useState<'demo' | 'live'>('demo');
  const [token, setToken] = useState('');
  const [draftToken, setDraftToken] = useState('');
  const [endpoint, setEndpoint] = useState('demo');
  const [key, setKey] = useState(() => 'evt-' + crypto.randomUUID().slice(0, 8));
  const [payload, setPayload] = useState(sample);
  const [lookup, setLookup] = useState('');
  const [selected, setSelected] = useState<string | null>(demoId);
  const [recent, setRecent] = useState<string[]>([demoId]);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [inspectError, setInspectError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const [revision, refresh] = useState(0);
  const [poll, setPoll] = useState(true);
  const pendingRequest = useRef<AbortController | null>(null);
  const client = useMemo(() => mode === 'demo' ? demo : liveClient(token), [demo, mode, token]);

  function changeMode(next: 'demo' | 'live') {
    pendingRequest.current?.abort();
    pendingRequest.current = null;
    setSending(false);
    setSubmitError('');
    setNotice('');
    setInspectError('');
    setDelivery(null);
    setMode(next);
    setToken(next === 'live' ? draftToken : '');
    if (next === 'live') setDraftToken('');
    setRecent(next === 'demo' ? [demoId] : []);
    setSelected(next === 'demo' ? demoId : null);
    setPhase(next === 'demo' ? 'loading' : 'ready');
    setPoll(true);
  }
  useEffect(() => {
    if (!selected) return;
    let active = true;
    let timeout: ReturnType<typeof setTimeout>;
    let delay = 2000;
    const controller = new AbortController();
    async function read() {
      try {
        const result = await client.get(selected!, controller.signal);
        if (!active) return;
        setDelivery(result);
        setPhase('ready');
        setInspectError('');
        delay = 2000;
        if (poll && !isTerminal(result.status)) timeout = setTimeout(read, delay);
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        setPhase('error');
        setInspectError(labelError(error));
        if (poll && (!(error instanceof ApiError) || error.status === 0 || error.status >= 500)) {
          delay = Math.min(delay * 2, 30000);
          timeout = setTimeout(read, delay);
        }
      }
    }
    void read();
    return () => { active = false; controller.abort(); clearTimeout(timeout); };
  }, [selected, client, poll, revision]);

  useEffect(() => () => pendingRequest.current?.abort(), []);

  function open(id: string) {
    id = id.trim();
    if (!id) return;
    setRecent(previous => [id, ...previous.filter(x => x !== id)].slice(0, 12));
    setDelivery(null);
    setPhase('loading');
    setInspectError('');
    setSelected(id);
    setPoll(true);
    refresh(x => x + 1);
  }
  async function enqueue(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    setSubmitError('');
    setNotice('');
    let input;
    try { input = parseInput(endpoint, key, payload); }
    catch (error) { setSubmitError(labelError(error)); return; }
    const controller = new AbortController();
    pendingRequest.current = controller;
    setSending(true);
    try {
      const result = await client.enqueue(input, key.trim(), controller.signal);
      if (controller.signal.aborted) return;
      setNotice('Accepted as ' + result.id.slice(0, 8) + '. Inspecting delivery.');
      open(result.id);
    } catch (error) {
      if (!controller.signal.aborted) setSubmitError(labelError(error));
    } finally {
      if (pendingRequest.current === controller) {
        pendingRequest.current = null;
        setSending(false);
      }
    }
  }

  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><div className="mark"><span>↳</span></div><div>relaybox<span className="brand-sub">DELIVERY CONSOLE</span></div></div>
      <div className="section-label">WORKSPACE</div>
      <div className="nav-active"><span>◫</span>Delivery inspector</div>
      <section className="connection">
        <div className="section-label">CONNECTION</div>
        <div className="connection-state"><span className="dot" />{mode === 'demo' ? 'Offline demo' : 'Live API'}</div>
        <p>{mode === 'demo' ? 'Synthetic events. No network requests.' : 'Requests go through /api. Token stays in memory.'}</p>
        {mode === 'demo' ? <form onSubmit={e => { e.preventDefault(); changeMode('live'); }}>
          <label htmlFor="token">API token</label>
          <input id="token" autoComplete="off" type="password" value={draftToken} onChange={e => setDraftToken(e.target.value)} placeholder="Bearer token" required />
          <button type="submit" className="secondary wide">Connect to API</button>
        </form> : <button className="secondary wide" onClick={() => changeMode('demo')}>Disconnect</button>}
      </section>
      <section className="recent">
        <div className="section-label">RECENT IDS <span>{recent.length}</span></div>
        <p>This session only, not server history.</p>
        {recent.length === 0 && <p>No deliveries opened.</p>}
        {recent.map(id => <button key={id} className={'recent-item ' + (id === selected ? 'current' : '')} onClick={() => open(id)}>
          <span className="mono">{id.slice(0, 8)}</span><span>↗</span>
        </button>)}
      </section>
      <footer>Relaybox / console v0.1</footer>
    </aside>
    <main>
      <header className="page-header">
        <div><div className="eyebrow"><span className="line" />WEBHOOK OPERATIONS</div><h1>Delivery inspector</h1>
          <p>Enqueue events and follow each delivery attempt.</p></div>
        <span className="mode-pill"><span className="dot" />{mode === 'demo' ? 'DEMO MODE' : 'LIVE MODE'}</span>
      </header>
      <div className="columns">
        <section className="panel compose">
          <div className="panel-title"><span className="step">01</span><div><h2>Enqueue event</h2><p>Send a JSON object to a configured endpoint.</p></div></div>
          <form onSubmit={enqueue}>
            <label htmlFor="endpoint">Endpoint name</label>
            <input id="endpoint" value={endpoint} onChange={e => setEndpoint(e.target.value)} maxLength={100} required />
            <label htmlFor="key">Idempotency key</label>
            <div className="input-row"><input id="key" className="mono" value={key} onChange={e => setKey(e.target.value)} maxLength={200} required />
              <button type="button" className="secondary" title="Generate a fresh key" onClick={() => setKey('evt-' + crypto.randomUUID().slice(0, 8))}>New</button></div>
            <p className="hint">Reuse a key to safely retry the same event.</p>
            <label htmlFor="payload" className="payload-label">Payload <span>JSON</span></label>
            <textarea spellCheck={false} id="payload" value={payload} onChange={e => setPayload(e.target.value)} rows={11} />
            <div className="editor-footer"><span>{new TextEncoder().encode(payload).length} bytes</span><button type="button" className="text-button" onClick={() => { try { setPayload(JSON.stringify(JSON.parse(payload), null, 2)); setSubmitError(''); } catch { setSubmitError('Payload is not valid JSON.'); } }}>Format JSON</button></div>
            {submitError && <p role="alert" className="error">{submitError}</p>}
            {notice && <p role="status" className="success">{notice}</p>}
            <button type="submit" className="primary wide" disabled={sending}>{sending ? 'Submitting…' : 'Enqueue event'} <span>↗</span></button>
          </form>
        </section>

        <section className="panel inspector">
          <div className="panel-title"><span className="step">02</span><div><h2>Inspect delivery</h2><p>Look up a delivery by its unique ID.</p></div></div>
          <form className="lookup" onSubmit={e => { e.preventDefault(); open(lookup); }}>
            <label className="sr-only" htmlFor="lookup">Delivery ID</label>
            <input id="lookup" className="mono" value={lookup} onChange={e => setLookup(e.target.value)} placeholder="Paste delivery ID" required />
            <button className="secondary">Look up</button>
          </form>
          {selected ? <div className="detail">
            <div className="detail-head"><div className="section-label">DELIVERY ID</div><button className="text-button" aria-label="Refresh delivery" onClick={() => refresh(n => n + 1)}>Refresh ↻</button></div>
            <div className="delivery-id mono">{selected}</div>
            {phase === 'loading' && <p role="status" className="empty">Loading delivery…</p>}
            {phase === 'error' && <p role="alert" className="error">{inspectError}</p>}
            {delivery && <><div className="stats">
              <div><span className="stat-label">STATUS</span><Badge value={delivery.status} /></div>
              <div><span className="stat-label">ENDPOINT</span><strong className="mono">{delivery.endpoint}</strong></div>
              <div><span className="stat-label">ATTEMPTS</span><strong>{delivery.attempts.length}</strong></div>
            </div>
            <div className="timeline-title"><h3>Attempt timeline</h3><span>{poll && !isTerminal(delivery.status) ? '● Watching' : 'Snapshot'}</span></div>
            {delivery.attempts.length === 0 && <p className="empty">The worker has not picked up this delivery yet.</p>}
            <ol className="timeline">
              {delivery.attempts.map(a => <li key={a.number}>
                <span className={'timeline-dot ' + a.outcome} />
                <div className="attempt"><div className="attempt-top"><strong>Attempt {a.number}</strong><Badge value={a.outcome} /></div>
                <div className="attempt-meta"><span className="mono">{time(a.started_at)}</span><span>{a.http_status === null ? 'No HTTP response' : 'HTTP ' + a.http_status}</span>
                  <span>{a.finished_at === null ? 'In progress' : Math.max(0, Math.round((a.finished_at - a.started_at) * 1000)) + ' ms'}</span></div></div>
              </li>)}
            </ol>
            {!isTerminal(delivery.status) && <button className="secondary wide" onClick={() => setPoll(v => !v)}>{poll ? 'Pause auto-refresh' : 'Resume auto-refresh'}</button>}
            </>}
          </div> : <div className="empty big-empty"><span>↳</span><p>No delivery selected</p><small>Enqueue an event or look up a delivery ID.</small></div>}
        </section>
      </div>
      <footer className="main-footer"><span>Relaybox API · POST /events · GET /events/:id</span><span>At-least-once delivery</span></footer>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
