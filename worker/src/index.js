import { SETUPS, REPORT, SAMPLE_TOL, STOP_WINDOW, gameSignals, tennisSignals, fightSignals, flowSignals, favStats, manage, netCents, summarize, phases, whaleGrades, whaleSplit, cents, exitBy, entryCheck, legacyIds, setNow } from './brain.js';
import core from '../../assets/core.js';
// Court Edge logger (Cloudflare Worker).
// Every minute: read the app's own endpoints, store a price and score snapshot for each tennis match
// in play and each NBA or NFL game near its start, record new big whale adds and injury report
// changes for key players, and send a phone notification for each new one.
// It also answers a few small requests from the app so a phone can sign up for notifications.

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)',
  'CREATE TABLE IF NOT EXISTS subs (endpoint TEXT PRIMARY KEY, created INTEGER, fails INTEGER DEFAULT 0, tested INTEGER)',
  'CREATE TABLE IF NOT EXISTS sent (id TEXT PRIMARY KEY, last INTEGER, t INTEGER)',
  'CREATE TABLE IF NOT EXISTS alerts (t INTEGER, id TEXT, whale TEXT, cat TEXT, title TEXT, outcome TEXT, added INTEGER, paid REAL, stake INTEGER, cur REAL, last INTEGER)',
  'CREATE TABLE IF NOT EXISTS snaps (t INTEGER, event TEXT, state TEXT, a_bid REAL, a_ask REAL, b_bid REAL, b_ask REAL, pm_a REAL, sets TEXT, points TEXT, server TEXT)',
  'CREATE INDEX IF NOT EXISTS snaps_event_t ON snaps (event, t)',
  'CREATE TABLE IF NOT EXISTS gsnaps (t INTEGER, lg TEXT, event TEXT, state TEXT, a_bid REAL, a_ask REAL, b_bid REAL, b_ask REAL, a_score INTEGER, b_score INTEGER, period INTEGER, clock REAL, book_a REAL)',
  'CREATE INDEX IF NOT EXISTS gsnaps_event_t ON gsnaps (event, t)',
  'CREATE TABLE IF NOT EXISTS inj (id TEXT PRIMARY KEY, lg TEXT, team TEXT, name TEXT, tag TEXT, t INTEGER, big INTEGER DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS injlog (t INTEGER, lg TEXT, team TEXT, name TEXT, was TEXT, now TEXT, event TEXT, mid REAL, lo REAL, hi REAL, pushed INTEGER)',
  'CREATE INDEX IF NOT EXISTS injlog_t ON injlog (t)',
  'CREATE TABLE IF NOT EXISTS rules (id TEXT PRIMARY KEY, endpoint TEXT, ticker TEXT, title TEXT, op TEXT, price REAL, url TEXT, created INTEGER, fired INTEGER)',
  'CREATE INDEX IF NOT EXISTS rules_fired ON rules (fired)',
  // the rule check reads open alerts market by market
  'CREATE INDEX IF NOT EXISTS rules_open_ticker ON rules (fired, ticker)',
  // a phone's own list of alerts is read by phone, open ones first
  'CREATE INDEX IF NOT EXISTS rules_endpoint ON rules (endpoint, fired, created)',
  // ...and the ones that have fired, newest first, without sorting them each time the list is asked for
  'CREATE INDEX IF NOT EXISTS rules_done ON rules (endpoint, created) WHERE fired IS NOT NULL',
  // The shared notes (wallet moves, injury changes, research alerts): one row each, written in the SAME transaction as
  // the record that stops the thing being announced twice. woke: when the wake-ups for it were queued (NULL: still owed).
  'CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, t INTEGER, kind TEXT, research INTEGER DEFAULT 0, body TEXT, woke INTEGER)',
  'CREATE INDEX IF NOT EXISTS notes_t ON notes (t)',
  // Alerts a phone has switched off (paused or deleted), with the revision that did it. Kept apart from rules, so a
  // removed rule really is gone from there, and kept for two weeks, so a change older than the switch-off can be refused.
  'CREATE TABLE IF NOT EXISTS rules_off (id TEXT PRIMARY KEY, endpoint TEXT, rev INTEGER, t INTEGER)',
  // every plan the decision engine opens, as a paper trade, and how it ended
  'CREATE TABLE IF NOT EXISTS signals (id TEXT PRIMARY KEY, t INTEGER, setup TEXT, lg TEXT, event TEXT, side TEXT, name TEXT, ticker TEXT, title TEXT, url TEXT, entry REAL, target REAL, deadline INTEGER, model REAL, why TEXT, ctx TEXT, status TEXT, exit REAL, exit_t INTEGER, net REAL, m5 REAL, m15 REAL, hi REAL, lo REAL, last REAL)',
  'CREATE INDEX IF NOT EXISTS signals_status ON signals (status)',
  // open paper trades are read oldest first every minute: in order off the index, with no sort
  'CREATE INDEX IF NOT EXISTS signals_status_t ON signals (status, t)',
  'CREATE INDEX IF NOT EXISTS signals_t ON signals (t)',
  'CREATE INDEX IF NOT EXISTS alerts_t ON alerts (t)',
  // The outbox. A phone alert is written here in the same transaction as the thing that caused it, then sent, and sent
  // again if the push service was briefly unreachable. note is the text for one phone's own alert; NULL means "wake this
  // phone, the shared notes are waiting". done: when it was finished, or a negative number when it was cancelled or given
  // up on. A phone's own alert is finished when the phone says it displayed it (got), not when the push service took the
  // wake-up: sent is when a wake-up was first accepted, wakes how many have been.
  'CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, endpoint TEXT, note TEXT, t INTEGER, tries INTEGER DEFAULT 0, next INTEGER, done INTEGER, got INTEGER, sent INTEGER, wakes INTEGER DEFAULT 0, offered INTEGER)',
  'CREATE INDEX IF NOT EXISTS jobs_done ON jobs (done, next)',
  'CREATE INDEX IF NOT EXISTS jobs_endpoint ON jobs (endpoint, t)',
  // a phone's waiting alerts are read newest first, in one fixed order (t, then id), straight off this index
  'CREATE INDEX IF NOT EXISTS jobs_endpoint_id ON jobs (endpoint, t, id)',
  // The pre-game price of each game, with everything it rests on: the market it is for (ticker), the quote's own time
  // (t), the start time it was judged against (start) and where that start came from (src: 'espn' confirmed, 'app' not
  // said, 'own' this logger's saved rows). p is NULL when no quote qualified. It is written once a start is confirmed
  // and then only read back, unless the start it was judged against turns out to be wrong: then it is corrected
  // (fixed = when) and the trades opened from the wrong figure are flagged.
  'CREATE TABLE IF NOT EXISTS pregame (event TEXT PRIMARY KEY, ticker TEXT, p REAL, t INTEGER, start INTEGER, src TEXT, fixed INTEGER)',
];
// Columns added after the first release, in the order they were added. APPEND ONLY: the position in this list is the
// schema version (kv 'schema'), so a start applies only what is new, and a database from any earlier release (or from
// before versions were kept, where "already there" is the normal answer) is brought forward the same way.
const MIGRATIONS = [
  'ALTER TABLE inj ADD COLUMN big INTEGER DEFAULT 0', 'ALTER TABLE subs ADD COLUMN tested INTEGER', 'ALTER TABLE signals ADD COLUMN verified INTEGER', 'ALTER TABLE sent ADD COLUMN amt REAL',
  // which market each side of a game row is, and when the app built the row: the two sides can swap places between polls
  'ALTER TABLE gsnaps ADD COLUMN a_ticker TEXT', 'ALTER TABLE gsnaps ADD COLUMN b_ticker TEXT', 'ALTER TABLE gsnaps ADD COLUMN src INTEGER',
  // when each sample was really observed, which samples nobody observed in time, and when the trade was last looked at
  'ALTER TABLE signals ADD COLUMN m5_t INTEGER', 'ALTER TABLE signals ADD COLUMN m15_t INTEGER', 'ALTER TABLE signals ADD COLUMN miss TEXT', 'ALTER TABLE signals ADD COLUMN seen INTEGER',
  'ALTER TABLE rules ADD COLUMN checked INTEGER',
  // when a rule's market was last asked about, answered or not, so a market that keeps failing does not hold the queue
  'ALTER TABLE rules ADD COLUMN tried INTEGER',
  'ALTER TABLE jobs ADD COLUMN sent INTEGER', 'ALTER TABLE jobs ADD COLUMN wakes INTEGER DEFAULT 0',
  // when an alert was first handed to its phone, so a second hand-over can say it is a repeat
  'ALTER TABLE jobs ADD COLUMN offered INTEGER',
  'ALTER TABLE pregame ADD COLUMN start INTEGER', 'ALTER TABLE pregame ADD COLUMN src TEXT', 'ALTER TABLE pregame ADD COLUMN fixed INTEGER',
  // a plan's own stop: when it was reached and which one (see manage), and a mark on trades opened from a wrong input
  'ALTER TABLE signals ADD COLUMN stop_t INTEGER', 'ALTER TABLE signals ADD COLUMN stop TEXT', 'ALTER TABLE signals ADD COLUMN flag TEXT',
  // rule revisions: the phone's own clock for the last change it made to the rule
  'ALTER TABLE rules ADD COLUMN rev INTEGER',
  // when each game or bout was due to start, as the app said it that minute (the UFC "bout before it ended" test needs it)
  'ALTER TABLE gsnaps ADD COLUMN start INTEGER',
  // when a listed player was first missing from a good injury report (cleared only when a second report agrees)
  'ALTER TABLE inj ADD COLUMN gone INTEGER',
  // 1 when this phone has asked for research alerts (the engine's paper-trade setups). Not asked: it gets none of them.
  'ALTER TABLE subs ADD COLUMN research INTEGER',
  // A reached rule keeps what was seen when it was reached (hitq, the alert's text) and whether its alert has been
  // queued. The crossing is recorded first, for every rule it reached, in one statement; queueing follows and can be
  // picked up again after a failure, so a price that touched a level for one minute is not lost with a write.
  'ALTER TABLE rules ADD COLUMN hitq TEXT', 'ALTER TABLE rules ADD COLUMN queued INTEGER',
  // Delivery is scheduled by phone: lease is when this phone's current delivery run may be taken over by another, and
  // claim marks the jobs that run took. ver: this phone has sent a change with a revision (see /rules).
  'ALTER TABLE subs ADD COLUMN lease INTEGER', 'ALTER TABLE jobs ADD COLUMN claim INTEGER', 'ALTER TABLE subs ADD COLUMN ver INTEGER',
  // when a per-phone record (what it has shown, its test notes) was last written, so it can be dropped when it is old
  'ALTER TABLE kv ADD COLUMN t INTEGER',
  // gen: which sign-up of this push address a row belongs to. A new one is made every time the address signs up from
  // nothing, so a change that was let in before the phone signed off cannot land on the sign-up that came after.
  'ALTER TABLE subs ADD COLUMN gen TEXT',
  // pre: the pre-game chance the score model was given for this row's first market THAT minute (NULL: it had none).
  // pre_k = 1 marks a row written by a build that records it, so "had none" can be told from "from before this".
  'ALTER TABLE gsnaps ADD COLUMN pre REAL', 'ALTER TABLE gsnaps ADD COLUMN pre_k INTEGER',
  // 935881e follow-up: the injury source's own id for a player, so the same player under another spelling is one player
  'ALTER TABLE inj ADD COLUMN aid TEXT',
  // et: the date the report itself gives the entry that was last taken (not when the logger read it). An entry dated
  // before the one already held is an older copy of the report, and changes nothing.
  'ALTER TABLE inj ADD COLUMN et INTEGER',
  // asked: when a settled trade's result was last asked of Kalshi without an answer (see the sweep of old results).
  'ALTER TABLE signals ADD COLUMN asked INTEGER',
  // NULL is off, including every existing subscription. A map stores just
  // event tickers and when each was added, never positions or watch history.
  'ALTER TABLE subs ADD COLUMN igames TEXT',
  'ALTER TABLE subs ADD COLUMN irev INTEGER DEFAULT 0',
  'ALTER TABLE notes ADD COLUMN game TEXT',
  'ALTER TABLE notes ADD COLUMN kickoff INTEGER',
];
// Rows written before a change of format, brought to the new one. Each runs once (kv 'mig:<name>') and is safe to repeat.
const DATA_FIXES = [
  // Money-flow trades used to be named for the side of the screen ('a' or 'b'); they are now named for the market.
  ['flow-ids', ["UPDATE OR IGNORE signals SET id = replace(id, '|a|', '|' || ticker || '|') WHERE ticker IS NOT NULL AND setup IN ('ufc_flow','ufc_flow_hold','nfl_flow','nfl_flow_hold') AND id LIKE '%|a|%'",
    "UPDATE OR IGNORE signals SET id = replace(id, '|b|', '|' || ticker || '|') WHERE ticker IS NOT NULL AND setup IN ('ufc_flow','ufc_flow_hold','nfl_flow','nfl_flow_hold') AND id LIKE '%|b|%'"]],
];
let ready = false;
async function ensure(env) {
  if (ready) return; await env.DB.batch(SCHEMA.map((q) => env.DB.prepare(q)));
  // "duplicate column name" is the normal answer for a column that is already there. Anything else (the database was
  // briefly unavailable, say) is a real failure: it is thrown, nothing is marked ready, and the next request tries again.
  const have = Math.min(MIGRATIONS.length, Math.max(0, Number(await kvGet(env, 'schema')) || 0));
  for (let i = have; i < MIGRATIONS.length; i++) { try { await env.DB.prepare(MIGRATIONS[i]).run(); } catch (e) { if (!/duplicate column name/i.test(String(e && e.message))) throw e; } }
  if (have !== MIGRATIONS.length) await kvSet(env, 'schema', String(MIGRATIONS.length)); // written only after every step succeeded
  for (const [name, list] of DATA_FIXES) { if (await kvGet(env, 'mig:' + name)) continue; for (const q of list) await env.DB.prepare(q).run(); await kvSet(env, 'mig:' + name, '1'); }
  ready = true;
}

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const kvGet = async (env, k) => { const r = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first(); return r ? r.v : null; };
const kvSet = (env, k, v) => env.DB.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, String(v)).run();
// The same for a phone's own records, which carry the time they were written so that old ones can be dropped (RETENTION.device).
const kvPut = (env, k, v, t) => env.DB.prepare('INSERT INTO kv (k, v, t) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, t = excluded.t').bind(k, String(v), t).run();
// Everything kept for one phone, as statements for one transaction: its sign-up, its alerts and switch-off records,
// everything queued for it, and the two records under its hashed address (what it has shown, its test notes). Used when
// a phone signs off and when its push service says the address is gone. Nothing that names the phone is left behind.
// The statements for one phone are ALWAYS run in one transaction (deliver packs them whole, never across two), and the
// sign-up row goes last: if the transaction fails the phone is still on record with everything of its own, and the
// next run finds it and tries again. Split across two batches, a failure in the second left the sign-up gone and a
// job behind with nothing to lead back to it.
// `own` (optional): the sign-up the decision was made about, as { gen }. A push service's "this address is gone" can
// come back long after it was asked, and the phone may have signed off and on again in between: the answer is about
// the OLD sign-up. Every statement then applies only while that sign-up is still the one on record, so the late
// answer removes nothing of the new one. (It used to take the replacement and its alert with it.)
const forget = async (env, ep, own) => { const key = await sha(ep); const cond = own ? ' AND ' + SAME_SUB : ''; const b = (st, ...v) => (own ? st.bind(...v, ep, own.gen === undefined ? null : own.gen) : st.bind(...v));
  return [b(env.DB.prepare('DELETE FROM rules WHERE endpoint = ?' + cond), ep), b(env.DB.prepare('DELETE FROM rules_off WHERE endpoint = ?' + cond), ep),
    b(env.DB.prepare('DELETE FROM jobs WHERE endpoint = ?' + cond), ep), b(env.DB.prepare('DELETE FROM kv WHERE (k = ? OR k = ?)' + cond), 'ack:' + key, 'pn:' + key), own ? env.DB.prepare('DELETE FROM subs WHERE endpoint = ? AND gen IS ?').bind(ep, own.gen === undefined ? null : own.gen) : env.DB.prepare('DELETE FROM subs WHERE endpoint = ?').bind(ep)]; };
const lastKey = (n) => { const t = String(n || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' '); return t[t.length - 1] || ''; };

// The key pair that proves pushes come from this logger. Made once, kept in the database.
async function vapid(env) {
  const saved = await kvGet(env, 'vapid');
  if (saved) return JSON.parse(saved);
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const v = { priv: await crypto.subtle.exportKey('jwk', pair.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)) };
  // Made at most once. The first requests to a new logger can arrive together and each make a pair: only the first to
  // be stored is kept (the write never replaces one that is there), and every request answers with the stored pair,
  // not the one it made. Three first requests used to hand out three different keys, two of which no push would match.
  await env.DB.prepare('INSERT OR IGNORE INTO kv (k, v) VALUES (?, ?)').bind('vapid', JSON.stringify(v)).run();
  const kept = await kvGet(env, 'vapid');
  return kept ? JSON.parse(kept) : v;
}

// A push with no body: the phone wakes the app's service worker, which fetches the alert text itself.
async function push(env, endpoint, keys) {
  if (!pushHost(endpoint)) return 410; // not a push service: treated as gone, so the row is removed
  const aud = new URL(endpoint).origin;
  const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.APP_URL });
  const key = await crypto.subtle.importKey('jwk', keys.priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned));
  const r = await fetch(endpoint, Object.assign({ method: 'POST', headers: { TTL: '3600', Urgency: 'high', Authorization: 'vapid t=' + unsigned + '.' + b64u(sig) + ', k=' + keys.pub } }, within(8000)));
  return r.status;
}

