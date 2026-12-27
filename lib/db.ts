import { end } from './client';
import { newest } from './update';

// The part of a document store that the page calls, on top of /api/docs.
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

const EVERY = 4000;
const TIMEOUT = 14000; // the page gives up on a write after 15 s and sends it again

export function openDb() {
  const watches: Watch[] = [];
  const writing = new Map<string, number>(); // writes on their way, by collection
  const epoch = new Map<string, number>(); // counts finished writes, by collection

  async function call(method: 'GET' | 'PUT' | 'DELETE', what: object, body = method !== 'GET') {
    const res = await fetch('/api/docs' + (body ? '' : '?' + new URLSearchParams(what as Record<string, string>)), {
      method,
      signal: AbortSignal.timeout(TIMEOUT),
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(what) }),
    });
    if (res.status === 401) end();
    newest(res.headers.get('X-App-Version'));
    if (!res.ok) throw new Error('The server answered ' + res.status);
    return res.json();
  }
  const fetchAll = (w: Watch): Promise<{ id: string; data: Data }[]> =>
    call('GET', { collection: w.collection, ...(w.from && { from: w.from }) });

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

  async function write(collection: string, run: () => Promise<unknown>) {
    writing.set(collection, (writing.get(collection) ?? 0) + 1);
    try {
      await run();
    } finally {
      writing.set(collection, writing.get(collection)! - 1);
      epoch.set(collection, (epoch.get(collection) ?? 0) + 1);
      for (const w of watches) if (w.collection === collection) later(w, 300);
    }
  }

  // Asks every few seconds what changed, while the page is in view.
  let state: Record<string, string> | undefined;
  let beat: ReturnType<typeof setTimeout> | undefined;
  async function look() {
    clearTimeout(beat);
    if (document.hidden) return;
    try {
      const now: Record<string, string> = await call('GET', {});
      // the first time too: the first reads may be older than this answer
      for (const w of watches) if (!state || now[w.collection] !== state[w.collection]) void read(w);
      state = now;
    } catch {
      readAll(); // these tell the page about trouble, and try again
    }
    clearTimeout(beat);
    beat = setTimeout(look, EVERY);
  }
  function back() {
    if (document.hidden) return;
    readAll();
    void look();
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
      if (!beat) beat = setTimeout(look, 0);
    },
  });

  return {
    collection: (name: string) => query(name),
    doc(path: string) {
      const [collection, id] = path.split('/');
      return {
        set: (data: Data) => write(collection, () => call('PUT', { collection, id, data })),
        delete: () => write(collection, () => call('DELETE', { collection, id })),
      };
    },
  };
}
