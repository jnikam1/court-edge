#!/usr/bin/env node
// Offline evaluation of a probability model against the market, on data it has not seen.
//
//   node scripts/evaluate.js <records.json|records.jsonl> [--split 0.7] [--seed 1]
//   node scripts/evaluate.js --games <games.json> [...]   the logger's own minute-by-minute rows for finished games
//                                             (what /games?event=... returns, one object or a list of them): every
//                                             minute the score model could be asked, with what it knew at that minute.
//   node scripts/evaluate.js --example        a made-up dataset, to show the output. It says nothing about any market.
//   node scripts/evaluate.js                  no dataset: says so and stops. There are no empirical results to print.
//
// This repository holds fitted numbers and paper-trade summaries, not the dated observations needed to show that any
// of it predicts better than the market. This script is the measuring stick for when those observations exist. Same
// file, same options, same output, every time: no network, no clock, no random source but the seed.
//
// One record per decision the model was ASKED to make, taken or not (a sample of only the bets that were placed flatters
// any rule). Fields:
//   t         when the decision was made, seconds. Used for the split, so it must be the decision time, not when
//             the row was written.
//   event     the game, match or card. Every record of one event goes in the same half of the split, and uncertainty
//             is measured across events, because ten looks at one game are not ten independent results.
//   model     the model's probability for the side in question, at t, from inputs available at t.
//   market    the market's probability for the same side at t (the mid of a two-sided quote).
//   outcome   1 if that side won, 0 if it lost. Records with anything else (open, void, a draw paid at 50c) are
//             counted as "no outcome" and left out of every score.
//   ask, bid  optional. With an ask, the return of buying one contract at the ask (after Kalshi's taker fee) and
//             holding to the result is reported as a third, separate measure.
//   eligible  optional, false when the rule abstained. Abstentions are counted as coverage and not scored as bets.
// Rows exported from the logger's /signals (model, entry, status 'settled', exit 0 or 1) are read as well:
// entry is taken as both the market figure and the ask. Those rows are only the plans that were OPENED, so they can
// describe how the plans did and cannot say whether the rule beats the market: for that, every decision the rule faced
// is needed, taken or not (--games builds that for the score model from the logger's own history).
//
// --games reads the logger's /games?event=... output and builds one record per minute in play. Each record uses the
// pre-game figure the model HAD that minute, which the logger writes on the minute's own row (pre, pre_k). A minute in
// which it had none gives no record; a board the logger read twice is one observation; the game's result is the LAST
// closing score, and a tie there is no result. Games whose pre-game figure the logger corrected after first storing it
// are scored apart (correctedGames) and are in none of the main figures. Rows from before the input was written down
// are used only for games that were never corrected, and are counted (notPointInTime).
// A plan the logger opened with no probability (the money-flow tests, the favourites record) is in no probability score.
// It is counted with the plans, by how it ended (plans.withoutProbability).
//
// What is never done here:
//   - a time that is missing or unreadable is not a time. The record is counted as unreadable, not filed under 1970.
//   - a record the logger flagged as opened from a wrong input is left out of every score (counted in `excluded`).
//   - an event with records on both sides of the cut-off goes in neither half (counted in `straddling`): its early
//     records would sit in "the past" beside later ones from the same game that are in "the future".
//   - a paper plan's own ending (target reached, timed out, cancelled) is reported apart from the probability scores,
//     under `plans`, with the logger's own fill assumptions named. How good a probability was and what a plan's
//     timing returned are different questions.
//
// What is reported, each on its own: how good the probabilities are (Brier score, log loss, calibration), how that
// compares with simply believing the market at the same moment, and what buying at the ask would have returned. A good
// probability is not a profitable trade, and a target being reached is neither.
'use strict';
const fs = require('fs');
const core = require('../assets/core.js');

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 && process.argv[i + 1] !== undefined ? Number(process.argv[i + 1]) : def; };
const flag = (name) => process.argv.indexOf('--' + name) > 0;
const r4 = (x) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10000) / 10000);
// A small seeded generator (mulberry32), so a resample is the same resample on every run.
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const timeOf = (x) => { if (typeof x === 'number') return Number.isFinite(x) && x > 0 ? x : null; if (typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x)) && Number(x) > 0) return Number(x); return null; };
function normalise(rows) {
  const out = []; let skipped = 0;
  for (const r of rows) {
    if (!r || typeof r !== 'object') { skipped++; continue; }
    const fromLog = r.status !== undefined && r.entry !== undefined; // a row from the logger's /signals
    // A settled row from the logger that says its result was asked about and could not be confirmed with the exchange
    // (asked set, verified not 1) has no outcome to score and no net to count: the logger asks Kalshi again, and the
    // answer can turn a recorded win into a loss. It was scored as it stood. (The scoreboard's rule: core.outcome.)
    const unconfirmed = fromLog && r.status === 'settled' && r.verified !== 1 && typeof r.asked === 'number' && r.asked > 0 && !!r.ticker && r.setup !== 'whale_add';
    const outcome = fromLog ? (r.status === 'settled' && !unconfirmed && (r.exit === 0 || r.exit === 1) ? r.exit : null) : (r.outcome === 0 || r.outcome === 1 ? r.outcome : null);
    const model = Number(r.model); const market = Number(fromLog ? r.entry : r.market); const t = timeOf(r.t); const event = r.event || r.card || null;
    // A plan the logger opened WITHOUT a probability (the money-flow tests, the favourites record) has nothing for the
    // probability scores, but how it ended is still a result. It is kept for the plan summary only (noModel) instead
    // of being dropped as unreadable, which hid every such plan's ending.
    const planOnly = fromLog && (r.model === null || r.model === undefined) && t !== null && !!event && market > 0 && market < 1;
    if (planOnly) { out.push({ t, event: String(event), model: null, market, outcome, ask: null, eligible: false, flagged: !!r.flag, noModel: true, status: unconfirmed ? 'unconfirmed' : r.status, net: !unconfirmed && typeof r.net === 'number' && Number.isFinite(r.net) ? r.net : null }); continue; }
    if (t === null || !event || !(model > 0 && model < 1) || !(market > 0 && market < 1)) { skipped++; continue; }
    const ask = fromLog ? Number(r.entry) : r.ask === undefined || r.ask === null ? null : Number(r.ask);
    const row = { t, event: String(event), model, market, outcome, ask: ask !== null && ask > 0 && ask < 1 ? ask : null, eligible: r.eligible !== false && !r.flag, flagged: !!r.flag };
    if (r.corrected) row.corrected = true; if (r.pit === false) row.pit = false; if (r.unresolved) row.unresolved = String(r.unresolved);
    if (fromLog) { row.status = unconfirmed ? 'unconfirmed' : r.status; row.net = !unconfirmed && typeof r.net === 'number' && Number.isFinite(r.net) ? r.net : null; }
    out.push(row);
  }
  return { rows: out, skipped };
}