// One phone's own notes (its price alerts and tests) sit beside the shared ones, then that phone alone is pushed.
async function tellOne(env, ep, n) {
  const k = 'pn:' + (await sha(ep)); const old = JSON.parse((await kvGet(env, k)) || '[]');
  await env.DB.prepare('INSERT INTO kv (k, v, t) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM subs WHERE endpoint = ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, t = excluded.t').bind(k, JSON.stringify([n].concat(old).slice(0, 6)), n.t, ep).run(); // nothing is kept under an address that has signed off meanwhile
  // Which sign-up this push is for, read before it is sent: if the push service answers "gone" after the phone has
  // signed up again, that answer is about the old sign-up and removes nothing of the new one (see forget).
  const me = await env.DB.prepare('SELECT gen FROM subs WHERE endpoint = ?').bind(ep).first();
  let st = 0; try { st = await push(env, ep, await vapid(env)); } catch (e) { st = -1; }
  if ((st === 404 || st === 410) && me) await env.DB.batch(await forget(env, ep, { gen: me.gen === undefined ? null : me.gen }));
  return st;
}
const KALSHI = 'https://api.elections.kalshi.com/trade-api/v2';
const MAX_RULES = 30; // open price alerts per phone
// The ceilings this logger works within, in one place (shown by /status). D1 takes 100 bound values a statement; every
// IN list here is cut to RULE_IN or 90 for that reason.
// phonesPerRun: delivery takes phones, not jobs, so one phone with thirty alerts waiting no longer uses thirty places.
// These are the figures the local burst check (scripts/followup-checks.js) is run at: 500 phones with 30 alerts each
// reached in the same minute. They are tested against local SQLite and a mock push service, not against the hosted
// database or a real one.
const LIMITS = { d1BoundValues: 100, phones: 500, openAlertsPerPhone: 30, marketsPricedPerRun: 120, openTradesPerRun: 300, pushesAtOnce: 8, phonesPerRun: 400, alertsShownPerWakeUp: 6, rulesMarkedPerStatement: 2000 };
const RULE_IN = 80;      // markets named in one query: D1 allows 100 bound values a statement
const RULE_PAGE = 1000;   // rules read per page
const RULE_TICKERS = 120; // markets priced per run: three Kalshi requests. More rules than that take turns.
const qn = (x) => { const v = Number(x); return x !== null && x !== undefined && x !== '' && Number.isFinite(v) ? v : null; };
// Kalshi's own quote for a list of markets, asked for directly. Returns the markets that answered and the tickers whose
// request failed, so "no answer" is never mistaken for "no price". at is when we received it.
export async function kalshiQuotes(tickers, now) {
  const got = new Map(); const failed = new Set();
  for (let k = 0; k < tickers.length; k += 40) {
    const part = tickers.slice(k, k + 40);
    try {
      const r = await fetch(KALSHI + '/markets?limit=200&tickers=' + part.join(','), Object.assign({ headers: { Accept: 'application/json' } }, within(6000))); if (!r.ok) throw new Error('Kalshi ' + r.status);
      const body = await r.json(); const at = Math.max(now, Math.floor(Date.now() / 1000)); // when the answer arrived, not when the run began: a quote that lands after a deadline is after it
      for (const m of body.markets || []) {
        const bid = qn(m.yes_bid_dollars); const ask = qn(m.yes_ask_dollars); const res = String(m.result || '').toLowerCase();
        const open = core.marketOpen(m.status); // a closed market waiting to settle still shows its last quote: nobody can trade it
        got.set(m.ticker, { over: core.marketOver(m.status, m.result), bid: open && bid !== null && bid > 0 ? bid : null, ask: open && ask !== null && ask > 0 && ask < 1 ? ask : null, size: open && bid !== null && bid > 0 ? qn(m.yes_bid_size_fp) : null, askSize: open && ask !== null && ask > 0 && ask < 1 ? qn(m.yes_ask_size_fp) : null, at, status: m.status, tradable: open,
          result: res === 'yes' || res === 'no' ? res : res === 'scalar' && payout(m.settlement_value_dollars) !== null ? 'scalar' : null, settle: payout(m.settlement_value_dollars) });
      }
    } catch (e) { for (const t of part) failed.add(t); }
  }
  return { got, failed };
}
// Does this quote meet the rule? A sell-price rule needs a bid that can really be sold into; a buy-price rule needs a real ask.
export function ruleHit(op, price, q, now) {
  if (op === 'ask<=') { const b = core.buyable(q, now, SAMPLE_TOL); return b.ok && b.ask <= price + 1e-9; }
  const s = core.sellable(q, now, SAMPLE_TOL); if (!s.ok) return false; // no bid, an empty bid, a crossed or an old quote is not a price
  return op === 'bid>=' ? s.bid >= price - 1e-9 : op === 'bid<=' ? s.bid <= price + 1e-9 : false;
}
// Personal price alerts: "tell me when this side's bid reaches 80c". Checked against Kalshi's own quote.
// Every open rule gets its turn: the least recently checked go first (then by id, so the order is stable), and a rule
// is only marked checked when its market's quote actually came back. With more markets than one run can price, the rest
// wait a minute; `oldest` in the result says how long the longest-waiting rule has gone unchecked.
async function checkRules(env, now) {
  const total = ((await env.DB.prepare('SELECT COUNT(*) n FROM rules WHERE fired IS NULL').first()) || {}).n || 0;
  if (!total) { const q0 = await queueReached(env, now); return Object.assign({ open: 0, checked: 0, fired: 0, oldest: 0 }, q0 ? { queued: q0 } : {}); }
  // An alert nobody has touched for four days is retired. Marked -2, not -1: -1 means its MARKET closed before the
  // price was reached, and a market that is still trading was being listed under that label when the alert simply
  // ran out of time.
  await env.DB.prepare('UPDATE rules SET fired = -2 WHERE fired IS NULL AND created < ?').bind(now - RULE_DAYS * 86400).run();
  // Markets first, then rules. The RULE_TICKERS markets least recently ASKED ABOUT (answered or not, so markets that
  // keep failing do not hold the queue) are priced, and then EVERY open rule on those markets is judged against the same
  // snapshot. Choosing rules first and cutting the list at 900 left the 31st phone out when 31 phones watched the same
  // 30 markets: it never saw a touch the other 30 were told about.
  const tk = ((await env.DB.prepare('SELECT ticker, MIN(COALESCE(tried, checked, 0)) o FROM rules WHERE fired IS NULL GROUP BY ticker ORDER BY o, ticker LIMIT ' + RULE_TICKERS).all()).results) || [];
  const tickers = tk.map((r) => r.ticker).filter(Boolean);
  // The rules are read BEFORE Kalshi is asked, in stable pages by id so a market with thousands of rules is read to
  // the end. A rule created or re-armed while Kalshi is answering is then simply not in this minute's list, and one
  // changed in that time no longer matches what was read (see `same` below): neither can be reached by a quote that
  // was asked for before it existed.
  const open = [];
  for (let k = 0; k < tickers.length; k += RULE_IN) {
    const part = tickers.slice(k, k + RULE_IN); let after = '';
    for (;;) {
      const rows = ((await env.DB.prepare('SELECT * FROM rules WHERE fired IS NULL AND id > ? AND ticker IN (' + part.map(() => '?').join(',') + ') ORDER BY id LIMIT ' + RULE_PAGE).bind(after, ...part).all()).results) || [];
      for (const r of rows) open.push(r);
      if (rows.length < RULE_PAGE) break; after = rows[rows.length - 1].id;
    }
  }
  const { got, failed } = await kalshiQuotes(tickers, now); let checked = 0;
  // A market Kalshi left out of an otherwise good answer is as unknown as one whose request failed: tried, not checked.
  const answered = tickers.filter((t) => got.has(t)); const omitted = tickers.filter((t) => !got.has(t) && !failed.has(t));
  // What this minute's quotes decide, as two lists of [rule id, revision]: rules reached, and rules whose market has
  // closed. Everything written about a rule is conditional on the rule still being the one that was read (same
  // revision; every change to a rule moves it). A rule edited, paused, re-armed or moved to another market while
  // Kalshi was answering is left alone: the old market closing must not retire the new one, and a touch from before a
  // re-arm must not fire it.
  const hit = []; const shut = []; const said = {}; let waitq = 0;
  for (const r of open) {
    const m = got.get(r.ticker); if (!m) continue; checked++; const key = [r.id, r.rev === undefined ? null : r.rev];
    // Retired only when the market is FINISHED (a result, or a status Kalshi uses after trading has ended). A market
    // that is paused, or whose status did not come through, is neither finished nor quotable: the rule is left armed
    // and simply not judged this minute. An answer with no status used to retire the rule for good, and the 85c
    // crossing a minute later reached nobody.
    if (m.over) { shut.push(key); continue; } // the market closed before the price was reached
    if (!m.tradable) { waitq++; continue; }
    if (qn(m.at) !== null && qn(r.created) !== null && m.at < r.created) continue; // a quote from before the rule existed cannot reach it
    if (!ruleHit(r.op, r.price, m, m.at)) continue;
    hit.push(key);
    if (!said[r.ticker]) said[r.ticker] = 'Reached with ' + (m.bid !== null ? centsOf(m.bid) + ' bid' : 'no bid') + ', ' + (m.ask !== null ? centsOf(m.ask) + ' ask' : 'no ask') + ' on Kalshi. Checked about once a minute, so the price may have moved since.';
  }
  // The crossing is recorded for EVERY rule it reached in one transaction, before any alert is queued: each statement
  // takes its list as one value (a JSON array), so 15,000 rules are a handful of statements, not 15,000, and there is no
  // page boundary for a failure to fall on. It used to be written rule by rule in pages of 25 with the alert beside it:
  // a failed page left its rules armed, the price fell back the next minute, and six phones of 31 were never told.
  const pairs = '(SELECT json_extract(value, \'$[0]\') id, json_extract(value, \'$[1]\') rev FROM json_each(?))'; const PER = LIMITS.rulesMarkedPerStatement; const stmts = [];
  for (let k = 0; k < hit.length; k += PER) stmts.push(env.DB.prepare('UPDATE rules SET fired = ?, queued = NULL, hitq = (SELECT j.value FROM json_each(?) j WHERE j.key = rules.ticker) FROM ' + pairs + ' h WHERE rules.id = h.id AND rules.fired IS NULL AND rules.rev IS h.rev').bind(now, JSON.stringify(said), JSON.stringify(hit.slice(k, k + PER))));
  for (let k = 0; k < shut.length; k += PER) stmts.push(env.DB.prepare('UPDATE rules SET fired = -1 FROM ' + pairs + ' h WHERE rules.id = h.id AND rules.fired IS NULL AND rules.rev IS h.rev').bind(JSON.stringify(shut.slice(k, k + PER))));
  for (let k = 0; k < tickers.length; k += RULE_IN) { const part = tickers.slice(k, k + RULE_IN); stmts.push(env.DB.prepare('UPDATE rules SET tried = ? WHERE fired IS NULL AND created <= ? AND ticker IN (' + part.map(() => '?').join(',') + ')').bind(now, now, ...part)); }
  for (let k = 0; k < answered.length; k += RULE_IN) { const part = answered.slice(k, k + RULE_IN); stmts.push(env.DB.prepare('UPDATE rules SET checked = ? WHERE fired IS NULL AND created <= ? AND ticker IN (' + part.map(() => '?').join(',') + ')').bind(now, now, ...part)); }
  // (tried and checked are set after the marks, in the same transaction, and only touch rules that are still open)
  if (stmts.length) await env.DB.batch(stmts);
  const fired = ((await env.DB.prepare('SELECT COUNT(*) n FROM rules WHERE fired = ?').bind(now).first()) || {}).n || 0;
  const queued = await queueReached(env, now); // this minute's, and any an earlier run reached and could not queue
  const old = await env.DB.prepare('SELECT MIN(COALESCE(checked, created)) t FROM rules WHERE fired IS NULL').first();
  const unknown = failed.size + omitted.length;
  return { open: total, markets: tickers.length, checked, fired, queued, unknown, paused: waitq || undefined, oldest: old && old.t ? Math.max(0, now - old.t) : 0, error: unknown ? 'Kalshi did not answer for ' + unknown + ' market' + (unknown === 1 ? '' : 's') + (omitted.length ? ' (' + omitted.length + ' left out of a good answer)' : '') : null };
}
// Queue the alert of every rule that has been reached and has none queued yet, for phones that are still signed up.
// One statement builds the alerts and one marks the rules, in one transaction. If it fails, the rules stay reached and
// unqueued and the next run does it: the job ids are the same, so nothing is queued twice. A crossing older than
// GIVE_UP is not announced late.
async function queueReached(env, now) {
  const since = now - GIVE_UP;
  const owed = ((await env.DB.prepare('SELECT COUNT(*) n FROM rules WHERE fired > ? AND queued IS NULL').bind(since).first()) || {}).n || 0; if (!owed) return 0;
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO jobs (id, endpoint, note, t, tries, next) SELECT 'r:' || r.id || ':' || r.fired, r.endpoint, json_object('id', 'r:' || r.id || ':' || r.fired, 't', r.fired, 'kind', 'price', 'mine', json('true'), 'url', COALESCE(r.url, '/#alerts'), 'title', r.title, 'body', COALESCE(r.hitq, 'Reached on Kalshi. Checked about once a minute, so the price may have moved since.')), r.fired, 0, ? FROM rules r JOIN subs s ON s.endpoint = r.endpoint WHERE r.fired > ? AND r.queued IS NULL").bind(now, since),
    env.DB.prepare('UPDATE rules SET queued = ? WHERE fired > ? AND queued IS NULL').bind(now, since),
  ]);
  return owed;
}
// Statements that must succeed or fail together are kept in one batch (one transaction), never split across two.
function pack(groups, max) {
  const out = []; let cur = []; const lim = max || 50;
  for (const g of groups) { if (cur.length && cur.length + g.length > lim) { out.push(cur); cur = []; } cur.push(...g); }
  if (cur.length) out.push(cur); return out;
}

// RESEARCH_ALERTS = "all" (a logger setting, off unless set) sends research alerts to every signed-up phone, as before
// they were made opt-in. Without it, the default, each phone gets them only if it has asked (subs.research).
const researchAll = (env) => !!env && env.RESEARCH_ALERTS === 'all';
// One shared note as a statement, for the transaction that records why it is being sent. research: a paper-trade setup.
const noteStmt = (env, n) => env.DB.prepare('INSERT OR IGNORE INTO notes (id, t, kind, research, body, game, kickoff) VALUES (?,?,?,?,?,?,?)')
  .bind(n.id, n.t, n.kind, n.kind === 'signal' ? 1 : 0, JSON.stringify(n), n.game || null, n.kickoff || null);
// Same eligibility before a wake, a fetch (before LIMIT), and an acknowledgement.
// Old notes have no game or kickoff and cannot reach a newly opted-in phone.
const injuryMatch = games => "(kind <> 'injury' OR (kickoff > ? AND game IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(" + games + ") g WHERE g.key = notes.game AND g.value <= notes.t)))";
const sharedSql = 'SELECT body FROM notes WHERE t > ? AND (research = 0 OR ? = 1) AND ' + injuryMatch('?') + ' ORDER BY t DESC, research, id LIMIT ?';
const injuryPrefs = me => ({
  injuries: !!(me && me.igames), injuryRev: me && me.irev || 0,
  games: me && me.igames ? Object.keys(JSON.parse(me.igames)) : []
});
// Queue a wake-up for every phone that is owed one: there are shared notes nobody has been woken for yet.
// The wake-ups and the mark that says they are queued go in one transaction, so a failure leaves the debt on record
// and the next run pays it; the job ids are the same (the oldest unpaid note's time and the phone), so no phone is
// woken twice for it. When every unpaid note is a research alert, only the phones that asked for those are woken: a
// phone woken for something it will not be shown would have to put a filler on the screen.
async function wakeOwed(env, now) {
  const due = await env.DB.prepare('SELECT MIN(t) t, SUM(research = 0) plain, COUNT(*) n FROM notes WHERE woke IS NULL AND t >= ?').bind(now - 900).first(); if (!due || !due.n) return 0;
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO jobs (id, endpoint, note, t, tries, next) SELECT 'w:' || ? || ':' || rowid, endpoint, NULL, ?, 0, ? FROM subs WHERE EXISTS (" +
      "SELECT 1 FROM notes WHERE woke IS NULL AND t >= ? AND (notes.research = 0 OR subs.research = 1 OR ? = 1) AND " + injuryMatch('subs.igames') + ')')
      .bind(due.t, due.t, now, now - 900, researchAll(env) ? 1 : 0, now),
    env.DB.prepare('UPDATE notes SET woke = ? WHERE woke IS NULL').bind(now),
  ]);
  return due.n;
}
const GIVE_UP = 1800; // a wake-up that cannot be delivered for half an hour is dropped
// How long each table keeps a row, in days. null: kept (it is the record this logger exists to build).
// device: the two records kept under a phone's hashed address (what it has shown, its test notes), counted from when
// each was last written. A phone that signs off, or whose address the push service retires, has them removed at once.
const RETENTION = { jobs: 2, notes: 2, rules_off: 14, firedRules: 30, sent: 30, device: 30, snaps: null, gsnaps: null, alerts: null, injlog: null, signals: null };
const LEASE = 90;      // seconds a run holds the phones it has claimed
const PUSH_AT_ONCE = 8; // pushes in flight at once
const REWAKE = 600;   // an alert the phone has not confirmed ten minutes after its wake-up gets one more wake-up
// Send what is queued. One push per phone however many alerts are waiting for it, since the push carries no text.
// A push service that is briefly unreachable is tried again, a little later each time. A phone that is gone is removed.
async function deliver(env, now) {
  // Nothing is kept for a phone that is not signed up. Its jobs are removed here, every run, whatever state they are
  // in: this is also what finishes a clean-up that an earlier run could not (see forget), so it does not depend on
  // that run being repeated.
  await env.DB.prepare('DELETE FROM jobs WHERE NOT EXISTS (SELECT 1 FROM subs s WHERE s.endpoint = jobs.endpoint)').run(); // checked again at the moment of sending
  // An alert still unfinished after half an hour is closed, and how it ended is recorded as what it was: -2 when no
  // push service ever accepted a wake-up for it (undelivered), -3 when one did and the phone never confirmed showing
  // it. Six refusals in a row used to be filed under "never confirmed", as if the phone had been reached.
  await env.DB.prepare('UPDATE jobs SET done = CASE WHEN sent IS NULL THEN -2 ELSE -3 END WHERE done IS NULL AND note IS NOT NULL AND t < ?').bind(now - GIVE_UP).run();
  // Clean-up does not wait for something to send: an expired alert was staying in the outbox for ever on a quiet logger.
  await env.DB.batch([env.DB.prepare('DELETE FROM jobs WHERE t < ?').bind(now - RETENTION.jobs * 86400), env.DB.prepare('DELETE FROM rules_off WHERE t < ?').bind(now - RETENTION.rules_off * 86400), env.DB.prepare('DELETE FROM notes WHERE t < ?').bind(now - RETENTION.notes * 86400)]);
  // A shared retry can outlive a watch, an opt-in or the game's start.
  // Retire empty wakes before claiming phones. Price and test jobs are separate.
  await env.DB.prepare("UPDATE jobs SET done = -1 WHERE done IS NULL AND note IS NULL AND (id LIKE 'w:%' OR id LIKE 'f:%') " +
    "AND NOT EXISTS (SELECT 1 FROM notes JOIN subs ON subs.endpoint = jobs.endpoint WHERE notes.t > ? " +
    "AND (notes.research = 0 OR subs.research = 1 OR ? = 1) AND " + injuryMatch('subs.igames') + ')')
    .bind(now - 900, researchAll(env) ? 1 : 0, now).run();
  // Claim PHONES, then send. A push wakes a phone, and the phone then fetches whatever is waiting for it, so the unit
  // of work is the phone. Taking the 400 oldest JOBS first meant 14 phones with 30 alerts each used a whole run, and at
  // 500 phones with 30 alerts each 86 phones were never reached before their alerts expired. Phones with an alert of
  // their own waiting go first, then the longest-waiting. The claim is one statement, so two runs that overlap (a slow
  // push service holds one up into the next minute) cannot both take the same phone; if this run dies before
  // finishing, the phone can be taken again when the lease runs out.
  const run = now * 1000 + Math.floor(Math.random() * 1000);
  const claimed = ((await env.DB.prepare('UPDATE subs SET lease = ? WHERE endpoint IN (SELECT j.endpoint FROM jobs j JOIN subs s ON s.endpoint = j.endpoint WHERE j.done IS NULL AND j.next <= ? AND COALESCE(s.lease, 0) <= ? GROUP BY j.endpoint ORDER BY MIN(j.note IS NULL), MIN(j.t), j.endpoint LIMIT ' + LIMITS.phonesPerRun + ') RETURNING endpoint, gen').bind(now + LEASE, now, now).all()).results) || []; const genOf = new Map(claimed.map((r) => [r.endpoint, r.gen === undefined ? null : r.gen])); const phones = claimed.map((r) => r.endpoint);
  if (!phones.length) return null;
  const marks = (list) => list.map(() => '?').join(','); const each = async (list, fn) => { for (let k = 0; k < list.length; k += 90) await fn(list.slice(k, k + 90)); };
  // ...and the jobs of those phones that are due now are this run's (claim), whatever is queued for them afterwards.
  const counts = new Map();
  await each(phones, async (part) => {
    await env.DB.prepare('UPDATE jobs SET claim = ? WHERE done IS NULL AND next <= ? AND endpoint IN (' + marks(part) + ')').bind(run, now, ...part).run();
    for (const r of ((await env.DB.prepare('SELECT endpoint, COUNT(*) n, SUM(note IS NOT NULL AND wakes > 0) again, SUM(? - t <= ?) alive FROM jobs WHERE claim = ? AND done IS NULL AND endpoint IN (' + marks(part) + ') GROUP BY endpoint').bind(now, GIVE_UP, run, ...part).all()).results) || []) counts.set(r.endpoint, r);
  });
  const keys = await vapid(env); let ok = 0; let retry = 0; let again = 0; const statuses = []; const stmts = [];
  // PUSH_AT_ONCE phones at a time: one slow push service no longer holds up everyone behind it for the whole minute.
  const sent = new Map();
  for (let k = 0; k < phones.length; k += PUSH_AT_ONCE) await Promise.all(phones.slice(k, k + PUSH_AT_ONCE).map(async (ep) => { let st = 0; try { st = await push(env, ep, keys); } catch (e) { st = -1; } sent.set(ep, st); }));
  const good = []; const gone = []; const bad = [];
  for (const ep of phones) { const st = sent.get(ep); statuses.push(st); const c = counts.get(ep) || {};
    if (st >= 200 && st < 300) { ok++; again += c.again || 0; good.push(ep); } else if (st === 404 || st === 410) gone.push(ep); else { retry += c.alive || 0; bad.push(ep); } }
  // A plain wake-up is finished once the push service has it. A phone's own alert is not: the push carries no text,
  // so the alert has only arrived when the phone has fetched it and reported showing it (/ack). The phone itself
  // retries the fetch within the wake-up (sw.js). If nothing has been confirmed REWAKE seconds later, the phone is
  // woken once more, and after GIVE_UP the alert is closed as never confirmed. One extra wake-up, not a series:
  // every wake-up has to put something on the screen, and a phone that is simply slow should not buzz repeatedly.
  await each(good, async (part) => { stmts.push(
    env.DB.prepare('UPDATE jobs SET done = ? WHERE claim = ? AND done IS NULL AND note IS NULL AND endpoint IN (' + marks(part) + ')').bind(now, run, ...part),
    env.DB.prepare('UPDATE jobs SET sent = COALESCE(sent, ?), next = CASE WHEN wakes > 0 THEN ? ELSE ? END, wakes = wakes + 1 WHERE claim = ? AND done IS NULL AND note IS NOT NULL AND endpoint IN (' + marks(part) + ')').bind(now, now + GIVE_UP, now + REWAKE, run, ...part)); });
  const groups = []; if (stmts.length) groups.push(stmts.splice(0)); // each group is one transaction's worth: never split
  for (const ep of gone) groups.push(await forget(env, ep, { gen: genOf.get(ep) })); // the push service has retired the address: everything kept for THAT sign-up goes with it, in one transaction
  // a failure that may pass: back off 1, 2, 4, 8 minutes, and stop after half an hour
  await each(bad, async (part) => { stmts.push(
    env.DB.prepare('UPDATE subs SET fails = fails + 1 WHERE endpoint IN (' + marks(part) + ')').bind(...part),
    env.DB.prepare('UPDATE jobs SET done = -2 WHERE claim = ? AND done IS NULL AND ? - t > ? AND endpoint IN (' + marks(part) + ')').bind(run, now, GIVE_UP, ...part),
    env.DB.prepare('UPDATE jobs SET next = ? + MIN(480, 60 * (1 << MIN(COALESCE(tries, 0), 4))), tries = COALESCE(tries, 0) + 1 WHERE claim = ? AND done IS NULL AND endpoint IN (' + marks(part) + ')').bind(now, run, ...part)); });
  if (stmts.length) groups.push(stmts.splice(0));
  // Every batch is tried, and the phones are let go whatever happened: one batch failing (a phone's clean-up, say)
  // used to stop the rest and leave every phone of the run held for the length of its lease.
  let failedWrites = 0; let firstErr = null;
  for (const b of pack(groups)) { try { await env.DB.batch(b); } catch (e) { failedWrites++; firstErr = firstErr || e; } }
  try { await each(phones, async (part) => { await env.DB.prepare('UPDATE subs SET lease = 0 WHERE endpoint IN (' + marks(part) + ')').bind(...part).run(); }); } catch (e) { firstErr = firstErr || e; } // finished with these phones
  if (firstErr) { const err = new Error(String(firstErr && firstErr.message)); err.partial = { phones: phones.length, delivered: ok, retry, again, statuses, failedWrites }; throw err; }
  return { phones: phones.length, delivered: ok, retry, again, statuses };
}

