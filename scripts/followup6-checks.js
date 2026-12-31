// Checks for the findings of the independent review of the game-desk branch at 567c0dc, outside the desk itself:
// wallet netting with a leg that cannot be placed, games that are postponed, suspended or delayed on the board and in
// the logger, two tabs writing the same device record, and delivery after a lost acknowledgement.
// The reviewer's own assertions were not available here. Each scenario was written from the finding and the code, and
// each says what used to happen where something was wrong and carries a passing control.
// Offline: scripts/harness.js fakes the network, the clock, the database, the browser and the phone. Every number is
// made up, and nothing here says anything about how well any rule predicts anything. Run with `npm test`.
'use strict';
const assert = require('assert'); const path = require('path');
const { root, sqlite, logger, withLibs, page } = require('./harness.js');
const Core = require(path.join(root, 'assets', 'core.js')); const G = require(path.join(root, 'assets', 'game.js'));
const results = [];
const check = async (name, fn) => { try { await fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /followup6-checks/.test(l))); } };
const eq = assert.deepStrictEqual;

(async () => {
  // ================================================================== wallets: a leg that cannot be placed
  await check('Wallet netting: the other side of a position, held in an amount or at a price nobody gave, is not "nothing held against it". The lean is unknown, the alert is withheld and counted, and a clean position still goes out', async () => {
    const A = require(path.join(root, 'lib', 'alerts.js'));
    const me = { status: 'OPEN', condition_id: 'c1', outcome_index: 0, outcome: 'Denver', opposite_outcome: 'Kansas City', current_size: 120000, avg_price: 0.5, current_price: 0.55, event_slug: 'nfl-den-kc-2026-12-28', slug: 'nfl-den-kc-2026-12-28', title: 'Denver vs. Kansas City' };
    const other = (more) => Object.assign({}, me, { outcome_index: 1, outcome: 'Kansas City', opposite_outcome: 'Denver', current_size: 300000, avg_price: 0.4, current_price: 0.45 }, more);
    // controls: alone, and against a larger leg the other way
    eq(A.netExposure(me, [me]), { for: 120000, against: 0, lean: 'for', legs: [] });
    let n = A.netExposure(me, [me, other({})]); eq([n.for, n.against, n.lean, n.unsure], [120000, 300000, 'against', undefined]);
    // the other outcome of this very market, with no size, an empty size, or no status
    for (const bad of [{ current_size: undefined }, { current_size: null }, { current_size: '' }, { current_size: 'lots' }]) { n = A.netExposure(me, [me, other(bad)]); eq([n.lean, n.against, n.unsure.length, n.unsure[0].why], ['unknown', 0, 1, 'size'], JSON.stringify(bad) + ' used to read as "for", with nothing against it'); }
    n = A.netExposure(me, [me, other({ status: undefined })]); eq([n.lean, n.unsure[0].why], ['unknown', 'status']);
    eq(A.netExposure(me, [me, other({ status: 'CLOSED' })]).lean, 'for', 'control: a leg that says it is closed is closed');
    // a title this match decides, held on the other team, with no price to place it by
    const final = { status: 'OPEN', condition_id: 't1', outcome_index: 0, outcome: 'Yes', title: 'Will Kansas City win the 2026 title?', current_size: 200000, avg_price: 0.4, current_price: 0.45, slug: 'kc-title-2026', event_slug: 'title-2026' };
    const twin = { status: 'OPEN', condition_id: 't2', outcome_index: 0, outcome: 'Yes', title: 'Will Denver win the 2026 title?', current_size: 5, avg_price: 0.5, current_price: 0.55, slug: 'den-title-2026', event_slug: 'title-2026' };
    n = A.netExposure(me, [me, final, twin]); eq([n.against, n.lean], [200000, 'against'], 'control: priced, it is counted against');
    for (const bad of [undefined, null, '']) { n = A.netExposure(me, [me, Object.assign({}, final, { current_price: bad }), twin]); eq([n.lean, n.unsure.length > 0, n.unsure.every((x) => x.why === 'price'), n.against], ['unknown', true, true, 0], 'price ' + JSON.stringify(bad) + ': it was silently dropped and the lean came out "for"'); }
    eq(A.netExposure(me, [me, Object.assign({}, final, { current_price: undefined })]).lean, 'for', 'control: a title the book has for ONE team only was never this match\'s bet, priced or not');
    n = A.netExposure(Object.assign({}, me, { current_price: undefined }), [Object.assign({}, me, { current_price: undefined }), final, twin]); eq(n.lean, 'unknown', 'this position\'s own price missing: the title cannot be placed either');
    // the match-level book: the same unknowns, and a cost that is only a cost when every leg gave one
    const kc = other({}); let b = A.seriesBook([me, kc], me.slug); eq([b.lead, b.pay, b.unsure, b.costKnown], ['Kansas City', { Denver: 120000, 'Kansas City': 300000 }, undefined, { Denver: true, 'Kansas City': true }]);
    eq(A.seriesBook([me, other({ current_size: undefined })], me.slug).unsure, ['size'], 'an open leg of unknown size: it used to be left out, and Denver led'); eq(A.seriesBook([me, other({ status: null })], me.slug).unsure, ['status']);
    b = A.seriesBook([me, Object.assign({}, final, { current_price: undefined }), twin], me.slug); eq(b.unsure, ['price'], 'a title leg with no price used to be let IN (the price test is false for "not a number"), on whichever side its name was');
    b = A.seriesBook([me, other({ avg_price: undefined })], me.slug); eq([b.costKnown, b.unsure], [{ Denver: true, 'Kansas City': false }, undefined], 'no average price: the payout is known, the cost is not (it used to count as $0)');
    // group(): a book that cannot be relied on says nothing, and says how many it left out
    const w = { w: '0xw', name: 'Whale' }; const al = (o) => Object.assign({ id: '0xw|c1|0', whale: 'Whale', cat: 'NFL', rec: {}, title: me.title, outcome: 'Denver', added: 20000, paid: 0.5, shares: 40000, stake: 60000, cur: 0.55, fresh: false, last: 1000, ev: me.slug, main: true }, o);
    let held = []; let out = A.group(w, [al({})], [me, kc], held); eq([out.length, out[0].grouped, out[0].outcome, out[0].lean, out[0].net.for, out[0].net.against, out[0].quiet, out[0].shares, held], [1, true, 'Kansas City', 'for', 300000, 120000, true, -40000, []], 'control: one card, led by the larger side, with the Denver buying shown as a trim of it');
    held = []; out = A.group(w, [al({})], [me, other({ current_size: undefined })], held); eq([out.length, held], [0, ['0xw|c1|0']], 'withheld: it went out as "On Denver, paid $120k if Denver win, $0 if Kansas City win"');
    held = []; out = A.group(w, [al({ main: false, id: 'side' })], [me, other({ current_size: undefined })], held); eq([out.length, out[0].series, out[0].seriesUnsure, held], [1, undefined, true, []], 'a side-market alert is still an alert; it just says nothing about the match');
    out = A.group(w, [al({})], [me, other({ avg_price: undefined, current_size: 100 })], []); eq([out[0].outcome, out[0].stake !== null, A.group(w, [al({})], [Object.assign({}, me, { avg_price: undefined }), kc], [])[0].stake], ['Denver', true, 60000 * 0 + Math.round(300000 * 0.4)]);
    eq(A.group(w, [al({})], [Object.assign({}, me, { avg_price: undefined }), other({ current_size: 100 })], [])[0].stake, null, 'the leading side\'s cost was not given: no stake is stated, rather than $0');
  });
  await check('Wallet scan, end to end on a made-up Polymarket: an opposite leg is netted, a leg with no size or a holding with no cost is withheld and counted as unread (so the wallet is not taken as read whole), and a sale says what is left in shares when no cost was given', async () => {
    const realFetch = global.fetch; const now = Math.floor(Date.now() / 1000); const slug = 'nfl-den-kc-2026-12-28';
    const fill = (o) => Object.assign({ type: 'TRADE', side: 'BUY', timestamp: now - 600, condition_id: '0xabc', outcome_index: 0, outcome: 'Denver', slug, title: 'Denver vs. Kansas City', usdc_size: 60000, size: 100000, price: 0.6 }, o);
    let fills = [fill({})]; let one = []; let book = []; const asked = [];
    global.fetch = async (url) => { const u = String(url); asked.push(u); return { ok: true, status: 200, json: async () => (u.includes('/activity') ? { data: fills, pagination: { has_more: false } } : /condition=/.test(u) ? { data: one } : { data: book, pagination: { has_more: false } }) }; };
    try {
      delete require.cache[require.resolve('../lib/alerts')]; const A = require('../lib/alerts');
      const w = { w: '0xwhale', name: 'Whale', cats: [{ k: 'NFL', grade: 'strong', net: 100000, n: 50, roi: 0.05 }] }; const o = { minutes: 180, minStake: 50000, minAdd: 10000, maxPages: 2 };
      const den = (more) => Object.assign({ status: 'OPEN', condition_id: '0xabc', outcome_index: 0, outcome: 'Denver', opposite_outcome: 'Kansas City', current_size: 100000, avg_price: 0.6, current_price: 0.62, first_entry_at: now - 600, event_slug: slug, slug, title: 'Denver vs. Kansas City' }, more);
      const kc = (more) => Object.assign({ status: 'OPEN', condition_id: '0xabc', outcome_index: 1, outcome: 'Kansas City', opposite_outcome: 'Denver', current_size: 300000, avg_price: 0.38, current_price: 0.38, event_slug: slug, slug, title: 'Denver vs. Kansas City' }, more);
      const run = async () => A.check(w, now - 10800, o);
      // control: one side only
      one = [den({})]; book = one; let r = await run(); eq([r.alerts.length, r.unread, r.alerts[0].grouped, r.alerts[0].outcome, r.alerts[0].lean, r.alerts[0].net.for, r.alerts[0].net.against, r.alerts[0].shares, r.alerts[0].stake], [1, 0, true, 'Denver', 'for', 100000, 0, 100000, 60000]);
      // an opposite leg, larger: the position is Kansas City's, and the Denver buying is a trim of it
      one = [den({}), kc({})]; book = one; r = await run(); eq([r.alerts.length, r.unread, r.alerts[0].outcome, r.alerts[0].other, r.alerts[0].net.for, r.alerts[0].net.against, r.alerts[0].quiet, r.alerts[0].shares], [1, 0, 'Kansas City', 'Denver', 300000, 100000, true, -100000]);
      assert.strictEqual(Core.whaleNote(r.alerts[0]).tell, false, 'and it is not sent to a phone as an add');
      // the holding itself has no cost on record: nothing can be said about its size in dollars
      one = [den({ avg_price: undefined })]; book = one; r = await run(); eq([r.alerts.length, r.unread], [0, 1], 'it was dropped as "too small" and the wallet was still taken as read whole');
      // the long list has a title leg for the other team with no price: the match's book cannot be relied on
      one = [den({})]; book = [den({}), { status: 'OPEN', condition_id: 't1', outcome_index: 0, outcome: 'Yes', title: 'Will Kansas City win the 2026 title?', current_size: 400000, avg_price: 0.4, slug: 'kc-title', event_slug: 'title' }, { status: 'OPEN', condition_id: 't2', outcome_index: 0, outcome: 'Yes', title: 'Will Denver win the 2026 title?', current_size: 5, avg_price: 0.5, current_price: 0.62, slug: 'den-title', event_slug: 'title' }];
      r = await run(); eq([r.alerts.length, r.unread], [0, 1], 'withheld and counted: it went out as a clean Denver position with 400,000 title shares on Kansas City beside it');
      book[1].current_price = 0.38; r = await run(); eq([r.alerts.length, r.unread, r.alerts[0].outcome, r.alerts[0].net.for, r.alerts[0].net.against], [1, 0, 'Kansas City', 400000, 100005], 'control: priced, the title leg is counted, and it leads');
      // a sale: what is left, when the holdings gave shares and no cost
      fills = [fill({ side: 'SELL', usdc_size: 50000, size: 100000, price: 0.5 })]; one = [den({ current_size: 120000, avg_price: undefined })]; book = one; r = await run();
      eq([r.alerts.length, r.alerts[0].sell, r.alerts[0].kind, r.alerts[0].heldShares, r.alerts[0].left], [1, true, 'trim', 120000, null], 'left used to be 0, and the card said "Under $1" of 120,000 shares');
      assert.ok(/still holds 120,000 shares\.$/.test(Core.whaleNote(r.alerts[0]).body), Core.whaleNote(r.alerts[0]).body);
      one = [den({ current_size: 120000, avg_price: 0.5 })]; r = await run(); eq(r.alerts[0].left, 60000, 'control'); assert.ok(/still holds \$60k\.$/.test(Core.whaleNote(r.alerts[0]).body));
      one = [den({ current_size: 0, avg_price: undefined })]; r = await run(); eq([r.alerts[0].kind, r.alerts[0].left], ['exit', 0], 'nothing held costs nothing: an exit is still an exit');
      assert.ok(asked.every((u) => /polymarket/.test(u)), 'every request in this check went to the fake');
    } finally { global.fetch = realFetch; delete require.cache[require.resolve('../lib/alerts')]; }
  });
  await check('Wallet view for one game: recent buying, the change in shares and what is held are three separate answers; only alerts the server matched to this game are its own; a missing scan, an old one and an incomplete one each say so', async () => {
    const now = 1798410000; const EV = 'KXNFLGAME-26DEC27SFKC';
    const scan = (alerts, more) => Object.assign({ asOf: new Date((now - 60) * 1000).toISOString(), minutes: 180, minStake: 50000, minAdd: 10000, wallets: 43, failed: 0, partial: 0, withheld: 0, unread: 0, ok: new Array(43).fill('0x'), alerts }, more || {});
    const add = (o) => Object.assign({ id: 'w1|sfkc', whale: 'Whale One', cat: 'NFL', grouped: true, outcome: 'Chiefs', other: '49ers', added: 60000, paid: 0.6, shares: 100000, stake: 180000, cur: 0.67, lean: 'for', net: { for: 300000, against: 0, lean: 'for', legs: [] }, last: now - 600, ref: { event: EV } }, o);
    eq(G.walletView({ scan: null, event: EV, cat: 'NFL', now }), { ok: false, why: 'not-loaded' }); eq(G.walletView({ scan: { alerts: [], off: true }, event: EV, cat: 'NFL', now }), { ok: false, why: 'off' }); eq(G.walletView({ scan: { error: 'x' }, event: EV, cat: 'NFL', now }).why, 'not-loaded');
    let v = G.walletView({ scan: scan([add({})]), event: EV, cat: 'NFL', now });
    eq([v.ok, v.age, v.stale, v.window, v.floor, v.coverage, v.unmatched], [true, 60, false, 180, { add: 10000, stake: 50000 }, { wallets: 43, whole: 43, failed: 0, partial: 0, unread: 0, withheld: 0, complete: true }, 0]);
    eq(v.rows[0].flow, { dir: 'bought', usd: 60000, price: 0.6, outcome: 'Chiefs', lighter: false }); eq(v.rows[0].change, { shares: 100000, outcome: 'Chiefs' });
    eq(v.rows[0].exposure, { read: true, for: 300000, against: 0, lean: 'for', outcome: 'Chiefs', other: '49ers', whole: true, legs: 0, cost: 180000, price: 0.67 });
    // dollars one way and shares the other: the two are reported apart, and neither is turned into the other
    v = G.walletView({ scan: scan([add({ added: 20000, shares: -20000 })]), event: EV, cat: 'NFL', now }); eq([v.rows[0].flow.usd, v.rows[0].change.shares], [20000, -20000]);
    // both sides held; holdings not all read; a leg that could not be placed
    v = G.walletView({ scan: scan([add({ lean: 'hedged', net: { for: 300000, against: 250000, lean: 'hedged', legs: [{}, {}] }, bookPartial: true })]), event: EV, cat: 'NFL', now }); eq([v.rows[0].exposure.lean, v.rows[0].exposure.whole, v.rows[0].exposure.legs], ['hedged', false, 2]);
    eq(G.walletView({ scan: scan([add({ lean: 'unknown', net: { for: 300000, against: 0, lean: 'unknown', legs: [], unsure: [{ why: 'size' }] } })]), event: EV, cat: 'NFL', now }).rows[0].exposure, { read: false, why: 'legs' }, 'no direction from part of a position');
    eq(G.walletView({ scan: scan([add({ net: null })]), event: EV, cat: 'NFL', now }).rows[0].exposure, { read: false, why: 'holdings' }); eq(G.walletView({ scan: scan([add({ shares: undefined })]), event: EV, cat: 'NFL', now }).rows[0].change, null, 'a change that was not given is not zero');
    // a sale: what is left is read, is dust, is shares with no cost, or was not read
    const sell = (o) => Object.assign({ id: 's', sell: true, kind: 'trim', whale: 'Whale Two', cat: 'NFL', outcome: '49ers', sold: 50000, price: 0.5, shares: 100000, heldShares: 20000, left: 9000, last: now - 300, ref: { event: EV } }, o);
    v = G.walletView({ scan: scan([sell({})]), event: EV, cat: 'NFL', now }); eq([v.rows[0].flow.dir, v.rows[0].flow.usd, v.rows[0].change.shares, v.rows[0].exposure], ['sold', 50000, -100000, { read: true, afterSale: true, shares: 20000, dust: false, cost: 9000, outcome: '49ers' }]);
    eq(G.walletView({ scan: scan([sell({ heldShares: null, left: null })]), event: EV, cat: 'NFL', now }).rows[0].exposure, { read: false, why: 'holdings' }); eq(G.walletView({ scan: scan([sell({ left: null })]), event: EV, cat: 'NFL', now }).rows[0].exposure.cost, null);
    // only what the server matched to THIS game. Another game's alert, and one that could not be matched to any game
    v = G.walletView({ scan: scan([add({}), add({ id: 'other', ref: { event: 'KXNFLGAME-26DEC27DENLAC' } }), add({ id: 'nomatch', ref: undefined, refMiss: 'outcome' }), add({ id: 'nba', cat: 'NBA', ref: undefined })]), event: EV, cat: 'NFL', now });
    eq([v.rows.map((r) => r.id), v.unmatched], [['w1|sfkc'], 1], 'one row; one NFL alert tied to no game is counted, not guessed into this one; the NBA one is another sport');
    eq(G.walletView({ scan: scan([add({})]), event: null, cat: 'NFL', now }).rows, [], 'a game with no market has no wallet rows, whatever is in the scan'); eq(G.walletView({ scan: scan([add({})]), event: null, cat: 'NFL', now }).listed, false);
    // freshness and coverage
    eq(G.walletView({ scan: scan([], { asOf: new Date((now - 601) * 1000).toISOString() }), event: EV, cat: 'NFL', now }).stale, true); eq(G.walletView({ scan: scan([], { asOf: 'yesterday' }), event: EV, cat: 'NFL', now }).stale, true, 'no readable time: never "fresh"');
    eq(G.walletView({ scan: scan([], { asOf: new Date((now - 600) * 1000).toISOString() }), event: EV, cat: 'NFL', now }).stale, false);
    v = G.walletView({ scan: scan([], { failed: 1, partial: 2, unread: 3, withheld: 4, ok: new Array(37).fill('0x') }), event: EV, cat: 'NFL', now }); eq(v.coverage, { wallets: 43, whole: 37, failed: 1, partial: 2, unread: 3, withheld: 4, complete: false }, '"no rows" from this scan is not "none"');
    eq(G.walletView({ scan: scan([], { ok: undefined }), event: EV, cat: 'NFL', now }).coverage.whole, null, 'a server that does not say how many it read whole: not known, not 43');
  });
  await check('Alerts tab: a wallet card labels buying in the window, the change in shares and what is held as three things; holdings that were not all read are "known so far"; a sale with shares left and no cost says shares, not "Under $1"', async () => {
    const now = 1798410000;
    const card = async (a, more) => { const api = (u, pg) => (u.pathname === '/api/alerts' ? Object.assign({ asOf: new Date(pg.now).toISOString(), minutes: 180, minStake: 50000, minAdd: 10000, wallets: 43, failed: 0, partial: 0, unread: 0, alerts: [a] }, more || {}) : u.pathname === '/api/sports' ? { asOf: new Date(pg.now).toISOString(), games: [], extra: [], watch: [] } : { asOf: new Date(pg.now).toISOString(), matches: [], alerts: [], off: true });
      const P = page({ hash: '#alerts', api, now: now * 1000 }); await P.drain(); await P.drain(); return P.els.aList.textContent.replace(/ +/g, ' '); };
    const base = { whale: 'Whale One', cat: 'NFL', rec: { net: 100000, n: 50 }, title: 'Denver vs. Kansas City', last: now - 600 };
    const grouped = (o) => Object.assign({}, base, { id: 'g', grouped: true, outcome: 'Kansas City', other: 'Denver', added: 60000, paid: 0.6, shares: 100000, cur: 0.67, lean: 'for', net: { for: 300000, against: 0, lean: 'for', legs: [], adds: [{ usd: 60000, outcome: 'Kansas City', paid: 0.6 }] } }, o);
    let t = await card(grouped({}));
    assert.ok(/Bought in the last 3 hours: \$60k of Kansas City at 60¢\. Net change over that time: \+100,000 shares of Kansas City \(bought minus sold, the other side counted against\)\. The two "Paid if" figures are what it holds now, not what it just bought\./.test(t), t);
    assert.ok(!/Known so far/.test(t), 'control: a whole book is not called partial');
    t = await card(grouped({ bookPartial: true })); assert.ok(/Known so far, not its whole position: its other holdings could not all be read, so a leg on the other side may be missing\./.test(t), 'the card showed the two payouts with nothing to say they were partial: ' + t);
    t = await card(grouped({ shares: -40000 }), { minutes: 90 }); assert.ok(/Bought in the last 90 minutes:/.test(t) && /Net change over that time: −40,000 shares of Kansas City/.test(t), t);
    t = await card(grouped({ shares: undefined })); assert.ok(!/Net change over that time/.test(t), 'a change that was not given is not shown as zero');
    // a single buy on a side market
    const single = (o) => Object.assign({}, base, { id: 's', outcome: 'Over 47.5', added: 20000, paid: 0.5, shares: 40000, stake: 120000, cur: 0.52, lean: 'for', net: { for: 240000, against: 0, lean: 'for', legs: [] } }, o);
    t = await card(single({})); assert.ok(/The headline is buying in the last 3 hours, net of sales \(\+40,000 shares over that time\)\. "Stake now" is everything it holds on this outcome, at cost: a different figure\./.test(t), t);
    t = await card(single({ seriesUnsure: true })); assert.ok(/This is a side market\. Where this wallet stands on the match itself could not be read whole, so nothing is said about it\./.test(t));
    t = await card(single({ series: { lead: 'Denver', other: 'Kansas City', for: 90000, against: 10000 } })); assert.ok(/On the match itself this wallet is paid \$90k if Denver win and \$10k if Kansas City win/.test(t), 'control');
    // a sale
    const sell = (o) => Object.assign({}, base, { id: 'x', sell: true, kind: 'trim', outcome: 'Denver', sold: 50000, price: 0.5, shares: 100000, heldShares: 120000, left: 60000 }, o);
    assert.ok(/Still holds ?\$60k/.test(await card(sell({}))), 'control'); t = await card(sell({ left: null })); assert.ok(/Still holds ?120,000 shares/.test(t) && !/Under \$1/.test(t), t);
    assert.ok(/Still holds ?Not read/.test(await card(sell({ heldShares: null, left: null })))); assert.ok(/Still holds ?Under 1 share/.test(await card(sell({ heldShares: 0.4, dust: true, left: 0 })))); assert.ok(/Still holds ?Nothing/.test(await card(sell({ kind: 'exit', heldShares: 0, left: 0 }))));
    // one wording for the phone, the page and the command line
    eq(Core.whaleNote(sell({ left: null })).body, 'Denver vs. Kansas City (NFL). Sold $50k at 50¢, still holds 120,000 shares.'); eq(Core.whaleNote(sell({})).body, 'Denver vs. Kansas City (NFL). Sold $50k at 50¢, still holds $60k.');
    eq(Core.whaleNote(sell({ heldShares: null, left: null })).body, 'Denver vs. Kansas City (NFL). Sold $50k at 50¢. What it still holds could not be read.');
  });
  // ================================================================== spread and total contracts on the market page
  await check('Spread and total contracts: how a contract reads its strike comes from Kalshi\'s own field and is not assumed, and a whole-number contract is never priced against a sportsbook line that can push', async () => {
    const F = require('./fixtures/sfkc.js'); const at = F.KICK - 7200;
    const mk = (tk, strike, type, bid, ask) => Object.assign({ ticker: tk, floor_strike: strike, yes_bid_dollars: String(bid), yes_ask_dollars: String(ask), yes_bid_size_fp: '100', yes_ask_size_fp: '100', volume_fp: '5000' }, type ? { strike_type: type } : {});
    const ladders = (ev) => (/SPREAD/.test(ev) ? [mk('KXNFLSPREAD-26DEC27SFKC-SF2', 2.5, 'greater', 0.40, 0.42), mk('KXNFLSPREAD-26DEC27SFKC-SF3', 3, 'greater', 0.36, 0.38), mk('KXNFLSPREAD-26DEC27SFKC-SF4', 4, 'greater_or_equal', 0.33, 0.35), mk('KXNFLSPREAD-26DEC27SFKC-SF5', 5, null, 0.25, 0.27)]
      : [mk('KXNFLTOTAL-26DEC27SFKC-46', 46.5, 'greater', 0.52, 0.54), mk('KXNFLTOTAL-26DEC27SFKC-47', 47, 'greater', 0.40, 0.42), mk('KXNFLTOTAL-26DEC27SFKC-48', 48, null, 0.44, 0.46)]);
    const detail = async (odds) => { const real = global.fetch; global.fetch = F.fetchStub(); try { return await withLibs(Object.assign({ now: () => at * 1000 }, F.net({ phase: 'pre', ladders, odds })), (lib) => lib('sports').detail('nfl', F.EV)); } finally { global.fetch = real; } };
    await withLibs({}, async (lib) => { const T = lib('sports')._test;
      eq(T.ladder([mk('X-SF3', 3, 'greater', 0.3, 0.4), mk('X-SF4', 4, 'greater_or_equal', 0.3, 0.4), mk('X-SF5', 5, null, 0.3, 0.4), mk('X-SF6', 6, 'less', 0.3, 0.4)]).map((r) => r.kind), ['strict', 'inclusive', null, null], 'a kind the app does not handle is "not said", never "strict"');
      eq([T.sameBet(3.5, 3.5), T.sameBet(3, 3), T.sameBet(3.5, 3), T.sameBet(47, 47), T.sameBet(47.5, 47.5)], [true, false, false, false, true]); });
    // a whole-number sportsbook line: SF -3, total 47. The contracts at 3 and at 47 are not the same bet as the line.
    const whole = Object.assign({}, F.ODDS, { details: 'SF -3', spread: 3, overUnder: 47 }); let d = await detail(whole);
    eq([d.book.line, d.book.total], [3, 47]); const sp = d.lines.spread.rows; const to = d.lines.total.rows;
    eq(sp.map((r) => [r.strike, r.kind, r.fair, r.noFair, r.gap]), [[2.5, 'strict', null, null, null], [3, 'strict', null, 'push', null], [4, 'inclusive', null, null, null]], 'the row at 3 used to carry the sportsbook price for -3 and could be flagged as a gap: on a 3-point win the book refunds and the contract loses');
    eq(to.map((r) => [r.strike, r.kind, r.fair, r.noFair]), [[46.5, 'strict', null, null], [47, 'strict', null, 'push'], [48, null, null, null]]);
    // control: a half-point line is the same bet as the half-point contract, whichever way the contract is worded
    d = await detail(Object.assign({}, F.ODDS, { details: 'SF -2.5', spread: 2.5, overUnder: 46.5 }));
    eq(d.lines.spread.rows.find((r) => r.strike === 2.5).noFair, null); assert.ok(d.lines.spread.rows.find((r) => r.strike === 2.5).fair > 0.3, 'the comparison is still made where it is a comparison'); assert.ok(d.lines.total.rows.find((r) => r.strike === 46.5).fair > 0.3);
    // the page: labels from the kind, "not the same bet" on the push row, and a mark where the list did not say
    const D0 = await detail(whole); D0.lines.spread.rows.push({ strike: 5, kind: null, bid: 0.25, ask: 0.27, vol: 1, fair: null, noFair: null, gap: null });
    const api = (u, pg) => (u.pathname === '/api/sports' && u.searchParams.has('event') ? Object.assign({}, D0, { asOf: new Date(pg.now).toISOString() }) : u.pathname === '/api/sports' ? { asOf: new Date(pg.now).toISOString(), games: [], extra: [], watch: [] } : { asOf: new Date(pg.now).toISOString(), matches: [], alerts: [], off: true });
    const P = page({ hash: '#m=' + F.EV, api, now: at * 1000 }); await P.drain(); await P.drain(); const t = P.els.gdLines.textContent.replace(/ +/g, ' ');
    assert.ok(/49ers by more than 2\.5/.test(t) && /49ers by more than 3 /.test(t) && /49ers by 4 or more/.test(t) && /49ers, strike 5\*/.test(t), t);
    assert.ok(/Over 46\.5/.test(t) && /Over 47 /.test(t) && /Total, strike 48\*/.test(t), t); eq((t.match(/not the same bet/g) || []).length, 2, 'one for the spread row at 3 and one for the total row at 47');
    assert.ok(/Not the same bet: on a whole-number line a sportsbook refunds both sides when the result lands exactly on it, and a yes or no contract pays one of them\./.test(t)); assert.ok(/\* Kalshi's list did not say whether landing exactly on this strike counts as Yes\./.test(t));
    assert.ok(/A yes or no contract has no push\. Whether overtime counts, and what a contract pays if the game is level, postponed or not completed, are in its own rules on Kalshi/.test(t)); assert.ok(!/Off the sportsbook line/.test(t), 'and nothing is flagged as a gap');
  });
  // ================================================================== a game that is off its normal course
  await check('A postponed, cancelled, suspended or delayed game: not "over, the market is settling", not in play with a running clock, on the board, the market page, the desk and the logger\'s list; and the logger opens no paper trade on it', async () => {
    const F = require('./fixtures/sfkc.js');
    await withLibs({}, async (lib) => { const c = lib('sports')._desk.coarse;
      eq([c('pre', 'scheduled'), c('in', 'live'), c('in', 'halftime'), c('post', 'final'), c('post', 'ended')], [{ state: 'upcoming', halt: null }, { state: 'live', halt: null }, { state: 'live', halt: null }, { state: 'closing', halt: null }, { state: 'closing', halt: null }], 'control: an ordinary game is read as before');
      eq([c('post', 'postponed'), c('pre', 'postponed'), c('post', 'canceled'), c('in', 'suspended'), c('post', 'suspended'), c('pre', 'delayed'), c('in', 'delayed'), c('post', 'forfeit')],
        [{ state: 'upcoming', halt: 'postponed' }, { state: 'upcoming', halt: 'postponed' }, { state: 'upcoming', halt: 'canceled' }, { state: 'live', halt: 'suspended' }, { state: 'live', halt: 'suspended' }, { state: 'upcoming', halt: 'delayed' }, { state: 'live', halt: 'delayed' }, { state: 'closing', halt: 'forfeit' }]); });
    const at = { pre: F.KICK - 7200, live: F.KICK + 57 * 60 };
    const all = async (phase, o) => { const real = global.fetch; global.fetch = F.fetchStub(); try { return await withLibs(Object.assign({ now: () => at[phase] * 1000 }, F.net(Object.assign({ phase }, o))), async (lib) => { const S = lib('sports');
      const board = await S.board('nfl'); const detail = await S.detail('nfl', F.EV).catch((e) => ({ error: e.message })); const desk = await lib('desk').game('nfl', F.ID); const watch = await S.watch(); return { row: board.games[0], extra: board.extra, detail, desk, w: watch.games.find((g) => g.event === F.EV) }; }); } finally { global.fetch = real; } };
    // control: an ordinary game before kick-off and in play
    let A = await all('pre', {}); eq([A.row.state, A.row.halt, !!A.row.book, A.detail.halt, A.desk.halt, A.w.h], ['upcoming', null, true, null, null, undefined]);
    A = await all('live', {}); eq([A.row.state, A.row.halt, A.detail.halt, A.detail.model.live !== null, A.desk.model.b !== null, A.w.h, A.w.state], ['live', null, null, true, true, undefined, 'live']);
    // postponed: the scoreboard files it under "post", not completed
    A = await all('pre', { status: 'STATUS_POSTPONED', espnState: 'post' });
    eq([A.row.state, A.row.halt, A.row.status, A.row.book, A.row.gap, A.row.a.score], ['upcoming', 'postponed', 'postponed', null, null, null], 'it was "closing": a finished game whose market is settling');
    assert.ok(/^This game is postponed\. Nothing here compares its price with anything/.test(A.detail.read.title) && !/Game over/.test(A.detail.read.title), A.detail.read.title); eq([A.detail.state, A.detail.halt, A.detail.model.live], ['upcoming', 'postponed', null]);
    eq([A.desk.state, A.desk.halt, A.desk.status, A.desk.replay, A.desk.model.why], ['upcoming', 'postponed', 'postponed', false, 'not-live'], 'the desk does not call it final or offer it as a replay'); eq([A.w.state, A.w.h], ['upcoming', 'postponed']);
    A = await all('pre', { status: 'STATUS_CANCELED', espnState: 'post' }); eq([A.row.state, A.row.halt, A.w.h, A.desk.state], ['upcoming', 'canceled', 'canceled', 'upcoming']); assert.ok(/This game is cancelled\./.test(A.detail.read.title));
    // suspended part-way: the score is where it stopped, and nothing is estimated from a clock that is not running
    A = await all('live', { status: 'STATUS_SUSPENDED' });
    eq([A.row.state, A.row.halt, A.row.a.score, A.row.b.score, A.detail.model.live, A.desk.state, A.desk.model.b, A.desk.model.why, A.w.h, A.w.sa, A.w.sb], ['live', 'suspended', 6, 10, null, 'live', null, 'halted', 'suspended', 6, 10], 'it had a live estimate and was open to every in-play rule');
    assert.ok(/This game is suspended\./.test(A.detail.read.title));
    A = await all('live', { status: 'STATUS_SUSPENDED', espnState: 'post' }); eq([A.row.state, A.row.halt, A.detail.read.title.slice(0, 23)], ['live', 'suspended', 'This game is suspended.'], 'filed under "post" overnight: still not over');
    // delayed before kick-off: still to be played as listed, so its line is still a line
    A = await all('pre', { status: 'STATUS_DELAYED' }); eq([A.row.state, A.row.halt, !!A.row.book, A.w.h], ['upcoming', 'delayed', true, 'delayed']);
    // a postponed game Kalshi does not list is on the board's extra list as postponed, not as final
    A = await all('pre', { status: 'STATUS_POSTPONED', espnState: 'post', market: false }); eq([A.extra[0].state, A.extra[0].halt, A.desk.state, A.desk.halt], ['upcoming', 'postponed', 'upcoming', 'postponed']);
    // ---- the logger's rules: the same made-up games that open a paper trade open none when the game is stopped
    const B = await import(path.join(root, 'worker/src/brain.js')); const now = 1000000;
    const g = { lg: 'nfl', event: 'E', state: 'live', a: 'NYG', b: 'DAL', an: 'Giants', bn: 'Cowboys', ab: 0.63, aa: 0.64, bb: 0.36, ba: 0.37, sa: 14, sb: 3, period: 2, clock: 400 };
    const prev = { t: now - 60, a_bid: 0.57, a_ask: 0.58, b_bid: 0.42, b_ask: 0.43, a_score: 14, b_score: 3, period: 2, clock: 460 };
    eq(B.gameSignals(g, prev, 0.455, now).filter((x) => x.setup === 'nfl_dog_lead').length, 1, 'control'); eq(B.gameSignals(Object.assign({ h: 'suspended' }, g), prev, 0.455, now).length, 0, 'suspended: nothing');
    const nba = { lg: 'nba', event: 'N', state: 'live', a: 'SAS', b: 'MEM', an: 'Spurs', bn: 'Grizzlies', ab: 0.29, aa: 0.30, bb: 0.70, ba: 0.71, sa: 30, sb: 38, period: 2, clock: 600 };
    eq(B.gameSignals(nba, null, 0.70, now).filter((x) => x.setup === 'nba_recovery').length, 1, 'control'); eq(B.gameSignals(Object.assign({ h: 'delayed' }, nba), null, 0.70, now).length, 0);
    const flow = { lg: 'nfl', event: 'E', state: 'upcoming', an: 'A', bn: 'B', at: 'DEN', bt: 'KC', aa: 0.59, ba: 0.43, ab: 0.57, bb: 0.41, f10: [90000, 10000] };
    assert.ok(B.flowSignals(flow, now).length > 0, 'control: a one-sided ten minutes opens the money test'); eq(B.flowSignals(Object.assign({ h: 'postponed' }, flow), now).length, 0, 'postponed: nothing, though its market is still trading');
  });
  await check('The logger, a key player ruled out: a paper trade is opened on the other side of an ordinary game, and none on a game that is postponed. Either way the run finishes without an error', async () => {
    if (!sqlite) return;
    for (const h of [undefined, 'postponed']) {
      const S = await logger('f6inj' + (h || 'plain'), { env: { EVERY: '1' } });
      try {
        const EV = 'KXNFLGAME-26DEC28DENKC'; const start = S.now() + 3600;
        const row = { lg: 'nfl', event: EV, start, state: 'upcoming', a: 'DEN', b: 'KC', an: 'Denver', bn: 'Kansas City', at: EV + '-DEN', bt: EV + '-KC', ab: 0.4, aa: 0.42, bb: 0.58, ba: 0.6, az: 500, bz: 500, aq: 500, bq: 500, ss: 'espn', sa: null, sb: null, period: 0, clock: null, book: 0.41, h };
        const feed = (tag) => { S.app['/api/sports'] = { t: S.now(), games: [row], inj: [{ t: S.now() - 60, id: 'nfl|DEN|testqb', lg: 'nfl', team: 'DEN', teamName: 'Denver', event: EV, start, name: 'Test QB', tag, lo: 3, hi: 6, why: 'starting quarterback', mid: 0.41, vs: 'Kansas City' }], teams: ['nfl|DEN'], covered: ['nfl|DEN'], feeds: { nfl: true } }; };
        feed('Questionable'); let n = await S.run(); assert.ok(!n.brainError, String(n.brainError)); feed('Questionable'); n = await S.run(); assert.ok(!n.brainError, String(n.brainError));
        feed('Out'); n = await S.run(); assert.ok(!n.brainError, 'the run that reads the news failed: ' + n.brainError);
        const opened = S.all("SELECT setup, side, ticker FROM signals WHERE setup = 'injury_news'").map((r) => [r.setup, r.side, r.ticker]);
        if (h) eq(opened, [], 'a quarterback ruled out of a postponed game opened a trade on a game that is not being played');
        else eq(opened, [['injury_news', 'b', EV + '-KC']], 'control: the other side, at its ask');
        eq(S.all("SELECT name, now FROM injlog").map((r) => [r.name, r.now]).pop(), ['Test QB', 'Out'], 'the change itself is logged either way');
      } finally { S.done(); }
    }
  });
  await check('A stopped game on the page: the card says Postponed or Suspended in place of a clock, carries no live mark, and "since you looked" says it was stopped rather than that it finished', async () => {
    const now = 1798410000; const EV = 'KXNFLGAME-26DEC28DENKC';
    const row = (o) => Object.assign({ kind: 'game', league: 'nfl', label: 'NFL', event: EV, key: 'nfl:401', espnId: '401', state: 'live', halt: null, status: 'live', text: 'Q2 · 5:28', period: 2, clock: 328, start: now - 3600, a: { id: '7', code: 'DEN', name: 'Broncos', ticker: EV + '-DEN', bid: 0.4, ask: 0.42, score: 10 }, b: { id: '12', code: 'KC', name: 'Chiefs', ticker: EV + '-KC', bid: 0.58, ask: 0.6, score: 7 }, midA: 0.41, volume: 1000, sit: { text: '2nd & 5 at KC 30', poss: '7', spot: 'KC 30', down: 2, dist: 5, red: false, to: { a: 3, b: 3 } } }, o);
    let cur = row({}); const api = (u, pg) => (u.pathname === '/api/sports' ? { asOf: new Date(pg.now).toISOString(), games: u.searchParams.get('league') === 'nfl' ? [cur] : [], extra: [], watch: [] } : { asOf: new Date(pg.now).toISOString(), matches: [], alerts: [], off: true });
    const P = page({ api, now: now * 1000 }); await P.drain(); await P.drain();
    const card = () => P.els.live.all.find((e) => String(e.className).split(' ').indexOf('row') >= 0); const st = () => card().all.find((e) => /\bst\b/.test(String(e.className)));
    assert.ok(/Q2 · 5:28/.test(st().textContent) && /\blive\b/.test(String(st().className)), 'control: in play, with the live mark: ' + st().className); assert.ok(/2nd & 5 at KC 30/.test(card().textContent));
    // the same game, suspended: looked at, then away for two minutes and back
    cur = row({ halt: 'suspended', status: 'suspended', text: 'Suspended' }); P.now += 120000; P.wake(); await P.drain(); await P.drain();
    assert.ok(/^Suspended$/.test(st().textContent.trim()) && !/\blive\b/.test(String(st().className)), st().textContent + ' / ' + st().className); assert.ok(!/2nd & 5 at KC 30/.test(card().textContent), 'no down and distance on a game that is not being played');
    assert.ok(/Now suspended\./.test(card().textContent) && !/Finished|Now in play/.test(card().textContent), card().textContent);
    // postponed before it started
    cur = row({ state: 'upcoming', halt: 'postponed', status: 'postponed', text: 'Postponed', a: Object.assign({}, cur.a, { score: null }), b: Object.assign({}, cur.b, { score: null }), sit: null }); P.now += 120000; P.wake(); await P.drain(); await P.drain();
    const up = P.els.upcoming.all.find((e) => String(e.className).split(' ').indexOf('row') >= 0); assert.ok(up && /Postponed/.test(up.textContent) && !/Dec \d+ \d/.test(up.all.find((e) => /\bst\b/.test(String(e.className))).textContent), up && up.textContent);
    // the rule on its own: stopped, started again, and an ordinary finish are three different changes
    const snap = (o, t) => G.snapshot(Object.assign({ state: 'live', a: { id: '7', score: 10 }, b: { id: '12', score: 7 } }, o), t);
    const since = (was, nowS) => { let s = G.seenOpen({}, 100); G.seenMark(s, 'k', was, 100, true); s = G.seenOpen(s, 150); G.seenMark(s, 'k', was, 150, true); s = G.seenOpen(s, 1000); return G.since(s, 'k', nowS, 1000).changes.map((c) => c.kind + ':' + (c.now === undefined ? '' : c.now)); };
    eq(since(snap({}, 100), snap({ halt: 'suspended' }, 1000)), ['halt:suspended']); eq(since(snap({ halt: 'suspended' }, 100), snap({}, 1000)), ['halt:null']);
    eq(since(snap({}, 100), snap({ state: 'upcoming', halt: 'postponed', a: { id: '7', score: null }, b: { id: '12', score: null } }, 1000)), ['halt:postponed'], 'in play to postponed is not "the state changed to not started"');
    eq(since(snap({}, 100), snap({ state: 'closing' }, 1000)), ['state:final'], 'control: an ordinary finish');
  });
  // ================================================================== two tabs, one device record
  await check('Since you looked, two tabs: a tab that has not looked at a game for a while does not write its old picture of it back over what the other tab looked at since (the next visit listed changes that had already been seen)', async () => {
    const t0 = 1798410000;
    // the rule: per game the more recent look wins, in either direction, and this tab's own baseline is left alone
    const snap = (a, b, t) => G.snapshot({ state: 'live', a: { id: '25', score: a }, b: { id: '12', score: b } }, t);
    let mine = G.seenOpen({}, t0); G.seenMark(mine, 'x', snap(6, 10, t0), t0, true); G.seenMark(mine, 'y', snap(1, 1, t0 + 700), t0 + 700, true); mine.base = { x: snap(0, 0, t0 - 5000) };
    const stored = { v: 1, last: t0 + 600, seen: { x: snap(9, 20, t0 + 600), y: snap(0, 0, t0 + 100), z: snap(3, 3, t0 + 650), old: snap(1, 0, t0 - 4 * 86400), ahead: snap(1, 0, t0 + 99999) }, base: { x: snap(9, 20, t0 + 600) } };
    G.seenMerge(mine, stored, t0 + 700);
    eq([mine.seen.x.a, mine.seen.x.b, mine.seen.x.t, mine.seen.y.a, mine.seen.z.a, mine.seen.old, mine.seen.ahead, mine.last, mine.base.x.a], [9, 20, t0 + 600, 1, 3, undefined, undefined, t0 + 700, 0], 'x from the store (newer), y from this tab (newer), z added, nothing expired or dated in the future, and the baseline untouched');
    eq(G.seenMerge(mine, null, t0 + 700), mine); eq(G.seenMerge(mine, [1, 2], t0 + 700), mine); eq(G.seenMerge(mine, { seen: 'no' }, t0 + 700), mine, 'a stored record that cannot be read changes nothing');
    // two tabs on one device. Tab A is filtered to a list that does not show the NFL game; tab B shows it.
    const EVX = 'KXNFLGAME-26DEC27SFKC'; const EVY = 'KXNFLGAME-26DEC27DENLAC';
    const g = (ev, key, a, b, an, bn) => ({ kind: 'game', league: 'nfl', label: 'NFL', event: ev, key, espnId: key.split(':')[1], state: 'live', text: 'Q2', period: 2, clock: 300, start: t0 - 3600, a: { id: an, code: an, name: an, ticker: ev + '-' + an, bid: 0.4, ask: 0.42, score: a }, b: { id: bn, code: bn, name: bn, ticker: ev + '-' + bn, bid: 0.58, ask: 0.6, score: b }, midA: 0.41, volume: 1 });
    let X = g(EVX, 'nfl:1', 6, 10, 'SF', 'KC'); const Y = g(EVY, 'nfl:2', 3, 3, 'DEN', 'LAC');
    const api = (which) => (u, pg) => (u.pathname === '/api/sports' ? { asOf: new Date(pg.now).toISOString(), games: u.searchParams.get('league') === 'nfl' ? (which === 'A' ? [Y] : [X]) : [], extra: [], watch: [] } : { asOf: new Date(pg.now).toISOString(), matches: [], alerts: [], off: true });
    const tick = async (P) => { for (const t of [...P.intervals.values()]) if (t.ms === 15000) t.f(); await P.drain(); await P.drain(); };
    const mem = {}; // one device
    const B = page({ api: api('B'), mem, now: t0 * 1000 }); await B.drain(); await B.drain(); eq([B.read('seen-v1').seen['nfl:1'].a, B.read('seen-v1').seen['nfl:1'].b], [6, 10], 'tab B looked at the game at 6 and 10');
    const A = page({ api: api('A'), mem, now: (t0 + 5) * 1000 }); await A.drain(); await A.drain(); assert.ok(A.read('seen-v1').seen['nfl:2'], 'tab A looked at the other game');
    X = g(EVX, 'nfl:1', 9, 20, 'SF', 'KC'); B.now = (t0 + 600) * 1000; await tick(B); eq([B.read('seen-v1').seen['nfl:1'].a, B.read('seen-v1').seen['nfl:1'].b], [9, 20], 'ten minutes on, tab B has looked at it at 9 and 20');
    A.now = (t0 + 700) * 1000; await tick(A); // tab A refreshes its own list and writes its record
    const after = A.read('seen-v1'); eq([after.seen['nfl:1'].a, after.seen['nfl:1'].b, after.seen['nfl:1'].t], [9, 20, t0 + 600], 'tab A wrote its copy from the start (6 and 10) back over it');
    assert.ok(after.seen['nfl:2'].t >= t0 + 700, 'control: its own look at the other game is recorded');
    // three hours later, back in tab B: nothing is listed for the game that was already seen at 9 and 20
    B.now = (t0 + 3 * 3600) * 1000; B.wake(); await B.drain(); await B.drain(); assert.ok(!/SF \+3|KC \+10/.test(B.els.dSince.textContent + B.els.live.textContent), 'changes already seen were announced again: ' + B.els.dSince.textContent);
  });
  await check('Saved games, two tabs: saving a game in a tab that has been open a while keeps the games saved in another tab since (it wrote its own old list back and they were gone); a save the device does not keep is undone and said', async () => {
    const t0 = 1798410000; const ev = (n) => 'KXNFLGAME-26DEC27G' + n;
    const g = (n) => ({ kind: 'game', league: 'nfl', label: 'NFL', event: ev(n), key: 'nfl:' + n, espnId: String(n), state: 'live', text: 'Q2', period: 2, clock: 300, start: t0 - 3600 + n, a: { id: 'A' + n, code: 'A' + n, name: 'Away' + n, ticker: ev(n) + '-A', bid: 0.4, ask: 0.42, score: 3 }, b: { id: 'H' + n, code: 'H' + n, name: 'Home' + n, ticker: ev(n) + '-H', bid: 0.58, ask: 0.6, score: 7 }, midA: 0.41, volume: 1 });
    const api = (u, pg) => (u.pathname === '/api/sports' ? { asOf: new Date(pg.now).toISOString(), games: u.searchParams.get('league') === 'nfl' ? [g(1), g(2), g(3)] : [], extra: [], watch: [] } : { asOf: new Date(pg.now).toISOString(), matches: [], alerts: [], off: true });
    const mem = {}; const A = page({ api, mem, now: t0 * 1000 }); await A.drain(); await A.drain(); const B = page({ api, mem, now: (t0 + 5) * 1000 }); await B.drain(); await B.drain();
    const save = (P, n) => { const row = P.els.live.all.filter((e) => String(e.className).split(' ').indexOf('cw') >= 0).find((e) => new RegExp('Away' + n + '\\b').test(e.textContent)); const b = row.all.find((e) => e.tagName === 'BUTTON' && /save|watch/i.test(e.attrs['aria-label'] || '')); b.click(); };
    save(B, 1); save(B, 2); await B.drain(); eq(Object.keys(B.read('watch')).sort(), [ev(1), ev(2)], 'tab B saved two games');
    save(A, 3); await A.drain(); eq(Object.keys(A.read('watch')).sort(), [ev(1), ev(2), ev(3)], 'tab A, which knew of none of them, saved a third: the first two were wiped');
    // removing in the stale tab removes that one game only
    save(B, 3); await B.drain(); eq(Object.keys(B.read('watch')).sort(), [ev(1), ev(2)], 'tab B (which had not heard of the third) took it off again, and only it');
    // the order of the live list follows what is saved in ANY tab: tab A, on its next refresh, puts the two saved games first
    for (const t of [...A.intervals.values()]) if (t.ms === 15000) t.f(); await A.drain(); await A.drain();
    const order = A.els.live.all.filter((e) => String(e.className).split(' ').indexOf('row') >= 0).map((e) => (/Away(\d)/.exec(e.textContent) || [])[1]); eq(order.slice(0, 2).sort(), ['1', '2']);
    // a device that does not keep the change: nothing is shown as saved
    const C = page({ api, mem: {}, now: t0 * 1000 }); await C.drain(); await C.drain(); C.failStore['ce-watch'] = true; save(C, 1); await C.drain();
    eq(C.mem['ce-watch'], undefined, 'nothing was stored'); assert.ok(/Not saved/.test(C.els.srLive.textContent), C.els.srLive.textContent);
    const btn = C.els.live.all.filter((e) => String(e.className).split(' ').indexOf('cw') >= 0).find((e) => /Away1\b/.test(e.textContent)).all.find((e) => e.tagName === 'BUTTON' && /save|watch/i.test(e.attrs['aria-label'] || '')); eq(btn.attrs['aria-pressed'], 'false', 'it showed as saved until the next reload');
  });

  for (const r of results) console.log(r);
  const bad = results.filter((r) => r.startsWith('FAIL')).length;
  console.log('\n' + (results.length - bad) + ' of ' + results.length + ' checks passed (review of 567c0dc).');
})();