// Later events are the test, strictly by time. The cut-off is the first record of the first held-out event. An event is
// training only if ALL of its records are before the cut-off, and held out only if all are at or after it. One with
// records on both sides is set aside (straddle): placed whole by its first record, a game that started before the cut
// and ran past it put "future" rows into the past.
function split(rows, share) {
  const first = new Map(); const last = new Map();
  for (const r of rows) { if (!first.has(r.event) || r.t < first.get(r.event)) first.set(r.event, r.t); if (!last.has(r.event) || r.t > last.get(r.event)) last.set(r.event, r.t); }
  const events = [...first].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)); const cut = Math.floor(events.length * share); const cutAt = events[cut] ? events[cut][1] : null;
  const where = new Map(); for (const [ev, t0] of events) where.set(ev, cutAt === null || last.get(ev) < cutAt ? 'train' : t0 >= cutAt ? 'test' : 'straddle');
  const pick = (k) => rows.filter((r) => where.get(r.event) === k); const straddle = pick('straddle');
  return { train: pick('train'), test: pick('test'), straddle, cutAt, events: events.length, straddling: new Set(straddle.map((r) => r.event)).size };
}

// The logger's own history for finished games, turned into one record per minute in play: the score model's chance
// for one market from what was known that minute (the stored pre-game price, the score, the period and the clock),
// beside the market's price that minute and how the game ended. This is every decision the score model could have
// been asked to make, not only the plans that were opened. Records are not "eligible": no trading rule is applied, so
// they feed the probability scores and no return is worked out from them.
// games: what /games?event=... returns ({ snaps, pregame }), or a list of those.
function fromGames(games) {
  const out = []; const list = Array.isArray(games) ? games : [games];
  // Exports are put together BY GAME before anything is scored. Two exports of one game overlap (the second was taken
  // later and has everything the first had, plus what happened since): scored one after the other, the same minute
  // was a record in each, and when the result had been corrected between them the same decision was graded as a win
  // in one and a loss in the other. So the rows of a game are pooled, one row per logger minute, and the game is
  // resolved once. Where two exports hold the same minute and differ, the row from the later export stands (later:
  // the one whose newest row is newest). The pregame record with the latest change stands the same way.
  // Two exports that are equally new and disagree about a minute cannot be put in order: which file was named first
  // is not evidence. Both versions are kept (alts). If that minute is the one that decides the result and they name
  // different winners, the game has no result here (unresolved: 'conflict'); if it is a minute in play, it gives no
  // record. And a "final" score followed by a later row in play was not final: the game went on (unresolved:
  // 'resumed'). A game with no settled result is in no score, and the evaluation says how many there were.
  // (The same 69.6% forecast was scored 0.0924 or 0.4844 by the order of two files, and a closing score from before
  // play resumed stayed the result.)
  const pool = new Map();
  for (const g of list) {
    const rows = ((g && g.snaps) || []).filter((r) => r && r.event); if (!rows.length) continue;
    const newest = Math.max(...rows.map((r) => timeOf(r.t) || 0));
    for (const r of rows) { let G = pool.get(r.event); if (!G) pool.set(r.event, G = { rows: new Map(), pregame: null, preAt: -1, clash: 0 });
      const k = String(r.t); const had = G.rows.get(k);
      const differs = !!had && JSON.stringify(had.r) !== JSON.stringify(r) && !(had.alts || []).some((o) => JSON.stringify(o) === JSON.stringify(r));
      if (differs) G.clash++;
      if (!had || newest > had.newest) G.rows.set(k, { r, newest });
      else if (differs && newest === had.newest) had.alts = (had.alts || []).concat([r]); }
    const pg = g && g.pregame; if (pg && pg.event && pool.has(pg.event)) { const G = pool.get(pg.event); const at = Math.max(timeOf(pg.fixed) || 0, newest); if (at >= G.preAt) { G.pregame = pg; G.preAt = at; } }
  }
  for (const G of pool.values()) {
    const g = { snaps: [...G.rows.values()].map((x) => x.r), pregame: G.pregame }; const altsOf = new Map([...G.rows.values()].filter((x) => x.alts).map((x) => [x.r, x.alts]));
    const snaps = g.snaps; const pre = g.pregame || null; if (!snaps.length) continue;
    const ref = (pre && pre.ticker) || snaps[0].a_ticker || null; // the market every record of this game is about
    // A row turned to that market: its prices, its score, and the pre-game chance the model was given that minute.
    const turned = (r) => (!ref || !r.a_ticker || r.a_ticker === ref ? r : r.b_ticker === ref ? Object.assign({}, r, { a_bid: r.b_bid, a_ask: r.b_ask, a_score: r.b_score, b_score: r.a_score, pre: typeof r.pre === 'number' ? Math.round((1 - r.pre) * 1000) / 1000 : r.pre }) : null);
    // How it ended: the LATEST closing row decides, and only if it has a winner. An earlier "101-95" is not the result
    // when the row after it says 99-99: the scoreboard was still moving, and nothing is known until it stops.
    const closingRaw = snaps.filter((r) => { const x = turned(r); return x && x.state === 'closing'; }).sort((x, y) => (timeOf(x.t) || 0) - (timeOf(y.t) || 0)).pop() || null; const closing = closingRaw ? turned(closingRaw) : null;
    const winner = (c) => (c && typeof c.a_score === 'number' && typeof c.b_score === 'number' && c.a_score !== c.b_score ? (c.a_score > c.b_score ? 1 : 0) : null);
    const lastLive = Math.max(-1, ...snaps.map((r) => { const x = turned(r); return x && x.state === 'live' ? timeOf(x.t) || 0 : -1; }));
    const rivals = closingRaw && altsOf.has(closingRaw) ? altsOf.get(closingRaw).map(turned).map((c) => (c && c.state === 'closing' ? winner(c) : 'open')) : [];
    const unresolved = !closing ? null : lastLive > (timeOf(closing.t) || 0) ? 'resumed' : rivals.some((w) => w !== winner(closing)) ? 'conflict' : null;
    const outcome = unresolved ? null : winner(closing);
    // corrected: the logger changed this game's pre-game figure after first storing it. Every record of such a game
    // is marked, so the evaluation can report those games on their own.
    const corrected = !!(pre && pre.fixed); const seenAt = new Set();
    for (const raw of [...snaps].sort((x, y) => (timeOf(x.t) || 0) - (timeOf(y.t) || 0))) {
      const r = turned(raw); if (!r || r.state !== 'live' || typeof r.a_score !== 'number' || typeof r.b_score !== 'number') continue;
      if (altsOf.has(raw)) continue; // two equally new exports disagree about this minute: it is nobody's observation
      // One record per observation of the source. The logger can read the same board twice (it is asked every minute
      // and the app keeps its answer for a few seconds): the second row is the same observation, not a second decision.
      const t = timeOf(r.src) || timeOf(r.t); if (t === null || seenAt.has(t)) continue; seenAt.add(t);
      // The pre-game chance is the one the model HAD that minute, written on the row by the logger (pre, pre_k = 1).
      // A minute in which it had none gives no record. pre_k = 0 is a row from a build that records the input whose
      // input never got written (the write failed): what the model had is not known, and the row gives no record. It
      // is never filled in from the pregame table. Only rows from BEFORE the logger kept this (pre_k empty) fall back
      // to that table, and only for a game whose figure was never corrected: a corrected figure read back onto
      // earlier minutes rewrote a 69.6% decision as 30.4%. Those records are marked (pit false): the input is the
      // one that stands now, which is not proof of what was known then, and they are scored apart (see evaluate).
      const kept = r.pre_k === 1; let p0 = null;
      if (r.pre_k === 0) continue;
      if (kept) p0 = typeof r.pre === 'number' && r.pre > 0 && r.pre < 1 ? r.pre : null;
      else if (pre && !corrected && pre.p > 0 && pre.p < 1) p0 = pre.p;
      if (p0 === null) continue;
      const model = core.winProb(r.lg, p0, r.a_score - r.b_score, r.period, r.clock); const q = core.buyable({ bid: r.a_bid, ask: r.a_ask });
      if (model === null || !q.ok || !(r.a_bid > 0) || r.a_ask - r.a_bid > 0.1 + 1e-9) continue; // no estimate (an impossible clock, say), or no two-sided price to compare it with
      const rec = { t, event: r.event, model, market: Math.round((r.a_bid + r.a_ask) * 500) / 1000, ask: r.a_ask, outcome, eligible: false };
      // v: the model these numbers were worked out with. Every record of one run has the same one (they are computed
      // here, by this checkout's model, not read from the export), so a game minute is one record per run, whatever
      // number of exports it appears in.
      rec.v = core.MODEL_VERSION; if (corrected) rec.corrected = true; if (!kept) rec.pit = false; if (unresolved) rec.unresolved = unresolved; out.push(rec);
    }
  }
  return out;
}

