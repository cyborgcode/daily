'use client';
import { useEffect } from 'react';
import { onEnded, signedIn, signOut, supabase } from '../lib/client';
import { openDb } from '../lib/db';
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
    onEnded();
    start(openDb(supabase()), signOut, process.env.NEXT_PUBLIC_BACKUP_URL);
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    }
  }, []);
  return null;
}
