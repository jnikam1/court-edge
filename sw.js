// Court Edge service worker. Its only job is phone alerts. The logger sends an empty push and leaves
// the text of each alert where this can fetch it: big whale adds and injury changes for key players.
const LOGGER = 'https://court-edge-logger.jnikam1.workers.dev';
// Which notes to show for one wake-up. This phone's own alerts (its price levels, its tests) come first, up to six.
// Shared notes (whale adds, injuries) are the newest minute's, three at most. The logger only lists what this phone has
// not yet shown, and is told what was shown afterwards, so nothing appears twice and what did not fit comes next time.
function pick(all) {
  const seen = {}; const fresh = all.filter((n) => n && n.id && !seen[n.id] && (seen[n.id] = 1));
  const own = fresh.filter((n) => n.mine).slice(0, 6); const shared = fresh.filter((n) => !n.mine);
  const newest = shared.reduce((m, n) => Math.max(m, n.t || 0), 0);
  return own.concat(shared.filter((n) => newest - (n.t || 0) < 90).slice(0, 3));
}
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let notes = []; let endpoint = null;
    const post = (path, body) => fetch(LOGGER + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
    try {
      const sub = await self.registration.pushManager.getSubscription(); endpoint = sub ? sub.endpoint : null; // sent so this phone's own alerts are included
      const d = await (await post('/latest', { endpoint, v: 2 })).json(); // v 2: this worker says afterwards what it showed
      notes = pick((d && d.notes) || []);
    } catch (err) { /* fall through to the plain text */ }
    if (!notes.length) { // every push must show something; this one replaces itself and does not buzz again
      await self.registration.showNotification('Court Edge alert', { body: 'Nothing new since the last alert. Tap to open the app.', tag: 'plain', renotify: false, icon: '/icon-180.png', data: { url: '/#alerts' } });
      return;
    }
    const shown = [];
    for (const n of notes) { try { await self.registration.showNotification(n.title, { body: n.body, tag: n.id, renotify: true, icon: '/icon-180.png', data: { url: n.url || '/#alerts' } }); shown.push(n.id); } catch (err) { /* not shown, so not acknowledged */ } }
    // Only now, with them on the screen, is the logger told. If this fails they are offered again, which is the safe way round.
    if (endpoint && shown.length) { try { await post('/ack', { endpoint, ids: shown }); } catch (err) { /* offered again next time */ } }
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/#alerts';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { try { await c.navigate(url); } catch (err) { /* same page */ } return c.focus(); } }
    return self.clients.openWindow(url);
  })());
});