const clip = (p) => Math.min(1 - 1e-6, Math.max(1e-6, p));
const brier = (rows, k) => rows.reduce((s, r) => s + (r[k] - r.outcome) * (r[k] - r.outcome), 0) / rows.length;
const logloss = (rows, k) => -rows.reduce((s, r) => s + (r.outcome ? Math.log(clip(r[k])) : Math.log(1 - clip(r[k]))), 0) / rows.length;
function calibration(rows, k) {
  const bins = []; for (let b = 0; b < 10; b++) { const x = rows.filter((r) => r[k] >= b / 10 && (b === 9 ? r[k] <= 1 : r[k] < (b + 1) / 10)); if (x.length) bins.push({ range: (b * 10) + '-' + (b * 10 + 10) + '%', n: x.length, said: r4(x.reduce((s, r) => s + r[k], 0) / x.length), happened: r4(x.reduce((s, r) => s + r.outcome, 0) / x.length) }); }
  return bins;
}
// Uncertainty by resampling whole events (2,000 times, seeded): the 2.5th and 97.5th percentile of a statistic.
function interval(rows, stat, seed) {
  const by = new Map(); for (const r of rows) { if (!by.has(r.event)) by.set(r.event, []); by.get(r.event).push(r); }
  const groups = [...by.values()]; if (groups.length < 2) return null; const next = rng(seed); const vals = [];
  for (let i = 0; i < 2000; i++) { const pick = []; for (let g = 0; g < groups.length; g++) for (const r of groups[Math.floor(next() * groups.length)]) pick.push(r); const v = stat(pick); if (Number.isFinite(v)) vals.push(v); }
  vals.sort((a, b) => a - b); return vals.length ? [r4(vals[Math.floor(vals.length * 0.025)]), r4(vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.975))])] : null;
}
// Buying one contract at the ask and holding to the result, after the taker fee for that one contract.
const held = (r) => (r.outcome ? 1 : 0) - r.ask - core.takerFee(r.ask, 1);

