// Checks added after the reviewer's private suites were run here for the first time (61 of 96 on 567c0dc and on
// 2aab302, 64 on 1f4ee7b). Each check below pins one thing that run showed to be wrong, on made-up inputs of our own
// and in our own words: none of them is the reviewer's case, and the reviewer's files are not in this repository.
// Every check says what used to happen and carries a control that passes either way.
// Offline: scripts/harness.js fakes the network, the clock, the database, the browser and the phone. Every number is
// made up, and nothing here says anything about how well any rule predicts anything. Run with `npm test`.
'use strict';
const assert = require('assert'); const path = require('path'); const fs = require('fs'); const os = require('os'); const { spawnSync } = require('child_process');
const { root, sqlite, logger, withLibs, page } = require('./harness.js');
const Core = require(path.join(root, 'assets', 'core.js'));
const results = [];
const check = async (name, fn) => { try { await fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /followup8-checks/.test(l))); } };
const eq = assert.deepStrictEqual;
const EV = 'KXNFLGAME-26DEC28DENKC'; const DEN = EV + '-DEN'; const KC = EV + '-KC'; const PHONE = 'https://web.push.apple.com/QFollow8';

// A made-up NFL game on the page: Denver at Kansas City, with whatever is changed for one check.
const game = (P, o) => { const x = o || {}; const den = Object.assign({ code: 'DEN', name: 'Denver', ticker: DEN, bid: 0.26, ask: 0.27, bidSize: 500, score: 17 }, x.den); const kc = Object.assign({ code: 'KC', name: 'Kansas City', ticker: KC, bid: 0.73, ask: 0.74, bidSize: 500, score: 24 }, x.kc);
  return { kind: 'game', league: 'nfl', label: 'NFL', event: EV, a: x.swap ? kc : den, b: x.swap ? den : kc, state: 'live', text: 'Q4 · 5:28', hasScores: true, model: { live: { a: 0.24 } }, asOf: new Date(P.now).toISOString(), volume: 220000, favA: false, pre: 0.46, midA: 0.265, inj: { a: [], b: [] }, chart: [], move: {}, read: { level: 'pass', title: 'x' } }; };
const apiFor = (o) => (url, P) => { const q = url.searchParams; if (url.pathname === '/api/sports') { const d = game(P, typeof o === 'function' ? o() : o); return q.has('event') ? d : { games: q.get('league') === 'nfl' ? [d] : [], asOf: d.asOf }; } return { matches: [], alerts: [], off: true, asOf: new Date(P.now).toISOString() }; };
const open = async (popts, g) => { const P = page(Object.assign({ hash: '#alerts', api: apiFor(g) }, popts || {})); await P.drain(); return P; };
const HOLD = { id: 45, t: 1798000000, venue: 'kalshi', event: EV, ticker: DEN, title: 'Denver v Kansas City', side: 'a', name: 'Denver', qty: 100, price: 0.5, fee: 1.75, cost: 51.75, target: 0.8, stop: 0.1, status: 'open', exit: null };
const RULE = { id: 'r1', event: EV, ticker: DEN, side: 'a', name: 'Denver', title: 'Denver v Kansas City', op: 'bid>=', price: 0.8, created: 1798000000, fired: null, remote: false, rev: 1798000000000 };
const chips = (P) => P.els.rList.all.filter((e) => /chip/.test(String(e.className))).map((e) => e.textContent);
const flat = (e) => e.textContent.replace(/\s+/g, ' ');
const pickDenver = (P) => P.els.calcSide.children.find((e) => /Denver/.test(e.textContent)).click();