// Push services a phone or browser can hand us. Anything else is refused, so this cannot be used to make the logger call arbitrary addresses.
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
const pushHost = (ep) => { try { const u = new URL(ep); return u.protocol === 'https:' && !u.username && !u.port && PUSH_HOSTS.test(u.hostname) && ep.length <= 1000; } catch (e) { return false; } };
const MAX_PHONES = 500; const RULE_DAYS = 4; // how long an untouched alert stays armed
// Shared notes, per phone. A phone shows three per wake-up and is woken at most once a run (a minute), and a note is
// offered for 15 minutes, so about 45 shared notes in a quarter of an hour is what one phone can be shown one by one.
// The record of what it has shown holds ACK_KEEP ids, and NOTE_SCAN is how many notes of the window are looked at.
// Past those numbers the oldest notes of a burst age out unshown: that is the limit, and it is not a digest.
const ACK_KEEP = 200; const NOTE_SCAN = 600;
const newGen = () => { const a = new Uint8Array(9); crypto.getRandomValues(a); return b64u(a.buffer); };
// "this row is still the sign-up the request was let in for": a condition for a write, with its two values. A sign-up
// from before generations were kept has none (NULL), and IS matches that too.
const SAME_SUB = 'EXISTS (SELECT 1 FROM subs WHERE endpoint = ? AND gen IS ?)';
const sha = async (s) => b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).slice(0, 24);
const kUsd = (x) => '$' + (x >= 1e6 ? (x / 1e6).toFixed(1) + 'M' : Math.round(x / 1000) + 'k');
const nul = (x) => (x === undefined || x === null || Number.isNaN(x) ? null : x);
// A price in cents, to the tenth of a cent when it is not a whole one (the page's rule). A bid between two cents was
// reported to the phone as the higher one.
const centsOf = (p) => { const v = Math.round(p * 1000) / 10; return (v === Math.round(v) ? Math.round(v) : v.toFixed(1)) + '¢'; };
const HOT = ['Out', 'Inactive', 'Doubtful', 'Questionable']; // designations to track in the app
// The statuses that say a player is better than he was. Anything else that is not HOT is a word this logger does not
// know ("Under review") and is reported as the word it is: not as an upgrade, and with no paper trade on his side.
const CLEAR = ['Active', 'Available', 'Probable', 'Day-to-day'];
// No outside call may hold a run up: each one is given up on after a few seconds and counted as "did not answer".
const within = (ms) => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(ms) } : {});
const getJson = async (url) => { const r = await fetch(url, Object.assign({ headers: { Accept: 'application/json' } }, within(20000))); if (!r.ok) throw new Error(url.split('/api/')[1] + ' ' + r.status); return r.json(); };

