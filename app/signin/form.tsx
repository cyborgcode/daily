'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { begin, forget, signedIn } from '../../lib/client';

export function SignIn() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const password = useRef<HTMLInputElement>(null);
  const cleared = useRef<Promise<void>>(undefined); // a cookie left by signing out offline

  useEffect(() => {
    if (signedIn()) location.replace('/');
    else cleared.current ??= forget();
  }, []);

  async function enter(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await cleared.current;
      const res = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: password.current!.value }),
      });
      const reply = await res.json();
      if (res.ok) {
        localStorage.setItem('backup', reply.backup);
        begin();
        location.replace('/');
        return;
      }
      setErr(reply.error);
    } catch {
      setErr('No connection. Try again.');
    }
    setBusy(false);
  }

  return (
    <form onSubmit={enter}>
      <label>Password<input ref={password} name="password" type="password" autoComplete="current-password" maxLength={500} required /></label>
      <p id="err" role="alert">{err}</p>
      <div className="row"><button className="solid" disabled={busy}>Sign in</button></div>
    </form>
  );
}
