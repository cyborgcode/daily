import type { SupabaseClient } from '@supabase/supabase-js';

// The part of a document store that the page calls, on top of the `docs` table.
type Data = Record<string, unknown>;
type Snapshot = { docs: { id: string; data: () => Data }[]; metadata: { fromCache: false } };
type Watch = {
  collection: string;
  from?: string;
  next: (s: Snapshot) => void;
  fail: (e: unknown) => void;
  reading: boolean;
  again: boolean;
  timer?: ReturnType<typeof setTimeout>;
};

const PAGE = 1000;
const TIMEOUT = 14000; // the page gives up on a write after 15 s and sends it again

export function openDb(sb: SupabaseClient) {
  const watches: Watch[] = [];
  const writing = new Map<string, number>(); // writes on their way, by collection
  const epoch = new Map<string, number>(); // counts finished writes, by collection

  // Without a session the server would answer as a stranger, so never ask.
  async function user() {
    const { data, error } = await sb.auth.getSession();
    if (!data.session) throw error ?? new Error('Not signed in');
    return data.session.user.id;
  }

  async function fetchAll(w: Watch) {
    await user();
    const rows: { id: string; data: Data }[] = [];
    for (;;) {
      let q = sb.from('docs').select('id,data').eq('collection', w.collection);
      if (w.from) q = q.gte('data->>date', w.from);
      const { data, error } = await q.order('id').range(rows.length, rows.length + PAGE - 1).abortSignal(AbortSignal.timeout(TIMEOUT));
      if (error) throw error;
      rows.push(...data);
      if (data.length < PAGE) return rows;
    }
  }

  // A read that crossed one of our own writes may show the state before it, so it is read again.
  async function read(w: Watch) {
    clearTimeout(w.timer);
    if (w.reading) {
      w.again = true;
      return;
    }
    w.reading = true;
    try {
      do {
        w.again = false;
        const before = epoch.get(w.collection);
        const rows = await fetchAll(w);
        if (writing.get(w.collection)) break; // the end of that write reads again
        if (epoch.get(w.collection) !== before) w.again = true;
        else if (!w.again) w.next({ docs: rows.map(r => ({ id: r.id, data: () => r.data })), metadata: { fromCache: false } });
      } while (w.again);
    } catch (e) {
      w.fail(e);
      later(w, 10000);
    } finally {
      w.reading = false;
    }
  }
  function later(w: Watch, ms: number) {
    clearTimeout(w.timer);
    w.timer = setTimeout(() => (document.hidden ? undefined : read(w)), ms);
  }
  const readAll = () => watches.forEach(w => void read(w));

  async function write(collection: string, run: () => PromiseLike<{ error: unknown }>) {
    writing.set(collection, (writing.get(collection) ?? 0) + 1);
    try {
      const { error } = await run();
      if (error) throw error;
    } finally {
      writing.set(collection, writing.get(collection)! - 1);
      epoch.set(collection, (epoch.get(collection) ?? 0) + 1);
      for (const w of watches) if (w.collection === collection) later(w, 300);
    }
  }

  let channel: ReturnType<SupabaseClient['channel']> | undefined;
  function listen() {
    if (channel) void sb.removeChannel(channel);
    channel = sb
      .channel('docs-' + Date.now())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, p => {
        const row = (p.eventType === 'DELETE' ? p.old : p.new) as { collection?: string };
        for (const w of watches) if (!row.collection || w.collection === row.collection) later(w, 150);
      })
      .subscribe(status => {
        if (status === 'SUBSCRIBED') readAll(); // first time and after each reconnect
      });
  }
  // iOS cuts the socket in the background without telling, so coming back always reads.
  function back() {
    if (document.hidden) return;
    readAll();
    if (channel?.state !== 'joined') listen();
  }
  addEventListener('online', back);
  addEventListener('pageshow', e => e.persisted && back());
  document.addEventListener('visibilitychange', back);

  const query = (collection: string, from?: string) => ({
    where(field: 'date', op: '>=', value: string) {
      if (field !== 'date' || op !== '>=') throw new Error('Only date >= is supported');
      return query(collection, value);
    },
    onSnapshot(next: Watch['next'], fail: Watch['fail']) {
      const w: Watch = { collection, from, next, fail, reading: false, again: false };
      watches.push(w);
      void read(w);
      if (!channel) listen();
    },
  });

  return {
    collection: (name: string) => query(name),
    doc(path: string) {
      const [collection, id] = path.split('/');
      return {
        set: (data: Data) =>
          write(collection, async () => {
            const user_id = await user();
            return sb.from('docs').upsert({ user_id, collection, id, data }).abortSignal(AbortSignal.timeout(TIMEOUT));
          }),
        delete: () =>
          write(collection, async () => {
            const user_id = await user();
            return sb.from('docs').delete().match({ user_id, collection, id }).abortSignal(AbortSignal.timeout(TIMEOUT));
          }),
      };
    },
  };
}