const QUIET = { whale_add: 1, injury_news: 1, ufc_fav: 1, ufc_flow: 1, ufc_flow_hold: 1, nfl_flow: 1, nfl_flow_hold: 1 }; // record keeping, not trade ideas
const COLS = ['id', 't', 'setup', 'lg', 'event', 'side', 'name', 'ticker', 'title', 'url', 'entry', 'target', 'deadline', 'model', 'why', 'ctx', 'status'];
const OPEN_PER_RUN = 300; // open paper trades managed in one run
const GONE_CONFIRM = 55; // seconds between the two reports that must both leave a player out
const PRE_SETUPS = ['nfl_dog_lead', 'nba_recovery', 'half_dog', 'score_follow']; // the setups that start from the pre-game price
const DUE_TICKERS = 120;  // markets whose quote is asked for directly in one run (three Kalshi requests), the most urgent first
const RESULT_ASKS = 120;  // markets whose result is asked for in one run (three Kalshi requests); with more, the window moves on each minute
// A stored game row, turned so that its a and b are the same markets as the game's a and b now.
// Rows from before tickers were stored are returned as they are.
export function alignRow(row, g) {
  if (!row || !g || !row.a_ticker || !g.at || row.a_ticker === g.at) return row;
  if (row.a_ticker !== g.bt) return null; // a different market altogether: not this game's history
  return Object.assign({}, row, { a_bid: row.b_bid, a_ask: row.b_ask, b_bid: row.a_bid, b_ask: row.a_ask, a_score: row.b_score, b_score: row.a_score, a_ticker: row.b_ticker, b_ticker: row.a_ticker, book_a: row.book_a === null || row.book_a === undefined ? null : Math.round((1 - row.book_a) * 1000) / 1000 });
}
async function runBrain(env, now, scan, sp, al, newAdds, news, notes) {
  let skippedFees = 0;
  const skipped = n => { skippedFees += n; };
  const found = []; const games = (sp && sp.games) || []; const byEvent = new Map(games.map((g) => [g.event, g]));
  const matches = (scan && scan.matches) || []; const byMatch = new Map(matches.map((m) => [m.event, m]));
  // game analyst: live NBA and NFL games against the price before the start and the minute before
  const live = games.filter((g) => g.state === 'live').slice(0, 40);
  if (live.length) {
    const evs = live.map((g) => g.event); const qs = evs.map(() => '?').join(',');
    // The pre-game price of each game is worked out once, the first time the game is seen in play, from the rows logged
    // before the start, and stored. After that it is only ever read back, so the same game cannot be given two different
    // pre-game prices. It is stored for one market (ticker) and read for whichever side that market is now.
    const kept = new Map((((await env.DB.prepare('SELECT * FROM pregame WHERE event IN (' + qs + ')').bind(...evs).all()).results) || []).map((r) => [r.event, r]));
    // Where the figure comes from. The app works the pre-game price out from Kalshi's own minute-by-minute history and
    // shows it on the game's page; when the row carries it (pv), that same figure is what is stored here, so the page
    // and the logger cannot start from different numbers. Three things stop a figure being settled on:
    //  - ss 'est': the start time is a guess (the score source is down). Nothing is stored and no trade that needs the
    //    pre-game price is opened until the start is confirmed. A guess one minute late let a quote from after the
    //    tip through, and the logger then backed Boston at 62.8% while the page, once corrected, had New York.
    //  - pv with no pa: the app could not read the history this minute. Asked again next minute.
    //  - a stored row whose start no longer matches the confirmed one, or whose quote is from after it: the row is
    //    corrected before anything is scored this minute, and trades already opened from it are flagged, in one
    //    transaction. If the app cannot supply the corrected figure this minute, the old one is still not used.
    // Only an older build of the app, which sends none of this, falls back to the rows this logger saved itself.
    const usable = new Map(); const own = live.filter((g) => !g.pv && !kept.has(g.event)); let fixedPre = 0; let held = 0;
    for (const g of live) {
      const k = kept.get(g.event) || null;
      if (!g.pv) { if (k) usable.set(g.event, k); continue; }
      const sure = g.ss !== 'est'; const pa = qn(g.pa); const pt = qn(g.pt); const have = g.pa !== undefined;
      const said = sure && have ? { event: g.event, ticker: g.at || null, p: pa !== null && pa > 0 && pa < 1 ? pa : null, t: pt !== null ? pt : null, start: qn(g.start), src: g.ss === 'espn' ? 'espn' : 'app' } : null;
      if (!k) { if (!said) continue; await env.DB.prepare('INSERT OR IGNORE INTO pregame (event, ticker, p, t, start, src) VALUES (?,?,?,?,?,?)').bind(said.event, said.ticker, said.p, said.t, said.start, said.src).run(); kept.set(g.event, said); usable.set(g.event, said); continue; }
      if (!sure) continue; // a stored figure is not used either while the start is in doubt
      const start = qn(g.start); const marks = PRE_SETUPS.map(() => '?').join(',');
      // Closing the open trades of a game with no result and marking every trade it opened, as statements to be run in
      // the SAME transaction as the change to the pregame row. They used to follow it in a second write: when that
      // write failed the row was already corrected, so the retry saw nothing wrong and a +10.2c win stayed in the totals.
      const invalidate = () => [env.DB.prepare("UPDATE signals SET status = 'void', exit = NULL, net = NULL, exit_t = ? WHERE event = ? AND status = 'open' AND setup IN (" + marks + ')').bind(now, g.event, ...PRE_SETUPS),
        env.DB.prepare("UPDATE signals SET flag = 'pregame' WHERE event = ? AND flag IS NULL AND setup IN (" + marks + ')').bind(g.event, ...PRE_SETUPS)];
      if (k.src === 'pending') { // set aside earlier, waiting for a figure it can trust
        if (!said) continue;
        await env.DB.prepare('UPDATE pregame SET ticker = ?, p = ?, t = ?, start = ?, src = ?, fixed = ? WHERE event = ?').bind(said.ticker, said.p, said.t, said.start, said.src, now, g.event).run();
        kept.set(g.event, said); usable.set(g.event, said); continue;
      }
      const late = k.t !== null && k.t !== undefined && start !== null && k.t > start; // the stored quote is from after the confirmed start
      const stale = g.ss === 'espn' && start !== null && ((k.start !== null && k.start !== undefined && k.start !== start) || late);
      if (!stale) { if (g.ss === 'espn' && k.src !== 'espn') { await env.DB.prepare("UPDATE pregame SET src = 'espn', start = COALESCE(start, ?) WHERE event = ?").bind(start, g.event).run(); k.src = 'espn'; } usable.set(g.event, k); continue; }
      if (!said) {
        // Known to be wrong, and nothing to replace it with this minute (the app could not read Kalshi's history).
        // It is not used "for now". A quote from after the tip is set aside at once, with everything opened from it;
        // a figure whose start merely moved waits, unused, until the app can say whether it still stands.
        if (late) {
          await env.DB.batch([env.DB.prepare("UPDATE pregame SET p = NULL, t = NULL, start = ?, src = 'pending', fixed = ? WHERE event = ?").bind(start, now, g.event), ...invalidate()]);
          kept.set(g.event, Object.assign({}, k, { p: null, t: null, start, src: 'pending' })); fixedPre++; held++;
        } else held++;
        continue;
      }
      const was = !k.ticker || k.ticker === said.ticker ? k.p : k.p === null || k.p === undefined ? null : Math.round((1 - k.p) * 1000) / 1000; const moved = (was === null) !== (said.p === null) || (was !== null && said.p !== null && Math.abs(was - said.p) > 0.0005);
      // every trade this game opened from the wrong figure: marked, and the open ones closed with no result
      await env.DB.batch([env.DB.prepare('UPDATE pregame SET ticker = ?, p = ?, t = ?, start = ?, src = ?, fixed = ? WHERE event = ?').bind(said.ticker, said.p, said.t, said.start, said.src, now, g.event), ...(moved ? invalidate() : [])]);
      if (moved) fixedPre++;
      kept.set(g.event, said); usable.set(g.event, said);
    }
    if (own.length) {
      const nq = own.map(() => '?').join(','); const rows = ((await env.DB.prepare("SELECT t, src, event, a_bid, a_ask, b_bid, b_ask, a_ticker, b_ticker FROM gsnaps WHERE state = 'upcoming' AND t >= ? AND event IN (" + nq + ') ORDER BY t DESC LIMIT 4000').bind(now - 12 * 3600, ...own.map((g) => g.event)).all()).results) || [];
      for (const g of own) {
        const mine = rows.filter((r) => r.event === g.event).map((r) => alignRow(r, g)).filter(Boolean).map((r) => ({ t: r.src || r.t, bid: r.a_bid, ask: r.a_ask }));
        const pg = core.pregame(mine, g.start || null); const rec = { event: g.event, ticker: g.at || null, p: pg ? pg.p : null, t: pg ? pg.t : now, start: qn(g.start), src: 'own' };
        await env.DB.prepare('INSERT OR IGNORE INTO pregame (event, ticker, p, t, start, src) VALUES (?,?,?,?,?,?)').bind(rec.event, rec.ticker, rec.p, rec.t, rec.start, rec.src).run(); kept.set(g.event, rec); usable.set(g.event, rec);
      }
    }
    if (fixedPre) found.fixedPre = fixedPre; if (held) found.heldPre = held;
    const prev = new Map(); for (const r of ((await env.DB.prepare('SELECT * FROM gsnaps WHERE t >= ? AND t < ? AND event IN (' + qs + ') ORDER BY t DESC').bind(now - 150, now, ...evs).all()).results) || []) if (!prev.has(r.event)) prev.set(r.event, r);
    // What the score model was given for each game THIS minute is written on the minute's own row (pre, for the
    // row's first market; pre_k = 1 says the row records it, and NULL beside it then means "it had none"). An export
    // that takes the pre-game figure from the pregame table gets the figure as it stands today: a correction made in
    // the second minute rewrote the first minute's estimate from 69.6% to 30.4%, and a figure that only arrived later
    // appeared in minutes that never had one.
    const inputs = [];
    for (const g of live) {
      const k = usable.get(g.event); const preA = !k || k.p === null || k.p === undefined ? null : !k.ticker || k.ticker === g.at ? k.p : k.ticker === g.bt ? Math.round((1 - k.p) * 1000) / 1000 : null;
      inputs.push(env.DB.prepare('UPDATE gsnaps SET pre = ?, pre_k = 1 WHERE t = ? AND event = ?').bind(nul(preA), now, g.event));
      found.push(...gameSignals(g, alignRow(prev.get(g.event) || null, g), preA, now, skipped));
    }
    try { for (let k = 0; k < inputs.length; k += 50) await env.DB.batch(inputs.slice(k, k + 50)); } catch (e) { found.inputError = String(e && e.message); } // the record of an input, never a reason to stop the engine
  }
  for (const m of matches) found.push(...tennisSignals(m, now, skipped));
  // UFC: when a bout that was listed a few minutes ago is gone or decided, the next one on that card is up. Buy its favourite on paper, once.
  const ufc = games.filter((g) => g.lg === 'ufc');
  for (const g of games) if (g.lg === 'ufc' || g.lg === 'nfl') found.push(...flowSignals(g, now, skipped)); // the money test
  if (ufc.length) {
    // A bout counts as just finished only on a real transition: it was listed undecided in the last 15 minutes and is
    // now listed as decided, or it was seen UNDER WAY and is now gone. "Was on the list and is not now" is not enough:
    // a later bout dropping off the list (Kalshi lists them in pages, and bouts get cancelled) used to open the first
    // bout's favourite hours before anybody walked out.
    const seen = new Map(); for (const r of ((await env.DB.prepare("SELECT event, state, start, a_ticker, b_ticker FROM gsnaps WHERE lg = 'ufc' AND t >= ? AND t < ? ORDER BY t DESC").bind(now - 900, now).all()).results) || []) if (!seen.has(r.event)) seen.set(r.event, r);
    const canceled = new Set([...seen].filter(([, r]) => r.state === 'canceled').map(([ev]) => ev));
    for (const g of ufc) {
      if (g.h === 'canceled') canceled.add(g.event);
      else canceled.delete(g.event);
    }
    const nowState = new Map(ufc.map((g) => [g.event, g.h ? 'halted' : g.state])); const cardOf = (ev) => (String(ev).split('-').pop().match(/^\d{2}[A-Z]{3}\d{2}/) || [''])[0];
    // how: 'decided' (Kalshi has a result), 'over' (seen under way, now gone) or 'gone' (gone after its scheduled start).
    // A bout that leaves the list BEFORE its scheduled start was not fought, so it starts nothing.
    const how = (ev, was) => (was.state === 'closing' || was.state === 'canceled' ? null : nowState.get(ev) === 'closing' ? 'decided' : nowState.has(ev) ? null : was.state === 'live' ? 'over' : qn(was.start) !== null && was.start <= now ? 'gone' : null);
    const cand = [...seen].map(([ev, was]) => ({ ev, start: qn(was.start), how: how(ev, was), tk: [was.a_ticker, was.b_ticker].filter(Boolean) })).filter((x) => x.how);
    // A bout that has merely left the list has not been shown to be over. Kalshi is asked about its two markets by
    // name, and its own answer decides:
    //   finished there (explicit yes/no result)         -> 'decided', whatever the list did;
    //   still trading there                             -> nothing ended: it only dropped off a page of the list;
    //   no answer                                       -> nothing is opened, whether the bout had been seen under way
    //                                                      or not. It is counted (unverifiedEnds) and asked about again
    //                                                      next minute, for as long as its last row is within 15 minutes.
    // (A bout paused with no result, and one that vanished after its listed time, each opened the next favourite at 68c.
    // A bout seen under way and then unlisted used to open one marked "unverified", and when that paper trade won it
    // was counted in the record like any other. The record is for bouts shown to be over, so those are not opened.)
    const askT = [...new Set(cand.filter((x) => x.how !== 'decided').flatMap((x) => x.tk))].slice(0, 40); let unverified = 0;
    const conf = askT.length ? await kalshiQuotes(askT, now) : { got: new Map() };
    for (const x of cand) { if (x.how === 'decided') { x.sure = true; continue; } const ms = x.tk.map((t) => conf.got.get(t)).filter(Boolean);
      if (ms.some((m) => m.result === 'yes' || m.result === 'no')) { x.how = 'decided'; x.sure = true; } else if (ms.some((m) => m.tradable)) x.how = null; else { x.how = null; unverified++; } }
    if (unverified) found.unverifiedEnds = unverified;
    // One ended bout opens one next favourite, once. A bout stays in the 15-minute look-back after it has been acted
    // on, and it must not be used again: on a three-bout card, A ended and opened B's favourite; when B then left the
    // list, with Kalshi saying it was still trading (or saying nothing), A's result was found again and C's favourite
    // was opened "after A", across a fight nobody had shown to be over.
    const used = new Set(); for (const r of ((await env.DB.prepare("SELECT ctx FROM signals WHERE setup = 'ufc_fav' AND t >= ?").bind(now - 86400).all()).results) || []) { try { const c = JSON.parse(r.ctx || '{}'); if (c && c.after) used.add(c.after); } catch (e) { /* no context */ } }
    const ended = cand.filter((x) => x.how && !used.has(x.ev));
    // every bout of the card this logger knows of: listed now, or seen in the last 15 minutes
    const starts = new Map(); for (const [ev, was] of seen) starts.set(ev, qn(was.start)); for (const g of ufc) starts.set(g.event, qn(g.start));
    for (const card of new Set(ended.map((x) => cardOf(x.ev)))) {
      // The next bout is the earliest one still to finish. Two listed for the same minute are told apart by the
      // scoreboard, not by the order Kalshi happens to list them in: the one in the cage is next. With neither or both
      // in play there is no saying which follows, and nothing is opened. (Listed C before B, both at 8:01 with B
      // fighting, C's favourite was opened "after A".)
      const pool = ufc.filter((g) => g.card === card && g.state !== 'closing').sort((x, y) => (x.start || 0) - (y.start || 0)); if (!pool.length) continue;
      const tied = pool.filter((g) => qn(g.start) === qn(pool[0].start)); const inCage = tied.filter((g) => g.state === 'live');
      if (tied.length > 1 && inCage.length !== 1) continue;
      const next = tied.length > 1 ? inCage[0] : pool[0]; const waiting = new Set(pool.filter((g) => g.state !== 'live').map((g) => g.event));
      // ...and it has to be the bout IMMEDIATELY before this one on the card: before it (a later bout ending first says
      // nothing about this one), and with no other known bout of the card scheduled between the two that has not
      // itself ended. An older result does not vouch for the fight in between.
      // (A known bout at the SAME minute as the next one counts as between them too, unless the next one is in the cage
      // and that bout is listed and still waiting. One that has dropped off the list at that minute, with nobody
      // saying it is over, may be the fight going on now: B gone and C listed for B's minute, C was opened "after A".)
      const ns = qn(next.start); const between = (x) => ns !== null && x.start !== null && [...starts].some(([ev, st]) => !canceled.has(ev) && ev !== x.ev && ev !== next.event && cardOf(ev) === card && st !== null && st > x.start && (st < ns || (st === ns && !(next.state === 'live' && waiting.has(ev)))) && !cand.some((c) => c.ev === ev && c.how));
      const pre = ended.filter((x) => cardOf(x.ev) === card && (x.start === null || ns === null || x.start <= ns) && !between(x)).sort((x, y) => (y.start || 0) - (x.start || 0))[0]; if (!pre) continue;
      for (const f of fightSignals(next, now, skipped)) { f.ctx = Object.assign({}, f.ctx, { after: pre.ev, how: pre.how, verified: !!pre.sure, seenAt: now }); found.push(f); }
    }
  }
  // news analyst: a key player ruled out (back the other side) or cleared (back his side), only when the game is quoted
  for (const n of news) {
    const g = byEvent.get(n.i.event); if (!g || g.h) continue; /* g.h: nothing is opened on a game that is postponed, cancelled, suspended or delayed */ const mine = g.a === n.i.team ? 'a' : 'b'; const k = n.fade ? (mine === 'a' ? 'b' : 'a') : mine; const ask = k === 'a' ? g.aa : g.ba; if (!(ask > 0.03 && ask < 0.97)) continue;
    if (g.fm === null) { skipped(1); continue; }
    found.push({ id: 'injury_news|' + n.i.id + '|' + n.i.tag, setup: 'injury_news', lg: g.lg, event: g.event, side: k, name: k === 'a' ? g.an || g.a : g.bn || g.b, ticker: k === 'a' ? g.at : g.bt, title: (g.an || g.a) + ' v ' + (g.bn || g.b), url: '/#m=' + g.event, entry: ask, quote: { bid: k === 'a' ? g.ab : g.bb, ask, askSize: k === 'a' ? g.aq : g.bq }, target: null, deadline: exitBy('injury_news', now), model: null, t: now, ctx: core.feeMult(qn(g.fm)) !== 1 ? { fm: core.feeMult(qn(g.fm)) } : undefined,
      why: n.i.name + ' (' + n.i.teamName + ') ' + (n.fade ? 'is ' + n.i.tag.toLowerCase() : 'is cleared') + '. Tracks where the price is 5, 15 and 20 minutes later.' });
  }
  // wallet analyst: every big add, followed for an hour at the price we saw it
  for (const a of newAdds) if (a.cur > 0.03 && a.cur < 0.97 && core.directionalAdd(a)) found.push({ id: 'whale_add|' + a.id + '|' + a.last, setup: 'whale_add', lg: a.cat, event: a.id, side: String(a.outcome || ''), name: a.whale, ticker: null, title: a.title, url: '/#alerts', entry: a.cur, target: null, deadline: exitBy('whale_add', now), model: null, t: now, ctx: { cond: a.cond, outcome: a.outcome, usd: a.added, mm: a.maker ? (a.maker.is ? a.maker.kind || 'maker' : false) : undefined }, why: a.whale + ' added ' + kUsd(a.added) + ' on ' + (a.outcome || 'one side') + ' at ' + cents(a.paid) + '. Tracks the price for the next hour.' });
  // open the new ones
  let opened = 0; const refused = {}; const builtAt = sp && Number.isFinite(Number(sp.t)) ? Number(sp.t) : null; // when the app built the games list these quotes came from
  if (found.length) {
    // Every id, 90 at a time (D1 takes 100 bound values a statement). The list used to be cut at 90, so on a busy
    // minute a trade past the cut looked new: it was counted as opened and announced again, though nothing was written.
    const ids = [...new Set(found.flatMap((f) => [f.id].concat(legacyIds(f))))]; const have = new Map();
    for (let k = 0; k < ids.length; k += 90) { const part = ids.slice(k, k + 90); for (const r of ((await env.DB.prepare('SELECT id, ticker FROM signals WHERE id IN (' + part.map(() => '?').join(',') + ')').bind(...part).all()).results) || []) have.set(r.id, r.ticker); }
    for (const f of found) {
      if (have.has(f.id)) continue;
      if (legacyIds(f).some((id) => have.has(id) && (!have.get(id) || have.get(id) === f.ticker))) continue; // the same trade, saved before ids named the market
      // One gate for every setup, before anything is saved or any phone is told: see entryCheck.
      const bad = entryCheck(f, now); if (bad) { refused[bad] = (refused[bad] || 0) + 1; continue; }
      have.set(f.id, f.ticker || null);
      // What the paper trade assumes, written down with it so a result can be read against its terms later: the model
      // and fee schedule in force, how much was offered at the entry price, how old the quote was, and how a target is
      // taken to fill (a resting sale at the target price, maker fee, counted when a sized bid reaches it).
      const terms = { v: core.MODEL_VERSION, fees: core.FEES.asOf, offered: f.quote && qn(f.quote.askSize) !== null ? f.quote.askSize : null, lag: f.setup !== 'whale_add' && f.lg !== 'tennis' && builtAt !== null ? Math.max(0, now - builtAt) : null, fill: f.setup === 'whale_add' ? 'mark' : 'ask in, sized bid out, target as a resting sale' };
      const row = Object.assign({}, f, { ctx: JSON.stringify(Object.assign({}, f.ctx || {}, { terms })), status: 'open', why: String(f.why || '').slice(0, 400), title: String(f.title || '').slice(0, 160) });
      // The trade and the note about it are one transaction: the note is only written if this statement is what opened
      // the trade (it is there, opened this minute), so neither exists without the other.
      const S = SETUPS[f.setup]; const sn = S && S.push ? { id: 's-' + f.id, t: now, kind: 'signal', research: true, url: f.url, title: 'Paper test: ' + f.name + ' ' + cents(f.entry) + ': ' + S.label, body: f.why + ' ' + S.basis + ' Opened as a paper trade. Research, not a recommendation.' } : null;
      const res = await env.DB.batch([env.DB.prepare('INSERT OR IGNORE INTO signals (' + COLS.join(', ') + ') VALUES (' + COLS.map(() => '?').join(',') + ')').bind(...COLS.map((c) => nul(row[c])))].concat(sn ? [env.DB.prepare('INSERT OR IGNORE INTO notes (id, t, kind, research, body) SELECT ?,?,?,1,? WHERE EXISTS (SELECT 1 FROM signals WHERE id = ? AND t = ?)').bind(sn.id, sn.t, sn.kind, JSON.stringify(sn), f.id, now)] : []));
      const wr = res && res[0]; const wrote = wr && wr.meta && typeof wr.meta.changes === 'number' ? wr.meta.changes : wr && typeof wr.changes === 'number' ? Number(wr.changes) : 1;
      if (!wrote) continue; // it was there already: nothing opened, nobody told
      opened++; if (sn) notes.push(sn);
    }
  }
  // position controller: every open paper trade against a quote for ITS market.
  // More open trades than one run handles take turns, least recently looked at first, so none is left unmanaged.
  const nOpen = ((await env.DB.prepare("SELECT COUNT(*) n FROM signals WHERE status = 'open'").first()) || {}).n || 0; const rotate = nOpen > OPEN_PER_RUN;
  // When there are more open than one run handles, what is DUE comes off the top before anybody takes a turn: every
  // trade with a timed exit or a sample whose window is open now or opens within the minute, exits first, each list
  // by whichever closes soonest. Only the places left over go round by turn. The turn order used to be applied first
  // and the urgency afterwards, so with 300 trades ahead of it in the queue a timed exit already 40 seconds into its
  // window was never read, was not counted as deferred, and was recorded as missed a minute later.
  let open = []; let dueLeft = 0; let closed = 0;
  if (rotate) {
    // In this order, each list by whichever window closes soonest, until the run is full:
    //   1. a stop that has been reached and is waiting for its bid (it decides the trade, and its window is running);
    //   2. a timed exit whose window is open NOW;
    //   3. a 5 or 15 minute sample whose window is open now;
    //   4. an exit, then 5. a sample, that falls due within the minute.
    // What is open now comes before anything that is not due yet. (Exits due within the minute used to be taken with
    // the open ones: 300 exits still 40 seconds away filled the run, and a sample 40 seconds from closing was left out
    // and expired. A reached stop was in no list at all.)
    const lo = now - SAMPLE_TOL; const hi = now + 60; const M5 = "(m5 IS NULL AND instr(',' || COALESCE(miss, '') || ',', ',m5,') = 0 AND t + 300 BETWEEN ? AND ?)"; const M15 = "(m15 IS NULL AND instr(',' || COALESCE(miss, '') || ',', ',m15,') = 0 AND t + 900 BETWEEN ? AND ?)";
    const STOP = 'stop_t IS NOT NULL AND stop_t + ' + STOP_WINDOW + ' >= ?'; const EXIT = 'deadline IS NOT NULL AND deadline BETWEEN ? AND ?'; const SAMPLE = '(' + M5 + ' OR ' + M15 + ')';
    // A sample's place in its list is by when ITS window closes: the 5 minute one at t + 300, the 15 minute one at
    // t + 900. Ordered by when the trade was opened (t), 300 fifteen-minute samples whose window had just opened came
    // before a five-minute sample whose window was about to close, because their trades were older: it did not fit in the run
    // and was recorded as missed. (lo, now and hi are whole numbers worked out here, not anything read.)
    const closes = (a, b) => "CASE WHEN m5 IS NULL AND instr(',' || COALESCE(miss, '') || ',', ',m5,') = 0 AND t + 300 BETWEEN " + Math.floor(a) + ' AND ' + Math.floor(b) + ' THEN t + 300 ELSE t + 900 END, id';
    const lists = [[STOP, 'stop_t, id', [now]], [EXIT, 'deadline, id', [lo, now]], [SAMPLE, closes(lo, now), [lo, now, lo, now]], [EXIT, 'deadline, id', [now + 1, hi]], [SAMPLE, closes(now + 1, hi), [now + 1, hi, now + 1, hi]]];
    const have = new Set(); const urgent = []; let openNowPicked = 0;
    for (let k = 0; k < lists.length && urgent.length < OPEN_PER_RUN; k++) { const [where, by, args] = lists[k];
      for (const x of ((await env.DB.prepare("SELECT * FROM signals WHERE status = 'open' AND " + where + ' ORDER BY ' + by + ' LIMIT ' + OPEN_PER_RUN).bind(...args).all()).results) || []) { if (have.has(x.id) || urgent.length >= OPEN_PER_RUN) continue; have.add(x.id); urgent.push(x); if (k < 3) openNowPicked++; } }
    const room2 = OPEN_PER_RUN - urgent.length;
    const rest = room2 > 0 ? (((await env.DB.prepare("SELECT * FROM signals WHERE status = 'open' ORDER BY COALESCE(seen, 0), t LIMIT " + (room2 + urgent.length)).all()).results) || []).filter((x) => !have.has(x.id)).slice(0, room2) : [];
    open = urgent.concat(rest);
    // what is due NOW and did not even fit in the run: counted, so the note below can say so
    const dueAll = ((await env.DB.prepare("SELECT COUNT(*) n FROM signals WHERE status = 'open' AND ((" + STOP + ') OR (' + EXIT + ') OR ' + SAMPLE + ')').bind(now, lo, now, lo, now, lo, now).first()) || {}).n || 0;
    dueLeft = Math.max(0, dueAll - openNowPicked);
  } else open = ((await env.DB.prepare("SELECT * FROM signals WHERE status = 'open' ORDER BY t LIMIT " + OPEN_PER_RUN).all()).results) || [];
  for (const sg of open) { try { sg.ctx = sg.ctx ? JSON.parse(sg.ctx) : null; } catch (e) { sg.ctx = null; } }
  // Polymarket is asked about PM_ASKS markets a run, so the wallet trades are put in order of what falls due first: a
  // 5 or 15 minute mark still to be taken, then the hour's end. In the order they were opened, 200 trades with both
  // marks already taken used every place, and the 201st, whose five-minute mark was due that minute, was asked about
  // only among closed markets, found in neither list, and recorded as missed.
  const waits = (sg, k) => (sg[k] === null || sg[k] === undefined) && (',' + (sg.miss || '') + ',').indexOf(',' + k + ',') < 0;
  const dueAt = (sg) => (waits(sg, 'm5') ? sg.t + 300 : waits(sg, 'm15') ? sg.t + 900 : qn(sg.deadline) !== null ? sg.deadline : sg.t + 3600);
  const wconds = [...new Set(open.filter((sg) => sg.setup === 'whale_add').sort((x, y) => dueAt(x) - dueAt(y)).map((sg) => (sg.ctx && sg.ctx.cond) || String(sg.event).split('|')[1]).filter((c) => /^0x/.test(String(c || ''))))];
  const pm = wconds.length ? await pmPrices(wconds) : new Map();
  // Samples and timed exits fall due on their own clock, not on the app's polling pace (which drops to every ten minutes
  // when nothing is in play). So any trade still waiting on a 5 or 15 minute sample, or with a deadline, gets Kalshi's
  // quote for its own market asked for directly, every minute, whether or not the board was polled.
  const stopLeft = (sg) => (sg.stop_t === null || sg.stop_t === undefined ? null : sg.stop_t + STOP_WINDOW - now); // seconds a reached stop still has to find its bid
  const timed = (sg) => sg.setup !== 'whale_add' && sg.ticker && (sg.deadline || now - sg.t <= 900 + SAMPLE_TOL + 60 || (stopLeft(sg) !== null && stopLeft(sg) >= 0));
  // With more markets than one run asks about, the ones with a sample or an exit falling due soonest go first, so
  // whatever is due this minute is always asked for. Anything not asked is still told that time has passed (below).
  // The order, most urgent first. A window is open from its due time for SAMPLE_TOL seconds and then gone for good:
  //   0. a STOP that has been reached and is waiting for its bid, the one with least time left first. It decides the
  //      trade like an exit, and it used to rank with whatever else the trade had due, or not at all: with 120
  //      samples open beside it, a stop with 40 seconds left was never asked about, expired as missed, and the run
  //      reported nothing deferred;
  //   1. a timed EXIT whose window is open now, the one closing soonest first (an exit decides the trade's result;
  //      a sample is only an observation of it);
  //   2. a 5 or 15 minute sample whose window is open now, the one closing soonest first;
  //   3. whatever falls due next.
  // Everything with an open window used to rank the same, so with more due at once than one run can price, which
  // ones were left to expire was an accident of the order they were read in.
  const windows = (sg) => { const miss = String(sg.miss || ''); const w = []; if (sg.m5 === null && !/(^|,)m5(,|$)/.test(miss)) w.push([sg.t + 300, 1]); if (sg.m15 === null && !/(^|,)m15(,|$)/.test(miss)) w.push([sg.t + 900, 1]); if (sg.deadline) w.push([sg.deadline, 0]); return w; };
  const soon = (sg) => { let best = Infinity; const sl = stopLeft(sg); if (sl !== null && sl >= 0) best = sl - STOP_WINDOW - 1; /* always ahead of every exit and sample */ for (const [d, cls] of windows(sg)) { const wait = d - now; if (wait < -SAMPLE_TOL) continue; const v = wait <= 0 ? cls * 1000 + (wait + SAMPLE_TOL) : 2000 + wait; if (v < best) best = v; } return best; };
  const openNow = (sg) => (stopLeft(sg) !== null && stopLeft(sg) >= 0) || windows(sg).some(([d]) => d - now <= 0 && d - now >= -SAMPLE_TOL);
  const rank = new Map(open.map((sg) => [sg.id, soon(sg)])); const order = (x, y) => { const a = rank.get(x.id); const b = rank.get(y.id); return a === b ? 0 : a < b ? -1 : 1; }; // not a subtraction: two trades with nothing due are both Infinity
  const dueT = [...new Set(open.filter(timed).slice().sort(order).map((sg) => sg.ticker))].slice(0, DUE_TICKERS); const askedT = new Set(dueT);
  const direct = await kalshiQuotes(dueT, now);
  // How much of what was due this minute could be asked about at all: reported with the run, so a minute in which
  // more samples and exits fell due than one run prices shows up as partial cover, not as silence.
  const dueNow = open.filter((sg) => timed(sg) && sg.t !== now && openNow(sg)); const askedNow = dueNow.filter((sg) => askedT.has(sg.ticker)).length;
  const cover = dueNow.length || dueLeft ? Object.assign({ due: dueNow.length + dueLeft, asked: askedNow, deferred: dueNow.length - askedNow + dueLeft, perRun: DUE_TICKERS }, dueLeft ? { notRead: dueLeft } : {}) : null; // notRead: due, and more of them than one run reads
  const boardAt = sp && Number.isFinite(Number(sp.t)) ? Number(sp.t) : now;
  const tennisAt = scan && scan.matches ? (scan.asOf === undefined || scan.asOf === null ? now : core.stampMs(scan.asOf) === null ? 0 : Math.min(now, Math.floor(core.stampMs(scan.asOf) / 1000))) : now; // 0: a time that cannot be read is never current
  // First pass: the quote for each trade. Second pass: Kalshi's own result for the ones whose quote is gone or looks decided.
  const work = [];
  for (const sg of open) {
    if (sg.t === now) continue; // opened this minute
    let q = null; let skip = false;
    if (sg.setup === 'whale_add') { // priced on the exact market and outcome it was opened on, whatever the wallet has done since
      const cond = (sg.ctx && sg.ctx.cond) || (/^0x/.test(String(sg.event).split('|')[1] || '') ? String(sg.event).split('|')[1] : null);
      if (!pm) skip = true; else { const mk = cond ? pm.get(cond) : null; const px = mk ? mk[String((sg.ctx && sg.ctx.outcome) || sg.side).toLowerCase()] : undefined;
        // A closed market priced at exactly 0 or 1 has resolved: that is its result, not a missing bid.
        if (typeof px === 'number' && Number.isFinite(px)) q = mk['\u0000closed'] && (px <= 0.001 || px >= 0.999) ? { bid: null, ask: null, at: now, result: 'scalar', settle: px >= 0.999 ? 1 : 0 } : { bid: px, ask: px, at: now }; }
    } else {
      // The board row, read by market ticker. A stored 'a' or 'b' is only trusted for old trades that have no ticker.
      const tennis = sg.lg === 'tennis'; const have = tennis ? !!(scan && scan.matches) : !!(sp && sp.games); const row = have ? (tennis ? byMatch.get(sg.event) : byEvent.get(sg.event)) : null;
      const k = row ? (sg.ticker ? core.sideOf(row, sg.ticker) : sg.side) : null;
      // scoreAt: when the SCORE on the row was read. It stays what it is when Kalshi's own, newer quote replaces the
      // row's prices below: a fresh bid does not make an older score any newer (see manage).
      if (row && k && tennis) q = { bid: row[k].bid, ask: row[k].ask, size: row[k].bidSize, at: tennisAt, scoreAt: tennisAt, state: row.state, sets: setNow(row) }; // the TENNIS list's own time, not the games list's
      else if (row && k) { const o = k === 'a' ? 'b' : 'a'; q = { bid: row[k + 'b'], ask: row[k + 'a'], size: row[k + 'z'], at: boardAt, scoreAt: boardAt, state: row.state, behind: row['s' + k] === null || row['s' + k] === undefined || row['s' + o] === null || row['s' + o] === undefined ? null : row['s' + o] - row['s' + k] }; }
      const d = sg.ticker ? direct.got.get(sg.ticker) : null;
      if (d) q = Object.assign(q || {}, { bid: d.bid, ask: d.ask, size: d.size, at: d.at }, d.result ? { result: d.result, settle: d.settle } : {}); // Kalshi's own answer, a few seconds old, beats the board's copy
      else if (!q && !(have || (sg.ticker && askedT.has(sg.ticker) && !direct.failed.has(sg.ticker)))) skip = true; // nobody was asked about this market this minute, or Kalshi did not answer
    }
    // No source answered for this trade this run. Nothing is sampled or sold, but a window that has closed is recorded
    // as missed: a trade is never left with neither an observation nor a miss.
    if (skip) { work.push({ sg, q: null, want: false, expiryOnly: true }); continue; }
    const none = (x) => x === null || x === undefined;
    const want = sg.setup !== 'whale_add' && sg.ticker && !(q && q.result) && (!q || q.state === 'closing' || q.bid >= 0.97 || (q.ask > 0 && q.ask <= 0.03) || (none(q.bid) && none(q.ask)));
    work.push({ sg, q, want });
  }
  // A Kalshi trade is settled only on Kalshi's own result. Results are asked for in batches, and when there are more
  // waiting than one run asks about, the window moves on each minute so every trade is reached.
  const needR = [...new Set(work.filter((w) => w.want).map((w) => w.sg.ticker))]; const off = needR.length > RESULT_ASKS ? (Math.floor(now / 60) * RESULT_ASKS) % needR.length : 0;
  const results = await kalshiQuotes(needR.slice(off, off + RESULT_ASKS).concat(needR.slice(0, Math.max(0, off + RESULT_ASKS - needR.length))), now);
  for (const { sg, want, q: q0, expiryOnly } of work) {
    let q = q0; const r = want ? results.got.get(sg.ticker) : null;
    if (r && r.result) q = Object.assign(q || { bid: null, ask: null }, { result: r.result, settle: r.settle });
    const up = manage(sg, q, now, { expiryOnly }); if (up.status === 'settled') up.verified = 1; const keys = Object.keys(up); if (!keys.length) continue;
    const S2 = SETUPS[sg.setup]; let xn = null;
    if (up.status) { const how = { target: ' reached the target, ' + cents(up.exit || 0), invalid: ': plan cancelled, out at ' + cents(up.exit || 0), deadline: ': time is up, out at ' + cents(up.exit || 0), settled: up.exit === 1 ? ' won' : up.exit === 0 ? ' lost' : ' settled at ' + cents(up.exit || 0) }[up.status];
      if (S2 && S2.push && how) xn = { id: 'x-' + sg.id, t: now, kind: 'signal', research: true, url: sg.url || '/#alerts', title: 'Paper test: ' + sg.name + how, body: S2.label + '. Paper trade from ' + cents(sg.entry) + (up.net !== null ? ', ' + (up.net >= 0 ? '+' : '') + up.net + '¢ a contract after fees.' : '.') }; }
    const upd = env.DB.prepare('UPDATE signals SET ' + keys.map((k) => k + ' = ?').join(', ') + ' WHERE id = ?').bind(...keys.map((k) => nul(up[k])), sg.id);
    if (xn) await env.DB.batch([upd, noteStmt(env, xn)]); else await upd.run(); // how it ended and the note saying so, together
    if (up.status) { closed++; if (xn) notes.push(xn); }
  }
  if (rotate) for (let k = 0; k < open.length; k += 90) await env.DB.prepare('UPDATE signals SET seen = ? WHERE id IN (' + open.slice(k, k + 90).map(() => '?').join(',') + ')').bind(now, ...open.slice(k, k + 90).map((x) => x.id)).run();
  const oldest = rotate ? await env.DB.prepare("SELECT MIN(COALESCE(seen, t)) t FROM signals WHERE status = 'open'").first() : null;
  // Results recorded before settlement was tied to the exchange: check a few each minute and correct or reopen them.
  const old = ((await env.DB.prepare("SELECT * FROM signals WHERE status = 'settled' AND verified IS NULL AND setup != 'whale_add' AND ticker IS NOT NULL ORDER BY COALESCE(seen, 0), t LIMIT 4").all()).results) || []; let fixed = 0;
  for (const sg of old) {
    const res = await kalshiResult(sg.ticker);
    if (res === undefined) { await env.DB.prepare('UPDATE signals SET seen = ?, asked = ? WHERE id = ?').bind(now, now, sg.id).run(); continue; } // Kalshi could not be asked: what was recorded is kept as it is, with a note of when it was asked (asked). Asked and not confirmed, it is in no score until it is (core.outcome). It goes to the back of the line, so four markets that never answer do not hold up the rest
    fixed++;
    if (res) { const exit = res === 'yes' ? 1 : res === 'no' ? 0 : res.scalar; await env.DB.prepare('UPDATE signals SET exit = ?, net = ?, verified = 1 WHERE id = ?').bind(exit, netCents(sg, 'settled', exit), sg.id).run(); }
    else await env.DB.prepare("UPDATE signals SET status = 'open', exit = NULL, exit_t = NULL, net = NULL WHERE id = ?").bind(sg.id).run(); // not decided yet: it was closed too early
  }
  return { found: found.length, opened, skippedFees, windows: cover || undefined, unverifiedEnds: found.unverifiedEnds || undefined, inputError: found.inputError || undefined, correctedPregame: found.fixedPre || undefined, heldPregame: found.heldPre || undefined, refused: Object.keys(refused).length ? refused : undefined, open: nOpen, closed, rechecked: fixed, unmanaged: oldest && oldest.t ? Math.max(0, now - oldest.t) : 0 };
}
// What a contract paid when it settled at something other than yes or no (a draw, a no contest): a dollar amount from
// 0 to 1, or null. A contract pays between nothing and a dollar. A value outside that (1.2, -0.1) is not a payout, and
// was being taken for one: a paper trade bought at 45c was closed at "$1.20", 73.3c a contract after fees, more than
// the contract can pay. With no usable value the market has no result yet, the same as a missing one.
function payout(v) { if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null; }
// Kalshi's confirmed result for one market: 'yes', 'no', or null while it is undecided or unreachable.
async function kalshiResult(ticker) {
  // Returns 'yes', 'no', { scalar }, null while undecided, or undefined when Kalshi could not be asked. "Could not ask" is never taken for "undecided".
  const r = await fetch('https://api.elections.kalshi.com/trade-api/v2/markets/' + encodeURIComponent(ticker), Object.assign({ headers: { Accept: 'application/json' } }, within(6000))).then((x) => (x.ok ? x.json() : undefined)).catch(() => undefined);
  if (!r || !r.market) return undefined;
  const m = r.market; const res = String(m.result || '').toLowerCase();
  if (res === 'scalar' && payout(m.settlement_value_dollars) !== null) return { scalar: payout(m.settlement_value_dollars) }; // draw or no contest
  return res === 'yes' || res === 'no' ? res : null;
}
// Polymarket prices by market, keyed by outcome name. Returns null when Polymarket cannot be reached, so nothing is marked on a guess.
async function pmPrices(conds) {
  const out = new Map(); let ok = false;
  // Open markets first, 40 at a time until every one has been asked about; only then are the ones still missing looked
  // for among closed markets. With 41 open, the 41st used to be asked about only as "closed" and missed its sample.
  for (const tail of ['', '&closed=true']) {
    const need = conds.filter((c) => !out.has(c));
    for (let k = 0; k < need.length && k < PM_ASKS; k += 40) {
      const part = need.slice(k, k + 40);
      const r = await fetch('https://gamma-api.polymarket.com/markets?limit=100' + part.map((c) => '&condition_ids=' + encodeURIComponent(c)).join('') + tail, Object.assign({ headers: { Accept: 'application/json' } }, within(6000))).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (!Array.isArray(r)) continue; ok = true;
      // A price is a number from 0 to 1 that the market gave (payout, above: null and '' are not 0). And a CLOSED
      // market's prices are what each outcome paid, so together they come to a dollar: a closed market that gives
      // one of them as nothing, or pays both outcomes in full, has not said how it settled, and no price is taken
      // from it. (null and '' were read as 0, a loss at $0; "1" and "1" as a win.)
      for (const m of r) { try { const o = JSON.parse(m.outcomes); const p = JSON.parse(m.outcomePrices); const map = {}; const closed = m.closed === true || tail !== '';
        const vals = o.map((name, i) => payout(Array.isArray(p) ? p[i] : null)); const sound = !closed || (vals.every((v) => v !== null) && Math.abs(vals.reduce((x, y) => x + y, 0) - 1) <= 0.02);
        o.forEach((name, i) => { map[String(name).toLowerCase()] = sound && vals[i] !== null ? vals[i] : NaN; }); map['\u0000closed'] = closed ? 1 : 0; out.set(m.conditionId, map); } catch (e) { /* skip a malformed market */ } }
    }
  }
  return ok ? out : null;
}
const PM_ASKS = 200; // Polymarket markets asked about in one run (five requests each way)
const WALLET_MAX = 900; // seconds: a wallet scan older than this is not acted on (the scan runs every five minutes and is cached for one)

