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
      A.hist = await lib('desk').history('nfl', F.ID, A.desk && A.desk.startSrc === 'espn' ? A.desk.start : undefined); /* as the page asks for it: with the scoreboard's kick-off */ A.detail = A.board.games.length ? await lib('sports').detail('nfl', F.EV).catch((e) => ({ error: e.message })) : null;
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
    if (u.pathname === '/api/alerts' && S.scan) return S.scan(pg); // the wallet scan, when a check supplies one (popts.scan): S.scan can be swapped between refreshes
    return { asOf: now, alerts: [], off: true }; };
  if (popts && popts.scan) S.scan = popts.scan;
  const P = page(Object.assign({ api, now: A.at * 1000 }, popts || {})); P.S = S; return P;
}
const byClass = (box, c) => box.all.filter((e) => String(e.className || '').split(' ').indexOf(c) >= 0);
const text = (box, c) => byClass(box, c).map((e) => e.textContent).join(' | ');
const fold = (P, k) => P.els.gDesk.all.find((e) => e.tagName === 'DETAILS' && e.dataset.k === 'gd-' + k);
// The rows of the table with this class inside a box, each as its cells' text joined with " | ".
const tableRows = (box, cls) => { const t = box.all.find((e) => e.tagName === 'TABLE' && String(e.className).split(' ').indexOf(cls) >= 0); return t ? t.all.filter((e) => e.tagName === 'TR').map((r) => r.children.map((c) => c.textContent).join(' | ')) : null; };
const scope = (box) => text(box, 'scope').replace(/ +/g, ' ');
const setInput = async (P, box, label, value) => { const i = P.inputs(box).find((e) => new RegExp(label).test(e.attrs['aria-label'] || '')); i.value = value; i.fire('change'); await P.drain(); };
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
    eq(fin.desk.ranks.a.g, 15); eq(pre.desk.ranks, fin.desk.ranks, 'the synthetic week 16 row cannot leak into any phase');
    eq([pre.desk.ranks.cut, pre.desk.ranks.through, pre.desk.ranks.a.g], [true, 15, 15]);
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
    eq((await build('pre', {}, { archiveDown: true })).desk.ranks.why, 'cutoff', 'a missing cutoff also withholds pregame efficiency');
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
    eq([d.ranks.cut, d.ranks.through], [true, 15], 'a rescheduled game still excludes its own week');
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
    // (the total used to be one sentence about the over; it is now a row for each side: see the G5 total check below)
    assert.ok(/DraftKings, the closing total from before kick-off/.test(S.textContent)); eq(tableRows(S, 'ou')[1], 'Over 47.5 | Short by 31.5 | 32 points more, to reach 48.'); eq(text(S, 'scn-score'), 'Now | SF 6, KC 10'.replace(' | ', ' '));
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
    assert.ok(/a win by 4 or more/.test(fold(P, 'scn').textContent) && /There is no push on a yes\/no contract/.test(fold(P, 'scn').textContent)); assert.ok(!/lock/i.test(fold(P, 'scn').textContent), 'no "lock" anywhere');
  });
  await check('G5 total on the page: over AND under, each with what it needs; at, under and over the number; a whole number that can push; the final score; the teams either way round', async () => {
    for (const flip of [false, true]) {
      const A = await build('live', { flip }); const P = open(A); await P.go('#g=nfl:' + F.ID); let S = await openFold(P, 'scn');
      eq(tableRows(S, 'ou')[0], ' | As it stands, 16 | What it needs');
      eq(tableRows(S, 'ou').slice(1), ['Over 47.5 | Short by 31.5 | 32 points more, to reach 48.', 'Under 47.5 | Holding by 31.5 | No more than 31 points the rest of the way.'], 'both sides, and they are not the same sentence turned round');
      assert.ok(/47\.5 is not a whole number, so a sportsbook total at it cannot push\. Under is not won until the game is over\./.test(S.textContent));
      // a whole number: the push is said, for both sides
      await setInput(P, fold(P, 'scn'), 'Total points number', '47'); S = fold(P, 'scn'); assert.ok(/Your own number, a hypothetical/.test(S.textContent));
      eq(tableRows(S, 'ou').slice(1), ['Over 47 | Short by 31 | 32 points more, to reach 48.', 'Under 47 | Holding by 31 | No more than 30 points the rest of the way. Exactly 31 more is a push.']);
      assert.ok(/A combined score of exactly 47 is a push at a sportsbook: both sides get their stake back\./.test(S.textContent));
      // exactly on the number, one under it and one over it (the score is SF 6, KC 10: 16 in all)
      await setInput(P, fold(P, 'scn'), 'Total points number', '16'); eq(tableRows(fold(P, 'scn'), 'ou').slice(1), ['Over 16 | A push as it stands | Any further point.', 'Under 16 | A push as it stands | Any further point loses it.']);
      await setInput(P, fold(P, 'scn'), 'Total points number', '17'); eq(tableRows(fold(P, 'scn'), 'ou').slice(1), ['Over 17 | Short by 1 | 2 points more, to reach 18.', 'Under 17 | Holding by 1 | No more points: one more makes it a push.']);
      await setInput(P, fold(P, 'scn'), 'Total points number', '16.5'); eq(tableRows(fold(P, 'scn'), 'ou').slice(1), ['Over 16.5 | Short by 0.5 | 1 point more, to reach 17.', 'Under 16.5 | Holding by 0.5 | No more points: one more takes it over.']);
      await setInput(P, fold(P, 'scn'), 'Total points number', '15.5'); eq(tableRows(fold(P, 'scn'), 'ou').slice(1), ['Over 15.5 | Already over | Nothing more. Points do not come off, a corrected score aside.', 'Under 15.5 | Lost: the total is past it | Nothing can bring it back.']);
      // not a number: said, and nothing changes
      await setInput(P, fold(P, 'scn'), 'Total points number', 'lots'); assert.ok(/Use a number like 47\.5 or 221/.test(fold(P, 'scn').textContent)); eq(tableRows(fold(P, 'scn'), 'ou')[1].split(' | ')[0], 'Over 15.5');
      P.tap(fold(P, 'scn'), 'Use the DraftKings total'); await P.drain(); eq(tableRows(fold(P, 'scn'), 'ou')[1].split(' | ')[0], 'Over 47.5');
      // a what-if score is graded as a what-if
      const row = byClass(fold(P, 'scn'), 'scn-acts')[0].all.find((e) => e.attrs && e.attrs['aria-label'] === 'Add a score for KC'); P.tap(row, 'Field goal'); await P.drain();
      eq(tableRows(fold(P, 'scn'), 'ou')[0], ' | On the what-if score, 19 | What it needs');
    }
    // the final: a result for each side, nothing "as it stands"
    const Fin = await build('final'); const Q = open(Fin); await Q.go('#g=nfl:' + F.ID); const S2 = await openFold(Q, 'scn');
    eq(tableRows(S2, 'ou'), [' | On the final score, 29', 'Over 47.5 | Lost by 18.5', 'Under 47.5 | Won by 18.5']);
    await setInput(Q, fold(Q, 'scn'), 'Total points number', '29'); eq(tableRows(fold(Q, 'scn'), 'ou').slice(1), ['Over 29 | Push', 'Under 29 | Push']);
    // before kick-off: what each side needs, no result
    const Pre = await build('pre'); const R = open(Pre); await R.go('#g=nfl:' + F.ID); eq(tableRows(await openFold(R, 'scn'), 'ou'), [' | Needs', 'Over 47.5 | 48 points or more in all', 'Under 47.5 | 47 points or fewer in all']);
    // no total in the feed: said, and one can be tried
    const noT = JSON.parse(JSON.stringify(Pre)); noT.desk.book.total = null; noT.deskB = noT.desk; const N = open(noT); await N.go('#g=nfl:' + F.ID); const S3 = await openFold(N, 'scn');
    assert.ok(/No total in the feed\. Enter one to try it\./.test(S3.textContent)); eq(tableRows(S3, 'ou'), null);
  });
  await check('G5 what the numbers cover: overtime and the regulation score, a level finish, a game that is off, and no settlement rule that the feed did not give', async () => {
    // won 23 to 20 in overtime; level at 20 after four quarters
    const ot = { score: { a: 23, b: 20 }, period: 5, detail: 'Final/OT', lines: { a: [3, 3, 7, 7, 3], b: [7, 3, 3, 7, 0] } };
    for (const flip of [false, true]) {
      const A = await build('final', Object.assign({ flip }, ot)); eq(A.desk.reg, { ok: true, a: 20, b: 20, periods: 4, overtime: true, level: true });
      const P = open(A); await P.go('#g=nfl:' + F.ID); const S = await openFold(P, 'scn'); const sc = scope(S);
      assert.ok(/Score used\. The score on the scoreboard, final, overtime included\./.test(sc), sc);
      assert.ok(/Regulation\. Regulation ended SF 20, KC 20, level, and the game went to overtime\. On that score, for a bet that does not count overtime: SF -1\.5 is short by 1\.5; over 47\.5 loses by 7\.5 and under wins by 7\.5\./.test(sc), sc);
      assert.ok(/SF -1\.5 covers by 1\.5 as it stands/.test(text(S, 'scn-say')), 'the full score and the regulation score give different answers, and both are shown: ' + text(S, 'scn-say'));
      assert.ok(/Overtime\. The feed says nothing about whether a line counts overtime\. That is on your ticket or in the contract\./.test(sc));
    }
    // a level finish
    let A = await build('final', { score: { a: 20, b: 20 }, period: 5, detail: 'Final/OT', lines: { a: [3, 3, 7, 7, 0], b: [7, 3, 3, 7, 0] } }); let P = open(A); await P.go('#g=nfl:' + F.ID); let S = await openFold(P, 'scn');
    assert.ok(/A tie\. This game ended level\. Against a handicap a level game is a margin of zero/.test(scope(S)) && /What a level game pays on a bet or a contract to win is the sportsbook's or the exchange's own rule, and it is not known here/.test(scope(S)));
    assert.ok(/Level\. SF -1\.5 is short by 1\.5 as it stands/.test(text(S, 'scn-say')), text(S, 'scn-say'));
    // the periods are missing, or do not add up: the regulation score is not known, and nothing stands in for it
    A = await build('final', Object.assign({}, ot, { lines: null })); eq(A.desk.reg, { ok: false, why: 'no-periods', periods: 4 }); P = open(A); await P.go('#g=nfl:' + F.ID); S = await openFold(P, 'scn');
    assert.ok(/Regulation\. The score at the end of regulation is not known here \(the feed did not list points by period\)\. A bet that does not count overtime is graded on that score, so it cannot be graded on this page\./.test(scope(S)), scope(S));
    A = await build('final', Object.assign({}, ot, { lines: { a: [3, 3, 7, 7, 6], b: [7, 3, 3, 7, 0] } })); eq(A.desk.reg.why, 'mismatch'); P = open(A); await P.go('#g=nfl:' + F.ID); assert.ok(/the periods in the feed do not add up to the score/.test(scope(await openFold(P, 'scn'))));
    A = await build('final', Object.assign({}, ot, { lines: { a: [3, null, 7, 7, 3], b: [7, 3, 3, 7, 0] } })); eq(A.desk.reg.why, 'no-periods', 'a period with no number: the list is not used at all');
    // in regulation, in play: nothing to say about regulation yet; a finished game with no overtime: regulation is the final
    A = await build('live'); eq(A.desk.reg.why, 'not-over'); P = open(A); await P.go('#g=nfl:' + F.ID); S = await openFold(P, 'scn'); assert.ok(!/Regulation\./.test(scope(S)) && /Score used\. The score on the scoreboard now\./.test(scope(S)));
    A = await build('final'); eq(A.desk.reg, { ok: true, a: 9, b: 20, periods: 4, overtime: false, level: false }); P = open(A); await P.go('#g=nfl:' + F.ID); assert.ok(/Regulation\. Regulation ended SF 9, KC 20\./.test(scope(await openFold(P, 'scn'))));
    // a game that is off: nothing is graded
    for (const [st, word] of [['STATUS_POSTPONED', 'postponed'], ['STATUS_CANCELED', 'cancelled']]) {
      A = await build('pre', { status: st }); P = open(A); await P.go('#g=nfl:' + F.ID); S = await openFold(P, 'scn');
      assert.ok(new RegExp('This game is ' + word + '\\. Whether a bet or a contract stands, is void or carries over to another day is the sportsbook\'s or the exchange\'s own rule, and it is not known here\\. Nothing is graded below\\.').test(S.textContent), S.textContent.slice(0, 300));
      assert.ok(!/as it stands/.test(text(S, 'scn-say')) && /No score is used for a game that is/.test(S.textContent)); eq(byClass(S, 'scn-acts').length, 0, 'and no what-if score is offered');
      const chg = text(P.els.gDesk, 'change').replace(/ +/g, ' '); assert.ok(new RegExp('This game is ' + word + '\\.').test(chg) && !/Starts (Postponed|Cancelled)/.test(chg), 'the line under the score read "Starts Postponed.": ' + chg); if (word === 'postponed') assert.ok(/The scoreboard gives no new time; it was listed for /.test(chg), chg);
    }
    A = await build('live', { status: 'STATUS_SUSPENDED' }); P = open(A); await P.go('#g=nfl:' + F.ID); S = await openFold(P, 'scn'); assert.ok(/This game is suspended\..*The score below is where it stopped, not a result\./.test(S.textContent));
    // nothing on the desk states a settlement rule the feed did not give
    for (const ph of ['pre', 'live', 'final']) { A = await build(ph); eq(A.desk.book.scope, { overtime: null, tie: null, notCompleted: null, from: 'not in the feed' }); P = open(A); await P.go('#g=nfl:' + F.ID); await openFold(P, 'scn'); await openFold(P, 'mkt'); const all = P.els.gDesk.textContent;
      assert.ok(!/overtime included\. Settled|Full game, overtime included|Winner of the game, overtime included/.test(all), 'a rule nobody sent: ' + (/[^.]*overtime included[^.]*\./.exec(all) || [''])[0]); assert.ok(/does not say what it covers/.test(all)); }
    // the contract's own wording: shown as listed when the list carries it, and "not read" when it does not
    A = await build('live'); eq(A.desk.market.rules.a.slice(0, 31), 'Made-up wording for the checks:'); P = open(A); await P.go('#g=nfl:' + F.ID); let M = await openFold(P, 'mkt');
    assert.ok(/Kalshi's wording for this contract/.test(M.textContent) && /resolves to Yes if San Francisco wins/.test(text(M, 'rule-text')) && /This page does not interpret it/.test(M.textContent));
    P.tap(M, 'Chiefs to win'); await P.drain(); assert.ok(/resolves to Yes if Kansas City wins/.test(text(fold(P, 'mkt'), 'rule-text')), 'the other team\'s contract has its own wording');
    A = await build('live', { rules: false }); eq(A.desk.market.rules, null); P = open(A); await P.go('#g=nfl:' + F.ID); M = await openFold(P, 'mkt');
    assert.ok(/The contract's own rules were not in what was read\. Nothing is assumed here about overtime, a tie or a game that is postponed or not completed/.test(M.textContent)); eq(byClass(M, 'rule-text').length, 0);
    eq(Object.keys((await build('live')).board.games[0]).indexOf('rules'), -1, 'the wording is not sent with every board refresh');
  });
  await check('G5 exchange strike on the page: both wordings side by side, for a margin and for a total, on, under and over the strike, for either team', async () => {
    const A = await build('live'); const P = open(A); await P.go('#g=nfl:' + F.ID); await openFold(P, 'scn'); const S = () => fold(P, 'scn');
    // KC lead by 4. The line is SF -1.5, so the contract starts about SF.
    eq(tableRows(S(), 'ex'), ['Wording | Yes needs | On SF down 4', '"SF win by more than 3.5" (strict) | a SF win by 4 or more | No', '"SF win by 3.5 or more" (inclusive) | a SF win by 4 or more | No']);
    assert.ok(/3\.5 is not a whole number, so the two wordings mean the same thing: a win by 4 or more\./.test(S().textContent));
    P.tap(S(), 'KC'); await P.drain(); // the line, and with it the contract, is now about KC
    const t = async (strike) => { await setInput(P, S(), 'Contract strike', String(strike)); return tableRows(S(), 'ex').slice(1).map((r) => r.split(' | ').slice(1).join(' | ')); };
    eq(tableRows(S(), 'ex')[0], 'Wording | Yes needs | On KC up 4');
    eq(await t(4), ['a KC win by 5 or more | No', 'a KC win by 4 or more | Yes'], 'exactly on the strike: the two wordings disagree');
    assert.ok(/On exactly 4 the two wordings give different answers: the strict one is No, the inclusive one is Yes\. A sportsbook would call that a push; a yes or no contract does not push\./.test(S().textContent));
    eq(await t(3), ['a KC win by 4 or more | Yes', 'a KC win by 3 or more | Yes']); eq(await t(5), ['a KC win by 6 or more | No', 'a KC win by 5 or more | No']);
    // a total: 16 points so far
    P.tap(S(), 'Total points'); await P.drain(); eq(tableRows(S(), 'ex')[0], 'Wording | Yes needs | On 16 points');
    eq(await t(16), ['17 or more points in all | No', '16 or more points in all | Yes']); eq(await t(15), ['16 or more points in all | Yes', '15 or more points in all | Yes']); eq(await t(16.5), ['17 or more points in all | No', '17 or more points in all | No']);
    assert.ok(/Which wording a contract uses, whether overtime counts, and what it pays if the game is level, postponed or not completed are in the contract's own rules, and this page does not know them\. The spread and total contracts Kalshi lists for this game are on its market page/.test(S().textContent));
    // before kick-off there is no score: the wordings and what each needs, and no answer
    const Pre = await build('pre'); const R = open(Pre); await R.go('#g=nfl:' + F.ID); const S0 = await openFold(R, 'scn'); eq(tableRows(S0, 'ex')[0], 'Wording | Yes needs | Now'); eq(tableRows(S0, 'ex')[1].split(' | ')[2], '–');
  });
  await check('G6 market on the page: the chosen team stays the chosen team, a price is for a number of contracts or says it is not, and no bid is no sale', async () => {
    const A = await build('live'); const mem = {}; let P = open(A, { mem }); await P.go('#g=nfl:' + F.ID); let M = await openFold(P, 'mkt');
    eq(P.pressed(M), ['49ers to win']); assert.ok(/31¢ for 150/.test(M.textContent) && /33¢, 200 offered/.test(M.textContent) && /Quote read/.test(M.textContent)); assert.ok(/Sell now all 100 at 31¢, on what is showing\. Buy now all 100 at 33¢/.test(text(M, 'scn-say')), text(M, 'scn-say'));
    eq(P.S.calls.filter((c) => /side=b/.test(c)).length, 0); P.tap(M, 'Chiefs to win'); await P.drain(); M = fold(P, 'mkt'); eq(P.pressed(M), ['Chiefs to win']); eq(JSON.parse(mem['ce-gd-side']), { game: 'nfl:' + F.ID, team: '12', ticker: A.desk.market.b.ticker }, 'kept by team and contract');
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
  await check('G6 wallets on the page: the saved record, recent buying and selling, the change in shares and what is held are four labelled sections, each with its scope, what it is out of and its time; a scan that is missing, old or incomplete says so; nothing is tied to a game the server did not match', async () => {
    const A = await build('live'); const now0 = A.at;
    const scan = (alerts, more) => (pg) => Object.assign({ asOf: new Date(pg.now - 60000).toISOString(), minutes: 180, minStake: 50000, minAdd: 10000, wallets: 43, failed: 0, partial: 0, withheld: 0, unread: 0, ok: new Array(43).fill('0x'), alerts }, more || {});
    const add = (o) => Object.assign({ id: 'w1|sfkc', whale: 'Whale One', cat: 'NFL', rec: { net: 1, n: 1 }, title: 'SF v KC', grouped: true, outcome: 'Chiefs', other: '49ers', added: 60000, paid: 0.6, shares: 100000, stake: 180000, cur: 0.67, lean: 'for', net: { for: 300000, against: 0, lean: 'for', legs: [], adds: [{ usd: 60000, outcome: 'Chiefs', paid: 0.6 }] }, last: now0 - 600, ref: { event: F.EV } }, o);
    const secs = (M) => byClass(M, 'wsec').map((e) => e.textContent.replace(/ +/g, ' ')); const mkt = async (P) => { await P.go('#g=nfl:' + F.ID); return openFold(P, 'mkt'); };
    // ---- no scan behind the answer: sections 2 to 4 say so, and section 1 is still the saved record
    let P = open(A); let M = await mkt(P); let S4 = secs(M); eq(S4.length, 4); eq(S4.map((t) => t.slice(0, 2)), ['1.', '2.', '3.', '4.']);
    assert.ok(/^1\. Saved record ?4 of 43 tracked wallets pass the static screens for NFL\. One of them accounts for 82\.6% of that group's saved NFL profit \(\$9\.1M of \$11M\)\./.test(S4[0]), S4[0]);
    assert.ok(/Scope: profit in NFL markets as saved when the wallet list was built, 20\d\d-\d\d-\d\d \(\d+ days? ago\)\. Out of: the 4 wallets that pass, not all 43 and not every bettor\./.test(S4[0]), S4[0]);
    for (const t of S4.slice(1)) assert.ok(/The wallet scan is switched off on this server\./.test(t), t);
    // ---- a scan with nothing for this game, every wallet read whole: "none" means none
    P = open(A, { scan: scan([]) }); M = await mkt(P); S4 = secs(M);
    assert.ok(/^2\. Recent buying and selling ?No tracked wallet is listed for this game in the last 3 hours\. ?Scope: fills in the last 3 hours, net of the other direction on the same outcome, and only a net add of \$10k or more on a holding of \$50k or more\. Out of: 43 of 43 tracked wallets were read whole\. Dollars spent, not shares, and not what is held\.$/.test(S4[1]), S4[1]);
    assert.ok(/^3\. Net change in shares ?Nothing listed, for the same reason\. ?Scope: shares bought minus shares sold in the same 3 hours, per outcome\. This is the direction\./.test(S4[2]), S4[2]);
    assert.ok(/^4\. What they hold now ?No holding is shown: holdings are only read for a wallet listed above\. ?Scope: this game's winner market on Polymarket and any title market it decides, both outcomes, as read in the scan\. Not other accounts, not other venues, not Kalshi\./.test(S4[3]), S4[3]);
    assert.ok(/Scan read .* \(60s ago\)\. The scan runs every five minutes/.test(M.textContent), 'its own time, apart from the quote\'s'); assert.ok(!/not the same as none/.test(M.textContent));
    // ---- the same empty answer from a scan that could not read everything: "none" is not claimed
    P = open(A, { scan: scan([], { failed: 1, partial: 2, unread: 3, ok: new Array(37).fill('0x') }) }); M = await mkt(P); S4 = secs(M);
    for (const t of S4.slice(1)) assert.ok(/That is not the same as none: 1 wallet could not be read at all; 2 wallets traded too much to be read in full, so nothing is said about them; 3 markets left out because what a wallet holds there could not be read whole\./.test(t), t);
    assert.ok(/Out of: 37 of 43 tracked wallets were read whole; 1 wallet could not be read at all/.test(S4[1]));
    // ---- one wallet on this game: three different answers about it
    P = open(A, { scan: scan([add({})]) }); M = await mkt(P); S4 = secs(M);
    assert.ok(/^2\. Recent buying and selling ?Whale One bought \$60k of Chiefs at an average of 60¢\. Last fill /.test(S4[1]), S4[1]); assert.ok(/^3\. Net change in shares ?Whale One: \+100,000 shares of Chiefs\./.test(S4[2]), S4[2]);
    assert.ok(/^4\. What they hold now ?Whale One is paid \$300k if Chiefs win and \$0 if 49ers win\. ?Scope/.test(S4[3]), S4[3]);
    // dollars in, shares out; both sides held; holdings not all read; a leg that could not be placed; a market maker
    P = open(A, { scan: scan([add({ added: 20000, shares: -20000, lean: 'hedged', bookPartial: true, quiet: true, maker: { is: true, kind: 'maker', why: ['x'] }, net: { for: 300000, against: 250000, lean: 'hedged', legs: [{}], adds: [] } })]) }); M = await mkt(P); S4 = secs(M);
    assert.match(S4[1], /Whale One bought \$20k of one side at an average of 60¢\. Flagged as a likely market maker/);
    assert.doesNotMatch(S4[1], /of Chiefs|trim of its position/);
    assert.match(S4[2], /change in shares was not given/);
    assert.ok(/Whale One is paid \$300k if Chiefs win and \$250k if 49ers win\. Both sides are held: the two legs are shown, not netted into a direction\. Known so far: its other holdings could not all be read, so this is not its whole position\./.test(S4[3]), S4[3]);
    P = open(A, { scan: scan([add({ lean: 'unknown', net: { for: 300000, against: 0, lean: 'unknown', legs: [], unsure: [{ why: 'size' }], adds: [] } })]) }); M = await mkt(P);
    assert.ok(/Whale One: not read\. A leg of its position could not be placed, so no direction is given\./.test(secs(M)[3]) && !/is paid \$300k/.test(M.textContent));
    P = open(A, { scan: scan([add({ lean: 'against', net: { for: 100000, against: 300000, lean: 'against', legs: [{}], adds: [] } })]) }); M = await mkt(P); assert.ok(/Its position is against Chiefs: the buy above was a hedge\./.test(secs(M)[3]));
    // ---- sales: what is left in dollars, in shares when no cost was given, under a share, nothing, or not read
    const sell = (o) => Object.assign({ id: 's1', sell: true, kind: 'trim', whale: 'Whale Two', cat: 'NFL', rec: { net: 1, n: 1 }, title: 'SF v KC', outcome: '49ers', sold: 50000, price: 0.5, shares: 100000, heldShares: 20000, left: 9000, last: now0 - 300, ref: { event: F.EV } }, o);
    const left = async (o) => { const Q = open(A, { scan: scan([sell(o)]) }); const Mq = await mkt(Q); return secs(Mq); };
    S4 = await left({}); assert.ok(/Whale Two sold \$50k of 49ers at 50¢\./.test(S4[1]) && /Whale Two: −100,000 shares of 49ers\./.test(S4[2]) && /Whale Two after that sale: 20,000 shares of 49ers \(\$9k at cost\)\./.test(S4[3]), S4.join(' || '));
    assert.ok(/Whale Two after that sale: 120,000 shares of 49ers \(what they cost was not given\)\./.test((await left({ heldShares: 120000, left: null }))[3]));
    assert.ok(/Whale Two: not read\. What it holds here could not be read whole, so nothing is said about what is left\./.test((await left({ heldShares: null, left: null }))[3]));
    assert.ok(/after that sale: under 1 share of 49ers\./.test((await left({ heldShares: 0.4, dust: true, left: 0 }))[3])); S4 = await left({ kind: 'exit', heldShares: 0, left: 0 }); assert.ok(/Whale Two sold out of 49ers \(\$50k\) at 50¢\./.test(S4[1]) && /after that sale: nothing left of 49ers\./.test(S4[3]), S4.join(' || '));
    // ---- only what the server matched to this game; another game's and an unmatched one are not borrowed
    P = open(A, { scan: scan([add({ id: 'other', whale: 'Elsewhere', ref: { event: 'KXNFLGAME-26DEC27DENLAC' } }), add({ id: 'nomatch', whale: 'Nowhere', ref: undefined, refMiss: 'outcome' })]) }); M = await mkt(P);
    assert.ok(!/Elsewhere|Nowhere/.test(M.textContent) && /No tracked wallet is listed for this game/.test(secs(M)[1])); assert.ok(/1 other NFL wallet alert could not be matched to a game on this board: it is on the Alerts tab and in none of the above\./.test(M.textContent));
    // ---- an old scan is flagged, and the section is redrawn when a newer one arrives
    P = open(A, { scan: (pg) => Object.assign(scan([add({})])(pg), { asOf: new Date(pg.now - 15 * 60000).toISOString() }) }); M = await mkt(P);
    assert.ok(/The wallet scan is 15 min old\. It runs every five minutes, so at least one has been missed: what is below may have changed\./.test(text(M, 'flag')), text(M, 'flag'));
    P.S.scan = scan([]); await tick(P, 60000); await tick(P, 10000); M = fold(P, 'mkt'); assert.ok(!/The wallet scan is 15 min old/.test(M.textContent) && /No tracked wallet is listed for this game/.test(M.textContent), 'the newer scan replaced it on the next refresh');
    // ---- a game with no market: no wallet activity can be tied to it, and that is what it says
    const N = await build('live', { market: false }); P = open(N, { scan: scan([add({})]) }); await P.go('#g=nfl:' + F.ID); M = await openFold(P, 'mkt'); assert.ok(!/Whale One/.test(M.textContent));
    // ---- the page makes no request of its own for any of this
    P = open(A, { scan: scan([add({})]) }); await P.drain(); const before = P.S.calls.filter((c) => /alerts/.test(c)).length; await mkt(P); eq([before, P.S.calls.filter((c) => /alerts/.test(c)).length], [1, 1], 'the desk reads the scan the page already asked for when it started, and asks for none itself');
  });
  await check('G4 kick-off times kept: the cut-off is an instant, a game on the same day counts only if it was over, one with no time is left out and said to be, and a missing time column falls back to whole days', async () => {
    const HEAD = 'game_id,season,game_type,week,gameday,weekday,gametime,away_team,away_score,home_team,home_score,location,overtime,espn,stadium';
    const row = (id, type, wk, day, time, away, as, home, hs, espn, loc) => [id, day.slice(0, 4) - (Number(day.slice(5, 7)) < 6 ? 1 : 0), type, wk, day, 'Sunday', time, away, as, home, hs, loc || 'Home', 0, espn || '', 'Made-up Field'].join(',');
    const day = '2026-12-27';
    const csv = [HEAD, row('2025_17_AAA_BBB', 'REG', 17, '2025-12-28', '13:00', 'AAA', 0, 'BBB', 6), row('2026_15_AAA_BBB', 'REG', 15, '2026-12-26', '', 'AAA', 1, 'BBB', 0),
      row('2026_16_AAA_BBB_early', 'REG', 16, day, '09:30', 'AAA', 20, 'BBB', 10), row('2026_16_AAA_BBB_one', 'REG', 16, day, '13:00', 'AAA', 3, 'BBB', 0), row('2026_16_AAA_BBB_notime', 'REG', 16, day, '', 'AAA', 14, 'BBB', 0),
      row('2026_16_AAA_BBB', 'REG', 16, day, '16:25', 'AAA', 30, 'BBB', 0, '900'), row('2026_16_AAA_BBB_night', 'REG', 16, day, '20:20', 'AAA', 7, 'BBB', 0), row('2026_17_AAA_BBB', 'REG', 17, '2027-01-03', '13:00', 'AAA', 9, 'BBB', 0)].join('\n');
    await withLibs({}, async (lib) => { const T = lib('desk')._test; const arch = T.parseArchive(csv); const me = arch.byEspn['900'];
      eq([arch.times, arch.noTime, new Date(me.t * 1000).toISOString()], [true, 2, '2026-12-27T21:25:00.000Z'], 'the kick-off is kept as an instant; two played rows have no time, and that is counted');
      const h = T.historyFor(arch, me, { start: me.t });
      eq([h.cutoff.from, h.cutoff.timeKnown, h.cutoff.conflict, h.cutoff.t, h.game.day], ['scoreboard', true, false, me.t, day]);
      eq([h.series.all.n, h.series.all.aWins, h.series.all.bWins], [3, 2, 1], 'last season, yesterday, and this morning\'s game that was over by 4:25. Not the one o\'clock game, not the game with no time, not this game, nothing later');
      eq(h.incomplete.left.map((x) => x.id + ':' + x.why).sort(), ['2026_16_AAA_BBB_notime:no-time', '2026_16_AAA_BBB_one:running']); eq(h.series.all.left.length, 2); eq(h.a.season.n, 2, 'the season form leaves the same two out');
      assert.ok(/over before kick-off on 2026-12-27/.test(h.cut));
      // the archive alone (no scoreboard time): the same answer, from its own clock time
      const h2 = T.historyFor(arch, me, {}); eq([h2.cutoff.from, h2.cutoff.timeKnown, h2.series.all.n, h2.incomplete.left.length], ['archive', true, 3, 2]);
      // a file with no time column: whole days, and nothing else from that day is counted either way
      const bare = csv.split('\n').map((l) => { const c = l.split(','); c.splice(6, 1); return c.join(','); }).join('\n'); const arch2 = T.parseArchive(bare); const me2 = arch2.byEspn['900'];
      eq([arch2.times, me2.t], [false, null]); const h3 = T.historyFor(arch2, me2, {}); eq([h3.cutoff.timeKnown, h3.series.all.n, h3.incomplete.left.length, h3.incomplete.archiveHasTimes], [false, 2, 4, false], 'last season and yesterday; all four other games that day are unplaceable');
      assert.ok(/over before 2026-12-27/.test(h3.cut) && !/kick-off/.test(h3.cut));
      // ...unless the scoreboard supplies this game's time: then the games that day with no time of their own are still left out
      const h4 = T.historyFor(arch2, me2, { start: me.t }); eq([h4.cutoff.from, h4.cutoff.timeKnown, h4.series.all.n, h4.incomplete.left.every((x) => x.why === 'no-time'), h4.incomplete.left.length], ['scoreboard', true, 2, true, 4]);
    });
  });
  await check('G4 a moved game, a corrected result, the first game of a season, a playoff game, and a result that is not in yet: each is frozen at the right moment and labelled', async () => {
    const HEAD = 'game_id,season,game_type,week,gameday,weekday,gametime,away_team,away_score,home_team,home_score,location,overtime,espn,stadium';
    const row = (id, season, type, wk, day, time, away, as, home, hs, espn, loc) => [id, season, type, wk, day, 'Sunday', time, away, as, home, hs, loc || 'Home', 0, espn || '', 'Made-up Field'].join(',');
    await withLibs({}, async (lib) => { const T = lib('desk')._test; const G2 = require(path.join(root, 'assets', 'game.js'));
      // ---- moved: the archive still has Sunday 4:25; the scoreboard says Tuesday night. AAA played CCC on the Monday.
      let arch = T.parseArchive([HEAD, row('2026_15_AAA_BBB', 2026, 'REG', 15, '2026-12-20', '13:00', 'AAA', 10, 'BBB', 3), row('2026_16_AAA_BBB', 2026, 'REG', 16, '2026-12-27', '16:25', 'AAA', '', 'BBB', '', '900'), row('2026_16_CCC_AAA', 2026, 'REG', 16, '2026-12-28', '20:15', 'CCC', 21, 'AAA', 0)].join('\n'));
      let me = arch.byEspn['900']; const tue = G2.kickoffET('2026-12-29', '20:15');
      let h = T.historyFor(arch, me, { start: tue }); eq([h.cutoff.conflict, h.cutoff.from, h.cutoff.day, h.cutoff.t, h.a.season.n], [true, 'archive', '2026-12-27', me.t, 1], 'two start times: the earlier is the cut-off, so the Monday game (which a Tuesday cut-off would count) is not counted');
      eq(h.cutoff.other, { archive: me.t, scoreboard: tue });
      // moved the other way: the scoreboard has Saturday, the archive still has Sunday
      const sat = G2.kickoffET('2026-12-26', '16:30'); h = T.historyFor(arch, me, { start: sat }); eq([h.cutoff.conflict, h.cutoff.from, h.cutoff.day, h.game.day], [true, 'scoreboard', '2026-12-26', '2026-12-26']);
      // half an hour is not a move
      h = T.historyFor(arch, me, { start: me.t + 1500 }); eq([h.cutoff.conflict, h.cutoff.from], [false, 'scoreboard']);
      // the archive has a day and no time; the scoreboard has another day
      arch = T.parseArchive([HEAD, row('2026_16_AAA_BBB', 2026, 'REG', 16, '2026-12-27', '', 'AAA', '', 'BBB', '', '900')].join('\n')); me = arch.byEspn['900'];
      eq([T.cutoffFor(me, tue).day, T.cutoffFor(me, tue).timeKnown, T.cutoffFor(me, tue).conflict, T.cutoffFor(me, sat).day, T.cutoffFor(me, sat).timeKnown], ['2026-12-27', false, true, '2026-12-26', true]);
      eq(T.cutoffFor(me, null), { id: '2026_16_AAA_BBB', day: '2026-12-27', t: null, from: 'archive', timeKnown: false, conflict: false });
      // ---- a corrected result: the same game listed again replaces the first listing, it is not a second game
      arch = T.parseArchive([HEAD, row('2026_15_AAA_BBB', 2026, 'REG', 15, '2026-12-20', '13:00', 'AAA', 10, 'BBB', 13), row('2026_15_AAA_BBB', 2026, 'REG', 15, '2026-12-20', '13:00', 'AAA', 16, 'BBB', 13), row('2026_16_AAA_BBB', 2026, 'REG', 16, '2026-12-27', '16:25', 'AAA', 1, 'BBB', 0, '900')].join('\n'));
      h = T.historyFor(arch, arch.byEspn['900'], {}); eq([h.series.all.n, h.series.all.aWins, h.series.all.bWins], [1, 1, 0], 'one meeting, with the corrected score');
      // ---- the first game of a season: no season form, and the gap is the off-season
      arch = T.parseArchive([HEAD, row('2025_17_AAA_BBB', 2025, 'REG', 17, '2026-01-04', '13:00', 'AAA', 20, 'BBB', 17), row('2025_18_CCC_AAA', 2025, 'WC', 19, '2026-01-11', '16:30', 'CCC', 10, 'AAA', 24), row('2026_01_AAA_BBB', 2026, 'REG', 1, '2026-09-13', '13:00', 'AAA', '', 'BBB', '', '900')].join('\n'));
      h = T.historyFor(arch, arch.byEspn['900'], {}); eq([h.a.season.n, h.a.opener, h.a.rest, h.a.restFrom.sameSeason, h.a.streak.n, h.a.streak.spans, h.a.last5.n], [0, true, 245, false, 2, true, 2], 'nothing this season; 245 days is the off-season; the two straight wins are last season\'s');
      eq([h.b.opener, h.b.rest, h.b.streak.spans], [true, 252, true]);
      // ---- a playoff game: the season so far includes the playoff games already played, and the regular season is given on its own
      arch = T.parseArchive([HEAD, row('2026_17_AAA_BBB', 2026, 'REG', 17, '2027-01-03', '13:00', 'AAA', 20, 'BBB', 17), row('2026_19_CCC_AAA', 2026, 'WC', 19, '2027-01-10', '16:30', 'CCC', 10, 'AAA', 24), row('2026_20_AAA_BBB', 2026, 'DIV', 20, '2027-01-17', '15:00', 'AAA', '', 'BBB', '', '900', 'Neutral')].join('\n'));
      h = T.historyFor(arch, arch.byEspn['900'], {}); eq([h.game.post, h.game.type, h.game.neutral, h.a.season.n, h.a.regular.n, h.b.season.n, h.b.regular.n, h.series.regular.n, h.series.all.n], [true, 'DIV', true, 2, 1, 1, 1, 1, 1]);
      eq(T.historyFor(T.parseArchive([HEAD, row('2026_16_AAA_BBB', 2026, 'REG', 16, '2026-12-27', '16:25', 'AAA', '', 'BBB', '', '900')].join('\n')), { id: '2026_16_AAA_BBB', season: 2026, type: 'REG', week: 16, day: '2026-12-27', t: null, away: 'AAA', home: 'BBB', as: null, hs: null }, {}).a.regular, null, 'a regular-season game has no separate regular-season line');
      // ---- an earlier game with no result in the file yet: said, not silently missing
      arch = T.parseArchive([HEAD, row('2026_14_AAA_BBB', 2026, 'REG', 14, '2026-12-13', '13:00', 'AAA', 20, 'BBB', 17), row('2026_15_AAA_CCC', 2026, 'REG', 15, '2026-12-20', '13:00', 'AAA', '', 'CCC', ''), row('2026_15_DDD_EEE', 2026, 'REG', 15, '2026-12-20', '13:00', 'DDD', '', 'EEE', ''), row('2026_16_AAA_BBB', 2026, 'REG', 16, '2026-12-27', '16:25', 'AAA', '', 'BBB', '', '900'), row('2026_17_AAA_BBB', 2026, 'REG', 17, '2027-01-03', '13:00', 'AAA', '', 'BBB', '')].join('\n'));
      h = T.historyFor(arch, arch.byEspn['900'], {}); eq(h.incomplete.pending, [{ id: '2026_15_AAA_CCC', day: '2026-12-20' }], 'last week\'s game of one of these teams; not another pair\'s, not this game, not next week\'s'); eq([h.a.pending.length, h.b.pending.length], [1, 0]);
    });
    // ---- through the server and the page: the sample game, asked for with the scoreboard's kick-off
    const A = await build('final'); eq([A.hist.cutoff.from, A.hist.cutoff.timeKnown, A.hist.cutoff.conflict, A.hist.cutoff.t, A.hist.incomplete.left, A.hist.incomplete.pending], ['scoreboard', true, false, F.KICK, [], []]);
    eq([A.hist.series.all.n, A.hist.series.all.aWins, A.hist.series.all.bWins, A.hist.a.streak.n, A.hist.a.streak.spans, A.hist.a.season.n], [10, 3, 7, 7, false, 14], 'the dated facts are unchanged by the finer cut-off');
    const P = open(A); await P.go('#g=nfl:' + F.ID); const Hf = await openFold(P, 'hist'); assert.ok(P.S.calls.some((c) => /view=history&game=401873153&start=1798406700$/.test(c)), 'the page sends the scoreboard\'s kick-off: ' + P.S.calls.filter((c) => /history/.test(c)).join(' '));
    assert.ok(/Cut-off\. +Kick-off, .* your time, from the scoreboard\. A game counts only if it kicked off at least 4 hours before that, so that it was over\./.test(scope(Hf)), scope(Hf)); assert.ok(!/Left out|Not in yet|Two start times/.test(scope(Hf)));
    // the same page with a moved game, a left-out game and a missing result: each is said before any figure
    const B = JSON.parse(JSON.stringify(A)); B.hist.cutoff.conflict = true; B.hist.cutoff.from = 'archive'; B.hist.cutoff.other = { archive: F.KICK, scoreboard: F.KICK + 2 * 86400 }; B.hist.incomplete.left = [{ id: 'x', day: '2026-12-27', why: 'running' }, { id: 'y', day: '2026-12-27', why: 'no-time' }]; B.hist.incomplete.pending = [{ id: 'z', day: '2026-12-20' }];
    const Q = open(B); await Q.go('#g=nfl:' + F.ID); const Hq = scope(await openFold(Q, 'hist'));
    assert.ok(/Two start times\. +The results archive and the scoreboard do not agree on when this game starts\. It may have been moved\. The earlier of the two is used as the cut-off/.test(Hq), Hq);
    assert.ok(/Left out\. +2 games of these teams on 2026-12-27 could not be placed before kick-off \(one kicked off under 4 hours earlier and may not have been over; one has no kick-off time\)\. They are in no figure below\./.test(Hq), Hq);
    assert.ok(/Not in yet\. +1 earlier game of these teams \(2026-12-20\) has no result in the archive yet\. The figures below are missing it\./.test(Hq), Hq);
    // the first game of a season and a playoff game on the page
    const C = JSON.parse(JSON.stringify(A)); C.hist.a.opener = true; C.hist.a.season = { n: 0, w: 0, l: 0, t: 0, streak: null, last: null }; C.hist.a.rest = 245; C.hist.a.restFrom = { day: '2026-01-11', season: 2025, sameSeason: false }; C.hist.a.streak.spans = true; C.hist.game.post = true; C.hist.game.neutral = true; C.hist.a.regular = { n: 17, w: 13, l: 4, t: 0 }; C.hist.b.regular = { n: 17, w: 10, l: 7, t: 0 };
    const Rr = open(C); await Rr.go('#g=nfl:' + F.ID); const rows = tableRows(await openFold(Rr, 'hist'), 'form');
    eq(rows[1], '2026 season, playoff games so far included | none (0 games): nothing played yet | 9–5 (14 games)'); eq(rows[2], '2026 regular season only | 13–4 | 10–7'); assert.ok(/won 7 in a row, back into an earlier season/.test(rows[3]), rows[3]);
    assert.ok(/this game is at a neutral site/.test(rows[5])); eq(rows[6].split(' | ')[1], '245 (since the 2025 season: the off-season, not rest)');
    // a kick-off the archive could not give and the scoreboard did not send: the day, and it says so
    const D0 = JSON.parse(JSON.stringify(A)); D0.hist.cutoff = { day: '2026-12-27', t: null, from: 'archive', timeKnown: false, conflict: false, other: null, span: 14400 }; const U = open(D0); await U.go('#g=nfl:' + F.ID);
    assert.ok(/Cut-off\. +The day of the game, 2026-12-27: its kick-off time is not known, so nothing else played that day is counted either way\./.test(scope(await openFold(U, 'hist'))));
    // the season comparison for a playoff game is the whole regular season, and for a game of another season it is withheld
    const HEAD2 = 'game_id,season,game_type,week,gameday,weekday,gametime,away_team,away_score,home_team,home_score,location,overtime,espn,stadium';
    const wc = [HEAD2, ['2026_19_SF_KC', 2026, 'WC', 19, '2026-12-27', 'Sunday', '16:25', 'SF', '', 'KC', '', 'Home', 0, F.ID, 'x'].join(',')].join('\n');
    const W = await build('live', {}, { archive: wc }); eq([W.desk.ranks.ok, W.desk.ranks.cut, W.desk.ranks.post, W.desk.ranks.why], [true, false, true, null], 'a playoff game in play: the regular season is all before it, so it is shown, uncut');
    const Pw = open(W); await Pw.go('#g=nfl:' + F.ID); assert.ok(/all of it: this is a playoff game, and no playoff game is in these figures/.test((await openFold(Pw, 'match')).textContent));
    const old = [HEAD2, ['2024_16_SF_KC', 2024, 'REG', 16, '2026-12-27', 'Sunday', '16:25', 'SF', '', 'KC', '', 'Home', 0, F.ID, 'x'].join(',')].join('\n');
    const O = await build('live', {}, { archive: old }); eq([O.desk.ranks.ok, O.desk.ranks.why], [false, 'season']); const Po = open(O); await Po.go('#g=nfl:' + F.ID); assert.ok(/the season file that was read is for another season than this game/.test((await openFold(Po, 'match')).textContent));
    // the route takes a start only when it is a plausible instant
    await withLibs({ now: () => F.KICK * 1000 }, async (lib) => { const real = global.fetch; global.fetch = F.fetchStub(); try { const Dk = lib('desk');
      eq((await Dk.history('nfl', F.ID, 'DROP TABLE')).cutoff.from, 'archive'); eq((await Dk.history('nfl', F.ID, '12')).cutoff.from, 'archive'); eq((await Dk.history('nfl', F.ID, String(F.KICK))).cutoff.from, 'scoreboard'); } finally { global.fetch = real; } });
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

  await check('G1/G2 Refresh a correction, switch contracts, lose the path, reverse teams, replace a ticker', async () => {
    const A = await build('live');
    const P = open(A);
    await P.go('#g=nfl:' + F.ID);
    const M = await openFold(P, 'mkt');
    const refresh = async () => { P.now += 10000; A.desk.asOf = new Date(P.now).toISOString(); await tick(P, 10000); };
    const play = A.desk.plays.list.filter((p) => p.key).at(-1);
    play.text = 'Catch overturned on review.';
    await refresh();
    assert.match(P.els.gDesk.textContent, /Catch overturned on review/);
    A.deskB.path.pts = structuredClone(A.desk.path.pts);
    P.tap(M, 'Chiefs to win'); await P.drain();
    assert.match(text(P.els.gDesk, 'tl-cap'), /Kalshi.*Chiefs to win/);
    A.deskB.path = { ok: false, pts: [] };
    await refresh();
    assert.match(text(P.els.gDesk, 'tl-cap'), /Prices seen on this device.*Chiefs to win/);
    for (const o of [A.desk, A.desk.market, A.desk.people]) [o.a, o.b] = [o.b, o.a];
    A.desk.path = A.deskB.path;
    await refresh();
    eq(P.pressed(fold(P, 'mkt')), ['Chiefs to win']);
    assert.match(text(P.els.gDesk, 'tl-cap'), /Chiefs to win/);
    A.desk.market.a.ticker += '-REPLACED';
    await refresh();
    assert.match(fold(P, 'mkt').textContent, /Choose a market again/);
    assert.doesNotMatch(fold(P, 'mkt').textContent, /Sell now|Buy now/);
  });

  await check('G2/G5 A terminal score clears the try even without new points. A later envelope cannot reopen it', async () => {
    const A = await build('live', { period: 4, score: { a: 9, b: 20 } });
    const P = open(A); await P.go('#g=nfl:' + F.ID);
    const S = await openFold(P, 'scn'); await openFold(P, 'mkt');
    const row = byClass(S, 'scn-acts')[0].all.find((e) => e.attrs && e.attrs['aria-label'] === 'Add a score for SF');
    P.tap(row, 'Touchdown'); await P.drain();
    assert.match(text(S, 'scn-score'), /SF 15, KC 20/);
    const end = await build('final');
    P.S.A = end; P.now = end.at * 1000; await tick(P, 10000);
    assert.match(text(S, 'scn-score'), /Final.*SF 9, KC 20/);
    assert.doesNotMatch(fold(P, 'mkt').textContent, /Sell now|Buy now|straight back|calculator, alerts/);
    eq(P.inputs(fold(P, 'mkt')).length, 0);
    P.S.A = await build('live');
    P.S.A.desk.asOf = new Date(P.now + 10000).toISOString();
    await tick(P, 10000);
    assert.match(text(S, 'scn-score'), /Final.*SF 9, KC 20/);
    P.S.A.desk.times = end.desk.times;
    await tick(P, 10000);
    assert.match(text(S, 'scn-score'), /Final.*SF 9, KC 20/);
  });

  await check('G3/G7 Corrected IDs, duplicates and reversed feeds cannot add trips or manufacture a run', async () => {
    const A = (await build('final')).desk;
    await withLibs({}, async (lib) => {
      const T = lib('desk')._test;
      const s = F.summary('final');
      const prev = s.drives.previous;
      prev.reverse(); prev.push(structuredClone(prev.at(-1)));
      prev[0].plays.push(structuredClone(prev[0].plays[0]));
      const r = T.readDrives(s, A);
      eq([r.list.length, r.plays.length, new Set(r.plays.map((p) => p.id)).size], [12, 34, 34]);
      eq(T.redZone(r, 'a'), A.stats.a.rz);
      const ball = { id: 1, side: 'b', scoring: true, pts: 2, score: { a: 60, b: 60 }, t: 1 };
      const hoop = { id: 2, side: 'a', scoring: true, pts: 2, score: { a: 62, b: 60 }, t: 2 };
      eq(T.run([hoop, ball, hoop, hoop]), { side: 'a', pts: 2, baskets: 1, since: 2 });
      eq(T.run([ball, hoop, { ...hoop, id: 3 }]), null);
      eq(T.run([ball, hoop], { a: { score: 67 }, b: { score: 60 } }), null);
    });
  });

  await check('G4 A one-team report leaves the opponent unknown. A later poll with Friday entries keeps dated game-day evidence', async () => {
    const A = await build('live', { noReport: true });
    const P = open(A); await P.go('#g=nfl:' + F.ID);
    await openFold(P, 'match');
    const old = (await build('pre', { noReport: true })).desk;
    const latest = structuredClone(A);
    await withLibs({}, async (lib) => {
      const s = F.summary('live'); s.injuries = s.injuries.slice(0, 1);
      const people = lib('desk')._test.readPeople(s, A.desk, null, F.ID, AT.live);
      eq([people.aCovered, people.bCovered], [true, false]);
    });
    latest.desk.people = old.people;
    P.S.A = latest; P.now += 10000; await tick(P, 10000);
    assert.match(fold(P, 'match').textContent, /Inactive \(last confirmed\)/);
    assert.match(fold(P, 'match').textContent, /Active \(last confirmed\)/);
  });

  await check('G6 Actual SF and KC fills, verified sale, and incomplete coverage through the wallet scan', async () => {
    const slug = 'nfl-sf-kc-2026-12-27';
    const sf = { condition_id: 'mock', slug, event_slug: slug, title: 'San Francisco 49ers vs Kansas City Chiefs', status: 'OPEN', outcome_index: 0, outcome: '49ers', opposite_outcome: 'Chiefs', avg_price: 0.5, current_price: 0.5, current_size: 120000 };
    const kc = { ...sf, outcome: 'Chiefs', opposite_outcome: '49ers', outcome_index: 1, current_size: 300000 };
    const fill = (q, side, size) => ({ timestamp: AT.live - 60, type: 'TRADE', side, size, usdc_size: size / 2, condition_id: q.condition_id, slug, title: q.title, outcome: q.outcome, outcome_index: q.outcome_index });
    const wallet = { w: 'mock', name: 'Mock', cats: [{ k: 'NFL', grade: 'strong', net: 95000, n: 50, roi: 0.05 }] };
    const net = F.net({ phase: 'live' });
    const run = async (fills, legs, partial, want, tell) => {
      const getJson = async (u) => {
        if (u.includes('/activity')) return { data: fills, pagination: { has_more: false } };
        if (u.includes('/positions')) return { data: legs, pagination: { has_more: partial && !u.includes('condition=') } };
        return net.getJson(u);
      };
      await withLibs({ now: () => AT.live * 1000, getJson, kget: net.kget }, async (lib) => {
        const data = require('../lib/whales.json'); const saved = data.wallets;
        try {
          data.wallets = [wallet];
          const scan = await lib('alerts').board();
          const view = G.walletView({ scan, event: F.EV, cat: 'NFL', now: AT.live });
          eq(view.rows.map((r) => [r.flow.outcome, r.flow.dir, r.flow.usd, r.change.shares]), want);
          eq([view.coverage.complete, view.coverage.whole], [!partial, partial ? 0 : 1]);
          eq(scan.alerts.map((a) => require('../assets/core').whaleNote(a).tell), [tell]);
        } finally { data.wallets = saved; }
      });
    };
    const original = global.fetch; global.fetch = F.fetchStub();
    try {
      const buy = fill(sf, 'BUY', 40000);
      await run([buy], [sf, kc], false, [['49ers', 'bought', 20000, 40000]], false);
      await run([fill(sf, 'BUY', 80000), fill(kc, 'BUY', 40000)], [sf, kc], false, [['49ers', 'bought', 40000, 80000], ['Chiefs', 'bought', 20000, 40000]], false);
      await run([fill(sf, 'SELL', 100000)], [sf], false, [['49ers', 'sold', 50000, -100000]], true);
      await run([buy], [sf], true, [['49ers', 'bought', 20000, 40000]], false);
      await run([buy], [sf], false, [['49ers', 'bought', 20000, 40000]], true);
    } finally { global.fetch = original; }
  });

  await check('G8 Preserve read time across a warm cache. Unknown fees, future quotes and sub-contract size are not actionable', async () => {
    const net = F.net({ phase: 'live', market: false });
    let now = Date.parse('2026-12-28T05:05:00Z');
    const old = global.fetch; global.fetch = F.fetchStub();
    const cached = require('../lib/kalshi').cached;
    try {
      await withLibs({ now: () => now, cached, getJson: net.getJson, kget: net.kget }, async (lib) => {
        const D = lib('desk');
        const first = await D.game('nfl', F.ID);
        now += 132000;
        const again = await D.game('nfl', F.ID);
        eq([again.times.score, now / 1000 - again.times.score], [first.times.score, 132]);
      });
      const live = F.net({ phase: 'live' });
      await withLibs({ now: () => AT.live * 1000, getJson: live.getJson, kget: (route, args) => {
        if (route === '/series/KXNFLGAME') throw new Error('fee fixture');
        return live.kget(route, args);
      } }, async (lib) => { eq((await lib('desk').game('nfl', F.ID)).market.feeMult, null); });
    } finally { global.fetch = old; }
    const quote = { now: 1000, at: 2000, bid: 0.59, ask: 0.61, qty: 100, bidSize: 250, side: 'sell' };
    eq(G.fillable(quote).why, 'future');
    eq(G.fillable({ ...quote, at: 1000, bidSize: 0.1 }).why, 'zero-size');
    const game = { id: 'g', day: '2026-12-27', away: 'SF', home: 'KC', as: 9, hs: 20 };
    eq(G.index([game, { ...game, final: false, rev: 2 }, { ...game, rev: 1 }]).n, 0);
  });

  await check('G7 UFC live round and scheduled length, swapped names and terminal descriptions', async () => {
    const event = 'KXUFCFIGHT-26DEC28AAABBB', date = '2026-12-28T18:00:00Z';
    const markets = ['AAA', 'BBB'].map((name) => ({ ticker: event + '-' + name, event_ticker: event, yes_sub_title: name, occurrence_datetime: date, status: 'active' }));
    const show = (state, description, times = 1) => withLibs({
      kget: async () => ({ markets }),
      getJson: async () => ({ events: [{ date, competitions: Array(times).fill({
        competitors: ['BBB', 'AAA'].map((displayName) => ({ athlete: { displayName } })),
        status: { type: { state, description }, period: 2, displayClock: '1:14' },
        format: { regulation: { periods: 5 } },
      }) }] }),
    }, async (lib) => (await lib('ufc').board()).games[0]);
    const bout = await show('in');
    eq([bout.state, bout.period, bout.rounds, bout.text], ['live', 2, 5, 'Round 2 of 5 · 1:14']);
    for (const desc of ['Draw', 'No contest', 'Result overturned']) eq((await show('post', desc)).text, desc);
    eq((await show('in', null, 2)).state, 'upcoming', 'ambiguous bouts are not matched');
  });

  await require('./correction-checks')({ check, build, open, openFold, byClass, text, tick });

  for (const r of results) console.log(r);
  const bad = results.filter((r) => r.startsWith('FAIL')).length;
  console.log('\n' + (results.length - bad) + ' of ' + results.length + ' checks passed (game desk, end to end).');
})();
