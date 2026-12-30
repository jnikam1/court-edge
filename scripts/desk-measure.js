// What the game desk costs, measured with made-up feeds: how many upstream requests the server makes, how big its
// answers are, and how long the page takes to draw them, for 1, 16 and 32 games in play, cold and warm.
// `node scripts/desk-measure.js` prints a table. It touches no live service.
//
// What this is NOT: a measurement of Vercel, Cloudflare, ESPN, Kalshi or a phone. Request counts and payload sizes are
// properties of the code and hold anywhere. The timings are this machine running the server code in-process and the
// page on the fake DOM in scripts/harness.js; they say how the work grows with the number of games, not how long it
// takes in production. No budget or uptime claim follows from them.
'use strict';
const path = require('path'); const { performance } = require('perf_hooks');
const { root, withLibs, page } = require('./harness.js'); const F = require('./fixtures/sfkc.js');
const NOW = F.KICK + 57 * 60;
const code = (i) => 'T' + String.fromCharCode(65 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
// n games in play on one day: the sample game's shape with other teams, each with its two Kalshi markets.
function slate(n) {
  const events = []; const markets = []; const summaries = {};
  for (let g = 0; g < n; g++) {
    const A = code(2 * g); const B = code(2 * g + 1); const id = String(500000 + g); const ev = JSON.parse(JSON.stringify(F.event('live')));
    ev.id = id; for (const c of ev.competitions[0].competitors) { const home = c.homeAway === 'home'; c.team = { id: (home ? 'h' : 'a') + id, abbreviation: home ? B : A, displayName: (home ? B : A) + ' Football Club', name: home ? B : A }; }
    ev.competitions[0].situation.possession = 'a' + id; ev.competitions[0].situation.possessionText = B + ' 2'; ev.competitions[0].situation.downDistanceText = '2nd & Goal at ' + B + ' 2';
    events.push(ev);
    const E = 'KXNFLGAME-26DEC27' + A + B; for (const [c, bid] of [[A, 0.31], [B, 0.67]]) markets.push({ ticker: E + '-' + c, event_ticker: E, status: 'active', yes_sub_title: c, yes_bid_dollars: String(bid), yes_ask_dollars: String(bid + 0.02), yes_bid_size_fp: '150', yes_ask_size_fp: '200', last_price_dollars: String(bid), volume_fp: '1000', occurrence_datetime: new Date((F.KICK + 3 * 3600) * 1000).toISOString() });
    const sum = JSON.parse(JSON.stringify(F.summary('live'))); const swap = (x) => (x === F.SF.id ? 'a' + id : x === F.KC.id ? 'h' + id : x);
    for (const c of sum.header.competitions[0].competitors) { const home = c.homeAway === 'home'; c.team = { id: (home ? 'h' : 'a') + id, abbreviation: home ? B : A, displayName: home ? B : A, name: home ? B : A }; }
    for (const d of (sum.drives.previous || []).concat(sum.drives.current ? [sum.drives.current] : [])) d.team.id = swap(d.team.id);
    for (const t of sum.boxscore.teams) t.team.id = swap(t.team.id); for (const t of sum.injuries) t.team.id = swap(t.team.id);
    summaries[id] = sum;
  }
  return { events, markets, summaries, first: '500000' };
}
async function server(n) {
  const S = slate(n); const count = { espn: 0, kalshi: 0, nflverse: 0 }; const memo = new Map();
  const net = { now: () => NOW * 1000,
    getJson: async (u) => { count.espn++; u = String(u); if (/scoreboard\?dates=20261227/.test(u)) return { events: S.events }; if (/scoreboard/.test(u)) return { events: [] }; const m = /summary\?event=(\d+)/.exec(u); if (m) return S.summaries[m[1]] || {}; if (/\/injuries/.test(u)) return F.report(); return {}; },
    kget: async (route, q) => { count.kalshi++; if (route === '/markets' && q && q.series_ticker === 'KXNFLGAME') return { markets: S.markets }; if (/candlesticks/.test(route)) return F.candles(q.start_ts, q.end_ts); if (/^\/series\//.test(route)) return { series: { fee_type: 'quadratic', fee_multiplier: 1 } }; return { markets: [], trades: [], candlesticks: [] }; },
    cached: (k, ttl, f) => { if (!memo.has(k)) memo.set(k, Promise.resolve().then(f)); return memo.get(k); } }; // the server's own cache, without its clock: warm means "asked again within the time it keeps things"
  const real = global.fetch; const stub = F.fetchStub(); global.fetch = async (u) => { count.nflverse++; return stub(u); };
  const out = {}; const take = () => { const c = Object.assign({}, count); count.espn = count.kalshi = count.nflverse = 0; return c; };
  const timed = async (f) => { const t0 = performance.now(); const v = await f(); return { v, ms: performance.now() - t0 }; };
  try {
    await withLibs(net, async (lib) => {
      let r = await timed(() => lib('sports').board('nfl')); out.boardCold = { calls: take(), bytes: Buffer.byteLength(JSON.stringify(r.v)), ms: r.ms, games: r.v.games.length }; out.board = r.v;
      r = await timed(() => lib('sports').board('nfl')); out.boardWarm = { calls: take(), ms: r.ms };
      r = await timed(() => lib('desk').history('nfl', F.ID)); out.histCold = { calls: take(), bytes: Buffer.byteLength(JSON.stringify(r.v)), ms: r.ms }; out.hist = r.v; // (asked first, so its one file is counted against it and not against the game)
      r = await timed(() => lib('desk').history('nfl', F.ID)); out.histWarm = { calls: take(), ms: r.ms };
      r = await timed(() => lib('desk').game('nfl', S.first)); out.gameCold = { calls: take(), bytes: Buffer.byteLength(JSON.stringify(r.v)), ms: r.ms }; out.game = r.v;
      r = await timed(() => lib('desk').game('nfl', S.first)); out.gameWarm = { calls: take(), ms: r.ms };
    });
  } finally { global.fetch = real; }
  return out;
}
async function client(S) {
  const at = NOW * 1000; const stamp = (x) => Object.assign({}, x, { asOf: new Date(at).toISOString() }); const asked = [];
  const api = (u) => { const q = u.searchParams; asked.push(u.pathname + u.search); if (u.pathname === '/api/sports' && q.get('league') === 'nfl') return q.get('view') === 'history' ? S.hist : q.has('game') ? stamp(S.game) : stamp(S.board); return { asOf: new Date(at).toISOString(), games: [], extra: [], matches: [], alerts: [], off: true }; };
  if (global.gc) global.gc(); const heap0 = process.memoryUsage().heapUsed;
  const t0 = performance.now(); const P = page({ api, now: at }); await P.go(''); const first = performance.now() - t0; const boardCalls = asked.filter((c) => /^\/api\/sports\?league=nfl$/.test(c)).length; const detailCalls = asked.filter((c) => /game=|event=/.test(c)).length;
  const t1 = performance.now(); for (const t of [...P.intervals.values()]) if (t.ms === 15000) t.f(); await P.drain(); const refresh = performance.now() - t1;
  const n0 = asked.length; const t2 = performance.now(); await P.go('#g=nfl:' + S.game.espnId); const open = performance.now() - t2; const openCalls = asked.slice(n0).filter((c) => /game=/.test(c)).length; const histCalls = asked.filter((c) => /view=history/.test(c)).length;
  const t3 = performance.now(); for (const t of [...P.intervals.values()]) if (t.ms === 10000) t.f(); await P.drain(); const again = performance.now() - t3;
  if (global.gc) global.gc();
  return { first, refresh, open, again, boardCalls, detailCalls, openCalls, histCalls, heapMb: (process.memoryUsage().heapUsed - heap0) / 1048576, rows: P.els.live.all.filter((e) => e.className === 'row').length, timers: P.intervals.size };
}
(async () => {
  const rows = []; const kb = (b) => (b / 1024).toFixed(1) + ' kB'; const ms = (x) => x.toFixed(1) + ' ms'; const calls = (c) => c.espn + c.kalshi + c.nflverse;
  for (const n of [1, 16, 32]) { const S = await server(n); const C = await client(S); rows.push({ n, S, C }); }
  console.log('Game desk, measured with made-up feeds (see the note at the top of scripts/desk-measure.js for what this does and does not show).\n');
  console.log('| Games in play | Board: upstream requests, cold / warm | Board answer | One game: upstream, cold / warm | Game answer | History: upstream, cold / warm | History answer |');
  console.log('| ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of rows) console.log('| ' + [r.n, calls(r.S.boardCold.calls) + ' / ' + calls(r.S.boardWarm.calls), kb(r.S.boardCold.bytes), calls(r.S.gameCold.calls) + ' / ' + calls(r.S.gameWarm.calls), kb(r.S.gameCold.bytes), calls(r.S.histCold.calls) + ' / ' + calls(r.S.histWarm.calls), kb(r.S.histCold.bytes)].join(' | ') + ' |');
  console.log('\n| Games in play | Page requests for the board | Per-card requests | Requests on opening a game | History requests before its section is opened | First draw of the board | Board refresh | Opening a game | Game refresh | Heap growth |');
  console.log('| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of rows) console.log('| ' + [r.n, r.C.boardCalls, r.C.detailCalls, r.C.openCalls, r.C.histCalls, ms(r.C.first), ms(r.C.refresh), ms(r.C.open), ms(r.C.again), r.C.heapMb.toFixed(1) + ' MB'].join(' | ') + ' |');
  // The properties the desk is built to keep, checked here so a change that breaks one fails this script.
  const bad = [];
  const b1 = rows[0]; for (const r of rows) {
    if (calls(r.S.boardCold.calls) !== calls(b1.S.boardCold.calls)) bad.push('the board\'s upstream requests grow with the number of games (' + r.n + ')');
    if (calls(r.S.boardWarm.calls) !== 0) bad.push('a board asked for again within its cache time went upstream');
    if (r.C.boardCalls !== 1 || r.C.detailCalls !== 0) bad.push('the page made a request per card (' + r.n + ')');
    if (r.C.openCalls !== 1) bad.push('opening a game took ' + r.C.openCalls + ' requests'); if (r.C.histCalls !== 0) bad.push('history was asked for before its section was opened');
    if (r.C.rows !== r.n) bad.push('the board drew ' + r.C.rows + ' rows for ' + r.n + ' games'); if (r.S.gameCold.bytes > 120 * 1024) bad.push('one game\'s answer is over 120 kB');
  }
  if (bad.length) { console.log('\nNOT KEPT: ' + bad.join('; ')); process.exitCode = 1; } else console.log('\nKept: the board costs the same upstream whatever the number of games and nothing when asked again in time; the page makes one request for the board and none per card, one to open a game, and none for history until its section is opened.');
})().catch((e) => { console.error(e); process.exit(1); });
