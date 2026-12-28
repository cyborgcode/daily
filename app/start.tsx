'use client';
import { useEffect } from 'react';
import { signedIn, signOut } from '../lib/client';
import { openDb } from '../lib/db';
import { reminders } from '../lib/reminders';
import { watch } from '../lib/update';
import { start } from '../page/daily.js';

let started = false; // React may run an effect twice, the page's script must run once

export function Start() {
  useEffect(() => {
    if (started) return;
    started = true;
    if (!signedIn()) {
      location.replace('/signin');
      return;
    }
    watch();
    start(openDb(), async () => { await reminders.stop().catch(() => {}); await signOut(); }, localStorage.getItem('backup') ?? '', reminders);
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    }
    void navigator.storage?.persist?.().catch(() => {}); // asks the browser not to clear what is kept here
  }, []);
  return null;
}