// How often to ask the app. Its free hosting allows about four hours of processor time a month, and four calls every
// minute used roughly thirteen, which got the whole app paused in November 2026. So: the whale scan runs every 5
// minutes; tennis and games are asked every minute only while something is in play or about to start, otherwise
// every 10. EVERY=1 asks for everything each minute (used by the checks, and available if the hosting plan changes).
// Tennis is off: the logger is for games and whales. The app still shows tennis live when it is open; what stops is the
// background tennis history and the tennis paper test. TENNIS=1 turns it back on.
export function plan(now, busy, env) {
  const all = !!env && env.EVERY === '1'; const min = Math.floor(now / 60); const due = (n) => all || min % n === 0;
  const hot = (k) => Number((busy || {})[k] || 0) > now; const tennis = all || (!!env && env.TENNIS === '1');
  return { tennis: tennis && (due(10) || hot('tennis')), games: due(10) || hot('games'), whales: due(5), feed: tennis && (all || hot('tennis')) };
}

async function tick(env) {
  await ensure(env);
  const now = Math.floor(Date.now() / 1000); const note = { t: now };
  // What follows, down to the engine, is SHARED work: asking the app, keeping the bookkeeping (which sources answered,
  // how busy things are, which board was last used), the history rows, the wallet and injury notes. All of it is inside
  // one fence, and each bookkeeping write has its own on top (book): none of it can stop the run before each phone's
  // own price alerts are checked (step 4). The fence used to start AFTER the bookkeeping, so one failed write of the
  // "health", "busy" or "board_t" record ended the run, and a bid that touched somebody's level in that minute and
  // was back under it by the next was never judged at all.
  let scan; let feed; let al; let sp; let first = false; const newAdds = []; const news = []; const notes = []; // notes: what the phone should be told this minute
  const book = async (k, v) => { try { await kvSet(env, k, v); } catch (e) { note.bookError = note.bookError || String(e && e.message); note.bookFailed = (note.bookFailed || []).concat(k); } };
  try {
  let busy = {}; try { busy = JSON.parse((await kvGet(env, 'busy')) || '{}') || {}; } catch (e) { busy = {}; }
  const ask = plan(now, busy, env); const skip = Promise.resolve({ skipped: true }); note.asked = ask;
  const [scan0, feed0, al0, sp0] = await Promise.all([
    ask.tennis ? getJson(env.APP_URL + '/api/scan').catch((e) => ({ error: e.message })) : skip,
    ask.tennis && ask.feed ? getJson(env.APP_URL + '/api/feed').catch(() => ({ off: true })) : Promise.resolve({ off: true }),
    ask.whales ? getJson(env.APP_URL + '/api/alerts').catch((e) => ({ error: e.message })) : skip,
    ask.games ? getJson(env.APP_URL + '/api/sports?view=watch').catch((e) => ({ error: e.message })) : skip,
  ]);
  // The games list says when it was built. One built more than 90 seconds ago, or earlier than one already used, is not
  // "this minute": comparing it with last minute's row invents price moves that never happened, and its quotes are not
  // prices. It is set aside whole, and the run goes on as if the app had not answered.
  sp = sp0; feed = feed0; scan = scan0;
  if (sp && sp.games) {
    const built = Number.isFinite(Number(sp.t)) ? Number(sp.t) : now; const lastBuilt = Number(await kvGet(env, 'board_t')) || 0;
    if (now - built > SAMPLE_TOL || built < lastBuilt) { note.sportsStale = { age: now - built, behind: built < lastBuilt }; sp = { stale: true, error: 'the games list was ' + (now - built) + ' seconds old' }; }
    else if (built !== lastBuilt) await book('board_t', built);
  }
  // The tennis list says when it was built too (asOf), and the same rule applies: one built more than 90 seconds ago
  // is not this minute's prices. It is set aside whole. (A five-minute-old list was read as now: its 81c bid, stamped
  // with the GAMES list's time, closed a paper trade at its target for +20.9c.) A list that carries no time at all is
  // dated by when it arrived, which is now: this logger asked for it itself. A time that is there and cannot be read
  // is not now, and that list is set aside as well.
  let scanAt = now;
  if (scan && scan.matches) {
    const made = scan.asOf === undefined || scan.asOf === null ? now * 1000 : core.stampMs(scan.asOf);
    if (made === null || now * 1000 - made > SAMPLE_TOL * 1000) { note.tennisStale = made === null ? 'no time' : Math.round((now * 1000 - made) / 1000); scan = { stale: true, error: made === null ? 'the tennis list did not say when it was made' : 'the tennis list was ' + Math.round((now * 1000 - made) / 1000) + ' seconds old' }; }
    else scanAt = Math.min(now, Math.floor(made / 1000));
  }
  note.tennisAt = scan && scan.matches ? scanAt : undefined;
  // Stay on the every-minute pace for three minutes after anything was last seen in play, or with a start inside 15 minutes.
  const nb = { tennis: scan && scan.matches ? (scan.matches.some((m) => m.state !== 'upcoming') ? now + 180 : 0) : Number(busy.tennis || 0),
    games: sp && sp.games ? (sp.games.some((g) => g.state === 'live' || (g.state === 'upcoming' && g.start && g.start - now < 900 && g.start - now > -1800)) ? now + 180 : 0) : Number(busy.games || 0) };
  if (nb.tennis !== Number(busy.tennis || 0) || nb.games !== Number(busy.games || 0)) await book('busy', JSON.stringify(nb));
  // When each source last answered, and what it said when it did not: kept so "how old is what I am looking at" has an
  // answer (see /status). A source that was not asked this minute keeps its last entry.
  let health = {}; try { health = JSON.parse((await kvGet(env, 'health')) || '{}') || {}; } catch (e) { health = {}; }
  const mark = (k, r, okIf) => { if (!r || r.skipped) return; const h = health[k] = health[k] || {}; h.asked = now; if (okIf) { h.ok = now; h.err = null; } else { h.err = String((r && r.error) || 'no usable answer').slice(0, 120); h.fails = (h.fails || 0) + 1; } };
  // The wallet scan says when it was made. One that is more than WALLET_MAX old is not the wallets as they are: a
  // two-hour-old snapshot was announced as "$20k added" and opened a paper trade. It is set aside like a failed answer.
  al = al0;
  if (al && !al.skipped && !al.error && al.asOf !== undefined) { const made = core.stampMs(al.asOf); if (made === null || now * 1000 - made > WALLET_MAX * 1000) { note.walletsStale = made === null ? 'no time' : Math.round((now * 1000 - made) / 1000); al = { error: made === null ? 'the wallet scan did not say when it was made' : 'the wallet scan was ' + Math.round((now * 1000 - made) / 60000) + ' minutes old' }; } }
  mark('games', sp0, !!(sp && sp.games)); mark('wallets', al0, !!(al && !al.error)); mark('tennis', scan && scan.stale ? scan : scan0, !!(scan && scan.matches));
  await book('health', JSON.stringify(health));
  // 1) one row per match in play
  // stmts: what this minute records, in GROUPS. A group is written in one transaction (see pack), and a note always
  // shares a group with the record that stops the same thing being announced again. They used to be written minutes
  // apart: a failure between the two left the "already sent" mark without the note, and nobody was ever told.
  const stmts = []; const put = (...list) => { stmts.push(list); };
  const tell = (n, ...withIt) => { notes.push(n); put(...withIt, noteStmt(env, n)); };
  if (scan && scan.matches) {
    const fm = feed && feed.matches ? feed.matches : [];
    for (const m of scan.matches) {
      if (m.state === 'upcoming') continue;
      // One reconciled score. When the app has marked the match's score sources as disagreeing, no score is kept for
      // this minute; and the point feed is believed only when it agrees with the scoreboard on EVERY set (the same
      // rule the scanner applies, core.setsAgree), not just the games of the set being played. 6-4 on one and 4-6 on
      // the other was being stored as trusted history at 0-40.
      const sets = m.pm && m.pm.sets && !m.scoreConflict && m.pm.live !== false && !m.pm.ended ? m.pm.sets : null; // a scoreboard that says the match is over, or not in play, is not a score to check points against
      // ...and the feed's row has to be THIS match, now: the same two people (first names too, where both give them),
      // not the other tour, one row only, no older than core.POINT_MAX_MS, agreeing on every set. One rule, shared with
      // the scanner and the page (core.pointsFor). Joined on surnames alone, a women's match's 0-40 was stored as the
      // history of a men's match, and a point score from two hours earlier as this minute's.
      let points = null; let server = null;
      const pf = sets && sets.length ? core.pointsFor(m, fm, sets, now * 1000, feed && feed.asOf) : null;
      if (pf && pf.ok && pf.fresh) { points = pf.points ? pf.points.join('-') : null; server = pf.server; }
      put(env.DB.prepare('INSERT INTO snaps (t, event, state, a_bid, a_ask, b_bid, b_ask, pm_a, sets, points, server) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(now, m.event, m.state, m.a.bid, m.a.ask, m.b.bid, m.b.ask, m.pm && m.pm.price ? m.pm.price[0] : null, sets ? JSON.stringify(sets) : null, points, server));
    }
    note.snaps = stmts.length;
  } else note.scanError = scan && scan.error;
  first = !(await kvGet(env, 'started')); // the very first run only records what is already there
  // The wallet feed has its own baseline: what a wallet already holds the first time it is read WHOLE was already
  // there, and is recorded without being announced or tracked. (The logger's first minute is usually one in which the
  // wallets are not asked at all, so "the first run" was the wrong test: the first real answer came later and was all
  // announced.) The baseline is kept per wallet, because an answer in which a wallet could not be read says nothing
  // about that wallet: a first scan in which every wallet failed was taken for the baseline, and the next one was
  // announced as new. A wallet is baselined by an answer that lists it as read whole (al.ok): from then on what it
  // adds is news, and a wallet added to the list months later gets its own quiet first read. From a build of the app
  // that does not send that list, the baseline is one for all: the first answer in which nothing failed and nothing
  // was cut short. A logger that already has wallet history has had its baseline: the wallets read whole in the first
  // answer it sees after this change are taken as already known, so nothing goes quiet across an upgrade.
  const alOk = !!al && !al.skipped && !al.error;
  let base = null; try { base = JSON.parse((await kvGet(env, 'al_wallets')) || 'null'); } catch (e) { base = null; }
  const stored = !!base && typeof base === 'object';
  const legacyBase = alOk && !stored && (!!(await kvGet(env, 'al_started')) || !!(await env.DB.prepare('SELECT 1 x FROM sent LIMIT 1').first())); // history from before baselines were kept per wallet
  if (!stored) base = { all: legacyBase ? now : 0, w: {} }; if (!base.w) base.w = {};
  const whole = alOk && Array.isArray(al.ok) ? al.ok : null; const clean = alOk && !(al.failed > 0) && !(al.partial > 0) && !(al.unread > 0);
  if (legacyBase && whole) for (const w of whole) base.w[w] = now; // history from before: these wallets have been announced from for a long time
  // judged against what was on record BEFORE this answer: per wallet when the app says which wallets it read whole, otherwise the one baseline for all
  const hadBase = (a) => (whole && a.w ? !!base.w[a.w] : !!base.all);
  // 2) new big whale adds
  let fresh = 0;
  if (alOk && al.alerts) {
    for (const a of al.alerts) {
      // The scanner re-reads the activity window. Preserve the last confirmed
      // watermark (including the amount) until the full position is available.
      if (core.pendingAdd(a)) {
        note.pendingHoldings = (note.pendingHoldings || 0) + 1;
        continue;
      }
      const seen = await env.DB.prepare('SELECT last, amt FROM sent WHERE id = ?').bind(a.id).first();
      if (seen && seen.last >= a.last) continue;
      // A wallet that keeps topping up the same position is one story, not ten. Say it again only when the position
      // has grown by a quarter, and by at least $25k, since the last time it was sent.
      const size = Math.round(a.sell ? a.sold || 0 : a.stake || a.added || 0); const before = seen ? seen.amt : null;
      if (seen && (before === null || before === undefined || size - before < Math.max(25000, 0.25 * before))) {
        put(env.DB.prepare('UPDATE sent SET last = ?, t = ?, amt = COALESCE(amt, ?) WHERE id = ?').bind(a.last, now, size, a.id)); continue;
      }
      const mark1 = env.DB.prepare('INSERT INTO sent (id, last, t, amt) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET last = excluded.last, t = excluded.t, amt = excluded.amt').bind(a.id, a.last, now, size);
      const known = !first && hadBase(a); // already there when this logger first read this wallet whole: recorded, not announced, not tracked
      // One wording and one test of "is this worth a notification" for the phone, the page and the command line (core.whaleNote).
      const wn = core.whaleNote(a, kUsd);
      if (a.sell) { // a strong wallet getting out: sent to the phone, never tracked as an add
        if (known && wn.tell) tell({ id: 'ws-' + a.id + '-' + a.last, t: now, kind: 'whale', url: '/#alerts', title: wn.title, body: wn.body }, mark1); else put(mark1);
        continue;
      }
      if (!known) { put(mark1); continue; }
      if (!core.directionalAdd(a)) { put(mark1); continue; }
      fresh++; newAdds.push(a);
      const log1 = env.DB.prepare('INSERT INTO alerts (t, id, whale, cat, title, outcome, added, paid, stake, cur, last) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(now, a.id, a.whale, a.cat, a.title, a.outcome, a.added, a.paid, a.stake, a.cur, a.last);
      // Directional entries only. Notification eligibility is a separate decision.
      if (wn.tell && now - a.last >= 300) wn.body = 'Bought ' + Math.floor((now - a.last) / 60) + ' min ago. ' + wn.body;
      if (wn.tell) tell({ id: 'w-' + a.id + '-' + a.last, t: now, kind: 'whale', url: '/#alerts', title: wn.title, body: wn.body }, mark1, log1); else put(mark1, log1);
    }
    note.alerts = al.alerts.length; note.fresh = fresh;
    // wallets the scan could not rely on this time (cut-short windows, holdings it could not place): shown on /status,
    // so "no wallet alerts" can be told from "the wallets could not be read"
    if (al.partial > 0 || al.unread > 0 || al.failed > 0) note.walletsUnread = { partial: al.partial || 0, holdings: al.unread || 0, failed: al.failed || 0 };
  } else if (!alOk) note.alertError = al && al.error;
  // After the answer has been judged, it becomes part of the baseline for next time. Any answer that arrived without
  // an error counts, with or without alerts in it: "nothing to report, nothing failed" is a whole read too.
  if (alOk) {
    let moved = false;
    if (whole) for (const w of whole) if (!base.w[w]) { base.w[w] = now; moved = true; }
    if (!base.all && clean && !whole) { base.all = now; moved = true; }
    if (moved || !stored) put(env.DB.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind('al_wallets', JSON.stringify(base)));
  }
  if (first) await kvSet(env, 'started', now);
  // 3) NBA and NFL: a price and score row per game near its start, and injury report changes for key players
  // (pre_k starts at 0 on every row: "written by a build that records the model's input, and the input is not on the
  // row yet". The engine sets it to 1 with the input. If that write fails the row stays at 0, which an evaluation
  // reads as "input unknown" and leaves out. Left empty, a row whose input write had failed looked like one from
  // before inputs were kept, and was scored with a figure that only arrived later.)
  if (sp && sp.games) {
    for (const g of sp.games) put(env.DB.prepare('INSERT INTO gsnaps (t, lg, event, state, a_bid, a_ask, b_bid, b_ask, a_score, b_score, period, clock, book_a, a_ticker, b_ticker, src, start, pre_k) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)').bind(now, g.lg, g.event, g.lg === 'ufc' && g.h ? g.h : g.state, nul(g.ab), nul(g.aa), nul(g.bb), nul(g.ba), nul(g.sa), nul(g.sb), nul(g.period), nul(g.clock), nul(g.book), nul(g.at), nul(g.bt), nul(sp.t), nul(g.start)));
    note.games = sp.games.length;
    const firstInj = !(await kvGet(env, 'inj_started'));
    const known = new Map(((await env.DB.prepare('SELECT id, lg, team, name, tag, big, gone, aid, et, t FROM inj').all()).results || []).map((r) => [r.id, r]));
    // The same player by the source's own id (aid): his entry is keyed by his name as first seen, and a report that
    // writes the name another way ("B. Denver", "Bill Denver Jr.") is still him. Without this he was a new player who
    // was Out, and the phone was told twice.
    const byAid = new Map(); for (const r of known.values()) if (r.aid) byAid.set(r.lg + '|' + r.team + '|' + r.aid, r);
    const injuryGroups = new Map();
    const seen = new Set(); const hot = (t) => HOT.indexOf(t) >= 0; let changes = 0;
    for (const i of sp.inj || []) {
      if (!sp.feeds || !sp.feeds[i.lg] || seen.has(i.id)) continue; // a team with two games coming up is listed twice
      seen.add(i.id); let was = known.get(i.id); const aid = typeof i.aid === 'string' && i.aid ? i.aid : null;
      if (!was && aid) { const same = byAid.get(i.lg + '|' + i.team + '|' + aid); // known under another spelling: the entry takes the new one, and stays one entry
        if (same && !seen.has(same.id) && !known.has(i.id)) { seen.add(same.id); put(env.DB.prepare('UPDATE inj SET id = ?, name = ? WHERE id = ?').bind(i.id, i.name, same.id)); was = same; } }
      // The entry's own date, as the report gives it. One dated BEFORE the entry already held for this player is an
      // older copy of the report arriving late (a cache, a slow edge): he is on it, so he is not "gone", and nothing
      // else is taken from it. An hours-old "cleared" entry for a quarterback held as Out since then was announced as an
      // upgrade, and a paper trade was opened on his side.
      const et = typeof i.t === 'number' && Number.isFinite(i.t) && i.t > 0 ? Math.floor(i.t) : null;
      // A first observed time is a floor for undated or migrated rows, never
      // evidence that an older clearance was published after the designation.
      // An unchanged designation can establish its publication date even if
      // the original logger first observed it days after it was published.
      const bootstrap = was && qn(was.et) === null && was.tag === i.tag;
      const heldDate = was && (qn(was.et) ?? (bootstrap ? null : qn(was.t)));
      const severity = { Questionable: 1, Doubtful: 2, Out: 3, Inactive: 3 };
      const worse = was && (severity[i.tag] || 0) > (severity[was.tag] || 0);
      // For a legacy row we know the observation time but not the publication
      // time. A worsening within this game is a warning only, never a trade.
      const older = et !== null && heldDate != null && et < heldDate;
      const legacyWarning = older && worse && qn(was.et) === null && now - et < 3 * 3600;
      const uncertain = !!was && (et === null || heldDate === null || et === heldDate || legacyWarning);
      if (et !== null && et > now + 5) continue;
      if (was && ((older && !legacyWarning) ||
          (uncertain && !worse && i.tag !== was.tag))) {
        if (was.gone) put(env.DB.prepare('UPDATE inj SET gone = NULL WHERE id = ?').bind(i.id));
        continue;
      }
      if (was && was.tag === i.tag && et !== null && (qn(was.et) === null || et > was.et)) put(env.DB.prepare('UPDATE inj SET et = ? WHERE id = ?').bind(et, i.id));
      if (was && was.tag === i.tag) { if (was.gone) put(env.DB.prepare('UPDATE inj SET gone = NULL WHERE id = ?').bind(i.id)); if (aid && !was.aid) put(env.DB.prepare('UPDATE inj SET aid = ? WHERE id = ? AND aid IS NULL').bind(aid, i.id)); continue; } // back on the list: he was never off it
      // Listed this minute with no status (the report left it out, or sent something that is not a word): he is still
      // on the report, and what was last known about him stands. Read as a status of its own, "Listed" took a
      // quarterback who was Out, told the phone he was "upgraded to listed" and opened a paper trade on his side.
      if (was && i.tag === 'Listed') { if (was.gone) put(env.DB.prepare('UPDATE inj SET gone = NULL WHERE id = ?').bind(i.id)); continue; }
      const up1 = env.DB.prepare('INSERT INTO inj (id, lg, team, name, tag, t, big, aid, et) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET tag = excluded.tag, t = excluded.t, big = excluded.big, gone = NULL, aid = COALESCE(excluded.aid, inj.aid), et = excluded.et').bind(i.id, i.lg, i.team, i.name, i.tag, now, i.hi >= 4 ? 1 : 0, aid, legacyWarning ? null : et);
      if (firstInj) { put(up1); continue; }
      // a status change always counts. A name we have not seen before only counts if the report itself is recent.
      // The estimated impact threshold is shared with the in-app research log.
      const big = i.hi >= 4;
      const say = big && (et !== null || worse) && !!i.event && (was ? hot(was.tag) || hot(i.tag) : hot(i.tag) && i.t && now - i.t < 3 * 3600);
      // Keep the in-app timeline and paper research independent of phone delivery.
      const out = tag => tag === 'Out' || tag === 'Inactive';
      const confirmed = out(i.tag) ? !was || !out(was.tag) :
        was && hot(was.tag) && (i.tag === 'Active' || i.tag === 'Available') && !uncertain;
      const phone = say && confirmed && et !== null && !legacyWarning && i.start > now && i.start - now <= 21600 &&
        !i.h && !sp.games.some(g => g.event === i.event && (g.h || g.state !== 'upcoming'));
      const log1 = env.DB.prepare('INSERT INTO injlog (t, lg, team, name, was, now, event, mid, lo, hi, pushed) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(now, i.lg, i.team, i.name, was ? was.tag : null, i.tag, i.event, nul(i.mid), nul(i.lo), nul(i.hi), phone ? 1 : 0);
      changes++;
      const better = CLEAR.indexOf(i.tag) >= 0;
      if (say && !uncertain && (i.tag === 'Out' || i.tag === 'Doubtful' || (was && hot(was.tag) && better))) news.push({ i, fade: hot(i.tag) });
      if (!phone) { put(up1, log1); continue; }
      const group = injuryGroups.get(i.event) || { records: [], rows: [] };
      group.records.push(up1, log1);
      group.rows.push({ i, was, uncertain });
      injuryGroups.set(i.event, group);
    }
    // Each game's transitions and its one notification commit together.
    for (const [event, group] of injuryGroups) {
      const { i, was } = group.rows[0];
      const matchup = (i.teamName || i.team) + (i.vs ? ' v ' + i.vs : '');
      const label = i.lg.toUpperCase() + ': ';
      const one = group.rows.length === 1;
      const title = one ? label + i.name + (i.tag === 'Out' ? ' OUT' : i.tag === 'Inactive' ? ' inactive' : ' upgraded to ' + i.tag.toLowerCase()) +
        (was && (i.tag === 'Out' || i.tag === 'Inactive') ? ' (was ' + was.tag.toLowerCase() + ')' : '') : label + matchup + ' · ' + group.rows.length + ' updates';
      const names = one ? matchup : group.rows.map(r => r.i.name + ' ' + r.i.tag).join(', ');
      const caveat = group.rows.some(r => r.uncertain) ? ' Report date unchanged. Verify with the team.' : '';
      tell({ id: 'inj-' + event + '-' + now, t: now, kind: 'injury', game: event, kickoff: i.start,
        url: '/#m=' + event, title, body: names + '. Starts in ' + Math.ceil((i.start - now) / 60) + ' min.' + caveat }, ...group.records);
    }
    // Gone from the report while the team is still about to play: off the report. Three things have to be true. The
    // report really arrived (feeds). It COVERS his team: the team has a section in it or other players of that team
    // are listed (sp.covered). A team the report does not mention at all tells us nothing about its players, and two
    // reports that only listed Los Angeles were clearing Denver's quarterback. And a SECOND report, at least a minute
    // later, still does not list him: repeating an answer that leaves a team out does not make it cover that team.
    const teams = new Set(sp.teams || []); const covered = new Set(Array.isArray(sp.covered) ? sp.covered : []); // no list from the app (an older build): nobody is cleared by absence
    // sp.inj is only the players judged worth a mention, and that judgement moves: a quarterback stops being "key"
    // when the scoreboard comes back without its leaders, or when his entry loses its position. He is still on the
    // report. So absence from sp.inj clears nobody by itself: the app also sends every name the report lists for each
    // team (sp.roster), and a player is off the report only when none of those is him. "Him" is the same full name,
    // or the same surname with nothing in the first name against it (an entry cut down to "Mahomes" is still him).
    // (An app build that sends no roster is judged as before, on coverage alone.)
    const roster = sp.roster && typeof sp.roster === 'object' ? sp.roster : null; const nk = (x) => core.nameParts(x).join('');
    const rosterIds = sp.rosterIds && typeof sp.rosterIds === 'object' ? sp.rosterIds : null;
    // WHEN the report these absences come from was read: the report's own time where the app sends it (injAt), else the
    // board's. Two absences count only when they come from two reports. The same report handed over twice (the app
    // keeps an answer for 45 seconds; a board can be read twice) is one observation however many minutes pass between
    // the two readings, and an older report arriving late is not a later one. One report that had dropped a
    // quarterback, read twice a minute apart, was enough to announce him off the injury report.
    const boardT = Number.isFinite(Number(sp.t)) ? Number(sp.t) : now;
    const reportAt = (lg) => (sp.injAt && Number.isFinite(Number(sp.injAt[lg])) ? Math.min(now, Number(sp.injAt[lg])) : Math.min(now, boardT));
    const stillListed = (r) => { const ids = rosterIds ? rosterIds[r.lg + '|' + r.team] : null; if (r.aid && Array.isArray(ids) && ids.map(String).indexOf(String(r.aid)) >= 0) return true;
      const names = roster ? roster[r.lg + '|' + r.team] : null; if (!Array.isArray(names)) return false; return names.some((n) => nk(n) === nk(r.name) || (core.lastKey(n) && core.lastKey(n) === core.lastKey(r.name) && core.sameFirst(n, r.name))); };
    for (const [id, r] of known) {
      if (seen.has(id) || !sp.feeds || !sp.feeds[r.lg] || !teams.has(r.lg + '|' + r.team)) continue;
      if (!covered.has(r.lg + '|' + r.team) || stillListed(r)) { if (r.gone) put(env.DB.prepare('UPDATE inj SET gone = NULL WHERE id = ?').bind(id)); continue; } // not covered this minute, or still listed under another description: the count towards "gone" starts again
      const read = reportAt(r.lg);
      if (!r.gone) { put(env.DB.prepare('UPDATE inj SET gone = ? WHERE id = ?').bind(read, id)); continue; } // gone: when the FIRST report without him was read
      if (read - r.gone < GONE_CONFIRM) continue; // the same report again, one read too soon after it, or an older one: not a second report
      const del1 = env.DB.prepare('DELETE FROM inj WHERE id = ?').bind(id);
      if (firstInj) { put(del1); continue; }
      const log2 = env.DB.prepare('INSERT INTO injlog (t, lg, team, name, was, now, event, mid, lo, hi, pushed) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(now, r.lg, r.team, r.name, r.tag, 'Off the report', null, null, null, null, 0);
      changes++;
      put(del1, log2); // absence is not confirmation of availability
    }
    if (firstInj && sp.feeds && (sp.feeds.nba || sp.feeds.nfl)) await kvSet(env, 'inj_started', now);
    note.injuries = (sp.inj || []).length; note.injuryChanges = changes;
  } else note.sportsError = sp && sp.error;
  // Each group is its own transaction, and every one is tried: a group that fails is counted and the rest still go
  // in. What a failed group would have recorded is worked out again from the same sources next minute (its "already
  // sent" mark was not written either), so the note is sent then, once.
  let lost = 0; let why = null;
  for (const b of pack(stmts)) { try { await env.DB.batch(b); } catch (e) { lost++; why = why || String(e && e.message); } }
  if (lost) { note.sharedError = why; note.sharedFailed = lost; }
  } catch (e) { note.sharedError = String(e && e.message); }
  // 3b) the decision engine: open paper trades for new setups, and manage the ones already open
  try {
    note.signals = await runBrain(env, now, scan, sp, al, first ? [] : newAdds, news, notes);
    if (note.signals.skippedFees) await env.DB.prepare(
      "INSERT INTO kv(k,v,t) VALUES('fee_skips',?,?) ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + excluded.v, t=excluded.t"
    ).bind(String(note.signals.skippedFees), now).run();
  } catch (e) { note.brainError = String(e && e.message); }
  // 4) each phone's own price alerts. A rule that is reached is marked and its alert queued in one transaction.
  //    It depends on nothing above: whatever failed up there, this runs, and if it fails itself that is on the note.
  try { note.rules = await checkRules(env, now); } catch (e) { note.rulesError = String(e && e.message); note.rules = { skipped: true }; }
  // 5) tell the phones. Evaluation is finished by now: nothing above waits on a push service. The push itself is empty,
  //    so the text is left where the phone can fetch it (the notes table, written above with each record), and a
  //    wake-up is queued for every phone that is owed one. The debt is the notes nobody has been woken for: if queueing
  //    fails it is still on record and the next run pays it.
  if (notes.length) note.told = notes.length;
  try { await wakeOwed(env, now); } catch (e) { note.fanoutError = String(e && e.message); }
  try { note.push = await deliver(env, now); } catch (e) { note.pushError = String(e && e.message); if (e && e.partial) note.push = e.partial; }
  if (!note.push && notes.length) note.push = { phones: 0, delivered: 0, retry: 0, statuses: [] }; // something to say and nobody signed up
  if (note.push) {
    // Keep the last 40 sends, so "did my phone get told, and did the push service accept it" can be answered afterwards.
    try { const log = JSON.parse((await kvGet(env, 'pushlog')) || '[]'); log.unshift({ t: now, told: notes.length, titles: notes.slice(0, 3).map((n) => String(n.title || '').slice(0, 90)), phones: note.push.phones, delivered: note.push.delivered, retry: note.push.retry, statuses: note.push.statuses }); await kvSet(env, 'pushlog', JSON.stringify(log.slice(0, 40))); } catch (e) { /* a log, never a reason to fail the run */ }
  }
  // Once a day: the working tables are trimmed to what they are for. History (price rows, the wallet log, injury
  // changes, paper trades) is the record and is NOT trimmed here; see RETENTION.
  try { const dayNo = Math.floor(now / 86400); if (Number(await kvGet(env, 'pruned')) !== dayNo) { await env.DB.batch([
    env.DB.prepare('DELETE FROM rules WHERE fired IS NOT NULL AND COALESCE(checked, created, 0) < ?').bind(now - RETENTION.firedRules * 86400),
    env.DB.prepare('DELETE FROM sent WHERE t < ?').bind(now - RETENTION.sent * 86400),
    // a phone's own records: the clock starts the first time they are seen here, and they go RETENTION.device days after their last write
    env.DB.prepare("UPDATE kv SET t = ? WHERE t IS NULL AND (k LIKE 'ack:%' OR k LIKE 'pn:%')").bind(now),
    env.DB.prepare("DELETE FROM kv WHERE (k LIKE 'ack:%' OR k LIKE 'pn:%') AND t < ?").bind(now - RETENTION.device * 86400),
    // anything still held for an address with no sign-up (a clean-up that did not finish): alerts and switch-off records
    env.DB.prepare('DELETE FROM rules WHERE NOT EXISTS (SELECT 1 FROM subs s WHERE s.endpoint = rules.endpoint)'),
    env.DB.prepare('DELETE FROM rules_off WHERE NOT EXISTS (SELECT 1 FROM subs s WHERE s.endpoint = rules_off.endpoint)')]); await kvSet(env, 'pruned', String(dayNo)); note.pruned = dayNo; } } catch (e) { note.pruneError = String(e && e.message); }
  try { await kvSet(env, 'last', JSON.stringify(publicNote(note))); } catch (e) { note.lastError = String(e && e.message); } // the run happened whether or not its summary could be kept
  return note;
}

// The run note as /status shows it to anyone. Whatever failed is still named (which step, and the app's own wording
// where the message is one this logger or the app wrote), but a message that came from the database, the runtime or
// another service is replaced by a plain one. The full text stays in the note the run returns and in the Worker's log.
const OWN_ERR = /^(Kalshi did not answer for \d+ market|the (games list|wallet scan|tennis list) (was|did)|[a-z]+(\?[a-z=]+)? \d{3}$|Kalshi \d{3}$)/;
// One message, the same way: this logger's own wording is shown, anything else (a provider's or the database's text)
// is replaced. Used for the run note and for the per-source errors on /status, which showed a provider's raw message.
const publicErr = (m) => (m === null || m === undefined || m === '' ? null : OWN_ERR.test(String(m)) ? String(m) : 'failed (details are in the logger\'s own log)');
function publicNote(note) {
  // Every message under a key that names an error, at ANY depth, goes through the same filter. Only the top level
  // was filtered, and a database message came out on /status under signals.inputError.
  const clean = (o, depth) => { if (!o || typeof o !== 'object' || depth > 4) return o; if (Array.isArray(o)) return o.map((x) => clean(x, depth + 1)); const out = {};
    for (const k of Object.keys(o)) { const v = o[k];
      if (/(^|[a-z])(Error|error|err)$/.test(k) && typeof v === 'string' && v) { if (OWN_ERR.test(v)) out[k] = v; else { try { console.log('error', k, v); } catch (e) { /* no console */ } out[k] = 'failed (details are in the logger\'s own log)'; } }
      else out[k] = clean(v, depth + 1); }
    return out; };
  return clean(note, 0);
}
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
const json = (o, status) => new Response(JSON.stringify(o), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });
// Who may change things. A phone's push address is its key: it is long, unguessable, issued by the browser's push
// service, and every change (alerts, acknowledgements, test, sign-off) is tied to it. On top of that, when ORIGINS is
// set (a comma-separated list of the addresses the app is opened from), a change sent by a web page on any other
// origin is refused. A request with no Origin header (the logger's own checks, curl) is not a browser page and passes.
// Off unless set: the list has to name every address the app is really used from, or sign-up stops working there.
export function originOk(req, env) {
  const list = String((env && env.ORIGINS) || '').split(',').map((x) => x.trim().replace(/\/+$/, '')).filter(Boolean); if (!list.length) return true;
  const o = req.headers.get('Origin'); return !o || list.indexOf(o.replace(/\/+$/, '')) >= 0;
}
// What a caller is told when something breaks inside: that it broke, not what the database or another service said.
const oops = (e, where) => { try { console.log('error', where, e && e.message); } catch (x) { /* no console */ } return 'Something went wrong on the alert server. Try again in a minute.'; };

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(tick(env).catch((e) => console.log('tick failed', e && e.message))); },
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const url = new URL(req.url);
    try {
      if (req.method === 'POST' && !originOk(req, env)) return json({ error: 'This page is not allowed to change alerts here.' }, 403);
      await ensure(env);
      if (url.pathname === '/vapid') return json({ key: (await vapid(env)).pub });
      if (url.pathname === '/status') {
        const day = Math.floor(Date.now() / 1000) - 86400;
        const [last, subs, snaps, snaps24, alerts, firstSnap, gs, il, tracked] = await Promise.all([
          kvGet(env, 'last'), env.DB.prepare('SELECT COUNT(*) n FROM subs').first(), env.DB.prepare('SELECT COUNT(*) n FROM snaps').first(),
          env.DB.prepare('SELECT COUNT(*) n FROM snaps WHERE t >= ?').bind(day).first(), env.DB.prepare('SELECT COUNT(*) n FROM alerts').first(), env.DB.prepare('SELECT MIN(t) t FROM snaps').first(),
          env.DB.prepare('SELECT COUNT(*) n FROM gsnaps').first(), env.DB.prepare('SELECT COUNT(*) n FROM injlog').first(), env.DB.prepare('SELECT COUNT(*) n FROM inj').first(),
        ]);
        // queue.unconfirmed: the push service took the wake-up, and the phone has not yet said it showed the alert
        const queued = await env.DB.prepare('SELECT COUNT(*) n, MIN(t) t, SUM(sent IS NOT NULL AND got IS NULL) u FROM jobs WHERE done IS NULL').first();
        // The last day of a phone's own alerts: how long from reached to shown on the phone, and how many never got there.
        const dayJobs = await env.DB.prepare('SELECT COUNT(*) n, SUM(got IS NOT NULL) shown, AVG(CASE WHEN got IS NOT NULL THEN got - t END) lag, MAX(CASE WHEN got IS NOT NULL THEN got - t END) worst, SUM(done = -2) undelivered, SUM(done = -3) unconfirmed, SUM(done = -1) cancelled, SUM(tries) retries, SUM(wakes > 1) rewoken FROM jobs WHERE note IS NOT NULL AND t >= ?').bind(day).first();
        let sources = {}; try { sources = JSON.parse((await kvGet(env, 'health')) || '{}') || {}; } catch (e) { sources = {}; }
        const nowS2 = Math.floor(Date.now() / 1000); for (const k of Object.keys(sources)) { const h = sources[k]; sources[k] = { lastOk: h.ok || null, age: h.ok ? nowS2 - h.ok : null, lastAsked: h.asked || null, error: publicErr(h.err), failures: h.fails || 0 }; }
        return json({ ok: true, now: Math.floor(Date.now() / 1000), model: REPORT.model, last: last ? JSON.parse(last) : null, queue: { waiting: queued ? queued.n : 0, unconfirmed: queued && queued.u ? queued.u : 0, oldest: queued && queued.t ? Math.floor(Date.now() / 1000) - queued.t : 0 },
          own24h: dayJobs ? { alerts: dayJobs.n || 0, shown: dayJobs.shown || 0, avgSecondsToShown: dayJobs.lag === null || dayJobs.lag === undefined ? null : Math.round(dayJobs.lag), worstSeconds: dayJobs.worst === null || dayJobs.worst === undefined ? null : dayJobs.worst, undelivered: dayJobs.undelivered || 0, neverConfirmed: dayJobs.unconfirmed || 0, cancelled: dayJobs.cancelled || 0, retries: dayJobs.retries || 0, wokenTwice: dayJobs.rewoken || 0 } : null,
          sources, skippedFees: Number(await kvGet(env, 'fee_skips')) || 0, limits: LIMITS, phones: subs.n, snapshots: snaps.n, snapshots24h: snaps24.n, alertsLogged: alerts.n, since: firstSnap ? firstSnap.t : null, gameSnapshots: gs.n, injuryChanges: il.n, injuriesTracked: tracked.n });
      }
      if (url.pathname === '/subscribe' && req.method === 'POST') {
        const b = await req.json().catch(() => null); const ep = b && b.endpoint;
        if (typeof ep !== 'string' || !pushHost(ep)) return json({ error: 'That is not a phone or browser push address.' }, 400);
        // The cap is part of the write: a new phone is added only if there is room at the moment it is added. Counting
        // first and inserting afterwards let two sign-ups that arrived together both pass at 499 and make 501.
        // gen is this sign-up's own mark (see MIGRATIONS). It is set when the row is made and left alone when a phone
        // that is already signed up asks again, so everything written for a sign-up can name the one it was written for.
        await env.DB.prepare('INSERT INTO subs (endpoint, created, gen) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM subs WHERE endpoint = ?) OR (SELECT COUNT(*) FROM subs) < ? ON CONFLICT(endpoint) DO UPDATE SET fails = 0').bind(ep, Math.floor(Date.now() / 1000), newGen(), ep, MAX_PHONES).run();
        if (!(await env.DB.prepare('SELECT 1 x FROM subs WHERE endpoint = ?').bind(ep).first())) return json({ error: 'Sign-ups are full.' }, 429);
        // Research alerts (the engine's paper-trade setups) are sent only to a phone that has asked for them. The
        // choice is stored only when the request states it, so signing up again does not undo it.
        if (typeof b.research === 'boolean') await env.DB.prepare('UPDATE subs SET research = ? WHERE endpoint = ?').bind(b.research ? 1 : 0, ep).run();
        const me = await env.DB.prepare('SELECT research, gen, igames, irev FROM subs WHERE endpoint = ?').bind(ep).first();
        return json({ ok: true, ...injuryPrefs(me), research: !!(me && me.research), gen: me && typeof me.gen === 'string' ? me.gen : null }); // gen: this sign-up's mark, for the phone to name when it signs off (see /unsubscribe)
      }
      if (url.pathname === '/prefs' && req.method === 'POST') { // a signed-up phone's own choices. It never signs a phone up: an address the logger does not know is refused.
        const b = await req.json().catch(() => null); const ep = b && b.endpoint;
        const me0 = typeof ep === 'string' ? await env.DB.prepare('SELECT gen, igames, irev FROM subs WHERE endpoint = ?').bind(ep).first() : null;
        if (!me0) return json({ error: 'This phone is not signed up for alerts.' }, 403);
        // A choice belongs to the sign-up that made it. If the phone signs off and on again while this is on its way,
        // the new sign-up starts with its own choices (research alerts off) and this write finds nothing to change.
        const gen = me0.gen === undefined ? null : me0.gen;
        if (typeof b.injuries === 'boolean' || Array.isArray(b.games)) {
          // An automatic watch-list sync may never opt a phone in or undo an opt-out.
          if (b.gen !== gen || b.injuryRev !== (me0.irev || 0) || (b.injuries === undefined && !me0.igames))
            return json({ error: 'Phone settings changed. Refresh and try again.' }, 409);
          const games = b.injuries === false ? [] : b.games;
          if (!Array.isArray(games) || games.length > 256 || games.some(x => typeof x !== 'string' || !/^KX(NFL|NBA)GAME-[A-Z0-9-]{1,64}$/.test(x)))
            return json({ error: 'Invalid saved games.' }, 400);
          const prior = JSON.parse(me0.igames || '{}');
          const now = Math.floor(Date.now()/1000);
          const next = b.injuries === false ? null : JSON.stringify(Object.fromEntries(games.map(k => [k, prior[k] || now])));
          const updated = await env.DB.prepare('UPDATE subs SET igames = ?, irev = COALESCE(irev,0) + 1 WHERE endpoint = ? AND gen IS ? AND COALESCE(irev,0) = ? RETURNING irev')
            .bind(next, ep, gen, b.injuryRev).first();
          if (!updated) return json({ error: 'Phone settings changed. Refresh and try again.' }, 409);
        }
        if (typeof b.research === 'boolean') await env.DB.prepare('UPDATE subs SET research = ? WHERE endpoint = ? AND gen IS ?').bind(b.research ? 1 : 0, ep, gen).run();
        const me = await env.DB.prepare('SELECT research, igames, irev FROM subs WHERE endpoint = ? AND gen IS ?').bind(ep, gen).first();
        if (!me) return json({ error: 'This phone is not signed up for alerts.' }, 403);
        return json({ ok: true, ...injuryPrefs(me), research: !!me.research });
      }
      if (url.pathname === '/unsubscribe' && req.method === 'POST') { // signing off takes the phone's alerts and anything queued for it with it
        const b = await req.json().catch(() => null); const ep = b && typeof b.endpoint === 'string' ? b.endpoint : '';
        if (!ep || ep.length > 1000) return json({ ok: true });
        // Which sign-up is being signed off is fixed HERE, when the request is let in: the one the address has now.
        // Everything the batch removes is tied to that one (see forget). A phone can send the same sign-off twice (two
        // tabs replaying one that was owed) and then sign up again on the same address: the slower of the two used to
        // arrive after that and remove the new sign-up and its alerts. An address with no sign-up has nothing to remove.
        const me = await env.DB.prepare('SELECT gen FROM subs WHERE endpoint = ?').bind(ep).first();
        // ...and when the phone says WHICH sign-up it is signing off (gen, as it was told at sign-up), only that one
        // is. "The one the address has now" is right for a request that arrives promptly. One held up on the way (a
        // slow network, then a second tap that got through, then signing up again on the same address) arrived after
        // the new sign-up and took it and its alerts. A request that names no sign-up is treated as before.
        if (me && typeof b.gen === 'string' && b.gen && me.gen !== b.gen) return json({ ok: true, stale: true });
        if (me) await env.DB.batch(await forget(env, ep, { gen: me.gen === undefined ? null : me.gen })); // its sign-up, alerts, queued and past alerts, and the records kept under its address
        return json({ ok: true });
      }
      if (url.pathname === '/test' && req.method === 'POST') {
        // A test goes to one phone: the one that sent its own push address, and only if that address is signed up.
        const b = await req.json().catch(() => null); const ep = b && b.endpoint; const now = Math.floor(Date.now() / 1000);
        const row = typeof ep === 'string' ? await env.DB.prepare('SELECT tested FROM subs WHERE endpoint = ?').bind(ep).first() : null;
        if (!row) return json({ error: 'This phone is not signed up for alerts. Turn alerts on first.' }, 403);
        if (row.tested && now - row.tested < 20) return json({ error: 'Wait a few seconds between tests.' }, 429);
        await env.DB.prepare('UPDATE subs SET tested = ? WHERE endpoint = ?').bind(now, ep).run();
        const st = await tellOne(env, ep, { id: 'test-' + now, t: now, kind: 'test', url: '/#alerts', title: 'Court Edge test', body: 'Phone alerts are working. Your price alerts and wallet updates will arrive like this.' });
        return json({ phones: 1, delivered: st >= 200 && st < 300 ? 1 : 0, status: st });
      }
      if (url.pathname === '/latest') {
        // What a phone has not yet shown: its own alerts first, then the shared notes of the last 15 minutes. Asking
        // finishes nothing (it only notes that the alert has been offered once). A note stops being listed only when the phone says it has displayed it (/ack), so a wake-up
        // that shows three of five leaves the other two for the next one, and nothing is shown twice.
        // The shared list is chosen FOR this phone before it is cut to twelve: only the kinds it may be shown (research
        // alerts only if it asked), and nothing it has already shown. The twelve newest of everything used to be taken
        // first and filtered afterwards, so twelve research alerts in one minute left a phone that had not asked for
        // them with an empty answer to its wake-up, and the wallet alert behind them was never shown.
        const now = Math.floor(Date.now() / 1000); const SHOW = 12;
        // (Within one second, wallet and injury notes come before research alerts: a phone shows a few per wake-up,
        // and a burst of paper-test notes should not be what uses them up.)
        const sharedFor = async (withResearch, acked, games = null) => { const out = [];
          for (const r of ((await env.DB.prepare(sharedSql).bind(now - 900, withResearch ? 1 : 0, now, games, SHOW + (acked ? Math.min(acked.size, ACK_KEEP) : 0)).all()).results) || []) {
            let n = null; try { n = JSON.parse(r.body); } catch (e) { n = null; }
            if (!n || n.kind === 'test' || (!withResearch && n.kind === 'signal') || (acked && acked.has(n.id))) continue; out.push(n); if (out.length >= SHOW) break; }
          return out; };
        const own = []; let waiting = 0; let research = false; let shared = null; let followUp = null;
        if (req.method === 'POST') { // a phone that sends its own push address also gets its own notes
          const b = await req.json().catch(() => null); const ep = b && b.endpoint;
          if (typeof ep === 'string' && ep.length <= 1000) {
            const me = await env.DB.prepare('SELECT research, igames, irev FROM subs WHERE endpoint = ?').bind(ep).first(); research = !!(me && me.research);
            const key = await sha(ep); const acked = new Set(JSON.parse((await kvGet(env, 'ack:' + key)) || '[]'));
            shared = await sharedFor(research || researchAll(env), acked, me && me.igames || null);
            for (const n of JSON.parse((await kvGet(env, 'pn:' + key)) || '[]')) if (now - n.t < 900 && !acked.has(n.id)) own.push(Object.assign({ mine: true }, n));
            // a cancelled alert (its rule was removed, paused or edited) is never listed
            const rows = ((await env.DB.prepare('SELECT id, note, offered FROM jobs WHERE endpoint = ? AND note IS NOT NULL AND got IS NULL AND (done IS NULL OR done >= 0) AND t >= ? ORDER BY t DESC, id DESC LIMIT 12').bind(ep, now - 3600).all()).results) || [];
            // again: this alert was already handed to the phone at least a minute ago and never confirmed. The phone
            // may have shown it and lost the acknowledgement, so it is shown quietly this time rather than buzzed twice.
            for (const r of rows) { try { own.push(Object.assign({ mine: true }, JSON.parse(r.note), { id: r.id, again: !!r.offered && now - r.offered >= 60 })); } catch (e) { /* skip a malformed note */ } }
            const firstTime = rows.filter((r) => !r.offered).map((r) => r.id);
            if (firstTime.length) await env.DB.prepare('UPDATE jobs SET offered = ? WHERE endpoint = ? AND offered IS NULL AND id IN (' + firstTime.map(() => '?').join(',') + ')').bind(now, ep, ...firstTime).run();
            waiting = own.length; if (b.v === 2 && me) followUp = { ep, key };
            // A phone still running the service worker from before acknowledgements never says what it showed, and it
            // shows three at most (the first three of the newest minute). So it is handed exactly those three, they are
            // counted as shown, and if more of its own are waiting it is woken again for them.
            if (b.v !== 2) {
              own.sort((x, y) => y.t - x.t); const all = own.concat(shared); const show = all.length ? all.filter((n) => all[0].t - n.t < 90).slice(0, 3) : [];
              const mine = show.filter((n) => n.mine).map((n) => n.id); const jobIds = mine.filter((id) => rows.some((r) => r.id === id));
              if (mine.length) await env.DB.prepare('INSERT INTO kv (k, v, t) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM subs WHERE endpoint = ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, t = excluded.t').bind('ack:' + key, JSON.stringify(mine.concat([...acked].filter((x) => mine.indexOf(x) < 0)).slice(0, 80)), now, ep).run();
              if (jobIds.length) await env.DB.prepare('UPDATE jobs SET got = ?, done = COALESCE(done, ?) WHERE endpoint = ? AND got IS NULL AND id IN (' + jobIds.map(() => '?').join(',') + ')').bind(now, now, ep, ...jobIds).run();
              if (rows.length > jobIds.length && (await env.DB.prepare('SELECT 1 x FROM subs WHERE endpoint = ?').bind(ep).first())) await env.DB.prepare('INSERT OR IGNORE INTO jobs (id, endpoint, note, t, tries, next) VALUES (?,?,NULL,?,0,?)').bind('o:' + now + ':' + key, ep, now, now).run();
              return json({ now, notes: show, waiting: rows.length - jobIds.length });
            }
          }
        }
        // Shared notes handed to a signed-up phone that says what it shows (v 2): one more wake-up is booked for two
        // minutes on, and taken back when the phone acknowledges anything (see /ack). The phone is woken again for the
        // rest of a burst only when it acknowledges, so with every try of one acknowledgement lost, the fourth of four
        // wallet notes was never shown and the three that were stayed "unshown" here. At most one of these is sent
        // per phone per quarter of an hour (its id is the quarter), so it cannot repeat itself.
        if (followUp && shared && shared.length) await env.DB.prepare('INSERT OR IGNORE INTO jobs (id, endpoint, note, t, tries, next) SELECT ?, ?, NULL, ?, 0, ? WHERE EXISTS (SELECT 1 FROM subs WHERE endpoint = ?)').bind('f:' + Math.floor(now / 900) + ':' + followUp.key, followUp.ep, now, now + 120, followUp.ep).run();
        if (shared === null) shared = await sharedFor(researchAll(env), null); // nobody in particular: what any phone may be shown
        own.sort((x, y) => y.t - x.t);
        return json({ now, notes: own.concat(shared), waiting });
      }
      if (url.pathname === '/ack' && req.method === 'POST') { // the phone has put these on its screen
        const b = await req.json().catch(() => null); const ep = b && b.endpoint; const now = Math.floor(Date.now() / 1000);
        const ids = b && Array.isArray(b.ids) ? [...new Set(b.ids.filter((x) => typeof x === 'string' && x.length > 0 && x.length <= 300))].slice(0, 20) : [];
        if (typeof ep !== 'string' || ep.length > 1000 || !ids.length) return json({ error: 'nothing to acknowledge' }, 400);
        if (!(await env.DB.prepare('SELECT 1 x FROM subs WHERE endpoint = ?').bind(ep).first())) return json({ ok: true, left: 0 }); // not signed up (or signed off since): nothing is kept for it
        const key = await sha(ep); const old = JSON.parse((await kvGet(env, 'ack:' + key)) || '[]');
        // (kept only while the phone is signed up: the write itself checks, so an acknowledgement that was let in
        // just before the phone signed off does not leave a record under its address afterwards)
        await env.DB.prepare('INSERT INTO kv (k, v, t) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM subs WHERE endpoint = ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, t = excluded.t').bind('ack:' + key, JSON.stringify(ids.concat(old.filter((x) => ids.indexOf(x) < 0)).slice(0, ACK_KEEP)), now, ep).run();
        await env.DB.prepare('UPDATE jobs SET got = ?, done = COALESCE(done, ?) WHERE endpoint = ? AND got IS NULL AND id IN (' + ids.map(() => '?').join(',') + ')').bind(now, now, ep, ...ids).run(); // displayed: the alert is finished, and is not woken for again
        await env.DB.prepare("DELETE FROM jobs WHERE endpoint = ? AND note IS NULL AND done IS NULL AND id LIKE 'f:%'").bind(ep).run(); // the wake-up booked in case this acknowledgement never came (see /latest)
        // Its own alerts still waiting (more fired than one wake-up shows): wake it again on the next run.
        const left = ((await env.DB.prepare('SELECT COUNT(*) n FROM jobs WHERE endpoint = ? AND note IS NOT NULL AND got IS NULL AND (done IS NULL OR done >= 0) AND t >= ?').bind(ep, now - 3600).first()) || {}).n || 0;
        // ...and the same for SHARED notes. A phone shows three of those per wake-up. When four wallet notes landed in
        // one minute and nothing else happened afterwards, the fourth was never shown: nothing woke the phone again.
        // So if shared notes of the last 15 minutes that this phone may be shown are still unshown after this
        // acknowledgement, it is woken once more, on the next run, for the next three. It ends by itself: a wake-up
        // that shows nothing acknowledges nothing, and only an acknowledgement asks for another.
        const me = await env.DB.prepare('SELECT research, igames, irev FROM subs WHERE endpoint = ?').bind(ep).first(); let more = 0;
        if (me) { const shownNow = new Set(ids.concat(old)); const withResearch = !!me.research || researchAll(env);
          // (Every note of the window is looked at, not the first 40: with 43 in one burst the three left over were
          // behind 40 already shown, were not counted, and the phone was not woken for them.)
          for (const r of ((await env.DB.prepare(sharedSql).bind(now - 900, withResearch ? 1 : 0, now, me.igames || null, NOTE_SCAN).all()).results) || []) {
            let n = null; try { n = JSON.parse(r.body); } catch (e) { n = null; }
            if (n && n.id && n.kind !== 'test' && (withResearch || n.kind !== 'signal') && !shownNow.has(n.id)) more++; } }
        if ((left || more) && me) await env.DB.prepare('INSERT OR IGNORE INTO jobs (id, endpoint, note, t, tries, next) VALUES (?,?,NULL,?,0,?)').bind('o:' + now + ':' + key, ep, now, now).run();
        return json({ ok: true, left, more });
      }
      if (url.pathname.startsWith('/rules') && req.method === 'POST') { // a phone's own price alerts; its push address is its key
        const b = await req.json().catch(() => null); const ep = b && b.endpoint; const now = Math.floor(Date.now() / 1000);
        const me0 = typeof ep === 'string' ? await env.DB.prepare('SELECT ver, gen FROM subs WHERE endpoint = ?').bind(ep).first() : null;
        if (!me0) return json({ error: 'This phone is not signed up for alerts.' }, 403);
        const owner = await sha(ep); const cid = typeof b.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(b.id) ? b.id : null;
        if (url.pathname === '/rules/list') {
          // Every alert that is armed, and then the sixty most recent that have fired. One list cut at sixty hid an
          // armed alert behind sixty newer fired ones, and the phone took "not listed" for "not armed".
          const cols = 'SELECT id, ticker, title, op, price, url, created, fired, rev FROM rules WHERE endpoint = ? AND fired IS '; const short = (x) => String(x.id).slice(owner.length + 1);
          const [armed, done] = await Promise.all([env.DB.prepare(cols + 'NULL ORDER BY created DESC LIMIT 200').bind(ep).all(), env.DB.prepare(cols + 'NOT NULL ORDER BY created DESC LIMIT 60').bind(ep).all()]);
          const r = { results: (armed.results || []).concat(done.results || []) };
          const off = await env.DB.prepare('SELECT id, rev FROM rules_off WHERE endpoint = ? ORDER BY t DESC LIMIT 120').bind(ep).all();
          // rules: what is armed or has fired. gone: alerts this phone switched off (paused or deleted), with the revision that did it.
          const me = await env.DB.prepare('SELECT research, igames, irev FROM subs WHERE endpoint = ?').bind(ep).first();
          return json({ rules: (r.results || []).map((x) => Object.assign({}, x, { id: short(x) })), gone: (off.results || []).map((x) => ({ id: short(x), rev: x.rev })), ...injuryPrefs(me), research: !!(me && me.research), gen: typeof me0.gen === 'string' ? me0.gen : null });
        }
        if (!cid) return json({ error: 'bad alert id' }, 400);
        // Revisions. Each change the phone makes to an alert carries the phone's own clock for that change (rev). A change
        // older than the one already recorded is not applied, whatever order the requests arrive in: a tab that has
        // been open since before a pause cannot switch the alert back on, and a slow save cannot undo a later pause.
        // Switching an alert off (pause or delete) removes the rule and leaves a record in rules_off, so "off since
        // revision N" is something later writes can be compared with. A request without a rev (an older build of the
        // page) is stamped with the time it arrived.
        const id = owner + ':' + cid; const stamped = !(Number.isFinite(Number(b.rev)) && Number(b.rev) > 0); let rev = stamped ? Date.now() : Math.floor(Number(b.rev));
        // The cut-off for requests without a revision. They come from a copy of the page from before revisions, and
        // are accepted only until this phone has sent one WITH a revision. From then on the phone is running the
        // current page, a request without one can only be an old tab, and it is refused (409, which every build of
        // the page shows as "not saved"). Stamped with its arrival time instead, an old tab's save looked like the
        // newest change and switched a paused alert back on.
        if (stamped && me0.ver) return json({ error: 'This copy of the page is out of date. Reload it to change alerts.', legacy: true }, 409);
        if (!stamped && !me0.ver) await env.DB.prepare('UPDATE subs SET ver = 1 WHERE endpoint = ?').bind(ep).run();
        const [live0, off0] = await Promise.all([env.DB.prepare('SELECT rev, ticker, op, price FROM rules WHERE id = ?').bind(id).first(), env.DB.prepare('SELECT rev FROM rules_off WHERE id = ?').bind(id).first()]);
        const known = Math.max(live0 && live0.rev ? live0.rev : 0, off0 && off0.rev ? off0.rev : 0);
        if (stamped) rev = Math.max(rev, known + 1); // no revision of its own: it is the newest change by definition, even when two arrive in the same millisecond
        const older = known > 0 && rev < known; const isOff = !live0 && !!off0;
        // An alert already queued for this rule (waiting on a retry, or sent and not yet shown) belongs to the rule as it was.
        // Removing, pausing or editing the rule cancels it, so the phone is never shown an alert for a rule it no longer has.
        const pre = 'r:' + owner + ':' + cid + ':';
        // The read above is only for the answer. What decides is in the statements themselves: each write names the
        // revision it carries and applies only if nothing newer is recorded, inside one transaction with the
        // switch-off record and the cancelling of queued alerts. So two requests that overlap (an older save held up
        // in transit while a newer pause completes) end the same way whichever reaches the database last.
        const state = async () => { const [l, o, me] = await Promise.all([env.DB.prepare('SELECT rev, fired, ticker, op, price FROM rules WHERE id = ?').bind(id).first(), env.DB.prepare('SELECT rev FROM rules_off WHERE id = ?').bind(id).first(), env.DB.prepare('SELECT 1 x FROM subs WHERE endpoint = ? AND gen IS ?').bind(ep, gen).first()]); return { live: l || null, off: o || null, mine: !!me }; };
        // Every write below also names the sign-up it was let in for (gen). A save that was let in, then held up while
        // the phone signed off, used to complete afterwards: it left a rule under an address with no sign-up, and when
        // the same address signed up again that rule fired at it. Now it writes nothing, and is told so.
        const gen = me0.gen === undefined ? null : me0.gen; const signedOff = () => json({ error: 'This phone is not signed up for alerts.' }, 403);
        if (url.pathname === '/rules/delete' || (url.pathname === '/rules' && b.off === true)) { // two routes to the same change, so a phone whose first try failed has a second
          if (older) return json({ ok: true, stale: true, rev: known, off: isOff });
          await env.DB.batch([
            env.DB.prepare('DELETE FROM rules WHERE id = ? AND COALESCE(rev, 0) <= ? AND ' + SAME_SUB).bind(id, rev, ep, gen),
            env.DB.prepare('INSERT INTO rules_off (id, endpoint, rev, t) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM rules WHERE id = ?) AND ' + SAME_SUB + ' ON CONFLICT(id) DO UPDATE SET rev = excluded.rev, t = excluded.t, endpoint = excluded.endpoint WHERE excluded.rev > rules_off.rev').bind(id, ep, rev, now, id, ep, gen),
            env.DB.prepare('UPDATE jobs SET done = -1 WHERE endpoint = ? AND done IS NULL AND got IS NULL AND substr(id, 1, ?) = ? AND NOT EXISTS (SELECT 1 FROM rules WHERE id = ?)').bind(ep, pre.length, pre, id),
          ]);
          const after = await state(); if (!after.mine) return signedOff();
          if (after.live) return json({ ok: true, stale: true, rev: after.live.rev, off: false }); // a newer save got there first
          return json({ ok: true, rev: after.off ? after.off.rev : rev });
        }
        if (url.pathname !== '/rules') return json({ error: 'not found' }, 404);
        const price = Number(b.price);
        if (typeof b.ticker !== 'string' || !/^KX[A-Z0-9]{2,30}(-[A-Z0-9]{1,30}){2}$/.test(b.ticker) || ['bid>=', 'bid<=', 'ask<='].indexOf(b.op) < 0 || !(price >= 0.01 && price <= 0.99)) return json({ error: 'That alert is not valid.' }, 400);
        if (older) return json({ ok: true, stale: true, rev: known, off: isOff });
        // The same revision again is the same change again (the phone did not hear the first answer and is repeating
        // itself). Nothing is written: re-arming here would wipe out an alert that fired in between.
        // (Two different changes carrying the same revision cannot both be right: the one recorded first stands.)
        if (live0 && live0.rev === rev) return json(live0.ticker === b.ticker && live0.op === b.op && Math.abs(live0.price - price) < 1e-9 ? { ok: true, same: true, rev } : { ok: true, stale: true, conflict: true, rev, off: false, has: { ticker: live0.ticker, op: live0.op, price: live0.price } });
        const mine = await env.DB.prepare('SELECT COUNT(*) n FROM rules WHERE endpoint = ? AND fired IS NULL AND id != ?').bind(ep, id).first(); // changing an alert you already have is not one more alert
        if (mine.n >= MAX_RULES) return json({ error: 'You have ' + MAX_RULES + ' open alerts. Remove one first.' }, 429);
        const link = typeof b.url === 'string' && /^\/#m=[A-Za-z0-9%_-]{1,90}$/.test(b.url) ? b.url : '/#alerts';
        await env.DB.batch([
          env.DB.prepare('UPDATE jobs SET done = -1 WHERE endpoint = ? AND done IS NULL AND got IS NULL AND substr(id, 1, ?) = ? AND NOT EXISTS (SELECT 1 FROM rules WHERE id = ? AND COALESCE(rev, 0) >= ?) AND NOT EXISTS (SELECT 1 FROM rules_off WHERE id = ? AND rev >= ?)').bind(ep, pre.length, pre, id, rev, id, rev),
          // (the cap on open alerts is part of this statement too: checked above only to answer quickly, it is decided
          // here, at the moment of the write, so two saves that arrive together cannot both be the thirtieth)
          env.DB.prepare('INSERT INTO rules (id, endpoint, ticker, title, op, price, url, created, fired, rev) SELECT ?,?,?,?,?,?,?,?,NULL,? WHERE NOT EXISTS (SELECT 1 FROM rules_off WHERE id = ? AND rev >= ?) AND (SELECT COUNT(*) FROM rules WHERE endpoint = ? AND fired IS NULL AND id != ?) < ? AND ' + SAME_SUB + ' ON CONFLICT(id) DO UPDATE SET ticker = excluded.ticker, url = excluded.url, price = excluded.price, op = excluded.op, title = excluded.title, fired = NULL, queued = NULL, hitq = NULL, created = excluded.created, checked = NULL, tried = NULL, rev = excluded.rev WHERE excluded.rev > COALESCE(rules.rev, 0)') // an edited alert keeps its id; its market can change with it
            .bind(id, ep, b.ticker, String(b.title || 'Price alert').slice(0, 120), b.op, price, link, now, rev, id, rev, ep, id, MAX_RULES, ep, gen),
          env.DB.prepare('DELETE FROM rules_off WHERE id = ? AND rev < ? AND EXISTS (SELECT 1 FROM rules WHERE id = ? AND rev = ?)').bind(id, rev, id, rev),
        ]);
        const after = await state(); if (!after.mine) return signedOff(); // signed off while this was on its way: nothing was written
        if (!after.live && !(after.off && after.off.rev >= rev)) return json({ error: 'You have ' + MAX_RULES + ' open alerts. Remove one first.' }, 429); // nothing newer stood in its way: it was the cap, reached by a save that arrived alongside this one
        if (!after.live || after.live.rev !== rev) return json({ ok: true, stale: true, rev: Math.max(after.live && after.live.rev ? after.live.rev : 0, after.off && after.off.rev ? after.off.rev : 0), off: !after.live });
        // The revision that stands is this one. Whether the ALERT that stands is this one is a second question: two
        // saves can carry the same revision and different prices (two tabs, the same millisecond), the write takes
        // only the first, and the second used to be told "saved" at a price the logger was not watching. Same
        // revision, different alert: a conflict, and the phone is told what is really there.
        if (after.live.ticker !== b.ticker || after.live.op !== b.op || Math.abs(after.live.price - price) > 1e-9) return json({ ok: true, stale: true, conflict: true, rev, off: false, has: { ticker: after.live.ticker, op: after.live.op, price: after.live.price } });
        return json({ ok: true, rev });
      }
      if (url.pathname === '/probe') { // can the logger reach Kalshi's quotes? Used to check price alerts end to end.
        try { const r = await fetch(KALSHI + '/markets?limit=1&status=open&series_ticker=KXNBAGAME', { headers: { Accept: 'application/json' } }); const d = r.ok ? await r.json() : null; const m = d && d.markets && d.markets[0]; return json({ kalshi: r.status, sample: m ? { ticker: m.ticker, bid: m.yes_bid_dollars, ask: m.yes_ask_dollars, status: m.status } : null }); }
        catch (e) { return json({ kalshi: 0, error: 'Kalshi could not be reached from the logger.' }); }
      }
      if (url.pathname === '/signals' || url.pathname === '/brief') { // the engine's scoreboard and its latest paper trades
        // Whale adds recorded before each one was pinned to its own market (no saved market id) could be valued on the wrong side, so they are left out of every record.
        const rows = (((await env.DB.prepare('SELECT * FROM signals ORDER BY t DESC LIMIT 2000').all()).results) || []).filter((r) => !(r.setup === 'whale_add' && !r.ctx));
        const last = await kvGet(env, 'last'); const ln = last ? JSON.parse(last) : null;
        if (url.searchParams.get('brief') || url.pathname === '/brief') {
          const nowS = Math.floor(Date.now() / 1000); const openBy = {}; for (const r of rows) if (r.status === 'open') { const o = openBy[r.setup] = openBy[r.setup] || { n: 0, oldestMin: 0, sample: null }; o.n++; const age = Math.round((nowS - r.t) / 60); if (age >= o.oldestMin) { o.oldestMin = age; o.sample = (r.name || '') + ' | ' + (r.title || '').slice(0, 40) + ' | last ' + r.last; } }
          // The money tests split by when they fired (before the start, or which period), with the average price paid, so a win rate can be read against its price.
          return json({ now: nowS, ran: ln ? ln.t : null, error: ln ? ln.brainError || null : null, summary: summarize(rows), phases: phases(rows), open: openBy, ufc: favStats(rows, nowS), whales: whaleGrades(rows), whaleSplit: whaleSplit(rows), report: REPORT, window: { from: rows.length ? rows[rows.length - 1].t : null, to: rows.length ? rows[0].t : null, rows: rows.length } });
        }
        // res, how: each trade's result and ending from the one classification the totals use (core.outcome), so the
        // page words a trade the way the scoreboard counted it and never works it out again from exit === 1.
        const withRes = (r) => { const o = core.outcome(r); return Object.assign({}, r, { res: o.result, how: o.kind }); }; const nowS3 = Math.floor(Date.now() / 1000);
        return json({ now: nowS3, ran: ln ? ln.t : null, error: ln ? ln.brainError || null : null, summary: summarize(rows), report: REPORT, whales: whaleGrades(rows).slice(0, 20), ufc: favStats(rows, nowS3), signals: rows.filter((r) => !QUIET[r.setup]).slice(0, 40).map(withRes), tracked: rows.filter((r) => QUIET[r.setup]).slice(0, 40).map(withRes) });
      }
      if (url.pathname === '/injuries') { const r = await env.DB.prepare('SELECT * FROM injlog ORDER BY t DESC LIMIT 200').all(); return json({ changes: r.results || [] }); }
      if (url.pathname === '/games') { // price and score history for one NBA or NFL game
        const ev = url.searchParams.get('event'); if (!ev) return json({ error: 'event required' }, 400);
        const r = await env.DB.prepare('SELECT * FROM gsnaps WHERE event = ? ORDER BY t LIMIT 3000').bind(ev).all();
        // pregame: the pre-game price this game's estimates started from, with the market and time it is for. Together
        // with the rows it is every input the score model had each minute (see scripts/evaluate.js, fromGames).
        // Each row also carries what the model was given THAT minute (pre, pre_k: see MIGRATIONS). An evaluation uses
        // those, never today's pregame row, for any minute that has them.
        return json({ snaps: r.results || [], pregame: (await env.DB.prepare('SELECT event, ticker, p, t, start, src, fixed FROM pregame WHERE event = ?').bind(ev).first()) || null });
      }
      if (url.pathname === '/pushlog') { // what was sent and whether the push service took it. No phone addresses, only the service's host name.
        const nowS = Math.floor(Date.now() / 1000); const subs = ((await env.DB.prepare('SELECT endpoint, created, fails, tested FROM subs').all()).results || []).map((s) => { let host = '?'; try { host = new URL(s.endpoint).host; } catch (e) { /* keep ? */ } return { host, created: s.created, fails: s.fails, tested: s.tested }; });
        const sent = (await env.DB.prepare('SELECT id, last, t, amt FROM sent ORDER BY t DESC LIMIT 12').all()).results || [];
        const recent = (((await env.DB.prepare('SELECT body FROM notes ORDER BY t DESC, id LIMIT 12').all()).results) || []).map((r) => { try { return JSON.parse(r.body); } catch (e) { return null; } }).filter(Boolean);
        return json({ now: nowS, subs, notes: recent.map((n) => ({ t: n.t, minAgo: Math.round((nowS - n.t) / 60), kind: n.kind, title: n.title })), log: JSON.parse((await kvGet(env, 'pushlog')) || '[]'), sent: sent.map((r) => ({ id: String(r.id).replace(/0x([0-9a-f]{4})[0-9a-f]+/g, '0x$1…'), minAgo: Math.round((nowS - r.t) / 60), amt: r.amt })) });
      }
      if (url.pathname === '/alerts') { const r = await env.DB.prepare('SELECT * FROM alerts ORDER BY t DESC LIMIT 100').all(); return json({ alerts: r.results || [] }); }
      if (url.pathname === '/snaps') { // price history for one match
        const ev = url.searchParams.get('event'); if (!ev) return json({ error: 'event required' }, 400);
        const r = await env.DB.prepare('SELECT * FROM snaps WHERE event = ? ORDER BY t LIMIT 2000').bind(ev).all(); return json({ snaps: r.results || [] });
      }
      return json({ ok: true, what: 'Court Edge logger. See /status.' });
    } catch (e) { return json({ error: oops(e, url.pathname) }, 500); }
  },
};
