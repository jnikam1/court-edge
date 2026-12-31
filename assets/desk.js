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
  var cents = function (x) { if (!has(x)) return '–'; var v = Math.round(x * 1000) / 10; return (v === Math.round(v) ? Math.round(v) : v.toFixed(1)) + '¢'; }; /* to the tenth of a cent when the price is not a whole one, as on the rest of the app */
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
  // Every write of the record goes through here: what another tab has looked at since this tab's copy was made is
  // taken in first, so the copy written is never older than the one it replaces (G.seenMerge).
  function saveSeen() { if (!seen) return; G.seenMerge(seen, store.get(SEEN_KEY), nowS()); store.set(SEEN_KEY, seen); }
  function visit() { seen = G.seenOpen(store.get(SEEN_KEY), nowS()); store.set(SEEN_KEY, seen); return seen; }
  // What one game on the board looks like, for the record of what was looked at.
  function boardSnap(m, sport) {
    var selected = store.get('ce-gd-side');
    var k = 'a';
    if (selected && selected.game === keyOfRow(m, sport)) {
      k = ['a', 'b'].find(function (side) {
        return m[side] && (selected.ticker ? m[side].ticker === selected.ticker : m[side].id === selected.team);
      });
    }
    var q = k && m[k];
    var mid = q && has(q.bid) && has(q.ask) ? (q.bid + q.ask) / 2 : k === 'a' && has(m.midA) ? m.midA : null;
    var out = []; ['a', 'b'].forEach(function (k) { ((m.inj && m.inj[k]) || []).forEach(function (i) { if (i && i.name) out.push({ id: k + '|' + i.name, name: i.name, tag: i.tag }); }); });
    var team2 = sport === 'nba' || sport === 'nfl';
    return G.snapshot({ state: m.state, halt: m.halt || null, period: m.period, px: mid, priceSide: k, mk: q && q.ticker ? G.marketKey({ venue: 'kalshi', ticker: q.ticker }) : null,
      a: { id: m.a && (m.a.id || m.a.code || m.a.name), score: team2 && m.state !== 'upcoming' ? m.a.score : null }, b: { id: m.b && (m.b.id || m.b.code || m.b.name), score: team2 && m.state !== 'upcoming' ? m.b.score : null }, out: team2 ? out : null }, nowS());
  }
  var OFFW = { postponed: 'postponed', canceled: 'cancelled', suspended: 'suspended', delayed: 'delayed', forfeit: 'a forfeit' };
  var keyOfRow = function (m, sport) { return m.key || (sport + ':k:' + m.event); };
  // Called when a game's card was really on the screen: its state becomes what "since you looked" is measured from next time.
  function looked(m, sport) { if (!seen) visit(); if (typeof document !== 'undefined' && document.hidden) return; G.seenMark(seen, keyOfRow(m, sport), boardSnap(m, sport), nowS(), true); }
  function lookedDone() { saveSeen(); }
  function sinceFor(m, sport) { if (!seen) visit(); return G.since(seen, keyOfRow(m, sport), boardSnap(m, sport), nowS()); }
  // One change in words. Names are the two sides of the row.
  function changeText(c, m) {
    var A = short(m.a); var B = short(m.b); var nm = function (k) { return k === 'a' ? A : k === 'b' ? B : null; };
    if (c.kind === 'correction') return 'Score corrected: ' + A + ' ' + c.was[0] + ', ' + B + ' ' + c.was[1] + ' became ' + c.now[0] + ' and ' + c.now[1] + '.';
    if (c.kind === 'lead') return c.now === 't' ? 'Now level.' : nm(c.now) + ' took the lead.';
    if (c.kind === 'score') { var bits = []; if (c.add[0]) bits.push(A + ' +' + c.add[0]); if (c.add[1]) bits.push(B + ' +' + c.add[1]); return bits.join(', ') + '.'; }
    if (c.kind === 'halt' && (c.now === 'unsure' || (!c.now && c.was === 'unsure'))) return c.now ? 'The scoreboard no longer says where this game stands.' : 'The scoreboard says where this game stands again.';
    if (c.kind === 'halt') return c.now ? 'Now ' + (OFFW[c.now] || c.now) + '.' : 'No longer ' + (OFFW[c.was] || c.was) + '.';
    if (c.kind === 'started') return 'Started.';
    if (c.kind === 'state') return c.now === 'live' ? 'Now in play.' : c.now === 'final' || c.now === 'closing' ? 'Finished.' : 'Status changed.';
    if (c.kind === 'status') return c.name + ': ' + (c.was ? String(c.was).toLowerCase() + ' to ' : 'now ') + String(c.now).toLowerCase() + '.';
    if (c.kind === 'price') return nm(c.side || 'a') + ' price ' + (c.by > 0 ? 'up ' : 'down ') + Math.abs(c.by).toFixed(Math.abs(c.by) % 1 ? 1 : 0) + '¢ (Kalshi, mid).';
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
    var s0 = sinceFor(m, sport); if (s0 && s0.changes.some(function (c) { return c.kind === 'halt'; })) return true; // stopped, called off or started again: that is the change, in play or not
    if (m.state !== 'live' || m.halt) return false; var s = s0;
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
    x.addEventListener('click', function () { seen.hide = seen.at; var keep = {}; Object.keys(seen.seen).forEach(function (k) { keep[k] = seen.seen[k]; }); seen.base = keep; saveSeen(); if (onDismiss) onDismiss(); });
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
  function observe(key, q, secondary) {
    if (!key || !q || !has(q.t) || !G.okQuote({ t: q.t, bid: q.bid, ask: q.ask })) return;
    var all = store.get(OBS_KEY);
    if (!all || typeof all !== 'object' || Array.isArray(all)) all = {};
    // One slot per game. The primary record keeps the v1 board shape, the
    // second contract is nested. Match by market identity even after a reorder.
    var root = all[key] || {}, mk = q.mk || null;
    var pair = [root, root.other].filter(function (r) { return r && Array.isArray(r.p); });
    var old = pair.find(function (r) { return r.mk === mk; });
    var alt = pair.find(function (r) { return r.mk !== mk && q.t - r.at < OBS_KEEP; });
    var g = { mk: mk, at: old && old.at, p: old ? old.p : [] };
    var last = g.p[g.p.length - 1];
    if (last && q.t - last[0] < 55) {
      if (secondary || root.mk === mk || q.t < last[0]) return;
    } else {
      g.p.push([q.t, has(q.bid) ? q.bid : null, has(q.ask) ? q.ask : null]);
      g.p = g.p.slice(-OBS_PTS); g.at = q.t;
    }
    var otherQuote = alt && { mk: alt.mk, at: alt.at, p: alt.p };
    if (secondary && otherQuote) { otherQuote.other = g; all[key] = otherQuote; }
    else { if (otherQuote) g.other = otherQuote; all[key] = g; }
    var time = function (r) { return Math.max(r.at || 0, r.other && r.other.at || 0); };
    var keys = Object.keys(all).filter(function (k) {
      return all[k] && has(all[k].at) && q.t - time(all[k]) < OBS_KEEP;
    }).sort(function (x, y) { return time(all[y]) - time(all[x]); }).slice(0, OBS_GAMES);
    var keep = {}; keys.forEach(function (k) { keep[k] = all[k]; }); store.set(OBS_KEY, keep);
  }
  function observed(key, mk) {
    var all = store.get(OBS_KEY), g = all && all[key];
    if (g && mk && g.mk !== mk) g = g.other;
    return g && (!mk || mk === g.mk) && Array.isArray(g.p) ?
      { mk: g.mk || null, pts: g.p.filter(function (p) { return Array.isArray(p) && has(p[0]); }) } : null;
  }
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
    if (m.state !== 'live' || m.halt) return null; // a situation is for a game being played: a stopped one keeps its score and nothing else
    if (sport === 'nfl' && m.sit) {
      var f = G.field(m.sit, m); var bits = [];
      if (f.poss) bits.push(short(m[f.poss]) + ' ball'); if (m.sit.text) bits.push(m.sit.text);
      if (!bits.length) return null; var e = el('span', 'sit', bits.join(' · ')); if (f.ok && f.red) { e.appendChild(document.createTextNode(' ')); e.appendChild(el('span', 'chip bad', 'Red zone')); } return e;
    }
    return null;
  }
  // Tennis: the moments the point score itself establishes. Nothing when the server or the points are unknown.
  function tennisFlags(m, feed) {
    if (m.paused || m.scoreConflict || m.over || (m.pm && m.pm.old)) return [];
    var live = m.pm && m.pm.live; var t = G.tennisTop({ bestOf: m.bestOf, sets: live && m.pm.sets ? m.pm.sets : null, server: feed ? feed.server : null, points: feed ? feed.points : null, ended: m.pm && m.pm.ended });
    var names = { 'match-point': 'Match point' + (t.matchSide && m[t.matchSide] ? ' · ' + m[t.matchSide].name : ''), 'break-point': 'Break point', tiebreak: 'Tie-break', 'set-start': 'New set' }; var out = [];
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
    // A field someone is part-way through typing in is marked, so a refresh that redraws its section keeps what they
    // typed (swap). Entering it (change) clears the mark first, so the value the page then writes back is the page's.
    if (!root.dataset.typingWired) { root.dataset.typingWired = '1'; root.addEventListener('input', function (e) { if (e && e.target && e.target.dataset) e.target.dataset.typing = '1'; }); root.addEventListener('change', function (e) { if (e && e.target && e.target.dataset) delete e.target.dataset.typing; }, true); }
    status('Loading…'); load();
    V.timers.push(setInterval(function () { if (!document.hidden && V) load(); }, 10000));
    if (V.box.histFold.open) loadHistory();
    return true;
  }
  function close() { if (!V) return; V.timers.forEach(clearInterval); if (V.ac && V.ac.abort) { try { V.ac.abort(); } catch (e) { /* already done */ } } V = null; }
  function status(text, err) { var s = document.getElementById('gStatus'); if (!s) return; s.replaceChildren(); s.appendChild(el('span', err ? 'err' : '', text)); }
  // One request at a time for the game on screen. An answer for a game that is no longer on screen, or one older than
  // what is already shown, is dropped; a request still in flight when another game is opened is aborted.
  // Compare source stamps to the server's response clock. A small, slow
  // device clock shouldn't reject the whole desk. Keep advancing that clock
  // while the same cached envelope is served, including during an outage.
  function deskTime() { return nowS() + (V && V.clockOffset || 0); }
  function updateClock(d) {
    var stamp = Date.parse(d.asOf) / 1000;
    var skew = stamp - nowS();
    if (!has(stamp) || stamp <= (V.envelope || 0)) return;
    V.envelope = stamp;
    V.clockOffset = skew > 0 && skew <= 300 ? skew : 0;
  }
  function reconcile(prev, d) {
    var rev = has(d.revision) && d.revision > (prev.revision || 0);
    if (has(prev.revision) && (!has(d.revision) || d.revision < prev.revision)) return false;
    if (rev) return true;
    var score = d.times.score, before = prev.times.score;
    var newer = has(score) && (!has(before) || score > before);
    if (has(before) && (!has(score) || score < before)) return false;
    if (prev.state === 'final' && d.state !== 'final') {
      // A newer wrapper or live market alone never reopens a final. Require
      // an advancing, dated scoreboard observation for this same game.
      var same = ['a','b'].every(function (k) { return d[k].id && d[k].id === prev[k].id && has(d[k].score); });
      if (!newer || !same || d.state !== 'live' || d.halt || d.replay || d.times.scoreSource !== 'scoreboard' ||
          !has(d.period) || d.period < prev.period || !(score <= Date.parse(d.asOf) / 1000 + 5)) return false;
    }
    if (prev.state === 'live' && d.state === 'upcoming' && !d.halt && prev.start === d.start) return false;
    // Separate cache generations must never roll back a secondary source or
    // veto a fresh score. Do not grade regulation from the previous summary.
    var sameOrder = prev.a.id === d.a.id && prev.b.id === d.b.id;
    if (has(prev.times.summary) && (!has(d.times.summary) || d.times.summary < prev.times.summary) && sameOrder) {
      d.times.summary = prev.times.summary;
      d.plays = prev.plays; d.drives = prev.drives; d.stats = prev.stats;
      d.run = null; d.reg = { ok: false, why: 'no-periods', periods: 4 };
      d.summaryBehind = true;
    }
    if (has(V.quoteFloor) && has(d.times.quote) && d.times.quote < V.quoteFloor && d.market.listed) {
      // Preserve the new listing and any ticker change, but never quote an
      // older book as executable, including when the current game has ended.
      // Keep the previous observation as a labelled reference for the same
      // team and contract only. It must not enable execution or pricing.
      if (sameOrder && prev.market.event === d.market.event && d.market.event &&
          ['a','b'].every(function(k) { return contract(d,k) && contract(d,k) === contract(prev,k); })) {
        d.market.previousQuote = prev.market.previousQuote ||
          (prev.times.quote === V.quoteFloor ? { a: prev.market.a, b: prev.market.b, at: prev.times.quote } : null);
      }
      d.market.regressed = true;
      d.times.quote = null; d.market.at = null;
      ['a', 'b'].forEach(function (k) {
        if (d.market[k]) d.market[k] = Object.assign({}, d.market[k], { bid: null, ask: null, bidSize: null, askSize: null });
      });
    }
    return true;
  }
  function load() {
    if (!V) return; var me = V; var seq = ++V.seq; var side = V.sel === 'b' ? '&side=b' : '';
    if (V.ac && V.ac.abort) { try { V.ac.abort(); } catch (e) { /* done */ } }
    V.ac = typeof AbortController === 'function' ? new AbortController() : null;
    V.env.get('/api/sports?league=' + V.league + '&game=' + V.id + side, V.ac ? { signal: V.ac.signal } : undefined).then(function (d) {
      if (V !== me || seq !== V.seq) return;
      if (V.d && d && d.asOf && V.d.asOf && Date.parse(d.asOf) < Date.parse(V.d.asOf)) { redraw(); return; } // a cache handed back an older answer
      // An answer that is not a game's: a server from before the desk ignores "game" and sends the list. That is said, not left at "Loading".
      if (!d || d.kind !== 'desk') { status('This game could not be loaded: the server did not send a game. Reload in a minute, or go back to the list.' + (V.d ? ' Showing what was last loaded, from ' + clockS(Date.parse(V.d.asOf) / 1000) + '.' : ''), true); return; }
      if (d.key !== V.league + ':' + V.id || String(d.espnId) !== V.id || d.league !== V.league) {
        redraw(); status('The response belongs to another game. Waiting for a matching update.', true); return;
      }
      if (V.d) {
        var prev = V.d;
        if (!reconcile(prev, d)) {
          redraw(); status('An older update was ignored. Showing the last confirmed game state.', true); return;
        }
        retainPeople(prev, d);
      }
      updateClock(d);
      // A missing book between two polls must not erase the last valid observation time.
      if (has(d.times.quote) && d.times.quote <= deskTime() + 5) V.quoteFloor = Math.max(V.quoteFloor || 0, d.times.quote);
      render(d);
    }).catch(function (e) { if (V !== me || seq !== V.seq || (e && e.name === 'AbortError')) return; redraw(); status((e && e.message ? e.message : 'Could not load this game.') + (V.d ? ' Showing what was last loaded, from ' + clockS(Date.parse(V.d.asOf) / 1000) + '.' : ''), true); });
  }
  // A part of the page is rebuilt only when what it shows has changed, so focus, scroll and anything typed stay put.
  // Replacing a section's contents removes whatever in it had the keyboard's focus, and the focus falls back to the
  // top of the page: someone tabbing through the desk lost their place on every score change, and on their own tap of
  // a filter. swap() puts the new contents in and gives the focus to the same control in them: the one with the same
  // kind and name, or failing that the one in the same position. Text being typed into a field is carried over.
  var FOCUSABLE = 'button, input, a[href], summary, select, textarea';
  var nameOf = function (e) { return (e.getAttribute && e.getAttribute('aria-label')) || (e.tagName === 'INPUT' ? '' : (e.textContent || '').trim().slice(0, 60)); };
  function swap(box, kids) {
    var keep = null;
    try { var a = document.activeElement; if (a && a !== document.body && typeof box.contains === 'function' && box.contains(a) && typeof box.querySelectorAll === 'function') { var list = Array.prototype.slice.call(box.querySelectorAll(FOCUSABLE)); keep = { i: list.indexOf(a), tag: a.tagName, name: nameOf(a), value: a.tagName === 'INPUT' && a.dataset && a.dataset.typing === '1' ? a.value : null, s: a.tagName === 'INPUT' ? a.selectionStart : null, e: a.tagName === 'INPUT' ? a.selectionEnd : null }; } } catch (e) { keep = null; }
    box.replaceChildren.apply(box, (Array.isArray(kids) ? kids : [kids]).filter(Boolean));
    if (!keep) return;
    try {
      var now = Array.prototype.slice.call(box.querySelectorAll(FOCUSABLE)); var t = now.filter(function (e) { return e.tagName === keep.tag && nameOf(e) === keep.name; })[0] || (keep.i >= 0 && now.length ? now[Math.min(keep.i, now.length - 1)] : null); if (!t) return;
      if (keep.value !== null && t.tagName === 'INPUT' && t.getAttribute('aria-label') === keep.name && t.value !== keep.value) { t.value = keep.value; t.dataset.typing = '1'; } // what was being typed (and not yet entered) is not thrown away by a refresh
      t.focus({ preventScroll: true }); if (keep.s !== null && t.tagName === 'INPUT' && typeof t.setSelectionRange === 'function') t.setSelectionRange(keep.s, keep.e);
    } catch (e) { /* focus is a convenience: never an error */ }
  }
  function part(name, sig, build) { var s = JSON.stringify(sig); if (V.sigs[name] === s) return; V.sigs[name] = s; swap(V.box[name], build()); }
  function render(d) {
    if (!V || !d || d.kind !== 'desk') return; var first = !V.d; V.d = d; if (first) { var rt = document.getElementById('gDesk'); if (rt) rt.classList.remove('gd-wait'); }
    syncSide(d);
    var signature = inputKey(d);
    // A lost listing is not a new game. Remember the last real event
    // across a feed outage so a replacement still clears the scenario.
    var relisted = d.event && V.scenarioEvent && d.event !== V.scenarioEvent;
    if (d.event) V.scenarioEvent = d.event;
    var scenarioKey = JSON.stringify([d.key, d.a.id, d.b.id, d.start, d.revision, d.period]);
    var oldScore = d.state === 'live' && (!has(d.times.score) || deskTime() - d.times.score > 90 || d.times.score > deskTime() + 5);
    V.noScenario = d.state !== 'live' || !!d.halt || !!d.replay || oldScore;
    if (V.scn && (relisted || V.noScenario || G.scenarioStale(V.scn, real(d)) || scenarioKey !== V.scenarioInputs)) {
      V.scn = null;
      V.scnStale = V.was.a !== d.a.score || V.was.b !== d.b.score ? 'score' : 'state';
    }
    V.scenarioInputs = scenarioKey;
    // The board trend uses the away contract. Keep each observed history separate.
    if (d.market && d.market.listed && d.market.at && !d.halt && !d.replay && d.market.state === 'open' && d.market.at <= deskTime() + 5) {
      ['a', 'b'].forEach(function (k) {
        var tk = contract(d, k); if (!tk) return;
        var quote = { t: d.market.at, bid: d.market[k].bid, ask: d.market[k].ask, mk: G.marketKey({ venue: 'kalshi', ticker: tk }) };
        observe(d.key, quote, k === 'b');
      });
    }
    var live = d.state === 'live'; var at = Date.parse(d.asOf) / 1000;
    // How old the score and the quote are NOW (they keep ageing between answers, and when answers stop coming).
    var ageS = has(d.times.score) ? deskTime() - d.times.score : null; var ageQ = has(d.times.quote) ? deskTime() - d.times.quote : null; var oldS = oldScore; var oldQ = ageQ === null || ageQ < -5 || ageQ > 45;
    status('Updated ' + clockS(at) + (live ? ' · refreshes every 10 seconds' : d.replay ? ' · finished game, nothing here is live' : ''));
    part('score', [d.a, d.b, d.period, d.clock, d.halt, d.state, d.status, d.text, d.a.score, d.b.score, d.a.timeouts, d.b.timeouts, d.sit && d.sit.poss, d.times, d.replay, oldS && Math.floor((ageS || 0) / 60)], function () { return scoreBox(d, oldS, ageS); });
    part('field', [d.league, live, d.sit], function () { return fieldBox(d); });
    part('change', [signature, d.halt, d.state, d.a.score, d.b.score, lastKey(d), d.start], function () { return changeBox(d); });
    part('q', [qSig(d), V.moreQ], function () { return qBox(d); });
    part('tl', [d.plays, d.path, d.a.id, d.b.id, V.choice, V.replaced, d.times.quote, d.halt, d.replay, V.mode, V.pick, d.state, V.sel], function () { return tlBox(d); });
    part('match', [d.summaryBehind, d.ranks, d.stats, d.people, d.drives, d.run, V.peopleAll], function () { return matchBox(d); });
    part('scn', [V.noScenario, d.a.id, d.b.id, d.halt, d.a.score, d.b.score, d.book, V.scn, V.line, V.lineSide, V.scnStale, d.state, d.status, d.period, d.reg, V.strike, V.exWhat, V.total], function () { return scnBox(d); });
    var scn = V.env.wallets ? V.env.wallets() : null; var scAge = scn && scn.asOf ? nowS() - Date.parse(scn.asOf) / 1000 : null; // the wallet scan arrives on its own timer: the section is redrawn when it does, and when it goes stale
    part('mkt', [V.noScenario, d.a.id, d.b.id, V.replaced, d.state, d.replay, d.halt, d.market, d.model, V.sel, V.qty, d.times.quote, oldQ, d.wallets, scn ? [scn.asOf, scn.off, (scn.alerts || []).length, scn.failed, scn.partial, scn.unread, has(scAge) && scAge > G.WALLET_STALE ? Math.floor(scAge / 60) : 0] : null], function () { return mktBox(d); });
    // Looking at a game here is looking at it: what is on screen now is what "since you looked" is measured from next time.
    if (!document.hidden && d.state !== 'upcoming') { if (!seen) visit(); G.seenMark(seen, d.key, deskSnap(d), nowS(), true); saveSeen(); }
    if (first && V.env.onOpen) V.env.onOpen(d);
    V.was = { a: d.a.score, b: d.b.score };
  }
  var deskSnap = function (d) { var q = d.market && d.market.listed && !V.replaced ? d.market[V.sel] : null; return G.snapshot({ state: d.state, halt: d.halt || null, period: d.period, a: d.a, b: d.b, priceSide: V.sel, px: q && has(q.bid) && has(q.ask) ? (q.bid + q.ask) / 2 : null, mk: q && q.ticker ? G.marketKey({ venue: 'kalshi', ticker: q.ticker }) : null }, nowS()); };
  var real = function (d) { return { a: d.a.score, b: d.b.score, period: d.period, key: d.key }; };
  var redraw = function () { if (V && V.d) render(V.d); };
  function contract(d, k) { return d.market && d.market.listed && d.market[k] && d.market[k].ticker || null; }
  function choiceFor(d, k) { return { game: d.key, team: d[k].id, ticker: contract(d, k) }; }
  function syncSide(d) {
    var prior = V.sel, saved = V.choice || store.get('ce-gd-side');
    if (!saved || saved.game !== d.key) saved = choiceFor(d, 'a');
    var k = G.resolveSide({ game: saved.game, team: saved.team }, d).side;
    var tk = k && contract(d, k);
    V.replaced = !k || !!(tk && saved.ticker && tk !== saved.ticker);
    V.sel = k || 'a';
    V.choice = saved;
    if (!V.replaced && tk && !saved.ticker) V.choice = choiceFor(d, k);
    if (V.choice.ticker && !V.replaced && (!prior || !saved.ticker)) store.set('ce-gd-side', V.choice);
    if (!V.replaced && tk && (prior || 'a') !== k) load();
  }
  function choose(k) {
    if (!V || !V.d) return;
    V.sel = k; V.choice = choiceFor(V.d, k); V.replaced = false;
    store.set('ce-gd-side', V.choice); V.sigs = {}; load(); redraw();
  }
  // Retain only previously supported designations for the same player, team and event.
  // Coverage is always the new poll's, even when a dated row is retained.
  function retainPeople(prev, d) {
    if (!prev || !prev.people || !d.people || prev.key !== d.key) return;
    ['a', 'b'].forEach(function (k) {
      if (!d[k].id) return;
      var from = G.resolveSide({ team: d[k].id }, prev).side;
      if (!from) return;
      var curr = d.people[k].slice();
      (prev.people[from] || []).forEach(function (old) {
        if (!old.id || !has(old.reported)) return;
        var i = curr.findIndex(function (x) { return x.id === old.id; });
        // A correction from one publisher is not two independent reports.
        // At a tied date allow worsening but require a newer date to clear.
        var next = i >= 0 && curr[i];
        if (next && old.source && next.source === old.source && old.reported === next.reported &&
            old.event === next.event && old.key !== next.key && !old.claims && !next.claims) {
          var severity = { questionable: 1, doubtful: 2, out: 3, inactive: 4 };
          if (has(next.observed) && (!has(old.observed) || next.observed > old.observed) &&
              next.kind >= old.kind && (severity[next.key] || 0) > (severity[old.key] || 0)) return;
          curr[i] = Object.assign({}, old, { retained: true });
          return;
        }
        // A lone surviving feed cannot resolve a conflict. Both publishers must
        // agree in a later observation, even if their publication dates are tied.
        if (next && old.claims && !next.claims && old.reported === next.reported &&
            old.event === next.event && next.kind >= old.kind && next.confirmations &&
            old.source && old.source.split(' / ').length > 1 &&
            old.source.split(' / ').every(function (source) {
              return next.confirmations.some(function (r) {
                return r.source === source && has(r.at) && r.at > (old.observed || 0);
              });
            })) return;
        var tie = i >= 0 && G.availabilityTie && G.availabilityTie(old, curr[i]);
        if (tie) { curr[i] = tie; return; }
        if (i >= 0 && (G.availTake(old, curr[i]) || (old.key === curr[i].key && old.reported === curr[i].reported))) return;
        var saved = Object.assign({}, old, { retained: true });
        if (i < 0) curr.push(saved); else curr[i] = saved;
      });
      d.people[k] = curr;
    });
  }
  function inputKey(d) {
    return JSON.stringify([d.a.id, d.b.id, d.event, d.start, d.revision, d.sit, d.plays.list, d.book]);
  }

  // ----- scoreboard
  function statusText(d) {
    var s = d.status;
    if (d.halt === 'unsure') return 'Status not given';
    if (s === 'postponed') return 'Postponed'; if (s === 'canceled') return 'Cancelled'; if (s === 'suspended') return 'Suspended'; if (s === 'delayed') return 'Delayed';
    if (d.state === 'live') return d.text || 'In play'; if (d.state === 'final') return (d.text && /ot/i.test(d.text) ? 'Final, overtime' : 'Final') + (d.market && d.market.state === 'settling' ? ' · market settling' : '');
    return d.start ? new Date(d.start * 1000).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + ', ' + clockOf(d.start) : 'Not started';
  }
  function scoreBox(d, old, age) {
    var top = el('div', 'sb-top'); var live = d.state === 'live';
    add(top, el('span', 'lg', d.label + (d.neutral ? ' · neutral site' : '')), el('span', 'st' + (live && !d.halt ? ' live' : ''), statusText(d))); /* no live mark beside "Suspended" or "Status not given": the card already left it off */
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
    var age = has(d.times.score) ? deskTime() - d.times.score : has(d.times.summary) ? deskTime() - d.times.summary : null;
    if (d.state === 'upcoming') fresh.textContent = 'Kick-off time from the scoreboard' + (d.startSrc === 'est' ? ' is an estimate' : '') + '.';
    else if (age === null) fresh.textContent = 'When this score was read is not known.';
    else fresh.textContent = 'Score read ' + clockS(d.times.score || d.times.summary) + ' from the ' + (d.times.scoreSource === 'scoreboard' ? 'scoreboard' : 'game summary') + (live && has(d.a.timeouts) ? ' · ' : '') + (live && has(d.a.timeouts) ? '' : '.');
    if (live && has(d.a.timeouts)) { fresh.appendChild(hint('TO')); }
    if (live && !has(d.a.timeouts) && d.league === 'nfl') fresh.appendChild(document.createTextNode(' Timeouts are not in the feed right now.'));
    var out = [top, rows, fresh];
    if (old) out.push(flag(age === null ? 'When this score was read is not known. It may not be the score now.' : 'This score was read ' + span(age) + ' ago and could not be refreshed. It may not be the score now.'));
    if (d.halt === 'unsure') out.push(flag('The scoreboard does not say where this game stands: it gives no status, or says in play and completed at once. The score and clock are what it listed. Nothing on this page is a live read.'));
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
    if (d.halt === 'unsure') { add(e, el('span', 'change-k', 'Status not given'), el('p', '', 'The scoreboard does not say where this game stands.')); return e; } // before "latest score": whether that play is the latest is the thing not known
    if (k && d.state === 'live') { add(e, el('span', 'change-k', (k.key === 'score' ? 'Latest score' : 'Latest turnover') + (k.period ? ' · ' + periodName(d.league, k.period) + (k.clock ? ' ' + k.clock : '') : '')), el('p', '', (k.side ? short(d[k.side]) + ': ' : '') + k.text + (k.score ? ' (' + short(d.a) + ' ' + k.score.a + ', ' + short(d.b) + ' ' + k.score.b + ')' : ''))); return e; }
    // A game that is off (postponed, cancelled, delayed) has no start time to give: the one it had no longer holds. It read "Starts Postponed."
    if (d.state === 'upcoming' && OFF[d.status]) { add(e, el('span', 'change-k', statusText(d)), el('p', '', 'This game is ' + OFF[d.status] + '.' + (d.status === 'canceled' ? '' : ' The scoreboard gives no new time' + (d.start ? '; it was listed for ' + new Date(d.start * 1000).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + ', ' + clockOf(d.start) : '') + '.'))); return e; }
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
    var k = V.sel, tk = !V.replaced && V.choice && V.choice.ticker;
    var empty = { src: null, side: k, list: [] };
    if (!tk) return empty;
    var mk = G.marketKey({ venue: 'kalshi', ticker: tk });
    if (d.path && d.path.ok && d.path.ticker === tk && d.path.side === k) {
      return { src: 'kalshi', side: k, kind: d.path.kind, list: d.path.pts.map(function (p) { return { t: p[0], bid: p[1], ask: p[2], last: p[3], mk: mk }; }) };
    }
    var o = observed(d.key, mk) || observed(d.key + '|' + tk, mk);
    if (o && o.mk === mk && o.pts.length) return { src: 'device', side: k, kind: 'Prices this device saw while the game was open, one a minute at most', list: o.pts.map(function (p) { return { t: p[0], bid: p[1], ask: p[2], last: null, mk: o.mk }; }) };
    return empty;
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
  var RANK_WHY = { source: 'The season efficiency file did not load.', cutoff: 'Withheld: the week of this game could not be confirmed, so a comparison "as it stood before kick-off" cannot be guaranteed.', team: 'One of these teams is not in the season file.', season: 'Withheld: the season file that was read is for another season than this game.', sport: null };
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
        out.push(el('div', 'small', '1st is strongest on both sides. For a defence, a lower number per play is better. ' + d.ranks.season + ' regular season, weeks 1 to ' + d.ranks.through + (d.ranks.cut ? ' (the weeks before this game)' : d.ranks.post ? ' (all of it: this is a playoff game, and no playoff game is in these figures)' : '') + ': ' + A + ' ' + plural(d.ranks.a.g, 'game') + ', ' + B + ' ' + plural(d.ranks.b.g, 'game') + '. Whole-unit results from nflverse play data, not grades of a line or a player.' + (d.ranks.gaps ? ' ' + plural(d.ranks.gaps, 'team-game') + ' had a missing cell and ' + (d.ranks.gaps === 1 ? 'is' : 'are') + ' left out, not counted as zero.' : '')));
      } else out.push(el('div', 'small', RANK_WHY[d.ranks.why] || 'Season ranks are not available.'));
      if (d.state !== 'upcoming') {
        out.push(el('h3', '', d.state === 'final' ? 'This game' : 'Tonight so far'));
        if (d.summaryBehind) out.push(flag('The summary is behind the scoreboard. Plays and team totals are from the last confirmed summary.'));
        if (d.drives && d.drives.lagging) out.push(flag('The scoreboard is ahead of the play list. Drive points and red-zone detail cover recorded drives only.'));
        if (d.drives && d.drives.playsAhead) out.push(flag('The play list leads the scoreboard. Drive points and red-zone detail are provisional and cover recorded plays only.'));
        if (d.drives && d.drives.disputed) out.push(flag('The score and play history disagree. Drive points are unconfirmed.'));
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
        var li = el('li', 'ppl-r s-' + r.key); add(li, el('span', 'ppl-n', r.name + (r.pos ? ' · ' + r.pos : '')), el('span', 'ppl-s', r.label + (r.retained ? ' (last confirmed)' : '') + (r.part && !/not specified|undisclosed|unknown/i.test(r.part) ? ' (' + String(r.part).toLowerCase() + ')' : '')), el('span', 'small', 'reported ' + span(nowS() - r.reported) + ' ago · ' + r.source));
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
  // A game that is not simply scheduled, in play or finished. What happens to a bet then is somebody else's rule.
  var OFF = { postponed: 'postponed', canceled: 'cancelled', suspended: 'suspended', delayed: 'delayed', forfeit: 'a forfeit' };
  // The total, both sides. Over and under are graded separately because they are not mirror images during a game:
  // over is in for good once the total passes the number, under can only be lost before the end.
  function totalBox(d, out, a, b, haveScore, hypoScore) {
    var bookTotal = d.book && has(d.book.total) ? d.book.total : null; var own = has(V.total); var tot = own ? V.total : bookTotal;
    out.push(el('h3', '', 'Total points, over and under'));
    var ti = el('input', 'mini'); ti.type = 'text'; ti.inputMode = 'decimal'; ti.placeholder = 'e.g. 47.5'; ti.value = tot === null ? '' : String(tot); ti.setAttribute('aria-label', 'Total points number, for example 47.5');
    var terr = el('div', 'small err');
    ti.addEventListener('change', function () { var t = String(ti.value).trim(); if (t === '') { V.total = null; redraw(); return; } var v = /^\d{1,3}(\.5|\.0)?$/.test(t) ? parseFloat(t) : NaN; if (!isFinite(v) || v > 400) { ti.setAttribute('aria-invalid', 'true'); terr.textContent = 'Use a number like 47.5 or 221.'; return; } V.total = v; redraw(); });
    var useT = el('button', 'more', 'Use the ' + (d.book ? d.book.name : 'book') + ' total'); useT.type = 'button'; useT.addEventListener('click', function () { V.total = null; redraw(); });
    var trow = el('div', 'scn-form'); add(trow, el('span', 'scn-who', 'Total'), ti, own && bookTotal !== null ? useT : null); out.push(trow, terr);
    out.push(el('div', 'small', own ? 'Your own number, a hypothetical. It is not a sportsbook total and not your ticket.' : bookTotal !== null ? d.book.name + ', ' + (d.book.kind === 'closing' ? 'the closing total from before kick-off. It is not a live total' : 'the current total on the scoreboard') + '. The feed gives no time for it.' : 'No total in the feed. Enter one to try it.'));
    if (tot === null) return;
    var fin = d.state === 'final' && !hypoScore && !OFF[d.status]; var T = haveScore ? G.totals({ line: tot, a: a, b: b, final: fin }) : G.totals({ line: tot, a: 0, b: 0 });
    if (!T.ok) return;
    var res = function (x) { return x.state === 'push' ? 'Push' : x.state === 'covers' ? 'Won by ' + x.by : 'Lost by ' + x.by; };
    var rows;
    if (!haveScore) rows = [['Over ' + tot, T.overAt + ' points or more in all'], ['Under ' + tot, T.underAt + ' points or fewer in all']];
    else if (fin) rows = [['Over ' + tot, res(T.over)], ['Under ' + tot, res(T.under)]];
    else {
      var past = T.sum >= T.overAt; var onIt = T.pushAt !== null && T.sum === T.pushAt;
      rows = [
        ['Over ' + tot, past ? 'Already over' : onIt ? 'A push as it stands' : 'Short by ' + T.over.by, past ? 'Nothing more. Points do not come off, a corrected score aside.' : onIt ? 'Any further point.' : pts(T.over.need) + ' more, to reach ' + T.overAt + '.'],
        ['Under ' + tot, past ? 'Lost: the total is past it' : onIt ? 'A push as it stands' : 'Holding by ' + T.under.by, past ? 'Nothing can bring it back.' : onIt ? 'Any further point loses it.' : (T.under.room === 0 ? 'No more points: one more ' + (T.pushAt !== null ? 'makes it a push.' : 'takes it over.') : 'No more than ' + pts(T.under.room) + ' the rest of the way.' + (T.pushAt !== null ? ' Exactly ' + (T.under.room + 1) + ' more is a push.' : ''))]];
    }
    out.push(table(!haveScore ? ['', 'Needs'] : fin ? ['', 'On the final score, ' + T.sum] : ['', (hypoScore ? 'On the what-if score, ' : 'As it stands, ') + T.sum, 'What it needs'], rows, 'ou'));
    out.push(el('div', 'small', (T.pushAt !== null ? 'A combined score of exactly ' + T.pushAt + ' is a push at a sportsbook: both sides get their stake back.' : tot + ' is not a whole number, so a sportsbook total at it cannot push.') + (haveScore && !fin && T.sum < T.overAt ? ' Under is not won until the game is over.' : '')));
  }
  // What the numbers above cover, said once and in the open. The feed sends a number and a book's name. It sends no
  // rule, so none is stated: only which score the arithmetic used, and what would be graded on a different score.
  function scopeBox(d, out, o) {
    var A = short(d.a); var B = short(d.b); var R = d.reg || { ok: false, why: 'no-periods', periods: 4 }; var inOT = has(d.period) && d.period > (R.periods || 4);
    out.push(el('h3', '', 'What these numbers cover'));
    var ul = el('ul', 'scope'); var li = function (k, t) { var e = el('li'); add(e, el('b', '', k + ' '), document.createTextNode(t)); ul.appendChild(e); };
    li('Score used.', !o.have ? 'None yet.' : o.hypo ? 'Your what-if score.' : 'The score on the scoreboard' + (d.state === 'final' ? ', final' : ' now') + (inOT || (R.ok && R.overtime) ? ', overtime included' : '') + '.');
    var whyReg = { 'no-periods': 'the feed did not list points by period', unreadable: 'a period in the feed could not be read', mismatch: 'the periods in the feed do not add up to the score', short: 'the feed listed fewer than ' + (R.periods || 4) + ' periods', 'not-over': 'regulation is not over' }[R.why] || 'it could not be worked out';
    if (R.ok) {
      var regLine = 'Regulation ended ' + A + ' ' + R.a + ', ' + B + ' ' + R.b + (R.level ? ', level' : '') + (R.overtime ? ', and the game went to overtime' : '') + '.';
      if (R.overtime && !o.hypo) {
        var bits = [];
        if (o.line !== null) { var cv = G.cover({ line: o.teamLine, score: o.side === 'a' ? R.a : R.b, opp: o.side === 'a' ? R.b : R.a }); bits.push(short(d[o.side]) + ' ' + (o.teamLine > 0 ? '+' : '') + o.teamLine + ' ' + (cv.state === 'push' ? 'is a push' : cv.state === 'covers' ? 'covers by ' + cv.by : 'is short by ' + cv.by)); }
        var tot = has(V.total) ? V.total : d.book && has(d.book.total) ? d.book.total : null;
        if (tot !== null) { var T = G.totals({ line: tot, a: R.a, b: R.b, final: true }); bits.push('over ' + tot + ' ' + (T.over.state === 'push' ? 'is a push' : T.over.state === 'covers' ? 'wins by ' + T.over.by : 'loses by ' + T.over.by) + ' and under ' + (T.under.state === 'push' ? 'is a push' : T.under.state === 'covers' ? 'wins by ' + T.under.by : 'loses by ' + T.under.by)); }
        regLine += bits.length ? ' On that score, for a bet that does not count overtime: ' + bits.join('; ') + '.' : '';
      }
      li('Regulation.', regLine);
    } else if (inOT || (d.state === 'final' && R.why !== 'not-over')) li('Regulation.', 'The score at the end of regulation is not known here (' + whyReg + '). A bet that does not count overtime is graded on that score, so it cannot be graded on this page.');
    li('Overtime.', 'The feed says nothing about whether a line counts overtime. That is on your ticket or in the contract. The arithmetic here uses the score it is given' + (R.ok && R.overtime ? ', and shows the regulation score beside it' : '') + '.');
    var level = o.have && !o.hypo && d.state === 'final' && o.a === o.b;
    li('A tie.', (level ? 'This game ended level. ' : '') + 'Against a handicap a level game is a margin of zero, which the arithmetic above already uses. What a level game pays on a bet or a contract to win is the sportsbook\'s or the exchange\'s own rule, and it is not known here.');
    li('Not completed.', 'A game that is postponed, cancelled, suspended or stopped early may be void, may stand, or may carry over. That is the sportsbook\'s or the exchange\'s rule. Nothing here assumes one.');
    out.push(ul);
  }
  // An exchange contract with a strike, read both ways. Which way a real contract reads is in its own wording, so both
  // are shown side by side rather than one being picked. This app lists winner contracts only.
  function exchangeBox(d, ex, o) {
    var what = V.exWhat === 'total' ? 'total' : 'margin'; var strike = has(V.strike) ? V.strike : what === 'total' && d.book && has(d.book.total) ? d.book.total : 3.5; var nm = short(d[o.side]);
    var seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'What the contract is about');
    [['margin', nm + ' win by'], ['total', 'Total points']].forEach(function (w) { var bt = el('button', '', w[1]); bt.type = 'button'; bt.setAttribute('aria-pressed', String(what === w[0])); bt.addEventListener('click', function () { V.exWhat = w[0]; V.strike = null; redraw(); }); seg.appendChild(bt); });
    var si = el('input', 'mini'); si.type = 'text'; si.inputMode = 'decimal'; si.value = String(strike); si.setAttribute('aria-label', 'Contract strike in points');
    si.addEventListener('change', function () { var t = String(si.value).trim(); var v = /^\d{1,3}(\.\d)?$/.test(t) ? parseFloat(t) : NaN; if (isFinite(v) && v >= 0 && v <= 400) { V.strike = v; redraw(); } else si.setAttribute('aria-invalid', 'true'); });
    var row = el('div', 'scn-form'); add(row, seg, el('span', 'scn-who', 'Strike'), si); ex.appendChild(row);
    var val = !o.have ? null : what === 'total' ? o.a + o.b : (o.side === 'a' ? o.a - o.b : o.b - o.a);
    var both = G.thresholds({ strike: strike, value: val === null ? 0 : val }); if (!both.ok) return;
    var subj = what === 'total' ? 'total' : nm + ' win by'; var unit = what === 'total' ? ' points in all' : ' or more';
    var need = function (t) { return what === 'total' ? t.least + ' or more points in all' : 'a ' + nm + ' win by ' + t.least + ' or more'; };
    var now = function (t) { return val === null ? '–' : t.yes ? 'Yes' : 'No'; };
    ex.appendChild(table(['Wording', 'Yes needs', val === null ? 'Now' : 'On ' + (what === 'total' ? val + ' points' : (val === 0 ? 'a level score' : nm + ' ' + (val > 0 ? 'up ' : 'down ') + Math.abs(val)))],
      [['"' + subj + ' more than ' + strike + '" (strict)', need(both.strict), now(both.strict)], ['"' + subj + ' ' + strike + ' or more" (inclusive)', need(both.inclusive), now(both.inclusive)]], 'ex'));
    var whole = Math.abs(strike - Math.round(strike)) < 1e-9;
    ex.appendChild(el('p', 'scn-say', whole ? 'On exactly ' + strike + ' the two wordings give different answers: the strict one is No, the inclusive one is Yes. A sportsbook would call that a push; a yes or no contract does not push.' : strike + ' is not a whole number, so the two wordings mean the same thing: ' + (what === 'total' ? both.strict.least + ' points or more.' : 'a win by ' + both.strict.least + ' or more.')));
    ex.appendChild(el('div', 'small', 'There is no push on a yes/no contract: No is paid when Yes is not. Which wording a contract uses, whether overtime counts, and what it pays if the game is level, postponed or not completed are in the contract\'s own rules, and this page does not know them. The spread and total contracts Kalshi lists for this game are on its market page, each with its own strike.'));
  }
  function scnBox(d) {
    var out = []; var A = short(d.a); var B = short(d.b);
    var bookLine = d.book && has(d.book.line) ? d.book.line : null; // the home team's handicap
    var line = V.line !== null ? V.line : bookLine; var hypo = V.line !== null; var side = V.lineSide || (line !== null && line > 0 ? 'a' : 'b');
    var src = el('div', 'small');
    if (hypo) src.textContent = 'Line: your own number, a hypothetical. It is not a sportsbook line and not your ticket.';
    else if (bookLine !== null) src.textContent = 'Line: ' + d.book.name + ', ' + (d.book.text || '') + ' · ' + (d.book.kind === 'closing' ? 'the closing line, from before kick-off. It is not a live line' : 'the current line on the scoreboard') + ' · the feed gives no time for it, and does not say what it covers. A line shown here is not your ticket.';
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
    var off = OFF[d.status] || null; var dead = d.status === 'postponed' || d.status === 'canceled' || d.status === 'forfeit'; // dead: there is no result on the field to grade against
    if (off) out.push(flag('This game is ' + off + '. Whether a bet or a contract stands, is void or carries over to another day is the sportsbook\'s or the exchange\'s own rule, and it is not known here.' + (dead ? ' Nothing is graded below.' : ' The score below is where it stopped, not a result.')));
    var sc = V.scn && V.scn.base ? V.scn : null; var a = dead ? null : sc ? sc.a : d.a.score; var b = dead ? null : sc ? sc.b : d.b.score; var haveScore = has(a) && has(b);
    if (V.scnStale && !sc) { out.push(flag(V.scnStale === 'score' ? 'The real score changed, so the what-if score was cleared.' : 'Game information changed. The what-if score was cleared.')); }
    if (!haveScore) { out.push(el('div', 'small', dead ? 'No score is used for a game that is ' + off + '.' : d.state === 'upcoming' ? 'The game has not started. What a line needs is below; try a score once it is under way.' : 'No score to work from.')); }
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
    totalBox(d, out, a, b, haveScore, !!sc);
    scopeBox(d, out, { a: a, b: b, have: haveScore, hypo: !!sc, line: line, teamLine: teamLine, side: side });
    // what could still change it: add a score
    if (haveScore && !V.noScenario) {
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
    var ex = el('details', 'sub'); ex.open = !!V.exOpen; ex.addEventListener('toggle', function () { V.exOpen = ex.open; }); ex.appendChild(el('summary', '', 'An exchange contract is a yes or no question, not a spread bet'));
    exchangeBox(d, ex, { a: a, b: b, have: haveScore, side: side });
    out.push(ex);
    return out;
  }

  // ----- wallets: four different things, kept apart
  // 1. the saved record: profit on the day the wallet list was built. History, and a share of a named group.
  // 2. recent buying and selling: dollars in the scan's window. 3. the net change in shares over that window.
  // 4. what is held now. Each has its own scope, its own denominator and its own time, and each says what it is missing.
  var money = function (x) { if (!has(x)) return 'an amount not given'; var a = Math.abs(x); return (x < 0 ? '−' : '') + '$' + (a >= 1e6 ? (Math.round(a / 1e5) / 10) + 'M' : a >= 1000 ? Math.round(a / 1000) + 'k' : Math.round(a)); };
  function walletBox(d, out) {
    out.push(el('h3', '', 'Large wallets'));
    out.push(el('div', 'small', 'Four different things, each with its own scope and its own time. None is a forecast, and one is not a stand-in for another.'));
    var cat = d.league === 'nfl' ? 'NFL' : 'NBA'; var Wl = d.wallets;
    // 1. the saved record
    var b1 = el('div', 'wsec'); b1.appendChild(el('h4', '', '1. Saved record'));
    if (Wl && Wl.ok) {
      var built = Wl.built ? String(Wl.built).slice(0, 10) : null; var bd = built ? Math.floor((Date.now() - Date.parse(built + 'T00:00:00Z')) / 86400000) : null;
      b1.appendChild(el('p', 'scn-say', Wl.passing + ' of ' + Wl.tracked + ' tracked wallets pass the static screens for ' + cat + '.' + (Wl.topShare !== null && Wl.passing > 1 ? ' One of them accounts for ' + (Wl.topShare * 100).toFixed(1) + '% of that group\'s saved ' + cat + ' profit (' + money(Wl.top) + ' of ' + money(Wl.sum) + ').' : '')));
      b1.appendChild(el('div', 'small', 'Scope: profit in ' + cat + ' markets as saved when the wallet list was built' + (built ? ', ' + built + (has(bd) && bd >= 0 ? ' (' + plural(bd, 'day') + ' ago)' : '') : ', on a day the list does not give') + '. Out of: the ' + plural(Wl.passing, 'wallet') + ' that pass, not all ' + Wl.tracked + ' and not every bettor. A share of saved profit, which is not a share of recent buying and not a share of what is held now.'));
    } else b1.appendChild(el('div', 'small', 'The saved wallet list could not be read.'));
    out.push(b1);
    // 2 to 4: from the scan
    var scan = V.env.wallets ? V.env.wallets() : null; var v = G.walletView({ scan: scan, event: d.event, cat: cat, now: nowS() });
    var b2 = el('div', 'wsec'); b2.appendChild(el('h4', '', '2. Recent buying and selling')); var b3 = el('div', 'wsec'); b3.appendChild(el('h4', '', '3. Net change in shares')); var b4 = el('div', 'wsec'); b4.appendChild(el('h4', '', '4. What they hold now'));
    if (!v.ok) { var nl = v.why === 'off' ? 'The wallet scan is switched off on this server.' : 'The wallet scan has not loaded on this device yet. Nothing is known here about buying, selling or holdings: that is not the same as none.'; [b2, b3, b4].forEach(function (b) { b.appendChild(el('div', 'small', nl)); }); out.push(b2, b3, b4); out.push(el('div', 'small', 'The scan runs on the server every five minutes and an open page asks every minute. It reads Polymarket, not Kalshi.')); return; }
    var C = v.coverage; var hrs = has(v.window) ? (v.window % 60 === 0 ? plural(v.window / 60, 'hour') : plural(v.window, 'minute')) : 'window';
    var gaps = []; if (C.failed) gaps.push(plural(C.failed, 'wallet') + ' could not be read at all'); if (C.partial) gaps.push(plural(C.partial, 'wallet') + ' traded too much to be read in full, so nothing is said about ' + (C.partial === 1 ? 'it' : 'them')); if (C.unread) gaps.push(plural(C.unread, 'market') + ' left out because what a wallet holds there could not be read whole');
    if (C.incompleteBooks) gaps.push('incomplete holdings for ' + plural(C.incompleteBooks, 'wallet'));
    var cover = (has(C.whole) && has(C.wallets) ? C.whole + ' of ' + C.wallets + ' tracked wallets were read whole' : has(C.wallets) ? plural(C.wallets, 'tracked wallet') : 'Tracked wallets') + (gaps.length ? '; ' + gaps.join('; ') : has(C.whole) ? '' : ', all read whole') + '.';
    var fresh = v.at !== null ? 'Scan read ' + clockS(v.at) + (has(v.age) ? ' (' + span(v.age) + ' ago)' : '') + '.' : 'The scan gave no time, so its age is not known.';
    if (v.stale) out.push(flag(v.at === null ? 'The wallet scan has no time on it. Treat everything below as old.' : 'The wallet scan is ' + span(v.age) + ' old. It runs every five minutes, so at least one has been missed: what is below may have changed.'));
    if (!v.listed) { [b2, b3, b4].forEach(function (b) { b.appendChild(el('div', 'small', 'This game is not listed on Kalshi, so no wallet activity can be tied to it here.')); }); out.push(b2, b3, b4); out.push(el('div', 'small', fresh + ' ' + cover)); return; }
    var none = !v.rows.length; var cant = !C.complete ? ' That is not the same as none: ' + gaps.join('; ') + '.' : '';
    // 2. flow
    if (none) b2.appendChild(el('p', 'scn-say', 'No tracked wallet is listed for this game in the last ' + hrs + '.' + cant));
    else v.rows.forEach(function (r) { var f = r.flow; b2.appendChild(el('p', 'scn-say', r.who + (f.dir === 'sold' ? (f.kind === 'switch' ? ' switched out of ' : f.kind === 'exit' ? ' sold out of ' : ' sold ') + (f.kind === 'exit' ? '' : money(f.usd) + ' of ') + (f.outcome || 'one side') + (f.kind === 'exit' ? ' (' + money(f.usd) + ')' : '') + (has(f.price) ? ' at ' + pe(f.price) : '') + (f.to ? ', and bought ' + f.to : '') : ' bought ' + money(f.usd) + ' of ' + (f.outcome || 'one side') + (has(f.price) ? ' at an average of ' + pe(f.price) : ', price not given') + (f.lighter ? '. That was on its smaller side: a trim of its position, not an addition to it' : '')) + '.' + (r.maker ? ' Flagged as ' + (r.maker === 'losing' ? 'a wallet that loses over its life' : r.maker === 'thin' ? 'a thin-margin wallet' : 'a likely market maker') + ': its fills say little about who wins.' : '') + (has(r.at) ? ' Last fill ' + clockS(r.at) + '.' : ''))); });
    b2.appendChild(el('div', 'small', 'Scope: fills in the last ' + hrs + ', net of the other direction on the same outcome' + (has(v.floor.add) ? ', and only a net add of ' + money(v.floor.add) + ' or more' + (has(v.floor.stake) ? ' on a holding of ' + money(v.floor.stake) + ' or more' : '') : '') + '. Out of: ' + cover + ' Dollars spent, not shares, and not what is held.'));
    // 3. change in shares
    if (none) b3.appendChild(el('p', 'scn-say', 'Nothing listed, for the same reason.' + cant));
    else v.rows.forEach(function (r) { var c = r.change; b3.appendChild(el('p', 'scn-say', r.who + ': ' + (c ? (c.shares > 0 ? '+' : c.shares < 0 ? '−' : '') + Math.abs(c.shares).toLocaleString() + ' shares of ' + (c.outcome || 'one side') + (c.shares === 0 ? ' (bought and sold the same amount)' : '') : 'the change in shares was not given') + '.')); });
    b3.appendChild(el('div', 'small', 'Scope: shares bought minus shares sold in the same ' + hrs + ', per outcome. This is the direction. Dollars can point the other way: buying 100,000 at 80¢ and selling 120,000 at 50¢ is money out and fewer shares.'));
    // 4. exposure
    if (none) b4.appendChild(el('p', 'scn-say', 'No holding is shown: holdings are only read for a wallet listed above.' + cant));
    else v.rows.forEach(function (r) { if (r.repeatedExposure) return; var x = r.exposure; var t;
      if (!x.read) t = r.who + ': not read. ' + (x.why === 'legs' ? 'A leg of its position could not be placed, so no direction is given.' : 'What it holds here could not be read whole, so nothing is said about what is left.');
      else if (x.afterSale) t = r.who + ' after that sale: ' + (x.dust ? 'under 1 share of ' + (x.outcome || 'that side') : x.shares >= 1 ? x.shares.toLocaleString() + ' shares of ' + (x.outcome || 'that side') + (has(x.cost) ? ' (' + money(x.cost) + ' at cost)' : ' (what they cost was not given)') : 'nothing left of ' + (x.outcome || 'that side')) + '.';
      else t = r.who + ' is paid ' + money(x['for']) + ' if ' + (x.outcome || 'this side') + ' win and ' + money(x.against) + ' if ' + (x.other || 'the other side') + ' win' + (x.lean === 'against' ? '. Its position is against ' + (x.outcome || 'this side') + ': the buy above was a hedge' : x.lean === 'hedged' ? '. Both sides are held: the two legs are shown, not netted into a direction' : '') + '.' + (x.whole ? '' : ' Known so far: its other holdings could not all be read, so this is not its whole position.');
      b4.appendChild(el('p', 'scn-say', t)); });
    b4.appendChild(el('div', 'small', 'Scope: this game\'s winner market on Polymarket and any title market it decides, both outcomes, as read in the scan. Not other accounts, not other venues, not Kalshi. Where a leg or a page of holdings is missing the app says so, and gives no direction.'));
    out.push(b2, b3, b4);
    out.push(el('div', 'small', fresh + ' The scan runs every five minutes and an open page asks every minute, so it can be up to five minutes old when it arrives.' + (v.unmatched ? ' ' + plural(v.unmatched, 'other ' + cat + ' wallet alert') + ' could not be matched to a game on this board: ' + (v.unmatched === 1 ? 'it is' : 'they are') + ' on the Alerts tab and in none of the above.' : '')));
  }

  // ----- market
  var WHY = { 'future': 'The quote time is ahead of this device. Wait for a confirmed update.', 'no-bid': 'Nobody is bidding, so there is no price to sell at.', 'no-ask': 'Nothing is offered, so there is no price to buy at.', stale: 'The quote is too old to act on.', crossed: 'The bid is at or above the ask, which is not a real quote.', 'zero-size': 'Nothing is shown at that price.', undated: 'The quote has no time on it.', closed: 'The market is closed.', 'wrong-side': 'That quote is for the other team.' };
  function mktBox(d) {
    var out = []; var M = d.market;
    if (!M.listed) {
      out.push(flag('Not listed on Kalshi' + (d.state === 'final' ? ' any more' : '') + '. There is no price to show, and none is borrowed from another market.'));
    } else {
      var k = V.sel || 'a'; var q = M[k]; var seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Which team\'s market');
      ['a', 'b'].forEach(function (x) { var b = el('button', '', team(d[x]) + ' to win'); b.type = 'button'; b.setAttribute('aria-pressed', String(!V.replaced && k === x)); b.addEventListener('click', function () { choose(x); }); seg.appendChild(b); });
      out.push(seg);
      var closed = M.state !== 'open' || d.halt || d.replay || !['upcoming', 'live'].includes(d.state);
      if (V.replaced || !q || !q.ticker) out.push(flag('The selected team or contract changed. Choose a market again to see its prices.'));
      else if (closed) out.push(flag('Read only. Live pricing is unavailable for this game.'));
      else if (M.regressed) {
        var prior = M.previousQuote && M.previousQuote[k];
        out.push(flag('An older quote was ignored. Waiting for a fresh book.'));
        if (prior) out.push(el('p', 'scn-say', 'Last observed at ' + clockS(M.previousQuote.at) + '. ' +
          (has(prior.bid) ? 'Bid ' + pe(prior.bid) : 'No bid') + ', ' + (has(prior.ask) ? 'ask ' + pe(prior.ask) : 'no ask') + '. Reference only.'));
      }
      else {
        var age = has(d.times.quote) ? deskTime() - d.times.quote : null; var base = { bid: q.bid, ask: q.ask, bidSize: q.bidSize, askSize: q.askSize, at: d.times.quote, now: deskTime(), maxAge: 45, closed: false };
        var sell = G.fillable(Object.assign({ side: 'sell', qty: V.qty }, base)); var buy = G.fillable(Object.assign({ side: 'buy', qty: V.qty }, base));
        var bh = el('span'); bh.appendChild(hint('Bid', 'Sell at (bid)')); var ah = el('span'); ah.appendChild(hint('Ask', 'Buy at (ask)'));
        out.push(table(null, [[bh, has(q.bid) ? pe(q.bid) + (has(q.bidSize) ? ' for ' + Math.floor(q.bidSize).toLocaleString() : ', size not known') : 'no bid'], [ah, has(q.ask) ? pe(q.ask) + (has(q.askSize) ? ', ' + Math.floor(q.askSize).toLocaleString() + ' offered' : ', size not known') : 'no ask'], ['Gap between them', has(q.bid) && has(q.ask) && q.ask > q.bid ? pe(q.ask - q.bid) : '–'], ['Quote read', age === null ? 'time not known' : clockS(d.times.quote) + ' (' + span(age) + ' ago)']], 'quote'));
        var qi = el('input', 'mini'); qi.type = 'text'; qi.inputMode = 'numeric'; qi.value = String(V.qty); qi.setAttribute('aria-label', 'Number of contracts'); qi.addEventListener('change', function () { var v = Math.floor(Number(qi.value)); if (isFinite(v) && v >= 1 && v <= 1000000) { V.qty = v; redraw(); } else qi.setAttribute('aria-invalid', 'true'); });
        var qrow = el('div', 'seg'); add(qrow, el('span', 'scn-who', 'For'), qi, el('span', 'scn-who', 'contracts')); out.push(qrow);
        var fill = function (r, verb) { if (!r.ok) return verb + ': ' + (WHY[r.why] || 'not possible right now.'); if (r.depth === 'unknown') return verb + ' at ' + pe(r.price) + ', but how many are there at that price is not known.'; return r.partial ? verb + ' ' + r.qty.toLocaleString() + ' of ' + r.want.toLocaleString() + ' at ' + pe(r.price) + '. The other ' + (r.want - r.qty).toLocaleString() + ' are not visible at this price: what they would fill at is unknown.' : verb + ' all ' + r.qty.toLocaleString() + ' at ' + pe(r.price) + ', on what is showing.'; };
        out.push(el('p', 'scn-say', fill(sell, 'Sell now') + ' ' + fill(buy, 'Buy now')));
        var Core = core(); if (!has(M.feeMult)) out.push(flag('Fee schedule unavailable. Round-trip cost withheld.')); else if (Core && Core.takerFee) { var rt = G.roundTrip(Object.assign({ qty: V.qty, fee: function (p, n) { return Core.takerFee(p, n, M.feeMult); } }, base)); if (rt.ok) out.push(el('div', 'small', 'Buying and selling ' + rt.qty.toLocaleString() + ' straight back would cost about $' + rt.loss.toFixed(2) + ' (' + (rt.per * 100).toFixed(1) + '¢ a contract) in the gap and fees, on these sizes.' + (rt.partial ? ' That is for the part the visible sizes cover.' : ''))); else out.push(el('div', 'small', 'No round-trip estimate: ' + (rt.why === 'depth' ? 'the sizes at both prices are not both known.' : (WHY[rt.why] || 'a price is missing.')))); }
        if (!has(M.feeMult) && M.previousFee) out.push(flag('Last checked fee multiplier ' + M.previousFee.mult + '× at ' + clockS(M.previousFee.checked / 1000) + '. Historical only.'));
        out.push(el('div', 'small', 'A quote is what was showing when it was read. It is not a promise of a fill.'));
        var rtxt = M.rules && typeof M.rules === 'object' ? M.rules[k] || null : null;
        if (rtxt) { var rd = el('details', 'sub'); rd.open = !!V.ruleOpen; rd.addEventListener('toggle', function () { V.ruleOpen = rd.open; }); add(rd, el('summary', '', 'Kalshi\'s wording for this contract'), el('p', 'scn-say rule-text', String(rtxt) + (String(rtxt).length >= 400 ? ' …' : '')), el('div', 'small', 'Shown as Kalshi lists it' + (String(rtxt).length >= 400 ? ', cut at 400 characters' : '') + '. This page does not interpret it. How overtime, a tie and a game that is postponed or not completed are settled is in that wording and Kalshi\'s rulebook, not here.')); out.push(rd); }
        else out.push(el('div', 'small', 'The contract\'s own rules were not in what was read. Nothing is assumed here about overtime, a tie or a game that is postponed or not completed: read the market\'s rules on Kalshi.'));
      }
      // Viewing an existing position or alert doesn't require a tradable
      // quote. Never carry an ambiguous selection or leave a replay as live.
      if (!V.replaced && q && q.ticker && M.event && !d.replay && d.state !== 'final') {
        var al = V.env.alertsFor ? V.env.alertsFor(q.ticker) : []; if (al && al.length) out.push(el('div', 'small', 'Your alert' + (al.length === 1 ? '' : 's') + ' here: ' + al.map(function (r) { return r.text; }).join('; ') + '.'));
        if (!closed || d.halt) {
          var go = el('a', 'ext', 'Prices, calculator, alerts and your position ›'); go.href = '#m=' + encodeURIComponent(M.event); if (V.env.carry) go.addEventListener('click', function () { V.env.carry(q.ticker, M.event); }); out.push(go);
        }
      }
    }
    // the estimate, with what it does and does not know
    out.push(el('h3', '', d.model.label));
    if (!V.replaced && !d.halt && d.state === 'live' && !V.noScenario && has(d.model.b)) { var k2 = V.sel || 'a'; var pv = k2 === 'b' ? d.model.b : 1 - d.model.b; out.push(el('p', 'scn-say', team(d[k2]) + ' ' + Math.round(pv * 100) + '% to win.')); }
    else out.push(el('div', 'small', { 'not-live': 'Only worked out while the game is in play.', halted: 'No estimate while the game is stopped: the clock is not running, and it may not be finished today.', unsure: 'No estimate: the scoreboard does not say whether this game is in play.', 'no-pregame-price': 'No estimate: it needs a price from before kick-off, and there is none for this game.', 'no-score': 'No estimate: the score is not available.', 'start-not-confirmed': 'No estimate: the start time is not confirmed, so the pre-game price cannot be trusted.', clock: 'No estimate: the period and clock do not agree.' }[d.model.why] || 'No estimate.'));
    out.push(el('div', 'small', 'It knows ' + d.model.knows.join(', ') + (d.model.basis ? ' (' + d.model.basis + ')' : '') + '. It does not know ' + d.model.missing.join(', ') + '. Up four with the ball at the other one-yard line and up four defending your own are the same number to it. When it starts from a market price it is partly that market\'s own opinion.'));
    walletBox(d, out);
    return out;
  }

  // ----- history
  function loadHistory() {
    if (!V || V.histState === 'loading' || V.histState === 'done') return; var me = V;
    if (V.league !== 'nfl') { V.histState = 'done'; V.box.hist.replaceChildren(el('div', 'small', 'A results archive is only wired up for the NFL. For this league, the last five games and rest days are on the market page.')); return; }
    V.histState = 'loading'; V.box.hist.replaceChildren(el('div', 'small', 'Loading earlier results…'));
    // start: the kick-off the scoreboard gave for this game, sent so the cut-off does not rest on the archive alone.
    var st = V.d && has(V.d.start) && V.d.startSrc === 'espn' ? '&start=' + Math.floor(V.d.start) : '';
    V.env.get('/api/sports?league=nfl&view=history&game=' + V.id + st).then(function (h) { if (V !== me) return; V.hist = h; V.histState = 'done'; histBox(); }).catch(function () { if (V !== me) return; V.histState = 'idle'; V.box.hist.replaceChildren(el('div', 'small err', 'Could not load the results archive. Close and open this section to try again.')); });
  }
  function gameLine(g) { return g.day + ' · ' + g.away + ' ' + g.as + ' at ' + g.home + ' ' + g.hs + (g.ot ? ' (OT)' : '') + (g.post ? ' · ' + ({ SB: 'Super Bowl', CON: 'conference final', DIV: 'divisional round', WC: 'wild card' }[g.type] || 'playoffs') : '') + (g.neutral ? ' · neutral site' : ''); }
  function histBox() {
    var h = V.hist; var box = V.box.hist; var out = [];
    if (!h || !h.ok) { box.replaceChildren(el('div', 'small', !h ? 'No answer.' : h.why === 'not-in-archive' ? 'This game is not in the results archive' + (h.coverage ? ' (' + h.coverage.first + ' to ' + h.coverage.last + ')' : '') + ', so its history cannot be cut off at kick-off. Nothing is shown.' : h.why === 'source' ? 'The results archive did not load.' : 'No history for this game.')); return; }
    var A = h.game.away; var B = h.game.home; var S = h.series; var C = h.cutoff || null; var I = h.incomplete || { left: [], pending: [] };
    out.push(flag('Results from ' + h.coverage.first + ' on (' + h.source + '). Nothing here is an all-time record. ' + h.cut));
    // the cut-off, and anything known to be missing: said before any figure
    if (C) {
      var hrs = Math.round((C.span || 14400) / 3600);
      var cu = el('ul', 'scope');
      var li = function (k, t) { var e = el('li'); add(e, el('b', '', k + ' '), document.createTextNode(t)); cu.appendChild(e); };
      li('Cut-off.', C.timeKnown ? 'Kick-off, ' + new Date(C.t * 1000).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' your time, from the ' + (C.from === 'scoreboard' ? 'scoreboard' : 'results archive') + '. A game counts only if it kicked off at least ' + hrs + ' hours before that, so that it was over.' : 'The day of the game, ' + C.day + ': its kick-off time is not known, so nothing else played that day is counted either way.');
      if (C.conflict) li('Two start times.', 'The results archive and the scoreboard do not agree on when this game starts' + (C.other && C.other.archiveDay ? ' (the archive has ' + C.other.archiveDay + ')' : '') + '. It may have been moved. The earlier of the two is used as the cut-off, so nothing that might not have been played yet is counted.');
      if (I.left && I.left.length) li('Left out.', plural(I.left.length, 'game') + ' of these teams on ' + C.day + ' could not be placed before kick-off (' + I.left.map(function (x) { return x.why === 'running' ? 'one kicked off under ' + hrs + ' hours earlier and may not have been over' : 'one has no kick-off time'; }).filter(function (x, i2, a2) { return a2.indexOf(x) === i2; }).join('; ') + '). ' + (I.left.length === 1 ? 'It is' : 'They are') + ' in no figure below.');
      if (I.pending && I.pending.length) li('Not in yet.', plural(I.pending.length, 'earlier game') + ' of these teams (' + I.pending.map(function (x) { return x.day; }).join(', ') + ') ' + (I.pending.length === 1 ? 'has' : 'have') + ' no result in the archive yet. The figures below are missing ' + (I.pending.length === 1 ? 'it' : 'them') + '.');
      out.push(cu);
    }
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
    var rec = function (f) { return f && f.n ? f.w + '–' + f.l + (f.t ? '–' + f.t : '') : 'none'; };
    var st = function (x) { return x && x.streak ? (x.streak.res === 'W' ? 'won ' : x.streak.res === 'L' ? 'lost ' : 'tied ') + x.streak.n + (x.streak.capped ? ' or more' : '') + ' in a row' + (x.streak.spans ? ', back into an earlier season' : '') : '–'; };
    var post = !!h.game.post; var seasonRow = function (x) { return rec(x.season) + ' (' + plural(x.season.n, 'game') + ')' + (x.opener ? ': nothing played yet' : ''); };
    var rest = function (x) { if (!has(x.rest)) return '–'; return x.restFrom && x.restFrom.sameSeason === false ? x.rest + ' (since the ' + x.restFrom.season + ' season: the off-season, not rest)' : String(x.rest); };
    var rows = [[h.game.season + ' season' + (post ? ', playoff games so far included' : ''), seasonRow(h.a), seasonRow(h.b)]];
    if (post && h.a.regular && h.b.regular) rows.push([h.game.season + ' regular season only', rec(h.a.regular), rec(h.b.regular)]);
    rows.push(['Coming in', st(h.a), st(h.b)], ['Last 5', rec(h.a.last5), rec(h.b.last5)], [h.game.neutral ? A + ' away from home, ' + B + ' at home, this season (this game is at a neutral site)' : A + ' on the road, ' + B + ' at home', rec(h.a.road), rec(h.b.home)], ['Days since the last game', rest(h.a), rest(h.b)]);
    out.push(table(['', A, B], rows, 'form'));
    out.push(el('div', 'small', 'Every figure is as it stood before ' + (C && C.timeKnown ? 'kick-off on ' : '') + h.game.day + ': this game is in none of them, whatever its result.' + (h.game.neutral ? ' This game is at a neutral site.' : '') + (h.a.opener || h.b.opener ? ' A season with no games yet says nothing about this one: "Coming in" and "Last 5" are last season\'s.' : '')));
    swap(box, out); // (a tap on one of the filters above rebuilds this section: the focus stays on that filter)
  }

  window.CourtDesk = { visit: visit, looked: looked, lookedDone: lookedDone, sinceFor: sinceFor, cardChange: cardChange, confirmedChange: confirmedChange, banner: banner, observe: observe, observed: observed, trend: trend, situation: situation, tennisFlags: tennisFlags,
    open: open, close: close, hint: hint, keyOfRow: keyOfRow, changeText: changeText, state: function () { return V; } };
})();
