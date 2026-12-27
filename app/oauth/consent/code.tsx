'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '../../../lib/supabase';

// The owner's Supabase session, by a code in an email.
export function Code({ done }: { done: () => void }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const code = useRef<HTMLInputElement>(null);

  useEffect(() => { if (sent) code.current?.focus(); }, [sent]);

  async function run(what: () => Promise<string | void>) {
    setBusy(true);
    setErr('');
    const problem = await what().catch(() => 'No connection. Try again.');
    if (problem) { setErr(problem); setBusy(false); }
  }
  const send = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { error } = await supabase().auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: false } });
      if (error?.status === 429) return 'Too many codes for now. Wait a little and try again.';
      if (error) return error.status ? 'That email can’t sign in here.' : 'No connection. Try again.';
      setSent(true);
      setBusy(false);
    });
  };
  const enter = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { data, error } = await supabase().auth.verifyOtp({ email: email.trim(), token: code.current!.value.replace(/\D/g, ''), type: 'email' });
      if (error || !data.session) return error && !error.status ? 'No connection. Try again.' : 'That code is wrong or too old.';
      done();
    });
  };

  return sent ? (
    <form onSubmit={enter}>
      <p className="lead">We sent a code to {email.trim()}.</p>
      <label>Code<input id="code" ref={code} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,12}" maxLength={12} required /></label>
      <p id="err" role="alert">{err}</p>
      <div className="row"><button className="solid" disabled={busy}>Sign in</button><button type="button" disabled={busy} onClick={() => { setSent(false); setErr(''); }}>Back</button></div>
    </form>
  ) : (
    <form onSubmit={send}>
      <label>Email<input id="email" name="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      <p id="err" role="alert">{err}</p>
      <div className="row"><button className="solid" disabled={busy}>Send me a code</button></div>
    </form>
  );
}
