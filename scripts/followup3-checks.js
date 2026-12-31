// Regressions for the follow-up review of 420cb5b (items H1 to H9 and M1 to M4), on top of the five files before it.
// Offline: the network, the clock, the database, the browser page and the phone are all faked in scripts/harness.js,
// and every number here is made up. Nothing in this file says anything about how well any rule predicts anything.
// Run with `npm test`. Each check names the item it pins down, what used to happen, and carries its own passing
// control (the same steps without the fault). Every one of them fails on 420cb5b.
'use strict';
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const { root, sqlite, logger, withLibs, page } = require('./harness.js');
const Core = require(path.join(root, 'assets', 'core.js'));
const results = [];
const check = async (name, fn) => { try { await fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /followup3-checks/.test(l))); } };
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// ---- one made-up NFL game, as the app's own endpoints describe it. `flip` lists the two teams the other way round.
const EV = 'KXNFLGAME-26DEC28DENKC'; const DEN = EV + '-DEN'; const KC = EV + '-KC'; const PHONE = 'https://web.push.apple.com/QFollow3';
function nfl(P, o) {
  const x = Object.assign({ denBid: 0.26, denAsk: 0.27, kcBid: 0.73, kcAsk: 0.74, bidSize: 500 }, o || {});
  const den = { code: 'DEN', name: 'Denver', ticker: DEN, bid: x.denBid, ask: x.denAsk, bidSize: x.bidSize, score: 17 };
  const kc = { code: 'KC', name: 'Kansas City', ticker: KC, bid: x.kcBid, ask: x.kcAsk, bidSize: 500, score: 24 };
  if (x.gone === 'KC') { kc.ticker = EV + '-LV'; kc.name = 'Las Vegas'; kc.code = 'LV'; }                // the Kansas City market is no longer one of the two listed
  const a = x.flip ? kc : den; const b = x.flip ? den : kc;
  const d = { kind: 'game', league: 'nfl', label: 'NFL', event: EV, a, b, state: 'live', text: 'Q4 · 5:28', hasScores: true, model: { live: { a: x.flip ? 0.76 : 0.24 } }, asOf: new Date(P.now).toISOString(), volume: 220000, favA: !!x.flip, pre: 0.46, midA: (a.bid + a.ask) / 2,
    inj: { a: [], b: [] }, chart: [[1798495200, 0.45], [1798495260, 0.4]], move: { m5: -0.1, m15: -0.2, m60: -0.3 }, read: { level: 'pass', title: 'Watch the game clock' }, makerFee: !!x.makerFee };
  if (x.feeMult) d.feeMult = x.feeMult;
  if (x.pm) d.pm = typeof x.pm === 'function' ? x.pm(P, x) : x.pm;
  return d;
}
async function gamePage(o, popts) {
  let now = Object.assign({}, o || {});
  const api = (url, P) => { const q = url.searchParams;
    if (url.pathname === '/api/sports') { if (q.has('event')) return nfl(P, now); const d = nfl(P, now); return { games: q.get('league') === 'nfl' ? [d] : [], asOf: d.asOf }; }
    return { matches: [], alerts: [], off: true, asOf: new Date(P.now).toISOString() }; };
  const P = page(Object.assign({ hash: '#m=' + EV, api }, popts || {})); P.set = (n) => { now = Object.assign({}, now, n); };
  await P.drain(); return P;
}
const pickDenver = (P) => P.els.calcSide.children.find((e) => /Denver/.test(e.textContent)).click();
const HOLD = { id: 45, t: 1798000000, venue: 'kalshi', event: EV, ticker: DEN, title: 'Denver v Kansas City', side: 'a', name: 'Denver', qty: 100, price: 0.5, fee: 1.75, cost: 51.75, target: 0.8, stop: null, status: 'open', exit: null };
const RULE = { id: 'r1', event: EV, ticker: DEN, side: 'a', name: 'Denver', title: 'Denver v Kansas City', op: 'bid>=', price: 0.8, created: 1798000000, fired: null, remote: false, rev: 1798000000000 };
const mem = (journal, rules) => ({ 'ce-journal': JSON.stringify(journal || []), 'ce-rules': JSON.stringify(rules || []) });
const listed = async (S, ep) => ((await S.post('/rules/list', { endpoint: ep || PHONE })).body.rules || []);
const armed = async (S, ep) => (await listed(S, ep)).filter((r) => !r.fired);
const TK = (i) => 'KXNBAGAME-26DEC28T' + i + '-AAA';
// A phone signed up on a logger, with one position and the 80¢ alert that belongs to it, already confirmed there.
async function linked(tag, more) {
  const S = await logger(tag); await S.run(); await S.post('/subscribe', { endpoint: PHONE });
  const rr = Object.assign({}, RULE, { pos: HOLD.id, remote: true, created: S.now() - 5, rev: S.clock - 1000 }, more || {});
  await S.post('/rules', { endpoint: PHONE, id: rr.id, rev: rr.rev, ticker: rr.ticker, title: 't', op: rr.op, price: rr.price });
  return { S, shared: mem([Object.assign({}, HOLD, { t: S.now() - 5 })], [rr]) };
}

