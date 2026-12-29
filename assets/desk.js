// Court Edge game desk: the screens that show a game as a game. The scoreboard and the field, the one change that
// matters, a question to watch, a timeline in real time, and four folds (matchup, scenarios, market, history).
// It draws; the rules it draws from are in assets/game.js (CourtGame) and the server's answers. It keeps two small
// things on this device and nowhere else: what each game looked like when it was last looked at ("since you looked")
// and the prices seen while a game was open (so a game can be looked back at after its market has gone).
// Nothing here sets an alert, changes a position, a paper record or a prediction.
(function () {
  'use strict';
  var G = window.CourtGame; if (!G) return;
  var core = function () { return window.CourtCore || null; }; // read when used: this file is loaded before core.js
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; };
  var add = function (p) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) p.appendChild(arguments[i]); return p; };
  var has = function (x) { return typeof x === 'number' && isFinite(x); };
  var cents = function (x) { return has(x) ? Math.round(x * 100) + '¢' : '–'; };
  var pe = function (x) { return !has(x) ? '–' : Math.abs(x * 100 - Math.round(x * 100)) > 1e-6 ? (Math.round(x * 1000) / 10).toFixed(1) + '¢' : cents(x); }; // a price that could be acted on is shown exactly
  var nowS = function () { return Math.floor(Date.now() / 1000); };
  var clockOf = function (t) { return has(t) ? new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '–'; };
  var clockS = function (t) { return has(t) ? new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '–'; };
  var span = function (s) { s = Math.max(0, Math.round(s)); return s < 90 ? s + 's' : s < 5400 ? Math.round(s / 60) + ' min' : s < 172800 ? Math.round(s / 3600) + ' h' : Math.round(s / 86400) + ' days'; };
  var plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  var pts = function (n) { return plural(n, 'point'); };
  var SVG = 'http://www.w3.org/2000/svg';
  var svg = function (tag, attrs, text) { var e = document.createElementNS(SVG, tag); for (var k in attrs || {}) e.setAttribute(k, String(attrs[k])); if (text !== undefined) e.textContent = text; return e; };
  var store = { get: function (k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }, set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } } };
  var short = function (t) { return t.abbr || t.code || t.name || '?'; };
  var team = function (t) { return t.name || t.abbr || t.code || '?'; };
  var other = function (k) { return k === 'a' ? 'b' : 'a'; };

  // ---------- words for short forms ----------
  // Every short form on the desk can be tapped (or reached with Tab and opened with Enter) for what it means, with an example.
  var TERMS = {
    EPA: ['Expected points added', 'How much a play changed the points a team could expect from that spot. Third and 6 at midfield is worth about 1.5; a 20-yard catch makes it about 3, so the play added about 1.5. Per play, higher is better for an offence and lower is better for a defence.'],
    RZ: ['Red zone', 'Inside the other team\'s 20-yard line. A trip is a drive that ran at least one play from there. "0 of 2" is two trips and no touchdown.'],
    'Bid': ['Bid', 'The most anyone is offering to pay right now. It is the price you could sell at, for as many contracts as are bid for. Example: bid 61¢ for 150 means you can sell up to 150 at 61¢.'],
    'Ask': ['Ask', 'The least anyone will sell for right now. It is the price you could buy at. Example: ask 63¢ with 200 offered.'],
    'Mid': ['Mid', 'Halfway between the bid and the ask. A way to draw one line on a chart. Nobody can trade at it.'],
    'Cover': ['Cover', 'A team covers a spread when its score plus its handicap is more than the other score. KC −3.5 covers by winning by 4 or more.'],
    'Push': ['Push', 'The result lands exactly on a whole-number line and the stake is returned. KC −3 and a 3-point win is a push at a sportsbook.'],
    'TO': ['Timeouts', 'Timeouts left in this half. Each one stops the clock once.'],
    'eFG': ['Effective field-goal percentage', 'Shooting percentage that counts a three as one and a half makes. 8 of 20 with 4 threes is (8 + 2) / 20 = 50%.'],
  };
  function hint(term, label) {
    var def = TERMS[term]; var b = el('button', 'hint', label || term); b.type = 'button'; b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-label', (label || term) + ': what this means');
    var box = el('span', 'hint-box'); box.hidden = true; if (def) add(box, el('b', '', def[0] + '. '), document.createTextNode(def[1]));
    b.addEventListener('click', function (e) { if (e && e.preventDefault) e.preventDefault(); box.hidden = !box.hidden; b.setAttribute('aria-expanded', String(!box.hidden)); });
    var w = el('span', 'hint-w'); add(w, b, box); return w;
  }

  // ---------- since you looked ----------
  var SEEN_KEY = 'ce-seen-v1'; var seen = null;
  function visit() { seen = G.seenOpen(store.get(SEEN_KEY), nowS()); store.set(SEEN_KEY, seen); return seen; }
  // What one game on the board looks like, for the record of what was looked at.
  function boardSnap(m, sport) {
    var mid = has(m.midA) ? m.midA : m.a && has(m.a.bid) && has(m.a.ask) ? (m.a.bid + m.a.ask) / 2 : null;
    var out = []; ['a', 'b'].forEach(function (k) { ((m.inj && m.inj[k]) || []).forEach(function (i) { if (i && i.name) out.push({ id: k + '|' + i.name, name: i.name, tag: i.tag }); }); });
    var team2 = sport === 'nba' || sport === 'nfl';
    return G.snapshot({ state: m.state, period: m.period, px: mid, mk: m.a && m.a.ticker ? G.marketKey({ venue: 'kalshi', ticker: m.a.ticker }) : null,
      a: { id: m.a && (m.a.id || m.a.code || m.a.name), score: team2 && m.state !== 'upcoming' ? m.a.score : null }, b: { id: m.b && (m.b.id || m.b.code || m.b.name), score: team2 && m.state !== 'upcoming' ? m.b.score : null }, out: team2 ? out : null }, nowS());
  }
  var keyOfRow = function (m, sport) { return m.key || (sport + ':k:' + m.event); };
  // Called when a game's card was really on the screen: its state becomes what "since you looked" is measured from next time.
  function looked(m, sport) { if (!seen) visit(); if (typeof document !== 'undefined' && document.hidden) return; G.seenMark(seen, keyOfRow(m, sport), boardSnap(m, sport), nowS(), true); }
  function lookedDone() { if (seen) store.set(SEEN_KEY, seen); }
  function sinceFor(m, sport) { if (!seen) visit(); return G.since(seen, keyOfRow(m, sport), boardSnap(m, sport), nowS()); }
  // One change in words. Names are the two sides of the row.
  function changeText(c, m) {
    var A = short(m.a); var B = short(m.b); var nm = function (k) { return k === 'a' ? A : k === 'b' ? B : null; };
    if (c.kind === 'correction') return 'Score corrected: ' + A + ' ' + c.was[0] + ', ' + B + ' ' + c.was[1] + ' became ' + c.now[0] + ' and ' + c.now[1] + '.';
    if (c.kind === 'lead') return c.now === 't' ? 'Now level.' : nm(c.now) + ' took the lead.';
    if (c.kind === 'score') { var bits = []; if (c.add[0]) bits.push(A + ' +' + c.add[0]); if (c.add[1]) bits.push(B + ' +' + c.add[1]); return bits.join(', ') + '.'; }
    if (c.kind === 'started') return 'Started.';
    if (c.kind === 'state') return c.now === 'live' ? 'Now in play.' : c.now === 'final' || c.now === 'closing' ? 'Finished.' : 'Status changed.';
    if (c.kind === 'status') return c.name + ': ' + (c.was ? String(c.was).toLowerCase() + ' to ' : 'now ') + String(c.now).toLowerCase() + '.';
    if (c.kind === 'price') return A + ' price ' + (c.by > 0 ? 'up ' : 'down ') + Math.abs(c.by).toFixed(Math.abs(c.by) % 1 ? 1 : 0) + '¢ (Kalshi, mid).';
    if (c.kind === 'market') return 'The market was replaced by another one: its price is not compared.';
    if (c.kind === 'identity') return 'This row now shows a different game.';
    return '';
  }
  // The line under a card's score: what changed since it was looked at, or nothing.
  function cardChange(m, sport) {
    var s = sinceFor(m, sport); if (!s || !s.changes.length) return null;
    var top = G.topChange(s); var txt = s.long ? (m.state === 'closing' || m.state === 'final' ? 'Finished since you looked.' : changeText(top, m)) : s.changes.filter(function (c) { return c.kind !== 'price' || s.changes.length === 1; }).slice(0, 2).map(function (c) { return changeText(c, m); }).join(' ');
    var e = el('div', 'ctx chg'); add(e, el('b', '', 'Since ' + clockOf(s.from) + ' '), document.createTextNode(txt)); e.dataset.kind = top.kind; return e;
  }
  // Does this game have a change that is confirmed by the feed and worth moving it up the board?
  function confirmedChange(m, sport) {
    if (m.state !== 'live') return false; var s = sinceFor(m, sport);
    if (s && s.changes.some(function (c) { return c.kind === 'lead' || c.kind === 'status'; })) return true;
    if (sport === 'nfl' && m.sit) { if (m.sit.red) return true; if (/intercept|fumble recovery \(opponent\)|turnover/i.test(String(m.sit.lastType || ''))) return true; }
    return false;
  }
  // The strip at the top of the board when someone comes back: what moved while they were away, game by game.
  function banner(rows, onDismiss) {
    if (!seen) visit(); if (seen.first || seen.hide === seen.at) return null;
    var items = []; var oldest = null;
    rows.forEach(function (r) { var s = sinceFor(r.m, r.sport); if (!s || !s.changes.length) return; var real = s.changes.filter(function (c) { return c.kind !== 'price'; }); if (!real.length) return; items.push({ r: r, s: s, top: G.topChange(s) }); oldest = oldest === null ? s.from : Math.min(oldest, s.from); });
    if (!items.length) return null;
    var box = el('section', 'since'); box.setAttribute('aria-label', 'Since you looked');
    var h = el('div', 'since-h'); add(h, el('h2', '', 'Since you looked'), el('span', 'small', clockOf(oldest) + ', ' + span(nowS() - oldest) + ' ago'));
    var x = el('button', 'since-x', 'Clear'); x.type = 'button'; x.setAttribute('aria-label', 'Clear the list of changes since you looked');
    x.addEventListener('click', function () { seen.hide = seen.at; var keep = {}; Object.keys(seen.seen).forEach(function (k) { keep[k] = seen.seen[k]; }); seen.base = keep; store.set(SEEN_KEY, seen); if (onDismiss) onDismiss(); });
    h.appendChild(x); box.appendChild(h);
    var list = el('div', 'since-l');
    items.slice(0, 6).forEach(function (it) {
      var m = it.r.m; var a = el('a', 'since-i'); a.href = it.r.href || '#';
      var sc = m.a.score !== null && m.a.score !== undefined && m.b.score !== null && m.b.score !== undefined ? short(m.a) + ' ' + m.a.score + ', ' + short(m.b) + ' ' + m.b.score : short(m.a) + ' v ' + short(m.b);
      add(a, el('b', '', sc), el('span', '', it.s.long ? (m.state === 'closing' || m.state === 'final' ? 'Finished.' : changeText(it.top, m)) + ' Last seen ' + span(it.s.gap) + ' ago.' : it.s.changes.filter(function (c) { return c.kind !== 'price'; }).slice(0, 3).map(function (c) { return changeText(c, m); }).join(' ')));
      list.appendChild(a);
    });
    if (items.length > 6) list.appendChild(el('div', 'small', 'And ' + (items.length - 6) + ' more below.'));
    box.appendChild(list); return box;
  }

  // ---------- prices seen on this device ----------
  // While a game is on the screen its quotes are kept here, one a minute at most, for a handful of games. After the
  // market has closed and Kalshi no longer answers for it, this is the only price history there is, and it is shown
  // as exactly that: the minutes this device was watching, with the gaps left as gaps.
  var OBS_KEY = 'ce-obs-v1'; var OBS_GAMES = 8; var OBS_PTS = 240; var OBS_KEEP = 3 * 86400;
  function observe(key, q) {
    if (!key || !q || !has(q.t) || !G.okQuote({ t: q.t, bid: q.bid, ask: q.ask })) return;
    var all = store.get(OBS_KEY); if (!all || typeof all !== 'object' || Array.isArray(all)) all = {};
    var g = all[key] && Array.isArray(all[key].p) ? all[key] : { p: [], mk: q.mk || null };
    if (g.mk !== (q.mk || null)) g = { p: [], mk: q.mk || null }; // another market: its prices are not the old one's
    var lastP = g.p[g.p.length - 1]; if (lastP && q.t - lastP[0] < 55) return;
    g.p.push([q.t, has(q.bid) ? q.bid : null, has(q.ask) ? q.ask : null]); if (g.p.length > OBS_PTS) g.p = g.p.slice(-OBS_PTS); g.at = q.t; all[key] = g;
    var keys = Object.keys(all).filter(function (k) { return all[k] && has(all[k].at) && q.t - all[k].at < OBS_KEEP; }).sort(function (x, y) { return all[y].at - all[x].at; }).slice(0, OBS_GAMES);
    var keep = {}; keys.forEach(function (k) { keep[k] = all[k]; }); store.set(OBS_KEY, keep);
  }
  function observed(key) { var all = store.get(OBS_KEY); var g = all && all[key]; return g && Array.isArray(g.p) ? { mk: g.mk || null, pts: g.p.filter(function (p) { return Array.isArray(p) && has(p[0]); }) } : null; }
  // A small trend for a card, from what this device saw: how far the mid moved, over how long.
  function trend(m, sport) {
    var o = observed(keyOfRow(m, sport)); if (!o || o.pts.length < 2 || !m.a || !m.a.ticker) return null;
    if (o.mk !== G.marketKey({ venue: 'kalshi', ticker: m.a.ticker })) return null;
    var ok = o.pts.filter(function (p) { return has(p[1]) && has(p[2]); }); if (ok.length < 2) return null;
    var first = ok[0]; var lastP = ok[ok.length - 1]; if (lastP[0] - first[0] < 120 || nowS() - lastP[0] > 300) return null;
    var d = Math.round(((lastP[1] + lastP[2]) / 2 - (first[1] + first[2]) / 2) * 100); if (!d) return null;
    var e = el('span', 'trend ' + (d > 0 ? 'up' : 'down'), short(m.a) + ' ' + (d > 0 ? '▲' : '▼') + Math.abs(d) + '¢ in ' + span(lastP[0] - first[0])); e.setAttribute('aria-label', short(m.a) + ' Kalshi mid price ' + (d > 0 ? 'up ' : 'down ') + Math.abs(d) + ' cents over the ' + span(lastP[0] - first[0]) + ' this device watched');
    return e;
  }

  // ---------- the board ----------
  // What a live card says under the score, in the sport's own terms. Only what the feed confirmed.
  function situation(m, sport) {
    if (m.state !== 'live') return null;
    if (sport === 'nfl' && m.sit) {
      var f = G.field(m.sit, m); var bits = [];
      if (f.poss) bits.push(short(m[f.poss]) + ' ball'); if (m.sit.text) bits.push(m.sit.text);
      if (!bits.length) return null; var e = el('span', 'sit', bits.join(' · ')); if (f.ok && f.red) { e.appendChild(document.createTextNode(' ')); e.appendChild(el('span', 'chip bad', 'Red zone')); } return e;
    }
    return null;
  }
  // Tennis: the moments the point score itself establishes. Nothing when the server or the points are unknown.
  function tennisFlags(m, feed) {
    var live = m.pm && m.pm.live; var t = G.tennisTop({ sets: live && m.pm.sets ? m.pm.sets : null, server: feed ? feed.server : null, points: feed ? feed.points : null, ended: m.pm && m.pm.ended });
    var names = { 'break-point': 'Break point', tiebreak: 'Tie-break', 'set-start': 'New set' }; var out = [];
    t.flags.forEach(function (f) { if (names[f]) out.push(el('span', 'chip ' + (f === 'break-point' ? 'bad' : 'window'), names[f])); });
    return out;
  }

  // ---------- one game ----------
  var V = null; var FOLDS_KEY = 'ce-gd-folds';
  function open(key, env) {
    close(); var m = /^(nba|nfl):(\d{1,12})$/.exec(String(key || '')); var root = document.getElementById('gDesk'); if (!root) return false;
    root.replaceChildren();
    if (!m) { root.appendChild(el('div', 'empty', 'This link does not name a game.')); return false; }
    V = { key: key, league: m[1], id: m[2], env: env, d: null, hist: null, histState: 'idle', sel: null, scn: null, line: null, lineSide: null, mode: 'key', pick: null, qty: 100, sigs: {}, box: {}, timers: [], seq: 0, was: {}, moreQ: false, peopleAll: false, histView: 'all' };
    var mk = function (cls, name) { var e = el('div', cls); V.box[name] = e; root.appendChild(e); return e; };
    mk('sb', 'score'); mk('fieldw', 'field'); mk('gd-change', 'change'); mk('gd-q', 'q');
    var tl = el('section', 'gd-tl'); add(tl, el('h2', '', 'Timeline')); V.box.tl = el('div', 'card'); tl.appendChild(V.box.tl); root.appendChild(tl);
    var opened = store.get(FOLDS_KEY) || {};
    [['match', 'Matchup'], ['scn', 'Scenarios'], ['mkt', 'Market'], ['hist', 'History']].forEach(function (f) {
      var d = el('details', 'fold'); d.dataset.k = 'gd-' + f[0]; d.open = opened[f[0]] === true; var s = el('summary', '', f[1]); var c = el('div', 'card'); V.box[f[0]] = c; add(d, s, c); root.appendChild(d);
      d.addEventListener('toggle', function () { var o = store.get(FOLDS_KEY) || {}; o[f[0]] = !!d.open; store.set(FOLDS_KEY, o); if (f[0] === 'hist' && d.open) loadHistory(); });
      V.box[f[0] + 'Fold'] = d;
    });
    root.classList.add('gd-wait'); // until there is a game to show, the empty sections are not shown either
    status('Loading…'); load();
    V.timers.push(setInterval(function () { if (!document.hidden && V) load(); }, 10000));
    if (V.box.histFold.open) loadHistory();
    return true;
  }
  function close() { if (!V) return; V.timers.forEach(clearInterval); if (V.ac && V.ac.abort) { try { V.ac.abort(); } catch (e) { /* already done */ } } V = null; }
  function status(text, err) { var s = document.getElementById('gStatus'); if (!s) return; s.replaceChildren(); s.appendChild(el('span', err ? 'err' : '', text)); }
  // One request at a time for the game on screen. An answer for a game that is no longer on screen, or one older than
  // what is already shown, is dropped; a request still in flight when another game is opened is aborted.
  function load() {
    if (!V) return; var me = V; var seq = ++V.seq; var side = V.sel === 'b' ? '&side=b' : '';
    if (V.ac && V.ac.abort) { try { V.ac.abort(); } catch (e) { /* done */ } }
    V.ac = typeof AbortController === 'function' ? new AbortController() : null;
    V.env.get('/api/sports?league=' + V.league + '&game=' + V.id + side, V.ac ? { signal: V.ac.signal } : undefined).then(function (d) {
      if (V !== me || seq !== V.seq) return;
      if (V.d && d && d.asOf && V.d.asOf && Date.parse(d.asOf) < Date.parse(V.d.asOf)) return; // a cache handed back an older answer
      // An answer that is not a game's: a server from before the desk ignores "game" and sends the list. That is said, not left at "Loading".
      if (!d || d.kind !== 'desk') { status('This game could not be loaded: the server did not send a game. Reload in a minute, or go back to the list.' + (V.d ? ' Showing what was last loaded, from ' + clockS(Date.parse(V.d.asOf) / 1000) + '.' : ''), true); return; }
      render(d);
    }).catch(function (e) { if (V !== me || seq !== V.seq || (e && e.name === 'AbortError')) return; redraw(); status((e && e.message ? e.message : 'Could not load this game.') + (V.d ? ' Showing what was last loaded, from ' + clockS(Date.parse(V.d.asOf) / 1000) + '.' : ''), true); });
  }
  // A part of the page is rebuilt only when what it shows has changed, so focus, scroll and anything typed stay put.
  function part(name, sig, build) { var s = JSON.stringify(sig); if (V.sigs[name] === s) return; V.sigs[name] = s; var kids = build(); V.box[name].replaceChildren.apply(V.box[name], (Array.isArray(kids) ? kids : [kids]).filter(Boolean)); }
  function render(d) {
    if (!V || !d || d.kind !== 'desk') return; var first = !V.d; V.d = d; if (first) { var rt = document.getElementById('gDesk'); if (rt) rt.classList.remove('gd-wait'); }
    if (V.sel === null) { V.sel = pickSide(d); if (V.sel === 'b' && d.path && d.path.side !== 'b' && d.market && d.market.listed) load(); } // a stored choice of the home team: its own price history is asked for
    if (V.scn && G.scenarioStale(V.scn, real(d))) { V.scn = null; V.scnStale = true; } // the real score moved: the scratch score is gone, and says so once
    // Quotes seen now are kept for looking back later, and mark this game as looked at.
    if (d.market && d.market.listed && d.market.a && d.market.at) observe(d.key, { t: d.market.at, bid: d.market.a.bid, ask: d.market.a.ask, mk: G.marketKey({ venue: 'kalshi', ticker: d.market.a.ticker }) });
    var live = d.state === 'live'; var at = Date.parse(d.asOf) / 1000;
    // How old the score and the quote are NOW (they keep ageing between answers, and when answers stop coming).
    var ageS = has(d.times.score) ? nowS() - d.times.score : null; var ageQ = has(d.times.quote) ? nowS() - d.times.quote : null; var oldS = live && (ageS === null || ageS > 90); var oldQ = ageQ === null || ageQ > 45;
    status('Updated ' + clockS(at) + (live ? ' · refreshes every 10 seconds' : d.replay ? ' · finished game, nothing here is live' : ''));
    part('score', [d.state, d.status, d.text, d.a.score, d.b.score, d.a.timeouts, d.b.timeouts, d.sit && d.sit.poss, d.times, d.replay, oldS && Math.floor((ageS || 0) / 60)], function () { return scoreBox(d, oldS, ageS); });
    part('field', [d.league, live, d.sit], function () { return fieldBox(d); });
    part('change', [d.state, d.a.score, d.b.score, lastKey(d), d.start], function () { return changeBox(d); });
    part('q', [qSig(d), V.moreQ], function () { return qBox(d); });
    part('tl', [d.plays.list.length, d.plays.key, d.path.pts.length, d.path.pts.length ? d.path.pts[d.path.pts.length - 1] : null, V.mode, V.pick, d.state, V.sel], function () { return tlBox(d); });
    part('match', [d.ranks, d.stats, d.people, d.drives && d.drives.list.length, d.run, V.peopleAll], function () { return matchBox(d); });
    part('scn', [d.a.score, d.b.score, d.book, V.scn, V.line, V.lineSide, V.scnStale, d.state, V.strike, V.strict], function () { return scnBox(d); });
    part('mkt', [d.market, d.model, V.sel, V.qty, d.times.quote, oldQ], function () { return mktBox(d); });
    // Looking at a game here is looking at it: what is on screen now is what "since you looked" is measured from next time.
    if (!document.hidden && d.state !== 'upcoming') { if (!seen) visit(); G.seenMark(seen, d.key, deskSnap(d), nowS(), true); store.set(SEEN_KEY, seen); }
    if (first && V.env.onOpen) V.env.onOpen(d);
    V.was = { a: d.a.score, b: d.b.score };
  }
  var deskSnap = function (d) { var q = d.market && d.market.listed ? d.market.a : null; return G.snapshot({ state: d.state, period: d.period, a: d.a, b: d.b, px: q && has(q.bid) && has(q.ask) ? (q.bid + q.ask) / 2 : null, mk: q && q.ticker ? G.marketKey({ venue: 'kalshi', ticker: q.ticker }) : null }, nowS()); };
  var real = function (d) { return { a: d.a.score, b: d.b.score, period: d.period, key: d.key }; };
  var redraw = function () { if (V && V.d) render(V.d); };
  // The side the page talks about by default: the one already chosen on this device for this game, by team id.
  function pickSide(d) { var sel = store.get('ce-gd-side'); if (sel && sel.game === d.key) { var r = G.resolveSide({ game: sel.game, team: sel.team }, d); if (r.side) return r.side; } return 'a'; }
  function choose(k) { if (!V || !V.d) return; V.sel = k; store.set('ce-gd-side', { game: V.d.key, team: V.d[k].id }); V.sigs = {}; load(); redraw(); }

  // ----- scoreboard
  function statusText(d) {
    var s = d.status;
    if (s === 'postponed') return 'Postponed'; if (s === 'canceled') return 'Cancelled'; if (s === 'suspended') return 'Suspended'; if (s === 'delayed') return 'Delayed';
    if (d.state === 'live') return d.text || 'In play'; if (d.state === 'final') return (d.text && /ot/i.test(d.text) ? 'Final, overtime' : 'Final') + (d.market && d.market.state === 'settling' ? ' · market settling' : '');
    return d.start ? new Date(d.start * 1000).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + ', ' + clockOf(d.start) : 'Not started';
  }
  function scoreBox(d, old, age) {
    var top = el('div', 'sb-top'); var live = d.state === 'live';
    add(top, el('span', 'lg', d.label + (d.neutral ? ' · neutral site' : '')), el('span', 'st' + (live ? ' live' : ''), statusText(d)));
    if (d.replay) top.appendChild(el('span', 'chip', 'Looking back'));
    var rows = el('div', 'sb-rows'); var poss = d.sit && d.sit.poss ? (String(d.sit.poss) === String(d.a.id) ? 'a' : String(d.sit.poss) === String(d.b.id) ? 'b' : null) : null;
    ['a', 'b'].forEach(function (k) {
      var t = d[k]; var o = d[other(k)]; var row = el('div', 'sb-row' + (d.state === 'final' && has(t.score) && has(o.score) && t.score > o.score ? ' won' : ''));
      var nm = el('span', 'sb-team'); add(nm, el('b', '', short(t)), el('span', 'sb-full', [t.name && t.name !== short(t) ? t.name : null, t.record, k === 'b' && !d.neutral ? 'home' : null].filter(Boolean).join(' · ')));
      var meta = el('span', 'sb-meta');
      if (live && poss === k) { var ball = el('span', 'sb-ball', '●'); ball.setAttribute('role', 'img'); ball.setAttribute('aria-label', 'Has the ball'); meta.appendChild(ball); }
      if (live && has(t.timeouts)) { var to = el('span', 'sb-to', 'TO ' + t.timeouts); to.setAttribute('aria-label', plural(t.timeouts, 'timeout') + ' left'); meta.appendChild(to); }
      var sc = el('b', 'sb-score' + (V && V.was && has(V.was[k]) && has(t.score) && V.was[k] !== t.score ? ' pop' : ''), has(t.score) ? String(t.score) : d.state === 'upcoming' ? '' : '–');
      if (!has(t.score) && d.state !== 'upcoming') sc.setAttribute('aria-label', 'Score not available');
      add(row, nm, meta, sc); rows.appendChild(row);
    });
    var fresh = el('div', 'small sb-fresh');
    var age = has(d.times.score) ? nowS() - d.times.score : has(d.times.summary) ? nowS() - d.times.summary : null;
    if (d.state === 'upcoming') fresh.textContent = 'Kick-off time from the scoreboard' + (d.startSrc === 'est' ? ' is an estimate' : '') + '.';
    else if (age === null) fresh.textContent = 'When this score was read is not known.';
    else fresh.textContent = 'Score read ' + clockS(d.times.score || d.times.summary) + ' from the ' + (d.times.scoreSource === 'scoreboard' ? 'scoreboard' : 'game summary') + (live && has(d.a.timeouts) ? ' · ' : '') + (live && has(d.a.timeouts) ? '' : '.');
    if (live && has(d.a.timeouts)) { fresh.appendChild(hint('TO')); }
    if (live && !has(d.a.timeouts) && d.league === 'nfl') fresh.appendChild(document.createTextNode(' Timeouts are not in the feed right now.'));
    var out = [top, rows, fresh];
    if (old) out.push(flag(age === null ? 'When this score was read is not known. It may not be the score now.' : 'This score was read ' + span(age) + ' ago and could not be refreshed. It may not be the score now.'));
    if (d.status === 'postponed' || d.status === 'canceled' || d.status === 'suspended') out.push(flag('This game is ' + statusText(d).toLowerCase() + '. Nothing on this page is a live read.'));
    return out;
  }
  function flag(text) { var f = el('div', 'flag'); f.appendChild(el('span', '', text)); return f; }

  // ----- the field
  function fieldBox(d) {
    if (d.league !== 'nfl' || d.state !== 'live') return [];
    if (!d.sit) return [flag('The scoreboard is not giving the down, the spot or who has the ball right now. A real play-by-play feed would carry all three on every snap.')];
    var f = G.field(d.sit, d); var out = [];
    if (f.ok) {
      var W = 360; var H = 92; var X = function (yd) { return 30 + yd * 3; }; var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'field', role: 'img' });
      var label = short(d[f.poss]) + ' ball, ' + (f.down ? ['', 'first', 'second', 'third', 'fourth'][f.down] + ' and ' + (f.goal ? 'goal' : f.dist) + ', ' : '') + f.toGoal + ' yards from the ' + short(d[other(f.poss)]) + ' goal line.';
      s.setAttribute('aria-label', label);
      s.appendChild(svg('rect', { x: 0, y: 8, width: W, height: 64, rx: 6, class: 'f-grass' }));
      s.appendChild(svg('rect', { x: 0, y: 8, width: 30, height: 64, class: 'f-ez' })); s.appendChild(svg('rect', { x: W - 30, y: 8, width: 30, height: 64, class: 'f-ez' }));
      var rz0 = f.poss === 'a' ? 80 : 0; s.appendChild(svg('rect', { x: X(rz0), y: 8, width: 60, height: 64, class: 'f-rz' }));
      for (var y = 10; y <= 90; y += 10) { s.appendChild(svg('line', { x1: X(y), y1: 8, x2: X(y), y2: 72, class: 'f-line' })); s.appendChild(svg('text', { x: X(y), y: 86, class: 'f-num', 'text-anchor': 'middle' }, String(y <= 50 ? y : 100 - y))); }
      s.appendChild(svg('text', { x: 15, y: 44, class: 'f-ezt', 'text-anchor': 'middle', transform: 'rotate(-90 15 44)' }, short(d.a))); s.appendChild(svg('text', { x: W - 15, y: 44, class: 'f-ezt', 'text-anchor': 'middle', transform: 'rotate(90 ' + (W - 15) + ' 44)' }, short(d.b)));
      if (f.first !== null) s.appendChild(svg('line', { x1: X(f.first), y1: 8, x2: X(f.first), y2: 72, class: 'f-first' }));
      var bx = X(f.x); var moved = V && V.wasX !== undefined && V.wasX !== f.x;
      if (f.toGoal >= 9) s.appendChild(svg('path', { d: 'M' + (bx + f.dir * 9) + ' 40 l' + (f.dir * 12) + ' 0 m' + (-f.dir * 5) + ' -4 l' + (f.dir * 5) + ' 4 l' + (-f.dir * 5) + ' 4', class: 'f-dir' })); // which way the offence is going; this close to the goal line there is no room for it, and the caption says it
      s.appendChild(svg('ellipse', { cx: bx, cy: 40, rx: 6, ry: 4, class: 'f-ball' + (moved ? ' pop' : '') }));
      if (V) V.wasX = f.x;
      out.push(s);
      var cap = el('div', 'field-cap'); add(cap, el('b', '', short(d[f.poss]) + ' ball'), document.createTextNode(' · ' + (d.sit.text || (f.down ? f.down + ' & ' + (f.goal ? 'goal' : f.dist) : '')) + ' · ' + f.toGoal + ' to the goal line' + (f.goal ? ' · goal to go' : '')));
      if (f.red) { cap.appendChild(document.createTextNode(' ')); cap.appendChild(hint('RZ', 'Red zone')); }
      out.push(cap, el('div', 'small', 'A diagram, not the stadium: ' + short(d.a) + ' always attack to the right here, whichever end they are at.'));
    } else {
      var why = f.why === 'possession' ? 'who has the ball' : f.why === 'spot' ? 'where the ball is in a form that names the side of the field' : 'the situation';
      out.push(el('div', 'field-cap', d.sit.text || 'Between plays.')); out.push(el('div', 'small', 'No marker: the feed did not give ' + why + '.'));
    }
    if (d.sit.last) out.push(el('div', 'small field-last', 'Last play: ' + d.sit.last));
    return out;
  }

  // ----- the one change
  var lastKey = function (d) { var l = d.plays.list; for (var i = l.length - 1; i >= 0; i--) if (l[i].key === 'score' || l[i].key === 'turnover') return l[i].id; return null; };
  function changeBox(d) {
    var e = el('div', 'change'); var m = { a: d.a, b: d.b, state: d.state };
    var s = seen ? G.since(seen, d.key, deskSnap(d), nowS()) : null;
    var sc = s ? s.changes.filter(function (c) { return c.kind === 'correction' || c.kind === 'lead' || c.kind === 'score'; }) : [];
    var sinceTxt = sc.length ? sc.slice(0, 2).map(function (c) { return changeText(c, m); }).join(' ') : null;
    if (sinceTxt && d.state === 'live') { add(e, el('span', 'change-k', 'Since you looked at ' + clockOf(s.from)), el('p', '', sinceTxt + ' ' + short(d.a) + ' ' + d.a.score + ', ' + short(d.b) + ' ' + d.b.score + '.')); return e; }
    var l = d.plays.list; var k = null; for (var i = l.length - 1; i >= 0 && !k; i--) if (l[i].key === 'score' || l[i].key === 'turnover') k = l[i];
    if (k && d.state === 'live') { add(e, el('span', 'change-k', (k.key === 'score' ? 'Latest score' : 'Latest turnover') + (k.period ? ' · ' + periodName(d.league, k.period) + (k.clock ? ' ' + k.clock : '') : '')), el('p', '', (k.side ? short(d[k.side]) + ': ' : '') + k.text + (k.score ? ' (' + short(d.a) + ' ' + k.score.a + ', ' + short(d.b) + ' ' + k.score.b + ')' : ''))); return e; }
    if (d.state === 'upcoming') { add(e, el('span', 'change-k', 'Not started'), el('p', '', d.start ? 'Starts ' + statusText(d) + '.' : 'No start time on the scoreboard.')); return e; }
    var fin = d.state === 'final' && has(d.a.score) && has(d.b.score) ? (d.a.score === d.b.score ? 'It finished level.' : team(d[d.a.score > d.b.score ? 'a' : 'b']) + ' won by ' + Math.abs(d.a.score - d.b.score) + '.') + ' A result on the field is not a settled market: the exchange settles on its own rules.' : null;
    add(e, el('span', 'change-k', d.state === 'final' ? 'Final' : 'In play'), el('p', '', has(d.a.score) && has(d.b.score) ? short(d.a) + ' ' + d.a.score + ', ' + short(d.b) + ' ' + d.b.score + '.' + (d.state === 'live' && !d.plays.ok ? ' The play list is not available, so the latest play is not shown.' : '') : 'The score is not available right now.'), fin ? el('div', 'small', fin) : null, sinceTxt && d.state === 'final' ? el('div', 'small', 'Since you looked at ' + clockOf(s.from) + ': ' + sinceTxt) : null);
    return e;
  }
  var periodName = function (lg, p) { return p <= 4 ? (lg === 'nfl' || lg === 'nba' ? 'Q' + p : 'P' + p) : p === 5 ? 'OT' : 'OT' + (p - 4); };

  // ----- a question to watch
  function qCtx(d) {
    var f = d.state === 'live' ? G.field(d.sit, d) : null; var out = [];
    ['a', 'b'].forEach(function (k) { ((d.people && d.people[k]) || []).forEach(function (r) { if ((r.key === 'out' || r.key === 'inactive' || r.key === 'exit') && r.unit) out.push({ side: k, unit: r.unit, name: r.name, label: r.label }); }); });
    var st = function (k) { var s = d.stats && d.stats[k]; return s ? { rushAtt: s.rushAtt, rushYds: s.rushYds, rzTrips: s.rzTrips, rzTd: s.rzTd } : null; };
    return { a: { name: team(d.a), ranks: d.ranks && d.ranks.ok ? d.ranks.a : null }, b: { name: team(d.b), ranks: d.ranks && d.ranks.ok ? d.ranks.b : null }, red: !!(f && f.ok && f.red) && f.poss, n: d.ranks ? d.ranks.n : null, out: out, sit: f, down: f ? f.down : null, dist: f ? f.dist : null,
      live: d.state === 'live', period: d.period, clock: d.clock, margin: d.state === 'live' ? G.comeback({ a: d.a.score, b: d.b.score, league: d.league }) : null,
      kneel: d.state === 'live' && f && has(d.a.score) && has(d.b.score) && d.a.score !== d.b.score ? G.kneel({ league: d.league, leader: d.a.score > d.b.score ? 'a' : 'b', poss: f.poss, down: f.down, oppTimeouts: f.poss ? d[other(f.poss)].timeouts : null, clock: d.clock, period: d.period }) : null, timeouts: { a: d.a.timeouts, b: d.b.timeouts }, stats: d.state === 'upcoming' ? null : { a: st('a'), b: st('b') } };
  }
  var qSig = function (d) { return d.league === 'nfl' ? G.questions(qCtx(d)).map(function (q) { return [q.id, q.obs]; }) : [d.state, d.text, d.run]; };
  function qCard(q, lead) {
    var c = el('div', 'q' + (lead ? ' lead' : '')); add(c, el(lead ? 'h2' : 'h3', '', q.q), el('p', '', q.obs));
    var dl = el('dl', 'q-dl'); [['Why it could matter', q.effect], ['Check next', q.check], ['What would count against it', q.counter]].forEach(function (r) { add(dl, el('dt', '', r[0]), el('dd', '', r[1])); });
    c.appendChild(dl); return c;
  }
  function qBox(d) {
    if (d.league !== 'nfl') {
      var t = G.nbaTop({ state: d.state, text: d.text, run: d.run ? { n: d.run.baskets, confirmed: true, text: team(d[d.run.side]) + ' have scored the last ' + pts(d.run.pts) + ' (' + plural(d.run.baskets, 'basket') + ', from the play list).' } : null });
      var box = el('div', 'q lead'); if (d.state !== 'live') return [];
      add(box, el('h2', '', 'What changed in the last few possessions?')); t.lines.forEach(function (l) { box.appendChild(el('p', '', l)); }); t.missing.forEach(function (l) { box.appendChild(el('p', 'small', l)); }); return [box];
    }
    var qs = G.questions(qCtx(d)); if (!qs.length) return [el('div', 'small', 'No question to pose yet: the season ranks and the report this would be built from are not available' + (d.ranks && d.ranks.why === 'cutoff' ? ' as they stood before kick-off' : '') + '.')];
    var out = [qCard(qs[0], true)];
    if (qs.length > 1) {
      var b = el('button', 'more', V.moreQ ? 'Fewer questions' : plural(qs.length - 1, 'more question')); b.type = 'button'; b.setAttribute('aria-expanded', String(!!V.moreQ)); b.addEventListener('click', function () { V.moreQ = !V.moreQ; redraw(); }); out.push(b);
      if (V.moreQ) qs.slice(1, 6).forEach(function (q) { out.push(qCard(q, false)); });
    }
    out.push(el('div', 'small', 'These are prompts built from the facts on this page. They are not a read of either team\'s plan.'));
    return out;
  }

  // ----- the timeline
  function quotesOf(d) {
    if (d.path && d.path.ok) { var mk = G.marketKey({ venue: 'kalshi', ticker: d.path.ticker }); return { src: 'kalshi', side: d.path.side || 'a', kind: d.path.kind, list: d.path.pts.map(function (p) { return { t: p[0], bid: p[1], ask: p[2], last: p[3], mk: mk }; }) }; }
    var o = observed(d.key); if (o && o.pts.length) return { src: 'device', side: 'a', kind: 'Prices this device saw while the game was open, one a minute at most', list: o.pts.map(function (p) { return { t: p[0], bid: p[1], ask: p[2], last: null, mk: o.mk }; }) };
    return { src: null, side: 'a', list: [] };
  }
  function tlBox(d) {
    var out = []; var all = d.plays.list; var q = quotesOf(d);
    var plays = V.mode === 'all' ? all : all.filter(function (p) { return p.key; });
    var seg = el('div', 'seg'); [['key', 'Key plays' + (d.plays.ok ? ' (' + d.plays.key + ' of ' + all.length + ')' : '')], ['all', 'All plays']].forEach(function (o) { var b = el('button', '', o[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(V.mode === o[0])); b.addEventListener('click', function () { V.mode = o[0]; V.pick = null; redraw(); }); seg.appendChild(b); });
    var tl = G.timeline({ plays: plays.map(function (p) { return Object.assign({}, p); }), quotes: q.list, gap: 180, max: 160 });
    if (!tl.ok) {
      out.push(el('div', 'small', d.state === 'upcoming' ? 'Plays and prices appear here once the game starts.' : 'Nothing to place in time yet: ' + (!d.plays.ok ? 'the play list is not available' : 'the plays carry no recorded time') + (q.list.length ? '.' : ', and there is no price history for this game' + (d.market && !d.market.listed ? ' (it is not listed on Kalshi, and this device did not watch it)' : '') + '.')));
    } else {
      var W = 360; var H = 236; var L = 36; var R = 8; var x = function (t) { return tl.t1 === tl.t0 ? (L + W - R) / 2 : L + (t - tl.t0) / (tl.t1 - tl.t0) * (W - L - R); };
      var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'tl', role: 'img' });
      var vals = []; tl.price.segs.forEach(function (sg) { sg.forEach(function (p) { vals.push(p.v); }); });
      var lo = vals.length ? Math.max(0, Math.floor(Math.min.apply(null, vals) * 20) / 20 - 0.05) : 0; var hi = vals.length ? Math.min(1, Math.ceil(Math.max.apply(null, vals) * 20) / 20 + 0.05) : 1;
      var y = function (v) { return 214 - (v - lo) / (hi - lo || 1) * 92; };
      s.setAttribute('aria-label', 'Timeline from ' + clockOf(tl.t0) + ' to ' + clockOf(tl.t1) + '. ' + plural(tl.events.length, 'play') + ' placed by recorded time' + (vals.length ? ', and ' + plural(tl.price.n, 'price point') + ' between ' + cents(Math.min.apply(null, vals)) + ' and ' + cents(Math.max.apply(null, vals)) : '') + '. The list below has the same plays as text.');
      s.appendChild(svg('text', { x: L, y: 12, class: 'tl-lane' }, 'Plays')); s.appendChild(svg('line', { x1: L, y1: 30, x2: W - R, y2: 30, class: 'tl-axis' }));
      // points: the lead of the team whose price is shown, as steps at each recorded score. Its own lane and its own unit.
      if (tl.score.length) {
        var sk = q.side || 'a'; var leads = tl.score.map(function (p) { return { t: p.t, v: sk === 'a' ? p.a - p.b : p.b - p.a }; }); var mx = Math.max(7, Math.max.apply(null, leads.map(function (p) { return Math.abs(p.v); })));
        var yl = function (v) { return 72 - v / mx * 22; }; s.appendChild(svg('text', { x: L, y: 46, class: 'tl-lane' }, short(d[sk]) + ' lead, points')); s.appendChild(svg('line', { x1: L, y1: yl(0), x2: W - R, y2: yl(0), class: 'tl-grid' }));
        [mx, -mx].forEach(function (v) { s.appendChild(svg('text', { x: L - 5, y: yl(v) + 3, class: 'tl-num', 'text-anchor': 'end' }, (v > 0 ? '+' : '') + v)); });
        var dd = 'M' + x(tl.t0).toFixed(1) + ' ' + yl(0).toFixed(1); var pv = 0; leads.forEach(function (p) { dd += ' L' + x(p.t).toFixed(1) + ' ' + yl(pv).toFixed(1) + ' L' + x(p.t).toFixed(1) + ' ' + yl(p.v).toFixed(1); pv = p.v; }); dd += ' L' + x(tl.t1).toFixed(1) + ' ' + yl(pv).toFixed(1);
        s.appendChild(svg('path', { d: dd, class: 'tl-lead' }));
      }
      if (vals.length) {
        s.appendChild(svg('text', { x: L, y: 112, class: 'tl-lane' }, 'Price, cents')); [lo, (lo + hi) / 2, hi].forEach(function (v) { s.appendChild(svg('line', { x1: L, y1: y(v), x2: W - R, y2: y(v), class: 'tl-grid' })); s.appendChild(svg('text', { x: L - 5, y: y(v) + 3, class: 'tl-num', 'text-anchor': 'end' }, Math.round(v * 100) + '¢')); });
        tl.gaps.forEach(function (g) { s.appendChild(svg('rect', { x: x(g[0]), y: 122, width: Math.max(1, x(g[1]) - x(g[0])), height: 92, class: 'tl-gap' })); });
        tl.price.segs.forEach(function (sg) {
          if (sg.length === 1) { s.appendChild(svg('circle', { cx: x(sg[0].t), cy: y(sg[0].v), r: 3, class: 'tl-pt' })); return; } // one point alone stays a point
          s.appendChild(svg('path', { d: sg.map(function (p, i) { return (i ? 'L' : 'M') + x(p.t).toFixed(1) + ' ' + y(p.v).toFixed(1); }).join(' '), class: 'tl-price' }));
        });
        var lp = tl.price.last; if (lp) { var lv = has(lp.bid) && has(lp.ask) ? (lp.bid + lp.ask) / 2 : has(lp.last) ? lp.last : has(lp.bid) ? lp.bid : lp.ask; s.appendChild(svg('circle', { cx: x(lp.t), cy: y(lv), r: 3.5, class: 'tl-pt last' })); }
      }
      // period marks, from the first timed play of each period
      var seenP = {}; tl.events.forEach(function (e) { if (has(e.period) && !seenP[e.period]) { seenP[e.period] = 1; s.appendChild(svg('line', { x1: x(e.t), y1: 22, x2: x(e.t), y2: 214, class: 'tl-period' })); s.appendChild(svg('text', { x: x(e.t) + 3, y: 22, class: 'tl-num' }, periodName(d.league, e.period))); } });
      tl.events.forEach(function (e, i) { if (!e.key && V.mode !== 'all') return; var m = svg(e.key === 'turnover' ? 'rect' : 'circle', e.key === 'turnover' ? { x: x(e.t) - 4, y: 26, width: 8, height: 8, transform: 'rotate(45 ' + x(e.t) + ' 30)' } : { cx: x(e.t), cy: 30, r: e.key ? 4.5 : 2.5 }); m.setAttribute('class', 'tl-ev ' + (e.key || 'plain') + (V.pick === e.id ? ' on' : '')); s.appendChild(m); });
      if (V.pick) { var pk = tl.events.filter(function (e) { return e.id === V.pick; })[0]; if (pk) s.appendChild(svg('line', { x1: x(pk.t), y1: 22, x2: x(pk.t), y2: 214, class: 'tl-cursor' })); }
      s.appendChild(svg('text', { x: L, y: 230, class: 'tl-num' }, clockOf(tl.t0))); s.appendChild(svg('text', { x: W - R, y: 230, class: 'tl-num', 'text-anchor': 'end' }, clockOf(tl.t1)));
      out.push(s);
      var cap = el('div', 'small tl-cap');
      if (vals.length) { add(cap, document.createTextNode((q.src === 'device' ? 'Prices seen on this device' : 'Kalshi') + ' · ' + team(d[q.side]) + ' to win · the line is the '), hint('Mid', 'mid'), document.createTextNode(' of bid and ask (the last trade where there was no two-sided quote), in cents · one point a minute · your local time · last point ' + clockS(tl.price.last.t) + '.')); if (tl.gaps.length) cap.appendChild(document.createTextNode(' Shaded: ' + plural(tl.gaps.length, 'gap') + ' with no quote for over 3 minutes. The line is not drawn across them.')); }
      else cap.textContent = d.market && !d.market.listed ? 'No price lane: this game is not listed on Kalshi and this device did not watch it.' : 'No price lane: no quotes for this game' + (d.path && d.path.why === 'source' ? ' (Kalshi did not answer)' : '') + '.';
      out.push(cap);
      if (tl.events.length > 1) {
        var sl = el('input', 'tl-scrub'); sl.type = 'range'; sl.min = '0'; sl.max = String(tl.events.length - 1); sl.step = '1'; var at = tl.events.map(function (e) { return e.id; }).indexOf(V.pick); sl.value = String(at < 0 ? tl.events.length - 1 : at); sl.setAttribute('aria-label', 'Move through the plays in time');
        sl.addEventListener('input', function () { var e = tl.events[Number(sl.value)]; if (e) { V.pick = e.id; redraw(); } }); out.push(sl);
      }
    }
    out.unshift(seg);
    var pick = V.pick ? all.filter(function (p) { return p.id === V.pick; })[0] : null;
    if (pick) out.push(pickBox(d, pick, q));
    // the same plays as a list: the keyboard and screen-reader way in, and where plays with no recorded time go
    if (plays.length) {
      var ol = el('ol', 'plays'); plays.slice().reverse().slice(0, V.mode === 'all' ? 80 : 30).forEach(function (p) {
        var li = el('li', p.key ? 'k-' + p.key : ''); var b = el('button', 'play' + (V.pick === p.id ? ' on' : '')); b.type = 'button'; b.setAttribute('aria-pressed', String(V.pick === p.id));
        add(b, el('span', 'play-t', (p.period ? periodName(d.league, p.period) : '') + (p.clock ? ' ' + p.clock : '') + (p.t ? '' : ' · no recorded time')), el('span', 'play-x', (p.side ? short(d[p.side]) + ': ' : '') + (p.text || p.type || 'Play')), p.score && p.key === 'score' ? el('span', 'play-s', p.score.a + '–' + p.score.b) : null);
        b.addEventListener('click', function () { V.pick = V.pick === p.id ? null : p.id; redraw(); }); li.appendChild(b); ol.appendChild(li);
      });
      out.push(ol);
      var loose = plays.filter(function (p) { return !p.t; }).length; var notes = [];
      if (loose) notes.push(plural(loose, 'play') + ' in this list ' + (loose === 1 ? 'has' : 'have') + ' no recorded time. ' + (loose === 1 ? 'It is' : 'They are') + ' listed in order and not placed on the chart: the game clock is not a time of day.');
      if (d.plays.cut) notes.push('The ' + d.plays.cut + ' earliest plays are not loaded.');
      if (V.mode === 'key') notes.push('Key plays are scores, turnovers, missed kicks, fourth-down tries and gains of 20 yards or more: ' + d.plays.key + ' of ' + all.length + ' plays. Not ranked by win probability, which this feed does not give per play.');
      if (notes.length) out.push(el('div', 'small', notes.join(' ')));
    } else if (d.state !== 'upcoming') out.push(el('div', 'small', d.plays.ok ? 'No key plays yet.' : 'The play list is not available for this game. A play-by-play feed would be needed to show it.'));
    return out;
  }
  function pickBox(d, p, q) {
    var box = el('div', 'pick'); box.setAttribute('role', 'status');
    add(box, el('b', '', (p.period ? periodName(d.league, p.period) + (p.clock ? ' ' + p.clock : '') + ' · ' : '') + (p.t ? clockS(p.t) : 'no recorded time')), el('p', '', p.text || p.type || ''));
    if (p.t && q.list.length) {
      var ar = G.around(q.list, p.t, 600); var line = function (label, qq, lag) { return label + (qq ? ': bid ' + pe(qq.bid) + ', ask ' + pe(qq.ask) + (has(qq.last) ? ', last trade ' + pe(qq.last) : '') + ' at ' + clockS(qq.t) + ' (' + span(lag) + ' ' + (label === 'Quote before' ? 'before' : 'after') + ')' : ': none within 10 minutes'); };
      add(box, el('div', 'small', line('Quote before', ar.prev, ar.before)), el('div', 'small', line('First quote after', ar.next, ar.after)));
      add(box, el('div', 'small', 'For ' + team(d[q.side]) + ' to win. The bid is what could be sold at; the ask and the last trade are not. This shows timing only: it does not say the play caused a move.'));
    } else if (!p.t) box.appendChild(el('div', 'small', 'This play has no recorded time, so no quote is lined up with it.'));
    return box;
  }

  // ----- matchup
  function table(head, rows, cls) {
    var t = el('table', 'gt ' + (cls || '')); if (head) { var tr = el('tr'); head.forEach(function (h) { var th = el('th', '', typeof h === 'string' ? h : null); if (typeof h !== 'string' && h) th.appendChild(h); th.setAttribute('scope', 'col'); tr.appendChild(th); }); var th0 = el('thead'); th0.appendChild(tr); t.appendChild(th0); }
    var tb = el('tbody'); rows.forEach(function (r) { var tr2 = el('tr'); r.forEach(function (c, i) { var td = el(i === 0 ? 'th' : 'td', '', typeof c === 'string' || typeof c === 'number' ? String(c) : null); if (i === 0) td.setAttribute('scope', 'row'); if (c && typeof c === 'object') td.appendChild(c); tr2.appendChild(td); }); tb.appendChild(tr2); }); t.appendChild(tb); return t;
  }
  var RANK_WHY = { source: 'The season efficiency file did not load.', cutoff: 'Withheld: the week of this game could not be confirmed, so a comparison "as it stood before kick-off" cannot be guaranteed.', team: 'One of these teams is not in the season file.', sport: null };
  function matchBox(d) {
    var out = []; var A = short(d.a); var B = short(d.b);
    if (d.league === 'nfl') {
      out.push(el('h3', '', 'Season, unit against unit'));
      if (d.ranks.ok) {
        var n = d.ranks.n; var rk = function (r) { return G.rankText(r, n) || 'not ranked'; }; var per = function (v) { return has(v) ? (v > 0 ? '+' : '') + v.toFixed(3) : 'missing'; };
        var rows = []; [['a', 'b'], ['b', 'a']].forEach(function (p) { var O = d.ranks[p[0]]; var D = d.ranks[p[1]]; var on = short(d[p[0]]); var dn = short(d[p[1]]);
          rows.push([on + ' passing: ' + rk(O.offPassRank) + ' (' + per(O.offPass) + ')', dn + ' against the pass: ' + rk(D.defPassRank) + ' (' + per(D.defPass) + ')']);
          rows.push([on + ' running: ' + rk(O.offRushRank) + ' (' + per(O.offRush) + ')', dn + ' against the run: ' + rk(D.defRushRank) + ' (' + per(D.defRush) + ')']); });
        var eh = el('span'); add(eh, document.createTextNode('The defence it faces · rank and '), hint('EPA'), document.createTextNode(' per play'));
        out.push(table(['Offence', eh], rows, 'ranks'));
        out.push(el('div', 'small', '1st is strongest on both sides. For a defence, a lower number per play is better. ' + d.ranks.season + ' regular season, weeks 1 to ' + d.ranks.through + (d.ranks.cut ? ' (the weeks before this game)' : '') + ': ' + A + ' ' + plural(d.ranks.a.g, 'game') + ', ' + B + ' ' + plural(d.ranks.b.g, 'game') + '. Whole-unit results from nflverse play data, not grades of a line or a player.' + (d.ranks.gaps ? ' ' + plural(d.ranks.gaps, 'team-game') + ' had a missing cell and ' + (d.ranks.gaps === 1 ? 'is' : 'are') + ' left out, not counted as zero.' : '')));
      } else out.push(el('div', 'small', RANK_WHY[d.ranks.why] || 'Season ranks are not available.'));
      if (d.state !== 'upcoming') {
        out.push(el('h3', '', d.state === 'final' ? 'This game' : 'Tonight so far'));
        if (d.stats && d.stats.ok) {
          var S = function (k, f) { var s = d.stats[k]; return s ? f(s) : null; }; var na = 'not in the feed';
          var rush = function (s) { return has(s.rushYds) && has(s.rushAtt) ? s.rushYds + ' yards on ' + plural(s.rushAtt, 'carry').replace('carrys', 'carries') : na; };
          var rz = function (s) { return has(s.rzTrips) ? (s.rzTrips === 0 ? 'no trips' : (s.rzTd || 0) + ' TD on ' + plural(s.rzTrips, 'trip') + (s.rz && has(s.rz.points) ? ', ' + pts(s.rz.points) : '')) : na; };
          var third = function (s) { return s.third ? s.third[0] + ' of ' + s.third[1] : na; }; var tov = function (s) { return has(s.turnovers) ? String(s.turnovers) : na; };
          var rzh = el('span'); add(rzh, hint('RZ', 'Red zone'));
          out.push(table(['', A, B], [['Rushing', S('a', rush) || na, S('b', rush) || na], [rzh, S('a', rz) || na, S('b', rz) || na], ['Third down', S('a', third) || na, S('b', third) || na], ['Turnovers', S('a', tov) || na, S('b', tov) || na]], 'tonight'));
          out.push(el('div', 'small', 'Counts from this game only: a few carries or one red-zone trip is a small sample, and is kept apart from the season ranks above.' + (['a', 'b'].some(function (k) { return d.stats[k] && d.stats[k].rzFrom === 'plays'; }) ? ' Red-zone trips are counted from the play list (a drive with a snap from the 20 or closer).' : '')));
        } else out.push(el('div', 'small', 'Team totals for this game are not in the feed.'));
        if (d.drives && d.drives.ok) {
          out.push(el('h3', '', 'Drives'));
          var dl = el('ol', 'drives'); d.drives.list.slice().reverse().forEach(function (dr) {
            var li = el('li', 'drive' + (dr.score ? ' sc' : '')); var who = dr.side ? short(d[dr.side]) : '?';
            var near = has(dr.closest) && dr.closest <= 20 ? (dr.td ? '' : ' Reached the ' + (dr.closest === 0 ? 'goal line' : dr.closest) + (dr.score ? ' and took ' + (has(dr.points) ? pts(dr.points) : 'a kick') : ' and came away with nothing') + '.') : '';
            add(li, el('b', '', who + ' · ' + (dr.live ? 'in progress' : dr.label || dr.result || 'ended')), el('span', 'small', [dr.start.spot ? 'from ' + dr.start.spot : null, has(dr.n) ? plural(dr.n, 'play') : null, has(dr.yards) ? dr.yards + ' yards' : null, dr.time].filter(Boolean).join(' · ') + '.' + near)); dl.appendChild(li);
          });
          out.push(dl);
          if (d.drives.unplaced) out.push(el('div', 'small', plural(d.drives.unplaced, 'drive') + ' could not be matched to a team.'));
        } else out.push(el('div', 'small', 'The drive list is not available for this game.'));
      }
    } else {
      out.push(el('h3', '', d.state === 'final' ? 'This game' : 'Tonight so far'));
      if (d.stats && d.stats.ok) {
        var na2 = 'not in the feed'; var pr = function (x) { return x ? x[0] + ' of ' + x[1] : na2; }; var v = function (x) { return has(x) ? String(x) : na2; }; var sa = d.stats.a || {}; var sb = d.stats.b || {};
        var eh2 = el('span'); eh2.appendChild(hint('eFG'));
        out.push(table(['', A, B], [['Turnovers', v(sa.tov), v(sb.tov)], ['Offensive rebounds', v(sa.orb), v(sb.orb)], ['Free throws', pr(sa.ft), pr(sb.ft)], [eh2, has(sa.efg) ? (sa.efg * 100).toFixed(1) + '%' : na2, has(sb.efg) ? (sb.efg * 100).toFixed(1) + '%' : na2], ['Possessions (estimate)', v(sa.poss), v(sb.poss)]], 'tonight'));
        out.push(el('div', 'small', 'From the box score. Possessions are estimated from shots, rebounds, turnovers and free throws, not counted. Who is on the floor is not in this feed.'));
      } else out.push(el('div', 'small', d.state === 'upcoming' ? 'Team totals appear once the game starts.' : 'Team totals for this game are not in the feed.'));
    }
    // who is available
    out.push(el('h3', '', 'Who is available'));
    var P = d.people; var units = ['QB', 'Offensive line', 'Skill', 'Defensive front', 'Linebackers', 'Defensive backs', 'Kicking'];
    ['a', 'b'].forEach(function (k) {
      var list = P[k] || []; var cov = P[k + 'Covered']; var h = el('div', 'ppl-h'); add(h, el('b', '', team(d[k])), el('span', 'small', cov ? plural(list.length, 'player') + ' listed' : 'not covered by the report'));
      out.push(h);
      if (!cov && !list.length) { out.push(el('div', 'small', 'The report does not cover ' + team(d[k]) + ' right now. That is unknown, not a clean bill of health.')); return; }
      if (!list.length) { out.push(el('div', 'small', 'Nobody listed.')); return; }
      var order = function (r) { var i = units.indexOf(r.unit); return i < 0 ? 99 : i; }; var sorted = list.slice().sort(function (x, y) { return order(x) - order(y) || y.kind - x.kind; });
      var show = V.peopleAll ? sorted : sorted.filter(function (r) { return r.key !== 'full' && r.key !== 'probable'; }).slice(0, 8);
      var ul = el('ul', 'ppl'); var lastU = null;
      show.forEach(function (r) {
        if (d.league === 'nfl' && r.unit !== lastU) { lastU = r.unit; ul.appendChild(el('li', 'ppl-u', r.unit || 'Other')); }
        var li = el('li', 'ppl-r s-' + r.key); add(li, el('span', 'ppl-n', r.name + (r.pos ? ' · ' + r.pos : '')), el('span', 'ppl-s', r.label + (r.part && !/not specified|undisclosed|unknown/i.test(r.part) ? ' (' + String(r.part).toLowerCase() + ')' : '')), el('span', 'small', 'reported ' + span(nowS() - r.reported) + ' ago · ' + r.source));
        ul.appendChild(li);
      });
      out.push(ul);
      if (sorted.length > show.length || V.peopleAll) { var b = el('button', 'more', V.peopleAll ? 'Show fewer' : 'Show all ' + sorted.length + ' for ' + short(d[k])); b.type = 'button'; b.addEventListener('click', function () { V.peopleAll = !V.peopleAll; redraw(); }); out.push(b); }
    });
    var notes = ['A status is what was reported and when. "Active" says a player is dressed, not that he will take his usual share of snaps.'];
    if (P.gameDay && !P.gameDay.known && d.league === 'nfl') notes.push(P.gameDay.why); if (P.depth && !P.depth.known) notes.push(P.depth.why);
    if (P.unreadable) notes.push(plural(P.unreadable, 'entry') .replace('entrys', 'entries') + ' had no name, no status or no date and ' + (P.unreadable === 1 ? 'is' : 'are') + ' not shown.');
    if (P.at) notes.push('League report read ' + clockS(P.at) + '.');
    out.push(el('div', 'small', notes.join(' ')));
    return out;
  }

  // ----- scenarios
  function scnBox(d) {
    var out = []; var A = short(d.a); var B = short(d.b);
    var bookLine = d.book && has(d.book.line) ? d.book.line : null; // the home team's handicap
    var line = V.line !== null ? V.line : bookLine; var hypo = V.line !== null; var side = V.lineSide || (line !== null && line > 0 ? 'a' : 'b');
    var src = el('div', 'small');
    if (hypo) src.textContent = 'Line: your own number, a hypothetical. It is not a sportsbook line and not your ticket.';
    else if (bookLine !== null) src.textContent = 'Line: ' + d.book.name + ', ' + (d.book.text || '') + ' · ' + (d.book.kind === 'closing' ? 'the closing line, from before kick-off. It is not a live line' : 'the current line on the scoreboard') + ' · ' + d.book.period + ' · the feed gives no time for it. A line shown here is not your ticket.';
    else src.textContent = d.book && d.book.lineWhy ? 'The scoreboard has a line it could not be sure about (' + ({ orientation: 'a number with no team attached', conflict: 'the text and the number disagree', 'team-not-in-game': 'it names a team that is not in this game', unreadable: 'it could not be read' }[d.book.lineWhy] || d.book.lineWhy) + '), so none is used. Enter one below to try a line.' : 'No sportsbook line in the feed. Enter one below to try a line.';
    out.push(src);
    // inputs: a line for one team, and a total
    var form = el('div', 'scn-form');
    var sideSeg = el('div', 'seg'); sideSeg.setAttribute('role', 'group'); sideSeg.setAttribute('aria-label', 'Which team the line is for');
    ['a', 'b'].forEach(function (k) { var b = el('button', '', short(d[k])); b.type = 'button'; b.setAttribute('aria-pressed', String(side === k)); b.addEventListener('click', function () { V.lineSide = k; redraw(); }); sideSeg.appendChild(b); });
    var teamLine = line === null ? null : side === 'b' ? line : -line;
    var inp = el('input', 'mini'); inp.type = 'text'; inp.inputMode = 'decimal'; inp.setAttribute('aria-label', 'Handicap for ' + short(d[side]) + ', for example minus 3.5'); inp.placeholder = 'e.g. -3.5'; inp.value = teamLine === null ? '' : (teamLine > 0 ? '+' : '') + teamLine;
    var apply = function () { var t = String(inp.value).trim().replace('−', '-'); if (t === '') { V.line = null; redraw(); return; } if (/^(pk|pick|even|0)$/i.test(t)) { V.line = 0; redraw(); return; } var v = /^[+-]?\d{1,2}(\.5|\.0)?$/.test(t) ? parseFloat(t) : NaN; if (!isFinite(v)) { inp.setAttribute('aria-invalid', 'true'); note.textContent = 'Use a number like -3.5, +7 or pk.'; return; } V.line = side === 'b' ? v : -v; redraw(); };
    inp.addEventListener('change', apply);
    var useBook = el('button', 'more', 'Use the ' + (d.book ? d.book.name : 'book') + ' line'); useBook.type = 'button'; useBook.addEventListener('click', function () { V.line = null; V.lineSide = null; redraw(); });
    var note = el('div', 'small err'); add(form, sideSeg, inp, hypo && bookLine !== null ? useBook : null); out.push(form, note);
    // the score being asked about: the real one, or a scratch one
    var sc = V.scn && V.scn.base ? V.scn : null; var a = sc ? sc.a : d.a.score; var b = sc ? sc.b : d.b.score; var haveScore = has(a) && has(b);
    if (V.scnStale && !sc) { out.push(flag('The real score changed, so the what-if score was cleared.')); }
    if (!haveScore) { out.push(el('div', 'small', d.state === 'upcoming' ? 'The game has not started. What a line needs is below; try a score once it is under way.' : 'No score to work from.')); }
    var head = el('div', 'scn-score' + (sc ? ' hypo' : ''));
    if (haveScore) { add(head, el('span', 'chip ' + (sc ? 'window' : ''), sc ? 'What if' : d.state === 'final' ? 'Final' : 'Now'), el('b', '', A + ' ' + a + ', ' + B + ' ' + b)); out.push(head); }
    var say = [];
    if (haveScore) { var cb = G.comeback({ a: a, b: b, league: d.league }); say.push(cb.tied ? 'Level.' : short(d[cb.leader]) + ' lead by ' + cb.margin + '.'); }
    if (line !== null) {
      var need = G.needMargin(teamLine); var nm = short(d[side]); var ln = (teamLine > 0 ? '+' : '') + teamLine;
      if (haveScore) { var cv = G.cover({ line: teamLine, score: side === 'a' ? a : b, opp: side === 'a' ? b : a }); say.push(cv.state === 'push' ? nm + ' ' + ln + ' is a push as it stands.' : nm + ' ' + ln + ' ' + (cv.state === 'covers' ? 'covers by ' : 'is short by ') + cv.by + ' as it stands.'); }
      say.push(need.win !== null ? nm + ' need to win by at least ' + need.win + '.' : need.lose === 0 ? nm + ' need a tie or better.' : nm + ' cover with a win, a tie, or a loss by ' + need.lose + ' or fewer.');
      if (need.push) say.push(need.push.tie ? 'A tie is a push.' : need.push.win ? 'A win by exactly ' + need.push.win + ' is a push.' : 'A loss by exactly ' + need.push.lose + ' is a push.');
    }
    var p = el('p', 'scn-say'); p.textContent = say.join(' '); if (say.length) out.push(p);
    if (line !== null) { var hw = el('div', 'small'); add(hw, hint('Cover'), document.createTextNode(' '), hint('Push')); out.push(hw); }
    if (d.book && has(d.book.total)) { var tt = haveScore ? G.total({ line: d.book.total, a: a, b: b, kind: 'over' }) : null; out.push(el('p', 'scn-say', 'Total ' + d.book.total + ' (' + d.book.name + ', ' + (d.book.kind === 'closing' ? 'closing' : 'current') + ').' + (tt ? ' ' + (a + b) + ' so far: over ' + (tt.state === 'covers' ? 'is already there by ' + tt.by : tt.state === 'push' ? 'would push as it stands' : 'needs ' + tt.need + ' more') + '.' : ''))); }
    // what could still change it: add a score
    if (haveScore && d.state !== 'final') {
      var s0 = sc || G.scenario({ a: d.a.score, b: d.b.score, period: d.period, key: d.key, league: d.league });
      var acts = G.allowed(s0); var names = { td: 'Touchdown', fg: 'Field goal', safety: 'Safety', deftd: 'Defensive TD', pat: 'Extra point good', two: 'Two-point try good', miss: 'Try no good', def2: 'Try returned by the defence', p1: 'Free throw', p2: 'Two', p3: 'Three' };
      var grid = el('div', 'scn-acts');
      if (s0.pending) { grid.appendChild(el('div', 'small', short(d[s0.pending.team]) + ' touchdown: settle the try before adding anything else.')); var row = el('div', 'seg'); acts.filter(function (x) { return x !== 'reset'; }).forEach(function (x) { var bt = el('button', '', names[x]); bt.type = 'button'; bt.addEventListener('click', function () { V.scn = G.step(s0, x); V.scnStale = false; redraw(); }); row.appendChild(bt); }); grid.appendChild(row); }
      else ['a', 'b'].forEach(function (k) { var row2 = el('div', 'seg'); row2.setAttribute('role', 'group'); row2.setAttribute('aria-label', 'Add a score for ' + short(d[k])); row2.appendChild(el('span', 'scn-who', short(d[k]))); acts.filter(function (x) { return x !== 'reset'; }).forEach(function (x) { var bt = el('button', '', names[x]); bt.type = 'button'; bt.addEventListener('click', function () { V.scn = G.step(s0, x, k); V.scnStale = false; redraw(); }); row2.appendChild(bt); }); grid.appendChild(row2); });
      if (sc) { var rs = el('button', 'more', 'Back to the real score'); rs.type = 'button'; rs.addEventListener('click', function () { V.scn = null; redraw(); }); grid.appendChild(rs); }
      out.push(grid);
      out.push(el('div', 'small', (sc ? 'This is a what-if score. ' : 'Add a score to see what it would do. ') + 'It changes nothing else: no alert, position, paper trade or estimate reads it.' + (d.league === 'nfl' ? ' A lead is not safe because it is a lead: ' + (haveScore && !G.comeback({ a: a, b: b }).tied ? 'the side behind needs ' + pts(G.comeback({ a: a, b: b }).toTie) + ' to tie, which is ' + plural(G.comeback({ a: a, b: b }).scores, 'score') + ' at least.' : 'it is level.') : '')));
    } else if (d.state === 'final' && haveScore) out.push(el('div', 'small', 'A final score is the result on the field. A market is settled when the exchange says so, on its own rules.'));
    // exchange contracts are yes/no questions with their own wording
    var ex = el('details', 'sub'); ex.open = !!V.exOpen; ex.addEventListener('toggle', function () { V.exOpen = ex.open; }); ex.appendChild(el('summary', '', 'An exchange contract is not a spread bet'));
    var strike = has(V.strike) ? V.strike : 3.5; var strict = V.strict !== false; var mg = haveScore ? (side === 'a' ? a - b : b - a) : null; var th = mg !== null ? G.threshold({ strike: strike, value: mg, strict: strict }) : null;
    var si = el('input', 'mini'); si.type = 'text'; si.inputMode = 'decimal'; si.value = String(strike); si.setAttribute('aria-label', 'Contract strike in points'); si.addEventListener('change', function () { var v = parseFloat(si.value); if (isFinite(v) && v >= 0 && v < 100) { V.strike = v; redraw(); } });
    var st = el('button', '', strict ? 'by more than' : 'by at least'); st.type = 'button'; st.setAttribute('aria-pressed', 'true'); st.addEventListener('click', function () { V.strict = !strict; redraw(); });
    var rowx = el('div', 'seg'); add(rowx, el('span', 'scn-who', short(d[side]) + ' win'), st, si);
    add(ex, rowx, el('p', 'scn-say', '"' + short(d[side]) + ' win ' + (strict ? 'by more than ' : 'by at least ') + strike + '" means a win by ' + G.threshold({ strike: strike, value: 0, strict: strict }).least + ' or more.' + (th ? ' As it stands: ' + (th.yes ? 'Yes' : 'No') + '.' : '') + ' There is no push on a yes/no contract: a whole-number strike that a sportsbook would refund is simply No (or Yes) here. Check the contract\'s own rules for overtime and for a game that is not completed.'));
    out.push(ex);
    return out;
  }

  // ----- market
  var WHY = { 'no-bid': 'Nobody is bidding, so there is no price to sell at.', 'no-ask': 'Nothing is offered, so there is no price to buy at.', stale: 'The quote is too old to act on.', crossed: 'The bid is at or above the ask, which is not a real quote.', 'zero-size': 'Nothing is shown at that price.', undated: 'The quote has no time on it.', closed: 'The market is closed.', 'wrong-side': 'That quote is for the other team.' };
  function mktBox(d) {
    var out = []; var M = d.market;
    if (!M.listed) {
      out.push(flag('Not listed on Kalshi' + (d.state === 'final' ? ' any more' : '') + '. There is no price to show, and none is borrowed from another market.'));
    } else {
      var k = V.sel || 'a'; var q = M[k]; var seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Which team\'s market');
      ['a', 'b'].forEach(function (x) { var b = el('button', '', team(d[x]) + ' to win'); b.type = 'button'; b.setAttribute('aria-pressed', String(k === x)); b.addEventListener('click', function () { choose(x); }); seg.appendChild(b); });
      out.push(seg);
      var age = has(d.times.quote) ? nowS() - d.times.quote : null; var base = { bid: q.bid, ask: q.ask, bidSize: q.bidSize, askSize: q.askSize, at: d.times.quote, now: nowS(), maxAge: 45, closed: M.state !== 'open' && d.state === 'final' && !has(q.bid) && !has(q.ask) };
      var sell = G.fillable(Object.assign({ side: 'sell', qty: V.qty }, base)); var buy = G.fillable(Object.assign({ side: 'buy', qty: V.qty }, base));
      var bh = el('span'); bh.appendChild(hint('Bid', 'Sell at (bid)')); var ah = el('span'); ah.appendChild(hint('Ask', 'Buy at (ask)'));
      out.push(table(null, [[bh, has(q.bid) ? pe(q.bid) + (has(q.bidSize) ? ' for ' + Math.floor(q.bidSize).toLocaleString() : ', size not known') : 'no bid'], [ah, has(q.ask) ? pe(q.ask) + (has(q.askSize) ? ', ' + Math.floor(q.askSize).toLocaleString() + ' offered' : ', size not known') : 'no ask'], ['Gap between them', has(q.bid) && has(q.ask) && q.ask > q.bid ? pe(q.ask - q.bid) : '–'], ['Quote read', age === null ? 'time not known' : clockS(d.times.quote) + ' (' + span(age) + ' ago)']], 'quote'));
      var qi = el('input', 'mini'); qi.type = 'text'; qi.inputMode = 'numeric'; qi.value = String(V.qty); qi.setAttribute('aria-label', 'Number of contracts'); qi.addEventListener('change', function () { var v = Math.floor(Number(qi.value)); if (isFinite(v) && v >= 1 && v <= 1000000) { V.qty = v; redraw(); } else qi.setAttribute('aria-invalid', 'true'); });
      var qrow = el('div', 'seg'); add(qrow, el('span', 'scn-who', 'For'), qi, el('span', 'scn-who', 'contracts')); out.push(qrow);
      var fill = function (r, verb) { if (!r.ok) return verb + ': ' + (WHY[r.why] || 'not possible right now.'); if (r.depth === 'unknown') return verb + ' at ' + pe(r.price) + ', but how many are there at that price is not known.'; return r.partial ? verb + ' ' + r.qty.toLocaleString() + ' of ' + r.want.toLocaleString() + ' at ' + pe(r.price) + '. The other ' + (r.want - r.qty).toLocaleString() + ' are not visible at this price: what they would fill at is unknown.' : verb + ' all ' + r.qty.toLocaleString() + ' at ' + pe(r.price) + ', on what is showing.'; };
      out.push(el('p', 'scn-say', fill(sell, 'Sell now') + ' ' + fill(buy, 'Buy now')));
      var Core = core(); if (Core && Core.takerFee) { var rt = G.roundTrip(Object.assign({ qty: V.qty, fee: function (p, n) { return Core.takerFee(p, n, M.feeMult); } }, base)); if (rt.ok) out.push(el('div', 'small', 'Buying and selling ' + rt.qty.toLocaleString() + ' straight back would cost about $' + rt.loss.toFixed(2) + ' (' + (rt.per * 100).toFixed(1) + '¢ a contract) in the gap and fees, on these sizes.' + (rt.partial ? ' That is for the part the visible sizes cover.' : ''))); else out.push(el('div', 'small', 'No round-trip estimate: ' + (rt.why === 'depth' ? 'the sizes at both prices are not both known.' : (WHY[rt.why] || 'a price is missing.')))); }
      out.push(el('div', 'small', 'A quote is what was showing when it was read. It is not a promise of a fill. ' + M.rule));
      var al = V.env.alertsFor ? V.env.alertsFor(q.ticker) : []; if (al && al.length) out.push(el('div', 'small', 'Your alert' + (al.length === 1 ? '' : 's') + ' here: ' + al.map(function (r) { return r.text; }).join('; ') + '.'));
      var go = el('a', 'ext', 'Prices, calculator, alerts and your position ›'); go.href = '#m=' + encodeURIComponent(M.event); if (V.env.carry) go.addEventListener('click', function () { V.env.carry(q.ticker, M.event); }); out.push(go);
      if (d.replay) out.push(flag('This game is over. Anything here is for looking back: check the market itself before acting.'));
    }
    // the estimate, with what it does and does not know
    out.push(el('h3', '', d.model.label));
    if (has(d.model.b)) { var k2 = V.sel || 'a'; var pv = k2 === 'b' ? d.model.b : 1 - d.model.b; out.push(el('p', 'scn-say', team(d[k2]) + ' ' + Math.round(pv * 100) + '% to win.')); }
    else out.push(el('div', 'small', { 'not-live': 'Only worked out while the game is in play.', 'no-pregame-price': 'No estimate: it needs a price from before kick-off, and there is none for this game.', 'no-score': 'No estimate: the score is not available.', 'start-not-confirmed': 'No estimate: the start time is not confirmed, so the pre-game price cannot be trusted.', clock: 'No estimate: the period and clock do not agree.' }[d.model.why] || 'No estimate.'));
    out.push(el('div', 'small', 'It knows ' + d.model.knows.join(', ') + (d.model.basis ? ' (' + d.model.basis + ')' : '') + '. It does not know ' + d.model.missing.join(', ') + '. Up four with the ball at the other one-yard line and up four defending your own are the same number to it. When it starts from a market price it is partly that market\'s own opinion.'));
    // wallets: what is and is not covered
    out.push(el('h3', '', 'Large wallets'));
    if (d.wallets && d.wallets.ok) out.push(el('p', 'scn-say', d.wallets.passing + ' of ' + d.wallets.tracked + ' tracked wallets pass the static screens for ' + d.wallets.cat + (d.wallets.topShare !== null && d.wallets.passing > 1 ? '. One of them accounts for ' + (d.wallets.topShare * 100).toFixed(1) + '% of that group\'s saved ' + d.wallets.cat + ' profit' : '') + '.'));
    if (d.wallets && d.wallets.ok) out.push(el('div', 'small', 'From the saved wallet list' + (d.wallets.built ? ' of ' + String(d.wallets.built).slice(0, 10) : '') + ': a share of saved profit, which is not a share of recent buying and not a share of what is held now. Selected past records. They are not a forecast.'));
    out.push(el('div', 'small', 'Wallet activity for this game is on the market page, from Polymarket. The server scans tracked wallets every five minutes and an open page asks every minute, so an answer can be up to five minutes old even when it has just arrived. A buy is not the same as more exposure: sells, the other outcome, other accounts and other venues may offset it, and where a wallet\'s holdings could not all be read the app says "incomplete", not a direction.'));
    return out;
  }

  // ----- history
  function loadHistory() {
    if (!V || V.histState === 'loading' || V.histState === 'done') return; var me = V;
    if (V.league !== 'nfl') { V.histState = 'done'; V.box.hist.replaceChildren(el('div', 'small', 'A results archive is only wired up for the NFL. For this league, the last five games and rest days are on the market page.')); return; }
    V.histState = 'loading'; V.box.hist.replaceChildren(el('div', 'small', 'Loading earlier results…'));
    V.env.get('/api/sports?league=nfl&view=history&game=' + V.id).then(function (h) { if (V !== me) return; V.hist = h; V.histState = 'done'; histBox(); }).catch(function () { if (V !== me) return; V.histState = 'idle'; V.box.hist.replaceChildren(el('div', 'small err', 'Could not load the results archive. Close and open this section to try again.')); });
  }
  function gameLine(g) { return g.day + ' · ' + g.away + ' ' + g.as + ' at ' + g.home + ' ' + g.hs + (g.ot ? ' (OT)' : '') + (g.post ? ' · ' + ({ SB: 'Super Bowl', CON: 'conference final', DIV: 'divisional round', WC: 'wild card' }[g.type] || 'playoffs') : '') + (g.neutral ? ' · neutral site' : ''); }
  function histBox() {
    var h = V.hist; var box = V.box.hist; var out = [];
    if (!h || !h.ok) { box.replaceChildren(el('div', 'small', !h ? 'No answer.' : h.why === 'not-in-archive' ? 'This game is not in the results archive' + (h.coverage ? ' (' + h.coverage.first + ' to ' + h.coverage.last + ')' : '') + ', so its history cannot be cut off at kick-off. Nothing is shown.' : h.why === 'source' ? 'The results archive did not load.' : 'No history for this game.')); return; }
    var A = h.game.away; var B = h.game.home; var S = h.series;
    out.push(flag('Results from ' + h.coverage.first + ' on (' + h.source + '). Nothing here is an all-time record. ' + h.cut));
    var views = [['all', 'All meetings'], ['regular', 'Regular season'], ['atHome', 'At ' + B], ['neutral', 'Neutral site'], ['last5', 'Last 5']];
    var seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Which meetings'); views.forEach(function (v) { var b = el('button', '', v[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(V.histView === v[0])); b.addEventListener('click', function () { V.histView = v[0]; histBox(); }); seg.appendChild(b); });
    out.push(seg);
    var s = S[V.histView] || S.all; var label = { all: 'All meetings, playoffs included', regular: 'Regular season only', atHome: 'Played at ' + B + '\'s own ground (neutral sites left out)', neutral: 'Neutral sites only', last5: 'The last five meetings, playoffs included' }[V.histView];
    if (!s.n) out.push(el('p', 'scn-say', label + ': none since ' + h.coverage.first + '.'));
    else {
      out.push(el('p', 'scn-say', label + ': ' + A + ' ' + s.aWins + ', ' + B + ' ' + s.bWins + (s.ties ? ', ' + plural(s.ties, 'tie') : '') + ' in ' + plural(s.n, 'meeting') + ' (' + (s.years[0] === s.years[1] ? s.years[0] : s.years[0] + ' to ' + s.years[1]) + ' seasons)' + (s.post ? ', ' + plural(s.post, 'playoff game') + ' among them' : '') + '.'));
      if (s.streak && s.streak.team) out.push(el('p', 'scn-say', s.streak.team + ' have won the last ' + s.streak.n + (s.streak.open && V.histView !== 'last5' ? ', which is every meeting in this list' : '') + '. Last: ' + gameLine(s.last) + '.'));
      out.push(el('div', 'small', plural(s.n, 'game') + ' is a small sample, and a run against one opponent and a run of form are different samples. Neither picks a winner.'));
    }
    if (V.histView === 'all' || V.histView === 'last5') { var ol = el('ol', 'meets'); (V.histView === 'last5' ? S.games.slice(0, 5) : S.games).forEach(function (g) { ol.appendChild(el('li', '', gameLine(g))); }); out.push(ol); }
    out.push(el('h3', '', 'Form before this game'));
    var rec = function (f) { return f.n ? f.w + '–' + f.l + (f.t ? '–' + f.t : '') : 'none'; };
    var st = function (x) { return x && x.streak ? (x.streak.res === 'W' ? 'won ' : x.streak.res === 'L' ? 'lost ' : 'tied ') + x.streak.n + (x.streak.capped ? ' or more' : '') + ' in a row' : '–'; };
    out.push(table(['', A, B], [[h.game.season + ' season', rec(h.a.season) + ' (' + plural(h.a.season.n, 'game') + ')', rec(h.b.season) + ' (' + plural(h.b.season.n, 'game') + ')'], ['Coming in', st(h.a), st(h.b)], ['Last 5', rec(h.a.last5), rec(h.b.last5)], [A + ' on the road, ' + B + ' at home', rec(h.a.road), rec(h.b.home)], ['Days since the last game', has(h.a.rest) ? String(h.a.rest) : '–', has(h.b.rest) ? String(h.b.rest) : '–']], 'form'));
    out.push(el('div', 'small', 'Every figure is as it stood before ' + h.game.day + ': this game is in none of them, whatever its result.' + (h.game.neutral ? ' This game is at a neutral site.' : '')));
    box.replaceChildren.apply(box, out);
  }

  window.CourtDesk = { visit: visit, looked: looked, lookedDone: lookedDone, sinceFor: sinceFor, cardChange: cardChange, confirmedChange: confirmedChange, banner: banner, observe: observe, observed: observed, trend: trend, situation: situation, tennisFlags: tennisFlags,
    open: open, close: close, hint: hint, keyOfRow: keyOfRow, changeText: changeText, state: function () { return V; } };
})();
