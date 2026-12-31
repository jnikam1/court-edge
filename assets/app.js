(function () {
  var LIST_MS = 15000, DETAIL_MS = 10000, WHALE_MS = 120000;
  // The game desk (assets/game.js and assets/desk.js). Loaded before this file; where it is not, the lists and the
  // market pages work as they did and the desk's own screens are simply absent.
  var Game = window.CourtGame || null; var Desk = window.CourtDesk || null;
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; };
  var add = function (p) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) p.appendChild(arguments[i]); return p; };
  var has = function (x) { return x !== null && x !== undefined; };
  // A price in cents, to the tenth of a cent when it is not a whole one. Kalshi quotes some markets finer than a cent,
  // and a target can be kept that fine. Rounded to whole cents, a bid between two cents read as the higher one on the
  // strip beside a valuation that gave it exactly, and an alert armed a fraction above a cent read as that cent and
  // did not go off there.
  var cents = function (x) { if (!has(x)) return '–'; var v = Math.round(x * 1000) / 10; return (v === Math.round(v) ? Math.round(v) : v.toFixed(1)) + '¢'; };
  var c1 = function (x) { return (x * 100).toFixed(1) + '¢'; };
  // A price that is acted on or stored (a bid a sale would be recorded at, a level an alert fires at, an exit) is shown
  // as it is: whole cents as "26¢", anything else to a tenth of a cent ("25.6¢"). cents() rounds, and is for estimates.
  var pe = function (x) { return !has(x) ? '–' : Math.abs(x * 100 - Math.round(x * 100)) > 1e-6 ? (Math.round(x * 1000) / 10).toFixed(1) + '¢' : cents(x); };
  var pct = function (x) { return has(x) ? (x * 100).toFixed(1) + '%' : '–'; };
  // A player is called by last name; a team keeps its whole name (New York, Trail Blazers).
  var TEAMS = {}; try { TEAMS = JSON.parse(localStorage.getItem('ce-teams') || '{}') || {}; } catch (e) { TEAMS = {}; }
  var last = function (n) { if (TEAMS[n]) return n; var p = String(n || '').trim().split(' '); return p[p.length - 1] || n; };
  function noteTeams(d) { var n = 0; var see = function (g) { ['a', 'b'].forEach(function (k) { if (g && g[k] && g[k].name && !TEAMS[g[k].name]) { TEAMS[g[k].name] = 1; n++; } }); }; (d.games || []).forEach(see); if (d.kind === 'game') see(d); if (n) { try { localStorage.setItem('ce-teams', JSON.stringify(TEAMS)); } catch (e) {} } }
  var mins = function (s) { return !has(s) ? '' : s < 90 ? s + 's ago' : Math.round(s / 60) + ' min ago'; };
  var usd = function (x) { return !has(x) ? '–' : Math.abs(x) >= 1e9 ? '$' + (x / 1e9).toFixed(2) + 'B' : Math.abs(x) >= 1e6 ? '$' + (x / 1e6).toFixed(1) + 'M' : Math.abs(x) >= 1000 ? '$' + (x / 1000).toFixed(Math.abs(x) >= 1e4 ? 0 : 1) + 'k' : '$' + Math.round(x); };
  var signed = function (x) { return (x < 0 ? '−' : '+') + usd(Math.abs(x)); };
  var clock = function (t) { return new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  var day = function (t) { return new Date(t * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' }); };
  var lastOk = Date.now(); // last time any data request succeeded
  // Two parts of the page often want the same list in the same second (the open tab, the price alerts, the positions).
  // They share one request while it is on its way, and every request gives up after twelve seconds. An answer that has
  // already arrived is not handed out again as if it were new: the next caller asks again (the server's own few-second
  // cache keeps that cheap).
  var inflight = {};
  var get = function (url, o) { // o.signal: the caller gave up (another game was opened): the request is dropped, not left to finish
    var hit = inflight[url]; if (hit) return hit.p;
    var ctl = typeof AbortController === 'function' ? new AbortController() : null; var timer = ctl ? setTimeout(function () { ctl.abort(); }, 12000) : null;
    if (ctl && o && o.signal && typeof o.signal.addEventListener === 'function') o.signal.addEventListener('abort', function () { ctl.abort(); });
    var p = fetch(url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined }).then(function (r) { return r.json(); }).then(function (d) { if (d && d.error) throw new Error(d.error); lastOk = Date.now(); if (url.indexOf('/api/sports') === 0) noteTeams(d); return d; });
    var done = function () { if (timer) clearTimeout(timer); }; p.then(done, done);
    var clear = function () { if (inflight[url] && inflight[url].p === p) delete inflight[url]; }; inflight[url] = { p: p }; p.then(clear, clear);
    return p;
  };

  // ---------- list ----------
  function stateText(m) {
    var w1 = m.set1 && m.set1.winner ? last(m[m.set1.winner].name) : null;
    if (m.paused && m.state !== 'closing') return 'Stopped' + (m.state === 'set2' ? ' in set 2' : m.state === 'decider' ? ' in the deciding set' : m.state === 'set1' ? ' in set 1' : ''); // the scoreboard says it has started and is not in play
    if (m.state === 'set2') return (m.inWindow ? 'Set break · ' : 'Set 2 · ') + 'set 1 to ' + w1 + (has(m.since) ? ' · ' + mins(m.since) : '');
    if (m.state === 'decider') return 'Deciding set';
    if (m.state === 'closing') return 'Finished · settling';
    if (m.state === 'set1') return 'Set 1 in play';
    if (m.pm && m.pm.start) return 'Starts ' + day(Date.parse(m.pm.start) / 1000) + ' ' + clock(Date.parse(m.pm.start) / 1000);
    return 'Not started';
  }
  function setCells(sets, i, live) {
    var box = el('span', 'sets'); if (!sets) return box;
    sets.forEach(function (s, n) {
      var cur = live && n === sets.length - 1; var won = !cur && s[i] > s[1 - i];
      box.appendChild(el('b', cur ? 'cur' : won ? 'w' : '', String(s[i])));
    });
    return box;
  }
  // ---------- live point feed: point score and who is serving ----------
  var feed = { data: null, timer: null };
  var lastKey = function (n) { var t = String(n || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' '); return t[t.length - 1] || ''; };
  // The feed's row for a match is found and judged by ONE rule, shared with the server and the logger
  // (Core.pointsFor): the same two people (first names too, where both sources give them), not the other tour, the only
  // row that fits, fresh, and agreeing with the scoreboard on every set. Without a scoreboard there is nothing to check
  // the row against, and it is not used. Surnames alone used to be enough here.
  function feedFor(m, sets) {
    var F = feed.data; if (!F || F.off || !F.matches || !m || !m.a) return null;
    if (typeof Core !== 'undefined' && Core && Core.pointsFor) { var j = Core.pointsFor(m, F.matches, sets, Date.now(), F.asOf); return j ? { ok: j.ok, fresh: j.fresh, at: j.at, age: j.age, points: j.points, server: j.server } : null; }
    // (Only where the shared rules are not loaded, which is a test running this function on its own: the narrower rule
    // the page had before, surnames and the set being played.)
    var la = lastKey(m.a.name), lb = lastKey(m.b.name), x = null, flip = false;
    F.matches.forEach(function (q) { if (q.k1 === la && q.k2 === lb) { x = q; flip = false; } else if (q.k1 === lb && q.k2 === la) { x = q; flip = true; } });
    if (!x) return null;
    var ga = flip ? x.games[1] : x.games[0], gb = flip ? x.games[0] : x.games[1];
    // only trust the feed when its game score matches the one on screen
    var ok = true; if (sets && sets.length) { var n = sets.length - 1; ok = ga.length === sets.length && ga[n] === sets[n][0] && gb[n] === sets[n][1]; }
    // ...and only while it is fresh. The feed stamps each score; when it does not, the time the feed was fetched stands in.
    // A point score older than POINT_MAX seconds is not a score to act on: neither it nor the server it names is used.
    var stamp = function (v) { if (typeof v === 'number') return v > 1e12 ? v / 1000 : v; var n = Number(v); if (v !== null && v !== undefined && v !== '' && isFinite(n)) return n > 1e12 ? n / 1000 : n; var p = Date.parse(v); return isFinite(p) ? p / 1000 : null; };
    var fetched = stamp(F.asOf); var own = stamp(x.t); var at = own !== null && fetched !== null ? Math.min(own, fetched) : own !== null ? own : fetched;
    var age = at === null ? null : Date.now() / 1000 - at; var fresh = age !== null && age <= POINT_MAX && age > -60;
    return { ok: ok, fresh: fresh, at: at === null ? null : Math.floor(at), age: age === null ? null : Math.round(age),
      points: ok && fresh && x.points && x.points.length === 2 ? (flip ? [x.points[1], x.points[0]] : x.points) : null, server: ok && fresh && x.server ? ((x.server === 1) !== flip ? 'a' : 'b') : null };
  }
  var POINT_MAX = 150; // seconds: the same figure as Core.POINT_MAX_MS, which is what feedFor is judged by
  function loadFeed() {
    get('/api/feed').then(function (f) {
      feed.data = f; if (f.off) return;
      clearTimeout(feed.timer); feed.timer = setTimeout(function () { if (!document.hidden) loadFeed(); else feed.timer = null; }, Math.max(10, f.ttl || 900) * 1000);
      if (cur.event && cur.d) renderDetail(cur.d);
    }).catch(function () {});
  }
  function playersGrid(m, sets, live) {
    var g = el('div', 'players'); var f = live ? feedFor(m, sets) : null;
    add(g, el('span', 'colhead', ''), el('span', 'colhead', ''), el('span', 'colhead', 'Sell'), el('span', 'colhead', 'Buy'));
    ['a', 'b'].forEach(function (k, i) {
      var p = m[k]; var name = el('span', 'name');
      if (f && f.server === k) { var dot = el('i', 'srv'); dot.title = 'Serving'; name.appendChild(dot); }
      name.appendChild(document.createTextNode(p.name));
      if (m.set1 && m.set1.winner === k && !sets) add(name, document.createTextNode(' '), el('small', '', 'won set 1'));
      var cells = setCells(sets, i, live); if (f && f.points) cells.appendChild(el('b', 'pt', f.points[i]));
      add(g, name, cells, el('span', 'num', cents(p.bid)), el('span', 'num', cents(p.ask)));
    });
    return g;
  }
  // ---------- icons, saved matches, price alerts ----------
  var ICONS = {
    discover: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>', watch: '<path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/>',
    positions: '<path d="M3 20h18M6 20v-7M11 20V6M16 20v-10M21 20v-4"/>', whale: '<path d="M3 17l5-6 4 3 6-8 3 3"/><path d="M15 6h4v4"/>', out: '<path d="M14 5h5v5M19 5l-8 8M11 7H6v11h11v-5"/>', alerts: '<path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 004 0"/>',
    alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.5M12 16.2v.3"/>'
  };
  function icon(name, filled) { var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'ic' + (filled ? ' on' : '')); s.innerHTML = ICONS[name]; return s; }
  var store = function (k, def) { try { var v = JSON.parse(localStorage.getItem(k) || 'null'); return v === null || typeof v !== typeof def ? def : v; } catch (e) { return def; } };
  var keep = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }; // false: the device did not keep it (storage full or blocked)
  var STORE_FAIL = 'This device did not keep the change: its storage is full or blocked (private browsing does this). Free some space and try again.';
  var nowS = function () { return Math.floor(Date.now() / 1000); };
  var titleOf = function (m) { return m.a.name + ' v ' + m.b.name; };

  var W = store('ce-watch', {});                       // saved matches: event -> { t, title }
  var R = store('ce-rules', []); if (!Array.isArray(R)) R = [];   // price alerts
  var mine = 0;                                        // price alerts that fired and have not been looked at
  // The saved list is one record shared by every tab, and each tab keeps a copy. A change is made to what is STORED
  // at the moment of the tap, not to this tab's copy: a tab open since the morning used to write its morning list
  // back, and every game saved in another tab since was gone. freshW: take the stored list (when it can be read as
  // one) in place of the copy. A change the device does not keep is undone on screen and said.
  function freshW() { var raw; try { raw = localStorage.getItem('ce-watch'); } catch (e) { return false; } if (raw === null) { W = {}; return true; } try { var v = JSON.parse(raw); if (v && typeof v === 'object' && !Array.isArray(v)) { W = v; return true; } } catch (e) { /* not a list: this tab's copy stands */ } return false; }
  function toggleWatch(ev, title) { freshW(); var was = W[ev]; if (was) delete W[ev]; else W[ev] = { t: nowS(), title: title }; if (!keep('ce-watch', W)) { if (was) W[ev] = was; else delete W[ev]; say('Not saved', STORE_FAIL); } else if (typeof syncInjuries === 'function') syncInjuries(); }
  var openRules = function (ev) { freshR(); return R.filter(function (r) { return !r.fired && !r.paused && !r.retire && (!ev || r.event === ev); }); };
  var G = {}; try { G = JSON.parse(localStorage.getItem('ce-rules-gone') || '{}') || {}; } catch (e) { G = {}; } if (typeof G !== 'object' || Array.isArray(G)) G = {}; // alerts removed here that the logger has not yet confirmed removing: id -> { rev, t }
  // Every tab of the app shares this storage, and a tab left open keeps its own copy in memory. So before this tab reads
  // or changes the alerts it looks at the storage again (freshR), and it writes through saveR, which remembers what it
  // wrote. A tab opened before a pause was switching the alert back on from its old copy, and deleting alerts made in a
  // newer tab because it had never heard of them.
  var rawR = null, rawG = null; try { rawR = localStorage.getItem('ce-rules'); rawG = localStorage.getItem('ce-rules-gone'); } catch (e) {}
  function freshR() {
    var a = null, b = null; try { a = localStorage.getItem('ce-rules'); b = localStorage.getItem('ce-rules-gone'); } catch (e) { return; }
    if (typeof a === 'string' && a !== rawR) { try { var v = JSON.parse(a); if (Array.isArray(v)) R = v; } catch (e) {} rawR = a; }
    if (typeof b === 'string' && b !== rawG) { try { var w = JSON.parse(b); if (w && typeof w === 'object' && !Array.isArray(w)) G = w; } catch (e) {} rawG = b; }
  }
  // saveR answers whether the device kept the alerts (false: storage full or blocked). Whoever is making a change the
  // person asked for (a new alert, an edit) undoes it and says so when the answer is false, so an alert the device does
  // not have is never confirmed or sent to the logger. Bookkeeping (an alert that has just fired, a sync mark) carries
  // on in memory either way: a banner is still shown on a phone that cannot store anything.
  function saveR() { var raw = JSON.stringify(R); try { localStorage.setItem('ce-rules', raw); } catch (e) { return false; } rawR = raw; return true; }
  // Sixty alerts are kept. Past that, the oldest ones that have already fired go first: an alert that is still armed
  // (or paused) is never dropped to make room, because the logger would go on watching a level this phone had forgotten.
  function trimR() { var extra = R.length - 60; for (var i = R.length - 1; i >= 0 && extra > 0; i--) if (R[i].fired && !R[i].retire) { R.splice(i, 1); extra--; } }
  function saveG() { var now = Math.floor(Date.now() / 1000); Object.keys(G).forEach(function (id) { if (now - (G[id].t || 0) > 14 * 86400) delete G[id]; }); var raw = JSON.stringify(G); try { localStorage.setItem('ce-rules-gone', raw); } catch (e) { return false; } rawG = raw; return true; } // false: the device did not keep it (see dropRule)
  var ruleById = function (id) { for (var i = 0; i < R.length; i++) if (R[i].id === id) return R[i]; return null; };
  // rev: this phone's clock at the last change to an alert. It goes with every change sent to the logger, which refuses
  // one older than the change it already has.
  var bump = function (r) { r.rev = Math.max(Date.now(), (r.rev || 0) + 1); return r.rev; };
  // Change one alert: read the shared copy, apply the change to the alert as it is now, stamp it, save it, send it.
  function changeRule(id, fn) { freshR(); var r = ruleById(id); if (!r) return null; var snap = JSON.stringify(r); fn(r); bump(r); r.remote = false; r.sync = 'pending';
    if (saveR() === false) { var old = JSON.parse(snap); Object.keys(r).forEach(function (k) { delete r[k]; }); Object.keys(old).forEach(function (k) { r[k] = old[k]; }); return null; } // not kept: the alert stays as it was, here and on the logger
    syncRule(id); return r; }
  var OPS = { 'bid>=': ' sell price reaches ', 'ask<=': ' buy price drops to ', 'bid<=': ' sell price falls to ' };
  var ruleText = function (r) { return r.name + (OPS[r.op] || ' reaches ') + cents(r.price); };
  var Core = window.CourtCore; // assets/core.js: the rules shared with the server and the logger
  // A sell-price alert needs a bid that can really be sold into (above zero, with size behind it, not above the ask); a
  // buy-price alert needs a real ask. An empty or crossed quote is not a price, so it reaches no level.
  var ruleHit = function (r, s) { var q = { bid: s.bid, ask: s.ask, size: s.bidSize, askSize: s.askSize };
    if (r.op === 'ask<=') { var b = Core.buyable(q); return b.ok && b.ask <= r.price + 1e-9; }
    var x = Core.sellable(q); return x.ok && (r.op === 'bid>=' ? x.bid >= r.price - 1e-9 : r.op === 'bid<=' ? x.bid <= r.price + 1e-9 : false); };
  // Which side of a matchup something saved earlier is on NOW. The two sides can swap places between refreshes, so a
  // saved 'a' or 'b' is only believed for old records that have no market ticker. A ticker that is on neither side
  // means this is a different market (a rematch, say), and the answer is null.
  var sideNow = function (x, m) { if (!x || !m) return null; var ta = m.a && m.a.ticker, tb = m.b && m.b.ticker; if (x.ticker && (ta || tb)) return Core.sideOf(m, x.ticker); return x.side === 'a' || x.side === 'b' ? x.side : null; };
  var defTarget = function (p) { return p < 0.7 ? 0.8 : Math.min(0.99, Math.round((p + 0.1) * 100) / 100); }; // 80¢, or ten cents up when already past 70¢

  function say(title, body, go) { // the banner at the top of the screen
    var t = $('toast'); t.replaceChildren(); add(t, el('b', '', title), body ? el('span', '', body) : null); t.dataset.go = go || ''; t.hidden = false;
    var lv = $('srLive'); if (lv) lv.textContent = title + (body ? '. ' + body : ''); // announced to a screen reader as well as shown. (This used to write to the element called "live", which is also the name of the Live list on Discover: in a browser the first of the two is found, so every banner wiped the list of games in play until the next refresh.)
    clearTimeout(al.hide); al.hide = setTimeout(function () { t.hidden = true; }, go ? 15000 : 4000);
  }
  // This phone's push subscription, or null when phone alerts are off.
  function withSub(fn) {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !pu.url) { fn(null, false); return; }
    // The second argument says the subscription could not be LOOKED UP (the browser threw). That is not the same as
    // "this phone is not signed up": nothing is concluded from it, and whatever was waiting to be sent is kept and
    // tried again. Read as "not signed up", a lookup that failed once threw away the record of a removed alert, and
    // the alert stayed armed on the logger with nothing left on the phone to remove it.
    navigator.serviceWorker.getRegistration().then(function (reg) { return reg ? reg.pushManager.getSubscription() : null; }).then(function (sub) { return [sub || null, false]; }, function () { return [null, true]; }).then(function (x) { fn(x[0], x[1]); });
  }
  // Make the logger match what this phone has for one alert. Every change to an alert (create, edit, pause, resume,
  // delete) goes through here. Calls for the same alert run one after another, and each reads the alert as it is when
  // its turn comes, not as it was when it was asked for, so a Pause tapped while a save is still on its way is sent
  // after that save and wins. Until the logger has confirmed a change the alert shows as pending (sync 'pending'), and
  // if the logger could not be reached it shows as not saved (sync 'failed') and is tried again: after 4, 8, 16... seconds
  // and whenever the Alerts tab is opened. "On: push to this device" and plain "Paused" are only shown once confirmed.
  var syncing = {}; var syncTries = {}; var conflicts = {};
  function retrySync(id) { syncTries[id] = (syncTries[id] || 0) + 1; if (syncTries[id] <= 7) setTimeout(function () { syncRule(id); }, Math.min(120000, 4000 * Math.pow(2, syncTries[id] - 1))); }
  // The logger does not know this phone's push address (403): the push service dropped it, or the logger was reset. No
  // alert on this phone is being pushed, so none may say it is.
  // (...and it holds none of this phone's alerts either, so a removal that was waiting to be confirmed has nothing left to remove.)
  function subDead() { pu.injury = null; freshR(); R = R.filter(function (r) { return !r.retire; }); R.forEach(function (r) { r.remote = false; if (r.sync) r.sync = null; }); saveR(); if (Object.keys(G).length) { G = {}; saveG(); } pu.dead = true; if (!(typeof SUB_MOVED === 'string' && (pu.msg === SUB_MOVED || pu.msg === SUB_PENDING))) pu.msg = 'Phone alerts have stopped for this phone: its sign-up is no longer valid. Tap "Turn on alerts on this phone" to sign up again.'; if (location.hash === '#alerts') { renderRules(); renderPush(); }
    // Positions shows each position's alert state too. It was not redrawn here, so a position went on reading
    // "Alert on" (pushed to this phone) after the page had learned the logger no longer knew the phone.
    else if (location.hash === '#positions' && typeof renderJournal === 'function') renderJournal(true); }
  function syncRule(id) {
    var step = function () { return new Promise(function (done) { withSub(function (sub, lost) {
      freshR(); var r = ruleById(id); var gone = G[id]; var want = !!r && !r.fired && !r.paused && !r.retire;
      // (Positions shows each position's alert state too, so it is redrawn with the answer. Not under someone typing.)
      var draw = function () { if (location.hash === '#alerts') renderRules(); else if (location.hash === '#positions' && typeof renderJournal === 'function') renderJournal(true); };
      // A removal the logger has not confirmed: said once when it first fails, so "being switched off" is never the
      // last word on an alert that is still armed. It stays on record and is tried again either way.
      var tell = function (t, b) { if (typeof say === 'function') say(t, b); }; // (asked for by name: this part of the page is also run on its own, without the banner)
      var tellLeft = function (x) { if ((x ? x.retire : !!G[id]) && !syncTries[id]) tell('An alert is still on', 'The alert server could not be reached, so an alert you removed is still armed there and may still be pushed. It will be tried again, and each time you open Alerts.'); };
      if (!sub && lost) { // could not look the subscription up: nothing is known, so nothing is dropped
        if (r && !(r.fired && !r.retire)) { r.remote = false; r.sync = 'failed'; saveR(); } tellLeft(r); draw(); retrySync(id); done(); return; }
      if (!sub) { if (r && r.retire) { R = R.filter(function (y) { return y.id !== id; }); saveR(); } else if (r && (r.remote || r.sync)) { r.remote = false; r.sync = null; saveR(); } if (gone) { delete G[id]; saveG(); } draw(); done(); return; }
      var failed = function (e) { if (e && e.status === 403) { subDead(); done(); return; } freshR(); var x = ruleById(id); if (x) { x.remote = false; x.sync = 'failed'; if (e && e.armed) x.syncWhy = 'armed'; else delete x.syncWhy; saveR(); }
        tellLeft(x); if (x && !x.retire && !x.paused && x.pos !== null && x.pos !== undefined && !syncTries[id]) tell('Alert not confirmed', 'The alert server could not be reached, so it is still watching this position\'s alert as it was before your change. It will be tried again.');
        draw(); retrySync(id); done(); };
      if (r && r.fired && !r.retire && !r.oldThere) { done(); return; } // reached here already: the logger's copy is left to fire and push on its own (unless it is an older version of the alert: oldThere)
      if (!want) { // paused or removed here: switched off there, as a recorded change
        // The logger's ANSWER decides whether it is off, not the fact that it answered. "stale, off: false" means the
        // logger holds a newer change to this alert than the one sent and still has it armed: nothing was switched
        // off. Shown as Paused, or dropped from the list, the alert went on being pushed. The tap is the newest thing
        // the person did, so it is sent once more, stamped just after the change the logger named. If that is refused
        // too, the pause stays "not confirmed" and the removal stays on record, and both are tried again.
        // ...unless it is no longer the newest thing. Every tab shares the stored alerts, so before anything is sent
        // again, and before any answer is applied, the alert is read again from storage (freshR) and compared with
        // what this request was sent for:
        //   - it is armed again there (another tab resumed it while this pause was on its way): this request has been
        //     overtaken. It is dropped, nothing is retried, and the alert is left exactly as the newer change put it.
        //     The retry used to go out anyway, stamped just above the newer change, and deleted the Resume the logger
        //     had just confirmed to the other tab.
        //   - it is still off, under a different revision (another tab has made its own change since): that tab's
        //     request speaks for it. This one is dropped.
        //   - it is still off at the revision this request carried: the tap stands, and it is sent once more.
        var sentRev = null;
        var intent = function () { freshR(); var y = ruleById(id); if (y) return y.retire || (y.fired && y.oldThere) ? { state: 'off', rev: y.rev } : y.fired ? { state: 'fired' } : y.paused ? { state: 'off', rev: y.rev } : { state: 'on', rev: y.rev }; return G[id] ? { state: 'off', rev: G[id].rev } : { state: 'none' }; };
        var off = function (rv, again) {
          sentRev = rv;
          return lg('/rules/delete', { endpoint: sub.endpoint, id: id, rev: rv }).catch(function (e) { if (e && e.status === 403) throw e; return lg('/rules', { endpoint: sub.endpoint, id: id, rev: rv, off: true }); }) // the same record by a second route, tried at once
            .then(function (d) {
              var now2 = intent();
              if (now2.state !== 'off' || (now2.rev !== undefined && now2.rev !== null && now2.rev !== rv)) return { superseded: true, state: now2.state }; // overtaken while it was on its way
              if (!d || !d.stale || d.off !== false) return d; // switched off, or already off there
              var theirs = Number(d.rev);
              if (!again && isFinite(theirs) && theirs > 0) { var nr = Math.max(Date.now(), theirs + 1); var y = ruleById(id); if (y) { y.rev = nr; if (saveR() === false) { var e1 = new Error('not kept'); e1.armed = true; throw e1; } } else if (G[id]) { G[id].rev = nr; saveG(); } return off(nr, true); }
              var err = new Error('The alert server still has this alert switched on.'); err.armed = true; throw err;
            });
        };
        off(r ? r.rev || bump(r) : gone ? gone.rev : Date.now(), false)
          .then(function (d) {
            syncTries[id] = 0;
            // An answer is applied only to the alert it was an answer about. Overtaken: nothing here is touched; if the
            // alert is armed and this tab has no confirmation for it, it is sent as it stands now (the same revision
            // again is answered "same" by the logger, so this cannot undo anything).
            if (d && d.superseded) { draw(); done(); var z = ruleById(id); if (z && !z.fired && !z.paused && !z.remote) syncRule(id); else if (z && z.paused && z.sync) syncRule(id); return; }
            var x = ruleById(id);
            if (x && x.retire && x.rev === sentRev) { R = R.filter(function (y) { return y.id !== id; }); saveR(); } // a removal kept on the alert itself (see dropRule): confirmed, so the alert goes now
            else if (x && x.fired && x.oldThere) { delete x.oldThere; x.remote = false; x.sync = null; delete x.syncWhy; saveR(); } // the older version the logger had is off: this alert stays here as reached
            else if (x && x.paused && x.rev === sentRev) { x.remote = false; x.sync = null; delete x.syncWhy; saveR(); }
            if (!x && G[id]) { delete G[id]; saveG(); }
            draw(); done(); }).catch(failed);
        return;
      }
      var rev = r.rev || bump(r);
      lg('/rules', { endpoint: sub.endpoint, id: r.id, rev: rev, ticker: r.ticker, title: ruleText(r), op: r.op, price: r.price, url: '/#m=' + encodeURIComponent(r.event) }).then(function (d) {
        freshR(); var x = ruleById(id); syncTries[id] = 0; // it may have been changed, paused or deleted while this was on its way; the next call in line deals with that
        if (x && (x.rev || rev) === rev && !x.fired && !x.paused) {
          // The same revision, a different alert (two tabs saved different prices in the same millisecond, and the
          // logger kept the other one). What this browser has stored is the last thing the person did, so it is
          // stamped afresh and sent once more. If that is refused as well it is shown as not saved, with the price the
          // logger has, and is not sent again until something changes.
          if (d && d.stale && d.conflict && !d.off && !(conflicts[id] > 0)) { conflicts[id] = 1; bump(x); x.remote = false; x.sync = 'pending'; if (saveR() !== false) { draw(); done(); syncRule(id); return; } }
          if (d && !d.stale) delete conflicts[id];
          if (d && d.stale) { x.remote = false; x.sync = null; if (d.off) { x.paused = true; x.elsewhere = true; } else { x.sync = 'conflict'; if (d.has && isFinite(Number(d.has.price))) x.serverPrice = Number(d.has.price); else delete x.serverPrice; } } // the logger holds a newer change than this copy (or a different alert under the same revision): what it has stands, and is not shown as this one
          else { x.remote = true; x.sync = null; delete x.elsewhere; delete x.syncWhy; delete x.serverPrice; }
          saveR();
        }
        draw(); done();
      }).catch(failed);
    }); }); };
    var p = (syncing[id] || Promise.resolve()).then(step); syncing[id] = p; p.then(function () { if (syncing[id] === p) delete syncing[id]; }); return p;
  }
  function sendRule(r) { return syncRule(r.id); }
  function addRuleRaw(o) {
    freshR();
    var r = { id: 'r' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36), event: o.event, ticker: o.ticker, side: o.side, name: o.name, title: o.title, op: o.op, price: o.price, created: nowS(), fired: null, remote: false, sync: 'pending', rev: Date.now(), pos: o.pos || null }; // pos: the tracked position this alert belongs to, if any
    R.unshift(r); trimR(); if (saveR() === false) { R = R.filter(function (x) { return x !== r; }); return null; } // not kept on this device: no alert, and nothing sent to the logger for one
    sendRule(r); return r;
  }
  function addRule(m, side, op, price, pos) { return addRuleRaw({ event: m.event, ticker: m[side].ticker, side: side, name: last(m[side].name), title: titleOf(m), op: op, price: price, pos: pos || null }); }
  // The alerts a tracked position owns: its target and its stop, and nothing else. Ownership is written on the alert
  // (pos: the position's id) when the position creates it. An alert you set yourself has pos: null and is never a
  // position's to change or delete, even at exactly the same price on the same team.
  function posRules(x) { return R.filter(function (r) { return !r.fired && !r.retire && r.pos !== null && r.pos !== undefined && r.pos === x.id; }); }
  // EVERY alert the position has made that is still on record, the ones that have been reached here included. An
  // alert reached on this screen (the app was open and saw 81c) is marked reached HERE; the logger samples once a
  // minute, may never have seen that price, and still has the alert armed. So when the position is sold, deleted or
  // given a new level, these are switched off there too. Left out, an 80c alert reached on the page went on being
  // watched after the position was sold, and was pushed days later for a position that no longer existed.
  function posAll(x) { return R.filter(function (r) { return !r.retire && r.pos !== null && r.pos !== undefined && r.pos === x.id; }); }
  // Alerts saved before ownership was written down carry no pos at all. Each is settled once: it belongs to a position
  // only if it is on that position's market, at exactly its target or stop, and was created in the same few seconds
  // (which is how a position makes them). Anything else is yours.
  function claimRules(journal) {
    var ch = false;
    R.forEach(function (r) {
      if (r.pos !== undefined) return; var owner = null;
      (journal || []).forEach(function (x) {
        if (owner || x.status !== 'open' || r.event !== x.event || !(r.ticker && x.ticker ? r.ticker === x.ticker : r.side === x.side)) return;
        var level = (r.op === 'bid>=' && x.target !== null && x.target !== undefined && Math.abs(r.price - x.target) < 1e-9) || (r.op === 'bid<=' && x.stop !== null && x.stop !== undefined && Math.abs(r.price - x.stop) < 1e-9);
        if (level && Math.abs((r.created || 0) - (x.t || 0)) <= 10) owner = x.id;
      });
      r.pos = owner; ch = true;
    });
    if (ch) saveR();
  }

  // Removing an alert is two things: it leaves this phone's list, and the logger is told to stop watching it. The
  // second can fail (no signal, the logger is down), so the removal is itself kept on record until the logger confirms
  // it, and it is written down BEFORE the alert leaves the list:
  //   - in the list of removals (G), when the device will keep that; then the alert is taken off the list;
  //   - otherwise ON the alert: it stays in the list, switched off here and marked "being removed" (retire), and is
  //     only taken off once the logger has confirmed. A phone that could store the alerts but not the list of
  //     removals used to drop the alert, lose the removal when the tab closed, and leave it armed on the logger.
  // false: the device kept neither, nothing has changed anywhere, and the caller says so.
  function dropRule(id) {
    freshR(); var r = ruleById(id); if (!r) { if (G[id]) syncRule(id); return true; }
    if (r.retire) { syncRule(id); return true; } // already being removed
    var rev = Math.max(Date.now(), (r.rev || 0) + 1);
    G[id] = { rev: rev, t: nowS() };
    if (saveG() !== false) {
      var before = R; R = R.filter(function (x) { return x.id !== id; });
      if (saveR() === false) { R = before; delete G[id]; saveG(); return false; } // the device did not keep the removal: the alert is still here, and nothing is sent that would switch it off there
      syncRule(id); return true; // removed there too, after anything already on its way for it
    }
    delete G[id];
    var snap = JSON.stringify(r); r.retire = true; r.paused = true; r.remote = false; r.sync = 'pending'; r.rev = rev;
    if (saveR() === false) { var old = JSON.parse(snap); Object.keys(r).forEach(function (k) { delete r[k]; }); Object.keys(old).forEach(function (k) { r[k] = old[k]; }); return false; }
    syncRule(id); return true;
  }
  // Current prices for a set of events, from the same lists the Discover tab uses.
  // by: the latest row for each matchup. seen: when that row was received. A refresh that fails changes neither, so the
  // age of every price is always known, and a price older than QUOTE_MAX is never acted on.
  var Q = { t: 0, by: {}, at: {}, pm: {}, dt: {}, seen: {}, src: {} }; var QUOTE_MAX = Core.QUOTE_MAX_MS;
  var feedOf = function (ev) { return leagueOf(ev) || 't'; };
  var freshQ = function (ev) { var t = Q.seen[ev]; return !!t && Date.now() - t <= QUOTE_MAX; };
  var detailUrl = function (ev) { var l = leagueOf(ev); return l ? '/api/sports?league=' + l + '&event=' + encodeURIComponent(ev) : '/api/match?event=' + encodeURIComponent(ev); };
  // One complete list from a feed: store every row with its receipt time, and drop that feed's matchups that are no
  // longer in it. A market that has left the list has no price; keeping its last row would let an old one pass as current.
  // An answer older than one already taken for the same feed is refused whole (false): answers do not always arrive in
  // the order they were built, and a ten-minute-old 86c was replacing a fresh 26c under a timestamp that still said "now".
  function takeList(feed, list, asOf) {
    var now = Date.now(); var had = {}; var src = Core.stampMs(asOf); var none = asOf === undefined || asOf === null;
    var at = src !== null ? Math.min(now, src) : none ? now : null; // the older of when the server built it and when it arrived
    if (!Q.src) Q.src = {};
    // A list whose time is there but cannot be read cannot be placed in time. It used to be stamped "now". Its rows are
    // kept so the list can be shown, but with no time: nothing reads them as a current price, and they never replace
    // a row whose time is known. The answer is null: taken, age unknown. (A list that carries no time at all is dated
    // by when it arrived, as it always was: this app's own server stamps every list, so that is a list from somewhere
    // that never did.)
    if (at === null) { list.forEach(function (m) { if (!m || !m.event || Q.seen[m.event]) return; Q.by[m.event] = m; Q.seen[m.event] = 0; }); return null; }
    if (Q.src[feed] && at < Q.src[feed]) return false;
    list.forEach(function (m) { if (!m || !m.event) return; had[m.event] = 1; if (Q.seen[m.event] && Q.seen[m.event] > at) return; Q.by[m.event] = m; Q.seen[m.event] = at; }); // a row already held from a newer answer (the matchup's own page) stays
    Object.keys(Q.by).forEach(function (ev) { if (feedOf(ev) === feed && !had[ev]) { delete Q.by[ev]; delete Q.seen[ev]; } });
    Q.at[feed] = now; Q.src[feed] = at; return at;
  }
  // One matchup's own page is a quote too, and usually the newest one. It goes into the same store, under the same
  // rule: never over something newer. Only the two sides and the state are taken; the list row keeps everything else.
  function takeOne(d) {
    if (!d || !d.event || !d.a || !d.b) return; var now = Date.now(); var src = Core.stampMs(d.asOf); if (src === null) return; var at = Math.min(now, src); // a page that does not say when it was read is not a quote
    if (Q.seen[d.event] && Q.seen[d.event] > at) return;
    Q.by[d.event] = Object.assign({}, Q.by[d.event] || { event: d.event }, { a: d.a, b: d.b, state: d.state }); Q.seen[d.event] = at;
  }
  function quotes(events, pmEvents) {
    var need = { t: false, nba: false, nfl: false, ufc: false }; events.forEach(function (e) { need[feedOf(e)] = true; });
    var calls = [];
    if (need.t) calls.push(get('/api/scan').then(function (d) { if (d && Array.isArray(d.matches)) takeList('t', d.matches, d.asOf); }).catch(function () {}));
    ['nba', 'nfl', 'ufc'].forEach(function (l) { if (need[l]) calls.push(get('/api/sports?league=' + l).then(function (d) { if (d && Array.isArray(d.games)) takeList(l, d.games, d.asOf); }).catch(function () {})); });
    // A held position also reads its matchup: the model's live estimate, and the Polymarket quote (which has no list feed here).
    // Both are stored with the market tickers of that answer, so they are read for the right team whichever way round it came.
    (pmEvents || []).forEach(function (ev) { calls.push(get(detailUrl(ev)).then(function (d) { var pm = d.pm || d.polymarket; var ta = d.a && d.a.ticker, tb = d.b && d.b.ticker;
      var got = Date.now(); var built = Core.stampMs(d.asOf); var at = built === null ? 0 : Math.min(got, built); // the older of when the server built it and when it arrived. No readable time: 0, which nothing takes for current
      var own = pm ? Core.stampMs(pm.at) : null; var pat = own !== null ? (at ? Math.min(at, own) : Math.min(got, own)) : at; // Polymarket's own answer can be older still
      // One snapshot per matchup, and it says WHICH Polymarket market it is (cond, the condition id), when it was true
      // (t), when it arrived (got) and whether that market can be traded. Two rules on the way in:
      //  - never backwards: an answer older than the one held for the same market is dropped. A minute-old 86c bid was
      //    replacing a three-second-old 26c one, and a sale was recorded at it.
      //  - a different market is a different snapshot: it replaces the old one whole, and a position bought on the old
      //    market finds no price in it (sellQuote).
      var cond = pm && pm.cond ? String(pm.cond) : null; var held = Q.pm[ev];
      if (!(held && held.cond === cond && held.t > pat)) Q.pm[ev] = { cond: cond, bid: pm && pm.bid ? pm.bid : null, a: ta, b: tb, t: pat, got: got, shut: !!(pm && pm.shut), crossed: !!(pm && pm.crossed), tokens: pm && Array.isArray(pm.tokens) && pm.tokens.length === 2 ? [String(pm.tokens[0]), String(pm.tokens[1])] : null }; // tokens: Polymarket's own id for each outcome, in the same order as bid
      if (!(Q.dt[ev] && Q.dt[ev].t > at)) Q.dt[ev] = { model: d.model && d.model.live && has(d.model.live.a) ? d.model.live.a : null, a: ta, b: tb, t: at }; }).catch(function () {})); });
    return Promise.all(calls).then(function () { Q.t = Date.now(); return Q.by; });
  }
  // While the app is open, check price alerts here too, so the banner shows without waiting for the logger's minute.
  function checkRules() {
    var open = openRules(); if (!open.length || document.hidden) return;
    var asked = open.map(function (r) { return r.id; });
    quotes(open.map(function (r) { return r.event; })).then(function (by) {
      var hit = [];
      // The alerts as they are NOW, not as they were when the prices were asked for: one paused or deleted in the meantime does not fire.
      openRules().filter(function (r) { return asked.indexOf(r.id) >= 0; }).forEach(function (r) { var m = by[r.event]; if (!m || !freshQ(r.event)) return; // no row, or the refresh failed and the row is old: not a price to act on
        // ...and the price has to be from AFTER the alert was made or last changed. An 86c bid seen twenty seconds before
        // a new 80c alert was firing it at once, when the bid by then was 26c.
        if (Q.seen[r.event] < (r.rev || (r.created || 0) * 1000)) return;
        var k = sideNow(r, m); var s = k && m[k]; if (!s) return;
        // Reached here. If the logger never confirmed this alert as it stands (a change to it is still on its way, or
        // failed), what the logger has is an OLDER version of it, at the old level, and that one is now nobody's: it is
        // marked to be switched off there (oldThere), and that is retried like any other owed change. A target moved
        // from 80c to 90c while the logger was unreachable, then reached on the page at 92c, left 80c armed for good.
        if (ruleHit(r, s)) { r.fired = nowS(); if (r.sync === 'failed' || r.sync === 'pending' || r.sync === 'conflict') r.oldThere = true; hit.push(r); } });
      if (!hit.length) return;
      saveR(); // shown even if the device could not store it
      mine += hit.length; badge(); if (al.sound) beep();
      say(ruleText(hit[0]), hit[0].title + (hit.length > 1 ? ', and ' + (hit.length - 1) + ' more' : '') + '. Tap to open.', hit.length > 1 ? '#alerts' : '#m=' + encodeURIComponent(hit[0].event));
      if (location.hash === '#alerts') renderRules();
    });
  }
  // The logger may have fired an alert while the app was closed, and its list may not match this phone's: the phone
  // was signed out and in again (a new push address starts with no alerts), or a request was lost. So the two lists
  // are compared, for the address this phone has now, and every difference goes through syncRule. The phone's list is
  // read from the shared storage first, so this is never done from one tab's old copy. An alert the logger has that
  // this phone has no record of is left alone: only an alert this phone removed (kept in G) is removed there.
  var pulledAt = 0;
  function pullRules() {
    pulledAt = Date.now();
    withSub(function (sub, lost) {
      freshR();
      if (!sub && lost) return; // the subscription could not be looked up: nothing is concluded from that
      if (!sub) { var was = R.filter(function (r) { return r.remote || r.sync; }); if (was.length) { was.forEach(function (r) { r.remote = false; r.sync = null; }); saveR(); if (location.hash === '#alerts') renderRules(); } return; }
      lg('/rules/list', { endpoint: sub.endpoint }).then(function (d) {
        freshR(); pu.dead = false; if (typeof genKeep === 'function') genKeep(sub.endpoint, d && d.gen); if (typeof subKnown === 'function' && !subKnown()) subKnown(true); if (typeof d.research === 'boolean' && d.research !== pu.research) { pu.research = d.research; if (location.hash === '#alerts') renderPush(); } // this phone's research choice, as the logger has it
        if (typeof readInjuries === 'function') readInjuries(sub.endpoint, d);
        var by = {}; (d.rules || []).forEach(function (x) { by[x.id] = x; }); var ch = false; var done2 = [];
        R.forEach(function (r) { var x = by[r.id]; var want = !r.fired && !r.paused && !r.retire;
          // An alert being removed (retire): still armed there, the removal is sent again; not armed there, it has done its job.
          // (Listed at all, armed or not: an alert that has been reached there can still have its push waiting to be
          // sent, and the removal is what cancels it. Only when the logger no longer lists it has the removal done its job.)
          if (r.retire) { if (x) { if (!syncing[r.id]) syncRule(r.id); } else if (!syncing[r.id]) { done2.push(r.id); ch = true; } return; }
          // Paused here, and reached there first. The pause was tapped while the logger could not be told; the logger
          // still had the alert armed and it was reached (and pushed) before the pause arrived. That is a hit of THIS
          // alert: it is shown as reached, with when, and it cannot be resumed. It used to be shown as plain "Paused",
          // the hit forgotten, and Resume armed it again: the same level was pushed a second time a minute later.
          if (x && x.fired > 0 && !r.fired && r.paused && typeof r.wasRev === 'number' && (x.rev || 0) >= r.wasRev && Math.abs(x.price - r.price) < 1e-9 && x.op === r.op && (!x.ticker || x.ticker === r.ticker)) {
            // ...and the pause is still owed to the logger: its copy is switched off (oldThere), which is what cancels a
            // push for that hit that is still waiting to be sent. A pause that reached the logger in time did cancel
            // it; one that arrived late left it to go out, for an alert the person had paused.
            r.fired = x.fired; r.late = true; delete r.paused; delete r.wasRev; r.remote = false; r.sync = null; delete r.syncWhy; r.oldThere = true; ch = true; if (!syncing[r.id]) syncRule(r.id); return; }
          if (x && x.fired && !r.fired && (x.rev || 0) >= (r.rev || 0) && Math.abs(x.price - r.price) < 1e-9 && x.op === r.op) { // (the logger's copy must be at least as new as this one: an alert set again here is not "reached" by the touch before that)
            r.fired = x.fired > 0 ? x.fired : nowS(); r.gone = x.fired < 0; if (x.fired === -2) r.expired = true; else delete r.expired; r.remote = true; r.sync = null; ch = true; return; } // it fired there, as the alert this phone still has (-1: its market closed first; -2: it ran out after four days with the market still open)
          // Reached here already. The logger's copy is left to fire and push on its own only if it IS this alert: the same
          // market, direction and level. One with other terms is an older version (see checkRules), and is switched off.
          // (An older version that has itself been reached there is switched off too: its push may still be waiting to
          // be sent, and the removal is what cancels it. A target raised from 80c to 90c while the logger could not be
          // told, then reached here at 92c, left the logger's 80c hit to be pushed when the push service came back.)
          if (r.fired) { var other = !!x && !(x.ticker === r.ticker && x.op === r.op && Math.abs(x.price - r.price) < 1e-9);
            if (other || (r.late && r.oldThere && x)) { if (!r.oldThere) { r.oldThere = true; ch = true; } if (!syncing[r.id]) syncRule(r.id); } /* (late: a pause that is still owed, see above; owed for as long as the logger lists the alert) */ else if (r.oldThere && !syncing[r.id]) { delete r.oldThere; ch = true; }
            return; }
          if (syncing[r.id]) return; // a change is already on its way
          var same = !!x && !x.fired && x.ticker === r.ticker && x.op === r.op && Math.abs(x.price - r.price) < 1e-9;
          if (want && same) { if (!r.remote || r.sync) { r.remote = true; r.sync = null; ch = true; } return; }
          if (!want && !(x && !x.fired)) { if (r.remote || r.sync) { r.remote = false; r.sync = null; ch = true; } return; } // paused here and not armed there: confirmed
          if (r.remote) { r.remote = false; ch = true; } syncRule(r.id); }); // missing or different there, or armed there and paused here
        // Removed here: removed there for as long as the logger lists it, reached or not. A reached alert whose push is
        // still waiting (the push service was down) was "done" by this rule before, the removal was forgotten, and the
        // push went out later for a position that had been deleted.
        Object.keys(G).forEach(function (id) { if (by[id]) { if (!syncing[id]) syncRule(id); } else { delete G[id]; saveG(); } });
        if (done2.length) R = R.filter(function (r) { return done2.indexOf(r.id) < 0; });
        if (ch) { saveR(); renderRules(); if (location.hash === '#positions') renderJournal(true); }
      }).catch(function (e) { if (e && e.status === 403) subDead(); });
    });
  }
  function renderRules() {
    freshR();
    var box = $('rList'); box.replaceChildren(); var open = R.filter(function (r) { return !r.fired || r.retire; }); var fired = R.filter(function (r) { return r.fired && !r.retire; }).slice(0, 12);
    // Alerts removed here that the logger has not confirmed switching off. They are no longer in the list, so this is
    // the only place that says they may still be pushed.
    var owed = Object.keys(G).length; if (owed) { var ow = el('div', 'flag'); add(ow, icon('alert'), el('span', '', owed === 1 ? 'One alert you removed has not been confirmed off by the alert server yet, so it may still be pushed. Trying again.' : owed + ' alerts you removed have not been confirmed off by the alert server yet, so they may still be pushed. Trying again.')); box.appendChild(ow); }
    if (!R.length) { box.appendChild(el('div', 'empty', 'No price alerts yet. Tap the bell on any match, pick a side and a price, and you are told when it gets there.')); return; }
    var chipOf = function (r) {
      if (r.retire) return r.sync === 'failed' ? 'Removed here, not confirmed' : 'Removing…';
      if (r.fired) return r.gone ? (r.expired ? 'Expired after 4 days' : 'Market closed first') : 'Reached ' + ago(r.fired) + (r.late ? ', before your pause got through' : '');
      if (r.paused) return r.sync === 'failed' ? 'Paused here, not confirmed' : r.sync === 'pending' ? 'Pausing…' : 'Paused';
      return r.remote ? 'On: push to this device' : r.sync === 'pending' ? 'Saving…' : r.sync === 'failed' ? 'Not saved to the alert server' : r.sync === 'conflict' ? (has(r.serverPrice) && Math.abs(r.serverPrice - r.price) > 1e-9 ? 'Not saved: the alert server has ' + cents(r.serverPrice) : 'Changed in another tab') : 'On: only while the app is open';
    };
    var one = function (r) {
      var id = r.id; var c = el('div', 'card'); var top = el('div', 'top'); var a = el('a', 'lnk'); a.href = '#m=' + encodeURIComponent(r.event); a.appendChild(el('b', '', ruleText(r)));
      add(top, a, el('span', 'chip' + (r.fired ? (r.gone ? '' : ' good') : ''), chipOf(r)));
      add(c, top, el('div', 'small', r.title + ' · set ' + ago(r.created)));
      if (r.retire) { if (r.sync === 'failed') { var w0 = el('div', 'flag'); add(w0, icon('alert'), el('span', '', 'The alert server has not confirmed switching this alert off, so it may still be pushed. Trying again.')); c.appendChild(w0); } return c; } // nothing to tap: it is on its way out
      if (!r.fired && r.sync === 'failed') { var w = el('div', 'flag'); add(w, icon('alert'), el('span', '', r.paused && r.syncWhy === 'armed' ? 'The alert server holds a newer change to this alert and still has it switched on, so it may still be pushed. Trying again.' : r.paused ? 'The alert server could not be reached, so this alert may still be pushed. Trying again.' : 'The alert server could not be reached, so this alert is only checked while the app is open. Trying again.')); c.appendChild(w); }
      if (!r.fired && r.paused && r.elsewhere) c.appendChild(el('div', 'small', 'Switched off from another tab or device. Tap Resume to turn it back on.'));
      var seg = el('div', 'seg'); var btn = function (label, fn) { var x = el('button', '', label); x.type = 'button'; x.addEventListener('click', fn); seg.appendChild(x); };
      // Each button acts on the alert as the shared storage has it at the moment of the tap, found again by id.
      if (!r.fired) {
        btn('Edit', function () { freshR(); var now = ruleById(id); if (!now) { renderRules(); return; } alertSheet(Q.by[now.event] || ruleStub(now), now); });
        btn(r.paused ? 'Resume' : 'Pause', function () { var to = !r.paused; if (!changeRule(id, function (x) { x.paused = to; if (to) x.wasRev = x.rev || 0; else delete x.wasRev; delete x.elsewhere; delete x.syncWhy; }) && ruleById(id)) say('Not saved', STORE_FAIL); renderRules(); refreshMarks(); }); // wasRev: the version of the alert the pause is meant to switch off (see pullRules)
      }
      btn('Delete', function () { if (dropRule(id) === false) say('Not saved', STORE_FAIL); renderRules(); refreshMarks(); });
      if (r.fired && (!r.gone || r.expired)) { var again = el('button', '', 'Set again'); again.type = 'button'; again.addEventListener('click', function () { changeRule(id, function (x) { x.fired = null; delete x.gone; delete x.expired; x.created = nowS(); }); renderRules(); }); seg.appendChild(again); } // an alert that ran out with its market still open can be set again; one whose market closed cannot
      c.appendChild(seg); return c;
    };
    open.forEach(function (r) { box.appendChild(one(r)); }); fired.forEach(function (r) { box.appendChild(one(r)); });
    if (open.some(function (r) { return !r.remote && !r.paused; })) box.appendChild(el('div', 'small', 'Alerts marked "only while the app is open" are checked on this device and show as a banner. Turn on phone alerts below and they are also pushed with the app closed.'));
    box.appendChild(el('div', 'small', 'Prices are checked about once a minute, so a price that touches your level for a few seconds can be missed.'));
  }
  // Bottom sheet: side, type, price, create. Opens with a sensible default so it is two taps.
  // A stand-in for a matchup that is no longer in the lists, so its alert can still be edited.
  function ruleStub(r) { var m = { event: r.event, a: { name: r.side === 'a' ? r.name : (r.title.split(' v ')[0] || 'Other side') }, b: { name: r.side === 'b' ? r.name : (r.title.split(' v ')[1] || 'Other side') } }; m[r.side].ticker = r.ticker; return m; }
  function alertSheet(m, edit) {
    // An alert whose own market is on neither side of the game as it is listed now (the listing changed under it) is
    // edited as the alert it is: its market, its name, no current price. Matched by its old "a" or "b" instead, it
    // opened on whichever team now sat in that seat, and Save with nothing changed moved a Denver alert to Kansas City.
    if (edit && edit.ticker && m && ((m.a && m.a.ticker) || (m.b && m.b.ticker)) && !Core.sideOf(m, edit.ticker)) m = ruleStub(edit);
    var pos = J.filter(function (x) { return x.status === 'open' && x.event === m.event; })[0];
    var st = { side: 'a', op: 'bid>=', price: 0.8 };
    var picked = cur.event === m.event && cs.tk ? Core.sideOf(m, cs.tk) : null; // on a matchup page, the team picked there decides, whatever you hold
    // An alert being edited: what it was when this sheet opened (base). Save writes only what was changed in THIS sheet,
    // onto the alert as it is stored at that moment. A sheet opened at 80¢ in one tab, with the alert since moved to 90¢
    // in another, used to write its own 80¢ back with a newer stamp when Save was tapped: the logger re-armed 80¢ and
    // pushed at 81¢. The same field changed in both places is a conflict: nothing is saved, and the sheet shows what is stored.
    var base = null;
    if (edit) { st.side = sideNow(edit, m) || edit.side; st.op = edit.op; st.price = edit.price; base = { side: st.side, op: st.op, price: st.price }; }
    else if (pos && sideNow(pos, m) && (!picked || picked === sideNow(pos, m))) { st.side = sideNow(pos, m); st.price = pos.target || defTarget(pos.price); }
    else {
      var a = has(m.a.bid) ? m.a.bid : 0, b = has(m.b.bid) ? m.b.bid : 0; var lead = picked || (a >= b ? 'a' : 'b'); var hi = lead === 'a' ? a : b;
      if (hi < 0.78) { st.side = lead; st.price = 0.8; }                                   // the usual case: the side in front, at 80¢
      else if (hi < 0.94) { st.side = lead; st.price = Math.min(0.97, Math.round((hi + 0.05) * 100) / 100); } // already past 80¢: a little higher
      else { st.side = lead; st.op = 'ask<='; st.price = Math.max(0.5, Math.round((hi - 0.1) * 100) / 100); }   // nearly over: only a pullback is worth an alert
    }
    var draw = function () {
      var box = sheetShell(edit ? 'Edit price alert' : 'Set a price alert', titleOf(m) + ' · Kalshi');
      var sides = el('div', 'seg'); ['a', 'b'].forEach(function (k) { if (!m[k].ticker) return; var x = el('button', '', last(m[k].name) + (has(m[k].bid) || has(m[k].ask) ? ' · sell ' + cents(m[k].bid) + ', buy ' + cents(m[k].ask) : '')); x.type = 'button'; x.setAttribute('aria-pressed', String(st.side === k)); x.addEventListener('click', function () { st.side = k; draw(); }); sides.appendChild(x); });
      var ops = el('div', 'seg'); [['bid>=', 'Sell price reaches'], ['bid<=', 'Sell price falls to'], ['ask<=', 'Buy price drops to']].forEach(function (o) { var x = el('button', '', o[1]); x.type = 'button'; x.setAttribute('aria-pressed', String(st.op === o[0])); x.addEventListener('click', function () { if (st.op !== o[0]) { st.op = o[0]; var s = m[st.side]; st.price = o[0] === 'ask<=' ? Math.max(0.03, Math.round(((has(s.ask) ? s.ask : 0.5) - 0.05) * 100) / 100) : o[0] === 'bid<=' ? Math.max(0.02, Math.round(((has(s.bid) ? s.bid : 0.5) - 0.15) * 100) / 100) : defTarget(has(s.bid) ? s.bid : 0.5); } draw(); }); ops.appendChild(x); });
      var step = el('div', 'step'); var bump = function (d) { var x = el('button', '', (d > 0 ? '+' : '−') + Math.abs(d)); x.type = 'button'; x.setAttribute('aria-label', (d > 0 ? 'Raise' : 'Lower') + ' by ' + Math.abs(d) + ' cents'); x.addEventListener('click', function () { st.price = Math.min(0.99, Math.max(0.01, Math.round((st.price + d / 100) * 100) / 100)); draw(); }); return x; };
      add(step, bump(-5), bump(-1), el('div', 'v', cents(st.price)), bump(1), bump(5));
      var go = el('button', 'go pri', edit ? 'Save changes' : 'Create alert'); go.type = 'button';
      go.addEventListener('click', function () { var r; if (st.done || sheetKey !== myKey) return;
        if (edit) { freshR(); var stored = ruleById(edit.id); if (!stored || stored.retire) { closeSheet(); say('That alert is gone', 'It was removed in another tab.'); if (location.hash === '#alerts') renderRules(); return; }
          var curS = { side: sideNow(stored, m) || stored.side, op: stored.op, price: stored.price }; var differs = function (f, x, y) { return f === 'price' ? Math.abs(x - y) > 1e-9 : x !== y; };
          var F3 = ['side', 'op', 'price']; var mine = {}; var moved = {}; F3.forEach(function (f) { mine[f] = differs(f, st[f], base[f]); moved[f] = differs(f, curS[f], base[f]); });
          var clash = F3.filter(function (f) { return mine[f] && moved[f] && differs(f, curS[f], st[f]); });
          if (clash.length || (stored.fired && !edit.fired)) { // changed here and there, or reached since this sheet opened
            F3.forEach(function (f) { st[f] = curS[f]; }); base = { side: curS.side, op: curS.op, price: curS.price };
            if (stored.fired && !edit.fired) { closeSheet(); say('That alert was reached', ruleText(stored) + '. Nothing was changed.'); if (location.hash === '#alerts') renderRules(); return; }
            draw(); say('Changed in another tab', 'This alert is now "' + ruleText(stored) + '" there. Nothing was saved. The sheet shows what is stored: change it again if you still want to, then save.'); return; }
          F3.forEach(function (f) { if (!mine[f]) st[f] = curS[f]; }); // what this sheet did not touch stays as it is stored
          if (!mine.side && !mine.op && !mine.price && (moved.side || moved.op || moved.price)) { st.done = true; closeSheet(); say('Alert left as it is', 'It was changed in another tab to "' + ruleText(stored) + '", and nothing was changed here.'); if (location.hash === '#alerts') renderRules(); return; }
          r = changeRule(edit.id, function (x) { x.side = st.side; x.ticker = m[st.side].ticker || x.ticker; x.name = last(m[st.side].name); x.op = st.op; x.price = st.price; x.created = nowS();
            // An alert that belonged to a tracked position (its target or stop) and is now on the other team, or whose
            // position is closed or gone, stops belonging to it. Left attached, closing the Denver position would delete
            // what had become a Kansas City alert.
            if (x.pos !== null && x.pos !== undefined && (freshJ(), !jBad)) { var own = jById(x.pos); if (!own || own.status !== 'open' || (own.ticker && x.ticker && own.ticker !== x.ticker)) x.pos = null; } }); } // a paused alert stays paused: syncRule only switches it off
        else r = addRule(m, st.side, st.op, st.price);
        if (!r) { say('Not saved', STORE_FAIL); return; }
        st.done = true; closeSheet(); say(edit ? 'Alert updated' : 'Alert set', ruleText(r) + '.'); refreshMarks(); if (location.hash === '#alerts') renderRules(); });
      var s = m[st.side]; var away = st.op === 'bid>=' ? (has(s.bid) ? st.price - s.bid : null) : st.op === 'bid<=' ? (has(s.bid) ? s.bid - st.price : null) : (has(s.ask) ? s.ask - st.price : null);
      add(box, sides, ops, step, el('div', 'small', (has(away) ? (away > 0 ? Math.round(away * 100) + '¢ away right now. ' : 'Already there, so this fires on the next check. ') : '') + (pu.on ? 'Pushed to this device even with the app closed. Kalshi prices are checked about once a minute.' : 'Phone alerts are off, so this is only checked while the app is open and shows as a banner. Turn them on in Alerts to get a push.')), go);
      var ex = openRules(m.event).filter(function (r) { return !edit || r.id !== edit.id; }); if (ex.length) { var rows = el('div', 'rows'); ex.forEach(function (r) { var row = el('div'); var rm = el('button', 'go', 'Remove'); rm.type = 'button'; rm.addEventListener('click', function () { dropRule(r.id); refreshMarks(); draw(); }); add(row, el('span', 'l', ruleText(r)), rm); rows.appendChild(row); }); add(box, el('div', 'sub', 'Already set'), rows); }
    };
    draw(); openSheetNow(); var myKey = sheetKey;
  }
  // Bottom sheet: record a trade in two taps.
  var VENUES = { kalshi: 'Kalshi', polymarket: 'Polymarket' };
  var venueOf = function (x) { return x.venue === 'polymarket' ? 'polymarket' : 'kalshi'; };
  // A missing legacy field meant the standard schedule. New responses explicitly send null when unknown.
  function feesMissing(d) { return d.feeMult !== undefined && !(typeof d.feeMult === 'number' && isFinite(d.feeMult) && d.feeMult > 0); }
  var missingFees = 'Kalshi fee schedule unavailable. Only completed fills entered by hand can be saved. Fee and total cost will be unknown.';
  var feeAt = function (venue, p, n, mult) { return venue === 'kalshi' ? takerFee(p, n, mult) : 0; }; // Polymarket fees are not modelled here. mult: the Kalshi series' own fee multiplier, kept on the position (fm)
  // What selling a held position would bring, judged one way wherever it is shown (the matchup page and the Positions
  // tab used to disagree: one quoted $24.65 for a hundred contracts on a bid of unknown size, the other withheld it).
  // sq: { bid, size, at, why }, at being when that quote was true, not when the page that carried it was built.
  // fresh: the quote is current. depth: 'whole' (the bid covers the position), 'part', 'unknown' (Kalshi gave no size),
  // 'none' (the venue never gives one). firm: fresh and not known to fall short. sure: fresh and known to cover it all.
  function saleOf(x, sq) {
    var v = venueOf(x); var bid = sq.bid; var ageMs = sq.at ? Date.now() - sq.at : null; var fresh = has(bid) && ageMs !== null && ageMs <= Core.QUOTE_MAX_MS;
    var depth = v !== 'kalshi' ? 'none' : !has(sq.size) ? 'unknown' : sq.size >= x.qty ? 'whole' : 'part';
    var can = depth === 'part' ? Math.max(0, Math.floor(sq.size)) : x.qty; var fee = has(bid) ? feeAt(v, bid, can, x.fm) : null;
    return { v: v, bid: bid, ageMs: ageMs, fresh: fresh, depth: depth, can: can, left: x.qty - can, fee: fee, net: has(bid) ? can * bid - fee : null, firm: fresh && (depth === 'whole' || depth === 'none'), sure: fresh && depth === 'whole', why: sq.why || null };
  }
  var agoMs = function (ms) { var sec = Math.round(ms / 1000); return sec < 120 ? sec + ' seconds' : Math.round(sec / 60) + ' minutes'; };
  function tradeSheet(d) {
    var pmOf = function () { return d.pm || d.polymarket || null; }; var pmOk = !!(pmOf() && pmOf().slug && pmOf().price); // only offer a venue that lists this exact matchup
    var picked = cs.tk ? Core.sideOf(d, cs.tk) : null; var side0 = picked || (d.read && d.read.side ? d.read.side : cs.side || 'a');
    // The sheet holds a MARKET (its ticker), never "the first team on the screen". The page goes on refreshing behind an
    // open sheet and the two teams can swap places, so the side is worked out again from the ticker every time it is
    // needed. Held as 'a' or 'b', a sheet opened on Denver saved Kansas City after a refresh with both asks at 51c.
    // typed: which boxes hold something the person typed. Each box is judged on its own: a typed target does not make
    // the entry price "theirs", and a price nobody typed is always the app's suggestion from the latest quote.
    // fill: how the order filled. 'take' crossed to the ask and paid the taker fee. 'rest' was a resting order that
    // somebody sold into: it fills at the price it rested at, and pays the maker fee where the market charges one and
    // nothing where it does not. The sheet starts in the mode the calculator is in, so a position planned as a resting
    // order is not recorded at the ask with a taker fee on top.
    var st = { venue: 'kalshi', tk: d[side0].ticker || null, side: side0, price: null, qty: null, target: null, stop: null, alert: true, typed: {}, why: null, note: null, done: false, fill: cs.mode === 'rest' ? 'rest' : 'take' };
    var sideK = function () { return st.tk ? Core.sideOf(d, st.tk) : st.side; }; // null: that market is not one of the two listed here now
    // The two outcome buttons are MARKETS too. Each is made for one ticker and keeps it for as long as the sheet is
    // open: its label, its price and what a tap on it picks are all worked out from that ticker against the matchup
    // as the page has it at that moment. They also keep their places, so a refresh never moves a team under a thumb.
    // (They used to be made for "the first row" and "the second row". With a box in focus the sheet is updated in
    // place, not rebuilt, so after a refresh that listed the teams the other way round the button that read "Kansas
    // City to win · 74¢" still picked the first row, which was Denver by then: Denver at 27¢ was saved, with a
    // Denver alert.)
    st.order = d.a.ticker && d.b.ticker ? [d.a.ticker, d.b.ticker] : null; st.names = {};
    // WHICH market the sheet is for is fixed when the person picks it (opening the sheet, choosing a venue, choosing an
    // outcome), and never taken again from whatever the page shows later: the venue, the matchup, and on Kalshi the
    // market ticker; on Polymarket the market's own id (its condition) and the outcome's token. The page refreshes
    // behind an open sheet, and Polymarket can replace the market for a matchup with another one at the same price:
    // Save then recorded the replacement's id for a position opened on the original, with nothing on the sheet to say so.
    var tokenOf = function (k) { var pm = pmOf(); var n = k === 'a' ? 0 : 1; return pm && pm.tokens && has(pm.tokens[n]) ? String(pm.tokens[n]) : null; };
    var pinNow = function () { var pm = pmOf(); var k = sideK(); st.pin = { venue: st.venue, event: d.event, tk: st.tk, cond: st.venue === 'polymarket' && pm ? pm.cond || null : null, token: st.venue === 'polymarket' && k ? tokenOf(k) : null }; st.keep = false; };
    // Is what the page lists now still the market that was picked? (Kalshi: by ticker, which sideK already checks.)
    var samePick = function () { if (!st.pin || st.pin.event !== d.event || st.pin.venue !== st.venue) return false; if (st.venue !== 'polymarket') return true; var pm = pmOf(); var k = sideK(); if (!pm || (pm.cond || null) !== st.pin.cond) return false; var tk = k ? tokenOf(k) : null; return !(st.pin.token && tk && st.pin.token !== tk); };
    var px = function (p) { return Core.onCent(p) ? cents(p) : c1(p); };
    // What buying one side costs right now, if there is an offer that could be taken: current, inside 0 to 100c, with
    // something offered at it, not under the bid, and on the whole-cent grid this journal keeps. Otherwise why not.
    var entryOf = function (k) {
      if (staleD(d)) return { ok: false, why: oldD(d) };
      if (st.venue === 'kalshi') { var e = Core.entry({ bid: d[k].bid, ask: d[k].ask, askSize: d[k].askSize });
        return e.ok ? { ok: true, ask: e.ask, size: e.size, at: Math.min(Date.now(), Core.stampMs(d.asOf)) } : { ok: false, why: e.why === 'crossed' ? 'the quote is crossed (bid above ask)' : e.why === 'empty' ? 'nothing is offered at the ask right now' : e.why === 'grid' ? 'Kalshi is quoting ' + c1(e.ask) + ' for this market, a fraction of a cent, and this journal keeps whole cents' : 'there is no ask right now' }; }
      var pm = pmOf(); if (!pm) return { ok: false, why: 'Polymarket does not list this matchup right now' };
      if (pm.shut) return { ok: false, why: 'Polymarket has closed this market to trading' };
      if (pm.crossed) return { ok: false, why: 'the Polymarket book is crossed (bid above ask)' };
      var pat = Core.stampMs(pm.at) !== null ? Math.min(Core.stampMs(pm.at), Core.stampMs(d.asOf)) : Core.stampMs(d.asOf); // Polymarket's own answer can be older than the page that carries it
      if (Date.now() - pat > QUOTE_MAX) return { ok: false, why: 'the Polymarket price is ' + agoMs(Date.now() - pat) + ' old' };
      // The price to BUY this outcome: its own best ask, or (the same book seen from the other side) one minus the
      // other outcome's bid. Never the last traded price, which nobody is offering.
      var n = k === 'a' ? 0 : 1; var ask = pm.ask && has(pm.ask[n]) ? pm.ask[n] : pm.bid && has(pm.bid[1 - n]) ? Math.round((1 - pm.bid[1 - n]) * 1000) / 1000 : null;
      if (!has(ask) || !(ask > 0 && ask < 1)) return { ok: false, why: 'Polymarket has no price to buy this side at right now' };
      if (!Core.onCent(ask)) return { ok: false, why: 'Polymarket is quoting ' + c1(ask) + ', a fraction of a cent, and this journal keeps whole cents' };
      return { ok: true, ask: ask, size: null, at: Math.min(Date.now(), pat) };
    };
    var resting = function () { return st.venue === 'kalshi' && st.fill === 'rest'; };
    var feeFor = function (p, n) { return resting() ? (d.makerFee ? makerFee(p, n, d.feeMult) : 0) : feeAt(st.venue, p, n, d.feeMult); };
    // The app's suggestion for every box nobody has typed in, from the matchup as it is now.
    var fill = function () {
      var k = sideK(); st.note = null; st.q = null;
      if (st.venue === 'kalshi' && feesMissing(d)) {
        st.why = null; st.note = missingFees;
        if (!st.typed.price) st.price = null;
        if (!st.typed.qty) st.qty = null;
        if (!st.typed.target) st.target = null;
        return;
      }
      if (!k) { st.why = 'the market this sheet was opened on is no longer one of the two listed here'; if (!st.typed.price) st.price = null; if (!st.typed.qty) st.qty = null; if (!st.typed.target) st.target = null; return; }
      // The market that was picked is not the one listed now: nothing is suggested from the one that replaced it.
      if (st.pin && !samePick()) { st.side = k; st.why = pmOf() ? 'Polymarket now lists a different market for this matchup than the one you picked' : 'Polymarket does not list this matchup right now'; if (!st.typed.price) st.price = null; if (!st.typed.qty) st.qty = null; if (!st.typed.target) st.target = null; return; }
      st.side = k; var e = entryOf(k); st.why = e.ok ? null : e.why; st.q = e.ok ? e : null;
      // A resting order has no quote to be filled in from: its price is where it would rest (a cent above the bid, short
      // of the ask), a suggestion for the box, and the record is "entered by hand" whatever is typed over it.
      // ...and only from a book that makes sense. A bid above the ask is not a book anybody rests an order in: from an
      // 80c bid over a 27c ask the sheet suggested 62 contracts at 80c. A fill can still be typed in by hand.
      if (resting()) { var crossedK = has(d[k].bid) && has(d[k].ask) && d[k].bid > d[k].ask + 1e-9; var rp = staleD(d) || crossedK ? null : restPrice(d[k]); st.q = null; st.why = has(rp) && Core.onCent(rp) ? null : staleD(d) ? oldD(d) : crossedK ? 'the quote is crossed (bid above ask)' : 'there is no bid to rest an order above'; e = { ok: false }; if (!st.typed.price) st.price = has(rp) && Core.onCent(rp) && rp > 0 && rp < 1 ? rp : null; }
      else if (!st.typed.price) st.price = e.ok ? e.ask : null;
      if (!st.typed.qty) {
        st.qty = null;
        if (has(st.price) && st.price > 0 && st.price < 1) {
          if (!(cs.stake > 0)) st.note = 'Your budget in the calculator is $0, so no size is suggested. Type how many contracts.'; // it used to become $100 without saying so
          else { var n = Core.contractsFor(cs.stake, st.price, st.venue === 'kalshi' ? feeFor : null);
            if (n < 1) st.note = 'Your ' + money(cs.stake) + ' budget does not cover one contract with its fee. Type how many contracts.';
            else if (!st.typed.price && e.ok && has(e.size) && n > Math.floor(e.size)) { st.qty = Math.floor(e.size); st.note = 'Only ' + Math.floor(e.size) + ' ' + (Math.floor(e.size) === 1 ? 'contract is' : 'contracts are') + ' offered at ' + cents(st.price) + ' right now, so the suggested size stops there. Your ' + money(cs.stake) + ' budget would cover ' + n + '; the other ' + (n - Math.floor(e.size)) + ' would fill at a higher price, not shown here.'; }
            else { st.qty = n; if (resting()) st.note = 'A resting order fills only if somebody sells to you. Record it here once it has, at the price it filled at.' + (d.makerFee ? ' This market charges the smaller resting-order fee, which is counted below.' : ' No fee is counted for a resting order on this market.'); else if (!st.typed.price && st.venue === 'kalshi' && e.ok && !has(e.size)) st.note = 'Kalshi has not said how many contracts are offered at ' + cents(st.price) + ', so ' + n + ' at that price is an estimate.'; else if (st.venue !== 'kalshi' && !st.typed.price) st.note = 'Polymarket does not say how many are offered at ' + cents(st.price) + ', so the size is an estimate.'; }
          }
        }
      }
      if (!st.typed.target) st.target = has(st.price) && st.price > 0 && st.price < 0.99 ? defTarget(st.price) : null;
    }; pinNow(); fill();
    // The price, size, fee and total of the record as the boxes stand, or null when they do not make one.
    var recordOf = function () {
      if (!has(st.price) || !has(st.qty) || !(st.price >= 0.01 && st.price <= 0.99) || !(st.qty >= 1) || Math.floor(st.qty) !== st.qty) return null;
      if (st.venue === 'kalshi' && feesMissing(d)) return st.typed.price && st.typed.qty ?
        { price: st.price, qty: st.qty, fee: null, cost: null } : null;
      var fee = feeFor(st.price, st.qty); return { price: st.price, qty: st.qty, fee: fee, cost: st.qty * st.price + fee };
    };
    // ONE preview of what Save will store: the market, how it filled and on what fee terms, the price, the size, the
    // fee and the total. st.ack is the preview the person last had in front of them through something THEY did
    // (opening the sheet, a choice, a keystroke, a Save that was held back). A refresh behind the sheet repaints the
    // numbers but does not move st.ack, and Save stores nothing unless the preview it would store is that one. So a
    // total can never be saved that was not on the screen when the person last acted. (With 100 contracts typed, a fee
    // that doubled behind the sheet left "$28.38 in all" on the screen and stored $29.76.)
    var previewOf = function () { var rec = recordOf(); if (!rec) return null; return { venue: st.venue, tk: st.tk, cond: st.pin ? st.pin.cond : null, fill: st.venue === 'kalshi' ? st.fill : null, terms: rec.fee === null ? 'unknown' : st.venue !== 'kalshi' ? 'none' : resting() ? (d.makerFee ? 'maker' : 'free') : 'taker', price: rec.price, qty: rec.qty, fee: rec.fee, cost: rec.cost, target: has(st.target) ? st.target : null, stop: has(st.stop) ? st.stop : null }; };
    var samePreview = function (a, b) { if (!a || !b) return !a && !b; var near = function (x, y) { return Math.abs(x - y) < 1e-9; }; var lvl = function (x, y) { return has(x) === has(y) && (!has(x) || near(x, y)); }; return a.venue === b.venue && a.tk === b.tk && a.cond === b.cond && a.fill === b.fill && a.terms === b.terms && a.qty === b.qty && near(a.price, b.price) && lvl(a.fee, b.fee) && lvl(a.cost, b.cost) && lvl(a.target, b.target) && lvl(a.stop, b.stop); }; // (which row of the screen the team is on is not part of it: the market is)
    var repaint = function () {};
    var draw = function (keep) {
      var box = sheetShell('Track a position', titleOf(d)); var k = sideK();
      var pickRow = function (label, opts, cur, set) { var w = el('div'); w.appendChild(el('div', 'flabel', label)); var g = el('div', 'seg'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label); opts.forEach(function (o) { var x = el('button', '', o[1]); x.type = 'button'; x.setAttribute('aria-pressed', String(cur === o[0])); x.addEventListener('click', function () { set(o[0]); st.typed = {}; st.stop = null; pinNow(); fill(); draw(); }); g.appendChild(x); }); w.appendChild(g); return w; }; // a new venue or team is a new suggestion: nothing typed carries over, and the market is pinned afresh
      if (pmOk) box.appendChild(pickRow('Venue', [['kalshi', 'Kalshi'], ['polymarket', 'Polymarket']], st.venue, function (v) { st.venue = v; }));
      if (st.venue === 'kalshi') box.appendChild(pickRow('How it filled', [['take', 'Took the ask'], ['rest', 'Resting order filled']], st.fill, function (v) { st.fill = v; }));
      var outs = []; var outRow = el('div'); outRow.appendChild(el('div', 'flabel', 'Outcome')); var og = el('div', 'seg'); og.setAttribute('role', 'group'); og.setAttribute('aria-label', 'Outcome');
      var listed = d.a.ticker && d.b.ticker ? [d.a.ticker, d.b.ticker] : null;
      (st.order && listed ? st.order.concat(listed.filter(function (t) { return st.order.indexOf(t) < 0; })).map(function (t) { return { tk: t }; }) : [{ slot: 'a' }, { slot: 'b' }]).forEach(function (o) {
        var b = el('button', '', ''); b.type = 'button'; o.btn = b; o.where = function () { return o.tk ? Core.sideOf(d, o.tk) : o.slot; };
        b.addEventListener('click', function () {
          var q = o.where(); // which row that market is on NOW
          if (!q) { say('That market has gone', (st.names[o.tk] || 'That team') + ' is not listed on this matchup now, so it cannot be picked. Nothing was changed.'); return; }
          st.side = q; st.tk = d[q].ticker || null; st.typed = {}; st.stop = null; pinNow(); fill(); draw(); }); // a new team is a new suggestion: nothing typed carries over, and the market is pinned afresh
        og.appendChild(b); outs.push(o); });
      var paintOuts = function () { var kNow = sideK(); outs.forEach(function (o) { var q = o.where(); if (q && o.tk) st.names[o.tk] = last(d[q].name); var e = q ? entryOf(q) : null;
        o.btn.textContent = (q ? last(d[q].name) : st.names[o.tk] || 'Not listed') + ' to win' + (!q ? ' · not listed now' : e.ok ? ' · ' + cents(e.ask) : '');
        o.btn.setAttribute('aria-pressed', String(!!q && q === kNow)); if (q) o.btn.removeAttribute('aria-disabled'); else o.btn.setAttribute('aria-disabled', 'true'); }); };
      paintOuts(); outRow.appendChild(og); box.appendChild(outRow);
      // The two notes above the boxes are rewritten with the total on every keystroke (paintSum), so a note about the
      // suggested price ("only 2 are offered at 27c") does not stay on the sheet beside a price somebody has typed over it.
      var whyLine = el('div', 'small'); var noteLine = el('div', 'small'); add(box, whyLine, noteLine);
      var paintNotes = function () { var w = st.why && !st.typed.price ? 'No price is filled in because ' + st.why + '. Enter the price you paid and how many contracts.' : ''; whyLine.textContent = w; whyLine.hidden = !w; noteLine.textContent = st.note || ''; noteLine.hidden = !st.note; };
      var boxes = {}; var paintMoved = function () {};
      // What the record will say, before it is saved: contracts, fee and total, from the numbers in the boxes NOW. It
      // is worked out by the same function Save uses (recordOf) and rewritten on every keystroke, so the total on the
      // screen is the total that is stored. It was drawn once: with 23 typed over 27 it still read "2 at 27c is $0.57"
      // while Save stored 206 contracts for $49.94.
      var sumLine = el('div', 'small'); sumLine.setAttribute('aria-live', 'polite');
      var paintSum = function () { paintNotes(); var rec = recordOf(); sumLine.textContent = rec ? rec.qty + ' at ' + cents(rec.price) + ' is ' + money(rec.qty * rec.price) + (rec.fee === null ? ' before fees. Fee unknown. Excluded from performance.' : st.venue === 'kalshi' ? (rec.fee > 0 ? ' plus a ' + money(rec.fee) + (resting() ? ' resting-order' : '') + ' fee: ' : ', no fee: ') + money(rec.cost) + ' in all.' : '. Polymarket fees are not included.') : 'Enter a price and a number of contracts to see the total.'; };
      var num = function (key, label, val, set, min, max, opt) { var f = el('label', 'field', label); var i = el('input'); i.type = 'number'; i.inputMode = 'numeric'; i.min = String(min); i.max = String(max); i.value = has(val) ? String(val) : ''; if (opt) i.placeholder = 'None'; boxes[key] = i;
        i.addEventListener('input', function () { st.typed[key] = true; var v = parseFloat(i.value); if (opt && i.value === '') set(null); else if (isFinite(v) && v >= min && v <= max) set(v); else set(undefined); // undefined: the box holds something that is not a usable number
          // A typed price changes what the untyped boxes should suggest. They are updated in place, not redrawn, so the box being typed in keeps its focus.
          if (key === 'price') { fill(); if (!st.typed.qty) boxes.qty.value = has(st.qty) ? String(st.qty) : ''; if (!st.typed.target) boxes.target.value = has(st.target) ? String(Math.round(st.target * 100)) : ''; }
          // Typing acknowledges what was typed. It does not acknowledge a change that arrived behind the sheet
          // (st.pend): that stays owed until a Save has shown it. With a fee change waiting, typing a new target
          // used to count as having seen the new total, and the next tap stored $29.76 where $28.38 had been shown.
          paintSum(); st.ack = previewOf(); st.keep = false; if (st.pend) st.touched = true; paintMoved(); });
        f.appendChild(i); return f; };
      var grid = el('div', 'fgrid');
      add(grid, num('price', 'Entry price, ¢', has(st.price) ? Math.round(st.price * 100) : null, function (v) { st.price = v === undefined ? undefined : Math.round(v) === v ? v / 100 : undefined; }, 1, 99), num('qty', 'Contracts', st.qty, function (v) { st.qty = v === undefined ? undefined : Math.round(v) === v ? v : undefined; }, 1, 1000000), // contracts are whole: 1.9 is not a quantity (it used to be saved as 1)
        num('target', 'Target, ¢ (optional)', has(st.target) ? Math.round(st.target * 100) : null, function (v) { st.target = v === undefined ? undefined : !has(v) ? null : Math.round(v) === v ? v / 100 : undefined; }, 2, 99, true), num('stop', 'Stop, ¢ (optional)', has(st.stop) ? Math.round(st.stop * 100) : null, function (v) { st.stop = v === undefined ? undefined : !has(v) ? null : Math.round(v) === v ? v / 100 : undefined; }, 1, 98, true));
      box.appendChild(grid);
      box.appendChild(sumLine); paintSum();
      // Says so on the sheet when the page has moved under it since the person last acted (see st.ack).
      var movedLine = el('div', 'flag'); var movedText = el('span', '', ''); movedLine.setAttribute('aria-live', 'polite'); movedLine.hidden = true; add(movedLine, icon('alert'), movedText); box.appendChild(movedLine);
      paintMoved = function () { var differs = !!st.pend || !samePreview(st.ack, previewOf()) || (st.pin && !samePick()); movedLine.hidden = !differs; movedText.textContent = !differs ? '' : st.pin && !samePick() ? (pmOf() ? 'Polymarket now lists a different market for this matchup than the one you picked. Pick the outcome again to use it.' : 'Polymarket no longer lists this matchup. A fill you type in can still be recorded against the market you picked.') : 'The price, fee or size changed while this was open. Save will show the new total first.'; };
      repaint = function () { paintMoved(); paintOuts(); // the outcome buttons too: their prices, and which one is picked
        ['price', 'qty', 'target'].forEach(function (key) { if (st.typed[key] || !boxes[key]) return; var v = key === 'qty' ? st.qty : key === 'price' ? st.price : st.target; boxes[key].value = !has(v) ? '' : key === 'qty' ? String(v) : String(Math.round(v * 100)); });
        paintSum(); };
      if (st.venue === 'kalshi') { var al2 = el('div', 'seg'); var tg = el('button', '', 'Alert me at the target and the stop'); tg.type = 'button'; tg.setAttribute('aria-pressed', String(st.alert)); tg.addEventListener('click', function () { st.alert = !st.alert; tg.setAttribute('aria-pressed', String(st.alert)); }); al2.appendChild(tg); box.appendChild(al2); }
      var go = el('button', 'go pri', 'Save position'); go.type = 'button';
      go.addEventListener('click', function () {
        if (st.done || sheetKey !== myKey) return; // a second tap on a sheet that has already saved, or a tap on one that has been closed
        // A sheet can stay open while the market moves. Whatever was not typed is a suggestion, and it is worked out
        // again from the matchup as the page has it NOW, for the same market. If any of it has changed, the sheet is
        // redrawn with the new numbers and nothing is saved until Save is tapped again. (It saved 176 contracts at 27c,
        // with an 80c alert, after the ask had fallen to 10c.) Numbers someone typed are theirs and are left alone.
        if (cur.d && cur.d.event === d.event) d = cur.d;
        // "What it was" is what the person last had in front of them (st.ack), not what the boxes hold at the tap: the
        // sheet now follows the page, so by the time of the tap the boxes may already show the new numbers.
        // ...and when a change behind the sheet is still owed (pend), it is what they had in front of them BEFORE that
        // change (st.base). Every way out of this tap that redraws the sheet settles it (draw clears st.pend).
        var pend = !!st.pend; var ref = pend && st.base ? st.base : st.ack;
        var was = ref ? { price: ref.price, qty: ref.qty, target: ref.target, k: sideK() ? st.tk : null } : { price: st.price, qty: st.qty, target: st.target, k: sideK() ? st.tk : null }; fill();
        if (!sideK()) { draw(); say('That market has gone', 'The team this sheet was opened on is not listed on this matchup now, so nothing was saved.'); return; }
        // The market that was picked, checked again at the tap. If Polymarket lists another one now, nothing is saved
        // against it without a new pick. A fill typed in by hand is a record of something that already happened, on
        // the market that was picked: it can still be saved there, and only there, after one more tap that says so.
        if (st.venue === 'kalshi' && feesMissing(d) && !(st.typed.price && st.typed.qty)) { draw(); say('Nothing saved', missingFees); return; }
        var swapped = st.pin && !samePick(); var byHand = !!(st.typed.price && st.typed.qty);
        if (swapped && !(byHand && st.keep)) {
          draw(); st.keep = byHand;
          var gonePm = st.venue === 'polymarket' && !pmOf();
          say('That market has changed', byHand ? (gonePm ? 'Polymarket no longer lists this matchup.' : 'Polymarket now lists a different market for this matchup.') + ' Tap Save again to record your fill against the market you picked' + (gonePm ? '.' : ', or pick the outcome again to use the one listed now.') : (gonePm ? 'Polymarket no longer lists this matchup' : 'Polymarket now lists a different market for this matchup than the one you picked') + ', so nothing was saved.' + (gonePm ? '' : ' Pick the outcome again.')); return; }
        var moved = function (a, b) { return has(a) !== has(b) || (has(a) && Math.abs(a - b) > 1e-9); };
        if ((!st.typed.price && moved(was.price, st.price)) || (!st.typed.qty && moved(was.qty, st.qty)) || (!st.typed.target && moved(was.target, st.target))) {
          draw(); say(!has(st.price) ? 'That price has gone' : moved(was.price, st.price) ? 'The price has moved' : 'The numbers have changed', !has(st.price) ? 'Enter the price you paid and how many contracts.' : moved(was.price, st.price) ? 'It was ' + cents(was.price) + ' when this opened and is ' + cents(st.price) + ' now. Check the numbers and tap Save again.' : 'The suggested size or target changed with the market. Check the numbers and tap Save again.'); return; }
        var rec = recordOf();
        // ...and the whole preview, against the one the person last had in front of them (st.ack). Anything else that
        // changed behind the sheet lands here: the fee, the fee terms, a size that no longer fits. It is shown, and
        // saved only on the next tap.
        var pv = previewOf();
        if (rec && st.target !== undefined && st.stop !== undefined && (pend || !samePreview(st.ack, pv))) { var old = pend ? ref : st.ack; draw();
          if (!old) say('Check the numbers', 'The sheet has filled in numbers since you last looked. Check them and tap Save again.');
          // (they have changed the price or the size themselves since: "it was $28.38" would compare two different orders)
          else if (pend && (old.qty !== pv.qty || Math.abs(old.price - pv.price) > 1e-9)) say('Check the total', 'The fee or the quote changed behind this sheet while it was open. With the numbers in the boxes now it is ' + money(pv.cost) + ' in all' + (pv.fee > 0 ? ', of which ' + money(pv.fee) + ' is the fee' : '') + '. Check it and tap Save again.');
          else if (Math.abs(old.cost - pv.cost) > 1e-9) say('The total has changed', 'It was ' + money(old.cost) + ' in all when you last looked and is ' + money(pv.cost) + ' now' + (Math.abs(old.fee - pv.fee) > 1e-9 ? ' (the fee is ' + money(pv.fee) + ', not ' + money(old.fee) + ')' : '') + '. Check it and tap Save again.');
          else say('The numbers have changed', 'Something on the sheet changed with the market since you last looked. Check it and tap Save again.'); return; }
        if (!rec || st.target === undefined || st.stop === undefined) { say('Check the numbers', 'Entry price is a whole number of cents from 1 to 99, and contracts is a whole number of 1 or more. Target and stop are whole cents too, and can be left empty.'); return; }
        if (has(st.target) && st.target <= st.price) { say('Check the target', 'The target has to be above the entry price.'); return; }
        if (has(st.stop) && st.stop >= st.price) { say('Check the stop', 'The stop has to be below the entry price.'); return; }
        // A quantity prefilled from a quote never goes past what that quote offered. (Half a contract offered used to prefill one.)
        if (!st.typed.price && !st.typed.qty && st.q && has(st.q.size) && rec.qty > Math.floor(st.q.size)) { fill(); draw(); say('Check the size', 'Only ' + Math.floor(st.q ? st.q.size : 0) + ' are offered at that price now.'); return; }
        var k2 = sideK(); var typed = !!(st.typed.price || st.typed.qty) || resting(); var pm2 = pmOf(); var fee = rec.fee;
        var x = { id: Date.now(), t: nowS(), venue: st.venue, source: typed ? 'manual' : 'quote', quoteAt: typed || !st.q ? null : Math.floor(st.q.at / 1000), offered: typed || !st.q || !has(st.q.size) ? null : st.q.size, event: d.event, ticker: st.tk || d[k2].ticker, title: titleOf(d), side: k2, name: d[k2].name, price: rec.price, qty: rec.qty, fee: fee, feeUnknown: fee === null || undefined, cost: rec.cost, filled: st.venue === 'kalshi' ? st.fill : undefined, fm: st.venue === 'kalshi' && has(d.feeMult) && d.feeMult !== 1 ? d.feeMult : undefined,
          // the market that was PICKED (st.pin), never the one the page happens to list at the tap
          cond: st.venue === 'polymarket' ? (st.pin ? st.pin.cond : pm2 ? pm2.cond || null : null) : undefined, token: st.venue === 'polymarket' && st.pin && st.pin.token ? st.pin.token : undefined, target: st.target, stop: st.stop, read: d.read ? d.read.level : 'none', readTitle: d.read ? d.read.title : '', fair: d.model && d.model.live ? (k2 === 'a' ? d.model.live.a : 1 - d.model.live.a) : null, status: 'open', exit: null };
        var put = updateJ(function (list) { list.unshift(x); });
        if (!put.ok) { sayJ(put); return; } // the device did not keep it: no "tracked", and no alerts for a position that is not there
        st.done = true; var set = []; var lost = false;
        if (st.venue === 'kalshi' && st.alert) { if (has(st.target)) { if (addRule(d, k2, 'bid>=', st.target, x.id)) set.push(cents(st.target)); else lost = true; } if (has(st.stop)) { if (addRule(d, k2, 'bid<=', st.stop, x.id)) set.push(cents(st.stop)); else lost = true; } }
        if (lost) updateJ(function (list) { var y = rowJ(list, x.id); if (y) y.alertsOwed = true; }); // on record with the position, so the alert is made the next time the device has room (mendAlerts)
        closeSheet(); say('Position tracked', last(x.name) + ', ' + x.qty + ' at ' + cents(x.price) + ' on ' + VENUES[st.venue] + (set.length ? '. Alerts at ' + set.join(' and ') : '') + (lost ? '. An alert could not be kept on this device.' : '') + '.', '#positions'); refreshMarks(); if (cur.d) calcOut(cur.d); if (location.hash === '#positions') renderJournal(true, true);
      });
      add(box, go, el('div', 'small', 'This is a record you keep on this device. It does not place, change or cancel any order on ' + VENUES[st.venue] + '.' + (st.venue === 'polymarket' ? ' Polymarket fees are not included, and alerts only watch Kalshi prices.' : '')));
      if (!keep) { st.ack = previewOf(); st.pend = false; st.base = null; st.touched = false; } else repaint();
    };
    draw(); openSheetNow(); var myKey = sheetKey; // closing any sheet moves sheetKey on, so this sheet can tell it is no longer the open one
    // The page calls this each time it has a newer copy of the matchup (renderGame, renderDetail). The sheet takes the
    // new copy and shows what it changes: in place when somebody is typing in one of its boxes, redrawn otherwise.
    // Either way st.ack stays where the person left it.
    // Nothing is redrawn when the refresh changed nothing the sheet shows, so a refresh every few seconds does not
    // keep taking the place of somebody moving through the sheet by keyboard or screen reader.
    var shows = function () { return JSON.stringify([previewOf(), st.why, st.note, ['a', 'b'].map(function (q) { var e = entryOf(q); return [d[q].ticker || null, e.ok ? e.ask : null]; }), sideK(), !!(st.pin && samePick()), !!st.pend]); };
    var shown = shows();
    sheetLive = function (nd) {
      if (sheetKey !== myKey || st.done || !nd || nd.event !== d.event || nd === d) return; d = nd; fill();
      // What Save would store has changed behind the sheet: owed (st.pend) until a Save has shown it, with the preview
      // the person last acknowledged kept to compare against (st.base). If it changes back before they do anything,
      // nothing is owed.
      if (!samePreview(st.ack, previewOf())) { if (!st.pend) { st.pend = true; st.base = st.ack; st.touched = false; } } else if (st.pend && !st.touched) { st.pend = false; st.base = null; }
      var now2 = shows(); if (now2 === shown) return; shown = now2;
      var ae = document.activeElement; var inside = !!(ae && $('sheetIn').contains && $('sheetIn').contains(ae)); var typing = inside && ae.tagName === 'INPUT';
      if (typing) { repaint(); return; }
      draw(true); if (inside) { var h = $('sheetTitle'); if (h && typeof h.focus === 'function') { try { h.focus(); } catch (e) {} } } // the control that had the focus has been rebuilt: the focus goes to the sheet's heading, not out of the sheet
    };
  }
  function openSheetNow() { var sh = $('sheet'); if (sh.hidden !== false) sheetFrom = document.activeElement || null; $('scrim').hidden = false; sh.hidden = false; requestAnimationFrame(function () { sh.classList.add('on'); var h = $('sheetTitle'); if (h && typeof h.focus === 'function' && !(sh.contains && document.activeElement && sh.contains(document.activeElement))) { try { h.focus(); } catch (e) {} } }); }
  // bookmark and bell on every card
  function wrapCard(c, m) {
    var w = el('div', 'cw'); var acts = el('div', 'acts'); var t = titleOf(m);
    var s = el('button'); s.type = 'button'; var b = el('button'); b.type = 'button';
    var paint = function () { var on = !!W[m.event]; s.replaceChildren(icon('watch', on)); s.className = on ? 'on' : ''; s.setAttribute('aria-pressed', String(on)); s.setAttribute('aria-label', (on ? 'Remove from watchlist: ' : 'Save to watchlist: ') + t); var n = openRules(m.event).length; b.replaceChildren(icon('alerts', n > 0)); b.className = n ? 'on' : ''; b.setAttribute('aria-label', 'Set a price alert: ' + t); };
    s.addEventListener('click', function () { toggleWatch(m.event, t); paint(); if (location.hash === '#watch') loadWatch(); });
    b.addEventListener('click', function () { alertSheet(m); });
    w.dataset.ev = m.event; w.paint = paint; paint(); add(acts, s, b); add(w, c, acts); return w;
  }
  function refreshMarks() { document.querySelectorAll('.cw').forEach(function (w) { if (w.paint) w.paint(); }); paintSave(); }
  function paintSave() { var b = $('actSave'); var on = !!(cur.event && W[cur.event]); b.replaceChildren(icon('watch', on)); b.className = on ? 'on' : ''; b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Remove from watchlist' : 'Save to watchlist'); }

  // ---------- watchlist ----------
  function loadWatch() {
    freshW(); // what is saved now, whichever tab saved it
    var evs = Object.keys(W); var box = $('waList');
    if (!evs.length) { box.replaceChildren(el('div', 'empty', 'Nothing saved yet. Tap the bookmark on any match in Discover and it stays here until you remove it.')); $('waStatus').textContent = 'Matches you saved with the bookmark.'; return; }
    quotes(evs).then(function (by) {
      if (location.hash !== '#watch') return; box.replaceChildren();
      var rank = function (e) { var m = by[e]; return !m ? 3 : m.state === 'upcoming' ? 2 : m.state === 'closing' ? 2.5 : 1; };
      evs.sort(function (x, y) { return rank(x) - rank(y) || ((by[x] && by[x].start) || 0) - ((by[y] && by[y].start) || 0); });
      evs.forEach(function (e) {
        var m = by[e]; if (m) { box.appendChild(leagueOf(e) ? gameCard(m) : card(m)); return; }
        var c = el('div', 'card'); var top = el('div', 'top'); var rm = el('button', 'go', 'Remove'); rm.type = 'button'; rm.addEventListener('click', function () { toggleWatch(e, ''); loadWatch(); });
        add(top, el('b', '', W[e].title || e), rm); add(c, top, el('div', 'small', 'Finished, or no longer listed on Kalshi.')); box.appendChild(c);
      });
      // "Updated" is when the prices on the screen were true (the oldest of the saved matchups' own times), not when
      // this was drawn: after a failed refresh it used to move on to the present over ten-minute-old prices.
      var times = evs.map(function (e) { return by[e] ? Q.seen[e] || 0 : null; }).filter(function (t) { return t !== null; }); var oldest = times.length ? Math.min.apply(null, times) : null;
      var s = $('waStatus'); s.replaceChildren();
      if (oldest === null) s.appendChild(document.createTextNode(evs.length + ' saved · refreshes every 15s'));
      else if (!oldest) add(s, el('span', 'err', 'These prices have no time on them, so they are not current.'), document.createTextNode(' · ' + evs.length + ' saved · trying again every 15s'));
      else { add(s, document.createTextNode('Prices from '), el('b', '', new Date(oldest).toLocaleTimeString()), document.createTextNode(' · ' + evs.length + ' saved · refreshes every 15s'));
        if (Date.now() - oldest > QUOTE_MAX) s.appendChild(el('span', 'err', ' · ' + agoMs(Date.now() - oldest) + ' old: could not refresh, trying again')); }
    });
  }

  // ---------- Discover: one list for tennis, NBA and NFL ----------
  // One matchup as a compact row: league and status, both sides, score, and the price to buy each side.
  function matchRow(m, o) {
    var c = el('a', 'row'); c.href = o.href || '#m=' + encodeURIComponent(m.event);
    var top = el('div', 'top'); add(top, el('span', 'lg', o.lg), el('span', 'st' + (o.live ? ' live' : ''), o.st));
    var g = el('div', 'mgrid');
    ['a', 'b'].forEach(function (k, i) {
      var p = m[k]; var nm = el('span', 'name');
      if (o.srv === k) { var dot = el('i', 'srv'); dot.setAttribute('role', 'img'); dot.setAttribute('aria-label', 'Serving'); nm.appendChild(dot); }
      nm.appendChild(document.createTextNode(p.name)); if (o.sub && o.sub[i]) nm.appendChild(el('small', '', o.sub[i]));
      // The price is offered as one to buy at only while it is current. A row the app could not refresh keeps its last
      // price on the screen, greyed, and says how old it is; a row whose time is not known says that.
      var seenAt = Q.seen[m.event]; var ageR = seenAt ? Date.now() - seenAt : null; var old = seenAt !== undefined && (ageR === null || ageR > QUOTE_MAX);
      var px = el('span', 'px' + (has(p.ask) ? (old ? ' old' : '') : ' none'), has(p.ask) ? cents(p.ask) : '–');
      px.setAttribute('aria-label', !has(p.ask) ? 'No price for ' + p.name : old ? 'Last price for ' + p.name + ' was ' + Math.round(p.ask * 100) + ' cents, ' + (ageR === null ? 'age not known' : agoMs(ageR) + ' ago') + '. Not a current price.' : 'Buy ' + p.name + ' at ' + Math.round(p.ask * 100) + ' cents');
      if (old && i === 0) o.oldNote = ageR === null ? 'Prices here have no time on them, so they are not current prices.' : 'Prices are ' + agoMs(ageR) + ' old and could not be refreshed.';
      add(g, nm, o.cells ? o.cells[i] : el('span', 'sets'), px);
    });
    add(c, top, g, o.chg || null, o.ctx || null); if (o.oldNote) c.appendChild(el('div', 'ctx old', o.oldNote)); return c;
  }
  // Where a card goes. A game the scoreboard knows opens on the game desk (the game first, its market one tap further);
  // anything else opens its market page as before. Links to a market (#m=...) keep working and are never rewritten.
  var deskHref = function (m) { return typeof Desk !== 'undefined' && Desk && m.espnId && (m.league === 'nba' || m.league === 'nfl') ? '#g=' + m.league + ':' + m.espnId : null; };
  function card(m) { // tennis
    var live = m.state !== 'upcoming'; var sets = m.pm && m.pm.live && !m.pm.ended ? m.pm.sets : null; var f = live && sets ? feedFor(m, sets) : null; // a scoreboard that says the match is over is not a score to put points against, even when it also says "live" (the scanner, the match page and the logger already read it that way)
    var cells = ['a', 'b'].map(function (k, i) { var x = setCells(sets, i, true); if (f && f.points) x.appendChild(el('b', 'pt', f.points[i])); return x; });
    var ctx = null; var gap = m.call && m.call.live && m.call.bet && m.fair;
    if (gap) { ctx = el('div', 'ctx'); add(ctx, el('b', '', 'Gap '), document.createTextNode(last(m[m.call.side].name) + ' at ' + cents(m.call.price) + ', usual level ' + cents(m.fair[m.call.side]) + ' after a set like this.')); }
    var st = live ? stateText(m) : stateText(m).replace(/^Starts /, '');
    var Dk = typeof Desk !== 'undefined' ? Desk : null; // (by name: the cards are also drawn on their own in the checks, without the desk)
    if (Dk && live && m.state !== 'closing') { var fl = Dk.tennisFlags(m, f); if (fl.length) { ctx = ctx || el('div', 'ctx'); fl.forEach(function (x) { ctx.appendChild(x); }); } } // break point, tie-break, new set: only what the point score itself establishes
    return wrapCard(matchRow(m, { chg: Dk ? Dk.cardChange(m, 'tennis') : null, lg: m.tournament || m.tourLabel || m.tour || 'Tennis', st: st, live: live && m.state !== 'closing' && !m.paused, cells: cells, srv: f ? f.server : null, sub: !sets && m.set1 && m.set1.winner ? [m.set1.winner === 'a' ? 'won set 1' : '', m.set1.winner === 'b' ? 'won set 1' : ''] : null, ctx: ctx }), m);
  }
  // A game that is off its normal course says so, in place of a clock or a start time.
  var HALT_WORD = { postponed: 'Postponed', canceled: 'Cancelled', suspended: 'Suspended', delayed: 'Delayed', forfeit: 'Forfeit', unsure: 'Status not given' }; /* unsure: the scoreboard gives no status, or says in play and completed at once */
  function gState(m) {
    if (m.halt && HALT_WORD[m.halt]) return HALT_WORD[m.halt] + (m.halt === 'suspended' || m.halt === 'delayed' ? (m.text && !new RegExp(m.halt, 'i').test(m.text) ? ' · ' + m.text : '') : '');
    if (m.league === 'ufc' && m.state === 'upcoming') return m.nearCertain ? 'Priced as decided, not confirmed' : m.when || 'Upcoming'; // a 97c bid is a price: the bout is over when Kalshi or the scoreboard says so
    if (m.state === 'live') return m.text || 'In play';
    if (m.state === 'closing') return 'Final · settling';
    return m.start ? day(m.start) + ' ' + clock(m.start) : 'Not started';
  }
  function gameCard(m) { // NBA and NFL
    var on = m.state !== 'upcoming';
    var cells = ['a', 'b'].map(function (k) { var x = el('span', 'sets'); var p = m[k], o = m[k === 'a' ? 'b' : 'a']; if (on && has(p.score)) x.appendChild(el('b', 'sc ' + (m.state === 'closing' ? (p.score > o.score ? 'w' : '') : 'cur'), String(p.score))); return x; });
    var ctx = el('div', 'ctx'); var gap = m.gap && m.gap.edge >= 0.03 && m.state === 'upcoming';
    if (gap) add(ctx, el('b', '', 'Gap '), document.createTextNode(m[m.gap.side].name + ' at ' + cents(m.gap.ask) + ', ' + m.book.name + ' fair ' + cents(m.gap.fair) + '. '));
    else if (on && !m.halt && m.sit && m.sit.text) ctx.appendChild(document.createTextNode(m.sit.text + ' ')); // (a down and distance is for a game being played)
    else if (m.blurb) ctx.appendChild(document.createTextNode(m.blurb + ' '));
    else if (!on && m.book && has(m.book.a)) ctx.appendChild(document.createTextNode(m.book.name + ' fair ' + cents(m.book.a) + ' / ' + cents(m.book.b) + (m.book.text ? ' · ' + m.book.text : '') + ' '));
    var inj = []; ['a', 'b'].forEach(function (k) { ((m.inj && m.inj[k]) || []).forEach(function (i) { inj.push(last(i.name) + ' ' + i.tag.toLowerCase()); }); });
    if (inj.length) ctx.appendChild(el('span', 'inj', inj.slice(0, 3).join(', ')));
    var Dk = typeof Desk !== 'undefined' ? Desk : null; var hrefOf = typeof deskHref === 'function' ? deskHref : function () { return null; };
    var sport = m.league; var chg = Dk ? Dk.cardChange(m, sport) : null;
    if (Dk && m.state === 'live') { var sitEl = Dk.situation(m, sport); if (sitEl) { ctx.replaceChildren(sitEl); if (inj.length) { ctx.appendChild(document.createTextNode(' ')); ctx.appendChild(el('span', 'inj', inj.slice(0, 2).join(', '))); } } var tr = Dk.trend(m, sport); if (tr) { ctx.appendChild(document.createTextNode(' ')); ctx.appendChild(tr); } }
    if (!m.event) { // on the scoreboard, with no Kalshi market: a game all the same. No price, no alert, nothing to save.
      ctx.appendChild(el('span', 'nomkt', (ctx.childNodes.length ? ' · ' : '') + 'Not listed on Kalshi'));
      var plain = el('div', 'cw'); plain.appendChild(matchRow(m, { href: hrefOf(m) || '#', chg: chg, lg: (m.league === 'nba' ? 'NBA' : 'NFL') + (m.note ? ' · ' + m.note : ''), st: m.state === 'final' && !m.halt ? 'Final' : gState(m), live: m.state === 'live' && !m.halt, cells: cells, sub: [m.a.record || '', [m.b.record, 'home'].filter(Boolean).join(' · ')], ctx: ctx })); return plain;
    }
    return wrapCard(matchRow(m, { href: hrefOf(m), chg: chg, lg: (m.league === 'nba' ? 'NBA' : m.league === 'ufc' ? 'UFC' : 'NFL') + (m.note ? ' · ' + m.note : ''), st: gState(m), live: m.state === 'live' && !m.halt, cells: cells, sub: [m.a.record || '', [m.b.record, m.league === 'ufc' ? null : 'home'].filter(Boolean).join(' · ')], ctx: ctx.childNodes.length ? ctx : null }), m); // (no "live" dot on a game that is stopped)
  }
  function gameGrid(m) { // the larger scoreboard on a game's own page
    var g = el('div', 'players'); var on = m.state !== 'upcoming';
    add(g, el('span', 'colhead', ''), el('span', 'colhead', ''), el('span', 'colhead', 'Sell'), el('span', 'colhead', 'Buy'));
    ['a', 'b'].forEach(function (k) {
      var p = m[k], o = m[k === 'a' ? 'b' : 'a']; var name = el('span', 'name', p.name);
      add(name, document.createTextNode(' '), el('small', 'at', [p.record, k === 'b' && m.league !== 'ufc' ? 'home' : null].filter(Boolean).join(' · ')));
      var cells = el('span', 'sets'); if (on && has(p.score)) cells.appendChild(el('b', 'sc ' + (m.state === 'closing' ? (p.score > o.score ? 'w' : '') : 'cur'), String(p.score)));
      add(g, name, cells, el('span', 'num', cents(p.bid)), el('span', 'num', cents(p.ask)));
    });
    return g;
  }
  function ago2(t) { var s = Math.max(0, Math.floor(Date.now() / 1000) - t); return s < 3600 ? Math.max(1, Math.round(s / 60)) + ' min ago' : s < 86400 ? Math.round(s / 3600) + 'h ago' : Math.round(s / 86400) + 'd ago'; }

  var SPORTS = [['all', 'All'], ['tennis', 'Tennis'], ['nba', 'NBA'], ['nfl', 'NFL'], ['ufc', 'UFC']];
  var D = { src: { tennis: null, nba: null, nfl: null, ufc: null }, err: {}, at: {}, sport: 'all', when: '', q: '' };
  try { var s0 = localStorage.getItem('ce-sport2'); if (s0 === 'tennis' || s0 === 'nba' || s0 === 'nfl' || s0 === 'ufc') D.sport = s0; var w0 = localStorage.getItem('ce-when'); if (w0 === 'live' || w0 === 'up') D.when = w0; } catch (e) {}
  function drawFilters() {
    var box = $('fSport'); box.replaceChildren();
    SPORTS.forEach(function (o) {
      var b = el('button', '', o[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(D.sport === o[0]));
      b.addEventListener('click', function () { D.sport = o[0]; try { localStorage.setItem('ce-sport2', D.sport); } catch (e) {} drawFilters(); renderDiscover(); loadDiscover(); });
      box.appendChild(b);
    });
    box.appendChild(el('span', 'gap'));
    [['live', 'Live'], ['up', 'Upcoming']].forEach(function (o) {
      var b = el('button', '', o[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(D.when === o[0]));
      b.addEventListener('click', function () { D.when = D.when === o[0] ? '' : o[0]; try { localStorage.setItem('ce-when', D.when); } catch (e) {} drawFilters(); renderDiscover(); });
      box.appendChild(b);
    });
  }
  function discoverRows() {
    var rows = []; var want = function (k) { return D.sport === 'all' || D.sport === k; };
    if (want('tennis') && D.src.tennis) (D.src.tennis.matches || []).forEach(function (m) {
      rows.push({ m: m, sport: 'tennis', live: m.state !== 'upcoming', gap: !!(m.call && m.call.live && m.call.bet), t: m.pm && m.pm.start ? Date.parse(m.pm.start) / 1000 : 0, text: (m.a.name + ' ' + m.b.name + ' ' + (m.tournament || '') + ' tennis').toLowerCase() });
    });
    ['nba', 'nfl', 'ufc'].forEach(function (k) {
      if (want(k) && D.src[k]) (D.src[k].games || []).forEach(function (m) {
        rows.push({ m: m, sport: k, live: m.state !== 'upcoming', gap: m.state === 'upcoming' && !!(m.gap && m.gap.edge >= 0.03), t: m.start || 0, text: (m.a.name + ' ' + m.b.name + ' ' + (m.a.full || '') + ' ' + (m.b.full || '') + ' ' + m.a.code + ' ' + m.b.code + ' ' + k).toLowerCase() });
      });
      // games on the scoreboard that Kalshi does not list (today's and yesterday's): shown for the game, with no price
      if (typeof Desk !== 'undefined' && Desk && want(k) && D.src[k]) (D.src[k].extra || []).forEach(function (m) { // (asked for by name: these two functions are also run on their own in the checks, without the desk)
        if (m.state === 'final' && !(D.when === '' && m.start && Date.now() / 1000 - m.start < 30 * 3600)) return;
        rows.push({ m: m, sport: k, live: m.state === 'live', done: m.state === 'final', gap: false, t: m.start || 0, text: (m.a.name + ' ' + m.b.name + ' ' + (m.a.full || '') + ' ' + (m.b.full || '') + ' ' + m.a.code + ' ' + m.b.code + ' ' + k).toLowerCase() });
      });
    });
    if (D.q) rows = rows.filter(function (r) { return r.text.indexOf(D.q) >= 0; });
    return rows;
  }
  function renderDiscover() {
    var rows = discoverRows(); var names = { tennis: 'tennis matches', nba: 'NBA games', nfl: 'NFL games', ufc: 'UFC fights' };
    var wanted = D.sport === 'all' ? ['tennis', 'nba', 'nfl', 'ufc'] : [D.sport];
    var loading = wanted.filter(function (k) { return !D.src[k] && !D.err[k]; }); var failed = wanted.filter(function (k) { return D.err[k]; });
    var put = function (id, items, emptyText, head) {
      var box = $(id); box.replaceChildren();
      if (!items.length) { box.appendChild(el('div', 'empty', emptyText)); return; }
      var h = el('div', 'list-head'); add(h, el('span', '', head), el('span', '', 'Buy')); box.appendChild(h);
      items.forEach(function (r) { box.appendChild(r.sport === 'tennis' ? card(r.m) : gameCard(r.m)); });
    };
    var what = D.sport === 'all' ? 'matchups' : names[D.sport]; var none = function (kind) {
      if (loading.length === wanted.length) return 'Loading…';
      if (D.q) return 'Nothing ' + (kind === 'listed' ? '' : kind + ' ') + 'matches "' + D.q + '". Check the spelling, or clear the search.';
      if (failed.length === wanted.length) return 'Could not load ' + what + '. Trying again every 15 seconds.';
      if (kind === 'live') return D.sport === 'ufc' ? (D.src.ufc && D.src.ufc.rounds ? 'No fight in the cage right now.' : 'The live round feed is not answering, so the app cannot show which bout is under way. The card is listed below in order.') : 'No ' + what + ' in play right now.';
      return 'No ' + what + (kind === 'listed' ? ' are listed' : ' ' + kind) + ' on Kalshi right now.' + (D.sport === 'nba' || D.sport === 'nfl' ? ' Games appear here as soon as Kalshi lists them.' : D.sport === 'ufc' ? ' Fights appear here when Kalshi lists the next card.' : '');
    };
    var gaps = rows.filter(function (r) { return r.gap; }); var gapsShown = D.when ? gaps.filter(function (r) { return D.when === 'live' ? r.live : !r.live; }) : gaps; // Live and Upcoming filter this list like the others
    $('secGaps').hidden = !gapsShown.length; put('bets', gapsShown, '', 'To win');
    // Games in play: every one of them, whether or not it also has a price gap (a gap used to move a game out of this
    // list). With the desk loaded they are ordered by what matters: saved games first, then games with a confirmed
    // change (a new leader, a turnover, a team inside the 20, a status change), then the rest, each group by start
    // time. While someone is touching the list nothing already on it moves.
    if (typeof freshW === 'function') freshW(); // saved games first means saved in any tab
    var Dk = typeof Desk !== 'undefined' ? Desk : null; var Gm = typeof Game !== 'undefined' ? Game : null; var hrefOf = typeof deskHref === 'function' ? deskHref : function () { return null; }; var saved = typeof W !== 'undefined' && W ? W : {};
    var live = rows.filter(function (r) { return r.live && (Dk || !r.gap); });
    if (Dk && Gm) {
      var byKey = {}; var meta = live.map(function (r) { var k = Dk.keyOfRow(r.m, r.sport); byKey[k] = r; return { key: k, live: true, pinned: !!(r.m.event && saved[r.m.event]), change: Dk.confirmedChange(r.m, r.sport), start: r.t }; });
      D.order = Gm.boardOrder(meta, D.order || [], Date.now() - (D.touch || 0) < 4000); live = D.order.map(function (k) { return byKey[k]; }).filter(Boolean);
    } else live.sort(function (x, y) { return SPORTS.map(function (s) { return s[0]; }).indexOf(x.sport) - SPORTS.map(function (s) { return s[0]; }).indexOf(y.sport) || x.t - y.t; });
    var up = rows.filter(function (r) { return !r.live && !r.gap && !r.done; }).sort(function (x, y) { return (x.t || 9e12) - (y.t || 9e12); });
    var done = rows.filter(function (r) { return r.done; }).sort(function (x, y) { return (y.t || 0) - (x.t || 0); }).slice(0, 16); // today's and yesterday's finished games whose market has gone: kept to look back at
    if (Dk) { var sb = $('dSince'); if (sb) { var bn = Dk.banner(rows.map(function (r) { return { m: r.m, sport: r.sport, href: hrefOf(r.m) || (r.m.event ? '#m=' + encodeURIComponent(r.m.event) : '#') }; }), renderDiscover); sb.replaceChildren(); if (bn) sb.appendChild(bn); sb.hidden = !bn; } }
    // nothing at all for this choice: one message, not one per section
    var both = Dk && D.when !== 'up' ? gapsShown.filter(function (r) { return r.live; }).length : 0; // a game in play with a price gap is in both lists and is one matchup
    var shown = (D.when === 'up' ? [] : live).length + (D.when === 'live' ? [] : up).length + (D.when ? 0 : done.length) + gapsShown.length - both;
    var dn = $('dNone'); dn.hidden = shown > 0; if (!shown) dn.textContent = none(D.when === 'live' ? 'live' : D.when === 'up' ? 'upcoming' : 'listed');
    $('secLive').hidden = D.when === 'up' || !shown; $('secUp').hidden = D.when === 'live' || !shown;
    put('live', live, none('live'), 'To win'); put('upcoming', up.slice(0, 80), none('upcoming'), 'To win');
    if ($('secDone')) { $('secDone').hidden = !!D.when || !done.length; put('done', done, '', 'Final'); }
    // What is on the screen now, while the page is in front of someone, is what "since you looked" is measured from
    // next time. A tab refreshing in the background records nothing, and neither does a card below the fold.
    if (Dk && !document.hidden && !$('discoverView').hidden) { var seenAny = false; [['live', live], ['upcoming', up.slice(0, 80)]].forEach(function (p) { var kids = $(p[0]).children || []; p[1].forEach(function (r, i) { var e = kids[i + 1]; var box = e && typeof e.getBoundingClientRect === 'function' ? e.getBoundingClientRect() : null; if (!e || (box && !(box.bottom > 0 && box.top < (window.innerHeight || 900)))) return; Dk.looked(r.m, r.sport); seenAny = true; }); }); if (seenAny) Dk.lookedDone(); }
    // injury watch, for the leagues on screen
    var w = []; ['nba', 'nfl'].forEach(function (k) { if ((D.sport === 'all' || D.sport === k) && D.src[k]) (D.src[k].watch || []).forEach(function (i) { w.push(Object.assign({ lg: k }, i)); }); });
    w.sort(function (x, y) { return (y.t || 0) - (x.t || 0); }); $('secInj').hidden = D.sport === 'tennis';
    var ib = $('gInj'); ib.replaceChildren();
    if (!w.length) ib.appendChild(el('div', 'small', 'No leading scorer, runner, receiver or starting quarterback is in doubt for the next games.'));
    else {
      var list = el('div', 'rows');
      w.slice(0, 14).forEach(function (i) {
        var a = el('a'); a.href = '#m=' + encodeURIComponent(i.event); var l = el('span', 'l', i.lg.toUpperCase() + ' · ' + i.name + ' (' + i.team + ') ' + i.tag.toLowerCase() + (i.part ? ', ' + i.part.toLowerCase() : ''));
        l.appendChild(el('div', 'small', (i.t ? 'Updated ' + ago2(i.t) + ' · ' : '') + 'rough worth ' + i.lo + ' to ' + i.hi + ' points (' + i.why + ')')); a.appendChild(l); list.appendChild(a);
      });
      ib.appendChild(list); if (w.length > 14) ib.appendChild(el('div', 'small', 'And ' + (w.length - 14) + ' more on the game pages.'));
    }
    // status line: when each source last answered, and what is not answering
    var s = $('status'); s.replaceChildren(); var ts = wanted.map(function (k) { return D.at[k] || 0; }).filter(Boolean);
    if (ts.length) add(s, document.createTextNode('Updated '), el('b', '', new Date(Math.min.apply(null, ts)).toLocaleTimeString()), document.createTextNode(' · ' + rows.length + ' ' + (rows.length === 1 ? 'matchup' : 'matchups')));
    else s.appendChild(document.createTextNode(loading.length ? 'Loading Kalshi prices…' : ''));
    if (failed.length) s.appendChild(el('span', 'err', (s.textContent ? ' · ' : '') + 'Not loading: ' + failed.map(function (k) { return k === 'tennis' ? 'Tennis' : k.toUpperCase(); }).join(', ') + '. Retrying.'));
    var nosc = ['nba', 'nfl'].filter(function (k) { return wanted.indexOf(k) >= 0 && D.src[k] && !D.src[k].scores && (D.src[k].games || []).length; });
    if (nosc.length) s.appendChild(document.createTextNode(' · ' + nosc.map(function (k) { return k.toUpperCase(); }).join(' and ') + ' scores are not answering, showing prices only'));
  }
  function loadDiscover() {
    (D.sport === 'all' ? ['tennis', 'nba', 'nfl', 'ufc'] : [D.sport]).forEach(function (k) {
      get(k === 'tennis' ? '/api/scan' : '/api/sports?league=' + k).then(function (d) {
        // Through the same door as every other list (takeList): stored with the time the server built it, and refused
        // if it is older than what is already held. It used to be written straight over the store with no time at all.
        var at = takeList(k === 'tennis' ? 't' : k, k === 'tennis' ? d.matches || [] : d.games || [], d.asOf); if (at === false) return;
        D.src[k] = d; D.at[k] = at; delete D.err[k];
        if (onDiscover()) renderDiscover();
      }).catch(function (e) { D.err[k] = e.message; if (onDiscover()) renderDiscover(); });
    });
  }
  // On a wide screen a game opens beside the list (the list stays, and stays fresh); on a phone it takes the screen.
  var wide = function () { try { return !!(window.matchMedia && window.matchMedia('(min-width: 1180px)').matches); } catch (e) { return false; } };
  var onDiscover = function () { return location.hash === '' || location.hash === '#' || (/^#g=/.test(location.hash) && wide()); };
  var leagueOf = function (ev) { return /^KXNBA/.test(ev) ? 'nba' : /^KXNFL/.test(ev) ? 'nfl' : /^KXUFC/.test(ev) ? 'ufc' : null; };

  // ---------- NBA and NFL game page ----------
  var pct0 = function (x) { return has(x) ? Math.round(x * 100) + '%' : '–'; }; // model estimates are chances, shown as %, never as a price
  // Links to the same market on the venues where it is actually listed.
  function venueLinks(d, pmSlug) {
    var box = el('div', 'venues'); var mk = function (label, href) { var a = el('a', 'ext', label); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.appendChild(icon('out')).classList.add('s'); return a; };
    if (d.a && d.a.ticker) box.appendChild(mk('Open on Kalshi', 'https://kalshi.com/markets/' + encodeURIComponent(String(d.a.ticker).toLowerCase())));
    if (pmSlug) box.appendChild(mk('Open on Polymarket', 'https://polymarket.com/event/' + encodeURIComponent(pmSlug)));
    return box;
  }
  function gHead(d) {
    var box = $('dHead'); box.replaceChildren();
    var top = el('div', 'top'); add(top, el('span', 'tour', [d.label, d.note].filter(Boolean).join(' · ')), el('span', 'chip' + (d.state === 'live' ? ' live' : ''), gState(d)));
    add(box, top, gameGrid(d));
    // The same team as the quote strip, the calculator and the chart: the one picked on the page, or the favourite until one is.
    var sel = cs.tk ? Core.sideOf(d, cs.tk) : null; var k = sel || (d.favA ? 'a' : 'b'); var pick = function (a) { return !has(a) ? null : k === 'a' ? a : 1 - a; };
    var third = d.model.live ? [last(d[k].name) + ', model estimate', pct0(pick(d.model.live.a))] : [last(d[k].name) + ', Polymarket price', cents(d.pm && d.pm.price ? d.pm.price[k === 'a' ? 0 : 1] : null)];
    box.appendChild(trio([[d[k].name + ', Kalshi price', cents(pick(d.midA))], [d.book ? d.book.name + (d.book.stale ? ' at the close' : ' fair') : 'Sportsbook fair', cents(d.book ? pick(d.book.a) : null)], third]));
    var bits = [];
    if (d.sit && d.sit.text && d.state === 'live') bits.push(d.sit.text);
    if (d.book && d.book.text) bits.push((d.book.stale ? 'Closing line ' : 'Line ') + d.book.text + (has(d.book.total) ? ', total ' + d.book.total : ''));
    if (d.weather && d.weather.text) bits.push(d.weather.text + (has(d.weather.temp) ? ' ' + d.weather.temp + '°F' : ''));
    bits.push('Kalshi volume ' + usd(d.volume).replace('$', '') + ' contracts');
    if (!d.hasScores) bits.push('No live score feed for this game');
    if (d.league === 'ufc' && d.note) bits.unshift(d.note);
    add(box, el('div', 'small', bits.join(' · ')), venueLinks(d, d.pm ? d.pm.slug : null));
    if (typeof Desk !== 'undefined' && Desk && d.espnId && (d.league === 'nba' || d.league === 'nfl')) { var gl = el('a', 'ext', 'Game desk: field, plays, who is out ›'); gl.href = '#g=' + d.league + ':' + d.espnId; box.appendChild(gl); }
  }
  function gInj(d) {
    var box = $('gdInj'); box.replaceChildren(); var any = false;
    ['a', 'b'].forEach(function (k) {
      var list = d.inj[k] || []; var others = k === 'a' ? d.inj.othersA : d.inj.othersB;
      box.appendChild(el('div', 'sub', d[k].name));
      if (!list.length) { box.appendChild(el('div', 'small', 'No key player in doubt.' + (others ? ' ' + others + ' other listed.' : ''))); return; }
      any = true; var rows = el('div', 'rows');
      list.forEach(function (i) {
        var row = el('div'); var l = el('span', 'l', i.name + (i.pos ? ' (' + i.pos + ')' : '') + (i.part ? ', ' + i.part.toLowerCase() : ''));
        l.appendChild(el('div', 'small', (i.t ? 'Updated ' + ago2(i.t) + '. ' : '') + 'Rough worth ' + i.lo + ' to ' + i.hi + ' points (' + i.why + ').' + (i.note ? ' ' + i.note : '')));
        add(row, l, el('span', 'chip' + (i.fresh ? ' bad' : ''), i.tag)); rows.appendChild(row);
      });
      box.appendChild(rows); if (others) box.appendChild(el('div', 'small', 'Plus ' + others + ' other listed.'));
    });
    box.appendChild(el('div', 'small', (any ? 'Near an even game, one point of spread is about 3¢. A player who has been out for weeks is already in the price. What moves it is a change. ' : '') + 'Injury data is ESPN\'s list, which can trail the official report by some minutes.'));
  }
  function gFair(d) {
    var box = $('gdFair'); box.replaceChildren(); var kv = el('div', 'kv');
    add(kv, el('span', 'k', ''), el('span', 'h', d.a.name), el('span', 'h', d.b.name));
    var row = function (k, a, asPct) { if (!has(a)) return; var f = asPct ? function (x) { return Math.round(x * 100) + '%'; } : cents; add(kv, el('span', 'k', k), el('span', 'num', f(a)), el('span', 'num', f(1 - a))); };
    row('Kalshi now', d.midA);
    if (d.pm && d.pm.price) row('Polymarket now', d.pm.price[0]);
    if (d.book) row(d.book.name + (d.book.stale ? ' closing line' : '') + ', margin removed', d.book.a);
    if (has(d.pre)) row('Kalshi at the start', d.pre);
    row('ESPN pre-game projection', d.model.proj, true);
    if (d.model.live) row('Score model, live', d.model.live.a, true);
    row('ESPN live win probability', d.model.espn, true);
    box.appendChild(kv);
    if (d.book && has(d.book.mlA)) box.appendChild(el('div', 'small', d.book.name + ' moneyline: ' + d.a.name + ' ' + d.book.mlA + ', ' + d.b.name + ' ' + d.book.mlB + '.'));
    box.appendChild(el('div', 'small', d.state === 'live' ? 'The score model treats the score gap as a random walk around the pre-game price. It knows the score and the clock, not who has the ball or who is on the floor.' : 'When these agree there is nothing to do. When Kalshi is the odd one out, look for the reason before assuming it is wrong.'));
  }
  // A fight reuses the game page's panels under its own headings, and hides the ones it has nothing for.
  var FOLD = { gdLines: ['Spread and total', 'Method, rounds and distance'], gdWal: ['Polymarket wallets', 'Who holds each side on Polymarket'] };
  function gameFolds(ufc) {
    Object.keys(FOLD).forEach(function (id) { var f = $(id).closest('details'); if (f) f.querySelector('summary').textContent = FOLD[id][ufc ? 1 : 0]; });
    ['gdInj', 'gdFair', 'gdStr', 'gdForm'].forEach(function (id) { var f = $(id).closest('details'); if (f) f.style.display = ufc ? 'none' : ''; });
  }
  function fightMoney(d) { // Kalshi's own trade tape, split by which fighter the buyer backed
    var box = $('gdMoney'); box.replaceChildren(); var F = d.flow; var A = last(d.a.name), B = last(d.b.name);
    if (!F) { box.appendChild(el('div', 'small', 'No trades to show right now.')); return; }
    var line = function (label, x) {
      if (!x) return; var tot = x.a + x.b; var w = el('div', 'flow');
      add(w, el('div', 'small', label + ' · ' + x.n + ' trades'));
      if (!tot) { w.appendChild(el('div', 'small', 'Nothing traded.')); box.appendChild(w); return; }
      var pa = Math.round(x.a / tot * 100); var bar = el('div', 'bar'); var fa = el('span', 'fa'); fa.style.width = pa + '%'; bar.appendChild(fa);
      var kv = el('div', 'kv'); kv.style.gridTemplateColumns = '1fr 1fr'; add(kv, el('span', '', A + ' ' + usd(x.a) + ' (' + pa + '%)'), el('span', 'num', B + ' ' + usd(x.b) + ' (' + (100 - pa) + '%)'));
      add(w, bar, kv); box.appendChild(w);
    };
    line('Last 10 minutes', F.m10); line('Last 60 minutes', F.m60);
    if (F.all) line('Last ' + Math.max(1, Math.round(F.since / 60)) + ' minutes (as far back as one page of trades goes)', F.all);
    if (F.big && F.big.length) {
      box.appendChild(el('div', 'sub', F.since ? 'Largest trades in the last ' + Math.max(1, Math.round(F.since / 60)) + ' minutes' : 'Largest trades in the last hour')); var kv2 = el('div', 'kv'); kv2.style.gridTemplateColumns = '1fr auto auto';
      F.big.forEach(function (t) { add(kv2, el('span', 'k', (t.side === 'a' ? A : B) + ' at ' + cents(t.price)), el('span', 'num', usd(t.usd)), el('span', 'small', ago(t.t))); }); box.appendChild(kv2);
    }
    box.appendChild(el('div', 'small', 'Kalshi trades, counted on the side of whoever crossed the spread to buy. Money follows the price as often as it leads it: after a big play or a big shot, buyers arrive once the price has already jumped.'));
  }
  function fightProps(d) { // other Kalshi markets on the same bout
    var box = $('gdLines'); box.replaceChildren(); var P = d.props || [];
    if (!P.length) { box.appendChild(el('div', 'small', 'No method, rounds or distance markets are listed for this bout right now.')); return; }
    var grp = null; var kv = null;
    P.forEach(function (x) { if (x.group !== grp) { grp = x.group; box.appendChild(el('div', 'sub', grp)); kv = el('div', 'kv'); add(kv, el('span', 'k', ''), el('span', 'h', 'Sell'), el('span', 'h', 'Buy')); box.appendChild(kv); } add(kv, el('span', 'k', x.title), el('span', 'num', cents(x.bid)), el('span', 'num', cents(x.ask))); });
    box.appendChild(el('div', 'small', 'Kalshi prices. These markets are thinner than the fight winner.'));
  }
  function gLines(d) {
    var box = $('gdLines'); box.replaceChildren(); var L = d.lines || {}; var flagged = [];
    var table = function (title, set, label) {
      box.appendChild(el('div', 'sub', title)); var kv = el('div', 'kv');
      add(kv, el('span', 'k', ''), el('span', 'h', 'Kalshi bid / ask'), el('span', 'h', set.book + ' fair'));
      set.rows.forEach(function (r) {
        add(kv, el('span', 'k', label(r)), el('span', 'num', cents(r.bid) + ' / ' + cents(r.ask)), el('span', 'num', has(r.fair) ? cents(r.fair) : r.noFair === 'push' ? 'not the same bet' : '–'));
        if (r.gap) flagged.push(label(r) + ': ' + (r.gap.side === 'yes' ? 'Yes' : 'No') + ' at ' + cents(r.gap.at) + ' is ' + c1(r.gap.edge) + ' under the sportsbook price after the fee.');
      });
      box.appendChild(kv);
    };
    // How each contract reads its strike comes from Kalshi's own field (kind). At a half point there is only one
    // reading. At a whole number "more than 3" and "3 or more" are different contracts, and when the list does not say
    // which this one is, the label says that instead of picking one (every contract used to be labelled "by more than").
    var wholeN = function (x) { return Math.abs(x - Math.round(x)) < 1e-9; }; var unsaid = false; var pushes = false;
    var spreadLabel = function (r) { var x = r.strike; if (!wholeN(x) || r.kind === 'strict') return L.spread.team + ' by more than ' + x; if (r.kind === 'inclusive') return L.spread.team + ' by ' + x + ' or more'; unsaid = true; return L.spread.team + ', strike ' + x + '*'; };
    var totalLabel = function (r) { var x = r.strike; if (!wholeN(x) || r.kind === 'strict') return 'Over ' + x; if (r.kind === 'inclusive') return x + ' or more'; unsaid = true; return 'Total, strike ' + x + '*'; };
    [L.spread, L.total].forEach(function (set) { if (set) set.rows.forEach(function (r) { if (r.noFair === 'push') pushes = true; }); });
    if (L.spread) table('Spread', L.spread, spreadLabel);
    if (L.total) table('Total points', L.total, totalLabel);
    if (!L.spread && !L.total) { box.appendChild(el('div', 'small', d.book ? 'No Kalshi spread or total markets found for this game.' : 'No sportsbook line yet, so nothing to line the Kalshi spread and total markets up against.')); return; }
    if (flagged.length) { var v = el('div', 'verdict lean'); add(v, el('b', 't', 'Off the sportsbook line')); var ul = el('ul'); flagged.forEach(function (t) { ul.appendChild(el('li', '', t)); }); v.appendChild(ul); box.appendChild(v); }
    if (L.stale) box.appendChild(el('div', 'small', 'In play, the only sportsbook number available is the closing line, so no comparison or gap is shown.'));
    if (pushes) box.appendChild(el('div', 'small', 'Not the same bet: on a whole-number line a sportsbook refunds both sides when the result lands exactly on it, and a yes or no contract pays one of them. The sportsbook price is not the chance of that contract, so no comparison or gap is shown for it.'));
    if (unsaid) box.appendChild(el('div', 'small', '* Kalshi\'s list did not say whether landing exactly on this strike counts as Yes. Read the contract\'s rules before treating it as "more than" or "or more".'));
    box.appendChild(el('div', 'small', 'A yes or no contract has no push. Whether overtime counts, and what a contract pays if the game is level, postponed or not completed, are in its own rules on Kalshi: nothing about them is assumed here.'));
    box.appendChild(el('div', 'small', 'The sportsbook price is only shown on the line it actually quotes. Spreads and totals trade less than the winner market, so they follow news more slowly. A gap of 3¢ or more after the fee is flagged.'));
  }
  function gStrength(d) {
    var box = $('gdStr'); box.replaceChildren(); var S = d.strength || {}; var A = S.a, B = S.b;
    if (!A && !B) { box.appendChild(el('div', 'small', 'Team numbers are not available right now.')); return; }
    A = A || {}; B = B || {}; var kv = el('div', 'kv'); add(kv, el('span', 'k', ''), el('span', 'h', d.a.name), el('span', 'h', d.b.name));
    var rk = function (v, r, dp) { return !has(v) ? '–' : (dp ? (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(dp) : v) + (r ? ' · ' + r + ordinal(r) : ''); };
    var row = function (k, a, b) { if (a === '–' && b === '–') return; add(kv, el('span', 'k', k), el('span', 'num', a), el('span', 'num', b)); };
    row('Record', has(A.w) ? A.w + '-' + A.l + (A.t ? '-' + A.t : '') : '–', has(B.w) ? B.w + '-' + B.l + (B.t ? '-' + B.t : '') : '–');
    row('Away / home record', A.roadRec || '–', B.homeRec || '–');
    row('Points scored a game', rk(A.pf, A.offRank), rk(B.pf, B.offRank));
    row('Points allowed a game', rk(A.pa, A.defRank), rk(B.pa, B.defRank));
    if (A.epa || B.epa) {
      var ea = A.epa || {}, eb = B.epa || {};
      row('Offence, value per play', rk(ea.off, ea.offRank, 2), rk(eb.off, eb.offRank, 2));
      row('Passing offence', rk(ea.offPass, ea.offPassRank, 2), rk(eb.offPass, eb.offPassRank, 2));
      row('Running offence', rk(ea.offRush, ea.offRushRank, 2), rk(eb.offRush, eb.offRushRank, 2));
      row('Defence, value allowed per play', rk(ea.def, ea.defRank, 2), rk(eb.def, eb.defRank, 2));
      row('Pass defence', rk(ea.defPass, ea.defPassRank, 2), rk(eb.defPass, eb.defPassRank, 2));
      row('Run defence', rk(ea.defRush, ea.defRushRank, 2), rk(eb.defRush, eb.defRushRank, 2));
    }
    box.appendChild(kv);
    if (S.notes && S.notes.length) { var ul = el('ul', 'plain'); S.notes.forEach(function (t) { ul.appendChild(el('li', '', t)); }); box.appendChild(ul); }
    box.appendChild(el('div', 'small', (S.source === 'nflverse' ? 'Value per play is expected points added, from nflverse play-by-play through week ' + S.week + '. For a defence, lower is better and 1st is best. ' : d.league === 'nba' ? 'Points a game are not adjusted for pace. ' : '') + 'Sportsbooks already price all of this. It explains why the line is where it is, not where it is wrong.'));
  }
  var ordinal = function (n) { var v = n % 100; return v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd', 'th', 'th', 'th', 'th', 'th', 'th'][n % 10]; };
  function gForm(d) {
    var box = $('gdForm'); box.replaceChildren(); var F = d.form || {}; var none = true;
    ['a', 'b'].forEach(function (k) {
      var list = F[k] || []; if (!list.length) return; none = false;
      box.appendChild(el('div', 'sub', d[k].name)); var wl = el('div', 'wl');
      list.forEach(function (e) { var b = el('b', e.res === 'W' ? 'W' : '', (e.res || '?') + ' ' + e.score + ' ' + e.at + ' ' + e.opp); b.title = day(e.t); wl.appendChild(b); });
      box.appendChild(wl);
      var r = d.rest ? d.rest[k] : null; if (has(r)) box.appendChild(el('div', 'small', d.state === 'upcoming' ? (r <= 1 && d.league === 'nba' ? 'Played yesterday, so this is the second night of a back-to-back.' : r + ' days since the last game.') : 'Newest first.'));
    });
    if (none) box.appendChild(el('div', 'small', 'Recent results are not available right now.'));
    else box.appendChild(el('div', 'small', 'Newest first. A short run of results says little on its own, and the price already knows the schedule.'));
  }
  function loadGameWallets() {
    var ev = cur.event; var d = cur.d; var box = $('gdWal'); if (!d) return;
    if (!d.pm || !d.pm.cond) { box.replaceChildren(el('div', 'small', d.league === 'ufc' ? 'No matching Polymarket market found for this fight.' : 'No matching Polymarket market found for this game.')); return; }
    get('/api/wallet?cond=' + d.pm.cond).then(function (r) {
      if (ev !== cur.event) return; box.replaceChildren();
      (r.sides || []).forEach(function (sd) {
        box.appendChild(el('div', 'sub', sd.outcome + ': ' + usd(sd.total) + ' across ' + sd.count + ' wallets')); var rows = el('div', 'rows');
        sd.top.slice(0, 6).forEach(function (h) { var row = el('div'); var l = el('span', 'l', h.name); if (h.tracked) l.appendChild(el('div', 'small', h.rec ? 'Tracked. ' + r.cat + ' record ' + signed(h.rec.net) + (h.rec.n ? ' over ' + h.rec.n : '') : 'Tracked, no ' + r.cat + ' record')); add(row, l, el('span', 'r', usd(h.usd) + ' at ' + cents(h.avg))); rows.appendChild(row); });
        box.appendChild(rows);
      });
      if (!(r.sides || []).length) box.appendChild(el('div', 'small', 'No holders of $50 or more yet.'));
      box.appendChild(el('div', 'small', 'Polymarket holders of $50 or more on the winner market. Tracked means one of the graded whales from the Whales tab. Many big wallets hedge elsewhere.'));
    }).catch(function () { if (ev === cur.event) box.replaceChildren(el('div', 'small err', 'Could not load Polymarket wallets.')); });
  }
  // Above the chart: what the picked team can be sold and bought at right now, how much is bid, how old that is, and
  // the app's read. The age keeps counting between refreshes, and a quote the app could not refresh says so.
  function quoteStrip(d) {
    var box = $('dQuote'); if (!box || !d) return; box.replaceChildren(); var k = (cs.tk && Core.sideOf(d, cs.tk)) || cs.side || 'a'; var sd = d[k]; if (!sd) return;
    var sell = Core.sellable({ bid: sd.bid, ask: sd.ask, size: sd.bidSize }); var buy = Core.buyable({ bid: sd.bid, ask: sd.ask, askSize: sd.askSize }); var at = Core.stampMs(d.asOf);
    box.appendChild(el('b', '', last(sd.name) + ' on Kalshi'));
    box.appendChild(el('div', 'small', 'Read: ' + (d.read && d.read.title ? d.read.title : 'none')));
    box.appendChild(trio([['Sell now', sell.ok ? cents(sell.bid) : sell.why === 'crossed' ? 'Crossed' : 'No bid'], ['Bid size', sell.ok && has(sd.bidSize) ? Math.floor(sd.bidSize).toLocaleString() : '–'], ['Buy now', buy.ok ? (Core.onCent(buy.ask) ? cents(buy.ask) : c1(buy.ask)) : buy.why === 'crossed' ? 'Crossed' : buy.why === 'empty' ? 'None offered' : 'No ask']]));
    var note = buy.ok && has(sd.askSize) ? ' ' + Math.floor(sd.askSize).toLocaleString() + ' offered at the ask.' : buy.ok ? ' Size at the ask not known.' : buy.why === 'empty' ? ' Nothing is offered at the ask.' : '';
    var ageEl = el('div', 'small'); box.appendChild(ageEl);
    var tick = function () { var s = at === null ? null : Math.max(0, Math.round((Date.now() - at) / 1000)); var old = s === null || s > 45;
      ageEl.className = old ? 'flag' : 'small'; ageEl.replaceChildren(); if (old) ageEl.appendChild(icon('alert'));
      ageEl.appendChild(el('span', '', s === null ? 'This page did not say when these prices were read, so their age is not known. Check Kalshi before acting.' : old ? 'These prices are ' + (s < 120 ? s + ' seconds' : Math.round(s / 60) + ' minutes') + ' old and could not be refreshed. Check Kalshi before acting.' : 'Quote ' + (s < 5 ? 'just now' : s + 's ago') + (sell.ok && has(sd.bidSize) && sd.bidSize < 50 ? '. Thin: only ' + Math.floor(sd.bidSize) + ' bid at this price.' : '.') + note)); };
    tick(); clearInterval(cur.qTimer); cur.qTimer = setInterval(function () { if (!$('dQuote') || !box.isConnected || $('detailView').hidden) { clearInterval(cur.qTimer); return; } tick(); }, 5000);
  }
  function renderGame(d) {
    cur.d = d; read(d); calc(d); gHead(d); quoteStrip(d); chart(d); // the head is drawn after the calculator has settled which team is picked
    if (typeof sheetLive === 'function') sheetLive(d); // an open position sheet is shown what changed
    gameFolds(d.league === 'ufc'); fightMoney(d);
    if (d.league === 'ufc') { ['gdInj', 'gdFair', 'gdStr', 'gdForm'].forEach(function (id) { $(id).replaceChildren(); }); fightProps(d); }
    else { gInj(d); gFair(d); gLines(d); gStrength(d); gForm(d); }
    var cond = d.pm ? d.pm.cond : null; if (cur.pmCond !== cond) { cur.pmCond = cond; loadGameWallets(); }
    var s = $('dStatus'); s.replaceChildren(); add(s, document.createTextNode('Updated '), el('b', '', new Date(d.asOf).toLocaleTimeString()), document.createTextNode(' · refreshes every 10s'));
  }
  // An answer built before the one already on the page (answers can arrive out of order, and a cache can hand back an old one).
  var olderD = function (d) { var a = d && d.asOf ? Date.parse(d.asOf) : NaN; var b = cur.d && cur.d.event === (d && d.event) && cur.d.asOf ? Date.parse(cur.d.asOf) : NaN; return isFinite(a) && isFinite(b) && a < b; };
  function loadGame() {
    var ev = cur.event; if (!ev) return; var seq = cur.seq = (cur.seq || 0) + 1;
    get('/api/sports?league=' + cur.league + '&event=' + encodeURIComponent(ev)).then(function (d) { if (ev === cur.event && seq === cur.seq && !olderD(d)) { takeOne(d); renderGame(d); } })
      .catch(function (e) { if (ev === cur.event) $('dStatus').replaceChildren(el('span', 'err', e.message + (cur.d ? ' Showing the last data.' : ''))); });
  }
  function openGame(lg, ev) {
    leave();
    cur = { event: ev, kind: 'game', league: lg, srv: null, d: null, timers: [], aiText: null, pmCond: undefined };
    show('detailView'); detailKind(true); $('back').textContent = '‹ Back'; window.scrollTo(0, 0);
    DETAIL_BOXES.forEach(function (id) { $(id).replaceChildren(); });
    $('gdWal').replaceChildren(el('span', 'small', 'Loading wallets…')); $('dStatus').textContent = 'Loading…';
    loadGame();
    cur.timers.push(setInterval(function () { if (!document.hidden) loadGame(); }, DETAIL_MS));
    cur.timers.push(setInterval(function () { if (!document.hidden) loadGameWallets(); }, WHALE_MS));
  }

  // ---------- detail ----------
  var cur = { event: null, srv: null, d: null, timers: [], aiText: null };

  function head(d) {
    var box = $('dHead'); box.replaceChildren();
    var top = el('div', 'top');
    var sc = d.score; var st = { event: d.event, a: d.a, b: d.b, state: d.state, since: d.since, inWindow: d.inWindow, set1: d.set1, pm: sc };
    add(top, el('span', 'tour', [d.tournament || d.tour, d.surface].filter(Boolean).join(' · ')), el('span', 'chip' + (d.inWindow ? ' window' : d.state !== 'upcoming' ? ' live' : ''), stateText(st)));
    add(box, top, playersGrid(d, sc && (sc.live || sc.ended) ? sc.sets : null, !!(sc && sc.live && !sc.ended)));
    var selT = cs.tk ? Core.sideOf(d, cs.tk) : null; var favA = selT ? selT === 'a' : !has(d.pre) || d.pre >= 0.5; var fk = favA ? 'a' : 'b'; var fn = last(d[fk].name); // the player picked on the page, or the favourite until one is
    var km = has(d.midA) ? (favA ? d.midA : 1 - d.midA) : null; var pmP = d.polymarket && d.polymarket.price ? d.polymarket.price[favA ? 0 : 1] : null;
    var mf = d.model.live ? (favA ? d.model.live.a : 1 - d.model.live.a) : has(d.model.rating) && d.state === 'upcoming' ? (favA ? d.model.rating : 1 - d.model.rating) : null;
    box.appendChild(trio([[fn + ', Kalshi price', cents(km)], [fn + ', Polymarket price', cents(pmP)], [fn + (d.model.live ? ', model estimate' : ', ratings estimate'), has(mf) ? pct0(mf) : '–']]));
    if (has(km) && has(pmP)) { var gapV = Math.abs(km - pmP); box.appendChild(el('div', 'small', gapV >= 0.04 ? 'Kalshi and Polymarket are ' + Math.round(gapV * 100) + '¢ apart. Fees on both sides cost about 3.5¢, so check both books before acting.' : 'Kalshi and Polymarket agree to within ' + Math.max(1, Math.round(gapV * 100)) + '¢. No cross-market gap here.')); }
    var bits = [];
    if (has(d.pre)) bits.push('Pre-match '  + last(d.a.name) + ' ' + cents(d.pre) + ' / ' + last(d.b.name) + ' ' + cents(1 - d.pre));
    bits.push('Kalshi volume ' + usd(d.volume).replace('$', '') + ' contracts');
    if (!sc) bits.push('No live score feed for this match');
    add(box, el('div', 'small', bits.join(' · ')), venueLinks(d, d.polymarket ? d.polymarket.slug : null));
  }

  function read(d) {
    var r = d.read; var v = el('div', 'verdict ' + r.level);
    add(v, el('b', 't', r.title));
    if (r.why && r.why.length) { var ul = el('ul'); r.why.forEach(function (w) { ul.appendChild(el('li', '', w)); }); v.appendChild(ul); }
    $('dRead').replaceChildren(v);
  }

  // What the next game, break point or set would do to the fair value, and the nearest way to 80¢.
  function pathsBox(d, box, A, B) {
    var P = d.paths; if (!P || !P.rows || !P.rows.length) return;
    var s = P.server, S = s === 'a' ? A : B, R = s === 'a' ? B : A;
    var name = { game_a: s ? (s === 'a' ? A + ' holds serve' : A + ' breaks serve') : A + ' wins the next game', game_b: s ? (s === 'b' ? B + ' holds serve' : B + ' breaks serve') : B + ' wins the next game',
      games2_a: A + ' wins the next two games', games2_b: B + ' wins the next two games', bp3: R + ' gets to 0–40 on ' + S + '’s serve', gp3: S + ' goes 40–0 up on serve', set_a: A + ' wins this set', set_b: B + ' wins this set' };
    box.appendChild(el('div', 'sub', 'What moves it from here'));
    var kv = el('div', 'kv'); add(kv, el('span', 'k', ''), el('span', 'h', A), el('span', 'h', B));
    var row = function (k, a) { add(kv, el('span', 'k', k), el('span', 'num', cents(a)), el('span', 'num', cents(1 - a))); };
    row('Now' + (d.points ? ', at ' + d.points.join('–') : ''), P.now);
    P.rows.forEach(function (r) { if (name[r.k]) row(name[r.k], r.a); });
    box.appendChild(kv);
    // nearest single step that takes each player to 80¢ on the model
    var order = ['gp3', 'bp3', 'game_a', 'game_b', 'games2_a', 'games2_b', 'set_a', 'set_b']; var lines = [];
    [['a', A], ['b', B]].forEach(function (x) {
      var cur0 = x[0] === 'a' ? P.now : 1 - P.now; if (cur0 >= 0.8 || cur0 < 0.25) return;
      var hit = null; order.forEach(function (k) { if (hit) return; var r = P.rows.filter(function (q) { return q.k === k; })[0]; if (!r) return; var v = x[0] === 'a' ? r.a : 1 - r.a; if (v >= 0.795 && v > cur0) hit = { k: k, v: v }; });
      lines.push(!hit ? x[1] + ' at ' + cents(cur0) + ' does not reach 80¢ from one game or this set alone.' : hit.v >= 0.995 ? x[1] + ' at ' + cents(cur0) + ' only gets past 80¢ by winning the match from here.' : x[1] + ' at ' + cents(cur0) + ' gets to 80¢ if ' + name[hit.k] + ' (' + cents(hit.v) + ').');
    });
    if (lines.length) { var v = el('div', 'verdict'); var ul = el('ul'); ul.style.marginTop = '0'; lines.forEach(function (t) { ul.appendChild(el('li', '', t)); }); v.appendChild(ul); box.appendChild(v); }
    box.appendChild(el('div', 'small', 'Model values from the score' + (s ? '' : ', averaged over who serves because the server is not set') + '. They show how far each event should move the price, not how likely it is.' + (d.points ? '' : ' With a live point feed this updates on every point.')));
  }
  function modelBox(d) {
    var box = $('dModel'); box.replaceChildren(); var m = d.model;
    var A = last(d.a.name), B = last(d.b.name);
    if (m.live) {
      var g = el('div', 'big2');
      [['a', m.live.a], ['b', 1 - m.live.a]].forEach(function (x) {
        var ask = d[x[0]].ask; var cell = el('div');
        add(cell, el('div', 'v ' + (x[0] === 'a' ? 'ca' : 'cb'), cents(x[1])), el('div', 'l', (x[0] === 'a' ? A : B) + ' fair · ask ' + cents(ask) + (has(ask) ? ' · gap ' + ((x[1] - ask) * 100 >= 0 ? '+' : '−') + Math.abs((x[1] - ask) * 100).toFixed(1) + '¢' : '')));
        g.appendChild(cell);
      });
      add(box, g, el('div', 'small', 'From the live score with a point-by-point model. Starting point: ' + m.live.basis + '. Gap is before fees. Mid-set numbers tend to run about 3¢ high for the player ahead.'));
      var seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Who is serving');
      [[null, cur.auto ? 'From live feed' : 'Server unknown'], ['a', A + ' serving'], ['b', B + ' serving']].forEach(function (o) {
        var b = el('button', '', o[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(cur.srv === o[0]));
        b.addEventListener('click', function () { cur.srv = o[0]; loadDetail(); }); seg.appendChild(b);
      });
      box.appendChild(seg);
      pathsBox(d, box, A, B);
    } else {
      add(box, el('div', 'small', d.state === 'upcoming' ? 'The live fair value starts when the match does.' : d.score ? 'No live fair value for this state.' : 'No live score for this match, so no point-by-point fair value.'));
    }
    var kv = el('div', 'kv');
    add(kv, el('span', 'k', ''), el('span', 'h', A), el('span', 'h', B));
    var row = function (k, a, b) { add(kv, el('span', 'k', k), el('span', 'num', a), el('span', 'num', b)); };
    if (m.rule) row('After set 1 (Kalshi history, n=' + m.rule.n + ')', cents(m.rule.a), cents(m.rule.b));
    if (has(m.rating)) row('Ratings only, pre-match (to ' + m.through + ')', cents(m.rating), cents(1 - m.rating));
    if (has(d.pre)) row('Kalshi pre-match price', cents(d.pre), cents(1 - d.pre));
    if (kv.children.length > 3) box.appendChild(kv);
  }

  function chart(d) {
    var box = $('dChart'); box.replaceChildren();
    var pts = d.chart || [];
    // The chart follows the team picked on the page (the same one the quote strip and the calculator show). Until one is picked, the favourite.
    var kSel = cs.tk ? Core.sideOf(d, cs.tk) : null; var favA = kSel ? kSel === 'a' : has(d.favA) ? d.favA : (!has(d.pre) || d.pre >= 0.5); var who = favA ? d.a : d.b;
    var f = function (v) { return favA ? v : 1 - v; };
    var mv = function (x) { return !has(x) ? '–' : (f(x) - (favA ? 0 : 1) >= 0 ? '+' : '−') + Math.abs(Math.round(x * 100)) + '¢'; };
    var g = el('div', 'kv'); g.style.gridTemplateColumns = 'repeat(3, 1fr)';
    [['5 min', d.move.m5], ['15 min', d.move.m15], ['60 min', d.move.m60]].forEach(function (x) {
      var cell = el('div', 'mv'); add(cell, el('b', '', mv(x[1])), el('span', 'small', 'last ' + x[0])); g.appendChild(cell);
    });
    add(box, el('div', 'small', last(who.name) + ' price on Kalshi'), g);
    if (pts.length < 3) { add(box, el('div', 'small', 'Not enough price history yet.')); return; }
    var W = 600, H = 190, L = 34, R = 44, T = 10, Bm = 22;
    var ys = pts.map(function (p) { return f(p[1]); });
    var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys);
    if (has(d.pre)) { lo = Math.min(lo, f(d.pre)); hi = Math.max(hi, f(d.pre)); }
    lo = Math.max(0, Math.floor(lo * 20) / 20 - 0.0001); hi = Math.min(1, Math.ceil(hi * 20) / 20 + 0.0001); if (hi - lo < 0.1) { hi = Math.min(1, hi + 0.05); lo = Math.max(0, lo - 0.05); }
    var t0 = pts[0][0], t1 = pts[pts.length - 1][0];
    var X = function (t) { return L + (W - L - R) * (t - t0) / Math.max(1, t1 - t0); };
    var Y = function (v) { return T + (H - T - Bm) * (1 - (v - lo) / (hi - lo)); };
    var NS = 'http://www.w3.org/2000/svg';
    var s = function (tag, at, text) { var e = document.createElementNS(NS, tag); for (var k in at) e.setAttribute(k, at[k]); if (text) e.textContent = text; return e; };
    var svg = s('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img', 'aria-label': last(who.name) + ' price over the last ' + Math.round((t1 - t0) / 60) + ' minutes, now ' + cents(ys[ys.length - 1]) });
    [lo, (lo + hi) / 2, hi].forEach(function (v) {
      svg.appendChild(s('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: 'var(--line)', 'stroke-width': 1 }));
      svg.appendChild(s('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end', 'font-size': 12, fill: 'var(--muted)' }, Math.round(v * 100) + '¢'));
    });
    if (has(d.pre)) {
      svg.appendChild(s('line', { x1: L, x2: W - R, y1: Y(f(d.pre)), y2: Y(f(d.pre)), stroke: 'var(--muted)', 'stroke-width': 1, 'stroke-dasharray': '4 4' }));
    }
    var marks = [];
    if (d.score && d.score.start) marks.push([Date.parse(d.score.start) / 1000, 'start']);
    if (d.set1 && d.set1.ended) marks.push([d.set1.ended, 'set 1 over']);
    marks.forEach(function (mk) {
      if (mk[0] <= t0 || mk[0] >= t1) return;
      svg.appendChild(s('line', { x1: X(mk[0]), x2: X(mk[0]), y1: T, y2: H - Bm, stroke: 'var(--muted)', 'stroke-width': 1, 'stroke-dasharray': '2 3' }));
      svg.appendChild(s('text', { x: X(mk[0]), y: H - 6, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--muted)' }, mk[1]));
    });
    svg.appendChild(s('polyline', { points: pts.map(function (p) { return X(p[0]).toFixed(1) + ',' + Y(f(p[1])).toFixed(1); }).join(' '), fill: 'none', stroke: favA ? 'var(--pa)' : 'var(--pb)', 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    var ly = Y(ys[ys.length - 1]);
    svg.appendChild(s('circle', { cx: X(t1), cy: ly, r: 4, fill: favA ? 'var(--pa)' : 'var(--pb)' }));
    svg.appendChild(s('text', { x: X(t1) + 8, y: ly + 5, 'font-size': 14, 'font-weight': 600, fill: 'var(--fg)' }, cents(ys[ys.length - 1])));
    svg.appendChild(s('text', { x: L, y: H - 6, 'font-size': 11, fill: 'var(--muted)' }, clock(t0)));
    svg.appendChild(s('text', { x: W - R, y: H - 6, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--muted)' }, clock(t1)));
    box.appendChild(svg);
    if (has(d.pre)) box.appendChild(el('div', 'small', 'Dashed line: pre-match price ' + cents(f(d.pre)) + (d.preSure === false ? ', provisional: the start time is an estimate until the score feed confirms it.' : '.')));
  }

  function legend(d) {
    var l = el('div', 'legend');
    [['a', d.a.name], ['b', d.b.name]].forEach(function (x) { var s = el('span'); var i = el('i'); i.style.background = 'var(--p' + x[0] + ')'; add(s, i, document.createTextNode(x[1])); l.appendChild(s); });
    return l;
  }
  function split(label, a, b, extraA, extraB) {
    var w = el('div', 'split'); var tot = a + b;
    var lab = el('div', 'lab'); add(lab, el('span', '', label), el('span', '', tot > 0 ? Math.round(100 * Math.max(a, b) / tot) + '% ' + (a >= b ? 'left' : 'right') : 'none'));
    var bar = el('div', 'bar'); var ia = el('i', 'a'); var ib = el('i', 'b');
    ia.style.width = (tot > 0 ? 100 * a / tot : 0) + '%'; ib.style.width = (tot > 0 ? 100 * b / tot : 0) + '%'; add(bar, ia, ib);
    var amt = el('div', 'amt'); add(amt, el('span', 'ca', usd(a) + (extraA || '')), el('span', 'cb', usd(b) + (extraB || '')));
    return add(w, lab, bar, amt);
  }
  function sideSplit(label, a, b, d, extraA, extraB) {
    var w = split(label, a, b, extraA, extraB); var tot = a + b;
    w.firstChild.lastChild.textContent = tot > 0 ? Math.round(100 * Math.max(a, b) / tot) + '% ' + last(a >= b ? d.a.name : d.b.name) : 'none';
    return w;
  }

  function flow(d) {
    var box = $('dFlow'); box.replaceChildren(); var f = d.flow;
    if (!f || !f.trades) { box.appendChild(el('div', 'small', 'No trades yet.')); return; }
    add(box, legend(d), sideSplit('Taker buys, last 5 min', f.m5.a, f.m5.b, d), sideSplit('Last 15 min', f.m15.a, f.m15.b, d));
    if (f.m60.covered) box.appendChild(sideSplit('Last 60 min', f.m60.a, f.m60.b, d));
    else if (f.since) box.appendChild(sideSplit('Since ' + clock(f.since) + ' (last ' + f.trades + ' trades)', f.all.a, f.all.b, d));
    if (f.big && f.big.length) {
      add(box, el('div', 'small', 'Biggest recent single trades ($2k+)'));
      var rows = el('div', 'rows');
      f.big.forEach(function (t) { var r = el('div'); add(r, add(el('span', 'l'), el('span', t.side === 'a' ? 'ca' : 'cb', last(d[t.side].name)), document.createTextNode(' at ' + cents(t.price))), el('span', 'r', usd(t.usd) + ' · ' + clock(t.t))); rows.appendChild(r); });
      box.appendChild(rows);
    }
    box.appendChild(el('div', 'small', 'Who is hitting the ask. It shows urgency, not who is right.'));
  }

  function whales(d, w) {
    var box = $('dWhales'); box.replaceChildren();
    if (!w || w.none) { box.appendChild(el('div', 'small', 'Polymarket does not list this match, so there is no wallet data.')); return; }
    var g = w.groups; var n = function (x) { return ' · ' + x + 'w'; };
    add(box, legend(d));
    var rows = [['Wallets winning at tennis lately', g.winner], ['Wallets losing at tennis lately', g.loser], ['About break-even at tennis', g.flat], ['Little tennis history', g.thin], ['Smaller wallets, not graded', g.rest]];
    rows.forEach(function (r) { if (r[1][2] + r[1][3] > 0) box.appendChild(sideSplit(r[0], r[1][0], r[1][1], d, n(r[1][2]), n(r[1][3]))); });
    add(box, el('div', 'small', 'Largest net positions and each wallet\'s recent tennis record'));
    var t = el('div', 'rows');
    (w.rows || []).forEach(function (p) {
      var r = el('div'); var l = el('span', 'l');
      add(l, el('span', p.side === 'a' ? 'ca' : 'cb', last(d[p.side].name)), document.createTextNode(' · ' + p.name + (p.hedged ? ' (both sides)' : '')));
      var tn = p.tennis; var rec = !tn || !tn.matches ? 'No tennis in recent history' : 'Tennis ' + signed(tn.net) + ' over ' + tn.matches + ' matches, won ' + Math.round(100 * tn.won / tn.matches) + '%';
      add(l, el('div', 'small', rec + (has(p.lifetime) ? ' · all markets ' + signed(p.lifetime) : '')));
      add(r, l, el('span', 'r', usd(p.usd) + ' at ' + cents(p.avg))); t.appendChild(r);
    });
    box.appendChild(t);
    box.appendChild(el('div', 'small', 'Each wallet is netted across both players. The ' + w.graded + ' biggest of ' + w.counted + ' wallets with $' + w.minStake + '+ are graded on tennis match bets in their last 2,000 closed positions, after fees and counting losing bets they never redeemed. Winning or losing means at least $2k either way over 15+ matches. Lifetime profit in other sports says nothing about tennis. Updated ' + new Date(w.asOf).toLocaleTimeString() + '.'));
  }

  function form(d, f) {
    var box = $('dForm'); box.replaceChildren();
    if (!f) { box.appendChild(el('div', 'small', 'No results found.')); return; }
    ['a', 'b'].forEach(function (k) {
      var p = f[k]; var hd = el('div', 'top');
      var wl = el('span', 'wl'); p.results.slice().reverse().forEach(function (r) { wl.appendChild(el('i', r.won ? 'w' : 'x', r.won ? 'W' : 'L')); });
      add(hd, el('b', k === 'a' ? 'ca' : 'cb', d[k].name), el('span', 'small', p.results.length ? p.w + '-' + p.l + ' in the last ' + p.results.length + ', streak ' + p.streak : 'no recent matches on Kalshi'));
      add(box, hd, p.results.length ? wl : null);
      if (p.threeSet) box.appendChild(el('div', 'small', 'Three-set matches in that run: won ' + p.threeSet.won + ' of ' + p.threeSet.played + '.'));
      var rows = el('div', 'rows');
      p.results.slice(0, 6).forEach(function (r) { var x = el('div'); var l = el('span', 'l', (r.won ? 'Beat ' : 'Lost to ') + r.vs); l.appendChild(el('div', 'small', (r.tournament || '').replace(/^(ATP|WTA) /, '').slice(0, 34) + ', ' + day(r.t))); add(x, l, el('span', 'r ' + (r.won ? 'up' : 'down'), r.score || (r.won ? 'won' : 'lost'))); rows.appendChild(x); });
      if (p.results.length) box.appendChild(rows);
    });
    box.appendChild(el('div', 'small', 'Last 75 days from settled Kalshi markets, oldest on the left. Scores from Polymarket where it listed the match.'));
    var hb = $('dH2h'); hb.replaceChildren(); var h = f.h2h || { wins: [0, 0], meetings: [] };
    if (!h.meetings.length) { hb.appendChild(el('div', 'small', 'No meetings on record since ' + (h.since || 2015) + '. Lower-level pairings are not all covered.' + (h.missing ? ' The history table failed to load.' : ''))); return; }
    var g = el('div', 'big2');
    ['a', 'b'].forEach(function (k, i) { var c = el('div'); add(c, el('div', 'v ' + (k === 'a' ? 'ca' : 'cb'), String(h.wins[i])), el('div', 'l', last(d[k].name) + ' wins')); g.appendChild(c); });
    var rows2 = el('div', 'rows');
    h.meetings.forEach(function (x) { var r = el('div'); var l = el('span', 'l'); add(l, el('span', x.winner === 'a' ? 'ca' : 'cb', last(d[x.winner].name)), document.createTextNode(' won')); l.appendChild(el('div', 'small', x.tournament + (x.surface ? ', ' + x.surface : '') + ', ' + new Date(x.t * 1000).toLocaleDateString([], { month: 'short', year: 'numeric' }))); add(r, l, el('span', 'r', x.score || '')); rows2.appendChild(r); });
    add(hb, g, rows2, el('div', 'small', 'Tour-level meetings since ' + h.since + '. Latest ' + h.meetings.length + ' shown.'));
  }

  function stats(d) {
    var box = $('dStats'); box.replaceChildren(); var a = d.stats.a, b = d.stats.b;
    if (!a && !b) { box.appendChild(el('div', 'small', 'Neither player is in the ratings table.')); return; }
    var kv = el('div', 'kv'); add(kv, el('span', 'k', ''), el('span', 'h', last(d.a.name)), el('span', 'h', last(d.b.name)));
    var row = function (k, fa) { add(kv, el('span', 'k', k), el('span', 'num', a ? fa(a) : '–'), el('span', 'num', b ? fa(b) : '–')); };
    row('Rating, all surfaces', function (p) { return String(p.elo); });
    row('Rating on ' + d.surface, function (p) { return has(p.surf) ? p.surf + ' (' + p.surfN + ')' : '–'; });
    row('Record, 12 months', function (p) { return p.w + '-' + p.l; });
    row('Serve points won', function (p) { return pct(p.sv); });
    row('Return points won', function (p) { return pct(p.rt); });
    var frac = function (x) { return x && x[1] ? Math.round(100 * x[0] / x[1]) + '% of ' + x[1] : '–'; };
    row('Wins after taking set 1', function (p) { return p.pt ? frac(p.pt.s1w) : '–'; });
    row('Comes back after losing set 1', function (p) { return p.pt ? frac(p.pt.s1l) : '–'; });
    row('Deciding sets won', function (p) { return p.pt ? frac(p.pt.dec) : '–'; });
    row('Tiebreaks won', function (p) { return p.pt ? frac(p.pt.tb) : '–'; });
    add(box, kv, el('div', 'small', 'Set patterns cover the two years to ' + d.model.through + '. Tour-level data to ' + d.model.through + '. Nothing newer is free, so treat these as background, not current form.' + (has(d.model.rating) ? ' Ratings alone make it ' + last(d.a.name) + ' ' + cents(d.model.rating) + '.' : '')));
  }

  function ai() {
    var box = $('dAi'); box.replaceChildren();
    if (cur.aiText) { add(box, el('div', 'ai', cur.aiText)); }
    var b = el('button', 'go', cur.aiText ? 'Write it again' : 'Write analysis'); b.type = 'button';
    b.addEventListener('click', function () {
      b.disabled = true; b.textContent = 'Writing…'; var ev = cur.event;
      get('/api/ai?event=' + encodeURIComponent(ev)).then(function (r) {
        if (ev !== cur.event) return;
        if (r.off) { box.replaceChildren(el('div', 'small', 'Off. Add ANTHROPIC_API_KEY to this project in Vercel to get a Claude write-up here. The read at the top works without it.')); return; }
        cur.aiText = r.text || 'No text came back.'; ai();
      }).catch(function (e) { if (ev !== cur.event) return; b.disabled = false; b.textContent = 'Try again'; box.appendChild(el('div', 'small err', e.message)); });
    });
    add(box, b, cur.aiText ? null : el('div', 'small', 'Claude reads everything on this page and writes a short verdict. Runs only when you tap.'));
  }

  function renderDetail(d) {
    if (cur.kind === 'game') return;
    cur.d = d; if (typeof sheetLive === 'function') sheetLive(d);
    var ff = d.score && d.score.live ? feedFor(d, d.score.sets) : null; var auto = ff ? ff.server : null; var ap = ff && ff.points && auto ? ff.points.join('-') : null;
    if (auto !== (cur.auto || null) || ap !== (cur.autoPts || null)) { cur.auto = auto; cur.autoPts = ap; cur.autoAt = ff && ff.fresh ? ff.at : null; if (!cur.srv) { loadDetail(); } }
    head(d); read(d); calc(d); head(d); quoteStrip(d); modelBox(d); chart(d); flow(d); stats(d); // drawn again once the calculator has settled which player is picked
    var hb = $('dHist'); hb.replaceChildren();
    if (d.history && d.history.length) { var ul = el('ul', 'plain'); d.history.forEach(function (t) { ul.appendChild(el('li', '', t)); }); add(hb, ul, el('div', 'small', 'From ' + d.historyN + ' settled Kalshi matches this year and tour results since 2011. These are base rates for the spot, not a prediction for this match.')); }
    else hb.appendChild(el('div', 'small', 'No matching history for this spot.'));
    var s = $('dStatus'); s.replaceChildren(); add(s, document.createTextNode('Updated '), el('b', '', new Date(d.asOf).toLocaleTimeString()), document.createTextNode(' · refreshes every 10s'));
    if (cur.whales !== undefined) whales(d, cur.whales);
    if (cur.form !== undefined) form(d, cur.form);
  }
  function loadDetail() {
    var ev = cur.event; if (!ev) return;
    if (cur.kind === 'game') { loadGame(); return; }
    var sv = cur.srv || cur.auto; var seq = cur.seq = (cur.seq || 0) + 1; // a slower, older answer must not overwrite a newer one
    var fromFeed = !cur.srv && !!cur.auto; // the point feed named the server; its score goes along with the time it was true
    get('/api/match?event=' + encodeURIComponent(ev) + (sv ? '&srv=' + sv : '') + (fromFeed ? '&auto=1' : '') + (fromFeed && cur.autoPts && cur.autoAt ? '&pts=' + encodeURIComponent(cur.autoPts) + '&pat=' + cur.autoAt : '')).then(function (d) { if (ev === cur.event && seq === cur.seq && !olderD(d)) { takeOne(d); renderDetail(d); } })
      .catch(function (e) { if (ev === cur.event) $('dStatus').replaceChildren(el('span', 'err', e.message + (cur.d ? ' Showing the last data.' : ''))); });
  }
  function loadWhales() {
    var ev = cur.event; if (!ev) return;
    get('/api/whales?event=' + encodeURIComponent(ev)).then(function (w) { if (ev !== cur.event) return; cur.whales = w; if (cur.d) whales(cur.d, w); })
      .catch(function () { if (ev === cur.event && cur.whales === undefined) $('dWhales').replaceChildren(el('div', 'small err', 'Could not load Polymarket wallets. Will retry.')); });
  }
  function loadForm() {
    var ev = cur.event; if (!ev) return;
    get('/api/form?event=' + encodeURIComponent(ev)).then(function (f) { if (ev !== cur.event) return; cur.form = f; if (cur.d) form(cur.d, f); })
      .catch(function () { if (ev === cur.event) $('dForm').replaceChildren(el('div', 'small err', 'Could not load results.')); });
  }


  // ---------- whales tab ----------
  var wb = { filter: 'strong', data: null, kalshi: null, prev: 0, shown: 30, timers: [] };
  var ago = function (t) { if (!t) return ''; var s = Math.max(0, Date.now() / 1000 - t); return s < 3600 ? Math.max(1, Math.round(s / 60)) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago'; };
  var recText = function (c) { return signed(c.net) + (c.n ? ' over ' + c.n + ' markets' : '') + ' (' + (c.roi >= 0 ? '+' : '−') + Math.abs(c.roi * 100).toFixed(1) + '%)'; };
  function trio(pairs) { var t = el('div', 'trio'); pairs.forEach(function (x) { var c = el('div'); add(c, el('span', '', x[0]), el('b', x[2] || '', x[1])); t.appendChild(c); }); return t; }
  function betCard(b, d, withName) {
    var c = el('button', 'bet'); c.type = 'button'; var w = d.whales[b.who];
    var who = el('div', 'who'); add(who, el('b', '', withName ? w.name : b.cat), el('span', '', ago(b.last)));
    var diff = b.cur - b.avg;
    add(c, withName ? el('span', 'av', w.name.replace(/^0x/, '').charAt(0)) : null, who, el('div', 'bet-t', b.outcome), el('div', 'sub', b.title),
      trio([['Size', usd(b.usd)], ['Paid', cents(b.avg)], ['Now', cents(b.cur), Math.abs(diff) < 0.005 ? '' : diff > 0 ? 'up' : 'down']]));
    if (!withName) { who.style.gridColumn = '1 / -1'; c.children[1].style.gridColumn = '1 / -1'; }
    var foot = el('div', 'foot');
    foot.appendChild(el('span', 'chip' + (b.grade === 'strong' ? ' good' : b.grade === 'weak' ? ' bad' : ''), b.rec ? b.cat + ' record ' + signed(b.rec.net) + (b.rec.n ? ' over ' + b.rec.n : '') : b.cat + ', no graded record'));
    if (b.first && wb.prev && b.first > wb.prev) foot.appendChild(el('span', 'chip window', 'New'));
    if (pins[b.cond]) foot.appendChild(el('span', 'chip', 'Pinned'));
    c.appendChild(foot);
    c.addEventListener('click', function () { openSheet(b, d); });
    return c;
  }

  // ---------- action sheet for one bet ----------
  var pins = {}; try { pins = JSON.parse(localStorage.getItem('ce-pins') || '{}') || {}; } catch (e) { pins = {}; }
  var sheetKey = 0;
  var sheetLive = null; // the open position sheet's "the matchup has been refreshed" (see tradeSheet); null when none is open
  // The sheet is a dialog: it is named after its heading, has a Close button, keeps the keyboard inside it while it is
  // open (Tab goes round, Escape closes), and gives the focus back to whatever opened it. It also closes whenever the
  // page moves to another matchup or tab: left open, its Save went on to record a position under a screen that no
  // longer showed that game.
  var sheetFrom = null;
  function closeSheet() { sheetKey++; sheetLive = null; var sh = $('sheet'); var was = sh.hidden === false; sh.classList.remove('on'); $('scrim').hidden = true; setTimeout(function () { if (!sh.classList.contains('on')) sh.hidden = true; }, 240);
    var back = sheetFrom; sheetFrom = null; if (was && back && typeof back.focus === 'function' && document.contains && document.contains(back)) { try { back.focus(); } catch (e) {} } }
  function sheetShell(title, sub, back) {
    var box = $('sheetIn'); box.replaceChildren(); box.appendChild(el('div', 'grab'));
    var x = el('button', 'x-close', 'Close'); x.type = 'button'; x.setAttribute('aria-label', 'Close: ' + title); x.addEventListener('click', closeSheet); box.appendChild(x);
    if (back) { var bk = el('button', 'back x', '‹ Back'); bk.type = 'button'; bk.addEventListener('click', back); box.appendChild(bk); }
    var h = el('h3', '', title); h.id = 'sheetTitle'; h.tabIndex = -1; add(box, h, sub ? el('div', 'small', sub) : null);
    return box;
  }
  function act(rows, label, fn, href) {
    var r = href ? el('a') : el('button'); if (href) { r.href = href; r.target = '_blank'; r.rel = 'noopener'; } else { r.type = 'button'; r.addEventListener('click', fn); }
    r.appendChild(el('span', 'l', label)); rows.appendChild(r);
  }
  function openSheet(b, d) {
    var w = d.whales[b.who]; var menu = function () { openSheet(b, d); };
    var box = sheetShell(w.name + ' on ' + b.outcome, b.title);
    box.appendChild(trio([['Size', usd(b.usd)], ['Paid', cents(b.avg)], ['Now', cents(b.cur)]]));
    var rows = el('div', 'rows');
    act(rows, 'Their trades in this market', function () { sheetTrades(b, w, menu); });
    act(rows, 'Who else holds this market', function () { sheetHolders(b, menu); });
    act(rows, 'Where ' + w.name + ' wins and loses', function () { sheetProfile(b.w, w.name, menu); });
    act(rows, 'Their latest trades anywhere', function () { sheetProfile(b.w, w.name, menu, true); });
    act(rows, 'Open the event on Polymarket', null, 'https://polymarket.com/event/' + encodeURIComponent(b.slug));
    act(rows, 'Open their Polymarket profile', null, 'https://polymarket.com/profile/' + b.w);
    act(rows, pins[b.cond] ? 'Unpin this market' : 'Pin this market', function () {
      // (the pins as they are stored now, not as this tab remembers them: see freshW)
      try { var now0 = JSON.parse(localStorage.getItem('ce-pins') || '{}'); if (now0 && typeof now0 === 'object' && !Array.isArray(now0)) pins = now0; } catch (e) { /* this tab's copy stands */ }
      if (pins[b.cond]) delete pins[b.cond]; else pins[b.cond] = 1; try { localStorage.setItem('ce-pins', JSON.stringify(pins)); } catch (e) {} renderWhales(); openSheet(b, d); });
    act(rows, 'Copy wallet address', function (ev) { var t = ev.currentTarget.firstChild; var done = function () { t.textContent = 'Copied ' + b.w.slice(0, 8) + '…'; }; if (navigator.clipboard) navigator.clipboard.writeText(b.w).then(done, function () { t.textContent = b.w; }); else t.textContent = b.w; });
    box.appendChild(rows);
    var cl = el('button', 'go', 'Close'); cl.type = 'button'; cl.addEventListener('click', closeSheet); box.appendChild(cl);
    var sh = $('sheet'); sh.hidden = false; $('scrim').hidden = false; sh.scrollTop = 0; requestAnimationFrame(function () { sh.classList.add('on'); });
  }
  function sheetLoad(title, sub, back, url, render) {
    var key = ++sheetKey; var box = sheetShell(title, sub, back); var hold = el('div', 'small', 'Loading…'); box.appendChild(hold);
    get(url).then(function (r) { if (key !== sheetKey) return; hold.remove(); render(box, r); })
      .catch(function (e) { if (key === sheetKey) hold.textContent = 'Could not load this (' + e.message + '). Go back and try again.'; });
  }
  function tradeRows(list, withTitle) {
    var rows = el('div', 'rows');
    list.forEach(function (t) { var r = el('div'); var l = el('span', 'l', (t.side === 'SELL' ? 'Sold ' : 'Bought ') + t.outcome); if (withTitle) l.appendChild(el('div', 'small', t.title + ' · ' + t.cat)); add(r, l, el('span', 'r', usd(t.usd) + ' at ' + cents(t.price) + ' · ' + ago(t.t))); rows.appendChild(r); });
    return rows;
  }
  function sheetTrades(b, w, back) {
    sheetLoad(w.name + ' in this market', b.title, back, '/api/wallet?w=' + b.w + '&cond=' + b.cond, function (box, r) {
      if (!r.here.length) { box.appendChild(el('div', 'small', 'No trades found for this market.')); return; }
      var buys = {}; r.here.forEach(function (t) { if (t.side === 'BUY') buys[t.outcome] = (buys[t.outcome] || 0) + t.usd; });
      var ks = Object.keys(buys); if (ks.length > 1) box.appendChild(el('div', 'verdict watch', 'They bought both sides here: ' + ks.map(function (k) { return usd(buys[k]) + ' on ' + k; }).join(', ') + '. That is hedging or market making, not a one-way view.'));
      add(box, el('div', 'small', 'Latest ' + r.here.length + ' fills, newest first'), tradeRows(r.here, false));
    });
  }
  function sheetHolders(b, back) {
    sheetLoad('Who holds this market', b.title, back, '/api/wallet?cond=' + b.cond, function (box, r) {
      r.sides.forEach(function (sd) {
        add(box, el('h2', '', sd.outcome + ': ' + usd(sd.total) + ' across ' + sd.count + ' wallets'));
        var rows = el('div', 'rows');
        sd.top.forEach(function (h) { var row = el('div'); var l = el('span', 'l', h.name); if (h.tracked) l.appendChild(el('div', 'small', h.rec ? 'Tracked. ' + r.cat + ' record ' + signed(h.rec.net) + (h.rec.n ? ' over ' + h.rec.n : '') : 'Tracked, no ' + r.cat + ' record')); add(row, l, el('span', 'r', usd(h.usd) + ' at ' + cents(h.avg))); rows.appendChild(row); });
        box.appendChild(rows);
      });
      box.appendChild(el('div', 'small', 'Holders of $50 or more, by current value.' + (r.partial ? ' Very large market, so the list may be cut short.' : '')));
    });
  }
  function sheetProfile(wallet, name, back, tradesFirst) {
    sheetLoad(name, tradesFirst ? 'Latest trades in any market' : 'Category record', back, '/api/wallet?w=' + wallet, function (box, r) {
      box.appendChild(trio([['All time', has(r.pnl) ? signed(r.pnl) : 'n/a', r.pnl >= 0 ? 'up' : 'down'], ['Last 30 days', has(r.month) ? signed(r.month) : 'n/a', r.month >= 0 ? 'up' : 'down'], ['Volume', has(r.volume) ? usd(r.volume) : 'n/a']]));
      var cats = function () {
        if (!r.cats) { box.appendChild(el('div', 'small', 'This wallet is not one of the tracked ones, so there is no category record for it yet.')); return; }
        var rows = el('div', 'rows');
        r.cats.forEach(function (c) { var row = el('div'); add(row, add(el('span', 'l'), el('span', 'chip' + (c.grade === 'strong' ? ' good' : c.grade === 'weak' ? ' bad' : ''), c.k), document.createTextNode(c.n ? '  ' + c.n + ' markets' : '')), el('span', 'r ' + (c.net >= 0 ? 'up' : 'down'), signed(c.net) + ' (' + (c.roi >= 0 ? '+' : '−') + Math.abs(c.roi * 100).toFixed(1) + '%)')); rows.appendChild(row); });
        add(box, el('h2', '', 'By category'), rows);
        if (r.complete === false) box.appendChild(el('div', 'small', 'Graded on the most recent 20,000 positions only.'));
      };
      var trades = function () { add(box, el('h2', '', 'Latest trades'), r.recent.length ? tradeRows(r.recent.slice(0, 25), true) : el('div', 'small', 'No recent trades.')); };
      if (tradesFirst) { trades(); cats(); } else { cats(); trades(); }
    });
  }
  $('scrim').addEventListener('click', closeSheet);
  document.addEventListener('keydown', function (e) {
    var sh = $('sheet'); if (sh.hidden !== false) return;
    if (e.key === 'Escape') { closeSheet(); return; }
    if (e.key !== 'Tab' || !sh.querySelectorAll) return; // keep Tab inside the open sheet
    var f = Array.prototype.filter.call(sh.querySelectorAll('button, [href], input, select, textarea'), function (n) { return !n.disabled && n.offsetParent !== null; }); if (!f.length) return;
    var first = f[0], lastEl = f[f.length - 1]; var at = document.activeElement;
    if (e.shiftKey && (at === first || !sh.contains(at))) { e.preventDefault(); lastEl.focus(); } else if (!e.shiftKey && (at === lastEl || !sh.contains(at))) { e.preventDefault(); first.focus(); }
  });

  function renderWhales() {
    var d = wb.data; if (!d) return;
    var seg = $('wFilter'); seg.replaceChildren();
    [['strong', 'Best category'], ['weak', 'Worst category'], ['all', 'All bets'], ['pin', 'Pinned']].forEach(function (o) {
      var b = el('button', '', o[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(wb.filter === o[0]));
      b.addEventListener('click', function () { wb.filter = o[0]; wb.shown = 30; renderWhales(); }); seg.appendChild(b);
    });
    var list = d.bets.filter(function (b) { return wb.filter === 'all' || (wb.filter === 'pin' ? !!pins[b.cond] : b.grade === wb.filter); });
    var box = $('wBets'); box.replaceChildren();
    if (!list.length) box.appendChild(el('div', 'empty', wb.filter === 'pin' ? 'Nothing pinned. Tap a bet and choose Pin this market to keep it here.' : 'No open bets of $1k+ in this group right now.'));
    list.slice(0, wb.shown).forEach(function (b) { box.appendChild(betCard(b, d, true)); });
    if (list.length > wb.shown) { var m = el('button', 'go', 'Show ' + Math.min(30, list.length - wb.shown) + ' more'); m.type = 'button'; m.addEventListener('click', function () { wb.shown += 30; renderWhales(); }); box.appendChild(m); }
    var wl = $('wWhales'); var openNames = {}; wl.querySelectorAll('details[open]').forEach(function (x) { openNames[x.dataset.name] = 1; }); wl.replaceChildren();
    d.whales.forEach(function (w, k) {
      var c = el('details', 'card'); c.dataset.name = w.name; if (openNames[w.name]) c.open = true;
      var sm = el('summary'); var top = el('div', 'top');
      add(top, el('b', '', w.name), el('span', 'small', 'all time ' + signed(w.pnl) + (has(w.month) && Math.abs(w.month) >= 1000 ? ' · 30 days ' + signed(w.month) : '')));
      var ch = el('div', 'chips');
      w.strong.forEach(function (x) { ch.appendChild(el('span', 'chip good', x.k + ' ' + signed(x.net))); });
      w.weak.forEach(function (x) { ch.appendChild(el('span', 'chip bad', x.k + ' ' + signed(x.net))); });
      add(sm, top, ch, el('div', 'more', w.open ? w.open + ' open bets, ' + usd(w.openUsd) + (w.inStrong ? ' · ' + w.inStrong + ' in a strong category' : '') + ' ▾' : 'No open bets of $1k+'));
      c.appendChild(sm);
      var mine = d.bets.filter(function (b) { return b.who === k; });
      var inner = el('div', 'list'); inner.style.marginTop = '10px';
      w.strong.concat(w.weak).forEach(function (x) { inner.appendChild(el('div', 'small', x.k + ': ' + recText(x))); });
      if (!w.complete) inner.appendChild(el('div', 'small', 'Graded on the most recent 20,000 positions only.'));
      var pb = el('button', 'go', 'Record and latest trades'); pb.type = 'button'; pb.addEventListener('click', function () { sheetProfile(w.w, w.name, closeSheet); var sh = $('sheet'); sh.hidden = false; $('scrim').hidden = false; requestAnimationFrame(function () { sh.classList.add('on'); }); }); inner.appendChild(pb);
      mine.forEach(function (b) { inner.appendChild(betCard(b, d, false)); });
      c.appendChild(inner); wl.appendChild(c);
    });
    var s = $('wStatus'); s.replaceChildren();
    add(s, document.createTextNode('Updated '), el('b', '', new Date(d.asOf).toLocaleTimeString()), document.createTextNode(' · ' + d.whales.length + ' wallets · records built ' + d.built + ' · refreshes every minute'));
  }
  function renderKalshi() {
    var k = wb.kalshi; var box = $('wKalshi'); if (!k) return; box.replaceChildren();
    var nm = function (t) { var x = k.names[t]; return x ? (x.title + (x.sub && x.title.indexOf(x.sub) < 0 ? ' · ' + x.sub : '')) : t; };
    box.appendChild(el('div', 'small', k.visible + ' of the ' + k.scanned + ' accounts on Kalshi\'s profit leaderboards show their positions. These ' + k.profiles.length + ' are up $50k+ and active.'));
    k.profiles.forEach(function (p) {
      var c = el('details', 'card'); var sm = el('summary'); var top = el('div', 'top');
      add(top, el('b', '', p.nick), el('span', 'small', 'profit ' + signed(p.pnl)));
      var ch = el('div', 'chips');
      (p.cats || []).forEach(function (x) { ch.appendChild(el('span', 'chip good', x[0] + ' ' + signed(x[1]))); });
      if (!(p.cats || []).length) (p.top || []).forEach(function (x) { ch.appendChild(el('span', 'chip', 'trades ' + x)); });
      if (p.bot) ch.appendChild(el('span', 'chip bad', 'high frequency · ' + usd(p.markets).replace('$', '') + ' markets'));
      add(sm, top, ch, el('div', 'more', p.holdCount + ' open positions · last trade ' + (p.last ? ago(p.last) : 'not shown') + ' ▾'));
      c.appendChild(sm);
      var inner = el('div', 'rows'); inner.style.marginTop = '8px';
      if (p.trades.length) inner.appendChild(el('div', 'small', 'Latest trades of $100+'));
      p.trades.forEach(function (t) { var r = el('a'); r.href = 'https://kalshi.com/markets/' + encodeURIComponent(t.ticker.toLowerCase()); r.target = '_blank'; r.rel = 'noopener'; var l = el('span', 'l', t.side + ' on ' + nm(t.ticker) + (t.resting ? ' (resting order)' : '')); l.appendChild(el('div', 'small', usd(t.usd) + ' at ' + cents(t.avg) + ', ' + ago(t.t))); r.appendChild(l); inner.appendChild(r); });
      if (p.holds.length) inner.appendChild(el('div', 'small', 'Biggest open positions'));
      p.holds.forEach(function (h) { var r = el('a'); r.href = 'https://kalshi.com/markets/' + encodeURIComponent(h.ticker.toLowerCase()); r.target = '_blank'; r.rel = 'noopener'; var l = el('span', 'l', h.side + ' on ' + nm(h.ticker)); l.appendChild(el('div', 'small', usd(h.qty).replace('$', '') + ' contracts, ' + signed(h.pnl) + ' so far')); r.appendChild(l); inner.appendChild(r); });
      var kp = el('a'); kp.href = 'https://kalshi.com/ideas/profiles/' + encodeURIComponent(p.nick); kp.target = '_blank'; kp.rel = 'noopener'; kp.appendChild(el('span', 'l', 'Open ' + p.nick + ' on Kalshi')); inner.appendChild(kp);
      if (!p.trades.length && !p.holds.length) inner.appendChild(el('div', 'small', 'Nothing open and no recent trades of $100+.'));
      c.appendChild(inner); box.appendChild(c);
    });
  }
  function loadWhaleboard() {
    get('/api/whaleboard').then(function (d) { wb.data = d; renderWhales(); try { localStorage.setItem('ce-whales-seen', String(Math.floor(Date.now() / 1000))); } catch (e) {} })
      .catch(function (e) { $('wStatus').replaceChildren(el('span', 'err', 'Could not load whale bets (' + e.message + '). Retrying.')); });
    get('/api/kalshi-profiles').then(function (k) { wb.kalshi = k; renderKalshi(); })
      .catch(function () { if (!wb.kalshi) $('wKalshi').replaceChildren(el('div', 'empty', 'Could not load Kalshi profiles. Will retry.')); });
  }
  function openWhales() {
    try { wb.prev = wb.prev || parseInt(localStorage.getItem('ce-whales-seen') || '0', 10) || 0; } catch (e) { wb.prev = 0; }
    loadWhaleboard();
    wb.timers.push(setInterval(function () { if (!document.hidden) loadWhaleboard(); }, 60000));
  }

  var DETAIL_BOXES = ['dHead', 'dQuote', 'dRead', 'dCalc', 'dModel', 'dHist', 'dChart', 'dFlow', 'dStats', 'gdInj', 'gdFair', 'gdLines', 'gdStr', 'gdForm', 'gdWal'];
  var dtab = 'overview'; try { dtab = localStorage.getItem('ce-dtab') || 'overview'; } catch (e) {}
  // Which sections show: the ones for this kind of match that belong to the chosen tab.
  function detailKind(game) {
    if (['overview', 'scenarios', 'activity'].indexOf(dtab) < 0) dtab = 'overview';
    document.querySelectorAll('#detailView [data-tab]').forEach(function (e) { e.hidden = e.dataset.tab !== dtab || (game ? e.classList.contains('only-t') : e.classList.contains('only-g')); });
    var box = $('dTabs'); box.replaceChildren();
    [['overview', 'Overview'], ['scenarios', 'Scenarios'], ['activity', 'Activity']].forEach(function (o) {
      var b = el('button', '', o[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(dtab === o[0]));
      b.addEventListener('click', function () { dtab = o[0]; try { localStorage.setItem('ce-dtab', dtab); } catch (e) {} detailKind(cur.kind === 'game'); });
      box.appendChild(b);
    });
    paintSave();
  }
  // Everything a matchup page started, stopped in one place: its refresh timers and the quote-age ticker (which used to
  // be left running after the page had gone, one more for every matchup opened). Called on every change of page.
  function leave() { cur.timers.forEach(clearInterval); if (cur.qTimer) clearInterval(cur.qTimer); cur.timers = []; cur.qTimer = null; }
  function openDetail(ev) {
    leave();
    cur = { event: ev, srv: null, d: null, timers: [], aiText: null };
    show('detailView'); detailKind(false); $('back').textContent = '‹ Back'; window.scrollTo(0, 0);
    DETAIL_BOXES.forEach(function (id) { $(id).replaceChildren(); });
    $('dWhales').replaceChildren(el('span', 'small', 'Loading wallets…')); $('dForm').replaceChildren(el('span', 'small', 'Loading results…')); $('dH2h').replaceChildren(el('span', 'small', 'Loading meetings…'));
    $('dStatus').textContent = 'Loading…'; ai();
    loadDetail(); loadWhales(); loadForm();
    cur.timers.push(setInterval(function () { if (!document.hidden) loadDetail(); }, DETAIL_MS));
    cur.timers.push(setInterval(function () { if (!document.hidden) loadWhales(); }, WHALE_MS));
  }
  function show(view) {
    var beside = view === 'gameView' && typeof wide === 'function' && wide(); // the list of games stays next to the game that is open
    ['discoverView', 'detailView', 'whalesView', 'moneyView', 'watchView', 'positionsView', 'alertsView', 'gameView'].forEach(function (id) { var e = $(id); if (e) e.hidden = id !== view && !(beside && id === 'discoverView'); });
    document.body.classList.toggle('split', beside); if (view !== 'gameView' && typeof Desk !== 'undefined' && Desk) Desk.close();
    document.body.classList.toggle('on-detail', view === 'detailView'); // phones swap the tab bar for the action bar on a matchup
    var tab = { discoverView: 'tabD', gameView: 'tabD', whalesView: 'tabWh', moneyView: 'tabMo', watchView: 'tabWa', positionsView: 'tabP', alertsView: 'tabA' }[view];
    ['tabD', 'tabWa', 'tabP', 'tabA', 'tabWh', 'tabMo'].forEach(function (id) { if (id === tab) $(id).setAttribute('aria-current', 'page'); else $(id).removeAttribute('aria-current'); });
  }
  var place = {}; var lastList = ''; var prevHash;
  var backTo = function (h) { var y = place[h] || 0; requestAnimationFrame(function () { window.scrollTo(0, y); }); }; // return to where the list was left
  function route() {
    wb.timers.forEach(clearInterval); wb.timers = [];
    var h = location.hash === '#' ? '' : location.hash;
    if (h === '#journal') { location.replace('#positions'); return; }
    if (prevHash !== undefined && !/^#[mg]=/.test(prevHash)) place[prevHash] = window.scrollY;
    prevHash = h;
    var m = /^#m=(.+)$/.exec(location.hash); var gm = /^#g=(.+)$/.exec(location.hash);
    if (!m && !gm) lastList = h;
    if ($('sheet').hidden === false) closeSheet(); // a sheet belongs to the page it was opened on
    if (m) { var ev = decodeURIComponent(m[1]); var league = leagueOf(ev); if (league) openGame(league, ev); else openDetail(ev); return; }
    leave(); cur = { event: null, srv: null, d: null, timers: [], aiText: null };
    if (gm && Desk) { // the game desk: #g=<league>:<scoreboard id>
      show('gameView'); if (!document.body.classList.contains('split')) window.scrollTo(0, 0);
      Desk.open(decodeURIComponent(gm[1]), { get: get,
        alertsFor: function (tk) { return R.filter(function (r) { return r.ticker === tk; }).map(function (r) { return { text: (r.fired ? 'reached ' : 'set at ') + pe(r.price) + (r.fired && r.hit ? ', bid ' + pe(r.hit) + ' when it was reached' : '') }; }); },
        wallets: function () { return al.data || null; }, // the wallet scan this page already asks for every minute: the desk makes no request of its own for it
        carry: function (tk, ev) { cs.want = tk ? { tk: tk, ev: ev } : null; } }); // the team picked on the desk is the team picked on its market page
      if (document.body.classList.contains('split')) { drawFilters(); renderDiscover(); loadDiscover(); }
      badge(); return; }
    var sp = h === '#nba' ? 'nba' : h === '#nfl' ? 'nfl' : h === '#tennis' ? 'tennis' : null; // old links to one sport
    if (sp) { D.sport = sp; try { localStorage.setItem('ce-sport2', sp); } catch (e) {} location.replace('#'); return; }
    if (h === '#whales') { show('whalesView'); openWhales(); badge(); backTo(h); return; }
    if (h === '#money') { show('moneyView'); loadMoney(); cur.timers.push(setInterval(function () { if (!document.hidden) loadMoney(); }, 30000)); badge(); backTo(h); return; }
    if (h === '#alerts') { show('alertsView'); mine = 0; renderRules(); renderAlerts(); badge(); loadLogger(); pullRules(); loadSignals(); loadInjuries(); setTimeout(function () { al.fresh = {}; }, 60000); backTo(h); return; }
    if (h === '#watch') { show('watchView'); loadWatch(); badge(); backTo(h); return; }
    // Opening Positions also checks its alerts against the alert server when one of them is not confirmed there (a
    // change that was still on its way when the app was last closed, or one the device could not store at the time).
    // That check used to happen only when the Alerts tab was opened.
    if (h === '#positions') { show('positionsView'); renderJournal(); badge(); backTo(h); // A position's card says what its alert is doing, so the alerts are compared with the logger's list on the way in
      // (at most every ten seconds): one that was reached or ran out there while the app was closed is not "Alert on".
      if (Object.keys(G).length || R.some(function (r) { return r.retire || r.oldThere || (r.pos !== null && r.pos !== undefined && !r.fired); })) { if (Date.now() - pulledAt > 10000 || Object.keys(G).length || R.some(function (r) { return r.retire || r.oldThere || (!r.fired && r.sync); })) pullRules(); } return; }
    show('discoverView'); drawFilters(); renderDiscover(); loadDiscover(); badge(); backTo(h);
  }


  // ---------- cost to act, and your own journal ----------
  // ---- The journal (your positions). It lives in this device's storage, and every tab of the app has its own copy in
  // memory (J). Two rules keep the tabs from undoing each other:
  //   1. There is ONE way to change it (updateJ). It reads the list as the device has it at that moment, hands that list
  //      to the caller to change by id, and writes it back. A tab's own copy is never written over what another tab
  //      saved. (Delete and Reopen on a closed row used to write this tab's copy: with a position saved in another tab
  //      a moment before, Delete left no positions at all and Reopen left only the old one.)
  //   2. Nothing is shown as done, and no alert is made or removed, until the device has kept the change.
  // A stored journal that cannot be read (damaged text, or not a list) is NOT an empty journal: nothing is written over
  // it, no alert is removed because "its position is gone", and Positions says so and offers to set it aside (jBad).
  var J = []; var rawJ = null; var jBad = false;
  function readJ() {
    var a; try { a = localStorage.getItem('ce-journal'); } catch (e) { return { ok: false, why: 'blocked' }; }
    if (a === null || a === undefined || a === '') return { ok: true, raw: null, list: [] };
    try { var v = JSON.parse(a); if (Array.isArray(v) && v.every(function (x) { return x && typeof x === 'object' && !Array.isArray(x); })) return { ok: true, raw: a, list: v }; } catch (e) {}
    return { ok: false, why: 'unreadable', raw: a };
  }
  function freshJ() { var r = readJ(); if (!r.ok) { if (r.why === 'unreadable') { jBad = true; rawJ = r.raw; } return; } jBad = false; if (r.raw !== rawJ || (r.raw === null && J.length)) { J = r.list; rawJ = r.raw; } }
  // change(list) edits the stored list in place, finding its rows by id, and returns nothing; or returns a word saying
  // why nothing should be changed. Answers { ok } or { ok: false, why }: 'unreadable', 'blocked' (storage cannot be read),
  // 'store' (the device did not keep the write), or the caller's own word. On anything but ok, J is what is stored.
  function updateJ(change) {
    var r = readJ(); if (!r.ok) { if (r.why === 'unreadable') { jBad = true; rawJ = r.raw; } return { ok: false, why: r.why }; }
    jBad = false; var list = r.list; var stop = change(list);
    if (stop) { J = r.raw === null ? [] : JSON.parse(r.raw); rawJ = r.raw; return { ok: false, why: stop }; }
    var raw = JSON.stringify(list);
    try { localStorage.setItem('ce-journal', raw); } catch (e) { J = r.raw === null ? [] : JSON.parse(r.raw); rawJ = r.raw; return { ok: false, why: 'store' }; }
    J = list; rawJ = raw;
    if (typeof syncInjuries === 'function') syncInjuries();
    return { ok: true };
  }
  var JBAD = 'The positions saved on this device could not be read, so nothing was changed. Open Positions to see what can be done.';
  var sayJ = function (res) { if (res.why === 'unreadable') say('Positions could not be read', JBAD); else say('Not saved', STORE_FAIL); };
  var rowJ = function (list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; };
  freshJ();
  var jById = function (id) { for (var i = 0; i < J.length; i++) if (J[i].id === id) return J[i]; return null; };
  claimRules(J); // settle, once, who owns the alerts saved before ownership was recorded
  var takerFee = Core.takerFee; // Kalshi rounds the fee up per order
  var makerFee = Core.makerFee; // smaller fee some markets charge on resting orders
  var money = function (x) { return (x < 0 ? '−$' : '$') + Math.abs(x).toFixed(2); };
  // The budget as it was last typed. Zero is a budget (no size is suggested from it): it used to come back as $50
  // after a reload, because 0 is "nothing" to an || and the default took its place. Only a missing or unreadable value
  // falls back to $50.
  var cs = { side: 'a', stake: 50, mode: 'take' }; try { var st0 = parseFloat(localStorage.getItem('ce-stake')); if (isFinite(st0)) cs.stake = Math.min(100000, Math.max(0, st0)); } catch (e) {}
  // One cent above the bid, unless that would reach the ask and trade straight away. Then join the bid.
  function restPrice(p) { if (!has(p.bid)) return null; var up = Math.round((p.bid + 0.01) * 100) / 100; return !has(p.ask) || up < p.ask - 1e-9 ? up : p.bid; }
  // How old a matchup's own data is, and whether that is too old to act on.
  // null: the page did not say when it was read, or said something unreadable. That is an unknown age, never "just now":
  // nothing is sized, prefilled or valued from it.
  var ageOfD = function (d) { var t = Core.stampMs(d && d.asOf); return t === null ? null : Math.max(0, Date.now() - t); };
  var staleD = function (d) { var a = ageOfD(d); return a === null || a > QUOTE_MAX; };
  var oldD = function (d) { var a = ageOfD(d); return a === null ? 'this page did not say when its prices were read' : 'the prices here are ' + agoMs(a) + ' old'; };
  var STAKE_MAX = 100000; // dollars: a budget box is for a bet, not a stress test
  function quote(d) {
    if (feesMissing(d)) return null;
    var p = d[cs.side]; if (!p || staleD(d)) return null; // prices the app could not refresh are not prices to size a trade on
    var book = Core.buyable({ bid: p.bid, ask: p.ask, askSize: p.askSize }); if (!book.ok && (cs.mode === 'take' || book.why === 'crossed')) return null; // no ask, or a bid above the ask: not a book to trade against
    var price = cs.mode === 'take' ? book.ask : restPrice(p);
    if (!has(price) || price <= 0 || price >= 1) return null;
    // The budget covers the fee too: the most contracts whose price plus fee fits inside it.
    var fm = d.feeMult; var feeFn = cs.mode === 'take' ? function (pp, nn) { return takerFee(pp, nn, fm); } : d.makerFee ? function (pp, nn) { return makerFee(pp, nn, fm); } : null; // this series' own fee multiplier, when it has one
    var want = Core.contractsFor(cs.stake, price, feeFn);
    // Taking the ask buys what is offered at the ask and no more. When Kalshi says how many that is and the budget
    // covers more, the sums below are for the contracts that can be had at this price; the rest are named, not priced.
    var offered = cs.mode === 'take' && has(p.askSize) ? Math.max(0, Math.floor(p.askSize)) : null; var n = offered !== null ? Math.min(want, offered) : want;
    var fee = feeFn ? feeFn(price, n) : 0; var cost = n * price + fee;
    var fair = d.model.live ? (cs.side === 'a' ? d.model.live.a : 1 - d.model.live.a) : null;
    return { price: price, n: n, want: want, left: want - n, offered: offered, sized: cs.mode !== 'take' || offered !== null, fee: fee, cost: cost, be: n ? cost / n : null, fair: fair, grid: Core.onCent(price) };
  }
  function calcOut(d) {
    var out = $('calcOut'); if (!out) return; out.replaceChildren();
    if (feesMissing(d)) {
      out.appendChild(el('div', 'small', missingFees));
      if (d.previousFee) out.appendChild(el('div', 'small', 'Last checked multiplier ' + d.previousFee.mult + '× on ' + new Date(d.previousFee.checked).toLocaleString() + '. Historical only.'));
      mineOut(d, out); return;
    }
    var q = quote(d);
    if (!q || !q.n) {
      var pq = d[cs.side] || {}; var bw = Core.buyable({ bid: pq.bid, ask: pq.ask, askSize: pq.askSize }).why;
      var why = staleD(d) ? (ageOfD(d) === null ? 'This page did not say when its prices were read, so nothing is worked out from them.' : 'These prices are ' + Math.round(ageOfD(d) / 60000) + ' minutes old and could not be refreshed, so nothing is worked out from them.') : bw === 'crossed' ? 'The quote is crossed (the bid is above the ask), so there is no price to trade at.' : bw === 'empty' ? 'Nothing is offered at the ask right now, so there is no price to take.' : 'No price to trade at right now.';
      out.appendChild(el('div', 'small', q ? (!(cs.stake > 0) ? 'Enter a budget above $0.' : q.offered === 0 ? 'Nothing is offered at the ask right now.' : 'Budget is smaller than one contract with its fee.') : why)); mineOut(d, out); return; }
    var kv = el('div', 'kv2'); var row = function (k, v, cls) { add(kv, el('span', 'k', k), el('span', 'v ' + (cls || ''), v)); };
    row(cs.mode === 'take' ? 'Buy at the ask' : 'Rest an order at', q.grid ? cents(q.price) : c1(q.price)); row('Contracts', String(q.n));
    if (cs.mode === 'take') row('Offered at this price', q.offered === null ? 'Not known' : q.offered.toLocaleString());
    row('Fee', cs.mode === 'take' ? money(q.fee) : d.makerFee ? money(q.fee) + ' if it fills' : 'usually $0 if it rests'); row('Total cost, fee included', money(q.cost) + ' of your ' + money(cs.stake));
    row('You need to win', (q.be * 100).toFixed(1) + '% of the time'); row('If it wins', '+' + money(q.n - q.cost).replace('−', ''), 'up'); row('If it loses', money(-q.cost), 'down');
    out.appendChild(kv);
    if (q.left > 0) out.appendChild(el('div', 'small', 'Your budget covers ' + q.want + ', but only ' + q.offered + ' ' + (q.offered === 1 ? 'is' : 'are') + ' offered at ' + cents(q.price) + '. The sums above are for those. The other ' + q.left + ' would fill at a higher price, not shown here.'));
    else if (cs.mode === 'take' && q.offered === null) out.appendChild(el('div', 'small', 'Kalshi has not said how many contracts are offered at this price, so ' + q.n + ' at ' + cents(q.price) + ' is an estimate.'));
    if (!q.grid) out.appendChild(el('div', 'small', 'This market is quoted in fractions of a cent. The sums use the quoted price as it is; the journal keeps whole cents, so type the price you were filled at when you record it.'));
    if (has(d.feeMult) && d.feeMult !== 1) out.appendChild(el('div', 'small', 'This series charges ' + d.feeMult + ' times the standard Kalshi fee. It is included above.'));
    if (has(q.fair)) out.appendChild(el('div', 'small', 'Model has ' + last(d[cs.side].name) + ' at ' + (q.fair * 100).toFixed(0) + '%, against the ' + (q.be * 100).toFixed(1) + '% you need. ' + (q.fair > q.be + 0.02 ? 'Above break-even on the model, which has not been proven against this market.' : 'Not above break-even.')));
    if (cs.mode === 'rest') out.appendChild(el('div', 'small', 'A resting order only fills if someone sells to you, often right after the score moves against you.' + (d.makerFee ? ' This market charges a small fee on resting orders too, about a quarter of the normal one. It is included above.' : ' Check the fee schedule for this market before relying on zero fees.')));
    mineOut(d, out);
  }
  // Is the quote's outcome at row k the outcome this holding IS? One answer for every screen that prices a Polymarket
  // holding. True when either side has no id to compare (a holding saved before ids were kept is priced as before).
  function pmOutcome(x, tokens, k) { if (!x || x.token === undefined || x.token === null || !Array.isArray(tokens)) return true; var t = tokens[k === 'a' ? 0 : 1]; return t === undefined || t === null || String(t) === String(x.token); }
  // Your open positions on this matchup: what selling brings in right now, on the position's own venue, for the number
  // of contracts that are actually bid for. Three contracts bid is a sale of three, not of a hundred.
  function mineOut(d, out) {
    var mine = J.filter(function (x) { return x.event === d.event && x.status === 'open'; });
    // (Two helpers this function needs are spelled out here as well, so it can be run on its own: the exact price,
    // as pe() gives it, and the outcome check, as pmOutcome() gives it.)
    var ex = function (p) { return has(p) && Math.abs(p * 100 - Math.round(p * 100)) > 1e-6 ? (Math.round(p * 1000) / 10).toFixed(1) + '¢' : cents(p); };
    var sameOutcome = typeof pmOutcome === 'function' ? pmOutcome : function (x, tokens, k) { if (!x || x.token === undefined || x.token === null || !Array.isArray(tokens)) return true; var t = tokens[k === 'a' ? 0 : 1]; return t === undefined || t === null || String(t) === String(x.token); };
    mine.forEach(function (x) {
      if (x.feeUnknown) { out.appendChild(el('div', 'small', x.name + ' · Fee unknown. Net result unavailable.')); return; }
      var k = sideNow(x, d); if (!k) return; var v = venueOf(x); var pm = d.pm || d.polymarket || null; var nm = last(d[k].name);
      // When the page was read. A time that is there and unreadable is no time (0, never current). A page with no time
      // on it at all is valued as of now, and the line says so: this is an estimate to look at, never a record.
      var built = Core.stampMs(d.asOf); var undated = built === null && (d.asOf === undefined || d.asOf === null); var at = built !== null ? Math.min(Date.now(), built) : undated ? Date.now() : 0; var sq;
      if (v === 'polymarket' && x.cond && pm && pm.cond !== x.cond) { out.appendChild(el('div', 'small', 'Your ' + x.qty + ' on ' + nm + ' (' + VENUES[v] + '): the Polymarket market listed for this matchup now is not the one you bought, so there is no sell price for it here.')); return; }
      // ...and the same OUTCOME of it, by the one check Positions uses (pmOutcome): the holding's own outcome id against
      // the id the quote lists at the place it would be priced from. Positions withheld the sale and this line still
      // said "selling now at 81¢, +$31, sell 62".
      if (v === 'polymarket' && pm && !sameOutcome(x, pm.tokens, k)) { out.appendChild(el('div', 'small', 'Your ' + x.qty + ' on ' + nm + ' (' + VENUES[v] + '): Polymarket lists a different outcome at this place than the one you hold, so there is no sell price for it here.')); return; }
      // A Polymarket holding is valued at Polymarket's bid, by Polymarket's own time (its answer can be older than the page that carries it), with no Kalshi fee.
      if (v === 'polymarket') { var pb = pm && pm.bid ? pm.bid[k === 'a' ? 0 : 1] : null; sq = { bid: has(pb) && pb > 0 && pb < 1 ? pb : null, size: null, at: pm && Core.stampMs(pm.at) !== null ? Math.min(at || Date.now(), Core.stampMs(pm.at)) : at, why: pm && pm.shut ? 'shut' : pm && pm.crossed ? 'crossed' : null }; }
      else { var ok = Core.sellable({ bid: d[k].bid, ask: d[k].ask, size: d[k].bidSize }); sq = { bid: ok.ok ? ok.bid : null, size: has(d[k].bidSize) ? d[k].bidSize : null, at: at, why: ok.why }; }
      var sale = saleOf(x, sq); var bid = sale.bid; var pre = 'Your ' + x.qty + ' on ' + nm + (has(bid) ? ' at ' + cents(x.price) : '') + ' (' + VENUES[v] + '): ';
      var line = function (cls, text) { out.appendChild(el('div', cls, pre + text)); };
      if (!has(bid)) { line('small', (sale.why === 'crossed' ? 'the quote is crossed, so there is no sell price' : sale.why === 'shut' ? 'that market is closed to trading, so there is no sell price' : 'no sell price on ' + VENUES[v] + ' right now') + '.'); return; }
      if (!sale.fresh) { line('small', sale.ageMs === null ? 'the ' + ex(bid) + ' quote has no readable time on it, so it is not used to value this.' : 'the ' + ex(bid) + ' quote is ' + agoMs(sale.ageMs) + ' old, too old to value it.'); return; }
      if (undated) pre = 'This page did not say when its prices were read, so take this as a rough figure. ' + pre;
      if (sale.depth === 'part') { line('verdict', 'only ' + sale.can + ' ' + (sale.can === 1 ? 'is' : 'are') + ' bid for at ' + ex(bid) + '. Selling those returns ' + money(sale.net) + ' after a ' + money(sale.fee) + ' fee. The other ' + sale.left + ' would sell lower, at prices not shown here.'); return; }
      if (sale.depth === 'unknown') { line('verdict', 'the bid is ' + ex(bid) + ', but Kalshi has not said how many contracts it covers. If all ' + x.qty + ' sold there it would be about ' + money(sale.net) + ' after fees. That is an estimate, not a price for the whole position.'); return; }
      var back = sale.net; var per = v === 'kalshi' ? bid - Core.FEES.taker * Core.feeMult(x.fm) * bid * (1 - bid) : bid; var free = Math.min(x.qty, Math.ceil(x.cost / Math.max(0.01, per)));
      line('verdict', 'selling now at ' + ex(bid) + ' returns ' + money(back) + (v === 'kalshi' ? ' after a ' + money(sale.fee) + ' fee' : '') + ', ' + (back - x.cost >= 0 ? 'up ' : 'down ') + money(Math.abs(back - x.cost)) + '.' + (v === 'kalshi' ? '' : ' An estimate: Polymarket fees are not included and the size at this price is not known.') + (bid > x.price && free < x.qty ? ' Sell ' + free + ' to get your stake back and let ' + (x.qty - free) + ' ride.' : ''));
    });
  }
  function calc(d) {
    var box = $('dCalc');
    if (cs.want && cs.want.ev === d.event) box.dataset.ev = ''; // arriving from the game desk with a team picked there: start the calculator on it
    if (box.dataset.ev !== d.event || !$('calcSide')) { // also rebuild when the box was cleared by reopening the same match
      box.dataset.ev = d.event; box.replaceChildren();
      if (has(d.pre) && d.pre < 0.5) cs.side = 'b'; else cs.side = 'a';
      if (d.read && d.read.side) cs.side = d.read.side;
      if (cs.want && cs.want.ev === d.event) { var wk = Core.sideOf(d, cs.want.tk); if (wk) cs.side = wk; } cs.want = null; // arriving from the game desk: the team picked there, found by its own market
      cs.tk = d[cs.side].ticker || null;
      var sides = el('div', 'seg'); sides.id = 'calcSide'; var modes = el('div', 'seg'); modes.id = 'calcMode';
      var f1 = el('label', 'field', 'Budget in dollars, fees included'); var inp = el('input'); inp.type = 'number'; inp.inputMode = 'decimal'; inp.min = '1'; inp.step = '1'; inp.value = String(cs.stake); f1.appendChild(inp);
      inp.max = String(STAKE_MAX);
      inp.addEventListener('input', function () { var v = parseFloat(inp.value); cs.stake = isFinite(v) ? Math.min(STAKE_MAX, Math.max(0, v)) : 0; try { localStorage.setItem('ce-stake', String(cs.stake)); } catch (e) {} if (cur.d) calcOut(cur.d); });
      var out = el('div'); out.id = 'calcOut'; out.style.display = 'flex'; out.style.flexDirection = 'column'; out.style.gap = '8px';
      var logB = el('button', 'go', 'Track this position'); logB.type = 'button';
      // One way to record a position: the sheet, which shows the team, price, size, fee and total and asks for a Save.
      // This button used to write the journal itself, with none of the sheet's checks.
      logB.addEventListener('click', function () { if (cur.d) tradeSheet(cur.d); });
      add(box, sides, modes, f1, out, logB);
    }
    // The two sides can arrive the other way round on the next refresh. The pick follows the team, wherever it now sits.
    var kNow = cs.tk ? Core.sideOf(d, cs.tk) : null; if (kNow) cs.side = kNow; else cs.tk = d[cs.side].ticker || null;
    var sd = $('calcSide'); sd.replaceChildren();
    ['a', 'b'].forEach(function (k) { var b = el('button', '', last(d[k].name) + ' ' + cents(d[k].ask)); b.type = 'button'; b.setAttribute('aria-pressed', String(cs.side === k)); b.addEventListener('click', function () { cs.side = k; cs.tk = cur.d && cur.d[k] ? cur.d[k].ticker || null : null; calc(cur.d); quoteStrip(cur.d); chart(cur.d); if (cur.kind === 'game') gHead(cur.d); else head(cur.d); }); sd.appendChild(b); });
    var md = $('calcMode'); md.replaceChildren();
    [['take', 'Take the price now'], ['rest', 'Rest an order below the ask']].forEach(function (o) { var b = el('button', '', o[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(cs.mode === o[0])); b.addEventListener('click', function () { cs.mode = o[0]; calc(cur.d); }); md.appendChild(b); });
    calcOut(d);
  }
  function pnlOf(x) { if (x.feeUnknown) return null; return x.status === 'won' ? x.qty - x.cost : x.status === 'lost' ? -x.cost : x.status === 'sold' ? x.qty * x.exit - feeAt(venueOf(x), x.exit, x.qty, x.fm) - x.cost : null; }
  // One open trade, built around getting out: entry, what it sells for now, the gain, and the target.
  // The price this position could be sold at right now, on its own venue, with how fresh that is.
  function sellQuote(x) {
    var v = venueOf(x);
    if (v === 'polymarket') { var q = Q.pm[x.event];
      // The position remembers which Polymarket market it was bought on (cond). The snapshot has to be for that same
      // market: the matchup can come to list another one (a re-listing, a different day's game under the same Kalshi
      // event), and its 86c bid was being offered as the sale price of a holding bought at 37c somewhere else. A
      // position saved before the market was recorded has nothing to compare and is priced as before.
      // other: the snapshot names a market, and it is not this position's. same: it names this one, or the position
      // has none on record. A snapshot that names no market at all (Polymarket is not listing the matchup just now)
      // is neither: there is simply no Polymarket quote.
      var other = !!(q && x.cond && q.cond && q.cond !== x.cond); var same = !!q && (!x.cond || q.cond === x.cond);
      var kp = same ? sideNow(x, { a: { ticker: q.a }, b: { ticker: q.b } }) : null;
      // ...and for the same OUTCOME of it. The position remembers the outcome's own id (token) where Polymarket gave
      // one. If the quote lists a different id at the place this holding is priced from, the two do not describe the
      // same thing, and there is no sell price (other). A Denver holding was offered "Mark sold at 81¢" from the
      // Kansas City outcome of the same market. A position saved without a token is priced as before.
      // (pmOutcome is asked for by name, so this function can be run on its own; without it the same comparison is made here.)
      var sameOut = typeof pmOutcome === 'function' ? pmOutcome(x, q && q.tokens, kp) : !(x.token !== undefined && x.token !== null && q && Array.isArray(q.tokens) && q.tokens[kp === 'a' ? 0 : 1] !== undefined && q.tokens[kp === 'a' ? 0 : 1] !== null && String(q.tokens[kp === 'a' ? 0 : 1]) !== String(x.token));
      if (same && kp && !sameOut) { same = false; other = true; kp = null; }
      var pb = same && q.bid && kp ? q.bid[kp === 'a' ? 0 : 1] : null;
      return { bid: has(pb) && pb > 0 ? pb : null, size: null, at: q ? q.t : 0, listed: same, why: same && q.shut ? 'shut' : same && q.crossed ? 'crossed' : null, other: other, cond: q ? q.cond : null }; }
    var m = Q.by[x.event]; var k = sideNow(x, m); var sd = m && k ? m[k] : null; var ok = sd ? Core.sellable({ bid: sd.bid, ask: sd.ask, size: sd.bidSize }) : { ok: false, why: 'missing' };
    return { bid: ok.ok ? ok.bid : null, size: sd && has(sd.bidSize) ? sd.bidSize : null, at: Q.seen[x.event] || 0, listed: !!m, why: ok.why, other: !!m && !k }; // other: listed, but this is not that market
  }
  function posCard(x) {
    var v = venueOf(x); var m = Q.by[x.event]; var sq = sellQuote(x); var bid = sq.bid; var tgt = has(x.target) ? x.target : null; var stp = has(x.stop) ? x.stop : null;
    var sale = saleOf(x, sq); var freshBid = sale.fresh; var whole = has(bid) && (sale.depth === 'whole' || sale.depth === 'none'); // on Kalshi the depth must be known and cover the position; Polymarket gives none, and says so below
    var pl = !x.feeUnknown && freshBid && whole ? x.qty * bid - feeAt(v, bid, x.qty, x.fm) - x.cost : null; // "if sold now" only when all of it could be, at a price that is current
    var rules = posRules(x); var ruleFor = function (op) { return rules.filter(function (r) { return r.op === op; })[0]; }; // only this position's own target and stop alerts
    var c = el('div', 'card pos'); var top = el('div', 'top'); var a = el('a', 'lnk'); a.href = '#m=' + encodeURIComponent(x.event); a.appendChild(el('b', '', x.name + ' to win'));
    add(top, a, el('span', 'chip' + (m && m.state !== 'upcoming' ? ' live' : ''), !m ? 'Not listed now' : m.state === 'upcoming' ? 'Not started' : m.state === 'closing' ? 'Settling' : 'In play'));
    add(c, top, el('div', 'small', VENUES[v] + (x.source === 'quote' ? ' · Saved at the quoted price · ' : ' · Entered by hand · ') + x.title + ' · ' + day(x.t) + ' ' + clock(x.t)));
    if (x.feeUnknown) c.appendChild(el('div', 'small', 'Fee unknown. Excluded from stake and performance totals.'));
    // Every price on the card is the price a sale would be STORED at, to the tenth of a cent when the bid is not on
    // the cent grid. "Mark sold at 26¢" used to store 25.6¢.
    var exact = function (p) { return has(p) && Math.abs(p * 100 - Math.round(p * 100)) > 1e-6 ? (Math.round(p * 1000) / 10).toFixed(1) + '¢' : cents(p); };
    c.appendChild(trio([['Entry', x.qty + ' at ' + cents(x.price)], [freshBid ? 'Sell price' : 'Last sell price', exact(bid)], [sale.depth === 'none' ? 'If sold now, est.' : 'If sold now', has(pl) ? (pl >= 0 ? '+' : '') + money(pl) : '–', has(pl) ? (pl >= 0 ? 'up' : 'down') : '']]));
    // honesty about the quote: missing, old, or too thin for the whole position
    var age = sq.at ? Math.round((Date.now() - sq.at) / 1000) : null; var flags = [];
    if (!has(bid)) flags.push(sq.other ? 'The matchup listed now is a different market from the one you hold, so its price is not shown here.' : sq.why === 'shut' ? 'That market is closed to trading right now, so there is no sell price.' : sq.why === 'crossed' ? 'The quote is crossed (bid above ask), so it is not used.' : sq.listed ? 'No one is bidding right now, so there is no sell price.' : v === 'polymarket' ? 'Polymarket quote unavailable right now.' : 'This market is not in the current list, so there is no quote.');
    else if (age !== null && age > 90) flags.push('Quote is ' + (age < 3600 ? Math.round(age / 60) + ' min' : 'over an hour') + ' old. Prices could not be refreshed.');
    if (has(bid) && has(sq.size) && sq.size < x.qty) flags.push('Only ' + Math.floor(sq.size) + ' of your ' + x.qty + ' contracts are bid at ' + exact(bid) + '. The rest would sell lower.');
    else if (has(bid) && !has(sq.size)) flags.push('Size available at this price is not known for ' + VENUES[v] + '.');
    flags.forEach(function (f) { var w = el('div', 'flag'); add(w, icon('alert'), el('span', '', f)); c.appendChild(w); });
    // hold or sell: the live model's estimate against what selling pays right now
    var dt = Q.dt[x.event]; var kd = dt ? sideNow(x, { a: { ticker: dt.a }, b: { ticker: dt.b } }) : null; var mf = dt && kd && has(dt.model) && Date.now() - dt.t < 180000 ? (kd === 'a' ? dt.model : 1 - dt.model) : null;
    if (has(mf) && freshBid) c.appendChild(el('div', 'small', 'Model estimate: ' + pct0(mf) + ' to win, so holding is worth about ' + cents(mf) + ' a contract. Selling now pays ' + exact(bid) + '. ' + (bid - mf >= 0.03 ? 'By the model, selling now is the better side.' : mf - bid >= 0.03 ? 'By the model, holding is the better side.' : 'By the model it is about even.')));
    if (has(tgt) || has(stp)) {
      var kv = el('div', 'kv');
      // No armed alert at a level: if one was there and is spent, say how. Reached, ran out after four days, or its
      // market finished. (posAll is asked for by name, like freshJ: the card can be built without the rest of the page.)
      var was = function (op, price) { var all = typeof posAll === 'function' ? posAll(x) : []; var f = all.filter(function (q) { return q.fired && q.op === op && Math.abs(q.price - price) < 1e-9; })[0];
        return !f ? 'No alert' : f.expired ? 'Alert expired' : f.gone ? 'Alert ended, market closed' : 'Alert reached'; };
      var line = function (label, price, op) { var at = x.feeUnknown ? null : x.qty * price - feeAt(v, price, x.qty, x.fm) - x.cost; var hit = freshBid && (op === 'bid>=' ? bid >= price - 1e-9 : bid <= price + 1e-9); var r = ruleFor(op);
        add(kv, el('span', 'k', label + ' ' + exact(price) + (hit ? ', reached' : has(bid) ? ', ' + Math.abs(Math.round((price - bid) * 100)) + '¢ away' : '')), el('span', 'num ' + (at === null ? '' : at >= 0 ? 'up' : 'down'), at === null ? 'Fee unknown' : (at >= 0 ? '+' : '') + money(at)), el('span', 'small', v !== 'kalshi' ? 'No alert' : r ? (Math.abs(r.price - price) > 1e-9 ? 'Alert still at ' + exact(r.price) : r.paused ? (r.sync === 'failed' || r.sync === 'pending' || r.sync === 'conflict' ? 'Pause pending' : 'Alert paused') : r.sync === 'failed' || r.sync === 'conflict' ? 'Alert not confirmed' : r.sync === 'pending' ? 'Alert saving' : r.remote ? 'Alert on' : 'Alert on, app open only') : was(op, price))); }; // "Alert on" only once the logger has confirmed it; without that it is watched while the app is open, and the label says so
      if (has(tgt)) line('Target', tgt, 'bid>='); if (has(stp)) line('Stop', stp, 'bid<=');
      c.appendChild(kv);
    }
    var seg = el('div', 'seg'); var btn = function (label, fn, on) { var b = el('button', '', label); b.type = 'button'; if (on !== undefined) b.setAttribute('aria-pressed', String(on)); b.addEventListener('click', fn); seg.appendChild(b); return b; };
    btn('Edit target and stop', function () { levelSheet(x); });
    // One way to change the journal: the page's updateJ (read what is stored now, change it by id, write it, and only
    // then call it done). It is asked for by name so this card can be built and tested without the rest of the page;
    // where it is not there, the journal in memory is changed and saved, and put back if the device does not keep it.
    var journalDo = function (change) {
      if (typeof updateJ === 'function') return updateJ(change);
      if (typeof freshJ === 'function') freshJ(); var snap = JSON.stringify(J); var stop = change(J);
      if (!stop && saveJ() !== false) return { ok: true };
      var old = JSON.parse(snap); J.length = 0; old.forEach(function (o) { J.push(o); }); return { ok: false, why: stop || 'store' }; };
    // The position as the journal has it at the tap, found again by id: another tab may have closed it (Positions takes
    // the stored journal before every redraw, and at once when another tab changes it). A write the device does not
    // keep is undone and reported, not shown as done.
    var close = function (status, exit, quoteAt) {
      // (freshJ is the page's own reader of the stored journal. It is asked for by name so this card can be built and
      // tested without the rest of the page; where it is not there, the journal in memory is all there is.)
      // The journal as the device has it NOW, changed by id (journalDo): another tab's sale or new position is never
      // overwritten by this tab's older copy.
      var y = null;
      var res = journalDo(function (list) { y = null; for (var i = 0; i < list.length; i++) if (list[i].id === x.id) y = list[i];
        if (!y || y.status !== 'open') return 'closed';
        y.status = status; y.exit = exit; y.closed = Math.floor(Date.now() / 1000); if (quoteAt) y.exitQuoteAt = Math.floor(quoteAt / 1000); else delete y.exitQuoteAt; }); // exitQuoteAt: when the price a one-tap sale used was true
      if (!res.ok) { renderJournal(true, true); if (res.why === 'closed') say('Already closed', 'This position was closed or removed in another tab.'); else if (res.why === 'unreadable') say('Positions could not be read', 'The positions saved on this device could not be read, so nothing was changed.'); else say('Not saved', STORE_FAIL); return; }
      // Its alerts are looked up again NOW, from storage: this card may have been drawn before another tab gave the
      // position a target, and the list it was drawn with would leave that alert armed on a position that is closed.
      var left = dropOwn(y); renderJournal(true, true);
      if (left) say('Closed, but an alert is still on', 'This device could not store the removal of ' + (left === 1 ? 'its alert' : left + ' of its alerts') + ', so ' + (left === 1 ? 'it is' : 'they are') + ' still armed. It will be tried again; you can also remove ' + (left === 1 ? 'it' : 'them') + ' in Alerts.'); };
    // Remove every alert this position owns, as the stored alerts have them at this moment. Answers how many could
    // not be removed (the device would not keep the change). Those stay on the list, still tied to the position, and
    // are removed the next time Positions is drawn and the device will keep it (mendAlerts).
    // (...every one: an alert already reached on this screen may still be armed on the logger. See posAll. posAll is
    // asked for by name, like freshJ above, so the card can be built without the rest of the page.)
    var ownAll = function (y) { return typeof posAll === 'function' ? posAll(y) : posRules(y); };
    var dropOwn = function (y) { if (typeof freshR === 'function') freshR(); var bad = 0; ownAll(y).forEach(function (r) { if (dropRule(r.id) === false) bad++; }); return bad; };
    // Never prefilled from an old price, or one that only covers part of the position. And the button can outlive the
    // price it was drawn with (the list is not redrawn under someone typing), so the quote is judged again at the tap:
    // same market, still current, still covering the position, still the same price. If not, nothing is recorded.
    if (freshBid && whole) { var soldB = btn('Mark sold at ' + exact(bid), function () {
      var q2 = sellQuote(x); var s2 = saleOf(x, q2); var ok2 = s2.firm && has(s2.bid) && Math.abs(s2.bid - bid) < 1e-9 && (q2.cond || null) === (sq.cond || null); // ...and from the same Polymarket market the button was drawn for
      if (!ok2) { renderJournal(true, true); say(s2.firm ? 'The price has moved' : 'That price has gone', s2.firm ? 'It is ' + exact(s2.bid) + ' now, not ' + exact(bid) + '. Tap again to record a sale at ' + exact(s2.bid) + ', or type the price you sold at.' : 'There is no current sell price for the whole position. Type the price you sold at instead.'); return; }
      // Where the venue does not say how many contracts the bid covers (Polymarket), the price is known and the fill
      // is not: nobody can tell from here that all of them sold at it. So the first tap asks, and only a second tap
      // within six seconds records it. A position whose depth is known and covers it is recorded on the first tap.
      if (sale.depth === 'none' && !soldB.armed) { soldB.armed = true; if (typeof holdRedraw === 'function') holdRedraw(6000); soldB.textContent = 'Tap again if all ' + x.qty + ' sold at ' + exact(bid); setTimeout(function () { soldB.armed = false; soldB.textContent = 'Mark sold at ' + exact(bid); }, 6000); return; }
      close('sold', bid, q2.at); }); }
    c.appendChild(seg); seg = el('div', 'seg');
    var sp = el('input'); sp.type = 'number'; sp.inputMode = 'numeric'; sp.placeholder = 'Sold at ¢'; sp.setAttribute('aria-label', 'Price sold at, in cents'); sp.min = '1'; sp.max = '99'; sp.className = 'mini'; seg.appendChild(sp);
    btn('Mark sold', function () { var val = parseFloat(sp.value); if (!(val >= 1 && val <= 99)) { sp.focus(); return; } close('sold', val / 100); });
    btn('Won', function () { close('won', null); }); btn('Lost', function () { close('lost', null); });
    // Deleting removes the record for good, so it takes two taps: the first arms the button for four seconds.
    var del = btn('Delete', function () {
      if (!del.armed) { del.armed = true; del.textContent = 'Tap again to delete'; if (typeof holdRedraw === 'function') holdRedraw(4000); setTimeout(function () { del.armed = false; del.textContent = 'Delete'; }, 4000); return; }
      // delete from the journal as it is stored now, by id, not from this tab's copy of it
      // ...and only while it is still the open position this card shows. Closed in another tab since (sold, won, lost),
      // it is a result on record now: this button is not the one that removes results, and it used to remove it, where
      // the other buttons on this card (sell, won, lost, edit) all refuse. The closed list's own Delete does the reverse.
      var gone = journalDo(function (list) { for (var k = 0; k < list.length; k++) if (list[k].id === x.id && list[k].status !== 'open') return 'closed'; for (var i = list.length - 1; i >= 0; i--) if (list[i].id === x.id) list.splice(i, 1); });
      if (!gone.ok && gone.why === 'closed') { del.armed = false; renderJournal(true, true); say('Already closed', 'This position was closed in another tab, so it was not deleted. It is with your closed positions now, and can be deleted there.'); return; }
      if (!gone.ok) { renderJournal(true, true); if (gone.why === 'unreadable') say('Positions could not be read', 'The positions saved on this device could not be read, so nothing was changed.'); else say('Not saved', STORE_FAIL); return; }
      var had = (typeof freshR === 'function' ? (freshR(), ownAll(x)) : rules).length; var left = dropOwn(x); renderJournal(true, true);
      // Said only when it is true, and at this moment what is true is that the removal has been ASKED for: the logger
      // has not answered yet. "Its alerts were removed too" was shown here while the logger was refusing the request,
      // and the alert stayed armed. If the logger cannot be reached a second banner says so (syncRule), the removal
      // stays on record, and Alerts shows it until it is confirmed.
      say('Position deleted', last(x.name) + ', ' + x.qty + ' at ' + cents(x.price) + '.' + (left ? ' This device could not store the removal of ' + (left === 1 ? 'its alert' : left + ' of its alerts') + ', so ' + (left === 1 ? 'it is' : 'they are') + ' still armed. It will be tried again; you can also remove ' + (left === 1 ? 'it' : 'them') + ' in Alerts.' : had ? (had === 1 ? ' Its alert is being switched off.' : ' Its alerts are being switched off.') : '')); });
    c.appendChild(seg); return c;
  }
  // Change a tracked position's target and stop, and keep its Kalshi alerts in step.
  function levelSheet(x) {
    var v = venueOf(x); var st = { target: has(x.target) ? x.target : null, stop: has(x.stop) ? x.stop : null };
    // What the position had when this sheet opened. Save changes only the levels that differ from it (the ones changed
    // HERE), and takes every other level from the journal as it is stored at the tap. A sheet opened at a target of 80¢
    // in which only the stop was typed used to write its 80¢ back over a 90¢ target saved in another tab meanwhile,
    // and re-arm the 80¢ alert on the logger.
    var base = { target: st.target, stop: st.stop }; var inp = {}; var same = function (p, q) { return has(p) === has(q) && (!has(p) || Math.abs(p - q) < 1e-9); };
    var box = sheetShell('Target and stop', x.name + ' to win · ' + x.qty + ' at ' + cents(x.price) + ' on ' + VENUES[v]);
    // Levels are whole cents: that is what the alert is checked against, and 80.4 typed here used to be saved as 0.804,
    // shown as 80¢ everywhere, and not fire at an 80¢ bid. It is refused, not rounded. (A level stored before this is
    // shown as it is stored.)
    var show = function (val) { return has(val) ? String(Math.round(val * 1000) / 10) : ''; };
    var num = function (key, label, val, set, min, max) { var f = el('label', 'field', label); var i = el('input'); i.type = 'number'; i.inputMode = 'numeric'; i.min = String(min); i.max = String(max); i.placeholder = 'None'; i.value = show(val); inp[key] = i; i.addEventListener('input', function () { var n = parseFloat(i.value); set(i.value === '' ? null : n >= min && n <= max && Math.round(n) === n ? n / 100 : undefined); }); f.appendChild(i); return f; };
    var grid = el('div', 'fgrid'); add(grid, num('target', 'Target, ¢', st.target, function (n) { st.target = n; }, 2, 99), num('stop', 'Stop, ¢', st.stop, function (n) { st.stop = n; }, 1, 98)); box.appendChild(grid);
    var go = el('button', 'go pri', 'Save'); go.type = 'button';
    go.addEventListener('click', function () {
      if (sheetKey !== myKey) return; // this sheet has been closed
      if (st.target === undefined || st.stop === undefined) { say('Check the prices', 'Use whole cents between 1 and 99, or leave a box empty.'); return; }
      // The position is read again from storage, and changed there, in one step (updateJ). Another tab may have closed
      // it while this sheet was open (its levels and two new alerts were being saved onto a position already sold), or
      // changed a level. A level changed here AND changed there to something else is a conflict: nothing is saved, the
      // sheet shows what is stored, and the person decides.
      var mine = { target: !same(st.target, base.target), stop: !same(st.stop, base.stop) }; var cur = null; var clash = null; var clashes = []; var y = null; var lv = null;
      var res = updateJ(function (list) {
        clashes = []; y = rowJ(list, x.id); if (!y || y.status !== 'open') return 'closed';
        cur = { target: has(y.target) ? y.target : null, stop: has(y.stop) ? y.stop : null };
        ['target', 'stop'].forEach(function (f) { if (mine[f] && !same(cur[f], base[f]) && !same(cur[f], st[f])) clashes.push(f); });
        clash = clashes[0] || null;
        if (clash) return 'clash';
        lv = { target: mine.target ? st.target : cur.target, stop: mine.stop ? st.stop : cur.stop };
        if (has(lv.target) && lv.target <= y.price) return 'target'; if (has(lv.stop) && lv.stop >= y.price) return 'stop';
        y.target = lv.target; y.stop = lv.stop; });
      if (!res.ok) {
        if (res.why === 'closed') { closeSheet(); say('That position is closed', 'It was closed or removed in another tab, so its target and stop were not changed.'); renderJournal(true, true); return; }
        if (res.why === 'target') { say('Check the target', 'The target has to be above the entry price.'); return; }
        if (res.why === 'stop') { say('Check the stop', 'The stop has to be below the entry price.'); return; }
        if (res.why === 'clash') { // the sheet now starts from what is stored; what was typed in a box that did not clash is kept
          // EVERY level changed both here and there is named and put back to what is stored. Only the first used to be:
          // with the target and the stop both changed in the other tab, the sheet said the target had changed, kept the
          // stop typed here while saying it "shows what is stored", and the next Save wrote that stop over the other
          // tab's without a word.
          var told = clashes.map(function (f) { return 'the ' + f + ' is ' + (has(cur[f]) ? pe(cur[f]) : 'not set') + ' there now, and you ' + (has(st[f]) ? 'entered ' + pe(st[f]) : 'cleared it'); });
          ['target', 'stop'].forEach(function (f) { if (clashes.indexOf(f) >= 0 || !mine[f]) { st[f] = cur[f]; inp[f].value = show(cur[f]); } }); base = { target: cur.target, stop: cur.stop };
          if (clashes.length > 1) say('The target and the stop were changed in another tab', told.join('; ').replace(/^t/, 'T') + '. Nothing was saved. The sheet shows what is stored: change it again if you still want to, and tap Save.');
          else say('The ' + clash + ' was changed in another tab', 'It is ' + told[0].split(' is ').slice(1).join(' is ') + '. Nothing was saved. The sheet shows what is stored: change it again if you still want to, and tap Save.'); renderJournal(true); return; }
        sayJ(res); return; }
      x = y; st.target = lv.target; st.stop = lv.stop; freshR(); var own = posRules(x);
      var lost = []; var kept = []; // levels whose alert this device did not keep; and, of those, the ones that still have an alert at the OLD price
      if (v === 'kalshi') {
        var m = Q.by[x.event]; var kq = sideNow(x, m); var tk = x.ticker || (m && kq && m[kq].ticker);
        // Saving this sheet leaves ONE alert at each level that is set, and none anywhere else. An alert of this
        // position's that was already reached on this screen is not in `own` (it is not armed here), but the logger may
        // never have seen that price and still be watching it. So those are switched off first, whatever the new
        // level is. Raising a target from 80c to 90c after the page had seen 81c left the logger watching both.
        posAll(x).filter(function (r0) { return r0.fired; }).forEach(function (r0) { dropRule(r0.id); });
        [['bid>=', st.target, 'target'], ['bid<=', st.stop, 'stop']].forEach(function (o) {
          var r = own.filter(function (y) { return y.op === o[0]; })[0];
          if (!has(o[1])) { if (r && dropRule(r.id) === false) lost.push(o[2]); return; }
          if (r) { if (Math.abs(r.price - o[1]) > 1e-9 && !changeRule(r.id, function (y) { y.price = o[1]; y.created = nowS(); })) lost.push(o[2]); return; } // a paused alert stays paused
          if (!tk || !addRuleRaw({ event: x.event, ticker: tk, side: kq || x.side, name: last(x.name), title: x.title, op: o[0], price: o[1], pos: x.id })) lost.push(o[2]);
        });
        // The levels are saved; an alert that could not be is owed. That is written on the position, so the alert is
        // made as soon as the device will keep it (mendAlerts) and the card says "No alert" at that level until then.
        // (of the levels that could not be kept, the ones that still have this position's alert, at its OLD price)
        lost.forEach(function (name) { var op = name === 'target' ? 'bid>=' : 'bid<='; var r0 = own.filter(function (y) { return y.op === op; })[0]; if (r0) kept.push(name + ' alert is still at ' + pe(r0.price)); });
        if (lost.length || x.alertsOwed) updateJ(function (list) { var z = rowJ(list, x.id); if (!z) return 'gone'; if (lost.length) z.alertsOwed = true; else delete z.alertsOwed; });
      }
      closeSheet();
      var levels = (has(st.target) ? 'Target ' + pe(st.target) : 'No target') + ', ' + (has(st.stop) ? 'stop ' + pe(st.stop) : 'no stop');
      // What is true of each level is said: a new alert that could not be made is not set; an alert that could not be
      // CHANGED is still armed where it was. ("None is set there yet" was shown while the logger went on watching 80c.)
      if (lost.length && kept.length) say('Saved, but an alert was not changed', levels + '. This device could not store the change, so the ' + kept.join(' and the ') + '. It will be brought into line when the device has room.');
      else if (lost.length) say('Saved, without ' + (lost.length > 1 ? 'its alerts' : 'its ' + lost[0] + ' alert'), levels + '. This device could not store the alert for the ' + lost.join(' or the ') + ', so none is set there yet. It will be set when the device has room.');
      else { // "updated" is said only of what is already true: an alert whose change is still on its way to the logger is "being updated", and the card says "Alert saving" until the logger has confirmed it
        freshR(); var waiting = posRules(x).some(function (r1) { return r1.sync === 'pending' || r1.sync === 'failed'; }) || own.some(function (r1) { return !!G[r1.id]; }) || R.some(function (r1) { return r1.retire && r1.pos === x.id; });
        say('Saved', levels + (v !== 'kalshi' ? '.' : waiting ? '. Its alerts are being updated.' : '. Alerts updated.')); }
      renderJournal(true);
    });
    add(box, go, el('div', 'small', v === 'kalshi' ? 'Saving sets a price alert at each level. Nothing is sent to Kalshi and no order is placed.' : 'Kept as a note only. Alerts watch Kalshi prices, so there is no alert for a Polymarket position.'));
    openSheetNow(); var myKey = sheetKey;
  }
  // Eight matchup pages are read per refresh. A Polymarket holding has no other source for its price, so those come
  // first; the rest take turns, a different eight each time, so no position waits for ever behind the first eight.
  var heldTurn = 0;
  var pmHeld = function (open) {
    var uniq = function (list) { var seen = {}; return list.filter(function (e) { if (seen[e]) return false; seen[e] = 1; return true; }); };
    var pm = uniq(open.filter(function (x) { return venueOf(x) === 'polymarket'; }).map(function (x) { return x.event; })); var rest = uniq(open.map(function (x) { return x.event; })).filter(function (e) { return pm.indexOf(e) < 0; });
    var take = function (list, n) { if (n <= 0) return []; if (list.length <= n) return list; var out = []; for (var i = 0; i < n; i++) out.push(list[(heldTurn * n + i) % list.length]); return out; };
    var a = take(pm, rest.length ? 6 : 8); var b = take(rest, 8 - a.length); heldTurn++; return a.concat(b);
  };
  // Alerts a position is owed: its target or stop was saved but the device would not keep the alert for it at the time.
  // Each time Positions is drawn they are tried again, level by level. A level that already has an alert of this
  // position's, armed or already reached, is left alone.
  // ...and brought into line: an alert that is there at the wrong price is changed to the level's price, and one at a
  // level that has since been cleared is removed. "There is an alert for this operation" used to be enough, so a
  // target edited from 80c to 90c while the device could not store the change was shown as "Alert on" with the logger
  // still watching 80c, and was never repaired.
  // Second: an alert that says it belongs to a position (pos) that is no longer open has outlived it. Closing or
  // deleting removes them, but the removal can fail to be stored, and a tab that had not heard of a new alert could
  // not remove it. They are removed here. Only when the journal itself was read from storage as a list: an unreadable
  // journal is not "no positions".
  function mendAlerts() {
    if (jBad) return; // an unreadable journal says nothing about which positions exist: no alert is made, changed or removed on its account
    var ch = false; var paid = [];
    J.forEach(function (x) {
      if (!x.alertsOwed) return; if (x.status !== 'open' || venueOf(x) !== 'kalshi') { paid.push(x.id); ch = true; return; }
      var ok = true;
      [['bid>=', x.target], ['bid<=', x.stop]].forEach(function (o) {
        var mine2 = R.filter(function (r) { return r.pos === x.id && r.op === o[0] && !r.retire; }); var armed = mine2.filter(function (r) { return !r.fired; })[0];
        // An alert of this position's that was reached on this screen at a level the position no longer has (the
        // target was raised, the device could not keep the alert's change, and the page then saw the old level) is
        // switched off: the logger may never have seen that price and still be watching it. The save sheet does the
        // same; this is the path taken when the sheet's own change to the alert was not stored. 80c stayed armed
        // beside the new 90c, and was pushed.
        mine2.filter(function (r) { return r.fired && (!has(o[1]) || Math.abs(r.price - o[1]) > 1e-9); }).forEach(function (r) { if (dropRule(r.id) === false) ok = false; });
        if (!has(o[1])) { if (armed && dropRule(armed.id) === false) ok = false; return; }
        if (armed) { if (Math.abs(armed.price - o[1]) > 1e-9 && !changeRule(armed.id, function (y) { y.price = o[1]; y.created = nowS(); })) ok = false; return; }
        if (mine2.some(function (r) { return r.fired && Math.abs(r.price - o[1]) < 1e-9; })) return; // already reached at this level: nothing is owed
        if (!x.ticker || !addRuleRaw({ event: x.event, ticker: x.ticker, side: x.side, name: last(x.name), title: x.title, op: o[0], price: o[1], pos: x.id })) ok = false;
      });
      if (ok) { paid.push(x.id); ch = true; }
    });
    if (ch) updateJ(function (list) { paid.forEach(function (id) { var y = rowJ(list, id); if (y) delete y.alertsOwed; }); });
    // Alerts whose position is closed or gone are removed, by the journal as the DEVICE has it now, and only when that
    // could be read as a list (the memory copy can be behind another tab; an unreadable journal is not "no positions").
    var now0 = readJ();
    if (now0.ok && now0.raw !== null) { var openIds = {}; now0.list.forEach(function (x) { if (x.status === 'open') openIds[x.id] = 1; });
      R.filter(function (r) { return !r.retire && r.pos !== null && r.pos !== undefined && !openIds[r.pos]; }).forEach(function (r) { dropRule(r.id); }); } // reached ones too: the logger may still have them armed (see posAll)
  }
  function posTick() { var open = J.filter(function (x) { return x.status === 'open'; }); if (open.length) quotes(open.map(function (x) { return x.event; }), pmHeld(open)).then(function () { if (location.hash === '#positions') renderJournal(true); }); }
  // A button that takes two taps (Delete, a sale whose size is not known) is waiting for its second tap: the list is
  // not rebuilt under it. A price refresh or an answer from the alert server arriving in between used to put the
  // button back to "Delete", and the second tap armed it again instead of deleting.
  var posHold = 0; function holdRedraw(ms) { posHold = Date.now() + ms; }
  function renderJournal(noFetch, force) { // force: redraw even under someone typing (after a tap that changed something)
    freshR(); freshJ(); // the alerts and the journal as the shared storage has them now, before any position looks up its own
    mendAlerts();
    var typing = document.activeElement && document.activeElement.tagName === 'INPUT' && $('positionsView').contains(document.activeElement);
    var closed = J.filter(function (x) { return x.status !== 'open'; });
    var done = closed.filter(function (x) { return !x.feeUnknown; }); var open = J.filter(function (x) { return x.status === 'open'; });
    if (!noFetch && open.length) quotes(open.map(function (x) { return x.event; }), pmHeld(open)).then(function () { if (location.hash === '#positions') renderJournal(true); });
    if ((typing || Date.now() < posHold) && noFetch && !force) return; // do not rebuild the list under someone typing a price, or between the two taps of a button that takes two
    posHold = 0;
    var po = $('pOpen'); po.replaceChildren();
    // The stored journal could not be read. That is said, with what it means and one way out; it is never drawn as
    // "No open positions". Whatever this tab still has in memory from before is shown under it, read-only in effect:
    // every change goes through updateJ, which refuses while the stored text is unreadable.
    if (jBad) {
      var jb = el('div', 'flag'); var jt = el('div', '');
      add(jt, el('b', '', 'The positions saved on this device could not be read.'), el('div', 'small', 'The saved text is damaged. Nothing has been changed or removed, and the alerts that belong to those positions are left as they are. You can set the damaged list aside (it is kept on this device, not deleted) and start a new one.'));
      var jgo = el('button', 'go', 'Set it aside and start a new list'); jgo.type = 'button';
      jgo.addEventListener('click', function () {
        var raw = null; try { raw = localStorage.getItem('ce-journal'); } catch (e) { raw = null; }
        // ...as it is stored NOW. This notice may be an old one: the list may have been set aside in another tab since,
        // and positions saved to the new one. Tapping the button here then used to write an empty list over those
        // positions, file the good list as "damaged" over the text that really was, and cut every alert loose.
        var now1 = readJ(); if (now1.ok) { freshJ(); renderJournal(); say('Already repaired', 'The list was repaired in another tab. Nothing was changed here.'); return; }
        // Their alerts first: each becomes an alert of its own (no position), so starting a new list does not read as
        // "their positions are gone" and switch them off. If the device will not keep that, nothing is started.
        freshR(); var held = R.filter(function (r) { return r.pos !== null && r.pos !== undefined; }); var posWas = held.map(function (r) { return r.pos; }); held.forEach(function (r) { r.pos = null; });
        if (held.length && saveR() === false) { held.forEach(function (r, i) { r.pos = posWas[i]; }); say('Not saved', STORE_FAIL); return; }
        try { if (typeof raw === 'string') { var before = localStorage.getItem('ce-journal-damaged'); if (typeof before === 'string' && before !== raw) localStorage.setItem('ce-journal-damaged-1', before); localStorage.setItem('ce-journal-damaged', raw); } localStorage.setItem('ce-journal', '[]'); } /* an earlier damaged list is kept too, not written over */ catch (e) { held.forEach(function (r, i) { r.pos = posWas[i]; }); saveR(); say('Not saved', STORE_FAIL); return; }
        freshJ(); renderJournal(true, true); say('A new list was started', 'The damaged one is kept on this device under "ce-journal-damaged". Alerts that belonged to its positions are now on their own: check them in Alerts.'); });
      jt.appendChild(jgo); add(jb, icon('alert'), jt); po.appendChild(jb);
    }
    if (!open.length && !jBad) po.appendChild(el('div', 'empty', 'No open positions. Open any matchup and choose Track position. It then shows here with its current sell price and how far it is from your target and stop.'));
    open.forEach(function (x) { po.appendChild(posCard(x)); });
    var net = done.reduce(function (q, x) { return q + pnlOf(x); }, 0); var wins = done.filter(function (x) { return pnlOf(x) > 0; }).length;
    var sum = $('jSum'); sum.replaceChildren();
    var used = Object.keys(VENUES).filter(function (k) { return J.some(function (x) { return venueOf(x) === k; }); });
    if (J.some(function (x) { return x.feeUnknown; })) sum.appendChild(el('div', 'small', 'Entries with unknown fees are excluded from the totals.'));
    if (used.length < 2) sum.appendChild(trio([['Closed result', done.length ? (net >= 0 ? '+' : '') + money(net) : '–', done.length ? (net >= 0 ? 'up' : 'down') : ''], ['Record', done.length ? wins + '-' + (done.length - wins) : '–'], ['Open stake', money(open.reduce(function (q, x) { return q + x.cost; }, 0))]]));
    else { // money on different venues is never added together
      var vk = el('div', 'kv k4'); add(vk, el('span', 'k', ''), el('span', 'h', 'Closed'), el('span', 'h', 'Record'), el('span', 'h', 'Open stake'));
      used.forEach(function (k) { var dn = done.filter(function (x) { return venueOf(x) === k; }); var n = dn.reduce(function (q, x) { return q + pnlOf(x); }, 0); var w = dn.filter(function (x) { return pnlOf(x) > 0; }).length;
        add(vk, el('span', 'k', VENUES[k]), el('span', 'num ' + (dn.length ? (n >= 0 ? 'up' : 'down') : ''), dn.length ? (n >= 0 ? '+' : '') + money(n) : '–'), el('span', 'num', dn.length ? w + '-' + (dn.length - w) : '–'), el('span', 'num', money(open.filter(function (x) { return venueOf(x) === k; }).reduce(function (q, x) { return q + x.cost; }, 0)))); });
      sum.appendChild(vk);
    }
    if (done.length) { var staked = done.reduce(function (q, x) { return q + x.cost; }, 0); sum.appendChild(el('div', 'small', 'Return on money staked: ' + (100 * net / staked).toFixed(1) + '% over ' + done.length + ' closed trades. ' + (done.length < 100 ? 'Under 100 trades this is mostly luck either way.' : ''))); }
    var list = $('jList'); list.replaceChildren();
    if (!closed.length) list.appendChild(el('div', 'empty', 'Nothing closed yet.'));
    closed.forEach(function (x) {
      var c = el('div', 'card'); var top = el('div', 'top'); var pl = pnlOf(x);
      add(top, el('b', '', x.name), el('span', 'chip' + (x.feeUnknown ? '' : pl > 0 ? ' good' : ' bad'), x.feeUnknown ? x.status + ' · Fee unknown' : (x.status === 'sold' ? 'Sold at ' + (has(x.exit) && !Core.onCent(x.exit) ? c1(x.exit) : cents(x.exit)) + ', ' : x.status === 'won' ? 'Won, ' : 'Lost, ') + (pl >= 0 ? '+' : '') + money(pl)));
      add(c, top, el('div', 'small', VENUES[venueOf(x)] + (x.source === 'quote' ? ' · Saved at the quoted price · ' : ' · Entered by hand · ') + x.title + ' · ' + day(x.t) + ' ' + clock(x.t)), el('div', '', x.qty + ' contracts at ' + cents(x.price) + (x.feeUnknown ? ', total unknown' : ', cost ' + money(x.cost))), el('div', 'small', 'App said: ' + (x.readTitle || 'nothing') + (has(x.fair) ? ' (model fair ' + cents(x.fair) + ')' : '')));
      var seg = el('div', 'seg'); var btn = function (label, fn) { var b = el('button', '', label); b.type = 'button'; b.addEventListener('click', fn); seg.appendChild(b); };
      // Both go through updateJ, by id: the row is found in the journal as the device has it now, and nothing else in
      // it is touched. If the device does not keep the change, the row stays exactly as it is and the banner says so.
      btn('Reopen', function () { var res = updateJ(function (list) { var y = rowJ(list, x.id); if (!y) return 'gone'; if (y.status === 'open') return 'open'; y.status = 'open'; y.exit = null; delete y.closed; delete y.exitQuoteAt; });
        renderJournal(res.ok ? false : true, true); if (!res.ok) { if (res.why === 'gone') say('Already removed', 'This position was removed in another tab.'); else if (res.why !== 'open') sayJ(res); } });
      btn('Delete', function () { var res = updateJ(function (list) { var at = -1; for (var i = 0; i < list.length; i++) if (list[i].id === x.id) at = i; if (at < 0) return 'gone'; if (list[at].status === 'open') return 'open'; list.splice(at, 1); });
        renderJournal(true, true); if (!res.ok) { if (res.why === 'open') say('That position is open again', 'It was reopened in another tab, so it was not deleted. Close or delete it from the open list.'); else if (res.why !== 'gone') sayJ(res); } });
      c.appendChild(seg); list.appendChild(c);
    });
    var by = $('jBy'); by.replaceChildren(); var groups = {};
    done.forEach(function (x) { var g = groups[x.read] = groups[x.read] || { n: 0, net: 0, w: 0 }; g.n++; g.net += pnlOf(x); if (pnlOf(x) > 0) g.w++; });
    var names = { bet: 'Set-break gap', lean: 'Lean', watch: 'Small bet if stats agree', pass: 'App said no bet', none: 'No read' };
    if (!done.length) { by.appendChild(el('div', 'small', 'Once trades are closed, this shows whether you do better when you follow the app or when you ignore it.')); return; }
    var kv = el('div', 'kv'); add(kv, el('span', 'k', ''), el('span', 'h', 'Record'), el('span', 'h', 'Net'));
    Object.keys(groups).forEach(function (k) { var g = groups[k]; add(kv, el('span', 'k', names[k] || k), el('span', 'num', g.w + '-' + (g.n - g.w)), el('span', 'num ' + (g.net >= 0 ? 'up' : 'down'), (g.net >= 0 ? '+' : '') + money(g.net))); });
    by.appendChild(kv);
  }


  // ---------- phone alerts through the background logger ----------
  // The alert server. One address, fixed here and in sw.js (a check keeps the two the same). It used to be editable on
  // this page and kept in storage, while the service worker, which is what actually fetches and acknowledges alerts,
  // always used its own: change the box and the page signed up with one server while the phone listened to another.
  var LOGGER_DEFAULT = 'https://court-edge-logger.jnikam1.workers.dev';
  // A sign-off the logger has not confirmed: this phone's old push address, kept until it has. (Memory as well as
  // storage, so a phone that cannot store anything still retries for as long as the app stays open.)
  var OFF_OWED = 'Notifications are off on this phone, but the alert server has not confirmed it, so it still has this phone\'s old sign-up and alerts on record. Tap Turn off to try again; it is also tried each time the app or this tab opens.';
  var offMem = null;
  var offPending = function () { var v = null; try { v = JSON.parse(localStorage.getItem('ce-signoff') || 'null'); } catch (e) { v = null; } return v && typeof v.endpoint === 'string' && v.endpoint ? v : offMem; };
  // Which sign-up of an address this phone holds, as the logger named it (gen). A sign-off says which one it means,
  // so one that is held up on the way cannot remove a sign-up made after it on the same address.
  var genMem = null;
  var genOf = function (ep) { var v = genMem; if (!v) { try { v = JSON.parse(localStorage.getItem('ce-subgen') || 'null'); } catch (e) { v = null; } } return v && v.endpoint === ep && typeof v.gen === 'string' && v.gen ? v.gen : undefined; };
  var genKeep = function (ep, gen) { if (typeof gen !== 'string' || !gen || !ep) return; if (genMem && genMem.endpoint === ep && genMem.gen === gen) return; genMem = { endpoint: ep, gen: gen }; try { localStorage.setItem('ce-subgen', JSON.stringify(genMem)); } catch (e) {} };
  var offKeep = function (ep) { offMem = { endpoint: ep, t: Math.floor(Date.now() / 1000) }; var g0 = genOf(ep); if (g0) offMem.gen = g0; try { localStorage.setItem('ce-signoff', JSON.stringify(offMem)); } catch (e) {} };
  var offDone = function () { offMem = null; try { localStorage.setItem('ce-signoff', ''); } catch (e) {} };
  // Send the sign-off that is owed, if one is. Never for the address this phone is using NOW: if the phone has since
  // been signed up again and the browser gave it the same address, an old sign-off would remove the new sign-up.
  // loud: the caller wants the failure (the button); otherwise it is tried quietly and the panel is redrawn.
  function finishOff(loud) {
    var p = offPending(); if (!p) return Promise.resolve(false);
    var go = function (cur) {
      if (cur && cur.endpoint === p.endpoint) { offDone(); return false; }
      return lg('/unsubscribe', { endpoint: p.endpoint, gen: typeof p.gen === 'string' ? p.gen : undefined }).then(function () { offDone(); return true; }); };
    var got = !('serviceWorker' in navigator) ? Promise.resolve(null) : navigator.serviceWorker.getRegistration().then(function (reg) { return reg ? reg.pushManager.getSubscription() : null; });
    var run = got.then(go);
    if (loud) return run;
    return run.then(function (sent) { if (sent) { if (pu.msg === SUB_PENDING) pu.msg = SUB_MOVED; else if (pu.msg && pu.msg.indexOf(OFF_OWED) === 0) pu.msg = 'Alerts are off for this phone.'; if (location.hash === '#alerts') renderPush(); } return sent; }, function () { return false; });
  }
  var pu = { url: LOGGER_DEFAULT, msg: '', status: null, research: false }; try { localStorage.removeItem('ce-logger'); } catch (e) {}
  // The push address the logger last confirmed for this phone (ce-sub). A browser can replace a phone's address on its
  // own. The logger then still has the old one, with this phone's alerts armed under it, and knows nothing of the new
  // one. So when the address the browser gives is not the one remembered, the old one is signed off (through the same
  // route as Turn off, so it is retried until confirmed) and the page says what happened. The new address is NOT
  // signed up on its own: that stays a tap on "Turn on alerts on this phone".
  var subKnown = function (set) { try { if (set === true) { withSub(function (s) { if (s && s.endpoint) { try { localStorage.setItem('ce-sub', s.endpoint); } catch (e) {} } }); return null; } if (set === false) { localStorage.removeItem('ce-sub'); return null; } return localStorage.getItem('ce-sub'); } catch (e) { return null; } };
  var SUB_PENDING = 'The browser gave this phone a new push address. The alert server has not confirmed retirement of the old address. It may still receive alerts. This device will retry automatically.';
  var SUB_MOVED = 'The browser gave this phone a new push address. The old one has been signed off, so nothing is sent to an address that is no longer this phone. Tap "Turn on alerts on this phone" to get alerts at the new one.';
  var subMoved = function (sub) { var known = subKnown(); if (!sub || !sub.endpoint || !known || known === sub.endpoint) return false; offKeep(known); subKnown(false); pu.msg = SUB_PENDING; pu.dead = true; freshR(); R.forEach(function (r) { r.remote = false; if (r.sync && !r.retire) r.sync = null; }); saveR(); finishOff(false); return true; };
  var canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  var isHome = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/sw.js').catch(function () {}); }
  var keyBytes = function (b) { var p = '='.repeat((4 - b.length % 4) % 4); var raw = atob((b + p).replace(/-/g, '+').replace(/_/g, '/')); var out = new Uint8Array(raw.length); for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i); return out; };
  // A change (an alert saved, paused or deleted, a phone signed up or off, a choice kept) is confirmed only by the
  // logger's own "ok". It says so on every change it makes. An answer that came back 200 with nothing in it, or with
  // something that is not the logger's ({} from a proxy, a bare word), used to count: Pause then read "Paused" while
  // the logger still had the alert switched on, and the phone was pushed for it.
  var LG_CHANGES = { '/rules': 1, '/rules/delete': 1, '/subscribe': 1, '/unsubscribe': 1, '/prefs': 1 };
  var lg = function (path, body) { return fetch(pu.url.replace(/\/+$/, '') + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' }).then(function (r) { return r.json().then(function (d) { if (d && d.error) { var e = new Error(d.error); e.status = r.status; throw e; } if (r.ok === false) { var e2 = new Error('The alert server answered ' + r.status); e2.status = r.status; throw e2; }
    if (body && LG_CHANGES[path] === 1 && !(d && typeof d === 'object' && d.ok === true)) { var e3 = new Error('The alert server did not confirm the change.'); e3.status = r.status; e3.unconfirmed = true; throw e3; }
    return d; }); }); };
  // The server only learns the union of eligible game ids, after an explicit
  // opt-in. Re-read both local lists before each write, including on other tabs.
  function injuryGames() {
    var journal = readJ(), games = [];
    if (journal.ok) journal.list.forEach(function (x) { if (x.status === 'open') games.push(x.event); });
    if (freshW()) Object.keys(W).sort(function (a,b) { return (W[b] && W[b].t || 0) - (W[a] && W[a].t || 0); }).forEach(function (k) { games.push(k); });
    return Array.from(new Set(games.filter(function (x) {
      return typeof x === 'string' && /^KX(NFL|NBA)GAME-[A-Z0-9-]{1,64}$/.test(x);
    }))).slice(0,256).sort();
  }
  function readInjuries(ep, d) {
    if (!d || typeof d.injuries !== 'boolean' || !Array.isArray(d.games)) return;
    var old = pu.injury;
    if (old && ep === old.ep && old.gen === d.gen && d.injuryRev < old.rev) return;
    pu.injury = { ep: ep, gen: d.gen, on: d.injuries, rev: d.injuryRev, games: d.games.sort() };
    if ((!old || old.rev !== d.injuryRev || old.ep !== ep || old.on !== d.injuries) && location.hash === '#alerts') renderPush();
    syncInjuries();
  }
  function syncInjuries(choice) {
    var state = pu && pu.injury, manual = typeof choice === 'boolean';
    if (!state || pu.dead || pu.injuryBusy || (!manual && !state.on)) return;
    var games = choice === false ? [] : injuryGames();
    if (!manual && JSON.stringify(games) === JSON.stringify(state.games)) return;
    pu.injuryBusy = true;
    function failed(msg) {
      pu.injuryBusy = false;
      pu.msg = msg;
      if (location.hash === '#alerts') renderPush();
    }
    withSub(function (sub) {
      if (!sub || state.ep !== sub.endpoint || offPending()) {
        failed('Could not confirm this phone. Refresh Alerts to check injury settings.');
        return;
      }
      var body = { endpoint: state.ep, gen: state.gen, injuryRev: state.rev, games: games };
      if (manual) body.injuries = choice;
      lg('/prefs', body).then(function (d) {
        if (typeof d.injuries !== 'boolean') throw new Error('Missing preference');
        pu.injuryBusy = false;
        if (manual) pu.msg = d.injuries ? 'Injury alerts are on for saved games and open positions.' : 'Injury alerts are off.';
        readInjuries(state.ep, Object.assign({}, d, { gen: state.gen }));
        if (manual) {
          try { localStorage.setItem('ce-injury-refresh', String(Date.now())); } catch (e) {}
          if (location.hash === '#alerts') renderPush();
        }
      }).catch(function (e) {
        failed('Injury settings could not be confirmed. Reopen Alerts to retry.');
        if (e.status === 409) pullRules();
        if (e.status === 403) subDead();
      });
    });
  }
  function renderPush() {
    var box = $('pBox');
    var keepInjuryFocus = document.activeElement && document.activeElement.id === 'injuryChoice';
    box.replaceChildren();
    if (!isHome) box.appendChild(el('div', 'verdict watch', 'On an iPhone this only works from the Home Screen copy of the app. In Safari tap Share, then Add to Home Screen, then open Court Edge from the new icon and come back to this box.'));
    else if (!canPush) box.appendChild(el('div', 'verdict watch', 'This browser does not support notifications for web apps.'));
    var adv = el('details', 'adv'); add(adv, el('summary', '', 'Alert server'), el('div', 'small', pu.url.replace(/^https:\/\//, '') + '. Fixed in the app, so the page and the phone alerts always use the same one.'));
    var seg = el('div', 'seg'); var btn = function (label, fn) { var b = el('button', '', label); b.type = 'button'; b.addEventListener('click', fn); seg.appendChild(b); };
    btn('Turn on alerts on this phone', function () {
      if (!pu.url) { pu.msg = 'Paste the logger address first.'; renderPush(); return; }
      if (!canPush) { pu.msg = 'Notifications are not available here. Open the app from the Home Screen icon.'; renderPush(); return; }
      var ask = Notification.requestPermission(); // must be asked straight from the tap
      Promise.resolve(ask).then(function (perm) { if (perm !== 'granted') throw new Error('Notifications were not allowed. Allow them for Court Edge in iPhone Settings, then try again.'); return Promise.all([navigator.serviceWorker.ready, lg('/vapid')]); })
        .then(function (x) { var fresh = function () { return x[0].pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(x[1].key) }); };
          if (!pu.dead) return fresh(); // an address the logger no longer accepts is given up first, so the browser issues a new one
          return x[0].pushManager.getSubscription().then(function (old) { return old ? old.unsubscribe() : null; }).then(fresh, fresh); })
        .then(function (sub) { var owed0 = offPending(); if (owed0 && owed0.endpoint === sub.endpoint) offDone(); return lg('/subscribe', { endpoint: sub.endpoint }).then(function (d0) { genKeep(sub.endpoint, d0 && d0.gen); return d0; }); })
        .then(function (d) { subKnown(true); pu.injury = null; pu.research = !!(d && d.research); pu.msg = 'Alerts are on for this phone. Send a test to check.'; pu.dead = false; freshR(); R.forEach(function (r) { r.remote = false; }); saveR(); pullRules(); loadLogger(); }) // a new sign-up starts with no alerts on the logger: send this phone's
        .catch(function (e) { pu.msg = 'Could not turn alerts on: ' + e.message; renderPush(); });
    });
    btn('Send a test alert', function () {
      if (!pu.url) return; if (!canPush) { pu.msg = 'Notifications are not available here. Open the app from the Home Screen icon.'; renderPush(); return; }
      pu.msg = 'Sending…'; renderPush();
      navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); })
        .then(function (sub) { if (!sub) throw new Error('Turn on alerts on this phone first.'); return lg('/test', { endpoint: sub.endpoint }); }) // the test goes to this phone only
        .then(function (r) { pu.msg = r.delivered ? 'Sent to this phone. It should arrive within a few seconds.' : 'The push service did not accept it (code ' + r.status + '). Turn alerts off and on again.'; renderPush(); })
        .catch(function (e) { pu.msg = 'Test failed: ' + e.message; renderPush(); });
    });
    // Turning alerts off is two steps: the browser gives up this phone's push address, and the logger is told to forget
    // it and its alerts. The address is written down BEFORE the first step (offKeep), because after it the browser no
    // longer knows it, and the second step can fail. Until the logger has confirmed, the panel says exactly that, the
    // button sends the sign-off again, and so does opening the app or this tab (finishOff). The second tap used to
    // find no subscription, say "Alerts are off for this phone" and send nothing, while the logger kept the sign-up
    // and went on watching its alerts.
    btn('Turn off', function () { if (!canPush) return; navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return finishOff(true);
      var ep = sub.endpoint; offKeep(ep);
      return sub.unsubscribe().then(function (ok) { if (ok === false) throw new Error('not given up'); }).then(function () { subKnown(false);
        // The browser has given the address up: from here no push can reach this phone, whatever the logger answers.
        // The alerts stop saying "push to this device" now, not when the logger confirms. (With the logger refusing,
        // the panel said the sign-off was not confirmed and every alert under it still said it would be pushed here.)
        pu.on = false; pu.injury = null; freshR(); R.forEach(function (r) { r.remote = false; r.sync = null; }); saveR(); if (location.hash === '#alerts') renderRules();
        return finishOff(true); }, function () { offDone(); throw new Error('This phone could not turn its notifications off. Nothing was changed; try again.'); }); })
      .then(function () { pu.msg = 'Alerts are off for this phone.'; pu.dead = false; freshR(); R.forEach(function (r) { r.remote = false; r.sync = null; }); saveR(); if (location.hash === '#alerts') renderRules(); loadLogger(); })
      .catch(function (e) { pu.msg = offPending() ? OFF_OWED + ' (' + e.message + ')' : e.message; renderPush(); }); });
    box.appendChild(seg);
    if (offPending() && pu.msg !== SUB_PENDING && !(pu.msg && pu.msg.indexOf(OFF_OWED) === 0)) { var ow2 = el('div', 'flag'); add(ow2, icon('alert'), el('span', '', OFF_OWED)); box.appendChild(ow2); }
    if (pu.msg) box.appendChild(el('div', 'small', pu.msg));
    // Research alerts are a separate choice, off until asked for. They are the app's paper-trade setups: rules with a
    // short record or none, tested on paper, not recommendations. Your own price alerts, wallet moves and injury news
    // do not depend on this switch.
    if (pu.on) {
      var injuries = pu.injury;
      if (injuries) {
        var group = el('div','seg');
        var ib = el('button','', 'Injury alerts: ' + (injuries.on ? 'on' : 'off'));
        ib.id = 'injuryChoice'; ib.type = 'button'; ib.setAttribute('aria-pressed', String(injuries.on)); ib.disabled = !!pu.injuryBusy;
        ib.addEventListener('click', function () { syncInjuries(!injuries.on); });
        group.appendChild(ib);
        add(box, group, el('div','small','Off by default. Get one update per game per check for key NBA or NFL players ruled out or confirmed available in the six hours before the game. Only saved games and open positions qualify. Turning this on shares their game IDs with the alert server.'));
      }
      var rs = el('div', 'seg'); var rb = el('button', '', 'Research alerts: ' + (pu.research ? 'on' : 'off')); rb.type = 'button'; rb.setAttribute('aria-pressed', String(!!pu.research));
      rb.addEventListener('click', function () { var to = !pu.research; withSub(function (sub) { if (!sub) { pu.msg = 'Turn on alerts on this phone first.'; renderPush(); return; }
        lg('/prefs', { endpoint: sub.endpoint, research: to }).then(function (d) { pu.research = !!(d && d.research); pu.msg = pu.research ? 'Research alerts are on for this phone.' : 'Research alerts are off for this phone.'; renderPush(); }).catch(function (e) { if (e && e.status === 403) { subDead(); return; } pu.msg = 'Could not change it: ' + e.message; renderPush(); }); }); });
      rs.appendChild(rb); add(box, rs, el('div', 'small', 'Research alerts tell you when one of the paper-trade setups below opens or closes a trade. They are tests on paper with small samples and no held-out check, not advice to trade. Off unless you turn them on.'));
    }
    var st = pu.status;
    if (st && st.ok) box.appendChild(el('div', 'small', 'Logger ' + (st.last ? 'last ran ' + ago(st.last.t) : 'has not run yet') + '. ' + st.snapshots.toLocaleString() + ' price snapshots stored' + (st.since ? ' since ' + day(st.since) : '') + ', ' + st.alertsLogged + ' whale alerts logged, ' + st.phones + (st.phones === 1 ? ' phone' : ' phones') + ' signed up.'));
    else if (pu.url && st === false) box.appendChild(el('div', 'small err', 'Could not reach the alert server just now. Phone alerts cannot be turned on or tested until it answers.'));
    if (st && st.skippedFees) box.appendChild(el('div','small', 'Missing fees blocked ' + st.skippedFees + ' paper entry checks since tracking began. Repeat checks count separately.'));
    if (st && st.last && st.last.pendingHoldings) box.appendChild(el('div','small', st.last.pendingHoldings + ' wallet updates are waiting for complete holdings.'));
    box.appendChild(adv);
    box.appendChild(el('div', 'small', 'The logger checks every minute and sends your own price alerts first, then big wallet moves, even with the app closed. Injury and research alerts have separate settings.'));
    if (keepInjuryFocus && ib && !ib.disabled) ib.focus();
  }
  // The decision engine's record: each setup's closed paper trades, then the latest ones.
  // Money flow: every match in play or about to start, ranked by dollars traded on Kalshi in the last ten minutes.
  var MO = { sport: 'all', data: null }; try { var m0 = localStorage.getItem('ce-msport'); if (m0) MO.sport = m0; } catch (e) {}
  function renderMoney() {
    var seg = $('mSport'); seg.replaceChildren();
    SPORTS.forEach(function (o) { var b = el('button', '', o[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(MO.sport === o[0])); b.addEventListener('click', function () { MO.sport = o[0]; try { localStorage.setItem('ce-msport', o[0]); } catch (e) {} renderMoney(); }); seg.appendChild(b); });
    var box = $('mList'); var d = MO.data; if (!d) return; box.replaceChildren();
    var rows = (d.rows || []).filter(function (r) { return MO.sport === 'all' || r.league === MO.sport; });
    if (!rows.length) { box.appendChild(el('div', 'empty', 'Nothing in play or starting soon' + (MO.sport === 'all' ? '' : ' in this sport') + ' right now.')); return; }
    add(box, el('div', 'list-head', 'Most money first · buyers only, by the side they backed'));
    rows.forEach(function (r) {
      var a = el('a', 'row money'); a.href = '#m=' + encodeURIComponent(r.event); var tn = r.league === 'tennis'; var A = tn ? last(r.a.name) : r.a.name, B = tn ? last(r.b.name) : r.b.name; // players by last name, teams and fighters in full
      var top = el('div', 'top'); add(top, el('b', '', r.a.name + ' v ' + r.b.name), el('span', 'chip' + (r.state === 'live' ? ' live' : ''), r.label + (r.state === 'live' ? ' · ' + (r.text || 'in play') : ' · soon')));
      a.appendChild(top);
      // No figure is not always "no trades": when a tape could not be read, that is what is said. (r.flow is missing on an answer from an older build of the app's server, which is read as before.)
      if (r.flow === 'unavailable') a.appendChild(el('div', 'small', 'The trades for this one could not be read just now' + (r.cut ? ' (only the last ' + (r.cut < 90 ? r.cut + ' seconds' : Math.round(r.cut / 60) + ' minutes') + ' of both sides)' : '') + ', so there is no figure. This is not "no trades".'));
      else if (!r.f || !(r.f.a + r.f.b)) a.appendChild(el('div', 'small', r.f && r.f.partial ? 'No trades in the last ' + r.f.mins + ' minutes, which is as far back as both sides could be read.' : 'No trades in the last 10 minutes.'));
      else {
        var tot = r.f.a + r.f.b; var pa = Math.round(r.f.a / tot * 100); var w = el('div', 'flow'); var bar = el('div', 'bar'); var fa = el('span', 'fa'); fa.style.width = pa + '%'; bar.appendChild(fa);
        var kv = el('div', 'kv'); kv.style.gridTemplateColumns = '1fr 1fr'; add(kv, el('span', '', A + ' ' + usd(r.f.a) + ' (' + pa + '%)'), el('span', 'num', B + ' ' + usd(r.f.b) + ' (' + (100 - pa) + '%)'));
        add(w, bar, kv, el('div', 'small', 'Last ' + r.f.mins + ' min · ' + r.f.n + ' trades · ' + A + ' ' + cents(r.a.ask) + ', ' + B + ' ' + cents(r.b.ask) + (r.big ? ' · biggest ' + usd(r.big.usd) + ' on ' + (r.big.side === 'a' ? A : B) + ' at ' + cents(r.big.price) : ''))); a.appendChild(w);
      }
      box.appendChild(a);
    });
    $('mStatus').textContent = 'Kalshi trades in the last 10 minutes on every match in play or about to start. Updated ' + new Date(d.asOf).toLocaleTimeString() + '.';
  }
  function loadMoney() { renderMoney(); get('/api/sports?view=money').then(function (d) { MO.data = d; renderMoney(); }).catch(function () { if (!MO.data) $('mList').replaceChildren(el('div', 'empty', 'Could not load the trade tape. It retries every 30 seconds.')); }); }
  function loadSignals() {
    var box = $('sigBox'); if (!pu.url) { box.replaceChildren(el('div', 'empty', 'Needs the alert server address, under Advanced below.')); return; }
    lg('/signals').then(function (d) {
      box.replaceChildren(); var sg = function (x) { return (x >= 0 ? '+' : '') + x + '¢'; };
      if (d.error) box.appendChild(el('div', 'small err', 'The engine hit an error on its last run: ' + d.error));
      (d.summary || []).forEach(function (s) {
        var c = el('div', 'card'); var top = el('div', 'top'); top.appendChild(el('b', '', s.label));
        top.appendChild(el('span', 'chip' + (s.n && s.avg > 0 ? ' good' : ''), s.n ? sg(s.avg) + ' a contract' + (s.gross ? ', gross' : '') : 'No closed trades yet'));
        // every kind of ending on its own: a target hit, a win held to the result, a timed sale up or down, a cancelled plan
        var o = s.out || {}; var bits = []; var say1 = function (n, one, many) { if (n) bits.push(n + ' ' + (n === 1 ? one : many)); };
        say1(o.target, 'sold at its target', 'sold at their target'); say1(o.settledWon, 'held and won', 'held and won'); say1(o.settledLost, 'held and lost', 'held and lost'); say1(o.settledOther, 'settled at a set amount', 'settled at a set amount');
        say1(o.timeoutUp, 'timed out ahead', 'timed out ahead'); say1(o.timeoutDown, 'timed out behind', 'timed out behind'); say1(o.cancelled, 'cancelled by its own stop', 'cancelled by their own stop');
        var left = []; if (o.missed) left.push(o.missed + ' with no sellable quote at the exit'); if (o.void) left.push(o.void + ' never priced'); if (o.flagged) left.push(o.flagged + ' opened from an input later corrected'); if (o.unconfirmed) left.push(o.unconfirmed + ' settled with the result not yet confirmed by Kalshi');
        // How they ended and whether they made money are two different counts. A target can be reached at a loss once
        // both fees are paid, so "sold at its target" is never read as "profitable".
        // A wallet add is a mark, not a trade: the price an hour later against the price when it was seen, with no fee,
        // spread or slippage taken off (s.gross). It is worded as a price move, never as money made after fees.
        var paid = s.lost === undefined || s.lost === null ? '' : s.gross ? ' The price moved the wallet\'s way on ' + s.won + ' and against it on ' + s.lost + (s.flat ? ', unchanged on ' + s.flat : '') + '. Gross: no fee, spread or slippage is taken off.'
          : ' ' + s.won + ' made money after fees, ' + s.lost + ' lost' + (s.flat ? ', ' + s.flat + ' broke even' : '') + (o.targetLost ? ' (' + o.targetLost + ' of the targets reached did not cover the fees)' : '') + '.';
        var line = s.n ? s.n + ' closed' + (bits.length ? ': ' + bits.join(', ') : '') + '.' + paid + (s.m15 !== null ? ' Price ' + sg(s.m15) + ' after 15 minutes' + (s.m15n ? ' (seen in time on ' + s.m15n + ')' : '') + '.' : '') + ' ' : '';
        add(c, top, el('div', 'small', line + (left.length ? 'Left out of the average: ' + left.join(', ') + '. ' : '') + (s.n && s.from ? 'Trades from ' + day(s.from) + ' to ' + day(s.to || s.from) + '. ' : '') + (s.open ? s.open + ' open now. ' : '') + s.basis)); box.appendChild(c);
      });
      if (d.report) box.appendChild(el('div', 'small', [d.report.evidence, d.report.won, d.report.fees, d.report.outcomes].filter(Boolean).join(' ')));
      var U = d.ufc; if (U && U.fights) {
        box.appendChild(el('div', 'list-head', 'UFC favourites, our own record'));
        var uc = el('div', 'card'); var kv = el('div', 'kv k4'); add(kv, el('span', 'k', 'Price at the bell'), el('span', 'h', 'Fights'), el('span', 'h', 'Won'), el('span', 'h', 'Avg price'));
        U.buckets.forEach(function (b) { add(kv, el('span', 'k', Math.round(b.lo * 100) + '¢ to ' + Math.round(b.hi * 100) + '¢'), el('span', 'num', String(b.n)), el('span', 'num', b.n ? Math.round(b.won / b.n * 100) + '%' : '–'), el('span', 'num', b.n ? cents(b.avg) : '–')); });
        add(uc, kv, el('div', 'small', U.won + ' of ' + U.fights + ' favourites won. ' + (U.roll.cards ? 'Rolling the two biggest favourites of each card into each other: ' + U.roll.hit + ' of ' + U.roll.cards + ' cards paid, average payout ' + U.roll.avgPayout + 'x, average return ' + (U.roll.avgReturn >= 0 ? '+' : '') + Math.round(U.roll.avgReturn * 100) + '% a card after fees.' : 'The two-favourite roll needs a finished card.')));
        box.appendChild(uc);
      }
      var rows = (d.signals || []).slice(0, 12);
      if (rows.length) box.appendChild(el('div', 'list-head', 'Latest paper trades'));
      rows.forEach(function (r) {
        var c = el('div', 'card'); var top = el('div', 'top'); var a = el('a', 'lnk'); a.href = r.url ? r.url.replace(/^\//, '') : '#alerts'; a.appendChild(el('b', '', r.name + ' at ' + cents(r.entry)));
        var st = r.status === 'open' ? 'Open' + (r.target ? ', sell at ' + cents(r.target) : '') : (r.status === 'target' ? 'Target hit' : r.status === 'settled' ? (r.exit === 1 ? 'Won' : r.exit === 0 ? 'Lost' : 'Settled at ' + cents(r.exit)) : r.status === 'invalid' ? 'Cancelled' : r.status === 'void' ? 'Never priced' : r.status === 'missed' ? 'No quote at exit' : 'Timed out') + (r.net !== null && r.status !== 'void' && r.status !== 'missed' ? ' ' + sg(r.net) : '');
        var pendingResult = r.how === 'unconfirmed' ||
          (typeof Core !== 'undefined' && Core && Core.outcome && Core.outcome(r).kind === 'unconfirmed');
        if (pendingResult) st = 'Unconfirmed settlement · excluded from totals';
        // A trade opened from an input that was later corrected (flag) is out of every total above. Here it is shown
        // for what it is: excluded, with why, and never dressed as a win.
        if (r.flag) st = 'Excluded' + (r.status !== 'open' && r.status !== 'void' ? ' (was: ' + st + ')' : '');
        add(top, a, el('span', 'chip' + (r.flag || pendingResult ? '' : r.status === 'open' ? ' live' : r.net > 0 ? ' good' : ''), st));
        add(c, top, el('div', 'small', r.title + ' · ' + ago(r.t)), r.flag ? el('div', 'small', r.flag === 'pregame' ? 'Left out of the record: it was opened from a pre-game price that was later corrected, so the plan was wrong from the start.' : 'Left out of the record: one of its inputs was later corrected.') : null, el('div', 'small', r.why)); box.appendChild(c);
      });
      var wg = (d.whales || []).filter(function (w) { return w.n >= 3; }).slice(0, 6);
      if (wg.length) { box.appendChild(el('div', 'list-head', 'Whales whose adds moved the price their way (next hour, before any costs)')); wg.forEach(function (w) { var c = el('div', 'card'); var top = el('div', 'top'); add(top, el('b', '', w.whale + ', ' + w.cat), el('span', 'chip' + (w.grade > 0 ? ' good' : ''), sg(w.grade) + ' graded')); add(c, top, el('div', 'small', w.n + ' adds seen, average ' + sg(w.avg) + ' in the hour after. Gross: no fee, spread or delay taken off. Small samples are pulled toward the average for that sport.')); box.appendChild(c); }); if (d.report) box.appendChild(el('div', 'small', d.report.whales)); }
      if (!box.children.length) box.appendChild(el('div', 'empty', 'Nothing recorded yet.'));
    }).catch(function () { box.replaceChildren(el('div', 'empty', 'Could not reach the alert server for the record. It will retry when you reopen this tab.')); });
  }
  function loadInjuries() {
    var box = $('iList'); if (!pu.url) { box.replaceChildren(el('div', 'small', 'Needs the logger address in the box above.')); return; }
    lg('/injuries').then(function (d) {
      var rows = (d.changes || []).slice(0, 12); box.replaceChildren();
      if (!rows.length) { box.appendChild(el('div', 'small', 'No injury updates have been logged yet.')); return; }
      var list = el('div', 'rows');
      rows.forEach(function (x) {
        var a = x.event ? el('a') : el('div'); if (x.event) a.href = '#m=' + encodeURIComponent(x.event);
        var l = el('span', 'l', String(x.lg).toUpperCase() + ' · ' + x.name + ' (' + x.team + '): ' + (x.was ? String(x.was).toLowerCase() + ' to ' : '') + String(x.now).toLowerCase());
        l.appendChild(el('div', 'small', ago(x.t) + (has(x.mid) ? ' · team was ' + cents(x.mid) + ' on Kalshi then' : ''))); a.appendChild(l); list.appendChild(a);
      });
      add(box, list, el('div', 'small', 'From ESPN\'s injury list, checked every minute by the logger.'));
    }).catch(function () { box.replaceChildren(el('div', 'small', 'Could not reach the logger just now.')); });
  }
  function loadLogger() { finishOff(false); withSub(function (sub) { var was = pu.on; pu.on = !!sub; if (pu.on && !was) pullRules(); }); renderPush(); if (!pu.url) return; lg('/status').then(function (s) { pu.status = s; renderPush(); }).catch(function () { pu.status = false; renderPush(); }); }

  // ---------- big-add alerts: checked every minute on any screen ----------
  var al = { data: null, seen: {}, first: true, sound: false, ctx: null, fresh: {} };
  try { al.seen = JSON.parse(localStorage.getItem('ce-alerts-seen') || '{}') || {}; al.first = !localStorage.getItem('ce-alerts-seen'); al.sound = localStorage.getItem('ce-alerts-sound') === '1'; } catch (e) {}
  function beep() { try { if (!al.ctx) return; var o = al.ctx.createOscillator(); var g = al.ctx.createGain(); o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(al.ctx.destination); o.start(); o.stop(al.ctx.currentTime + 0.25); } catch (e) {} }
  function soundLabel() { var b = $('aSound'); b.textContent = 'Sound on new alert: ' + (al.sound ? 'on' : 'off'); b.setAttribute('aria-pressed', String(al.sound)); }
  $('aSound').addEventListener('click', function () {
    al.sound = !al.sound; try { localStorage.setItem('ce-alerts-sound', al.sound ? '1' : '0'); } catch (e) {}
    if (al.sound) { try { al.ctx = al.ctx || new (window.AudioContext || window.webkitAudioContext)(); al.ctx.resume(); } catch (e) {} beep(); }
    soundLabel();
  });
  // phones only allow sound after a tap, so unlock it on the first tap anywhere
  document.addEventListener('click', function () { if (al.sound && !al.ctx) { try { al.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } }, true);
  function alertBet(a) { return { who: 0, w: a.w, cond: a.cond, title: a.title, outcome: a.outcome || 'this side', usd: a.stake, avg: a.avg, cur: a.cur, slug: a.slug }; }
  // What the research on these wallets changed: a card now says when the wallet looks like a market maker (its fills are
  // other people's bets, not its own view), what else it holds on the same game, how its price compares with the
  // sportsbook line and Kalshi, and what happened to the price after its adds since we began tracking it.
  function alertCard(a) {
    var c = alertCard0(a); var foot = c.querySelector('.foot'); var sub = c.querySelector('.sub'); var mk = a.maker && a.maker.is ? a.maker : null;
    var before = function (node) { if (foot) c.insertBefore(node, foot); else c.appendChild(node); };
    if (mk) {
      var f = el('div', 'flag'); var why = mk.why.join('; ') + '.';
      add(f, icon('alert'), el('span', '', mk.kind === 'losing' ? 'Not one to follow: ' + why + ' Not sent to your phone.'
        : mk.kind === 'thin' ? 'Thin edge: ' + why + ' That is a market maker or a bettor near break-even, and a buy from either says little. Not sent to your phone.'
        : 'Looks like a market maker: ' + why + ' What it holds is mostly what other people traded against it, not a view on who wins. Not sent to your phone.'));
      if (sub && sub.nextSibling) c.insertBefore(f, sub.nextSibling); else before(f);
      var good = foot && foot.querySelector('.chip.good'); if (good) good.className = 'chip';
      if (foot) foot.insertBefore(el('span', 'chip', mk.kind === 'losing' ? 'Losing wallet' : mk.kind === 'thin' ? 'Thin edge' : 'Market maker'), foot.firstChild);
    }
    var also = a.net && a.net.also; if (also && also.length) before(el('div', 'small', 'Same game, other markets: ' + also.map(function (x) { return usd(x.usd) + ' of ' + x.outcome + ' on "' + x.title + '"'; }).join(', ') + '. Read the whole book, not one leg.'));
    var r = a.ref; if (r && (has(r.fair) || has(r.kalshi))) {
      var bits = [];
      if (has(r.fair)) { bits.push((r.book || 'Sportsbook') + ' line with the margin taken out: ' + cents(r.fair)); if (has(a.paid)) { var gap = Math.round((a.paid - r.fair) * 100); bits.push('it paid ' + cents(a.paid) + (gap ? ', ' + Math.abs(gap) + '¢ ' + (gap > 0 ? 'worse' : 'better') + ' than that line' : ', right on that line')); } }
      if (has(r.kalshi)) bits.push('Kalshi asks ' + cents(r.kalshi) + ' for ' + last(a.outcome) + ' now');
      before(el('div', 'small', bits.join('; ').replace(/^./, function (ch) { return ch.toUpperCase(); }) + '.'));
    }
    var g = al.grades && al.grades[a.whale + '|' + a.cat];
    if (g && g.n) before(el('div', 'small', 'Tracked here: ' + g.n + (g.n === 1 ? ' add' : ' adds') + ' in ' + a.cat + (has(g.effN) && g.effN < g.n - 0.5 ? ' (about ' + g.effN + ' by size)' : '') + '. Price ' + (has(g.m15) ? signedC(g.m15) + ' after 15 minutes, ' : '') + signedC(g.avg) + ' a contract after an hour and fees.' + (g.n < 10 ? ' Too few to lean on.' : '')));
    return c;
  }
  function signedC(x) { return (x >= 0 ? '+' : '') + x + '¢'; }
  function loadGrades() {
    if (!pu.url || (al.gAt && Date.now() - al.gAt < 300000)) return; al.gAt = Date.now();
    lg('/brief').then(function (d) { var m = {}; (d.whales || []).forEach(function (w) { m[w.whale + '|' + w.cat] = w; }); al.grades = m; if (al.data && location.hash === '#alerts') renderAlerts(); }).catch(function () {});
  }
  // The window the scan covers, in words, and a wallet's net change in shares over it. Recent buying, the change in
  // shares and what is held now are three figures on a card, and each is labelled as what it is.
  function scanWindow() { var m = al.data && has(al.data.minutes) ? al.data.minutes : 180; return m % 60 === 0 ? (m / 60 === 1 ? 'hour' : m / 60 + ' hours') : m + ' minutes'; }
  function shareChange(a) { return has(a.shares) ? (a.shares > 0 ? '+' : a.shares < 0 ? '−' : '') + Math.abs(Math.round(a.shares)).toLocaleString() + ' shares' : null; }
  function alertCard0(a) {
    var c = el('button', 'bet'); c.type = 'button';
    var who = el('div', 'who'); add(who, el('b', '', a.whale), el('span', '', ago(a.last)));
    if (a.sell) { // a strong wallet getting out, cutting back, or changing sides
      add(c, who, el('div', 'bet-t', a.kind === 'switch' ? 'Switched from ' + a.outcome + ' to ' + a.to : a.kind === 'exit' ? 'Sold out of ' + a.outcome : 'Sold ' + usd(a.sold) + ' of ' + a.outcome), el('div', 'sub', a.title),
        trio([['Sold', usd(a.sold)], ['Sold at', has(a.price) ? cents(a.price) : '–'], [a.kind === 'switch' ? 'Bought ' + last(a.to) : 'Still holds', a.kind === 'switch' ? usd(a.bought) : a.heldShares === null || a.heldShares === undefined ? 'Not read' : a.dust ? 'Under 1 share' : a.left ? usd(a.left) : a.kind === 'exit' ? 'Nothing' : (a.left === null || a.left === undefined) && a.heldShares >= 1 ? Math.round(a.heldShares).toLocaleString() + ' shares' : 'Under $1']]), // "Nothing" only for a confirmed exit; shares, not dollars, when the holdings gave no cost for them
        el('div', 'small', 'Net of anything it bought on the same side in the last 3 hours. A sale can be taking profit, cutting a loss or freeing up cash: the tape does not say which.'));
      var sf = el('div', 'foot'); add(sf, el('span', 'chip good', a.cat + ' record ' + signed(a.rec.net) + (a.rec.n ? ' over ' + a.rec.n : '')), el('span', 'chip', a.kind === 'switch' ? 'Switch' : a.kind === 'exit' ? 'Exit' : 'Sale')); if (al.fresh[a.id]) sf.appendChild(el('span', 'chip window', 'New')); c.appendChild(sf);
      c.disabled = false; return c;
    }
    if (a.grouped) { // one card for the wallet's whole position on this match
      var g = a.net; var weak = a.lean === 'hedged';
      var single = !a.quiet && !g.both && g.adds.length === 1 && g.adds[0].outcome === a.outcome;
      var movement = '';
      if (shareChange(a) && !a.bookPartial) movement = single
        ? ' Net change over that time: ' + shareChange(a) + ' of ' + a.outcome + ' (bought minus sold, the other side counted against).'
        : ' Relative change toward ' + a.outcome + ' after offsetting the other side: ' + shareChange(a) + '.';
      add(c, who, el('div', 'bet-t', a.bookPartial ? 'Partial holdings' : (weak ? 'Leans ' : 'On ') + a.outcome + (weak ? ', but works both sides' : '')), el('div', 'sub', a.title),
        trio([['Paid if ' + last(a.outcome) + ' win', usd(g.for)], ['Paid if ' + last(a.other) + ' win', usd(g.against)], [last(a.outcome) + ' now', has(a.cur) ? cents(a.cur) : '–']]),
        el('div', 'small', 'Bought in the last ' + scanWindow() + ': ' + g.adds.map(function (x) { return usd(x.usd) + ' of ' + x.outcome + ' at ' + cents(x.paid); }).join(', ') + '.' + movement + ' The two "Paid if" figures are what it holds now, not what it just bought.'));
      // The holdings behind the two figures were not all read: they are what is known, not the whole position.
      if (a.bookPartial) { var fp = el('div', 'flag'); add(fp, icon('alert'), el('span', '', 'Known so far, not its whole position: its other holdings could not all be read, so a leg on the other side may be missing.')); c.appendChild(fp); }
      if (!a.bookPartial && (weak || a.quiet)) { var fw = el('div', 'flag'); add(fw, icon('alert'), el('span', '', (a.quiet ? 'Its latest buying was on ' + a.other + ', the smaller side, so it is cutting this position, not adding to it. ' : '') + (weak ? 'The two payouts are close, so this is a weak lean. Wallets that buy both sides are often making the market, not picking a winner.' : ''))); c.appendChild(fw); }
      var gf = el('div', 'foot'); gf.appendChild(el('span', 'chip good', a.cat + ' record ' + signed(a.rec.net) + (a.rec.n ? ' over ' + a.rec.n : ''))); if (al.fresh[a.id]) gf.appendChild(el('span', 'chip window', 'New')); c.appendChild(gf);
      c.addEventListener('click', function () { openSheet(alertBet(a), { whales: [{ name: a.whale }] }); }); return c;
    }
    add(c, el('span', 'av', a.whale.replace(/^0x/, '').charAt(0)), who, el('div', 'bet-t', a.bookPartial ? 'Observed purchase of ' + usd(a.added) + ' of ' + (a.outcome || 'one side') : a.lean === 'against' ? 'Hedged with ' + usd(a.added) + ' of ' + (a.outcome || 'one side') : (a.fresh ? 'Opened ' : 'Added ') + usd(a.added) + ' on ' + (a.outcome || 'one side')), el('div', 'sub', a.title),
      trio([['Bought at', cents(a.paid)], ['Stake now', usd(a.stake)], ['Price now', has(a.cur) ? cents(a.cur) : '–', !has(a.cur) || Math.abs(a.cur - a.paid) < 0.005 ? '' : a.cur > a.paid ? 'up' : 'down']]),
      el('div', 'small', 'The headline is buying in the last ' + scanWindow() + ', net of sales' + (shareChange(a) ? ' (' + shareChange(a) + ' over that time)' : '') + '. "Stake now" is everything it holds on this outcome, at cost: a different figure.'));
    // one buy is not the whole bet: say so when the wallet holds as much or more the other way
    var n = a.net; var side = a.outcome || 'this side';
    if (a.bookPartial) c.appendChild(el('div', 'flag', 'Partial holdings. Only the observed trade is shown. The overall position is unknown.'));
    else if (n && a.lean !== 'for') {
      var leg = n.legs.filter(function (x) { return x.dir < 0; })[0]; var w = el('div', 'flag');
      add(w, icon('alert'), el('span', '', (a.lean === 'against' ? 'This is a hedge, not a bet on ' + side + '. ' : 'Partly hedged. ') + 'The wallet is paid ' + usd(n.for) + ' if ' + side + ' wins and ' + usd(n.against) + ' if not' + (leg ? ', mostly through ' + leg.outcome + ' on "' + leg.title + '"' : '') + '.' + (a.lean === 'against' ? ' Its real position is against ' + side + '.' : '')));
      c.appendChild(w);
    }
    if (a.seriesUnsure) c.appendChild(el('div', 'small', 'This is a side market. Where this wallet stands on the match itself could not be read whole, so nothing is said about it.'));
    if (a.series) c.appendChild(el('div', 'small', 'This is a side market. On the match itself this wallet is paid ' + usd(a.series.for) + ' if ' + a.series.lead + ' win and ' + usd(a.series.against) + ' if ' + a.series.other + ' win.'));
    var foot = el('div', 'foot'); foot.appendChild(el('span', 'chip good', a.cat + ' record ' + signed(a.rec.net) + (a.rec.n ? ' over ' + a.rec.n : '')));
    if (!a.bookPartial && a.lean === 'against') foot.appendChild(el('span', 'chip', 'Hedge'));
    if (al.fresh[a.id]) foot.appendChild(el('span', 'chip window', 'New'));
    c.appendChild(foot);
    c.addEventListener('click', function () { openSheet(alertBet(a), { whales: [{ name: a.whale }] }); });
    return c;
  }
  function renderAlerts() {
    var d = al.data; if (!d) return; var box = $('aList'); box.replaceChildren();
    if (!d.alerts.length) box.appendChild(el('div', 'empty', 'No big adds or sales in the last ' + Math.round(d.minutes / 60) + ' hours.'));
    d.alerts.forEach(function (a) { box.appendChild(alertCard(a)); });
    var s = $('aStatus'); s.replaceChildren();
    add(s, document.createTextNode('Checked '), el('b', '', new Date(d.asOf).toLocaleTimeString()), document.createTextNode(', every minute while the app is open. ' + d.wallets + ' wallets' + (d.failed ? ', ' + d.failed + ' could not be read this time' : '') + (d.partial ? ', ' + d.partial + ' traded too much in the window to be read in full, so nothing is said about ' + (d.partial === 1 ? 'it' : 'them') : '') + (d.unread ? ', ' + d.unread + ' ' + (d.unread === 1 ? 'market' : 'markets') + ' left out because what the wallet holds there could not be read whole' : '') + '.'));
  }
  function badge() { var n = Object.keys(al.fresh).length + mine; var b = $('aBadge'); b.hidden = !n || location.hash === '#alerts'; b.textContent = String(n); document.title = (n && location.hash !== '#alerts' ? '(' + n + ') ' : '') + 'Court Edge'; }
  function loadAlerts() {
    get('/api/alerts').then(function (d) {
      al.data = d; var fresh = [];
      d.alerts.forEach(function (a) { if (Core.pendingAdd ? Core.pendingAdd(a) : a.bookPartial && !a.sell) return; if (!al.seen[a.id] || a.last > al.seen[a.id]) { if (!al.first) { fresh.push(a); al.fresh[a.id] = 1; } al.seen[a.id] = a.last; } });
      // Keep confirmed ids across temporary feed gaps. Never mark a partial buy as seen.
      // Expire against the scan, not the device clock. Re-reading a cached response
      // must not repeatedly announce the same fill, even across a page reload.
      var observed = Date.parse(d.asOf) / 1000;
      var keep = {}, cutoff = (isFinite(observed) ? observed : nowS()) - Math.max(180, d.minutes || 0) * 60;
      d.alerts.forEach(function (a) { if (al.seen[a.id] != null) keep[a.id] = al.seen[a.id]; });
      Object.keys(al.seen).forEach(function (id) { if (al.seen[id] >= cutoff) keep[id] = al.seen[id]; }); al.seen = keep; al.first = false;
      try { localStorage.setItem('ce-alerts-seen', JSON.stringify(al.seen)); } catch (e) {}
      renderAlerts(); badge(); loadGrades();
      // One test of "worth a banner" and one wording, shared with the phone alert and the command line (Core.whaleNote):
      // a market maker's fill, a hedge and a trim of the lighter side stay on the page and make no noise. The page used to
      // leave out makers only, so a quiet hedge the phone was never told about still got a banner here.
      fresh = fresh.filter(function (x) { return Core.whaleNote(x, usd).tell; });
      if (fresh.length) {
        var a = fresh[0];
        say(Core.whaleNote(a, usd).title, (nowS() - a.last >= 300 ? ago(a.last) + ' · ' : '') + a.title + ' (' + a.cat + ')' + (fresh.length > 1 ? ', and ' + (fresh.length - 1) + ' more' : '') + '. Tap to see.', '#alerts');
        if (al.sound) beep(); if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) { try { navigator.vibrate(200); } catch (e) {} }
      }
    }).catch(function () { if (!al.data) $('aStatus').textContent = 'Could not check for big adds. Trying again in a minute.'; });
  }
  $('toast').addEventListener('click', function () { var t = $('toast'); t.hidden = true; if (t.dataset.go) { location.hash = t.dataset.go; window.scrollTo(0, 0); } });
  // remember which sections are open
  var folds = {}; try { folds = JSON.parse(localStorage.getItem('ce-folds') || '{}') || {}; } catch (e) {}
  document.querySelectorAll('details.fold').forEach(function (dt) {
    var k = dt.dataset.k; if (folds[k] !== undefined) dt.open = !!folds[k];
    dt.addEventListener('toggle', function () { folds[k] = dt.open; try { localStorage.setItem('ce-folds', JSON.stringify(folds)); } catch (e) {} });
  });
  loadFeed();
  soundLabel(); loadAlerts();
  setInterval(function () { if (!document.hidden) loadAlerts(); }, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) loadAlerts(); });

  $('back').addEventListener('click', function () { location.hash = lastList || '#'; });
  if ($('gBack')) $('gBack').addEventListener('click', function () { location.hash = lastList || '#'; });
  $('wBack').addEventListener('click', function () { location.hash = '#'; }); $('mBack').addEventListener('click', function () { location.hash = '#'; });
  $('qIcon').appendChild(icon('discover'));
  $('q').addEventListener('input', function () { D.q = $('q').value.trim().toLowerCase(); renderDiscover(); });
  $('tabWh').insertBefore(icon('whale'), $('tabWh').firstChild);
  // Phones: after the keyboard closes, iOS can leave the page shifted, which lifts anything pinned to the bottom into the
  // middle of the screen. Follow the visible area instead of trusting the layout, and nudge the page when typing ends.
  if (window.visualViewport) {
    var vv = window.visualViewport; var root = document.documentElement;
    var pin = function () { root.style.setProperty('--vv-down', Math.max(0, Math.round(vv.offsetTop + vv.height - root.clientHeight)) + 'px'); root.style.setProperty('--vv-top', Math.max(0, Math.round(vv.offsetTop)) + 'px'); };
    vv.addEventListener('resize', pin); vv.addEventListener('scroll', pin); window.addEventListener('scroll', pin, { passive: true });
    document.addEventListener('focusout', function () { setTimeout(function () { var a = document.activeElement; if (!a || (a.tagName !== 'INPUT' && a.tagName !== 'TEXTAREA')) { window.scrollTo(window.scrollX, window.scrollY); pin(); } }, 120); });
    pin();
  }
  // Say so when the device is offline or the data has stopped arriving.
  var netNote = function () {
    var n = $('net'); var old = Date.now() - lastOk;
    if (navigator.onLine === false) { n.textContent = 'You are offline. Prices on screen are from ' + new Date(lastOk).toLocaleTimeString() + '.'; n.hidden = false; }
    else if (!document.hidden && old > 60000) { n.textContent = 'No fresh data since ' + new Date(lastOk).toLocaleTimeString() + '. Still trying.'; n.hidden = false; }
    else n.hidden = true;
  };
  window.addEventListener('offline', netNote); window.addEventListener('online', function () { netNote(); if (cur.event) loadDetail(); else if (onDiscover()) loadDiscover(); });
  setInterval(netNote, 5000);
  // bottom tabs and the match action bar
  [['tabD', 'discover'], ['tabWa', 'watch'], ['tabP', 'positions'], ['tabA', 'alerts']].forEach(function (t) { $(t[0]).insertBefore(icon(t[1]), $(t[0]).firstChild); });
  $('actAlert').insertBefore(icon('alerts'), $('actAlert').firstChild); $('actTrade').insertBefore(icon('positions'), $('actTrade').firstChild);
  $('actSave').addEventListener('click', function () { if (!cur.event) return; toggleWatch(cur.event, cur.d ? titleOf(cur.d) : cur.event); paintSave(); });
  $('actAlert').addEventListener('click', function () { if (cur.d) alertSheet(cur.d); });
  $('actTrade').addEventListener('click', function () { if (cur.d) tradeSheet(cur.d); });
  withSub(function (sub) { pu.on = !!sub; if (subMoved(sub) && location.hash === '#alerts') { renderPush(); renderRules(); } });
  // What is still owed to the logger from an earlier visit is sent when the app opens, not only when Alerts is: a
  // sign-off it has not confirmed, and alerts removed here that it has not confirmed switching off.
  finishOff(false); if (Object.keys(G).length || R.some(function (r) { return r.retire; })) pullRules();
  setInterval(checkRules, 30000);
  window.addEventListener('hashchange', route);
  // Another tab of the app changed the alerts or the journal: take the change at once, so this tab never acts on its old copy.
  window.addEventListener('storage', function (e) {
    var k = e && e.key;
    if (k === 'ce-injury-refresh') pullRules();
    if (!k || k === 'ce-watch' || k === 'ce-journal') syncInjuries();
    if (!k || k === 'ce-rules' || k === 'ce-rules-gone') { freshR(); if (location.hash === '#alerts') renderRules(); refreshMarks(); }
    if (!k || k === 'ce-journal') { freshJ(); if (location.hash === '#positions') renderJournal(true, true); else if (cur.d) calcOut(cur.d); }
  });
  if (Desk) { Desk.visit(); ['pointerdown', 'touchstart', 'keydown', 'wheel'].forEach(function (k) { var dv = $('discoverView'); if (dv) dv.addEventListener(k, function () { D.touch = Date.now(); }, { passive: true }); }); }
  route();
  if (Desk) document.addEventListener('visibilitychange', function () { if (!document.hidden) Desk.visit(); }); // coming back after a while is a new visit: what was last looked at becomes the baseline
  setInterval(function () { if (document.hidden || cur.event) return; if (onDiscover()) loadDiscover(); else if (location.hash === '#watch') loadWatch(); else if (location.hash === '#positions') posTick(); }, LIST_MS);
  document.addEventListener('visibilitychange', function () { if (document.hidden) return; if (cur.event) loadDetail(); else if (location.hash === '#whales') loadWhaleboard(); else if (onDiscover()) loadDiscover(); else if (location.hash === '#watch') loadWatch(); else if (location.hash === '#positions') posTick(); checkRules(); if (!feed.timer) loadFeed(); });
})();