function evaluate(input, opts) {
  const o = Object.assign({ split: 0.7, seed: 1 }, opts || {}); const { rows, skipped } = normalise(input);
  const sp = split(rows, o.split); const kept = sp.test.filter((r) => !r.flagged); // a record the logger marked as opened from a wrong input is in no score
  // The probability scores are for records that HAVE a probability, from games whose input was never corrected.
  // A plan with no probability is counted with the plans below; a corrected game is scored on its own (correctedGames).
  // ...and whose input is known to be the one the model had at the time. Records whose input is the figure on record
  // NOW (pit false: rows from before inputs were written down) are scored apart as well (notPointInTime).
  const probs = kept.filter((r) => !r.noModel); const clean = probs.filter((r) => !r.corrected && r.pit !== false); const redone = probs.filter((r) => r.corrected); const loosely = probs.filter((r) => !r.corrected && r.pit === false);
  const scored = clean.filter((r) => r.outcome !== null); const bets = scored.filter((r) => r.eligible && r.ask !== null);
  const events = new Set(scored.map((r) => r.event)).size;
  const out = { records: rows.length, unreadable: skipped, events: sp.events, trainRecords: sp.train.length, testRecords: sp.test.length, testFrom: sp.cutAt, testScored: scored.length, testEvents: events,
    coverage: clean.length ? r4(clean.filter((r) => r.eligible).length / clean.length) : null, noOutcome: clean.length - scored.length, excluded: sp.test.length - kept.length, straddling: sp.straddling, straddlingRecords: sp.straddle.length, warnings: [] };
  const noModel = kept.filter((r) => r.noModel).length; if (noModel) out.withoutProbability = noModel; // plans the logger opened with no probability: in the plan summary only
  // Games whose pre-game figure the logger corrected after first storing it, on their own: how many, and how their
  // records scored. They are in none of the figures above or below.
  if (redone.length) { const rs = redone.filter((r) => r.outcome !== null);
    out.correctedGames = { events: new Set(redone.map((r) => r.event)).size, records: redone.length, scored: rs.length, model: rs.length ? { brier: r4(brier(rs, 'model')) } : null, market: rs.length ? { brier: r4(brier(rs, 'market')) } : null,
      note: 'Each record uses the pre-game figure the model had at that minute, so records from before the correction carry the figure that was later replaced. Reported apart: they measure a wrong input as much as the model.' }; }
  // Games with no settled result (see fromGames): their records carry no outcome, so they are in no score. Said here
  // so that a smaller sample is not mistaken for a complete one.
  const hung = rows.filter((r) => r && r.unresolved);
  if (hung.length) { const evs = new Set(hung.map((r) => r.event)); const why = {}; for (const r of hung) why[r.unresolved] = (why[r.unresolved] || 0) + 1;
    out.unresolvedGames = { events: evs.size, records: hung.length, why };
    out.warnings.push(hung.length + (hung.length === 1 ? ' record is' : ' records are') + ' from ' + evs.size + (evs.size === 1 ? ' game' : ' games') + ' with no settled result (two equally new exports name different winners, or play resumed after a closing score). They are in no score until that is resolved.'); }
  // What the scores below do NOT cover, said in one place. A report on part of the held-out records reads like a
  // report on all of them unless it says how many are missing and why.
  out.scoredShare = clean.length ? r4(scored.length / clean.length) : null;
  if (out.noOutcome) out.warnings.push(out.noOutcome + ' of ' + clean.length + ' held-out ' + (clean.length === 1 ? 'record has' : 'records have') + ' no result (the game is not finished, it ended level, or it was voided), so ' + (out.noOutcome === 1 ? 'it is' : 'they are') + ' in no score. The scores are for the other ' + scored.length + '.');
  if (skipped) out.warnings.push(skipped + (skipped === 1 ? ' row' : ' rows') + ' could not be read and ' + (skipped === 1 ? 'is' : 'are') + ' in nothing here.');
  const loose = loosely.length;
  if (loose) { const ls = loosely.filter((r) => r.outcome !== null); out.notPointInTime = loose; out.notPointInTimeScore = ls.length ? { scored: ls.length, model: { brier: r4(brier(ls, 'model')) }, market: { brier: r4(brier(ls, 'market')) } } : null;
    out.warnings.push(loose + ' held-out ' + (loose === 1 ? 'record is' : 'records are') + ' from rows logged before the model\'s input was written down each minute. Their pre-game figure is the one on record now, which is not proof of what was known then, so they are in none of the main figures.'); }
  // The paper plans themselves, apart from the probability scores: how each ended and what it returned under the
  // logger's own fill rules. Counted from held-out records that carry the logger's result (net).
  const plans = kept.filter((r) => r.status !== undefined && r.net !== null && r.status !== 'open' && r.status !== 'void' && r.status !== 'missed');
  if (plans.length) { const by = {}; for (const r of plans) by[r.status] = (by[r.status] || 0) + 1; const nets = plans.map((r) => r.net);
    const free = plans.filter((r) => r.noModel); const byFree = {}; for (const r of free) byFree[r.status] = (byFree[r.status] || 0) + 1;
    out.plans = { n: plans.length, events: new Set(plans.map((r) => r.event)).size, endings: by, withoutProbability: free.length ? { n: free.length, endings: byFree } : undefined, madeMoney: nets.filter((x) => x > 0).length, lostMoney: nets.filter((x) => x < 0).length, meanNetCents: r4(nets.reduce((a, b) => a + b, 0) / nets.length),
      interval95: interval(plans, (x) => x.reduce((a, r) => a + r.net, 0) / x.length, o.seed + 2), note: 'The logger\'s paper result per contract, after fees, on its own fill rules: ask in, a sized bid out, a target taken as a resting sale. Only plans that were opened are here, so this says how they did, not whether the rule beats the market.' }; }
  if (sp.straddling) out.warnings.push(sp.straddling + ' ' + (sp.straddling === 1 ? 'event has' : 'events have') + ' records on both sides of the cut-off and ' + (sp.straddling === 1 ? 'is' : 'are') + ' in neither half.');
  if (!scored.length) { out.warnings.push('No held-out record has a result yet, so there is nothing to score.'); return out; }
  out.probability = { model: { brier: r4(brier(scored, 'model')), logLoss: r4(logloss(scored, 'model')) }, market: { brier: r4(brier(scored, 'market')), logLoss: r4(logloss(scored, 'market')) } };
  // Below zero: the model's probabilities were closer to what happened than the market's, on these events.
  out.probability.brierModelMinusMarket = r4(out.probability.model.brier - out.probability.market.brier);
  out.probability.interval95 = interval(scored, (x) => brier(x, 'model') - brier(x, 'market'), o.seed);
  out.calibration = { model: calibration(scored, 'model'), market: calibration(scored, 'market') };
  if (bets.length) {
    const rets = bets.map(held).sort((a, b) => a - b); const mean = rets.reduce((s, x) => s + x, 0) / rets.length;
    out.buyAtAskHoldToResult = { bets: bets.length, events: new Set(bets.map((r) => r.event)).size, meanPerContract: r4(mean), median: r4(rets[Math.floor(rets.length / 2)]), worstTenth: r4(rets[Math.floor(rets.length * 0.1)]), worst: r4(rets[0]), best: r4(rets[rets.length - 1]), won: rets.filter((x) => x > 0).length,
      interval95: interval(bets, (x) => x.reduce((s, r) => s + held(r), 0) / x.length, o.seed + 1), note: 'One contract at the ask, taker fee in, held to the result. No size limit, no delay and no slippage: a ceiling on what was achievable, not an estimate of it.' };
  } else out.warnings.push('No held-out record has an ask and an eligible decision, so no return is reported.');
  if (events < 200) out.warnings.push('Only ' + events + ' held-out ' + (events === 1 ? 'event' : 'events') + '. Under about 200, differences this size are mostly noise: read the interval, not the point estimate.');
  if (out.probability.interval95 && out.probability.interval95[0] < 0 && out.probability.interval95[1] > 0) out.warnings.push('The interval for model minus market includes zero: on this data the model is not shown to beat the market.');
  return out;
}

