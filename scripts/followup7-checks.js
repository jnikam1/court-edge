// Checks added after the second independent run of the game-desk branch (567c0dc and 2aab302 scored the same on the
// reviewer's private suites). Those suites were not available here, so each area the reviewer named was reproduced
// with made-up inputs of our own, and what turned out to be wrong is pinned below: a tennis match the fallback
// scoreboard says is over or stopped, a game whose status is missing or contradicts itself, an injury entry with no
// status, wallet legs under a status nobody knows, a change the logger did not confirm, a stale tab deleting a
// position another tab closed, and a settlement value no contract can pay.
// Each check says what used to happen and carries a passing control. None of them is the reviewer's assertion.
// Offline: scripts/harness.js fakes the network, the clock, the database, the browser and the phone. Every number is
// made up, and nothing here says anything about how well any rule predicts anything. Run with `npm test`.
'use strict';
const assert = require('assert'); const path = require('path');
const { root, sqlite, logger, withLibs, page } = require('./harness.js');
const Core = require(path.join(root, 'assets', 'core.js'));
const EV = 'KXNFLGAME-26DEC28DENKC'; const DEN = EV + '-DEN'; const KC = EV + '-KC'; const PHONE = 'https://web.push.apple.com/QFollow7';
const nfl = (P) => { const den = { code: 'DEN', name: 'Denver', ticker: DEN, bid: 0.26, ask: 0.27, bidSize: 500, score: 17 }; const kc = { code: 'KC', name: 'Kansas City', ticker: KC, bid: 0.73, ask: 0.74, bidSize: 500, score: 24 };
  return { kind: 'game', league: 'nfl', label: 'NFL', event: EV, a: den, b: kc, state: 'live', text: 'Q4 · 5:28', hasScores: true, model: { live: { a: 0.24 } }, asOf: new Date(P.now).toISOString(), volume: 220000, favA: false, pre: 0.46, midA: 0.265, inj: { a: [], b: [] }, chart: [], move: {}, read: { level: 'pass', title: 'x' } }; };
const api = (url, P) => { const q = url.searchParams; if (url.pathname === '/api/sports') { const d = nfl(P); return q.has('event') ? d : { games: q.get('league') === 'nfl' ? [d] : [], asOf: d.asOf }; }
  return { matches: [], alerts: [], off: true, asOf: new Date(P.now).toISOString() }; };
const open = async (popts) => { const P = page(Object.assign({ hash: '#alerts', api }, popts || {})); await P.drain(); return P; };
const HOLD = { id: 45, t: 1798000000, venue: 'kalshi', event: EV, ticker: DEN, title: 'Denver v Kansas City', side: 'a', name: 'Denver', qty: 100, price: 0.5, fee: 1.75, cost: 51.75, target: 0.8, stop: null, status: 'open', exit: null };
const RULE = { id: 'r1', event: EV, ticker: DEN, side: 'a', name: 'Denver', title: 'Denver v Kansas City', op: 'bid>=', price: 0.8, created: 1798000000, fired: null, remote: false, rev: 1798000000000 };
const chips = (P) => P.els.rList.all.filter((e) => /chip/.test(String(e.className))).map((e) => e.textContent);
const results = [];
const check = async (name, fn) => { try { await fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /followup7-checks/.test(l))); } };
const eq = assert.deepStrictEqual;

