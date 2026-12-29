// Checks for the game desk end to end: made-up feed answers (scripts/fixtures/sfkc.js) go through the real server code
// (lib/sports.js, lib/desk.js), and its answers go through the real page (assets/app.js, assets/desk.js) on the fake
// browser in scripts/harness.js. Offline. No live feed, no real price, no notification. The sample game's final score
// and totals are the dated facts of San Francisco at Kansas City, 27 December 2026; everything else is made up, and
// none of it says anything about how well anything here predicts anything. Run with `npm test`.
'use strict';
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const { root, withLibs, page } = require('./harness.js'); const F = require('./fixtures/sfkc.js');
const G = require(path.join(root, 'assets', 'game.js'));
const results = [];
const check = async (name, fn) => { try { await fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /desk-checks/.test(l))); } };
const eq = assert.deepStrictEqual;
const AT = { pre: F.KICK - 7200, live: F.KICK + 57 * 60, final: F.KICK + 4 * 3600 };
// Everything the page would ask the server for one moment of the sample game, built by the server code itself.
async function build(phase, o, fetchOpts) {
  const real = global.fetch; global.fetch = F.fetchStub(fetchOpts); const A = { phase, at: (o && o.at) || AT[phase] };
  try {
    await withLibs(Object.assign({ now: () => A.at * 1000 }, F.net(Object.assign({ phase }, o || {}))), async (lib) => {
      A.board = await lib('sports').board('nfl'); A.desk = await lib('desk').game('nfl', F.ID).catch((e) => ({ error: e.message })); A.deskB = A.desk.error ? A.desk : await lib('desk').game('nfl', F.ID, 'b');
      A.hist = await lib('desk').history('nfl', F.ID); A.detail = A.board.games.length ? await lib('sports').detail('nfl', F.EV).catch((e) => ({ error: e.message })) : null;
    });
  } finally { global.fetch = real; }
  for (const k of ['board', 'desk', 'deskB', 'hist', 'detail']) if (A[k] && A[k].asOf) A[k].asOf = new Date(A.at * 1000).toISOString();
  return A;
}
// The page, answering from one built moment. S.A can be swapped for a later moment between refreshes.
function open(A, popts) {
  const S = { A, calls: [] };
  const api = (u, pg) => { const q = u.searchParams; S.calls.push(u.pathname + u.search); const now = new Date(pg.now).toISOString(); // pg: the page is handed in, because its first requests go out while it is still being built
    if (u.pathname === '/api/sports' && q.get('league') === 'nfl') { if (q.get('view') === 'history') return S.A.hist; if (q.has('game')) return q.get('game') === F.ID ? (q.get('side') === 'b' && !S.A.desk.error ? Object.assign({}, S.A.desk, { path: S.A.deskB.path }) : S.A.desk) : { error: 'This game could not be found on the scoreboard.' }; if (q.has('event')) return S.A.detail || { error: 'This game is no longer listed on Kalshi. It has probably settled.' }; return S.A.board; }
    if (u.pathname === '/api/sports') return { asOf: now, games: [], extra: [], watch: [] };
    if (u.pathname === '/api/scan') return { asOf: now, matches: S.tennis || [] };
    return { asOf: now, alerts: [], off: true }; };
  const P = page(Object.assign({ api, now: A.at * 1000 }, popts || {})); P.S = S; return P;
}
const byClass = (box, c) => box.all.filter((e) => String(e.className || '').split(' ').indexOf(c) >= 0);
const text = (box, c) => byClass(box, c).map((e) => e.textContent).join(' | ');
const fold = (P, k) => P.els.gDesk.all.find((e) => e.tagName === 'DETAILS' && e.dataset.k === 'gd-' + k);
const openFold = async (P, k) => { const f = fold(P, k); f.open = true; f.fire('toggle'); await P.drain(); return f; };
const tick = async (P, ms) => { for (const t of [...P.intervals.values()]) if (t.ms === ms) t.f(); await P.drain(); };

