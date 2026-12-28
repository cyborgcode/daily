// The switch for reminders on this device. An iPhone has it only in the app on the Home Screen.
const able = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const here = async () => (await navigator.serviceWorker.ready).pushManager;
const ask = (method: string, what?: object) =>
  fetch('/api/push', { method, ...(what && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(what) }) }).then(async r => {
    if (!r.ok) throw new Error('The server answered ' + r.status);
    return r.json();
  });
const tell = (s: PushSubscription, first: boolean) => {
  const { endpoint, keys } = s.toJSON();
  return ask('POST', { endpoint, p256dh: keys!.p256dh, auth: keys!.auth, first });
};

export const reminders = {
  on: null as boolean | null, // null: not possible here, or not known yet
  async look() {
    if (!able()) return;
    const s = await (await here()).getSubscription();
    this.on = !!s && Notification.permission === 'granted';
    if (this.on) await tell(s!, false).catch(() => {}); // the server may have lost it
  },
  // Returns what went wrong, if anything
  async turn(on: boolean): Promise<string> {
    try {
      if (!on) {
        await this.stop();
        return '';
      }
      // first of all, as the browser only asks right after a tap
      if ((await Notification.requestPermission()) !== 'granted') return 'Notifications are blocked. Allow them for Daily in Settings';
      const { key } = await ask('GET');
      const s = await (await here()).subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const { sent } = await tell(s, true);
      this.on = true;
      return sent ? '' : 'They are on, but the first one didn’t get through';
    } catch {
      return 'That didn’t work. Check your connection and try again';
    }
  },
  async stop() {
    if (!able() || !this.on) return;
    const s = await (await here()).getSubscription();
    if (s) {
      await s.unsubscribe();
      await ask('DELETE', { endpoint: s.endpoint }).catch(() => {}); // else it goes when a reminder is refused
    }
    this.on = false;
  },
};
