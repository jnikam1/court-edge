// Regressions for the follow-up review of 324f131 (items H1 to H9 and M1 to M4), on top of scripts/checks.js,
// scripts/review-checks.js and scripts/audit-checks.js. Offline: the network, the clock, the database, the browser page
// and the phone are all faked in scripts/harness.js, and every number here is made up. Run with `npm test`.
// Each check says which item it pins down and what used to happen.
'use strict';
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const { root, sqlite, logger, withLibs, page } = require('./harness.js');
const Core = require(path.join(root, 'assets', 'core.js'));
const results = [];
const check = async (name, fn) => { try { await fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /followup-checks/.test(l))); } };
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// ---- one made-up NFL game, as the app's own endpoints describe it
const EV = 'KXNFLGAME-26DEC28DENKC'; const DEN = EV + '-DEN'; const KC = EV + '-KC'; const PHONE = 'https://web.push.apple.com/QFollow';
function nfl(P, o) {
  const x = Object.assign({ denBid: 0.26, denAsk: 0.27, kcBid: 0.73, kcAsk: 0.74, age: 0, bidSize: 500 }, o || {});
  const den = Object.assign({ code: 'DEN', name: 'Denver', ticker: DEN, bid: x.denBid, ask: x.denAsk, bidSize: x.bidSize, score: 17 }, x.askSize === undefined ? {} : { askSize: x.askSize });
  const kc = { code: 'KC', name: 'Kansas City', ticker: KC, bid: x.kcBid, ask: x.kcAsk, bidSize: 500, score: 24 };
  const d = { kind: 'game', league: 'nfl', label: 'NFL', event: EV, a: den, b: kc, state: 'live', text: 'Q4 · 5:28', hasScores: true, model: { live: { a: 0.24 } }, asOf: new Date(P.now - x.age).toISOString(), volume: 220000, favA: false, pre: 0.46, midA: (den.bid + den.ask) / 2,
    inj: { a: [], b: [] }, chart: [[1798495200, 0.45], [1798495260, 0.4]], move: { m5: -0.1, m15: -0.2, m60: -0.3 }, read: { level: 'pass', title: 'Watch the game clock' }, makerFee: !!x.makerFee };
  if (x.pm) d.pm = typeof x.pm === 'function' ? x.pm(P) : x.pm;
  if (x.asOf !== undefined) { if (x.asOf === null) delete d.asOf; else d.asOf = x.asOf; }
  return d;
}
// The page, showing that game. `set(o)` changes what the server will answer next; P.failLists makes the lists fail.
async function gamePage(o, popts) {
  let now = Object.assign({}, o || {});
  const api = (url, P) => { const q = url.searchParams;
    if (url.pathname === '/api/sports') { if (q.has('event')) { if (P.failDetail) return new Error('the page did not load'); return nfl(P, now); } if (P.failLists) return new Error('the list did not load'); const d = nfl(P, now); return Object.assign({ games: q.get('league') === 'nfl' ? [d] : [] }, now.listAsOf === undefined ? { asOf: d.asOf } : now.listAsOf === null ? {} : { asOf: now.listAsOf }); }
    return { matches: [], alerts: [], off: true, asOf: new Date(P.now).toISOString() }; };
  const P = page(Object.assign({ hash: '#m=' + EV, api }, popts || {})); P.set = (n) => { now = Object.assign({}, now, n); };
  await P.drain(); return P;
}
const pickDenver = (P) => P.els.calcSide.children.find((e) => /Denver/.test(e.textContent)).click();
const HOLD = { id: 45, t: 1798000000, venue: 'kalshi', event: EV, ticker: DEN, title: 'Denver v Kansas City', side: 'a', name: 'Denver', qty: 100, price: 0.5, fee: 1.75, cost: 51.75, target: 0.8, stop: null, status: 'open', exit: null };
const PMHOLD = Object.assign({}, HOLD, { venue: 'polymarket', cond: 'cond-old', fee: 0, cost: 50, price: 0.37, qty: 135 });
const RULE = { id: 'r1', event: EV, ticker: DEN, side: 'a', name: 'Denver', title: 'Denver v Kansas City', op: 'bid>=', price: 0.8, created: 1798000000, fired: null, remote: false, rev: 1798000000000 };
const pmOf = (cond, bid, ageMs) => (P) => ({ slug: 'nfl-den-kc-2026-12-28', cond, price: [bid + 0.005, 0.995 - bid], bid: [bid, 0.99 - bid], at: P.now - (ageMs || 0) });
const seed = (journal, rules) => ({ mem: { 'ce-journal': JSON.stringify(journal || []), 'ce-rules': JSON.stringify(rules || []) } });
const dollars = (text) => (text.match(/\$\d+\.\d\d/g) || []).map((x) => Number(x.slice(1)));

// ---- the logger's side
const TK = (i) => 'KXNBAGAME-26DEC28T' + i + '-AAA';
const whale = (S, o) => Object.assign({ id: 'tokenA|0x1|home', w: '0xw1', last: S.now() - 90, whale: 'Demo', stake: 60000, added: 60000, paid: 0.46, cur: 0.47, title: 'Demo event', cat: 'NFL', cond: '0x1', outcome: 'Home' }, o);
const scanOf = (S, alerts, o) => Object.assign({ asOf: new Date(S.clock).toISOString(), wallets: 1, failed: 0, partial: 0, alerts }, o);

