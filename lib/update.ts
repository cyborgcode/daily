// An installed app may stay in memory for days. Each answer of the server says which version it is, and
// when that isn't the version of this page, the page loads again: right after it is opened or comes
// back into view, and never once it has been touched.
let touched = false;
let busy = false;

export function watch() {
  const touch = () => { touched = true; };
  addEventListener('pointerdown', touch, true);
  addEventListener('keydown', touch, true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) touched = false; });
}

export async function newest(version: string | null) {
  const calm = () => !touched && !document.hidden && !document.querySelector('dialog[open]');
  // once for each version, so that it can't go round and round
  if (!version || version === process.env.APP_VERSION || busy || !calm() || sessionStorage.getItem('version') === version) return;
  busy = true;
  try {
    // the new page is kept first, so a slow connection doesn't bring the old one back. Just after a
    // release the server may be ahead of the page: then this fails, and the next answer tries again
    const worker = navigator.serviceWorker?.controller;
    if (worker) {
      await new Promise<void>((done, fail) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = e => (e.data ? done() : fail(new Error('Not kept')));
        setTimeout(fail, 20000);
        worker.postMessage({ update: version }, [port2]);
      });
    }
    if (!calm()) return; // the next time then
    sessionStorage.setItem('version', version);
    location.reload();
  } catch {
    // tried again with the next answer
  } finally {
    busy = false;
  }
}
