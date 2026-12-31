// Checks for the paths named in the game-intelligence brief as left over from the review of cbe6f9b: a stale tab
// writing over a newer alert or a repaired journal, a hit that happened before a pause got through, a replaced push
// address, a game with no status, an ended tennis scoreboard, the first covered second of a flow window, wallet
// figures with a missing price or mixed legs, tied results and evaluations that cover only part of their records.
// The private assertions of that review were not available here, so each scenario was written from the path's name and
// the code. Each check says what used to happen where something was wrong, and carries a passing control.
// Offline: scripts/harness.js fakes the network, the clock, the database, the browser and the phone. Every number is
// made up, and nothing here says anything about how well any rule predicts anything. Run with `npm test`.
'use strict';
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const { root, sqlite, logger, withLibs, page } = require('./harness.js');
const Core = require(path.join(root, 'assets', 'core.js'));
const results = [];
const check = async (name, fn) => { try { await fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /followup5-checks/.test(l))); } };
const eq = assert.deepStrictEqual;

// ---- one made-up NFL game with a Denver market, a phone, and its 80c alert
const EV = 'KXNFLGAME-26DEC28DENKC'; const DEN = EV + '-DEN'; const KC = EV + '-KC'; const PHONE = 'https://web.push.apple.com/QFollow5';
const nfl = (P) => { const den = { code: 'DEN', name: 'Denver', ticker: DEN, bid: 0.26, ask: 0.27, bidSize: 500, score: 17 }; const kc = { code: 'KC', name: 'Kansas City', ticker: KC, bid: 0.73, ask: 0.74, bidSize: 500, score: 24 };
  return { kind: 'game', league: 'nfl', label: 'NFL', event: EV, a: den, b: kc, state: 'live', text: 'Q4 · 5:28', hasScores: true, model: { live: { a: 0.24 } }, asOf: new Date(P.now).toISOString(), volume: 220000, favA: false, pre: 0.46, midA: 0.265, inj: { a: [], b: [] }, chart: [], move: {}, read: { level: 'pass', title: 'x' } }; };
const api = (o) => (url, P) => { const q = url.searchParams; if (url.pathname === '/api/sports') { const d = nfl(P); return q.has('event') ? d : { games: q.get('league') === 'nfl' ? [d] : [], asOf: d.asOf }; }
  if (url.pathname === '/api/scan') return { asOf: new Date(P.now).toISOString(), matches: (o && o.tennis) || [] }; if (url.pathname === '/api/feed') return (o && o.feed && o.feed(P)) || { off: true };
  return { matches: [], alerts: [], off: true, asOf: new Date(P.now).toISOString() }; };
const open = async (popts, o) => { const P = page(Object.assign({ hash: '#alerts', api: api(o) }, popts || {})); await P.drain(); return P; };
const HOLD = { id: 45, t: 1798000000, venue: 'kalshi', event: EV, ticker: DEN, title: 'Denver v Kansas City', side: 'a', name: 'Denver', qty: 100, price: 0.5, fee: 1.75, cost: 51.75, target: 0.8, stop: null, status: 'open', exit: null };
const RULE = { id: 'r1', event: EV, ticker: DEN, side: 'a', name: 'Denver', title: 'Denver v Kansas City', op: 'bid>=', price: 0.8, created: 1798000000, fired: null, remote: false, rev: 1798000000000 };
const chips = (P) => P.els.rList.all.filter((e) => /chip/.test(String(e.className))).map((e) => e.textContent);
const listed = async (S, ep) => { const r = await S.post('/rules/list', { endpoint: ep || PHONE }); return r.status === 200 ? r.body.rules || [] : null; };
const armed = async (S, ep) => ((await listed(S, ep)) || []).filter((r) => !r.fired);
// A phone signed up on a logger with the 80c alert confirmed there.
async function linked(tag, more) {
  const S = await logger(tag); await S.run(); await S.post('/subscribe', { endpoint: PHONE });
  const rr = Object.assign({}, RULE, { remote: true, created: S.now() - 5, rev: S.clock - 1000 }, more || {});
  await S.post('/rules', { endpoint: PHONE, id: rr.id, rev: rr.rev, ticker: rr.ticker, title: 't', op: rr.op, price: rr.price });
  return { S, rr, mem: (journal) => ({ 'ce-rules': JSON.stringify([rr]), 'ce-journal': JSON.stringify(journal || []), 'ce-sub': PHONE }) };
}
const editPrice = async (P, cents) => { P.tap(P.els.rList, 'Edit'); const step = (label) => P.els.sheetIn.all.find((e) => e.tagName === 'BUTTON' && e.attrs['aria-label'] === label); let now = Math.round(P.read('rules')[0].price * 100);
  while (now + 5 <= cents) { step('Raise by 5 cents').click(); now += 5; } while (now < cents) { step('Raise by 1 cents').click(); now += 1; } while (now > cents) { step('Lower by 1 cents').click(); now -= 1; } };

