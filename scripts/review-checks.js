// Regressions for the December 2026 review of main at d806216. Offline: every network call is faked.
// Each check names the finding it pins down. Run with `npm test` (after scripts/checks.js).
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..'); const results = [];
const check = async (name, fn) => { try { await fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /review-checks/.test(l))); } };
const Core = require(path.join(root, 'assets', 'core.js'));
let sqlite = null; try { sqlite = require('node:sqlite'); } catch (e) { sqlite = null; }

// A logger with a real SQLite database behind it and every outside call answered by `net`.
async function logger(tag, opts) {
  const o = opts || {}; const db = new sqlite.DatabaseSync(':memory:'); const hooks = {};
  const st = (sql, args) => ({ bind: (...a) => st(sql, a), sql, first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => db.prepare(sql).run(...args), go: () => db.prepare(sql).run(...args) });
  const env = Object.assign({ APP_URL: 'https://app.test', DB: { prepare: (sql) => st(sql, []), batch: async (list) => { if (hooks.failBatch && hooks.failBatch(list)) throw new Error('D1 batch failed'); db.exec('BEGIN'); try { const out = list.map((x) => x.go()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } } }, o.env || {});
  const mod = await import(path.join(root, 'worker/src/index.js') + '?' + tag); const worker = mod.default;
  const S = { db, env, mod, worker, hooks, clock: o.start || 1798000200000, app: {}, kalshi: {}, kalshiDown: false, pushStatus: 201, pushes: [], calls: [] };
  const realFetch = global.fetch; const realNow = Date.now;
  global.fetch = async (u) => { u = String(u); S.calls.push(u);
    if (u.indexOf('app.test') >= 0) { const k = Object.keys(S.app).find((x) => u.indexOf(x) >= 0); return { ok: true, status: 200, json: async () => (k ? S.app[k] : {}) }; }
    if (u.indexOf('kalshi.com') >= 0 && u.indexOf('/markets?') >= 0) { if (hooks.onKalshi) await hooks.onKalshi(u); if (hooks.lag) S.clock += hooks.lag; if (S.kalshiDown) return { ok: false, status: 503, json: async () => ({}) };
      const t = /tickers=([^&]+)/.exec(u); const want = t ? decodeURIComponent(t[1]).split(',') : []; return { ok: true, status: 200, json: async () => ({ markets: want.filter((k) => S.kalshi[k]).map((k) => Object.assign({ ticker: k, status: 'active', result: '' }, S.kalshi[k])) }) }; }
    if (u.indexOf('kalshi.com') >= 0) { const tk = decodeURIComponent(u.split('/markets/')[1] || ''); return { ok: true, status: 200, json: async () => ({ market: Object.assign({ result: '' }, S.kalshi[tk] || {}) }) }; }
    if (u.indexOf('gamma-api') >= 0) return { ok: true, status: 200, json: async () => (u.indexOf('closed=true') >= 0 ? S.gammaClosed : S.gamma) || [] };
    S.pushes.push(u); const stt = typeof S.pushStatus === 'function' ? S.pushStatus(u) : S.pushStatus; if (stt === -1) throw new Error('network'); return { ok: stt < 300, status: stt, json: async () => ({}) }; };
  Date.now = () => S.clock;
  S.now = () => Math.floor(S.clock / 1000);
  S.run = async (mins) => { let p; await worker.scheduled({}, env, { waitUntil: (x) => { p = x; } }); const note = await p; S.clock += (mins === undefined ? 1 : mins) * 60000; return note; };
  S.post = async (p, body) => { const r = await worker.fetch(new Request('https://logger.test' + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), env); return { status: r.status, body: await r.json() }; };
  S.get = async (p) => (await worker.fetch(new Request('https://logger.test' + p), env)).json();
  S.done = () => { global.fetch = realFetch; Date.now = realNow; };
  S.q = (bid, ask, size) => ({ yes_bid_dollars: bid === null ? '0.0000' : bid.toFixed(4), yes_ask_dollars: ask === null ? '1.0000' : ask.toFixed(4), yes_bid_size_fp: size === undefined ? '500.00' : String(size) });
  return S;
}

(async () => {
  const B = await import(path.join(root, 'worker/src/brain.js'));

  // ------------------------------------------------------------------ 1. quotes, identity and alerts
  await check('1a identity: a paper trade is priced on its own market after the two sides swap places (Denver at 18¢ never picks up Kansas City\'s 81¢)', async () => {
    if (!sqlite) return; const S = await logger('flip', { env: { EVERY: '1' } });
    try {
      const row = (order) => { const kc = { code: 'KC', name: 'Chiefs', tk: 'KXNFLGAME-26DEC27KCDEN-KC', bid: 0.81, ask: 0.82, score: 20 }; const den = { code: 'DEN', name: 'Broncos', tk: 'KXNFLGAME-26DEC27KCDEN-DEN', bid: 0.18, ask: 0.19, score: 10 };
        const A = order === 'kc-first' ? kc : den; const Bq = order === 'kc-first' ? den : kc;
        return { lg: 'nfl', event: 'KXNFLGAME-26DEC27KCDEN', start: S.now() - 3600, state: 'live', a: A.code, b: Bq.code, an: A.name, bn: Bq.name, at: A.tk, bt: Bq.tk, ab: A.bid, aa: A.ask, bb: Bq.bid, ba: Bq.ask, sa: A.score, sb: Bq.score, period: 3, clock: 300, book: null }; };
      S.app['/api/sports'] = { t: S.now(), games: [row('den-first')], inj: [], teams: [], feeds: {} }; await S.run();
      // a hold-to-80¢ trade on Denver, opened while Denver was listed first (side a)
      S.db.prepare("INSERT INTO signals (id, t, setup, lg, event, side, name, ticker, title, entry, target, deadline, status) VALUES ('x1', ?, 'nfl_dog_lead', 'nfl', 'KXNFLGAME-26DEC27KCDEN', 'a', 'Broncos', 'KXNFLGAME-26DEC27KCDEN-DEN', 'Broncos v Chiefs', 0.64, 0.8, NULL, 'open')").run(S.now() - 1200);
      S.app['/api/sports'] = { t: S.now(), games: [row('kc-first')], inj: [], teams: [], feeds: {} }; await S.run(); // the score source dropped out: the order flips
      const sg = S.db.prepare("SELECT * FROM signals WHERE id = 'x1'").get();
      assert.strictEqual(sg.status, 'open', 'Kansas City\'s 81¢ bid must not fill Denver\'s 80¢ target'); assert.strictEqual(sg.last, 0.18, 'it is marked at Denver\'s own bid');
      // history rows are turned to match the game as it is now
      const snap = S.db.prepare('SELECT * FROM gsnaps ORDER BY t').all(); assert.strictEqual(snap[0].a_ticker, 'KXNFLGAME-26DEC27KCDEN-DEN'); assert.strictEqual(snap[1].a_ticker, 'KXNFLGAME-26DEC27KCDEN-KC');
      const turned = S.mod.alignRow(snap[0], row('kc-first')); assert.strictEqual(turned.a_bid, 0.81); assert.strictEqual(turned.b_bid, 0.18); assert.strictEqual(turned.a_score, 20, 'scores turn with the prices');
      assert.strictEqual(S.mod.alignRow(snap[0], { at: 'OTHER-A', bt: 'OTHER-B' }), null, 'a row for some other market is not this game\'s history');
      assert.strictEqual(S.mod.alignRow({ a_bid: 0.5 }, row('kc-first')).a_bid, 0.5, 'rows from before tickers were stored are left as they are');
    } finally { S.done(); }
  });

  await check('1a identity: in the page, a saved position or alert follows its market ticker, and a rematch on another date is not the same market', () => {
    const js = fs.readFileSync(path.join(root, 'assets', 'app.js'), 'utf8'); const grab = (re) => { const m = re.exec(js); assert.ok(m, 'not found: ' + re); return m[0]; };
    const has = (x) => x !== null && x !== undefined; const Q = { by: {}, pm: {}, seen: {}, dt: {} };
    const env = new Function('has', 'Core', 'Q', [grab(/var sideNow = function \(x, m\) \{[\s\S]*?: null; \};/), grab(/var venueOf = function \(x\) \{.*?\};/), grab(/function sellQuote\(x\) \{[\s\S]*?\n  \}/)].join('\n') + ' return { sideNow: sideNow, sellQuote: sellQuote };')(has, Core, Q);
    const DEN = 'KXNFLGAME-26DEC27KCDEN-DEN'; const KC = 'KXNFLGAME-26DEC27KCDEN-KC'; const ev = 'KXNFLGAME-26DEC27KCDEN';
    const pos = { event: ev, ticker: DEN, side: 'a', qty: 100, venue: 'kalshi' }; // saved while Denver was side a
    Q.by[ev] = { event: ev, a: { ticker: KC, bid: 0.81, ask: 0.82, bidSize: 900 }, b: { ticker: DEN, bid: 0.18, ask: 0.19, bidSize: 400 } }; Q.seen[ev] = Date.now();
    assert.strictEqual(env.sideNow(pos, Q.by[ev]), 'b'); assert.strictEqual(env.sellQuote(pos).bid, 0.18, 'Denver\'s holding reads Denver\'s bid');
    // the same position on Polymarket: Polymarket's bid for that team, never Kalshi's
    Q.pm[ev] = { bid: [0.8, 0.17], a: KC, b: DEN, t: Date.now() }; assert.strictEqual(env.sellQuote(Object.assign({}, pos, { venue: 'polymarket' })).bid, 0.17);
    // a rematch a week later is a different event and different markets
    const re = { event: 'KXNFLGAME-27JAN03KCDEN', a: { ticker: 'KXNFLGAME-27JAN03KCDEN-KC', bid: 0.6, ask: 0.61 }, b: { ticker: 'KXNFLGAME-27JAN03KCDEN-DEN', bid: 0.39, ask: 0.4 } };
    assert.strictEqual(env.sideNow(pos, re), null, 'same teams, another date: not this position\'s market');
    Q.by[ev] = re; const sq = env.sellQuote(pos); assert.strictEqual(sq.bid, null); assert.strictEqual(sq.other, true);
    assert.strictEqual(env.sideNow({ side: 'b' }, { a: {}, b: {} }), 'b', 'a record from before tickers existed keeps its saved side');
    // an empty or crossed bid is not a sell price
    Q.by[ev] = { event: ev, a: { ticker: KC, bid: 0.81, ask: 0.82 }, b: { ticker: DEN, bid: 0.18, ask: 0.19, bidSize: 0 } }; assert.strictEqual(env.sellQuote(pos).bid, null, 'a bid with no size behind it');
    Q.by[ev] = { event: ev, a: { ticker: KC, bid: 0.81, ask: 0.82 }, b: { ticker: DEN, bid: 0.3, ask: 0.19, bidSize: 50 } }; assert.strictEqual(env.sellQuote(pos).why, 'crossed');
  });

  await check('1a identity: a UFC rematch, or last year\'s fight, is not matched on names alone', () => {
    const U = require(path.join(root, 'lib', 'ufc.js')); const day = 86400; const t0 = 1798000000;
    assert.strictEqual(U.sameDay(t0, t0 + 2 * day), true); assert.strictEqual(U.sameDay(t0, t0 + 90 * day), false, 'three months apart is another fight'); assert.strictEqual(U.sameDay(t0, null), true, 'an unknown date does not block a match');
    const g = () => ({ state: 'upcoming', start: t0, a: { name: 'Alex Pereira' }, b: { name: 'Magomed Ankalaev' } });
    const bout = (date) => ({ date, f: [{ name: 'Alex Pereira', record: '12-3-0' }, { name: 'Magomed Ankalaev', record: '20-1-1' }], state: 'in', round: 2, rounds: 5 });
    let x = g(); assert.strictEqual(U.withEspn(x, [bout(t0 + 3600)]), true); assert.strictEqual(x.state, 'live');
    x = g(); assert.strictEqual(U.withEspn(x, [bout(t0 - 200 * day)]), false, 'the first fight between them does not mark the rematch live'); assert.strictEqual(x.state, 'upcoming');
  });

  await check('1b quotes: an ask with no bid is no sale, an empty or crossed bid is no price, and the exchange\'s own zero and draw payouts stand', () => {
    const sig = { t: 0, setup: 'nfl_flow', entry: 0.64, deadline: 900 };
    const noBid = B.manage(sig, { bid: null, ask: 0.7, at: 900 }, 900); assert.strictEqual(noBid.status, undefined, 'still waiting inside the exit window'); assert.strictEqual(noBid.exit, undefined); assert.strictEqual(noBid.lo, undefined, 'and no 0¢ low is written');
    const gaveUp = B.manage(sig, { bid: null, ask: 0.7, at: 1000 }, 1000); assert.strictEqual(gaveUp.status, 'missed'); assert.strictEqual(gaveUp.exit, null); assert.strictEqual(gaveUp.net, null, 'never a zero-cent sale'); assert.ok(/exit:no_bid/.test(gaveUp.miss));
    assert.strictEqual(B.manage(sig, { bid: 0, ask: 0.7, at: 1000 }, 1000).status, 'missed', 'a bid of zero is no bid');
    assert.ok(/exit:empty/.test(B.manage(sig, { bid: 0.5, ask: 0.52, size: 0, at: 1000 }, 1000).miss), 'a bid with nothing behind it');
    assert.ok(/exit:crossed/.test(B.manage(sig, { bid: 0.6, ask: 0.5, at: 1000 }, 1000).miss));
    assert.strictEqual(B.manage(sig, { bid: 0.5, ask: 0.52, size: 40, at: 905 }, 905).exit, 0.5, 'a real bid in the window is sold into');
    // official results, including a zero payout and a draw
    const lost = B.manage(sig, { bid: null, ask: null, result: 'no' }, 5000); assert.strictEqual(lost.status, 'settled'); assert.strictEqual(lost.exit, 0); assert.strictEqual(lost.net, B.netCents(sig, 'settled', 0));
    const zero = B.manage(sig, { result: 'scalar', settle: 0 }, 5000); assert.strictEqual(zero.status, 'settled'); assert.strictEqual(zero.exit, 0, 'a scalar settlement of zero is a result, not a missing value');
    assert.strictEqual(B.manage(sig, { result: 'scalar', settle: 0.5 }, 5000).exit, 0.5);
    // the shared rule itself
    assert.deepStrictEqual(Core.sellable({ bid: 0.4, ask: 0.42, size: 10, at: 100 }, 150, 90), { ok: true, bid: 0.4, why: null });
    assert.strictEqual(Core.sellable({ bid: 0.4, ask: 0.42, at: 100 }, 200, 90).why, 'stale'); assert.strictEqual(Core.sellable({ bid: 0.4, ask: 0.42 }, 200, 90).why, 'stale', 'a quote with no time is treated as old');
    assert.strictEqual(Core.sellable(null).why, 'missing'); assert.strictEqual(Core.buyable({ bid: 0.2, ask: 0 }).ok, false); assert.strictEqual(Core.buyable({ bid: 0.5, ask: 0.4 }).why, 'crossed');
  });

  await check('1b quotes: a price alert does not fire on a failed refresh, an empty bid or a crossed quote, and fires once on a real one', async () => {
    if (!sqlite) return; const S = await logger('rules1', { env: { EVERY: '1' } }); const TK = 'KXNBAGAME-26DEC28NYKIND-NYK'; const phone = 'https://web.push.apple.com/QPhone1';
    try {
      await S.run(); await S.post('/subscribe', { endpoint: phone });
      assert.strictEqual((await S.post('/rules', { endpoint: phone, id: 'stop', ticker: TK, title: 'Knicks sell price falls to 50¢', op: 'bid<=', price: 0.5 })).status, 200);
      assert.strictEqual((await S.post('/rules', { endpoint: phone, id: 'tgt', ticker: TK, title: 'Knicks sell price reaches 80¢', op: 'bid>=', price: 0.8 })).status, 200);
      S.kalshi[TK] = S.q(0.81, 0.83); S.kalshiDown = true; let n = await S.run(); assert.strictEqual(S.pushes.length, 0, 'Kalshi did not answer: an 81¢ quote from before cannot fire the 80¢ alert'); assert.strictEqual(n.rules.checked, 0); assert.ok(n.rules.error);
      S.kalshiDown = false; S.kalshi[TK] = S.q(0.4, 0.62, 0); await S.run(); assert.strictEqual(S.pushes.length, 0, 'a 40¢ bid with zero size is not a fall to the stop');
      S.kalshi[TK] = S.q(null, 0.62); await S.run(); assert.strictEqual(S.pushes.length, 0, 'no bid at all is not a fall to the stop');
      S.kalshi[TK] = S.q(0.85, 0.6); await S.run(); assert.strictEqual(S.pushes.length, 0, 'a crossed quote reaches nothing');
      S.kalshi[TK] = S.q(0.81, 0.83); await S.run(); assert.deepStrictEqual(S.pushes, [phone], 'a real 81¢ bid fires the 80¢ alert, once');
      await S.run(); await S.run(); assert.strictEqual(S.pushes.length, 1); assert.ok(S.db.prepare("SELECT fired FROM rules WHERE id LIKE '%:tgt'").get().fired > 0); assert.strictEqual(S.db.prepare("SELECT fired FROM rules WHERE id LIKE '%:stop'").get().fired, null, 'the stop is still armed');
      assert.strictEqual(S.mod.ruleHit('bid<=', 0.5, { bid: 0.48, ask: 0.5, size: 20, at: 10 }, 10), true); assert.strictEqual(S.mod.ruleHit('ask<=', 0.3, { bid: 0.2, ask: 0.29, at: 10 }, 10), true); assert.strictEqual(S.mod.ruleHit('bid>=', 0.8, { bid: 0.81, ask: 0.83, at: 10 }, 200), false, 'an old quote');
    } finally { S.done(); }
  });

  await check('1c rules: with 401 open alerts and only the last one qualifying, it is reached, and every rule gets its turn', async () => {
    if (!sqlite) return; const S = await logger('rules401', { env: { EVERY: '1' } }); const phone = 'https://web.push.apple.com/QPhone401';
    try {
      await S.run(); await S.post('/subscribe', { endpoint: phone }); const ins = S.db.prepare('INSERT INTO rules (id, endpoint, ticker, title, op, price, url, created, fired) VALUES (?,?,?,?,?,?,?,?,NULL)');
      const tk = (i) => 'KXNBAGAME-26DEC28AAABBB-T' + String(i).padStart(3, '0');
      for (let i = 1; i <= 401; i++) { ins.run('own:' + String(i).padStart(3, '0'), phone, tk(i), 'Alert ' + i, 'bid>=', 0.8, '/#alerts', S.now()); S.kalshi[tk(i)] = S.q(i === 401 ? 0.81 : 0.6, i === 401 ? 0.83 : 0.62); }
      let runs = 0; let note = null; while (S.pushes.length === 0 && runs < 6) { note = await S.run(); runs++; }
      assert.deepStrictEqual(S.pushes, [phone], 'rule 401 fires'); assert.ok(runs <= 4, 'within four runs at 120 markets a run, took ' + runs);
      assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM rules WHERE fired IS NULL AND checked IS NULL').get().n, 0, 'no open rule is left unchecked');
      assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM rules WHERE fired > 0').get().n, 1); assert.strictEqual(note.rules.open, 401); assert.ok(note.rules.oldest <= 240, 'the longest any rule waited is reported: ' + note.rules.oldest + 's');
      // unique tickers are batched: 300 more alerts on one market cost one more quote, not 300
      for (let i = 1; i <= 300; i++) ins.run('dup:' + i, phone, tk(1), 'Dup ' + i, 'bid>=', 0.9, '/#alerts', S.now());
      S.calls.length = 0; await S.run(); const asked = S.calls.filter((u) => u.indexOf('tickers=') >= 0 && u.indexOf(encodeURIComponent(tk(1))) + u.indexOf(tk(1)) > -2).length; assert.ok(asked <= 1, 'one request carries that market: ' + asked);
      const perRun = S.calls.filter((u) => u.indexOf('kalshi.com') >= 0 && u.indexOf('tickers=') >= 0).length; assert.ok(perRun <= 3, 'at most three Kalshi requests a run for rules, got ' + perRun);
    } finally { S.done(); }
  });

  await check('1c delivery: an alert is queued with the rule that caused it, retried when the push service is briefly down, and never sent twice', async () => {
    if (!sqlite) return; const S = await logger('deliver', { env: { EVERY: '1' } }); const TK = 'KXNBAGAME-26DEC28NYKIND-NYK'; const phone = 'https://web.push.apple.com/QRetry';
    try {
      await S.run(); await S.post('/subscribe', { endpoint: phone }); await S.post('/rules', { endpoint: phone, id: 'r1', ticker: TK, title: 'Knicks sell price reaches 80¢', op: 'bid>=', price: 0.8 });
      S.kalshi[TK] = S.q(0.81, 0.83); S.pushStatus = 503; const n1 = await S.run();
      assert.strictEqual(S.pushes.length, 1, 'tried once'); assert.strictEqual(n1.push.delivered, 0); assert.strictEqual(n1.push.retry, 1);
      const job = S.db.prepare("SELECT * FROM jobs WHERE note IS NOT NULL").get(); assert.ok(job && job.done === null && job.tries === 1 && job.next > S.now() - 60, 'the alert is still queued, to be tried again');
      assert.ok(S.db.prepare("SELECT fired FROM rules").get().fired > 0, 'the rule is marked reached in the same step that queued its alert');
      S.pushStatus = 201; await S.run(); assert.strictEqual(S.pushes.length, 2, 'sent again a minute later'); assert.ok(S.db.prepare("SELECT done FROM jobs WHERE note IS NOT NULL").get().done > 0);
      await S.run(); await S.run(); await S.run(); assert.strictEqual(S.pushes.length, 2, 'and not again once delivered'); assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM jobs WHERE note IS NOT NULL").get().n, 1, 'one alert, one job');
      const mine = (await S.post('/latest', { endpoint: phone, v: 2 })).body.notes; assert.strictEqual(mine.filter((x) => x.kind === 'price').length, 1); assert.ok(mine[0].mine && /81¢ bid/.test(mine[0].body));
      // a phone that is gone is removed, and its queue is closed
      await S.post('/rules', { endpoint: phone, id: 'r2', ticker: TK, title: 'again', op: 'bid>=', price: 0.7 }); S.pushStatus = 410; await S.run();
      assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM subs').get().n, 0); assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM jobs WHERE done IS NULL').get().n, 0);
    } finally { S.done(); }
  });

  await check('1c delivery: three shared notes in one minute do not hide a phone\'s own alert, on the first wake-up or the second', async () => {
    if (!sqlite) return; const S = await logger('crowd', { env: { EVERY: '1' } }); const TK = 'KXNBAGAME-26DEC28NYKIND-NYK'; const phone = 'https://web.push.apple.com/QCrowd';
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8'); const m = /function pick\(all\) \{[\s\S]*?\n\}/.exec(sw); assert.ok(m, 'pick() not found in sw.js'); const pick = new Function(m[0] + ' return pick;')();
    try {
      await S.run(); await S.post('/subscribe', { endpoint: phone }); await S.post('/rules', { endpoint: phone, id: 'r1', ticker: TK, title: 'Knicks sell price reaches 80¢', op: 'bid>=', price: 0.8 });
      const A = (i) => ({ id: '0xw' + i + '|nfl-a-b', grouped: true, whale: 'W' + i, w: '0xw' + i, cat: 'NFL', title: 'A v B', outcome: 'A', other: 'B', added: 90000, paid: 0.5, stake: 90000, cur: 0.5, last: 100 + i, lean: 'for', net: { for: 100000, against: 0 }, maker: { is: false, why: [] } });
      S.app['/api/alerts'] = { alerts: [A(1), A(2), A(3)] }; S.kalshi[TK] = S.q(0.81, 0.83); await S.run();
      assert.strictEqual(S.pushes.length, 1, 'one push for the phone, whatever is waiting for it');
      const first = (await S.post('/latest', { endpoint: phone, v: 2 })).body.notes; assert.strictEqual(first.length, 4); assert.strictEqual(first[0].kind, 'price', 'the phone\'s own alert comes first');
      const shown = pick(first); assert.strictEqual(shown.length, 4); assert.strictEqual(shown[0].kind, 'price'); assert.strictEqual(shown.filter((x) => x.kind === 'whale').length, 3);
      // the old rule (the newest minute, three at most) dropped it: this is what used to be shown
      const old = first.slice().sort((x, y) => y.t - x.t || (x.mine ? 1 : -1)); assert.strictEqual(old.filter((x) => old[0].t - x.t < 90).slice(0, 3).some((x) => x.kind === 'price'), false, 'reproduces the fault being fixed');
      // a second wake-up a few minutes later: the alert already handed over is not shown again
      // ...but only once the phone has said it showed them. A wake-up that fetched and then died must be offered the alert again.
      S.clock += 60000; const again = (await S.post('/latest', { endpoint: phone, v: 2 })).body.notes; assert.strictEqual(again.filter((x) => x.kind === 'price').length, 1, 'fetched but never shown: still on offer');
      assert.strictEqual((await S.post('/ack', { endpoint: phone, ids: shown.map((x) => x.id) })).status, 200);
      S.clock += 2 * 60000; const second = (await S.post('/latest', { endpoint: phone, v: 2 })).body.notes; assert.strictEqual(second.filter((x) => x.kind === 'price').length, 0, 'handed over once');
      assert.strictEqual(second.length, 0, 'and the shared ones it showed are not repeated either');
      assert.strictEqual(pick([{ t: 5, id: 'a' }, { t: 5, id: 'b' }, { t: 5, id: 'c' }, { t: 5, id: 'd' }, { t: 5, id: 'e', mine: true }]).map((x) => x.id).join(''), 'eabc');
    } finally { S.done(); }
  });

  await check('1c open trades: with more open paper trades than one run manages, none is left unmanaged', async () => {
    if (!sqlite) return; const S = await logger('cap', { env: { EVERY: '1' } });
    try {
      await S.run(); const ins = S.db.prepare("INSERT INTO signals (id, t, setup, lg, event, side, name, ticker, title, entry, target, deadline, status) VALUES (?, ?, 'ufc_fav', 'ufc', ?, 'a', 'F', ?, 'F v G', 0.6, NULL, NULL, 'open')");
      for (let i = 0; i < 320; i++) ins.run('s' + String(i).padStart(3, '0'), S.now() - 4000 - (320 - i), 'KXUFCFIGHT-26DEC28E' + i, 'KXUFCFIGHT-26DEC28E' + i + '-AAA');
      S.kalshi['KXUFCFIGHT-26DEC28E319-AAA'] = { result: 'yes' }; S.app['/api/sports'] = { t: S.now(), games: [], inj: [], teams: [], feeds: {} };
      const n1 = await S.run(); assert.strictEqual(n1.signals.open, 320); const n2 = await S.run(); assert.ok(n2.signals.unmanaged <= 180, 'oldest unmanaged age is reported: ' + n2.signals.unmanaged);
      assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM signals WHERE status = 'open' AND seen IS NULL").get().n, 0, 'every open trade has been looked at');
      for (let k = 0; k < 45 && S.db.prepare("SELECT status FROM signals WHERE id = 's319'").get().status === 'open'; k++) await S.run();
      assert.strictEqual(S.db.prepare("SELECT status FROM signals WHERE id = 's319'").get().status, 'settled', 'the newest trade, past the old 300 cap, is settled');
    } finally { S.done(); }
  });

  // ------------------------------------------------------------------ 2. game state and paper trading
  await check('2a scheduling: a 15-minute exit is taken at 15 minutes from the market\'s own quote, not at the next board poll (−17.4¢, not +8.1¢)', async () => {
    if (!sqlite) return; const S = await logger('cold', { start: 1798000200000 }); const TK = 'KXNFLGAME-27JAN03SFSEA-SF'; const OT = 'KXNFLGAME-27JAN03SFSEA-SEA'; // idle pace: the board is asked every 10 minutes
    try {
      assert.strictEqual(Math.floor(S.now() / 60) % 10, 0, 'the fixture starts on a ten-minute mark');
      const game = (bid) => ({ t: S.now(), games: [{ lg: 'nfl', event: 'KXNFLGAME-27JAN03SFSEA', start: S.now() + 6 * 3600, state: 'upcoming', a: 'SF', b: 'SEA', an: '49ers', bn: 'Seahawks', at: TK, bt: OT, ab: bid, aa: bid + 0.02, bb: 0.3, ba: 0.32, sa: null, sb: null, period: null, clock: null, book: null, f10: bid === 0.62 ? [90000, 10000] : null }], inj: [], teams: [], feeds: {} });
      S.app['/api/sports'] = game(0.62); S.kalshi[TK] = S.q(0.62, 0.64); const t0 = S.now(); await S.run(); // minute 0: the money test opens at the 64¢ ask
      const opened = S.db.prepare("SELECT * FROM signals WHERE setup = 'nfl_flow'").get(); assert.ok(opened && opened.entry === 0.64 && opened.deadline === t0 + 900);
      const bidAt = { 5: 0.61, 10: 0.6, 15: 0.5, 20: 0.75 }; let boardPolls = 0;
      for (let min = 1; min <= 21; min++) { const b = min >= 20 ? bidAt[20] : min >= 15 ? bidAt[15] : min >= 10 ? bidAt[10] : bidAt[5]; S.kalshi[TK] = S.q(b, b + 0.02); S.app['/api/sports'] = game(b); const n = await S.run(); if (n.asked.games) boardPolls++; }
      assert.strictEqual(boardPolls, 2, 'the board itself was only asked at +10 and +20 minutes');
      const sg = S.db.prepare("SELECT * FROM signals WHERE setup = 'nfl_flow'").get();
      assert.strictEqual(sg.status, 'deadline'); assert.strictEqual(sg.exit, 0.5, 'sold at the 50¢ bid that was there at 15 minutes'); assert.strictEqual(sg.net, -17.4); assert.strictEqual(sg.exit_t, t0 + 900);
      assert.strictEqual(sg.m5, 0.61); assert.strictEqual(sg.m5_t, t0 + 300, 'the five-minute sample carries the time it was really seen'); assert.strictEqual(sg.m15, 0.5); assert.strictEqual(sg.m15_t, t0 + 900); assert.strictEqual(sg.miss, null);
      assert.strictEqual(B.netCents({ setup: 'nfl_flow', entry: 0.64 }, 'deadline', 0.75), 8.1, 'what the 20-minute quote would have booked');
    } finally { S.done(); }
  });

  await check('2a scheduling: with no quote in the window the sample is marked missed and the exit has no result; a late quote is never backfilled or counted as a target hit', async () => {
    const sig = { t: 0, setup: 'nfl_flow', entry: 0.64, deadline: 900 };
    let s = Object.assign({}, sig); Object.assign(s, B.manage(s, { bid: 0.6, ask: 0.62, at: 600 }, 600)); assert.strictEqual(s.m5, undefined, 'a 10-minute quote is not the 5-minute sample'); assert.strictEqual(s.miss, 'm5');
    const late = B.manage(s, { bid: 0.75, ask: 0.77, at: 1200 }, 1200); assert.strictEqual(late.status, 'missed'); assert.strictEqual(late.exit, null); assert.strictEqual(late.net, null); assert.strictEqual(late.m15, undefined); assert.strictEqual(late.miss, 'm5,m15,exit:late');
    // a target reached only by a quote from after the deadline does not count
    const tg = { t: 0, setup: 'score_follow', entry: 0.5, target: 0.6, deadline: 360 };
    assert.strictEqual(B.manage(tg, { bid: 0.62, ask: 0.64, size: 50, at: 1200 }, 1200).status, 'missed'); assert.strictEqual(B.manage(tg, { bid: 0.62, ask: 0.64, size: 50, at: 300 }, 300).status, 'target', 'in time, it does');
    // the quote's own time decides, not when we happened to run
    assert.strictEqual(B.manage(sig, { bid: 0.55, ask: 0.57, at: 880 }, 905).status, undefined, 'a quote from before the deadline does not close it');
    assert.strictEqual(B.manage(sig, { bid: 0.55, ask: 0.57, at: 905 }, 905).status, 'deadline');
    const samp = B.manage({ t: 0, setup: 'ufc_fav', entry: 0.6, deadline: null }, { bid: 0.61, ask: 0.63, at: 310 }, 315); assert.strictEqual(samp.m5, 0.61); assert.strictEqual(samp.m5_t, 310);
    assert.strictEqual(B.SAMPLE_TOL, 90);
  });

  await check('2b tennis: the set break ends at the first point (0-40 on serve shows the point model\'s −3.56¢, not the break\'s +4.50¢)', () => {
    const model = require(path.join(root, 'lib', 'model.js')); const S = require(path.join(root, 'lib', 'scan.js')); const fee = (p) => 0.07 * p * (1 - p);
    const f = model.ruleFav('ATP', 0.6, true); const brk = (f.fair - 0.77 - fee(0.77)) * 100; const lf = model.liveFair('ATP', 0.6, [[6, 4], [0, 0]], false, 'a', [0, 3]); const pt = (lf.a - 0.77 - fee(0.77)) * 100;
    assert.strictEqual(brk.toFixed(2), '4.50'); assert.strictEqual(pt.toFixed(2), '-3.56', 'the two numbers the review quotes');
    assert.strictEqual(S.resumed([[6, 4], [0, 0]], null), false, 'still the break before a point is played'); assert.strictEqual(S.resumed([[6, 4], [0, 0]], [0, 0]), false);
    assert.strictEqual(S.resumed([[6, 4], [0, 0]], [0, 3]), true, '0-40: the break is over'); assert.strictEqual(S.resumed([[6, 4]], [1, 0]), true, 'a feed that has not opened set two yet'); assert.strictEqual(S.resumed([[6, 4], [1, 0]], null), true);
    assert.strictEqual(S.resumed([[3, 2]], [1, 0]), false, 'a point in set one is not the break ending');
    // the match page's verdict: no set-break call once a point has been played
    const { buildRead } = require(path.join(root, 'lib', 'detail.js'));
    const m = { a: { name: 'A Player', ask: 0.77, bid: 0.76 }, b: { name: 'B Player', ask: 0.25, bid: 0.24 }, tour: 'ATP', fair: { a: f.fair, b: 1 - f.fair }, call: { side: 'a', edge: brk / 100, price: 0.77, need: 0.03, live: true, bet: true } };
    const s = { rules: { n: 1000 } }; const x0 = { sets: [[6, 4], [0, 0]], pts: null, live: { a: lf.a } }; const x1 = { sets: [[6, 4], [0, 0]], pts: [0, 3], live: { a: lf.a } };
    assert.ok(/Set-break gap/.test(buildRead(m, x0, s).title), 'during the break the set-break call stands'); assert.ok(!/Set-break gap/.test(buildRead(m, x1, s).title), 'at 0-40 it is gone: ' + buildRead(m, x1, s).title);
  });

  await check('2b tennis: freshness is the point\'s own time (600 seconds old does not pass a 150-second check), and projections cross a set boundary correctly', () => {
    const model = require(path.join(root, 'lib', 'model.js')); const S = require(path.join(root, 'lib', 'scan.js')); const now = 1798000000;
    assert.strictEqual(S.sourceTime(now - 600, now), now - 600, 'the feed was fetched just now, the point is ten minutes old: ten minutes old it is');
    assert.strictEqual(S.sourceTime(new Date((now - 600) * 1000).toISOString(), now), now - 600); assert.strictEqual(S.sourceTime((now - 600) * 1000, now), now - 600, 'milliseconds');
    assert.strictEqual(S.sourceTime(now + 500, now), now, 'a stamp from the future cannot make it fresher than the fetch'); assert.strictEqual(S.sourceTime(null, now), now); assert.strictEqual(S.sourceTime('nonsense', now), now);
    const tn = (at) => ({ event: 'T', state: 'set2', live: { a: 0.74, known: true, srv: 'a', at }, pm: { sets: [[6, 3], [1, 0]] }, a: { name: 'A One', ask: 0.63, bid: 0.62 }, b: { name: 'B Two', ask: 0.38, bid: 0.37 } });
    assert.strictEqual(B.tennisSignals(tn(S.sourceTime(now - 600, now)), now).length, 0, 'no paper trade on a ten-minute-old point'); assert.strictEqual(B.tennisSignals(tn(S.sourceTime(now - 40, now)), now).length, 1);
    // 5-4, then two more games: 6-4 and 1-0 in the next set, never 7-4
    const p = model.paths('ATP', 0.6, [[5, 4]], 'a', null); const row = (k) => p.rows.find((r) => r.k === k).a;
    assert.strictEqual(row('games2_a'), model.liveFair('ATP', 0.6, [[6, 4], [1, 0]], false, 'a', null).a, 'A holds, set over, A wins the first game of the next');
    assert.strictEqual(row('game_a'), model.liveFair('ATP', 0.6, [[6, 4], [0, 0]], false, 'b', null).a); assert.strictEqual(row('games2_b'), model.liveFair('ATP', 0.6, [[5, 6]], false, 'a', null).a, 'two games to B is 5-6, still inside the set');
    assert.ok(row('games2_a') > row('game_a') && row('game_a') > p.now, 'more games for A is better for A: ' + [p.now, row('game_a'), row('games2_a')].join(' < '));
    assert.strictEqual(process.env.TENNIS, undefined, 'the checks do not turn tennis on'); assert.strictEqual(/^# TENNIS = "1"/m.test(fs.readFileSync(path.join(root, 'worker', 'wrangler.toml'), 'utf8')), true, 'background tennis stays off by default');
  });

  await check('2c estimator: the page and the logger give the same number from the same file, overtime included (61% and 63%, not 50%)', async () => {
    const Sp = require(path.join(root, 'lib', 'sports.js')); assert.strictEqual(typeof Sp.liveModel, 'function');
    const L = { nba: { key: 'nba' }, nfl: { key: 'nfl' } };
    assert.strictEqual(B.gameModel('nba', 0.8, 0, 5, 300), 0.607); assert.strictEqual(B.gameModel('nfl', 0.8, 0, 5, 600), 0.634);
    assert.strictEqual(Sp.liveModel(L.nba, 0.8, 0, 5, 300), 0.607, 'the page used to say 50%'); assert.strictEqual(Sp.liveModel(L.nfl, 0.8, 0, 5, 600), 0.634);
    for (const lg of ['nba', 'nfl']) for (const pre of [0.2, 0.5, 0.71, 0.9]) for (const lead of [-14, -3, 0, 6, 21]) for (const [period, clock] of [[1, 700], [2, 0], [3, 411], [4, 30], [5, 120], [6, 60]])
      assert.strictEqual(Sp.liveModel(L[lg], pre, lead, period, clock), B.gameModel(lg, pre, lead, period, clock), [lg, pre, lead, period, clock].join(' '));
    assert.strictEqual(B.MODEL_VERSION, Core.MODEL_VERSION); assert.ok(/^score-\d{4}-\d{2}-\d{2}$/.test(Core.MODEL_VERSION));
    assert.strictEqual(Core.winProb('nba', 0.5, 0, 5, 300), 0.5, 'two even teams level in overtime are a coin flip'); assert.strictEqual(Core.winProb('nba', 0.8, 0, null, 300), null);
    for (const f of [path.join('lib', 'sports.js'), path.join('worker', 'src', 'brain.js'), path.join('assets', 'app.js')]) assert.ok(!/0\.2316419/.test(fs.readFileSync(path.join(root, f), 'utf8')) || f.indexOf('sports') >= 0, f + ' carries no second copy of the formula');
    assert.ok(/<script src="\/assets\/core\.js" defer><\/script>\s*<script src="\/assets\/app\.js" defer>/.test(fs.readFileSync(path.join(root, 'index.html'), 'utf8')), 'the page loads the shared file before its own code');
    assert.ok(/assets\/core\.js/.test(fs.readFileSync(path.join(root, '.github', 'workflows', 'deploy-logger.yml'), 'utf8')), 'a change to the shared file redeploys the logger too');
  });

  await check('2c estimator: the pre-game price is strictly pre-game, for the right market, on both sides of the app', async () => {
    const start = 1798000000;
    assert.deepStrictEqual(Core.pregame([{ t: start - 3000, bid: 0.6, ask: 0.62 }, { t: start - 120, bid: 0.64, ask: 0.66 }, { t: start + 300, bid: 0.2, ask: 0.22 }], start), { p: 0.65, t: start - 120 }, 'the last quote before the start, not the first one after it');
    assert.strictEqual(Core.pregame([{ t: start + 300, bid: 0.2, ask: 0.22 }], start), null, 'a price from five minutes into the game is never the pre-game price');
    assert.strictEqual(Core.pregame([{ t: start - 9 * 3600, bid: 0.6, ask: 0.62 }], start), null, 'nine hours before is too old'); assert.strictEqual(Core.pregame([{ t: start - 60, bid: 0.6, ask: null }], start), null, 'one-sided');
    assert.strictEqual(Core.pregame([{ t: start - 60, bid: 0.7, ask: 0.6 }], start), null, 'crossed'); assert.strictEqual(Core.pregame([{ t: start - 60, bid: 0.3, ask: 0.7 }], start), null, 'too wide to be a price');
    assert.deepStrictEqual(Core.pregame([{ t: start - 60, p: 0.41 }], start), { p: 0.41, t: start - 60 }, 'a chart point is taken as it is');
    assert.ok(/core\.pregame\(path\.map/.test(fs.readFileSync(path.join(root, 'lib', 'sports.js'), 'utf8')), 'the server uses it'); assert.ok(/core\.pregame\(mine, g\.start \|\| null\)/.test(fs.readFileSync(path.join(root, 'worker', 'src', 'index.js'), 'utf8')), 'the logger uses it');
    assert.strictEqual(Core.pregame([{ t: start - 120, bid: 0.79, ask: 0.81 }, { t: start + 30, bid: 0.2, ask: 0.25 }], start).p, 0.8, 'thirty seconds after the start is after the start: no grace minute');
    if (!sqlite) return; const S = await logger('pre', { env: { EVERY: '1' } }); const KC = 'KXNFLGAME-26DEC27KCDEN-KC'; const DEN = 'KXNFLGAME-26DEC27KCDEN-DEN';
    try { // logged pre-game with Kansas City first at 70¢; in play the order has flipped. Denver, the 30¢ side, crossing 62¢ is the underdog rule firing, not the favourite.
      const g = (state, first, kc, den, sKC, sDEN) => { const K = { c: 'KC', n: 'Chiefs', tk: KC, b: kc, s: sKC }; const D = { c: 'DEN', n: 'Broncos', tk: DEN, b: den, s: sDEN }; const A = first === 'kc' ? K : D; const Bq = first === 'kc' ? D : K;
        return { t: S.now(), games: [{ lg: 'nfl', event: 'KXNFLGAME-26DEC27KCDEN', start: S.now() + (state === 'upcoming' ? 600 : -3600), state, a: A.c, b: Bq.c, an: A.n, bn: Bq.n, at: A.tk, bt: Bq.tk, ab: A.b, aa: A.b + 0.02, bb: Bq.b, ba: Bq.b + 0.02, sa: A.s, sb: Bq.s, period: state === 'live' ? 3 : null, clock: state === 'live' ? 500 : null, book: null }], inj: [], teams: [], feeds: {} }; };
      S.app['/api/sports'] = g('upcoming', 'kc', 0.59, 0.39, null, null); await S.run(); await S.run(60); // pre-game: Kansas City 60¢, Denver 40¢, a close game
      S.app['/api/sports'] = g('live', 'den', 0.58, 0.4, 7, 10); await S.run();                             // in play, order flipped, Denver still under 62¢
      S.app['/api/sports'] = g('live', 'den', 0.63, 0.35, 7, 10); S.app['/api/sports'].games[0].ab = 0.62; S.app['/api/sports'].games[0].aa = 0.64; S.app['/api/sports'].games[0].bb = 0.35; S.app['/api/sports'].games[0].ba = 0.37; await S.run(); // Denver's ask crosses 62¢
      const sg = S.db.prepare("SELECT * FROM signals WHERE setup = 'nfl_dog_lead'").get(); assert.ok(sg, 'the rule fires for Denver, the pre-game underdog'); assert.strictEqual(sg.ticker, DEN); assert.strictEqual(sg.name, 'Broncos');
      assert.strictEqual(JSON.parse(sg.ctx).lead, 3, 'the scoreboard lead at entry is kept with the trade');
    } finally { S.done(); }
  });

  await check('2c naming: the NFL underdog rule is named for the 62¢ crossing it measures, and records the real lead (it fires while trailing 7-10)', () => {
    assert.strictEqual(B.SETUPS.nfl_dog_lead.label, 'NFL pre-game underdog crosses 62¢'); assert.ok(!/takes the lead/i.test(B.SETUPS.nfl_dog_lead.label));
    const g = { lg: 'nfl', event: 'E', state: 'live', a: 'DEN', b: 'KC', an: 'Broncos', bn: 'Chiefs', at: 'TA', bt: 'TB', ab: 0.62, aa: 0.64, bb: 0.35, ba: 0.37, sa: 7, sb: 10, period: 3, clock: 500 };
    const out = B.gameSignals(g, { t: 1000 - 60, a_bid: 0.58, a_ask: 0.6, b_bid: 0.4, b_ask: 0.42, a_score: 7, b_score: 10, period: 3, clock: 560 }, 0.4, 1000);
    const s = out.find((x) => x.setup === 'nfl_dog_lead'); assert.ok(s, 'it fires on the price crossing'); assert.strictEqual(s.ctx.lead, -3, 'while three points behind, and says so'); assert.ok(/7-10/.test(s.why));
  });

  await check('2d flow: both markets are read back to the same point (53%, not 82%), and an incomplete ten minutes sends no signal', async () => {
    const U = require(path.join(root, 'lib', 'ufc.js')); const realFetch = global.fetch; const iso = (ago) => new Date(Date.now() - ago * 1000).toISOString();
    const T = (taker, usd, ago) => ({ count_fp: String(usd * 2), taker_side: taker, yes_price_dollars: '0.5', no_price_dollars: '0.5', created_time: iso(ago) });
    // market A, busy: its newest 1,000 trades cover three minutes and are 82% on A; the 1,000 before them, back to nine minutes, are mostly against
    const pageA1 = Array.from({ length: 1000 }, (x, i) => T(i % 50 < 41 ? 'yes' : 'no', 1, 1 + i * 0.18)); const pageA2 = Array.from({ length: 1000 }, (x, i) => T(i % 50 < 12 ? 'yes' : 'no', 1, 181 + i * 0.36));
    const tapes = { 'F9-AAA': pageA1.concat(pageA2), 'F9-BBB': [] }; let pages = 0;
    global.fetch = async (u) => { u = String(u); const t = /ticker=([^&]+)/.exec(u); const c = /cursor=(\d+)/.exec(u); const all = tapes[t ? decodeURIComponent(t[1]) : ''] || []; const from = c ? Number(c[1]) : 0; pages++; return { ok: true, status: 200, json: async () => ({ trades: all.slice(from, from + 1000), cursor: from + 1000 < all.length ? String(from + 1000) : '' }) }; };
    try {
      const share = (w) => Math.round(w.a / (w.a + w.b) * 100);
      const one = await U.tape('F9-AAA', Date.now() / 1000 - 600, 1); assert.strictEqual(one.complete, false, 'one page does not reach ten minutes back');
      const first = { a: pageA1.filter((x) => x.taker_side === 'yes').length, b: pageA1.filter((x) => x.taker_side === 'no').length }; assert.strictEqual(share(first), 82, 'what one page alone shows');
      const part = await U.flow({ a: { ticker: 'F9-AAA' }, b: { ticker: 'F9-BBB' } }, 601, 1); assert.strictEqual(part.m10, null, 'with only that page there is no ten-minute figure at all'); assert.strictEqual(part.complete, false); assert.ok(part.since > 170 && part.since < 190, 'and it says how far back it really goes: ' + part.since + 's');
      const full = await U.flow({ a: { ticker: 'F9-AAA' }, b: { ticker: 'F9-BBB' } }, 600, 4); assert.strictEqual(full.complete, true); assert.strictEqual(share(full.m10), 53, 'both pages: 53%'); assert.strictEqual(full.m10.n, 2000);
      // the engine only ever gets a whole ten minutes
      const src = fs.readFileSync(path.join(root, 'lib', 'sports.js'), 'utf8') + fs.readFileSync(path.join(root, 'lib', 'ufc.js'), 'utf8'); assert.strictEqual((src.match(/f10 = fl && fl\.m10 \? \[fl\.m10\.a, fl\.m10\.b\] : null|f10: fl && fl\.m10 \? \[fl\.m10\.a, fl\.m10\.b\] : null/g) || []).length, 2, 'no shorter stretch is passed to the engine as ten minutes');
      assert.strictEqual(B.flowSignals({ lg: 'nfl', event: 'E', state: 'upcoming', an: 'A', bn: 'B', at: 'TA', bt: 'TB', aa: 0.6, ba: 0.42, f10: null }, 1000).length, 0);
      assert.strictEqual(B.flowSignals({ lg: 'nfl', event: 'E', state: 'upcoming', an: 'A', bn: 'B', at: 'TA', bt: 'TB', aa: 0.6, ba: 0.42, f10: [53000, 47000] }, 1000).length, 0, '53% is not a one-sided ten minutes');
      assert.strictEqual(B.flowSignals({ lg: 'nfl', event: 'E', state: 'upcoming', an: 'A', bn: 'B', at: 'TA', bt: 'TB', aa: 0.6, ba: 0.42, f10: [82000, 18000] }, 1000).length, 2, '82% would have opened both paper rules');
    } finally { global.fetch = realFetch; }
  });

  await check('2d record: a whale add whose market resolves inside the hour is recorded at its result, not dropped as a missing bid', async () => {
    if (!sqlite) return; const S = await logger('whale', { env: { EVERY: '1' } });
    try {
      const add = { id: '0xw|nfl-a-b', grouped: true, whale: 'W', w: '0xw', cat: 'NFL', title: 'A v B', cond: '0xc1', outcome: 'A', other: 'B', added: 90000, paid: 0.6, stake: 90000, cur: 0.6, last: 10, lean: 'for', net: { for: 100000, against: 0 }, maker: { is: false, why: [] } };
      S.gamma = [{ conditionId: '0xc1', outcomes: '["A", "B"]', outcomePrices: '["0.60", "0.40"]' }]; await S.run(); S.app['/api/alerts'] = { alerts: [add] }; await S.run();
      assert.ok(S.db.prepare("SELECT * FROM signals WHERE setup = 'whale_add'").get(), 'tracked'); S.app['/api/alerts'] = { alerts: [] };
      S.gamma = []; S.gammaClosed = [{ conditionId: '0xc1', closed: true, outcomes: '["A", "B"]', outcomePrices: '["0", "1"]' }]; await S.run(); // twenty minutes in, the game ends and A has lost
      const w = S.db.prepare("SELECT * FROM signals WHERE setup = 'whale_add'").get(); assert.strictEqual(w.status, 'settled'); assert.strictEqual(w.exit, 0); assert.strictEqual(w.net, -60, 'the whole 60¢ is lost, and it counts');
      assert.strictEqual(B.whaleGrades([w])[0].n, 1, 'it is in the wallet\'s grade');
    } finally { S.done(); }
  });

  await check('2d record: every kind of ending is counted on its own, void and missed trades are left out everywhere, and the labels say what is gross', () => {
    const R = (setup, status, net, extra) => Object.assign({ setup, status, net, entry: 0.5, t: 100, exit_t: 200 }, extra || {});
    const rows = [R('score_follow', 'target', 6), R('score_follow', 'deadline', 2), R('score_follow', 'deadline', -3), R('score_follow', 'invalid', -9), R('score_follow', 'missed', null, { miss: 'm5,exit:no_bid' }), R('score_follow', 'void', null), R('score_follow', 'open', null),
      R('ufc_fav', 'settled', 38, { exit: 1 }), R('ufc_fav', 'settled', -62, { exit: 0 }), R('ufc_fav', 'settled', -2, { exit: 0.5 })];
    const sum = B.summarize(rows); const sf = sum.find((x) => x.setup === 'score_follow'); const uf = sum.find((x) => x.setup === 'ufc_fav');
    assert.strictEqual(sf.n, 4, 'four scored'); assert.strictEqual(sf.avg, -1); assert.deepStrictEqual(sf.out, { target: 1, settledWon: 0, settledLost: 0, settledOther: 0, timeoutUp: 1, timeoutDown: 1, cancelled: 1, missed: 1, void: 1 }); assert.strictEqual(sf.open, 1); assert.strictEqual(sf.won, 1);
    assert.deepStrictEqual(sf.samples, { m5Missed: 1, m15Missed: 0 }); assert.strictEqual(sf.from, 100); assert.strictEqual(sf.to, 200);
    assert.deepStrictEqual([uf.out.settledWon, uf.out.settledLost, uf.out.settledOther], [1, 1, 1], 'a win, a loss and a draw are three different things');
    assert.ok(!/no record yet/i.test(sf.basis), 'a setup with a record no longer says it has none: ' + sf.basis); assert.ok(/no record yet/i.test(sum.find((x) => x.setup === 'nba_recovery').basis), 'one with none still does');
    const W = (status, net) => ({ setup: 'whale_add', status, lg: 'NFL', name: 'W', net, entry: 0.5 });
    const g = B.whaleGrades([W('deadline', 2), W('void', 0), W('missed', null), W('void', 0)]); assert.strictEqual(g[0].n, 1, 'grades count the one scored add'); assert.strictEqual(g[0].avg, 2); assert.strictEqual(g[0].gross, true);
    assert.strictEqual(B.whaleSplit([W('deadline', 2), W('void', 0), W('missed', null)])[0].n, 1, 'and so does the split');
    assert.ok(/gross/i.test(B.REPORT.whales) && /fee/i.test(B.REPORT.fees) && /missed/i.test(B.REPORT.outcomes)); assert.strictEqual(B.REPORT.model, Core.MODEL_VERSION);
  });

  // ------------------------------------------------------------------ 3. UI and efficiency
  await check('3a stake: a $50 budget at 27¢ is 176 contracts for $49.95 with the fee in, not 185 for $52.51', () => {
    assert.strictEqual(Core.contractsFor(50, 0.27, Core.takerFee), 176); assert.strictEqual((176 * 0.27 + Core.takerFee(0.27, 176)).toFixed(2), '49.95'); assert.strictEqual((185 * 0.27 + Core.takerFee(0.27, 185)).toFixed(2), '52.51');
    assert.ok(177 * 0.27 + Core.takerFee(0.27, 177) > 50, 'one more would go over'); assert.strictEqual(Core.contractsFor(50, 0.27, null), 185, 'with no fee the plain division stands');
    for (const stake of [1, 5, 37.5, 50, 100, 2500]) for (const p of [0.01, 0.05, 0.27, 0.5, 0.73, 0.99]) { const n = Core.contractsFor(stake, p, Core.takerFee); assert.ok(n * p + Core.takerFee(p, n) <= stake + 1e-9, 'never over budget'); assert.ok((n + 1) * p + Core.takerFee(p, n + 1) > stake + 1e-9, 'and never one short: ' + stake + ' at ' + p); }
    assert.strictEqual(Core.contractsFor(0.2, 0.27, Core.takerFee), 0); assert.strictEqual(Core.contractsFor(50, 0, Core.takerFee), 0); assert.strictEqual(Core.contractsFor(50, 1, Core.takerFee), 0);
    const js = fs.readFileSync(path.join(root, 'assets', 'app.js'), 'utf8'); assert.ok(/Core\.contractsFor\(cs\.stake, price, feeFn\)/.test(js), 'the calculator uses it'); assert.ok(/Budget in dollars, fees included/.test(js), 'and says the budget includes fees'); assert.ok(!/Math\.floor\(cs\.stake \/ price\)/.test(js));
  });

  await check('3b tennis: the fitted parameters are reused within a calculation, and every output is identical with and without the reuse', () => {
    const model = require(path.join(root, 'lib', 'model.js')); const states = [];
    for (const tour of ['ATP', 'WTA']) for (const pre of [0.35, 0.5, 0.6, 0.82]) for (const sets of [[[0, 0]], [[3, 2]], [[5, 4]], [[6, 6]], [[6, 4], [0, 0]], [[6, 4], [2, 3]], [[4, 6], [5, 5]], [[6, 4], [3, 6], [0, 0]], [[6, 4], [3, 6], [4, 4]], [[7, 6], [6, 7], [6, 6]]])
      for (const srv of ['a', 'b', null]) states.push([tour, pre, sets, srv, srv ? [1, 2] : null]);
    const run = () => states.map(([tour, pre, sets, srv, pts]) => JSON.stringify([model.liveFair(tour, pre, sets, false, srv, pts), model.paths(tour, pre, sets, srv, null)]));
    model.FIT.clear(); model.fitStats.hits = 0; model.fitStats.misses = 0; const warm = run(); const st = Object.assign({}, model.fitStats);
    // without reuse: clear the store before every single call, so each one searches again
    const cold = states.map(([tour, pre, sets, srv, pts]) => { model.FIT.clear(); const a = model.liveFair(tour, pre, sets, false, srv, pts); model.FIT.clear(); const real = model.fitOnce; return JSON.stringify([a, (() => { const p = model.paths(tour, pre, sets, srv, null); return p; })()]); });
    assert.strictEqual(warm.length, 240); for (let i = 0; i < warm.length; i++) assert.strictEqual(warm[i], cold[i], 'state ' + i + ' ' + JSON.stringify(states[i]));
    assert.ok(st.hits > st.misses * 5, 'most fits are reused: ' + JSON.stringify(st)); assert.ok(model.FIT.size <= 400, 'and the store is bounded');
    for (let i = 0; i < 1000; i++) model.fitOnce('m', 0.5 + i / 5000, 1.24, 0, 0, () => 0.5); assert.ok(model.FIT.size <= 400);
  });

  await check('3c page: alerts a position owns are the only ones it changes, a paused alert stays paused, and a failed refresh never looks like a price', () => {
    const js = fs.readFileSync(path.join(root, 'assets', 'app.js'), 'utf8'); const grab = (re) => { const m = re.exec(js); assert.ok(m, 'not found: ' + re); return m[0]; };
    const has = (x) => x !== null && x !== undefined; const now = Date.now();
    // position-owned alerts
    const mk = (R) => new Function('has', 'R', grab(/function posRules\(x\) \{[\s\S]*?\n  \}/) + ' return posRules;')(has, R);
    const pos = { id: 77, event: 'E', ticker: 'E-A', side: 'a', target: 0.8, stop: 0.4 };
    const R = [{ id: 'tgt', pos: 77, event: 'E', ticker: 'E-A', op: 'bid>=', price: 0.8 }, { id: 'stp', pos: 77, event: 'E', ticker: 'E-A', op: 'bid<=', price: 0.4, paused: true }, { id: 'mine', pos: null, event: 'E', ticker: 'E-A', op: 'bid>=', price: 0.9 }, { id: 'buy', pos: null, event: 'E', ticker: 'E-A', op: 'ask<=', price: 0.3 }, { id: 'other', pos: 78, event: 'E', ticker: 'E-A', op: 'bid>=', price: 0.8 }, { id: 'old', pos: 77, event: 'E', ticker: 'E-A', op: 'bid>=', price: 0.8, fired: 5 }];
    assert.deepStrictEqual(mk(R)(pos).map((r) => r.id), ['tgt', 'stp'], 'its own target and stop, paused or not; not your own 90¢ alert, your buy alert, another position\'s, or one that already fired');
    const legacy = [{ id: 'L1', event: 'E', ticker: 'E-A', op: 'bid>=', price: 0.8 }, { id: 'L2', event: 'E', ticker: 'E-A', op: 'bid>=', price: 0.85 }, { id: 'L3', event: 'E', ticker: 'E-B', op: 'bid>=', price: 0.8 }];
    // Alerts saved before ownership was written down are settled once: created with the position (the same few seconds), at exactly its level, on its market.
    const claim = (R, J) => new Function('R', 'keep', grab(/function claimRules\(journal\) \{[\s\S]*?\n  \}/) + ' return claimRules;')(R, () => {})(J);
    const posT = Object.assign({ t: 1000, status: 'open' }, pos); legacy.forEach((r) => { r.created = 1002; }); legacy.push({ id: 'L4', event: 'E', ticker: 'E-A', op: 'bid>=', price: 0.8, created: 5000 });
    claim(legacy, [posT]);
    assert.deepStrictEqual(mk(legacy)(pos).map((r) => r.id), ['L1'], 'alerts from before tagging: only the one at exactly the position\'s level, on its market');
    assert.strictEqual(legacy.find((r) => r.id === 'L4').pos, null, 'an alert you set yourself an hour later at the very same price is yours, not the position\'s');
    assert.deepStrictEqual(mk([{ id: 'M', pos: null, event: 'E', ticker: 'E-A', op: 'bid>=', price: 0.8 }])(pos), [], 'and one marked as yours is never taken, whatever its price');
    assert.ok(/var close = function \(status, exit\) \{ x\.status = status; x\.exit = exit; rules\.forEach/.test(js) && /var rules = posRules\(x\);/.test(js), 'closing a position removes only those');
    assert.ok(!/r\.event === x\.event && r\.side === x\.side && \(r\.op === 'bid>=' \|\| r\.op === 'bid<='\)/.test(js), 'the old "every sell alert on this side" sweep is gone');
    // paused stays paused
    assert.ok(/if \(edit\) \{ r = edit;[^\n]*if \(!r\.paused\) sendRule\(r\);/.test(js), 'editing keeps the same alert and does not send a paused one'); assert.ok(!/if \(edit\) dropRule\(edit\.id\); var r = addRule/.test(js));
    assert.ok(/if \(r\.paused\) \{ if \(x && !x\.fired\) lg\('\/rules\/delete'/.test(js), 'a paused alert found armed on the logger is disarmed there');
    assert.ok(/if \(r\) \{ if \(Math\.abs\(r\.price - o\[1\]\) > 1e-9\) \{[^\n]*if \(!r\.paused\) sendRule\(r\);/.test(js), 'changing a level keeps a paused alert paused');
    // freshness: a list that failed to refresh keeps its age, and a market gone from a complete list is dropped
    const D = { now }; const Q = { by: {}, at: {}, seen: {} }; const leagueOf = (ev) => (/^KXNBA/.test(ev) ? 'nba' : /^KXNFL/.test(ev) ? 'nfl' : null);
    const fx = new Function('Q', 'leagueOf', 'Date', 'var QUOTE_MAX = 90000;' + [grab(/var feedOf = function \(ev\) \{.*?\};/), grab(/var freshQ = function \(ev\) \{.*?\};/), grab(/function takeList\(feed, list, asOf\) \{[\s\S]*?\n  \}/)].join('\n') + ' return { takeList: takeList, freshQ: freshQ };')(Q, leagueOf, { now: () => D.now });
    fx.takeList('nba', [{ event: 'KXNBAGAME-1', a: { bid: 0.81 } }, { event: 'KXNBAGAME-2', a: { bid: 0.5 } }]); fx.takeList('nfl', [{ event: 'KXNFLGAME-1' }]);
    assert.strictEqual(fx.freshQ('KXNBAGAME-1'), true); D.now += 120000; assert.strictEqual(fx.freshQ('KXNBAGAME-1'), false, 'two minutes after the last good refresh, an 81¢ row is not a price'); assert.strictEqual(Q.by['KXNBAGAME-1'].a.bid, 0.81, 'it is still there to show, with its age');
    fx.takeList('nba', [{ event: 'KXNBAGAME-2', a: { bid: 0.5 } }]); assert.strictEqual(Q.by['KXNBAGAME-1'], undefined, 'gone from a complete list: dropped'); assert.ok(Q.by['KXNFLGAME-1'], 'another feed\'s rows are untouched'); assert.strictEqual(fx.freshQ('KXNBAGAME-2'), true);
    assert.ok(/if \(!m \|\| !freshQ\(r\.event\)\) return;/.test(js), 'the in-app alert check refuses a stale row'); assert.ok(/var k = sideNow\(r, m\); var s = k && m\[k\];/.test(js), 'and reads the alert\'s own market');
    assert.ok(/var gapsShown = D\.when \? gaps\.filter/.test(js), 'Live and Upcoming filter the price-gap list too');
  });

  // ------------------------------------------------------------------ second review (PR #1 at 81a3cd9)
  const NFL = (S, o) => { const EV = 'KXNFLGAME-26DEC27KCDEN'; const x = Object.assign({ first: 'den', den: 0.18, kc: 0.8, state: 'live', sDEN: 10, sKC: 20 }, o); const D = { c: 'DEN', n: 'Broncos', tk: EV + '-DEN', b: x.den, z: x.denSize, s: x.sDEN }; const K = { c: 'KC', n: 'Chiefs', tk: EV + '-KC', b: x.kc, z: x.kcSize, s: x.sKC }; const A = x.first === 'den' ? D : K; const Bq = x.first === 'den' ? K : D;
    const g = { lg: 'nfl', event: EV, start: x.start !== undefined ? x.start : S.now() + (x.state === 'upcoming' ? 600 : -3600), state: x.state, a: A.c, b: Bq.c, an: A.n, bn: Bq.n, at: A.tk, bt: Bq.tk, ab: A.b, aa: Math.round((A.b + 0.01) * 100) / 100, bb: Bq.b, ba: Math.round((Bq.b + 0.01) * 100) / 100, sa: x.state === 'live' ? A.s : null, sb: x.state === 'live' ? Bq.s : null, period: x.state === 'live' ? 3 : null, clock: x.state === 'live' ? 300 : null, book: null };
    if (A.z !== undefined) g.az = A.z; if (Bq.z !== undefined) g.bz = Bq.z; if (x.f10) g.f10 = x.first === 'den' ? x.f10 : [x.f10[1], x.f10[0]];
    return { t: x.t === undefined ? S.now() : x.t, games: [g], inj: [], teams: [], feeds: {} }; };
  const hold = (S, id, tk, o) => { const x = Object.assign({ entry: 0.64, target: 0.8, deadline: null, age: 1200, setup: 'nfl_dog_lead', lg: 'nfl' }, o); S.db.prepare("INSERT INTO signals (id, t, setup, lg, event, side, name, ticker, title, entry, target, deadline, status) VALUES (?, ?, ?, ?, ?, 'a', 'N', ?, 'A v B', ?, ?, ?, 'open')").run(id, S.now() - x.age, x.setup, x.lg, tk.replace(/-[A-Z0-9]+$/, ''), tk, x.entry, x.target, x.deadline); };
  const sig = (S, id) => S.db.prepare('SELECT * FROM signals WHERE id = ?').get(id);

  await check('R1 paper exits: an 81¢ bid with no contracts behind it, or of unknown size, never fills the 80¢ paper sale; three contracts bid does (+14.1¢ only then)', async () => {
    if (!sqlite) return; const S = await logger('r1size', { env: { EVERY: '1' } }); const DEN = 'KXNFLGAME-26DEC27KCDEN-DEN';
    try {
      S.app['/api/sports'] = NFL(S, { den: 0.5, kc: 0.48, denSize: 100, kcSize: 100 }); await S.run(); hold(S, 'x1', DEN);
      S.app['/api/sports'] = NFL(S, { den: 0.81, kc: 0.17, denSize: 0, kcSize: 100 }); await S.run();
      assert.strictEqual(sig(S, 'x1').status, 'open', 'zero contracts bid: nothing was sold'); assert.strictEqual(sig(S, 'x1').net, null); assert.strictEqual(sig(S, 'x1').hi, null, 'and an empty bid is not a high either');
      S.app['/api/sports'] = NFL(S, { den: 0.81, kc: 0.17 }); await S.run(); // an older build of the app: no sizes in the feed
      assert.strictEqual(sig(S, 'x1').status, 'open', 'unknown size: not counted as a fill');
      S.app['/api/sports'] = NFL(S, { den: 0.81, kc: 0.17, denSize: 3, kcSize: 100 }); await S.run();
      assert.strictEqual(sig(S, 'x1').status, 'target'); assert.strictEqual(sig(S, 'x1').net, 14.1);
      // the feeds carry the size: both compact game lists send az and bz
      assert.ok(/az: g\.a\.bidSize, bz: g\.b\.bidSize/.test(fs.readFileSync(path.join(root, 'lib', 'sports.js'), 'utf8')), 'NBA and NFL rows'); assert.ok(/az: g\.a\.bidSize, bz: g\.b\.bidSize/.test(fs.readFileSync(path.join(root, 'lib', 'ufc.js'), 'utf8')), 'UFC rows');
    } finally { S.done(); }
  });

  await check('R1 paper exits: a quote that arrives after the deadline is timed when it arrived, and a closed market waiting for its result is not a price', async () => {
    if (!sqlite) return; const S = await logger('r1late', { env: { EVERY: '1' } }); const T1 = 'KXNBAGAME-26DEC28NYKBOS-BOS'; const T2 = 'KXNBAGAME-26DEC28LALDEN-DEN';
    try {
      await S.run(); S.app['/api/sports'] = { t: S.now(), games: [], inj: [], teams: [], feeds: {} };
      // asked two seconds before the deadline, answered five seconds after it
      hold(S, 'late', T1, { entry: 0.5, target: 0.6, deadline: S.now() + 2, age: 600, setup: 'half_dog', lg: 'nba' }); S.kalshi[T1] = S.q(0.62, 0.64, 100); S.hooks.lag = 7000; await S.run(); S.hooks.lag = 0;
      const l = sig(S, 'late'); assert.notStrictEqual(l.status, 'target', 'not a target hit: the trade was over when the price was seen'); assert.strictEqual(l.status, 'deadline'); assert.strictEqual(l.exit, 0.62, 'it is the timed exit, at the bid that was really there'); assert.ok(l.exit_t >= 0);
      // closed, not yet settled: Kalshi still shows the last 99¢ bid
      hold(S, 'shut', T2, { entry: 0.5, target: 0.6, deadline: S.now() + 3000, age: 600, setup: 'half_dog', lg: 'nba' }); S.kalshi[T2] = Object.assign(S.q(0.99, 1, 100), { status: 'closed' }); await S.run();
      assert.strictEqual(sig(S, 'shut').status, 'open', 'no sale into a market that has stopped trading'); assert.strictEqual(sig(S, 'shut').hi, null);
      S.kalshi[T2] = Object.assign(S.q(0.99, 1, 100), { status: 'finalized', result: 'no' }); for (let k = 0; k < 3 && sig(S, 'shut').status === 'open'; k++) await S.run();
      assert.strictEqual(sig(S, 'shut').status, 'settled'); assert.strictEqual(sig(S, 'shut').exit, 0, 'the official result is what counts, and it went the other way');
      const q = await S.mod.kalshiQuotes([T2], S.now()); assert.strictEqual(q.got.get(T2).bid, null); assert.strictEqual(q.got.get(T2).tradable, false);
    } finally { S.done(); }
  });

  await check('R1 coverage: with 260 samples due in the same minute, every trade ends with an observation or a recorded miss (none with neither)', async () => {
    if (!sqlite) return; const S = await logger('r1due', { env: { EVERY: '1' } });
    try {
      await S.run(); S.app['/api/sports'] = { t: S.now(), games: [], inj: [], teams: [], feeds: {} };
      for (let i = 0; i < 260; i++) { const tk = 'KXNBAGAME-26DEC28G' + i + '-AAA'; hold(S, 'd' + String(i).padStart(3, '0'), tk, { entry: 0.5, target: null, age: 300, setup: 'half_dog', lg: 'nba' }); S.kalshi[tk] = S.q(0.63, 0.65, 100); }
      for (let k = 0; k < 5; k++) { S.app['/api/sports'].t = S.now(); await S.run(); }
      const c = S.db.prepare("SELECT SUM(m5 IS NOT NULL) seen, SUM(m5 IS NULL AND miss LIKE '%m5%') missed, SUM(m5 IS NULL AND (miss IS NULL OR miss NOT LIKE '%m5%')) neither FROM signals WHERE id LIKE 'd%'").get();
      assert.strictEqual(c.neither, 0, 'no trade is left with neither'); assert.strictEqual(c.seen, 240, 'two runs fall inside the 90 seconds, 120 markets each'); assert.strictEqual(c.missed, 20, 'the rest say they were missed');
      assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM signals WHERE id LIKE 'd%' AND m5 IS NOT NULL AND (m5_t < t + 300 OR m5_t > t + 390)").get().n, 0, 'and every observation was really made in its window');
    } finally { S.done(); }
  });

  await check('R2 one pre-game price: thirty seconds after the start is not pre-game, and the logger stores the price once and only reads it back (Boston 80¢ gives 62.8%, never 22.5%)', async () => {
    const start = 1798000000;
    assert.strictEqual(Core.pregame([{ t: start - 120, p: 0.8 }, { t: start + 60, p: 0.4 }], start).p, 0.8, 'the page\'s chart: a candle ending a minute after the tip is not used');
    assert.strictEqual(Core.pregame([{ t: start + 1, p: 0.4 }], start), null); assert.strictEqual(Core.pregame([{ t: start, p: 0.8 }], start).p, 0.8, 'at the start itself is the last pre-game moment');
    const pBos = Core.winProb('nba', 0.8, -6, 1, 660); assert.ok(Math.abs(pBos - 0.628) < 0.0006, 'down 0-6 with 11:00 left in the first, from 80¢: ' + pBos);
    assert.ok(Core.winProb('nba', 0.4, -6, 1, 660) < 0.3, 'and from the wrong 40¢ it would have been the other team\'s game');
    if (!sqlite) return; const S = await logger('r2pre', { env: { EVERY: '1' } }); const EV = 'KXNBAGAME-26DEC28NYKBOS'; const BOS = EV + '-BOS'; const NYK = EV + '-NYK'; const t0 = S.now() + 30;
    const g = (state, first, bos, sB, sN) => { const Bn = { c: 'BOS', n: 'Celtics', tk: BOS, b: bos, s: sB }; const N = { c: 'NYK', n: 'Knicks', tk: NYK, b: Math.round((0.98 - bos) * 100) / 100, s: sN }; const A = first === 'bos' ? Bn : N; const Bq = first === 'bos' ? N : Bn;
      return { t: S.now(), games: [{ lg: 'nba', event: EV, start: t0, state, a: A.c, b: Bq.c, an: A.n, bn: Bq.n, at: A.tk, bt: Bq.tk, ab: A.b, aa: Math.round((A.b + 0.02) * 100) / 100, bb: Bq.b, ba: Math.round((Bq.b + 0.02) * 100) / 100, az: 100, bz: 100, sa: state === 'live' ? A.s : null, sb: state === 'live' ? Bq.s : null, period: state === 'live' ? 1 : null, clock: state === 'live' ? 660 : null, book: null }], inj: [], teams: [], feeds: {} }; };
    try {
      S.app['/api/sports'] = g('upcoming', 'bos', 0.79); await S.run();                    // 30 seconds before the tip: Boston 79¢ bid, 81¢ ask
      S.app['/api/sports'] = g('upcoming', 'bos', 0.39); await S.run();                    // 30 seconds AFTER the tip, the feed still says "upcoming" and the price has already moved on a 0-6 run
      S.app['/api/sports'] = g('live', 'bos', 0.39, 0, 6); await S.run();
      const pg = S.db.prepare('SELECT * FROM pregame WHERE event = ?').get(EV); assert.ok(pg, 'stored the first time the game is seen in play'); assert.strictEqual(pg.ticker, BOS); assert.strictEqual(pg.p, 0.8, 'the last quote before the start, not the 40¢ one after it');
      S.db.prepare("INSERT INTO gsnaps (t, src, lg, event, state, a_bid, a_ask, b_bid, b_ask, a_ticker, b_ticker) VALUES (?, ?, 'nba', ?, 'upcoming', 0.2, 0.22, 0.78, 0.8, ?, ?)").run(t0 - 5, t0 - 5, EV, BOS, NYK); // a late-arriving row would now look like the newest pre-game quote
      S.app['/api/sports'] = g('live', 'nyk', 0.39, 0, 6); await S.run(); S.app['/api/sports'] = g('live', 'bos', 0.39, 0, 6); await S.run();
      const again = S.db.prepare('SELECT * FROM pregame WHERE event = ?').all(EV); assert.strictEqual(again.length, 1); assert.strictEqual(again[0].p, 0.8, 'never recomputed, whichever team is listed first'); assert.strictEqual(again[0].t, pg.t);
    } finally { S.done(); }
  });

  await check('R2 stale inputs: a games list built ten minutes ago opens no trade and fires nothing, and an out-of-order list is set aside', async () => {
    if (!sqlite) return; const S = await logger('r2stale', { env: { EVERY: '1' } });
    try {
      const start = S.now() + 100;
      S.app['/api/sports'] = NFL(S, { state: 'upcoming', den: 0.39, kc: 0.59, start }); await S.run(); S.app['/api/sports'] = NFL(S, { state: 'upcoming', den: 0.39, kc: 0.59, start }); await S.run();
      S.app['/api/sports'] = NFL(S, { den: 0.58, kc: 0.4, sDEN: 10, sKC: 7, denSize: 50, kcSize: 50, start }); await S.run();
      const crossed = (t) => { const f = NFL(S, { den: 0.62, kc: 0.35, sDEN: 10, sKC: 7, denSize: 50, kcSize: 50, t, start }); f.games[0].aa = 0.64; return f; };
      S.app['/api/sports'] = crossed(S.now() - 600); const n1 = await S.run();
      assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM signals WHERE setup = 'nfl_dog_lead'").get().n, 0, 'a ten-minute-old crossing is not a crossing'); assert.ok(n1.sportsStale, 'and the run says the list was old');
      const before = S.db.prepare('SELECT COUNT(*) n FROM gsnaps').get().n;
      S.app['/api/sports'] = crossed(S.now()); await S.run(); assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM signals WHERE setup = 'nfl_dog_lead'").get().n, 1, 'the same list, fresh, does open it');
      assert.ok(S.db.prepare('SELECT COUNT(*) n FROM gsnaps').get().n > before);
      const newest = S.now(); S.app['/api/sports'] = crossed(newest - 75); // 75 seconds old would pass on age alone, but the list used a minute ago was newer const n3 = await S.run(); assert.ok(n3.sportsStale, 'a list older than one already used is out of order');
    } finally { S.done(); }
  });

  await check('R2 flow: 599.5 seconds with another page waiting is not ten minutes (the next page takes 82% to 68.3%, under the 70% trigger)', async () => {
    const U = require(path.join(root, 'lib', 'ufc.js')); const realFetch = global.fetch; const realNow = Date.now; const T0 = 1798000000000; Date.now = () => T0;
    const iso = (ago) => new Date(T0 - ago * 1000).toISOString(); const T = (taker, usd, ago) => ({ count_fp: String(usd * 2), taker_side: taker, yes_price_dollars: '0.5', no_price_dollars: '0.5', created_time: iso(ago) });
    // side A: page one is $82,000 for and $18,000 against, its oldest trade 599.5 seconds old; page two holds $20,000 more against at 599.8 seconds
    const p1 = Array.from({ length: 1000 }, (x, i) => (i < 820 ? T('yes', 100, 10 + i * 0.5) : T('no', 100, i === 999 ? 599.5 : 420 + (i - 820))));
    const p2 = [T('no', 20000, 599.8), T('no', 1, 700)]; const tapes = { 'G1-AAA': [p1, p2], 'G2-AAA': [p1, p2] };
    global.fetch = async (u) => { u = String(u); const t = /ticker=([^&]+)/.exec(u); const c = /cursor=(\d+)/.exec(u); const pages = tapes[t ? decodeURIComponent(t[1]) : ''] || [[]]; const i = c ? Number(c[1]) : 0; return { ok: true, status: 200, json: async () => ({ trades: pages[i] || [], cursor: i + 1 < pages.length ? String(i + 1) : '' }) }; };
    try {
      const one = await U.flow({ a: { ticker: 'G1-AAA' }, b: { ticker: 'G1-BBB' } }, 600, 1); assert.strictEqual(one.m10, null, 'one page stops half a second short: no ten-minute figure'); assert.strictEqual(one.complete, false); assert.strictEqual(Math.round(one.all.a / (one.all.a + one.all.b) * 100), 82, 'what that page alone would have claimed');
      const two = await U.flow({ a: { ticker: 'G2-AAA' }, b: { ticker: 'G2-BBB' } }, 600, 4); assert.strictEqual(two.complete, true); assert.deepStrictEqual([two.m10.a, two.m10.b], [82000, 38000]);
      assert.strictEqual(Math.round(two.m10.a / (two.m10.a + two.m10.b) * 1000) / 10, 68.3);
      assert.strictEqual(B.flowSignals({ lg: 'nfl', event: 'E', state: 'upcoming', an: 'A', bn: 'B', at: 'TA', bt: 'TB', aa: 0.6, ba: 0.42, f10: [two.m10.a, two.m10.b] }, 1000).length, 0, '68.3% opens nothing');
    } finally { global.fetch = realFetch; Date.now = realNow; }
  });

  await check('R2 tennis: a ten-minute-old 40-0 is not a score, in the page\'s point feed or on the match route', async () => {
    const js = fs.readFileSync(path.join(root, 'assets', 'app.js'), 'utf8'); const m = /var feed = [\s\S]*?(?=\n  function loadFeed\(\))/.exec(js); assert.ok(m, 'point feed code not found');
    const mk = (nowMs) => new Function('Date', 'cur', m[0] + '\n return { feed: feed, feedFor: feedFor };')({ now: () => nowMs, parse: Date.parse }, {});
    const now = 1798000000000; const row = (t) => ({ k1: 'able', k2: 'baker', games: [[6, 0], [4, 0]], points: ['40', '0'], server: 1, t }); const sets = [[6, 4], [0, 0]];
    const d = { a: { name: 'A. Able' }, b: { name: 'B. Baker' }, sets: [[6, 4], [0, 0]], live: true };
    const fresh = mk(now); fresh.feed.data = { asOf: new Date(now - 5000).toISOString(), matches: [row(Math.floor(now / 1000) - 20)] }; const f1 = fresh.feedFor(d, sets);
    assert.ok(f1 && f1.ok, 'the fixture matches the feed row'); assert.deepStrictEqual(f1.points, ['40', '0'], 'twenty seconds old: used'); assert.strictEqual(f1.server, 'a');
    const old = mk(now); old.feed.data = { asOf: new Date(now - 5000).toISOString(), matches: [row(Math.floor(now / 1000) - 600)] }; const f2 = old.feedFor(d, sets);
    assert.strictEqual(f2.points, null, 'ten minutes old, in a feed fetched five seconds ago: not used'); assert.strictEqual(f2.server, null); assert.strictEqual(f2.fresh, false);
    const unstamped = mk(now); unstamped.feed.data = { asOf: new Date(now - 600000).toISOString(), matches: [row(undefined)] }; assert.strictEqual(unstamped.feedFor(d, sets).points, null, 'no time on the point: the feed\'s own age decides');
    // the route: a point score must say when it was true
    const src = fs.readFileSync(path.join(root, 'lib', 'detail.js'), 'utf8'); assert.ok(/if \(ptsRaw && \(o\.dated \|\| o\.at !== undefined\) && !ptsFresh\) \{ ptsRaw = null; if \(o\.auto\) srv = null; \}/.test(src));
    assert.ok(/dated: true, at: Number\.isFinite\(pat\) && pat > 0 \? pat : null/.test(fs.readFileSync(path.join(root, 'api', 'match.js'), 'utf8')), 'the web route always requires it');
    assert.strictEqual(require(path.join(root, 'lib', 'detail.js')).POINT_MAX_AGE, 150);
    assert.ok(/'&pts=' \+ encodeURIComponent\(cur\.autoPts\) \+ '&pat=' \+ cur\.autoAt/.test(js), 'and the page sends the point with its time');
  });

  await check('R3 right market: Polymarket outcomes are matched to teams by name (Boston 18¢, not 80¢), an unclear match gives no price, and a Dec 30 rematch is not Dec 28', async () => {
    const Sp = require(path.join(root, 'lib', 'sports.js')); const g = { a: { name: 'Celtics', full: 'Boston Celtics', code: 'BOS' }, b: { name: 'Knicks', full: 'New York Knicks', code: 'NYK' } };
    assert.deepStrictEqual(Sp.outcomeOrder(['Celtics', 'Knicks'], g), [0, 1]); assert.deepStrictEqual(Sp.outcomeOrder(['Knicks', 'Celtics'], g), [1, 0], 'listed the other way round: turned');
    assert.deepStrictEqual(Sp.outcomeOrder(['New York Knicks', 'Boston Celtics'], g), [1, 0]); const turn = (v, ix) => [v[ix[0]], v[ix[1]]]; assert.deepStrictEqual(turn([0.8, 0.18], Sp.outcomeOrder(['Knicks', 'Celtics'], g)), [0.18, 0.8], 'Boston is the 18¢ side');
    assert.strictEqual(Sp.outcomeOrder(['Yes', 'No'], g), null, 'not team names: no price at all'); assert.strictEqual(Sp.outcomeOrder(['Celtics', 'Celtics'], g), null); assert.strictEqual(Sp.outcomeOrder(['Celtics'], g), null); assert.strictEqual(Sp.outcomeOrder(null, g), null);
    assert.strictEqual(Sp.outcomeOrder(['Los Angeles Lakers', 'Los Angeles Clippers'], { a: { name: 'Lakers', full: 'Los Angeles Lakers', code: 'LAL' }, b: { name: 'Clippers', full: 'Los Angeles Clippers', code: 'LAC' } }).join(), '0,1', 'two teams from one city are told apart by name');
    const src = fs.readFileSync(path.join(root, 'lib', 'sports.js'), 'utf8');
    assert.ok(/price: turn\(prices\), bid: turn\(sell\), names: turn\(names\), matched: !!ix/.test(src), 'every Polymarket figure goes through the same turn'); assert.ok(/x\.day === day && \(has\(x, m\[2\], m\[3\]\) \|\| has\(x, m\[3\], m\[2\]\)\)/.test(src), 'a slug only matches the game on its own date');
  });

  await check('R3 right market: flow trades are keyed by market, so swapping the display order neither doubles Denver nor shuts out Kansas City', async () => {
    const g = (first, f10) => { const D = { n: 'Broncos', tk: 'E-DEN', ask: 0.42 }; const K = { n: 'Chiefs', tk: 'E-KC', ask: 0.6 }; const A = first === 'den' ? D : K; const Bq = first === 'den' ? K : D; return { lg: 'nfl', event: 'E', state: 'upcoming', an: A.n, bn: Bq.n, at: A.tk, bt: Bq.tk, aa: A.ask, ba: Bq.ask, ab: A.ask - 0.01, bb: Bq.ask - 0.01, f10: first === 'den' ? f10 : [f10[1], f10[0]] }; };
    const one = B.flowSignals(g('den', [82000, 18000]), 1000); const two = B.flowSignals(g('kc', [82000, 18000]), 1060); // the same money on Denver, listed second this time
    assert.ok(one.length > 0); assert.deepStrictEqual(two.map((x) => x.id).sort(), one.map((x) => x.id).sort(), 'the same trades, by id, whichever way round the game is listed'); assert.ok(one.every((x) => /\|E-(DEN|KC)\|/.test(x.id)), 'ids name the market: ' + one[0].id);
    const kc = B.flowSignals(g('den', [18000, 82000]), 1120); assert.ok(kc.length > 0); assert.strictEqual(kc.filter((x) => one.some((y) => y.id === x.id)).length, 0, 'money on Kansas City is a different trade, not a repeat of Denver\'s');
  });

  await check('R4 alerts: four of a phone\'s own alerts in one minute are each shown once, acknowledged only after display, and a seventh is kept for the next wake-up', async () => {
    if (!sqlite) return; const S = await logger('r4burst', { env: { EVERY: '1' } }); const phone = 'https://web.push.apple.com/QBurst';
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8'); const pm = /function pick\(all\) \{[\s\S]*?\n\}/.exec(sw); const pick = new Function(pm[0] + ' return pick;')();
    const tk = (i) => 'KXNBAGAME-26DEC28G' + i + '-AAA'; const own = (r) => r.body.notes.filter((n) => n.mine);
    try {
      await S.run(); await S.post('/subscribe', { endpoint: phone });
      for (let i = 0; i < 4; i++) { await S.post('/rules', { endpoint: phone, id: 'b' + i, ticker: tk(i), title: 'Alert ' + i, op: 'bid>=', price: 0.8 }); S.kalshi[tk(i)] = S.q(0.81, 0.83); }
      await S.run(); assert.strictEqual(S.pushes.length, 1, 'one wake-up for the four');
      const first = await S.post('/latest', { endpoint: phone, v: 2 }); assert.strictEqual(own(first).length, 4); const shown = pick(first.body.notes); assert.strictEqual(shown.filter((n) => n.mine).length, 4, 'all four are shown, not three');
      assert.strictEqual(new Set(shown.map((n) => n.id)).size, shown.length); assert.strictEqual(pick(first.body.notes.concat(first.body.notes)).length, shown.length, 'the same alert listed twice is shown once');
      assert.strictEqual(own(await S.post('/latest', { endpoint: phone, v: 2 })).length, 4, 'asking marks nothing: a wake-up that died before showing them loses none');
      await S.post('/ack', { endpoint: phone, ids: shown.map((n) => n.id) }); assert.strictEqual(own(await S.post('/latest', { endpoint: phone, v: 2 })).length, 0, 'once shown and acknowledged, never again');
      assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM jobs WHERE got IS NOT NULL').get().n, 4, 'received means displayed: exactly the four');
      // seven at once: six now, the seventh on the wake-up that the acknowledgement asks for
      for (let i = 10; i < 17; i++) { await S.post('/rules', { endpoint: phone, id: 'b' + i, ticker: tk(i), title: 'Alert ' + i, op: 'bid>=', price: 0.8 }); S.kalshi[tk(i)] = S.q(0.81, 0.83); }
      await S.run(); const pushes = S.pushes.length; const l2 = await S.post('/latest', { endpoint: phone, v: 2 }); assert.strictEqual(own(l2).length, 7); const s2 = pick(l2.body.notes).filter((n) => n.mine); assert.strictEqual(s2.length, 6);
      const ack = await S.post('/ack', { endpoint: phone, ids: s2.map((n) => n.id) }); assert.strictEqual(ack.body.left, 1, 'one still waiting'); await S.run(); assert.strictEqual(S.pushes.length, pushes + 1, 'so the phone is woken again');
      const l3 = await S.post('/latest', { endpoint: phone, v: 2 }); assert.strictEqual(own(l3).length, 1); assert.strictEqual(s2.some((n) => n.id === own(l3)[0].id), false, 'and it is the one not yet shown');
      // a phone that has not yet picked up the new service worker: being handed an alert is the acknowledgement, as before
      await S.post('/rules', { endpoint: phone, id: 'legacy', ticker: tk(30), title: 'Alert 30', op: 'bid>=', price: 0.8 }); S.kalshi[tk(30)] = S.q(0.81, 0.83); await S.run(); await S.post('/ack', { endpoint: phone, ids: [own(l3)[0].id] });
      assert.strictEqual(own(await S.post('/latest', { endpoint: phone })).length, 1); assert.strictEqual(own(await S.post('/latest', { endpoint: phone })).length, 0, 'the old worker is not handed the same alert twice');
      assert.ok(/await post\('\/ack', \{ endpoint, ids: shown \}\)/.test(sw) && sw.indexOf("post('/ack'") > sw.indexOf('showNotification(n.title'), 'the service worker acknowledges after showing, with the ids it showed');
    } finally { S.done(); }
  });

  await check('R4 alerts: a failed database batch leaves no reached rule without its alert, and a rule deleted or a phone signed out while Kalshi answers gets no push', async () => {
    if (!sqlite) return; const tk = (i) => 'KXNBAGAME-26DEC28H' + i + '-AAA';
    let S = await logger('r4batch', { env: { EVERY: '1' } }); const phone = 'https://web.push.apple.com/QBatch';
    try {
      await S.run(); await S.post('/subscribe', { endpoint: phone });
      for (let i = 0; i < 26; i++) { await S.post('/rules', { endpoint: phone, id: 'f' + String(i).padStart(2, '0'), ticker: tk(i), title: 'Alert ' + i, op: 'bid>=', price: 0.8 }); S.kalshi[tk(i)] = S.q(0.81, 0.83); }
      // one long-expired alert goes first in the same write, which is what used to push a rule's two statements into different batches
      S.db.prepare("INSERT INTO rules (id, endpoint, ticker, title, op, price, url, created) VALUES ('!aged', ?, 'KXNBAGAME-26DEC28H99-AAA', 'Old', 'bid>=', 0.8, '/#alerts', ?)").run(phone, S.now() - 5 * 86400);
      let n = 0; S.hooks.failBatch = (list) => list.some((x) => /INTO jobs/.test(x.sql)) && ++n === 2; // the second batch of reached rules fails
      await S.run().catch(() => null); S.hooks.failBatch = null;
      const c = () => ({ fired: S.db.prepare('SELECT COUNT(*) n FROM rules WHERE fired > 0').get().n, jobs: S.db.prepare("SELECT COUNT(*) n FROM jobs WHERE id LIKE 'r:%'").get().n });
      assert.strictEqual(n, 2, 'the failure was really injected'); assert.strictEqual(c().fired, c().jobs, 'reached rules and queued alerts match: ' + JSON.stringify(c())); assert.ok(c().fired >= 1 && c().fired < 26);
      assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM rules r WHERE r.fired > 0 AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id = 'r:' || r.id || ':' || r.fired)").get().n, 0, 'each reached rule has its own alert');
      await S.run(); await S.run(); assert.deepStrictEqual(c(), { fired: 26, jobs: 26 }, 'the ones that failed are reached on the next runs');
    } finally { S.done(); }
    S = await logger('r4race', { env: { EVERY: '1' } }); const p1 = 'https://web.push.apple.com/QRace1'; const p2 = 'https://web.push.apple.com/QRace2';
    try {
      await S.run(); await S.post('/subscribe', { endpoint: p1 }); await S.post('/subscribe', { endpoint: p2 });
      await S.post('/rules', { endpoint: p1, id: 'gone', ticker: tk(1), title: 'Deleted in flight', op: 'bid>=', price: 0.8 }); await S.post('/rules', { endpoint: p1, id: 'moved', ticker: tk(2), title: 'Edited in flight', op: 'bid>=', price: 0.8 });
      await S.post('/rules', { endpoint: p2, id: 'left', ticker: tk(3), title: 'Signed out in flight', op: 'bid>=', price: 0.8 }); for (const i of [1, 2, 3]) S.kalshi[tk(i)] = S.q(0.81, 0.83);
      let once = false; S.hooks.onKalshi = async () => { if (once) return; once = true; // while Kalshi is answering:
        await S.post('/rules/delete', { endpoint: p1, id: 'gone' }); await S.post('/rules', { endpoint: p1, id: 'moved', ticker: tk(2), title: 'Edited in flight', op: 'bid>=', price: 0.9 }); await S.post('/unsubscribe', { endpoint: p2 }); };
      await S.run(); S.hooks.onKalshi = null; await S.run();
      assert.strictEqual(once, true); assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM jobs WHERE id LIKE 'r:%'").get().n, 0, 'no alert queued for a deleted rule, an edited rule or a signed-out phone'); assert.strictEqual(S.pushes.length, 0, 'and no push');
      assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM rules WHERE fired > 0').get().n, 0); assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM rules WHERE endpoint = ?').get(p2).n, 0, 'signing out takes the phone\'s rules with it');
      // signed out after the alert was queued but before it was sent
      await S.post('/subscribe', { endpoint: p2 }); await S.post('/rules', { endpoint: p2, id: 'q', ticker: tk(4), title: 'Queued then left', op: 'bid>=', price: 0.8 }); S.kalshi[tk(4)] = S.q(0.81, 0.83);
      S.pushStatus = 503; await S.run(); const tried = S.pushes.length; assert.ok(tried >= 1, 'queued and attempted'); await S.post('/unsubscribe', { endpoint: p2 }); S.pushStatus = 201; for (let k = 0; k < 4; k++) await S.run();
      assert.strictEqual(S.pushes.length, tried, 'the retry is not sent to a phone that has signed out');
    } finally { S.done(); }
  });

  await check('R5 page: sale proceeds are for the contracts actually bid for, a crossed or stale book is not sized, and one team selection drives the alert sheet and the chart', () => {
    assert.deepStrictEqual(Core.sellNow(100, 0.25, 3), { can: 3, left: 97, gross: 0.75 }, 'three bid: a sale of three, not $24.65 for a hundred'); assert.deepStrictEqual(Core.sellNow(100, 0.25, 500), { can: 100, left: 0, gross: 25 }); assert.strictEqual(Core.sellNow(100, 0.25, null).can, 100, 'size not known is said so by the caller, not guessed here');
    assert.strictEqual(Core.buyable({ bid: 0.7, ask: 0.6 }).ok, false); assert.strictEqual(Core.buyable({ bid: 0.7, ask: 0.6 }).why, 'crossed');
    const js = fs.readFileSync(path.join(root, 'assets', 'app.js'), 'utf8');
    assert.ok(/var p = d\[cs\.side\]; if \(!p \|\| staleD\(d\)\) return null;/.test(js) && /if \(!book\.ok && \(cs\.mode === 'take' \|\| book\.why === 'crossed'\)\) return null;/.test(js), 'the calculator refuses a stale or crossed book');
    assert.ok(/var ex = Core\.sellNow\(x\.qty, bid, size\);/.test(js) && /if \(ex\.left > 0\) \{/.test(js), 'a held position is valued for what can be sold');
    assert.ok(/if \(freshBid && whole\) btn\('Mark sold at '/.test(js) && !/if \(has\(bid\)\) btn\('Mark sold at '/.test(js), 'no one-tap sale at an old price or for more than is bid');
    assert.ok(/var picked = cur\.event === m\.event && cs\.tk \? Core\.sideOf\(m, cs\.tk\) : null;/.test(js) && /else if \(pos && sideNow\(pos, m\) && \(!picked \|\| picked === sideNow\(pos, m\)\)\)/.test(js), 'the alert sheet opens on the team picked on the page, whatever is held');
    assert.ok(/var kSel = cs\.tk \? Core\.sideOf\(d, cs\.tk\) : null; var favA = kSel \? kSel === 'a' :/.test(js) && /calc\(cur\.d\); quoteStrip\(cur\.d\); chart\(cur\.d\); \}\)/.test(js), 'the chart follows the same pick and redraws when it changes');
    assert.ok(/var DETAIL_BOXES = \['dHead', 'dQuote',/.test(js), 'the quote strip is cleared with the rest of the page on leaving');
    assert.ok(/st\.price === undefined \|\| st\.qty === undefined \|\| st\.target === undefined \|\| st\.stop === undefined/.test(js), 'a position is not saved from a box that holds no usable number');
    assert.ok(/box\.appendChild\(el\('div', 'small', 'Read: ' \+/.test(js) && !/el\('span', 'chip', d\.read && d\.read\.title \? d\.read\.title : 'No read'\)/.test(js), 'the read is wrapping text, not a one-line chip');
  });

  await check('R5 stake: the largest affordable size is found in a few dozen fee calculations, not millions, and matches a full count', () => {
    let calls = 0; const fee = Core.takerFee; const slow = (budget, price) => { let n = Math.floor(budget / price); while (n > 0 && n * price + fee(price, n) > budget + 1e-9) n--; return n; };
    for (const [b, p] of [[50, 0.27], [50, 0.5], [1, 0.99], [0.26, 0.27], [1000, 0.01], [137.5, 0.83], [5000, 0.5]]) assert.strictEqual(Core.contractsFor(b, p, fee), slow(b, p), b + ' at ' + p);
    assert.strictEqual(Core.contractsFor(50, 0.27, fee), 176); assert.strictEqual(Core.contractsFor(0, 0.27, fee), 0); assert.strictEqual(Core.contractsFor(50, 0, fee), 0); assert.strictEqual(Core.contractsFor(NaN, 0.5, fee), 0); assert.strictEqual(Core.contractsFor(Infinity, 0.5, fee), 0);
    const counted = (b, p) => Core.contractsFor(b, p, (pp, n) => { calls++; return fee(pp, n); });
    const t0 = Date.now(); const big = counted(1000000, 0.01); const ms = Date.now() - t0; assert.ok(big > 90000000 && big * 0.01 + fee(0.01, big) <= 1000000 + 1e-6 && (big + 1) * 0.01 + fee(0.01, big + 1) > 1000000, 'a million dollars at 1¢: ' + big);
    assert.ok(calls < 200, 'fee calculations: ' + calls); assert.ok(ms < 50);
    assert.ok(/inp\.max = String\(STAKE_MAX\);/.test(fs.readFileSync(path.join(root, 'assets', 'app.js'), 'utf8')), 'and the budget box has a ceiling');
  });

  await check('R6 upgrade: a database left by the build on main gains the new tables and columns without losing a row', async () => {
    if (!sqlite) return; const S = await logger('r6up', { env: { EVERY: '1' } });
    try {
      // the logger's tables as main (d806216) made them
      S.db.exec("CREATE TABLE subs (endpoint TEXT PRIMARY KEY, t INTEGER, fails INTEGER DEFAULT 0); CREATE TABLE rules (id TEXT PRIMARY KEY, endpoint TEXT, ticker TEXT, title TEXT, op TEXT, price REAL, url TEXT, created INTEGER, fired INTEGER); CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT);"
        + "CREATE TABLE signals (id TEXT PRIMARY KEY, t INTEGER, setup TEXT, lg TEXT, event TEXT, side TEXT, name TEXT, ticker TEXT, title TEXT, url TEXT, entry REAL, target REAL, deadline INTEGER, model REAL, ctx TEXT, why TEXT, status TEXT, exit REAL, exit_t INTEGER, net REAL, hi REAL, lo REAL, last REAL, m5 REAL, m15 REAL);"
        + "CREATE TABLE gsnaps (t INTEGER, lg TEXT, event TEXT, state TEXT, a TEXT, b TEXT, a_bid REAL, a_ask REAL, b_bid REAL, b_ask REAL, a_score INTEGER, b_score INTEGER, period INTEGER, clock INTEGER, book REAL);");
      S.db.prepare("INSERT INTO subs (endpoint, t) VALUES ('https://web.push.apple.com/QOld', 1)").run(); S.db.prepare("INSERT INTO rules (id, endpoint, ticker, title, op, price, created) VALUES ('old', 'https://web.push.apple.com/QOld', 'KXNBAGAME-26DEC28G1-AAA', 'Old alert', 'bid>=', 0.8, ?)").run(S.now());
      S.db.prepare("INSERT INTO signals (id, t, setup, lg, event, side, name, ticker, title, entry, status) VALUES ('olds', ?, 'half_dog', 'nba', 'KXNBAGAME-26DEC28G1', 'a', 'N', 'KXNBAGAME-26DEC28G1-AAA', 'A v B', 0.5, 'open')").run(S.now() - 100);
      S.kalshi['KXNBAGAME-26DEC28G1-AAA'] = S.q(0.81, 0.83); await S.run(); await S.run();
      const cols = (t) => S.db.prepare('PRAGMA table_info(' + t + ')').all().map((c) => c.name);
      for (const c of ['m5_t', 'm15_t', 'miss', 'seen']) assert.ok(cols('signals').indexOf(c) >= 0, 'signals.' + c); for (const c of ['a_ticker', 'b_ticker', 'src']) assert.ok(cols('gsnaps').indexOf(c) >= 0, 'gsnaps.' + c);
      assert.ok(cols('rules').indexOf('checked') >= 0); assert.ok(cols('jobs').indexOf('got') >= 0); assert.deepStrictEqual(cols('pregame'), ['event', 'ticker', 'p', 't']);
      assert.strictEqual(S.db.prepare("SELECT fired FROM rules WHERE id = 'old'").get().fired > 0, true, 'an alert saved before the upgrade still fires'); assert.strictEqual(S.pushes.length, 1); assert.strictEqual(sig(S, 'olds').status, 'open', 'and an open paper trade is still there');
    } finally { S.done(); }
  });

  console.log(results.join('\n')); console.log(process.exitCode ? '\nSome review checks failed.' : '\nAll review checks passed.');
})();