(async () => {
  const B = await import(path.join(root, 'worker/src/brain.js'));

  // ================================================================== H1: a holding is priced by its own contract, at a price that is current
  await check('H1 Positions: a Polymarket holding is priced only by the Polymarket market it was bought on. When the matchup comes to list another one at 86¢, there is no sell price, no one-tap sale, and nothing is written (135 at 37¢ was shown +$66.15 and sold at 86¢)', async () => {
    const P = await gamePage({ pm: pmOf('cond-new', 0.86) }, seed([PMHOLD]));
    await P.go('#positions'); const text = P.els.pOpen.textContent;
    assert.ok(!P.button(P.els.pOpen, /Mark sold at/), 'a one-tap sale was offered from another market: ' + text); assert.ok(/different market from the one you hold/.test(text), text); assert.ok(!/\+\$66\.15/.test(text));
    assert.strictEqual(P.read('journal')[0].status, 'open');
    await P.go('#m=' + EV); assert.ok(/not the one you bought/.test(P.els.calcOut.textContent), 'the matchup page says the same: ' + P.els.calcOut.textContent);
    P.set({ pm: pmOf('cond-old', 0.4) }); P.now += 5000; await P.go('#positions'); assert.ok(P.button(P.els.pOpen, 'Mark sold at 40¢'), 'its own market, back again, prices it');
  });

  await check('H1 Positions: a Polymarket quote never goes backwards. A minute-old 86¢ does not replace a three-second-old 26¢ for the same market, and a sale where the depth is not known takes a second tap', async () => {
    const P = await gamePage({ pm: pmOf('cond-old', 0.26, 3000) }, seed([PMHOLD]));
    await P.go('#positions'); assert.ok(P.button(P.els.pOpen, 'Mark sold at 26¢'));
    P.set({ pm: pmOf('cond-old', 0.86, 60000) }); await P.go('#alerts'); await P.go('#positions');
    assert.ok(!P.button(P.els.pOpen, 'Mark sold at 86¢'), 'the older answer took the place of the newer one'); assert.ok(P.button(P.els.pOpen, 'Mark sold at 26¢'));
    // Polymarket does not say how many the bid covers: the first tap asks, the second (within six seconds) records
    P.tap(P.els.pOpen, 'Mark sold at 26¢'); assert.strictEqual(P.read('journal')[0].status, 'open', 'one tap recorded a sale of all 135 at a bid of unknown size');
    P.tap(P.els.pOpen, 'Tap again if all 135 sold at 26¢'); const x = P.read('journal')[0]; assert.strictEqual(x.status, 'sold'); assert.strictEqual(x.exit, 0.26);
  });

  await check('H1 Positions: every close starts from the journal as the device has it at the tap. A sale at 72¢ made in another tab is not overwritten by "Lost" from this tab\'s older copy, and Delete does not bring back a position another tab removed', async () => {
    let P = await gamePage({}, seed([HOLD])); await P.go('#positions');
    P.mem['ce-journal'] = JSON.stringify([Object.assign({}, HOLD, { status: 'sold', exit: 0.72 })]); // the other tab's write, with no storage event delivered here
    P.tap(P.els.pOpen, 'Lost'); let x = P.read('journal')[0]; assert.strictEqual(x.status, 'sold'); assert.strictEqual(x.exit, 0.72); assert.ok(/Already closed/.test(P.els.toast.textContent));
    P = await gamePage({}, seed([HOLD, Object.assign({}, HOLD, { id: 46 })])); await P.go('#positions');
    P.mem['ce-journal'] = JSON.stringify([HOLD]);                                      // the other tab deleted position 46
    const del = P.els.pOpen.all.filter((e) => e.tagName === 'BUTTON' && e.textContent === 'Delete')[0]; del.click(); del.click(); // position 45, two taps
    assert.deepStrictEqual(P.read('journal').map((j) => j.id), [], 'this tab\'s old copy wrote position 46 back');
  });

  // ================================================================== H2: what is displayed is what is saved, and an offer is whole contracts at a known time
  await check('H2 trade sheet: the total on the sheet is the total that is saved, after every keystroke. With 2 offered at 27¢, typing 23¢ makes it 206 contracts and the line reads $49.94 in all, not "2 at 27¢ is $0.57"', async () => {
    const P = await gamePage({ askSize: 2 }); pickDenver(P); P.els.actTrade.click();
    assert.ok(/2 at 27¢ is \$0\.54 plus a \$0\.03 fee: \$0\.57 in all/.test(P.els.sheetIn.textContent), P.els.sheetIn.textContent);
    P.type(P.inputs(P.els.sheetIn)[0], 23); const shown = P.els.sheetIn.textContent; assert.ok(/206 at 23¢ is \$47\.38 plus a \$2\.56 fee: \$49\.94 in all/.test(shown), shown); assert.ok(!/\$0\.57/.test(shown), 'the old total was still on the sheet');
    P.tap(P.els.sheetIn, 'Save position'); const x = P.read('journal')[0]; assert.deepStrictEqual([x.qty, x.price, x.fee, Math.round(x.cost * 100) / 100], [206, 0.23, 2.56, 49.94]); assert.ok(dollars(shown).indexOf(Math.round(x.cost * 100) / 100) >= 0);
    // and with the quantity typed too
    const Q = await gamePage({}); pickDenver(Q); Q.els.actTrade.click(); Q.type(Q.inputs(Q.els.sheetIn)[1], 10); assert.ok(/10 at 27¢ is \$2\.70 plus a \$0\.14 fee: \$2\.84 in all/.test(Q.els.sheetIn.textContent), Q.els.sheetIn.textContent);
    Q.type(Q.inputs(Q.els.sheetIn)[1], ''); assert.ok(/Enter a price and a number of contracts/.test(Q.els.sheetIn.textContent));
  });

  await check('H2 budget: $0 is a budget and stays one. After a reload it is still $0, no size is suggested, and Save records nothing (it came back as $50 and saved 176 contracts)', async () => {
    const mem = seed([]).mem; let P = await gamePage({}, { mem }); P.type(P.inputs(P.els.dCalc)[0], 0); assert.strictEqual(mem['ce-stake'], '0');
    P = await gamePage({}, { mem }); assert.strictEqual(P.inputs(P.els.dCalc)[0].value, '0', 'the budget box after a reload');
    pickDenver(P); P.els.actTrade.click(); assert.ok(/budget in the calculator is \$0/.test(P.els.sheetIn.textContent), P.els.sheetIn.textContent);
    P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal').length, 0);
    const fresh = await gamePage({}); assert.strictEqual(fresh.inputs(fresh.els.dCalc)[0].value, '50', 'with nothing stored the budget starts at $50');
  });

  await check('H2 offers: contracts are whole and times are known. Half a contract offered is nothing offered; a page with no time, or an unreadable one, fills in no price and saves nothing; a list with an unreadable time fires no alert', async () => {
    assert.deepStrictEqual([Core.entry({ bid: 0.26, ask: 0.27, askSize: 0.5 }).ok, Core.entry({ bid: 0.26, ask: 0.27, askSize: 0.5 }).why, Core.entry({ bid: 0.26, ask: 0.27, askSize: 2.9 }).size], [false, 'empty', 2]);
    assert.strictEqual(Core.sellable({ bid: 0.5, ask: 0.51, size: 0.4 }).why, 'empty'); assert.deepStrictEqual([Core.stampMs(null), Core.stampMs('invalid'), Core.stampMs(''), Core.stampMs(0), Core.stampMs(1798000000)], [null, null, null, null, 1798000000000]);
    let P = await gamePage({ askSize: 0.5 }); pickDenver(P); P.els.actTrade.click(); assert.strictEqual(P.inputs(P.els.sheetIn)[1].value, '', 'one contract was filled in from half a contract offered'); P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal').length, 0);
    for (const asOf of [null, 'invalid']) {
      P = await gamePage({ asOf }); pickDenver(P); P.els.actTrade.click();
      assert.strictEqual(P.inputs(P.els.sheetIn)[0].value, '', 'a price was filled in from a page with ' + (asOf ? 'an unreadable time' : 'no time')); assert.ok(/did not say when its prices were read/.test(P.els.sheetIn.textContent), P.els.sheetIn.textContent);
      P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal').length, 0);
      P.type(P.inputs(P.els.sheetIn)[0], 27); P.type(P.inputs(P.els.sheetIn)[1], 10); P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal')[0].source, 'manual', 'typing the fill by hand still works');
    }
    P = await gamePage({ denBid: 0.86, denAsk: 0.87, listAsOf: 'invalid', asOf: 'invalid' }, seed([], [Object.assign({}, RULE, { rev: 1 })]));
    const tick = [...P.intervals.values()].find((i) => i.f.name === 'checkRules'); tick.f(); await P.drain();
    assert.strictEqual(P.read('rules')[0].fired, null, 'an 86¢ bid with no readable time reached an 80¢ alert');
  });

  await check('H2 resting orders: a position planned as a resting order is recorded on those terms. The sheet opens in the calculator\'s mode, suggests the resting price, counts the resting-order fee where the market charges one and none where it does not, and marks the record as entered by hand', async () => {
    let P = await gamePage({ makerFee: true }); pickDenver(P); P.tap(P.els.calcMode, 'Rest an order below the ask'); P.els.actTrade.click();
    assert.ok(/Resting order filled/.test(P.pressed(P.els.sheetIn).join(' ')), P.pressed(P.els.sheetIn).join(' | ')); assert.strictEqual(P.inputs(P.els.sheetIn)[0].value, '26', 'the bid is 26¢ and the ask 27¢: it rests at the bid');
    const n = Number(P.inputs(P.els.sheetIn)[1].value); const fee = Core.makerFee(0.26, n); assert.ok(n > 0 && n * 0.26 + fee <= 50 + 1e-9 && (n + 1) * 0.26 + Core.makerFee(0.26, n + 1) > 50, 'sized with the resting-order fee: ' + n);
    P.tap(P.els.sheetIn, 'Save position'); let x = P.read('journal')[0]; assert.deepStrictEqual([x.price, x.qty, x.fee, x.filled, x.source], [0.26, n, fee, 'rest', 'manual']); assert.ok(x.fee < Core.takerFee(0.26, n));
    P = await gamePage({ makerFee: false }); pickDenver(P); P.tap(P.els.calcMode, 'Rest an order below the ask'); P.els.actTrade.click(); assert.ok(/no fee: /.test(P.els.sheetIn.textContent), P.els.sheetIn.textContent);
    P.tap(P.els.sheetIn, 'Save position'); x = P.read('journal')[0]; assert.strictEqual(x.fee, 0); assert.strictEqual(Math.round(x.cost * 100), Math.round(x.qty * 26));
    P = await gamePage({}); pickDenver(P); P.els.actTrade.click(); assert.ok(/Took the ask/.test(P.pressed(P.els.sheetIn).join(' '))); P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal')[0].filled, 'take');
  });

  await check('H2 paper entries: the offered size travels with every quote. An injury upgrade and a UFC favourite with nothing offered at the ask are refused, and a fee multiplier reaches the flow and favourite trades', async () => {
    assert.strictEqual(B.entryCheck(B.fightSignals({ lg: 'ufc', event: 'KXUFCFIGHT-26DEC28CCCDDD', state: 'upcoming', an: 'C', bn: 'D', at: 'T-C', bt: 'T-D', ab: 0.66, aa: 0.68, bb: 0.32, ba: 0.34, aq: 0, bq: 100 }, 1000)[0], 1000), 'nothing offered at the ask');
    const fav = B.fightSignals({ lg: 'ufc', event: 'E', state: 'upcoming', an: 'C', bn: 'D', at: 'T-C', bt: 'T-D', ab: 0.66, aa: 0.68, bb: 0.32, ba: 0.34, aq: 40, bq: 100, fm: 2 }, 1000)[0]; assert.strictEqual(fav.quote.askSize, 40); assert.strictEqual(fav.ctx.fm, 2);
    const g = { lg: 'nfl', event: 'game', state: 'live', an: 'A', bn: 'B', at: 'A', bt: 'B', aa: 0.5, ab: 0.49, aq: 20, ba: 0.51, bb: 0.5, bq: 20, f10: [30000, 1000], fm: 2 };
    assert.strictEqual(B.netCents(B.flowSignals(g, 1000)[0], 'deadline', 0.5), -7, 'a 2x series pays twice the fee each way: 7¢ a contract at 50¢, not 3.5¢');
    assert.ok(/quote: \{ bid: k === 'a' \? g\.ab : g\.bb, ask, askSize: k === 'a' \? g\.aq : g\.bq \}/.test(read('worker/src/index.js')), 'the injury setup passes the offered size');
    await withLibs({ kget: async (p, q) => (p === '/markets' ? { markets: [['AAA', 0.66, 0.68, '0.00'], ['BBB', 0.32, 0.34, '55.00']].map(([c, b, a, sz]) => ({ event_ticker: 'KXUFCFIGHT-26DEC28AAABBB', ticker: 'KXUFCFIGHT-26DEC28AAABBB-' + c, status: 'active', yes_sub_title: c, yes_bid_dollars: b, yes_ask_dollars: a, yes_bid_size_fp: '10.00', yes_ask_size_fp: sz, occurrence_datetime: new Date(Date.now() + 3600000).toISOString() })) } : { series: {} }) },
      async (lib) => { const rows = await lib('ufc').watchRows(); assert.deepStrictEqual([rows[0].aq, rows[0].bq], [0, 55], 'UFC rows carry how much is offered at each ask'); });
  });

  // ================================================================== H3: a control says what the server did
  await check('H3 Pause and Delete: the logger\'s answer is read. When it holds a newer change and still has the alert armed, the tap is sent again above that change; if that is refused too, the alert is "not confirmed" (never plain "Paused") and a removal stays on record', async () => {
    if (!sqlite) return;
    for (const action of ['Pause', 'Delete']) {
      // the real logger: it has the rule at a revision five seconds AHEAD of this phone's copy
      const S = await logger('h3' + action); try {
        await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const ahead = S.clock + 5000;
        await S.post('/rules', { endpoint: PHONE, id: 'r1', rev: ahead, ticker: DEN, title: 't', op: 'bid>=', price: 0.8 });
        const P = await gamePage({}, Object.assign(seed([], [Object.assign({}, RULE, { remote: true, rev: S.clock - 5000 })]), { log: S, endpoint: PHONE, now: S.clock }));
        await P.go('#alerts'); P.tap(P.els.rList, action); await P.drain();
        assert.strictEqual(S.one('SELECT COUNT(*) n FROM rules WHERE fired IS NULL').n, 0, action + ': the logger still has it armed'); assert.ok(S.one('SELECT rev FROM rules_off').rev > ahead, 'switched off above the change the logger held');
        if (action === 'Pause') assert.ok(/\bPaused\b/.test(P.els.rList.textContent) && !/not confirmed/.test(P.els.rList.textContent), P.els.rList.textContent);
      } finally { S.done(); }
      // a logger that goes on refusing
      const posts = []; const stub = { post: async (p, b) => { posts.push([p, b.rev]); if (p === '/rules/list') return { status: 200, body: { rules: [Object.assign({}, RULE, { rev: 9e12 })] } }; return { status: 200, body: { ok: true, stale: true, rev: 9e12, off: false } }; }, get: async () => ({}) };
      const P = await gamePage({}, Object.assign(seed([], [Object.assign({}, RULE, { remote: true })]), { log: stub, endpoint: PHONE }));
      await P.go('#alerts'); P.tap(P.els.rList, action); await P.drain(); const text = P.els.rList.textContent;
      assert.ok(posts.filter((x) => x[0] === '/rules/delete').length >= 2, 'it was not tried again above the logger\'s revision');
      if (action === 'Pause') { assert.ok(/Paused here, not confirmed/.test(text) && /still has it switched on/.test(text), text); assert.strictEqual(P.read('rules')[0].sync, 'failed'); }
      else assert.ok(JSON.parse(P.mem['ce-rules-gone'] || '{}').r1, 'the removal was dropped from the record while the logger still had the alert armed');
    }
  });

  await check('H3 the logger: every armed alert is in the list however many have fired since, a request without a revision is refused once the phone has sent one with a revision, and the caps hold when two requests arrive together', async () => {
    if (!sqlite) return; let S = await logger('h3list'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE });
      await S.post('/rules', { endpoint: PHONE, id: 'armed', rev: S.clock, ticker: TK(0), title: 'x', op: 'bid>=', price: 0.8 }); S.kalshi[TK(0)] = S.q(0.5, 0.53);
      for (let j = 0; j < 3; j++) { S.clock += 60000; for (let i = 1; i <= 21; i++) { const k = i + j * 21; await S.post('/rules', { endpoint: PHONE, id: 'f' + k, rev: S.clock, ticker: TK(k), title: 'x', op: 'bid>=', price: 0.8 }); S.kalshi[TK(k)] = S.q(0.81, 0.83); } await S.run(); }
      const list = (await S.post('/rules/list', { endpoint: PHONE })).body.rules; assert.strictEqual(S.one('SELECT COUNT(*) n FROM rules WHERE fired > 0').n, 63);
      assert.deepStrictEqual(list.filter((r) => !r.fired).map((r) => r.id), ['armed'], 'an armed alert was hidden behind sixty newer ones that had fired'); assert.strictEqual(list.filter((r) => r.fired).length, 60);
      assert.ok(/USING (COVERING )?INDEX rules_endpoint/.test(S.all('EXPLAIN QUERY PLAN SELECT id FROM rules WHERE endpoint = ? AND fired IS NULL ORDER BY created DESC LIMIT 200', PHONE).map((r) => r.detail).join(' ')), 'a phone\'s list is read through its own index');
      // an old tab: no revision, after the phone has sent revisions
      await S.post('/rules/delete', { endpoint: PHONE, id: 'armed', rev: S.clock + 1 }); const old = await S.post('/rules', { endpoint: PHONE, id: 'armed', ticker: TK(0), title: 'x', op: 'bid>=', price: 0.8 });
      assert.strictEqual(old.status, 409); assert.strictEqual(old.body.legacy, true); assert.strictEqual(S.one('SELECT COUNT(*) n FROM rules WHERE fired IS NULL').n, 0, 'an old tab switched a paused alert back on');
    } finally { S.done(); }
    S = await logger('h3caps'); try {
      await S.run(); const add = S.db.prepare('INSERT INTO subs (endpoint, created) VALUES (?, 1)'); for (let i = 0; i < 499; i++) add.run(PHONE + i);
      const two = await Promise.all([499, 500].map((j) => S.post('/subscribe', { endpoint: PHONE + j }))); assert.deepStrictEqual(two.map((r) => r.status).sort(), [200, 429]); assert.strictEqual(S.one('SELECT COUNT(*) n FROM subs').n, 500, 'two sign-ups together made 501');
      const ep = PHONE + 0; for (let i = 1; i < 30; i++) await S.post('/rules', { endpoint: ep, id: 'r' + i, rev: S.clock, ticker: TK(i), title: 'x', op: 'bid>=', price: 0.8 });
      const orig = S.env.DB.batch; let release; let begun; const hold = new Promise((r) => { release = r; }); const started = new Promise((r) => { begun = r; }); let first = true;
      S.env.DB.batch = async (l) => { if (first) { first = false; begun(); await hold; } return orig(l); };
      const a = S.post('/rules', { endpoint: ep, id: 'r30', rev: S.clock, ticker: TK(30), title: 'x', op: 'bid>=', price: 0.8 }); await started;
      const b = await S.post('/rules', { endpoint: ep, id: 'r31', rev: S.clock, ticker: TK(31), title: 'x', op: 'bid>=', price: 0.8 }); release();
      assert.deepStrictEqual([(await a).status, b.status].sort(), [200, 429]); assert.strictEqual(S.one('SELECT COUNT(*) n FROM rules').n, 30, 'two saves together made 31 open alerts');
    } finally { S.done(); }
  });

  await check('H3 levels: a target whose alert the device did not keep is not "Alerts updated". The level is saved, the message says the alert is not set, the card says "No alert", and the alert is made once the device has room', async () => {
    const P = await gamePage({}, seed([HOLD])); await P.go('#positions'); P.failStore['ce-rules'] = true;
    P.tap(P.els.pOpen, 'Edit target and stop'); P.type(P.inputs(P.els.sheetIn)[0], 90); P.tap(P.els.sheetIn, 'Save'); await P.drain();
    assert.ok(!/Alerts updated/.test(P.els.toast.textContent) && /could not store the alert for the target/.test(P.els.toast.textContent), P.els.toast.textContent);
    assert.strictEqual(P.read('journal')[0].target, 0.9); assert.strictEqual(P.read('journal')[0].alertsOwed, true); assert.deepStrictEqual(P.read('rules'), []); assert.ok(/No alert/.test(P.els.pOpen.textContent));
    P.failStore['ce-rules'] = false; await P.go('#alerts'); await P.go('#positions');
    assert.deepStrictEqual(P.read('rules').map((r) => [r.op, r.price, r.pos]), [['bid>=', 0.9, 45]], 'the owed alert was not made when the device had room again'); assert.strictEqual(P.read('journal')[0].alertsOwed, undefined);
    await P.go('#alerts'); await P.go('#positions'); assert.strictEqual(P.read('rules').length, 1, 'and it is made once');
    // a removal the device does not keep is not a removal
    P.failStore['ce-rules'] = true; await P.go('#alerts'); P.tap(P.els.rList, 'Delete'); await P.drain(); assert.ok(/Not saved/.test(P.els.toast.textContent)); assert.strictEqual(P.read('rules').length, 1); assert.strictEqual(JSON.parse(P.mem['ce-rules-gone'] || '{}')[P.read('rules')[0].id], undefined);
  });

  // ================================================================== H4: a crossing survives a failed write, and every phone gets its turn
  await check('H4 the crossing is recorded for every rule it reached before any alert is queued. With the queueing failing and the price gone the next minute, all 31 phones are still told once (25 of 31 were, and three healthy runs could not recover the other six)', async () => {
    if (!sqlite) return; const S = await logger('h4cross'); try {
      await S.run(); for (let j = 0; j < 31; j++) { await S.post('/subscribe', { endpoint: PHONE + j }); await S.post('/rules', { endpoint: PHONE + j, id: 'r', rev: S.clock, ticker: TK(1), title: 'Game', op: 'bid>=', price: 0.8 }); }
      S.kalshi[TK(1)] = S.q(0.81, 0.83);
      S.db.exec("CREATE TRIGGER outage BEFORE INSERT ON jobs WHEN (SELECT COUNT(*) FROM jobs) >= 25 BEGIN SELECT RAISE(ABORT, 'transient failure'); END"); // the 26th alert cannot be written
      const n = await S.run(); S.db.exec('DROP TRIGGER outage'); assert.ok(/transient failure/.test(n.rulesError || ''), 'the failure was really injected: ' + JSON.stringify(n.rules || n.rulesError));
      assert.strictEqual(S.one('SELECT COUNT(*) n FROM rules WHERE fired > 0').n, 31, 'every crossing is on record'); assert.strictEqual(S.one('SELECT COUNT(*) n FROM rules WHERE fired IS NULL').n, 0);
      S.kalshi[TK(1)] = S.q(0.53, 0.55); await S.run(); await S.run();
      assert.strictEqual(S.one("SELECT COUNT(DISTINCT endpoint) n FROM jobs WHERE note IS NOT NULL").n, 31, 'a phone was never told'); assert.strictEqual(new Set(S.pushes).size, 31); assert.strictEqual(S.pushes.length, 31, 'and nobody twice');
      const note = JSON.parse(S.one('SELECT note FROM jobs WHERE note IS NOT NULL').note); assert.ok(/Reached with 81¢ bid, 83¢ ask/.test(note.body), 'the alert says what was seen when it was reached, not what the price is now: ' + note.body); assert.strictEqual(note.mine, true); assert.strictEqual(note.kind, 'price');
      const st = await S.get('/status'); assert.strictEqual(st.limits.phonesPerRun, 400);
    } finally { S.done(); }
  });

  await check('H4 shared alerts: the note is written in the same transaction as the record that stops it being announced twice, and the wake-ups are owed until they are queued. A failure at either write loses nothing and repeats nothing', async () => {
    if (!sqlite) return;
    for (const where of ['note', 'wake']) {
      const S = await logger('h4note' + where, { env: { EVERY: '1' } }); try {
        S.app['/api/alerts'] = scanOf(S, []); await S.run(); await S.post('/subscribe', { endpoint: PHONE });
        S.app['/api/alerts'] = scanOf(S, [whale(S)]); let n = 0;
        S.hooks.failBatch = (list) => list.some((x) => (where === 'note' ? /INTO notes/.test(x.sql) : /INTO jobs/.test(x.sql) && /FROM subs/.test(x.sql))) && ++n === 1;
        await S.run(); S.hooks.failBatch = null; assert.strictEqual(n, 1, 'the failure was really injected');
        if (where === 'note') assert.deepStrictEqual([S.one('SELECT COUNT(*) n FROM sent').n, S.one('SELECT COUNT(*) n FROM notes').n], [0, 0], 'the "already sent" mark was kept without its note');
        else assert.deepStrictEqual([S.one('SELECT COUNT(*) n FROM sent').n, S.one('SELECT COUNT(*) n FROM notes WHERE woke IS NULL').n, S.pushes.length], [1, 1, 0], 'the note is there and the wake-ups are still owed');
        S.app['/api/alerts'] = scanOf(S, [whale(S)]); await S.run(); S.app['/api/alerts'] = scanOf(S, [whale(S)]); await S.run();
        assert.deepStrictEqual([S.one('SELECT COUNT(*) n FROM sent').n, S.one('SELECT COUNT(*) n FROM notes').n, S.pushes.length], [1, 1, 1], where + ': told once, after the failure');
        assert.strictEqual((await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((x) => x.kind === 'whale').length, 1);
      } finally { S.done(); }
    }
  });

  await check('H4 delivery goes phone by phone. 40 phones with 30 alerts each (1,200 alerts) are all woken in the first minute and every alert is shown within six wake-ups; the 400 oldest alerts used to take the whole run, for 14 phones', async () => {
    if (!sqlite) return; const S = await logger('h4fair'); try {
      await S.run(); const ins = S.db.prepare('INSERT INTO subs (endpoint, created) VALUES (?, 1)'); const rule = S.db.prepare("INSERT INTO rules (id, endpoint, ticker, title, op, price, url, created, rev) VALUES (?,?,?,?,'bid>=',0.8,'/#alerts',?,1)");
      for (let j = 0; j < 40; j++) { ins.run(PHONE + j); for (let i = 0; i < 30; i++) rule.run('p' + j + ':r' + i, PHONE + j, TK(i), 'Game ' + i, S.now()); }
      for (let i = 0; i < 30; i++) S.kalshi[TK(i)] = S.q(0.81, 0.83);
      let batches = 0; const orig = S.env.DB.batch; S.env.DB.batch = (l) => { batches++; return orig(l); };
      const first = await S.run(0); S.env.DB.batch = orig; assert.strictEqual(first.rules.fired, 1200); assert.strictEqual(first.rules.queued, 1200); assert.ok(batches <= 8, 'a 1,200-alert minute took ' + batches + ' transactions');
      assert.strictEqual(new Set(S.pushes).size, 40, 'phones woken in the first minute'); assert.strictEqual(S.pushes.length, 40, 'one push each');
      for (let i = 0; i < 30; i++) S.kalshi[TK(i)] = S.q(0.53, 0.55);
      let seen = 0; let offset = 0;
      for (let m = 0; m < 7; m++) { if (m) { S.clock += 60000; await S.run(0); }
        for (const ep of S.pushes.slice(offset)) { const ids = (await S.post('/latest', { endpoint: ep, v: 2 })).body.notes.filter((x) => x.mine).slice(0, 6).map((x) => x.id); if (ids.length) await S.post('/ack', { endpoint: ep, ids }); } offset = S.pushes.length; }
      seen = S.one('SELECT COUNT(*) n FROM jobs WHERE note IS NOT NULL AND got IS NOT NULL').n; assert.strictEqual(seen, 1200, 'alerts shown'); assert.strictEqual(S.one('SELECT COUNT(*) n FROM jobs WHERE done < 0').n, 0, 'none expired or dropped');
    } finally { S.done(); }
  });

  await check('H4 delivery records what happened: six refusals by the push service are "undelivered", not "never confirmed", and two runs that overlap take a phone once', async () => {
    if (!sqlite) return; let S = await logger('h4dead'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/rules', { endpoint: PHONE, id: 'r', rev: S.clock, ticker: TK(1), title: 'x', op: 'bid>=', price: 0.8 }); S.kalshi[TK(1)] = S.q(0.81, 0.83);
      S.pushStatus = 503; for (let i = 0; i < 34; i++) await S.run();
      const j = S.one('SELECT sent, tries, done FROM jobs WHERE note IS NOT NULL'); assert.deepStrictEqual([j.sent, j.done], [null, -2]); assert.ok(j.tries >= 5);
      const st = (await S.get('/status')).own24h; assert.deepStrictEqual([st.undelivered, st.neverConfirmed], [1, 0]);
    } finally { S.done(); }
    S = await logger('h4overlap'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/rules', { endpoint: PHONE, id: 'r', rev: S.clock, ticker: TK(1), title: 'x', op: 'bid>=', price: 0.8 }); S.kalshi[TK(1)] = S.q(0.81, 0.83);
      let release; let begun; const hold = new Promise((r) => { release = r; }); const started = new Promise((r) => { begun = r; }); let held = false; S.hooks.onPush = async () => { if (!held) { held = true; begun(); await hold; } };
      const a = S.run(0); await started; S.clock += 1000; await S.run(0); release(); await a;
      assert.strictEqual(S.pushes.length, 1); assert.strictEqual(S.one('SELECT lease FROM subs').lease, 0, 'the phone is released when its run is done');
    } finally { S.done(); }
  });

  // ================================================================== H5: what a provider did not say is not known
  await check('H5 injuries: a player comes off the report only when the report covers his team. Two reports that list only another team do not clear him; two that cover his team and leave him out do', async () => {
    if (!sqlite) return; const S = await logger('h5cover', { env: { EVERY: '1' } }); try {
      const QB = { t: 0, id: 'nfl|DEN|testqb', lg: 'nfl', team: 'DEN', teamName: 'Denver', event: EV, start: 0, name: 'Test QB', tag: 'Out', lo: 3, hi: 6, why: 'starting quarterback', mid: 0.4, vs: 'Kansas City' };
      const feed = (list, covered) => { S.app['/api/sports'] = Object.assign({ t: S.now(), games: [], inj: list, teams: ['nfl|DEN'], feeds: { nfl: true } }, covered === undefined ? {} : { covered }); };
      feed([QB], ['nfl|DEN']); await S.run(); await S.post('/subscribe', { endpoint: PHONE }); feed([QB], ['nfl|DEN']); await S.run();
      for (let i = 0; i < 3; i++) { feed([], []); await S.run(); }                    // the report arrives, and Denver is not in it at all
      assert.strictEqual(S.one('SELECT tag FROM inj').tag, 'Out', 'a team the report did not mention was read as cleared'); assert.strictEqual(S.one('SELECT gone FROM inj').gone, null); assert.strictEqual(S.pushes.length, 0);
      for (let i = 0; i < 3; i++) { feed([]); await S.run(); }                        // an older build of the app sends no coverage: nobody is cleared by absence
      assert.strictEqual(S.one('SELECT COUNT(*) n FROM inj').n, 1);
      feed([], ['nfl|DEN']); await S.run(); assert.ok(S.one('SELECT gone FROM inj').gone > 0); feed([], []); await S.run(); assert.strictEqual(S.one('SELECT gone FROM inj').gone, null, 'an uncovered report in between starts the count again');
      feed([], ['nfl|DEN']); await S.run(); feed([], ['nfl|DEN']); await S.run(); assert.strictEqual(S.one('SELECT COUNT(*) n FROM inj').n, 0, 'covered twice running and not listed: off the report');
      assert.ok(!(await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.some((x) => /is off the injury report/.test(x.title)));
      assert.strictEqual(S.one("SELECT COUNT(*) n FROM injlog WHERE now='Off the report'").n, 1);
    } finally { S.done(); }
    await withLibs({ getJson: async (url) => (/injuries/.test(url) ? { injuries: [{ displayName: 'Denver Broncos', injuries: [] }, { injuries: [{ athlete: { displayName: 'A B', team: { abbreviation: 'LAR' } }, status: 'Out' }] }] } : {}) }, async (lib) => {
      assert.ok(/keys\.some\(\(k\) => inj\.named\.has\(k\)\)/.test(read('lib/sports.js')), 'a team with a section and nobody in it is covered'); void lib; }); // marker updated (1f3f333 follow-up): the same test of the team's names, now written over a list of them; the behaviour is exercised in followup2-checks.js
  });

  await check('H5 inputs: a period and clock that cannot both be true give no estimate (15:00 in a 12-minute quarter was 63.4% and a paper trade), and a market row that says it is closed is not a game even in a list of open ones', async () => {
    assert.deepStrictEqual([Core.winProb('nba', 0.8, -6, 1, 900), Core.winProb('nba', 0.8, -6, 1, -5), Core.winProb('nba', 0.8, -6, 13, 100), Core.winProb('nba', 0.8, 0, 5, 301), Core.winProb('nfl', 0.5, 0, 1.5, 100)], [null, null, null, null, null]);
    assert.ok(Core.winProb('nba', 0.8, -6, 1, 660) > 0.5 && Core.winProb('nba', 0.8, 0, 5, 300) > 0.5 && Core.winProb('nfl', 0.8, 0, 5, 600) > 0.5 && Core.winProb('nfl', 0.5, 0, 4, 900) === 0.5);
    const g = { lg: 'nba', event: 'E', state: 'live', a: 'BOS', b: 'NYK', an: 'Celtics', bn: 'Knicks', at: 'E-BOS', bt: 'E-NYK', ab: 0.55, aa: 0.56, bb: 0.44, ba: 0.45, aq: 100, bq: 100, sa: 0, sb: 6, period: 1, clock: 900 };
    assert.deepStrictEqual(B.gameSignals(g, null, 0.8, 1000), []); assert.strictEqual(B.gameSignals(Object.assign({}, g, { clock: 660 }), null, 0.8, 1000).length, 1);
    const ev = 'KXNBAGAME-26DEC28BOSNYK'; const row = (c, status) => ({ event_ticker: ev, ticker: ev + '-' + c, status, yes_sub_title: c, yes_bid_dollars: 0.5, yes_ask_dollars: 0.51, yes_bid_size_fp: '10', yes_ask_size_fp: '10', occurrence_datetime: new Date(Date.now() + 3 * 3600000).toISOString() });
    for (const [status, n] of [['active', 1], ['closed', 0]]) await withLibs({ kget: async (p, q) => (p === '/markets' && q.series_ticker === 'KXNBAGAME' ? { markets: [row('BOS', status), row('NYK', 'active')] } : { markets: [], trades: [], series: {} }) }, async (lib) => {
      const b = await lib('sports').board('nba'); assert.strictEqual(b.games.length, n, 'a ' + status + ' row'); });
  });

  // ================================================================== H6: one reconciled tennis score
  await check('H6 tennis: Kalshi\'s settled sets and the scoreboard have to tell one story. One set each on Kalshi with the scoreboard still at 6-4, 0-0 is a disagreement, as is a different winner of set one; and a listing for the other tour, or for other first names, is not this match', async () => {
    await withLibs({}, async (lib) => {
      const SC = lib('scan'); const P = lib('poly'); const m = (s1, s2) => ({ set1: s1 ? { winner: s1, closed: 100 } : null, set2: s2 ? { winner: s2 } : null });
      assert.strictEqual(SC.scoreDisagrees(m('a'), [[6, 4], [0, 0]]), null); assert.strictEqual(SC.scoreDisagrees(m(null), [[6, 4], [2, 1]]), null, 'the scoreboard ahead of Kalshi is normal: Kalshi settles late');
      assert.ok(/different winners of set 1/.test(SC.scoreDisagrees(m('a'), [[4, 6], [0, 0]]))); assert.ok(/set 2 and the scoreboard does not show it finished/.test(SC.scoreDisagrees(m('a', 'b'), [[6, 4], [0, 0]])), 'one set each on Kalshi, one set on the scoreboard');
      assert.strictEqual(SC.scoreDisagrees(m('a', 'b'), [[6, 4], [3, 6], [0, 0]]), null); assert.strictEqual(SC.scoreDisagrees({ set1: { winner: 'a', closed: null } }, [[4, 6], [0, 0]]), null, 'a winner inferred from the price is not a settled result');
      const t0 = Date.now() / 1000; const ev = (x) => Object.assign({ id: 'e', key: 'anna able vs bea brown', names: ['Anna Able', 'Bea Brown'], start: new Date(t0 * 1000).toISOString(), sets: [[6, 4], [0, 0]], live: true }, x);
      assert.strictEqual(P.pick([ev({ tour: 'WTA' })], 'Arthur Able', 'Bobby Brown', t0, 'ATP'), null, 'a WTA listing supplied an ATP match\'s score');
      assert.strictEqual(P.pick([ev({})], 'Arthur Able', 'Bobby Brown', t0, 'ATP'), null, 'Anna is not Arthur, whatever the surname');
      const same = ev({ key: 'arthur able vs bobby brown', names: ['A. Able', 'Bobby Brown'], tour: 'ATP' }); assert.strictEqual(P.pick([same], 'Arthur Able', 'Bobby Brown', t0, 'CH').id, 'e', 'an initial, and a Challenger on an ATP listing, are the same player and tour');
      assert.strictEqual(P.pick([ev({ key: 'arthur able vs bobby brown', names: ['Arthur Able', 'Bobby Brown'] })], 'Arthur Able', 'Bobby Brown', t0, 'WTA').id, 'e', 'a listing that does not say its tour is judged on the names');
    });
    assert.deepStrictEqual([Core.setsAgree([[6, 4], [0, 0]], [6, 0], [4, 0]), Core.setsAgree([[6, 4], [0, 0]], [4, 0], [6, 0])], [true, false]);
    if (!sqlite) return; const S = await logger('h6snap', { env: { EVERY: '1' } }); try { // the logger's own history row for the minute
      const mt = (o) => Object.assign({ event: 'KXATPMATCH-26DEC28AB', state: 'set2', a: { name: 'Arthur Able', bid: 0.49, ask: 0.51 }, b: { name: 'Bobby Brown', bid: 0.49, ask: 0.51 }, pm: { sets: [[6, 4], [0, 0]], price: [0.5, 0.5] } }, o);
      const fd = (games) => ({ asOf: new Date(S.clock).toISOString(), matches: [{ k1: 'able', k2: 'brown', server: 1, points: ['0', '40'], games, t: new Date(S.clock).toISOString() }] }); // the row says when it was true: one that does not is not used (420cb5b follow-up)
      S.app['/api/scan'] = { matches: [mt()] }; S.app['/api/feed'] = fd([[4, 0], [6, 0]]); await S.run();
      assert.deepStrictEqual([S.one('SELECT points FROM snaps').points, S.one('SELECT server FROM snaps').server], [null, null], 'a point feed at 4-6 was stored as trusted history beside a 6-4 scoreboard');
      S.app['/api/feed'] = fd([[6, 0], [4, 0]]); await S.run(); assert.strictEqual(S.one('SELECT points FROM snaps ORDER BY t DESC').points, '0-40');
      S.app['/api/scan'] = { matches: [mt({ scoreConflict: true })] }; await S.run(); assert.deepStrictEqual(Object.values(S.one('SELECT sets, points FROM snaps ORDER BY t DESC')), [null, null], 'a score the app marked as disputed is not history');
    } finally { S.done(); }
  });

  // ================================================================== H7: a window is whole on both sides or it is not a figure
  await check('H7 money flow: the tape is read past the cut-off, not up to it. Another $20,000 in the cut-off\'s own second, on the next page, is counted (65.6%, below the 70% bar, was read as 97.6%); an answer with no list of trades is not "no trades"', async () => {
    const now = 1798000200; const tr = (id, ago, qty) => ({ trade_id: id, taker_side: 'yes', count_fp: String(qty), yes_price_dollars: '.50', no_price_dollars: '.50', created_time: new Date((now - ago) * 1000).toISOString() });
    const run = (bTape) => withLibs({ now: () => now * 1000, kget: async (p, q) => (q.ticker === 'A' ? { trades: [tr('a', 60, 80000)] } : bTape(q)) }, (lib) => lib('ufc').flow({ a: { ticker: 'A' }, b: { ticker: 'B' } }, 600, 3));
    let f = await run((q) => (q.cursor ? { trades: [tr('c', 600, 40000)] } : { trades: [tr('b', 600, 2000)], cursor: 'more' }));
    assert.deepStrictEqual(f.m10, { a: 40000, b: 21000, n: 3 }); assert.strictEqual(f.complete, true);
    const g = (m10) => ({ lg: 'nfl', event: 'g', state: 'live', an: 'A', bn: 'B', at: 'A', bt: 'B', aa: 0.5, ab: 0.49, aq: 20, ba: 0.51, bb: 0.5, bq: 20, f10: m10 ? [m10.a, m10.b] : null });
    assert.deepStrictEqual(B.flowSignals(g(f.m10), now), [], '65.6% is under the 70% bar');
    f = await run(() => ({})); assert.strictEqual(f.m10, null, 'a reply with no trades field was a complete, empty tape'); assert.strictEqual(f.complete, false); assert.deepStrictEqual(B.flowSignals(g(f.m10), now), []);
    f = await run((q) => (q.cursor === 'p3' ? { trades: [tr('e', 599, 10)], cursor: 'p4' } : q.cursor ? { trades: [tr('d', 599, 10)], cursor: 'p3' } : { trades: [tr('b', 598, 2000)], cursor: 'p2' }));
    assert.strictEqual(f.m10, null, 'three pages that never reached the end are not ten whole minutes'); assert.strictEqual(f.complete, false);
    f = await run((q) => (q.cursor ? { trades: [] } : { trades: [tr('b', 300, 2000)], cursor: 'more' })); assert.deepStrictEqual(f.m10, { a: 40000, b: 1000, n: 2 }, 'a page with nothing on it is the end');
  });

  // ================================================================== H8: whose position, and read how completely
  await check('H8 wallets: a title future is the same bet as a match only when it is dated for that match\'s year; holdings that came back cut off, or for another market, say nothing; and a sale whose remaining holdings could not be read never says "nothing left"', async () => {
    const slug = 'nba-den-okc-2026-12-28'; const den = { condition_id: '0xdef', slug, event_slug: slug, title: 'Denver vs Oklahoma City', status: 'OPEN', avg_price: 0.5, current_price: 0.5, current_size: 120000, outcome: 'Denver', opposite_outcome: 'Oklahoma City', outcome_index: 0 };
    const fut = (team, qty, year) => Object.assign({}, den, { condition_id: 'f' + team, slug: 'o', event_slug: 'title-' + year, title: 'Will ' + team + ' win the championship in ' + year + '?', outcome: 'Yes', opposite_outcome: 'No', current_size: qty });
    const w = { w: 'mock', name: 'Demo', volume: 1e6, pnl: 50000, cats: [{ k: 'NBA', grade: 'strong', net: 10000, n: 100, roi: 0.1 }] }; const fill = (side, size) => ({ timestamp: 1000, type: 'TRADE', side, condition_id: '0xdef', slug, title: den.title, outcome: 'Denver', outcome_index: 0, usdc_size: size / 2, size });
    await withLibs({ getJson: async () => ({}) }, async (lib) => { const A = lib('alerts');
      assert.deepStrictEqual(A.seriesBook([den, fut('Denver', 2000, 2028), fut('Oklahoma City', 300000, 2028)], slug).pay, { Denver: 120000, 'Oklahoma City': 0 }, 'two 2028 futures at 50¢ each turned a 2026 game book round');
      // (The positive case is a match that settles a title by itself. It was written here as a dated NBA game, which is
      // one game of a series and settles none: the 1f3f333 review showed that netting those turned a Game 1 book round.
      // That case is now the negative below, and the positive one is a single-match final.)
      const fin = 'nfl-den-okc-2026-12-28'; const den1 = Object.assign({}, den, { slug: fin, event_slug: fin });
      assert.strictEqual(A.seriesBook([den1, fut('Denver', 2000, 2026), fut('Oklahoma City', 300000, 2026)], fin).lead, 'Oklahoma City', 'the same pair dated for this match\'s year is the same bet');
      assert.strictEqual(A.seriesBook([den, fut('Denver', 2000, 2026), fut('Oklahoma City', 300000, 2026)], slug).lead, 'Denver', 'one dated NBA game settles no title, whatever the year');
      assert.strictEqual(A.seriesBook([den, Object.assign(fut('Denver', 2000, 2026), { title: 'Will Denver win the title?' }), Object.assign(fut('Oklahoma City', 300000, 2026), { title: 'Will Oklahoma City win the title?' })], slug).lead, 'Denver', 'an undated title proves nothing'); });
    const run = (activity, holding) => withLibs({ getJson: async (url) => (/\/activity/.test(url) ? { data: activity, pagination: { has_more: false } } : new URL(url).searchParams.has('condition') ? holding : { data: [den], pagination: { has_more: false } }) }, (lib) => lib('alerts').check(w, 0, { maxPages: 4, minStake: 50000, minAdd: 10000 }));
    let r = await run([fill('BUY', 40000)], { data: [den], pagination: { has_more: false } }); assert.strictEqual(r.alerts.length, 1); assert.strictEqual(r.unread, 0);
    for (const [why, holding] of [['cut off', { data: [den], pagination: { has_more: true, next_cursor: 'more' } }], ['another market', { data: [Object.assign({}, den, { condition_id: 'WRONG' })] }], ['no list', { error: 'x' }]]) { r = await run([fill('BUY', 40000)], holding); assert.deepStrictEqual([r.alerts.length, r.unread], [0, 1], 'holdings that were ' + why + ' were announced as an add'); }
    for (const holding of [{ error: 'x' }, { data: [], pagination: { has_more: true, next_cursor: 'm' } }]) { r = await run([fill('SELL', 100000)], holding); const a = r.alerts[0]; const n = Core.whaleNote(a);
      assert.deepStrictEqual([a.kind, a.heldShares, a.left], ['trim', null, null]); assert.ok(!/nothing left|sold out/i.test(n.title + ' ' + n.body) && /could not be read/.test(n.body), n.title + ' / ' + n.body); }
    r = await run([fill('SELL', 100000)], { data: [], pagination: { has_more: false } }); assert.strictEqual(r.alerts[0].kind, 'exit'); assert.ok(/sold out of Denver/.test(Core.whaleNote(r.alerts[0]).title) && /nothing left/.test(Core.whaleNote(r.alerts[0]).body));
  });

  await check('H8 the logger and the other two screens: a wallet is baselined by the first answer that read it whole (a first scan in which it failed is not one), a two-hour-old scan is not acted on, and the phone, the page and the command line use one wording and one test of what is worth a notification', async () => {
    if (!sqlite) return;
    for (const mode of ['failed first', 'per wallet', 'upgrade', 'stale']) { const S = await logger('h8' + mode, { env: { EVERY: '1' } }); try {
      if (mode === 'failed first') { S.app['/api/alerts'] = scanOf(S, [], { failed: 1 }); await S.run(); await S.post('/subscribe', { endpoint: PHONE });
        S.app['/api/alerts'] = scanOf(S, [whale(S)]); await S.run(); assert.deepStrictEqual([S.pushes.length, S.one("SELECT COUNT(*) n FROM signals").n, S.one('SELECT COUNT(*) n FROM sent').n], [0, 0, 1], 'what the wallet already held was announced as new after a scan that could not read it');
        S.app['/api/alerts'] = scanOf(S, [whale(S, { last: S.now() - 5, stake: 200000, added: 140000 })]); await S.run(); assert.strictEqual(S.pushes.length, 1, 'and a real add after the baseline is announced'); }
      if (mode === 'per wallet') { S.app['/api/alerts'] = scanOf(S, [], { failed: 1, wallets: 2, ok: ['0xw1'] }); await S.run(); await S.post('/subscribe', { endpoint: PHONE });
        S.app['/api/alerts'] = scanOf(S, [whale(S), whale(S, { id: 'tokenB|0x2|home', w: '0xw2', cond: '0x2' })], { wallets: 2, ok: ['0xw1', '0xw2'] }); await S.run();
        const told = (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((x) => x.kind === 'whale'); assert.strictEqual(told.length, 1, 'the wallet read whole before is announced; the one read for the first time is its own baseline'); assert.strictEqual(S.one('SELECT COUNT(*) n FROM sent').n, 2); }
      if (mode === 'upgrade') { await S.run(); await S.post('/subscribe', { endpoint: PHONE }); S.db.prepare("INSERT INTO sent (id, last, t, amt) VALUES ('old|0x9|x', 1, 1, 60000)").run(); S.db.prepare("DELETE FROM kv WHERE k = 'al_wallets'").run(); // a logger with wallet history from before baselines were kept per wallet: the history is there and the per-wallet record is not
        S.app['/api/alerts'] = scanOf(S, [whale(S)], { ok: ['0xw1'] }); await S.run(); assert.strictEqual(S.pushes.length, 1, 'an upgrade made a long-running logger go quiet for its first answer');
        S.app['/api/alerts'] = scanOf(S, [whale(S), whale(S, { id: 'tokenN|0x3|home', w: '0xnew', cond: '0x3' })], { ok: ['0xw1', '0xnew'] }); await S.run(); assert.strictEqual(S.pushes.length, 1, 'a wallet added to the list later was announced for what it already held'); assert.strictEqual(S.one('SELECT COUNT(*) n FROM sent').n, 3); }
      if (mode === 'stale') { S.app['/api/alerts'] = scanOf(S, []); await S.run(); await S.post('/subscribe', { endpoint: PHONE });
        S.app['/api/alerts'] = scanOf(S, [whale(S)], { asOf: new Date(S.clock - 7200000).toISOString() }); const n = await S.run(); assert.deepStrictEqual([S.pushes.length, S.one('SELECT COUNT(*) n FROM sent').n], [0, 0], 'a two-hour-old scan was announced'); assert.ok(/120 minutes old/.test(n.alertError), n.alertError);
        S.app['/api/alerts'] = scanOf(S, [whale(S)]); await S.run(); assert.strictEqual(S.pushes.length, 1); }
    } finally { S.done(); } }
    const { lines } = require('./whale-alerts.js'); const sale = { sell: true, kind: 'trim', whale: 'Demo', outcome: 'Denver', sold: 50000, price: 0.5, heldShares: 20000, left: 10000, title: 'Denver vs OKC', cat: 'NBA', last: 1000, cur: 0.5 };
    assert.ok(/^- Demo sold \$50k of Denver/.test(lines(sale, 1600)[0]) && !/added|bought \$0k/.test(lines(sale, 1600).join(' ')), 'the command line printed a sale as an add: ' + lines(sale, 1600).join(' | '));
    const hedge = { whale: 'Demo', outcome: 'Denver', added: 20000, paid: 0.5, stake: 60000, title: 'T', cat: 'NBA', lean: 'against' }; assert.strictEqual(Core.whaleNote(hedge).tell, false); assert.strictEqual(Core.whaleNote(Object.assign({}, hedge, { lean: 'for', quiet: true })).tell, false); assert.strictEqual(Core.whaleNote(Object.assign({}, hedge, { lean: 'for', maker: { is: true } })).tell, false); assert.strictEqual(Core.whaleNote(Object.assign({}, hedge, { lean: 'for' })).tell, true);
    assert.ok(/fresh = fresh\.filter\(function \(x\) \{ return Core\.whaleNote\(x, usd\)\.tell; \}\)/.test(read('assets/app.js')) && /const wn = core\.whaleNote\(a, kUsd\)/.test(read('worker/src/index.js')), 'the page banner and the phone alert ask the same function');
  });

  // ================================================================== H9: one account of how a trade came out
  await check('H9 results: one classification for the scoreboard, the phase table and the list. A draw paid at 50¢ on a 30¢ entry is "Settled at 50¢", not "Lost +18.5¢"; a +6.6¢ timed sale is a win in both tables; a wallet mark is a gross price move, never "money after fees"', async () => {
    assert.deepStrictEqual(Core.outcome({ status: 'settled', exit: 0.5, net: 18.5 }), { kind: 'settledOther', result: 'won', net: 18.5 }); assert.strictEqual(Core.outcome({ status: 'timeout', net: 6.6 }).result, 'won'); assert.strictEqual(Core.outcome({ status: 'target', net: -0.1 }).result, 'lost');
    for (const r of [{ status: 'open' }, { status: 'void' }, { status: 'missed' }, { status: 'settled', exit: 1, net: 40, flag: 'pregame' }]) assert.strictEqual(Core.outcome(r).result, 'none');
    const rows = [{ setup: 'nfl_flow', status: 'timeout', net: 6.6, entry: 0.5, exit: 0.6, event: 'x', t: 1, ctx: '{}' }, { setup: 'nfl_flow', status: 'settled', net: -51.8, entry: 0.5, exit: 0, event: 'y', t: 2, ctx: '{"phase":"pre"}' }, { setup: 'whale_add', status: 'timeout', net: 10, entry: 0.5, exit: 0.6, event: 'z', t: 3, ctx: '{}' }];
    const sum = B.summarize(rows); const flow = sum.find((s) => s.setup === 'nfl_flow'); const ph = B.phases(rows); assert.strictEqual(flow.won, 1); assert.strictEqual(ph.reduce((a, p) => a + p.won, 0), flow.won, 'the phase table and the scoreboard counted wins differently'); assert.strictEqual(ph.reduce((a, p) => a + p.lost, 0), flow.lost);
    assert.strictEqual(sum.find((s) => s.setup === 'whale_add').gross, true); assert.strictEqual(flow.gross, false);
    const js = read('assets/app.js'); assert.ok(/r\.exit === 1 \? 'Won' : r\.exit === 0 \? 'Lost' : 'Settled at ' \+ cents\(r\.exit\)/.test(js)); assert.ok(/s\.gross \? ' The price moved the wallet\\'s way on '/.test(js) && /Gross: no fee, spread or slippage is taken off\./.test(js));
    if (!sqlite) return; const S = await logger('h9res'); try { await S.run();
      S.db.prepare("INSERT INTO signals (id, t, setup, lg, event, side, name, ticker, title, entry, status, exit, exit_t, net, ctx) VALUES ('d', ?, 'nba_recovery', 'nba', 'x', 'a', 'Demo', 'T', 'A v B', 0.3, 'settled', 0.5, ?, 18.5, '{}')").run(S.now() - 300, S.now() - 100);
      const pending = await S.get('/signals');
      assert.deepStrictEqual([pending.signals[0].res, pending.signals[0].how], ['none', 'unconfirmed']);
      S.db.prepare("UPDATE signals SET verified = 1 WHERE id = 'd'").run();
      const d = await S.get('/signals'); assert.deepStrictEqual([d.signals[0].res, d.signals[0].how], ['won', 'settledOther'], 'each trade carries the classification the totals used'); assert.ok(/policies/.test(Object.keys(d.report).join(' ')));
    } finally { S.done(); }
  });

  await check('H9 UFC: a bout is over when Kalshi or the scoreboard says so, never because a bid reached 97¢ (the next favourite was bought hours early); and a card\'s two-favourite roll is the pair fixed at entry, skipped when either has no win-or-lose result (a void 92¢ let two cheaper winners show +96.8%)', async () => {
    const mk = (c, bid, ask, extra) => Object.assign({ event_ticker: 'KXUFCFIGHT-26DEC28AAABBB', ticker: 'KXUFCFIGHT-26DEC28AAABBB-' + c, status: 'active', result: '', yes_sub_title: c, yes_bid_dollars: bid, yes_ask_dollars: ask, yes_bid_size_fp: '10', yes_ask_size_fp: '10', occurrence_datetime: new Date(Date.now() + 3 * 3600000).toISOString() }, extra);
    const state = (rows, espn) => withLibs({ kget: async (p) => (p === '/markets' ? { markets: rows } : { series: {} }), getJson: async () => (espn ? { events: [{ date: new Date().toISOString(), competitions: [{ status: { type: { state: espn } }, competitors: ['AAA', 'BBB'].map((n) => ({ athlete: { displayName: n } })) }] }] } : {}) }, async (lib) => (await lib('ufc').fights())[0]);
    let f = await state([mk('AAA', 0.97, 0.99), mk('BBB', 0.01, 0.03)]); assert.deepStrictEqual([f.state, f.nearCertain], ['upcoming', true], 'a 97¢ bid closed the bout');
    assert.strictEqual((await state([mk('AAA', 0.97, 0.99), mk('BBB', 0.01, 0.03)], 'post')).state, 'closing'); assert.strictEqual((await state([mk('AAA', 0.6, 0.62, { result: 'yes' }), mk('BBB', 0.38, 0.4)])).state, 'closing'); assert.strictEqual((await state([mk('AAA', 0.6, 0.62, { status: 'closed' }), mk('BBB', 0.38, 0.4)])).state, 'closing');
    const fav = (entry, status, exit, x) => Object.assign({ id: 'f' + entry, setup: 'ufc_fav', status, entry, exit, t: 1, ctx: { card: '26DEC26' } }, x); const late = Date.UTC(2026, 11, 30) / 1000;
    assert.deepStrictEqual([B.favStats([fav(0.65, 'settled', 1), fav(0.75, 'settled', 1), fav(0.92, 'void', null)], late).roll.cards, B.favStats([fav(0.65, 'settled', 1), fav(0.75, 'settled', 1), fav(0.92, 'void', null)], late).roll.skipped], [0, 1]);
    assert.strictEqual(B.favStats([fav(0.65, 'settled', 1), fav(0.75, 'settled', 1), fav(0.92, 'settled', 0.5)], late).roll.cards, 0, 'a draw in the pair'); assert.strictEqual(B.favStats([fav(0.65, 'settled', 1), fav(0.75, 'settled', 1), fav(0.92, 'settled', 1, { flag: 'pregame' })], late).roll.cards, 0, 'an excluded leg');
    const pending = B.favStats([fav(0.65, 'settled', 1), fav(0.75, 'settled', 1), fav(0.92, 'settled', 1, { ticker: 'T' })], late);
    assert.strictEqual(pending.roll.cards, 0, 'the unverified favourite cannot score or be replaced by another one');
    assert.strictEqual(pending.buckets.reduce((n, x) => n + x.n, 0), 2);
    const ok = B.favStats([fav(0.65, 'settled', 1), fav(0.75, 'settled', 1), fav(0.92, 'settled', 1)], late).roll; assert.deepStrictEqual([ok.cards, ok.hit], [1, 1]); assert.ok(ok.avgPayout < 1.5, 'the pair is 92¢ and 75¢, not the two cheapest: ' + ok.avgPayout);
    assert.strictEqual(B.favStats([fav(0.65, 'settled', 1), fav(0.75, 'settled', 1)], Date.UTC(2026, 11, 26, 20) / 1000).roll.cards, 0, 'the card is not over: a later bout can still open at a higher price');
  });

  // ================================================================== M1: what the screen says
  await check('M1 the page: a foreground alert moves the badge again, a row the app could not refresh shows its last price as old and not as one to buy at, and the Watchlist says when its prices were true', async () => {
    let P = await gamePage({ denBid: 0.86, denAsk: 0.87 }, seed([], [Object.assign({}, RULE, { rev: 1 })]));
    P.now += 2000; P.set({ denBid: 0.86, denAsk: 0.87 }); [...P.intervals.values()].find((i) => i.f.name === 'checkRules').f(); await P.drain();
    assert.ok(P.read('rules')[0].fired); assert.strictEqual(P.els.aBadge.textContent, '1', 'the banner showed and the badge stayed at zero'); assert.ok(!P.els.aBadge.hidden);
    P = await gamePage({}, { mem: { 'ce-watch': JSON.stringify({ [EV]: { t: 1, title: 'Denver v Kansas City' } }) } }); await P.go('#watch');
    const labels = () => P.els.waList.all.map((e) => e.attrs['aria-label']).filter((x) => /cents/.test(x || ''));
    assert.ok(labels().some((x) => x === 'Buy Denver at 27 cents'), labels().join(' | ')); assert.ok(/Prices from/.test(P.els.waStatus.textContent) && !/old/.test(P.els.waStatus.textContent), P.els.waStatus.textContent);
    P.failLists = true; P.now += 600000; await P.go('#alerts'); await P.go('#watch');
    assert.ok(!labels().some((x) => /^Buy /.test(x)), 'a ten-minute-old price was still offered as one to buy at: ' + labels().join(' | ')); assert.ok(labels().some((x) => /Last price for Denver was 27 cents, 10 minutes ago\. Not a current price\./.test(x)), labels().join(' | '));
    assert.ok(/10 minutes old: could not refresh/.test(P.els.waStatus.textContent), P.els.waStatus.textContent); assert.ok(/Prices are 10 minutes old and could not be refreshed/.test(P.els.waList.textContent));
    const css = read('assets/app.css'); assert.ok(/\.trio \{[^}]*repeat\(auto-fit, minmax\(min\(100%, 6\.4em\), 1fr\)\)/.test(css), 'the stat tiles stack when the text is too large for three across'); assert.ok(/\.mgrid \.px\.old/.test(css));
  });

  // ================================================================== M2: bounded work
  await check('M2 limits: the pages of one list share one time budget (a tape that runs out of it is incomplete, a game list that does is an error, not a shorter list), and a minute in which 600 alerts are reached is a handful of statements', async () => {
    let t = 1798000200000; const tr = (id, ago) => ({ trade_id: id, taker_side: 'yes', count_fp: '10', yes_price_dollars: '.5', no_price_dollars: '.5', created_time: new Date(t - ago * 1000).toISOString() });
    await withLibs({ now: () => t, kget: async (p, q, opts) => { assert.ok(opts && opts.budget > 0 && opts.budget <= 20000, 'each page is given what is left of the chain\'s budget'); t += 12000; return { trades: [tr('x' + t, 100)], cursor: 'more' }; } }, async (lib) => {
      const tape = await lib('ufc').tape('A', t / 1000 - 600, 5, t / 1000); assert.strictEqual(tape.complete, false); assert.strictEqual(tape.trades.length, 2, 'two pages fit in twenty seconds at twelve seconds a page; a third was started anyway'); });
    t = 1798000200000; let pages = 0;
    await withLibs({ now: () => t, kget: async (p) => { if (p !== '/markets') return { series: {} }; pages++; t += 11000; return { markets: [], cursor: 'c' + pages }; } }, async (lib) => { await assert.rejects(lib('scan').scan(), /did not finish listing the matches in time/); });
    const K = require('../lib/kalshi.js'); const c = K.chain(5000); assert.ok(c.left() <= 5000 && !c.out() && c.opts().budget <= 5000);
    if (!sqlite) return; const S = await logger('m2count'); try {
      await S.run(); const ins = S.db.prepare('INSERT INTO subs (endpoint, created) VALUES (?, 1)'); const rule = S.db.prepare("INSERT INTO rules (id, endpoint, ticker, title, op, price, url, created, rev) VALUES (?,?,?,?,'bid>=',0.8,'/#alerts',?,1)");
      for (let j = 0; j < 20; j++) { ins.run(PHONE + j); for (let i = 0; i < 30; i++) rule.run('p' + j + ':r' + i, PHONE + j, TK(i), 'G', S.now()); } for (let i = 0; i < 30; i++) S.kalshi[TK(i)] = S.q(0.81, 0.83);
      let prep = 0; let maxBind = 0; const p0 = S.env.DB.prepare; S.env.DB.prepare = (q) => { prep++; const st = p0(q); const b0 = st.bind; st.bind = (...a) => { maxBind = Math.max(maxBind, a.length); return b0(...a); }; return st; };
      const n = await S.run(0); S.env.DB.prepare = p0; assert.strictEqual(n.rules.fired, 600); assert.ok(prep < 120, prep + ' statements for 600 alerts (it was two for every alert)'); assert.ok(maxBind <= 100, 'no statement binds more than D1 allows: ' + maxBind);
    } finally { S.done(); }
  });

  // ================================================================== M3: what is kept, and what is said
  await check('M3 privacy and releases: signing off, or the push service retiring an address, leaves nothing that names the phone; a phone\'s own records are dated and dropped when old; errors shown to anyone are this app\'s own words; and the workflows name their tools exactly', async () => {
    if (sqlite) { for (const how of ['unsubscribe', 'gone']) { const S = await logger('m3' + how); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/rules', { endpoint: PHONE, id: 'r', rev: S.clock, ticker: TK(1), title: 'x', op: 'bid>=', price: 0.8 }); S.kalshi[TK(1)] = S.q(0.81, 0.83);
      await S.run(); const id = (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes[0].id; await S.post('/ack', { endpoint: PHONE, ids: [id] }); await S.post('/test', { endpoint: PHONE });
      assert.strictEqual(S.one("SELECT COUNT(*) n FROM kv WHERE k LIKE 'ack:%' OR k LIKE 'pn:%'").n, 2); assert.ok(S.one("SELECT t FROM kv WHERE k LIKE 'ack:%'").t > 0, 'a phone\'s record carries when it was written');
      if (how === 'unsubscribe') await S.post('/unsubscribe', { endpoint: PHONE }); else { await S.post('/rules', { endpoint: PHONE, id: 'r2', rev: S.clock, ticker: TK(2), title: 'x', op: 'bid>=', price: 0.8 }); S.kalshi[TK(2)] = S.q(0.81, 0.83); S.pushStatus = 410; await S.run(); }
      const left = ['subs', 'rules', 'rules_off', 'jobs'].map((t) => S.one('SELECT COUNT(*) n FROM ' + t + ' WHERE endpoint = ?', PHONE).n).concat(S.one("SELECT COUNT(*) n FROM kv WHERE k LIKE 'ack:%' OR k LIKE 'pn:%'").n);
      assert.deepStrictEqual(left, [0, 0, 0, 0, 0], how + ': rows left behind for the phone ' + JSON.stringify(left)); assert.strictEqual((await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.length, 0);
      await S.post('/ack', { endpoint: PHONE, ids: ['x'] }); assert.strictEqual(S.one("SELECT COUNT(*) n FROM kv WHERE k LIKE 'ack:%'").n, 0, 'an acknowledgement from a phone that has signed off starts a new record for it');
    } finally { S.done(); } }
      const S = await logger('m3old'); try { await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/test', { endpoint: PHONE }); S.db.prepare("INSERT INTO kv (k, v) VALUES ('ack:legacy', '[]')").run();
        S.clock += 86400000; await S.run(); assert.ok(S.one("SELECT t FROM kv WHERE k = 'ack:legacy'").t > 0, 'an undated record starts its clock'); S.clock += 31 * 86400000; await S.run(); assert.strictEqual(S.one("SELECT COUNT(*) n FROM kv WHERE k LIKE 'ack:%' OR k LIKE 'pn:%'").n, 0, 'thirty days after its last write it is gone');
        S.hooks.failRun = (sql) => /FROM signals WHERE status = 'open'/.test(sql); const n = await S.run(); S.hooks.failRun = null; assert.ok(/D1_ERROR/.test(n.brainError), 'the run itself still reports the real error'); assert.ok(!/D1_ERROR|storage/.test(JSON.stringify((await S.get('/status')).last)), 'the database\'s own words were on the public status page');
      } finally { S.done(); } }
    const { publicError } = require('../lib/http.js'); const quiet = console.error; console.error = () => {};
    try { assert.strictEqual(publicError(new Error('Kalshi 503')), 'Kalshi 503'); assert.strictEqual(publicError(new Error('This fight is no longer listed on Kalshi. It has probably settled.')), 'This fight is no longer listed on Kalshi. It has probably settled.');
      for (const m of ["Cannot read properties of undefined (reading 'a')", 'connect ECONNREFUSED 10.0.0.1:443', 'SQLITE_ERROR: no such table: x', 'ENOENT: no such file or directory, open \'/var/task/lib/x.json\'']) assert.ok(/^(Could not load this right now|A source took too long)/.test(publicError(new Error(m))), m);
      assert.ok(/took too long/.test(publicError(new Error('This operation was aborted')))); } finally { console.error = quiet; }
    for (const f of ['.github/workflows/deploy-logger.yml', '.github/workflows/checks.yml']) { const y = read(f); const uses = y.match(/uses: .*/g) || []; assert.ok(uses.length >= 2 && uses.every((u) => /@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(u)), f + ': an action is named by a tag that can be moved: ' + uses.join(' | ')); assert.ok(!/wrangler@\d+\s/.test(y)); }
    assert.ok(/WRANGLER: \d+\.\d+\.\d+\n/.test(read('.github/workflows/deploy-logger.yml')));
  });

  // ================================================================== M4: a strict, dated evaluation
  await check('M4 evidence: a record with no readable time is unreadable (not 1970), a record flagged as opened from a wrong input is in no score, an event that runs across the cut-off is in neither half, a plan\'s ending is reported apart from the probability scores, and the logger\'s own rows become one record per minute the model could be asked', async () => {
    const E = require('./evaluate.js'); const s = (event, t, x) => Object.assign({ event, t, outcome: 1, market: 0.5, model: 0.8, ask: 0.51 }, x);
    for (const t of [null, undefined, '', 'soon', 0, -5, NaN]) assert.strictEqual(E.normalise([s('x', t)]).rows.length, 0, 'time ' + String(t)); assert.strictEqual(E.normalise([s('x', '1798000000')]).rows[0].t, 1798000000);
    let r = E.evaluate([s('A', 1), s('B', 2, { entry: 0.5, status: 'settled', flag: 'pregame', exit: 1 })], { split: 0.5 }); assert.deepStrictEqual([r.testScored, r.excluded], [0, 1]);
    const sp = E.split([s('A', 100), s('A', 400), s('B', 200), s('C', 300)], 0.67); assert.deepStrictEqual([sp.train.map((x) => x.t), sp.test.map((x) => x.t), sp.straddle.map((x) => x.t), sp.cutAt], [[200], [300], [100, 400], 300]);
    const log = (event, t, status, net, exit) => ({ event, t, model: 0.6, entry: 0.5, status, net, exit }); r = E.evaluate([log('a', 1, 'settled', 46, 1), log('b', 2, 'target', 8.1, 0.6), log('c', 3, 'timeout', -4, 0.47), log('d', 4, 'settled', -51.8, 0)], { split: 0.25 });
    assert.deepStrictEqual([r.plans.n, r.plans.madeMoney, r.plans.lostMoney, r.plans.endings], [3, 1, 2, { target: 1, timeout: 1, settled: 1 }]); assert.strictEqual(r.testScored, 1, 'only a win-or-lose result is a probability score'); assert.ok(/not whether the rule beats the market/.test(r.plans.note));
    const snap = (t, state, sa, sb, period, clock, bid) => ({ t, src: t, lg: 'nba', event: 'G', state, a_bid: bid, a_ask: bid + 0.02, b_bid: 0.98 - bid - 0.02, b_ask: 0.98 - bid, a_score: sa, b_score: sb, period, clock, a_ticker: 'G-A', b_ticker: 'G-B' });
    const game = { pregame: { event: 'G', ticker: 'G-A', p: 0.6 }, snaps: [snap(100, 'upcoming', null, null, 0, null, 0.59), snap(160, 'live', 2, 0, 1, 700, 0.6), snap(220, 'live', 2, 6, 1, 900, 0.5), snap(280, 'live', 10, 6, 1, 500, 0.66), Object.assign(snap(340, 'live', 30, 20, 2, 400, 0.2), { a_ticker: 'G-B', b_ticker: 'G-A' }), snap(9000, 'closing', 101, 99, 4, 0, 0.99)] };
    const recs = E.fromGames(game); assert.deepStrictEqual(recs.map((x) => x.t), [160, 280, 340], 'one record a minute in play, the one with an impossible clock left out'); assert.ok(recs.every((x) => x.outcome === 1 && x.eligible === false && x.event === 'G'));
    assert.strictEqual(recs[0].model, Core.winProb('nba', 0.6, 2, 1, 700)); assert.strictEqual(recs[2].model, Core.winProb('nba', 0.6, -10, 2, 400), 'a row listed the other way round is turned to the same market'); assert.strictEqual(recs[2].market, 0.77);
    assert.deepStrictEqual(E.fromGames({ snaps: game.snaps, pregame: null }), [], 'no stored pre-game price, no model input, no record');
    if (!sqlite) return; const S = await logger('m4games'); try { await S.run(); S.db.prepare("INSERT INTO pregame (event, ticker, p, t, start, src) VALUES ('G', 'G-A', 0.6, 90, 100, 'espn')").run(); const d = await S.get('/games?event=G'); assert.deepStrictEqual([d.pregame.p, d.pregame.ticker, d.snaps.length], [0.6, 'G-A', 0]); } finally { S.done(); }
  });

  console.log(results.join('\n')); console.log(process.exitCode ? '\nSome checks failed.' : '\nAll ' + results.length + ' follow-up checks passed.');
})().catch((e) => { console.error(e); process.exit(1); });
