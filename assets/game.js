// Court Edge game rules: the arithmetic and the "what do we actually know" decisions behind the game desk.
// One file, loaded two ways: a script tag in the page (window.CourtGame) and require() on the server and in the checks.
// Nothing in here fetches, stores or draws. Every function takes what was observed and returns either an answer or a
// plain reason why there is none (ok: false, why: '...'). A missing input is never turned into a zero.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CourtGame = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var num = function (x) { return typeof x === 'number' && isFinite(x) ? x : null; };
  var has = function (x) { return num(x) !== null; };
  var str = function (x) { return x === null || x === undefined ? '' : String(x); };
  var up = function (x) { return str(x).trim().toUpperCase(); };
  var r1 = function (x) { return Math.round(x * 10) / 10; };

  // ---------- 1. identity ----------
  // A game is its sport and the source's own event id. A price belongs to a game AND a venue, a market, a side (or
  // token), a period, a strike and a settlement rule. Two prices are comparable only when all of those match.
  function gameKey(g) {
    if (!g) return null; var lg = str(g.league || g.sport).toLowerCase(); if (!lg) return null;
    if (g.espnId !== null && g.espnId !== undefined && str(g.espnId) !== '') return lg + ':' + str(g.espnId);
    if (g.event) return lg + ':k:' + str(g.event);
    return null;
  }
  function marketKey(m) {
    if (!m || !m.venue || !(m.ticker || m.token || m.market)) return null;
    return [str(m.venue).toLowerCase(), str(m.market || m.ticker || ''), str(m.token || m.side || ''), str(m.period || 'game'), m.strike === null || m.strike === undefined ? '' : str(m.strike), str(m.rule || 'winner')].join('|');
  }
  // Which of the game's two sides a stored choice means now. Decided by the team's own id (or its market ticker),
  // never by position: the feed may list the teams the other way round tomorrow. A market that has been replaced by
  // another is not silently adopted.
  function resolveSide(sel, g) {
    if (!sel || !g || !g.a || !g.b) return { side: null, why: 'unknown' };
    if (sel.game && gameKey(g) && sel.game !== gameKey(g)) return { side: null, why: 'other-game' };
    var by = function (k, f) { return sel[f] !== undefined && sel[f] !== null && str(sel[f]) !== '' && str(g[k][f === 'team' ? 'id' : f]) === str(sel[f]); };
    if (sel.ticker) { if (by('a', 'ticker')) return { side: 'a' }; if (by('b', 'ticker')) return { side: 'b' }; return { side: null, why: 'replaced' }; }
    var a = by('a', 'team'); var b = by('b', 'team');
    if (a && !b) return { side: 'a' }; if (b && !a) return { side: 'b' };
    return { side: null, why: a && b ? 'ambiguous' : 'unknown' };
  }

  // ---------- 2. what an observation is, and how old ----------
  // Five different times, kept apart. The age of a fact is measured from when it happened or was published. When the
  // server last answered (fetchedAt) says only that the pipe works: a fresh answer wrapped round an old report is old.
  function stamp(o) {
    o = o || {}; var t = function (x) { return has(x) && x > 0 ? x : null; };
    return { eventAt: t(o.eventAt), publishedAt: t(o.publishedAt), receivedAt: t(o.receivedAt), fetchedAt: t(o.fetchedAt), quality: o.quality || 'unknown', rev: has(o.rev) ? o.rev : null, complete: o.complete === true ? true : o.complete === false ? false : null };
  }
  function ageOf(st, now) {
    if (!st) return null; var from = has(st.eventAt) ? st.eventAt : has(st.publishedAt) ? st.publishedAt : has(st.receivedAt) ? st.receivedAt : null;
    return from === null || !has(now) ? null : Math.max(0, now - from);
  }
  // Should `next` replace `prev` for the same thing? A repeat is dropped, something older is dropped, a higher revision
  // of the same moment is a correction.
  function accept(prev, next) {
    if (!next) return { take: false, why: 'empty' }; if (!prev) return { take: true, why: 'new' };
    var pt = has(prev.eventAt) ? prev.eventAt : prev.publishedAt; var nt = has(next.eventAt) ? next.eventAt : next.publishedAt;
    if (has(prev.rev) && has(next.rev)) { if (next.rev < prev.rev) return { take: false, why: 'late' }; if (next.rev === prev.rev) return { take: false, why: 'duplicate' }; return { take: true, why: has(pt) && has(nt) && nt <= pt ? 'revision' : 'new' }; }
    if (!has(nt)) return { take: false, why: 'undated' }; if (!has(pt)) return { take: true, why: 'new' };
    if (nt < pt) return { take: false, why: 'late' }; if (nt === pt) return { take: false, why: 'duplicate' };
    return { take: true, why: 'new' };
  }

  // ---------- 3. sportsbook line ----------
  // The handicap of the HOME team, signed: negative when the home team gives points. Read from the book's own text
  // ("KC -3.5", "SF +3.5", "EVEN"), because that names the team. The sign in the text is kept: "SF +3.5" used to be
  // read as SF -3.5. A number with no team attached is used only when the feed also says which side is the favourite.
  // Anything that does not add up (a team that is not in this game, a number that disagrees with the text, two
  // favourites) gives no line at all.
  function parseLine(o) {
    o = o || {}; var home = up(o.home); var away = up(o.away); var text = str(o.text).trim(); var n = num(o.spread);
    if (!home || !away || home === away) return { ok: false, why: 'teams' };
    if (/^(EVEN|PK|PICK|PICK'?EM)$/i.test(text)) { if (n !== null && Math.abs(n) > 0.01) return { ok: false, why: 'conflict' }; return { ok: true, home: 0, team: null, from: 'text' }; }
    var m = /^([A-Z]{2,4})\s+([+-]?)(\d+(?:\.\d+)?)$/.exec(text.toUpperCase());
    if (m) {
      var v = parseFloat(m[3]) * (m[2] === '+' ? 1 : -1); // no sign is the book's way of writing the favourite
      if (m[1] !== home && m[1] !== away) return { ok: false, why: 'team-not-in-game' };
      if (n !== null && Math.abs(Math.abs(n) - Math.abs(v)) > 0.01) return { ok: false, why: 'conflict' };
      if (o.homeFav === true && o.awayFav === true) return { ok: false, why: 'conflict' };
      var hl = m[1] === home ? v : -v;
      if (hl !== 0 && ((o.homeFav === true && hl > 0) || (o.awayFav === true && hl < 0))) return { ok: false, why: 'conflict' };
      return { ok: true, home: hl === 0 ? 0 : hl, team: m[1], from: 'text' };
    }
    if (text && !m) return { ok: false, why: 'unreadable' };
    if (n === null) return { ok: false, why: 'none' };
    if (n === 0) return { ok: true, home: 0, team: null, from: 'number' };
    if (o.homeFav === true && o.awayFav !== true) return { ok: true, home: -Math.abs(n), team: home, from: 'favourite' };
    if (o.awayFav === true && o.homeFav !== true) return { ok: true, home: Math.abs(n), team: away, from: 'favourite' };
    return { ok: false, why: 'orientation' }; // a bare number: whose handicap it is was not said
  }

  // ---------- 4. cover arithmetic ----------
  // A conventional spread: add the chosen team's signed handicap to its score and take away the other team's score.
  // Above zero covers as it stands, zero is a push, below zero is short.
  function cover(o) {
    var h = num(o && o.line); var s = num(o && o.score); var t = num(o && o.opp);
    if (h === null || s === null || t === null) return { ok: false, why: h === null ? 'line' : 'score' };
    var m = r1(s + h - t);
    return { ok: true, margin: m, by: Math.abs(m), state: m > 0 ? 'covers' : m < 0 ? 'short' : 'push', lead: s - t, need: needMargin(h) };
  }
  // What final margin the team needs, in whole points. win: must win by at least this many. lose: may lose by at
  // most this many (0: a tie covers). push: the exact result that returns the stake, when the handicap is whole.
  function needMargin(h) {
    h = num(h); if (h === null) return null;
    var whole = Math.abs(h - Math.round(h)) < 1e-9; var out = { win: null, lose: null, push: null };
    if (h < 0) { out.win = Math.floor(-h + 1e-9) + 1; if (whole) out.push = { win: Math.round(-h) }; }
    else if (h === 0) { out.win = 1; out.push = { tie: true }; }
    else { out.lose = whole ? Math.round(h) - 1 : Math.floor(h + 1e-9); if (whole) out.push = { lose: Math.round(h) }; }
    return out;
  }
  // A game total. The same three answers; kind is which side of it was taken.
  function total(o) {
    var line = num(o && o.line); var a = num(o && o.a); var b = num(o && o.b); var kind = o && o.kind === 'under' ? 'under' : 'over';
    if (line === null || a === null || b === null) return { ok: false, why: line === null ? 'line' : 'score' };
    var d = r1(kind === 'over' ? a + b - line : line - (a + b));
    return { ok: true, sum: a + b, margin: d, by: Math.abs(d), state: d > 0 ? 'covers' : d < 0 ? 'short' : 'push', need: kind === 'over' ? Math.floor(line + 1e-9) + 1 - (a + b) : null };
  }
  // Both sides of one total, as it stands. Over and under are two bets on one number, and they are not mirror images
  // while the game is on: points do not come off, so over is in for good the moment the total passes the number, and
  // under can only be lost, never banked, before the end. overAt: the lowest combined score that is over. underAt: the
  // highest that is under. pushAt: the one combined score that is neither, when the number is whole.
  // final: the score given is the final one. decided: nothing more in this game can change either side (it is final,
  // or the total is already over). A corrected score can still change it: that is the scoreboard's business.
  function totals(o) {
    var line = num(o && o.line); var a = num(o && o.a); var b = num(o && o.b);
    if (line === null || a === null || b === null) return { ok: false, why: line === null ? 'line' : 'score' };
    if (line < 0 || a < 0 || b < 0) return { ok: false, why: 'range' };
    var sum = a + b; var whole = Math.abs(line - Math.round(line)) < 1e-9; var fin = !!(o && o.final);
    var overAt = Math.floor(line + 1e-9) + 1; var underAt = whole ? Math.round(line) - 1 : Math.floor(line + 1e-9);
    var ov = total({ line: line, a: a, b: b, kind: 'over' }); var un = total({ line: line, a: a, b: b, kind: 'under' });
    return { ok: true, sum: sum, line: line, whole: whole, final: fin, overAt: overAt, underAt: underAt, pushAt: whole ? Math.round(line) : null, decided: fin || sum >= overAt,
      over: { state: ov.state, by: ov.by, need: Math.max(0, overAt - sum) },   // need: points still to come before it is over
      under: { state: un.state, by: un.by, room: underAt - sum } };            // room: further points that still leave it under (negative: already lost)
  }
  // The score at the end of regulation, from the points by period, when it can be told. lines: { a: [..], b: [..] },
  // one number a period, visitors and home. reg: how many periods are regulation (4 in the NFL and the NBA).
  // It is only given when regulation is over (final, or the game is past its last regulation period), every period is
  // a number, and the periods add up to the score beside them. Anything else is "not known", never a guess: a
  // regulation-only bet is graded on this score and nothing else here can stand in for it.
  function regulation(o) {
    var L = o && o.lines; var reg = num(o && o.reg) || 4; var la = L && Array.isArray(L.a) ? L.a : null; var lb = L && Array.isArray(L.b) ? L.b : null;
    if (!la || !lb) return { ok: false, why: 'no-periods' };
    if (la.length !== lb.length || la.some(function (x) { return num(x) === null || x < 0; }) || lb.some(function (x) { return num(x) === null || x < 0; })) return { ok: false, why: 'unreadable' };
    var over = !!(o && o.final) || (num(o && o.period) !== null && o.period > reg); if (!over) return { ok: false, why: 'not-over' };
    if (la.length < reg) return { ok: false, why: 'short' };
    var add = function (x, n) { var s = 0; for (var i = 0; i < n; i++) s += x[i]; return s; };
    var a = num(o && o.a); var b = num(o && o.b);
    if (a !== null && b !== null && (add(la, la.length) !== a || add(lb, lb.length) !== b)) return { ok: false, why: 'mismatch' }; // the periods do not add up to the score: one of the two is wrong
    return { ok: true, a: add(la, reg), b: add(lb, reg), periods: reg, overtime: la.length > reg, level: add(la, reg) === add(lb, reg) };
  }
  // An exchange contract is a yes/no question with its own wording. "Wins by more than 3" (strict) is No on exactly 3;
  // a sportsbook -3 would have pushed. There is no push here, only the rule as written.
  function threshold(o) {
    var k = num(o && o.strike); var v = num(o && o.value); if (k === null || v === null) return { ok: false, why: k === null ? 'strike' : 'value' };
    var strict = !(o && o.strict === false); var yes = strict ? v > k : v >= k;
    return { ok: true, yes: yes, strict: strict, least: strict ? Math.floor(k + 1e-9) + 1 : Math.ceil(k - 1e-9) };
  }
  // The same strike read both ways, because which way a contract reads is in its own wording and is not known here.
  // They differ only when the value sits exactly on the strike. No is simply "not Yes": there is no third answer in
  // this arithmetic. A market the exchange voids or settles at a set amount is outside it.
  function thresholds(o) {
    var s = threshold({ strike: o && o.strike, value: o && o.value, strict: true }); var i = threshold({ strike: o && o.strike, value: o && o.value, strict: false });
    if (!s.ok || !i.ok) return { ok: false, why: s.why || i.why };
    return { ok: true, strict: s, inclusive: i, differ: s.yes !== i.yes, onStrike: Math.abs(num(o.value) - num(o.strike)) < 1e-9 };
  }
  // Do a win chance and a ladder of "wins by more than k" chances fit one distribution of whole-number margins?
  // A subset cannot be more likely than the whole, a higher bar cannot be more likely than a lower one, and two bars
  // that mean the same whole-number margin (more than 7, more than 7.5) must agree. tol: rounding allowed.
  function coherent(o) {
    var issues = []; var tol = has(o && o.tol) ? o.tol : 0.0051; var win = num(o && o.win);
    var rows = ((o && o.ladder) || []).filter(function (r) { return r && has(r.gt) && has(r.p); }).map(function (r) { return { gt: r.gt, p: r.p, least: Math.floor(r.gt + 1e-9) + 1 }; }).sort(function (x, y) { return x.gt - y.gt; });
    rows.forEach(function (r) {
      if (r.p < -tol || r.p > 1 + tol) issues.push({ kind: 'range', gt: r.gt });
      if (win !== null && r.gt >= 0 && r.p > win + tol) issues.push({ kind: 'subset', gt: r.gt, p: r.p, win: win }); // winning by more than k is a part of winning
    });
    for (var i = 1; i < rows.length; i++) {
      if (rows[i].p > rows[i - 1].p + tol) issues.push({ kind: 'order', gt: rows[i].gt, below: rows[i - 1].gt });
      if (rows[i].least === rows[i - 1].least && Math.abs(rows[i].p - rows[i - 1].p) > tol) issues.push({ kind: 'same-margin', gt: rows[i].gt, other: rows[i - 1].gt, least: rows[i].least });
    }
    return { ok: issues.length === 0, issues: issues, rows: rows };
  }

  // ---------- 5. "what if" scores ----------
  // A scratch score for asking what a field goal or a touchdown would do to the lead and the cover. It is never the
  // real score: it carries the real state it was started from (base), and is thrown away when that changes.
  var NFL_ACTS = { td: 6, fg: 3, safety: 2, deftd: 6 }; var NBA_ACTS = { p1: 1, p2: 2, p3: 3 };
  function scenario(base) {
    if (!base || !has(base.a) || !has(base.b)) return { ok: false, why: 'score' };
    return { ok: true, a: base.a, b: base.b, pending: null, steps: [], league: base.league === 'nba' ? 'nba' : 'nfl', base: { a: base.a, b: base.b, league: base.league === 'nba' ? 'nba' : 'nfl', period: has(base.period) ? base.period : null, rev: base.rev === undefined ? null : base.rev, key: base.key || null } };
  }
  function allowed(s) {
    if (!s || !s.base) return [];
    if (s.league === 'nba') return ['p1', 'p2', 'p3', 'reset'];
    return s.pending ? ['pat', 'two', 'miss', 'def2', 'reset'] : ['td', 'fg', 'safety', 'deftd', 'reset'];
  }
  // team: the side that gets the points ('a' or 'b'). After a touchdown the try must be settled (kick, two, no good,
  // or returned by the defence) before anything else can be added: 6 then a field goal with the try still open is
  // not a sequence football allows.
  function step(s, act, team) {
    if (!s || !s.base) return { ok: false, why: 'score' };
    if (act === 'reset') return scenario(s.base);
    if (allowed(s).indexOf(act) < 0) return Object.assign({}, s, { ok: false, why: s.pending ? 'try-open' : 'no-try', prev: s });
    var n = Object.assign({}, s, { steps: s.steps.slice(), ok: true }); delete n.why; delete n.prev;
    if (s.pending) {
      var k = s.pending.team; var o = k === 'a' ? 'b' : 'a';
      if (act === 'pat') n[k] += 1; else if (act === 'two') n[k] += 2; else if (act === 'def2') n[o] += 2;
      n.pending = null; n.steps.push({ act: act, team: act === 'def2' ? o : k }); return n;
    }
    if (team !== 'a' && team !== 'b') return Object.assign({}, s, { ok: false, why: 'team', prev: s });
    n[team] += s.league === 'nba' ? NBA_ACTS[act] : NFL_ACTS[act]; n.steps.push({ act: act, team: team });
    if (act === 'td' || act === 'deftd') n.pending = { team: team };
    return n;
  }
  // The real game moved on (a score, a new period, a corrected score, another game): the scratch score is stale.
  function scenarioStale(s, real) {
    if (!s || !s.base || !real) return true;
    if (s.base.key && real.key && s.base.key !== real.key) return true;
    if (real.a !== s.base.a || real.b !== s.base.b) return true;
    if (has(real.period) && has(s.base.period) && real.period !== s.base.period) return true;
    if (s.base.rev !== null && real.rev !== undefined && real.rev !== null && real.rev !== s.base.rev) return true;
    return false;
  }

  // ---------- 6. the NFL field ----------
  // Where the ball is, from the feed's own words ("KC 38": on Kansas City's side, 38 yards from its goal line).
  // x runs 0 to 100 from side a's goal line to side b's: a defends the left end zone and attacks to the right, b the
  // other way. It is a diagram, not the stadium: teams change ends every quarter and the diagram does not.
  // Without a possession, a down, or a spot that names one of the two teams there is no marker, only the text.
  function field(sit, g) {
    var out = { ok: false, text: sit && sit.text ? str(sit.text) : null, x: null, first: null, goal: false, poss: null, dir: 0, down: null, dist: null, toGoal: null, red: false, why: null };
    if (!sit || !g || !g.a || !g.b) { out.why = 'none'; return out; }
    var idA = str(g.a.id); var idB = str(g.b.id); var p = str(sit.poss);
    out.poss = p && p === idA ? 'a' : p && p === idB ? 'b' : null;
    var spot = /^\s*(?:([A-Z]{2,4})\s+)?(\d{1,2})\s*$/.exec(up(sit.spot));
    var abA = up(g.a.abbr); var abB = up(g.b.abbr);
    if (spot) {
      var y = parseInt(spot[2], 10);
      if (!spot[1]) { if (y === 50) out.x = 50; }
      else if (y >= 0 && y <= 50) { if (spot[1] === abA && spot[1] !== abB) out.x = y; else if (spot[1] === abB && spot[1] !== abA) out.x = 100 - y; }
    }
    var down = num(sit.down); var dist = num(sit.dist);
    if (down !== null && down >= 1 && down <= 4 && dist !== null && dist >= 0) { out.down = down; out.dist = dist; }
    if (out.x === null) { out.why = 'spot'; return out; }
    if (!out.poss) { out.why = 'possession'; return out; }
    out.dir = out.poss === 'a' ? 1 : -1; out.toGoal = out.poss === 'a' ? 100 - out.x : out.x; out.red = out.toGoal <= 20;
    if (out.down !== null) {
      if (out.dist === 0 || out.dist >= out.toGoal) out.goal = true; // goal to go: the line to gain is the goal line
      else out.first = out.x + out.dir * out.dist;
    }
    out.ok = true; return out;
  }
  // What the trailing team needs. One score in the NFL is at most eight points (a touchdown and a two-point try).
  function comeback(o) {
    var a = num(o && o.a); var b = num(o && o.b); if (a === null || b === null) return { ok: false, why: 'score' };
    var lg = o.league === 'nba' ? 'nba' : 'nfl'; var d = Math.abs(a - b); var max = lg === 'nfl' ? 8 : 3;
    return { ok: true, tied: d === 0, leader: d === 0 ? null : a > b ? 'a' : 'b', trailing: d === 0 ? null : a > b ? 'b' : 'a', margin: d, toTie: d, toLead: d + 1, scores: d === 0 ? 0 : Math.ceil(d / max), oneScore: d > 0 && d <= max, unit: lg === 'nfl' ? 'possessions' : 'three-point possessions' };
  }
  // Can the team in front end the game by kneeling? Only arithmetic, and only when every input is confirmed: who has
  // the ball, the down, the other side's timeouts, the period and the clock. Each kneel takes about 2 seconds and lets
  // about 40 run unless the defence stops the clock; the two-minute warning stops it once. Anything missing: no call.
  function kneel(o) {
    o = o || {}; var need = [];
    if (o.leader !== 'a' && o.leader !== 'b') need.push('a team in front'); if (o.poss !== 'a' && o.poss !== 'b') need.push('who has the ball');
    if (!has(o.down) || o.down < 1 || o.down > 4) need.push('the down'); if (!has(o.oppTimeouts)) need.push("the other side's timeouts");
    if (!has(o.clock)) need.push('the clock'); if (!has(o.period)) need.push('the period'); if (o.league !== 'nfl') need.push('NFL rules');
    if (need.length) return { ok: false, known: false, need: need };
    if (o.period < 4) return { ok: true, known: true, can: false, why: 'period' };
    if (o.poss !== o.leader) return { ok: true, known: true, can: false, why: 'ball' };
    var kneels = 4 - o.down; // snaps before fourth down has to be played: 3 on first down, none on fourth
    var stops = Math.min(kneels, o.oppTimeouts + (o.clock > 120 ? 1 : 0));
    var burn = kneels * 2 + Math.max(0, kneels - stops) * 40;
    return { ok: true, known: true, can: kneels > 0 && o.clock <= burn, kneels: kneels, burn: burn, clock: o.clock };
  }

  // ---------- 7. the order of the board ----------
  // 0 pinned and in play, 1 in play with a confirmed change, 2 in play, 3 not started, 4 finished.
  function tier(r) { return r.final ? 4 : !r.live ? 3 : r.pinned ? 0 : r.change ? 1 : 2; }
  // rows: [{ key, live, pinned, change, final, start }]. prev: the order on screen. hold: someone is touching the
  // list, so nothing already on it moves; what is new goes after its own kind.
  function boardOrder(rows, prev, hold) {
    var cmp = function (x, y) { return tier(x) - tier(y) || (x.start || 9e12) - (y.start || 9e12) || (str(x.key) < str(y.key) ? -1 : str(x.key) > str(y.key) ? 1 : 0); };
    var fresh = rows.slice().sort(cmp);
    if (!hold || !prev || !prev.length) return fresh.map(function (r) { return r.key; });
    var by = {}; rows.forEach(function (r) { by[r.key] = r; });
    var kept = prev.filter(function (k) { return by[k]; }); var seen = {}; kept.forEach(function (k) { seen[k] = 1; });
    return kept.concat(fresh.filter(function (r) { return !seen[r.key]; }).map(function (r) { return r.key; }));
  }

  // ---------- 8. since you looked ----------
  // A snapshot is what was on the screen for one game: only what the source confirmed. The price is kept with the
  // market it came from, so a price is never compared with another market's.
  function snapshot(g, now) {
    if (!g) return null; var a = num(g.a && g.a.score); var b = num(g.b && g.b.score);
    var st = g.state === 'closing' ? 'final' : g.state || null; // "closing" is a finished game whose market is still open: the same state of the GAME as "final"
    return { t: now, st: st, a: a, b: b, p: has(g.period) ? g.period : null, lead: a === null || b === null ? null : a > b ? 'a' : b > a ? 'b' : 't', h: g.halt || null, // h: postponed, suspended, delayed...: its own kind of change
      px: has(g.px) ? g.px : null, priceSide: g.priceSide || 'a', mk: g.mk || null, ids: [str(g.a && g.a.id), str(g.b && g.b.id)], out: g.out ? g.out.slice(0, 12) : null };
  }
  var SEEN_GAP = 90; var SEEN_KEEP = 3 * 86400; var SEEN_MAX = 60; var SEEN_LONG = 6 * 3600;
  // Opening the app (or coming back to it) starts a visit when nothing was looked at in the last minute and a half.
  // The games as they were last LOOKED AT become the baseline for this visit. A reload a few seconds later is the same
  // visit: the baseline stays, so the same change is not announced twice and is not lost either.
  function seenOpen(store, now) {
    var s = store && typeof store === 'object' && !Array.isArray(store) ? store : {}; var out = { v: 1, last: has(s.last) ? s.last : null, at: has(s.at) ? s.at : null, seen: {}, base: {} };
    var copy = function (from, to) { Object.keys(from || {}).forEach(function (k) { var x = from[k]; if (x && has(x.t) && now - x.t <= SEEN_KEEP && x.t <= now + 60) to[k] = x; }); };
    copy(s.seen, out.seen);
    if (out.last === null || now - out.last > SEEN_GAP) { out.base = {}; copy(s.seen, out.base); out.at = now; out.first = out.last === null; }
    else { copy(s.base, out.base); out.first = !!s.first; }
    var keys = Object.keys(out.seen).sort(function (x, y) { return out.seen[y].t - out.seen[x].t; });
    keys.slice(SEEN_MAX).forEach(function (k) { delete out.seen[k]; });
    return out;
  }
  // Record what is on the screen now. Call it only when the game is actually being shown to someone: a tab polling in
  // the background must not move the baseline.
  function seenMark(store, key, snap, now, visible) {
    if (!store || !key || !snap || visible === false) return store;
    store.seen[key] = snap; store.last = now; return store;
  }
  // Two tabs keep this record. Each has its own copy in memory and writes the whole of it, so a tab that last looked
  // at one game an hour ago wrote its hour-old picture of that game back over what another tab had looked at since:
  // the next visit then listed changes that had already been seen. Before a copy is written it takes from what is
  // stored every game the store has looked at MORE RECENTLY, and the later of the two "last looked" times. This tab's
  // own baseline for the visit (base, at, first) is its own and is left alone.
  function seenMerge(mine, stored, now) {
    if (!mine || !mine.seen) return mine; var s = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : null; if (!s || !s.seen || typeof s.seen !== 'object') return mine;
    Object.keys(s.seen).forEach(function (k) { var x = s.seen[k]; if (!x || !has(x.t) || x.t > now + 60 || now - x.t > SEEN_KEEP) return; var m = mine.seen[k]; if (!m || !has(m.t) || x.t > m.t) mine.seen[k] = x; });
    if (has(s.last) && s.last <= now + 60 && (!has(mine.last) || s.last > mine.last)) mine.last = s.last;
    var keys = Object.keys(mine.seen).sort(function (x, y) { return mine.seen[y].t - mine.seen[x].t; }); keys.slice(SEEN_MAX).forEach(function (k) { delete mine.seen[k]; });
    return mine;
  }
  // What changed for one game between the baseline and now. null: nothing to say (first visit, or never looked at).
  function since(store, key, cur, now) {
    if (!store || store.first || !cur) return null; var was = store.base && store.base[key]; if (!was) return null;
    var out = { from: was.t, to: now, gap: now - was.t, changes: [], long: now - was.t > SEEN_LONG };
    var same = !was.ids || !cur.ids || (was.ids[0] === cur.ids[0] && was.ids[1] === cur.ids[1]);
    var flip = !same && was.ids && cur.ids && was.ids[0] === cur.ids[1] && was.ids[1] === cur.ids[0]; // the feed swapped the two teams: compare team with team
    if (!same && !flip) { out.changes.push({ kind: 'identity' }); return out; }
    var wa = flip ? was.b : was.a; var wb = flip ? was.a : was.b; var wl = !flip ? was.lead : was.lead === 'a' ? 'b' : was.lead === 'b' ? 'a' : was.lead;
    if (wa !== null && wb !== null && cur.a !== null && cur.b !== null) {
      if (cur.a < wa || cur.b < wb) out.changes.push({ kind: 'correction', was: [wa, wb], now: [cur.a, cur.b] }); // a score never goes down: the source corrected itself
      else if (cur.a !== wa || cur.b !== wb) {
        out.changes.push({ kind: 'score', was: [wa, wb], now: [cur.a, cur.b], add: [cur.a - wa, cur.b - wb] });
        if (wl !== cur.lead && cur.lead !== null && wl !== null) out.changes.push({ kind: 'lead', was: wl, now: cur.lead });
      }
    } else if ((wa === null || wb === null) && cur.a !== null && cur.b !== null && cur.st !== 'upcoming') out.changes.push({ kind: 'started', now: [cur.a, cur.b] });
    // A game being stopped, called off or started again is a change in its own right, and it comes before "the state
    // changed": a game that goes from in play to postponed has not "finished" and has not gone back to "not started".
    var wh = was.h || null; var ch = cur.h || null;
    if (wh !== ch) out.changes.push({ kind: 'halt', was: wh, now: ch });
    else if (was.st !== cur.st && cur.st) out.changes.push({ kind: 'state', was: was.st, now: cur.st });
    if (cur.px !== null && was.px !== null) {
      if (was.mk && cur.mk && was.mk !== cur.mk) out.changes.push({ kind: 'market' }); // another market now: its price is not a move of the old one
      else { var d = Math.round((cur.px - (flip && !was.mk ? 1 - was.px : was.px)) * 1000) / 10; if (Math.abs(d) >= 1) out.changes.push({ kind: 'price', side: cur.priceSide || 'a', by: d, unit: '¢', was: was.px, now: cur.px }); }
    }
    if (was.out && cur.out) {
      var had = {}; was.out.forEach(function (x) { had[x.id] = x.tag; });
      cur.out.forEach(function (x) { if (had[x.id] !== undefined && had[x.id] !== x.tag) out.changes.push({ kind: 'status', id: x.id, name: x.name, was: had[x.id], now: x.tag }); else if (had[x.id] === undefined && was.out.length < 12) out.changes.push({ kind: 'status', id: x.id, name: x.name, was: null, now: x.tag }); });
    }
    return out;
  }
  // The one change worth the line under the score, in order: a correction, a new leader, the end, points, a status.
  function topChange(s) {
    if (!s || !s.changes.length) return null; var order = ['identity', 'halt', 'correction', 'lead', 'state', 'score', 'started', 'status', 'price', 'market'];
    return s.changes.slice().sort(function (x, y) { return order.indexOf(x.kind) - order.indexOf(y.kind); })[0];
  }

  // ---------- 9. a timeline in real time ----------
  var okQuote = function (q) { return !!q && has(q.t) && ((has(q.bid) && q.bid > 0 && q.bid < 1) || (has(q.ask) && q.ask > 0 && q.ask < 1) || (has(q.last) && q.last > 0 && q.last < 1)) && !(has(q.bid) && has(q.ask) && q.bid >= q.ask); };
  // Fewer points, without losing the shape: the first and last, the highest and lowest, and every marked point stay.
  function thin(pts, max, val) {
    if (!pts || pts.length <= max || max < 4) return (pts || []).slice();
    val = val || function (p) { return p.v; }; var keep = {}; var lo = 0; var hi = 0;
    pts.forEach(function (p, i) { if (p.mark) keep[i] = 1; if (val(p) < val(pts[lo])) lo = i; if (val(p) > val(pts[hi])) hi = i; });
    keep[0] = keep[pts.length - 1] = keep[lo] = keep[hi] = 1;
    var room = Math.max(0, max - Object.keys(keep).length); var stepN = room > 0 ? (pts.length - 1) / (room + 1) : Infinity;
    for (var j = 1; j <= room; j++) keep[Math.round(j * stepN)] = 1;
    return pts.filter(function (p, i) { return keep[i]; });
  }
  // Plays and prices on one clock: the time they were recorded, in seconds. A play with no recorded time is NOT given
  // one from the game clock (the clock stops; many plays share a second of it): it goes in `unaligned`, in order.
  // Price points are joined only while they follow each other closely and come from the same market; a longer silence,
  // a halt or a change of market breaks the line. One point alone stays a point.
  function timeline(o) {
    o = o || {}; var gap = has(o.gap) ? o.gap : 180; var max = has(o.max) ? o.max : 160;
    var quotes = (o.quotes || []).filter(okQuote).slice().sort(function (x, y) { return x.t - y.t; });
    var plays = (o.plays || []).slice(); var events = []; var loose = [];
    plays.forEach(function (p, i) { var e = Object.assign({ n: i }, p); if (has(p.t) && p.t > 0) events.push(e); else loose.push(e); });
    events.sort(function (x, y) { return x.t - y.t || x.n - y.n; });
    var ts = quotes.map(function (q) { return q.t; }).concat(events.map(function (e) { return e.t; }));
    var t0 = has(o.from) ? o.from : ts.length ? Math.min.apply(null, ts) : null; var t1 = has(o.to) ? o.to : ts.length ? Math.max.apply(null, ts) : null;
    var segs = []; var seg = null; var gaps = [];
    quotes.forEach(function (q, i) {
      var prev = quotes[i - 1]; var cut = !prev || q.t - prev.t > gap || (q.mk || null) !== (prev.mk || null) || q.halt || prev.halt;
      if (cut) { if (prev && q.t - prev.t > gap) gaps.push([prev.t, q.t]); seg = []; segs.push(seg); }
      var v = has(q.bid) && has(q.ask) ? (q.bid + q.ask) / 2 : has(q.last) ? q.last : has(q.bid) ? q.bid : q.ask;
      seg.push({ t: q.t, v: v, bid: has(q.bid) ? q.bid : null, ask: has(q.ask) ? q.ask : null, last: has(q.last) ? q.last : null, kind: has(q.bid) && has(q.ask) ? 'mid' : has(q.last) ? 'last' : has(q.bid) ? 'bid' : 'ask', mark: !!q.mark });
    });
    var all = 0; segs.forEach(function (s) { all += s.length; });
    if (all > max) segs = segs.map(function (s) { return thin(s, Math.max(4, Math.round(max * s.length / all))); });
    var score = events.filter(function (e) { return e.score && has(e.score.a) && has(e.score.b); }).map(function (e) { return { t: e.t, a: e.score.a, b: e.score.b }; });
    return { ok: t0 !== null, t0: t0, t1: t1, price: { segs: segs, n: all, single: all === 1, unit: '¢', last: quotes.length ? quotes[quotes.length - 1] : null }, score: score, events: events, unaligned: loose, gaps: gaps };
  }
  // The valid quotes either side of a moment, and how far away each is. A quote from before the play says nothing
  // about a reaction to it; the first one after it does, with its delay. Nothing here says the play caused a move.
  function around(quotes, t, maxLag) {
    var qs = (quotes || []).filter(okQuote).sort(function (x, y) { return x.t - y.t; }); var prev = null; var next = null;
    for (var i = 0; i < qs.length; i++) { if (qs[i].t <= t) prev = qs[i]; else { next = qs[i]; break; } }
    var lim = has(maxLag) ? maxLag : 600;
    return { prev: prev && t - prev.t <= lim ? prev : null, next: next && next.t - t <= lim ? next : null, before: prev ? t - prev.t : null, after: next ? next.t - t : null };
  }

  // ---------- 10. history ----------
  // The same club under the names it has played under.
  var FRANCHISE = { OAK: 'LV', SD: 'LAC', STL: 'LA', LAR: 'LA', JAC: 'JAX', WSH: 'WAS' };
  var club = function (c) { c = up(c); return FRANCHISE[c] || c; };
  // rows: [{ id, season, type ('REG'|'WC'|'DIV'|'CON'|'SB'|'PRE'), day ('YYYY-MM-DD'), t (seconds, when known), away,
  // home, as (away score), hs (home score), neutral, ot, rev }]. One row per game id: a later row for the same id is a
  // correction and replaces the earlier one, it is not a second game. Preseason, cancelled and unplayed games are out.
  function index(rows) {
    var by = Object.create(null); var withdrawals = Object.create(null); var order = [];
    (rows || []).forEach(function (r) {
      if (!r || !r.id || !r.day || !/^\d{4}-\d{2}-\d{2}$/.test(r.day)) return;
      if (up(r.type) === 'PRE') return;
      if (r.cancelled || r.final === false) {
        if (has(r.rev)) withdrawals[r.id] = Math.max(withdrawals[r.id] || 0, r.rev);
        return;
      }
      var as = num(r.as); var hs = num(r.hs); if (as === null || hs === null) return; // not played, or not final
      var g = { id: str(r.id), season: num(r.season), type: up(r.type) || 'REG', day: r.day, t: has(r.t) ? r.t : null, away: club(r.away), home: club(r.home), as: as, hs: hs, neutral: !!r.neutral, ot: !!r.ot, post: up(r.type) !== 'REG' && up(r.type) !== '', rev: has(r.rev) ? r.rev : 0, place: r.place || null };
      if (!g.away || !g.home || g.away === g.home) return;
      if (!by[g.id]) order.push(g.id); else if (g.rev < by[g.id].rev) return;
      by[g.id] = g;
    });
    var games = order.filter(function (id) { return !(withdrawals[id] > by[id].rev); }).map(function (id) { return by[id]; }).sort(function (x, y) { return x.day < y.day ? -1 : x.day > y.day ? 1 : (x.t || 0) - (y.t || 0) || (x.id < y.id ? -1 : 1); });
    var seasons = games.map(function (g) { return g.season; }).filter(has);
    return { games: games, first: seasons.length ? Math.min.apply(null, seasons) : null, last: seasons.length ? Math.max.apply(null, seasons) : null, n: games.length };
  }
  var resultFor = function (g, T) { var mine = g.home === T ? g.hs : g.as; var theirs = g.home === T ? g.as : g.hs; return mine > theirs ? 'W' : mine < theirs ? 'L' : 'T'; };
  // ----- when a game kicked off
  // The schedule archive gives a date and a clock time, both US Eastern. etOffset: how far Eastern time was from UTC at
  // a given instant, in seconds (-18000 or -14400), from the platform's own time-zone data; null when it cannot say.
  function etParts(ms) {
    try {
      var f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
      var o = {}; f.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
      var y = Number(o.year); var mo = Number(o.month); var d = Number(o.day); var h = Number(o.hour) % 24; var mi = Number(o.minute); var sec = Number(o.second);
      if (![y, mo, d, h, mi, sec].every(function (x) { return isFinite(x); })) return null;
      return { y: y, mo: mo, d: d, h: h, mi: mi, s: sec, day: o.year + '-' + o.month + '-' + o.day };
    } catch (e) { return null; }
  }
  // Seconds since 1970 for a date ('YYYY-MM-DD') and a clock time ('HH:MM') on the US east coast. Null when either is
  // missing or is not a real date and time: a kick-off that is not known is not midnight.
  function kickoffET(day, time) {
    var md = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(day)); var mt = /^(\d{1,2}):(\d{2})$/.exec(str(time).trim()); if (!md || !mt) return null;
    var y = Number(md[1]); var mo = Number(md[2]); var d = Number(md[3]); var h = Number(mt[1]); var mi = Number(mt[2]); if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
    var wall = Date.UTC(y, mo - 1, d, h, mi, 0); if (new Date(wall).getUTCDate() !== d) return null; // 31 February
    var guess = wall + 5 * 3600000; // right in winter; an hour late in summer, put right below
    for (var k = 0; k < 2; k++) { var p = etParts(guess); if (!p) return null; var shown = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s); guess += wall - shown; }
    var chk = etParts(guess); if (!chk || chk.day !== md[0] || chk.h !== h || chk.mi !== mi) return null; // a time the clocks skipped
    return Math.round(guess / 1000);
  }
  // The east-coast calendar day of an instant, the way the archive dates its games.
  function dayET(t) { if (!has(t)) return null; var p = etParts(t * 1000); return p ? p.day : null; }

  // Which games count as "before" one game. asOf: { id, day, t }: the game being looked at is never part of its own
  // history, whatever its row says. A game is before it when it was OVER before it began:
  //   both kick-offs known   it kicked off at least GAME_SPAN (four hours) earlier. One that kicked off less than that
  //                          before may still have been going, so its result was not yet a fact: left out, and counted
  //                          ("running"). One that kicked off at the same time or later is simply later.
  //   a kick-off not known   by calendar day: an earlier day is before, a later day is not, and the SAME day cannot
  //                          be placed either way: left out, and counted ("no-time"). Never guessed.
  // Returns the games before, and what was left out because its place could not be told (left). A plain list of the
  // games is what series() and form() go on; the left-out ones are reported beside it so the gap is visible.
  var GAME_SPAN = 4 * 3600;
  function cutAt(ix, asOf) {
    if (!asOf) return { games: ix.games, left: [] };
    var out = []; var left = []; var id = asOf.id ? str(asOf.id) : null; var t = has(asOf.t) ? asOf.t : null; var day = asOf.day || (t !== null ? dayET(t) : null);
    ix.games.forEach(function (g) {
      if (id && g.id === id) return;
      if (t !== null && has(g.t)) { if (g.t + GAME_SPAN <= t) out.push(g); else if (g.t < t) left.push({ g: g, why: 'running' }); return; }
      if (!day) { left.push({ g: g, why: 'no-date' }); return; } // nothing to place it against: nothing is counted
      if (g.day < day) out.push(g); else if (g.day === day) left.push({ g: g, why: 'no-time' });
    });
    return { games: out, left: left };
  }
  function before(ix, asOf) { return cutAt(ix, asOf).games; }
  function streakOf(list, T) { // list: oldest first
    if (!list.length) return { n: 0, res: null }; var res = resultFor(list[list.length - 1], T); var n = 0;
    for (var i = list.length - 1; i >= 0 && resultFor(list[i], T) === res; i--) n++;
    return { n: n, res: res, open: n === list.length }; // open: the run goes back past the first game we have
  }
  // A against B. opts: asOf, playoffs (default true), venue ('any' | 'atA' | 'atB' | 'neutral'), last (n meetings).
  // "atB" means played at B's own ground: a neutral site where B was the designated home team does not count.
  function series(ix, A, B, opts) {
    opts = opts || {}; A = club(A); B = club(B); var playoffs = opts.playoffs !== false; var venue = opts.venue || 'any';
    var cut = cutAt(ix, opts.asOf); var mine = function (g) {
      if (!((g.home === A && g.away === B) || (g.home === B && g.away === A))) return false;
      if (!playoffs && g.post) return false;
      if (venue === 'neutral') return g.neutral; if (venue === 'atA') return !g.neutral && g.home === A; if (venue === 'atB') return !g.neutral && g.home === B;
      return true;
    };
    var list = cut.games.filter(mine); var leftOut = cut.left.filter(function (x) { return mine(x.g); });
    var total = list.length; if (has(opts.last) && opts.last > 0) list = list.slice(-opts.last);
    var out = { a: A, b: B, n: list.length, of: total, aWins: 0, bWins: 0, ties: 0, post: 0, neutral: 0, games: list, venue: venue, playoffs: playoffs, coverage: { first: ix.first, last: ix.last }, allTime: false,
      left: leftOut.map(function (x) { return { id: x.g.id, day: x.g.day, why: x.why }; }) }; // meetings that could not be placed before or after kick-off: in no count here
    list.forEach(function (g) { var r = resultFor(g, A); if (r === 'W') out.aWins++; else if (r === 'L') out.bWins++; else out.ties++; if (g.post) out.post++; if (g.neutral) out.neutral++; });
    var st = streakOf(list, A); out.streak = st.n ? { team: st.res === 'W' ? A : st.res === 'L' ? B : null, n: st.n, res: st.res, open: st.open } : null;
    out.lastGame = list.length ? list[list.length - 1] : null; out.years = list.length ? [list[0].season, list[list.length - 1].season] : null;
    return out;
  }
  // One team's results. opts: asOf, season, last, where ('home' | 'road'), playoffs.
  function form(ix, T, opts) {
    opts = opts || {}; T = club(T);
    var cut = cutAt(ix, opts.asOf); var mine = function (g) {
      if (g.home !== T && g.away !== T) return false; if (has(opts.season) && g.season !== opts.season) return false;
      if (opts.playoffs === false && g.post) return false;
      if (opts.where === 'home') return !g.neutral && g.home === T; if (opts.where === 'road') return !g.neutral && g.away === T;
      return true;
    };
    var list = cut.games.filter(mine); var leftOut = cut.left.filter(function (x) { return mine(x.g); });
    if (has(opts.last) && opts.last > 0) list = list.slice(-opts.last);
    var out = { team: T, n: list.length, w: 0, l: 0, t: 0, games: list, coverage: { first: ix.first, last: ix.last }, left: leftOut.map(function (x) { return { id: x.g.id, day: x.g.day, why: x.why }; }) };
    list.forEach(function (g) { var r = resultFor(g, T); if (r === 'W') out.w++; else if (r === 'L') out.l++; else out.t++; });
    var st = streakOf(list, T); out.streak = st.n ? st : null; out.lastGame = list.length ? list[list.length - 1] : null;
    return out;
  }

  // ---------- 11. who is available ----------
  // Position groups, so a status can sit next to the unit it bears on.
  var UNITS = { QB: 'QB', RB: 'Skill', FB: 'Skill', WR: 'Skill', TE: 'Skill', C: 'Offensive line', G: 'Offensive line', OG: 'Offensive line', OT: 'Offensive line', T: 'Offensive line', OL: 'Offensive line', LS: 'Kicking',
    DE: 'Defensive front', DT: 'Defensive front', NT: 'Defensive front', DL: 'Defensive front', EDGE: 'Defensive front', LB: 'Linebackers', OLB: 'Linebackers', ILB: 'Linebackers', MLB: 'Linebackers',
    CB: 'Defensive backs', S: 'Defensive backs', FS: 'Defensive backs', SS: 'Defensive backs', DB: 'Defensive backs', K: 'Kicking', PK: 'Kicking', P: 'Kicking' };
  var unitOf = function (pos) { return UNITS[up(pos)] || null; };
  // What kind of statement a status is. A practice report, a game designation, the game-day list and something seen
  // during the game are different things, and a later kind is not undone by an earlier kind.
  var STATUS = { full: [1, 'Full practice'], limited: [1, 'Limited practice'], dnp: [1, 'Did not practice'], probable: [2, 'Probable'], questionable: [2, 'Questionable'], doubtful: [2, 'Doubtful'], out: [2, 'Out'],
    inactive: [3, 'Inactive'], active: [3, 'Active'], exit: [4, 'Left the game'], returned: [4, 'Returned'] };
  function statusKey(s) {
    var x = str(s).toLowerCase().trim(); if (!x) return null;
    if (/^(inactive|game[- ]?day inactive)/.test(x)) return 'inactive'; if (/^active/.test(x)) return 'active';
    if (/^(out|injured reserve|ir|suspen|physically unable|pup|non-football)/.test(x)) return 'out';
    if (/^doubtful/.test(x)) return 'doubtful'; if (/^questionable/.test(x)) return 'questionable'; if (/^probable/.test(x)) return 'probable';
    if (/^(dnp|did not (practice|participate))/.test(x)) return 'dnp'; if (/^limited/.test(x)) return 'limited'; if (/^full/.test(x)) return 'full';
    if (/^(left|exit|injured in game)/.test(x)) return 'exit'; if (/^return/.test(x)) return 'returned';
    return null;
  }
  // One usable record, or null. A record with no player (no id and no name), no recognised status or no time of its
  // own says nothing: it is not "available", it is unknown.
  function availRecord(r) {
    if (!r) return null; var key = r.key || statusKey(r.status); var id = r.id !== undefined && r.id !== null && str(r.id) !== '' ? str(r.id) : null; var name = str(r.name).trim() || null;
    if (!key || !STATUS[key] || (!id && !name) || !has(r.reported)) return null;
    return { id: id, name: name, team: r.team || null, pos: r.pos || null, unit: unitOf(r.pos), key: key, kind: STATUS[key][0], label: STATUS[key][1], reported: r.reported, observed: has(r.observed) ? r.observed : null, source: r.source || null, event: r.event === undefined || r.event === null ? null : str(r.event), role: r.role || null, roleBasis: r.roleBasis || null };
  }
  // Should `next` replace `prev` for the same player? It must be for the same event (or a later one), must have been
  // REPORTED later (being fetched later does not count), and must not be a weaker kind of statement about the same
  // game: once the game-day list says inactive, a re-read of Friday's "questionable" changes nothing.
  function availTake(prev, next) {
    if (!next) return false; if (!prev) return true;
    if (prev.event && next.event && prev.event !== next.event) return next.reported > prev.reported;
    if (next.reported <= prev.reported) return false;
    if (next.kind < prev.kind) return false;
    return true;
  }
  // Two providers may publish different statuses at the same instant.
  // Preserve both claims. Neither is a confirmed absence or clearance.
  function availabilityTie(a, b) {
    if (!a || !b || a.reported !== b.reported || a.key === b.key && a.key !== 'conflict') return null;
    if (a.event && b.event && a.event !== b.event) return null;
    var labels = Array.from(new Set((a.claims || [a.label]).concat(b.claims || [b.label]))).sort();
    var sources = Array.from(new Set([a.source, b.source].filter(Boolean).join(' / ').split(' / '))).sort();
    return Object.assign({}, a, { key: 'conflict', label: 'Conflicting reports (' + labels.join(' / ') + ')',
      claims: labels, source: sources.join(' / '), event: a.event || b.event, kind: Math.max(a.kind, b.kind),
      observed: Math.max(a.observed || 0, b.observed || 0) || null, part: null });
  }
  // The current word on each player from a pile of reports, plus what changed against an earlier answer.
  function availability(records, was) {
    var by = {}; var bad = 0;
    (records || []).forEach(function (raw) { var r = availRecord(raw); if (!r) { bad++; return; } var k = (r.team || '') + '|' + (r.id || r.name.toLowerCase()); var prev = by[k];
      if (prev && prev.key === r.key && prev.reported === r.reported &&
          !(prev.event && r.event && prev.event !== r.event) && r.source && prev.source) {
        var confirmations = prev.confirmations || [{ source: prev.source, at: prev.observed }];
        if (confirmations.every(function (x) { return x.source !== r.source; })) {
          prev.confirmations = confirmations.concat({ source: r.source, at: r.observed });
          prev.event = prev.event || r.event;
          prev.observed = Math.max(prev.observed || 0, r.observed || 0) || null;
        }
        return;
      }
      var tie = availabilityTie(prev, r); if (tie) by[k] = tie; else if (availTake(by[k], r)) by[k] = r; });
    var list = Object.keys(by).map(function (k) { return Object.assign({ k: k }, by[k]); });
    var prev = {}; ((was && was.list) || []).forEach(function (r) { prev[r.k] = r; });
    list.forEach(function (r) { var p = prev[r.k]; r.change = !p ? null : p.key === r.key ? null : { was: p.key, wasLabel: p.label, back: (p.key === 'out' || p.key === 'inactive' || p.key === 'doubtful' || p.key === 'questionable' || p.key === 'exit') && (r.key === 'active' || r.key === 'returned') }; });
    return { list: list, unreadable: bad };
  }
  var MISSING = { out: 1, inactive: 1, exit: 1 };
  var isOut = function (r) { return !!r && MISSING[r.key] === 1; };
  // May a signal that depends on a team's line-up go ahead? Not when the report is absent, partial, undated or old,
  // and not when the starting quarterback's status is not confirmed either way.
  function lineupKnown(o) {
    o = o || {}; var why = [];
    if (!o.covered) why.push('report'); if (o.partial) why.push('partial'); if (!has(o.at)) why.push('undated'); else if (has(o.now) && o.now - o.at > (has(o.maxAge) ? o.maxAge : 6 * 3600)) why.push('old');
    if (o.needQb && o.qb !== 'active' && o.qb !== 'out' && o.qb !== 'inactive') why.push('quarterback');
    return { ok: why.length === 0, why: why };
  }

  // ---------- 12. questions worth watching (NFL) ----------
  var ord = function (n) { return n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd', 'th', 'th', 'th', 'th', 'th', 'th'][n % 10]); };
  // A season rank, said so nobody has to guess which end is good.
  function rankText(rank, of) { return has(rank) && has(of) && rank >= 1 && rank <= of ? ord(rank) + ' of ' + of : null; }
  // Short, fixed-form prompts built from facts on the page. Each has what was observed, what it could plausibly mean,
  // what to look at next and what would count against it. They are questions about a matchup, not a team's plan.
  // ctx: { a: {name, ranks}, b: {...}, n (teams ranked), week, out: [{ side, unit, name, label }], sit: field() result,
  //        down, dist, live, period, clock, margin: comeback(), stats: { a: {...}, b: {...} } }
  function questions(ctx) {
    var out = []; if (!ctx || !ctx.a || !ctx.b) return out; var n = ctx.n || 32;
    var the = function (T) { return /^[A-Z]{2,4}$/.test(T.name) ? T.name : 'the ' + T.name; }; var The = function (T) { var t = the(T); return t.charAt(0).toUpperCase() + t.slice(1); }; // "the Chiefs", but "KC"
    var push = function (q) { out.push(q); };
    var missing = function (side, unit) { return (ctx.out || []).filter(function (x) { return x.side === side && x.unit === unit; }); };
    var names = function (l) { return l.slice(0, 2).map(function (x) { return x.name + ' (' + x.label.toLowerCase() + ')'; }).join(', ') + (l.length > 2 ? ' and ' + (l.length - 2) + ' more' : ''); };
    if (ctx.live && ctx.down === 4 && ctx.sit && ctx.sit.ok) {
      var o = ctx.sit.poss; push({ id: 'fourth', w: 100, q: 'Fourth and ' + (ctx.sit.goal ? 'goal' : ctx.dist) + ': go for it, kick or punt?',
        obs: The(ctx[o]) + ' face fourth down ' + ctx.sit.toGoal + ' yards from the goal line.',
        effect: 'A conversion keeps the ball. A failed try or a punt hands it over, at this spot or further back. A field goal from here would be about a ' + (ctx.sit.toGoal + 17) + '-yard kick.',
        check: 'Which unit comes onto the field, and the score and clock when it does.', counter: 'A penalty before the snap changes the distance and can change the choice.' });
    }
    if (ctx.live && ctx.margin && ctx.margin.ok && !ctx.margin.tied && has(ctx.period) && ctx.period >= 4) {
      var tr = ctx.margin.trailing; push({ id: 'clock', w: ctx.margin.oneScore ? 90 : 55, q: 'Can ' + the(ctx[tr]) + ' get the ' + (ctx.margin.scores === 1 ? 'one score' : ctx.margin.scores + ' scores') + ' they need?',
        obs: The(ctx[tr]) + ' trail by ' + ctx.margin.margin + ': ' + ctx.margin.toTie + ' to tie, ' + ctx.margin.toLead + ' to lead.' + (has(ctx.timeouts && ctx.timeouts[tr]) ? ' They have ' + ctx.timeouts[tr] + ' timeout' + (ctx.timeouts[tr] === 1 ? '' : 's') + '.' : ' Timeouts are not in this feed.'),
        effect: 'A team that is behind late tends to throw more because of the clock, not because the run stopped working.',
        check: 'Who has the ball, the down, and how the clock stops.', counter: 'A stop on third down may still be followed by a fourth-down try.' });
      // Running the clock out is only said from the downs and timeouts themselves, never from the clock alone.
      var kn = ctx.kneel; if (kn && kn.known && kn.can) push({ id: 'kneel', w: 95, q: 'Can ' + the(ctx[ctx.margin.leader]) + ' run the clock out from here?',
        obs: The(ctx[ctx.margin.leader]) + ' have the ball with ' + kn.kneels + ' snap' + (kn.kneels === 1 ? '' : 's') + ' before fourth down, and those can use up about ' + kn.burn + ' seconds. ' + kn.clock + ' are left.',
        effect: 'By the count of downs and timeouts, kneeling would end it. That is arithmetic on what the feed reports, not a ruling.',
        check: 'That the timeouts and the down shown here are still right at the snap.', counter: 'A penalty, a fumbled snap or a timeout the feed has not caught up with changes the count.' });
    }
    [['a', 'b'], ['b', 'a']].forEach(function (p) {
      var O = ctx[p[0]]; var D = ctx[p[1]]; var or = O.ranks || {}; var dr = D.ranks || {};
      var ol = missing(p[0], 'Offensive line'); var df = missing(p[1], 'Defensive front'); var db = missing(p[1], 'Defensive backs'); var sk = missing(p[0], 'Skill');
      if (has(or.offPassRank) && has(dr.defPassRank)) {
        var gapP = dr.defPassRank - or.offPassRank; push({ id: 'pass-' + p[0], w: 30 + Math.abs(gapP) + (ol.length ? 25 : 0) + (db.length ? 15 : 0), q: 'Can ' + the(O) + ' quarterback get time to throw?',
          obs: The(O) + ' pass offence is ' + rankText(or.offPassRank, n) + ', against ' + the(D) + ' pass defence at ' + rankText(dr.defPassRank, n) + ' (1st is strongest)' + (ol.length ? '. Missing on the line: ' + names(ol) : '') + (db.length ? '. Missing in ' + the(D) + ' secondary: ' + names(db) : '') + '.',
          effect: ol.length ? 'A missing lineman can leave less time for the deeper routes.' : 'The better unit over a season does not decide any one drive.',
          check: 'Quick completions and extra blockers kept in. Measured pressure and time to throw are not in this feed.', counter: 'Sacks alone do not measure pressure, and a short passing game can cover for a line.' });
      }
      if (has(or.offRushRank) && has(dr.defRushRank)) {
        var gapR = dr.defRushRank - or.offRushRank; var rs = ctx.stats && ctx.stats[p[0]];
        push({ id: 'run-' + p[0], w: 28 + Math.abs(gapR) + (ol.length ? 20 : 0) + (df.length ? 15 : 0) + (rs && has(rs.rushAtt) && rs.rushAtt >= 8 ? 10 : 0), q: 'Can ' + the(O) + ' run on early downs?',
          obs: The(O) + ' run offence is ' + rankText(or.offRushRank, n) + ', against ' + the(D) + ' run defence at ' + rankText(dr.defRushRank, n) + ' (1st is strongest)' + (rs && has(rs.rushAtt) && has(rs.rushYds) ? '. This game: ' + rs.rushYds + ' yards on ' + rs.rushAtt + ' carries' : '') + (ol.length ? '. Missing on the line: ' + names(ol) : '') + (df.length ? '. Missing up front for ' + the(D) + ': ' + names(df) : '') + '.',
          effect: 'Runs that gain little on first and second down leave long third downs, which narrow the choices.',
          check: 'Third-down distance, and carries by count. Scrambles and kneel-downs are inside the team total here.', counter: 'One long run can lift an average that the other carries do not support.' });
      }
      if (sk.length || db.length) push({ id: 'cover-' + p[0], w: 26 + sk.length * 6 + db.length * 6, q: 'Who gets the targets ' + (sk.length ? 'with ' + sk[0].name + ' out' : 'against a short-handed secondary') + '?',
        obs: (sk.length ? The(O) + ' are without ' + names(sk) + '. ' : '') + (db.length ? The(D) + ' are without ' + names(db) + '.' : ''),
        effect: 'An absence moves targets and matchups to someone else. Who, and how well it works, is not known in advance.',
        check: 'Targets by player as the game goes. Routes, snap shares and coverages are not in this feed.', counter: 'The replacement is not named here unless a depth chart confirms it.' });
      var st = ctx.stats && ctx.stats[p[0]];
      if (st && has(st.rzTrips) && st.rzTrips > 0) push({ id: 'finish-' + p[0], w: 35 + (st.rzTrips - (st.rzTd || 0)) * 12 + (ctx.red === p[0] ? 40 : 0), q: 'Can ' + the(O) + ' finish drives inside the 20?',
        obs: The(O) + ': ' + (st.rzTd || 0) + ' touchdown' + ((st.rzTd || 0) === 1 ? '' : 's') + ' on ' + st.rzTrips + ' red-zone trip' + (st.rzTrips === 1 ? '' : 's') + ' so far.',
        effect: 'A drive that ends in three instead of seven shows up as a score and as a missed chance at once.',
        check: 'Points per trip by count. ' + st.rzTrips + ' trip' + (st.rzTrips === 1 ? ' is' : 's are') + ' a small sample.', counter: 'A turnover or a penalty ends a trip without saying anything about the play calls.' });
    });
    out.sort(function (x, y) { return y.w - x.w || (x.id < y.id ? -1 : 1); });
    return out;
  }

  // ---------- 13. the price someone could get ----------
  // The price for a number of contracts right now, from the top of the book only (that is all the board carries).
  // side 'sell' hits the bid, 'buy' lifts the ask. More than is shown at that price: the rest is unknown, not free.
  function fillable(o) {
    o = o || {}; var side = o.side === 'buy' ? 'buy' : 'sell'; var bid = num(o.bid); var ask = num(o.ask); var qty = num(o.qty);
    if (o.closed) return { ok: false, why: 'closed' }; if (o.wrongSide) return { ok: false, why: 'wrong-side' };
    if (!has(o.at) || !has(o.now)) return { ok: false, why: 'undated' };
    if (o.at > o.now + 5) return { ok: false, why: 'future' };
    if (o.now - o.at > (has(o.maxAge) ? o.maxAge : 45)) return { ok: false, why: 'stale', age: o.now - o.at };
    if (bid !== null && ask !== null && bid >= ask) return { ok: false, why: 'crossed' };
    var px = side === 'sell' ? bid : ask; var size = num(side === 'sell' ? o.bidSize : o.askSize);
    if (px === null || px <= 0 || px >= 1) return { ok: false, why: side === 'sell' ? 'no-bid' : 'no-ask' };
    if (size !== null && size < 1) return { ok: false, why: 'zero-size' };
    if (qty === null || qty <= 0) return { ok: true, price: px, size: size, qty: null, partial: false, depth: size === null ? 'unknown' : 'top' };
    if (size === null) return { ok: true, price: px, size: null, qty: null, want: qty, partial: null, depth: 'unknown' }; // a price, but for how many is not known
    return { ok: true, price: px, size: size, qty: Math.min(qty, Math.floor(size)), want: qty, partial: qty > size, depth: 'top' };
  }
  // Buy now and sell now, for the same number, after the fee both ways. Only with both prices, both sizes and a fee
  // rule in hand, for the part of the order the visible sizes cover.
  function roundTrip(o) {
    o = o || {}; var buy = fillable(Object.assign({}, o, { side: 'buy' })); var sell = fillable(Object.assign({}, o, { side: 'sell' }));
    if (!buy.ok) return { ok: false, why: buy.why }; if (!sell.ok) return { ok: false, why: sell.why };
    if (typeof o.fee !== 'function') return { ok: false, why: 'fee' }; if (buy.qty === null || sell.qty === null) return { ok: false, why: 'depth' };
    var n = Math.min(buy.qty, sell.qty); if (n <= 0) return { ok: false, why: 'depth' };
    var cost = n * buy.price + o.fee(buy.price, n); var back = n * sell.price - o.fee(sell.price, n);
    return { ok: true, qty: n, partial: n < o.qty, cost: cost, back: back, loss: cost - back, per: (cost - back) / n };
  }

  // ---------- 14. large wallets ----------
  // The average price of fills of ONE outcome, weighted by shares: 100 at 20c and 100 at 80c is 50c. Fills of two
  // different outcomes are two positions; they are not blended into one price.
  function vwap(fills) {
    var list = (fills || []).filter(function (f) { return f && has(f.shares) && f.shares > 0 && has(f.price) && f.price >= 0 && f.price <= 1; });
    if (!list.length || list.length !== (fills || []).length) return { ok: false, why: list.length ? 'unreadable' : 'none' };
    var tok = str(list[0].token); if (!tok) return { ok: false, why: 'token' };
    for (var i = 0; i < list.length; i++) if (str(list[i].token) !== tok) return { ok: false, why: 'mixed' };
    var sh = 0; var cost = 0; list.forEach(function (f) { sh += f.shares; cost += f.shares * f.price; });
    return { ok: true, price: cost / sh, shares: sh, cost: cost, token: tok };
  }
  // A trade is not a position, and a position change is not the exposure that is left. From what a wallet held in one
  // outcome before and after, and what it holds in the opposite outcome, say which of these happened. Anything not
  // read (an unmapped token, a page of holdings that did not come, a missing price) makes the answer "incomplete":
  // never a clean direction.
  function positionChange(o) {
    o = o || {}; if (o.mapped === false) return { kind: 'unknown', why: 'mapping' };
    if (o.complete === false) return { kind: 'incomplete', why: 'pages' };
    var b = num(o.before); var a = num(o.after); if (b === null || a === null || b < 0 || a < 0) return { kind: 'incomplete', why: 'holdings' };
    var dust = has(o.dust) ? o.dust : 0.01; var d = a - b; var opp = o.opp; var out = { before: b, after: a, change: d };
    if (opp === undefined) return Object.assign(out, { kind: 'incomplete', why: 'other-leg' }); // the other outcome was not looked at
    if (opp !== null && (!has(opp.after) || opp.after < 0)) return Object.assign(out, { kind: 'incomplete', why: 'other-leg' });
    var oa = opp === null ? 0 : opp.after;
    if (Math.abs(d) < dust) return Object.assign(out, { kind: 'none' });
    if (d < 0) return Object.assign(out, { kind: a < dust ? 'exit' : 'reduction' });
    if (oa >= dust) return Object.assign(out, { kind: 'offset', oppShares: oa, net: a - oa }); // both outcomes held: the legs are shown, not netted into a direction
    if (o.priced === false) return Object.assign(out, { kind: 'increase', priced: false });
    return Object.assign(out, { kind: 'increase' });
  }
  // A share of something. No answer when the whole is missing, zero or negative, or the part is not a number.
  function shareOf(part, whole) { part = num(part); whole = num(whole); return part === null || whole === null || whole <= 0 || part < 0 ? null : part / whole; }
  // How much of a group's total the largest member is. Only positive values count as a share of a positive total.
  function concentration(values) {
    var pos = (values || []).map(num).filter(function (v) { return v !== null && v > 0; }); var sum = 0; pos.forEach(function (v) { sum += v; });
    if (!pos.length || sum <= 0) return { ok: false, n: (values || []).length, why: 'no-positive-total' };
    var top = Math.max.apply(null, pos); return { ok: true, n: (values || []).length, counted: pos.length, top: top, sum: sum, share: top / sum };
  }

  // The wallet scan for ONE game, as three separate things (the fourth, the saved record, is not in the scan at all):
  //   flow      dollars bought or sold in the scan's window, net of the other direction on the same outcome;
  //   change    the net change in shares over the same window: the direction, whatever the dollars say;
  //   exposure  what the wallet is seen to hold on the game now, both outcomes, with whether that is the whole of it.
  // Each row keeps them apart, because each answers a different question and one is easily read as another. A wallet
  // whose position could not be read whole never gets a direction here: it gets "not read" or "known so far".
  // o.scan: the /api/alerts answer, or null when it has not loaded. o.event: this game's Kalshi event. o.cat: the
  // scan's name for the sport ('NFL'). o.now: seconds. Nothing in the scan is tied to this game by name or by guess:
  // only alerts the server itself matched to this event (a.ref.event) are this game's.
  var WALLET_STALE = 600; // seconds: the scan is run every five minutes, so past ten it has missed one
  function walletView(o) {
    var sc = o && o.scan; if (!sc || !Array.isArray(sc.alerts) || sc.off) return { ok: false, why: sc && sc.off ? 'off' : 'not-loaded' }; // off: an answer that says there is no scan behind it
    var now = num(o.now); var at = sc.asOf ? Date.parse(sc.asOf) / 1000 : NaN; var age = now !== null && isFinite(at) ? Math.max(0, now - at) : null;
    var n = function (x) { return num(x) !== null ? x : null; }; var cnt = function (x) { return num(x) !== null && x > 0 ? x : 0; };
    var cov = { wallets: n(sc.wallets), whole: Array.isArray(sc.ok) ? sc.ok.length : null, failed: cnt(sc.failed), partial: cnt(sc.partial), unread: cnt(sc.unread), withheld: cnt(sc.withheld) };
    cov.complete = !(cov.failed || cov.partial || cov.unread); // every wallet's window and holdings were read whole this time
    var mine = []; var unmatched = 0; var ev = o.event || null;
    sc.alerts.forEach(function (a) { if (!a) return; if (ev && a.ref && a.ref.event === ev) mine.push(a); else if (o.cat && a.cat === o.cat && !(a.ref && a.ref.event)) unmatched++; });
    var partialWallets = new Set(sc.alerts.filter(function (a) { return a && a.bookPartial; }).map(function (a) { return a.w || a.whale || a.id; }));
    if (partialWallets.size) {
      cov.complete = false;
      cov.incompleteBooks = partialWallets.size;
      if (Array.isArray(sc.ok)) cov.whole = sc.ok.filter(function (id) { return !partialWallets.has(id); }).length;
    }
    var rows = [];
    mine.forEach(function (a) {
      var maker = a.maker && a.maker.is ? a.maker.kind || 'maker' : null;
      var flow = a.sell ? { dir: 'sold', usd: n(a.sold), price: n(a.price), outcome: a.outcome || null, kind: a.kind || 'trim', to: a.to || null } : { dir: 'bought', usd: n(a.added), price: n(a.paid), outcome: a.outcome || null, lighter: !!a.quiet };
      var change = num(a.shares) === null ? null : { shares: a.sell ? -Math.abs(a.shares) : a.shares, outcome: a.outcome || null };
      var exp;
      if (a.sell) exp = a.heldShares === null || a.heldShares === undefined ? { read: false, why: 'holdings' } : { read: true, afterSale: true, shares: a.heldShares, dust: !!a.dust, cost: n(a.left), outcome: a.outcome || null };
      else if (a.net && a.lean !== 'unknown' && num(a.net.for) !== null && num(a.net.against) !== null) exp = { read: true, 'for': a.net['for'], against: a.net.against, lean: a.lean || a.net.lean || null, outcome: a.outcome || null, other: a.other || null, whole: !a.bookPartial, legs: Array.isArray(a.net.legs) ? a.net.legs.length : 0, cost: n(a.stake), price: n(a.cur) };
      else exp = { read: false, why: a.lean === 'unknown' ? 'legs' : 'holdings' };
      // The leading holding is not necessarily the outcome bought. Group shares
      // are relative exposure, never the change in one token.
      var adds = a.grouped && a.net && Array.isArray(a.net.adds) && a.net.adds.length ? a.net.adds : [null];
      adds.forEach(function (leg, i) {
        var purchase = leg ? { dir: 'bought', usd: n(leg.usd), price: n(leg.paid), outcome: leg.outcome || null, lighter: !a.bookPartial && !!a.quiet } : flow;
        // A single, unopposed add from the previous API has its shares on the group.
        // Never infer one token's change by dividing rounded dollar amounts.
        var only = leg && adds.length === 1 && leg.outcome === a.outcome && !a.net.both && !a.quiet;
        var delta = leg ? (n(leg.shares) === null ? (only ? change : null) : { shares: leg.shares, outcome: leg.outcome || null }) : change;
        if (!leg && a.grouped && (a.quiet || (a.net && a.net.both))) {
          purchase = Object.assign({}, flow, { outcome: null, lighter: false });
          delta = null;
        }
        if (a.bookPartial && exp.lean !== 'hedged') exp.lean = null;
        rows.push({ id: a.id, who: a.whale || 'A tracked wallet', maker: maker, at: n(leg && has(leg.last) ? leg.last : (adds.length === 1 ? a.last : null)), flow: purchase, change: delta, exposure: exp, repeatedExposure: i > 0 });
      });
    });
    return { ok: true, at: isFinite(at) ? at : null, age: age, stale: age === null || age > WALLET_STALE, window: n(sc.minutes), floor: { add: n(sc.minAdd), stake: n(sc.minStake) }, coverage: cov, rows: rows, unmatched: unmatched, listed: !!ev };
  }

  // ---------- 15. the other sports, in their own terms ----------
  // What the top of the game says, and what this feed cannot say. Nothing that is not confirmed is filled in.
  function nbaTop(g) {
    var out = { lines: [], missing: [] }; if (!g) return out;
    if (g.state === 'live') { if (g.text) out.lines.push(g.text); out.missing.push('Possession, fouls and the bonus are not in the scoreboard feed.'); }
    if (g.state === 'live' && g.run && has(g.run.n) && g.run.n >= 3 && g.run.confirmed) out.lines.push(g.run.text);
    else if (g.state === 'live') out.missing.push('A run is only called from the play list, which loads with the game.');
    return out;
  }
  // points: ['40', '30'] in a/b order. A break point is the receiver one point from the game; nothing is called when
  // the server, the points or the set score are missing, or in a tie-break (where "40" does not exist).
  function tennisTop(m) {
    var out = { lines: [], missing: [], flags: [] }; if (!m) return out;
    if (m.ended || m.walkover || m.retired) { out.flags.push(m.retired ? 'retired' : m.walkover ? 'walkover' : 'ended'); out.lines.push(m.retired ? 'Ended by retirement.' : m.walkover ? 'Walkover: not played.' : 'Finished.'); return out; }
    if (m.conflict) { out.flags.push('conflict'); out.missing.push('Two sources disagree about this match. Nothing is called until they agree.'); return out; }
    var sets = m.sets; var cur = Array.isArray(sets) && sets.length ? sets[sets.length - 1] : null;
    if (!cur || !has(cur[0]) || !has(cur[1])) { out.missing.push('No set score from the scoreboard.'); return out; }
    var tb = cur[0] === 6 && cur[1] === 6; if (tb) out.flags.push('tiebreak');
    if (cur[0] === 0 && cur[1] === 0 && sets.length > 1) out.flags.push('set-start');
    if (m.server !== 'a' && m.server !== 'b') { out.missing.push('Who is serving is not known.'); return out; }
    var pts = m.points; if (!Array.isArray(pts) || pts.length !== 2) { out.missing.push('No point score.'); return out; }
    var val = function (p) { var s = up(p); return s === 'AD' || s === 'A' ? 4 : s === '40' ? 3 : s === '30' ? 2 : s === '15' ? 1 : s === '0' || s === 'LOVE' ? 0 : null; };
    var rk = m.server === 'a' ? 'b' : 'a';
    if (!tb) {
      var sv = val(pts[m.server === 'a' ? 0 : 1]); var rv = val(pts[rk === 'a' ? 0 : 1]);
      if (sv === null || rv === null) { out.missing.push('The point score could not be read.'); return out; }
      var isGamePoint = function (x, y) { return (x === 3 && y < 3) || (x === 4 && y === 3); };
      var receiver = isGamePoint(rv, sv);
      if (receiver) out.flags.push('break-point');
      if ((m.bestOf === 3 || m.bestOf === 5) && (receiver || isGamePoint(sv, rv))) {
        var side = receiver ? rk : m.server, i = side === 'a' ? 0 : 1;
        var needed = (m.bestOf + 1) / 2, wins = [0, 0];
        var valid = sets.slice(0, -1).every(function (set) {
          if (!Array.isArray(set) || !set.every(Number.isInteger) || set.length !== 2) return false;
          var high = Math.max(set[0], set[1]), low = Math.min(set[0], set[1]);
          if (!((high === 6 && low >= 0 && low <= 4) || (high === 7 && (low === 5 || low === 6)))) return false;
          return ++wins[set[0] > set[1] ? 0 : 1] < needed;
        });
        var canFinish = (cur[i] === 5 && cur[1 - i] >= 0 && cur[1 - i] <= 4) || (cur[i] === 6 && cur[1 - i] === 5);
        if (valid && Number.isInteger(cur[1 - i]) && canFinish && wins[i] === needed - 1) {
          out.matchSide = side;
          out.flags.push('match-point');
        }
      }
    }
    return out;
  }
  // rounds: scheduled length. Activity counts are shown as counts; they are not a scorecard.
  function ufcTop(f) {
    var out = { lines: [], missing: [], flags: [] }; if (!f) return out;
    var res = str(f.result).toLowerCase();
    if (/draw/.test(res)) { out.flags.push('draw'); out.lines.push('Draw: neither fighter won.'); return out; }
    if (/no contest|overturn/.test(res)) { out.flags.push('no-contest'); out.lines.push(/overturn/.test(res) ? 'Result overturned.' : 'No contest.'); return out; }
    if (f.state === 'live') {
      if (has(f.round) && has(f.rounds)) out.lines.push('Round ' + f.round + ' of ' + f.rounds); else if (has(f.round)) { out.lines.push('Round ' + f.round); out.missing.push('Scheduled length not known.'); } else out.missing.push('The round is not known.');
      out.missing.push("Strike and control counts are not judges' scores.");
    }
    return out;
  }

  return {
    gameKey: gameKey, marketKey: marketKey, resolveSide: resolveSide, stamp: stamp, ageOf: ageOf, accept: accept,
    walletView: walletView, WALLET_STALE: WALLET_STALE, kickoffET: kickoffET, dayET: dayET, cutAt: cutAt, GAME_SPAN: GAME_SPAN, parseLine: parseLine, cover: cover, needMargin: needMargin, total: total, totals: totals, regulation: regulation, threshold: threshold, thresholds: thresholds, coherent: coherent,
    scenario: scenario, allowed: allowed, step: step, scenarioStale: scenarioStale,
    field: field, comeback: comeback, kneel: kneel, tier: tier, boardOrder: boardOrder,
    snapshot: snapshot, seenOpen: seenOpen, seenMerge: seenMerge, seenMark: seenMark, since: since, topChange: topChange, SEEN: { gap: SEEN_GAP, keep: SEEN_KEEP, max: SEEN_MAX, long: SEEN_LONG },
    okQuote: okQuote, thin: thin, timeline: timeline, around: around,
    club: club, index: index, series: series, form: form,
    unitOf: unitOf, statusKey: statusKey, availRecord: availRecord, availTake: availTake, availabilityTie: availabilityTie, availability: availability, isOut: isOut, lineupKnown: lineupKnown, STATUS: STATUS,
    rankText: rankText, ord: ord, questions: questions,
    fillable: fillable, roundTrip: roundTrip, vwap: vwap, positionChange: positionChange, shareOf: shareOf, concentration: concentration,
    nbaTop: nbaTop, tennisTop: tennisTop, ufcTop: ufcTop,
  };
});