(async () => {
  // ================================================================== a stale tab and a newer alert
  await check('Alert sheet: Save writes only what was changed in THIS sheet. Tab A opens the alert at 80¢; tab B moves it to 90¢; Save in A (nothing changed there) leaves 90¢, and an 81¢ bid pushes nothing (A used to write its 80¢ back with a newer stamp: the logger re-armed 80¢ and pushed). The same level changed in both tabs is a conflict: nothing saved, the sheet shows what is stored', async () => {
    if (!sqlite) return;
    for (const stale of [true, false]) {
      const { S, mem } = await linked('f5sheet' + stale); try {
        const shared = mem(); const A = await open({ mem: shared, log: S, endpoint: PHONE, now: S.clock }); const B = await open({ mem: shared, log: S, endpoint: PHONE, now: S.clock });
        A.tap(A.els.rList, 'Edit');                                                     // A's sheet is open, showing 80
        if (stale) { S.clock += 3000; B.now = S.clock; await editPrice(B, 90); B.tap(B.els.sheetIn, 'Save changes'); await B.drain(); eq((await armed(S)).map((r) => r.price), [0.9], 'B\'s change is confirmed'); }
        S.clock += 3000; A.now = S.clock; A.tap(A.els.sheetIn, 'Save changes'); await A.drain();
        eq(A.read('rules').map((r) => r.price), [stale ? 0.9 : 0.8], 'what is stored after Save in the tab that was behind'); eq((await armed(S)).map((r) => r.price), [stale ? 0.9 : 0.8]);
        if (stale) assert.ok(/Alert left as it is/.test(A.els.toast.textContent) && /90¢/.test(A.els.toast.textContent), A.els.toast.textContent);
        S.clock += 60000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); eq(S.pushes.length, stale ? 0 : 1, stale ? 'an 80¢ alert that had been moved to 90¢ was pushed at 81¢' : 'control: the 80¢ alert fires at 81¢');
      } finally { S.done(); }
    }
    // both tabs move the level
    const { S, mem } = await linked('f5clash'); try {
      const shared = mem(); const A = await open({ mem: shared, log: S, endpoint: PHONE, now: S.clock }); const B = await open({ mem: shared, log: S, endpoint: PHONE, now: S.clock });
      await editPrice(A, 85); S.clock += 3000; B.now = S.clock; await editPrice(B, 90); B.tap(B.els.sheetIn, 'Save changes'); await B.drain();
      S.clock += 3000; A.now = S.clock; A.tap(A.els.sheetIn, 'Save changes'); await A.drain();
      eq(A.read('rules').map((r) => r.price), [0.9], 'a conflict is not settled silently'); assert.ok(/Changed in another tab/.test(A.els.toast.textContent) && /Nothing was saved/.test(A.els.toast.textContent), A.els.toast.textContent);
      assert.ok(A.els.sheet.hidden === false && /90¢/.test(A.els.sheetIn.textContent), 'the sheet stays open, on what is stored');
      await editPrice2(A, 95); A.tap(A.els.sheetIn, 'Save changes'); await A.drain(); eq(A.read('rules').map((r) => r.price), [0.95], 'changed again from the stored value, it saves'); eq((await armed(S)).map((r) => r.price), [0.95]);
      // removed in another tab while the sheet was open
      const D2 = await open({ mem: shared, log: S, endpoint: PHONE, now: S.clock }); D2.tap(D2.els.rList, 'Edit'); B.tap(B.els.rList, 'Delete'); await B.drain(); D2.tap(D2.els.sheetIn, 'Save changes'); await D2.drain(); assert.ok(/That alert is gone/.test(D2.els.toast.textContent)); eq((await armed(S)).length, 0, 'not brought back');
    } finally { S.done(); }
    async function editPrice2(P, cents) { const step = (label) => P.els.sheetIn.all.find((e) => e.tagName === 'BUTTON' && e.attrs['aria-label'] === label); for (let now = 90; now < cents; now += 5) step('Raise by 5 cents').click(); }
  });

  // ================================================================== a stale tab and a repaired journal
  await check('Damaged journal: the "set it aside" button acts on what is stored when it is tapped. Tab A still shows the notice; tab B has set the list aside and saved a new position; the button in A changes nothing (it wrote an empty list over the new position, filed the good list as the damaged one and cut every alert loose from its position)', async () => {
    const bad = '[{"id":45,'; const good = JSON.stringify([Object.assign({}, HOLD, { id: 46 })]);
    for (const repaired of [true, false]) {
      const shared = { 'ce-journal': bad, 'ce-rules': JSON.stringify([Object.assign({}, RULE, { pos: 45 })]) }; const A = await open({ mem: shared }); await A.go('#positions');
      assert.ok(/could not be read/.test(A.els.pOpen.textContent), 'A shows the notice');
      if (repaired) { shared['ce-journal-damaged'] = bad; shared['ce-journal'] = good; shared['ce-rules'] = JSON.stringify([Object.assign({}, RULE, { pos: null })]); } // another tab set it aside (its alerts became alerts of their own) and saved a position; A has not heard
      A.tap(A.els.pOpen, 'Set it aside and start a new list'); await A.drain();
      if (repaired) { eq([shared['ce-journal'], shared['ce-journal-damaged']], [good, bad], 'the new position and the damaged text are both as the other tab left them'); eq(A.read('rules').map((r) => [r.id, r.pos]), [['r1', null]], 'the alert is as the other tab left it');
        assert.ok(/Already repaired/.test(A.els.toast.textContent)); assert.ok(/Denver/.test(A.els.pOpen.textContent) && !/could not be read/.test(A.els.pOpen.textContent), 'and A now shows the repaired list'); }
      else { eq([shared['ce-journal'], shared['ce-journal-damaged']], ['[]', bad], 'control: with the damage still there, it is set aside and a new list started'); eq(A.read('rules')[0].pos, null); }
    }
    // a second damaged list does not write over the first one kept
    const shared = { 'ce-journal': '{"second":', 'ce-journal-damaged': bad }; const A = await open({ mem: shared }); await A.go('#positions'); A.tap(A.els.pOpen, 'Set it aside and start a new list'); await A.drain();
    eq([shared['ce-journal-damaged'], shared['ce-journal-damaged-1'], shared['ce-journal']], ['{"second":', bad, '[]']);
  });

  // ================================================================== a hit before the pause got through
  await check('Pause while the logger cannot be reached: the alert says the pause is not confirmed (on Alerts and on Positions), a JSON answer with a 503 is not a confirmation, and a level the logger reached before the pause arrived is shown as reached and cannot be resumed (it showed plain "Paused"; Resume armed it again and the same level was pushed twice)', async () => {
    if (!sqlite) return;
    for (const hit of [true, false]) {
      const { S, mem } = await linked('f5pause' + hit, { pos: HOLD.id }); try {
        let down = true; const flaky = { post: async (p, b) => (down && p !== '/rules/list' ? { status: 503, body: { ok: true, off: true } } : S.post(p, b)), get: (p) => S.get(p) }; // a 503 whose body says all is well
        const shared = mem([Object.assign({}, HOLD, { t: S.now() - 5 })]); const P = await open({ mem: shared, log: flaky, endpoint: PHONE, now: S.clock });
        eq(chips(P), ['On: push to this device']); P.tap(P.els.rList, 'Pause'); await P.drain();
        eq(chips(P), ['Paused here, not confirmed'], 'a 503 with a cheerful body confirmed nothing'); eq((await armed(S)).length, 1, 'and the logger still has it armed');
        await P.go('#positions'); assert.ok(/Pause pending/.test(P.els.pOpen.textContent) && !/Alert paused/.test(P.els.pOpen.textContent), 'Positions said "Alert paused" for a pause the logger had never heard of: ' + P.els.pOpen.textContent.slice(0, 200));
        if (hit) { S.clock += 60000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); eq(S.pushes.length, 1, 'the logger, still armed, reaches 80¢ and pushes'); }
        down = false; S.clock += 5000; P.now = S.clock; await P.go('#alerts'); await P.runTimers(); await P.drain(); await P.go('#positions'); await P.go('#alerts'); await P.drain();
        const btns = P.els.rList.all.filter((e) => e.tagName === 'BUTTON').map((e) => e.textContent);
        if (hit) { assert.ok(/^Reached .*before your pause got through$/.test(chips(P)[0]), chips(P)[0]); eq(btns.indexOf('Resume'), -1, 'a reached alert is not resumed'); await P.go('#positions'); assert.ok(/Alert reached/.test(P.els.pOpen.textContent));
          S.clock += 120000; await S.run(); eq(S.pushes.length, 1, 'one push for one hit'); }
        else { eq(chips(P), ['Paused'], 'control: acknowledged, and only now'); await P.go('#positions'); assert.ok(/Alert paused/.test(P.els.pOpen.textContent)); await P.go('#alerts');
          S.clock += 60000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); eq(S.pushes.length, 0, 'paused there too'); P.now = S.clock; P.tap(P.els.rList, 'Resume'); await P.drain(); eq(chips(P), ['On: push to this device']); S.clock += 60000; await S.run(); eq(S.pushes.length, 1, 'resumed: it fires once'); }
      } finally { S.done(); }
    }
  });

  // ================================================================== a replaced push address
  await check('The logger started again: what it knew is what it wrote down. A level reached before the restart is not pushed a second time after it, a pause that was acknowledged is still a pause, and an alert set before is still armed and fires once', async () => {
    if (!sqlite) return;
    const { S, rr } = await linked('f5restartA'); let S2;
    try {
      await S.post('/rules', { endpoint: PHONE, id: 'r2', rev: S.clock - 900, ticker: KC, title: 't', op: 'bid>=', price: 0.9 }); // a second alert, left armed across the restart
      await S.post('/rules', { endpoint: PHONE, id: 'r3', rev: S.clock - 800, ticker: KC, title: 't', op: 'bid<=', price: 0.4 }); const paused = await S.post('/rules', { endpoint: PHONE, id: 'r3', rev: S.clock - 700, off: true }); // a pause, as the page sends it: the logger drops the alert and keeps a note that this phone switched it off
      eq(paused.status, 200); S.kalshi[DEN] = S.q(0.81, 0.83); S.kalshi[KC] = S.q(0.6, 0.62); await S.run(); eq(S.pushes.length, 1, 'r1 reached 80¢ once');
      const state = async (X) => { const r = (await X.post('/rules/list', { endpoint: PHONE })).body; return { rules: (r.rules || []).map((x) => [x.id, !!x.fired]).sort(), off: (r.gone || []).map((x) => x.id).sort() }; };
      const before = await state(S); eq(before, { rules: [['r1', true], ['r2', false]], off: ['r3'] });
      // "restart": a new copy of the worker's code with nothing in memory, on the same database
      const clock = S.clock; S.done(); S2 = await logger('f5restartB', { db: S.db, start: clock }); S2.kalshi[DEN] = S2.q(0.81, 0.83); S2.kalshi[KC] = S2.q(0.6, 0.62);
      eq(await state(S2), before, 'the new worker lists what the old one left');
      await S2.run(); await S2.run(); eq(S2.pushes.length, 0, 'the level that was already reached is not pushed again by a worker that does not remember pushing it');
      S2.kalshi[KC] = S2.q(0.38, 0.4); await S2.run(); eq(S2.pushes.length, 0, 'the paused 40¢ alert stays paused at 38¢');
      S2.kalshi[KC] = S2.q(0.91, 0.93); await S2.run(); eq(S2.pushes.length, 1, 'the alert armed before the restart fires'); await S2.run(); eq(S2.pushes.length, 1, 'once');
      eq(rr.id, 'r1');
    } finally { (S2 || S).done(); }
  });
  await check('A push address replaced by the browser: the old address is signed off on the logger (its alerts stayed armed there and were pushed to an address that is no longer this phone), the page says what happened and claims no push, and the new address is not signed up without a tap', async () => {
    if (!sqlite) return; const NEW = 'https://web.push.apple.com/QFollow5New';
    for (const moved of [true, false]) {
      const { S, mem } = await linked('f5sub' + moved); try {
        const shared = mem(); const P = await open({ mem: shared, log: S, endpoint: moved ? NEW : PHONE, now: S.clock }); await P.runTimers(); await P.drain();
        if (moved) { eq(await listed(S, PHONE), null, 'the old address is gone from the logger, with its alerts'); eq(await listed(S, NEW), null, 'and the new one was not signed up on its own');
          eq(chips(P), ['On: only while the app is open']); assert.ok(/gave this phone a new push address/.test(P.els.pBox.textContent) && /Tap "Turn on alerts on this phone"/.test(P.els.pBox.textContent), P.els.pBox.textContent.slice(0, 200)); eq(shared['ce-sub'], undefined);
          S.clock += 60000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); eq(S.pushes.length, 0, 'nothing is pushed to the old address');
          // turned on again by hand: the alert is registered under the new address, once
          P.now = S.clock; P.tap(P.els.pBox, 'Turn on alerts on this phone'); await P.drain(); await P.runTimers(); await P.drain(); assert.ok(P.endpoint && P.endpoint !== PHONE); eq(shared['ce-sub'], P.endpoint, 'the address the logger confirmed is the one remembered'); eq((await listed(S, P.endpoint)).length, 1); eq(await listed(S, PHONE), null); }
        else { eq((await armed(S)).length, 1, 'control: the same address, nothing is signed off'); eq(chips(P), ['On: push to this device']); eq(shared['ce-sub'], PHONE); S.clock += 60000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); eq(S.pushes.length, 1); }
      } finally { S.done(); }
    }
    const failed = await linked('rotation-503');
    try {
      const { S } = failed;
      const mem = failed.mem();
      const log = { get: (path) => S.get(path), post: (path, body) => path === '/unsubscribe' ? { status: 503, body: { error: 'offline' } } : S.post(path, body) };
      const P = await open({ mem, log, endpoint: NEW, now: S.clock });
      await P.runTimers(); await P.drain();
      assert.ok(mem['ce-signoff'] && (await listed(S, PHONE)).length === 1);
      assert.match(P.els.pBox.textContent, /has not confirmed/);
      assert.doesNotMatch(P.els.pBox.textContent, /has been signed off/);
      eq(await listed(S, NEW), null);
    } finally { failed.S.done(); }
    // a phone signed up before this was remembered: the address is written down the first time the logger confirms it, and nothing else happens
    const { S } = await linked('f5subold'); try { const shared = { 'ce-rules': JSON.stringify([Object.assign({}, RULE, { remote: true, rev: S.clock - 1000 })]) }; const P = await open({ mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.drain(); eq(shared['ce-sub'], PHONE); eq((await armed(S)).length, 1); } finally { S.done(); }
  });

  // ================================================================== a game with no status
  await check('A game the scoreboard lists with no status: it is not "not started" (it was, with its line treated as a pre-game line and compared with Kalshi however long ago it kicked off), and it is not listed as anything where there is no market', async () => {
    const now = Date.parse('2026-12-27T23:00:00Z'); const team = (ab, id, home) => ({ homeAway: home ? 'home' : 'away', team: { id, abbreviation: ab, displayName: ab, name: ab }, score: home ? '10' : '6' });
    const odds = [{ provider: { name: 'Book' }, details: 'KC -9.5', overUnder: 44, homeTeamOdds: { moneyLine: -450 }, awayTeamOdds: { moneyLine: 340 } }];
    const ev = (status) => ({ id: '9001', date: '2026-12-27T21:25:00Z', competitions: [{ competitors: [team('KC', '12', true), team('SF', '25', false)], status, odds }], status });
    const mk = (code, bid, ask) => ({ ticker: 'KXNFLGAME-26DEC27SFKC-' + code, event_ticker: 'KXNFLGAME-26DEC27SFKC', status: 'active', yes_sub_title: code, yes_bid_dollars: String(bid), yes_ask_dollars: String(ask), yes_bid_size_fp: '100', yes_ask_size_fp: '100', volume_fp: '10' });
    const run = async (status, market) => { let b; await withLibs({ now: () => now, kget: async (u, q) => (u === '/series/KXNFLGAME' ? { series: { fee_type: 'quadratic', fee_multiplier: 1 } } : u === '/markets' && q.series_ticker === 'KXNFLGAME' && market ? { markets: [mk('SF', 0.5, 0.52), mk('KC', 0.47, 0.49)] } : { markets: [] }), getJson: async (u) => (/scoreboard\?dates=20261227/.test(u) ? { events: [ev(status)] } : {}) }, async (lib) => { b = await lib('sports').board('nfl'); }); return b; };
    let b = await run(undefined, true); let g = b.games[0];
    eq([g.state, g.book, g.gap, g.status], ['live', null, null, 'unknown'], 'kick-off was an hour and a half ago and the feed says nothing: in play by the clock, with no pre-game line and no "cheaper than the sportsbook"');
    b = await run({ type: { state: 'pre' } }, true); g = b.games[0]; eq([g.state, !!g.book, g.status], ['upcoming', true, 'scheduled'], 'control: the feed says it has not started, so the line is a pre-game line'); assert.ok(g.gap && g.gap.side === 'b', 'and Kalshi at 49¢ against a -450 favourite is the gap it always was');
    b = await run({ type: { state: 'in' } }, true); eq([b.games[0].state, b.games[0].book], ['live', null]);
    eq((await run(undefined, false)).extra.length, 0, 'no status and no market: not listed'); eq((await run({ type: { state: 'in' } }, false)).extra.map((x) => x.state), ['live'], 'control');
  });

  // ================================================================== tennis: a scoreboard that says the match is over
  await check('Tennis card: a scoreboard that says the match has ended is not a score to put points against, even when it also says "live". No point score, no serving mark, no break point (the scanner, the match page and the logger already read it this way; the card did not)', async () => {
    const mt = (pm) => ({ event: 'KXATPMATCH-26DEC28ABLBRO', tour: 'ATP', state: 'live', a: { name: 'Arthur Able', bid: 0.5, ask: 0.51 }, b: { name: 'Bobby Brown', bid: 0.48, ask: 0.49 }, pm });
    const feed = (P) => ({ asOf: new Date(P.now).toISOString(), ttl: 900, matches: [{ p1: 'Arthur Able', p2: 'Bobby Brown', k1: 'able', k2: 'brown', tour: 'ATP', games: [[6, 3], [4, 2]], points: ['30', '40'], server: 1, t: new Date(P.now - 20000).toISOString() }] });
    const draw = async (pm) => { const P = await open({ hash: '' }, { tennis: [mt(pm)], feed }); await P.drain(); await P.go('#watch'); await P.go(''); return P.els.live; };
    let box = await draw({ live: true, ended: false, sets: [[6, 4], [3, 2]], start: '2026-12-28T10:00:00Z' });
    assert.ok(box.all.some((e) => e.className === 'srv') && /Break point/.test(box.textContent) && box.all.some((e) => e.className === 'pt' && e.textContent === '40'), 'control: in play, with the feed agreeing: points, server and the break point are shown');
    box = await draw({ live: true, ended: true, sets: [[6, 4], [3, 2]], start: '2026-12-28T10:00:00Z' });
    eq([box.all.some((e) => e.className === 'srv'), /Break point/.test(box.textContent), box.all.some((e) => e.className === 'pt')], [false, false, false], 'ended: none of the three');
    box = await draw({ live: false, ended: false, sets: [[6, 4], [3, 2]], start: '2026-12-28T10:00:00Z' }); eq([box.all.some((e) => e.className === 'srv'), /Break point/.test(box.textContent)], [false, false], 'not in play: the same');
    box = await draw(null); eq([box.all.some((e) => e.className === 'srv'), /Break point/.test(box.textContent)], [false, false], 'no scoreboard at all: the point feed alone decides nothing');
  });

  // ================================================================== flow: both tapes from the same second
  await check('Money flow: both markets are counted from the same second, and the first second both cover is in. With whole tapes that is the first second of the window; with one tape cut short it is the second after the one it stopped in, on both sides', async () => {
    const now = 1798500000; const iso = (t) => new Date(t * 1000).toISOString(); const tr = (t, usd, id) => ({ trade_id: id, created_time: iso(t), count_fp: String(usd * 2), yes_price_dollars: '0.5', no_price_dollars: '0.5', taker_side: 'yes' });
    const g = { a: { ticker: 'A' }, b: { ticker: 'B' } };
    const run = async (tapes) => { let f; await withLibs({ now: () => now * 1000, kget: async (u, q) => { if (u !== '/markets/trades') return { markets: [] }; const t = tapes[q.ticker]; const page = q.cursor ? Number(q.cursor) : 0; return { trades: t.pages[page] || [], cursor: page + 1 < t.pages.length || t.more ? String(page + 1) : null }; } }, async (lib) => { f = await lib('ufc').flow(g, 600, 2); }); return f; };
    // whole tapes: a trade in the very first second of the ten minutes counts, one a second earlier does not
    let f = await run({ A: { pages: [[tr(now - 10, 100, 'a1'), tr(now - 600, 40, 'a2'), tr(now - 601, 1000, 'a3')]] }, B: { pages: [[tr(now - 600, 70, 'b1')]] } });
    eq([f.complete, f.m10.a, f.m10.b, f.m10.n], [true, 140, 70, 3], 'the first covered second is in the window on both sides; the second before it is not');
    // tape A cut short (it stopped in second now-200, with more unread): both sides start at now-199
    f = await run({ A: { pages: [[tr(now - 10, 100, 'a1')], [tr(now - 199, 30, 'a2'), tr(now - 200, 500, 'a3')]], more: true }, B: { pages: [[tr(now - 199, 60, 'b1'), tr(now - 200, 800, 'b2'), tr(now - 400, 900, 'b3')]] } });
    eq([f.complete, f.m10, f.since, f.all.a, f.all.b, f.all.n], [false, null, 199, 130, 60, 3], 'no ten-minute figure; the 199 seconds both cover, from their first second, with the second the tape stopped in left out on BOTH sides');
  });

  // ================================================================== wallets: a missing price, and an average of mixed legs
  await check('Wallet alerts: a holding with no current price is not "fine" (it passed both the 2¢ and the 98¢ test as "not a number" and went out with no price); the average price of several adds is dollars over shares and only within one outcome (100 at 20¢ and 100 at 80¢ is 50¢, not 68¢)', async () => {
    const realFetch = global.fetch; const now = Math.floor(Date.now() / 1000);
    const buy = { type: 'TRADE', side: 'BUY', timestamp: now - 600, condition_id: '0xabc', outcome_index: 0, outcome: 'A', slug: 'nba-aaa-bbb-2026-12-28', title: 'A v B', usdc_size: 60000, size: 100000, price: 0.6 };
    let positions = [];
    global.fetch = async (url) => ({ ok: true, status: 200, json: async () => (String(url).includes('/activity') ? { data: [buy], pagination: { has_more: false } } : { data: positions }) });
    try {
      delete require.cache[require.resolve('../lib/alerts')]; const A = require('../lib/alerts');
      const w = { w: '0xwhale', name: 'Whale', cats: [{ k: 'NBA', grade: 'strong', net: 100000, n: 50, roi: 0.05 }] }; const o = { minutes: 180, minStake: 50000, minAdd: 10000, maxPages: 2 };
      const pos = (more) => [Object.assign({ status: 'OPEN', outcome_index: 0, outcome: 'A', current_size: 100000, total_size: 100000, avg_price: 0.6, current_price: 0.62, first_entry_at: now - 600 }, more)];
      positions = pos({}); eq((await A.check(w, now - 10800, o)).alerts.length, 1, 'control: a holding with its price is an alert');
      for (const bad of [undefined, null, '', 'n/a', 1.4]) { positions = pos({ current_price: bad }); eq((await A.check(w, now - 10800, o)).alerts.length, 0, 'current price ' + JSON.stringify(bad) + ': nothing is said'); }
      positions = pos({ avg_price: undefined }); eq((await A.check(w, now - 10800, o)).alerts.length, 0, 'no price paid on record: no stake to report');
      // the average of several adds
      eq(A.paidOf([{ outcome: 'Denver', usd: 20, paid: 0.2 }, { outcome: 'Denver', usd: 80, paid: 0.8 }]), 0.5); eq(A.paidOf([{ outcome: 'Denver', usd: 60, paid: 0.2 }, { outcome: 'denver', usd: 80, paid: 0.8 }]), 140 / 400);
      eq(A.paidOf([{ outcome: 'Denver', usd: 20, paid: 0.2 }, { outcome: 'Kansas City', usd: 80, paid: 0.8 }]), null, 'two outcomes are two positions: no one price'); eq(A.paidOf([{ outcome: 'Denver', usd: 20, paid: null }]), null); eq(A.paidOf([]), null);
      eq(A.paidOf([{ outcome: 'Denver', usd: 30000, paid: 0.6 }]), 0.6, 'control: one add is its own price');
      // the match's own price missing: its side-titles cannot be sorted, so there is no book for it
      const main = { status: 'OPEN', event_slug: 'ev', slug: 'ev', title: 'A v B', outcome: 'Denver', opposite_outcome: 'Kansas City', current_size: 1000, avg_price: 0.5, condition_id: 'c1', outcome_index: 0 };
      eq(A.seriesBook([Object.assign({}, main, { current_price: undefined })], 'ev'), null); eq(A.seriesBook([Object.assign({}, main, { current_price: null })], 'ev'), null); assert.ok(A.seriesBook([Object.assign({}, main, { current_price: 0.55 })], 'ev').lead === 'Denver', 'control');
    } finally { global.fetch = realFetch; delete require.cache[require.resolve('../lib/alerts')]; }
  });

  // ================================================================== tied results and partial evaluations
  await check('Evaluation: a game that ended level and a bout paid as a draw have no winner and are in no score, and a report that covers only part of its records says how many it left out and why', async () => {
    const E = require(path.join(root, 'scripts', 'evaluate.js'));
    const rec = (i, o) => Object.assign({ event: 'E' + i, t: 1000 + i * 100, model: 0.6, market: 0.55, ask: 0.56, eligible: true, outcome: i % 2 }, o || {});
    const whole = []; for (let i = 0; i < 40; i++) whole.push(rec(i));
    let out = E.evaluate(whole, { split: 0.5 }); eq([out.noOutcome, out.scoredShare], [0, 1]); assert.ok(!out.warnings.some((w) => /no result/.test(w)), 'control: every held-out record scored, no such warning');
    const part = whole.map((r, i) => (i >= 30 ? Object.assign({}, r, { outcome: null }) : r)); out = E.evaluate(part, { split: 0.5 });
    eq([out.noOutcome, out.testScored, out.scoredShare], [10, 10, 0.5]); assert.ok(out.warnings.some((w) => /10 of 20 held-out records have no result/.test(w) && /The scores are for the other 10/.test(w)), out.warnings.join(' | '));
    // from the logger's own rows: a tie is no result, a draw's fixed payout is not a win or a loss
    const row = (ev, t, state, a, b) => ({ t, src: t, lg: 'nba', event: ev, state, a_bid: 0.48, a_ask: 0.5, b_bid: 0.5, b_ask: 0.52, a_score: a, b_score: b, period: state === 'live' ? 1 : 4, clock: state === 'live' ? 600 : 0, a_ticker: ev + '-A', b_ticker: ev + '-B', pre: 0.7, pre_k: 1 });
    const recs = E.fromGames([{ snaps: [row('TIE', 100, 'live', 17, 20), row('TIE', 200, 'closing', 20, 20)] }, { snaps: [row('WIN', 100, 'live', 17, 20), row('WIN', 200, 'closing', 17, 23)] }]);
    eq(recs.filter((r) => r.event === 'TIE' && r.outcome !== null).length, 0, 'a level final score names no winner'); eq(recs.filter((r) => r.event === 'WIN').map((r) => r.outcome), [0]);
    eq(E.normalise([{ event: 'D', t: 1, status: 'settled', exit: 0.5, net: 0, model: 0.5, market: 0.5 }]).rows[0].outcome, null, 'a draw paid at 50¢ is neither won nor lost');
    eq(Core.outcome({ status: 'settled', exit: 0.5, net: -1 }).kind, 'settledOther');
  });

  for (const r of results) console.log(r);
  const bad = results.filter((r) => r.startsWith('FAIL')).length;
  console.log('\n' + (results.length - bad) + ' of ' + results.length + ' checks passed (paths left from the review of cbe6f9b).');
})();
