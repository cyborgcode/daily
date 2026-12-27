'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';

type Reply = { redirect?: string; error?: string; client?: string; host?: string };

async function ask(action: 'look' | 'approve' | 'deny', password?: string): Promise<Reply> {
  try {
    const res = await fetch('/api/consent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, query: location.search.slice(1), password }),
    });
    const reply: Reply = await res.json();
    if (reply.redirect) location.replace(reply.redirect);
    return reply;
  } catch {
    return { error: 'No connection. Try again.' };
  }
}

export function Consent() {
  const [who, setWho] = useState<Reply>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const password = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void ask('look').then(r => (r.error ? setErr(r.error) : setWho(r)));
  }, []);
  async function decide(action: 'approve' | 'deny') {
    setBusy(true);
    setErr('');
    const r = await ask(action, action === 'approve' ? password.current!.value : undefined);
    if (r.error) { setErr(r.error); setBusy(false); }
  }

  if (!who.client) return err ? <p id="err" role="alert">{err}</p> : <p className="lead">One moment…</p>;
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); void decide('approve'); }}>
      <p><strong>{who.client}</strong> wants to use your Daily.</p>
      <p className="lead">It can read everything, add tasks, and change courses, files, deadlines and calendar events. It can’t place blocks or change the ones you made.</p>
      <small>It sends you back to {who.host}.</small>
      <label>Password<input ref={password} name="password" type="password" autoComplete="current-password" maxLength={500} required /></label>
      <p id="err" role="alert">{err}</p>
      <div className="row"><button className="solid" disabled={busy}>Allow</button><button type="button" disabled={busy} onClick={() => decide('deny')}>Deny</button></div>
    </form>
  );
}
