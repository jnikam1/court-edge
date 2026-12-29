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
  const env = Object.assign({ APP_URL: 'https://app.test', DB: { prepare: (sql) => { const x = st(sql, []); if (hooks.failRun && hooks.failRun(sql)) x.run = async () => { throw new Error('D1_ERROR: storage temporarily unavailable'); }; return x; }, batch: async (list) => { if (hooks.failBatch && hooks.failBatch(list)) throw new Error('D1 batch failed'); db.exec('BEGIN'); try { const out = list.map((x) => x.go()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } } }, o.env || {});
  const mod = await import(path.join(root, 'worker/src/index.js') + '?' + tag); const worker = mod.default;
  const S = { db, env, mod, worker, hooks, clock: o.start || 1798000200000, app: {}, kalshi: {}, kalshiDown: false, pushStatus: 201, pushes: [], calls: [] };
  const realFetch = global.fetch; const realNow = Date.now;
  global.fetch = async (u) => { u = String(u); S.calls.push(u);
    if (u.indexOf('app.test') >= 0) { const k = Object.keys(S.app).find((x) => u.indexOf(x) >= 0); return { ok: true, status: 200, json: async () => (k ? S.app[k] : {}) }; }
    if (u.indexOf('kalshi.com') >= 0 && u.indexOf('/markets?') >= 0) { if (hooks.onKalshi) await hooks.onKalshi(u); if (hooks.lag) S.clock += hooks.lag; if (S.kalshiDown || (hooks.kalshiFail && hooks.kalshiFail(u))) return { ok: false, status: 503, json: async () => ({}) };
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
      S.pushStatus = 201; await S.run(); assert.strictEqual(S.pushes.length, 2, 'sent again a minute later');
      const j2 = S.db.prepare("SELECT * FROM jobs WHERE note IS NOT NULL").get(); assert.ok(j2.sent > 0 && j2.done === null && j2.got === null, 'the push service took the wake-up; the alert itself is not delivered until the phone says it showed it');
      const mine = (await S.post('/latest', { endpoint: phone, v: 2 })).body.notes; assert.strictEqual(mine.filter((x) => x.kind === 'price').length, 1); assert.ok(mine[0].mine && /81¢ bid/.test(mine[0].body));
      await S.post('/ack', { endpoint: phone, ids: [mine[0].id] }); assert.ok(S.db.prepare("SELECT done FROM jobs WHERE note IS NOT NULL").get().done > 0);
      for (let k = 0; k < 14; k++) await S.run(); assert.strictEqual(S.pushes.length, 2, 'and not again once delivered'); assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM jobs WHERE note IS NOT NULL").get().n, 1, 'one alert, one job');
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
    const late = B.manage(s, { bid: 0.75, ask: 0.77, size: 30, at: 1200 }, 1200); assert.strictEqual(late.status, 'missed'); assert.strictEqual(late.exit, null); assert.strictEqual(late.net, null); assert.strictEqual(late.m15, undefined); assert.strictEqual(late.miss, 'm5,m15,exit:late');
    // a target reached only by a quote from after the deadline does not count
    const tg = { t: 0, setup: 'score_follow', entry: 0.5, target: 0.6, deadline: 360 };
    assert.strictEqual(B.manage(tg, { bid: 0.62, ask: 0.64, size: 50, at: 1200 }, 1200).status, 'missed'); assert.strictEqual(B.manage(tg, { bid: 0.62, ask: 0.64, size: 50, at: 300 }, 300).status, 'target', 'in time, it does');
    // the quote's own time decides, not when we happened to run
    assert.strictEqual(B.manage(sig, { bid: 0.55, ask: 0.57, size: 25, at: 880 }, 905).status, undefined, 'a quote from before the deadline does not close it');
    assert.strictEqual(B.manage(sig, { bid: 0.55, ask: 0.57, size: 25, at: 905 }, 905).status, 'deadline');
    const samp = B.manage({ t: 0, setup: 'ufc_fav', entry: 0.6, deadline: null }, { bid: 0.61, ask: 0.63, size: 25, at: 310 }, 315); assert.strictEqual(samp.m5, 0.61); assert.strictEqual(samp.m5_t, 310);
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
    assert.strictEqual(B.MODEL_VERSION, Core.MODEL_VERSION); assert.ok(/^score-\d{4}-\d{2}-\d{2}(\.\d+)?$/.test(Core.MODEL_VERSION));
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
    { const sp = fs.readFileSync(path.join(root, 'lib', 'sports.js'), 'utf8'); assert.ok(/const pg = core\.pregame\(\(d\.candlesticks \|\| \[\]\)\.map/.test(sp) && /const pq = live \? await pregameQuote\(L, g\) : undefined;/.test(sp) && !/core\.pregame\(path\.map/.test(sp), 'the server uses it'); } assert.ok(/core\.pregame\(mine, g\.start \|\| null\)/.test(fs.readFileSync(path.join(root, 'worker', 'src', 'index.js'), 'utf8')), 'the logger uses it');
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
    assert.strictEqual(sf.n, 4, 'four scored'); assert.strictEqual(sf.avg, -1); assert.deepStrictEqual(sf.out, { target: 1, targetLost: 0, settledWon: 0, settledLost: 0, settledOther: 0, timeoutUp: 1, timeoutDown: 1, cancelled: 1, missed: 1, void: 1, flagged: 0 }); assert.strictEqual(sf.open, 1); assert.strictEqual(sf.won, 2, 'won is trades that made money: the target at +6 and the timeout at +2'); assert.strictEqual(sf.lost, 2);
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
    const claim = (R, J) => new Function('R', 'saveR', grab(/function claimRules\(journal\) \{[\s\S]*?\n  \}/) + ' return claimRules;')(R, () => {})(J);
    const posT = Object.assign({ t: 1000, status: 'open' }, pos); legacy.forEach((r) => { r.created = 1002; }); legacy.push({ id: 'L4', event: 'E', ticker: 'E-A', op: 'bid>=', price: 0.8, created: 5000 });
    claim(legacy, [posT]);
    assert.deepStrictEqual(mk(legacy)(pos).map((r) => r.id), ['L1'], 'alerts from before tagging: only the one at exactly the position\'s level, on its market');
    assert.strictEqual(legacy.find((r) => r.id === 'L4').pos, null, 'an alert you set yourself an hour later at the very same price is yours, not the position\'s');
    assert.deepStrictEqual(mk([{ id: 'M', pos: null, event: 'E', ticker: 'E-A', op: 'bid>=', price: 0.8 }])(pos), [], 'and one marked as yours is never taken, whatever its price');
    assert.ok(/var close = function \(status, exit, quoteAt\) \{[\s\S]{0,2400}?var left = dropOwn\(y\);/.test(js) && /var dropOwn = function \(y\) \{[^\n]*ownAll\(y\)\.forEach\(function \(r\) \{ if \(dropRule\(r\.id\) === false\) bad\+\+; \}\);/.test(js) && /var ownAll = function \(y\) \{ return typeof posAll === 'function' \? posAll\(y\) : posRules\(y\); \};/.test(js) && /function posAll\(x\) \{ return R\.filter\(function \(r\) \{ return !r\.retire && r\.pos !== null && r\.pos !== undefined && r\.pos === x\.id; \}\); \}/.test(js) && /var rules = posRules\(x\);/.test(js), 'closing a position removes only those'); // marker updated three times: close() looks the position up again and checks the write was kept; (1f3f333 follow-up) it reads the position's alerts again from storage at the tap, through dropOwn; (420cb5b follow-up) dropOwn now takes every alert the position made, the ones already reached on this screen included (posAll), still chosen by ownership and nothing else
    assert.ok(!/r\.event === x\.event && r\.side === x\.side && \(r\.op === 'bid>=' \|\| r\.op === 'bid<='\)/.test(js), 'the old "every sell alert on this side" sweep is gone');
    // paused stays paused
    assert.ok(/r = changeRule\(edit\.id, function \(x\) \{/.test(js) && /var want = !!r && !r\.fired && !r\.paused && !r\.retire;/.test(js), 'editing keeps the same alert and does not send a paused one'); // marker updated (420cb5b follow-up): an alert that is being removed is not sent either assert.ok(!/if \(edit\) dropRule\(edit\.id\); var r = addRule/.test(js));
    assert.ok(/if \(!want && !\(x && !x\.fired\)\) \{[^\n]*return; \}[^\n]*\n\s*if \(r\.remote\) \{ r\.remote = false; ch = true; \} syncRule\(r\.id\); \}\);/.test(js), 'a paused alert found armed on the logger is disarmed there');
    assert.ok(/if \(r\) \{ if \(Math\.abs\(r\.price - o\[1\]\) > 1e-9 && !changeRule\(r\.id, function \(y\) \{ y\.price = o\[1\]; y\.created = nowS\(\); \}\)\) lost\.push\(o\[2\]\); return; \}/.test(js), 'changing a level keeps a paused alert paused'); // (the same call; its answer is now read, so an alert the device did not keep is reported)
    // freshness: a list that failed to refresh keeps its age, and a market gone from a complete list is dropped
    const D = { now }; const Q = { by: {}, at: {}, seen: {} }; const leagueOf = (ev) => (/^KXNBA/.test(ev) ? 'nba' : /^KXNFL/.test(ev) ? 'nfl' : null);
    const fx = new Function('Q', 'leagueOf', 'Date', 'Core', 'var QUOTE_MAX = 90000;' + [grab(/var feedOf = function \(ev\) \{.*?\};/), grab(/var freshQ = function \(ev\) \{.*?\};/), grab(/function takeList\(feed, list, asOf\) \{[\s\S]*?\n  \}/)].join('\n') + ' return { takeList: takeList, freshQ: freshQ };')(Q, leagueOf, { now: () => D.now }, require('../assets/core.js')); // (takeList reads the list's own time through the shared rules now, so the harness hands them in)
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
    assert.ok(/price: turn\(raw\.prices\), bid: turn\(raw\.sell\), names: turn\(raw\.names\), matched: !!ix/.test(src), 'every Polymarket figure goes through the same turn'); assert.ok(/x\.day === day && \(has\(x, m\[2\], m\[3\]\) \|\| has\(x, m\[3\], m\[2\]\)\)/.test(src), 'a slug only matches the game on its own date');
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
      assert.ok(/if \(endpoint && shown\.length\) await ack\(shown\);/.test(sw) && /const res = await post\('\/ack', \{ endpoint, ids \}\);/.test(sw) && sw.indexOf('await ack(shown)') > sw.indexOf('showNotification(n.title'), 'the service worker acknowledges after showing, with the ids it showed'); // marker updated (935881e follow-up): the acknowledgement goes through ack(), which tries up to three times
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
      // Since the 324f131 follow-up the crossing is recorded for every rule in one transaction and the alerts are queued
      // in a second one that is picked up again after a failure. So the write that is made to fail here is the queueing,
      // and what is checked is that no reached rule is left without its alert once the next run has gone by, even though
      // the price has fallen back by then. (Before, a failed page left its rules armed, to be reached again "next
      // minute", which only worked if the price was still there.)
      let n = 0; S.hooks.failBatch = (list) => list.some((x) => /INTO jobs/.test(x.sql)) && ++n === 1; // the queueing of the reached rules fails
      await S.run().catch(() => null); S.hooks.failBatch = null;
      const c = () => ({ fired: S.db.prepare('SELECT COUNT(*) n FROM rules WHERE fired > 0').get().n, jobs: S.db.prepare("SELECT COUNT(*) n FROM jobs WHERE id LIKE 'r:%'").get().n });
      assert.strictEqual(n, 1, 'the failure was really injected'); assert.deepStrictEqual(c(), { fired: 26, jobs: 0 }, 'every crossing is on record, and nothing is queued yet: ' + JSON.stringify(c()));
      for (let i = 0; i < 26; i++) S.kalshi[tk(i)] = S.q(0.53, 0.55); // the price has gone by the next minute
      await S.run(); assert.deepStrictEqual(c(), { fired: 26, jobs: 26 }, 'the alerts that could not be queued are queued on the next run');
      assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM rules r WHERE r.fired > 0 AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id = 'r:' || r.id || ':' || r.fired)").get().n, 0, 'each reached rule has its own alert');
      await S.run(); assert.deepStrictEqual(c(), { fired: 26, jobs: 26 }, 'and none is queued twice');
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
    assert.ok(/var depth = v !== 'kalshi' \? 'none' : !has\(sq\.size\) \? 'unknown' : sq\.size >= x\.qty \? 'whole' : 'part';/.test(js) && /if \(sale\.depth === 'part'\) \{ line\('verdict', 'only ' \+ sale\.can/.test(js), 'a held position is valued for what can be sold');
    assert.ok(/if \(freshBid && whole\) \{ var soldB = btn\('Mark sold at '/.test(js) && !/if \(has\(bid\)\) (\{ var soldB = )?btn\('Mark sold at '/.test(js), 'no one-tap sale at an old price or for more than is bid');
    assert.ok(/var picked = cur\.event === m\.event && cs\.tk \? Core\.sideOf\(m, cs\.tk\) : null;/.test(js) && /else if \(pos && sideNow\(pos, m\) && \(!picked \|\| picked === sideNow\(pos, m\)\)\)/.test(js), 'the alert sheet opens on the team picked on the page, whatever is held');
    assert.ok(/var kSel = cs\.tk \? Core\.sideOf\(d, cs\.tk\) : null; var favA = kSel \? kSel === 'a' :/.test(js) && /calc\(cur\.d\); quoteStrip\(cur\.d\); chart\(cur\.d\); if \(cur\.kind === 'game'\) gHead\(cur\.d\); else head\(cur\.d\); \}\)/.test(js), 'the chart follows the same pick and redraws when it changes');
    assert.ok(/var DETAIL_BOXES = \['dHead', 'dQuote',/.test(js), 'the quote strip is cleared with the rest of the page on leaving');
    assert.ok(/if \(!has\(st\.price\) \|\| !has\(st\.qty\) \|\| !\(st\.price >= 0\.01 && st\.price <= 0\.99\) \|\| !\(st\.qty >= 1\) \|\| Math\.floor\(st\.qty\) !== st\.qty\) return null;/.test(js) && /if \(!rec \|\| st\.target === undefined \|\| st\.stop === undefined\) \{ say\('Check the numbers'/.test(js), 'a position is not saved from a box that holds no usable number'); // (the test of the boxes moved into recordOf, which the total on the sheet and Save both use)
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
      assert.ok(cols('rules').indexOf('checked') >= 0); assert.ok(cols('jobs').indexOf('got') >= 0); assert.deepStrictEqual(cols('pregame'), ['event', 'ticker', 'p', 't', 'start', 'src', 'fixed']);
      assert.strictEqual(S.db.prepare("SELECT fired FROM rules WHERE id = 'old'").get().fired > 0, true, 'an alert saved before the upgrade still fires'); assert.strictEqual(S.pushes.length, 1); assert.strictEqual(sig(S, 'olds').status, 'open', 'and an open paper trade is still there');
    } finally { S.done(); }
  });

  // ------------------------------------------------------------------ third review (PR #1 at 032b329)
  const jsApp = fs.readFileSync(path.join(root, 'assets', 'app.js'), 'utf8'); const cut = (from, to) => { const i = jsApp.indexOf(from); const j = jsApp.indexOf(to, i + 1); assert.ok(i >= 0 && j > i, 'page code not found: ' + from); return jsApp.slice(i, j); };
  const tick2 = () => new Promise((r) => setImmediate(r)); const settle = async () => { for (let k = 0; k < 6; k++) await tick2(); };

  await check('T1 six-minute exit: a score-follow trade is saved with its deadline and closed at it (−11.5¢ at minute six, not +16.9¢ on a rally in minute seven)', async () => {
    if (!sqlite) return; const S = await logger('t1six', { env: { EVERY: '1' } }); const EV = 'KXNBAGAME-26DEC28BOSNYK'; const BOS = EV + '-BOS';
    const g = (o) => Object.assign({ lg: 'nba', event: EV, start: 0, state: 'live', a: 'BOS', b: 'NYK', an: 'Celtics', bn: 'Knicks', at: BOS, bt: EV + '-NYK', ab: 0.49, aa: 0.51, bb: 0.49, ba: 0.51, az: 100, bz: 100, sa: 93, sb: 90, period: 4, clock: 215, book: null }, o);
    const feed = async (row, mins) => { S.app['/api/sports'] = { t: S.now(), games: [row], inj: [], teams: [], feeds: {} }; const n = await S.run(mins); assert.ok(!n.brainError, n.brainError); return n; };
    try {
      const start = S.now() + 60; await feed(g({ start, state: 'upcoming', sa: null, sb: null, period: null, clock: null }), 100);   // an even game before the tip
      await feed(g({ start, sa: 90, clock: 245 }));                                                                                       // 90-90 late in the fourth
      const t0 = S.now(); await feed(g({ start }));                                                                                       // 93-90: the model moves, the price has not
      const get = () => S.db.prepare("SELECT * FROM signals WHERE setup = 'score_follow'").get(); const opened = get();
      assert.ok(opened, 'the trade is opened'); assert.strictEqual(opened.entry, 0.51); assert.strictEqual(opened.target, 0.7); assert.strictEqual(opened.deadline, t0 + 360, 'saved with the six minutes its plan describes'); assert.ok(/after 6 minutes/.test(opened.why));
      for (let i = 1; i <= 7; i++) { const bid = i === 7 ? 0.8 : i === 6 ? 0.43 : 0.48; S.kalshi[BOS] = S.q(bid, bid + 0.02, 100); await feed(g({ start, clock: 215 - 25 * i, ab: bid, aa: Math.round((bid + 0.02) * 100) / 100, bb: Math.round((0.98 - bid) * 100) / 100, ba: Math.round((1 - bid) * 100) / 100 })); }
      const done = get(); assert.strictEqual(done.status, 'deadline'); assert.strictEqual(done.exit, 0.43); assert.strictEqual(done.exit_t, t0 + 360); assert.strictEqual(done.net, -11.5, 'the loss at minute six stands; the 80¢ bid a minute later is not its');
    } finally { S.done(); }
  });

  await check('T1 deadlines: every timed setup takes its deadline from one table, and a plan is refused at the door without it (or with a crossed quote, or no ask)', () => {
    const now = 5000; const timed = Object.keys(B.SETUPS).filter((k) => B.SETUPS[k].life); assert.deepStrictEqual(timed.slice().sort(), ['injury_news', 'nba_recovery', 'nfl_flow', 'score_follow', 'tennis_reprice', 'ufc_flow', 'whale_add']);
    for (const k of Object.keys(B.SETUPS)) assert.strictEqual(B.exitBy(k, now), B.SETUPS[k].life ? now + B.SETUPS[k].life : null, k);
    assert.strictEqual(B.exitBy('score_follow', now), now + 360); assert.strictEqual(B.exitBy('nfl_dog_lead', now), null);
    // every generator's output passes the gate, with the deadline its setup calls for
    const nba = { lg: 'nba', event: 'N', state: 'live', a: 'BOS', b: 'NYK', an: 'Celtics', bn: 'Knicks', at: 'N-BOS', bt: 'N-NYK', ab: 0.49, aa: 0.51, bb: 0.49, ba: 0.51, sa: 93, sb: 90, period: 4, clock: 215 };
    const made = [].concat(
      B.gameSignals(nba, { t: now - 60, a_bid: 0.49, a_ask: 0.51, b_bid: 0.49, b_ask: 0.51, a_score: 90, b_score: 90, period: 4, clock: 245 }, 0.5, now),
      B.gameSignals({ lg: 'nba', event: 'R', state: 'live', a: 'SAS', b: 'MEM', an: 'Spurs', bn: 'Grizzlies', at: 'R-SAS', bt: 'R-MEM', ab: 0.29, aa: 0.3, bb: 0.7, ba: 0.71, sa: 30, sb: 38, period: 2, clock: 600 }, null, 0.71, now),
      B.gameSignals({ lg: 'nfl', event: 'F', state: 'live', a: 'DEN', b: 'KC', an: 'Broncos', bn: 'Chiefs', at: 'F-DEN', bt: 'F-KC', ab: 0.62, aa: 0.64, bb: 0.35, ba: 0.37, sa: 10, sb: 7, period: 3, clock: 500 }, { t: now - 60, a_bid: 0.58, a_ask: 0.6, b_bid: 0.39, b_ask: 0.41, a_score: 10, b_score: 7, period: 3, clock: 560 }, 0.4, now),
      B.flowSignals({ lg: 'nfl', event: 'F', state: 'upcoming', an: 'Broncos', bn: 'Chiefs', at: 'F-DEN', bt: 'F-KC', ab: 0.59, aa: 0.6, bb: 0.4, ba: 0.42, f10: [82000, 18000] }, now),
      B.fightSignals({ lg: 'ufc', event: 'U', state: 'upcoming', an: 'A', bn: 'B', at: 'U-A', bt: 'U-B', ab: 0.66, aa: 0.67, bb: 0.33, ba: 0.34 }, now));
    const setups = [...new Set(made.map((x) => x.setup))].sort(); assert.deepStrictEqual(setups, ['nba_recovery', 'nfl_dog_lead', 'nfl_flow', 'nfl_flow_hold', 'score_follow', 'ufc_fav'], 'the fixtures cover these: ' + setups);
    for (const f of made) { assert.strictEqual(B.entryCheck(f, now), null, f.setup); assert.strictEqual(f.deadline, B.exitBy(f.setup, now), f.setup + ' deadline'); }
    const sf = made.find((x) => x.setup === 'score_follow'); assert.strictEqual(sf.deadline, now + 360);
    assert.strictEqual(B.entryCheck(Object.assign({}, sf, { deadline: undefined }), now), 'timed setup without its deadline'); assert.strictEqual(B.entryCheck(Object.assign({}, sf, { deadline: null }), now), 'timed setup without its deadline');
    assert.strictEqual(B.entryCheck(Object.assign({}, sf, { deadline: now + 3600 }), now), 'timed setup without its deadline', 'nor with somebody else\'s');
    const hold = made.find((x) => x.setup === 'nfl_dog_lead'); assert.strictEqual(B.entryCheck(Object.assign({}, hold, { deadline: now + 60 }), now), 'held setup with a deadline');
    assert.strictEqual(B.entryCheck(Object.assign({}, hold, { quote: { bid: 0.68, ask: 0.64 } }), now), 'crossed quote'); assert.strictEqual(B.entryCheck(Object.assign({}, hold, { quote: { bid: 0.6, ask: null } }), now), 'no ask'); assert.strictEqual(B.entryCheck(Object.assign({}, hold, { quote: undefined }), now), 'no ask');
    assert.strictEqual(B.entryCheck(Object.assign({}, hold, { quote: { bid: 0.6, ask: 0.7 } }), now), 'entry is not the ask'); assert.strictEqual(B.entryCheck(Object.assign({}, hold, { setup: 'made_up' }), now), 'unknown setup');
    assert.strictEqual(B.entryCheck({ setup: 'whale_add', entry: 0.6, deadline: now + 3600 }, now), null, 'a whale add follows a mark, and says so'); assert.strictEqual(B.SETUPS.whale_add.mark, true);
    // nothing in the engine sets a deadline by hand any more
    const src = fs.readFileSync(path.join(root, 'worker', 'src', 'brain.js'), 'utf8') + fs.readFileSync(path.join(root, 'worker', 'src', 'index.js'), 'utf8'); assert.strictEqual((src.match(/deadline: now \+/g) || []).length, 0, 'every deadline comes from exitBy');
  });

  await check('T2 no code hides in a comment: no line of the app ends a // comment with a property or a call that was meant to run', () => {
    // The six-minute deadline was lost to exactly this: "target, // a note deadline: now + 6 * 60," on one line.
    const files = ['worker/src/brain.js', 'worker/src/index.js', 'assets/core.js', 'assets/app.js', 'sw.js', 'lib/sports.js', 'lib/ufc.js', 'lib/detail.js', 'lib/scan.js', 'lib/model.js', 'lib/kalshi.js', 'api/match.js', 'api/sports.js']; const bad = [];
    const comment = (line) => { let q = null; for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; } if (c === '\'' || c === '"' || c === '`') { q = c; continue; }
      if (c === '/' && line[i + 1] === '/' && line[i - 1] !== ':' ) return line.slice(i + 2); } return null; };
    for (const f of files) { if (!fs.existsSync(path.join(root, f))) continue; fs.readFileSync(path.join(root, f), 'utf8').split('\n').forEach((line, n) => { const c = comment(line); if (c === null || line.trim().indexOf('//') === 0) return;
      if (/\b[a-z_][A-Za-z0-9_]*: (now\b|exitBy\(|null\b|true\b|false\b|[0-9]|[a-z_][A-Za-z0-9_.]*\()[^.]*[,;({]\s*$/.test(c) || /\)\s*;\s*[a-z_][A-Za-z0-9_.]*\(.*\)\s*;?\s*$/.test(c)) bad.push(f + ':' + (n + 1)); }); }
    assert.deepStrictEqual(bad, [], 'a trailing comment that ends in live-looking code: ' + bad.join(', '));
    assert.ok(/target, \/\/ [^\n]*deadline: now \+ 6 \* 60,\s*$/m.test('      target, // this market, its own score first deadline: now + 6 * 60,') && /\b[a-z_][A-Za-z0-9_]*: (now\b|exitBy\(|null\b|true\b|false\b|[0-9]|[a-z_][A-Za-z0-9_.]*\()[^.]*[,;({]\s*$/.test(comment('      target, // this market, its own score first deadline: now + 6 * 60,')), 'the rule catches the line that caused it');
  });

  await check('T3 entries and exits: a crossed quote opens nothing and tells nobody, and a timed exit on a bid of unknown depth is not booked (+14.3¢ only with size behind it)', async () => {
    if (!sqlite) return; const EV = 'KXNFLGAME-26DEC27KCDEN'; const DEN = EV + '-DEN'; const phone = 'https://web.push.apple.com/QCross';
    for (const crossed of [false, true]) {
      const S = await logger('t3x' + crossed, { env: { EVERY: '1' } });
      try {
        await S.run(); await S.post('/subscribe', { endpoint: phone, research: true }); const start = S.now() + 100; // setup alerts are research: this phone has asked for them
        S.app['/api/sports'] = NFL(S, { state: 'upcoming', den: 0.44, kc: 0.54, start, denSize: 50, kcSize: 50 }); await S.run(); S.app['/api/sports'] = NFL(S, { state: 'upcoming', den: 0.44, kc: 0.54, start, denSize: 50, kcSize: 50 }); await S.run();
        S.app['/api/sports'] = NFL(S, { den: 0.6, kc: 0.39, sDEN: 10, sKC: 7, denSize: 50, kcSize: 50, start }); await S.run();
        const f = NFL(S, { den: crossed ? 0.68 : 0.63, kc: 0.35, sDEN: 10, sKC: 7, denSize: 50, kcSize: 50, start }); f.games[0].aa = 0.64; S.app['/api/sports'] = f; const n = await S.run();
        const rows = S.db.prepare("SELECT * FROM signals WHERE setup = 'nfl_dog_lead'").all();
        if (crossed) { assert.strictEqual(rows.length, 0, 'a 68¢ bid over a 64¢ ask is not a market to enter'); assert.strictEqual(S.pushes.length, 0, 'and no phone is told'); assert.deepStrictEqual(n.signals.refused, { 'crossed quote': 1 }, 'the run says what it turned away'); }
        else { assert.strictEqual(rows.length, 1); assert.strictEqual(rows[0].entry, 0.64); assert.strictEqual(S.pushes.length, 1, 'the same crossing with a real book does open and notify'); assert.strictEqual(n.signals.refused, undefined); }
      } finally { S.done(); }
    }
    for (const kind of ['unknown', 'zero', 'two']) {
      const S = await logger('t3d' + kind, { env: { EVERY: '1' } });
      try {
        await S.run(); S.app['/api/sports'] = { t: S.now(), games: [], inj: [], teams: [], feeds: {} }; const due = S.now();
        hold(S, 'e', DEN, { entry: 0.64, target: null, deadline: due, age: 900, setup: 'nfl_flow', lg: 'nfl' }); const q = S.q(0.81, 0.82, kind === 'zero' ? 0 : 2); if (kind === 'unknown') delete q.yes_bid_size_fp; S.kalshi[DEN] = q;
        for (let k = 0; k < 3; k++) { S.app['/api/sports'].t = S.now(); await S.run(); }
        const r = sig(S, 'e');
        if (kind === 'two') { assert.strictEqual(r.status, 'deadline'); assert.strictEqual(r.exit, 0.81); assert.strictEqual(r.net, 14.3); assert.strictEqual(r.m15, 0.81); }
        else { assert.strictEqual(r.status, 'missed', kind); assert.strictEqual(r.exit, null); assert.strictEqual(r.net, null); assert.strictEqual(r.m15, null, 'not a sample either'); assert.ok(new RegExp('exit:' + (kind === 'zero' ? 'empty' : 'nosize')).test(r.miss), r.miss); assert.strictEqual(r.last, kind === 'unknown' ? 0.81 : null, 'an unknown-depth bid is still shown as the last mark'); }
      } finally { S.done(); }
    }
  });

  await check('T4 Polymarket: the cached answer is matched to the teams on every read, so a flipped display order cannot hand Denver the other team\'s bid (18¢ stays 18¢)', async () => {
    const Sp = require(path.join(root, 'lib', 'sports.js')); const realFetch = global.fetch; let asks = 0;
    global.fetch = async (u) => { u = String(u); if (u.indexOf('gamma-api.polymarket.com') >= 0) { asks++; return { ok: true, status: 200, json: async () => [{ title: 'Chiefs vs. Broncos', markets: [{ sportsMarketType: 'moneyline', outcomes: '["Chiefs","Broncos"]', outcomePrices: '["0.81","0.19"]', bestBid: 0.81, bestAsk: 0.82, conditionId: '0xpm', volume: '1000' }] }] }; } return { ok: true, status: 200, json: async () => ({}) }; };
    try {
      const L = Sp.LEAGUES.nfl; const den = { code: 'DEN', name: 'Broncos', full: 'Denver Broncos' }; const kc = { code: 'KC', name: 'Chiefs', full: 'Kansas City Chiefs' }; const ev = 'KXNFLGAME-26DEC27T4CACHE';
      const one = await Sp.polyGame(L, { event: ev, day: '20261227', a: den, b: kc }); assert.deepStrictEqual(one.bid, [0.18, 0.81], 'Denver first: Denver sells at 18¢'); assert.deepStrictEqual(one.price, [0.19, 0.81]); assert.ok(one.at > 0, 'and it says when Polymarket answered');
      const two = await Sp.polyGame(L, { event: ev, day: '20261227', a: kc, b: den }); assert.strictEqual(asks, 1, 'the second read is served from the cache'); assert.deepStrictEqual(two.bid, [0.81, 0.18], 'Kansas City first now: Denver is still the 18¢ side'); assert.deepStrictEqual(two.names, ['Chiefs', 'Broncos']); assert.strictEqual(two.at, one.at, 'the time is Polymarket\'s, not this read\'s');
      const odd = await Sp.polyGame(L, { event: ev, day: '20261227', a: { code: 'NE', name: 'Patriots', full: 'New England Patriots' }, b: den }); assert.strictEqual(odd.bid, null, 'a team the answer does not name gets no price'); assert.strictEqual(odd.matched, false);
      // the page keeps that time, and the Positions tab judges freshness by it
      assert.ok(/var own = pm \? Core\.stampMs\(pm\.at\) : null; var pat = own !== null \? \(at \? Math\.min\(at, own\) : Math\.min\(got, own\)\) : at;/.test(jsApp) && /Q\.pm\[ev\] = \{ cond: cond, bid: pm && pm\.bid \? pm\.bid : null, a: ta, b: tb, t: pat, got: got,/.test(jsApp), 'a held Polymarket quote is stamped with its own time');
      assert.ok(!/Q\.pm\[ev\] = \{[^}]*t: Date\.now\(\) \}/.test(jsApp), 'never with the time it happened to arrive');
    } finally { global.fetch = realFetch; }
  });

  await check('T5 one pre-game input: the server reads it from Kalshi\'s own history by one rule, and the logger stores the figure it is sent (65/67 then 76/84 is 80¢ for both, never 66¢ for one)', async () => {
    const Sp = require(path.join(root, 'lib', 'sports.js')); const realFetch = global.fetch; const realNow = Date.now; let candles = []; let asked = 0; let clock = 0; Date.now = () => clock;
    global.fetch = async (u) => { u = String(u); if (u.indexOf('/candlesticks') >= 0) { asked++; return { ok: true, status: 200, json: async () => ({ candlesticks: candles }) }; } return { ok: true, status: 200, json: async () => ({}) }; };
    const c = (t, bid, ask) => ({ end_period_ts: t, yes_bid: { close_dollars: String(bid) }, yes_ask: { close_dollars: String(ask) } }); const L = Sp.LEAGUES.nba; let n = 0; const game = (start) => ({ start, a: { ticker: 'KXNBAGAME-26DEC28T5-' + (++n) } });
    try {
      const start = 1798480800; clock = (start + 60) * 1000;
      candles = [c(start - 180, 0.65, 0.67), c(start - 120, 0.76, 0.84)]; assert.deepStrictEqual(await Sp.pregameQuote(L, game(start)), { p: 0.8, t: start - 120 }, 'an 8¢ spread is a quote by the shared rule (10¢ is the limit)');
      candles = [c(start - 180, 0.65, 0.67), c(start - 120, 0.79, 0.81), c(start - 60, 0.65, 0.67)]; assert.deepStrictEqual(await Sp.pregameQuote(L, game(start)), { p: 0.66, t: start - 60 }, 'the newest minute before the start is the one used');
      candles = [c(start - 120, 0.79, 0.81), c(start + 60, 0.39, 0.41)]; assert.deepStrictEqual(await Sp.pregameQuote(L, game(start)), { p: 0.8, t: start - 120 }, 'a minute that ends after the start is not pre-game');
      candles = [c(start - 120, 0.6, 0.75)]; assert.deepStrictEqual(await Sp.pregameQuote(L, game(start)), { p: null, t: null }, '15¢ wide is not a price: none, and it says none');
      const before = asked; clock = (start + 10) * 1000; assert.strictEqual(await Sp.pregameQuote(L, game(start)), undefined, 'ten seconds in, the last pre-game minute is not final yet'); assert.strictEqual(asked, before, 'so nothing is asked or remembered');
      assert.strictEqual(await Sp.pregameQuote(L, { start: null, a: { ticker: 'X' } }), undefined);
      const src = fs.readFileSync(path.join(root, 'lib', 'sports.js'), 'utf8'); assert.ok(/const pq = live \? await pregameQuote\(L, g\) : undefined;/.test(src) && /const pq = await pregameQuote\(LEAGUES\[r\.lg\], \{ start: r\.start, a: \{ ticker: r\.at \} \}\); r\.pv = 1; if \(pq\) \{ r\.pa = pq\.p; r\.pt = pq\.t; \}/.test(src), 'the game page and the logger\'s feed call the same function');
    } finally { global.fetch = realFetch; Date.now = realNow; }
    if (!sqlite) return; const S = await logger('t5pre', { env: { EVERY: '1' } }); const EV = 'KXNBAGAME-26DEC28BOSNYK'; const BOS = EV + '-BOS'; const t0 = S.now() + 30;
    const g = (state, o) => ({ t: S.now(), games: [Object.assign({ lg: 'nba', event: EV, start: t0, state, a: 'BOS', b: 'NYK', an: 'Celtics', bn: 'Knicks', at: BOS, bt: EV + '-NYK', ab: 0.79, aa: 0.81, bb: 0.19, ba: 0.21, az: 100, bz: 100, sa: state === 'live' ? 0 : null, sb: state === 'live' ? 6 : null, period: state === 'live' ? 1 : null, clock: state === 'live' ? 660 : null, book: null }, o)], inj: [], teams: [], feeds: {} });
    try {
      S.app['/api/sports'] = g('upcoming'); await S.run();                                         // the logger's own row before the tip says 80¢
      S.app['/api/sports'] = g('live', { ab: 0.55, aa: 0.56, bb: 0.44, ba: 0.45, pv: 1 }); await S.run(); // the app could not read the history this minute
      assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM pregame').get().n, 0, 'nothing is stored on a guess'); assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM signals").get().n, 0, 'and nothing is opened without it');
      S.app['/api/sports'] = g('live', { ab: 0.55, aa: 0.56, bb: 0.44, ba: 0.45, pv: 1, pa: 0.66, pt: t0 - 60 }); await S.run();
      const row = S.db.prepare('SELECT * FROM pregame').get(); assert.deepStrictEqual([row.ticker, row.p, row.t], [BOS, 0.66, t0 - 60], 'the app\'s figure is the one stored, not the 80¢ this logger saw');
      assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM signals WHERE setup = 'nba_recovery'").get().n, 0, 'and from 66¢ this is not a Boston trade (the page says Knicks too)');
      S.app['/api/sports'] = g('live', { ab: 0.55, aa: 0.56, bb: 0.44, ba: 0.45, pv: 1, pa: 0.8, pt: t0 - 120 }); await S.run(); assert.strictEqual(S.db.prepare('SELECT p FROM pregame').get().p, 0.66, 'once stored it is not replaced');
    } finally { S.done(); }
    const S2 = await logger('t5none', { env: { EVERY: '1' } });
    try { S2.app['/api/sports'] = Object.assign(g('upcoming'), { t: S2.now() }); S2.app['/api/sports'].games[0].start = S2.now() + 30; await S2.run();
      const f = g('live', { pv: 1, pa: null, pt: null }); f.t = S2.now(); f.games[0].start = S2.now() - 30; S2.app['/api/sports'] = f; await S2.run();
      assert.strictEqual(S2.db.prepare('SELECT p FROM pregame').get().p, null, '"no quote qualified" is stored as none, and the logger\'s own rows are not used instead');
    } finally { S2.done(); }
  });

  await check('T6 delivery: an alert stays open until the phone confirms it; the phone is woken once more after ten minutes, not every other minute, and closed at thirty', async () => {
    if (!sqlite) return; const S = await logger('t6wake', { env: { EVERY: '1' } }); const phone = 'https://web.push.apple.com/QWake'; const TK = 'KXNBAGAME-26DEC28NYKIND-NYK';
    try {
      await S.run(); await S.post('/subscribe', { endpoint: phone }); await S.post('/rules', { endpoint: phone, id: 'r1', ticker: TK, title: 'Knicks reach 80¢', op: 'bid>=', price: 0.8 }); S.kalshi[TK] = S.q(0.81, 0.83);
      await S.run(); assert.strictEqual(S.pushes.length, 1); const st = await S.get('/status'); assert.strictEqual(st.queue.unconfirmed, 1, 'the status says one alert is out and unconfirmed'); assert.strictEqual(st.queue.waiting, 1);
      for (let k = 0; k < 9; k++) await S.run(); assert.strictEqual(S.pushes.length, 1, 'nine quiet minutes: no second buzz');
      await S.run(); assert.strictEqual(S.pushes.length, 2, 'ten minutes on with no word from the phone: one more wake-up');
      for (let k = 0; k < 25; k++) await S.run(); assert.strictEqual(S.pushes.length, 2, 'and that is the last');
      const j = S.db.prepare("SELECT * FROM jobs WHERE note IS NOT NULL").get(); assert.strictEqual(j.done, -3, 'closed as never confirmed'); assert.strictEqual(j.got, null); assert.strictEqual(j.wakes, 2);
      assert.strictEqual((await S.get('/status')).queue.waiting, 0);
    } finally { S.done(); }
  });

  await check('T6 delivery: the service worker retries a failed fetch inside the wake-up, shows an alert once across overlapping wake-ups, and repeats a lost acknowledgement instead of the alert', async () => {
    if (!sqlite) return; const vm = require('node:vm'); const swSrc = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
    const phoneOf = (S, ep, opt) => { const o = opt || {}; const events = {}; const shown = []; const acks = [];
      const self = { addEventListener: (t, fn) => { events[t] = fn; }, registration: { pushManager: { getSubscription: async () => ({ endpoint: ep }) }, showNotification: async (title, x) => { shown.push({ title, tag: x.tag }); } } };
      const net = async (url, req) => { const route = new URL(url).pathname; const body = JSON.parse(req.body); if (route === '/latest' && o.dropLatest) { o.dropLatest--; throw new Error('offline'); } if (route === '/ack') { if (o.dropAck) { o.dropAck--; throw new Error('offline'); } acks.push(body.ids); }
        const out = await S.post(route, body); return { json: async () => out.body, status: out.status }; };
      vm.runInNewContext(swSrc, { self, Date, fetch: net }); return { shown, acks, wake: () => new Promise((res) => events.push({ waitUntil: res })) }; };
    const TK = (i) => 'KXNBAGAME-26DEC28W' + i + '-AAA'; const arm = async (S, ep, n) => { await S.run(); await S.post('/subscribe', { endpoint: ep }); for (let i = 1; i <= n; i++) { await S.post('/rules', { endpoint: ep, id: 'a' + i, ticker: TK(i), title: 'Alert ' + i, op: 'bid>=', price: 0.8 }); S.kalshi[TK(i)] = S.q(0.81, 0.83); } await S.run(); };
    let S = await logger('t6sw1', { env: { EVERY: '1' } }); let ep = 'https://web.push.apple.com/QSw1';
    try { await arm(S, ep, 1); const p = phoneOf(S, ep, { dropLatest: 1 }); await p.wake();
      assert.deepStrictEqual(p.shown.map((x) => x.title), ['Alert 1'], 'the first fetch failed, the second did not: the alert is shown in the same wake-up, not "Nothing new"'); assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM jobs WHERE got IS NOT NULL').get().n, 1);
      for (let k = 0; k < 12; k++) await S.run(); assert.strictEqual(S.pushes.length, 1, 'confirmed, so no second wake-up');
    } finally { S.done(); }
    S = await logger('t6sw2', { env: { EVERY: '1' } }); ep = 'https://web.push.apple.com/QSw2';
    try { await arm(S, ep, 1); const p = phoneOf(S, ep); await Promise.all([p.wake(), p.wake()]);
      assert.strictEqual(p.shown.filter((x) => x.title === 'Alert 1').length, 1, 'two wake-ups at once: one notification for the alert'); assert.strictEqual(p.shown.length, 2, 'and the other wake-up shows the quiet replace-in-place line'); assert.strictEqual(p.shown.filter((x) => x.tag === 'plain').length, 1);
    } finally { S.done(); }
    S = await logger('t6sw3', { env: { EVERY: '1' } }); ep = 'https://web.push.apple.com/QSw3';
    try { await arm(S, ep, 1); const p = phoneOf(S, ep, { dropAck: 3 }); await p.wake(); assert.strictEqual(p.shown.length, 1); // all three tries of the acknowledgement are lost (935881e follow-up: one lost try is now simply tried again) assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM jobs WHERE got IS NOT NULL').get().n, 0, 'shown, but the logger was not told');
      for (let k = 0; k < 10; k++) await S.run(); assert.strictEqual(S.pushes.length, 2, 'so it wakes the phone once more'); await p.wake();
      assert.strictEqual(p.shown.filter((x) => x.title === 'Alert 1').length, 1, 'the alert is not shown a second time'); assert.strictEqual(p.acks.length, 1, 'the acknowledgement is what is repeated'); assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM jobs WHERE got IS NOT NULL AND done > 0').get().n, 1);
    } finally { S.done(); }
    // all three fetches fail: the phone says so plainly instead of "Nothing new"
    S = await logger('t6sw4', { env: { EVERY: '1' } }); ep = 'https://web.push.apple.com/QSw4';
    try { await arm(S, ep, 1); const p = phoneOf(S, ep, { dropLatest: 3 }); await p.wake(); assert.strictEqual(p.shown.length, 1); assert.strictEqual(p.shown[0].tag, 'plain'); assert.ok(/Could not load the alert/.test(swSrc));
      for (let k = 0; k < 10; k++) await S.run(); await p.wake(); assert.ok(p.shown.some((x) => x.title === 'Alert 1'), 'and the wake-up ten minutes later delivers it');
    } finally { S.done(); }
  });

  await check('T6 delivery: a phone on the old service worker is handed the three alerts it will show and no more; the fourth waits for its next wake-up', async () => {
    if (!sqlite) return; const S = await logger('t6old', { env: { EVERY: '1' } }); const phone = 'https://web.push.apple.com/QOldSw'; const tk = (i) => 'KXNBAGAME-26DEC28L' + i + '-AAA';
    try {
      await S.run(); await S.post('/subscribe', { endpoint: phone }); for (let i = 1; i <= 4; i++) { await S.post('/rules', { endpoint: phone, id: 'o' + i, ticker: tk(i), title: 'Alert ' + i, op: 'bid>=', price: 0.8 }); S.kalshi[tk(i)] = S.q(0.81, 0.83); }
      await S.run(); const first = (await S.post('/latest', { endpoint: phone })).body; const oldShows = first.notes.length ? first.notes.filter((n) => first.notes[0].t - n.t < 90).slice(0, 3) : [];
      assert.strictEqual(first.notes.length, 3, 'three, which is all the old worker shows'); assert.strictEqual(oldShows.length, 3); assert.strictEqual(first.waiting, 1);
      assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM jobs WHERE got IS NOT NULL').get().n, 3, 'counted as shown: exactly the three');
      const before = S.pushes.length; await S.run(); assert.strictEqual(S.pushes.length, before + 1, 'the phone is woken again for the one left'); const second = (await S.post('/latest', { endpoint: phone })).body;
      assert.strictEqual(second.notes.filter((n) => n.mine).length, 1); assert.strictEqual(first.notes.some((n) => n.id === second.notes[0].id), false, 'and it is the fourth, not a repeat'); assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM jobs WHERE note IS NOT NULL AND got IS NULL').get().n, 0);
    } finally { S.done(); }
  });

  await check('T7 cancellation: removing, pausing or editing an alert cancels what is queued for it, and editing one of thirty open alerts is not a thirty-first', async () => {
    if (!sqlite) return; const S = await logger('t7cancel', { env: { EVERY: '1' } }); const phone = 'https://web.push.apple.com/QCancel'; const tk = (i) => 'KXNBAGAME-26DEC28C' + i + '-AAA'; const own = async () => (await S.post('/latest', { endpoint: phone, v: 2 })).body.notes.filter((n) => n.mine);
    try {
      await S.run(); await S.post('/subscribe', { endpoint: phone });
      // deleted while its alert waits on a retry
      await S.post('/rules', { endpoint: phone, id: 'd1', ticker: tk(1), title: 'Deleted in backoff', op: 'bid>=', price: 0.8 }); S.kalshi[tk(1)] = S.q(0.81, 0.83); S.pushStatus = 503; await S.run(); assert.strictEqual(S.pushes.length, 1);
      assert.strictEqual((await S.post('/rules/delete', { endpoint: phone, id: 'd1' })).status, 200); S.pushStatus = 201; for (let k = 0; k < 12; k++) await S.run();
      assert.strictEqual(S.pushes.length, 1, 'no retry for an alert whose rule is gone'); assert.strictEqual((await own()).length, 0, 'and it is not listed for the phone'); assert.strictEqual(S.db.prepare("SELECT done FROM jobs WHERE note IS NOT NULL").get().done, -1);
      // edited after the wake-up was accepted and before the phone fetched it
      await S.post('/rules', { endpoint: phone, id: 'e1', ticker: tk(2), title: 'Edited after the wake-up', op: 'bid>=', price: 0.8 }); S.kalshi[tk(2)] = S.q(0.81, 0.83); await S.run(); const sent = S.pushes.length; assert.strictEqual(sent, 2);
      await S.post('/rules', { endpoint: phone, id: 'e1', ticker: tk(2), title: 'Edited after the wake-up', op: 'bid>=', price: 0.95 }); assert.strictEqual((await own()).length, 0, 'the alert for 80¢ is not shown once the rule says 95¢');
      for (let k = 0; k < 12; k++) await S.run(); assert.strictEqual(S.pushes.length, sent, 'and it is not woken for again'); assert.strictEqual(S.db.prepare("SELECT fired FROM rules WHERE id LIKE '%:e1'").get().fired, null, 'the edited rule is armed at its new level');
      // an id that only shares a prefix is left alone
      await S.post('/rules', { endpoint: phone, id: 'p1', ticker: tk(3), title: 'Keep', op: 'bid>=', price: 0.8 }); await S.post('/rules', { endpoint: phone, id: 'p', ticker: tk(4), title: 'Drop', op: 'bid>=', price: 0.8 }); S.kalshi[tk(3)] = S.q(0.81, 0.83); S.kalshi[tk(4)] = S.q(0.81, 0.83); await S.run();
      await S.post('/rules/delete', { endpoint: phone, id: 'p' }); const left = await own(); assert.deepStrictEqual(left.map((n) => n.title), ['Keep'], 'deleting "p" does not cancel the alert of "p1"');
    } finally { S.done(); }
    const S2 = await logger('t7cap', { env: { EVERY: '1' } });
    try { await S2.run(); await S2.post('/subscribe', { endpoint: phone }); for (let i = 1; i <= 30; i++) assert.strictEqual((await S2.post('/rules', { endpoint: phone, id: 'c' + i, ticker: tk(i), title: 'A' + i, op: 'bid>=', price: 0.8 })).status, 200);
      assert.strictEqual((await S2.post('/rules', { endpoint: phone, id: 'c1', ticker: tk(1), title: 'A1', op: 'bid>=', price: 0.9 })).status, 200, 'an edit at the limit is accepted'); assert.strictEqual(S2.db.prepare("SELECT price FROM rules WHERE id LIKE '%:c1'").get().price, 0.9);
      assert.strictEqual((await S2.post('/rules', { endpoint: phone, id: 'c31', ticker: tk(31), title: 'A31', op: 'bid>=', price: 0.8 })).status, 429, 'a thirty-first is still refused'); assert.strictEqual(S2.db.prepare('SELECT COUNT(*) n FROM rules').get().n, 30);
    } finally { S2.done(); }
  });

  // The page's alert code, run on its own: the shared-storage layer, syncRule and pullRules, against a fake logger.
  // mem is the browser storage, so two of these given the same mem are two tabs of the app.
  const pageRules = (opts) => { const o = opts || {}; const mem = o.mem || {}; if (o.rules) mem['ce-rules'] = JSON.stringify(o.rules); if (!('ce-rules' in mem)) mem['ce-rules'] = '[]';
    const calls = []; const timers = []; let gate = null; const fail = {}; const pu = { url: 'x', msg: '' }; let sub = o.noSub ? null : { endpoint: 'ep' }; const server = o.server || { rules: [], gone: [] };
    const lg = (p, body) => { calls.push(p + (body.id ? ':' + body.id : '') + (body.price ? '@' + body.price : '') + (body.off ? '!off' : ''));
      if (fail[p]) { const e = new Error('down'); e.status = fail[p]; return Promise.reject(e); }
      if (p === '/rules/list') return Promise.resolve(typeof server === 'function' ? server() : server);
      const answer = () => (o.reply ? o.reply(p, body) : { ok: true, rev: body.rev }); return p === '/rules' && !body.off && gate ? gate.p.then(answer) : Promise.resolve().then(answer); };
    const storage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
    const api = new Function('localStorage', 'withSub', 'lg', 'ruleText', 'location', 'renderRules', 'renderPush', 'nowS', 'setTimeout', 'pu', 'Date',
      'var R = JSON.parse(localStorage.getItem("ce-rules") || "[]");\n' + cut('  var G = {}; try', '  var OPS = ') + cut('  var syncing = {};', '  function addRuleRaw(o) {') + cut('  function dropRule(id) {', '  // Current prices for a set of events') + cut('  function pullRules() {', '  function renderRules() {')
      + '\n return { syncRule: syncRule, pullRules: pullRules, changeRule: changeRule, dropRule: dropRule, syncing: syncing, rules: function () { freshR(); return R; }, gone: function () { freshR(); return G; } };')(
      storage, (fn) => fn(sub), lg, () => 'text', { hash: '' }, () => {}, () => {}, () => Math.floor(Date.now() / 1000), (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, pu, { now: () => (o.clock ? o.clock() : Date.now()) });
    return Object.assign(api, { mem, calls, timers, fail, pu, rule: (id) => api.rules().find((r) => r.id === id), setSub: (x) => { sub = x; }, hold: () => { let open; gate = { p: new Promise((r) => { open = r; }) }; return () => { const g = gate; gate = null; open(); return g.p; }; } }); };
  const R1 = (x) => Object.assign({ id: 'r1', event: 'E', ticker: 'E-A', side: 'a', name: 'A', title: 'A v B', op: 'bid>=', price: 0.8, created: 1, fired: null, remote: true, rev: 1000 }, x);

  await check('T7 the page: changes to one alert reach the logger in order (a pause tapped during a save wins), a new sign-up is sent this phone\'s alerts, and nothing paused or deleted during a price check fires', async () => {
    // save in flight, then Pause
    let a = pageRules({ rules: [R1()] }); let release = a.hold(); a.changeRule('r1', (r) => { r.price = 0.85; }); await settle(); assert.deepStrictEqual(a.calls, ['/rules:r1@0.85'], 'the save is on its way'); assert.strictEqual(a.rule('r1').sync, 'pending', 'and the alert says so');
    a.changeRule('r1', (r) => { r.paused = true; }); await settle(); assert.deepStrictEqual(a.calls, ['/rules:r1@0.85'], 'the pause waits its turn'); await release(); await settle();
    assert.deepStrictEqual(a.calls, ['/rules:r1@0.85', '/rules/delete:r1'], 'and goes after the save, so the logger ends with no armed rule'); assert.strictEqual(a.rule('r1').remote, false, 'never shown as pushed'); assert.strictEqual(a.rule('r1').sync, null, 'confirmed paused');
    // save in flight, then Delete
    a = pageRules({ rules: [R1()] }); release = a.hold(); a.syncRule('r1'); await settle(); a.dropRule('r1'); await release(); await settle(); assert.deepStrictEqual(a.calls, ['/rules:r1@0.8', '/rules/delete:r1']); assert.deepStrictEqual(a.gone(), {}, 'the removal record is cleared once the logger has confirmed it');
    // edited again while the first edit was on its way: only the newest is marked as pushed
    a = pageRules({ rules: [R1()] }); release = a.hold(); a.changeRule('r1', (r) => { r.price = 0.85; }); await settle(); a.changeRule('r1', (r) => { r.price = 0.9; }); await release(); await settle(); assert.deepStrictEqual(a.calls, ['/rules:r1@0.85', '/rules:r1@0.9']); assert.strictEqual(a.rule('r1').remote, true); assert.strictEqual(a.rule('r1').price, 0.9);
    // no push address: nothing is sent, and nothing claims to be pushed
    a = pageRules({ rules: [R1()], noSub: true }); a.syncRule('r1'); await settle(); assert.deepStrictEqual(a.calls, []); assert.strictEqual(a.rule('r1').remote, false);
    // a new sign-up: the logger has none of this phone's alerts, whatever the phone remembers
    a = pageRules({ rules: [R1()] }); a.pullRules(); await settle(); assert.deepStrictEqual(a.calls, ['/rules/list', '/rules:r1@0.8'], 'an alert marked as pushed but missing there is sent again'); assert.strictEqual(a.rule('r1').remote, true);
    // armed there at an old level, paused here, one that matches, and one the phone has no record of
    a = pageRules({ rules: [R1({ price: 0.9 }), R1({ id: 'r2', op: 'bid<=', price: 0.4, paused: true, remote: false }), R1({ id: 'r3', op: 'ask<=', price: 0.3, remote: false })],
      server: { rules: [{ id: 'r1', ticker: 'E-A', op: 'bid>=', price: 0.8, fired: null }, { id: 'r2', ticker: 'E-A', op: 'bid<=', price: 0.4, fired: null }, { id: 'r3', ticker: 'E-A', op: 'ask<=', price: 0.3, fired: null }, { id: 'unknown', ticker: 'E-A', op: 'bid>=', price: 0.7, fired: null }], gone: [] } });
    a.pullRules(); await settle(); assert.deepStrictEqual(a.calls.slice().sort(), ['/rules/delete:r2', '/rules/list', '/rules:r1@0.9'].sort(), 'each difference is put right; the one that matches, and one this phone never knew of, are left alone'); assert.strictEqual(a.rule('r3').remote, true);
    // the in-app price check reads the alerts again when the prices arrive
    const run = (act) => { const st = { R: [{ id: 'r1', event: 'E', ticker: 'E-A', side: 'a', name: 'A', title: 'A v B', op: 'bid>=', price: 0.8, fired: null }] }; let open; const said = [];
      const fn = new Function('st', 'Q', 'quotes', 'document', 'freshQ', 'sideNow', 'ruleHit', 'nowS', 'saveR', 'badge', 'al', 'beep', 'say', 'ruleText', 'location', 'renderRules', 'var mine = 0; var R = st.R; var openRules = function (ev) { return st.R.filter(function (r) { return !r.fired && !r.paused; }); };' + cut('  function checkRules() {', '  // The logger may have fired an alert while the app was closed').replace(/\bR\b(?=[,)])/g, 'st.R') + '\n return checkRules;')(st, { seen: { E: Date.now() + 1000 } }, () => new Promise((r) => { open = r; }), { hidden: false }, () => true, () => 'a', () => true, () => 77, () => {}, () => {}, {}, () => {}, (t) => said.push(t), () => 'A reaches 80¢', { hash: '' }, () => {});
      fn(); act(st); open({ E: { a: { bid: 0.81 } } }); return settle().then(() => ({ said, R: st.R })); };
    let r = await run(() => {}); assert.deepStrictEqual(r.said, ['A reaches 80¢'], 'left alone, it fires'); assert.strictEqual(r.R[0].fired, 77);
    r = await run((st) => { st.R[0].paused = true; }); assert.deepStrictEqual(r.said, [], 'paused while the prices were loading: no banner'); assert.strictEqual(r.R[0].fired, null);
    r = await run((st) => { st.R = []; }); assert.deepStrictEqual(r.said, [], 'deleted while the prices were loading: no banner');
    assert.ok(/pu\.dead = false; freshR\(\); R\.forEach\(function \(r\) \{ r\.remote = false; \}\); saveR\(\); pullRules\(\); loadLogger\(\);/.test(jsApp) && /pu\.msg = 'Alerts are off for this phone\.'; pu\.dead = false; freshR\(\); R\.forEach\(function \(r\) \{ r\.remote = false; r\.sync = null; \}\);/.test(jsApp), 'turning phone alerts on or off resets what counts as pushed, and on sends the list');
  });

  await check('T8 fairness: 120 markets that keep failing do not starve the 121st alert, and nine held matchups all get their page read within two refreshes', async () => {
    const held = (open) => new Function('venueOf', cut('  var heldTurn = 0;', '  function posTick() {') + '\n return pmHeld;')((x) => x.venue || 'kalshi');
    let f = held(); const nine = Array.from({ length: 8 }, (x, i) => ({ event: 'K' + i, venue: 'kalshi' })).concat([{ event: 'PM', venue: 'polymarket' }]);
    const t1 = f(nine); const t2 = f(nine); assert.strictEqual(t1.length, 8); assert.strictEqual(t1[0], 'PM', 'a Polymarket holding has no other source for its price, so it goes first every time'); assert.strictEqual(t2[0], 'PM'); assert.strictEqual(new Set(t1.concat(t2)).size, 9, 'and the eight others take turns for the seven places left');
    f = held(); const many = Array.from({ length: 20 }, (x, i) => ({ event: 'K' + i })); const seen = new Set(); for (let k = 0; k < 3; k++) f(many).forEach((e) => seen.add(e)); assert.strictEqual(seen.size, 20, 'twenty holdings are all read within three refreshes');
    f = held(); assert.deepStrictEqual(f([{ event: 'A' }, { event: 'A' }, { event: 'B', venue: 'polymarket' }]), ['B', 'A'], 'one read per matchup');
    if (!sqlite) return; const S = await logger('t8fair', { env: { EVERY: '1' } }); const tk = (i) => 'KXNBAGAME-26DEC28F' + String(i).padStart(3, '0') + '-AAA';
    try {
      await S.run(); for (let n = 0; n < 5; n++) await S.post('/subscribe', { endpoint: 'https://web.push.apple.com/QFair' + n });
      const ins = S.db.prepare("INSERT INTO rules (id, endpoint, ticker, title, op, price, created) VALUES (?,?,?,'T','bid>=',0.8,?)"); for (let i = 1; i <= 121; i++) { ins.run('t' + String(i).padStart(3, '0'), 'https://web.push.apple.com/QFair' + Math.floor((i - 1) / 30), tk(i), S.now()); S.kalshi[tk(i)] = S.q(i === 121 ? 0.81 : 0.6, 0.83); }
      S.hooks.kalshiFail = (u) => { const m = /tickers=([^&]+)/.exec(u); return !!m && decodeURIComponent(m[1]).indexOf(tk(121)) < 0; }; // every request that does not include the last market fails
      let note; for (let k = 0; k < 3; k++) note = await S.run();
      assert.ok(S.db.prepare("SELECT fired FROM rules WHERE id = 't121'").get().fired > 0, 'the 121st is reached and fires: ' + JSON.stringify(note.rules)); assert.ok(note.rules.error, 'and the run still says Kalshi failed for the others');
      assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM rules WHERE tried IS NULL AND fired IS NULL").get().n, 0, 'every open rule has had its turn');
    } finally { S.done(); }
  });

  await check('T9 upgrade: a database error while adding a column is not taken for "already there", and money-flow trades saved under the old ids are not opened again', async () => {
    if (!sqlite) return; let S = await logger('t9mig', { env: { EVERY: '1' } }); const phone = 'https://web.push.apple.com/QMig';
    try {
      let failed = 0; S.hooks.failRun = (sql) => /ALTER TABLE rules ADD COLUMN tried/.test(sql) && failed++ === 0;
      const first = await S.worker.fetch(new Request('https://logger.test/status'), S.env); assert.strictEqual(first.status, 500, 'the first request fails honestly'); assert.strictEqual(failed, 1);
      assert.strictEqual((await S.post('/subscribe', { endpoint: phone })).status, 200, 'the next one finishes the upgrade'); assert.strictEqual((await S.post('/rules', { endpoint: phone, id: 'r1', ticker: 'KXNBAGAME-26DEC28NYKIND-NYK', title: 'P', op: 'bid>=', price: 0.8 })).status, 200);
      assert.ok(S.db.prepare('PRAGMA table_info(rules)').all().some((c) => c.name === 'tried')); await S.run(); // and a start with every column already there is quiet
      const S3 = await logger('t9again', { env: { EVERY: '1' } }); S3.done(); // (a separate module instance, so its start-up runs from scratch)
    } finally { S.done(); }
    const EV = 'KXNFLGAME-26DEC27KCDEN'; const DEN = EV + '-DEN'; const legacy = (S, when) => { const add = S.db.prepare("INSERT INTO signals (id, t, setup, lg, event, side, name, ticker, entry, deadline, status, ctx) VALUES (?,?,?,'nfl',?,'a','Broncos',?,0.6,?,'open',?)"); for (const st of ['nfl_flow', 'nfl_flow_hold']) add.run(st + '|' + EV + '|a|pre', when, st, EV, DEN, st === 'nfl_flow' ? when + 900 : null, JSON.stringify({ phase: 'pre' })); };
    const flowFeed = (S) => { const f = NFL(S, { state: 'upcoming', den: 0.59, kc: 0.4, denSize: 50, kcSize: 50, f10: [82000, 18000] }); return f; };
    // saved after this build started: recognised when the same trade comes up again
    S = await logger('t9ids1', { env: { EVERY: '1' } });
    try { await S.run(); legacy(S, S.now() - 60); S.kalshi[DEN] = S.q(0.59, 0.6); S.app['/api/sports'] = flowFeed(S); await S.run(); S.app['/api/sports'] = flowFeed(S); await S.run();
      const rows = S.db.prepare('SELECT id FROM signals WHERE ticker = ? ORDER BY id').all(DEN); assert.strictEqual(rows.length, 2, 'two records for this market and phase, not four: ' + rows.map((r) => r.id).join(', '));
    } finally { S.done(); }
    // already there when this build starts: renamed once to the market-keyed form
    S = await logger('t9ids2', { env: { EVERY: '1' } });
    try { S.db.exec("CREATE TABLE signals (id TEXT PRIMARY KEY, t INTEGER, setup TEXT, lg TEXT, event TEXT, side TEXT, name TEXT, ticker TEXT, title TEXT, url TEXT, entry REAL, target REAL, deadline INTEGER, model REAL, why TEXT, ctx TEXT, status TEXT, exit REAL, exit_t INTEGER, net REAL, m5 REAL, m15 REAL, hi REAL, lo REAL, last REAL, verified INTEGER)");
      legacy(S, S.now() - 60); S.kalshi[DEN] = S.q(0.59, 0.6); S.app['/api/sports'] = flowFeed(S); await S.run(); S.app['/api/sports'] = flowFeed(S); await S.run();
      const ids = S.db.prepare('SELECT id FROM signals WHERE ticker = ? ORDER BY id').all(DEN).map((r) => r.id); assert.deepStrictEqual(ids, ['nfl_flow_hold|' + EV + '|' + DEN + '|pre', 'nfl_flow|' + EV + '|' + DEN + '|pre']); assert.strictEqual(S.db.prepare("SELECT v FROM kv WHERE k = 'mig:flow-ids'").get().v, '1');
    } finally { S.done(); }
  });

  await check('T10 flow, conditional: a short page of trades that still carries a cursor is followed (82% becomes 68.3%), and if the pages run out the ten minutes are not claimed', async () => {
    const U = require(path.join(root, 'lib', 'ufc.js')); const realFetch = global.fetch; const realNow = Date.now; const T0 = 1798477200000; Date.now = () => T0;
    const T = (side, usd, ago) => ({ count_fp: String(usd * 2), taker_side: side, yes_price_dollars: '0.5', no_price_dollars: '0.5', created_time: new Date(T0 - ago * 1000).toISOString() });
    const tapes = { A: [[T('yes', 82000, 120)]], B: [[T('yes', 18000, 110)], [T('yes', 20000, 170)]] }; // side B: one trade on its first page, with a cursor to a second
    global.fetch = async (u) => { u = String(u); const t = /ticker=S\d-([AB])/.exec(u); const c = /cursor=(\d+)/.exec(u); const pages = tapes[t ? t[1] : ''] || [[]]; const i = c ? Number(c[1]) : 0; return { ok: true, status: 200, json: async () => ({ trades: pages[i] || [], cursor: i + 1 < pages.length ? String(i + 1) : '' }) }; };
    try {
      const full = await U.flow({ a: { ticker: 'S1-A' }, b: { ticker: 'S1-B' } }, 600, 3); assert.strictEqual(full.complete, true); assert.deepStrictEqual([full.m10.a, full.m10.b], [82000, 38000]); assert.strictEqual(Math.round(full.m10.a / (full.m10.a + full.m10.b) * 1000) / 10, 68.3);
      assert.strictEqual(B.flowSignals({ lg: 'nfl', event: 'E', state: 'upcoming', an: 'A', bn: 'B', at: 'TA', bt: 'TB', aa: 0.59, ba: 0.43, f10: [full.m10.a, full.m10.b] }, 1000).length, 0);
      const cutOff = await U.flow({ a: { ticker: 'S2-A' }, b: { ticker: 'S2-B' } }, 600, 1); assert.strictEqual(cutOff.complete, false, 'one page allowed and a cursor left over: not the whole ten minutes'); assert.strictEqual(cutOff.m10, null);
    } finally { global.fetch = realFetch; Date.now = realNow; }
  });

  await check('T11 the page: no entry price is filled in from a missing, crossed or stale quote, and a one-tap sale on Kalshi needs depth known to cover the position', () => {
    assert.ok(/var e = Core\.entry\(\{ bid: d\[k\]\.bid, ask: d\[k\]\.ask, askSize: d\[k\]\.askSize \}\);/.test(jsApp) && /e\.why === 'crossed' \? 'the quote is crossed \(bid above ask\)' : e\.why === 'empty' \? 'nothing is offered at the ask right now'/.test(jsApp), 'the sheet uses the shared rule for a quote that can be bought'); // marker updated: the sheet now asks core.entry, which adds the size at the ask and the cent grid to the same rule
    assert.ok(/if \(!st\.typed\.price\) st\.price = e\.ok \? e\.ask : null;/.test(jsApp) && !/: 0\.5; st\.qty = Math\.max\(1, Core\.contractsFor/.test(jsApp), 'and leaves the boxes empty: the 50¢ fallback is gone');
    assert.ok(/if \(staleD\(d\)\) return \{ ok: false, why: oldD\(d\) \};/.test(jsApp) && /'the prices here are ' \+ agoMs\(a\) \+ ' old'/.test(jsApp), 'old prices are not filled in either');
    assert.ok(/if \(!has\(st\.price\) \|\| !has\(st\.qty\) \|\|/.test(jsApp), 'Save does nothing while they are empty');
    assert.ok(/var whole = has\(bid\) && \(sale\.depth === 'whole' \|\| sale\.depth === 'none'\);/.test(jsApp), 'unknown Kalshi depth does not offer "Mark sold at"');
    assert.ok(/if \(quoteAt\) y\.exitQuoteAt = Math\.floor\(quoteAt \/ 1000\);/.test(jsApp) && /close\('sold', bid, q2\.at\);/.test(jsApp), 'a one-tap sale records when its price was true');
    assert.ok(/var hit = inflight\[url\]; if \(hit\) return hit\.p;/.test(jsApp) && /p\.then\(clear, clear\);/.test(jsApp), 'an answer that has arrived is not handed out again as new');
  });

  // ------------------------------------------------------------------ fourth review (PR #1 at adc66a7)
  await check('U1 pre-game after the score feed recovers: nothing is settled on a guessed start, and a figure stored from one is corrected and its trades flagged (Boston 80¢ becomes 66¢, as on the page)', async () => {
    if (!sqlite) return; const EV = 'KXNBAGAME-26DEC28BOSNYK'; const BOS = EV + '-BOS';
    const row = (S, o) => ({ t: S.now(), games: [Object.assign({ lg: 'nba', event: EV, state: 'live', a: 'BOS', b: 'NYK', an: 'Celtics', bn: 'Knicks', at: BOS, bt: EV + '-NYK', ab: 0.55, aa: 0.56, bb: 0.44, ba: 0.45, az: 100, bz: 100, sa: null, sb: null, period: 0, clock: null, book: null, pv: 1 }, o)], inj: [], teams: [], feeds: {} });
    let S = await logger('u1a', { env: { EVERY: '1' } });
    try {
      await S.run(); const real = S.now() - 120; // the real tip was two minutes ago
      // first live poll, no score feed: the start is guessed a minute late, so a quote from one minute AFTER the tip looks pre-game
      S.app['/api/sports'] = row(S, { start: real + 60, ss: 'est', pa: 0.8, pt: real + 60 }); await S.run();
      assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM pregame').get().n, 0, 'nothing is stored while the start is a guess'); assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM signals').get().n, 0);
      // the score feed is back: the real start, the real pre-game quote, and Boston down 0-6
      S.app['/api/sports'] = row(S, { start: real, ss: 'espn', pa: 0.66, pt: real - 60, sa: 0, sb: 6, period: 1, clock: 660 }); await S.run();
      const pg = S.db.prepare('SELECT * FROM pregame').get(); assert.deepStrictEqual([pg.ticker, pg.p, pg.t, pg.start, pg.src, pg.fixed], [BOS, 0.66, real - 60, real, 'espn', null], 'stored once the start is confirmed, with what it rests on');
      assert.strictEqual(S.db.prepare("SELECT COUNT(*) n FROM signals WHERE setup = 'nba_recovery'").get().n, 0, 'from 66¢ Boston at 0-6 is 46%, not a 56¢ buy: the logger agrees with the page');
      assert.ok(Math.abs(Core.winProb('nba', 0.66, -6, 1, 660) - 0.461) < 0.001 && Math.abs(Core.winProb('nba', 0.8, -6, 1, 660) - 0.628) < 0.001);
      // the feed drops out again for a minute: the stored figure is not used while the start is in doubt, and is still there after
      S.app['/api/sports'] = row(S, { start: real + 60, ss: 'est', pa: 0.8, pt: real + 60 }); await S.run(); assert.strictEqual(S.db.prepare('SELECT p FROM pregame').get().p, 0.66);
    } finally { S.done(); }
    // a figure already stored from a guessed start (as the previous build did), with trades opened from it
    S = await logger('u1b', { env: { EVERY: '1' } });
    try {
      await S.run(); const real = S.now() - 600;
      S.db.prepare("INSERT INTO pregame (event, ticker, p, t, start, src) VALUES (?,?,0.8,?,?,'app')").run(EV, BOS, real + 60, real + 60);
      const ins = S.db.prepare("INSERT INTO signals (id, t, setup, lg, event, side, name, ticker, title, entry, target, deadline, status, exit, exit_t, net) VALUES (?,?,?,'nba',?,'a','Celtics',?,'Celtics v Knicks',0.56,0.68,?,?,?,?,?)");
      ins.run('open1', S.now() - 300, 'nba_recovery', EV, BOS, S.now() + 2100, 'open', null, null, null); ins.run('done1', S.now() - 500, 'score_follow', EV, BOS, S.now() - 140, 'target', 0.68, S.now() - 200, 10.2);
      ins.run('other', S.now() - 500, 'nfl_flow', EV, BOS, S.now() + 400, 'open', null, null, null); // a setup that never used the pre-game price
      S.kalshi[BOS] = S.q(0.55, 0.56, 100);
      S.app['/api/sports'] = row(S, { start: real, ss: 'espn', pa: 0.66, pt: real - 60, sa: 10, sb: 16, period: 1, clock: 300 }); const n = await S.run();
      const pg = S.db.prepare('SELECT * FROM pregame').get(); assert.deepStrictEqual([pg.p, pg.t, pg.start, pg.src], [0.66, real - 60, real, 'espn'], 'corrected before anything is scored this minute'); assert.ok(pg.fixed > 0); assert.strictEqual(n.signals.correctedPregame, 1, 'and the run says so');
      const o = sig(S, 'open1'); assert.strictEqual(o.status, 'void', 'the open trade it opened is closed with no result'); assert.strictEqual(o.flag, 'pregame'); assert.strictEqual(o.net, null);
      const d = sig(S, 'done1'); assert.strictEqual(d.flag, 'pregame', 'the finished one keeps its row and is marked'); assert.strictEqual(d.status, 'target');
      assert.strictEqual(sig(S, 'other').flag, null, 'a trade that never used the pre-game price is untouched'); assert.notStrictEqual(sig(S, 'other').status, 'void');
      const sum = B.summarize(S.db.prepare('SELECT * FROM signals').all()); const sf = sum.find((x) => x.setup === 'score_follow'); assert.strictEqual(sf.n, 0, 'a flagged +10.2¢ is not in the record'); assert.strictEqual(sf.out.flagged, 1);
      const fixedAt = pg.fixed; S.app['/api/sports'] = row(S, { start: real, ss: 'espn', pa: 0.66, pt: real - 60, sa: 10, sb: 16, period: 1, clock: 280 }); const n2 = await S.run(); assert.strictEqual(S.db.prepare('SELECT fixed FROM pregame').get().fixed, fixedAt, 'corrected once'); assert.strictEqual(n2.signals.correctedPregame, undefined);
    } finally { S.done(); }
    const sp = fs.readFileSync(path.join(root, 'lib', 'sports.js'), 'utf8'); assert.ok(/const startSrc = e \? 'espn' : start \? 'est' : null;/.test(sp) && /ss: g\.startSrc \|\| null,/.test(sp) && /preSure: live \? preSure : null/.test(sp), 'the server says where each start came from, to the logger and to the page');
  });

  await check('U2 stops: a 20-point stop reached with no bid is recorded, cancels the target, and ends at the first real bid or as missed (never the later +10.1¢); the tennis set boundary works the same way', async () => {
    const base = { t: 0, setup: 'nba_recovery', entry: 0.3, target: 0.42, deadline: 2400, ctx: { maxBehind: 20 } }; const step = (sg, q, now) => Object.assign({}, sg, B.manage(sg, q, now));
    assert.strictEqual(B.STOP_WINDOW, 300);
    // control: a real bid in the minute the stop is reached
    let s = step(base, { bid: 0.12, ask: 0.14, size: 100, at: 600, behind: 20 }, 600); assert.strictEqual(s.status, 'invalid'); assert.strictEqual(s.exit, 0.12); assert.strictEqual(s.net, -20.2); assert.strictEqual(s.stop, 'behind');
    // no bid when it is reached
    s = step(base, { bid: null, ask: 0.14, size: 0, at: 600, behind: 20 }, 600); assert.strictEqual(s.status, undefined, 'nothing to sell into yet'); assert.strictEqual(s.stop_t, 600, 'but the stop is on the record'); assert.strictEqual(s.stop, 'behind'); assert.strictEqual(s.exit, undefined);
    const first = step(s, { bid: 0.15, ask: 0.17, size: 100, at: 660, behind: 17 }, 660); assert.strictEqual(first.status, 'invalid', 'the first real bid is the exit, even though the gap is back under 20'); assert.strictEqual(first.exit, 0.15); assert.strictEqual(first.net, -17.4);
    // no real bid for the whole window, then the rally
    let w = step(s, { bid: 0.2, ask: 0.22, at: 700, behind: 15 }, 700); assert.strictEqual(w.status, undefined, 'a bid of unknown size is not an exit'); w = step(w, { bid: null, ask: 0.3, at: 880, behind: 12 }, 880); assert.strictEqual(w.status, undefined);
    const rally = step(w, { bid: 0.48, ask: 0.5, size: 100, at: 960, behind: 5 }, 960); assert.strictEqual(rally.status, 'missed', 'six minutes on, a 48¢ bid is not this trade\'s target'); assert.strictEqual(rally.exit, null); assert.strictEqual(rally.net, null); assert.ok(/stop:late/.test(rally.miss), rally.miss);
    const quiet = step(s, { bid: null, ask: 0.3, at: 910, behind: 12 }, 910); assert.strictEqual(quiet.status, 'missed'); assert.ok(/stop:no_bid/.test(quiet.miss), quiet.miss);
    // a target-priced bid inside the window is still the stop's exit, not a target hit
    const inWin = step(s, { bid: 0.45, ask: 0.47, size: 100, at: 720, behind: 9 }, 720); assert.strictEqual(inWin.status, 'invalid'); assert.strictEqual(inWin.exit, 0.45);
    // not reached: 19 behind changes nothing
    assert.strictEqual(step(base, { bid: null, ask: 0.14, at: 600, behind: 19 }, 600).stop_t, undefined);
    // tennis: the set the trade was for has ended
    const ten = { t: 0, setup: 'tennis_reprice', entry: 0.5, target: 0.62, deadline: 2700, ctx: { sets: 2 } };
    let t = step(ten, { bid: null, ask: 0.4, at: 900, sets: 3 }, 900); assert.strictEqual(t.status, undefined); assert.strictEqual(t.stop, 'set'); assert.strictEqual(t.stop_t, 900);
    const tOut = step(t, { bid: 0.7, ask: 0.72, size: 40, at: 960, sets: 3 }, 960); assert.strictEqual(tOut.status, 'deadline', 'out at the first real bid after the set ended'); assert.strictEqual(tOut.exit, 0.7); assert.notStrictEqual(tOut.status, 'target');
    assert.strictEqual(step(t, { bid: 0.7, ask: 0.72, size: 40, at: 1300, sets: 3 }, 1300).status, 'missed');
    assert.strictEqual(step(ten, { bid: 0.4, ask: 0.42, size: 40, at: 900, sets: 3 }, 900).status, 'deadline', 'control: with a bid at the boundary it leaves there');
    if (!sqlite) return; const S = await logger('u2stop', { env: { EVERY: '1' } }); const EV = 'KXNBAGAME-26DEC28BOSNYK'; const BOS = EV + '-BOS';
    try {
      await S.run(); const start = S.now() - 2000;
      const mark = async (a, b, bid, ask, depth, clock, mins) => { S.kalshi[BOS] = S.q(bid, ask, depth); S.app['/api/sports'] = { t: S.now(), games: [{ lg: 'nba', event: EV, start, state: 'live', a: 'BOS', b: 'NYK', an: 'Celtics', bn: 'Knicks', at: BOS, bt: EV + '-NYK', ab: bid, aa: ask, az: depth, bb: Math.round((1 - ask) * 100) / 100, ba: bid === null ? null : Math.round((1 - bid) * 100) / 100, bz: 100, sa: a, sb: b, period: 2, clock, book: null, pv: 1, ss: 'espn', pa: 0.8, pt: start - 60 }], inj: [], teams: [], feeds: {} }; const n = await S.run(mins); assert.ok(!n.brainError, n.brainError); };
      const get = () => S.db.prepare("SELECT * FROM signals WHERE setup = 'nba_recovery'").get();
      await mark(24, 34, 0.29, 0.3, 100, 600, 4); assert.strictEqual(get().entry, 0.3); assert.strictEqual(get().target, 0.42);
      await mark(24, 44, null, 0.14, 0, 480); const st = get(); assert.strictEqual(st.status, 'open'); assert.ok(st.stop_t > 0, 'saved in the database, with no bid to sell into'); assert.strictEqual(st.stop, 'behind'); assert.strictEqual(st.exit, null);
      await mark(27, 44, 0.15, 0.17, 100, 450, 5); const out = get(); assert.strictEqual(out.status, 'invalid'); assert.strictEqual(out.exit, 0.15);
      await mark(39, 44, 0.48, 0.5, 100, 240); assert.strictEqual(get().status, 'invalid', 'the rally changes nothing'); assert.strictEqual(get().net, -17.4);
    } finally { S.done(); }
  });

  await check('U3 rule revisions: the logger refuses a change older than the one it has, keeps a record of an alert being switched off, and a removed rule is really removed', async () => {
    if (!sqlite) return; const S = await logger('u3rev', { env: { EVERY: '1' } }); const phone = 'https://web.push.apple.com/QRev'; const TK = 'KXNBAGAME-26DEC28NYKIND-NYK'; const R = (o) => Object.assign({ endpoint: phone, id: 'r1', ticker: TK, title: 'Knicks reach 80¢', op: 'bid>=', price: 0.8 }, o);
    const count = () => S.db.prepare('SELECT COUNT(*) n FROM rules').get().n; const list = async () => (await S.post('/rules/list', { endpoint: phone })).body;
    try {
      await S.run(); await S.post('/subscribe', { endpoint: phone });
      assert.deepStrictEqual((await S.post('/rules', R({ rev: 100 }))).body, { ok: true, rev: 100 }); assert.strictEqual(count(), 1);
      assert.strictEqual((await S.post('/rules/delete', { endpoint: phone, id: 'r1', rev: 200 })).body.rev, 200); assert.strictEqual(count(), 0, 'paused or deleted: gone from the rules'); assert.deepStrictEqual((await list()).gone, [{ id: 'r1', rev: 200 }], 'and on record as switched off at revision 200');
      // a tab that has been open since revision 150 tries to save its copy
      const stale = (await S.post('/rules', R({ rev: 150 }))).body; assert.deepStrictEqual(stale, { ok: true, stale: true, rev: 200, off: true }, 'refused, and told what the logger has'); assert.strictEqual(count(), 0);
      S.kalshi[TK] = S.q(0.86, 0.87); await S.run(); assert.strictEqual(S.pushes.length, 0, 'so the paused alert does not fire');
      // a real, newer change switches it back on
      assert.strictEqual((await S.post('/rules', R({ rev: 300, price: 0.9 }))).body.stale, undefined); assert.strictEqual(count(), 1); assert.deepStrictEqual((await list()).gone, []); assert.strictEqual((await list()).rules[0].rev, 300);
      assert.strictEqual((await S.post('/rules/delete', { endpoint: phone, id: 'r1', rev: 250 })).body.stale, true, 'an older pause does not undo it'); assert.strictEqual(count(), 1);
      assert.strictEqual((await S.post('/rules', R({ rev: 250, price: 0.5 }))).body.stale, true, 'nor an older edit'); assert.strictEqual(S.db.prepare('SELECT price FROM rules').get().price, 0.9);
      // the second route to the same change
      assert.strictEqual((await S.post('/rules', { endpoint: phone, id: 'r1', rev: 400, off: true })).body.rev, 400); assert.strictEqual(count(), 0); assert.deepStrictEqual((await list()).gone, [{ id: 'r1', rev: 400 }]);
      // A build of the page that sends no revision still works on a phone that has never sent one, and is stamped on
      // arrival. On a phone that HAS sent one (this one), a request without a revision can only be an old tab, and since
      // the 324f131 follow-up it is refused and changes nothing (it used to be stamped as the newest change).
      const legacy = await S.post('/rules', R({ id: 'old' })); assert.strictEqual(legacy.status, 409); assert.strictEqual(legacy.body.legacy, true); assert.strictEqual(count(), 0);
      const phone0 = phone + '-old'; await S.post('/subscribe', { endpoint: phone0 });
      assert.strictEqual((await S.post('/rules', R({ id: 'old', endpoint: phone0 }))).status, 200); assert.ok(S.db.prepare("SELECT rev FROM rules WHERE id LIKE '%:old'").get().rev > 1e12); assert.strictEqual((await S.post('/rules/delete', { endpoint: phone0, id: 'old' })).status, 200); assert.strictEqual(count(), 0);
      await S.post('/unsubscribe', { endpoint: phone0 });
      await S.post('/unsubscribe', { endpoint: phone }); assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM rules_off').get().n, 0, 'signing out takes the records with it');
    } finally { S.done(); }
  });

  await check('U4 the page across tabs and failures: an old tab cannot re-arm a paused alert or delete a new one, a change the logger did not confirm says so and is retried, and an expired sign-up claims no delivery', async () => {
    // two tabs, one storage. The old tab loaded the alert before the new tab paused it.
    let mem = { 'ce-rules': JSON.stringify([R1()]) }; let old = pageRules({ mem, server: { rules: [{ id: 'r1', ticker: 'E-A', op: 'bid>=', price: 0.8, fired: null }], gone: [] } }); let neu = pageRules({ mem });
    old.rules(); neu.changeRule('r1', (r) => { r.paused = true; }); await settle(); assert.deepStrictEqual(neu.calls, ['/rules/delete:r1']);
    const oldTab = pageRules({ mem, server: { rules: [], gone: [{ id: 'r1', rev: neu.rule('r1').rev }] } }); oldTab.pullRules(); await settle();
    assert.deepStrictEqual(oldTab.calls, ['/rules/list'], 'opening Alerts in the old tab sends nothing: it reads the shared copy first and sees the pause'); assert.strictEqual(oldTab.rule('r1').paused, true);
    // the reverse: an alert made in the new tab, which the old tab has never heard of
    mem = { 'ce-rules': '[]' }; old = pageRules({ mem, server: () => ({ rules: [{ id: 'new1', ticker: 'E-A', op: 'bid>=', price: 0.8, fired: null }], gone: [] }) }); old.rules();
    mem['ce-rules'] = JSON.stringify([R1({ id: 'new1' })]); old.pullRules(); await settle(); assert.deepStrictEqual(old.calls, ['/rules/list'], 'it is not deleted'); assert.strictEqual(old.rule('new1').remote, true);
    // even with no local record at all, an alert on the logger is only removed if this phone removed it
    let a = pageRules({ rules: [], server: { rules: [{ id: 'stranger', ticker: 'E-A', op: 'bid>=', price: 0.8, fired: null }], gone: [] } }); a.pullRules(); await settle(); assert.deepStrictEqual(a.calls, ['/rules/list']);
    // a pause the logger did not take: tried at once by the second route
    a = pageRules({ rules: [R1()] }); a.fail['/rules/delete'] = 503; a.changeRule('r1', (r) => { r.paused = true; }); await settle();
    assert.deepStrictEqual(a.calls, ['/rules/delete:r1', '/rules:r1!off'], 'the same change by the other route'); assert.strictEqual(a.rule('r1').sync, null); assert.strictEqual(a.rule('r1').remote, false);
    // the logger is down altogether: the alert does not claim to be paused there, and it is tried again
    a = pageRules({ rules: [R1()] }); a.fail['/rules/delete'] = 503; a.fail['/rules'] = 503; a.changeRule('r1', (r) => { r.paused = true; }); await settle();
    assert.strictEqual(a.rule('r1').sync, 'failed', 'shown as not confirmed'); assert.strictEqual(a.rule('r1').paused, true); assert.strictEqual(a.timers.length, 1, 'a retry is scheduled'); assert.strictEqual(a.timers[0].ms, 4000);
    delete a.fail['/rules/delete']; delete a.fail['/rules']; a.timers[0].fn(); await settle(); assert.strictEqual(a.rule('r1').sync, null, 'the retry confirms it'); assert.deepStrictEqual(a.calls.slice(-1), ['/rules/delete:r1']);
    // a save the logger did not take
    a = pageRules({ rules: [R1({ remote: false })] }); a.fail['/rules'] = 503; a.changeRule('r1', (r) => { r.price = 0.85; }); await settle(); assert.strictEqual(a.rule('r1').sync, 'failed'); assert.strictEqual(a.rule('r1').remote, false, 'not shown as pushed');
    // a removal the logger did not take is remembered, and put right when Alerts is next opened
    a = pageRules({ rules: [R1()], server: { rules: [{ id: 'r1', ticker: 'E-A', op: 'bid>=', price: 0.8, fired: null }], gone: [] } }); a.fail['/rules/delete'] = 503; a.fail['/rules'] = 503; a.dropRule('r1'); await settle();
    assert.strictEqual(a.rules().length, 0); assert.ok(a.gone().r1 && a.gone().r1.rev > 1000, 'the removal is on record with its revision'); delete a.fail['/rules/delete']; delete a.fail['/rules']; a.calls.length = 0; a.pullRules(); await settle();
    assert.deepStrictEqual(a.calls, ['/rules/list', '/rules/delete:r1']); assert.deepStrictEqual(a.gone(), {});
    // the logger holds a newer switch-off than this copy
    a = pageRules({ rules: [R1({ remote: false })], reply: (p, body) => ({ ok: true, stale: true, rev: body.rev + 50, off: true }) }); a.syncRule('r1'); await settle(); assert.strictEqual(a.rule('r1').paused, true, 'the newer change stands here too'); assert.strictEqual(a.rule('r1').remote, false); assert.strictEqual(a.rule('r1').elsewhere, true);
    // the push service dropped this phone, so the logger no longer knows its address
    a = pageRules({ rules: [R1(), R1({ id: 'r2' })] }); a.fail['/rules/list'] = 403; a.pullRules(); await settle(); assert.deepStrictEqual(a.rules().map((r) => r.remote), [false, false], 'nothing claims to be pushed'); assert.strictEqual(a.pu.dead, true); assert.ok(/sign up again/.test(a.pu.msg));
    a = pageRules({ rules: [R1({ remote: false })] }); a.fail['/rules'] = 403; a.changeRule('r1', (r) => { r.price = 0.85; }); await settle(); assert.strictEqual(a.pu.dead, true); assert.strictEqual(a.rule('r1').sync, null); assert.strictEqual(a.timers.length, 0, 'and it is not retried against a sign-up that is gone');
    // what the list shows
    assert.ok(/if \(r\.paused\) return r\.sync === 'failed' \? 'Paused here, not confirmed' : r\.sync === 'pending' \? 'Pausing…' : 'Paused';/.test(jsApp) && /return r\.remote \? 'On: push to this device' : r\.sync === 'pending' \? 'Saving…' : r\.sync === 'failed' \? 'Not saved to the alert server'/.test(jsApp), 'the chip only says pushed or paused once the logger has confirmed it');
    assert.ok(/window\.addEventListener\('storage', function \(e\) \{/.test(jsApp), 'and an open tab takes another tab\'s change at once');
    assert.ok(/if \(!pu\.dead\) return fresh\(\);/.test(jsApp), 'turning alerts on again after an expired sign-up asks the browser for a new address');
  });

  await check('U5 push recovery: a restarted service worker does not show an alert twice, an error page is not "nothing new", and a late alert says when it was reached instead of "Now"', async () => {
    if (!sqlite) return; const vm = require('node:vm'); const swSrc = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
    // store: the browser's cache storage, which outlives the worker. boot() is the browser starting the worker afresh.
    const device = (S, ep, opt) => { const o = opt || {}; const shown = []; const acks = []; const store = {};
      const caches = { open: async () => ({ match: async (k) => (k in store ? { json: async () => JSON.parse(store[k]) } : undefined), put: async (k, res) => { store[k] = await res.text(); } }) };
      const boot = () => { const events = {}; const self = { addEventListener: (t, fn) => { events[t] = fn; }, registration: { pushManager: { getSubscription: async () => ({ endpoint: ep }) }, showNotification: async (title, x) => { shown.push({ title, tag: x.tag, body: x.body, renotify: x.renotify }); } } };
        const net = async (url, req) => { const route = new URL(url).pathname; const body = JSON.parse(req.body); if (route === '/ack') { if (o.dropAck) { o.dropAck--; throw new Error('offline'); } acks.push(body.ids); } if (route === '/latest' && o.err503) { o.err503--; return { ok: false, status: 503, json: async () => ({ error: 'unavailable' }) }; }
          if (route === '/latest' && o.offline) { o.offline--; throw new Error('offline'); } const out = await S.post(route, body); return { ok: out.status < 400, status: out.status, json: async () => out.body }; };
        const ctx = { self, Date, fetch: net, Response: class { constructor(b) { this.b = b; } async text() { return this.b; } } }; if (!o.noStore) ctx.caches = caches; vm.runInNewContext(swSrc, ctx); return () => new Promise((res) => events.push({ waitUntil: res })); };
      return { shown, acks, store, boot }; };
    const TK = 'KXNBAGAME-26DEC28U5-AAA'; const arm = async (S, ep) => { await S.run(); await S.post('/subscribe', { endpoint: ep }); await S.post('/rules', { endpoint: ep, id: 'a1', ticker: TK, title: 'Alert 1', op: 'bid>=', price: 0.8 }); S.kalshi[TK] = S.q(0.81, 0.83); await S.run(0); };
    let S = await logger('u5a', { env: { EVERY: '1' } }); let ep = 'https://web.push.apple.com/QU5a';
    try { await arm(S, ep); const d = device(S, ep, { dropAck: 3 }); await d.boot()(); assert.strictEqual(d.shown.length, 1); assert.ok(/"r:/.test(d.store['/shown'] || ''), 'what was shown is kept where a restart cannot lose it');
      S.clock += 600000; await S.run(0); assert.strictEqual(S.pushes.length, 2); await d.boot()(); // ten minutes on, a brand-new worker
      assert.strictEqual(d.shown.filter((x) => x.title === 'Alert 1').length, 1, 'the alert is not put on the screen again'); assert.strictEqual(d.acks.length, 1, 'the acknowledgement is sent again instead'); assert.strictEqual(S.db.prepare('SELECT COUNT(*) n FROM jobs WHERE got IS NOT NULL').get().n, 1);
    } finally { S.done(); }
    // a browser with no such storage: the logger's own mark keeps the repeat quiet
    S = await logger('u5b', { env: { EVERY: '1' } }); ep = 'https://web.push.apple.com/QU5b';
    try { await arm(S, ep); const d = device(S, ep, { dropAck: 3, noStore: true }); await d.boot()(); S.clock += 600000; await S.run(0); await d.boot()();
      const p1 = d.shown.filter((x) => x.title === 'Alert 1'); assert.strictEqual(p1.length, 2); assert.deepStrictEqual(p1.map((x) => x.renotify), [true, false], 'offered a second time, it does not buzz a second time');
    } finally { S.done(); }
    // an error page that happens to be JSON
    S = await logger('u5c', { env: { EVERY: '1' } }); ep = 'https://web.push.apple.com/QU5c';
    try { await arm(S, ep); const d = device(S, ep, { err503: 1 }); await d.boot()(); assert.deepStrictEqual(d.shown.map((x) => x.title), ['Alert 1'], 'a 503 is a failed fetch: tried again in the same wake-up, not shown as "Nothing new"'); } finally { S.done(); }
    // shown late, after the price has gone
    S = await logger('u5d', { env: { EVERY: '1' } }); ep = 'https://web.push.apple.com/QU5d';
    try { await arm(S, ep); const d = device(S, ep, { offline: 3 }); await d.boot()(); S.kalshi[TK] = S.q(0.24, 0.26); S.clock += 600000; await S.run(0); await d.boot()();
      const late = d.shown.find((x) => x.title === 'Alert 1'); assert.ok(late, 'delivered on the second wake-up'); assert.ok(!/Now 81¢/.test(late.body), late.body); assert.ok(/^10 minutes ago: Reached with 81¢ bid, 83¢ ask on Kalshi\./.test(late.body), 'it says what the price was and when: ' + late.body);
    } finally { S.done(); }
  });

  await check('U6 quotes that cannot be traded: nothing offered at the ask, a closed or crossed Polymarket book, and two trade tapes read at different moments', async () => {
    // ask size
    assert.strictEqual(Core.buyable({ bid: 0.55, ask: 0.56, askSize: 0 }).why, 'empty'); assert.strictEqual(Core.buyable({ bid: 0.55, ask: 0.56, askSize: 20 }).ok, true); assert.strictEqual(Core.buyable({ bid: 0.55, ask: 0.56 }).ok, true, 'not told is not the same as none'); assert.strictEqual(Core.buyable({ bid: 0.55, ask: 0.56, askSize: null }).ok, true);
    const g = (aq) => ({ lg: 'nba', event: 'R', state: 'live', a: 'SAS', b: 'MEM', an: 'Spurs', bn: 'Grizzlies', at: 'R-SAS', bt: 'R-MEM', ab: 0.29, aa: 0.3, bb: 0.7, ba: 0.71, aq, bq: 100, sa: 30, sb: 38, period: 2, clock: 600 });
    const some = B.gameSignals(g(20), null, 0.71, 1000)[0]; const none = B.gameSignals(g(0), null, 0.71, 1000)[0]; const untold = B.gameSignals(g(undefined), null, 0.71, 1000)[0];
    assert.strictEqual(B.entryCheck(some, 1000), null); assert.strictEqual(B.entryCheck(none, 1000), 'nothing offered at the ask'); assert.strictEqual(B.entryCheck(untold, 1000), null);
    const sp = fs.readFileSync(path.join(root, 'lib', 'sports.js'), 'utf8'); assert.ok(/askSize: a !== null && a > 0 && a < 1 \? num\(m\.yes_ask_size_fp\) : null/.test(sp) && /aq: g\.a\.askSize, bq: g\.b\.askSize/.test(sp), 'the size at the ask travels from Kalshi to the logger');
    // Polymarket book state
    const Sp = require(path.join(root, 'lib', 'sports.js')); const realFetch = global.fetch; let market = {};
    global.fetch = async (u) => (String(u).indexOf('gamma-api.polymarket.com') >= 0 ? { ok: true, status: 200, json: async () => [{ title: 'Chiefs vs. Broncos', markets: [Object.assign({ sportsMarketType: 'moneyline', outcomes: '["Chiefs","Broncos"]', outcomePrices: '["0.81","0.19"]', conditionId: '0xpm' }, market)] }] } : { ok: true, status: 200, json: async () => ({}) });
    try { const L = Sp.LEAGUES.nfl; const den = { code: 'DEN', name: 'Broncos', full: 'Denver Broncos' }; const kc = { code: 'KC', name: 'Chiefs', full: 'Kansas City Chiefs' }; let n = 0; const ask = () => Sp.polyGame(L, { event: 'KXNFLGAME-26DEC27U6PM' + (++n), day: '20261227', a: den, b: kc });
      market = { bestBid: 0.81, bestAsk: 0.82, closed: false, active: true, acceptingOrders: true }; let r = await ask(); assert.deepStrictEqual(r.bid, [0.18, 0.81], 'control: an open book gives Denver 18¢');
      market = { bestBid: 0.81, bestAsk: 0.82, closed: true, active: false, acceptingOrders: false }; r = await ask(); assert.strictEqual(r.bid, null, 'a closed market still reports its last bid: not a price'); assert.strictEqual(r.shut, true); assert.deepStrictEqual(r.price, [0.19, 0.81], 'the last traded prices are kept for reference');
      market = { bestBid: 0.81, bestAsk: 0.82, acceptingOrders: false }; r = await ask(); assert.strictEqual(r.bid, null, 'nor one that is not taking orders');
      market = { bestBid: 0.81, bestAsk: 0.75, closed: false, active: true, acceptingOrders: true }; r = await ask(); assert.strictEqual(r.bid, null, 'an 81¢ bid over a 75¢ ask is refused before the other side is worked out from it (it gave Denver 25¢)'); assert.strictEqual(r.crossed, true);
    } finally { global.fetch = realFetch; }
    // the two tapes of a game
    const U = require(path.join(root, 'lib', 'ufc.js')); const realNow = Date.now; const T0 = 1798477200; let now = T0; Date.now = () => now * 1000; let failKC = true;
    const tr = (ago, qty) => ({ created_time: new Date((T0 - ago) * 1000).toISOString(), taker_side: 'yes', yes_price_dollars: '0.50', no_price_dollars: '0.50', count_fp: String(qty) });
    global.fetch = async (u) => { u = String(u); const t = /ticker=([^&]+)/.exec(u); const tk = t ? decodeURIComponent(t[1]) : ''; if (/U6-KC$/.test(tk) && failKC) return { ok: false, status: 404, json: async () => ({}) };
      const trades = /U6-DEN$/.test(tk) ? (now === T0 ? [tr(120, 36000)] : [tr(-5, 40000), tr(120, 36000)]) : [tr(-8, 128000), tr(110, 36000)]; return { ok: true, status: 200, json: async () => ({ trades, cursor: '' }) }; };
    try { const game = { a: { ticker: 'U6-DEN' }, b: { ticker: 'U6-KC' } };
      await assert.rejects(U.flow(game, 600, 3), 'one side failed: no figure at all'); failKC = false; now += 10; const both = await U.flow(game, 600, 3);
      assert.deepStrictEqual([both.m10.a, both.m10.b], [38000, 82000], 'ten seconds later both sides are read again, to the same moment (Denver\'s first read is not reused)'); assert.strictEqual(Math.round(both.m10.b / (both.m10.a + both.m10.b) * 1000) / 10, 68.3);
      assert.strictEqual(B.flowSignals({ lg: 'nfl', event: 'E', state: 'upcoming', an: 'Broncos', bn: 'Chiefs', at: 'U6-DEN', bt: 'U6-KC', ab: 0.57, aa: 0.59, bb: 0.41, ba: 0.43, f10: [both.m10.a, both.m10.b] }, now).length, 0, '68.3% opens nothing');
      now += 5; const again = await U.flow(game, 600, 3); assert.strictEqual(again, both, 'and inside 20 seconds the pair is reused as a pair');
    } finally { global.fetch = realFetch; Date.now = realNow; }
  });

  await check('U7 the page: one sale estimate for both screens, journal taps checked against the price as it is, and the top summary names the team picked', () => {
    const feeAt = (v, p, n) => (v === 'kalshi' ? Core.takerFee(p, n) : 0); const mkSale = (nowMs) => new Function('venueOf', 'has', 'feeAt', 'Core', 'Date', cut('  function saleOf(x, sq) {', '  var agoMs = ') + '\n return saleOf;')((x) => x.venue || 'kalshi', (v) => v !== null && v !== undefined, feeAt, Core, { now: () => nowMs });
    const T = 1798000000000; const saleOf = mkSale(T); const K = { venue: 'kalshi', qty: 100 }; const P = { venue: 'polymarket', qty: 100 };
    let v = saleOf(K, { bid: 0.26, size: null, at: T - 1000 }); assert.strictEqual(v.depth, 'unknown'); assert.strictEqual(v.firm, false, 'unknown Kalshi depth is not a firm sale on either screen'); assert.strictEqual(v.sure, false); assert.strictEqual(Math.round(v.net * 100) / 100, 24.65, 'the $24.65 is still worked out, to be shown as an estimate');
    v = saleOf(K, { bid: 0.26, size: 3, at: T - 1000 }); assert.deepStrictEqual([v.depth, v.can, v.left, v.firm], ['part', 3, 97, false]);
    v = saleOf(K, { bid: 0.26, size: 300, at: T - 1000 }); assert.deepStrictEqual([v.depth, v.firm, v.sure], ['whole', true, true]);
    v = saleOf(K, { bid: 0.26, size: 300, at: T - 100000 }); assert.strictEqual(v.fresh, false, '100 seconds old is past the 90-second limit'); assert.strictEqual(v.firm, false);
    v = saleOf(P, { bid: 0.35, size: null, at: T - 1000 }); assert.deepStrictEqual([v.depth, v.firm, v.sure, v.net], ['none', true, false, 35]);
    v = saleOf(P, { bid: 0.35, size: null, at: T - 100000 }); assert.strictEqual(v.firm, false, 'a Polymarket quote is judged by its own time, not the page\'s');
    assert.strictEqual(Core.QUOTE_MAX_MS, 90000);
    assert.strictEqual((jsApp.match(/saleOf\(x, /g) || []).length >= 3, true, 'the matchup page, the Positions card and the tap all use it');
    assert.ok(/at: pm && Core\.stampMs\(pm\.at\) !== null \? Math\.min\(at \|\| Date\.now\(\), Core\.stampMs\(pm\.at\)\) : at, why: pm && pm\.shut \? 'shut'/.test(jsApp), 'the matchup page uses Polymarket\'s own time and book state');
    assert.ok(/if \(sale\.depth === 'unknown'\) \{ line\('verdict', 'the bid is ' \+ ex\(bid\) \+ ', but Kalshi has not said how many contracts it covers\./.test(jsApp) && /That is an estimate, not a price for the whole position\./.test(jsApp), 'an unverified amount is labelled as an estimate'); // marker updated (935881e follow-up): the bid on this line is shown exactly (ex), to a tenth of a cent when it is not a whole cent
    assert.ok(/var q2 = sellQuote\(x\); var s2 = saleOf\(x, q2\); var ok2 = s2\.firm && has\(s2\.bid\) && Math\.abs\(s2\.bid - bid\) < 1e-9 && \(q2\.cond \|\| null\) === \(sq\.cond \|\| null\);/.test(jsApp) && /if \(!ok2\) \{ renderJournal\(true, true\);/.test(jsApp), 'a one-tap sale is judged again at the tap');
    assert.ok(/if \(cur\.d && cur\.d\.event === d\.event\) d = cur\.d;[\s\S]{0,500}?var pend = !!st\.pend; var ref = pend && st\.base \? st\.base : st\.ack;\s+var was = ref \? \{ price: ref\.price, qty: ref\.qty, target: ref\.target, k: sideK\(\) \? st\.tk : null \} : \{ price: st\.price, qty: st\.qty, target: st\.target, k: sideK\(\) \? st\.tk : null \}; fill\(\);/.test(jsApp) && /source: typed \? 'manual' : 'quote'/.test(jsApp) && /i\.addEventListener\('input', function \(\) \{ st\.typed\[key\] = true;/.test(jsApp), 'an untouched sheet is worked out again at Save; typed numbers are kept and marked as typed'); // marker updated: typing is now tracked per box (st.typed), and the behaviour itself is exercised in the W checks below. Updated again (1f3f333 follow-up): "what it was" is read from what the person last saw (st.ack), because the sheet now follows the page. And again (420cb5b follow-up): with a change behind the sheet still owed, it is what they saw before that change (st.base)
    assert.ok(/var third = d\.model\.live \? \[last\(d\[k\]\.name\) \+ ', model estimate'/.test(jsApp) && /var sel = cs\.tk \? Core\.sideOf\(d, cs\.tk\) : null; var k = sel \|\| \(d\.favA \? 'a' : 'b'\);/.test(jsApp) && !/\['Model estimate', pct0\(pick/.test(jsApp), 'the top summary follows the team picked and names it');
    assert.ok(/var book = Core\.buyable\(\{ bid: p\.bid, ask: p\.ask, askSize: p\.askSize \}\);/.test(jsApp), 'the calculator refuses an ask with nothing offered');
  });

  console.log(results.join('\n')); console.log(process.exitCode ? '\nSome review checks failed.' : '\nAll review checks passed.');
})();