(async () => {
  // ================================================================== tennis: the fallback scoreboard alone
  await check('Tennis, with only the fallback scoreboard to go on: a match it says is over is over, and one it says is not in play part-way through is stopped. Neither is "not started" with a pre-match call (both were: the card had been fixed, the scanner and the match page had not)', async () => {
    const t0 = 1798000200000; const EVT = 'KXATPMATCH-26DEC28AB'; const names = ['Arthur Able', 'Bobby Brown']; const iso = (ms) => new Date(ms).toISOString();
    let pm = {};
    const kget = async (route, qq) => { const p = qq || {};
      if (route === '/markets/candlesticks') return { markets: [{ market_ticker: p.market_tickers, candlesticks: [] }] };
      if (p.series_ticker === 'KXATPMATCH') return { markets: names.map((name, i) => ({ event_ticker: EVT, yes_sub_title: name, ticker: EVT + '-' + name[0], yes_bid_dollars: i ? 0.29 : 0.69, yes_ask_dollars: i ? 0.31 : 0.71, yes_ask_size_fp: '100.00', yes_bid_size_fp: '100.00', occurrence_datetime: iso(t0 + 3600000) })) };
      return { markets: [], candlesticks: [], trades: [] }; }; // (no set market has a result: the scoreboard is all there is)
    const getJson = async (url) => (String(url).indexOf('/events') >= 0 ? [Object.assign({ id: 'pm', slug: 'atp-able-brown', title: names.join(' vs '), startTime: iso(t0 - 7200000), live: true, ended: false, score: '6-4, 3-2', markets: [{ sportsMarketType: 'moneyline', conditionId: 'c', outcomes: JSON.stringify(names), outcomePrices: '["0.50","0.50"]', clobTokenIds: '["tok-a","tok-b"]', closed: false, active: true, acceptingOrders: true, bestBid: 0.49, bestAsk: 0.51 }] }, pm)] : []);
    const see = async (over) => { pm = over; return withLibs({ now: () => t0, kget, getJson }, async (lib) => { lib('feed').live = async () => ({ asOf: iso(t0), matches: [] });
      const m = (await lib('scan').scan()).matches[0]; const d = await lib('detail').detail(EVT, null, null, {}); return { m, d }; }); };
    let r = await see({}); eq([r.m.state, !!r.m.paused, r.d.over || null], ['set2', false, null], 'control: in play in the second set, read from the scoreboard as before');
    r = await see({ live: false, ended: true });
    eq([r.m.state, r.m.over, r.d.state], ['closing', 'board', 'closing'], 'it stayed "upcoming"'); assert.ok(/^The scoreboard says this match is over/.test(r.d.read.title), 'the page gave a pre-match read ("' + r.d.read.title + '")'); assert.notStrictEqual(r.d.read.level, 'lean'); assert.ok(!(r.m.call && r.m.call.live));
    r = await see({ live: true, ended: true }); eq([r.m.state, r.m.over], ['closing', 'conflict']); assert.ok(/^No call: the scoreboard says this match is both over and in play/.test(r.d.read.title), r.d.read.title);
    r = await see({ live: false, ended: false }); eq([r.m.state, r.m.paused, r.d.paused], ['set2', true, true], 'stopped part-way: the set it stopped in, marked'); assert.ok(/^No call: the scoreboard says this match is not in play/.test(r.d.read.title), r.d.read.title); assert.notStrictEqual(r.d.read.level, 'lean');
    r = await see({ live: false, ended: false, score: '' }); eq([r.m.state, !!r.m.paused], ['upcoming', false], 'control: not in play with nothing played is a match that has not started');
  });

  // ================================================================== a game whose status cannot be taken at its word
  await check('A game the scoreboard gives no status for once its start has passed, or marks in play AND completed: it is flagged as "status not given" on the board, the market page, the desk and the logger\'s list, has no estimate and no pre-game line, and the logger opens no paper trade on it (in play and completed, fourth quarter, 0:00, opened one on the side in front)', async () => {
    const F = require('./fixtures/sfkc.js'); const at = F.KICK + 57 * 60;
    // the made-up SF at KC game in play, with the status changed in every answer that carries one
    const all = async (twist) => { const real = global.fetch; global.fetch = F.fetchStub(); const net = F.net({ phase: 'live' });
      const getJson = async (u) => { const d = JSON.parse(JSON.stringify(await net.getJson(u))); if (twist) { for (const e of (d && d.events) || []) for (const c of e.competitions || []) { c.status = twist(c.status); if (e.status) e.status = twist(e.status); } const hc = d && d.header && d.header.competitions; for (const c of hc || []) c.status = twist(c.status); } return d; };
      try { return await withLibs(Object.assign({ now: () => at * 1000 }, net, { getJson }), async (lib) => { const S = lib('sports');
        const board = await S.board('nfl'); const detail = await S.detail('nfl', F.EV).catch((e) => ({ error: e.message })); const desk = await lib('desk').game('nfl', F.ID); const watch = await S.watch(); return { row: board.games[0], detail, desk, w: watch.games.find((g) => g.event === F.EV) }; }); } finally { global.fetch = real; } };
    let A = await all(null); eq([A.row.state, A.row.halt, A.detail.model.live !== null, A.desk.model.b !== null, A.w.h], ['live', null, true, true, undefined], 'control: in play, with an estimate');
    for (const [what, twist] of [['no status', () => undefined], ['a status with no state', (st) => Object.assign({}, st, { type: {} })], ['in play and completed', (st) => Object.assign({}, st, { type: Object.assign({}, st.type, { completed: true }) })]]) {
      A = await all(twist);
      eq([A.row.state, A.row.halt, A.row.book, A.row.gap, A.w.state, A.w.h], ['live', 'unsure', null, null, 'live', 'unsure'], what + ': the board and the logger\'s list');
      eq([A.detail.halt, A.detail.model.live], ['unsure', null], what + ': the market page'); assert.ok(/^The scoreboard does not say where this game stands/.test(A.detail.read.title), A.detail.read.title);
      if (what === 'in play and completed') eq([A.desk.halt, A.desk.model.b, A.desk.model.why], ['unsure', null, 'unsure'], 'the desk gives no estimate and says why');
    }
    // the logger's rule: the same made-up game that opens a paper trade opens none when its status is not given
    const B = await import(path.join(root, 'worker/src/brain.js')); const now = 1000000;
    const g = { lg: 'nfl', event: 'E', state: 'live', a: 'NYG', b: 'DAL', an: 'Giants', bn: 'Cowboys', ab: 0.63, aa: 0.64, bb: 0.36, ba: 0.37, sa: 14, sb: 3, period: 4, clock: 0 };
    const prev = { t: now - 60, a_bid: 0.57, a_ask: 0.58, b_bid: 0.42, b_ask: 0.43, a_score: 14, b_score: 3, period: 4, clock: 60 };
    eq(B.gameSignals(Object.assign({ h: 'unsure' }, g), prev, 0.455, now).length, 0); eq(B.gameSignals(Object.assign({}, g, { period: 2, clock: 400 }), Object.assign({}, prev, { period: 2, clock: 460 }), 0.455, now).filter((x) => x.setup === 'nfl_dog_lead').length, 1, 'control');
    // the page: the card and the desk say so in words, and the card carries no live mark
    const pnow = 1798410000; const EV = 'KXNFLGAME-26DEC28DENKC';
    const row = (o) => Object.assign({ kind: 'game', league: 'nfl', label: 'NFL', event: EV, key: 'nfl:401', espnId: '401', state: 'live', halt: null, status: 'live', text: 'Q4 · 0:00', period: 4, clock: 0, start: pnow - 3600, a: { id: '7', code: 'DEN', name: 'Broncos', ticker: EV + '-DEN', bid: 0.4, ask: 0.42, score: 10 }, b: { id: '12', code: 'KC', name: 'Chiefs', ticker: EV + '-KC', bid: 0.58, ask: 0.6, score: 7 }, midA: 0.41, volume: 1000 }, o);
    let cur = row({}); const api = (u, pg) => (u.pathname === '/api/sports' ? { asOf: new Date(pg.now).toISOString(), games: u.searchParams.get('league') === 'nfl' ? [cur] : [], extra: [], watch: [] } : { asOf: new Date(pg.now).toISOString(), matches: [], alerts: [], off: true });
    let P = page({ api, now: pnow * 1000 }); await P.drain(); await P.drain();
    const st = (pg) => pg.els.live.all.find((e) => String(e.className).split(' ').indexOf('row') >= 0).all.find((e) => /\bst\b/.test(String(e.className)));
    assert.ok(/Q4 · 0:00/.test(st(P).textContent) && /\blive\b/.test(String(st(P).className)), 'control: in play, with the live mark');
    cur = row({ halt: 'unsure', status: 'unknown' }); P = page({ api, now: pnow * 1000 }); await P.drain(); await P.drain();
    assert.ok(/^Status not given/.test(st(P).textContent) && !/\blive\b/.test(String(st(P).className)), 'the card: "' + st(P).textContent + '" ' + st(P).className);
  });

  // ================================================================== injuries: an entry with no status is not a clearance
  await check('Injury report: a player listed with no status (left out, empty, or not a word) keeps the status he had. A quarterback who was Out is not "upgraded to listed" with a paper trade on his side (he was), a word nobody knows is reported as that word and opens nothing, and a real clearance still does both', async () => {
    // the report as the app reads it
    await withLibs({ getJson: async (u) => (/injuries/.test(String(u)) ? { injuries: [{ abbreviation: 'DEN', injuries: [['Al Able', undefined], ['Bo Brown', ''], ['Cy Cole', { name: 'Out' }], ['Di Dunn', '  Out '], ['Ed Eads', 'Under review']].map(([name, status], i) => ({ athlete: { id: 'p' + i, displayName: name, position: { abbreviation: 'QB' }, team: { abbreviation: 'DEN' } }, status })) }] } : {}) }, async (lib) => {
      const S = lib('sports'); const inj = await S._desk.injuries(S._desk.LEAGUES.nfl);
      eq(inj.by.DEN.map((i) => [i.tag, i.status]), [['Listed', null], ['Listed', null], ['Listed', null], ['Out', 'Out'], ['Under review', 'Under review']], 'an object used to come through as the status "[object Object]"'); });
    if (!sqlite) return;
    const story = async (tag) => { const S = await logger('f7inj' + tag.replace(/\W/g, ''), { env: { EVERY: '1' } });
      try {
        const EV = 'KXNFLGAME-26DEC28DENKC'; const start = S.now() + 3600;
        const row = { lg: 'nfl', event: EV, start, state: 'upcoming', a: 'DEN', b: 'KC', an: 'Denver', bn: 'Kansas City', at: EV + '-DEN', bt: EV + '-KC', ab: 0.4, aa: 0.42, bb: 0.58, ba: 0.6, az: 500, bz: 500, aq: 500, bq: 500, ss: 'espn', sa: null, sb: null, period: 0, clock: null, book: 0.41 };
        const feed = (t) => { S.app['/api/sports'] = { t: S.now(), games: [row], inj: [{ t: S.now() - 60, id: 'nfl|DEN|testqb', lg: 'nfl', team: 'DEN', teamName: 'Denver', event: EV, start, name: 'Test QB', tag: t, lo: 3, hi: 6, why: 'starting quarterback', mid: 0.41, vs: 'Kansas City' }], teams: ['nfl|DEN'], covered: ['nfl|DEN'], roster: { 'nfl|DEN': ['Test QB'] }, feeds: { nfl: true } }; };
        feed('Out'); await S.run(); feed('Out'); await S.run(); // known as Out before anything is said
        feed(tag); let n = await S.run(); assert.ok(!n.brainError, String(n.brainError)); feed(tag); n = await S.run(); assert.ok(!n.brainError, String(n.brainError));
        return { kept: S.all('SELECT tag, gone FROM inj').map((r) => [r.tag, r.gone]), log: S.all('SELECT was, now FROM injlog').map((r) => [r.was, r.now]), notes: S.all("SELECT body FROM notes WHERE kind = 'injury'").map((r) => JSON.parse(r.body).title), opened: S.all("SELECT side FROM signals WHERE setup = 'injury_news'").map((r) => r.side) };
      } finally { S.done(); } };
    eq(await story('Listed'), { kept: [['Out', null]], log: [], notes: [], opened: [] }, 'no status this minute: still Out, nothing said, nothing opened, and not counted as gone from the report');
    let r = await story('Under review'); eq([r.kept, r.log, r.opened], [[['Under review', null]], [['Out', 'Under review']], []], 'an unknown word is recorded as the word it is, with no paper trade'); eq(r.notes, ['NFL: Test QB now listed as under review (was out)'], 'and it is not called an upgrade');
    r = await story('Active'); eq([r.kept, r.log, r.notes, r.opened], [[['Active', null]], [['Out', 'Active']], ['NFL: Test QB upgraded to active'], ['a']], 'control: a clearance is an upgrade, and opens the paper trade on his side');
    r = await story('Questionable'); eq([r.log, r.notes, r.opened], [[['Out', 'Questionable']], ['NFL: Test QB questionable (was out)'], []], 'control: Out to Questionable is told as before');
  });

  // ================================================================== wallets: the long list of holdings
  await check('Wallet scan: shares on the other side that sit in the long list of holdings under a status nobody knows are not "nothing held against it" (300,000 under PENDING went out as a clean buy of the other team); a position that says it is finished stays out; a buy nobody names is not announced as a buy of "undefined"; and a list with a row that is not a row is not the whole list', async () => {
    const A0 = require('../lib/alerts');
    // the rule itself
    const me = { status: 'OPEN', condition_id: 'c1', outcome_index: 0, outcome: 'Denver', opposite_outcome: 'Kansas City', current_size: 120000, avg_price: 0.5, current_price: 0.55, event_slug: 'nfl-den-kc-2026-12-28', slug: 'nfl-den-kc-2026-12-28', title: 'Denver vs. Kansas City' };
    const other = (more) => Object.assign({}, me, { outcome_index: 1, outcome: 'Kansas City', opposite_outcome: 'Denver', current_size: 300000, avg_price: 0.4, current_price: 0.45 }, more);
    let n = A0.netExposure(me, [me, other({ status: 'PENDING' })]); eq([n.lean, n.against, n.unsure.map((x) => x.why)], ['unknown', 0, ['status']], 'it read "for", with nothing against it');
    eq([A0.netExposure(me, [me, other({ status: 'CLOSED' })]).lean, A0.netExposure(me, [me, other({ status: 'REDEEMABLE' })]).lean, A0.netExposure(me, [me, other({ status: 'PENDING', current_size: 0 })]).lean], ['for', 'for', 'for'], 'controls: finished is finished, and an empty row can have any status');
    // a title this match decides (both teams held, prices beside the match's), with the other team's leg unplaceable
    const title = (team, more) => Object.assign({ status: 'OPEN', condition_id: 't-' + team, outcome_index: 0, outcome: 'Yes', title: 'Will ' + team + ' win the 2026 title?', current_size: 400000, avg_price: 0.4, current_price: team === 'Denver' ? 0.55 : 0.45, slug: team + '-title', event_slug: 'title' }, more);
    n = A0.netExposure(me, [me, title('Denver', { current_size: 5 }), title('Kansas City', {})]); eq([n.lean, n.against], ['against', 400000], 'control: priced and open, the title leg is counted');
    n = A0.netExposure(me, [me, title('Denver', { current_size: 5 }), title('Kansas City', {}), title('Kansas City', { condition_id: 't-kc2', status: 'PENDING' })]); eq([n.lean, n.unsure.map((x) => x.why)], ['unknown', ['status']], 'a second lot of it under PENDING was passed over');
    n = A0.netExposure(me, [me, title('Denver', { current_size: 5 }), title('Kansas City', {}), title('Kansas City', { condition_id: 't-kc2', current_size: undefined })]); eq([n.lean, n.unsure.map((x) => x.why)], ['unknown', ['size']], 'and one in an amount nobody gave was read as "no shares"');
    // end to end, on a made-up Polymarket
    const realFetch = global.fetch; const now = Math.floor(Date.now() / 1000); const slug = 'nfl-den-kc-2026-12-28';
    const fill = (o) => Object.assign({ type: 'TRADE', side: 'BUY', timestamp: now - 600, condition_id: '0xabc', outcome_index: 0, outcome: 'Denver', slug, title: 'Denver vs. Kansas City', usdc_size: 60000, size: 100000, price: 0.6 }, o);
    let fills = [fill({})]; let one = []; let book = []; const asked = [];
    global.fetch = async (url) => { const u = String(url); asked.push(u); return { ok: true, status: 200, json: async () => (u.includes('/activity') ? { data: fills, pagination: { has_more: false } } : /condition=/.test(u) ? { data: one } : { data: book, pagination: { has_more: false } }) }; };
    try {
      delete require.cache[require.resolve('../lib/alerts')]; const A = require('../lib/alerts');
      const w = { w: '0xwhale', name: 'Whale', cats: [{ k: 'NFL', grade: 'strong', net: 100000, n: 50, roi: 0.05 }] }; const o = { minutes: 180, minStake: 50000, minAdd: 10000, maxPages: 2 };
      const den = (more) => Object.assign({ status: 'OPEN', condition_id: '0xabc', outcome_index: 0, outcome: 'Denver', opposite_outcome: 'Kansas City', current_size: 100000, avg_price: 0.6, current_price: 0.62, first_entry_at: now - 600, event_slug: slug, slug, title: 'Denver vs. Kansas City' }, more);
      const kc = (more) => Object.assign({ status: 'OPEN', condition_id: '0xabc', outcome_index: 1, outcome: 'Kansas City', opposite_outcome: 'Denver', current_size: 300000, avg_price: 0.38, current_price: 0.38, event_slug: slug, slug, title: 'Denver vs. Kansas City' }, more);
      const run = async () => A.check(w, now - 10800, o); const drop = (x, k) => { const y = Object.assign({}, x); delete y[k]; return y; };
      one = [den({})]; book = one; let r = await run(); eq([r.alerts.length, r.unread, r.alerts[0].outcome, r.alerts[0].lean, !!r.alerts[0].bookPartial], [1, 0, 'Denver', 'for', false], 'control: one side only');
      // the market's own page lists Denver alone; the long list also has 300,000 Kansas City under PENDING
      book = [den({}), kc({ status: 'PENDING' })]; r = await run(); eq([r.alerts.length, r.unread], [0, 1], 'withheld and counted: it went out as a clean Denver buy');
      book = [den({}), kc({ status: 'REDEEMABLE' })]; r = await run(); eq([r.alerts.length, r.unread, r.alerts[0].outcome], [1, 0, 'Denver'], 'control: a finished position is not a position');
      // what was bought has to have a name: the holding's, or the fills'
      one = [drop(den({}), 'outcome')]; book = one; r = await run(); eq([r.alerts.length, r.alerts[0].outcome], [1, 'Denver'], 'the holding does not name it, the fills do');
      fills = [drop(fill({}), 'outcome')]; r = await run(); eq([r.alerts.length, r.unread], [0, 1], 'nobody names it: an alert went out with no outcome, and the logger opened a paper trade on a side with no name');
      // a row that is not a row
      fills = [fill({})]; one = [den({})]; book = [den({}), null]; r = await run(); eq([r.alerts.length, r.alerts[0].bookPartial], [1, true], 'null in the list: the list was taken as everything the wallet holds'); assert.ok(!/whole position/i.test(Core.whaleNote(r.alerts[0]).body || ''));
      book = [den({}), 'x']; r = await run(); eq(r.alerts[0].bookPartial, true);
      assert.ok(asked.every((u) => /polymarket/.test(u)), 'every request in this check went to the fake');
    } finally { global.fetch = realFetch; delete require.cache[require.resolve('../lib/alerts')]; }
  });

  // ================================================================== a change the logger did not confirm
  await check('Pause, and the logger answers 200 with nothing that confirms it (an empty object, null, a bare word): the alert reads "Paused here, not confirmed", the logger still has it armed, and it is confirmed only when the logger says ok (each of the three read plain "Paused" while the phone was still pushed for it)', async () => {
    if (!sqlite) return;
    for (const body of [{}, null, 'ok']) {
      const S = await logger('f7ack' + JSON.stringify(body).replace(/\W/g, '')); try {
        await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const rr = Object.assign({}, RULE, { remote: true, created: S.now() - 5, rev: S.clock - 1000 });
        await S.post('/rules', { endpoint: PHONE, id: rr.id, rev: rr.rev, ticker: rr.ticker, title: 't', op: rr.op, price: rr.price });
        const armed = async () => ((await S.post('/rules/list', { endpoint: PHONE })).body.rules || []).filter((r) => !r.fired).length;
        let odd = true; const log = { post: async (p, b) => (odd && p !== '/rules/list' ? { status: 200, body } : S.post(p, b)), get: (p) => S.get(p) };
        const P = await open({ mem: { 'ce-rules': JSON.stringify([rr]), 'ce-journal': '[]', 'ce-sub': PHONE }, log, endpoint: PHONE, now: S.clock });
        eq(chips(P), ['On: push to this device']); P.tap(P.els.rList, 'Pause'); await P.drain();
        eq(chips(P), ['Paused here, not confirmed'], JSON.stringify(body) + ' was taken as the logger\'s confirmation'); eq(await armed(), 1, 'the logger still has it armed');
        odd = false; S.clock += 5000; P.now = S.clock; await P.go('#positions'); await P.runTimers(); await P.drain(); await P.go('#alerts'); await P.drain();
        eq([chips(P), await armed()], [['Paused'], 0], 'control: the logger\'s own ok confirms it');
        S.clock += 60000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); eq(S.pushes.length, 0, 'and nothing is pushed for a paused alert');
      } finally { S.done(); }
    }
  });

  // ================================================================== a stale tab and a position closed elsewhere
  await check('Two tabs, one position: tab B marks it sold; tab A, still showing it open, taps Delete twice. The sale stays on record and tab A is told it was closed (it deleted the closed position, where its other buttons all refused). A position that is still open is deleted as before, and one already removed elsewhere stays removed', async () => {
    const draw = async (mem) => { const P = await open({ hash: '#positions', mem, now: 1798000300000 }); await P.drain(); return P; };
    const del = async (P) => { P.tap(P.els.pOpen, 'Delete'); P.tap(P.els.pOpen, 'Tap again to delete'); await P.drain(); };
    // control: still open
    let mem = { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': '[]' }; let A = await draw(mem); await del(A); eq(A.read('journal'), []); assert.ok(/^Position deleted/.test(A.els.toast.textContent), A.els.toast.textContent);
    // closed in another tab since this one drew it
    mem = { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': '[]' }; A = await draw(mem);
    mem['ce-journal'] = JSON.stringify([Object.assign({}, HOLD, { status: 'sold', exit: 0.6, closed: 1798000290 })]); // tab B's sale, as it is stored
    await del(A); eq(A.read('journal').map((x) => [x.id, x.status, x.exit]), [[45, 'sold', 0.6]], 'the sale was deleted');
    assert.ok(/^Already closed/.test(A.els.toast.textContent) && /not deleted/.test(A.els.toast.textContent), A.els.toast.textContent); assert.ok(!/Denver/.test(A.els.pOpen.textContent), 'and tab A no longer shows it as open');
    // removed in another tab: nothing to refuse, nothing to bring back
    mem = { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': '[]' }; A = await draw(mem); mem['ce-journal'] = '[]'; await del(A); eq(A.read('journal'), []);
  });

  // ================================================================== paper trades: a settlement value no contract can pay
  await check('Paper trades: a market settled at a value outside $0 to $1 has no result the logger can use. A trade bought at 45¢ was closed at "$1.20", 73.3¢ a contract, more than a contract can pay; it now stays open and ends with no result. A draw paid at 50¢ still settles at 50¢, and yes and no as before', async () => {
    if (!sqlite) return;
    let nth = 0; const close = async (market) => { const S = await logger('f7pay' + (nth++)); try { // (a logger of its own for each: one tag, one worker, one database)
      await S.run(); const k = EV + '-DEN'; S.db.prepare("INSERT INTO signals (id, t, event, setup, lg, ticker, status, entry, deadline, seen) VALUES ('x', ?, ?, 'nfl_dog_lead', 'nfl', ?, 'open', 0.45, ?, ?)").run(S.now() - 600, EV, k, S.now() + 7200, S.now() - 60);
      S.kalshi[k] = S.q(0.5, 0.52); await S.run(); S.kalshi[k] = market; const n = await S.run(); assert.ok(!n.brainError, String(n.brainError)); await S.run();
      const first = S.one("SELECT status, exit, net FROM signals WHERE id = 'x'"); S.clock += 125 * 60000; await S.run(); await S.run();
      return { first: [first.status, first.exit, first.net], later: S.one("SELECT status, exit, net FROM signals WHERE id = 'x'").status }; } finally { S.done(); } };
    const scalar = (v) => ({ status: 'finalized', result: 'scalar', settlement_value_dollars: v });
    eq((await close({ status: 'finalized', result: 'yes' })).first, ['settled', 1, 53.3], 'control'); eq((await close({ status: 'finalized', result: 'no' })).first, ['settled', 0, -46.7], 'control');
    eq((await close(scalar('0.5000'))).first, ['settled', 0.5, 3.3], 'control: a draw, or a no contest, paid at 50¢');
    for (const v of ['1.2000', '-0.1000', 'half', '', undefined]) { const r = await close(scalar(v)); eq(r.first, ['open', null, null], JSON.stringify(v) + ' was taken as what the contract paid'); eq(r.later, 'missed', 'and when its time is up it ends with no result, in no score'); }
  });

  console.log(results.join('\n')); const bad = results.filter((r) => r.indexOf('FAIL') === 0).length;
  console.log('\n' + (results.length - bad) + ' of ' + results.length + ' checks passed (second independent run of the game desk).');
})();