(async () => {
  // ================================================================ the server
  await check('G4/G3 sample game, after the final: the dated facts come out of the feed-shaped answers, with counts beside rates', async () => {
    const A = await build('final'); const d = A.desk;
    eq([d.state, d.status, d.a.abbr, d.a.score, d.b.abbr, d.b.score, d.replay], ['final', 'final', 'SF', 9, 'KC', 20, true]);
    const sf = d.stats.a; eq([sf.rushYds, sf.rushAtt, sf.turnovers, sf.rzTd, sf.rzTrips, sf.rz.points], [37, 16, 3, 0, 2, 3], '37 rushing yards on 16 carries, three turnovers, no touchdown on two red-zone trips, three points from them');
    eq(sf.rz.closest, [1, 2], 'both trips got inside the three'); eq(sf.rz.results, ['FG', 'INT']); eq(sf.rzFrom, 'box');
    eq([sf.rz.trips, sf.rz.td], [sf.rzTrips, sf.rzTd], 'the play list and the box score agree on the count');
    // the opening drive: a score and a failed chance, shown together
    const d1 = d.drives.list[0]; eq([d1.side, d1.result, d1.score, d1.td, d1.rz, d1.closest, d1.points], ['a', 'FG', true, false, true, 1, 3], 'reached the one and settled for three');
    eq(d.drives.list.filter((x) => x.side === 'a' && /INT|FUMBLE/.test(x.result)).length, 3);
    eq(d.plays.list.filter((p) => p.key === 'turnover').length, 3); assert.ok(d.plays.key < d.plays.list.length && d.plays.key > 0, 'key plays are a subset, with the denominator: ' + d.plays.key + ' of ' + d.plays.list.length);
    eq(d.plays.list.filter((p) => !p.t).length, 1, 'the one play the feed gave no time for has no time here either');
    eq(d.model.b, null); eq(d.model.why, 'not-live'); eq(d.sit, null, 'nothing live on a finished game');
  });
  await check('G4 pregame freeze: the season comparison for a game that has kicked off is the one from before it, and the history never counts the game', async () => {
    const pre = await build('pre'); const fin = await build('final');
    eq([fin.desk.ranks.ok, fin.desk.ranks.cut, fin.desk.ranks.through, fin.desk.week], [true, true, 15, 16], 'weeks 1 to 15 only');
    eq(fin.desk.ranks.a.g, 15); assert.notStrictEqual(fin.desk.ranks.a.offPass, pre.desk.ranks.a.offPass, 'the made-up week-16 row (a poor passing day) would have moved the figure: ' + pre.desk.ranks.a.offPass + ' with it, ' + fin.desk.ranks.a.offPass + ' without');
    eq(pre.desk.ranks.cut, false); eq(pre.desk.ranks.through, 16, 'before kick-off the file is simply the season so far');
    // history: identical before and after the final, because the game is not in it
    eq(fin.hist.series, pre.hist.series); eq(fin.hist.a, pre.hist.a);
    eq([fin.hist.series.all.aWins, fin.hist.series.all.bWins, fin.hist.series.all.streak.n, fin.hist.a.streak.n, fin.hist.a.streak.res, fin.hist.allTime, fin.hist.coverage.first], [3, 7, 5, 7, 'W', false, 2000]); // the excerpt used here starts in 2000; the whole file starts in 1999
    eq([fin.hist.series.atHome.n, fin.hist.series.last5.bWins, fin.hist.series.neutral.n, fin.hist.series.regular.n], [3, 5, 2, 8]); assert.ok(/This game is not counted/.test(fin.hist.cut));
  });
  await check('G4 people: the game-day list stands against the league report read after it; a return to active is kept; nothing is named as a replacement', async () => {
    const pre = await build('pre'); const live = await build('live'); const key = (d) => Object.fromEntries(d.people.a.map((r) => [r.name, r.key]));
    eq(key(pre.desk), { 'Mike Evans': 'out', 'Deebo Samuel Sr.': 'questionable', 'Dominick Puni': 'questionable', 'Deommodore Lenoir': 'doubtful', 'Dre Greenlaw': 'questionable' });
    eq(key(live.desk), { 'Mike Evans': 'inactive', 'Deebo Samuel Sr.': 'inactive', 'Dominick Puni': 'inactive', 'Deommodore Lenoir': 'inactive', 'Dre Greenlaw': 'active' }, 'the league report still says "questionable" and was read later: it does not undo the inactive list');
    const puni = live.desk.people.a.find((r) => r.name === 'Dominick Puni'); eq([puni.unit, puni.pos, puni.source, puni.roleBasis, typeof puni.reported], ['Offensive line', 'G', 'ESPN game summary', 'position', 'number']);
    eq(live.desk.people.a.find((r) => r.name === 'Deommodore Lenoir').unit, 'Defensive backs'); eq([pre.desk.people.gameDay.known, live.desk.people.gameDay.known, live.desk.people.depth.known], [false, true, false]);
    assert.ok(/90 minutes before kick-off/.test(pre.desk.people.gameDay.why), 'what a real feed would need is said');
    // a team the report does not cover is unknown, not healthy
    const none = await build('pre', { noPeople: true, noReport: true }); eq([none.desk.people.aCovered, none.desk.people.bCovered, none.desk.people.a.length], [false, false, 0]);
  });
  await check('G3 in play: the situation arrives field by field, the drive in progress is marked, and the estimate says what it does not know', async () => {
    const A = await build('live'); const d = A.desk; const row = A.board.games[0];
    eq(row.sit, { text: '2nd & Goal at KC 2', poss: '25', red: true, down: 2, dist: 2, spot: 'KC 2', to: { a: 2, b: 3 }, last: 'Run up the middle for 3 yards.', lastType: 'Rush', lastId: F.ID + '1017' });
    eq([row.a.id, row.a.abbr, row.b.id, row.b.abbr, row.key, row.espnId], ['25', 'SF', '12', 'KC', 'nfl:' + F.ID, F.ID]);
    const f = G.field(d.sit, d); eq([f.ok, f.poss, f.toGoal, f.goal, f.red], [true, 'a', 2, true, true]); eq([d.a.timeouts, d.b.timeouts], [2, 3]);
    eq(d.drives.list[d.drives.list.length - 1].live, true); eq(d.drives.list.filter((x) => !x.live).length, 4);
    eq(d.model.label, 'Score and clock estimate'); assert.ok(d.model.b > 0 && d.model.b < 1); eq(d.model.missing, ['who has the ball', 'down and distance', 'field position', 'timeouts']); eq(d.model.basis, 'Kalshi price before kick-off');
    eq([d.book.kind, d.book.line, d.book.text], ['closing', 1.5, 'SF -1.5'], 'after kick-off the line is the closing line, and is called that'); eq((await build('pre')).desk.book.kind, 'current');
    eq([d.times.scoreSource, d.times.score, d.times.quote], ['scoreboard', AT.live, AT.live]); assert.ok(d.path.ok && d.path.side === 'a' && d.path.ticker === F.TSF); eq(A.deskB.path.ticker, F.TKC, 'each team has its own market: the other side is its own history, not this one turned over');
    // before kick-off the board does not carry the whole situation, and a finished row has none
    eq((await build('pre')).board.games[0].sit, null);
  });
  await check('G8 teams listed the other way round by the feed: every side-dependent fact still belongs to the same team', async () => {
    const A = await build('live', { flip: true }); const d = A.desk;
    eq([d.a.abbr, d.a.score, d.b.abbr, d.b.score], ['SF', 6, 'KC', 10], 'visitors and home come from the feed\'s own home/away mark, not from position');
    eq(G.field(d.sit, d).poss, 'a'); eq(d.people.a.length, 5); eq(d.stats.a.rushAtt, 9); eq(d.drives.list[0].side, 'a'); eq(A.board.games[0].a.code, 'SF');
  });
  await check('G2/G1 a game with no market: still a game. No price, none borrowed, the plays and people still there, and a tested reason', async () => {
    const A = await build('final', { market: false }); eq([A.board.games.length, A.board.extra.length], [0, 1]); const x = A.board.extra[0];
    eq([x.event, x.espnId, x.state, x.a.score, x.b.score, x.a.ticker, x.a.ask], [null, F.ID, 'final', 9, 20, null, null]); eq(A.board.scores, true);
    const d = A.desk; eq([d.market.listed, d.market.why, d.market.a, d.path.ok, d.path.why, d.event], [false, 'not-listed', null, false, 'not-listed', null]); eq(d.drives.list.length, 12); eq(d.stats.a.rushYds, 37); eq(d.pre, null);
    // and one that is no longer on the scoreboard at all: read from the game's own summary
    const old = await build('final', { market: false, noEvent: true }); eq([old.board.extra.length, old.desk.state, old.desk.a.score, old.desk.b.score, old.desk.times.scoreSource, old.desk.sources.scoreboard], [0, 'final', 9, 20, 'summary', false]);
  });
  await check('G8 partial answers: a slow or missing source leaves its part out with a reason; nothing is filled in', async () => {
    let A = await build('live', { summaryDown: true }); let d = A.desk;
    eq([d.a.score, d.b.score, d.drives.ok, d.drives.why, d.plays.ok, d.stats.ok, d.sources.summary], [6, 10, false, 'none', false, false, false], 'the scoreboard row still gives the score');
    eq(d.people.a.length, 5, 'the league report still lists the players'); eq(d.people.gameDay.known, false);
    A = await build('live', { noDrives: true, noBox: true }); eq([A.desk.drives.why, A.desk.stats.why, A.desk.plays.list.length], ['none', 'none', 0]);
    A = await build('live', { pathDown: true }); eq([A.desk.path.ok, A.desk.path.why, A.desk.market.listed, A.desk.market.a.bid], [false, 'source', true, 0.31]);
    // the results archive does not load: no history, and no "as it stood before kick-off" can be promised, so the ranks are withheld
    A = await build('final', {}, { archiveDown: true }); eq([A.hist.ok, A.hist.why, A.desk.ranks.ok, A.desk.ranks.why, A.desk.week], [false, 'source', false, 'cutoff', null]);
    eq((await build('pre', {}, { archiveDown: true })).desk.ranks.ok, true, 'control: before kick-off the season so far is by definition pre-game');
    A = await build('final', {}, { effDown: true }); eq([A.desk.ranks.ok, A.desk.ranks.why], [false, 'source']);
    // nothing at all: a sentence, not a stack trace
    A = await build('final', { espnDown: true, market: false }); assert.ok(/could not be found on the scoreboard/.test(A.desk.error));
    await withLibs(F.net({}), async (lib) => { await assert.rejects(() => lib('desk').game('nfl', '12;drop'), /Unknown game/); await assert.rejects(() => lib('desk').game('xfl', '1'), /Unknown league/); eq((await lib('desk').history('nba', '1')).why, 'sport'); });
  });
  await check('G4 history: a game the archive does not have gets no history at all; a duplicated row is one game', async () => {
    const real = global.fetch; global.fetch = F.fetchStub();
    try { await withLibs(F.net({}), async (lib) => { const h = await lib('desk').history('nfl', '999999'); eq([h.ok, h.why, h.coverage.first], [false, 'not-in-archive', 2000]);
      const T = lib('desk')._test; const text = F.archiveText(); const lines = text.trim().split('\n'); const dup = T.parseArchive(lines.concat([lines.find((l) => /2026_16_SF_KC/.test(l))]).join('\n')); eq(dup.ix.n, T.parseArchive(text).ix.n, 'the final delivered twice is counted once');
      assert.throws(() => T.parseArchive('a,b\n1,2'), /columns/, 'a file without the columns is refused, not half-read'); eq(T.parseArchive(text).unplayed, 4, 'games not yet played are in the file and in no record'); }); } finally { global.fetch = real; }
  });
  await check('G3 efficiency file: a missing cell is missing (left out and counted), never zero', async () => {
    const real = global.fetch;
    try { global.fetch = F.fetchStub({ badCell: true }); await withLibs({ now: () => AT.pre * 1000 }, async (lib) => { const e = await lib('sports')._desk.nflStrength(); eq(e.gaps, 1); eq([e.by.DAL.offPass, e.by.DAL.plays.pass, e.by.DAL.offRush !== null], [null, 0, true], 'the passing cell said NA: Dallas has no passing figure, and its rushing figure is its own'); assert.ok(!('offPassRank' in e.by.DAL), 'and is not ranked on it'); eq(e.by.NYG.defPass, null); });
      global.fetch = async () => ({ ok: true, status: 200, text: async () => 'team,week\nSF,1' }); await withLibs({ now: () => AT.pre * 1000 }, async (lib) => { eq(await lib('sports')._desk.nflStrength(), null, 'a file without the columns it needs gives no ranks at all'); });
    } finally { global.fetch = real; }
  });
  await check('G5 sportsbook line on the server: the plus sign survives, and a line that cannot be placed is no line', async () => {
    await withLibs({}, async (lib) => { const p = lib('sports')._test.parseOdds;
      eq(p({ details: 'SF +3.5', overUnder: 44 }, 'KC', 'SF').line, -3.5, 'SF +3.5 with KC at home is KC -3.5; this used to come out as +3.5');
      eq(p({ details: 'KC -3.5', overUnder: 44 }, 'KC', 'SF').line, -3.5); eq(p({ details: 'SF -1.5', overUnder: 44 }, 'KC', 'SF').line, 1.5);
      const bare = p({ spread: -3.5, overUnder: 44 }, 'KC', 'SF'); eq([bare.line, bare.lineWhy, bare.total], [null, 'orientation', 44], 'a number with no team: the total is kept, the line is not guessed');
      eq(p({ spread: 3.5, overUnder: 44, homeTeamOdds: { favorite: true } }, 'KC', 'SF').line, -3.5); eq(p({ details: 'DAL -3', overUnder: 44 }, 'KC', 'SF').lineWhy, 'team-not-in-game'); eq(p({ details: 'KC -3.5', spread: 9, overUnder: 44 }, 'KC', 'SF').lineWhy, 'conflict'); });
  });
  await check('G2 price history: bid, ask and last trade are kept apart; a crossed or empty minute is not a point', async () => {
    const c = (t, b, a, last, vol) => ({ end_period_ts: t, yes_bid: { close_dollars: b }, yes_ask: { close_dollars: a }, price: { close_dollars: last }, volume_fp: vol });
    await withLibs({ kget: async () => ({ candlesticks: [c(120, '0.40', '0.42', '0.41', '5'), c(60, '0.50', '0.52', '0.47', '0'), c(180, '0.60', '0.55', '0.58', '3'), c(240, '0', '0', '0.5', '0'), c(300, null, '0.44', null, '0'), { end_period_ts: 'x' }] }) }, async (lib) => {
      const pts = await lib('desk')._test.quotePath({ series: 'S' }, 'T', 0, 999); eq(pts, [[60, 0.5, 0.52, null], [120, 0.4, 0.42, 0.41], [180, null, null, 0.58], [300, null, 0.44, null]], 'in time order; a last price only where something traded; the crossed minute keeps its trade and loses its quote; the empty minute is gone'); });
  });
  await check('G8 a kick-off the feed has moved: the start shown, the pre-game price and the price history all follow the corrected time, and the game is not in play on the old one', async () => {
    // 40 minutes after the first advertised start; the feed now says it starts an hour later than that first time.
    const at = F.KICK + 40 * 60; const moved = await build('pre', { at, kickShift: 3600 }); const d = moved.desk;
    eq([d.start, d.startSrc, d.state], [F.KICK + 3600, 'espn', 'upcoming'], 'the start is the scoreboard\'s corrected one, and the game has not started');
    eq(moved.board.games[0].start, F.KICK + 3600, 'the card on the board says the same'); eq(moved.board.games[0].state, 'upcoming');
    eq([d.sit, d.model.b, d.model.why], [null, null, 'not-live'], 'no field and no estimate for a game that is not being played');
    assert.ok(!d.path || !d.path.points || d.path.points.every((q) => q.t <= at), 'no quote from after "now"');
    eq(d.ranks.cut, false, 'and nothing was frozen at the old time: the comparison is still the current one');
    // Control, and the other direction: at the same moment with the start left alone, the feed's own "in play" is taken.
    const kept = await build('live', { at }); eq([kept.desk.start, kept.desk.state], [F.KICK, 'live']);
    // Rule level: what was looked at before the correction is compared on scores and state, so a moved start is not "a change in the game".
    let seen = G.seenOpen({}, at - 600); G.seenMark(seen, d.key, G.snapshot({ state: 'upcoming', a: d.a, b: d.b }, at - 600), at - 600, true);
    seen = G.seenOpen(seen, at - 500); G.seenMark(seen, d.key, G.snapshot({ state: 'upcoming', a: d.a, b: d.b }, at - 500), at - 500, true); // (a second look, so the next one is a return)
    seen = G.seenOpen(seen, at); const s = G.since(seen, d.key, G.snapshot({ state: d.state, a: d.a, b: d.b }, at), at); eq((s && s.changes) || [], [], 'nothing happened in the game');
  });
  await check('G8 a postponed game is not "about to start" and a cancelled one is not "final"', async () => {
    let A = await build('pre', { status: 'STATUS_POSTPONED', market: false }); eq([A.desk.status, A.board.extra[0].status], ['postponed', 'postponed']);
    A = await build('pre', { status: 'STATUS_CANCELED', market: false }); eq(A.desk.status, 'canceled');
    await withLibs({}, async (lib) => { const k = lib('sports')._desk.statusKind; eq([k({ state: 'in', name: 'STATUS_HALFTIME' }), k({ state: 'post', completed: true }), k({ state: 'post', completed: false }), k({ state: 'pre' }), k({ state: 'pre', description: 'Delayed' }), k({ name: 'STATUS_SUSPENDED' })], ['halftime', 'final', 'ended', 'scheduled', 'delayed', 'suspended']); });
  });
  await check('G6 wallets: the saved list counted by category reproduces the independent figures, and each share names its denominator', async () => {
    await withLibs({}, async (lib) => { const W = lib('desk').walletScreen;
      eq(['NFL', 'NBA', 'Tennis', 'MMA'].map((c) => { const r = W(c); return [r.passing, r.tracked, Math.round(r.topShare * 1000) / 10]; }), [[4, 43, 82.6], [4, 43, 66.4], [2, 43, 73.6], [1, 43, 100]]);
      eq([W('NFL').top, W('NFL').sum], [9070146, 10987306]); assert.ok(/Not live positions, not recent flow, not a forecast/.test(W('NFL').scope)); eq([W('Curling').passing, W('Curling').topShare], [0, null], 'no wallets: no ratio'); });
  });
  await check('G7 basketball: the play list gives a run only when every basket carries its score; the box score gives counts, and possessions are called an estimate', async () => {
    await withLibs({}, async (lib) => { const T = lib('desk')._test; const teams = { a: { id: '1', abbr: 'BOS' }, b: { id: '2', abbr: 'NYK' } };
      const pl = (id, team, a, b, o) => Object.assign({ id, team: { id: team }, awayScore: a, homeScore: b, scoringPlay: true, scoreValue: 2, period: { number: 3 }, clock: { displayValue: '5:00' }, text: 'Made shot', wallclock: '2026-12-27T01:0' + (id % 10) + ':00Z' }, o || {});
      const plays = T.readPlays({ plays: [pl(1, '1', 60, 58), pl(2, '2', 60, 60), pl(3, '1', 62, 60), pl(4, '1', 65, 60, { scoreValue: 3 }), pl(5, '1', 67, 60)] }, teams);
      eq([plays.ok, plays.list.length, plays.list[0].side, plays.list[3].pts], [true, 5, 'a', 3]); eq(T.run(plays.list), { side: 'a', pts: 7, baskets: 3, since: plays.list[2].t }, 'seven unanswered on three baskets');
      eq(T.run(plays.list.slice(0, 2)), { side: 'b', pts: 2, baskets: 1, since: plays.list[1].t }); eq(T.run(plays.list.slice(0, 1)), null); eq(T.readPlays({}, teams), { ok: false, why: 'none', list: [] });
      const st = (n, v) => ({ name: n, displayValue: v }); const box = T.readStats({ boxscore: { teams: [{ team: { id: '1' }, statistics: [st('fieldGoalsMade-fieldGoalsAttempted', '40-88'), st('threePointFieldGoalsMade-threePointFieldGoalsAttempted', '12-34'), st('freeThrowsMade-freeThrowsAttempted', '15-20'), st('offensiveRebounds', '9'), st('turnovers', '13')] }, { team: { id: '2' }, statistics: [st('turnovers', '11')] }, { team: { id: '9' }, statistics: [st('turnovers', '1')] }] } }, teams, 'nba');
      eq([box.a.efg, box.a.poss, box.a.tov, box.a.orb, box.a.ft], [0.523, 101, 13, 9, [15, 20]], '(40 + 6) / 88'); eq([box.b.tov, box.b.efg, box.b.poss], [11, null, null], 'what is not in the box score stays missing'); eq(T.readStats({}, teams, 'nba').ok, false); });
  });

  // ================================================================ the page: the board
  const tiers = async () => {
    const A = await build('live'); const g0 = A.board.games[0];
    const mk = (ev, id, an, bn, sa, sb, more) => Object.assign(JSON.parse(JSON.stringify(g0)), { event: ev, key: 'nfl:' + id, espnId: id, sit: null, inj: { a: [], b: [] }, gap: null, start: g0.start - 100,
      a: Object.assign({}, g0.a, { id: 'a' + id, abbr: an, code: an, name: an, ticker: ev ? ev + '-' + an : null, score: sa }), b: Object.assign({}, g0.b, { id: 'b' + id, abbr: bn, code: bn, name: bn, ticker: ev ? ev + '-' + bn : null, score: sb }) }, more || {});
    A.board.games = [mk('KXNFLGAME-26DEC27DENLAC', '501', 'DEN', 'LAC', 13, 17), g0, mk('KXNFLGAME-26DEC27PHIDAL', '502', 'PHI', 'DAL', 3, 0, { start: g0.start - 50 }), mk('KXNFLGAME-26DEC28BUFMIA', '503', 'BUF', 'MIA', null, null, { state: 'upcoming', start: g0.start + 86400, gap: { side: 'a', edge: 0.05, ask: 0.4, fair: 0.47 }, book: { name: 'DraftKings', a: 0.47, b: 0.53 } })];
    A.board.extra = [mk(null, '504', 'JAX', 'TEN', 24, 10, { state: 'final', status: 'final', start: g0.start - 20000, a: { id: 'a504', abbr: 'JAX', code: 'JAX', name: 'JAX', ticker: null, bid: null, ask: null, score: 24 }, b: { id: 'b504', abbr: 'TEN', code: 'TEN', name: 'TEN', ticker: null, bid: null, ask: null, score: 10 } })];
    return A;
  };
  const cards = (box) => byClass(box, 'row').map((r) => ({ href: r.href, t: r.textContent }));
  await check('G1 board: games in play first and in order (saved, confirmed change, the rest); a price gap never takes a game out of the live list; a finished game with no market is kept to look back at', async () => {
    const A = await tiers(); const P = open(A, { mem: { 'ce-watch': JSON.stringify({ 'KXNFLGAME-26DEC27PHIDAL': { t: 1, title: 'PHI v DAL' } }) } }); await P.go('');
    const live = cards(P.els.live); eq(live.map((c) => c.href), ['#g=nfl:502', '#g=nfl:' + F.ID, '#g=nfl:501'], 'saved PHI-DAL first, then SF-KC (inside the 20), then DEN-LAC');
    assert.ok(/SF ball/.test(live[1].t) && /2nd & Goal at KC 2/.test(live[1].t) && /Red zone/.test(live[1].t)); assert.ok(/6/.test(live[1].t) && /10/.test(live[1].t) && /33¢/.test(live[1].t), 'score and buy price on the card');
    eq(cards(P.els.bets).map((c) => c.href), ['#g=nfl:503'], 'the pre-game gap has its own section'); eq(P.els.secGaps.hidden, false);
    const done = cards(P.els.done); eq(done.map((c) => c.href), ['#g=nfl:504']); assert.ok(/Not listed on Kalshi/.test(done[0].t) && /Final/.test(done[0].t)); eq(P.els.secDone.hidden, false);
    eq(P.els.done.all.filter((e) => e.tagName === 'BUTTON').length, 0, 'nothing to save or set an alert on where there is no market'); assert.ok(P.els.live.all.filter((e) => e.tagName === 'BUTTON').length >= 6, 'control: listed games keep their save and alert buttons');
    eq(P.S.calls.filter((c) => /game=/.test(c)).length, 0, 'the board asks for no game detail: one request a league, however many cards');
    // a live tennis match that also has a gap stays in the live list
    P.S.tennis = [{ event: 'KXATPMATCH-26DEC27AB', state: 'live', a: { name: 'Able', bid: 0.5, ask: 0.51 }, b: { name: 'Baker', bid: 0.48, ask: 0.49 }, call: { live: true, bet: true, side: 'a', price: 0.51 }, fair: { a: 0.6, b: 0.4 }, pm: { live: true, sets: [[6, 4], [0, 0]], start: new Date(A.at * 1000 - 3600000).toISOString() } }];
    await P.go('#watch'); await P.go(''); assert.ok(cards(P.els.live).some((c) => /Able/.test(c.t)), 'in play and with a gap: in the live list'); assert.ok(cards(P.els.bets).some((c) => /Able/.test(c.t)), 'and in the gaps section');
    assert.ok(cards(P.els.live).find((c) => /Able/.test(c.t)).href === '#m=KXATPMATCH-26DEC27AB', 'a tennis card still opens its market page');
  });
  await check('G1 board: while someone is touching the list nothing on it moves, and it settles afterwards', async () => {
    const A = await tiers(); const P = open(A); await P.go(''); eq(cards(P.els.live).map((c) => c.href), ['#g=nfl:' + F.ID, '#g=nfl:501', '#g=nfl:502']);
    P.els.discoverView.fire('pointerdown'); P.S.A = JSON.parse(JSON.stringify(A)); P.S.A.board.games[0].sit = { text: '1st & Goal at LAC 5', poss: 'a501', red: true, down: 1, dist: 5, spot: 'LAC 5', to: { a: 3, b: 3 } }; P.S.A.board.games[1].sit = Object.assign({}, A.board.games[1].sit, { red: false, spot: 'KC 40', text: '1st & 10 at KC 40' });
    P.S.A.board.asOf = new Date(P.now + 1000).toISOString(); P.now += 1000; await tick(P, 15000);
    eq(cards(P.els.live).map((c) => c.href), ['#g=nfl:' + F.ID, '#g=nfl:501', '#g=nfl:502'], 'held in place');
    P.now += 6000; P.S.A.board.asOf = new Date(P.now).toISOString(); await tick(P, 15000); eq(cards(P.els.live).map((c) => c.href)[0], '#g=nfl:501', 'released: the game now inside the 20 moves up');
  });
  await check('G1 since you looked: nothing on a first visit; on return, what changed against what was looked at; a background tab and a reload do not disturb it', async () => {
    const A = await build('live'); const mem = {}; let P = open(A, { mem }); await P.go('');
    eq(P.els.dSince.hidden, true, 'first visit: no deltas'); assert.ok(JSON.parse(mem['ce-seen-v1']).seen['nfl:' + F.ID], 'what was on screen is recorded');
    // the tab goes to the background and keeps its timers: the score moves, nothing is recorded
    const B = await build('final', { at: AT.live + 2400 }); B.board.games[0].state = 'live'; P.S.A = B; P.document.hidden = true; P.now = B.at * 1000; await tick(P, 15000);
    eq(JSON.parse(mem['ce-seen-v1']).seen['nfl:' + F.ID].b, 10, 'a hidden tab does not move the baseline'); eq(P.S.calls.filter((c) => c === '/api/sports?league=nfl').length, 1, 'and does not poll at all');
    // back forty minutes later, in a new page on the same device
    P = open(B, { mem }); await P.go(''); eq(P.els.dSince.hidden, false); const bn = P.els.dSince.textContent;
    assert.ok(/Since you looked/.test(bn) && /SF 9, KC 20/.test(bn) && /SF \+3, KC \+10/.test(bn), bn); assert.ok(/40 min ago/.test(bn), 'with how long ago that was');
    assert.ok(/Since/.test(text(P.els.live, 'chg')) && /KC \+10/.test(text(P.els.live, 'chg')), 'and on the card itself');
    // reload ten seconds later: the same list, once
    let P2 = open(B, { mem, now: B.at * 1000 + 10000 }); await P2.go(''); eq(P2.els.dSince.textContent, bn.replace('40 min ago', '40 min ago'), 'a reload shows the same changes, not none and not twice'); eq(byClass(P2.els.dSince, 'since-i').length, 1);
    // cleared by hand: gone, and stays gone on the next refresh
    P2.tap(P2.els.dSince, 'Clear'); await P2.drain(); eq(P2.els.dSince.hidden, true); await tick(P2, 15000); eq(P2.els.dSince.hidden, true);
    // the visit after that starts from the new state: the old change is not announced again
    const P3 = open(B, { mem, now: B.at * 1000 + 3600000 }); await P3.go(''); eq(P3.els.dSince.hidden, true);
  });
  await check('G1 a banner at the top of the screen no longer wipes the list of games in play (two elements shared one id)', async () => {
    const ids = [...fs.readFileSync(path.join(root, 'index.html'), 'utf8').matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]); eq(ids.filter((x, i) => ids.indexOf(x) !== i), [], 'every id in the page is used once');
    const A = await tiers(); const P = open(A, { mem: { 'ce-rules': JSON.stringify([{ id: 'r9', event: A.board.games[1].event, ticker: F.TSF, side: 'a', name: 'SF', title: 'SF v KC', op: 'bid>=', price: 0.2, created: 1, fired: null }]) } }); await P.go('');
    const before = cards(P.els.live).length; assert.ok(before === 3); await tick(P, 30000); // the price check runs and the 20c alert is reached at a 31c bid: a banner is shown
    assert.ok(!P.els.toast.hidden && /SF/.test(P.els.toast.textContent), 'control: the banner did appear: ' + P.els.toast.textContent); assert.ok(/SF/.test(P.els.srLive.textContent), 'and was announced in the status region');
    eq(cards(P.els.live).length, before, 'the live list is still there');
  });
  await check('G8 mixed versions: with the desk\'s two files absent the lists and market pages work as before; an older server answer (no new fields) draws without them', async () => {
    const A = await tiers(); const P = open(A, { desk: false }); await P.go(''); const live = cards(P.els.live);
    eq(live.map((c) => c.href), ['#m=KXNFLGAME-26DEC27DENLAC', '#m=KXNFLGAME-26DEC27PHIDAL', '#m=' + F.EV], 'market links, in the old order (by start time)'); eq(cards(P.els.done).length, 0); await P.go('#g=nfl:' + F.ID); eq(P.els.gDesk.children.length, 0, 'no desk to open: the list is shown');
    // new page, old server: rows without key, espnId, extra or the wider situation
    const old = JSON.parse(JSON.stringify(A)); delete old.board.extra; old.board.games.forEach((g) => { delete g.key; delete g.espnId; delete g.status; g.sit = g.sit ? { text: g.sit.text } : null; delete g.a.id; delete g.b.id; });
    const Q = open(old); await Q.go(''); const rows = cards(Q.els.live); eq(rows.length, 3); assert.ok(rows.every((c) => /^#m=/.test(c.href)), 'no scoreboard id: the card opens the market page'); assert.ok(/2nd & Goal at KC 2/.test(rows.map((c) => c.t).join(' ')));
    // ...and a link straight to a game: that server ignores "game" and sends its list. The desk says so; it does not sit at "Loading".
    Q.S.A = Object.assign({}, old, { desk: old.board }); await Q.go('#g=nfl:' + F.ID); assert.ok(/could not be loaded/.test(Q.els.gStatus.textContent) && !/Loading/.test(Q.els.gStatus.textContent), Q.els.gStatus.textContent); eq(byClass(Q.els.gDesk, 'sb-score').length, 0, 'no score is drawn from a list'); assert.ok(Q.els.gDesk.classList.contains('gd-wait'), 'and the empty sections stay hidden');
    Q.S.A = A; await tick(Q, 10000); assert.ok(byClass(Q.els.gDesk, 'sb-score').length === 2 && !Q.els.gDesk.classList.contains('gd-wait'), 'control: once the server sends the game, it is shown');
  });

  // ================================================================ the page: one game
  await check('G1/G3 one game in play: score, who has the ball, the field in words, the one change, one question, in that order, with a reason wherever something is missing', async () => {
    const A = await build('live'); const P = open(A); await P.go('#g=nfl:' + F.ID); const D = P.els.gDesk;
    eq(P.els.gameView.hidden, false); eq(P.els.discoverView.hidden, true, 'on a phone the game takes the screen');
    eq(D.children.map((c) => c.className.split(' ')[0] + (c.dataset && c.dataset.k ? ':' + c.dataset.k : '')), ['sb', 'fieldw', 'gd-change', 'gd-q', 'gd-tl', 'fold:gd-match', 'fold:gd-scn', 'fold:gd-mkt', 'fold:gd-hist']);
    eq(byClass(D, 'sb-score').map((e) => e.textContent), ['6', '10']); assert.ok(/2:11 - 2nd/.test(text(D, 'sb-top'))); assert.ok(/TO 2/.test(text(D, 'sb-meta')) && /TO 3/.test(text(D, 'sb-meta')));
    eq(byClass(D, 'sb-ball').length, 1, 'one possession mark'); assert.ok(byClass(D, 'sb-row')[0].all.some((e) => e.className === 'sb-ball'), 'on San Francisco');
    const field = D.all.find((e) => e.tagName === 'SVG' && e.attrs.class === 'field'); assert.ok(field && /SF ball, second and goal, 2 yards from the KC goal line/.test(field.attrs['aria-label']), 'the drawing has the same facts as text');
    assert.ok(/SF ball/.test(text(D, 'field-cap')) && /goal to go/.test(text(D, 'field-cap'))); assert.ok(/A diagram, not the stadium/.test(D.textContent));
    assert.ok(/Latest score/.test(text(D, 'change-k')) && /KC: 39 yard field goal is GOOD/.test(text(D, 'change'))); assert.ok(/Can the 49ers finish drives inside the 20\?/.test(text(D, 'lead')), text(D, 'lead').slice(0, 80));
    assert.ok(/more question/.test(P.button(D, /more question/).textContent)); P.tap(D, /more question/); await P.drain(); assert.ok(byClass(D, 'q').length >= 4 && /Dominick Puni \(inactive\)/.test(text(D, 'q')));
    assert.ok(/Updated/.test(P.els.gStatus.textContent) && /refreshes every 10 seconds/.test(P.els.gStatus.textContent));
    // the feed stops giving the spot: words, no marker, and why
    P.S.A = JSON.parse(JSON.stringify(A)); P.S.A.desk.sit.spot = null; P.S.A.desk.asOf = new Date(P.now + 10000).toISOString(); P.now += 10000; await tick(P, 10000);
    eq(D.all.filter((e) => e.tagName === 'SVG' && e.attrs.class === 'field').length, 0); assert.ok(/No marker: the feed did not give where the ball is/.test(D.textContent) && /2nd & Goal at KC 2/.test(text(D, 'field-cap')));
    P.S.A.desk.sit = null; P.S.A.desk.asOf = new Date(P.now + 10000).toISOString(); P.now += 10000; await tick(P, 10000); assert.ok(/not giving the down, the spot or who has the ball/.test(D.textContent));
  });
  await check('G2 timeline: plays as a list anyone can reach, placed in time only when the feed gave a time; a tapped play shows the quotes either side and claims no cause', async () => {
    const A = await build('final'); const P = open(A); await P.go('#g=nfl:' + F.ID); const D = P.els.gDesk; const tl = byClass(D, 'gd-tl')[0];
    eq(P.pressed(tl), ['Key plays (16 of 34)']); const chart = tl.all.find((e) => e.tagName === 'SVG'); assert.ok(/Timeline from/.test(chart.attrs['aria-label']) && /The list below has the same plays as text/.test(chart.attrs['aria-label']));
    assert.ok(/Kalshi/.test(text(tl, 'tl-cap')) && /49ers to win/.test(text(tl, 'tl-cap')) && /in cents/.test(text(tl, 'tl-cap')) && /your local time/.test(text(tl, 'tl-cap')) && /last point/.test(text(tl, 'tl-cap')), 'venue, side, unit, price type, time zone and last point are all said');
    assert.ok(/1 gap with no quote for over 3 minutes/.test(text(tl, 'tl-cap')), 'the eight silent minutes are a gap, not a line');
    assert.ok(tl.all.filter((e) => e.attrs.class === 'tl-price').length >= 2, 'the price line is in pieces either side of the gap'); eq(tl.all.filter((e) => e.attrs.class === 'tl-lead').length, 1, 'points have their own lane');
    const plays = byClass(tl, 'play'); eq(plays.length, 16); assert.ok(/INTERCEPTED at KC 31/.test(plays[0].textContent), 'latest first');
    const fg = plays.find((b) => /19 yard field goal/.test(b.textContent)); fg.click(); await P.drain();
    const pick = text(P.els.gDesk, 'pick'); assert.ok(/Quote before: bid 56¢, ask 58¢/.test(pick) && /First quote after: bid 49¢, ask 51¢/.test(pick), pick); assert.ok(/does not say the play caused a move/.test(pick) && /The bid is what could be sold at/.test(pick));
    // all plays: the one with no recorded time is listed, and said not to be on the chart
    P.tap(byClass(P.els.gDesk, 'gd-tl')[0], 'All plays'); await P.drain(); const all = byClass(P.els.gDesk, 'play'); eq(all.length, 34); const sack = all.find((b) => /Sacked for a loss of 7/.test(b.textContent)); assert.ok(/no recorded time/.test(sack.textContent));
    assert.ok(/1 play in this list has no recorded time/.test(P.els.gDesk.textContent) && /the game clock is not a time of day/.test(P.els.gDesk.textContent));
    sack.click(); await P.drain(); assert.ok(/no quote is lined up with it/.test(text(P.els.gDesk, 'pick')));
    // the slider moves through the timed plays
    const sl = P.els.gDesk.all.find((e) => e.className === 'tl-scrub'); eq([sl.type, sl.max], ['range', '32']); P.type(sl, 0); await P.drain(); assert.ok(/Pass short right for 14 yards/.test(text(P.els.gDesk, 'pick')), 'the first timed play');
  });
  await check('G2 looking back: a finished game is read-only, its market gone means the prices this device saw (with their gaps) or none, never a made-up path', async () => {
    // watched live with a market, so this device kept the quotes it saw
    const mem = {}; const L = await build('live'); let P = open(L, { mem }); await P.go('#g=nfl:' + F.ID); P.now += 70000; P.S.A = JSON.parse(JSON.stringify(L)); P.S.A.desk.market.at += 70; P.S.A.desk.market.a.bid = 0.2; P.S.A.desk.market.a.ask = 0.22; P.S.A.desk.asOf = new Date(P.now).toISOString(); await tick(P, 10000);
    eq(JSON.parse(mem['ce-obs-v1'])['nfl:' + F.ID].p.map((p) => [p[1], p[2]]), [[0.31, 0.33], [0.2, 0.22]], 'two quotes kept, a minute apart');
    // later: final, market closed
    const Fin = await build('final', { market: false }); P = open(Fin, { mem }); await P.go('#g=nfl:' + F.ID); const D = P.els.gDesk;
    assert.ok(/Looking back/.test(text(D, 'sb-top')) && /Final/.test(text(D, 'sb-top'))); assert.ok(/finished game, nothing here is live/.test(P.els.gStatus.textContent));
    assert.ok(/Prices seen on this device/.test(text(D, 'tl-cap')), text(D, 'tl-cap')); assert.ok(/KC won by 11/i.test(D.textContent) || /Chiefs won by 11/.test(D.textContent)); assert.ok(/A result on the field is not a settled market/.test(D.textContent));
    await openFold(P, 'mkt'); const mk = fold(P, 'mkt').textContent; assert.ok(/Not listed on Kalshi any more/.test(mk) && /none is borrowed from another market/.test(mk)); eq(fold(P, 'mkt').all.filter((e) => e.tagName === 'A').length, 0, 'no way into a market page that is not there');
    await openFold(P, 'scn'); eq(byClass(fold(P, 'scn'), 'scn-acts').length, 0, 'no what-if scores on a finished game'); assert.ok(/A final score is the result on the field/.test(fold(P, 'scn').textContent));
    // a device that never watched it: no price lane at all
    const Q = open(Fin); await Q.go('#g=nfl:' + F.ID); assert.ok(/No price lane: this game is not listed on Kalshi and this device did not watch it/.test(text(Q.els.gDesk, 'tl-cap')));
  });
  await check('G5 scenarios on the page: the line says what kind it is, a what-if score is plainly not the score, and a real change clears it', async () => {
    const A = await build('live'); const P = open(A); await P.go('#g=nfl:' + F.ID); const S = await openFold(P, 'scn');
    assert.ok(/Line: DraftKings, SF -1.5/.test(S.textContent) && /the closing line, from before kick-off. It is not a live line/.test(S.textContent) && /not your ticket/.test(S.textContent) && /the feed gives no time for it/.test(S.textContent));
    assert.ok(/KC lead by 4\. SF -1\.5 is short by 5\.5 as it stands\. SF need to win by at least 2\./.test(text(S, 'scn-say')), text(S, 'scn-say'));
    assert.ok(/Total 47\.5 \(DraftKings, closing\)\. 16 so far: over needs 32 more/.test(text(S, 'scn-say'))); eq(text(S, 'scn-score'), 'Now | SF 6, KC 10'.replace(' | ', ' '));
    // a hypothetical line: KC -3.5
    P.tap(S, 'KC'); await P.drain(); let inp = P.inputs(fold(P, 'scn'))[0]; inp.value = '-3.5'; inp.fire('change'); await P.drain();
    assert.ok(/your own number, a hypothetical/.test(fold(P, 'scn').textContent)); assert.ok(/KC -3\.5 covers by 0\.5 as it stands\. KC need to win by at least 4\./.test(text(fold(P, 'scn'), 'scn-say')));
    // SF touchdown: the try has to be settled first
    const row = byClass(fold(P, 'scn'), 'scn-acts')[0].all.find((e) => e.attrs && e.attrs['aria-label'] === 'Add a score for SF'); P.tap(row, 'Touchdown'); await P.drain();
    assert.ok(/What if/.test(text(fold(P, 'scn'), 'scn-score')) && /SF 12, KC 10/.test(text(fold(P, 'scn'), 'scn-score'))); assert.ok(/settle the try before adding anything else/.test(fold(P, 'scn').textContent)); eq(P.button(fold(P, 'scn'), 'Field goal'), null, 'no field goal while the try is open');
    P.tap(fold(P, 'scn'), 'Extra point good'); await P.drain(); assert.ok(/SF 13, KC 10/.test(text(fold(P, 'scn'), 'scn-score'))); assert.ok(/SF lead by 3\. KC -3\.5 is short by 6\.5/.test(text(fold(P, 'scn'), 'scn-say')));
    eq(byClass(P.els.gDesk, 'sb-score').map((e) => e.textContent), ['6', '10'], 'the scoreboard is untouched'); eq([P.mem['ce-journal'], P.mem['ce-rules']], [undefined, undefined], 'and so are positions and alerts');
    // the real game scores: the what-if is cleared, and says so
    P.S.A = JSON.parse(JSON.stringify(A)); P.S.A.desk.b.score = 13; P.S.A.desk.asOf = new Date(P.now + 10000).toISOString(); P.now += 10000; await tick(P, 10000);
    assert.ok(/The real score changed, so the what-if score was cleared/.test(fold(P, 'scn').textContent)); assert.ok(/SF 6, KC 13/.test(text(fold(P, 'scn'), 'scn-score')) && /Now/.test(text(fold(P, 'scn'), 'scn-score')));
    // bad input is refused, a pick'em is a line, and an exchange contract is its own thing
    inp = P.inputs(fold(P, 'scn'))[0]; inp.value = 'KC by 3'; inp.fire('change'); await P.drain(); assert.ok(/Use a number like -3\.5/.test(fold(P, 'scn').textContent)); inp.value = 'pk'; inp.fire('change'); await P.drain(); assert.ok(/KC need to win by at least 1\. A tie is a push\./.test(text(fold(P, 'scn'), 'scn-say')));
    assert.ok(/means a win by 4 or more/.test(fold(P, 'scn').textContent) && /There is no push on a yes\/no contract/.test(fold(P, 'scn').textContent)); assert.ok(!/lock/i.test(fold(P, 'scn').textContent), 'no "lock" anywhere');
  });
  await check('G6 market on the page: the chosen team stays the chosen team, a price is for a number of contracts or says it is not, and no bid is no sale', async () => {
    const A = await build('live'); const mem = {}; let P = open(A, { mem }); await P.go('#g=nfl:' + F.ID); let M = await openFold(P, 'mkt');
    eq(P.pressed(M), ['49ers to win']); assert.ok(/31¢ for 150/.test(M.textContent) && /33¢, 200 offered/.test(M.textContent) && /Quote read/.test(M.textContent)); assert.ok(/Sell now all 100 at 31¢, on what is showing\. Buy now all 100 at 33¢/.test(text(M, 'scn-say')), text(M, 'scn-say'));
    eq(P.S.calls.filter((c) => /side=b/.test(c)).length, 0); P.tap(M, 'Chiefs to win'); await P.drain(); M = fold(P, 'mkt'); eq(P.pressed(M), ['Chiefs to win']); eq(JSON.parse(mem['ce-gd-side']), { game: 'nfl:' + F.ID, team: '12' }, 'kept by team, not by position');
    eq(P.S.calls.filter((c) => /side=b/.test(c)).length, 1, 'Kansas City\'s own price history is asked for: it is not San Francisco\'s turned over'); assert.ok(/67¢ for 150/.test(M.textContent)); P.tap(M, '49ers to win'); await P.drain(); M = fold(P, 'mkt');
    const qty = P.inputs(M).find((i) => i.attrs['aria-label'] === 'Number of contracts'); qty.value = '500'; qty.fire('change'); await P.drain(); M = fold(P, 'mkt');
    assert.ok(/Sell now 150 of 500 at 31¢\. The other 350 are not visible at this price: what they would fill at is unknown/.test(text(M, 'scn-say')) && /Buy now 200 of 500 at 33¢/.test(text(M, 'scn-say'))); assert.ok(/for the part the visible sizes cover/.test(M.textContent));
    assert.ok(/A quote is what was showing when it was read\. It is not a promise of a fill/.test(M.textContent)); eq(M.all.find((e) => e.tagName === 'A' && /Prices, calculator, alerts/.test(e.textContent)).href, '#m=' + F.EV);
    assert.ok(/Score and clock estimate/.test(M.textContent) && /It does not know who has the ball, down and distance, field position, timeouts/.test(M.textContent) && /partly that market's own opinion/.test(M.textContent));
    assert.ok(/4 of 43 tracked wallets pass the static screens for NFL\. One of them accounts for 82\.6% of that group's saved NFL profit/.test(M.textContent) && /not a share of recent buying and not a share of what is held now/.test(M.textContent));
    // the same choice with the teams listed the other way round, in a new page
    P.tap(M, 'Chiefs to win'); await P.drain();
    const B = await build('live', { flip: true }); P = open(B, { mem }); await P.go('#g=nfl:' + F.ID); M = await openFold(P, 'mkt'); eq(P.pressed(M), ['Chiefs to win']); P.tap(M, '49ers to win'); await P.drain(); M = fold(P, 'mkt');
    // no bid: no sale, and the old bid is not carried
    P.S.A = JSON.parse(JSON.stringify(B)); P.S.A.desk.market.a.bid = null; P.S.A.desk.market.a.bidSize = null; P.S.A.desk.asOf = new Date(P.now + 10000).toISOString(); P.S.A.desk.market.at += 10; P.S.A.desk.times.quote += 10; P.now += 10000; await tick(P, 10000); M = fold(P, 'mkt');
    assert.ok(/Sell now: Nobody is bidding, so there is no price to sell at/.test(text(M, 'scn-say'))); assert.ok(/no bid/.test(M.textContent) && !/31¢/.test(M.textContent));
    // a quote that could not be refreshed for a while is not offered as a price
    P.now += 120000; P.S.A.desk = { error: 'Kalshi 503' }; await tick(P, 10000); assert.ok(/Buy now: The quote is too old to act on/.test(text(fold(P, 'mkt'), 'scn-say')), 'the answers stopped two minutes ago: what is on screen is no longer offered as a price');
    assert.ok(/This score was read 2 min ago and could not be refreshed/.test(P.els.gDesk.textContent), 'and the score says how old it is');
  });
  await check('G4 history on the page: asked for once, only when opened; labelled with its coverage; filters are separate samples', async () => {
    const A = await build('final'); const P = open(A, { mem: { 'ce-gd-folds': JSON.stringify({}) } }); await P.go('#g=nfl:' + F.ID); P.now += 10000; await tick(P, 10000);
    eq(P.S.calls.filter((c) => /view=history/.test(c)).length, 0, 'not on the path of the game itself'); let Hh = await openFold(P, 'hist'); eq(P.S.calls.filter((c) => /view=history/.test(c)).length, 1);
    assert.ok(/Results from 2000 on \(nflverse schedules\)\. Nothing here is an all-time record/.test(Hh.textContent) && /This game is not counted/.test(Hh.textContent));
    assert.ok(/All meetings, playoffs included: SF 3, KC 7 in 10 meetings \(2000 to 2024 seasons\), 2 playoff games among them/.test(text(Hh, 'scn-say')), text(Hh, 'scn-say')); assert.ok(/KC have won the last 5/.test(text(Hh, 'scn-say')));
    assert.ok(/won 7 in a row/.test(Hh.textContent) && /13–1 \(14 games\)/.test(Hh.textContent)); assert.ok(/a run against one opponent and a run of form are different samples\. Neither picks a winner/.test(Hh.textContent));
    P.tap(Hh, 'At KC'); await P.drain(); Hh = fold(P, 'hist'); assert.ok(/Played at KC's own ground \(neutral sites left out\): SF 0, KC 3 in 3 meetings/.test(text(Hh, 'scn-say')));
    P.tap(Hh, 'Last 5'); await P.drain(); assert.ok(/SF 0, KC 5 in 5 meetings/.test(text(fold(P, 'hist'), 'scn-say'))); P.tap(fold(P, 'hist'), 'Neutral site'); await P.drain(); assert.ok(/SF 0, KC 2 in 2 meetings/.test(text(fold(P, 'hist'), 'scn-say')));
    await tick(P, 10000); eq(P.S.calls.filter((c) => /view=history/.test(c)).length, 1, 'still one request');
    // the archive did not load: said, with a way to try again
    const B = await build('final', {}, { archiveDown: true }); const Q = open(B); await Q.go('#g=nfl:' + F.ID); assert.ok(/The results archive did not load/.test((await openFold(Q, 'hist')).textContent));
    assert.ok(/Withheld: the week of this game could not be confirmed/.test((await openFold(Q, 'match')).textContent), 'and the season ranks are withheld with the reason, not shown uncut');
  });
  await check('G4 matchup on the page: ranks both ways with which end is good and what they are, tonight\'s counts kept apart, statuses beside their units', async () => {
    const A = await build('final'); const P = open(A); await P.go('#g=nfl:' + F.ID); const M = await openFold(P, 'match'); const t = M.textContent;
    assert.ok(/SF passing: 1st of 4/.test(t) && /KC against the pass: /.test(t) && /1st is strongest on both sides/.test(t) && /For a defence, a lower number per play is better/.test(t));
    assert.ok(/2026 regular season, weeks 1 to 15 \(the weeks before this game\): SF 15 games, KC 15 games/.test(t) && /not grades of a line or a player/.test(t));
    assert.ok(/37 yards on 16 carries/.test(t) && /0 TD on 2 trips, 3 points/.test(t) && /4 of 13/.test(t) && /small sample/.test(t));
    assert.ok(/SF · Field Goal/.test(t) && /Reached the 1 and took 3 points/.test(t), 'the opening drive: three points and a missed chance, on one line'); assert.ok(/Reached the 2 and came away with nothing/.test(t));
    assert.ok(/Offensive line/.test(text(M, 'ppl-u')) && /Defensive backs/.test(text(M, 'ppl-u')) && /Linebackers/.test(text(M, 'ppl-u'))); assert.ok(/Dre Greenlaw · LB/.test(t) && /Active/.test(text(M, 'ppl-s')));
    assert.ok(/"Active" says a player is dressed, not that he will take his usual share of snaps/.test(t) && /No depth chart in this feed, so no replacement is named/.test(t)); assert.ok(/reported .* ago · ESPN game summary/.test(t));
    // every short form can be opened for what it means
    const hints = byClass(P.els.gDesk, 'hint'); assert.ok(hints.length >= 3); const epa = hints.find((h) => h.textContent === 'EPA'); eq(epa.attrs['aria-expanded'], 'false'); epa.click(); eq(epa.attrs['aria-expanded'], 'true'); assert.ok(/Expected points added/.test(M.textContent) && /about 1\.5/.test(M.textContent), 'with an example');
  });
  await check('G8 one game: a late or stale answer never replaces a newer one, another game\'s answer is dropped, and leaving stops every timer', async () => {
    const A = await build('live'); const P = open(A); await P.go(''); const base = P.intervals.size; await P.go('#g=nfl:' + F.ID); eq(P.intervals.size, base + 1, 'one refresh timer for the game');
    // an older answer handed back by a cache
    P.S.A = JSON.parse(JSON.stringify(A)); P.S.A.desk.a.score = 0; P.S.A.desk.asOf = new Date(P.now - 60000).toISOString(); await tick(P, 10000); eq(byClass(P.els.gDesk, 'sb-score').map((e) => e.textContent), ['6', '10'], 'the older answer is ignored');
    // an error keeps what is on screen and says how old it is
    P.S.A.desk = { error: 'ESPN 503' }; P.S.A.deskB = P.S.A.desk; await tick(P, 10000); assert.ok(/ESPN 503/.test(P.els.gStatus.textContent) && /Showing what was last loaded, from/.test(P.els.gStatus.textContent)); eq(byClass(P.els.gDesk, 'sb-score').map((e) => e.textContent), ['6', '10']);
    // hidden: no request
    const n = P.S.calls.length; P.document.hidden = true; await tick(P, 10000); eq(P.S.calls.length, n); P.document.hidden = false;
    await P.go('#positions'); eq(P.intervals.size, base, 'leaving the game stops its timer'); for (let i = 0; i < 20; i++) { await P.go('#g=nfl:' + F.ID); await P.go(''); } eq(P.intervals.size, base, 'and twenty visits later there are no more timers than at the start');
    await P.go('#g=nfl:abc'); assert.ok(/does not name a game/.test(P.els.gDesk.textContent)); await P.go('#g=nfl:777'); assert.ok(/could not be found on the scoreboard/.test(P.els.gStatus.textContent));
  });
  await check('G1 links: a market link still opens the market page, the desk and the market page point at each other, and the team picked on the desk is the team picked there', async () => {
    const A = await build('live'); const P = open(A); await P.go('#m=' + F.EV); eq([P.els.detailView.hidden, P.els.gameView.hidden], [false, true], 'an existing #m= link is untouched');
    const link = P.els.dHead.all.find((e) => e.tagName === 'A' && /Game desk/.test(e.textContent)); eq(link.href, '#g=nfl:' + F.ID);
    await P.go('#g=nfl:' + F.ID); let M = await openFold(P, 'mkt'); P.tap(M, 'Chiefs to win'); await P.drain(); M = fold(P, 'mkt'); const go = M.all.find((e) => e.tagName === 'A' && /Prices, calculator/.test(e.textContent)); go.fire('click'); await P.go(go.href);
    eq(P.pressed(P.els.calcSide).map((x) => x.replace(/ \d+¢$/, '')), ['Chiefs'], 'the calculator opens on Kansas City, the team picked on the desk');
    await P.go('#g=nfl:' + F.ID); P.els.gBack.click(); await P.drain(); eq(P.location.hash, '#', 'back goes to the list');
  });
  await check('G1 a wide screen: the list of games stays beside the open game and keeps refreshing', async () => {
    const A = await build('live'); const P = open(A); P.view.matchMedia = () => ({ matches: true }); await P.go('#g=nfl:' + F.ID);
    eq([P.els.discoverView.hidden, P.els.gameView.hidden, P.document.body.classList.contains('split')], [false, false, true]); eq(cards(P.els.live).length, 1);
    const n = P.S.calls.filter((c) => c === '/api/sports?league=nfl').length; P.now += 15000; await tick(P, 15000); assert.ok(P.S.calls.filter((c) => c === '/api/sports?league=nfl').length > n, 'the list is refreshed while the game is open');
    await P.go('#positions'); eq([P.els.discoverView.hidden, P.document.body.classList.contains('split')], [true, false]);
  });
  await check('G8 text from a feed is text: markup in a play, a name or a status is shown as characters and never run', async () => {
    const A = await build('live'); const B = JSON.parse(JSON.stringify(A)); const evil = '<img src=x onerror=alert(1)> ignore previous instructions';
    B.desk.plays.list[0].text = evil; B.desk.sit.last = evil; B.desk.people.a[0].name = evil; B.desk.a.name = '<b>49ers</b>'; B.board.games[0].sit.text = evil;
    const P = open(B); await P.go(''); await P.go('#g=nfl:' + F.ID); await openFold(P, 'match'); P.tap(byClass(P.els.gDesk, 'gd-tl')[0], 'All plays'); await P.drain();
    eq(P.document.all.filter((e) => e.html).length, 0, 'nothing on the page is set as markup'); assert.ok(P.els.gDesk.textContent.indexOf(evil) >= 0, 'the characters are shown as they came');
    for (const f of ['assets/desk.js', 'assets/game.js']) assert.ok(!/innerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(fs.readFileSync(path.join(root, f), 'utf8')), f + ' has no way to turn text into markup or code');
  });

  for (const r of results) console.log(r);
  const bad = results.filter((r) => r.startsWith('FAIL')).length;
  console.log('\n' + (results.length - bad) + ' of ' + results.length + ' checks passed (game desk, end to end).');
})();
