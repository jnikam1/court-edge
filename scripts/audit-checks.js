// Regressions for the consolidated audit of December 28, 2026 (items H1 to H9 and M1 to M4), on top of
// scripts/checks.js and scripts/review-checks.js. Offline: the network, the clock, the database, the browser page and
// the phone are all faked in scripts/harness.js, and every number here is made up. Run with `npm test`.
// Each check says which audit item it pins down and what used to happen.
'use strict';
const assert = require('assert'); const fs = require('fs'); const path = require('path'); const vm = require('vm');
const { root, sqlite, logger, withLibs, page, settle } = require('./harness.js');
const Core = require(path.join(root, 'assets', 'core.js'));
const results = [];
const check = async (name, fn) => { try { await fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /audit-checks/.test(l))); } };
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// ---- one made-up NFL game, as the app's own endpoints describe it
const EV = 'KXNFLGAME-26DEC28DENKC'; const DEN = EV + '-DEN'; const KC = EV + '-KC'; const PHONE = 'https://web.push.apple.com/QAudit';
function nfl(P, o) {
  const x = Object.assign({ denBid: 0.26, denAsk: 0.27, kcBid: 0.73, kcAsk: 0.74, denFirst: true, age: 0, bidSize: 500 }, o || {});
  const den = Object.assign({ code: 'DEN', name: 'Denver', ticker: DEN, bid: x.denBid, ask: x.denAsk, bidSize: x.bidSize, score: 17 }, x.askSize === undefined ? {} : { askSize: x.askSize });
  const kc = { code: 'KC', name: 'Kansas City', ticker: KC, bid: x.kcBid, ask: x.kcAsk, bidSize: 500, score: 24 };
  const a = x.denFirst ? den : kc; const b = x.denFirst ? kc : den; const asOf = new Date(P.now - x.age).toISOString();
  const d = { kind: 'game', league: 'nfl', label: 'NFL', event: EV, a, b, state: 'live', text: 'Q4 · 5:28', hasScores: true, model: { live: { a: x.denFirst ? 0.24 : 0.76 } }, asOf, volume: 220000, favA: !x.denFirst, pre: 0.46, midA: (a.bid + a.ask) / 2,
    inj: { a: [], b: [] }, chart: [[1798495200, 0.45], [1798495260, 0.4]], move: { m5: -0.1, m15: -0.2, m60: -0.3 }, read: { level: 'pass', title: 'Watch the game clock' }, makerFee: false };
  if (x.pm) d.pm = x.pm; if (x.feeMult) d.feeMult = x.feeMult;
  return d;
}
// The page, showing that game. `set(o)` changes what the server will answer next; P.failLists makes the lists fail.
async function gamePage(o, popts) {
  let now = Object.assign({}, o || {});
  const api = (url, P) => { const q = url.searchParams; // P is handed in: the page asks for its first data while it is still being built
    if (url.pathname === '/api/sports') { if (q.has('event')) return nfl(P, now); if (P.failLists) return new Error('the list did not load'); return { games: q.get('league') === 'nfl' ? [nfl(P, now)] : [], asOf: new Date(P.now - (now.age || 0)).toISOString() }; }
    return { matches: [], alerts: [], off: true, asOf: new Date(P.now).toISOString() }; };
  const P = page(Object.assign({ hash: '#m=' + EV, api }, popts || {})); P.set = (n) => { now = Object.assign({}, now, n); };
  await P.drain(); return P;
}
const pickDenver = (P) => P.els.calcSide.children.find((e) => /Denver/.test(e.textContent)).click();
const HOLD = { id: 45, t: 1798000000, venue: 'kalshi', event: EV, ticker: DEN, title: 'Denver v Kansas City', side: 'a', name: 'Denver', qty: 100, price: 0.5, fee: 1.75, cost: 51.75, target: 0.8, stop: null, status: 'open', exit: null };
const RULE = { id: 'r1', event: EV, ticker: DEN, side: 'a', name: 'Denver', title: 'Denver v Kansas City', op: 'bid>=', price: 0.8, created: 1798000000, fired: null, remote: false, rev: 1798000000000 };

// ---- one made-up NBA game, as the logger receives it from the app
const BOS = 'KXNBAGAME-26DEC28BOSNYK-BOS'; const NYK = 'KXNBAGAME-26DEC28BOSNYK-NYK'; const NBAEV = 'KXNBAGAME-26DEC28BOSNYK';
const nbaRow = (S, o) => Object.assign({ lg: 'nba', event: NBAEV, state: 'live', a: 'BOS', b: 'NYK', an: 'Celtics', bn: 'Knicks', at: BOS, bt: NYK, ab: 0.55, aa: 0.56, bb: 0.44, ba: 0.45, az: 100, bz: 100, aq: 100, bq: 100, sa: 0, sb: 6, period: 1, clock: 660, book: null, pv: 1, ss: 'espn' }, o);
const board = (S, row) => { S.app['/api/sports'] = { t: S.now(), games: [row], teams: [], inj: [], feeds: {} }; };