(async () => {
  // ================================================================== H1: the button that says Kansas City picks Kansas City
  await check('H1 position sheet: each outcome button is one market for as long as the sheet is open. With a box in focus and the two teams listed the other way round by a refresh, the button that reads "Kansas City to win · 74¢" saves Kansas City at 74¢ with a Kansas City alert (it saved Denver at 27¢ with a Denver alert). Both teams, both orders, focused and not; the labels follow the prices without taking the focus; a market that has left the list cannot be picked', async () => {
    for (const flip of [false, true]) for (const focus of [false, true]) for (const team of ['Denver', 'Kansas City']) {
      const P = await gamePage(); pickDenver(P); P.els.actTrade.click();
      const box = P.inputs(P.els.sheetIn)[0]; if (focus) box.focus();
      P.now += 12000; P.set({ flip }); await P.wake();                                 // the page has a newer copy, in this order
      if (focus) assert.strictEqual(P.document.activeElement, box, 'the refresh took the focus out of the box being typed in');
      const label = P.tap(P.els.sheetIn, new RegExp('^' + team + ' to win')).textContent;
      assert.deepStrictEqual(P.pressed(P.els.sheetIn).filter((t) => / to win/.test(t)).map((t) => t.split(' to win')[0]), [team], 'tapped "' + label + '"');
      P.tap(P.els.sheetIn, 'Save position'); await P.drain();
      const x = P.read('journal')[0]; const why = JSON.stringify({ flip, focus, team, tapped: label, saved: x && [x.name, x.ticker, x.price] });
      assert.ok(x, 'nothing saved: ' + why + ' ' + P.els.toast.textContent);
      assert.deepStrictEqual([x.name, x.ticker, x.price], team === 'Denver' ? ['Denver', DEN, 0.27] : ['Kansas City', KC, 0.74], why);
      assert.ok(label.indexOf(Math.round(x.price * 100) + '¢') > 0, 'the price on the button is the price that was saved: ' + why);
      const rules = P.read('rules'); assert.ok(rules.length >= 1 && rules.every((r) => r.ticker === x.ticker && r.pos === x.id && r.name === team), 'its alert is on another team: ' + JSON.stringify(rules.map((r) => [r.name, r.ticker])));
    }
    // the buttons keep their places and follow the prices while a box has the focus
    let P = await gamePage(); pickDenver(P); P.els.actTrade.click(); const order = () => P.els.sheetIn.all.filter((e) => e.tagName === 'BUTTON' && / to win/.test(e.textContent)).map((e) => e.textContent);
    assert.deepStrictEqual(order(), ['Denver to win · 27¢', 'Kansas City to win · 74¢']); P.inputs(P.els.sheetIn)[0].focus();
    P.now += 12000; P.set({ flip: true, denBid: 0.43, denAsk: 0.44, kcBid: 0.55, kcAsk: 0.57 }); await P.wake();
    assert.deepStrictEqual(order(), ['Denver to win · 44¢', 'Kansas City to win · 57¢'], 'a button moved, or kept an old price beside the new one in the box');
    assert.strictEqual(String(P.inputs(P.els.sheetIn)[0].value), '44');
    // a market that is no longer listed: said on its button, not pickable, and nothing is saved against whatever replaced it
    P = await gamePage(); pickDenver(P); P.els.actTrade.click(); P.inputs(P.els.sheetIn)[0].focus(); P.now += 12000; P.set({ gone: 'KC' }); await P.wake();
    const goneB = P.button(P.els.sheetIn, /^Kansas City to win/); assert.ok(goneB && /not listed now/.test(goneB.textContent), order().join(' | ')); goneB.click();
    assert.ok(/That market has gone/.test(P.els.toast.textContent), P.els.toast.textContent); assert.deepStrictEqual(P.pressed(P.els.sheetIn).filter((t) => / to win/.test(t)), ['Denver to win · 27¢'], 'the pick did not change');
    P.tap(P.els.sheetIn, 'Save position'); await P.drain(); assert.strictEqual(P.read('journal')[0].ticker, DEN, 'the market that was open all along is still the one saved');
    // and when the market the sheet is ON has gone, Save asks for a new choice
    P = await gamePage({ flip: true }); P.els.calcSide.children.find((e) => /Kansas/.test(e.textContent)).click(); P.els.actTrade.click(); P.now += 12000; P.set({ flip: true, gone: 'KC' }); await P.wake();
    P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal').length, 0); assert.ok(/That market has gone/.test(P.els.toast.textContent), P.els.toast.textContent);
  });

  // ================================================================== H2: a change behind the sheet is confirmed on its own
  await check('H2 position sheet: a total that changed behind the sheet is owed one confirmation, and typing in another box does not give it. With 100 at 27¢ on the screen for $28.38, the fee doubles; the target is then edited: the warning stays, the first Save stores nothing and names $28.38 and $29.76, and the second stores $29.76 (one tap used to store it). A change that goes back before anything is done is owed nothing. 1.9 contracts is refused, not saved as 1', async () => {
    let P = await gamePage(); pickDenver(P); P.els.actTrade.click(); P.type(P.inputs(P.els.sheetIn)[1], 100);
    assert.ok(/\$28\.38 in all/.test(P.els.sheetIn.textContent)); P.now += 12000; P.set({ feeMult: 2 }); await P.wake();
    P.type(P.inputs(P.els.sheetIn)[2], 91);                                           // an edit that has nothing to do with the total
    assert.ok(/Save will show the new total first/.test(P.els.sheetIn.textContent), 'the warning went away when another box was typed in');
    P.tap(P.els.sheetIn, 'Save position');
    assert.strictEqual(P.read('journal').length, 0, 'stored ' + JSON.stringify(P.read('journal').map((x) => x.cost)) + ' on the first tap');
    assert.ok(/The total has changed/.test(P.els.toast.textContent) && /\$28\.38/.test(P.els.toast.textContent) && /\$29\.76/.test(P.els.toast.textContent), P.els.toast.textContent);
    P.tap(P.els.sheetIn, 'Save position'); let x = P.read('journal')[0]; assert.ok(x); assert.deepStrictEqual([Math.round(x.cost * 100), x.target, x.qty, x.fm], [2976, 0.91, 100, 2]);
    // the size is changed after the fee moved: still one confirmation, worded for the numbers in the boxes now
    P = await gamePage(); pickDenver(P); P.els.actTrade.click(); P.type(P.inputs(P.els.sheetIn)[1], 100); P.now += 12000; P.set({ feeMult: 2 }); await P.wake();
    P.type(P.inputs(P.els.sheetIn)[1], 50); P.tap(P.els.sheetIn, 'Save position');
    assert.strictEqual(P.read('journal').length, 0); assert.ok(/Check the total/.test(P.els.toast.textContent) && /\$14\.88 in all/.test(P.els.toast.textContent) && !/28\.38/.test(P.els.toast.textContent), P.els.toast.textContent);
    P.tap(P.els.sheetIn, 'Save position'); x = P.read('journal')[0]; assert.deepStrictEqual([x.qty, Math.round(x.cost * 100)], [50, 1488]);
    // control: the fee goes up and comes back before the person does anything. Nothing is owed, one tap saves.
    P = await gamePage(); pickDenver(P); P.els.actTrade.click(); P.type(P.inputs(P.els.sheetIn)[1], 100); P.now += 12000; P.set({ feeMult: 2 }); await P.wake(); P.now += 12000; P.set({ feeMult: 1 }); await P.wake();
    assert.ok(!/Save will show the new total first/.test(P.els.sheetIn.textContent), P.els.sheetIn.textContent); P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(Math.round(P.read('journal')[0].cost * 100), 2838);
    // control: nothing changes behind the sheet, the target is edited, one tap saves
    P = await gamePage(); pickDenver(P); P.els.actTrade.click(); P.type(P.inputs(P.els.sheetIn)[1], 100); P.type(P.inputs(P.els.sheetIn)[2], 91); P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal')[0].target, 0.91);
    // contracts are whole
    P = await gamePage(); pickDenver(P); P.els.actTrade.click(); P.type(P.inputs(P.els.sheetIn)[1], 1.9);
    assert.ok(/Enter a price and a number of contracts/.test(P.els.sheetIn.textContent), 'the sheet priced 1.9 contracts: ' + P.els.sheetIn.textContent);
    P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal').length, 0, '1.9 contracts was saved as ' + JSON.stringify(P.read('journal').map((y) => y.qty))); assert.ok(/Check the numbers/.test(P.els.toast.textContent), P.els.toast.textContent);
    P.type(P.inputs(P.els.sheetIn)[1], 2); P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal')[0].qty, 2, 'control: a whole number is saved');
  });

  await check('H2 Positions: the price on the sale button is the price that is stored. A 25.6¢ bid reads "Mark sold at 25.6¢" and stores 0.256 (it read 26¢); a 26¢ bid still reads 26¢. H1: a holding that names its Polymarket outcome is not priced from another outcome of the same market, and the servers hand the outcome ids on in team order', async () => {
    for (const [bid, label] of [[0.256, '25.6¢'], [0.26, '26¢']]) {
      const P = await gamePage({ denBid: bid, denAsk: 0.27, bidSize: 500 }, { mem: mem([HOLD], []) }); await P.go('#positions');
      assert.ok(new RegExp('Sell price ' + label.replace('.', '\\.')).test(P.els.pOpen.textContent), P.els.pOpen.textContent);
      P.tap(P.els.pOpen, 'Mark sold at ' + label); const x = P.read('journal')[0];
      assert.deepStrictEqual([x.status, x.exit], ['sold', bid]); assert.ok(new RegExp('Sold at ' + label.replace('.', '\\.')).test(P.els.pDone ? P.els.pDone.textContent : P.els.positionsView.textContent + ' ' + Object.values(P.els).map((e) => e.textContent).join(' ')), 'the closed line rounds the price again');
    }
    // the outcome id: Denver's holding against a market whose first outcome is now Kansas City's
    const pm = (tokens) => (P) => ({ slug: 'nfl-den-kc-2026-12-28', cond: 'c1', price: [0.815, 0.185], bid: [0.81, 0.18], tokens, at: P.now });
    const hold = Object.assign({}, HOLD, { venue: 'polymarket', cond: 'c1', token: 'tok-den', fee: 0, cost: 50, target: null });
    let P = await gamePage({ pm: pm(['tok-kc', 'tok-den']) }, { mem: mem([hold], []) }); await P.go('#positions'); await P.drain();
    assert.ok(!/Mark sold at/.test(P.els.pOpen.textContent) && /different market from the one you hold/.test(P.els.pOpen.textContent), 'a Denver holding was offered Kansas City\'s 81¢: ' + P.els.pOpen.textContent);
    P = await gamePage({ pm: pm(['tok-den', 'tok-kc']) }, { mem: mem([hold], []) }); await P.go('#positions'); await P.drain();
    assert.ok(/81¢/.test(P.els.pOpen.textContent) && !/different market/.test(P.els.pOpen.textContent), 'control: the same outcome is priced: ' + P.els.pOpen.textContent);
    P = await gamePage({ pm: pm(['tok-kc', 'tok-den']) }, { mem: mem([Object.assign({}, hold, { token: undefined })], []) }); await P.go('#positions'); await P.drain();
    assert.ok(/81¢/.test(P.els.pOpen.textContent), 'control: a holding saved before outcome ids were kept is priced as before');
    // the server side: Polymarket lists Kansas City first, the page lists Denver first
    const g = { event: EV, day: '20261228', a: { code: 'DEN', name: 'Broncos', full: 'Denver Broncos' }, b: { code: 'KC', name: 'Chiefs', full: 'Kansas City Chiefs' } };
    await withLibs({ now: () => 1798000200000, getJson: async () => [{ slug: 'nfl-kc-den-2026-12-28', title: 'Chiefs vs. Broncos', markets: [{ slug: 'nfl-kc-den-2026-12-28', sportsMarketType: 'moneyline', conditionId: 'c1', outcomes: '["Chiefs","Broncos"]', outcomePrices: '["0.81","0.19"]', clobTokenIds: '["tok-kc","tok-den"]', bestBid: 0.81, bestAsk: 0.82, volume: 10 }] }] },
      async (lib) => { const L = { key: 'nfl', pm: 'nfl' }; const out = await lib('sports').polyGame(L, g);
        assert.ok(out && out.matched, 'the fixture did not find the market: ' + JSON.stringify(out));
        assert.deepStrictEqual(out.tokens, ['tok-den', 'tok-kc'], 'the ids were left in Polymarket\'s order beside prices in ours'); assert.deepStrictEqual(out.bid, [0.18, 0.81]); });
    assert.ok(/tokens: turn\(raw\.tokens\)/.test(read('lib/sports.js')) && /pm: pm \? \{ price: pm\.price, bid: pm\.bid \|\| null, cond: pm\.cond, tokens: /.test(read('lib/sports.js')) && /polymarket: pm \? \{ slug: pm\.slug, cond: pm\.cond \|\| null, tokens: /.test(read('lib/detail.js')), 'the game page and the tennis page both pass the outcome ids on');
  });

  // ================================================================== H3: a position's alerts, all of them, until the logger confirms
  await check('H3 an alert reached on the screen is still the position\'s to switch off. The page sees 81¢ against an 80¢ target between two of the logger\'s samples, which see 53¢. Selling, deleting, or raising the target to 90¢ then leaves nothing armed at 80¢ on the logger (it stayed armed in all three, beside the new 90¢, and was pushed at the next 81¢). The same for a stop, and for a position closed in another tab', async () => {
    if (!sqlite) return;
    for (const act of ['sell', 'delete', 'raise', 'other tab', 'stop', 'control']) {
      const stop = act === 'stop'; const { S, shared } = await linked('h3hit' + act, stop ? { op: 'bid<=', price: 0.3 } : null); try {
        if (stop) { const J = JSON.parse(shared['ce-journal']); J[0].target = null; J[0].stop = 0.3; shared['ce-journal'] = JSON.stringify(J); }
        const P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.go('#positions');
        const tick = async () => { const t = [...P.intervals.values()].find((x) => x.ms === 30000); assert.ok(t, 'the page checks its alerts every 30 seconds'); t.f(); await P.drain(); };
        if (act !== 'control') {                                                     // the page sees the level touched; the logger does not
          S.clock += 30000; P.now = S.clock; P.set(stop ? { denBid: 0.29, denAsk: 0.31 } : { denBid: 0.81, denAsk: 0.83 }); await tick();
          assert.ok(P.read('rules')[0].fired, 'the fixture did not reach the level on the page'); assert.strictEqual((await listed(S))[0].fired, null, 'and the logger has not seen it');
        }
        S.clock += 30000; P.now = S.clock; P.set({ denBid: 0.53, denAsk: 0.55 }); S.kalshi[DEN] = S.q(0.53, 0.55); await S.run(); await P.go('#alerts'); await P.go('#positions');
        if (act === 'raise') { P.tap(P.els.pOpen, 'Edit target and stop'); P.type(P.inputs(P.els.sheetIn)[0], 90); P.tap(P.els.sheetIn, 'Save'); }
        else if (act === 'delete') { P.tap(P.els.pOpen, 'Delete'); P.tap(P.els.pOpen, 'Tap again to delete'); }
        else if (act === 'other tab') { const B = await gamePage({ denBid: 0.53, denAsk: 0.55 }, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await B.go('#positions'); B.tap(B.els.pOpen, 'Lost'); await B.drain(); await P.go('#alerts'); await P.go('#positions'); }
        else P.tap(P.els.pOpen, 'Mark sold at 53¢');
        await P.drain();
        assert.deepStrictEqual((await armed(S)).map((r) => r.price), act === 'raise' ? [0.9] : [], act + ': left armed on the logger');
        assert.strictEqual(P.read('rules').filter((r) => !r.fired && !r.retire).length, act === 'raise' ? 1 : 0);
        S.clock += 60000; S.kalshi[DEN] = stop ? S.q(0.29, 0.31) : S.q(0.81, 0.83); await S.run();     // the old level is touched again
        assert.strictEqual(S.pushes.length, 0, act + ': the phone was pushed an alert for a level the position no longer has');
      } finally { S.done(); }
    }
  });

  await check('H3 what the page says while the logger has not answered. Deleting a position asks for its alert to be switched off and says so; with the logger refusing (503), with the phone\'s subscription unreadable for a moment, or with the list of removals unsaveable, it never says "removed", it says the alert is still on, the removal stays on record, and it is finished the next time the app opens (it was forgotten, and the alert fired later). A price edit the logger refuses says "not confirmed", not "Alerts updated" or "Alert on"', async () => {
    if (!sqlite) return;
    for (const fault of ['none', 'logger 503', 'lookup fails', 'removals not saved', 'removals not saved and 503']) {
      const { S, shared } = await linked('h3say' + fault); try {
        const P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.go('#positions');
        if (/503/.test(fault)) P.logFail = (p) => p === '/rules/delete' || p === '/rules';
        if (fault === 'lookup fails') P.view.navigator.serviceWorker.getRegistration = async () => { throw new Error('not now'); };
        if (/removals not saved/.test(fault)) P.failStore['ce-rules-gone'] = true;
        P.tap(P.els.pOpen, 'Delete'); P.tap(P.els.pOpen, 'Tap again to delete'); const first = P.els.toast.textContent; await P.drain(); const later = P.els.toast.textContent;
        assert.ok(/is being switched off/.test(first) && !/removed/.test(first), 'at the tap: ' + first);
        const still = (await armed(S)).length; const bad = fault === 'logger 503' || fault === 'lookup fails' || fault === 'removals not saved and 503';
        assert.strictEqual(still, bad ? 1 : 0, fault);
        if (bad) { assert.ok(/An alert is still on/.test(later) && /still armed/.test(later), fault + ': ' + later);
          await P.go('#alerts'); assert.ok(/not been confirmed off|Removed here, not confirmed/.test(P.els.rList.textContent), 'Alerts does not show that a removal is owed: ' + P.els.rList.textContent); }
        else assert.strictEqual(later, first, 'no second banner when it worked');
        if (fault === 'removals not saved and 503') { const kept = P.read('rules'); assert.ok(kept.length === 1 && kept[0].retire && kept[0].paused, 'the removal is carried on the alert itself: ' + JSON.stringify(kept)); assert.ok(/Removed here, not confirmed/.test(P.els.rList.textContent) && !P.button(P.els.rList, 'Resume'), P.els.rList.textContent); }
        // the app is opened again, with nothing wrong: what was owed is finished without anyone opening Alerts
        const B = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock + 60000 }); await B.drain();
        assert.strictEqual((await armed(S)).length, 0, fault + ': the alert outlived its position'); assert.strictEqual(B.read('rules').length, 0); assert.deepStrictEqual(JSON.parse(B.mem['ce-rules-gone'] || '{}'), {});
        S.clock += 120000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); assert.strictEqual(S.pushes.length, 0, fault + ': pushed for a deleted position');
      } finally { S.done(); }
    }
    // between the two taps of Delete the list is not rebuilt: a refresh or an answer arriving then must not disarm it
    { const { S, shared } = await linked('h3twotap'); try {
      const P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.go('#positions'); P.tap(P.els.pOpen, 'Delete');
      P.now += 1500; await P.wake(); await P.drain();                                 // prices are refreshed and the alert list is compared with the logger's
      assert.ok(P.button(P.els.pOpen, 'Tap again to delete'), 'the button went back to "Delete" under the second tap: ' + P.els.pOpen.all.filter((e) => e.tagName === 'BUTTON').map((e) => e.textContent).join(' | '));
      P.tap(P.els.pOpen, 'Tap again to delete'); await P.drain(); assert.strictEqual(P.read('journal').length, 0); assert.strictEqual((await armed(S)).length, 0);
    } finally { S.done(); } }
    // a price edit
    for (const down of [true, false]) {
      const { S, shared } = await linked('h3edit' + down); try {
        const P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.go('#positions'); if (down) P.logFail = (p) => p === '/rules';
        P.tap(P.els.pOpen, 'Edit target and stop'); P.type(P.inputs(P.els.sheetIn)[0], 90); P.tap(P.els.sheetIn, 'Save');
        assert.ok(/Its alerts are being updated/.test(P.els.toast.textContent) && !/Alerts updated/.test(P.els.toast.textContent), P.els.toast.textContent); assert.ok(/Alert saving/.test(P.els.pOpen.textContent) && !/Alert on/.test(P.els.pOpen.textContent), 'before the logger has answered: ' + P.els.pOpen.textContent);
        await P.drain(); const at = (await armed(S))[0].price;
        if (down) { assert.strictEqual(at, 0.8); assert.ok(/Alert not confirmed/.test(P.els.toast.textContent) && /as it was before your change/.test(P.els.toast.textContent), P.els.toast.textContent); assert.ok(/Alert not confirmed/.test(P.els.pOpen.textContent) && !/Alert on/.test(P.els.pOpen.textContent), P.els.pOpen.textContent);
          P.logFail = null; await P.go('#alerts'); await P.go('#positions'); await P.drain(); assert.strictEqual((await armed(S))[0].price, 0.9, 'and it is sent again when Alerts is opened'); assert.ok(/Alert on/.test(P.els.pOpen.textContent), P.els.pOpen.textContent); }
        else { assert.strictEqual(at, 0.9); assert.ok(/Alert on/.test(P.els.pOpen.textContent), 'control: confirmed, and the card says so without being reopened: ' + P.els.pOpen.textContent); }
      } finally { S.done(); }
    }
  });

  // ================================================================== M3: signing off, until the logger has confirmed it
  await check('M3 Turn off: the browser gives the address up and the logger then refuses (503). The panel says the logger has not confirmed it, the second tap sends the sign-off again (it used to say "Alerts are off for this phone" and send nothing, and the logger kept the sign-up and its alert), and so does opening the app again. A sign-off is never sent for the address the phone is using now', async () => {
    if (!sqlite) return;
    for (const how of ['second tap', 'reopen', 'control']) {
      const { S, shared } = await linked('m3off' + how); try {
        let P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.go('#alerts'); let sent = 0;
        P.logFail = (p) => p === '/unsubscribe' && ++sent === 1 && how !== 'control';
        P.tap(P.els.pBox, 'Turn off'); await P.drain();
        assert.strictEqual(P.endpoint, null, 'the browser gave the address up');
        if (how === 'control') { assert.ok(/Alerts are off for this phone/.test(P.els.pBox.textContent) && !/has not confirmed/.test(P.els.pBox.textContent), P.els.pBox.textContent); assert.strictEqual((await S.post('/rules/list', { endpoint: PHONE })).status, 403); assert.ok(!shared['ce-signoff'], 'nothing is left owed'); continue; }
        assert.ok(/has not confirmed it/.test(P.els.pBox.textContent) && !/Alerts are off for this phone\./.test(P.els.pBox.textContent), 'after the refusal: ' + P.els.pBox.textContent);
        assert.strictEqual((await S.post('/rules/list', { endpoint: PHONE })).status, 200, 'the fixture: the logger still has the sign-up'); assert.ok(JSON.parse(shared['ce-signoff']).endpoint === PHONE, 'the address is on record');
        if (how === 'second tap') { P.tap(P.els.pBox, 'Turn off'); await P.drain(); assert.strictEqual(sent, 2, 'the second tap sent nothing'); assert.ok(/Alerts are off for this phone/.test(P.els.pBox.textContent) && !/has not confirmed/.test(P.els.pBox.textContent), P.els.pBox.textContent); }
        else { P = await gamePage({}, { mem: shared, log: S, endpoint: null, now: S.clock + 60000 }); await P.drain(); }
        assert.strictEqual((await S.post('/rules/list', { endpoint: PHONE })).status, 403, how + ': the logger still has the sign-up'); assert.ok(!shared['ce-signoff'], 'and nothing is left owed');
        S.clock += 120000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); assert.strictEqual(S.pushes.length, 0);
      } finally { S.done(); }
    }
    // an old sign-off on record, and the phone is signed up again on the same address: it is dropped, not sent
    const { S, shared } = await linked('m3same'); try {
      shared['ce-signoff'] = JSON.stringify({ endpoint: PHONE, t: S.now() - 600 });
      const P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.go('#alerts'); await P.drain();
      assert.ok(P.calls.indexOf('logger:/unsubscribe') < 0, 'a sign-off was sent for the address in use'); assert.strictEqual((await armed(S)).length, 1); assert.ok(!shared['ce-signoff']);
    } finally { S.done(); }
  });

  // ================================================================== M3: a late answer is about the sign-up it was sent for
  const gate = () => { let open; let reached; const there = new Promise((r) => { reached = r; }); const go = new Promise((r) => { open = r; }); return { open, there, wait: async () => { reached(); await go; } }; };
  await check('M3 the logger: a "410 gone" that arrives after the phone has signed up again removes nothing of the new sign-up (it removed the sign-up and its alert); a research choice that was let in before the phone signed up again is not applied to the new sign-up (it opted it in); with no new sign-up both do what they always did. And /status carries no database or provider wording anywhere in it', async () => {
    if (!sqlite) return;
    for (const again of [true, false]) {
      const S = await logger('m3gone' + again); try {
        await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/rules', { endpoint: PHONE, id: 'old', rev: S.clock, ticker: TK(1), title: 'A', op: 'bid>=', price: 0.8 });
        S.kalshi[TK(1)] = S.q(0.81, 0.83); const g = gate(); S.hooks.onPush = () => g.wait(); S.pushStatus = 410;      // the push service will say this address is gone, slowly
        const run = S.run(); await g.there;
        if (again) { await S.post('/unsubscribe', { endpoint: PHONE }); assert.strictEqual((await S.post('/subscribe', { endpoint: PHONE })).status, 200);
          assert.strictEqual((await S.post('/rules', { endpoint: PHONE, id: 'new', rev: S.clock + 1, ticker: TK(2), title: 'B', op: 'bid>=', price: 0.9 })).status, 200); }
        S.hooks.onPush = null; g.open(); await run;
        const r = await S.post('/rules/list', { endpoint: PHONE });
        if (again) { assert.strictEqual(r.status, 200, 'the old sign-up\'s 410 removed the new sign-up'); assert.deepStrictEqual(r.body.rules.map((x) => x.id), ['new']); }
        else assert.strictEqual(r.status, 403, 'control: with no new sign-up, a 410 still removes the phone');
      } finally { S.done(); }
      const S2 = await logger('m3pref' + again); try {
        await S2.run(); await S2.post('/subscribe', { endpoint: PHONE }); const g = gate(); const prep = S2.env.DB.prepare;
        S2.env.DB.prepare = (sql) => { const st = prep(sql); if (!/^UPDATE subs SET research/.test(sql)) return st; return { bind: (...a) => { const b = st.bind(...a); return { run: async () => { await g.wait(); return b.run(); } }; } }; };
        const ask = S2.post('/prefs', { endpoint: PHONE, research: true }); await g.there;
        if (again) { await S2.post('/unsubscribe', { endpoint: PHONE }); await S2.post('/subscribe', { endpoint: PHONE }); }
        g.open(); const ans = await ask; S2.env.DB.prepare = prep;
        const now = (await S2.post('/rules/list', { endpoint: PHONE })).body.research;
        if (again) { assert.strictEqual(now, false, 'a choice made for the old sign-up opted the new one in'); assert.strictEqual(ans.status, 403); }
        else { assert.strictEqual(now, true, 'control'); assert.strictEqual(ans.status, 200); }
      } finally { S2.done(); }
    }
    // the same for a test push: its "gone" is about the sign-up it was sent to
    for (const again of [true, false]) { const S = await logger('m3test' + again); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const g = gate(); S.hooks.onPush = () => g.wait(); S.pushStatus = 410;
      const test = S.post('/test', { endpoint: PHONE }); await g.there;
      if (again) { await S.post('/unsubscribe', { endpoint: PHONE }); await S.post('/subscribe', { endpoint: PHONE }); }
      S.hooks.onPush = null; g.open(); await test;
      assert.strictEqual((await S.post('/rules/list', { endpoint: PHONE })).status, again ? 200 : 403, again ? 'a test sent to the old sign-up removed the new one' : 'control');
    } finally { S.done(); } }
    // /status: whatever fails, and wherever in the run's note the message lands
    const S = await logger('m3status', { env: { EVERY: '1' } }); try {
      await S.run(); const ev = 'KXNBAGAME-26DEC28BOSNYK';
      S.app['/api/sports'] = { t: S.now(), games: [{ lg: 'nba', event: ev, state: 'live', start: S.now() - 600, a: 'BOS', b: 'NYK', an: 'Boston', bn: 'New York', at: ev + '-BOS', bt: ev + '-NYK', ab: 0.5, aa: 0.52, bb: 0.48, ba: 0.5, sa: 10, sb: 8, period: 1, clock: 500, pv: 0.6 }], inj: [], teams: [], feeds: {} };
      S.hooks.failBatch = (list) => list.some((x) => /UPDATE gsnaps SET pre/.test(x.sql)); const note = await S.run(); S.hooks.failBatch = null;
      assert.ok(note.signals && note.signals.inputError, 'the fixture did not fail the input write: ' + JSON.stringify(note.signals));
      const pub = JSON.stringify((await S.get('/status')).last || {});
      assert.ok(!/D1|batch failed|storage temporarily|SQLITE/i.test(pub), 'the database\'s own words are on the public page: ' + pub.slice(0, 400)); assert.ok(/failed \(details are in the logger's own log\)/.test(pub), pub.slice(0, 300));
    } finally { S.done(); }
  });

  // ================================================================== H4: nothing shared stands between a price and the phone
  await check('H4 the run: the bookkeeping is not allowed to stop the personal price check. In the one minute a bid is at 81¢, the write of the "health", "busy" or "board_t" record fails: the phone\'s 80¢ alert still fires that minute (the run ended before it was looked at), the run says which record it could not keep, and a failed read of one does not stop it either', async () => {
    if (!sqlite) return;
    for (const key of ['health', 'busy', 'board_t', 'last', 'read board_t', null]) {
      const S = await logger('h4book' + key, { env: { EVERY: '1' } }); try {
        const ev = 'KXNBAGAME-26DEC28BOSNYK'; const games = () => ({ t: S.now(), games: [{ lg: 'nba', event: ev, state: 'live', start: S.now() - 600, a: 'BOS', b: 'NYK', an: 'Boston', bn: 'New York', at: ev + '-BOS', bt: ev + '-NYK', ab: 0.5, aa: 0.52, bb: 0.48, ba: 0.5, sa: 10, sb: 8, period: 1, clock: 500 }], inj: [], teams: [], feeds: {} });
        S.app['/api/sports'] = games(); await S.run(); await S.post('/subscribe', { endpoint: PHONE });
        await S.post('/rules', { endpoint: PHONE, id: 'r1', rev: S.clock, ticker: TK(1), title: 'A', op: 'bid>=', price: 0.8 });
        S.app['/api/sports'] = games(); S.kalshi[TK(1)] = S.q(0.81, 0.83); let hit = 0;
        if (key && /^read /.test(key)) S.hooks.failBind = (sql, a) => /^SELECT v FROM kv/.test(sql) && a[0] === key.slice(5) && ++hit > 0;
        else if (key) S.hooks.failBind = (sql, a) => /^INSERT INTO kv/.test(sql) && a[0] === key && ++hit > 0;
        const spike = (await S.run().catch((e) => ({ threw: String(e && e.message) }))) || { threw: 'the run ended without a result' }; S.hooks.failBind = null;
        if (key) assert.ok(hit > 0, 'the fixture did not fail the ' + key + ' record');
        assert.ok(spike.rules && spike.rules.fired === 1, (key || 'control') + ': the price check did not run: ' + JSON.stringify({ rules: spike.rules, shared: spike.sharedError, book: spike.bookFailed, threw: spike.threw }));
        if (key === 'health' || key === 'busy' || key === 'board_t') assert.deepStrictEqual(spike.bookFailed, [key], JSON.stringify(spike.bookFailed));
        if (key === null) assert.strictEqual(spike.bookFailed, undefined);
        S.kalshi[TK(1)] = S.q(0.53, 0.55); S.app['/api/sports'] = games(); await S.run();    // back under the level: that minute was the only chance
        assert.strictEqual(S.pushes.length, 1, (key || 'control') + ': the phone was not told'); assert.strictEqual((await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((n) => n.mine).length, 1);
      } finally { S.done(); }
    }
  });

  await check('H4 an alert that runs out is not called "market closed". After four days with its market still open and trading, an 80¢ alert is retired as expired (-2), the page says "Expired after 4 days" and offers to set it again; one whose market finished is still "Market closed first" (-1) with nothing to set again. Neither sends a push', async () => {
    if (!sqlite) return;
    for (const end of ['expired', 'finished']) {
      const S = await logger('h4age' + end); try {
        await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const rr = Object.assign({}, RULE, { remote: true, created: S.now(), rev: S.clock });
        await S.post('/rules', { endpoint: PHONE, id: 'r1', rev: rr.rev, ticker: DEN, title: 't', op: 'bid>=', price: 0.8 });
        S.kalshi[DEN] = S.q(0.53, 0.55); S.clock += (4 * 86400 - 120) * 1000; await S.run(); assert.strictEqual((await listed(S))[0].fired, null, 'two minutes short of four days: still armed');
        if (end === 'expired') { S.clock += 180000; S.kalshi[DEN] = S.q(0.81, 0.83); } else { S.clock += 60000; S.kalshi[DEN] = Object.assign({ status: 'finalized', result: 'no' }, S.q(0.01, 0.02)); }
        await S.run(); assert.strictEqual((await listed(S))[0].fired, end === 'expired' ? -2 : -1); assert.strictEqual(S.pushes.length, 0);
        const P = await gamePage({}, { mem: mem([], [rr]), log: S, endpoint: PHONE, now: S.clock }); await P.go('#alerts'); await P.drain(); const text = P.els.rList.textContent;
        if (end === 'expired') { assert.ok(/Expired after 4 days/.test(text) && !/Market closed first/.test(text), text); assert.ok(P.button(P.els.rList, 'Set again'), 'an alert that only ran out can be set again');
          P.now = S.clock; P.tap(P.els.rList, 'Set again'); await P.drain(); assert.deepStrictEqual((await armed(S)).map((r) => r.price), [0.8], 'set again, it is armed on the logger again');
          S.clock += 60000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); assert.strictEqual(S.pushes.length, 1, 'and fires at the next 81¢'); }
        else { assert.ok(/Market closed first/.test(text) && !/Expired/.test(text), text); assert.strictEqual(P.button(P.els.rList, 'Set again'), null); }
      } finally { S.done(); }
    }
  });

  await check('H4 what did not fit is shown without waiting for something else to happen. Four wallet notes land in one minute and nothing follows: the phone shows three, reports them, and is woken once more for the fourth (it was never shown). Three notes, or a fourth that is a research alert the phone did not ask for, wake nobody again', async () => {
    if (!sqlite) return;
    for (const [n, extra, wakes] of [[4, null, 2], [3, null, 1], [3, 'signal', 1]]) {
      const S = await logger('h4burst' + n + extra); try {
        await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const put = S.db.prepare('INSERT INTO notes (id, t, kind, research, body) VALUES (?,?,?,?,?)');
        for (let i = 0; i < n; i++) put.run('w-' + i, S.now(), 'whale', 0, JSON.stringify({ id: 'w-' + i, kind: 'whale', t: S.now(), title: 'Wallet note ' + i, body: 'x' }));
        if (extra) put.run('s-1', S.now(), 'signal', 1, JSON.stringify({ id: 's-1', kind: 'signal', t: S.now(), title: 'Paper test', body: 'x' }));
        const shown = []; let seen = 0;
        for (let minute = 0; minute < 6; minute++) { await S.run(); S.clock += 60000;
          while (seen < S.pushes.length) { seen++; const notes = (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((x) => !x.mine).slice(0, 3); if (notes.length) { shown.push(...notes.map((x) => x.id)); await S.post('/ack', { endpoint: PHONE, ids: notes.map((x) => x.id) }); } } }
        assert.deepStrictEqual([shown.slice().sort(), S.pushes.length], [Array.from({ length: n }, (_, i) => 'w-' + i), wakes], JSON.stringify({ n, extra, shown, wakes: S.pushes.length }));
      } finally { S.done(); }
    }
  });

  // ================================================================== H5: off the report means nobody on it is him
  await check('H5 injuries: a player is cleared when the report no longer lists him, not when he stops being "key". The quarterback is still Out, but drops out of the key list (the scoreboard came back without its leaders, or his entry lost its position or its first name): nobody is told he is off the report (two scans later the phone was). The app sends every name the report lists for each team; a namesake does not keep him on, and an empty section still clears him', async () => {
    const GAME = 'KXNFLGAME-26DEC28DENKC'; const t0 = 1798000200; const iso = (s) => new Date(s * 1000).toISOString();
    // the app's side: the roster is everybody listed, the key list is not
    const mk = (code) => ({ event_ticker: GAME, ticker: GAME + '-' + code, status: 'active', result: '', yes_sub_title: code, yes_bid_dollars: 0.49, yes_ask_dollars: 0.51, yes_bid_size_fp: '100.00', yes_ask_size_fp: '100.00', occurrence_datetime: iso(t0 + 14400) });
    const man = (name, pos, team) => ({ athlete: Object.assign({ displayName: name, team: { abbreviation: team } }, pos ? { position: { abbreviation: pos } } : {}), date: iso(t0), status: 'Out' });
    const reports = { both: [{ abbreviation: 'DEN', injuries: [man('Quinn Denver', 'QB', 'DEN'), man('Lon Snapper', 'LS', 'DEN')] }], noPos: [{ abbreviation: 'DEN', injuries: [man('Quinn Denver', null, 'DEN')] }], moved: [{ abbreviation: 'DEN', injuries: [man('Quinn Denver', 'QB', 'LAR')] }] };
    const got = {};
    for (const k of Object.keys(reports)) await withLibs({ now: () => t0 * 1000, kget: async (u, q) => (u === '/markets' && q && q.series_ticker === 'KXNFLGAME' ? { markets: [mk('DEN'), mk('KC')] } : { markets: [], trades: [] }), getJson: async (url) => (/nfl\/injuries/.test(String(url)) ? { injuries: reports[k] } : {}) },
      async (lib) => { const sp = await lib('sports').watch(); got[k] = { key: (sp.inj || []).filter((i) => i.team === 'DEN').map((i) => i.name), roster: (sp.roster || {})['nfl|DEN'], covered: (sp.covered || []).indexOf('nfl|DEN') >= 0 }; });
    assert.deepStrictEqual(got.both.roster, ['Quinn Denver', 'Lon Snapper'], 'every name the report lists goes to the logger'); assert.deepStrictEqual(got.both.key, ['Quinn Denver'], 'the key list is still only the players worth a note');
    assert.deepStrictEqual([got.noPos.key, got.noPos.roster], [[], ['Quinn Denver']], 'without his position he is not key, and he is still on the roster');
    assert.strictEqual(got.moved.covered, false, 'a player filed under another team\'s name: that section clears nobody');
    if (!sqlite) return;
    // the logger's side
    const id = 'nfl|DEN|quinndenver'; const out = (S) => ({ id, t: S.now(), lg: 'nfl', team: 'DEN', teamName: 'Denver', event: GAME, start: S.now() + 7200, name: 'Quinn Denver', tag: 'Out', part: 'QB', lo: 4, hi: 6, why: 'starting quarterback', mid: 0.5, vs: 'Kansas City' });
    for (const [what, roster, cleared] of [['still listed in full', ['Quinn Denver'], false], ['surname only', ['Denver'], false], ['an initial', ['Q. Denver'], false], ['a namesake', ['Other Denver', 'Lon Snapper'], true], ['nobody listed', [], true], ['an app build that sends no roster', undefined, true]]) {
      const S = await logger('h5' + what, { env: { EVERY: '1' } }); try {
        const feed = (inj) => { S.app['/api/sports'] = Object.assign({ t: S.now(), games: [{ lg: 'nfl', event: GAME, state: 'upcoming', start: S.now() + 7200, a: 'DEN', b: 'KC', an: 'Denver', bn: 'Kansas City', at: GAME + '-DEN', bt: GAME + '-KC', ab: 0.49, aa: 0.51, bb: 0.49, ba: 0.51 }], inj, teams: ['nfl|DEN', 'nfl|KC'], covered: ['nfl|DEN', 'nfl|KC'], feeds: { nfl: true } }, roster === undefined ? {} : { roster: { 'nfl|DEN': inj.length ? ['Quinn Denver'] : roster, 'nfl|KC': [] } }); S.app['/api/alerts'] = { alerts: [] }; };
        feed([]); await S.run(); await S.post('/subscribe', { endpoint: PHONE });
        S.clock += 60000; feed([out(S)]); await S.run();                              // he is ruled out
        for (let i = 0; i < 4; i++) { S.clock += 60000; feed([]); const n = await S.run(); assert.ok(!n.sharedError, n.sharedError); }      // ...and then is no longer in the key list
        const off = S.all("SELECT name FROM injlog WHERE now = 'Off the report'").length; const told = (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((n) => /off the injury report/.test(n.title)).length;
        assert.deepStrictEqual([off, told], cleared ? [1, 0] : [0, 0], what + ': ' + JSON.stringify({ off, told, kept: S.all('SELECT id, gone FROM inj') }));
      } finally { S.done(); }
    }
  });

  // ================================================================== H6: when was this true, and of which game
  await check('H6 tennis: a point score has to carry its own time. One stamped in the future, or with no time of its own, is not used however fresh the fetch (both were); a list of matches the logger is handed five minutes late, or a bid from before a paper trade was opened, closes nothing (an 81¢ bid from either was booked as the 80¢ target, +20.9¢); a current one still does', async () => {
    const now = 1798000200000; const m = { event: 'KXATPMATCH-26DEC28AB', state: 'set2', tour: 'ATP', a: { name: 'Arthur Able' }, b: { name: 'Bobby Brown' } }; const sets = [[6, 4], [0, 0]];
    const row = (t) => ({ p1: 'Arthur Able', p2: 'Bobby Brown', k1: 'able', k2: 'brown', tour: 'ATP', server: 1, points: ['0', '40'], games: [[6, 0], [4, 0]], t });
    const J = (t, fetched) => Core.pointsFor(m, [row(t)], sets, now, fetched === undefined ? new Date(now).toISOString() : fetched);
    assert.deepStrictEqual([J(new Date(now - 1000).toISOString()).points, J(new Date(now - 1000).toISOString()).why], [['0', '40'], null], 'control: a second old');
    assert.deepStrictEqual([J(new Date(now + 7200000).toISOString()).points, J(new Date(now + 7200000).toISOString()).why], [null, 'future'], 'two hours ahead of now was read as current');
    assert.deepStrictEqual([J(null).points, J(null).why, J(undefined).fresh], [null, 'no-time', false], 'a row with no time of its own was dated by the fetch');
    assert.strictEqual(J(new Date(now + 30000).toISOString()).points && J(new Date(now + 30000).toISOString()).points.join('-'), '0-40', 'half a minute of clock drift is not the future');
    if (!sqlite) return;
    const EVT = 'KXATPMATCH-26DEC28AB'; const TA = EVT + '-ABL'; const TB = EVT + '-BRO';
    for (const [what, scanAge, openedAgo, closes] of [['current', 5, 600, true], ['five minutes old', 300, 600, false], ['from before the trade was opened', 60, 30, false], ['no time on the list', null, 600, true]]) {
      const S = await logger('h6paper' + what, { env: { EVERY: '1' } }); try {
        await S.run(); S.clock += 60000;
        S.db.prepare("INSERT INTO signals (id, t, event, setup, lg, ticker, side, status, entry, target, deadline) VALUES ('t1', ?, ?, 'tennis_reprice', 'tennis', ?, 'a', 'open', 0.58, 0.8, ?)").run(S.now() - openedAgo, EVT, TA, S.now() + 3600);
        S.app['/api/scan'] = Object.assign({ matches: [{ event: EVT, state: 'set2', tour: 'ATP', a: { name: 'Arthur Able', ticker: TA, bid: 0.81, ask: 0.83, bidSize: 50 }, b: { name: 'Bobby Brown', ticker: TB, bid: 0.17, ask: 0.19, bidSize: 50 } }] }, scanAge === null ? {} : { asOf: new Date(S.clock - scanAge * 1000).toISOString() });
        S.kalshiDown = true;                                                          // Kalshi itself does not answer: the list is all there is
        const note = await S.run(); assert.ok(!note.brainError, note.brainError); const sg = S.one("SELECT status, exit FROM signals WHERE id = 't1'");
        assert.deepStrictEqual([sg.status, sg.exit], closes ? ['target', 0.8] : ['open', null], what + ': ' + JSON.stringify(sg));
        if (what === 'five minutes old') { assert.strictEqual(note.tennisStale, 300); assert.strictEqual(S.one('SELECT COUNT(*) n FROM snaps').n, 0, 'and its rows are not written as this minute\'s history'); }
      } finally { S.done(); }
    }
  });

  // ================================================================== H7: a print that cannot be read is not a print of nothing
  await check('H7 money flow: every trade on a tape is read whole or the tape is not used. Two sides trade $40,000 and $21,000 in ten minutes; take the size, the price or the time off the $21,000 print, give it a size that is not a number, or hand back a row for another market: no figure is given for either side (it was "$40,000 against $0", and two plans opened on it). Whole, it is 65.6%', async () => {
    const t0 = 1798000200; const g = { a: { ticker: 'KXNFLGAME-26DEC28DENKC-DEN' }, b: { ticker: 'KXNFLGAME-26DEC28DENKC-KC' } };
    const tr = (id, ago, n, o) => Object.assign({ trade_id: id, taker_outcome_side: 'yes', count_fp: String(n), yes_price_dollars: '0.50', no_price_dollars: '0.50', created_time: new Date((t0 - ago) * 1000).toISOString() }, o);
    const cases = { whole: (b) => b, 'no size': (b) => { delete b.count_fp; return b; }, 'no price': (b) => { delete b.yes_price_dollars; return b; }, 'no time': (b) => { delete b.created_time; return b; }, 'a size that is not a number': (b) => { b.count_fp = 'many'; return b; }, 'a size of zero': (b) => { b.count_fp = '0'; return b; },
      'a price of 100¢': (b) => { b.yes_price_dollars = '1.00'; return b; }, 'another market': (b) => { b.ticker = 'KXNFLGAME-26DEC28LARSF-SF'; return b; }, 'a time in the future': (b) => { b.created_time = new Date((t0 + 3600) * 1000).toISOString(); return b; }, 'named for its own market': (b) => { b.ticker = g.b.ticker; return b; } };
    for (const what of Object.keys(cases)) await withLibs({ now: () => t0 * 1000, kget: async (u, q) => (u === '/markets/trades' ? { trades: q.ticker === g.a.ticker ? [tr('a1', 50, 80000)] : [cases[what](tr('b1', 60, 42000))] } : { markets: [] }) }, async (lib) => {
      const f = await lib('ufc').flow(g, 600, 3); const whole = what === 'whole' || what === 'named for its own market';
      if (whole) assert.deepStrictEqual([f.m10.a, f.m10.b, f.complete], [40000, 21000, true], what); else assert.deepStrictEqual([f && f.m10, f && f.complete], [null, false], what + ': ' + JSON.stringify(f && f.m10)); });
    const U = require(path.join(root, 'lib', 'ufc.js')); const D = read('lib/detail.js');
    assert.strictEqual(U.fill({ count_fp: '10', yes_price_dollars: '0.40', taker_outcome_side: 'no', created_time: new Date(t0 * 1000).toISOString() }, 'T', t0).price, 0.6, 'a "no" taker with only the yes price: one minus it');
    assert.ok(/const f = fill\(t, tp\.ticker, now\); if \(!f\) \{ tp\.bad = true; tp\.complete = false; continue; \}/.test(D), 'tennis reads its tapes by the same rule');
  });

  await check('H6 tennis page: a server and point score that came from the point feed are checked again, by the server, against the score as it is now. 0-40 collected in one game and sent ten seconds later, when the set score has moved on to 0-1, is not applied to the new game: the estimate is the one the page gets with no point score at all (it was 72.0% against 76.1%). In the game it belongs to it still counts. A scoreboard that says the match is not in play, or is over, gives no live estimate', async () => {
    const t0 = 1798000200000; let now = t0; let score = '6-4, 0-0'; let live = true; let ended = false; const EVT = 'KXATPMATCH-26DEC28AB'; const names = ['Arthur Able', 'Bobby Brown'];
    const iso = (ms) => new Date(ms).toISOString(); const S1 = 'KXATPSETWINNER-26DEC28AB-1-A';
    const candle = (ageS, bid, ask) => ({ end_period_ts: now / 1000 - ageS, yes_bid: { close_dollars: bid }, yes_ask: { close_dollars: ask } });
    const kget = async (route, q) => { const p = q || {};
      if (route === '/markets/candlesticks') return { markets: [{ market_ticker: p.market_tickers, candlesticks: p.market_tickers === S1 ? [candle(300, 0.99, 1)] : [candle(8200, 0.59, 0.61)] }] };
      if (p.series_ticker === 'KXATPMATCH') return { markets: names.map((name) => ({ event_ticker: EVT, yes_sub_title: name, ticker: EVT + '-' + name[0], yes_bid_dollars: 0.49, yes_ask_dollars: 0.51, yes_ask_size_fp: '100.00', occurrence_datetime: iso(now + 3600000) })) };
      if (p.tickers) return { markets: [{ ticker: S1, result: 'yes', close_time: iso(now - 300000), yes_bid_dollars: 0.99, yes_ask_dollars: 1 }] };
      return { markets: [], candlesticks: [], trades: [] }; };
    const getJson = async (url) => (String(url).indexOf('/events') >= 0 ? [{ id: 'pm', slug: 'atp-able-brown', title: names.join(' vs '), startTime: iso(now - 7200000), live, ended, score, markets: [{ sportsMarketType: 'moneyline', conditionId: 'c', outcomes: JSON.stringify(names), outcomePrices: '["0.50","0.50"]', clobTokenIds: '["tok-a","tok-b"]', closed: false, active: true, acceptingOrders: true, bestBid: 0.49, bestAsk: 0.51 }] }] : []);
    await withLibs({ now: () => now, kget, getJson }, async (lib) => {
      const feed = lib('feed'); const D = lib('detail'); const SC = lib('scan');
      const row = () => ({ p1: names[0], p2: names[1], tour: 'ATP', k1: 'able', k2: 'brown', server: 1, points: ['0', '40'], games: [[6, 0], [4, 0]], t: iso(now - 1000) });   // the feed still shows the game at 6-4, 0-0
      let fd = { asOf: iso(now), matches: [row()] }; feed.live = async () => fd;
      const ask = (auto) => D.detail(EVT, auto ? 'a' : null, auto ? ['0', '40'] : null, { dated: true, at: Math.floor(t0 / 1000) - 1, auto: !!auto });
      const here = await ask(true); const bare = await ask(false);
      assert.deepStrictEqual(here.score.sets, [[6, 4], [0, 0]]); assert.ok(here.model.live && bare.model.live && Math.abs(here.model.live.a - bare.model.live.a) > 0.01, 'control: in its own game the point score moves the estimate: ' + JSON.stringify([here.model.live, bare.model.live]));
      now = t0 + 10000; score = '6-4, 0-1'; fd = { asOf: iso(now), matches: [Object.assign(row(), { t: iso(t0 - 1000) })] };     // ten seconds on: a new game on the scoreboard, the same old row on the feed
      const crossed = await ask(true); const plain = await ask(false);
      assert.deepStrictEqual(crossed.score.sets, [[6, 4], [0, 1]]); assert.deepStrictEqual(crossed.model.live, plain.model.live, 'a point score from the game before was used on this one: ' + JSON.stringify([crossed.model.live, plain.model.live]));
      assert.deepStrictEqual(here.polymarket.tokens, ['tok-a', 'tok-b'], 'and the page is told which outcome is which');
      // the scanner: not in play, and over
      now = t0; score = '6-4, 0-0'; fd = { asOf: iso(now), matches: [row()] };
      let m = (await SC.scan()).matches[0]; assert.ok(m.live && m.live.pts, 'control: in play, with points: ' + JSON.stringify(m.live));
      live = false; m = (await SC.scan()).matches[0]; assert.ok(!m.live, 'a scoreboard that is not in play gave a live estimate: ' + JSON.stringify(m.live));
      live = true; ended = true; m = (await SC.scan()).matches[0]; assert.ok(!m.live, 'a match that is over gave a live estimate: ' + JSON.stringify(m.live)); assert.ok(!(m.read && m.read.level === 'lean'), JSON.stringify(m.read));
    });
  });

  // ================================================================== H8: what a wallet did, and what it holds
  await check('H8 wallets: nothing is announced from a window or a balance that was not read whole. An empty page that says there is more is followed (the sale behind it cancels the buy that was announced); a fill with no size, a time in the future, or two names for one outcome makes the window unread; a holding with no status, two outcomes under one name, or a balance the two reads disagree on by 300,000 shares, is not used. "Sold out" is said only when nothing is left: 0.9 of a share is "under 1 share left"', async () => {
    const t0 = 1798000200; const slug = 'nba-den-okc-2026-12-28'; const cond = '0xdef'; const w = { w: '0xw1', name: 'Demo', volume: 1e6, pnl: 50000, cats: [{ k: 'NBA', grade: 'strong', net: 10000, n: 100, roi: 0.1 }] };
    const den = { condition_id: cond, slug, event_slug: slug, title: 'Denver vs Oklahoma City', status: 'OPEN', avg_price: 0.5, current_price: 0.5, current_size: 120000, outcome: 'Denver', outcome_index: 0 };
    const okc = Object.assign({}, den, { outcome: 'Oklahoma City', outcome_index: 1, current_size: 5 });
    const fill = (ago, side, size, o) => Object.assign({ timestamp: t0 - ago, type: 'TRADE', side: side || 'BUY', condition_id: cond, slug, title: den.title, outcome: 'Denver', outcome_index: 0, usdc_size: (size || 40000) / 2, size: size || 40000 }, o);
    const page = (rows, next) => ({ data: rows, pagination: { has_more: !!next, next_cursor: next } });
    const run = async (activity, held, book) => { let out = null; await withLibs({ now: () => t0 * 1000, getJson: async (url) => { const u = new URL(String(url)); if (u.pathname.indexOf('/activity') >= 0) return typeof activity === 'function' ? activity(u.searchParams.get('cursor')) : activity; return u.searchParams.has('condition') ? held : book || held; } },
      async (lib) => { out = await lib('alerts').check(w, t0 - 10800, { minutes: 180, minStake: 50000, minAdd: 10000, maxPages: 4 }); }); return out; };
    const adds = (r) => r.alerts.filter((a) => !a.sell).map((a) => [a.outcome, a.added]);
    let r = await run(page([fill(12)]), page([den])); assert.deepStrictEqual([adds(r), r.partial, r.unread], [[['Denver', 20000]], false, 0], 'control: a clean $20k add: ' + JSON.stringify(r));
    r = await run((c) => (!c ? page([fill(12)], 'two') : c === 'two' ? page([], 'three') : page([fill(40, 'SELL')])), page([den])); assert.deepStrictEqual([adds(r), r.partial], [[], false], 'an empty page ended the read, and the buy was announced with its sale unread: ' + JSON.stringify(r.alerts.map((a) => a.id)));
    r = await run((c) => (!c ? page([fill(12)], 'two') : page([], 'two')), page([den])); assert.deepStrictEqual([adds(r), r.partial, r.why], [[], true, 'cursor'], 'a continuation that goes nowhere is a window read in part');
    for (const [what, rows, why] of [['a sale with no size', [fill(12), fill(40, 'SELL', 40000, { size: undefined })], 'unreadable'], ['a fill with no time', [fill(12), fill(40, 'SELL', 40000, { timestamp: undefined })], 'unreadable'], ['a fill two days ahead', [fill(-172800)], 'future'],
      ['two names for one outcome', [fill(12, 'BUY', 10000), fill(22, 'BUY', 40000, { outcome: 'Oklahoma City' })], 'labels'], ['a trade that does not say which way', [fill(12), fill(40, null, 40000, { side: 'SWAP' })], 'unreadable']]) {
      r = await run(page(rows), page([den])); assert.deepStrictEqual([adds(r), r.partial, r.why], [[], true, why], what + ': ' + JSON.stringify([adds(r), r.partial, r.why])); }
    r = await run(page([fill(12, 'BUY', 40000, { usdc_size: undefined, price: 0.5 })]), page([den])); assert.deepStrictEqual(adds(r), [['Denver', 20000]], 'control: dollars worked out from the fill\'s own price');
    // holdings
    r = await run(page([fill(12)]), page([den, Object.assign({}, okc, { outcome: 'Denver' })])); assert.deepStrictEqual([adds(r), r.unread], [[], 1], 'both outcomes were called Denver, and one was announced');
    r = await run(page([fill(12)]), page([Object.assign({}, den, { status: undefined })])); assert.deepStrictEqual([adds(r), r.unread], [[], 1], 'a holding that does not say it is open');
    r = await run(page([fill(12)]), page([den, okc]), page([den, Object.assign({}, okc, { current_size: 300000 })])); assert.deepStrictEqual([adds(r), r.unread], [[], 1], '$120k for it and $0k against, with 300,000 opposing shares on the other read: ' + JSON.stringify(r.alerts.map((a) => a.net)));
    r = await run(page([fill(12)]), page([den, okc]), page([den, okc])); assert.strictEqual(adds(r).length, 1, 'control: the two reads agree');
    r = await run(page([fill(12)]), page([den, okc]), page([Object.assign({}, den, { current_size: 119000 }), okc])); assert.strictEqual(adds(r).length, 1, 'control: a wallet that traded a little between the two reads');
    // sales
    const sale = page([fill(12, 'SELL', 100000)]); const note = (a) => { const n = Core.whaleNote(a); return n.title + ' | ' + n.body; };
    r = await run(sale, page([Object.assign({}, den, { current_size: 0 })])); assert.ok(r.alerts[0].kind === 'exit' && /sold out of Denver/.test(note(r.alerts[0])) && /nothing left/.test(note(r.alerts[0])), 'control: nothing held is sold out: ' + note(r.alerts[0]));
    r = await run(sale, page([Object.assign({}, den, { current_size: 0.9 })])); assert.deepStrictEqual([r.alerts[0].kind, r.alerts[0].dust, r.alerts[0].heldShares], ['trim', true, 0.9]); assert.ok(/under 1 share left/.test(note(r.alerts[0])) && !/sold out|nothing left/i.test(note(r.alerts[0])), note(r.alerts[0]));
    r = await run(sale, page([Object.assign({}, den, { current_size: 20000 })])); assert.ok(r.alerts[0].kind === 'trim' && /still holds \$10k/.test(note(r.alerts[0])), 'control: ' + note(r.alerts[0]));
    r = await run(sale, page([Object.assign({}, den, { status: undefined })])); assert.deepStrictEqual([r.alerts[0].kind, r.alerts[0].heldShares, r.unread], ['trim', null, 1]); assert.ok(/could not be read/.test(note(r.alerts[0])) && !/sold out|nothing left/i.test(note(r.alerts[0])), '120,000 shares still held, announced as: ' + note(r.alerts[0]));
    assert.ok(/a\.heldShares === null \|\| a\.heldShares === undefined \? 'Not read' : a\.dust \? 'Under 1 share'/.test(read('assets/app.js')), 'the page\'s card says the same, and "Nothing" only for a confirmed exit');
  });

  // ================================================================== H9: the bout before it is over, and the next can be bought
  await check('H9 UFC: the next favourite is bought on paper only when the bout before it is shown to be over and its own market can be traded. A paused next market has no ask (its last 68¢ was bought); a scoreboard result for two other fighters with the same surnames is not this bout; a bout seen under way that leaves the list with no answer from Kalshi opens nothing, is asked about again, and opens the entry when Kalshi confirms (it was opened "unverified" and its win counted in the record)', async () => {
    const t0 = 1798000200; const iso = (s) => new Date(s * 1000).toISOString(); const EV1 = 'KXUFCFIGHT-26DEC28AAABBB'; const EV2 = 'KXUFCFIGHT-26DEC28CCCDDD';
    const mk = (ev, code, name, bid, ask, status) => ({ event_ticker: ev, ticker: ev + '-' + code, status, result: '', yes_sub_title: name, yes_bid_dollars: bid, yes_ask_dollars: ask, yes_bid_size_fp: '100.00', yes_ask_size_fp: '100.00', occurrence_datetime: iso(t0 + 7200) });
    for (const [what, status2, espnFirst, wantState, wantAsk] of [['control', 'active', 'Jack', 'closing', 0.68], ['the next market is paused', 'inactive', 'Jack', 'closing', null], ['the result is for other fighters', 'active', 'Adam', 'upcoming', 0.68], ['an initial is the same fighter', 'active', 'J.', 'closing', 0.68]])
      await withLibs({ now: () => t0 * 1000, kget: async (u, q) => (u === '/markets' && q && q.series_ticker === 'KXUFCFIGHT' ? { markets: [mk(EV1, 'AAA', 'Jack Alpha', 0.66, 0.68, 'active'), mk(EV1, 'BBB', 'Jack Bravo', 0.32, 0.34, 'active'), mk(EV2, 'CCC', 'Carl Charlie', 0.66, 0.68, status2), mk(EV2, 'DDD', 'Dan Delta', 0.32, 0.34, 'active')] } : { markets: [], trades: [] }),
        getJson: async (url) => (/mma\/ufc\/scoreboard/.test(String(url)) ? { events: [{ name: 'Card', date: iso(t0 + 7200), competitions: [{ date: iso(t0 + 7200), status: { type: { state: 'post' } }, competitors: ['Alpha', 'Bravo'].map((n) => ({ athlete: { displayName: espnFirst + ' ' + n } })) }] }] } : {}) },
        async (lib) => { const f = await lib('ufc').fights(); const one = f.find((x) => x.event === EV1); const two = f.find((x) => x.event === EV2);
          assert.deepStrictEqual([one.state, two.a.ask, !!two.a.halt], [wantState, wantAsk, wantAsk === null], what + ': ' + JSON.stringify([one.state, two.a.ask, two.a.halt])); });
    if (!sqlite) return;
    const F = (code, an, bn, ab, start, state, halted) => ({ lg: 'ufc', card: '26DEC28', event: 'KXUFCFIGHT-26DEC28' + code, state: state || 'upcoming', start, a: code.slice(0, 3), b: code.slice(3), an, bn, at: 'KXUFCFIGHT-26DEC28' + code + '-' + code.slice(0, 3), bt: 'KXUFCFIGHT-26DEC28' + code + '-' + code.slice(3),
      ab: halted ? null : ab, aa: halted ? null : ab + 0.02, bb: Math.round((0.98 - ab) * 100) / 100, ba: Math.round((1 - ab) * 100) / 100, aq: halted ? null : 100, bq: 100, sa: null, sb: null, period: null, clock: null, book: null });
    const play = async (steps, halted) => { const S = await logger('h9' + Math.random(), { env: { EVERY: '1' } }); try {
      const one = F('AAABBB', 'Alpha', 'Bravo', 0.66, S.now() - 600, 'live'); const two = F('CCCDDD', 'Charlie', 'Delta', 0.66, S.now() + 1200, 'upcoming', halted);
      const feed = (games) => { S.app['/api/sports'] = { t: S.now(), games, inj: [], teams: [], feeds: {} }; S.app['/api/alerts'] = { alerts: [] }; };
      feed([one, two]); await S.run(); S.clock += 60000; feed([one, two]); await S.run(); const out = [];
      for (const says of steps) { S.clock += 60000; if (says) { S.kalshi[one.at] = Object.assign({}, S.q(0.99, 1), says); S.kalshi[one.bt] = Object.assign({}, S.q(0.01, 0.02), { status: says.status, result: 'no' }); }
        feed([two]); const n = await S.run(); assert.ok(!n.brainError, n.brainError); out.push({ n: S.one("SELECT COUNT(*) n FROM signals WHERE setup = 'ufc_fav'").n, unverified: (n.signals && n.signals.unverifiedEnds) || 0 }); }
      const row = S.one("SELECT ctx FROM signals WHERE setup = 'ufc_fav'"); const brief = await S.get('/brief');
      return { out, verified: row ? JSON.parse(row.ctx).verified : null, fights: brief.ufc ? brief.ufc.fights : null }; } finally { S.done(); } };
    let r = await play([null, null]); assert.deepStrictEqual(r.out, [{ n: 0, unverified: 1 }, { n: 0, unverified: 1 }], 'seen under way, then unlisted, with no answer from Kalshi: ' + JSON.stringify(r));
    r = await play([null, { status: 'finalized', result: 'yes' }]); assert.deepStrictEqual([r.out.map((x) => x.n), r.verified], [[0, 1], true], 'asked again a minute later, Kalshi confirms, and the entry opens then: ' + JSON.stringify(r));
    r = await play([{ status: 'finalized', result: 'yes' }], true); assert.deepStrictEqual(r.out.map((x) => x.n), [0], 'a confirmed end, and the next bout\'s market is paused: nothing to buy');
    r = await play([{ status: 'finalized', result: 'yes' }]); assert.deepStrictEqual([r.out.map((x) => x.n), r.verified], [[1], true], 'control');
  });

  // ================================================================== M1: names in old browsers and at large text
  await check('M1 layout: a team name is never hyphenated by the browser, and a browser with no container queries always stacks the match header (it kept the side-by-side layout and broke names inside words at large text)', async () => {
    const css = read('assets/app.css'); const name = /\.players \.name \{[^}]*\}/.exec(css)[0];
    assert.ok(/hyphens: manual/.test(name) && !/hyphens: auto/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), name);
    const fb = /@supports not \(container-type: inline-size\) \{([\s\S]*?)\n\}/.exec(css); assert.ok(fb, 'no fallback for browsers without container queries');
    assert.ok(/#dHead \.players \{ grid-template-columns: minmax\(0, 1fr\) auto auto;/.test(fb[1]) && /#dHead \.players \.name \{ grid-column: 1 \/ -1;/.test(fb[1]), fb[1]);
  });

  // ================================================================== M2: what is due is chosen before anything is cut
  await check('M2 timed exits: with more open paper trades than one run handles, the ones that are DUE are picked first, from all of them. One exit 40 seconds into its window behind 300 trades with nothing due is read and closed that minute (it was cut off by the 300 limit, not counted, and recorded as missed a minute later); with 400 due at once the run says how many it could not even read', async () => {
    if (!sqlite) return;
    const add = (S) => S.db.prepare("INSERT INTO signals (id, t, event, setup, lg, ticker, status, entry, deadline, m5, m15, seen) VALUES (?,?,?,'nba_recovery','nba',?,'open',.45,?,?,?,?)");
    for (const quiet of [300, 299, 0]) {
      const S = await logger('m2cut' + quiet, { env: { EVERY: '1' } }); try {
        await S.run(); const put = add(S);
        for (let i = 0; i < quiet; i++) { put.run('q' + i, S.now() - 7200, 'ev' + i, TK(i), S.now() + 86400, 0.5, 0.5, null); S.kalshi[TK(i)] = S.q(0.5, 0.55); }     // nothing due on any of these
        put.run('due', S.now() - 100, 'evdue', TK(9999), S.now() - 40, 0.5, 0.5, S.now() - 60); S.kalshi[TK(9999)] = S.q(0.5, 0.55);                                     // newest, already looked at once: last in the queue
        const note = await S.run(); assert.ok(!note.brainError, note.brainError); const d = S.one("SELECT status, exit FROM signals WHERE id = 'due'");
        assert.deepStrictEqual([d.status, d.exit], ['deadline', 0.5], quiet + ' ahead of it: ' + JSON.stringify(d) + ' ' + JSON.stringify(note.signals && note.signals.windows));
        assert.deepStrictEqual(note.signals.windows, { due: 1, asked: 1, deferred: 0, perRun: 120 });
      } finally { S.done(); }
    }
    const S = await logger('m2many', { env: { EVERY: '1' } }); try {
      await S.run(); const put = add(S); for (let i = 0; i < 400; i++) { put.run('d' + i, S.now() - 100, 'ev' + i, TK(i), S.now(), 0.5, 0.5, null); S.kalshi[TK(i)] = S.q(0.5, 0.55); }
      const note = await S.run(); assert.deepStrictEqual(note.signals.windows, { due: 400, asked: 120, deferred: 280, perRun: 120, notRead: 100 }, JSON.stringify(note.signals.windows));
      assert.strictEqual(S.one("SELECT COUNT(*) n FROM signals WHERE status = 'deadline'").n, 120);
    } finally { S.done(); }
  });

  // ================================================================== M4: what the model had, and each minute once
  await check('M4 evidence: a row says from the start whether its input was recorded. When the write of the input fails, the row stays marked "input unknown" and is never scored with a figure that arrived later (a 70% prior was read back onto it as a 69.6% estimate, and two rows were scored for one); two exports that overlap give each minute once, on the corrected result (the same minute was graded as a win and as a loss); rows from before inputs were kept are scored apart', async () => {
    const E = require(path.join(root, 'scripts', 'evaluate.js')); const ev = 'KXNBAGAME-26DEC28BOSNYK'; const A = ev + '-BOS'; const B = ev + '-NYK';
    const row = (t, o) => Object.assign({ t, src: t, lg: 'nba', event: ev, state: 'live', a_bid: 0.48, a_ask: 0.5, b_bid: 0.5, b_ask: 0.52, a_score: 4, b_score: 4, period: 1, clock: 600, a_ticker: A, b_ticker: B, pre: 0.7, pre_k: 1 }, o);
    const fin = (t, a, b) => row(t, { state: 'closing', period: 4, clock: 0, a_score: a, b_score: b }); const pre = { event: ev, ticker: A, p: 0.7, fixed: null };
    let recs = E.fromGames({ snaps: [row(100, { pre: null, pre_k: 0 }), row(160), fin(220, 101, 95)], pregame: pre });
    assert.deepStrictEqual(recs.map((r) => r.t), [160], 'a minute whose input was never written was given today\'s figure: ' + JSON.stringify(recs.map((r) => [r.t, r.model, r.pit])));
    recs = E.fromGames({ snaps: [row(100, { pre: undefined, pre_k: undefined }), fin(220, 101, 95)], pregame: pre }); assert.deepStrictEqual(recs.map((r) => [r.t, r.pit]), [[100, false]], 'control: a row from before inputs were kept is still usable, and marked');
    let out = E.evaluate([{ t: 10, event: 'e1', model: 0.61, market: 0.6, ask: 0.6, outcome: 1 }, { t: 100, event: 'e2', model: 0.61, market: 0.6, ask: 0.6, outcome: 1 }, { t: 300, event: 'e3', model: 0.9, market: 0.6, ask: 0.6, outcome: 0, pit: false }], { split: 0.34 });
    assert.deepStrictEqual([out.testScored, out.notPointInTime, out.notPointInTimeScore && out.notPointInTimeScore.scored], [1, 1, 1], 'a record whose input is not known to be the one used was in the main figure: ' + JSON.stringify([out.testScored, out.notPointInTime]));
    // two exports of one game: the second taken later, with the result corrected
    const first = { snaps: [row(100), row(160), fin(220, 101, 95)], pregame: pre }; const second = { snaps: [row(160), fin(220, 101, 95), fin(280, 95, 101)], pregame: pre };
    recs = E.fromGames([first, second]); assert.deepStrictEqual(recs.map((r) => [r.t, r.outcome]), [[100, 0], [160, 0]], JSON.stringify(recs.map((r) => [r.t, r.outcome])));
    assert.deepStrictEqual(E.fromGames([second, first]).map((r) => [r.t, r.outcome]), [[100, 0], [160, 0]], 'whichever order the files are given in');
    assert.deepStrictEqual(E.fromGames([first]).map((r) => [r.t, r.outcome]), [[100, 1], [160, 1]], 'control: one export, its own result');
    if (!sqlite) return;
    // the logger writes the marker with the row
    for (const fail of [false, true]) { const S = await logger('m4mark' + fail, { env: { EVERY: '1' } }); try {
      const game = () => ({ t: S.now(), games: [{ lg: 'nba', event: ev, state: 'live', start: S.now() - 600, a: 'BOS', b: 'NYK', an: 'Boston', bn: 'New York', at: A, bt: B, ab: 0.5, aa: 0.52, bb: 0.48, ba: 0.5, sa: 10, sb: 8, period: 1, clock: 500, pv: 0.6 }], inj: [], teams: [], feeds: {} });
      S.app['/api/sports'] = game(); await S.run(); S.clock += 60000; S.app['/api/sports'] = game();
      if (fail) S.hooks.failBatch = (list) => list.some((x) => /UPDATE gsnaps SET pre/.test(x.sql)); await S.run(); S.hooks.failBatch = null;
      const g = S.db.prepare('SELECT pre, pre_k FROM gsnaps WHERE event = ? ORDER BY t DESC').get(ev);
      assert.strictEqual(g.pre_k, fail ? 0 : 1, (fail ? 'the input write failed and the row does not say so' : 'control') + ': ' + JSON.stringify(g));
    } finally { S.done(); } }
  });

  for (const r of results) console.log(r);
  const bad = results.filter((r) => r.startsWith('FAIL')).length;
  console.log('\n' + (results.length - bad) + ' of ' + results.length + ' checks passed (follow-up to the review of 420cb5b).');
})();