// A made-up dataset for --example: 240 events, a "true" chance per event, a market that knows it with a little noise and
// a model that knows it a little worse. Seeded, so it is the same every run. It is here to show the output format.
function example() {
  const next = rng(20261228); const rows = [];
  for (let e = 0; e < 240; e++) { const truth = 0.15 + 0.7 * next(); const outcome = next() < truth ? 1 : 0;
    for (let k = 0; k < 2; k++) { const market = Math.min(0.97, Math.max(0.03, truth + (next() - 0.5) * 0.06)); const model = Math.min(0.97, Math.max(0.03, truth + (next() - 0.5) * 0.14));
      rows.push({ t: 1790000000 + e * 3600 + k * 600, event: 'EX-' + e, model: Math.round(model * 1000) / 1000, market: Math.round(market * 1000) / 1000, ask: Math.round((market + 0.01) * 100) / 100, outcome, eligible: model - market > 0.03 }); } }
  return rows;
}

if (require.main === module) {
  const file = process.argv.slice(2).find((a) => !a.startsWith('--') && Number.isNaN(Number(a)));
  // One JSON value (a list, or one object, however it is laid out), or one JSON object a line. The file is tried as
  // one value first. It used to be guessed from its shape: an object printed over several lines with another object
  // inside it was taken for a file of lines, and the logger's own /games answer, saved with indentation, could not
  // be read at all.
  const parseAny = (text) => { const t = String(text).trim(); try { return JSON.parse(t); } catch (e) { return t.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)); } };
  const readAny = (f) => parseAny(fs.readFileSync(f, 'utf8'));
  if (flag('example') || process.argv.indexOf('--example') === 2) {
    console.log('SYNTHETIC EXAMPLE. Made-up records from a seeded generator. These numbers describe the generator, not any market.');
    console.log(JSON.stringify(evaluate(example(), { split: arg('split', 0.7), seed: arg('seed', 1) }), null, 1));
  } else if (flag('games') || process.argv.indexOf('--games') === 2) {
    const files = process.argv.slice(2).filter((a) => !a.startsWith('--') && Number.isNaN(Number(a)));
    if (!files.length) { console.log('Empirical results unavailable: --games needs at least one file of the logger\'s /games?event=... output.'); }
    else { let games = []; try { for (const f of files) games = games.concat(readAny(f)); } catch (e) { console.error('Could not read the games: ' + (e && e.message)); process.exit(1); }
      const recs = fromGames(games); console.log('Records built from the logger\'s own rows: ' + recs.length + ' from ' + new Set(recs.map((r) => r.event)).size + ' games. Score-model probabilities only; no trading rule is applied.');
      console.log(JSON.stringify(evaluate(recs, { split: arg('split', 0.7), seed: arg('seed', 1) }), null, 1)); }
  } else if (!file) {
    console.log('Empirical results unavailable: no dataset was given.');
    console.log('This repository does not contain the dated, held-out observations an accuracy claim needs. Collect them (see the header of this file for the fields), then run: node scripts/evaluate.js <records.json>. For the output format: node scripts/evaluate.js --example');
  } else {
    // (The logger's /signals answer keeps the quiet setups in a list of their own, "tracked": they are plans too, and
    // were left out of the plan summary when the answer was scored as it came.)
    let rows; try { rows = parseAny(fs.readFileSync(file, 'utf8')); if (!Array.isArray(rows)) rows = Array.isArray(rows.signals) ? rows.signals.concat(Array.isArray(rows.tracked) ? rows.tracked : []) : rows.rows || rows.records || []; }
    catch (e) { console.error('Could not read ' + file + ': ' + (e && e.message)); process.exit(1); }
    console.log(JSON.stringify(evaluate(rows, { split: arg('split', 0.7), seed: arg('seed', 1) }), null, 1));
  }
}
module.exports = { evaluate, normalise, split, example, rng, fromGames };
