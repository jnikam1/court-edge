#!/usr/bin/env node
// Offline evaluation of a probability model against the market, on data it has not seen.
//
//   node scripts/evaluate.js <records.json|records.jsonl> [--split 0.7] [--seed 1]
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
// entry is taken as both the market figure and the ask.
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

function normalise(rows) {
  const out = []; let skipped = 0;
  for (const r of rows) {
    if (!r || typeof r !== 'object') { skipped++; continue; }
    const fromLog = r.status !== undefined && r.entry !== undefined; // a row from the logger's /signals
    const outcome = fromLog ? (r.status === 'settled' && (r.exit === 0 || r.exit === 1) ? r.exit : null) : (r.outcome === 0 || r.outcome === 1 ? r.outcome : null);
    const model = Number(r.model); const market = Number(fromLog ? r.entry : r.market); const t = Number(r.t); const event = r.event || r.card || null;
    if (!Number.isFinite(t) || !event || !(model > 0 && model < 1) || !(market > 0 && market < 1)) { skipped++; continue; }
    const ask = fromLog ? Number(r.entry) : r.ask === undefined || r.ask === null ? null : Number(r.ask);
    out.push({ t, event: String(event), model, market, outcome, ask: ask !== null && ask > 0 && ask < 1 ? ask : null, eligible: r.eligible !== false && !r.flag });
  }
  return { rows: out, skipped };
}

// Later events are the test. An event is placed whole, by its first record's time.
function split(rows, share) {
  const first = new Map(); for (const r of rows) if (!first.has(r.event) || r.t < first.get(r.event)) first.set(r.event, r.t);
  const events = [...first].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)); const cut = Math.floor(events.length * share);
  const train = new Set(events.slice(0, cut).map((e) => e[0]));
  return { train: rows.filter((r) => train.has(r.event)), test: rows.filter((r) => !train.has(r.event)), cutAt: events[cut] ? events[cut][1] : null, events: events.length };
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
  const sp = split(rows, o.split); const scored = sp.test.filter((r) => r.outcome !== null); const bets = scored.filter((r) => r.eligible && r.ask !== null);
  const events = new Set(scored.map((r) => r.event)).size;
  const out = { records: rows.length, unreadable: skipped, events: sp.events, trainRecords: sp.train.length, testRecords: sp.test.length, testFrom: sp.cutAt, testScored: scored.length, testEvents: events,
    coverage: sp.test.length ? r4(sp.test.filter((r) => r.eligible).length / sp.test.length) : null, noOutcome: sp.test.length - scored.length, warnings: [] };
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
  if (flag('example') || process.argv.indexOf('--example') === 2) {
    console.log('SYNTHETIC EXAMPLE. Made-up records from a seeded generator. These numbers describe the generator, not any market.');
    console.log(JSON.stringify(evaluate(example(), { split: arg('split', 0.7), seed: arg('seed', 1) }), null, 1));
  } else if (!file) {
    console.log('Empirical results unavailable: no dataset was given.');
    console.log('This repository does not contain the dated, held-out observations an accuracy claim needs. Collect them (see the header of this file for the fields), then run: node scripts/evaluate.js <records.json>. For the output format: node scripts/evaluate.js --example');
  } else {
    let rows; try { const text = fs.readFileSync(file, 'utf8').trim(); rows = text.startsWith('[') || text.startsWith('{') && !/\n\s*\{/.test(text) ? JSON.parse(text) : text.split('\n').filter(Boolean).map((l) => JSON.parse(l)); if (!Array.isArray(rows)) rows = rows.signals || rows.rows || rows.records || []; }
    catch (e) { console.error('Could not read ' + file + ': ' + (e && e.message)); process.exit(1); }
    console.log(JSON.stringify(evaluate(rows, { split: arg('split', 0.7), seed: arg('seed', 1) }), null, 1));
  }
}
module.exports = { evaluate, normalise, split, example, rng };
