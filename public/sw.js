// Keeps the shell of the page so that it opens offline, on a weak connection and when the server is
// down. Pages come from the network first, so a new version shows at the next open. Nothing from
// /api, sign-in, consent or another site is touched.
const CACHE = 'daily';
const ICONS = ['/manifest.webmanifest', '/favicon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/apple-touch-icon-dark.png', '/logo-light.svg', '/logo-dark.svg'];
const WAIT = 2000;

const parts = (text, find) => [...new Set([...text.matchAll(find)].map(m => m[1]))];

// Stores a page only once everything it needs is stored, then drops the files of older versions.
async function keep(page) {
  if (!page.ok || page.redirected) throw new Error('Not the page');
  const cache = await caches.open(CACHE);
  const html = await page.clone().text();
  const wanted = new Set(ICONS);
  const load = async path => {
    wanted.add(path);
    const hit = await cache.match(path);
    if (hit) return hit;
    const res = await fetch(path);
    if (!res.ok) throw new Error(path);
    await cache.put(path, res.clone());
    return res;
  };
  const files = parts(html, /"(\/_next\/static\/[^"\\]+)/g);
  await Promise.all(files.map(async f => {
    const res = await load(f);
    if (!f.split('?')[0].endsWith('.css')) return;
    const css = await res.clone().text();
    await Promise.all(parts(css, /url\(["']?([^"')]+)/g).filter(u => !u.startsWith('data:')).map(u => {
      const url = new URL(u, new URL(f, location.origin));
      return load(url.pathname + url.search);
    }));
  }));
  await cache.put('/', page);
  for (const req of await cache.keys()) {
    const u = new URL(req.url);
    if (u.pathname.startsWith('/_next/') && !wanted.has(u.pathname + u.search)) await cache.delete(req);
  }
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(ICONS.map(p => new Request(p, { cache: 'reload' })));
    await keep(await fetch('/', { cache: 'reload' }));
  })());
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  const { title, body, tag } = e.data.json();
  e.waitUntil(self.registration.showNotification(title, { body, tag, icon: '/icon-192.png' }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(([open]) => (open ? open.focus() : self.clients.openWindow('/'))));
});

// The page asks for this when the server has a newer version
self.addEventListener('message', e => {
  const version = e.data?.update;
  if (!version) return;
  e.waitUntil(fetch('/', { cache: 'reload' }).then(async page => {
    if (!(await page.clone().text()).includes(version)) throw new Error('Not there yet');
    await keep(page);
  }).then(() => e.ports[0].postMessage(true), () => e.ports[0].postMessage(false)));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    if (url.pathname !== '/') return;
    const fresh = fetch(e.request);
    // also when the kept page was shown because this one came late
    e.waitUntil(fresh.then(res => keep(res.clone())).catch(() => {}));
    const good = fresh.then(res => (res.status < 500 ? res : Promise.reject(new Error('The server is down'))));
    const late = new Promise((_, no) => setTimeout(no, WAIT));
    e.respondWith(Promise.race([good, late]).catch(async () => (await caches.match('/')) ?? fresh));
    return;
  }
  if (url.pathname.startsWith('/_next/static/') || ICONS.includes(url.pathname)) {
    e.respondWith(caches.match(e.request).then(hit => hit ?? fetch(e.request)));
  }
});
