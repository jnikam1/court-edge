// Regressions for the follow-up review of 935881e (items H1 to H9 and M1 to M4), on top of the six files before it.
// Offline: the network, the clock, the database, the browser page and the phone are all faked in scripts/harness.js,
// and every number here is made up. Nothing in this file says anything about how well any rule predicts anything.
// Run with `npm test`. Each check names the item it pins down, what used to happen, and carries its own passing
// control (the same steps without the fault). Every one of them fails on 935881e.
'use strict';
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const { root, sqlite, logger, withLibs, page } = require('./harness.js');
const Core = require(path.join(root, 'assets', 'core.js'));
const results = [];
const check = async (name, fn) => { try { await fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /followup4-checks/.test(l))); } };
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// ---- one made-up NFL game, as the app's own endpoints describe it. `flip` lists the two teams the other way round.
const EV = 'KXNFLGAME-26DEC28DENKC'; const DEN = EV + '-DEN'; const KC = EV + '-KC'; const PHONE = 'https://web.push.apple.com/QFollow4';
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
  const twoTabs = async (shared, S) => { const o = S ? { mem: shared, log: S, endpoint: PHONE, now: S.clock } : { mem: shared }; const A = await gamePage({}, o); const B = await gamePage({}, o); return [A, B]; };
  const SOLD = Object.assign({}, HOLD, { status: 'sold', exit: 0.61, closed: 1798000100 });
  const KCPOS = Object.assign({}, HOLD, { id: 46, ticker: KC, side: 'b', name: 'Kansas City', price: 0.4, cost: 41.68, fee: 1.68, target: null });

  // ================================================================== H2/H3: the journal has one writer
  await check('H2 journal: a tab never writes its own copy of the journal over another tab\'s. Tab A shows a closed Denver row; tab B saves a Kansas City position; before A has heard of it, Delete in A leaves Kansas City (it left nothing) and Reopen in A leaves both (it left only Denver). The same for selling, marking lost and deleting an open position, and for a new position saved from a tab that is behind', async () => {
    for (const heard of [false, true]) for (const act of ['Delete', 'Reopen']) {
      const shared = mem([SOLD], []); const [A, B] = await twoTabs(shared); await A.go('#positions');
      pickDenver(B); B.els.actTrade.click(); B.tap(B.els.sheetIn, /^Kansas City to win/); B.tap(B.els.sheetIn, 'Save position'); await B.drain();
      const fresh = B.read('journal'); assert.strictEqual(fresh.length, 2, 'the fixture: B saved a second position'); const kc = fresh.find((x) => x.ticker === KC);
      if (heard) { A.view.fire('storage', { key: 'ce-journal' }); await A.drain(); }
      A.tap(A.els.jList, act); await A.drain(); const after = A.read('journal');
      assert.ok(after.some((x) => x.id === kc.id && x.status === 'open'), act + (heard ? ' after' : ' before') + ' the other tab\'s save was heard of: Kansas City is gone. Left: ' + JSON.stringify(after.map((x) => [x.name, x.status])));
      assert.deepStrictEqual(after.filter((x) => x.id === SOLD.id).map((x) => x.status), act === 'Delete' ? [] : ['open']);
      assert.ok(/Kansas City/.test(A.els.pOpen.textContent), 'and A now shows it: ' + A.els.pOpen.textContent.slice(0, 80));
    }
    // an open card in a tab that is behind: every action is by id, on the stored list
    for (const act of ['Lost', 'Mark sold at 26¢', 'delete']) {
      const shared = mem([HOLD], []); const [A, B] = await twoTabs(shared); await A.go('#positions'); await A.drain();
      B.els.calcSide.children.find((e) => /Kansas/.test(e.textContent)).click(); B.els.actTrade.click(); B.tap(B.els.sheetIn, 'Save position'); await B.drain(); const kc = B.read('journal').find((x) => x.ticker === KC); assert.ok(kc);
      if (act === 'delete') { A.tap(A.els.pOpen, 'Delete'); A.tap(A.els.pOpen, 'Tap again to delete'); } else A.tap(A.els.pOpen, act); await A.drain();
      const after = A.read('journal'); assert.ok(after.some((x) => x.id === kc.id), act + ': the position saved in the other tab is gone'); assert.deepStrictEqual(after.filter((x) => x.id === HOLD.id).map((x) => x.status), act === 'delete' ? [] : [act === 'Lost' ? 'lost' : 'sold']);
    }
    // a new position saved from a tab that is behind keeps the other tab's sale
    const shared = mem([HOLD], []); const [A, B] = await twoTabs(shared); await B.go('#positions'); await B.drain(); B.tap(B.els.pOpen, 'Lost'); await B.drain();
    A.els.calcSide.children.find((e) => /Kansas/.test(e.textContent)).click(); A.els.actTrade.click(); A.tap(A.els.sheetIn, 'Save position'); await A.drain();
    assert.deepStrictEqual(A.read('journal').map((x) => [x.name, x.status]).sort(), [['Denver', 'lost'], ['Kansas City', 'open']]);
  });

  await check('H2 journal: nothing is shown as done that the device did not keep, and a journal that cannot be read is not an empty one. With storage full, Delete and Reopen on a closed row leave it as it was and say "Not saved" (the row vanished, or moved to the open list, while storage still had it). With damaged text in storage, Positions says so, changes nothing, removes no alert here or on the logger (it removed the position\'s alert from both), and offers to set the damaged list aside', async () => {
    for (const act of ['Delete', 'Reopen']) {
      const P = await gamePage({}, { mem: mem([SOLD], []) }); await P.go('#positions'); P.failStore['ce-journal'] = true; const before = P.mem['ce-journal'];
      P.tap(P.els.jList, act); await P.drain();
      assert.strictEqual(P.mem['ce-journal'], before); assert.ok(/Not saved/.test(P.els.toast.textContent), P.els.toast.textContent);
      assert.ok(/Sold at 61¢/.test(P.els.jList.textContent) && !/Denver/.test(P.els.pOpen.textContent), act + ': the screen shows a change the device did not keep. Open: ' + P.els.pOpen.textContent.slice(0, 60) + ' Closed: ' + P.els.jList.textContent.slice(0, 60));
      P.failStore['ce-journal'] = false; P.tap(P.els.jList, act); await P.drain(); assert.deepStrictEqual(P.read('journal').map((x) => x.status), act === 'Delete' ? [] : ['open'], 'control: with room again it is saved');
    }
    if (!sqlite) return;
    for (const damage of ['[{"id":45,', '{"id":45}', '[null]', null]) {
      const { S, shared } = await linked('j4bad' + damage); try {
        if (damage !== null) shared['ce-journal'] = damage;
        const P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.go('#positions'); await P.drain(); await P.go('#alerts'); await P.go('#positions'); await P.drain();
        assert.strictEqual((await armed(S)).length, 1, 'the logger lost the alert of a position whose journal could not be read (' + damage + ')'); assert.strictEqual(P.read('rules').length, 1);
        if (damage === null) { assert.ok(/Denver/.test(P.els.pOpen.textContent), 'control'); continue; }
        assert.ok(/could not be read/.test(P.els.pOpen.textContent) && !/No open positions/.test(P.els.pOpen.textContent), 'an unreadable journal was drawn as an empty one: ' + P.els.pOpen.textContent.slice(0, 120));
        // nothing can be written over it
        await P.go('#m=' + EV); pickDenver(P); P.els.actTrade.click(); P.tap(P.els.sheetIn, 'Save position'); await P.drain();
        assert.strictEqual(P.mem['ce-journal'], damage, 'the damaged text was overwritten'); assert.ok(/could not be read/.test(P.els.toast.textContent), P.els.toast.textContent);
        // the way out keeps a copy, and the alert becomes an alert of its own, still armed
        P.els.sheetClose ? P.els.sheetClose.click() : null; await P.go('#positions'); P.tap(P.els.pOpen, 'Set it aside and start a new list'); await P.drain(); await P.go('#alerts'); await P.go('#positions'); await P.drain();
        assert.strictEqual(P.mem['ce-journal-damaged'], damage); assert.deepStrictEqual(P.read('journal'), []); assert.deepStrictEqual(P.read('rules').map((r) => [r.pos, !!r.fired]), [[null, false]]); assert.strictEqual((await armed(S)).length, 1, 'starting a new list switched the old alert off');
      } finally { S.done(); }
    }
  });

  await check('H3 target and stop: Save changes the levels that were changed in THIS sheet and takes the rest from the journal as it is stored. Tab A opens the sheet at a target of 80¢; tab B saves 90¢, confirmed by the logger; A types only a stop of 20¢ and saves: the target stays 90¢ and nothing is armed at 80¢ (80¢ was written back and re-armed, and pushed at 81¢). The same level changed in both tabs is a conflict: nothing is saved and the sheet shows what is stored', async () => {
    if (!sqlite) return;
    const edit = async (P, box, v) => { P.tap(P.els.pOpen, 'Edit target and stop'); P.type(P.inputs(P.els.sheetIn)[box], v); P.tap(P.els.sheetIn, 'Save'); await P.drain(); };
    for (const told of [true, false]) for (const other of [true, false]) {
      const { S, shared } = await linked('lv' + told + other); try {
        const [A, B] = await twoTabs(shared, S); await A.go('#positions'); await B.go('#positions');
        A.tap(A.els.pOpen, 'Edit target and stop'); A.type(A.inputs(A.els.sheetIn)[1], 20);                   // only the stop is typed in A
        if (other) { S.clock += 3000; B.now = S.clock; await edit(B, 0, 90); assert.deepStrictEqual((await armed(S)).map((r) => r.price), [0.9], 'the fixture: B\'s 90¢ is confirmed');
          if (told) { A.view.fire('storage', { key: 'ce-journal' }); A.view.fire('storage', { key: 'ce-rules' }); await A.drain(); } }
        S.clock += 3000; A.now = S.clock; A.tap(A.els.sheetIn, 'Save'); await A.drain();
        const j = A.read('journal')[0]; const on = (await armed(S)).map((r) => r.price).sort();
        assert.deepStrictEqual([j.target, j.stop, on], [other ? 0.9 : 0.8, 0.2, [0.2, other ? 0.9 : 0.8]], JSON.stringify({ told, other, target: j.target, stop: j.stop, armed: on, toast: A.els.toast.textContent }));
        S.clock += 60000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); assert.strictEqual(S.pushes.length, other ? 0 : 1, other ? 'an 80¢ alert that the position no longer has was pushed' : 'control: the 80¢ target fires');
      } finally { S.done(); }
    }
    // both tabs change the target
    const { S, shared } = await linked('lvclash'); try {
      const [A, B] = await twoTabs(shared, S); await A.go('#positions'); await B.go('#positions');
      A.tap(A.els.pOpen, 'Edit target and stop'); A.type(A.inputs(A.els.sheetIn)[0], 85); A.type(A.inputs(A.els.sheetIn)[1], 20);
      S.clock += 3000; B.now = S.clock; await edit(B, 0, 90); S.clock += 3000; A.now = S.clock; A.tap(A.els.sheetIn, 'Save'); await A.drain();
      let j = A.read('journal')[0]; assert.deepStrictEqual([j.target, j.stop], [0.9, null], 'a conflict was settled silently: ' + JSON.stringify([j.target, j.stop]));
      assert.ok(/The target was changed in another tab/.test(A.els.toast.textContent) && /90¢/.test(A.els.toast.textContent) && /85¢/.test(A.els.toast.textContent), A.els.toast.textContent);
      assert.deepStrictEqual(A.inputs(A.els.sheetIn).map((i) => String(i.value)), ['90', '20'], 'the sheet shows the stored target and keeps the stop that was typed');
      A.tap(A.els.sheetIn, 'Save'); await A.drain(); j = A.read('journal')[0]; assert.deepStrictEqual([j.target, j.stop], [0.9, 0.2], 'saved again as shown: the stored target with the typed stop');
      assert.deepStrictEqual((await armed(S)).map((r) => r.price).sort(), [0.2, 0.9]);
    } finally { S.done(); }
  });

  await check('H3 what the logger still has, after a change it never confirmed. A target is moved from 80¢ to 90¢ while the logger refuses; the page then sees 92¢ and marks the 90¢ alert reached. When the logger is back, 80¢ is switched off there (it stayed armed for good, and was pushed at 81¢). A reached alert whose push is still waiting when its position is deleted offline is cancelled when the app is next opened (the removal was dropped as "already reached", and the push went out). Positions shows what each alert is on the logger when it is opened', async () => {
    if (!sqlite) return;
    for (const hit of [true, false]) {
      const { S, shared } = await linked('h3stale' + hit); try {
        const P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.go('#positions'); P.logFail = (p) => p === '/rules';
        P.tap(P.els.pOpen, 'Edit target and stop'); P.type(P.inputs(P.els.sheetIn)[0], 90); P.tap(P.els.sheetIn, 'Save'); await P.drain();
        assert.deepStrictEqual([(await armed(S)).map((r) => r.price), P.read('rules')[0].price], [[0.8], 0.9], 'the fixture: the edit did not reach the logger');
        if (hit) { S.clock += 30000; P.now = S.clock; P.set({ denBid: 0.92, denAsk: 0.94 }); const t = [...P.intervals.values()].find((x) => x.ms === 30000); t.f(); await P.drain(); assert.ok(P.read('rules')[0].fired, 'the fixture: reached on the page'); }
        const B = await gamePage({ denBid: 0.53, denAsk: 0.55 }, { mem: shared, log: S, endpoint: PHONE, now: S.clock + 60000 }); await B.go('#alerts'); await B.go('#positions'); await B.drain();   // the app is opened again, the logger answers
        const on = (await armed(S)).map((r) => r.price); assert.ok(on.indexOf(0.8) < 0, (hit ? 'reached on the page: ' : 'control: ') + 'the logger is still watching 80¢: ' + JSON.stringify(on));
        assert.deepStrictEqual(on, hit ? [] : [0.9]); S.clock += 120000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); assert.strictEqual(S.pushes.length, 0, 'pushed at 81¢ for a level the position no longer has');
      } finally { S.done(); }
    }
    for (const offline of [true, false]) {
      const { S, shared } = await linked('h3queued' + offline); try {
        const P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.go('#positions');
        S.pushStatus = 503; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run();                                    // reached on the logger; its push cannot be sent yet
        assert.strictEqual(S.one('SELECT COUNT(*) n FROM jobs WHERE note IS NOT NULL AND done IS NULL').n, 1, 'the fixture: one push is waiting');
        if (offline) P.logFail = (p, b) => p === '/rules/delete' || !!(b && b.off);
        P.tap(P.els.pOpen, 'Delete'); P.tap(P.els.pOpen, 'Tap again to delete'); await P.drain();
        const B = await gamePage({ denBid: 0.53, denAsk: 0.55 }, { mem: shared, log: S, endpoint: PHONE, now: S.clock + 60000 }); await B.go('#alerts'); await B.go('#positions'); await B.drain();
        S.pushStatus = 201; S.pushes.length = 0; S.clock += 60000; S.kalshi[DEN] = S.q(0.53, 0.55); await S.run();
        const shown = (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((n) => n.mine);
        assert.deepStrictEqual([S.pushes.length, shown.length, JSON.parse(B.mem['ce-rules-gone'] || '{}')], [0, 0, {}], (offline ? 'deleted while the logger could not be reached: ' : 'control: ') + JSON.stringify({ pushes: S.pushes.length, shown: shown.map((n) => n.title) }));
      } finally { S.done(); }
    }
    for (const state of ['armed', 'reached', 'expired', 'not signed up']) {
      const { S, shared } = await linked('h3label' + state); try {
        if (state === 'expired') S.clock += (4 * 86400 + 60) * 1000;
        S.kalshi[DEN] = state === 'reached' ? S.q(0.81, 0.83) : S.q(0.51, 0.53); await S.run(); S.kalshi[DEN] = S.q(0.26, 0.27);
        if (state === 'not signed up') { const R0 = JSON.parse(shared['ce-rules']); R0[0].remote = false; shared['ce-rules'] = JSON.stringify(R0); }
        const P = await gamePage({}, { mem: shared, log: S, endpoint: state === 'not signed up' ? null : PHONE, now: S.clock }); await P.go('#positions'); await P.drain(); const card = P.els.pOpen.textContent;
        const want = { armed: /Alert on(?!,)/, reached: /Alert reached/, expired: /Alert expired/, 'not signed up': /Alert on, app open only/ }[state];
        assert.ok(want.test(card) && (state === 'armed' || !/Alert on(?!,)/.test(card)), state + ': ' + card.slice(card.indexOf('Target')));
      } finally { S.done(); }
    }
  });

  await check('H1/H2 one identity and one price on every screen. A Polymarket holding whose outcome id is not the one listed at its place is given no sale on the matchup page either (Positions withheld it; the matchup still said "selling now at 81¢"). A 25.6¢ bid reads 25.6¢ on the matchup as on Positions (it read 26¢). A target or stop is whole cents: 80.4 is refused in both sheets (it was saved as 0.804, shown as 80¢, and did not fire at 80¢); one stored before this is shown as it is', async () => {
    const pm = (tokens) => (P) => ({ slug: 'nfl-den-kc-2026-12-28', cond: 'c1', price: [0.815, 0.185], bid: [0.81, 0.18], tokens, at: P.now });
    const hold = Object.assign({}, HOLD, { venue: 'polymarket', cond: 'c1', token: 'tok-den', fee: 0, cost: 50, target: null });
    for (const [tokens, priced] of [[['tok-den', 'tok-kc'], true], [['tok-kc', 'tok-den'], false], [null, true]]) {
      const P = await gamePage({ pm: pm(tokens) }, { mem: mem([hold], []) }); await P.drain(); const calc = P.els.calcOut.textContent; await P.go('#positions'); await P.drain(); const card = P.els.pOpen.textContent;
      assert.deepStrictEqual([/selling now at 81¢/.test(calc), /Mark sold at 81¢/.test(card)], [priced, priced], JSON.stringify(tokens) + ': the two screens disagree, or priced another outcome. Matchup: ' + calc.slice(-160));
      if (!priced) assert.ok(/different outcome/.test(calc), calc.slice(-200));
    }
    for (const [bid, label] of [[0.256, '25.6¢'], [0.26, '26¢']]) {
      const P = await gamePage({ denBid: bid, denAsk: 0.27, bidSize: 1500 }, { mem: mem([Object.assign({}, HOLD, { qty: 1000, cost: 517.5, fee: 17.5 })], []) }); await P.drain();
      assert.ok(P.els.calcOut.textContent.indexOf('selling now at ' + label) >= 0, 'the matchup rounds a ' + label + ' bid: ' + P.els.calcOut.textContent.slice(-200)); await P.go('#positions'); assert.ok(P.els.pOpen.textContent.indexOf('Mark sold at ' + label) >= 0);
    }
    // levels
    let P = await gamePage(); pickDenver(P); P.els.actTrade.click(); P.type(P.inputs(P.els.sheetIn)[2], 80.4); P.tap(P.els.sheetIn, 'Save position'); await P.drain();
    assert.strictEqual(P.read('journal').length, 0, 'a target of 80.4 was saved as ' + JSON.stringify(P.read('journal').map((x) => x.target))); assert.ok(/whole cents/.test(P.els.toast.textContent), P.els.toast.textContent);
    P.type(P.inputs(P.els.sheetIn)[2], 80); P.tap(P.els.sheetIn, 'Save position'); await P.drain(); assert.deepStrictEqual([P.read('journal')[0].target, P.read('rules')[0].price], [0.8, 0.8], 'control');
    P = await gamePage({}, { mem: mem([HOLD], []) }); await P.go('#positions'); P.tap(P.els.pOpen, 'Edit target and stop'); P.type(P.inputs(P.els.sheetIn)[1], 20.5); P.tap(P.els.sheetIn, 'Save');
    assert.strictEqual(P.read('journal')[0].stop, null); assert.ok(/whole cents/.test(P.els.toast.textContent), P.els.toast.textContent);
    P = await gamePage({}, { mem: mem([Object.assign({}, HOLD, { target: 0.804 })], []) }); await P.go('#positions'); assert.ok(/Target 80\.4¢/.test(P.els.pOpen.textContent), 'a level stored before this is rounded on the card: ' + P.els.pOpen.textContent.slice(-160));
    P.tap(P.els.pOpen, 'Edit target and stop'); assert.strictEqual(String(P.inputs(P.els.sheetIn)[0].value), '80.4'); P.type(P.inputs(P.els.sheetIn)[1], 20); P.tap(P.els.sheetIn, 'Save'); assert.deepStrictEqual([P.read('journal')[0].target, P.read('journal')[0].stop], [0.804, 0.2], 'and editing the stop leaves it alone');
  });

  await check('M3 Turn off: once the browser has given the address up, no alert on the page says it will be pushed to this phone, whatever the logger answers (with the logger refusing, the panel said "not confirmed" and the alert under it still said "On: push to this device")', async () => {
    if (!sqlite) return;
    for (const down of [true, false]) {
      const { S, shared } = await linked('m3claim' + down); try {
        const P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.go('#alerts'); await P.drain();
        assert.ok(/On: push to this device/.test(P.els.rList.textContent), 'the fixture: ' + P.els.rList.textContent.slice(0, 120)); if (down) P.logFail = (p) => p === '/unsubscribe';
        P.tap(P.els.pBox, 'Turn off'); await P.drain();
        assert.strictEqual(P.endpoint, null); assert.ok(!/On: push to this device/.test(P.els.rList.textContent) && /only while the app is open/.test(P.els.rList.textContent), (down ? 'logger refusing: ' : 'control: ') + P.els.rList.textContent.slice(0, 140));
      } finally { S.done(); }
    }
  });

  // ================================================================== M3/H4: the logger's side of signing off and of shared notes
  const gate = () => { let open; let reached; const there = new Promise((r) => { reached = r; }); const go = new Promise((r) => { open = r; }); return { open, there, wait: async () => { reached(); await go; } }; };
  await check('M3 the logger: a sign-off removes the sign-up it was sent for and no other. The same sign-off sent twice (two tabs replaying one that was owed), the phone then signing up again on the same address: the slower of the two removes nothing of the new sign-up (it removed the sign-up and its alert). With no new sign-up both still sign the phone off', async () => {
    if (!sqlite) return;
    for (const again of [true, false]) {
      const S = await logger('m4off' + again); try {
        await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/rules', { endpoint: PHONE, id: 'old', rev: S.clock, ticker: TK(1), title: 'A', op: 'bid>=', price: 0.8 });
        const g = gate(); const batch = S.env.DB.batch; let first = true; S.env.DB.batch = async (list) => { if (first) { first = false; await g.wait(); } return batch(list); };
        const slow = S.post('/unsubscribe', { endpoint: PHONE }); await g.there;                             // let in, and held just before it removes anything
        assert.strictEqual((await S.post('/unsubscribe', { endpoint: PHONE })).status, 200);                    // the other tab's copy goes through
        if (again) { await S.post('/subscribe', { endpoint: PHONE }); assert.strictEqual((await S.post('/rules', { endpoint: PHONE, id: 'new', rev: S.clock + 1, ticker: TK(2), title: 'B', op: 'bid>=', price: 0.7 })).status, 200); }
        g.open(); await slow; S.env.DB.batch = batch;
        const r = await S.post('/rules/list', { endpoint: PHONE });
        if (again) { assert.strictEqual(r.status, 200, 'the old sign-off removed the new sign-up'); assert.deepStrictEqual(r.body.rules.map((x) => x.id), ['new']); } else assert.strictEqual(r.status, 403, 'control');
      } finally { S.done(); }
    }
  });

  await check('H4 shared notes: what the phone shows is told to the logger even when the first try is refused, and every note of a burst is counted. Four wallet notes with the first acknowledgement answered 503: all four are shown (three were; the phone was never woken for the fourth). 43 in one minute: all 43, three per wake-up (42 were; the count stopped at the first 40)', async () => {
    if (!sqlite) return;
    const vm = require('vm'); const sw = read('sw.js');
    for (const [n, refuse] of [[4, 1], [4, 0], [43, 0], [4, 3]]) {
      const S = await logger('h4sw' + n + refuse, { env: { EVERY: '1' } }); try {
        await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const shown = []; const events = {}; let refused = 0; let pending = null;
        const self = { registration: { pushManager: { getSubscription: async () => ({ endpoint: PHONE }) }, showNotification: async (title, o) => { shown.push(o.tag); } }, addEventListener: (k, f) => { events[k] = f; }, clients: { claim: async () => {} }, skipWaiting: () => {} };
        vm.runInNewContext(sw, { self, Date, fetch: async (url, o) => { const p = new URL(url).pathname;
          if (p === '/ack' && refused < refuse) { refused++; return { ok: false, status: 503, json: async () => ({ error: 'unavailable' }) }; }
          const r = await S.post(p, JSON.parse(o.body)); return { ok: r.status < 400, status: r.status, json: async () => r.body }; } });
        const put = S.db.prepare('INSERT INTO notes (id, t, kind, research, body) VALUES (?,?,?,0,?)');
        for (let i = 0; i < n; i++) put.run('w-' + i, S.now(), 'whale', JSON.stringify({ id: 'w-' + i, kind: 'whale', t: S.now(), title: 'Wallet note ' + i, body: 'x' }));
        let seen = 0; for (let minute = 0; minute < 16; minute++) { await S.run(0); while (seen < S.pushes.length) { events.push({ waitUntil: (p) => { pending = p; } }); await pending; seen++; } S.clock += 60000; }
        const real = shown.filter((t) => t !== 'plain');
        // Every try of the first acknowledgement refused. This case used to be pinned here as a limit ("only the first
        // three can be shown": the logger wakes a phone for the rest of a burst only when it acknowledges). The logger
        // now books one more wake-up when it hands shared notes over and takes it back on any acknowledgement, so the
        // fourth is shown two minutes on, once. The expectation was raised from three to all four, shown once each.
        assert.deepStrictEqual([real.length, new Set(real).size], [n, n], JSON.stringify({ n, refuse, shown: real.length, wakes: S.pushes.length }));
      } finally { S.done(); }
    }
  });

  // ================================================================== H5: two reports, and the score's own time
  await check('H5 injuries: a player comes off the report on the word of two reports, not one read twice. The quarterback is missing from a report; the logger is handed that same report again a minute later: nobody is told (the phone was told he was off the injury report). A second report, read later, that also leaves him out clears him; an older one arriving late does not. The same player under another spelling is one player: no second "OUT"', async () => {
    const GAME = 'KXNFLGAME-26DEC28DENKC';
    if (sqlite) {
    const out = (S, name) => ({ id: 'nfl|DEN|' + name.toLowerCase().replace(/[^a-z]/g, ''), aid: '4001', t: S.now(), lg: 'nfl', team: 'DEN', teamName: 'Denver', event: GAME, start: S.now() + 7200, name, tag: 'Out', part: 'QB', lo: 4, hi: 6, why: 'starting quarterback', mid: 0.5, vs: 'Kansas City' });
    const board = (S, inj, readAt) => ({ t: S.now(), games: [{ lg: 'nfl', event: GAME, state: 'upcoming', start: S.now() + 7200, a: 'DEN', b: 'KC', an: 'Denver', bn: 'Kansas City', at: GAME + '-DEN', bt: GAME + '-KC', ab: 0.49, aa: 0.51, bb: 0.49, ba: 0.51 }], inj, teams: ['nfl|DEN', 'nfl|KC'], covered: ['nfl|DEN', 'nfl|KC'], feeds: { nfl: true }, roster: { 'nfl|DEN': inj.map((i) => i.name), 'nfl|KC': [] }, rosterIds: { 'nfl|DEN': inj.map((i) => i.aid), 'nfl|KC': [] }, injAt: readAt === undefined ? undefined : { nfl: readAt } });
    for (const [what, second, cleared] of [['the same report again', 'same', false], ['the same board handed over twice', 'object', false], ['a second report', 'later', true], ['an older report arriving late', 'older', false], ['an app build that sends no report time, two boards', 'none', true]]) {
      const S = await logger('h5two' + what, { env: { EVERY: '1' } }); try {
        S.app['/api/alerts'] = { alerts: [] }; S.app['/api/sports'] = board(S, [], S.now()); await S.run(); await S.post('/subscribe', { endpoint: PHONE });
        S.clock += 60000; S.app['/api/sports'] = board(S, [out(S, 'Quinn Denver')], S.now()); await S.run();
        S.clock += 60000; const first = S.now(); const b1 = board(S, [], second === 'none' ? undefined : first); S.app['/api/sports'] = b1; await S.run();          // a report without him
        S.clock += 60000; if (second !== 'object') S.app['/api/sports'] = board(S, [], second === 'none' ? undefined : second === 'same' ? first : second === 'older' ? first - 300 : S.now()); const n = await S.run(); assert.ok(!n.sharedError, n.sharedError);
        const told = (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((x) => /off the injury report/.test(x.title)).length;
        assert.strictEqual(S.one("SELECT COUNT(*) n FROM injlog WHERE now='Off the report'").n, cleared ? 1 : 0);
        assert.strictEqual(told, 0, what + ': ' + JSON.stringify({ told, kept: S.all('SELECT id, gone FROM inj'), stale: n.sportsStale }));
      } finally { S.done(); }
    }
    for (const name of ['Q. Denver', 'Quinn Denver Jr.', 'Quinn Denver']) { const S = await logger('h5aid' + name, { env: { EVERY: '1' } }); try {
      S.app['/api/alerts'] = { alerts: [] }; S.app['/api/sports'] = board(S, [], S.now()); await S.run(); S.signup = (await S.post('/subscribe', { endpoint: PHONE })).body;
      await S.post('/prefs', {endpoint:PHONE,gen:S.signup.gen,injuryRev:0,injuries:true,games:[GAME]});
      S.clock += 60000; S.app['/api/sports'] = board(S, [out(S, 'Quinn Denver')], S.now()); await S.run(); S.clock += 60000; S.app['/api/sports'] = board(S, [out(S, name)], S.now()); await S.run();
      const outs = (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((x) => / OUT$/.test(x.title)); assert.deepStrictEqual([outs.length, S.all('SELECT name FROM inj').map((r) => r.name)], [1, [name]], 'written as "' + name + '": ' + JSON.stringify(outs.map((x) => x.title)));
    } finally { S.done(); } }
    }
    // the app's side: the answer is stamped once, however many boards are built from it
    const t0 = 1798000200; const iso = (s) => new Date(s * 1000).toISOString(); let clock = t0; const answer = { injuries: [{ abbreviation: 'DEN', injuries: [{ athlete: { id: '4001', displayName: 'Quinn Denver', position: { abbreviation: 'QB' }, team: { abbreviation: 'DEN' } }, date: iso(t0), status: 'Out' }] }] };
    const mk = (code) => ({ event_ticker: GAME, ticker: GAME + '-' + code, status: 'active', result: '', yes_sub_title: code, yes_bid_dollars: 0.49, yes_ask_dollars: 0.51, yes_bid_size_fp: '100.00', yes_ask_size_fp: '100.00', occurrence_datetime: iso(t0 + 14400) });
    await withLibs({ now: () => clock * 1000, kget: async (u, q) => (u === '/markets' && q && q.series_ticker === 'KXNFLGAME' ? { markets: [mk('DEN'), mk('KC')] } : { markets: [], trades: [] }), getJson: async (url) => (/nfl\/injuries/.test(String(url)) ? answer : {}) }, async (lib) => {
      const a = await lib('sports').watch(); clock += 40; const b = await lib('sports').watch();
      assert.deepStrictEqual([a.injAt.nfl, b.injAt.nfl, b.t - a.t], [t0, t0, 40], 'two boards built from one answer carry one report time'); assert.deepStrictEqual([a.inj[0].aid, a.rosterIds['nfl|DEN']], ['4001', ['4001']]);
    });
  });

  await check('H5 a score is as old as the scoreboard that gave it. A paper trade opened a minute ago is handed a fresh Kalshi bid beside a scoreboard read ten seconds BEFORE it was opened, showing its side 20 points down: the trade is not stopped on it (it was). The same scoreboard read after the entry stops it. H6: a tennis list of matches the scoreboard calls "not in play" offers no set-break call, while a point feed shows a game under way (the list reopened the window and the match page recommended a side)', async () => {
    const B = await import('file://' + path.join(root, 'worker', 'src', 'brain.js'));
    const sig = { t: 1000, setup: 'nba_recovery', entry: 0.45, deadline: 4000, ctx: { maxBehind: 20 }, m5: null, m15: null, miss: '' };
    const q = (scoreAt) => ({ bid: 0.38, ask: 0.4, size: 50, at: 1060, scoreAt, behind: 20, state: 'live' });
    assert.deepStrictEqual([B.manage(sig, q(990), 1060).status, B.manage(sig, q(990), 1060).stop_t], [undefined, undefined], 'a score from before the entry stopped the trade');
    assert.deepStrictEqual([B.manage(sig, q(1030), 1060).status, B.manage(sig, q(1030), 1060).exit], ['invalid', 0.38], 'control: the same score read after the entry');
    assert.strictEqual(B.manage(sig, Object.assign(q(undefined), { at: 1060 }), 1060).status, 'invalid', 'control: a quote with no separate score time is judged by its own time, as before');
    if (sqlite) for (const age of [70, 0]) { const S = await logger('h5score' + age, { env: { EVERY: '1' } }); try {
      await S.run(); const ev = 'KXNBAGAME-26DEC28BOSNYK'; const A = ev + '-BOS'; const T = S.now();
      S.db.prepare("INSERT INTO signals (id, t, event, setup, lg, ticker, status, entry, deadline, ctx) VALUES ('held', ?, ?, 'nba_recovery', 'nba', ?, 'open', 0.45, ?, ?)").run(T - 60, ev, A, T + 1000, JSON.stringify({ maxBehind: 20 }));
      S.kalshi[A] = S.q(0.38, 0.4); S.app['/api/sports'] = { t: T - age, games: [{ lg: 'nba', event: ev, state: 'live', start: T - 900, a: 'BOS', b: 'NYK', an: 'Boston', bn: 'New York', at: A, bt: ev + '-NYK', ab: 0.38, aa: 0.4, bb: 0.6, ba: 0.62, az: 50, bz: 50, aq: 50, bq: 50, sa: 4, sb: 24, period: 1, clock: 600 }], inj: [], teams: [], feeds: {} };
      const n = await S.run(); assert.ok(!n.brainError, n.brainError); assert.strictEqual(S.one("SELECT status FROM signals WHERE id = 'held'").status, age ? 'open' : 'invalid', 'scoreboard read ' + age + ' seconds ago, trade opened 60 seconds ago');
    } finally { S.done(); } }
    // H6: the scanner
    const t0 = 1798000200000; let live = true; const EVT = 'KXATPMATCH-26DEC28AB'; const names = ['Arthur Able', 'Bobby Brown']; const iso = (ms) => new Date(ms).toISOString(); const S1 = 'KXATPSETWINNER-26DEC28AB-1-A';
    const candle = (ageS, bid, ask) => ({ end_period_ts: t0 / 1000 - ageS, yes_bid: { close_dollars: bid }, yes_ask: { close_dollars: ask } });
    const kget = async (route, qq) => { const p = qq || {};
      if (route === '/markets/candlesticks') return { markets: [{ market_ticker: p.market_tickers, candlesticks: p.market_tickers === S1 ? [candle(300, 0.99, 1)] : [candle(8200, 0.59, 0.61)] }] };
      if (p.series_ticker === 'KXATPMATCH') return { markets: names.map((name) => ({ event_ticker: EVT, yes_sub_title: name, ticker: EVT + '-' + name[0], yes_bid_dollars: 0.49, yes_ask_dollars: 0.51, yes_ask_size_fp: '100.00', occurrence_datetime: iso(t0 + 3600000) })) };
      if (p.tickers) return { markets: [{ ticker: S1, result: 'yes', close_time: iso(t0 - 300000), yes_bid_dollars: 0.99, yes_ask_dollars: 1 }] };
      return { markets: [], candlesticks: [], trades: [] }; };
    const getJson = async (url) => (String(url).indexOf('/events') >= 0 ? [{ id: 'pm', slug: 'atp-able-brown', title: names.join(' vs '), startTime: iso(t0 - 7200000), live, ended: false, score: '6-4, 0-0', markets: [{ sportsMarketType: 'moneyline', conditionId: 'c', outcomes: JSON.stringify(names), outcomePrices: '["0.50","0.50"]', clobTokenIds: '["tok-a","tok-b"]', closed: false, active: true, acceptingOrders: true, bestBid: 0.49, bestAsk: 0.51 }] }] : []);
    for (const points of [null, ['0', '40']]) for (const on of [true, false]) await withLibs({ now: () => t0, kget, getJson }, async (lib) => {
      live = on; lib('feed').live = async () => ({ asOf: iso(t0), matches: points ? [{ p1: names[0], p2: names[1], tour: 'ATP', k1: 'able', k2: 'brown', server: 1, points, games: [[6, 0], [4, 0]], t: iso(t0 - 1000) }] : [] });
      const m = (await lib('scan').scan()).matches[0]; const d = await lib('detail').detail(EVT, null, null, {});
      // in the window only when the scoreboard says in play AND nothing shows a point of the new set played
      assert.deepStrictEqual([m.inWindow, m.boardLive], [on && !points, on], JSON.stringify({ on, points, inWindow: m.inWindow, live: m.live }));
      if (!on) { assert.ok(!m.live, 'a live estimate on a match the scoreboard says is not in play'); assert.ok(!(m.call && m.call.live), JSON.stringify(m.call)); assert.notStrictEqual(d.read.level, 'lean', 'the match page recommends a side: ' + d.read.title); }
    });
  });

  // ================================================================== H7: what a tape covers, and what "nothing" means
  await check('H7 money flow: a tape that stopped early covers nothing in the second it stopped in, a print whose two prices contradict each other is not a print, and "could not be read" is not "no trades". One side read only back to a trade 200 seconds ago: that trade is in no figure (its $40,000 was counted). A print priced 1¢ yes and 50¢ no: both sides withheld ($40,000 against $420 opened two paper plans). One tape failing: the Money row says unavailable (it came back exactly like a game nobody had traded)', async () => {
    const t0 = 1798000200; const A = 'KXNFLGAME-26DEC28DENKC-DEN'; const B = 'KXNFLGAME-26DEC28DENKC-KC'; const g = { a: { ticker: A }, b: { ticker: B } };
    const tr = (id, ago, n, o) => Object.assign({ trade_id: id, taker_outcome_side: 'yes', count_fp: String(n), yes_price_dollars: '0.50', no_price_dollars: '0.50', created_time: new Date((t0 - ago) * 1000).toISOString() }, o);
    const run = async (a, b, cursorA) => { let f; await withLibs({ now: () => t0 * 1000, kget: async (u, q) => (u === '/markets/trades' ? (q.ticker === A ? { trades: a, cursor: cursorA || null } : { trades: b }) : { markets: [] }) }, async (lib) => { f = await lib('ufc').flow(g, 600, 3); }); return f; };
    let f = await run([tr('a1', 200, 80000)], [tr('b1', 60, 42000)]); assert.deepStrictEqual([f.m10.a, f.m10.b], [40000, 21000], 'control: both tapes whole');
    f = await run([tr('a1', 200, 80000)], [tr('b1', 60, 42000)], 'more'); assert.deepStrictEqual([f.m10, f.complete, f.since, f.all.a, f.all.b], [null, false, 199, 0, 21000], 'the trade in the second the tape stopped in was counted: ' + JSON.stringify(f.all));
    f = await run([tr('a1', 200.4, 80000), tr('a2', 150, 20000)], [tr('b1', 60, 42000)], 'more'); assert.deepStrictEqual([f.since, f.all.a], [200, 10000], 'what is after that second still counts');
    f = await run([tr('a1', 200, 80000)], [tr('b1', 60, 42000, { yes_price_dollars: '0.01' })]); assert.deepStrictEqual([f.m10, f.complete], [null, false], 'a print priced 1¢ and 50¢ was used: ' + JSON.stringify(f.m10));
    f = await run([tr('a1', 200, 80000)], [tr('b1', 60, 42000, { yes_price_dollars: '0.38', no_price_dollars: '0.62' })]); assert.deepStrictEqual([f.m10.a, f.m10.b], [40000, 15960], 'control: 38¢ and 62¢ is one price');
    const U = require(path.join(root, 'lib', 'ufc.js')); assert.strictEqual(U.fill({ count_fp: '10', yes_price_dollars: '0.40', taker_outcome_side: 'yes', created_time: new Date(t0 * 1000).toISOString() }, 'T', t0).price, 0.4, 'control: a print that gives one price is read');
    // the Money rows
    const EVN = 'KXNFLGAME-26DEC28DENKC'; const mk = (code) => ({ event_ticker: EVN, ticker: EVN + '-' + code, status: 'active', result: '', yes_sub_title: code, yes_bid_dollars: 0.49, yes_ask_dollars: 0.51, yes_bid_size_fp: '100.00', yes_ask_size_fp: '100.00', occurrence_datetime: new Date((t0 + 3600) * 1000).toISOString() });
    const rowOf = async (trades) => { let r; await withLibs({ now: () => t0 * 1000, kget: async (u, q) => { if (u === '/markets' && q && q.series_ticker === 'KXNFLGAME') return { markets: [mk('DEN'), mk('KC')] }; if (u === '/markets/trades') return trades(q); return { markets: [], trades: [] }; }, getJson: async () => ({}) }, async (lib) => { r = (await lib('sports').money()).rows.find((x) => x.event === EVN); }); return r; };
    const none = await rowOf(() => ({ trades: [] })); const down = await rowOf((q) => { if (/-DEN$/.test(q.ticker)) return { trades: [tr('a1', 60, 80000)] }; throw new Error('trade feed offline'); });
    const bad = await rowOf((q) => (/-DEN$/.test(q.ticker) ? { trades: [tr('a1', 60, 80000)] } : { error: 'no list' })); const whole = await rowOf((q) => ({ trades: [tr(q.ticker, 60, 80000)] }));
    assert.deepStrictEqual([none.flow, none.f, down.flow, down.f, bad.flow, bad.f, whole.flow, whole.f && whole.f.a], ['none', null, 'unavailable', null, 'unavailable', null, 'whole', 40000], JSON.stringify([none, down].map((r) => [r.flow, r.f])));
    assert.ok(/if \(r\.flow === 'unavailable'\) a\.appendChild\(el\('div', 'small', 'The trades for this one could not be read just now'/.test(read('assets/app.js')), 'and the page says so');
  });

  // ================================================================== H8: netted by market before anything is left out
  await check('H8 wallets: a sale that cancels a buy counts even when its row is incomplete. The sale has no slug: it is in the same market by its condition and the two net to nothing (a $20k add was announced). The sale does not say what kind of row it is: the window is unread, and nothing is announced. A holding of 120,000 shares under a status this code does not know is not "sold out", and 300,000 opposing shares under one are not left out of "the whole position". "Whole position" is said only when the wallet\'s whole list was read', async () => {
    const t0 = 1798000200; const slug = 'nba-den-okc-2026-12-28'; const cond = '0xdef'; const w = { w: '0xw1', name: 'Demo', volume: 1e6, pnl: 50000, cats: [{ k: 'NBA', grade: 'strong', net: 10000, n: 100, roi: 0.1 }] };
    const den = { condition_id: cond, slug, event_slug: slug, title: 'Denver vs Oklahoma City', status: 'OPEN', avg_price: 0.5, current_price: 0.5, current_size: 120000, outcome: 'Denver', opposite_outcome: 'Oklahoma City', outcome_index: 0 }; const okc = Object.assign({}, den, { outcome: 'Oklahoma City', opposite_outcome: 'Denver', outcome_index: 1, current_size: 5 });
    const fill = (ago, side, size, o) => { const r = Object.assign({ timestamp: t0 - ago, type: 'TRADE', side: side || 'BUY', condition_id: cond, slug, title: den.title, outcome: 'Denver', outcome_index: 0, usdc_size: (size || 40000) / 2, size: size || 40000 }, o); for (const k of Object.keys(r)) if (r[k] === undefined) delete r[k]; return r; };
    const page = (rows, next) => ({ data: rows, pagination: { has_more: !!next, next_cursor: next } });
    const run = async (activity, held, book) => { let out = null; await withLibs({ now: () => t0 * 1000, getJson: async (url) => { const u = new URL(String(url)); if (u.pathname.indexOf('/activity') >= 0) return activity; return u.searchParams.has('condition') ? held : book === undefined ? held : book; } },
      async (lib) => { out = await lib('alerts').check(w, t0 - 10800, { minutes: 180, minStake: 50000, minAdd: 10000, maxPages: 4 }); }); return out; };
    const adds = (r) => r.alerts.filter((a) => !a.sell).map((a) => [a.outcome, a.added]); const note = (a) => { const n = Core.whaleNote(a); return n.title + ' | ' + n.body; };
    let r = await run(page([fill(12)]), page([den])); assert.deepStrictEqual(adds(r), [['Denver', 20000]], 'control: a clean add');
    r = await run(page([fill(12), fill(42, 'SELL')]), page([den])); assert.deepStrictEqual([adds(r), r.partial], [[], false], 'control: a whole sale cancels the buy');
    r = await run(page([fill(12), fill(42, 'SELL', 40000, { slug: undefined })]), page([den])); assert.deepStrictEqual([adds(r), r.partial], [[], false], 'a sale with no slug was left out, and the buy it cancels was announced: ' + JSON.stringify(adds(r)));
    r = await run(page([fill(12), fill(42, 'SELL', 40000, { type: undefined })]), page([den])); assert.deepStrictEqual([adds(r), r.partial, r.why], [[], true, 'unreadable'], 'a sale that does not say it is a trade was passed over: ' + JSON.stringify(adds(r)));
    r = await run(page([fill(12, 'BUY', 40000, { slug: undefined })]), page([den])); assert.deepStrictEqual([adds(r), r.partial, r.why], [[], true, 'unreadable'], 'a fill nobody can place in a sport');
    r = await run(page([fill(12), { timestamp: t0 - 30, type: 'REWARD', usdc_size: 3 }]), page([den])); assert.deepStrictEqual(adds(r), [['Denver', 20000]], 'control: a row of another kind, said to be one, is not a fill and stops nothing');
    // statuses
    r = await run(page([fill(12)]), page([den, Object.assign({}, okc, { status: 'PENDING', current_size: 300000 })])); assert.deepStrictEqual([adds(r), r.unread], [[], 1], '300,000 opposing shares under an unknown status were left out: ' + JSON.stringify(r.alerts.map((a) => a.net)));
    r = await run(page([fill(12)]), page([den, Object.assign({}, okc, { status: 'CLOSED', current_size: 0 })])); assert.strictEqual(adds(r).length, 1, 'control: an empty row can have any status');
    const sale = page([fill(12, 'SELL', 100000)]);
    r = await run(sale, page([Object.assign({}, den, { status: 'PENDING' })])); assert.deepStrictEqual([r.alerts[0].kind, r.alerts[0].heldShares], ['trim', null]); assert.ok(/could not be read/.test(note(r.alerts[0])) && !/sold out|nothing left/i.test(note(r.alerts[0])), '120,000 shares under PENDING: ' + note(r.alerts[0]));
    r = await run(sale, page([Object.assign({}, den, { current_size: 0 })])); assert.ok(/sold out of Denver/.test(note(r.alerts[0])), 'control: ' + note(r.alerts[0]));
    // the wallet's whole list
    const grouped = (rr) => rr.alerts.filter((a) => a.grouped)[0];
    r = await run(page([fill(12)]), page([den, okc]), page([den, okc])); assert.ok(grouped(r) && /Whole position: paid/.test(note(grouped(r))), 'control: ' + JSON.stringify(r.alerts.map(note)));
    for (const [what, book] of [['no list', { error: 'unavailable' }], ['stopped early', page([den, okc], 'next')]]) { r = await run(page([fill(12)]), page([den, okc]), book); const a = grouped(r); assert.ok(a && a.bookPartial && !/whole position/i.test(note(a)) && /Known so far/.test(note(a)), 'the wallet\'s list of holdings: ' + what + ', and the note says: ' + (a && note(a))); }
  });

  // ================================================================== H9: the bout before, once
  await check('H9 UFC: an ended bout opens the favourite of the bout right after it, once. On a three-bout card A ends and B\'s favourite is opened. B then leaves the list, with Kalshi saying it is still trading, or saying nothing: C\'s favourite is NOT opened on A\'s old result (it was, "after A"). When Kalshi confirms B, C\'s is opened after B. The Polymarket market for a bout has to be the same two fighters, and its outcome ids are passed on in our order', async () => {
    const t0 = 1798000200; const iso = (s) => new Date(s * 1000).toISOString(); const EV1 = 'KXUFCFIGHT-26DEC28AAABBB';
    const mk = (code, name, bid, ask) => ({ event_ticker: EV1, ticker: EV1 + '-' + code, status: 'active', result: '', yes_sub_title: name, yes_bid_dollars: bid, yes_ask_dollars: ask, yes_bid_size_fp: '100.00', yes_ask_size_fp: '100.00', occurrence_datetime: iso(t0 + 7200) });
    for (const [what, players, want] of [['two other fighters with the same surnames', ['Adam Alpha', 'Adam Bravo'], null], ['one fighter the same, one not', ['Jack Alpha', 'Adam Bravo'], null], ['the same fighters', ['Jack Alpha', 'Jack Bravo'], { price: [0.7, 0.3], tokens: ['11', '22'] }], ['listed the other way round', ['Jack Bravo', 'Jack Alpha'], { price: [0.7, 0.3], tokens: ['11', '22'] }], ['an initial', ['J. Alpha', 'Jack Bravo'], { price: [0.7, 0.3], tokens: ['11', '22'] }]])
      await withLibs({ now: () => t0 * 1000, kget: async (u, q) => (u === '/markets' && q && q.series_ticker === 'KXUFCFIGHT' ? { markets: [mk('AAA', 'Jack Alpha', 0.66, 0.68), mk('BBB', 'Jack Bravo', 0.32, 0.34)] } : { markets: [], trades: [] }),
        getJson: async (url) => (/gamma-api\.polymarket\.com\/events/.test(String(url)) ? [{ slug: 'ufc-x', title: 'x', startTime: iso(t0 + 7200), markets: [{ slug: 'ufc-x', conditionId: '0xa', clobTokenIds: JSON.stringify(players[0] === 'Jack Bravo' ? ['22', '11'] : ['11', '22']), outcomes: JSON.stringify(players), outcomePrices: JSON.stringify(players[0] === 'Jack Bravo' ? ['0.30', '0.70'] : ['0.70', '0.30']), active: true, closed: false }] }] : {}) },
        async (lib) => { const d = await lib('ufc').detail(EV1); assert.deepStrictEqual(d.pm ? { price: d.pm.price, tokens: d.pm.tokens } : null, want, what + ': ' + JSON.stringify(d.pm)); });
    if (!sqlite) return;
    const F = (code, hour, state) => ({ lg: 'ufc', card: '26DEC28', event: 'KXUFCFIGHT-26DEC28' + code, state, start: hour, a: code.slice(0, 3), b: code.slice(3), an: code.slice(0, 3), bn: code.slice(3), at: 'KXUFCFIGHT-26DEC28' + code + '-' + code.slice(0, 3), bt: 'KXUFCFIGHT-26DEC28' + code + '-' + code.slice(3), ab: 0.66, aa: 0.68, bb: 0.32, ba: 0.34, aq: 100, bq: 100, sa: null, sb: null, period: null, clock: null, book: null });
    for (const says of ['still trading', 'nothing', 'finished', 'finished a minute later']) {
      const S = await logger('h9card' + says, { env: { EVERY: '1' } }); try {
        const T = S.now(); const A = (st) => F('AAABBB', T - 3600, st); const Bb = (st) => F('CCCDDD', T, st); const C = F('EEEFFF', T + 3600, 'upcoming');
        const feed = (games) => { S.app['/api/sports'] = { t: S.now(), games, inj: [], teams: [], feeds: {} }; S.app['/api/alerts'] = { alerts: [] }; };
        const after = () => S.all("SELECT ticker, ctx FROM signals WHERE setup = 'ufc_fav' ORDER BY t").map((r) => [r.ticker.split('-').pop(), JSON.parse(r.ctx).after.slice(-6)]);
        feed([A('live'), Bb('upcoming'), C]); await S.run();
        S.clock += 60000; S.kalshi[A().at] = Object.assign({ status: 'finalized', result: 'yes' }, S.q(0.99, 1)); feed([Bb('live'), C]); await S.run();                 // A is over: B's favourite
        assert.deepStrictEqual(after(), [['CCC', 'AAABBB']], 'the fixture: ' + JSON.stringify(after()));
        S.clock += 60000; const bq = says === 'still trading' ? S.q(0.55, 0.57) : says === 'finished' ? Object.assign({ status: 'finalized', result: 'yes' }, S.q(0.99, 1)) : null; if (bq) S.kalshi[Bb().at] = bq; feed([C]); let n = await S.run(); assert.ok(!n.brainError, n.brainError);
        if (says === 'finished a minute later') { assert.deepStrictEqual(after().length, 1, 'opened before B was confirmed'); S.clock += 60000; S.kalshi[Bb().at] = Object.assign({ status: 'finalized', result: 'yes' }, S.q(0.99, 1)); feed([C]); n = await S.run(); }
        assert.deepStrictEqual(after(), /finished/.test(says) ? [['CCC', 'AAABBB'], ['EEE', 'CCCDDD']] : [['CCC', 'AAABBB']], 'B left the list and Kalshi says ' + says + ': ' + JSON.stringify(after()));
        S.clock += 60000; feed([C]); await S.run(); assert.strictEqual(after().length, /finished/.test(says) ? 2 : 1, 'and nothing more a minute later');
      } finally { S.done(); }
    }
  });

  // ================================================================== M2: what is open now, before what is not due yet
  await check('M2 timed exits: a stop that has been reached is the most urgent thing a run has, and a window that is open now comes before one that is not. A stop with 40 seconds left beside 120 samples due: it is asked about and sold at 38¢ (it was not asked, expired as missed, and the run reported nothing deferred). One sample 40 seconds from closing behind 300 exits still 40 seconds away: the sample is taken (the 300 filled the run and it expired)', async () => {
    if (!sqlite) return;
    for (const n of [120, 119, 0]) {
      const S = await logger('m2stop' + n); try {
        await S.run(); const now = S.now(); const add = S.db.prepare("INSERT INTO signals (id, t, event, setup, lg, ticker, status, entry, deadline, seen, stop, stop_t) VALUES (?,?,?,?,'nba',?,'open',.45,?,?,?,?)");
        for (let i = 0; i < n; i++) { add.run('s' + i, now - 300, 'e' + i, 'half_dog', TK(i), null, now - 60, null, null); S.kalshi[TK(i)] = S.q(0.5, 0.52); }         // each with its 5 minute sample due now
        add.run('stopped', now - 1200, 'evs', 'nba_recovery', TK(9000), now + 1200, now - 60, 'behind', now - 260); S.kalshi[TK(9000)] = S.q(0.38, 0.4);            // reached 260 seconds ago: 40 left
        const note = await S.run(); assert.ok(!note.brainError, note.brainError); const row = S.one("SELECT status, exit, miss FROM signals WHERE id = 'stopped'");
        assert.deepStrictEqual([row.status, row.exit], ['invalid', 0.38], n + ' samples beside it: ' + JSON.stringify(row) + ' ' + JSON.stringify(note.signals && note.signals.windows));
        assert.deepStrictEqual(note.signals.windows, { due: n + 1, asked: Math.min(n + 1, 120), deferred: Math.max(0, n + 1 - 120), perRun: 120 }, 'the stop is counted with what was due');
      } finally { S.done(); }
    }
    for (const n of [300, 299]) {
      const S = await logger('m2future' + n); try {
        await S.run(); const now = S.now(); const add = S.db.prepare("INSERT INTO signals (id, t, event, setup, lg, ticker, status, entry, deadline, seen, m5, m5_t) VALUES (?,?,?,?,'nba',?,'open',.45,?,?,?,?)");
        for (let i = 0; i < n; i++) { add.run('x' + i, now - 320, 'e' + i, 'score_follow', TK(i), now + 40, now - 60, 0.5, now - 20); S.kalshi[TK(i)] = S.q(0.5, 0.52); }      // exits not due for another 40 seconds
        add.run('open', now - 350, 'evo', 'half_dog', TK(9000), null, now - 120, null, null); S.kalshi[TK(9000)] = S.q(0.38, 0.4);                                      // its 5 minute sample has 40 seconds left
        const note = await S.run(); assert.ok(!note.brainError, note.brainError);
        assert.strictEqual(S.one("SELECT m5 FROM signals WHERE id = 'open'").m5, 0.38, n + ' exits not yet due ahead of it: ' + JSON.stringify(S.one("SELECT m5, miss FROM signals WHERE id = 'open'")) + ' ' + JSON.stringify(note.signals && note.signals.windows));
      } finally { S.done(); }
    }
  });

  // ================================================================== M4: a result that is not settled is not a result
  await check('M4 evidence: a game is scored only on a result that is settled. Two exports, equally new, that give different final scores for the same minute: the game has no result, whichever file is read first (the same 69.6% forecast scored 0.0924 or 0.4844 by file order). A closing score followed by a later row in play: no result (the old closing score stood). The evaluation says how many games were left out. A later correction still decides', async () => {
    const E = require(path.join(root, 'scripts', 'evaluate.js')); const ev = 'KXNBAGAME-26DEC28BOSNYK'; const A = ev + '-BOS'; const B = ev + '-NYK';
    const row = (t, o) => Object.assign({ t, src: t, lg: 'nba', event: ev, state: 'live', a_bid: 0.48, a_ask: 0.5, b_bid: 0.5, b_ask: 0.52, a_score: 4, b_score: 4, period: 1, clock: 600, a_ticker: A, b_ticker: B, pre: 0.7, pre_k: 1 }, o);
    const fin = (t, a, b) => row(t, { state: 'closing', period: 4, clock: 0, a_score: a, b_score: b });
    const grade = (list) => { const recs = E.fromGames(list); const out = E.evaluate(recs, { split: 0 }); return { outcome: recs.map((r) => r.outcome), why: recs.map((r) => r.unresolved || null), scored: out.testScored, brier: out.probability && out.probability.model ? out.probability.model.brier : null, left: out.unresolvedGames || null, warned: out.warnings.filter((w) => /no settled result/.test(w)).length }; };
    const both = (list) => { const a = grade(list); const b = grade(list.slice().reverse()); assert.deepStrictEqual(a, b, 'the order of the files changed the answer: ' + JSON.stringify([a, b])); return a; };
    const win = { snaps: [row(100), fin(160, 101, 95)] }; const loss = { snaps: [row(100), fin(160, 95, 101)] };
    let g = both([win, loss]); assert.deepStrictEqual([g.outcome, g.why, g.scored, g.left, g.warned], [[null], ['conflict'], 0, { events: 1, records: 1, why: { conflict: 1 } }, 1], JSON.stringify(g));
    g = both([win, { snaps: [row(220, { period: 4, clock: 21, a_score: 101, b_score: 101 })] }]); assert.deepStrictEqual([g.outcome.every((x) => x === null), g.why[0], g.scored], [true, 'resumed', 0], 'a closing score from before play resumed stood: ' + JSON.stringify(g));
    g = both([win, { snaps: [row(100), fin(160, 101, 95), fin(220, 95, 101)] }]); assert.deepStrictEqual([g.outcome, g.scored, g.left], [[0], 1, null], 'control: a later export with a corrected final decides');
    g = both([win, win]); assert.deepStrictEqual([g.outcome, g.scored, g.brier !== null], [[1], 1, true], 'control: the same export twice is one game');
    g = both([win, { snaps: [row(100), fin(160, 102, 95)] }]); assert.deepStrictEqual([g.outcome, g.scored], [[1], 1], 'control: equally new exports that name the same winner agree on the result');
    g = both([{ snaps: [row(100), fin(160, 101, 95)] }, { snaps: [row(100, { a_bid: 0.3, a_ask: 0.32 }), fin(160, 101, 95)] }]); assert.deepStrictEqual(g.outcome, [], 'two equally new exports that disagree about a minute in play: that minute is nobody\'s observation');
  });

  for (const r of results) console.log(r);
  const bad = results.filter((r) => r.startsWith('FAIL')).length;
  console.log('\n' + (results.length - bad) + ' of ' + results.length + ' checks passed (follow-up to the review of 935881e).');
})();
