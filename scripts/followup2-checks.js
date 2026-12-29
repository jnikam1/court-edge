// Regressions for the follow-up review of 1f3f333 (items H1 to H9, the tennis cache, and M1 to M4), on top of the four
// files before it. Offline: the network, the clock, the database, the browser page and the phone are all faked in
// scripts/harness.js, and every number here is made up. Run with `npm test`.
// Each check says which item it pins down and what used to happen. Every one of them fails on 1f3f333.
'use strict';
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const { root, sqlite, logger, withLibs, page } = require('./harness.js');
const Core = require(path.join(root, 'assets', 'core.js'));
const results = [];
const check = async (name, fn) => { try { await fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /followup2-checks/.test(l))); } };
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// ---- one made-up NFL game, as the app's own endpoints describe it
const EV = 'KXNFLGAME-26DEC28DENKC'; const DEN = EV + '-DEN'; const KC = EV + '-KC'; const PHONE = 'https://web.push.apple.com/QFollow2';
function nfl(P, o) {
  const x = Object.assign({ denBid: 0.26, denAsk: 0.27, kcBid: 0.73, kcAsk: 0.74, bidSize: 500 }, o || {});
  const den = { code: 'DEN', name: 'Denver', ticker: DEN, bid: x.denBid, ask: x.denAsk, bidSize: x.bidSize, score: 17 };
  const kc = { code: 'KC', name: 'Kansas City', ticker: KC, bid: x.kcBid, ask: x.kcAsk, bidSize: 500, score: 24 };
  const d = { kind: 'game', league: 'nfl', label: 'NFL', event: EV, a: den, b: kc, state: 'live', text: 'Q4 · 5:28', hasScores: true, model: { live: { a: 0.24 } }, asOf: new Date(P.now).toISOString(), volume: 220000, favA: false, pre: 0.46, midA: (den.bid + den.ask) / 2,
    inj: { a: [], b: [] }, chart: [[1798495200, 0.45], [1798495260, 0.4]], move: { m5: -0.1, m15: -0.2, m60: -0.3 }, read: { level: 'pass', title: 'Watch the game clock' }, makerFee: !!x.makerFee };
  if (x.feeMult) d.feeMult = x.feeMult;
  if (x.pm) d.pm = typeof x.pm === 'function' ? x.pm(P) : x.pm;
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
const pmOf = (cond, bid) => (P) => ({ slug: 'nfl-den-kc-2026-12-28', cond, price: [bid + 0.005, 0.995 - bid], bid: [bid, 0.99 - bid], tokens: [cond + '-yes', cond + '-no'], at: P.now });
const HOLD = { id: 45, t: 1798000000, venue: 'kalshi', event: EV, ticker: DEN, title: 'Denver v Kansas City', side: 'a', name: 'Denver', qty: 100, price: 0.5, fee: 1.75, cost: 51.75, target: 0.8, stop: null, status: 'open', exit: null };
const RULE = { id: 'r1', event: EV, ticker: DEN, side: 'a', name: 'Denver', title: 'Denver v Kansas City', op: 'bid>=', price: 0.8, created: 1798000000, fired: null, remote: false, rev: 1798000000000 };
const mem = (journal, rules) => ({ 'ce-journal': JSON.stringify(journal || []), 'ce-rules': JSON.stringify(rules || []) });
const armed = async (S) => ((await S.post('/rules/list', { endpoint: PHONE })).body.rules || []).filter((r) => !r.fired);
const TK = (i) => 'KXNBAGAME-26DEC28T' + i + '-AAA';
const gate = () => { let open; let reached; const there = new Promise((r) => { reached = r; }); const go = new Promise((r) => { open = r; }); return { open, there, wait: async () => { reached(); await go; } }; };

(async () => {
  // ================================================================== H1: the sheet is for the market that was picked
  await check('H1 trade sheet: the market is fixed when it is picked. Polymarket replaces the market for the matchup, at the same 37¢, while the sheet is open: Save records nothing against the replacement until the outcome is picked again, and a fill typed by hand is kept on the market that was picked, after one more tap', async () => {
    // a suggested (untyped) position
    let P = await gamePage({ pm: pmOf('cond-old', 0.36) }); pickDenver(P); P.els.actTrade.click(); P.tap(P.els.sheetIn, 'Polymarket');
    assert.ok(/135 at 37¢/.test(P.els.sheetIn.textContent), P.els.sheetIn.textContent);
    P.now += 12000; P.set({ pm: pmOf('cond-new', 0.36) }); await P.wake();
    assert.ok(/Polymarket now lists a different market/.test(P.els.sheetIn.textContent), 'the open sheet says so as soon as the page has the replacement');
    P.tap(P.els.sheetIn, 'Save position');
    assert.strictEqual(P.read('journal').length, 0, 'saved against a market that was never picked: ' + JSON.stringify(P.read('journal').map((x) => x.cond))); assert.ok(/That market has changed/.test(P.els.toast.textContent), P.els.toast.textContent);
    P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal').length, 0, 'a second tap is not a pick');
    P.tap(P.els.sheetIn, /^Denver to win/); P.tap(P.els.sheetIn, 'Save position');
    let x = P.read('journal')[0]; assert.ok(x, 'picked again: saved'); assert.strictEqual(x.cond, 'cond-new'); assert.strictEqual(x.token, 'cond-new-yes'); assert.strictEqual(x.source, 'quote');
    // a fill typed by hand
    P = await gamePage({ pm: pmOf('cond-old', 0.36) }); pickDenver(P); P.els.actTrade.click(); P.tap(P.els.sheetIn, 'Polymarket');
    P.type(P.inputs(P.els.sheetIn)[0], 37); P.type(P.inputs(P.els.sheetIn)[1], 30);
    P.now += 12000; P.set({ pm: pmOf('cond-new', 0.36) }); await P.wake(); P.tap(P.els.sheetIn, 'Save position');
    assert.strictEqual(P.read('journal').length, 0, 'the first tap only says what happened'); assert.ok(/Tap Save again to record your fill against the market you picked/.test(P.els.toast.textContent), P.els.toast.textContent);
    P.tap(P.els.sheetIn, 'Save position'); x = P.read('journal')[0];
    assert.ok(x, 'the typed fill is recorded'); assert.deepStrictEqual([x.cond, x.token, x.qty, x.price, x.source], ['cond-old', 'cond-old-yes', 30, 0.37, 'manual'], 'on the market that was picked, never the replacement');
    // control: nothing replaced, one tap
    P = await gamePage({ pm: pmOf('cond-old', 0.36) }); pickDenver(P); P.els.actTrade.click(); P.tap(P.els.sheetIn, 'Polymarket'); P.now += 12000; await P.wake(); P.tap(P.els.sheetIn, 'Save position');
    assert.strictEqual(P.read('journal')[0].cond, 'cond-old');
  });

  // ================================================================== H2: what is saved is what was on the screen
  await check('H2 trade sheet: Save stores only the total the person last had in front of them. With 100 contracts typed, the fee doubles behind the open sheet: the sheet shows $29.76, the first tap stores nothing and says the total changed from $28.38, and the second stores $29.76. Teams swapping rows is not a change', async () => {
    const P = await gamePage(); pickDenver(P); P.els.actTrade.click(); P.type(P.inputs(P.els.sheetIn)[1], 100);
    assert.ok(/100 at 27¢ is \$27\.00 plus a \$1\.38 fee: \$28\.38 in all/.test(P.els.sheetIn.textContent), P.els.sheetIn.textContent);
    P.now += 12000; P.set({ feeMult: 2 }); await P.wake();
    assert.ok(/\$29\.76 in all/.test(P.els.sheetIn.textContent) && !/\$28\.38 in all/.test(P.els.sheetIn.textContent), 'the open sheet follows the page: ' + P.els.sheetIn.textContent);
    assert.ok(/changed while this was open/.test(P.els.sheetIn.textContent), 'and says it has moved since the last thing the person did');
    P.tap(P.els.sheetIn, 'Save position');
    assert.strictEqual(P.read('journal').length, 0, 'stored ' + JSON.stringify(P.read('journal').map((x) => x.cost)) + ' on the first tap'); assert.ok(/The total has changed/.test(P.els.toast.textContent) && /\$28\.38/.test(P.els.toast.textContent) && /\$29\.76/.test(P.els.toast.textContent), P.els.toast.textContent);
    P.tap(P.els.sheetIn, 'Save position'); const x = P.read('journal')[0]; assert.ok(x); assert.strictEqual(Math.round(x.cost * 100), 2976); assert.strictEqual(Math.round(x.fee * 100), 276); assert.strictEqual(x.fm, 2);
    // the maker fee appearing on a resting order is a change of terms too
    const Q = await gamePage(); pickDenver(Q); Q.els.actTrade.click(); Q.tap(Q.els.sheetIn, 'Resting order filled'); Q.type(Q.inputs(Q.els.sheetIn)[1], 100); const before = Q.els.sheetIn.textContent; assert.ok(/no fee/.test(before), before);
    Q.now += 12000; Q.set({ makerFee: true }); await Q.wake(); Q.tap(Q.els.sheetIn, 'Save position'); assert.strictEqual(Q.read('journal').length, 0, 'a fee that was not on the screen was stored');
    Q.tap(Q.els.sheetIn, 'Save position'); assert.ok(Q.read('journal')[0].fee > 0);
  });

  await check('H2 resting orders: nothing is suggested from a crossed book. An 80¢ bid over a 27¢ ask used to suggest 62 contracts at 80¢. A fill typed by hand is still recorded, as entered by hand', async () => {
    const P = await gamePage({ denBid: 0.8, denAsk: 0.27 }); pickDenver(P); P.els.actTrade.click(); P.tap(P.els.sheetIn, 'Resting order filled');
    assert.strictEqual(P.inputs(P.els.sheetIn)[0].value, '', 'a price was suggested: ' + P.inputs(P.els.sheetIn)[0].value); assert.strictEqual(P.inputs(P.els.sheetIn)[1].value, ''); assert.ok(/the quote is crossed/.test(P.els.sheetIn.textContent), P.els.sheetIn.textContent);
    P.tap(P.els.sheetIn, 'Save position'); assert.strictEqual(P.read('journal').length, 0);
    P.type(P.inputs(P.els.sheetIn)[0], 30); P.type(P.inputs(P.els.sheetIn)[1], 10); P.tap(P.els.sheetIn, 'Save position');
    const x = P.read('journal')[0]; assert.ok(x, 'a typed fill is a record of something that happened'); assert.deepStrictEqual([x.price, x.qty, x.source, x.filled], [0.3, 10, 'manual', 'rest']);
  });

  // ================================================================== H3: one alert, several tabs, a device that may not store
  await check('H3 two tabs: a Pause that is still on its way when another tab resumes the alert is dropped when its answer comes back. It used to be sent again above the Resume and switch the alert off on the logger, with the other tab showing "On"', async () => {
    if (!sqlite) return;
    const S = await logger('h3late'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const r0 = Object.assign({}, RULE, { remote: true, rev: S.clock - 5000 });
      await S.post('/rules', { endpoint: PHONE, id: 'r1', rev: r0.rev, ticker: DEN, title: 't', op: 'bid>=', price: 0.8 });
      const g = gate(); let held = false; const sent = [];
      const slow = { post: async (p, b) => { if (p === '/rules/delete' && !held) { held = true; await g.wait(); } const r = await S.post(p, b); if (p !== '/rules/list') sent.push([p, b.rev, r.body.stale ? 'stale' : 'ok']); return r; }, get: (p) => S.get(p) };
      const shared = mem([], [r0]);
      const A = await gamePage({}, { mem: shared, log: slow, endpoint: PHONE, now: S.clock }); const B = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock + 1000 });
      await A.go('#alerts'); await B.go('#alerts');
      A.tap(A.els.rList, 'Pause'); await g.there;                                  // A's request is in the air
      B.view.fire('storage', { key: 'ce-rules' }); await B.drain(); B.tap(B.els.rList, 'Resume'); await B.drain();
      assert.strictEqual((await armed(S)).length, 1, 'B resumed it and the logger confirmed'); assert.ok(/On: push to this device/.test(B.els.rList.textContent), B.els.rList.textContent);
      g.open(); await A.drain(); await B.drain();                                    // A's Pause arrives late and is told it is stale
      assert.strictEqual((await armed(S)).length, 1, 'the stale Pause was sent again and switched the alert off: ' + JSON.stringify(sent));
      assert.strictEqual(sent.filter((x) => x[0] === '/rules/delete').length, 1, 'one Pause request, not two: ' + JSON.stringify(sent));
      const now = JSON.parse(shared['ce-rules'])[0]; assert.strictEqual(!!now.paused, false); assert.strictEqual(now.remote, true, 'and the stored alert still says what the logger has');
    } finally { S.done(); }
  });

  await check('H3 a position\'s alert when the device cannot store the change: an 80¢ target edited to 90¢ is not "none is set" and not "Alert on" (the logger still watches 80¢), and it is brought into line as soon as the device will store it. Deleting or closing does not say the alerts were removed when they were not, and they are removed later', async () => {
    if (!sqlite) return;
    for (const act of ['edit', 'delete', 'close']) {
      const S = await logger('h3quota' + act); try {
        await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const rr = Object.assign({}, RULE, { pos: HOLD.id, remote: true, rev: S.clock - 1000 });
        await S.post('/rules', { endpoint: PHONE, id: 'r1', rev: rr.rev, ticker: DEN, title: 't', op: 'bid>=', price: 0.8 });
        const shared = mem([HOLD], [rr]); let P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await P.go('#positions');
        P.failStore['ce-rules'] = true;                                               // the alerts cannot be written; the journal can
        if (act === 'edit') {
          P.tap(P.els.pOpen, 'Edit target and stop'); P.type(P.inputs(P.els.sheetIn)[0], 90); P.tap(P.els.sheetIn, 'Save'); await P.drain();
          assert.ok(/alert is still at 80¢/.test(P.els.toast.textContent) && !/none is set/.test(P.els.toast.textContent), P.els.toast.textContent);
          assert.ok(/Alert still at 80¢/.test(P.els.pOpen.textContent) && !/Alert on/.test(P.els.pOpen.textContent), 'the card says where the alert really is: ' + P.els.pOpen.textContent);
          assert.strictEqual((await armed(S))[0].price, 0.8); assert.strictEqual(P.read('journal')[0].alertsOwed, true);
          P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock + 60000 }); await P.go('#positions'); await P.drain();   // reopened, storage working
          assert.strictEqual((await armed(S))[0].price, 0.9, 'the logger was left watching 80¢'); assert.ok(/Alert on/.test(P.els.pOpen.textContent), P.els.pOpen.textContent); assert.strictEqual(P.read('journal')[0].alertsOwed, undefined);
        } else {
          if (act === 'delete') { P.tap(P.els.pOpen, 'Delete'); P.tap(P.els.pOpen, 'Tap again to delete'); } else P.tap(P.els.pOpen, 'Lost');
          await P.drain();
          assert.ok(!/alerts were removed/.test(P.els.toast.textContent) && /still armed/.test(P.els.toast.textContent), P.els.toast.textContent); assert.strictEqual((await armed(S)).length, 1);
          P = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock + 60000 }); await P.go('#positions'); await P.drain();
          assert.strictEqual((await armed(S)).length, 0, 'an alert outlived the position it belonged to'); assert.strictEqual(P.read('rules').filter((r) => !r.fired).length, 0);
        }
      } finally { S.done(); }
    }
    // a tab that never heard of the alert: closing the position there still removes it
    const S = await logger('h3stale'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const shared = mem([Object.assign({}, HOLD, { target: null })], []);
      const A = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); const B = await gamePage({}, { mem: shared, log: S, endpoint: PHONE, now: S.clock }); await A.go('#positions'); await B.go('#positions');
      B.tap(B.els.pOpen, 'Edit target and stop'); B.type(B.inputs(B.els.sheetIn)[0], 90); B.tap(B.els.sheetIn, 'Save'); await B.drain(); assert.strictEqual((await armed(S)).length, 1);
      A.tap(A.els.pOpen, 'Lost'); await A.drain();                                   // A's card was drawn before the alert existed
      assert.strictEqual((await armed(S)).length, 0, 'the alert B made stayed armed on a closed position');
    } finally { S.done(); }
  });

  await check('H3 the logger: two saves of one alert with the same revision and different prices cannot both be told "saved". The one that was not stored is told it conflicts, with what the logger has; a save let in before the phone signed off writes nothing afterwards', async () => {
    if (!sqlite) return;
    const hold = (S) => { const g = gate(); let first = true; const real = S.env.DB.batch; S.env.DB.batch = async (list) => { if (first) { first = false; await g.wait(); } return real(list); }; return g; };
    let S = await logger('h3same'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const rev = S.clock; const g = hold(S);
      const first = S.post('/rules', { endpoint: PHONE, id: 'r1', rev, ticker: TK(1), title: 't', op: 'bid>=', price: 0.8 }); await g.there;
      const second = await S.post('/rules', { endpoint: PHONE, id: 'r1', rev, ticker: TK(1), title: 't', op: 'bid>=', price: 0.9 }); g.open(); const one = await first;
      assert.strictEqual((await armed(S))[0].price, 0.9); assert.strictEqual(second.body.stale, undefined);
      assert.ok(one.body.stale && one.body.conflict && one.body.has.price === 0.9, 'both were told saved: ' + JSON.stringify([one.body, second.body]));
      // the page: told its save conflicts, it sends what it has stored once more under a fresh revision, and the two agree
      const mine = Object.assign({}, RULE, { ticker: TK(1), price: 0.8, rev, remote: false, sync: 'pending' });
      const P = await gamePage({}, { mem: mem([], [mine]), log: S, endpoint: PHONE, now: S.clock + 1000 }); await P.go('#alerts'); await P.drain();
      assert.strictEqual((await armed(S))[0].price, 0.8, 'the logger and this phone still disagree about the price'); assert.ok(/On: push to this device/.test(P.els.rList.textContent), P.els.rList.textContent); assert.ok(P.read('rules')[0].rev > rev);
    } finally { S.done(); }
    S = await logger('h3off'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const g = hold(S);
      const save = S.post('/rules', { endpoint: PHONE, id: 'r1', rev: S.clock, ticker: TK(1), title: 't', op: 'bid>=', price: 0.8 }); await g.there;
      assert.strictEqual((await S.post('/unsubscribe', { endpoint: PHONE })).status, 200); g.open(); const r = await save;
      assert.strictEqual(r.status, 403, JSON.stringify(r)); assert.strictEqual(S.one('SELECT COUNT(*) n FROM rules').n, 0, 'the save completed after the phone signed off'); assert.strictEqual(S.one('SELECT COUNT(*) n FROM rules_off').n, 0);
      await S.post('/subscribe', { endpoint: PHONE }); S.kalshi[TK(1)] = S.q(0.85, 0.88); await S.run(); assert.strictEqual(S.pushes.length, 0, 'and fired at the same address when it signed up again');
      assert.ok(S.one('SELECT gen FROM subs').gen, 'each sign-up has its own mark');
    } finally { S.done(); }
  });

  // ================================================================== H4: each phone's own alerts do not wait on shared work
  const whale = (S) => ({ id: 'tokenA|0x1|home', w: '0xw1', last: S.now() - 5, whale: 'Demo', stake: 60000, added: 60000, paid: 0.46, cur: 0.47, title: 'Demo event', cat: 'NFL', cond: '0x1', outcome: 'Home' });
  const scanOf = (S, alerts) => ({ asOf: new Date(S.clock).toISOString(), wallets: 1, failed: 0, partial: 0, alerts });
  await check('H4 the run: a shared write that fails does not stop the personal price check. The wallet note cannot be written in the minute a bid touches 81¢: the phone\'s 80¢ alert still fires that minute, and the wallet note goes out, once, the minute after', async () => {
    if (!sqlite) return;
    const S = await logger('h4shared', { env: { EVERY: '1' } }); try {
      S.app['/api/alerts'] = scanOf(S, []); await S.run(); await S.post('/subscribe', { endpoint: PHONE });
      await S.post('/rules', { endpoint: PHONE, id: 'r1', rev: S.clock, ticker: TK(1), title: 'A', op: 'bid>=', price: 0.8 });
      S.app['/api/alerts'] = scanOf(S, [whale(S)]); S.kalshi[TK(1)] = S.q(0.81, 0.83);
      let failed = 0; S.hooks.failBatch = (list) => { const hit = list.some((x) => /INTO notes/.test(x.sql)); if (hit) failed++; return hit; };
      const spike = await S.run(); S.hooks.failBatch = null;
      assert.ok(failed > 0 && spike.sharedError, 'the fixture did not fail the shared write'); assert.ok(spike.rules && spike.rules.fired === 1, 'the price check did not run in the minute the shared write failed: ' + JSON.stringify(spike.rules || spike));
      S.kalshi[TK(1)] = S.q(0.53, 0.55);                                              // back under the level: this minute was the only chance
      S.app['/api/alerts'] = scanOf(S, [whale(S)]); await S.run(); S.app['/api/alerts'] = scanOf(S, [whale(S)]); await S.run();
      const notes = (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes;
      assert.deepStrictEqual([notes.filter((n) => n.mine).length, notes.filter((n) => n.kind === 'whale').length], [1, 1], JSON.stringify(notes.map((n) => n.title)));
      assert.strictEqual(S.one("SELECT COUNT(*) n FROM notes WHERE kind = 'whale'").n, 1, 'and it is written once');
    } finally { S.done(); }
  });

  await check('H4 rules: an alert is retired only when its market is finished. An answer with no status, or a paused market, leaves it armed (and unjudged), so the 85¢ crossing a minute later still reaches the phone. A finalized market does retire it', async () => {
    if (!sqlite) return;
    for (const status of [null, 'inactive', 'finalized']) {
      const S = await logger('h4status' + status); try {
        await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/rules', { endpoint: PHONE, id: 'r1', rev: S.clock, ticker: TK(1), title: 'A', op: 'bid>=', price: 0.8 });
        S.kalshi[TK(1)] = Object.assign({ status }, S.q(0.9, 0.92)); const n1 = await S.run();   // even a 90¢ bid: a market that is not open has no price to reach
        S.kalshi[TK(1)] = S.q(0.85, 0.88); await S.run();
        if (status === 'finalized') { assert.strictEqual(S.one('SELECT fired FROM rules').fired, -1); assert.strictEqual(S.pushes.length, 0); }
        else { assert.strictEqual(S.pushes.length, 1, 'status ' + status + ': the alert was retired and the later crossing reached nobody'); assert.strictEqual(n1.rules.fired, 0, 'and nothing fired on the quote of a market that was not open'); assert.strictEqual(n1.rules.paused, 1); }
      } finally { S.done(); }
    }
  });

  await check('H4 what a phone is shown: the shared list is chosen for the phone before it is cut to twelve. Twelve research alerts in one minute no longer leave a phone that did not ask for them with an empty wake-up and the wallet alert unseen; a phone that did ask gets the wallet alert first', async () => {
    if (!sqlite) return;
    const S = await logger('h4list'); try {
      await S.run(); const RES = PHONE + 'R'; await S.post('/subscribe', { endpoint: PHONE }); await S.post('/subscribe', { endpoint: RES, research: true });
      const put = S.db.prepare('INSERT INTO notes (id, t, kind, research, body) VALUES (?,?,?,?,?)');
      for (let i = 1; i <= 12; i++) put.run('s-' + i, S.now(), 'signal', 1, JSON.stringify({ id: 's-' + i, kind: 'signal', t: S.now(), title: 'Paper test ' + i, body: 'x' }));
      put.run('w-1', S.now(), 'whale', 0, JSON.stringify({ id: 'w-1', kind: 'whale', t: S.now(), title: 'Wallet note', body: 'x' }));
      await S.run(); assert.ok(S.pushes.indexOf(PHONE) >= 0, 'the phone was woken');
      const plain = (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes; assert.deepStrictEqual(plain.map((n) => n.id), ['w-1'], 'a wake-up with nothing to show: ' + JSON.stringify(plain.map((n) => n.id)));
      const asked = (await S.post('/latest', { endpoint: RES, v: 2 })).body.notes; assert.strictEqual(asked[0].id, 'w-1', 'the wallet note comes before the research alerts'); assert.strictEqual(asked.length, 12);
      await S.post('/ack', { endpoint: PHONE, ids: ['w-1'] }); assert.strictEqual((await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.length, 0, 'and once shown it is not listed again');
    } finally { S.done(); }
  });

  // ================================================================== H5: a team is cleared only by a whole section
  await check('H5 injuries: a team\'s section covers the team only when it is whole. A section with no list, or one whose quarterback entry has lost its team, clears nobody; a section with an empty list still does', async () => {
    const GAME = 'KXNFLGAME-26DEC28DENKC'; const t0 = 1798000200; const iso = (s) => new Date(s * 1000).toISOString();
    const mk = (code, bid, ask) => ({ event_ticker: GAME, ticker: GAME + '-' + code, status: 'active', result: '', yes_sub_title: code, yes_bid_dollars: bid, yes_ask_dollars: ask, yes_bid_size_fp: '100.00', yes_ask_size_fp: '100.00', occurrence_datetime: iso(t0 + 14400) });
    const qb = (team, withTeam) => ({ athlete: Object.assign({ displayName: 'Quarter ' + team, position: { abbreviation: 'QB' } }, withTeam === false ? {} : { team: { abbreviation: team } }), date: iso(t0), status: 'Out' });
    const reports = { whole: [{ abbreviation: 'DEN', injuries: [qb('DEN')] }, { abbreviation: 'LAR', injuries: [qb('LAR')] }], empty: [{ abbreviation: 'DEN', injuries: [] }, { abbreviation: 'LAR', injuries: [qb('LAR')] }],
      noList: [{ abbreviation: 'DEN' }, { abbreviation: 'LAR', injuries: [qb('LAR')] }], noTeam: [{ abbreviation: 'DEN', injuries: [qb('DEN', false)] }, { abbreviation: 'LAR', injuries: [qb('LAR')] }], absent: [{ abbreviation: 'LAR', injuries: [qb('LAR')] }] };
    const got = {};
    for (const k of Object.keys(reports)) await withLibs({ now: () => t0 * 1000, kget: async (u, q) => (u === '/markets' && q && q.series_ticker === 'KXNFLGAME' ? { markets: [mk('DEN', 0.49, 0.51), mk('KC', 0.49, 0.51)] } : { markets: [], trades: [] }), getJson: async (url) => (/nfl\/injuries/.test(String(url)) ? { injuries: reports[k] } : {}) },
      async (lib) => { const sp = await lib('sports').watch(); got[k] = { covered: (sp.covered || []).indexOf('nfl|DEN') >= 0, listed: (sp.inj || []).some((i) => i.team === 'DEN' && i.tag === 'Out') }; });
    assert.deepStrictEqual(got.whole, { covered: true, listed: true }); assert.deepStrictEqual(got.empty, { covered: true, listed: false }, 'a section with nobody in it is a whole section');
    assert.deepStrictEqual(got.absent, { covered: false, listed: false });
    assert.strictEqual(got.noList.covered, false, 'a section with no list at all was taken for "nobody is hurt"');
    assert.deepStrictEqual(got.noTeam, { covered: false, listed: true }, 'the quarterback is placed by his section and still listed, and the section clears nobody');
  });

  // ================================================================== H6: whose points are these, and from when
  await check('H6 the point feed: a row is used only for the same two people, on the same tour, fresh, and agreeing on every set. A WTA row with the same surnames, a row two hours old, and two rows that both fit give no points; the page, the scanner and the logger all go through this one rule, and the logger stores none of them as history', async () => {
    const now = 1798000200000; const m = { event: 'KXATPMATCH-26DEC28AB', state: 'set2', tour: 'ATP', a: { name: 'Arthur Able', bid: 0.49, ask: 0.51 }, b: { name: 'Bobby Brown', bid: 0.49, ask: 0.51 }, pm: { live: true, sets: [[6, 4], [0, 0]], price: [0.5, 0.5] } };
    const row = (o) => Object.assign({ p1: 'Arthur Able', p2: 'Bobby Brown', k1: 'able', k2: 'brown', tour: 'ATP', server: 1, points: ['0', '40'], games: [[6, 0], [4, 0]], t: new Date(now - 1000).toISOString() }, o);
    const sets = [[6, 4], [0, 0]]; const J = (rows, s) => Core.pointsFor(m, rows, s === undefined ? sets : s, now, new Date(now).toISOString());
    assert.deepStrictEqual([J([row()]).points, J([row()]).server], [['0', '40'], 'a']); assert.deepStrictEqual(J([row({ p1: 'Bobby Brown', p2: 'Arthur Able', k1: 'brown', k2: 'able', games: [[4, 0], [6, 0]] })]).points, ['40', '0'], 'turned to our order');
    assert.deepStrictEqual([J([row({ p1: 'Anna Able', p2: 'Bea Brown', tour: 'WTA' })]).points, J([row({ p1: 'Anna Able', p2: 'Bea Brown', tour: 'WTA' })]).why], [null, 'other-match']);
    assert.strictEqual(J([row({ tour: 'WTA' })]).why, 'other-match', 'the same names on the other tour'); assert.strictEqual(J([row({ p1: 'A. Able', p2: 'B. Brown' })]).ok, true, 'an initial is the same person');
    assert.deepStrictEqual([J([row({ t: new Date(now - 7200000).toISOString() })]).points, J([row({ t: new Date(now - 7200000).toISOString() })]).why], [null, 'old']); assert.deepStrictEqual([J([row({ t: null })], sets).fresh, J([row({ t: null })], sets).points, J([row({ t: null })], sets).why], [false, null, 'no-time'], 'no stamp of its own: a fresh fetch does not date the point (policy changed in the 420cb5b follow-up; this line used to assert the opposite)');
    assert.strictEqual(Core.pointsFor(m, [row({ t: null })], sets, now, null).points, null, 'and with no time at all there is no point score');
    assert.strictEqual(J([row(), row()]).why, 'two-rows'); assert.strictEqual(J([row({ games: [[4, 0], [6, 0]] })]).why, 'score', 'the first set the other way round'); assert.strictEqual(J([row()], null).points, null, 'no scoreboard to check it against');
    for (const f of ['lib/scan.js', 'worker/src/index.js', 'assets/app.js']) assert.ok(/[cC]ore\.pointsFor\(/.test(read(f)), f + ' does not use the shared rule');
    if (!sqlite) return;
    const stored = async (feedRow) => { const S = await logger('h6' + Math.random(), { env: { EVERY: '1' }, start: now }); try { S.app['/api/scan'] = { matches: [m] }; S.app['/api/feed'] = { asOf: new Date(now).toISOString(), matches: [feedRow] }; await S.run(); return S.one('SELECT points, server, sets FROM snaps'); } finally { S.done(); } };
    assert.deepStrictEqual([(await stored(row())).points, (await stored(row())).server], ['0-40', 'a']);
    assert.strictEqual((await stored(row({ p1: 'Anna Able', p2: 'Bea Brown', tour: 'WTA' }))).points, null, 'a women\'s match\'s 0-40 was stored as this men\'s match\'s history');
    assert.strictEqual((await stored(row({ t: new Date(now - 7200000).toISOString() }))).points, null, 'a two-hour-old point score was stored as this minute\'s');
  });

  // ================================================================== H7: one completeness rule and one direction rule
  await check('H7 money flow: a page with nothing on it and a cursor is not the end of the tape; the direction is read from Kalshi\'s current field; and tennis uses the same cover rule as games. $40,000 against $0 was reported where the tape held $40,000 against $21,000, and a tape cut off inside the second a window starts was called covered', async () => {
    const now = 1798000200; const iso = (ago) => new Date((now - ago) * 1000).toISOString();
    const tr = (id, ago, usd, o) => Object.assign({ trade_id: id, taker_outcome_side: 'yes', taker_book_side: 'bid', count_fp: String(usd * 2), yes_price_dollars: '.50', no_price_dollars: '.50', created_time: iso(ago) }, o);
    const flowOf = async (answer, tennis) => withLibs({ now: () => now * 1000, kget: async (u, q) => (u === '/markets/trades' ? answer(q) : { markets: [] }) }, async (lib) => (tennis ? lib('detail').flow({ a: { ticker: 'A' }, b: { ticker: 'B' } }, now) : lib('ufc').flow({ a: { ticker: 'A' }, b: { ticker: 'B' } }, 600, 3)));
    // an empty page in the middle
    let f = await flowOf((q) => (q.ticker === 'A' ? { trades: [tr('a', 50, 40000)] } : !q.cursor ? { trades: [], cursor: 'more' } : { trades: [tr('b', 60, 21000)] }));
    assert.deepStrictEqual([f.m10.a, f.m10.b, f.complete], [40000, 21000, true], 'the page after an empty one was not read: ' + JSON.stringify(f.m10));
    // a cursor that leads nowhere is not followed for ever, and is not the end either
    f = await flowOf((q) => (q.ticker === 'A' ? { trades: [tr('a', 50, 40000)] } : { trades: [], cursor: 'same' }));
    assert.deepStrictEqual([f.complete, f.m10], [false, null], 'a tape that never said it had ended was reported as whole');
    // direction: the current field only, both fields, the old field only, and none
    f = await flowOf((q) => (q.ticker === 'A' ? { trades: [tr('a', 50, 40000)] } : { trades: [tr('b', 60, 1000)] })); assert.deepStrictEqual([f.m10.a, f.m10.b], [40000, 1000], 'with only taker_outcome_side the sides were reversed');
    f = await flowOf((q) => (q.ticker === 'A' ? { trades: [tr('a', 50, 40000, { taker_side: 'yes' })] } : { trades: [tr('b', 60, 1000, { taker_outcome_side: 'no', taker_book_side: 'ask', taker_side: 'no' })] })); assert.deepStrictEqual([f.m10.a, f.m10.b], [41000, 0], 'a No bought on B is money on A');
    f = await flowOf((q) => (q.ticker === 'A' ? { trades: [{ trade_id: 'old', taker_side: 'yes', count_fp: '80000', yes_price_dollars: '.50', no_price_dollars: '.50', created_time: iso(50) }] } : { trades: [] })); assert.strictEqual(f.m10.a, 40000, 'the older field alone is still read');
    f = await flowOf((q) => (q.ticker === 'A' ? { trades: [tr('a', 50, 40000, { taker_outcome_side: undefined, taker_book_side: undefined })] } : { trades: [tr('b', 60, 1000)] })); assert.strictEqual(f.m10, null, 'a trade that does not say which way it went was counted on one side');
    assert.deepStrictEqual([Core.takerYes({ taker_outcome_side: 'no', taker_side: 'yes' }), Core.takerYes({ taker_book_side: 'ask' }), Core.takerYes({})], [false, false, null]);
    // tennis: a tape that ran out of pages inside the second the window starts, and a page with no list
    const pages = (last) => (q) => (q.ticker === 'A' ? { trades: [tr('a', 25, 40000)] } : last(q));
    f = await flowOf(pages(() => ({ trades: [tr('fin', 300, 21000)] })), true); assert.deepStrictEqual([f.m5.covered, f.m5.b], [true, 21000], 'a tape read to its end covers the window');
    f = await flowOf(pages((q) => ({ trades: [tr('p' + (q.cursor || 0), 300, 250)], cursor: String(Number(q.cursor || 0) + 1) })), true); assert.strictEqual(f.m5.covered, false, 'stopped inside the second the five minutes start in: the rest of that second is unread');
    f = await flowOf(pages((q) => (q.cursor ? {} : { trades: [tr('p0', 300, 250)], cursor: '1' })), true); assert.deepStrictEqual([f.m5.covered, f.complete], [false, false], 'a page with no list on it');
  });

  // ================================================================== H8: complete activity, one identity, an explicit balance
  await check('H8 wallets: an answer with no list of fills is not a quiet window; a holding with no balance is not "sold out"; fills and holdings have to name the same outcome; one game of a series settles no title; and when the two reads of a wallet\'s holdings disagree about a market, nothing is said about it', async () => {
    const slug = 'nba-den-okc-2026-12-28'; const cond = '0xdef'; const t0 = 1798000200;
    const den = { condition_id: cond, slug, event_slug: slug, title: 'Denver vs Oklahoma City', status: 'OPEN', avg_price: 0.5, current_price: 0.5, current_size: 120000, outcome: 'Denver', opposite_outcome: 'Oklahoma City', outcome_index: 0, first_entry_at: t0 - 9000 };
    const fill = (side, size, ago) => ({ timestamp: t0 - (ago || 12), type: 'TRADE', side, condition_id: cond, slug, title: den.title, outcome: 'Denver', outcome_index: 0, usdc_size: size / 2, size });
    const w = { w: 'mock', name: 'Demo', volume: 1e6, pnl: 50000, cats: [{ k: 'NBA', grade: 'strong', net: 10000, n: 100, roi: 0.1 }] }; const o = { minutes: 180, minStake: 50000, minAdd: 10000, maxPages: 2 };
    const list = (rows) => ({ data: rows, pagination: { has_more: false } });
    const run = (activity, held, book) => withLibs({ now: () => t0 * 1000, getJson: async (url) => (String(url).includes('/activity') ? activity : new URL(String(url)).searchParams.has('condition') ? held : book || held) }, (lib) => lib('alerts').check(w, t0 - 10800, o));
    let r = await run(list([fill('BUY', 40000)]), list([den])); assert.deepStrictEqual([r.alerts.length, r.alerts[0] && r.alerts[0].outcome, r.partial, r.unread], [1, 'Denver', false, 0], 'control: a plain $20k add');
    r = await run({ error: 'no activity provided' }, list([den])); assert.deepStrictEqual([r.partial, r.why, r.alerts.length], [true, 'unanswered', 0], 'an error in place of the list was read as a window with no fills, and the wallet was baselined on it');
    r = await run(list([fill('SELL', 100000)]), list([Object.assign({}, den, { current_size: undefined })]));
    assert.deepStrictEqual([r.alerts[0].kind, r.alerts[0].heldShares, r.alerts[0].left, r.unread], ['trim', null, null, 1], 'a holding with no size on it was read as nothing held: ' + JSON.stringify([r.alerts[0].kind, r.alerts[0].heldShares]));
    assert.ok(!/nothing left|sold out/.test(JSON.stringify(Core.whaleNote(r.alerts[0]))), 'and announced as sold out');
    r = await run(list([fill('SELL', 100000)]), list([])); assert.strictEqual(r.alerts[0].kind, 'exit', 'control: a whole answer with nothing in it is "nothing held"');
    r = await run(list([fill('BUY', 40000)]), list([Object.assign({}, den, { outcome: 'Oklahoma City', opposite_outcome: 'Denver' })]));
    assert.deepStrictEqual([r.alerts.length, r.unread], [0, 1], 'a Denver purchase was announced as Oklahoma City: ' + JSON.stringify(r.alerts.map((a) => a.outcome)));
    r = await run(list([fill('BUY', 40000)]), list([den]), list([den, Object.assign({}, den, { outcome_index: 1, outcome: 'Oklahoma City', opposite_outcome: 'Denver', current_size: 300000 })]));
    assert.deepStrictEqual([r.alerts.length, r.unread], [0, 1], 'the two reads disagree about this market: neither lead is sent out. Got ' + JSON.stringify(r.alerts.map((a) => [a.outcome, a.quiet])));
    // game and series
    await withLibs({}, async (lib) => { const A = lib('alerts'); const g1 = 'nba-den-okc-2026-05-20'; const game = Object.assign({}, den, { slug: g1, event_slug: g1, title: 'Denver vs Oklahoma City (Game 1)' });
      const series = (team, qty) => Object.assign({}, den, { condition_id: 'ser' + team, slug: 'other', event_slug: 'west-2026', title: 'Will ' + team + ' win the 2026 Western Conference Finals?', outcome: 'Yes', opposite_outcome: 'No', current_size: qty });
      const sb = A.seriesBook([game, series('Denver', 2000), series('Oklahoma City', 300000)], g1);
      assert.deepStrictEqual([sb.lead, sb.pay['Oklahoma City']], ['Denver', 0], 'two series contracts at 50¢ turned a Game 1 position round');
      assert.strictEqual(A.netExposure(game, [game, series('Denver', 2000), series('Oklahoma City', 300000)]).lean, 'for');
      const fin = 'nfl-den-okc-2026-02-08'; const final = Object.assign({}, den, { slug: fin, event_slug: fin }); const title = (team, qty) => Object.assign(series(team, qty), { title: 'Will ' + team + ' win the 2026 title?' });
      assert.strictEqual(A.seriesBook([final, title('Denver', 2000), title('Oklahoma City', 300000)], fin).lead, 'Oklahoma City', 'control: a single match that settles the title is still the same bet'); });
  });

  // ================================================================== H9: a bout is over when it is shown to be
  await check('H9 UFC: the next favourite is bought only when the bout before it is shown to be over. A paused market with no result is not over; a bout that leaves the list after its listed time starts nothing unless Kalshi says it is finished; one still trading there only dropped off the list', async () => {
    const t0 = 1798000200; const iso = (s) => new Date(s * 1000).toISOString();
    const mk = (ev, code, bid, ask, status, result) => ({ event_ticker: ev, ticker: ev + '-' + code, status, result: result || '', yes_sub_title: code, yes_bid_dollars: bid, yes_ask_dollars: ask, yes_bid_size_fp: '100.00', yes_ask_size_fp: '100.00', occurrence_datetime: iso(t0 + 7200) });
    const states = {};
    for (const [name, status, result] of [['active', 'active', ''], ['paused', 'inactive', ''], ['unknown', undefined, ''], ['finalized', 'finalized', 'yes'], ['result', 'active', 'yes']])
      await withLibs({ now: () => t0 * 1000, kget: async (u, q) => (u === '/markets' && q && q.series_ticker === 'KXUFCFIGHT' ? { markets: [mk('KXUFCFIGHT-26DEC28AAABBB', 'AAA', 0.66, 0.68, status, result), mk('KXUFCFIGHT-26DEC28AAABBB', 'BBB', 0.32, 0.34, status, '')] } : { markets: [], trades: [] }) },
        async (lib) => { states[name] = (await lib('ufc').fights())[0].state; });
    assert.deepStrictEqual(states, { active: 'upcoming', paused: 'upcoming', unknown: 'upcoming', finalized: 'closing', result: 'closing' }, 'a paused market with no result was read as decided');
    assert.deepStrictEqual([Core.marketOver('inactive', ''), Core.marketOver(null, null), Core.marketOver('closed', ''), Core.marketOver('active', 'no')], [false, false, true, true]);
    if (!sqlite) return;
    const F = (code, an, bn, ab, start, state) => ({ lg: 'ufc', card: '26DEC28', event: 'KXUFCFIGHT-26DEC28' + code, state: state || 'upcoming', start, a: code.slice(0, 3), b: code.slice(3), an, bn, at: 'KXUFCFIGHT-26DEC28' + code + '-' + code.slice(0, 3), bt: 'KXUFCFIGHT-26DEC28' + code + '-' + code.slice(3), ab, aa: ab + 0.02, bb: Math.round((0.98 - ab) * 100) / 100, ba: Math.round((1 - ab) * 100) / 100, aq: 100, bq: 100, sa: null, sb: null, period: null, clock: null, book: null });
    const play = async (kalshiSays, firstState) => { const S = await logger('h9' + Math.random(), { env: { EVERY: '1' } }); try {
      const one = F('AAABBB', 'Alpha', 'Bravo', 0.66, S.now() - 600, firstState); const two = F('CCCDDD', 'Charlie', 'Delta', 0.66, S.now() + 1200);
      const feed = (games) => { S.app['/api/sports'] = { t: S.now(), games, inj: [], teams: [], feeds: {} }; S.app['/api/alerts'] = { alerts: [] }; };
      feed([one, two]); await S.run(); feed([one, two]); await S.run();
      if (kalshiSays) { S.kalshi[one.at] = Object.assign({}, S.q(0.99, 1), kalshiSays); S.kalshi[one.bt] = Object.assign({}, S.q(0.01, 0.02), kalshiSays.result ? { status: kalshiSays.status, result: 'no' } : kalshiSays); }
      feed([two]); const note = await S.run();                                       // the first bout is no longer listed, after its listed start
      const rows = S.all("SELECT ctx FROM signals WHERE setup = 'ufc_fav'").map((x) => JSON.parse(x.ctx)); return { n: rows.length, how: rows[0] && rows[0].how, verified: rows[0] && rows[0].verified, unverified: note.signals && note.signals.unverifiedEnds, err: note.brainError };
    } finally { S.done(); } };
    let r = await play(null); assert.deepStrictEqual([r.n, r.unverified, r.err], [0, 1, undefined], 'a bout that only vanished after its listed time opened the next favourite: ' + JSON.stringify(r));
    r = await play({ status: 'active' }); assert.strictEqual(r.n, 0, 'still trading on Kalshi: it only dropped off the list');
    r = await play({ status: 'inactive' }); assert.strictEqual(r.n, 0, 'paused is not over');
    r = await play({ status: 'finalized', result: 'yes' }); assert.deepStrictEqual([r.n, r.how, r.verified], [1, 'decided', true], 'a confirmed end still opens the entry: ' + JSON.stringify(r));
    r = await play(null, 'live'); assert.deepStrictEqual([r.n, r.unverified], [0, 1], 'seen under way and then unlisted, with no answer from Kalshi: nothing is opened, and it is counted (policy changed in the 420cb5b follow-up; this line used to expect one entry marked unverified): ' + JSON.stringify(r));
  });

  // ================================================================== the tennis cache
  await check('Tennis cache: a listing keeps the time it was received however often the board is rebuilt, an old one gives no score and no bid, the set-break call is not offered as live on one, and a search is kept under the day of the match. A 240-second-old score and quote were stamped "now" and a 51¢ call made from them; a rematch a week later was answered with the first meeting', async () => {
    const t0 = 1798000200000; let now = t0; let liveUp = true; const store = new Map(); const asked = [];
    const cached = (k, ttl, f) => { const h = store.get(k); if (h && now - h.t < ttl) return h.v; const v = Promise.resolve().then(f); store.set(k, { t: now, v }); return v; };
    const ev = (id, start, names) => ({ id, title: names.join(' v '), live: true, slug: 'atp-' + id, startTime: new Date(start).toISOString(), score: '6-4, 0-0', markets: [{ sportsMarketType: 'moneyline', conditionId: id, outcomes: JSON.stringify(names), outcomePrices: '["0.37","0.63"]', clobTokenIds: '["a","b"]', bestBid: 0.36, bestAsk: 0.38 }] });
    const AB = ['Arthur Able', 'Brian Baker']; const CD = ['Carol Long', 'Denise Short'];
    const getJson = async (url) => { const u = new URL(String(url)); asked.push(u.pathname + u.search);
      if (u.pathname === '/public-search') return { events: [ev('first', t0, CD), ev('rematch', t0 + 7 * 86400000, CD)] };
      if (u.searchParams.get('live')) { if (!liveUp) throw new Error('live list down'); return [Object.assign(ev('c1', t0, AB), { score: '6-4, 4-1' })]; }
      return u.searchParams.get('offset') === '0' ? [ev('c1', t0, AB)] : []; };
    await withLibs({ now: () => now, cached, getJson }, async (lib) => { const P = lib('poly');
      liveUp = false; let x = await P.find(AB[0], AB[1], t0 / 1000, 'ATP'); assert.deepStrictEqual([x.at, x.old, x.bid && x.bid[0], x.sets], [t0, false, 0.36, [[6, 4], [0, 0]]]);
      now = t0 + 240000; x = await P.find(AB[0], AB[1], t0 / 1000, 'ATP');
      assert.strictEqual(x.at, t0, 'the kept listing was stamped with the time of the rebuild: ' + (x.at - t0) / 1000 + 's'); assert.deepStrictEqual([x.old, x.bid, x.sets, x.cond], [true, null, null, 'c1'], 'four minutes old: still the right listing, with no score and no bid passed on');
      liveUp = true; now = t0 + 250000; x = await P.find(AB[0], AB[1], t0 / 1000, 'ATP'); assert.deepStrictEqual([x.at, x.old, x.sets], [now, false, [[6, 4], [4, 1]]], 'a fresh live answer takes over');
      const a = await P.find(CD[0], CD[1], t0 / 1000, 'ATP'); const b = await P.find(CD[0], CD[1], t0 / 1000 + 7 * 86400, 'ATP');
      assert.deepStrictEqual([a.cond, b && b.cond], ['first', 'rematch'], 'a week later the first meeting\'s market came back'); });
    assert.ok(/!\(m\.pm && m\.pm\.old && m\.pm\.live\)/.test(read('lib/scan.js')), 'the set-break window is not open on an old score');
  });

  // ================================================================== M1: large text
  await check('M1 large text: every bar and grid column can shrink below its label, and the scoreboard puts the name on its own line when the card is narrow for its text size (checked in a browser at 320px with 22px text: see the README)', async () => {
    const css = read('assets/app.css');
    assert.ok(/\.tabbar \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/.test(css) && /\.tabbar\.act \{ grid-template-columns: 48px minmax\(0, 1fr\) minmax\(0, 1fr\)/.test(css) && /\.dtabs \{[^}]*repeat\(3, minmax\(0, 1fr\)\)/.test(css), 'a bar column was never narrower than its longest word');
    assert.ok(/#dHead \{ container-type: inline-size; \}/.test(css) && /@container \(max-width: 17em\) \{[\s\S]{0,400}?\.players \.name \{ grid-column: 1 \/ -1;/.test(css), 'the name column was squeezed to a few letters and broke inside words');
    assert.ok(!/grid-template-columns: 1fr 1fr;/.test(css) && !/repeat\(\d, 1fr\)/.test(css), 'no two-column grid is left that cannot shrink');
  });

  // ================================================================== M2: more due at once than one run prices
  await check('M2 sampling: with more due at once than one run can price, timed exits are asked about first and the run says how much of what was due it covered. Ten exits falling due behind 130 samples used to be left for the next minute, which is after their window', async () => {
    if (!sqlite) return;
    const S = await logger('m2', { env: { EVERY: '1' } }); try {
      await S.run(); const add = S.db.prepare("INSERT INTO signals (id, t, event, setup, lg, ticker, status, entry, deadline) VALUES (?,?,?,'nba_recovery','nba',?,'open',.45,?)");
      for (let i = 0; i < 130; i++) { add.run('s' + i, S.now() - 300, 'ev' + i, TK(i), null); S.kalshi[TK(i)] = S.q(0.5, 0.55); }        // a 5-minute sample due this minute
      for (let i = 130; i < 140; i++) { add.run('d' + i, S.now() - 100, 'ev' + i, TK(i), S.now()); S.kalshi[TK(i)] = S.q(0.5, 0.55); }   // a timed exit due this minute, read after them
      const note = await S.run();
      assert.strictEqual(S.one("SELECT COUNT(*) n FROM signals WHERE id LIKE 'd%' AND status = 'deadline'").n, 10, 'exits were left behind samples: ' + JSON.stringify(S.all("SELECT status, COUNT(*) n FROM signals WHERE id LIKE 'd%' GROUP BY status")));
      assert.deepStrictEqual(note.signals.windows, { due: 140, asked: 120, deferred: 20, perRun: 120 }, JSON.stringify(note.signals.windows));
      assert.strictEqual(S.one("SELECT COUNT(*) n FROM signals WHERE id LIKE 's%' AND m5 IS NOT NULL").n, 110);
      const quiet = await S.run(); assert.strictEqual(quiet.signals.windows.deferred, 0, 'and the twenty that waited are sampled the minute after, inside their window'); assert.strictEqual(S.one("SELECT COUNT(*) n FROM signals WHERE id LIKE 's%' AND m5 IS NOT NULL").n, 130);
    } finally { S.done(); }
  });

  // ================================================================== M3: start-up, sign-off and clean-up
  await check('M3 the logger: the first requests for its public key all get the one that is kept; what is stored for a phone the push service has retired goes in one transaction per phone, and a failed one is finished later with nothing orphaned; a provider\'s error text is not shown on /status', async () => {
    if (!sqlite) return;
    let S = await logger('m3key'); try {
      const keys = await Promise.all([S.get('/vapid'), S.get('/vapid'), S.get('/vapid')]); const kept = await S.get('/vapid');
      assert.ok(keys.every((k) => k.key === kept.key), new Set(keys.map((k) => k.key)).size + ' different keys were handed out, one of which was kept');
      S.app['/api/alerts'] = { error: 'fixture_internal_provider_error at 10.0.0.7' }; await S.run(); const st = await S.get('/status');
      assert.ok(!/fixture_internal_provider_error|10\.0\.0\.7/.test(JSON.stringify(st)), JSON.stringify(st.sources)); assert.ok(st.sources.wallets.error, 'that it failed is still said');
    } finally { S.done(); }
    S = await logger('m3gone'); try {
      await S.run(); for (let j = 0; j < 11; j++) { await S.post('/subscribe', { endpoint: PHONE + j }); await S.post('/rules', { endpoint: PHONE + j, id: 'r1', rev: S.clock, ticker: TK(1), title: 'A', op: 'bid>=', price: 0.8 }); }
      S.kalshi[TK(1)] = S.q(0.81, 0.83); S.pushStatus = (u) => (u === PHONE + '0' ? 201 : 410);
      let n = 0; S.hooks.failBatch = (list) => list.some((x) => /DELETE FROM subs/.test(x.sql)) && ++n === 2;      // the second clean-up transaction fails
      const note = await S.run(); S.hooks.failBatch = null;
      assert.ok(note.pushError, 'the fixture did not fail a clean-up');
      const halves = S.one('SELECT (SELECT COUNT(*) FROM rules WHERE endpoint NOT IN (SELECT endpoint FROM subs)) r, (SELECT COUNT(*) FROM jobs WHERE endpoint NOT IN (SELECT endpoint FROM subs)) j');
      assert.deepStrictEqual([halves.r, halves.j], [0, 0], 'a phone was left half removed: ' + JSON.stringify(halves));
      assert.strictEqual(S.one('SELECT COUNT(*) n FROM subs WHERE lease > ?', S.now()).n, 0, 'and the phones of the run are let go even though a write failed');
      for (let i = 0; i < 3; i++) await S.run();
      assert.strictEqual(S.one('SELECT COUNT(*) n FROM subs').n, 1, 'the clean-up that failed is finished by a later run'); assert.strictEqual(S.one('SELECT COUNT(*) n FROM jobs WHERE endpoint NOT IN (SELECT endpoint FROM subs)').n, 0);
      // and a job with no sign-up behind it, however it came about, does not survive a run
      S.db.prepare("INSERT INTO jobs (id, endpoint, note, t, tries, next, done) VALUES ('stray', 'https://web.push.apple.com/gone', '{}', ?, 0, ?, ?)").run(S.now(), S.now(), S.now()); await S.run();
      assert.strictEqual(S.one("SELECT COUNT(*) n FROM jobs WHERE id = 'stray'").n, 0);
    } finally { S.done(); }
  });

  // ================================================================== M4: what was known at the time
  await check('M4 evidence: the game export scores each minute on the pre-game figure the model had THAT minute. A correction in minute two no longer rewrites minute one (69.6% became 30.4%), a figure that arrived late does not appear earlier, a board read twice is one observation, the last closing score decides (a tie decides nothing), corrected games are reported apart, and a plan with no probability is counted by how it ended', async () => {
    const E = require(path.join(root, 'scripts', 'evaluate.js')); const ev = 'KXNBAGAME-26DEC28BOSNYK'; const A = ev + '-BOS'; const B = ev + '-NYK';
    const row = (t, o) => Object.assign({ t, src: t, lg: 'nba', event: ev, state: 'live', a_bid: 0.48, a_ask: 0.5, b_bid: 0.5, b_ask: 0.52, a_score: 4, b_score: 4, period: 1, clock: 600, a_ticker: A, b_ticker: B, pre: 0.7, pre_k: 1 }, o);
    const fin = (t, a, b) => row(t, { state: 'closing', period: 4, clock: 0, a_score: a, b_score: b }); const m70 = Core.winProb('nba', 0.7, 0, 1, 600); const m30 = Core.winProb('nba', 0.3, 0, 1, 600);
    let recs = E.fromGames({ snaps: [row(100), row(160), fin(220, 101, 95)], pregame: { event: ev, ticker: A, p: 0.7, fixed: null } });
    assert.deepStrictEqual(recs.map((r) => [r.t, r.model, r.outcome]), [[100, m70, 1], [160, m70, 1]], 'control');
    recs = E.fromGames({ snaps: [row(100), row(160, { pre: 0.3 }), fin(220, 101, 95)], pregame: { event: ev, ticker: A, p: 0.3, fixed: 160 } });
    assert.deepStrictEqual(recs.map((r) => [r.t, r.model]), [[100, m70], [160, m30]], 'the corrected figure was read back onto the minute before the correction'); assert.ok(recs.every((r) => r.corrected), 'and the game is marked as corrected');
    recs = E.fromGames({ snaps: [row(100, { pre: null }), row(160), fin(220, 101, 95)], pregame: { event: ev, ticker: A, p: 0.7, fixed: null } }); assert.deepStrictEqual(recs.map((r) => r.t), [160], 'a minute in which the model had no figure was given one');
    recs = E.fromGames({ snaps: [row(100), row(160, { src: 100 }), fin(220, 101, 95)], pregame: { event: ev, ticker: A, p: 0.7, fixed: null } }); assert.strictEqual(recs.length, 1, 'the same observation of the source counted twice');
    recs = E.fromGames({ snaps: [row(100), fin(220, 101, 95), fin(280, 99, 99)], pregame: { event: ev, ticker: A, p: 0.7, fixed: null } }); assert.deepStrictEqual(recs.map((r) => r.outcome), [null], 'an earlier closing score stood after the scoreboard moved to a tie');
    recs = E.fromGames({ snaps: [row(100, { a_ticker: B, b_ticker: A, a_bid: 0.5, a_ask: 0.52, b_bid: 0.48, b_ask: 0.5, pre: 0.3 }), fin(220, 101, 95)], pregame: { event: ev, ticker: A, p: 0.7, fixed: null } }); assert.strictEqual(recs[0].model, m70, 'a row with the teams the other way round is turned, its figure with it');
    // rows from before the input was written down: usable only when the game's figure was never corrected, and marked
    const old = (t) => row(t, { pre: undefined, pre_k: undefined });
    assert.deepStrictEqual(E.fromGames({ snaps: [old(100), fin(220, 101, 95)], pregame: { event: ev, ticker: A, p: 0.7, fixed: null } }).map((r) => [r.model, r.pit]), [[m70, false]]);
    assert.strictEqual(E.fromGames({ snaps: [old(100), fin(220, 101, 95)], pregame: { event: ev, ticker: A, p: 0.3, fixed: 160 } }).length, 0, 'today\'s corrected figure was used for a minute nobody recorded');
    // the evaluation: corrected games apart, and plans with no probability counted by their ending
    const base = (event, t, o) => Object.assign({ t, event, model: 0.61, market: 0.6, ask: 0.6, outcome: 1 }, o);
    let out = E.evaluate([base('e1', 10), base('e2', 100), base('e3', 200, { corrected: true }), base('e4', 300, { pit: false })], { split: 0.25 });
    assert.deepStrictEqual([out.testScored, out.correctedGames && out.correctedGames.records, out.notPointInTime, out.notPointInTimeScore && out.notPointInTimeScore.scored], [1, 1, 1, 1], JSON.stringify([out.testScored, out.correctedGames, out.notPointInTime])); // the record whose input is not point-in-time is scored apart (420cb5b follow-up; it used to be in the main figure, 2)
    const plan = (event, t, o) => Object.assign({ event, t, model: 0.61, entry: 0.6, status: 'settled', exit: 1, net: 38 }, o);
    out = E.evaluate([plan('early', 10), plan('later', 100), plan('flow', 200, { model: null, entry: 0.5, status: 'deadline', exit: 0.46, net: -6 })], { split: 0.5 });
    assert.deepStrictEqual([out.plans.endings, out.plans.withoutProbability, out.unreadable], [{ settled: 1, deadline: 1 }, { n: 1, endings: { deadline: 1 } }, 0], 'a plan with no probability was dropped as unreadable: ' + JSON.stringify([out.plans, out.unreadable]));
    if (!sqlite) return;
    // the logger writes the figure on the minute's own row
    const S = await logger('m4', { env: { EVERY: '1' } }); try {
      const g = { event: ev, lg: 'nba', a: 'BOS', b: 'NYK', an: 'Boston', bn: 'New York', at: A, bt: B, state: 'live', ab: 0.48, aa: 0.5, bb: 0.5, ba: 0.52, az: 50, bz: 50, aq: 50, bq: 50, pv: 1, ss: 'espn', period: 1, clock: 600, sa: 4, sb: 4 };
      const tick = async (o) => { const start = S.now() - 200; S.app['/api/sports'] = { t: S.now(), games: [Object.assign({}, g, { start, pt: start - 90, pa: 0.7 }, o)], inj: [], teams: [] }; const n = await S.run(); assert.ok(!n.brainError, n.brainError); };
      await tick({ ss: 'est' }); await tick({}); const rows = S.all('SELECT pre, pre_k FROM gsnaps ORDER BY t');
      assert.deepStrictEqual(rows.map((r) => [r.pre, r.pre_k]), [[null, 1], [0.7, 1]], 'what the model had each minute is not on the row: ' + JSON.stringify(rows));
      const hist = await S.get('/games?event=' + ev); assert.deepStrictEqual(E.fromGames(hist).map((r) => r.model), [m70], 'and the export gives the first minute no figure');
    } finally { S.done(); }
  });

  console.log(results.join('\n'));
  console.log('\n' + results.filter((r) => r.startsWith('ok')).length + ' of ' + results.length + ' checks passed (follow-up to the review of 1f3f333).');
})();