(async () => {
  const B = await import(path.join(root, 'worker/src/brain.js'));

  // ================================================================== H1: the selected market and the quote that belongs to it
  await check('H1 trade sheet: it holds the market, not a side of the screen. Opened on Denver, the page refreshes with the teams swapped and both asks at 51¢, and Save still records Denver and Denver\'s alert', async () => {
    const P = await gamePage({ denAsk: 0.51, denBid: 0.49, kcAsk: 0.51, kcBid: 0.49 });
    pickDenver(P); P.els.actTrade.click(); assert.ok(/Denver to win/.test(P.pressed(P.els.sheetIn).join(' ')), 'the sheet opens on Denver');
    P.now += 12000; P.set({ denFirst: false }); await P.wake();                      // twelve seconds later the two rows arrive the other way round
    P.tap(P.els.sheetIn, 'Save position');
    const pos = P.read('journal')[0]; assert.ok(pos, 'saved'); assert.strictEqual(pos.ticker, DEN, 'Denver, not whoever is first now'); assert.strictEqual(pos.name, 'Denver'); assert.strictEqual(pos.side, 'b', 'and it knows Denver is the second row now');
    assert.deepStrictEqual(P.read('rules').map((r) => r.ticker), [DEN], 'its 80¢ alert is on Denver\'s market'); assert.strictEqual(P.read('rules')[0].pos, pos.id);
  });

  await check('H1 trade sheet: each box is judged on its own. Typing only a target does not make the price "mine": after the ask falls from 27¢ to 10¢, Save shows the new price and records nothing. A typed 23¢ is kept and marked as typed', async () => {
    let P = await gamePage(); pickDenver(P); P.els.actTrade.click();
    P.type(P.inputs(P.els.sheetIn)[2], 70);                                           // the target box only
    P.now += 30000; P.set({ denBid: 0.09, denAsk: 0.10, kcBid: 0.9, kcAsk: 0.91 }); await P.wake();
    P.tap(P.els.sheetIn, 'Save position');
    assert.strictEqual(P.read('journal').length, 0, 'nothing saved at the old 27¢'); assert.ok(/The price has moved/.test(P.els.toast.textContent), P.els.toast.textContent);
    assert.strictEqual(P.inputs(P.els.sheetIn)[0].value, '10', 'the sheet now shows 10¢'); assert.strictEqual(P.inputs(P.els.sheetIn)[2].value, '70', 'and the typed target is still there');
    P.tap(P.els.sheetIn, 'Save position'); let pos = P.read('journal')[0]; assert.strictEqual(pos.price, 0.1); assert.strictEqual(pos.source, 'quote', 'a typed target leaves the entry a quoted one'); assert.strictEqual(pos.target, 0.7);
    P = await gamePage(); pickDenver(P); P.els.actTrade.click(); P.type(P.inputs(P.els.sheetIn)[0], 23);
    P.now += 30000; P.set({ denBid: 0.09, denAsk: 0.10 }); await P.wake(); P.tap(P.els.sheetIn, 'Save position');
    pos = P.read('journal')[0]; assert.strictEqual(pos.price, 0.23, 'a price someone typed is theirs'); assert.strictEqual(pos.source, 'manual'); assert.strictEqual(pos.quoteAt, null);
  });

  await check('H1 quotes: an answer older than the one already held is refused, so a ten-minute-old 86¢ cannot replace a fresh 26¢ under a timestamp that still says "now" (−$27.10 was being booked as +$33.40)', async () => {
    for (const old of [true, false]) {
      const P = await gamePage({ denBid: 0.26, denAsk: 0.27 }, { mem: { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': '[]' } });
      await P.go('#positions'); assert.ok(P.button(P.els.pOpen, 'Mark sold at 26¢'), 'a fresh 26¢ bid covers the position');
      P.set({ denBid: 0.86, denAsk: 0.87, age: old ? 600000 : 0 }); await P.go('');   // Discover loads the list again
      if (old) P.failLists = true;                                                    // ...and Positions then cannot refresh
      await P.go('#positions');
      assert.strictEqual(!!P.button(P.els.pOpen, 'Mark sold at 86¢'), !old, old ? 'the stale 86¢ is not offered as a one-tap sale' : 'a current 86¢ is');
      if (old) { assert.ok(P.button(P.els.pOpen, 'Mark sold at 26¢'), 'the newer 26¢ is still what is held'); continue; }
      P.tap(P.els.pOpen, 'Mark sold at 86¢'); const x = P.read('journal')[0]; assert.strictEqual(x.status, 'sold'); assert.strictEqual(x.exit, 0.86);
    }
  });

  await check('H1 alerts in the page: a price seen before an alert was made cannot reach it, and the matchup\'s own page feeds the same quote store as the lists', async () => {
    for (const offline of [false, true]) {
      const P = await gamePage({ denBid: 0.86, denAsk: 0.87 }, { mem: { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': '[]' } });
      await P.go('#positions');                                                       // the list has Denver at 86¢
      P.now += 20000; P.set({ denBid: 0.26, denAsk: 0.27 }); await P.go('#m=' + EV);  // twenty seconds on, the matchup page shows 26¢
      pickDenver(P); P.els.actAlert.click(); P.tap(P.els.sheetIn, 'Create alert'); assert.strictEqual(P.read('rules')[0].price, 0.8);
      if (offline) P.failLists = true;
      P.now += 15000; await P.wake();
      assert.strictEqual(P.read('rules')[0].fired, null, 'the 86¢ bid was twenty seconds older than the alert, and the bid now is 26¢ (lists ' + (offline ? 'failing' : 'working') + ')');
      P.failLists = false; P.now += 30000; P.set({ denBid: 0.81, denAsk: 0.82 }); await P.wake();
      assert.ok(P.read('rules')[0].fired, 'a real 81¢ after the alert was made does reach it');
    }
  });

  // ================================================================== H2: one rule for a quote that can be traded
  await check('H2 shared rule: nothing offered at the ask is not a price, a fraction of a cent is not rounded, every exact 10¢ spread counts as a pre-game quote, and the fee carries the series multiplier', () => {
    assert.strictEqual(Core.buyable({ bid: 0.26, ask: 0.27, askSize: 0 }).why, 'empty'); assert.strictEqual(Core.buyable({ bid: 0.26, ask: 0.27 }).ok, true, 'size not stated: left as it was');
    assert.deepStrictEqual([Core.entry({ bid: 0.26, ask: 0.27, askSize: 2 }).ok, Core.entry({ bid: 0.26, ask: 0.27, askSize: 2 }).size], [true, 2]);
    const off = Core.entry({ bid: 0.26, ask: 0.274 }); assert.strictEqual(off.ok, false); assert.strictEqual(off.why, 'grid'); assert.strictEqual(off.ask, 0.274, 'shown as it is, never as 27¢');
    assert.strictEqual(Core.onCent(0.07 * 3), true, 'floating-point cents are still cents'); assert.strictEqual(Core.onCent(0.2745), false);
    const missed = []; for (let i = 1; i < 90; i++) if (!Core.pregame([{ t: 10, bid: i / 100, ask: (i + 10) / 100 }], 10)) missed.push(i); assert.deepStrictEqual(missed, [], '19 of the 89 were being refused on rounding');
    assert.strictEqual(Core.pregame([{ t: 10, bid: 0.3, ask: 0.41 }], 10), null, 'an 11¢ spread is still too wide');
    assert.strictEqual(Core.takerFee(0.27, 176), 2.43); assert.strictEqual(Core.takerFee(0.27, 176, 2), 4.86); assert.strictEqual(Core.takerFee(0.27, 176, 'x'), 2.43, 'a multiplier that is not a number is 1');
    const fee2 = (p, n) => Core.takerFee(p, n, 2); assert.strictEqual(Core.contractsFor(50, 0.27, fee2), 168, 'a made-up 2x series: $50 buys 168, where the plain 176 would cost $52.38');
    assert.ok(168 * 0.27 + fee2(0.27, 168) <= 50 && 169 * 0.27 + fee2(0.27, 169) > 50);
  });

  await check('H2 trade sheet: no price is filled in from an ask with nothing behind it, a fraction-of-a-cent ask, or a closed, crossed or 100-second-old Polymarket book; a two-contract ask caps the size; a $0 budget suggests no size', async () => {
    const save = async (o, venue) => { const P = await gamePage(o); pickDenver(P); P.els.actTrade.click(); if (venue) P.tap(P.els.sheetIn, 'Polymarket'); const copy = P.els.sheetIn.textContent; P.tap(P.els.sheetIn, 'Save position'); return { P, copy, pos: P.read('journal')[0], rules: P.read('rules') }; };
    let r = await save({ askSize: 0 }); assert.strictEqual(r.pos, undefined, '176 at 27¢ was being saved against an empty offer'); assert.ok(/nothing is offered at the ask/.test(r.copy), r.copy); assert.strictEqual(r.rules.length, 0);
    r = await save({ denAsk: 0.274 }); assert.strictEqual(r.pos, undefined, 'a 27.4¢ ask became a saved 27¢'); assert.ok(/27\.4¢/.test(r.copy) && /whole cents/.test(r.copy), r.copy);
    r = await save({ askSize: 2 }); assert.strictEqual(r.pos.qty, 2, 'the suggestion stops at what is offered'); assert.ok(/Only 2 contracts are offered at 27¢/.test(r.copy) && /would cover 176/.test(r.copy), r.copy); assert.strictEqual(r.pos.offered, 2);
    r = await save({}); assert.strictEqual(r.pos.qty, 176, 'size not stated: the budget\'s 176, labelled'); assert.ok(/has not said how many contracts are offered/.test(r.copy)); assert.strictEqual(r.pos.cost, 49.95);
    const pm = (x) => Object.assign({ slug: 'nfl-den-kc-2026-12-28', cond: '0xpm', price: [0.36, 0.64], bid: [0.35, 0.63] }, x);
    r = await save({ pm: pm({ at: 1798000200000 }) }, true); assert.strictEqual(r.pos.price, 0.37, 'bought at the ask (one minus the other side\'s 63¢ bid), not at the 36¢ last price'); assert.strictEqual(r.pos.venue, 'polymarket'); assert.strictEqual(r.pos.cond, '0xpm');
    for (const [label, bad] of [['closed', pm({ at: 1798000200000, bid: null, shut: true })], ['crossed', pm({ at: 1798000200000, bid: null, crossed: true })], ['100 seconds old', pm({ at: 1798000200000 - 100000 })]]) {
      r = await save({ pm: bad, age: label === '100 seconds old' ? 75000 : 0 }, true); assert.strictEqual(r.pos, undefined, 'Polymarket ' + label + ': 138 at 36¢ was being saved'); }
    // a budget of zero
    const P = await gamePage({}); pickDenver(P); P.type(P.inputs(P.els.dCalc)[0], 0); P.els.actTrade.click(); assert.ok(/budget in the calculator is \$0/.test(P.els.sheetIn.textContent)); assert.strictEqual(P.inputs(P.els.sheetIn)[1].value, '', 'no size is made up ($0 used to become $100)');
    P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal').length, 0);
  });

  await check('H2 calculator: the sums are for the contracts offered at the ask, an empty offer is no price, and a series fee multiplier is in the total', async () => {
    let P = await gamePage({ askSize: 2 }); pickDenver(P); let t = P.els.calcOut.textContent; assert.ok(/Contracts 2 /.test(t) && /Offered at this price 2/.test(t) && /only 2 are offered at 27¢/.test(t) && /The other 174/.test(t), t);
    P = await gamePage({ askSize: 0 }); pickDenver(P); assert.ok(/Nothing is offered at the ask/.test(P.els.calcOut.textContent), P.els.calcOut.textContent); assert.ok(/None offered/.test(P.els.dQuote.textContent), 'and the quote strip says so in words');
    P = await gamePage({ feeMult: 2 }); pickDenver(P); t = P.els.calcOut.textContent; assert.ok(/Contracts 168 /.test(t) && /2 times the standard Kalshi fee/.test(t), t);
    P.els.actTrade.click(); P.tap(P.els.sheetIn, 'Save position'); const pos = P.read('journal')[0]; assert.strictEqual(pos.qty, 168); assert.strictEqual(pos.fm, 2); assert.strictEqual(pos.fee, Core.takerFee(0.27, 168, 2), 'the journal keeps the same fee the calculator showed');
  });

  // ================================================================== H3 (the page): alerts that stay true across tabs, retries and storage
  await check('H3 the page: a full or blocked store is said, not hidden. No "Position tracked", no position, no alert, nothing sent to the logger; and the same for a new alert', async () => {
    if (!sqlite) return; const S = await logger('h3store'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE });
      let P = await gamePage({}, { log: S, endpoint: PHONE }); P.failStore['ce-journal'] = true; pickDenver(P); P.els.actTrade.click(); P.tap(P.els.sheetIn, 'Save position'); await P.drain();
      assert.ok(!/Position tracked/.test(P.els.toast.textContent) && /Not saved/.test(P.els.toast.textContent), P.els.toast.textContent); assert.strictEqual(P.read('journal').length, 0); assert.strictEqual(P.read('rules').length, 0);
      assert.strictEqual((await S.post('/rules/list', { endpoint: PHONE })).body.rules.length, 0, 'no alert on the logger for a position that was never kept');
      P = await gamePage({}, { log: S, endpoint: PHONE }); P.failStore['ce-rules'] = true; pickDenver(P); P.els.actAlert.click(); P.tap(P.els.sheetIn, 'Create alert'); await P.drain();
      assert.ok(/Not saved/.test(P.els.toast.textContent)); assert.strictEqual(P.read('rules').length, 0); assert.strictEqual((await S.post('/rules/list', { endpoint: PHONE })).body.rules.length, 0);
    } finally { S.done(); }
  });

  await check('H3 the page: old history makes room, live alerts never do. With 59 fired alerts and one armed, a new alert drops a fired one and the armed one stays on this phone', async () => {
    const hist = Array.from({ length: 59 }, (_, i) => Object.assign({}, RULE, { id: 'hist' + i, fired: RULE.created + i, pos: null })); const live = Object.assign({}, RULE, { id: 'live', pos: null, remote: true });
    const P = await gamePage({}, { mem: { 'ce-journal': '[]', 'ce-rules': JSON.stringify(hist.concat([live])) } });
    pickDenver(P); P.els.actAlert.click(); P.tap(P.els.sheetIn, 'Create alert');
    const now = P.read('rules'); assert.strictEqual(now.length, 60); assert.ok(now.some((r) => r.id === 'live'), 'the armed alert was dropped from the list while the logger went on watching it'); assert.strictEqual(now.filter((r) => r.fired).length, 58, 'one piece of fired history went instead');
  });

  await check('H3 the page: a target saved onto a position another tab has just sold is refused, and an alert moved to the other team stops belonging to the first team\'s position', async () => {
    let P = await gamePage({}, { mem: { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': '[]' } });
    await P.go('#positions'); P.tap(P.els.pOpen, 'Edit target and stop'); P.type(P.inputs(P.els.sheetIn)[0], 90);
    P.mem['ce-journal'] = JSON.stringify([Object.assign({}, HOLD, { status: 'sold', exit: 0.72 })]); P.view.fire('storage', { key: 'ce-journal' }); // another tab sells it
    P.tap(P.els.sheetIn, 'Save'); const x = P.read('journal')[0]; assert.strictEqual(x.status, 'sold'); assert.strictEqual(x.target, 0.8, 'levels unchanged'); assert.strictEqual(P.read('rules').length, 0, 'and no new alert for a closed position'); assert.ok(/That position is closed/.test(P.els.toast.textContent));
    P = await gamePage({}, { mem: { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': JSON.stringify([Object.assign({}, RULE, { pos: HOLD.id })]) } });
    await P.go('#positions'); await P.go('#alerts'); P.tap(P.els.rList, 'Edit'); P.tap(P.els.sheetIn, /Kansas City/); P.tap(P.els.sheetIn, 'Save changes');
    const r = P.read('rules')[0]; assert.strictEqual(r.ticker, KC); assert.strictEqual(r.pos, null, 'a Kansas City alert is not the Denver position\'s to delete');
    await P.go('#positions'); P.tap(P.els.pOpen, 'Won'); assert.strictEqual(P.read('rules').length, 1, 'closing Denver leaves it alone');
  });

  await check('H3 the page: an alert set again during an outage is not "reached" by the touch before that. The logger\'s older trigger is not imported, and the re-arm is sent when the logger is back', async () => {
    if (!sqlite) return; const S = await logger('h3again', { env: { EVERY: '1' } }); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const mine = Object.assign({}, RULE, { rev: S.clock - 60000, created: S.now() - 60, remote: true });
      await S.post('/rules', { endpoint: PHONE, id: 'r1', ticker: DEN, title: 't', op: 'bid>=', price: 0.8, rev: mine.rev }); S.kalshi[DEN] = S.q(0.86, 0.87); await S.run();
      assert.ok(S.one('SELECT fired FROM rules').fired > 0, 'it fired on the logger');
      const P = await gamePage({}, { log: S, endpoint: PHONE, now: S.clock, mem: { 'ce-journal': '[]', 'ce-rules': JSON.stringify([mine]) } }); await P.go('#alerts');
      assert.ok(P.read('rules')[0].fired, 'the page learns it was reached');
      P.logFail = (p) => p === '/rules'; P.now = S.clock; P.tap(P.els.rList, 'Set again'); await P.drain(); assert.strictEqual(P.read('rules')[0].fired, null);
      P.logFail = null; S.kalshi[DEN] = S.q(0.54, 0.56); await P.go('#positions'); await P.go('#alerts');
      assert.strictEqual(P.read('rules')[0].fired, null, 'reopening Alerts imported the old trigger again'); await P.runTimers(4000);
      assert.strictEqual(S.one('SELECT fired FROM rules').fired, null, 'and the logger has it armed again');
    } finally { S.done(); }
  });

  // ================================================================== M1: the page matches what was just done
  await check('M1 sheets and timers: a sheet closes when the page moves on, Save records once however many times it is tapped, deleting a position takes two taps, and leaving a matchup stops every timer it started', async () => {
    let P = await gamePage(); pickDenver(P); P.els.actTrade.click(); assert.strictEqual(P.els.sheet.hidden, false);
    assert.ok(P.button(P.els.sheetIn, 'Close'), 'the sheet has a Close button'); assert.strictEqual(P.els.sheetIn.all.find((e) => e.tagName === 'H3').id, 'sheetTitle', 'and is named by its heading'); assert.ok(/aria-labelledby="sheetTitle"/.test(read('index.html')) && /id="srLive" role="status" aria-live="polite"/.test(read('index.html')));
    const save = P.button(P.els.sheetIn, 'Save position'); await P.go('#positions');
    assert.strictEqual(P.els.scrim.hidden, true, 'the sheet was left open over Positions'); save.click(); // a tap that lands late
    assert.strictEqual(P.read('journal').length, 0, 'and a Save on a sheet that has gone records nothing (it used to confirm a Denver position under a screen that said there were none)');
    P = await gamePage(); pickDenver(P); P.els.actTrade.click(); const go = P.button(P.els.sheetIn, 'Save position'); go.click(); go.click(); go.click();
    assert.strictEqual(P.read('journal').length, 1, 'three taps, one position'); assert.strictEqual(P.read('rules').length, 1);
    await P.go('#positions'); P.tap(P.els.pOpen, 'Delete'); assert.strictEqual(P.read('journal').length, 1, 'the first tap only arms it'); assert.ok(P.button(P.els.pOpen, 'Tap again to delete')); P.tap(P.els.pOpen, 'Tap again to delete'); assert.strictEqual(P.read('journal').length, 0); assert.strictEqual(P.read('rules').length, 0, 'its alert goes with it');
    // a hundred changes of page
    P = await gamePage(); const base = P.intervals.size; for (let i = 0; i < 50; i++) { await P.go('#positions'); await P.go('#m=' + EV); }
    assert.strictEqual(P.intervals.size, base, 'the same timers after 100 changes of page as after one (' + base + ')'); assert.strictEqual([...P.intervals.values()].filter((t) => t.ms === 5000).length <= 2, true);
    const onDetail = P.intervals.size; await P.go('#positions'); const after = [...P.intervals.values()].map((t) => t.ms);
    assert.ok(P.intervals.size < onDetail, 'leaving the matchup stops its timers'); assert.strictEqual(after.filter((ms) => ms === 10000 || ms === 120000).length, 0, 'no matchup refresh is left running on Positions: ' + after.join(','));
  });

  // ================================================================== H3 (the logger): one outcome whatever order requests arrive in
  const TK = (i) => 'KXNBAGAME-26DEC28T' + String(i).padStart(3, '0') + '-AAA';
  const rule = (o) => Object.assign({ endpoint: PHONE, id: 'r1', ticker: TK(1), title: 'Alert', op: 'bid>=', price: 0.8 }, o);
  await check('H3 the logger: an older save cannot undo a newer pause even when the two overlap; the same revision sent twice is one change (it does not wipe a touch in between); two different changes with one revision do not both win', async () => {
    if (!sqlite) return; const S = await logger('h3rev', { env: { EVERY: '1' } }); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE });
      for (const order of ['save first', 'pause first', 'together']) {
        await S.post('/rules', rule({ rev: 100 })); const save = () => S.post('/rules', rule({ rev: 150, price: 0.85 })); const pause = () => S.post('/rules/delete', { endpoint: PHONE, id: 'r1', rev: 200 });
        if (order === 'save first') { await save(); await pause(); } else if (order === 'pause first') { await pause(); await save(); } else await Promise.all([save(), pause()]);
        assert.strictEqual(S.one('SELECT COUNT(*) n FROM rules').n, 0, order + ': the alert is off'); assert.strictEqual(S.one('SELECT rev FROM rules_off').rev, 200, order);
        const late = await S.post('/rules', rule({ rev: 150, price: 0.85 })); assert.strictEqual(late.body.stale, true); assert.strictEqual(late.body.off, true); assert.strictEqual(S.one('SELECT COUNT(*) n FROM rules').n, 0);
        await S.post('/rules', rule({ rev: 300 })); assert.strictEqual(S.one('SELECT COUNT(*) n FROM rules_off').n, 0, 'a newer save switches it back on and clears the record'); await S.post('/rules/delete', { endpoint: PHONE, id: 'r1', rev: 400 }); S.db.exec('DELETE FROM rules_off');
      }
      // the same change, sent again because its answer was lost
      await S.post('/rules', rule({ rev: 1000, price: 0.85 })); S.kalshi[TK(1)] = S.q(0.86, 0.87); await S.run(0); assert.ok(S.one('SELECT fired FROM rules').fired > 0); assert.strictEqual(S.pushes.length, 1);
      S.kalshi[TK(1)] = S.q(0.54, 0.56); const again = await S.post('/rules', rule({ rev: 1000, price: 0.85 })); assert.strictEqual(again.body.same, true);
      assert.ok(S.one('SELECT fired FROM rules').fired > 0, 'the retry re-armed the alert and erased the touch'); assert.strictEqual((await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((n) => n.mine).length, 1, 'and its alert is still waiting for the phone');
      const clash = await S.post('/rules', rule({ rev: 1000, price: 0.9 })); assert.strictEqual(clash.body.conflict, true); assert.strictEqual(S.one('SELECT price FROM rules').price, 0.85, 'the change recorded first stands');
      // An older build of the page sends no revision: on a phone that has never sent one it is still the newest change,
      // even twice in one millisecond. (On a phone that has, it is an old tab and is refused: see the follow-up checks.)
      const OLD = PHONE + '-old'; await S.post('/subscribe', { endpoint: OLD });
      await S.post('/rules', { endpoint: OLD, id: 'old', ticker: TK(2), title: 'x', op: 'bid>=', price: 0.8 }); await S.post('/rules', { endpoint: OLD, id: 'old', ticker: TK(2), title: 'x', op: 'bid>=', price: 0.9 });
      assert.strictEqual(S.one("SELECT price FROM rules WHERE id LIKE '%:old'").price, 0.9);
    } finally { S.done(); }
  });

  await check('H3 the logger: what is written about an alert is conditional on it still being the alert that was read. Moved to another market or re-armed while Kalshi answers, it is neither retired by the old market closing nor fired by the old quote', async () => {
    if (!sqlite) return; let S = await logger('h3moved'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/rules', rule({ rev: 100 })); S.kalshi[TK(1)] = { status: 'closed', result: 'yes' }; S.kalshi[TK(2)] = S.q(0.81, 0.83);
      let once = false; S.hooks.onKalshi = async () => { if (once) return; once = true; await S.post('/rules', rule({ ticker: TK(2), rev: 200 })); };
      await S.run(); const r = S.one('SELECT ticker, fired FROM rules'); assert.strictEqual(r.ticker, TK(2)); assert.notStrictEqual(r.fired, -1, 'the old market closing retired the new alert'); S.hooks.onKalshi = null; await S.run(); assert.strictEqual(S.pushes.length, 1, 'and it then fires on its own market');
    } finally { S.done(); }
    S = await logger('h3rearm'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/rules', rule({ rev: 100 })); S.kalshi[TK(1)] = S.q(0.81, 0.83);
      let once = false; S.hooks.onKalshi = async () => { if (once) return; once = true; S.clock += 5000; await S.post('/rules/delete', { endpoint: PHONE, id: 'r1', rev: 200 }); S.kalshi[TK(1)] = S.q(0.54, 0.56); await S.post('/rules', rule({ rev: 201 })); };
      // (the 81¢ answer was already on its way when the alert was paused and set again at 54¢)
      const first = S.kalshi[TK(1)]; S.hooks.onKalshi = ((f) => async (u) => { const before = Object.assign({}, first); await f(u); S.kalshi[TK(1)] = before; })(S.hooks.onKalshi);
      await S.run(); S.kalshi[TK(1)] = S.q(0.54, 0.56); S.hooks.onKalshi = null; await S.run();
      assert.strictEqual(S.one('SELECT fired FROM rules').fired, null, 'a quote asked for before the re-arm fired it'); assert.strictEqual(S.pushes.length, 0);
    } finally { S.done(); }
  });

  // ================================================================== H4: every eligible alert, within stated limits
  await check('H4 rule checks go market by market: 31 phones on the same 30 markets all get the one touch (930 alerts, 900 used to be looked at), an ask alert is not reached by an empty offer, and a market left out of a good answer is not "checked"', async () => {
    if (!sqlite) return; let S = await logger('h4fan'); try {
      await S.run(); for (let j = 0; j < 31; j++) { const ep = PHONE + j; await S.post('/subscribe', { endpoint: ep }); for (let i = 1; i <= 30; i++) { await S.post('/rules', rule({ endpoint: ep, id: 'r' + i, ticker: TK(i), rev: 100 })); S.kalshi[TK(i)] = S.q(0.53, 0.55); } }
      S.kalshi[TK(1)] = S.q(0.81, 0.83); const n = await S.run(); S.kalshi[TK(1)] = S.q(0.53, 0.55); await S.run();
      assert.strictEqual(S.one('SELECT COUNT(DISTINCT endpoint) n FROM jobs WHERE note IS NOT NULL').n, 31, 'the thirty-first phone was never told'); assert.strictEqual(n.rules.checked, 930); assert.strictEqual(n.rules.markets, 30);
    } finally { S.done(); }
    S = await logger('h4ask'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/rules', rule({ op: 'ask<=', price: 0.41, rev: 100 })); await S.post('/rules', rule({ id: 'r2', ticker: TK(2), rev: 100 })); await S.post('/rules', rule({ id: 'r3', ticker: TK(3), rev: 100 }));
      S.kalshi[TK(1)] = S.q(0.38, 0.40, 500, 0); S.kalshi[TK(3)] = S.q(0.5, 0.52); let n = await S.run();   // TK(2) is simply not in Kalshi's answer
      assert.strictEqual(S.one("SELECT fired FROM rules WHERE id LIKE '%:r1'").fired, null, 'a 40¢ ask with nothing offered reached a 41¢ buy alert'); assert.strictEqual(n.rules.checked, 2); assert.strictEqual(n.rules.unknown, 1); assert.ok(/left out/.test(n.rules.error));
      const r2 = S.one("SELECT checked, tried FROM rules WHERE id LIKE '%:r2'"); assert.strictEqual(r2.checked, null, 'left out is unknown, not checked'); assert.ok(r2.tried > 0);
      S.kalshi[TK(1)] = S.q(0.38, 0.40, 500, 10); await S.run(); assert.ok(S.one("SELECT fired FROM rules WHERE id LIKE '%:r1'").fired > 0, 'with ten offered at 40¢ it is reached');
    } finally { S.done(); }
  });

  await check('H4 delivery: a wake-up owed is still owed after a failed write, two runs that overlap send one push, and the outbox is cleaned even when there is nothing to send', async () => {
    if (!sqlite) return; const add = (S) => ({ id: 'tokenA|0x1|home', last: S.now() - 90, whale: 'Demo', stake: 60000, added: 60000, paid: 0.46, cur: 0.47, title: 'Demo event', cat: 'NFL', cond: '0x1', outcome: 'Home' });
    let S = await logger('h4owed', { env: { EVERY: '1' } }); try {
      S.app['/api/alerts'] = { alerts: [] }; await S.run(); await S.post('/subscribe', { endpoint: PHONE }); S.app['/api/alerts'] = { alerts: [add(S)] };
      let failed = 0; S.hooks.failBatch = (list) => list.some((x) => /INTO jobs/.test(x.sql)) && ++failed === 1; const n = await S.run(); S.hooks.failBatch = null;
      assert.strictEqual(failed, 1); assert.ok(n.fanoutError, 'the run says the wake-ups could not be queued'); assert.strictEqual(S.pushes.length, 0);
      const start = S.now() - 120; board(S, nbaRow(S, { start, pa: 0.8, pt: start - 60 }));     // the next minute's only news is a research alert, which this phone has not asked for
      await S.run(); assert.strictEqual(S.pushes.length, 1, 'the alert was marked as sent and the phone never woken (a later research-only minute must not shrink what is owed)'); await S.run(); assert.strictEqual(S.pushes.length, 1, 'and it is woken once'); assert.strictEqual(S.one('SELECT COUNT(*) n FROM sent').n, 1);
    } finally { S.done(); }
    S = await logger('h4lease'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/rules', rule({ rev: 100 })); S.kalshi[TK(1)] = S.q(0.81, 0.83);
      let release; let begun; const gate = new Promise((r) => { release = r; }); const started = new Promise((r) => { begun = r; }); let held = false;
      S.hooks.onPush = async () => { if (held) return; held = true; begun(); await gate; };                 // the push service is slow to answer the first run
      const slow = S.run(0); await started; S.clock += 1000; await S.run(0); release(); await slow;
      assert.strictEqual(S.pushes.length, 1, 'the second run pushed the same alert again'); assert.strictEqual(S.one('SELECT wakes FROM jobs WHERE note IS NOT NULL').wakes, 1);
      // retention with nothing going on
      S.hooks.onPush = null; S.clock += 32 * 60000; await S.run(); assert.strictEqual(S.one('SELECT COUNT(*) n FROM jobs').n, 1, 'kept for now'); S.clock += 3 * 86400000; await S.run(); assert.strictEqual(S.one('SELECT COUNT(*) n FROM jobs').n, 0, 'gone after two days, with nothing else to trigger the clean-up');
    } finally { S.done(); }
  });

  await check('H4 the phone: two wake-ups finishing together both keep their alert in the shown list, so neither is shown again after a restart; and the page and the phone use one alert server', async () => {
    const store = new Map(); const pause = () => new Promise((r) => setImmediate(r)); const shown = [];
    const cache = { match: async (k) => (store.has(k) ? new Response(store.get(k)) : undefined), put: async (k, res) => { const v = await res.text(); await pause(); store.set(k, v); } };
    let lost = true; let calls = 0;
    const boot = () => { let onPush; const self = { addEventListener: (n, f) => { if (n === 'push') onPush = f; }, registration: { pushManager: { getSubscription: async () => ({ endpoint: PHONE }) }, showNotification: async (title) => { if (title === 'A' || title === 'B') shown.push(title); } } };
      const net = async (url) => { if (String(url).endsWith('/ack')) { if (lost) throw new Error('offline'); return Response.json({ ok: true }); } calls++; return Response.json({ notes: (calls === 1 ? ['A'] : ['A', 'B']).map((t) => ({ id: t, title: t, body: 'x', mine: true, t: 1000 })) }); };
      vm.runInNewContext(read('sw.js'), { self, caches: { open: async () => cache }, Response, fetch: net, Date }); return () => new Promise((r) => onPush({ waitUntil: r })); };
    const wake = boot(); await Promise.all([wake(), wake()]); assert.deepStrictEqual(shown.slice().sort(), ['A', 'B']);
    assert.deepStrictEqual(JSON.parse(store.get('/shown')).map((x) => x[0]).sort(), ['A', 'B'], 'the second write threw the first id away');
    lost = false; await boot()(); assert.strictEqual(shown.length, 2, 'an alert already on the screen was shown again after a restart');
    const inSw = /const LOGGER = '([^']+)'/.exec(read('sw.js'))[1]; const inPage = /var LOGGER_DEFAULT = '([^']+)'/.exec(read('assets/app.js'))[1]; assert.strictEqual(inSw, inPage, 'one address');
    assert.ok(!/localStorage\.getItem\('ce-logger'\)/.test(read('assets/app.js')) && !/inp\.type = 'url'/.test(read('assets/app.js')), 'and the page no longer lets it be changed for the page alone');
  });

  // ================================================================== H5: bad inputs stay out, and history is corrected in one piece
  await check('H5 scores: a score the feed did not give is unknown, not zero. No model, no highlighted side, no paper trade and no alert from it; a real 0 to 6 still works', async () => {
    await withLibs({}, async (lib) => { const T = lib('sports')._test;
      assert.strictEqual(T.scoreOf({ score: null }), null); assert.strictEqual(T.scoreOf({}), null); assert.strictEqual(T.scoreOf({ score: '' }), null); assert.strictEqual(T.scoreOf({ score: 'x' }), null);
      assert.strictEqual(T.scoreOf({ score: '0' }), 0); assert.strictEqual(T.scoreOf({ score: 6 }), 6); assert.strictEqual(T.scoreOf({ score: { value: 21 } }), 21); });
    if (!sqlite) return;
    for (const missing of [true, false]) { const S = await logger('h5score' + missing, { env: { EVERY: '1' } }); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE, research: true }); const start = S.now() - 120;
      board(S, nbaRow(S, { start, pa: 0.8, pt: start - 60, sa: missing ? null : 0 })); const n = await S.run(); assert.ok(!n.brainError, n.brainError);
      const sig = S.one("SELECT name, model, entry FROM signals WHERE setup = 'nba_recovery'");
      if (missing) { assert.strictEqual(sig, undefined, 'a missing Boston score was read as 0 and opened a recovery trade'); assert.strictEqual(S.pushes.length, 0); }
      else { assert.strictEqual(sig.name, 'Celtics'); assert.strictEqual(sig.model, 0.628); assert.strictEqual(S.pushes.length, 1); }
    } finally { S.done(); } }
  });

  await check('H5 pre-game price: a figure known to be from after the tip is set aside at once, even with nothing to replace it, and the trades it opened are flagged in the same transaction as the correction (a failed write is retried, not lost)', async () => {
    if (!sqlite) return;
    for (const fail of [false, true]) { const S = await logger('h5pre' + fail, { env: { EVERY: '1' } }); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE, research: true }); const start = S.now() - 600;
      S.db.prepare('INSERT INTO pregame (event, ticker, p, t) VALUES (?, ?, 0.8, ?)').run(NBAEV, BOS, start + 60);                // as an earlier release stored it: an 80¢ quote from a minute AFTER the start
      S.db.prepare("INSERT INTO signals (id, t, setup, lg, event, side, name, ticker, title, entry, target, status, exit, exit_t, net) VALUES ('won', ?, 'nba_recovery', 'nba', ?, 'a', 'Celtics', ?, 'Celtics v Knicks', 0.56, 0.68, 'target', 0.68, ?, 10.2)").run(S.now() - 300, NBAEV, BOS, S.now() - 120);
      if (fail) S.hooks.failBatch = (list) => list.some((x) => /UPDATE signals SET flag/.test(x.sql));
      board(S, nbaRow(S, { start }));                                                 // the app cannot read Kalshi's history this minute: no replacement figure
      const n1 = await S.run(); S.hooks.failBatch = null;
      assert.strictEqual(S.one("SELECT COUNT(*) n FROM signals WHERE setup = 'nba_recovery' AND id != 'won'").n, 0, 'Boston was backed at 62.8% from the known post-tip 80¢'); assert.strictEqual(S.pushes.length, 0);
      if (fail) { assert.ok(/batch failed/.test(n1.brainError)); assert.strictEqual(S.one('SELECT p FROM pregame').p, 0.8, 'nothing half-done: the row is as it was'); assert.strictEqual(S.one("SELECT flag FROM signals WHERE id = 'won'").flag, null); }
      else { assert.strictEqual(S.one('SELECT src, p FROM pregame').src, 'pending'); assert.strictEqual(S.one("SELECT flag FROM signals WHERE id = 'won'").flag, 'pregame'); assert.strictEqual(n1.signals.heldPregame, 1); }
      board(S, nbaRow(S, { start, pa: 0.66, pt: start - 60 })); const n2 = await S.run(); assert.ok(!n2.brainError, n2.brainError);
      const rec = await S.get('/signals'); const sf = rec.summary.find((x) => x.setup === 'nba_recovery');
      assert.deepStrictEqual([sf.n, sf.total, sf.out.flagged], [0, 0, 1], 'the +10.2¢ win is out of the totals'); assert.strictEqual(S.one('SELECT p FROM pregame').p, 0.66); assert.strictEqual(rec.signals.find((x) => x.id === 'won').flag, 'pregame', 'and the list of trades says so');
      assert.strictEqual(S.one("SELECT COUNT(*) n FROM signals WHERE setup = 'nba_recovery' AND id != 'won'").n, 0, 'at the corrected 66¢ the model has Boston under the price');
    } finally { S.done(); } }
    assert.ok(/if \(r\.flag\) st = 'Excluded'/.test(read('assets/app.js')) && /Left out of the record: it was opened from a pre-game price that was later corrected/.test(read('assets/app.js')), 'the page labels a flagged trade instead of showing "Target hit +10.2¢"');
  });

  await check('H5 results and reports: a settlement lookup that fails leaves a settled trade settled; an injury list that did not arrive is not "nobody is injured"; and a player is only called off the report when two reports in a row leave him out', async () => {
    if (!sqlite) return; let S = await logger('h5settle'); try {
      await S.run(); S.db.prepare("INSERT INTO signals (id, t, lg, setup, status, entry, target, deadline, exit, exit_t, ticker, net) VALUES ('old', ?, 'nba', 'score_follow', 'settled', 0.5, 0.6, ?, 1, ?, ?, 48.2)").run(S.now() - 7200, S.now() - 6840, S.now() - 600, TK(1));
      S.kalshiDown = true; await S.run(); await S.run(); let r = S.one("SELECT status, exit, net, verified FROM signals WHERE id = 'old'"); assert.deepStrictEqual([r.status, r.exit, r.verified], ['settled', 1, null], 'two failed lookups turned a settled win into an open trade and then a miss');
      S.kalshiDown = false; S.kalshi[TK(1)] = { status: 'closed', result: 'yes' }; await S.run(); r = S.one("SELECT status, exit, verified FROM signals WHERE id = 'old'"); assert.deepStrictEqual([r.status, r.exit, r.verified], ['settled', 1, 1]);
    } finally { S.done(); }
    await withLibs({ getJson: async (url) => (/injuries/.test(url) ? { season: 2026 } : {}) }, async (lib) => { const w = await lib('sports').watch(); assert.deepStrictEqual(w.feeds, { nba: false, nfl: false }, 'an answer with no list says the injury feed is not known'); });
    S = await logger('h5inj', { env: { EVERY: '1' } }); try {
      const QB = { t: 0, id: 'nfl|DEN|testqb', lg: 'nfl', team: 'DEN', teamName: 'Denver', event: EV, start: 0, name: 'Test QB', tag: 'Out', lo: 3, hi: 6, why: 'starting quarterback', mid: 0.4, vs: 'Kansas City' };
      const feed = (list) => { S.app['/api/sports'] = { t: S.now(), games: [], inj: list, teams: ['nfl|DEN'], covered: ['nfl|DEN'], feeds: { nfl: true } }; }; // covered: the report has Denver's section in it, with or without this player
      feed([QB]); await S.run(); await S.post('/subscribe', { endpoint: PHONE }); feed([QB]); await S.run();
      feed([]); await S.run(); assert.strictEqual(S.one('SELECT tag, gone FROM inj').tag, 'Out', 'one report without him does not clear him'); assert.ok(S.one('SELECT gone FROM inj').gone > 0);
      feed([QB]); await S.run(); assert.strictEqual(S.one('SELECT gone FROM inj').gone, null, 'back on the list: he was never off it');
      feed([]); await S.run(); feed([]); await S.run(); assert.strictEqual(S.one('SELECT COUNT(*) n FROM inj').n, 0, 'two reports in a row: off');
      assert.strictEqual((await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((n) => /off the injury report/.test(n.title)).length, 0, 'absence stays in the app');
      assert.strictEqual(S.one("SELECT COUNT(*) n FROM injlog WHERE now='Off the report'").n, 1);
    } finally { S.done(); }
  });

  await check('H5 listings: a game whose two markets fall on different pages of Kalshi\'s list is still a game', async () => {
    const side = (code) => ({ event_ticker: EV, ticker: EV + '-' + code, yes_sub_title: code, yes_ask_dollars: '0.51', yes_bid_dollars: '0.49', yes_bid_size_fp: '100', occurrence_datetime: new Date(Date.now() + 4 * 3600000).toISOString() });
    await withLibs({ kget: async (p, q) => (p === '/markets' && q.series_ticker === 'KXNFLGAME' ? (q.cursor ? { markets: [side('KC')] } : { markets: [side('DEN')], cursor: 'next' }) : { markets: [], trades: [] }) }, async (lib) => {
      const b = await lib('sports').board('nfl'); assert.ok(b.games.find((g) => g.event === EV), 'the game was dropped because one side was on page two'); });
  });

  // ================================================================== H6: tennis identity and set state
  await check('H6 tennis: the same player gets the same number whichever way round the pair is listed, even money included; the set a match is in does not depend on how many rows the scoreboard shows; and a set-ending stop is taken at the first sized bid', async () => {
    const M = require(path.join(root, 'lib', 'model.js'));
    for (const pre of [0.5, 0.51, 0.3]) for (const sets of [[[6, 4], [0, 0]], [[6, 4], [4, 6], [0, 0]]]) { const a = M.liveFair('ATP', pre, sets, false, null); const b = M.liveFair('ATP', 1 - pre, sets.map((s) => [s[1], s[0]]), false, null); assert.ok(Math.abs(a.a + b.a - 1) < 1e-8, 'pre ' + pre + ', ' + JSON.stringify(sets) + ': ' + a.a + ' against ' + (1 - b.a)); }
    const even = M.afterSet1('ATP', 0.5, true); assert.strictEqual(even.even, true); assert.ok(Math.abs(even.a + M.afterSet1('ATP', 0.5, false).a - 1) < 1e-12);
    assert.strictEqual(B.setNow({ state: 'set2', pm: { sets: [[6, 4], [4, 5]] } }), 2); assert.strictEqual(B.setNow({ state: 'decider', pm: { sets: [[6, 4], [4, 6]] } }), 3, 'two finished sets and no third row yet'); assert.strictEqual(B.setNow({ state: 'decider', pm: { sets: [[6, 4], [4, 6], [0, 0]] } }), 3);
    assert.strictEqual(B.setNow({ state: 'decider', set1: { winner: 'a' }, set2: { winner: 'b' } }), 3, 'no scoreboard at all: Kalshi\'s own set markets say so'); assert.strictEqual(B.setNow({ set1: { winner: 'a' } }), 2); assert.strictEqual(B.setNow({ pm: { sets: [[7, 6], [3, 2]] } }), 2); assert.strictEqual(B.setNow({}), null);
    const sig = { setup: 'tennis_reprice', t: 1000, entry: 0.5, target: 0.62, deadline: 1000 + 2700, ctx: { sets: 2 } };
    const stop = B.manage(sig, { bid: 0.40, ask: 0.42, size: 60, at: 1200, sets: 3 }, 1200); assert.strictEqual(stop.stop, 'set'); assert.strictEqual(stop.exit, 0.4); assert.strictEqual(stop.net, -13.4, 'out at the 40¢ that was there, not the 64¢ three minutes later (+10.6¢)');
    const made = B.tennisSignals({ event: 'T', state: 'decider', a: { name: 'A', ask: 0.5, bid: 0.48, ticker: 'T-A', askSize: 40 }, b: { name: 'B', ask: 0.52, bid: 0.5, ticker: 'T-B' }, set1: { winner: 'a' }, set2: { winner: 'b' }, pm: { sets: [[6, 4], [4, 6]] }, live: { a: 0.63, known: true, at: 990 } }, 1000);
    assert.strictEqual(made[0].ctx.sets, 3, 'a trade opened then is "for set three"'); assert.strictEqual(made[0].quote.askSize, 40);
  });

  await check('H6 tennis sources: an earlier meeting of the same two players is not this match, two listings that cannot be told apart give none, a closed or crossed book has no bid, and an ask that cannot be taken gives no edge', () => {
    const P = require(path.join(root, 'lib', 'poly.js')); const SC = require(path.join(root, 'lib', 'scan.js')); const t0 = 1798000000; const at = (h) => new Date((t0 + h * 3600) * 1000).toISOString();
    const ev = (id, h, x) => Object.assign({ id, key: 'arthur able vs bobby brown', names: ['Arthur Able', 'Bobby Brown'], start: at(h), bid: 0.76, ask: 0.78, prices: [0.77, 0.23], sets: [[6, 4], [0, 0]], live: true }, x);
    assert.strictEqual(P.pick([ev('old', -96)], 'Arthur Able', 'Bobby Brown', t0), null, 'a meeting four days earlier supplied today\'s live score'); assert.strictEqual(P.pick([ev('now', -1), ev('old', -96)], 'Arthur Able', 'Bobby Brown', t0).id, 'now');
    assert.strictEqual(P.pick([ev('one', -1), ev('two', 2)], 'Arthur Able', 'Bobby Brown', t0), null, 'two within hours of each other: no telling which'); assert.strictEqual(P.pick([ev('one', -1), ev('two', 20)], 'Arthur Able', 'Bobby Brown', t0).id, 'one');
    assert.deepStrictEqual(P.orient(ev('x', 0), 'Arthur Able', 'Bobby Brown').bid, [0.76, 0.22]); assert.deepStrictEqual(P.orient(ev('x', 0), 'Bobby Brown', 'Arthur Able').sets, [[4, 6], [0, 0]], 'turned to our order');
    assert.strictEqual(P.orient(ev('x', 0, { shut: true }), 'Arthur Able', 'Bobby Brown').bid, null, 'a closed market\'s last bid is not a bid'); assert.strictEqual(P.orient(ev('x', 0, { bid: 0.81 }), 'Arthur Able', 'Bobby Brown').bid, null, 'nor is a crossed one'); assert.strictEqual(P.orient(ev('x', 0, { bid: 0.81 }), 'Arthur Able', 'Bobby Brown').crossed, true);
    assert.strictEqual(P.orient(ev('x', 0, { names: ['Carl Able', 'Dan Able'] }), 'Arthur Able', 'Bobby Brown'), null, 'names that do not settle it one-to-one give nothing');
    assert.strictEqual(SC.askOf({ bid: 0.75, ask: 0.77, askSize: 100 }), 0.77); assert.strictEqual(SC.askOf({ bid: 0.75, ask: 0 }), null, 'a 0¢ ask showed an 82.7¢ edge'); assert.strictEqual(SC.askOf({ bid: 0.75, ask: 0.77, askSize: 0 }), null); assert.strictEqual(SC.askOf({ bid: 0.83, ask: 0.77 }), null);
    assert.strictEqual(SC.bookOk({ a: { bid: 0.83, ask: 0.77 }, b: { bid: 0.23, ask: 0.25 } }), false, 'one player\'s crossed book spoils the pair'); assert.strictEqual(SC.bookOk({ a: { bid: 0.75, ask: 0.77 }, b: { bid: null, ask: null } }), true);
    // the point feed has to agree on every set, not just the one in play: one rule (core.setsAgree), used by the scanner and the logger
    assert.ok(/core\.pointsFor\(m, /.test(read('lib/scan.js')) && /core\.pointsFor\(m, /.test(read('worker/src/index.js')) && /var agree = setsAgree\(sets, ga, gb\);/.test(read('assets/core.js'))) /* marker updated (1f3f333 follow-up): both now join the feed through core.pointsFor, which applies setsAgree with the other conditions */;
    assert.strictEqual(Core.setsAgree([[6, 4], [0, 0]], [6, 0], [4, 0]), true); assert.strictEqual(Core.setsAgree([[6, 4], [0, 0]], [4, 0], [6, 0]), false, '6-4 on one and 4-6 on the other'); assert.strictEqual(Core.setsAgree([[6, 4], [0, 0]], [6], [4]), false);
  });

  // ================================================================== H7: the same stretch of time on both markets
  await check('H7 money flow: both tapes stop at one moment fixed before either is asked, a fill seen on two pages counts once, and a window is only reported when both tapes cover all of it (tennis included)', async () => {
    let now = 1798477200; const start = now; const tr = (ago, qty, id) => Object.assign({ created_time: new Date((start - ago) * 1000).toISOString(), taker_side: 'yes', yes_price_dollars: '0.50', no_price_dollars: '0.50', count_fp: String(qty) }, id ? { trade_id: id } : {});
    await withLibs({ now: () => now * 1000, kget: async (p, q) => { if (q.ticker === 'KC' && now === start) now += 3;            // Kansas City's tape answers three seconds later, with a big trade in between
      const through = Math.min(q.max_ts === undefined ? now : q.max_ts, now); const rows = q.ticker === 'DEN' ? [tr(-1, 40000), tr(120, 36000)] : [tr(-2, 128000), tr(110, 36000)]; return { trades: rows.filter((x) => Date.parse(x.created_time) / 1000 <= through) }; } }, async (lib) => {
      const f = await lib('ufc').flow({ a: { ticker: 'DEN' }, b: { ticker: 'KC' } }, 600, 3); assert.deepStrictEqual([f.m10.a, f.m10.b], [18000, 18000], 'even money; the late answer used to make it 82% Kansas City'); assert.strictEqual(f.end, start);
      assert.strictEqual(B.flowSignals({ lg: 'nfl', event: 'E', state: 'upcoming', an: 'A', bn: 'B', at: 'DEN', bt: 'KC', aa: 0.59, ba: 0.43, ab: 0.57, bb: 0.41, f10: [f.m10.a, f.m10.b] }, now).length, 0); });
    await withLibs({ now: () => start * 1000, kget: async (p, q) => (q.cursor ? { trades: [tr(30, 1000, 'x2'), tr(400, 1000, 'x3')] } : { trades: [tr(10, 1000, 'x1'), tr(30, 1000, 'x2')], cursor: 'more' }) }, async (lib) => {
      const t = await lib('ufc').tape('ANY', start - 600, 3, start); assert.deepStrictEqual(t.trades.map((x) => x.trade_id), ['x1', 'x2', 'x3'], 'the fill on both pages is one fill'); assert.strictEqual(t.complete, true); });
    // tennis: a first page of one trade with more behind it, and then one side failing outright
    const mEv = 'KXATPMATCH-26DEC28AB'; let mode = 'short'; const tk = (age, qty) => tr(age, qty);
    await withLibs({ now: () => start * 1000, kget: async (route, q) => { if (route !== '/markets/trades') return { markets: [], candlesticks: [] }; if (q.ticker === mEv + '-A') return { trades: [tk(10, 40000), tk(1100, 1000)] }; if (mode === 'fail') throw new Error('down'); return q.cursor ? { trades: [tk(150, 50000), tk(1100, 1000)] } : { trades: [tk(50, 2000)], cursor: 'next' }; } }, async (lib) => {
      const D = lib('detail'); const src = fs.readFileSync(path.join(root, 'lib', 'detail.js'), 'utf8'); assert.ok(/module\.exports = \{[^}]*\bflow\b/.test(src), 'flow is exported for this check');
      let f = await D.flow({ a: { ticker: mEv + '-A' }, b: { ticker: mEv + '-B' } }, start); assert.deepStrictEqual([f.m15.a, f.m15.b, f.m15.covered], [20000, 26000, true], 'the short first page alone said 95% on A'); assert.strictEqual(f.complete, true);
      mode = 'fail'; f = await D.flow({ a: { ticker: mEv + '-A' }, b: { ticker: mEv + '-B' } }, start); assert.strictEqual(f.m15.covered, false, 'one side unread is not "100% on A"'); assert.strictEqual(f.failed, 'b'); assert.strictEqual(f.m60.covered, false); });
  });

  // ================================================================== H8: what a wallet did, what it holds, and what it is worth, kept apart
  await check('H8 wallets: the direction is net shares, not net dollars; "sold out" needs zero left; a window read only in part says nothing; both legs come from the market\'s own answer; an unrelated future is not netted with a match', async () => {
    const A = require(path.join(root, 'lib', 'alerts.js')); const strong = { NBA: { grade: 'strong' } }; const f = (side, shares, price) => ({ type: 'TRADE', side, size: shares, usdc_size: shares * price, outcome_index: 0, condition_id: 'c', outcome: 'A', title: 'A v B', slug: 'nba-a-b', timestamp: 100 });
    const one = (fills) => [...A.tally(fills, strong).values()][0];
    let x = one([f('BUY', 100000, 0.8)]); assert.deepStrictEqual([x.netShares, x.added, x.cut, x.cash], [100000, 80000, 0, 80000]);
    x = one([f('BUY', 100000, 0.8), f('SELL', 100000, 0.5)]); assert.deepStrictEqual([x.netShares, x.added, x.cash], [0, 0, 30000], 'no shares added; this was "$30k added"');
    x = one([f('BUY', 100000, 0.8), f('SELL', 120000, 0.5)]); assert.deepStrictEqual([x.netShares, x.added, x.cut, x.cash], [-20000, 0, 10000, 20000], '20k fewer shares; this was "$20k added"');
    const w = { w: '0xw', name: 'W', volume: 1e6, pnl: 50000, cats: [{ k: 'NBA', grade: 'strong', net: 1, n: 60, roi: 0.02 }] }; const opt = { minStake: 50000, minAdd: 10000, minSell: 25000, maxPages: 1 };
    const pos = (idx, size, extra) => Object.assign({ condition_id: 'c', slug: 'nba-a-b', event_slug: 'nba-a-b', title: 'A v B', status: 'OPEN', avg_price: 0.5, current_price: 0.5, current_size: size, outcome: idx ? 'B' : 'A', opposite_outcome: idx ? 'A' : 'B', outcome_index: idx, first_entry_at: 1 }, extra);
    const run = (fills, held, o) => withLibs({ getJson: async (url) => { const u = new URL(url); if (/\/activity$/.test(u.pathname)) return { data: fills, pagination: (o && o.page) || { has_more: false } }; if (u.searchParams.has('condition')) return { data: held }; return { data: held.slice(0, 1), pagination: { has_more: held.length > 1, next_cursor: held.length > 1 ? 'n' : null } }; } }, (lib) => lib('alerts').check(w, 0, opt));
    let r = await run([f('BUY', 100000, 0.8)], [pos(0, 200000)]); assert.strictEqual(r.alerts.length, 1); assert.strictEqual(r.alerts[0].added, 80000); assert.strictEqual(r.alerts[0].outcome, 'A');
    r = await run([f('SELL', 100000, 0.5)], [pos(0, 20000)]); assert.strictEqual(r.alerts[0].kind, 'trim', '20,000 shares are still held: not an exit'); assert.strictEqual(r.alerts[0].heldShares, 20000);
    r = await run([f('SELL', 100000, 0.5)], []); assert.strictEqual(r.alerts[0].kind, 'exit');
    for (const page of [{ has_more: true, next_cursor: 'more' }, { has_more: true, next_cursor: null }]) { r = await run([f('BUY', 100000, 0.8)], [pos(0, 200000)], { page }); assert.deepStrictEqual([r.alerts.length, r.partial, r.withheld], [0, true, 1], 'a window not read to its start: ' + JSON.stringify(page)); }
    r = await run([f('BUY', 100000, 0.8)], [pos(0, 120000), pos(1, 300000)]); assert.strictEqual(r.alerts.length, 1); assert.strictEqual(r.alerts[0].outcome, 'B', 'it holds 300k of B against 120k of A: its position is B'); assert.strictEqual(r.alerts[0].quiet, true, 'and buying A was the lighter side, not an add to promote');
    // A title future is the same bet as a match only when the pair is there, the two prices add to one AND the title is
    // dated for the year of the match (the match's own address ends in its date). The dated match here is a 2028 final.
    // (The match is one that settles a title by itself: an NFL final. It used to be written as a dated NBA game, which
    // is one game of a best-of-seven and settles no title; that case is checked on its own in followup2-checks.js.)
    const FIN = 'nfl-den-okc-2028-02-06'; const match = pos(0, 120000, { slug: FIN, event_slug: FIN, outcome: 'Denver', opposite_outcome: 'Oklahoma City' }); const fut = (team, out, size, price) => ({ condition_id: 'F' + team, slug: 'f', event_slug: 'title', status: 'OPEN', title: 'Will ' + team + ' win the 2028 title?', outcome: out, current_size: size, current_price: price, avg_price: 0.5 });
    let sb = A.seriesBook([match, fut('Denver', 'No', 300000, 0.5)], FIN); assert.strictEqual(sb.lead, 'Denver'); assert.strictEqual(sb.pay['Oklahoma City'], 0, 'a future at a similar price reversed the head-to-head');
    sb = A.seriesBook([match, fut('Denver', 'No', 300000, 0.5), fut('Oklahoma City', 'Yes', 10, 0.52)], FIN); assert.strictEqual(sb.lead, 'Oklahoma City', 'when both teams\' title prices add to one and the title is for this match\'s year, this match decides the title and it is the same bet');
  });

  await check('H8 the logger: the wallet feed\'s first answer is the baseline even when the logger\'s first minute did not ask for it, and the 41st open Polymarket market gets its sample', async () => {
    if (!sqlite) return; let S = await logger('h8first', { start: Date.parse('2026-12-28T18:04:00Z') }); try {
      S.app['/api/alerts'] = { alerts: [{ id: 'tokenA|0x1|home', last: S.now() - 90, whale: 'Demo', stake: 60000, added: 60000, paid: 0.46, cur: 0.47, title: 'Demo event', cat: 'NFL', cond: '0x1', outcome: 'Home' }] };
      const cold = await S.run(); assert.strictEqual(cold.asked.whales, false, 'the first minute did not ask the wallets'); await S.post('/subscribe', { endpoint: PHONE });
      const n = await S.run(); assert.strictEqual(n.asked.whales, true); assert.strictEqual(S.pushes.length, 0, 'what was already there was announced as new'); assert.strictEqual(n.signals.opened, 0); assert.strictEqual(S.one('SELECT COUNT(*) n FROM sent').n, 1, 'it is recorded, so it is not announced later either');
    } finally { S.done(); }
    S = await logger('h8pm'); try {
      await S.run(); const ids = Array.from({ length: 41 }, (_, i) => '0x' + String(i + 1).padStart(64, '0')); const ins = S.db.prepare("INSERT INTO signals (id, t, lg, setup, status, entry, deadline, event, side, ctx) VALUES (?, ?, 'nfl', 'whale_add', 'open', 0.5, ?, ?, 'Home', ?)");
      for (const id of ids) ins.run(id, S.now() - 300, S.now() + 3300, 'a|' + id, JSON.stringify({ cond: id, outcome: 'Home' }));
      const asked = []; S.hooks.onGamma = (u) => { const q = new URL(u).searchParams; const closed = q.get('closed') === 'true'; const want = q.getAll('condition_ids'); asked.push((closed ? 'closed:' : 'open:') + want.length); return { ok: true, status: 200, json: async () => (closed ? [] : want.map((id) => ({ conditionId: id, closed: false, outcomes: '["Home","Away"]', outcomePrices: '["0.58","0.42"]' }))) }; };
      await S.run(); assert.strictEqual(S.one('SELECT COUNT(*) n FROM signals WHERE m5 IS NOT NULL').n, 41, 'the 41st was only ever asked about as closed: ' + asked.join(' ')); assert.deepStrictEqual(asked.slice(0, 2), ['open:40', 'open:1']);
    } finally { S.done(); }
  });

  // ================================================================== H9: no result that is not one, and no early UFC entry
  await check('H9 the record: a target reached at a loss is not a win, an even-money game has no underdog, a card is not scored until its favourites have all settled, and a paper trade carries its terms', async () => {
    const g = { lg: 'nba', state: 'live', event: 'T', aa: 0.42, ab: 0.41, ba: 0.59, bb: 0.58, sa: 21, sb: 22, period: 1, clock: 220, at: 'A', bt: 'B', a: 'A', b: 'B', aq: 200, bq: 200 }; const prev = { t: 940, a_score: 19, b_score: 22, a_bid: 0.38, a_ask: 0.39, b_bid: 0.61, b_ask: 0.62, period: 1, clock: 240 };
    const plan = B.gameSignals(g, prev, 0.5, 1000).find((x) => x.setup === 'score_follow'); const sale = B.manage(plan, { bid: plan.target, ask: plan.target + 0.01, at: 1060, size: 100 }, 1060);
    assert.deepStrictEqual([plan.entry, plan.target, sale.status, sale.net], [0.42, 0.44, 'target', -0.1], 'in at 42¢, out at the 44¢ target, 0.1¢ down after both fees');
    const sum = B.summarize([Object.assign({}, plan, sale)]).find((x) => x.setup === 'score_follow'); assert.deepStrictEqual([sum.won, sum.lost, sum.out.target, sum.out.targetLost], [0, 1, 1, 1], 'it was counted as won'); assert.strictEqual(sum.research, true);
    assert.ok(/not the number of targets reached/.test(B.REPORT.won) && /not that the rules are profitable/.test(B.REPORT.evidence));
    assert.strictEqual(B.netCents({ entry: 0.42, ctx: { fm: 2 } }, 'target', 0.44), Math.round((2 - 2 * 7 * 0.42 * 0.58 - 2 * 1.75 * 0.44 * 0.56) * 10) / 10, 'a series that charges double is costed at double'); assert.strictEqual(B.netCents({ entry: 0.42, ctx: '{"fm":2}' }, 'settled', 1), Math.round((58 - 14 * 0.42 * 0.58) * 10) / 10);
    const ng = { lg: 'nfl', event: 'N', state: 'live', sa: 7, sb: 10, period: 2, clock: 800, at: 'A', bt: 'B', ab: 0.35, aa: 0.36, bb: 0.63, ba: 0.65, aq: 30, bq: 30 };
    assert.strictEqual(B.gameSignals(ng, { t: 40, b_ask: 0.59 }, 0.5, 100).filter((x) => x.setup === 'nfl_dog_lead').length, 0, 'at 50-50 the second team listed was called the underdog'); assert.strictEqual(B.gameSignals(ng, { t: 40, b_ask: 0.59 }, 0.52, 100).filter((x) => x.setup === 'nfl_dog_lead').length, 1);
    const card = [0.65, 0.75, 0.92].map((p, i) => ({ setup: 'ufc_fav', status: i === 2 ? 'open' : 'settled', entry: p, exit: i === 2 ? null : 1, ctx: { card: 'C' } }));
    assert.strictEqual(B.favStats(card).roll.cards, 0, '+96.8% was reported with the 92¢ favourite still to fight'); card[2].status = 'settled'; card[2].exit = 0; assert.deepStrictEqual([B.favStats(card).roll.cards, B.favStats(card).roll.hit], [1, 0], 'and it became -100% when he lost');
    if (!sqlite) return; const S = await logger('h9terms', { env: { EVERY: '1' } }); try {
      await S.run(); const start = S.now() - 120; board(S, nbaRow(S, { start, pa: 0.8, pt: start - 60, aq: 37, fm: 2 })); await S.run();
      const c = JSON.parse(S.one("SELECT ctx FROM signals WHERE setup = 'nba_recovery'").ctx); assert.strictEqual(c.terms.v, Core.MODEL_VERSION); assert.strictEqual(c.terms.fees, Core.FEES.asOf); assert.strictEqual(c.terms.offered, 37); assert.strictEqual(c.terms.lag, 0); assert.strictEqual(c.fm, 2); assert.ok(/sized bid out/.test(c.terms.fill));
    } finally { S.done(); }
  });

  await check('H9 UFC: the next favourite is bought only after a bout BEFORE it has really ended. A later bout dropping off the list, or one that leaves before its start time, opens nothing', async () => {
    if (!sqlite) return; const card = '26DEC28'; const bout = (S, n, o) => Object.assign({ lg: 'ufc', card, event: 'KXUFCFIGHT-' + card + 'F' + n, state: 'upcoming', start: S.now() + 10800 + n * 1800, a: 'A' + n, b: 'B' + n, an: 'A' + n, bn: 'B' + n, at: 'AL' + n, bt: 'BE' + n, ab: 0.66, aa: 0.68, bb: 0.32, ba: 0.34, aq: 100, bq: 100, az: 100, bz: 100 }, o);
    const show = async (S, games) => { S.app['/api/sports'] = { t: S.now(), games, inj: [], teams: [], feeds: {} }; const n = await S.run(); assert.ok(!n.brainError, n.brainError); return S.all("SELECT name, ctx FROM signals WHERE setup = 'ufc_fav'"); };
    let S = await logger('h9ufc1', { env: { EVERY: '1' } }); try { await show(S, [bout(S, 1), bout(S, 2), bout(S, 3)]); assert.strictEqual((await show(S, [bout(S, 1), bout(S, 2)])).length, 0, 'the third bout left the list and the first favourite was bought, hours early');
      assert.strictEqual((await show(S, [bout(S, 2)])).length, 0, 'the first bout left before its start time: not fought, so nothing follows from it'); } finally { S.done(); }
    S = await logger('h9ufc2', { env: { EVERY: '1' } }); try { await show(S, [bout(S, 1, { state: 'live', start: S.now() - 600 }), bout(S, 2)]); const got = await show(S, [bout(S, 1, { state: 'closing', start: S.now() - 660 }), bout(S, 2)]);
      assert.strictEqual(got.length, 1); assert.strictEqual(got[0].name, 'A2'); const c = JSON.parse(got[0].ctx); assert.strictEqual(c.after, 'KXUFCFIGHT-' + card + 'F1'); assert.strictEqual(c.how, 'decided', 'and the trade says which bout ended and how that was known'); } finally { S.done(); }
  });

  await check('H9 research alerts: a paper-trade setup reaches only a phone that asked for research alerts, is labelled as a paper test, and never holds back a phone\'s own price alert', async () => {
    if (!sqlite) return; const A1 = PHONE + 'plain'; const A2 = PHONE + 'research';
    for (const all of [false, true]) { const S = await logger('h9opt' + all, { env: Object.assign({ EVERY: '1' }, all ? { RESEARCH_ALERTS: 'all' } : {}) }); try {
      await S.run(); assert.strictEqual((await S.post('/subscribe', { endpoint: A1 })).body.research, false); assert.strictEqual((await S.post('/subscribe', { endpoint: A2, research: true })).body.research, true); assert.strictEqual((await S.post('/subscribe', { endpoint: A2 })).body.research, true, 'signing up again does not undo the choice');
      assert.strictEqual((await S.post('/rules/list', { endpoint: A2 })).body.research, true, 'the page reads the choice with the alert list'); assert.strictEqual((await S.post('/prefs', { endpoint: A1, research: true })).body.research, true); assert.strictEqual((await S.post('/prefs', { endpoint: A1, research: false })).body.research, false);
      assert.strictEqual((await S.post('/prefs', { endpoint: PHONE + 'unknown', research: true })).status, 403, 'changing a choice never signs a phone up'); assert.strictEqual(S.one('SELECT COUNT(*) n FROM subs').n, 2);
      const start = S.now() - 120; board(S, nbaRow(S, { start, pa: 0.8, pt: start - 60 })); await S.run();
      assert.strictEqual(S.one("SELECT COUNT(*) n FROM signals WHERE setup = 'nba_recovery'").n, 1, 'the paper trade is opened either way');
      const got = async (ep) => (await S.post('/latest', { endpoint: ep, v: 2 })).body.notes.filter((n) => n.kind === 'signal');
      assert.strictEqual((await got(A2)).length, 1); assert.ok(/^Paper test: /.test((await got(A2))[0].title) && /Research, not a recommendation/.test((await got(A2))[0].body));
      assert.strictEqual((await got(A1)).length, all ? 1 : 0, all ? 'RESEARCH_ALERTS=all sends them to every phone' : 'a phone that did not ask gets none'); assert.strictEqual(S.pushes.filter((u) => u === A1).length, all ? 1 : 0, 'and is not woken for one'); assert.strictEqual(S.pushes.filter((u) => u === A2).length, 1);
      await S.post('/rules', rule({ endpoint: A1, rev: 100 })); S.kalshi[TK(1)] = S.q(0.81, 0.83); await S.run(); assert.strictEqual((await S.post('/latest', { endpoint: A1, v: 2 })).body.notes.filter((n) => n.mine).length, 1, 'its own price alert is untouched');
    } finally { S.done(); } }
    assert.ok(/Research alerts: /.test(read('assets/app.js')) && /Off unless you turn them on/.test(read('assets/app.js')), 'the page has the switch and says what it is');
  });

  // ================================================================== M2, M3, M4: limits, releases and evidence
  await check('M2 limits: a request that will never succeed is not retried, a retry does not start outside its time budget, the cache cannot grow without end, and a busy minute neither loses a paper trade past the 90th nor announces one twice', async () => {
    // getJson itself, loaded fresh (the other checks replace it)
    for (const k of Object.keys(require.cache)) if (k.endsWith(path.join('lib', 'kalshi.js'))) delete require.cache[k];
    const K = require(path.join(root, 'lib', 'kalshi.js')); const real = global.fetch; let calls = 0;
    try {
      global.fetch = async () => { calls++; return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) }; }; await assert.rejects(() => K.getJson('https://x.test/a'), /404/); assert.strictEqual(calls, 1, 'a 404 was tried five times');
      calls = 0; global.fetch = async () => { calls++; return { ok: false, status: 503, headers: { get: (h) => (h === 'retry-after' ? '30' : null) }, json: async () => ({}) }; }; const t0 = Date.now(); await assert.rejects(() => K.getJson('https://x.test/b', { budget: 2000 }), /503/); assert.strictEqual(calls, 1, 'asked to wait 30 seconds with 2 to spare: it stops'); assert.ok(Date.now() - t0 < 1500);
      calls = 0; global.fetch = async () => { calls++; if (calls < 3) return { ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) }; return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: 1 }) }; }; assert.deepStrictEqual(await K.getJson('https://x.test/c'), { ok: 1 }, 'a passing fault is still retried'); assert.strictEqual(calls, 3);
    } finally { global.fetch = real; }
    for (let i = 0; i < K.CACHE_MAX + 200; i++) await K.cached('k' + i, 60000, () => i); assert.ok(K.cacheStats().keys <= K.CACHE_MAX, 'keys kept: ' + K.cacheStats().keys); assert.strictEqual(await K.cached('k' + (K.CACHE_MAX + 199), 60000, () => 'new'), K.CACHE_MAX + 199, 'a live entry is still served');
    for (const k of Object.keys(require.cache)) if (k.indexOf(path.join(root, 'lib') + path.sep) === 0) delete require.cache[k];
    if (!sqlite) return; const S = await logger('m2many', { env: { EVERY: '1' } }); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE, research: true });
      const games = Array.from({ length: 40 }, (_, i) => { const ev = 'KXNBAGAME-26DEC28G' + String(i).padStart(2, '0'); const start = S.now() - 120; return nbaRow(S, { event: ev, at: ev + '-A', bt: ev + '-B', start, pa: 0.8, pt: start - 60 }); });
      S.app['/api/sports'] = { t: S.now(), games, teams: [], inj: [], feeds: {} }; const a = await S.run(); assert.strictEqual(a.signals.opened, 40);
      S.app['/api/sports'] = { t: S.now(), games, teams: [], inj: [], feeds: {} }; const b = await S.run(); assert.strictEqual(b.signals.opened, 0, 'the same 40 a minute later open nothing'); assert.strictEqual(S.one("SELECT COUNT(*) n FROM signals WHERE setup = 'nba_recovery'").n, 40);
      const st = await S.get('/status'); assert.strictEqual(st.limits.d1BoundValues, 100); assert.ok(st.sources.games.lastOk > 0 && st.sources.games.age >= 0, 'when the games list last answered'); assert.ok('avgSecondsToShown' in st.own24h);
      const src = read('worker/src/index.js'); for (const m of src.matchAll(/slice\(k, k \+ (\d+)\)/g)) assert.ok(Number(m[1]) <= 90, 'an IN list of ' + m[1] + ' would pass D1\'s 100 bound values'); assert.ok(/const RULE_IN = 80;/.test(src));
    } finally { S.done(); }
  });

  await check('M3 releases: migrations carry a version and are applied once, a logger started on the original schema is brought forward with its data, the deploy needs the database it is configured for, and an origin list (when set) is enforced', async () => {
    const D = require(path.join(root, 'scripts', 'd1-id.js')); assert.strictEqual(D.pick([{ name: 'court-edge', uuid: 'abc' }, { name: 'other', uuid: 'x' }], 'court-edge'), 'abc');
    assert.throws(() => D.pick([{ name: 'something-else', uuid: 'zzz' }], 'court-edge'), /No D1 database named court-edge/, 'the only database in the account was used whatever it was called'); assert.throws(() => D.pick([], 'court-edge')); assert.throws(() => D.pick([{ name: 'court-edge', uuid: '1' }, { name: 'court-edge', uuid: '2' }], 'court-edge'));
    const dep = read('.github/workflows/deploy-logger.yml'); const ci = read('.github/workflows/checks.yml');
    assert.ok(/needs: test/.test(dep) && /node \.\.\/scripts\/d1-id\.js \/tmp\/d1\.json "\$D1_DATABASE"/.test(dep) && !/l\.length===1/.test(dep) && /permissions:\n  contents: read/.test(dep), 'the deploy tests first, finds the database by name and has read-only repository access');
    assert.ok(/pull_request:/.test(ci) && /node-version: 24/.test(ci) && /permissions:\n  contents: read/.test(ci) && !/secrets\./.test(ci) && !/wrangler/.test(ci), 'the pull-request check has no secrets and deploys nothing');
    const testJob = dep.slice(dep.indexOf('  test:'), dep.indexOf('  deploy:')); assert.ok(!/secrets\./.test(testJob), 'the test job in the deploy workflow has no secrets either');
    if (!sqlite) return; let S = await logger('m3mig'); try {
      await S.run(); const n = Number(S.one("SELECT v FROM kv WHERE k = 'schema'").v); assert.ok(n >= 26, 'schema version ' + n); assert.ok(S.all('PRAGMA table_info(gsnaps)').some((c) => c.name === 'start') && S.all('PRAGMA table_info(subs)').some((c) => c.name === 'research') && S.all('PRAGMA table_info(inj)').some((c) => c.name === 'gone'));
      assert.strictEqual(S.mod.originOk(new Request('https://l.test/x', { method: 'POST', headers: { Origin: 'https://evil.example' } }), {}), true, 'no list set: as before');
      const env = { ORIGINS: 'https://court-edge-eight.vercel.app, https://example.test/' }; const from = (o) => S.mod.originOk(new Request('https://l.test/x', { method: 'POST', headers: o ? { Origin: o } : {} }), env);
      assert.deepStrictEqual([from('https://court-edge-eight.vercel.app'), from('https://example.test'), from('https://evil.example'), from(null)], [true, true, false, true]);
      S.env.ORIGINS = 'https://court-edge-eight.vercel.app'; assert.strictEqual((await S.post('/subscribe', { endpoint: PHONE }, { Origin: 'https://evil.example' })).status, 403); assert.strictEqual((await S.post('/subscribe', { endpoint: PHONE }, { Origin: 'https://court-edge-eight.vercel.app' })).status, 200);
      const say = console.log; console.log = () => {}; let bad; let body; // (the logger writes the real error to its own log; kept out of this output)
      try { S.hooks.failRun = (sql) => /SELECT COUNT\(\*\) n FROM subs/.test(sql); bad = await S.worker.fetch(new Request('https://logger.test/status'), S.env); body = await bad.json(); } finally { S.hooks.failRun = null; console.log = say; }
      assert.strictEqual(bad.status, 500); assert.ok(!/D1_ERROR/.test(body.error) && /Something went wrong/.test(body.error), 'a database error is not passed on word for word: ' + body.error);
    } finally { S.done(); }
    // the original release's tables, with a phone and an alert in them
    const db = new sqlite.DatabaseSync(':memory:'); db.exec("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT); CREATE TABLE subs (endpoint TEXT PRIMARY KEY, created INTEGER, fails INTEGER DEFAULT 0); CREATE TABLE rules (id TEXT PRIMARY KEY, endpoint TEXT, ticker TEXT, title TEXT, op TEXT, price REAL, url TEXT, created INTEGER, fired INTEGER); CREATE TABLE gsnaps (t INTEGER, lg TEXT, event TEXT, state TEXT, a_bid REAL, a_ask REAL, b_bid REAL, b_ask REAL, a_score INTEGER, b_score INTEGER, period INTEGER, clock REAL, book_a REAL); CREATE TABLE inj (id TEXT PRIMARY KEY, lg TEXT, team TEXT, name TEXT, tag TEXT, t INTEGER); CREATE TABLE sent (id TEXT PRIMARY KEY, last INTEGER, t INTEGER);");
    db.prepare('INSERT INTO subs (endpoint, created) VALUES (?, 1)').run(PHONE); db.prepare("INSERT INTO gsnaps (t, lg, event, state, book_a) VALUES (1, 'nba', 'E', 'upcoming', 0.6)").run();
    const st = (sql, args) => ({ bind: (...a) => st(sql, a), sql, first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => db.prepare(sql).run(...args), go: () => db.prepare(sql).run(...args) });
    const env = { APP_URL: 'https://app.test', DB: { prepare: (sql) => st(sql, []), batch: async (list) => list.map((x) => x.go()) } }; const mod = await import(path.join(root, 'worker/src/index.js') + '?audit-legacy');
    const realFetch = global.fetch; global.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
    try { const r = await mod.default.fetch(new Request('https://logger.test/status'), env); assert.strictEqual(r.status, 200); assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM subs').get().n, 1, 'the phone is still signed up'); assert.strictEqual(db.prepare('SELECT book_a FROM gsnaps').get().book_a, 0.6, 'and the history is still there');
      assert.ok(db.prepare('PRAGMA table_info(rules)').all().some((c) => c.name === 'rev') && Number(db.prepare("SELECT v FROM kv WHERE k = 'schema'").get().v) >= 26); } finally { global.fetch = realFetch; }
  });

  await check('M4 evidence: the offline evaluation is the same every run, scores the model against the market on later events only, keeps probability and return apart, and says plainly when there is no data', async () => {
    const E = require(path.join(root, 'scripts', 'evaluate.js')); const { spawnSync } = require('child_process');
    const a = E.evaluate(E.example()); const b = E.evaluate(E.example()); assert.deepStrictEqual(a, b, 'the same input gave two different answers');
    assert.strictEqual(a.trainRecords + a.testRecords + a.straddlingRecords, a.records); assert.ok(a.testFrom > 0 && a.testEvents === 72); assert.ok(a.probability.model.brier > 0 && a.probability.market.brier > 0 && Array.isArray(a.probability.interval95)); assert.ok(a.buyAtAskHoldToResult.bets > 0 && /ceiling/.test(a.buyAtAskHoldToResult.note));
    assert.ok(a.warnings.some((w) => /Only 72 held-out events/.test(w)), 'a small sample is said to be small');
    const sp = E.split([{ t: 1, event: 'A' }, { t: 9, event: 'A' }, { t: 2, event: 'B' }, { t: 3, event: 'C' }, { t: 4, event: 'D' }], 0.5); assert.deepStrictEqual(sp.train.map((r) => r.event), ['B'], 'every record of an event is on one side of the split'); assert.deepStrictEqual(sp.test.map((r) => r.event), ['C', 'D']);
    assert.deepStrictEqual(sp.straddle.map((r) => r.event), ['A', 'A'], 'an event that runs across the cut-off (first record before it, last after) is in neither half'); assert.ok(sp.train.every((r) => r.t < sp.cutAt) && sp.test.every((r) => r.t >= sp.cutAt));
    const rows = E.normalise([{ t: 1, event: 'E', model: 0.6, entry: 0.5, status: 'settled', exit: 1 }, { t: 2, event: 'E', model: 0.6, entry: 0.5, status: 'open' }, { t: 3, event: 'F', model: 0.6, entry: 0.5, status: 'settled', exit: 1, flag: 'pregame' }, { junk: 1 }]);
    assert.deepStrictEqual([rows.rows.length, rows.skipped, rows.rows[0].outcome, rows.rows[1].outcome, rows.rows[2].eligible], [3, 1, 1, null, false], 'rows from the logger are read, open ones have no outcome, flagged ones are not counted as bets');
    const none = spawnSync(process.execPath, [path.join(root, 'scripts', 'evaluate.js')], { encoding: 'utf8' }); assert.strictEqual(none.status, 0); assert.ok(/^Empirical results unavailable: no dataset was given\./.test(none.stdout), none.stdout.slice(0, 80));
    const ex = spawnSync(process.execPath, [path.join(root, 'scripts', 'evaluate.js'), '--example'], { encoding: 'utf8' }); assert.ok(/^SYNTHETIC EXAMPLE\./.test(ex.stdout));
    assert.ok(/Paper trades on synthetic fills, small samples, no held-out test/.test(B.REPORT.evidence));
  });

  console.log(results.join('\n')); console.log(process.exitCode ? '\nSome audit checks failed.' : '\nAll audit checks passed.');
})();
