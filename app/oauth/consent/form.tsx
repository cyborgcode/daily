'use client';
import { useEffect, useState } from 'react';
import { supabase } from '../../../lib/supabase';
import { Code } from './code';

type Reply = { redirect?: string; error?: string; client?: string; host?: string; known?: boolean };

async function ask(action: 'look' | 'approve' | 'deny'): Promise<Reply> {
  const id = new URLSearchParams(location.search).get('authorization_id') ?? '';
  const { data } = await supabase().auth.getSession();
  if (!data.session) return { error: 'Sign in first.' };
  try {
    const res = await fetch('/api/consent', {
      method: 'POST',
      headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action }),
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

  const [inside, setInside] = useState(false);

  useEffect(() => {
    if (inside) void ask('look').then(r => (r.error ? setErr(r.error) : setWho(r)));
  }, [inside]);
  async function decide(action: 'approve' | 'deny') {
    setBusy(true);
    setErr('');
    const r = await ask(action);
    if (r.error) { setErr(r.error); setBusy(false); }
  }

  if (!inside) return <Code done={() => setInside(true)} />;
  return (
    <>
      {who.client ? (
        <>
          <p><strong>{who.client}</strong> wants to use your Daily.</p>
          <p className="lead">It can read everything, add tasks, and change courses, files, deadlines and calendar events. It can’t place blocks or change the ones you made.</p>
          <small>It sends you back to {who.host}.</small>
          {!who.known && <p id="err" role="alert">Daily doesn’t know this address, so it can’t be allowed.</p>}
          <div className="row"><button className="solid" disabled={busy || !who.known} onClick={() => decide('approve')}>Allow</button><button disabled={busy} onClick={() => decide('deny')}>Deny</button></div>
        </>
      ) : !err && <p className="lead">One moment…</p>}
      {err && <p id="err" role="alert">{err}</p>}
    </>
  );
}