(async () => {
  const B = await import(path.join(root, 'worker/src/brain.js'));

  // ================================================================== the page: a price finer than a cent, everywhere
  await check('The page shows a price to the tenth of a cent when it is not a whole one, the same in every place: a 34.7¢ bid is "Sell now 34.7¢" on the strip and "sell 34.7¢" on the alert sheet, beside a valuation that already said 34.7¢ (both said 35¢); and an alert kept at 71.3¢ reads "reaches 71.3¢" (it read 71¢, and did not go off at 71¢)', async () => {
    let P = await open({ hash: '#m=' + EV, mem: { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': '[]' } }, { den: { bid: 0.347, ask: 0.357 } }); pickDenver(P);
    assert.ok(/Sell now 34\.7¢/.test(flat(P.els.dQuote)) && /Buy now 35\.7¢/.test(flat(P.els.dQuote)), flat(P.els.dQuote)); assert.ok(/selling now at 34\.7¢/.test(flat(P.els.calcOut)), 'the valuation: ' + flat(P.els.calcOut).slice(-120));
    P.els.actAlert.click(); assert.ok(/Denver · sell 34\.7¢, buy 35\.7¢/.test(flat(P.els.sheetIn)), flat(P.els.sheetIn).slice(0, 160));
    P = await open({ hash: '#m=' + EV, mem: { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': '[]' } }); pickDenver(P); assert.ok(/Sell now 26¢/.test(flat(P.els.dQuote)) && !/26\.0¢/.test(flat(P.els.dQuote)), 'control: a whole cent reads as a whole cent');
    P = await open({ mem: { 'ce-journal': '[]', 'ce-rules': JSON.stringify([Object.assign({}, RULE, { price: 0.713 })]) } }); assert.ok(/Denver sell price reaches 71\.3¢/.test(flat(P.els.rList)), flat(P.els.rList).slice(0, 120));
  });

  // ================================================================== two tabs: the target AND the stop
  await check('Two tabs, one position, target and stop both changed in the other tab while this sheet was open: both are named, both boxes go back to what is stored, and the next Save keeps the other tab\'s stop (only the target was named; the sheet kept the stop typed here while saying it showed what is stored, and the next Save wrote it over the other tab\'s)', async () => {
    const mem = { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': '[]' }; const A = await open({ hash: '#positions', mem }); await A.drain();
    const sheet = () => { A.tap(A.els.pOpen, 'Edit target and stop'); const i = A.inputs(A.els.sheetIn); A.type(i[0], 86); A.type(i[1], 22); };
    sheet(); mem['ce-journal'] = JSON.stringify([Object.assign({}, HOLD, { target: 0.92, stop: 0.14 })]); // the other tab's save, as it is stored
    A.tap(A.els.sheetIn, 'Save'); await A.drain(); const said = flat(A.els.toast);
    assert.ok(/^The target and the stop were changed in another tab/.test(said) && /target is 92¢ there now, and you entered 86¢/.test(said) && /stop is 14¢ there now, and you entered 22¢/.test(said) && /Nothing was saved/.test(said), said);
    eq(A.inputs(A.els.sheetIn).map((i) => i.value), ['92', '14'], 'the sheet shows what is stored, in both boxes'); eq([A.read('journal')[0].target, A.read('journal')[0].stop], [0.92, 0.14]);
    A.tap(A.els.sheetIn, 'Save'); await A.drain(); eq([A.read('journal')[0].target, A.read('journal')[0].stop], [0.92, 0.14], 'the second Save wrote this tab\'s old stop over the other tab\'s');
    // control: only the target changed there; the stop typed here is still this tab's to save
    const mem2 = { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': '[]' }; const C = await open({ hash: '#positions', mem: mem2 }); await C.drain(); C.tap(C.els.pOpen, 'Edit target and stop'); const ci = C.inputs(C.els.sheetIn); C.type(ci[0], 86); C.type(ci[1], 22);
    mem2['ce-journal'] = JSON.stringify([Object.assign({}, HOLD, { target: 0.92 })]); C.tap(C.els.sheetIn, 'Save'); await C.drain(); assert.ok(/^The target was changed in another tab/.test(flat(C.els.toast)), flat(C.els.toast)); eq(C.inputs(C.els.sheetIn).map((i) => i.value), ['92', '22']);
    C.tap(C.els.sheetIn, 'Save'); await C.drain(); eq([C.read('journal')[0].target, C.read('journal')[0].stop], [0.92, 0.22]);
  });

  // ================================================================== editing an alert whose market left the listing
  await check('Edit alert, when the game no longer lists the alert\'s own market: the sheet opens on the alert as it is, and Save with nothing changed leaves it on its market (it opened on whichever team now sat in the alert\'s old seat, and Save moved a Denver alert to Kansas City). With the two teams only swapped round, it still follows its market', async () => {
    const rule = Object.assign({}, RULE);
    let P = await open({ mem: { 'ce-journal': '[]', 'ce-rules': JSON.stringify([rule]) } }, { swap: true, den: { ticker: EV + '-SEA', code: 'SEA', name: 'Seattle' } }); await P.go('#m=' + EV); await P.go('#alerts'); // Kansas City and Seattle: no Denver market
    P.tap(P.els.rList, 'Edit'); eq(P.pressed(P.els.sheetIn)[0], 'Denver'); P.tap(P.els.sheetIn, 'Save changes'); await P.drain();
    eq(P.read('rules').map((r) => [r.ticker, r.name, r.price]), [[DEN, 'Denver', 0.8]], 'the alert was moved to another market');
    P = await open({ mem: { 'ce-journal': '[]', 'ce-rules': JSON.stringify([rule]) } }, { swap: true }); await P.go('#m=' + EV); await P.go('#alerts');
    P.tap(P.els.rList, 'Edit'); assert.ok(/^Denver · sell/.test(P.pressed(P.els.sheetIn)[0]), 'control: ' + P.pressed(P.els.sheetIn)[0]); P.tap(P.els.sheetIn, 'Save changes'); await P.drain(); eq(P.read('rules')[0].ticker, DEN);
  });

  // ================================================================== Positions, when the phone's sign-up is gone
  await check('Positions is redrawn when the page learns the logger no longer knows this phone: the position reads "Alert on, app open only" at once (it went on reading "Alert on", pushed to this phone, until the next refresh)', async () => {
    const rr = Object.assign({}, RULE, { pos: HOLD.id, remote: true }); const mem = { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': JSON.stringify([rr]), 'ce-sub': PHONE };
    let P = await open({ hash: '#positions', mem, endpoint: PHONE, log: { post: async (p) => (p === '/rules/list' ? { status: 403, body: { error: 'This phone is not signed up for alerts.' } } : { status: 200, body: { ok: true } }), get: async () => ({}) } }); await P.drain();
    eq(P.read('rules')[0].remote, false); assert.ok(/Alert on, app open only/.test(flat(P.els.pOpen)), 'the card still said "' + (flat(P.els.pOpen).match(/Alert [^.]{1,30}/) || [''])[0] + '"');
    const mem2 = { 'ce-journal': JSON.stringify([HOLD]), 'ce-rules': JSON.stringify([rr]), 'ce-sub': PHONE };
    P = await open({ hash: '#positions', mem: mem2, endpoint: PHONE, log: { post: async (p) => ({ status: 200, body: p === '/rules/list' ? { rules: [{ id: 'r1', rev: rr.rev, fired: null, ticker: DEN, op: 'bid>=', price: 0.8 }], gone: [], research: false } : { ok: true } }), get: async () => ({}) } }); await P.drain();
    assert.ok(/Alert on(?!, app open only)/.test(flat(P.els.pOpen)), 'control: a phone the logger knows');
  });

  // ================================================================== a push that is waiting when the pause gets through late
  await check('An alert reached on the logger while its push could not be sent, then paused on the phone while the logger could not be reached: when the pause finally gets through, the waiting push is taken back (a pause that arrived in time took it back; one that arrived late left it to go out, for an alert the person had paused)', async () => {
    if (!sqlite) return;
    const story = async (returns) => { const S = await logger('f8late' + returns); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const rr = Object.assign({}, RULE, { remote: true, created: S.now() - 5, rev: S.clock - 1000 });
      await S.post('/rules', { endpoint: PHONE, id: rr.id, rev: rr.rev, ticker: rr.ticker, title: 't', op: rr.op, price: rr.price }); const mem = { 'ce-rules': JSON.stringify([rr]), 'ce-journal': '[]', 'ce-sub': PHONE };
      let down = true; const log = { post: async (p, b) => (down && /^\/rules/.test(p) && p !== '/rules/list' ? { status: 503, body: { error: 'unavailable' } } : S.post(p, b)), get: (p) => S.get(p) };
      const P = await open({ mem, log, endpoint: PHONE, now: S.clock });
      S.pushStatus = 503; S.clock += 60000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); // reached; the push service is down, so the push waits
      const waiting = () => S.one('SELECT COUNT(*) n FROM jobs WHERE endpoint = ? AND note IS NOT NULL AND done IS NULL', PHONE).n; eq(waiting(), 1, 'the fixture: one push waiting');
      P.now = S.clock; P.tap(P.els.rList, 'Pause'); await P.drain(); eq(chips(P), ['Paused here, not confirmed']);
      if (returns) { down = false; S.clock += 30000; const V = await open({ mem, log, endpoint: PHONE, now: S.clock }); await V.go('#positions'); await V.go('#alerts'); await V.drain(); assert.ok(/before your pause got through/.test(flat(V.els.rList)), 'it is still shown as reached: ' + flat(V.els.rList).slice(0, 120)); }
      S.kalshi[DEN] = S.q(0.53, 0.55); S.pushes.length = 0; S.pushStatus = 201; S.clock += 60000; await S.run();
      return { pushes: S.pushes.length, offered: (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((n) => n.mine).length }; } finally { S.done(); } };
    eq(await story(true), { pushes: 0, offered: 0 }, 'the pause got through late and the push still went out');
    eq(await story(false), { pushes: 1, offered: 1 }, 'control: the pause never reached the logger, so the alert it never heard was paused is still sent');
    // the same with a level moved instead of a pause: the target goes from 80¢ to 90¢ while the logger cannot be
    // reached, the page then sees 92¢, and the logger's 80¢ version, reached there with its push still waiting, is
    // an older version of the alert. It is switched off when the phone is back (its push went out).
    const S = await logger('f8older'); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const rr = Object.assign({}, RULE, { pos: HOLD.id, remote: true, created: S.now() - 5, rev: S.clock - 1000 });
      await S.post('/rules', { endpoint: PHONE, id: rr.id, rev: rr.rev, ticker: rr.ticker, title: 't', op: rr.op, price: rr.price });
      const mem = { 'ce-rules': JSON.stringify([rr]), 'ce-journal': JSON.stringify([Object.assign({}, HOLD, { stop: null, t: S.now() - 5 })]), 'ce-sub': PHONE }; let bid = 0.26; let down = true;
      const log = { post: async (p, b) => (down && /^\/rules/.test(p) && p !== '/rules/list' ? { status: 503, body: { error: 'unavailable' } } : S.post(p, b)), get: (p) => S.get(p) };
      const P = await open({ hash: '#positions', mem, log, endpoint: PHONE, now: S.clock }, () => ({ den: { bid, ask: bid + 0.01 } })); await P.drain();
      S.pushStatus = 503; S.clock += 60000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); P.now = S.clock;
      P.tap(P.els.pOpen, 'Edit target and stop'); P.type(P.inputs(P.els.sheetIn)[0], 90); P.tap(P.els.sheetIn, 'Save'); await P.drain(); eq(P.read('rules')[0].price, 0.9);
      S.clock += 30000; P.now = S.clock; bid = 0.92; [...P.intervals.values()].find((i) => i.f.name === 'checkRules').f(); await P.drain(); assert.ok(P.read('rules')[0].fired, 'the fixture: 90¢ reached on this screen');
      down = false; bid = 0.53; S.clock += 30000; const V = await open({ hash: '#alerts', mem, log, endpoint: PHONE, now: S.clock }, () => ({ den: { bid, ask: bid + 0.01 } })); await V.go('#positions'); await V.go('#alerts'); await V.drain();
      S.kalshi[DEN] = S.q(0.53, 0.55); S.pushes.length = 0; S.pushStatus = 201; S.clock += 60000; await S.run();
      eq([S.pushes.length, (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((n) => n.mine).length], [0, 0], 'the 80¢ version\'s push went out after the level had been moved to 90¢ and reached there');
    } finally { S.done(); }
  });

  // ================================================================== a price finer than a cent
  await check('The logger words a price to the tenth of a cent when it is not a whole one: an alert reached with the bid at 71.3¢ says "71.3¢ bid" (it said "71¢ bid"), and a whole-cent price reads as before', async () => {
    eq([B.cents(0.713), B.cents(0.72), B.cents(0.2996), B.cents(0.05)], ['71.3¢', '72¢', '30¢', '5¢']);
    if (!sqlite) return;
    for (const [bid, want] of [[0.713, '71.3¢ bid, 74¢ ask'], [0.72, '72¢ bid, 74¢ ask']]) { const S = await logger('f8cents' + String(bid).replace('.', '')); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); await S.post('/rules', { endpoint: PHONE, id: 'r1', rev: S.clock, ticker: DEN, title: 't', op: 'bid>=', price: 0.7 });
      S.clock += 60000; S.kalshi[DEN] = S.q(bid, 0.74); await S.run();
      const mine = (await S.post('/latest', { endpoint: PHONE, v: 2 })).body.notes.filter((n) => n.mine); eq(mine.length, 1); assert.ok(mine[0].body.indexOf('Reached with ' + want) === 0, mine[0].body);
    } finally { S.done(); } }
  });

  // ================================================================== an old level, reached on screen, after a save the device refused
  await check('A position\'s target is raised from 80¢ to 90¢ while the device cannot store the alert\'s change; the page then sees 81¢ and marks the old 80¢ alert reached. When the device has room again the 90¢ alert is made AND the 80¢ one is switched off on the logger (it stayed armed there beside the new one, and was pushed at 81¢)', async () => {
    if (!sqlite) return;
    const story = async (hit) => { const S = await logger('f8mend' + hit); try {
      await S.run(); await S.post('/subscribe', { endpoint: PHONE }); const rr = Object.assign({}, RULE, { pos: HOLD.id, remote: true, created: S.now() - 5, rev: S.clock - 1000 });
      await S.post('/rules', { endpoint: PHONE, id: rr.id, rev: rr.rev, ticker: rr.ticker, title: 't', op: rr.op, price: rr.price });
      const mem = { 'ce-rules': JSON.stringify([rr]), 'ce-journal': JSON.stringify([Object.assign({}, HOLD, { stop: null, t: S.now() - 5 })]), 'ce-sub': PHONE }; let bid = 0.26;
      const P = await open({ hash: '#positions', mem, log: { post: (p, b) => S.post(p, b), get: (p) => S.get(p) }, endpoint: PHONE, now: S.clock }, () => ({ den: { bid, ask: bid + 0.01 } })); await P.drain();
      P.failStore['ce-rules'] = true; P.tap(P.els.pOpen, 'Edit target and stop'); P.type(P.inputs(P.els.sheetIn)[0], 90); P.tap(P.els.sheetIn, 'Save'); await P.drain();
      eq([P.read('journal')[0].target, P.read('rules')[0].price], [0.9, 0.8], 'the fixture: the level is saved, the alert\'s change was not');
      await P.go('#alerts'); P.failStore['ce-rules'] = false;
      if (hit) { S.clock += 30000; P.now = S.clock; bid = 0.81; [...P.intervals.values()].find((i) => i.f.name === 'checkRules').f(); await P.drain(); assert.ok(P.read('rules')[0].fired, 'the fixture: reached on this screen'); }
      bid = 0.53; S.clock += 30000; P.now = S.clock; await P.go('#positions'); await P.go('#alerts'); await P.drain();
      const armed = ((await S.post('/rules/list', { endpoint: PHONE })).body.rules || []).filter((r) => !r.fired).map((r) => r.price).sort();
      S.clock += 60000; S.kalshi[DEN] = S.q(0.81, 0.83); await S.run(); return { armed, pushes: S.pushes.length }; } finally { S.done(); } };
    eq(await story(false), { armed: [0.9], pushes: 0 }, 'control: no hit in between');
    eq(await story(true), { armed: [0.9], pushes: 0 }, 'with the old level reached on screen first, the logger was left watching 80¢ as well');
  });

  // ================================================================== signing off names the sign-up
  await check('A sign-off says which sign-up it means. One that was held up on the way, and arrives after the phone has signed up again on the same address, removes nothing (it took the new sign-up and its alert). One that names the current sign-up, or names none, signs the phone off as before', async () => {
    if (!sqlite) return; const S = await logger('f8gen'); try {
      await S.run(); const first = (await S.post('/subscribe', { endpoint: PHONE })).body; assert.ok(typeof first.gen === 'string' && first.gen.length > 0, 'the logger tells the phone which sign-up this is');
      const arm = () => S.post('/rules', { endpoint: PHONE, id: 'r1', rev: S.clock, ticker: DEN, title: 't', op: 'bid>=', price: 0.8 }); const list = () => S.post('/rules/list', { endpoint: PHONE });
      await arm(); eq((await list()).body.gen, first.gen, 'and repeats it with the list of alerts, for a phone that signed up before this was sent');
      eq((await S.post('/unsubscribe', { endpoint: PHONE, gen: first.gen })).body, { ok: true }); eq((await list()).status, 403, 'control: naming the current sign-up signs it off');
      const second = (await S.post('/subscribe', { endpoint: PHONE })).body; assert.notStrictEqual(second.gen, first.gen); S.clock += 1000; await arm();
      eq((await S.post('/unsubscribe', { endpoint: PHONE, gen: first.gen })).body, { ok: true, stale: true }); const now = await list(); eq([now.status, (now.body.rules || []).length], [200, 1], 'the late one removed the new sign-up');
      eq((await S.post('/unsubscribe', { endpoint: PHONE })).body, { ok: true }); eq((await list()).status, 403, 'control: a sign-off that names no sign-up is treated as before');
    } finally { S.done(); }
    // the page keeps what it was told and sends it
    const sent = []; let P = page({ hash: '#alerts', mem: { 'ce-rules': '[]', 'ce-journal': '[]', 'ce-sub': PHONE }, endpoint: PHONE, log: { post: async (p, b) => { sent.push([p, b]); return { status: 200, body: p === '/rules/list' ? { rules: [], gone: [], research: false, gen: 'g-one' } : { ok: true } }; }, get: async () => ({}) } }); await P.drain();
    P.tap(P.els.pBox, 'Turn off'); await P.drain(); const off = sent.filter((x) => x[0] === '/unsubscribe'); eq(off.map((x) => x[1].gen), ['g-one'], 'the sign-off the page sent: ' + JSON.stringify(off));
  });

  // ================================================================== an injury entry older than the one held
  await check('Injury report: an entry dated before the one already held for a player is an older copy of the report and changes nothing. A quarterback held as Out, then "Active" in an entry dated an hour and a half earlier: nobody is told and nothing is opened (he was "upgraded to active" with a paper trade on his side). The same word in an entry dated now is news', async () => {
    if (!sqlite) return;
    const story = async (ago) => { const S = await logger('f8inj' + ago, { env: { EVERY: '1' } }); try {
      const start = S.now() + 3600; const row = { lg: 'nfl', event: EV, start, state: 'upcoming', a: 'DEN', b: 'KC', an: 'Denver', bn: 'Kansas City', at: DEN, bt: KC, ab: 0.4, aa: 0.42, bb: 0.58, ba: 0.6, az: 500, bz: 500, aq: 500, bq: 500, ss: 'espn', sa: null, sb: null, period: 0, clock: null, book: 0.41 };
      const feed = (tag, t) => { S.app['/api/sports'] = { t: S.now(), games: [row], inj: [{ t, id: 'nfl|DEN|testqb', lg: 'nfl', team: 'DEN', teamName: 'Denver', event: EV, start, name: 'Test QB', tag, lo: 3, hi: 6, why: 'starting quarterback', mid: 0.41, vs: 'Kansas City' }], teams: ['nfl|DEN'], covered: ['nfl|DEN'], roster: { 'nfl|DEN': ['Test QB'] }, feeds: { nfl: true } }; };
      const held = S.now() - 60; feed('Out', held); await S.run(); feed('Out', held); await S.run();
      feed('Active', ago === null ? undefined : ago === 'same' ? held : S.now() - ago); const n = await S.run(); assert.ok(!n.brainError, String(n.brainError));
      return { kept: S.all('SELECT tag FROM inj').map((r) => r.tag), notes: S.all("SELECT body FROM notes WHERE kind = 'injury'").map((r) => JSON.parse(r.body).title), opened: S.all("SELECT side FROM signals WHERE setup = 'injury_news'").length }; } finally { S.done(); } };
    eq(await story(5400), { kept: ['Out'], notes: [], opened: 0 }, 'an entry an hour and a half older than the one held was taken as news');
    eq(await story(0), { kept: ['Active'], notes: ['NFL: Test QB upgraded to active'], opened: 1 }, 'control: dated now, it is');
    for (const age of [null, 'same']) eq(await story(age), { kept: ['Out'], notes: [], opened: 0 }, 'an absent or tied date does not establish a change');
  });

  // ================================================================== tennis: the scoreboard the match page finds for itself
  await check('Tennis match page, when the list had no scoreboard for the match and the page finds one by searching: what that scoreboard says is applied to the read. Stopped part-way, over, or already into the second set, there is no set-break call (the page gave "small stake" on all three, going by Kalshi\'s set market alone). In play at the set break, the call is made as before', async () => {
    const t0 = 1798480920000; const TEV = 'KXATPMATCH-26DEC28CD'; const SET1 = 'KXATPSETWINNER-26DEC28CD-1-C'; const names = ['Carl Cedar', 'Dmitri Dune']; const iso = (ms) => new Date(ms).toISOString(); let board = {};
    const candle = (ago, bid, ask) => ({ end_period_ts: t0 / 1000 - ago, yes_bid: { close_dollars: bid }, yes_ask: { close_dollars: ask } });
    const kget = async (route, qq) => { const q = qq || {};
      if (route === '/series/KXATPMATCH') return { series: { fee_type: 'quadratic', fee_multiplier: 1 } };
      if (route === '/markets/candlesticks') return { markets: [{ market_ticker: q.market_tickers, candlesticks: q.market_tickers === SET1 ? [candle(240, 0.99, 1)] : [candle(8000, 0.6, 0.62)] }] };
      if (q.series_ticker === 'KXATPMATCH') return { markets: names.map((name) => ({ event_ticker: TEV, yes_sub_title: name, ticker: TEV + '-' + name[0], yes_bid_dollars: 0.48, yes_ask_dollars: 0.5, yes_ask_size_fp: '100.00', yes_bid_size_fp: '100.00', occurrence_datetime: iso(t0 + 3600000) })) };
      if (q.tickers) return { markets: [{ ticker: SET1, result: 'yes', close_time: iso(t0 - 240000), yes_bid_dollars: 0.99, yes_ask_dollars: 1 }] }; // Kalshi: the first set went to Cedar four minutes ago
      return { markets: [], candlesticks: [], trades: [] }; };
    const found = () => [Object.assign({ id: 'pm', slug: 'atp-cedar-dune', title: names.join(' vs '), startTime: iso(t0 - 7000000), live: true, ended: false, score: '6-3, 0-0', markets: [{ sportsMarketType: 'moneyline', conditionId: 'c', outcomes: JSON.stringify(names), outcomePrices: '["0.50","0.50"]', clobTokenIds: '["1","2"]', closed: false, active: true, acceptingOrders: true, bestBid: 0.49, bestAsk: 0.51 }] }, board)];
    const getJson = async (url) => { const u = String(url); return u.indexOf('/public-search') >= 0 ? { events: found() } : []; }; // the listing has nothing; only the search finds the match
    const see = async (over) => { board = over; return withLibs({ now: () => t0, kget, getJson }, async (lib) => { lib('feed').live = async () => ({ asOf: iso(t0), matches: [] });
      const listed = (await lib('scan').scan()).matches[0]; const d = await lib('detail').detail(TEV, null, null, {}); return { listed, d }; }); };
    let r = await see({}); eq([r.listed.pm === null || r.listed.pm === undefined, !!r.d.score, r.d.inWindow, r.d.read.level], [true, true, true, 'lean'], 'control: in play at the set break, found by the search alone: ' + r.d.read.title);
    r = await see({ live: false }); eq([r.d.inWindow, r.d.paused], [false, true]); assert.ok(r.d.read.level !== 'lean' && /^No call: the scoreboard says this match is not in play/.test(r.d.read.title), 'stopped: ' + r.d.read.title);
    r = await see({ live: false, ended: true }); eq([r.d.inWindow, r.d.over, r.d.state], [false, 'board', 'closing']); assert.ok(r.d.read.level !== 'lean' && /^The scoreboard says this match is over/.test(r.d.read.title), 'over: ' + r.d.read.title);
    r = await see({ score: '6-3, 1-0' }); eq(r.d.inWindow, false, 'a game into the second set is past the set break'); assert.notStrictEqual(r.d.read.level, 'lean', r.d.read.title);
  });

  // ================================================================== money flow: the first second that is known in full
  await check('Money flow on a match page: a trade in the first second both tapes are whole from is counted. One tape read back to 901 seconds ago and cut short there is whole from 900 seconds ago, and the other side\'s $18,000 at exactly 900 belongs to the quarter of an hour the page calls covered (it was left out: "100% of $30k" where the split was 62%). Cut short AT 900, that second is not whole and the window is not called covered', async () => {
    const now = 1798480920; const iso = (ago) => new Date((now - ago) * 1000).toISOString(); const tr = (id, ago, n) => ({ trade_id: id, created_time: iso(ago), count_fp: String(n), taker_outcome_side: 'yes', yes_price_dollars: '0.6', no_price_dollars: '0.4' });
    const flowWith = (cutAt) => withLibs({ now: () => now * 1000, kget: async (route, q) => { if (route !== '/markets/trades') return {};
      if (q.ticker === 'XA') return q.cursor ? { trades: [tr('old', cutAt, 5)], cursor: 'again' } : { trades: [tr('big', 100, 50000)], cursor: 'again' }; // a second page, then the same cursor handed back: cut short
      return { trades: [tr('other', 900, 30000)] }; } }, async (lib) => lib('detail').flow({ a: { ticker: 'XA' }, b: { ticker: 'XB' } }, now));
    let f = await flowWith(901); eq(f.m15, { a: 30000, b: 18000, n: 2, covered: true }, 'the other side\'s trade at exactly 900 seconds was left out of a covered window');
    f = await flowWith(900); eq([f.m15.covered, f.m15.b], [false, 0], 'control: cut short in that very second, the second is not whole');
  });

  // ================================================================== wallets
  await check('Wallet scan: a sale that cancels a purchase on the same market counts whatever slug its fill carries (under a slug that read as no category it was dropped, and the purchase went out as $20k added); the other outcome of the match\'s own market counts against a purchase with or without its tags (listed with no slug or no event, 300,000 shares went uncounted); a balance below zero, or the sold outcome named at the other place in the market, is not "sold out"', async () => {
    const A0 = require('../lib/alerts'); const slug = 'nfl-den-kc-2026-12-28'; const now = Math.floor(Date.now() / 1000);
    // the fills
    const strong = { NFL: { k: 'NFL', grade: 'strong' } }; const f = (side, size, sl) => ({ type: 'TRADE', side, timestamp: now - 600, condition_id: '0xabc', outcome_index: 0, outcome: 'Denver', slug: sl, title: 'Denver vs. Kansas City', usdc_size: size * 0.5, size, price: 0.5 });
    let t = [...A0.tally([f('BUY', 40000, slug), f('SELL', 40000, 'den-kc-2026-12-28')], strong).values()]; eq(t.map((x) => [x.cat, x.netShares, x.added]), [['NFL', 0, 0]], 'the sale under the other slug was dropped');
    t = [...A0.tally([f('BUY', 40000, slug), f('SELL', 40000, undefined)], strong).values()]; eq(t.map((x) => x.netShares), [0], 'and one with no slug at all');
    eq([...A0.tally([f('BUY', 40000, 'den-kc-2026-12-28')], strong).values()].length, 0, 'control: a market none of whose fills names a category is still not followed');
    // the match's own market, by its condition
    const den = { status: 'OPEN', condition_id: '0xabc', outcome_index: 0, outcome: 'Denver', opposite_outcome: 'Kansas City', current_size: 120000, avg_price: 0.5, current_price: 0.5, event_slug: slug, slug, title: 'Denver vs. Kansas City' };
    const kc = (more) => { const q = Object.assign({}, den, { outcome_index: 1, outcome: 'Kansas City', opposite_outcome: 'Denver', current_size: 300000 }); for (const k of more || []) delete q[k]; return q; };
    eq(A0.seriesBook([den, kc()], slug).pay, { Denver: 120000, 'Kansas City': 300000 }, 'control: both legs tagged');
    for (const miss of [['slug'], ['event_slug'], ['slug', 'event_slug']]) eq(A0.seriesBook([den, kc(miss)], slug).pay, { Denver: 120000, 'Kansas City': 300000 }, 'the other leg with no ' + miss.join(' or ') + ' was not counted');
    eq(A0.seriesBook([den, Object.assign(kc(['slug', 'event_slug']), { condition_id: '0xother' })], slug).pay, { Denver: 120000, 'Kansas City': 0 }, 'control: another market with no tags is another market');
    // what is still held after a sale
    const realFetch = global.fetch; let fills = []; let one = [];
    global.fetch = async (url) => { const u = String(url); return { ok: true, status: 200, json: async () => (u.includes('/activity') ? { data: fills, pagination: { has_more: false } } : /condition=/.test(u) ? { data: one } : { data: one, pagination: { has_more: false } }) }; };
    try { delete require.cache[require.resolve('../lib/alerts')]; const A = require('../lib/alerts');
      const w = { w: '0xwhale', name: 'Whale', cats: [{ k: 'NFL', grade: 'strong', net: 100000, n: 50, roi: 0.05 }] }; const o = { minutes: 180, minStake: 50000, minAdd: 10000, maxPages: 2 };
      fills = [Object.assign(f('SELL', 100000, slug))]; const sale = async (held) => { one = held; const r = await A.check(w, now - 10800, o); return [r.alerts[0].kind, r.alerts[0].heldShares, r.unread]; };
      eq(await sale([Object.assign({}, den, { current_size: 0 })]), ['exit', 0, 0], 'control: nothing left is sold out'); eq(await sale([Object.assign({}, den, { current_size: 20000 })]), ['trim', 20000, 0], 'control: some left is a trim');
      eq(await sale([Object.assign({}, den, { current_size: -1000 })]), ['trim', null, 1], 'a balance of -1,000 was "sold out, still holds $0k"');
      eq(await sale([Object.assign({}, den, { outcome_index: 1 })]), ['trim', null, 1], 'Denver listed at the other place in the market was "sold out of Denver, nothing left"');
    } finally { global.fetch = realFetch; delete require.cache[require.resolve('../lib/alerts')]; }
  });

  // ================================================================== which bout follows, when two share a minute
  await check('UFC: with two bouts listed for the same minute, the one in the cage is the next bout, whichever Kalshi lists first (listed after the one still waiting, the waiting bout\'s favourite was opened "after A"). And a bout that has dropped off the list at that same minute, with nobody saying it is over, stands between: nothing is opened across it', async () => {
    if (!sqlite) return;
    const F = (code, at, state) => ({ lg: 'ufc', card: '26DEC28', event: 'KXUFCFIGHT-26DEC28' + code, state, start: at, a: code.slice(0, 3), b: code.slice(3), an: code.slice(0, 3), bn: code.slice(3), at: 'KXUFCFIGHT-26DEC28' + code + '-' + code.slice(0, 3), bt: 'KXUFCFIGHT-26DEC28' + code + '-' + code.slice(3), ab: 0.66, aa: 0.68, bb: 0.32, ba: 0.34, aq: 100, bq: 100, sa: null, sb: null, period: null, clock: null, book: null });
    const play = async (tag, second) => { const S = await logger('f8ufc' + tag, { env: { EVERY: '1' } }); try {
      const T = S.now(); const A = F('GGGHHH', T - 1800, 'live'); const Bq = (st) => F('JJJKKK', T + 60, st); const C = F('LLLMMM', T + 60, 'upcoming'); // B and C: the same listed minute
      const feed = (games) => { S.app['/api/sports'] = { t: S.now(), games, inj: [], teams: [], feeds: {} }; S.app['/api/alerts'] = { alerts: [] }; };
      feed([A, Bq('upcoming'), C]); await S.run(); S.clock += 60000; S.kalshi[A.at] = Object.assign({ status: 'finalized', result: 'yes' }, S.q(0.99, 1));
      feed(second(Bq, C)); const n = await S.run(); assert.ok(!n.brainError, String(n.brainError));
      return S.all("SELECT ticker, ctx FROM signals WHERE setup = 'ufc_fav' ORDER BY t").map((r) => [r.ticker.split('-').pop(), JSON.parse(r.ctx).after.slice(-6)]); } finally { S.done(); } };
    eq(await play('first', (Bq, C) => [Bq('live'), C]), [['JJJ', 'GGGHHH']], 'control: B in the cage, listed first');
    eq(await play('last', (Bq, C) => [C, Bq('live')]), [['JJJ', 'GGGHHH']], 'B in the cage, listed after C: C was taken for the next bout');
    eq(await play('neither', (Bq, C) => [C, Bq('upcoming')]), [], 'neither in the cage: no saying which is next');
    eq(await play('gone', (Bq, C) => [C]), [], 'B off the list at C\'s minute, not shown to be over: C was opened after A');
  });

  // ================================================================== Polymarket: how a closed market settled
  await check('Wallet paper trades: a closed Polymarket market settles one only when its prices say how it settled. A price given as nothing (null, "") is not $0, and both outcomes paid in full is not a result: the trade stays open (it was closed as a loss at $0, and as a win). 1 and 0 settle it as before', async () => {
    if (!sqlite) return; let nth = 0;
    const close = async (prices) => { const S = await logger('f8pm' + (nth++)); try { await S.run(); const id = '0x' + String(nth).padStart(64, '0');
      S.db.prepare("INSERT INTO signals (id, t, lg, setup, status, entry, deadline, event, side, ctx) VALUES (?, ?, 'nfl', 'whale_add', 'open', 0.5, ?, ?, 'Home', ?)").run(id, S.now() - 180, S.now() + 3420, 'w|' + id, JSON.stringify({ cond: id, outcome: 'Home' }));
      S.gammaClosed = [{ conditionId: id, closed: true, outcomes: '["Home","Away"]', outcomePrices: JSON.stringify(prices) }]; const n = await S.run(); assert.ok(!n.brainError, String(n.brainError));
      const r = S.one('SELECT status, exit FROM signals WHERE id = ?', id) || S.all('SELECT status, exit FROM signals')[0]; return [r.status, r.exit]; } finally { S.done(); } };
    eq(await close(['1', '0']), ['settled', 1], 'control'); eq(await close([0, 1]), ['settled', 0], 'control');
    for (const p of [[null, '0.5'], ['', '0.5'], ['1', '1'], ['0', '0'], ['1.5', '-0.5']]) eq(await close(p), ['open', null], JSON.stringify(p) + ' was taken as how the market settled');
  });

  // ================================================================== what is due comes first
  await check('Paper-trade marks: what falls due first is asked about first. A wallet trade whose five-minute mark is due, behind 200 whose marks are all taken: its price is read (Polymarket was asked about the first 200 only, and the mark was recorded as missed). A five-minute sample whose window is about to close, beside 300 fifteen-minute samples whose window has just opened: it is read (it did not fit in the run)', async () => {
    if (!sqlite) return;
    let S = await logger('f8due1'); try { await S.run(); const cid = (i) => '0x' + String(i + 1).padStart(64, 'a');
      const put = S.db.prepare("INSERT INTO signals (id, t, lg, setup, status, entry, deadline, event, side, ctx) VALUES (?, ?, 'nfl', 'whale_add', 'open', 0.5, ?, ?, 'Home', ?)");
      for (let i = 0; i < 200; i++) put.run(cid(i), S.now() - 1500, S.now() + 2100, 'w|' + cid(i), JSON.stringify({ cond: cid(i), outcome: 'Home' }));
      S.db.exec('UPDATE signals SET m5 = 0.5, m15 = 0.5, m5_t = t + 300, m15_t = t + 900'); const due = cid(200); put.run(due, S.now() - 300, S.now() + 3300, 'w|' + due, JSON.stringify({ cond: due, outcome: 'Home' }));
      S.hooks.onGamma = (u) => { const q = new URL(u).searchParams; const ids = q.getAll('condition_ids'); return { ok: true, status: 200, json: async () => (q.has('closed') ? [] : ids.map((k) => ({ conditionId: k, closed: false, outcomes: '["Home","Away"]', outcomePrices: '["0.57","0.43"]' }))) }; };
      const n = await S.run(); assert.ok(!n.brainError, String(n.brainError)); eq(Object.assign({}, S.one('SELECT m5, miss FROM signals WHERE id = ?', due)), { m5: 0.57, miss: null });
    } finally { S.done(); }
    S = await logger('f8due2'); try { await S.run(); const now = S.now(); const TK = (i) => 'KXNBAGAME-26DEC28T' + i + '-NYK';
      const ins = S.db.prepare("INSERT INTO signals (id, t, lg, setup, event, ticker, status, entry) VALUES (?, ?, 'nba', 'half_dog', ?, ?, 'open', 0.5)");
      for (let i = 0; i < 300; i++) { ins.run('slow-' + i, now - 900, 'ev-' + i, TK(i)); S.kalshi[TK(i)] = S.q(0.5, 0.52); }
      S.db.exec('UPDATE signals SET m5 = 0.5, m5_t = t + 300'); ins.run('soon', now - 350, 'ev-soon', TK(999)); S.kalshi[TK(999)] = S.q(0.37, 0.39);
      const n = await S.run(); assert.ok(!n.brainError, String(n.brainError)); for (let i = 0; i < 2; i++) await S.run();
      eq(Object.assign({}, S.one("SELECT m5, miss FROM signals WHERE id = 'soon'")), { m5: 0.37, miss: null });
    } finally { S.done(); }
  });

  // ================================================================== a settlement Kalshi has not confirmed
  await check('An old settled trade the logger went back to check, with Kalshi not answering: what was recorded is kept, and it is in no score until Kalshi answers (it stayed a win on the scoreboard and in the evaluation; Kalshi, once it answered, said it was a loss). It counts only after confirmation, even on the first read', async () => {
    eq(Core.outcome({ status: 'settled', exit: 1, net: 48.2, ticker: 'T', setup: 'nba_recovery', verified: null, asked: 1798000000 }), { kind: 'unconfirmed', result: 'none', net: null });
    eq(Core.outcome({ status: 'settled', exit: 1, net: 48.2, ticker: 'T', setup: 'nba_recovery', verified: null, asked: null }).kind, 'unconfirmed', 'unverified even before the first request');
    eq(Core.outcome({ status: 'settled', exit: 1, net: 48.2, ticker: 'T', setup: 'nba_recovery', verified: 1, asked: 1798000000 }).result, 'won', 'control: confirmed since');
    if (!sqlite) return; const E = require('./evaluate.js'); const S = await logger('f8conf'); try { await S.run(); const tk = 'KXNBAGAME-26DEC28TEST1-NYK';
      S.db.prepare("INSERT INTO signals (id, t, lg, setup, event, ticker, status, entry, exit, net, model) VALUES ('old', ?, 'nba', 'nba_recovery', 'ev', ?, 'settled', 0.4, 1, 58.3, 0.62)").run(S.now() - 9000, tk);
      const sum = async () => { const d = await S.get('/signals'); const s = d.summary.find((x) => x.setup === 'nba_recovery'); return { won: s.won, lost: s.lost, unconfirmed: s.out.unconfirmed || 0, scored: E.evaluate(d.signals, { split: 0 }).testScored }; };
      eq(await sum(), { won: 0, lost: 0, unconfirmed: 1, scored: 0 }, 'recorded but unverified');
      S.kalshiDown = true; await S.run(); eq(Object.assign({}, S.one("SELECT status, exit, verified FROM signals WHERE id = 'old'")), { status: 'settled', exit: 1, verified: null }, 'the record itself is kept as it was');
      eq(await sum(), { won: 0, lost: 0, unconfirmed: 1, scored: 0 }, 'asked, no answer: it went on counting as a win');
      S.kalshiDown = false; S.kalshi[tk] = { status: 'closed', result: 'no' }; await S.run(); eq(await sum(), { won: 0, lost: 1, unconfirmed: 0, scored: 1 }, 'Kalshi answers: corrected, and counted');
    } finally { S.done(); }
  });

  // ================================================================== the evaluation's own reader
  await check('The evaluation reads the logger\'s answers as they are saved: one /games object printed over several lines (it could not be read: taken for a file of one object a line), and a /signals answer with its "tracked" list (those plans were left out of the plan summary)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-f8-')); try {
      const run = (args) => { const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'evaluate.js')].concat(args, ['--split', '0']), { encoding: 'utf8', cwd: root }); return { status: r.status, out: r.status === 0 ? JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))) : null, err: String(r.stderr).slice(0, 160) }; };
      const g = { t: 1798000200, lg: 'nba', event: 'made-up', state: 'live', a_score: 10, b_score: 8, clock: 500, period: 1, a_bid: 0.52, a_ask: 0.54, pre: 0.6, pre_k: 1 };
      const games = { snaps: [g, Object.assign({}, g, { t: g.t + 60, state: 'closing', a_score: 101, b_score: 97, clock: 0, period: 4 })], pregame: null };
      for (const indent of [0, 2, 4]) { const f = path.join(dir, 'games' + indent + '.json'); fs.writeFileSync(f, JSON.stringify(games, null, indent)); const r = run(['--games', f]); eq([r.status, r.out && r.out.testScored], [0, 1], 'indent ' + indent + ': ' + r.err); }
      const row = (id, setup, exit, net, model) => ({ id, t: 1798000000, lg: 'nfl', setup, event: 'e-' + id, ticker: 'T-' + id, status: 'settled', entry: 0.5, exit, net, model, verified: 1 });
      const f2 = path.join(dir, 'signals.json'); fs.writeFileSync(f2, JSON.stringify({ signals: [row('one', 'nfl_dog_lead', 1, 48.2, 0.7)], tracked: [row('two', 'nfl_flow_hold', 0, -51.8, null)], summary: [] }));
      const r2 = run([f2]); eq([r2.status, r2.out && r2.out.plans.n, r2.out && r2.out.testScored], [0, 2, 1], 'the tracked plan was not counted: ' + r2.err);
      const f3 = path.join(dir, 'lines.jsonl'); fs.writeFileSync(f3, [row('a', 'nfl_dog_lead', 1, 48.2, 0.7), row('b', 'nfl_dog_lead', 0, -51.8, 0.6)].map((x) => JSON.stringify(x)).join('\n') + '\n');
      const r3 = run([f3]); eq([r3.status, r3.out && r3.out.testScored], [0, 2], 'control: one object a line is still read');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  console.log(results.join('\n')); const bad = results.filter((r) => r.indexOf('FAIL') === 0).length;
  console.log('\n' + (results.length - bad) + ' of ' + results.length + ' checks passed (first run of the reviewer\'s suites here).');
})();
