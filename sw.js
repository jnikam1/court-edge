// Court Edge service worker. Its only job is phone alerts. The logger sends an empty push and leaves
// the text of each alert where this can fetch it: big whale adds and injury changes for key players.
const LOGGER = 'https://court-edge-logger.jnikam1.workers.dev';
// Which notes to show for one wake-up. This phone's own alerts (its price levels, its tests) come first, up to six.
// Shared notes (whale adds, injuries) are the newest minute's, three at most. The logger only lists what this phone has
// not yet shown, and is told what was shown afterwards, so nothing appears twice and what did not fit comes next time.
// "Next time" does not wait for something else to happen: when this phone reports what it showed and shared notes of
// the last 15 minutes are still unshown, the logger wakes it once more on its next run (see /ack there). A fourth
// wallet note in one minute used to wait for a wake-up that nothing ever sent.
function pick(all) {
  const seen = {}; const fresh = all.filter((n) => n && n.id && !seen[n.id] && (seen[n.id] = 1));
  const own = fresh.filter((n) => n.mine).slice(0, 6); const shared = fresh.filter((n) => !n.mine);
  const newest = shared.reduce((m, n) => Math.max(m, n.t || 0), 0);
  return own.concat(shared.filter((n) => newest - (n.t || 0) < 90).slice(0, 3));
}
// Alerts this worker has already put on the screen (or is putting there right now). Two wake-ups can arrive together and
// both be handed the same alert before either has reported it shown; the second one must not buzz the phone again.
// 1: being shown now. 2: on the screen. An alert listed again after it was shown means the acknowledgement was lost, so
// it is acknowledged again and not shown again.
const state = {}; const order = [];
const claim = (id) => { if (state[id]) return false; state[id] = 1; order.push(id); if (order.length > 200) delete state[order.shift()]; return true; };
// The same record kept where it survives this worker being stopped and started again (the browser does that freely
// between pushes): the ids shown in the last day, 100 at most. Without it a lost acknowledgement plus a restart showed
// the same alert twice. Where the browser offers no such storage, the logger's own "again" mark is what is left.
const KEEP = 'ce-shown-v1'; const DAY = 86400000;
const recall = async () => { try { if (typeof caches === 'undefined') return; const c = await caches.open(KEEP); const r = await c.match('/shown'); if (!r) return; for (const x of await r.json()) if (x && x[0] && Date.now() - x[1] < DAY && !state[x[0]]) { state[x[0]] = 2; order.push(x[0]); } } catch (err) { /* nothing remembered */ } };
// One write at a time. Two wake-ups finishing together each used to read the stored list, add their own id and write it
// back, and the second write threw the first one's id away: after a restart and a lost acknowledgement that alert was
// shown again. Each write now waits for the one before it, and starts from what is stored then.
let saving = Promise.resolve();
const write = async (ids) => { try { if (typeof caches === 'undefined' || !ids.length) return; const c = await caches.open(KEEP); const r = await c.match('/shown'); let list = []; try { list = r ? await r.json() : []; } catch (err) { list = []; }
  const now = Date.now(); list = ids.map((id) => [id, now]).concat(list.filter((x) => x && ids.indexOf(x[0]) < 0 && now - x[1] < DAY)).slice(0, 100); await c.put('/shown', new Response(JSON.stringify(list), { headers: { 'Content-Type': 'application/json' } })); } catch (err) { /* best effort */ } };
const remember = (ids) => { saving = saving.then(() => write(ids), () => write(ids)); return saving; };
// How long ago an alert was reached, in words, for one shown late.
const late = (t) => { const s = Math.floor(Date.now() / 1000) - t; return !(t > 0) || s < 150 ? '' : s < 3600 ? Math.round(s / 60) + ' minutes ago: ' : 'Over an hour ago: '; };
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let notes = []; let endpoint = null; let failed = false; const again = [];
    const post = (path, body) => fetch(LOGGER + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
    // Telling the logger what was shown is what lets it wake this phone for the rest, so it is tried up to three times,
    // and an error page counts as a failure (fetch does not throw on a 503). One refused acknowledgement used to leave
    // the fourth of four notes waiting for a wake-up that was never sent.
    const ack = async (ids) => { for (let k = 0; k < 3; k++) { try { if (k && typeof setTimeout === 'function') await new Promise((r) => setTimeout(r, 1000 * k));
      const res = await post('/ack', { endpoint, ids }); if (!(res.ok === false || (res.status && res.status >= 400))) return true; } catch (err) { /* tried again */ } } return false; };
    try {
      const sub = await self.registration.pushManager.getSubscription(); endpoint = sub ? sub.endpoint : null; // sent so this phone's own alerts are included
      // v 2: this worker says afterwards what it showed. The fetch is tried up to three times: a phone woken as it
      // regains a connection often fails the first request, and a wake-up that shows nothing is an alert lost.
      let d = null; let err0 = null;
      await recall();
      for (let k = 0; k < 3 && !d; k++) { try { if (k && typeof setTimeout === 'function') await new Promise((r) => setTimeout(r, 1500 * k));
        const res = await post('/latest', { endpoint, v: 2 }); if (res.ok === false || (res.status && res.status >= 400)) throw new Error('HTTP ' + res.status); // an error page can be perfectly good JSON: it is still not a list of alerts
        const body = await res.json(); if (!body || !Array.isArray(body.notes)) throw new Error('not a list'); d = body; } catch (err) { err0 = err; } }
      if (!d) throw err0 || new Error('no answer');
      // Claimed before anything else is awaited, so a second wake-up running alongside cannot take the same alert.
      for (const n of pick((d && d.notes) || [])) { if (claim(n.id)) notes.push(n); else if (state[n.id] === 2) again.push(n.id); }
    } catch (err) { failed = true; } // not fetched: the logger has had no acknowledgement, so it wakes this phone once more in ten minutes
    if (endpoint && again.length) await ack(again); // shown before, and listed again: the acknowledgement was lost, so it is sent again
    if (!notes.length) { // every push must show something; this one replaces itself and does not buzz again
      await self.registration.showNotification('Court Edge alert', { body: failed ? 'Could not load the alert just now. Tap to open the app and see it.' : 'Nothing new since the last alert. Tap to open the app.', tag: 'plain', renotify: false, icon: '/icon-180.png', data: { url: '/#alerts' } });
      return;
    }
    const shown = [];
    for (const n of notes) { try { await self.registration.showNotification(n.title, { body: (n.mine ? late(n.t) : '') + n.body, tag: n.id, renotify: !n.again, icon: '/icon-180.png', data: { url: n.url || '/#alerts' } }); state[n.id] = 2; shown.push(n.id); } catch (err) { delete state[n.id]; /* not shown, so not acknowledged */ } }
    // Only now, with them on the screen, is the logger told. If this fails they are offered again, which is the safe way round.
    await remember(shown);
    if (endpoint && shown.length) await ack(shown); // if every try fails they are offered again at the next wake-up, and acknowledged then without being shown twice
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
