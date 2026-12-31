// The decision engine. Pure functions: no database, no network, so every rule here can be tested on its own.
// Each setup turns "something just happened in a game" into a plan: what to buy, where to sell, when to give up.
// Every plan is opened as a paper trade and scored, so the record decides which setups are worth acting on.

import core from '../../assets/core.js'; // the score model and the quote rules, shared with the page and the server

// life: seconds a timed plan runs before it is closed at the bid. A setup without one is held to the result. The deadline
// of a paper trade is always worked out from this table (exitBy), and a trade is refused at the door (entryCheck) if its
// deadline does not match, so a plan that says "or after 6 minutes" cannot be saved without the 6 minutes.
export const SETUPS = {
  // Named for what it measures. It fires when the pre-game underdog's ask crosses 62¢, which usually means it has taken
  // the lead but not always: it has fired with the side behind 7-10. The scoreboard lead at entry is kept on each trade
  // (ctx.lead), so a true "takes the lead" rule can be scored from the record before anyone relies on it.
  nfl_dog_lead: { label: 'NFL pre-game underdog crosses 62¢', push: true, basis: 'Past games: 137 like this, 84% reached 80¢ before the end.' },
  nba_recovery: { label: 'NBA favourite behind, priced under the score model', life: 40 * 60, push: true, basis: 'New setup with no record yet. A plain "buy the favourite when it dips" lost in past games, so this one also needs the model to disagree with the price.' },
  half_dog: { label: 'Pre-game underdog level around halftime, held to the result', push: false, basis: 'From 2,194 past games: an NBA underdog priced 40 to 50¢ at halftime won 55% of 96 (+9¢ a contract), NFL 50% of 32. The edge was smaller in the more recent games, so this runs on paper until it has its own record.' },
  score_follow: { label: 'Price lagging a score change', life: 6 * 60, push: false, basis: 'New setup with no record yet. Checked once a minute, so most lags are gone before it sees them.' },
  tennis_reprice: { label: 'Tennis price under the live model after a set', life: 45 * 60, push: true, basis: 'New setup with no record yet.' },
  injury_news: { label: 'Late injury news', life: 20 * 60, push: false, basis: 'Measures how far the price moves after the report changes.' },
  ufc_fav: { label: 'UFC favourite at the bell', push: false, basis: 'Not a tip. Buys every favourite on paper when the bout before it ends and holds to the result, to keep our own record of how often favourites win at each price.' },
  ufc_flow: { label: 'UFC money piling onto one fighter, sold 15 minutes later', life: 15 * 60, push: false, basis: 'A test, not a tip: when 70% or more of the last 10 minutes of Kalshi money is on one fighter, does the price keep going that way?' },
  ufc_flow_hold: { label: 'UFC money piling onto one fighter, held to the result', push: false, basis: 'The same trigger held to the end: does the fighter the money piled onto actually win more often than the price said?' },
  nfl_flow: { label: 'NFL money piling onto one team, sold 15 minutes later', life: 15 * 60, push: false, basis: 'A test, not a tip: when 70% or more of the last 10 minutes of Kalshi money is on one team, does the price keep going that way?' },
  nfl_flow_hold: { label: 'NFL money piling onto one team, held to the result', push: false, basis: 'The same trigger held to the end: does the team the money piled onto win more often than the price said?' },
  whale_add: { label: 'Big whale add', life: 60 * 60, mark: true, push: false, basis: 'Measures whether the price moves the whale\'s way after we see the add.' },
};

const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const mid = (b, a) => (num(b) !== null && num(a) !== null && a > 0 ? (b + a) / 2 : null);
export const cents = (x) => { const v = Math.round(x * 1000) / 10; return (v === Math.round(v) ? Math.round(v) : v.toFixed(1)) + '¢'; }; // to the tenth of a cent when the price is not a whole one

// When a plan opened now must be out: now plus the setup's life, or null for a setup that is held to the result.
export const exitBy = (setup, now) => { const S = SETUPS[setup]; return S && S.life ? now + S.life : null; };
// Is this plan fit to be saved and announced? Returns null when it is, otherwise the reason it is refused.
// Checked for every setup in one place, before anything is written or any phone is told:
// a known setup, a deadline that matches the setup's life (or none for a held one), and an entry at a real ask that is
// not crossed by its own bid. A whale add is the exception on the last point: it follows Polymarket's price and is
// scored as a mark-out, not as a trade at a quote.
export function entryCheck(f, now) {
  const S = f ? SETUPS[f.setup] : null; if (!S) return 'unknown setup';
  if (!(num(f.entry) > 0 && f.entry < 1)) return 'no entry price';
  if (S.life) { if (num(f.deadline) === null || f.deadline <= now || f.deadline > now + S.life + 60) return 'timed setup without its deadline'; }
  else if (f.deadline !== null && f.deadline !== undefined) return 'held setup with a deadline';
  if (S.mark) return null;
  const q = core.buyable(f.quote || null); if (!q.ok) return q.why === 'crossed' ? 'crossed quote' : q.why === 'empty' ? 'nothing offered at the ask' : 'no ask';
  if (Math.abs(q.ask - f.entry) > 1e-9) return 'entry is not the ask';
  return null;
}
// Ids the same trade would have had before trades were keyed by market ticker ('a' or 'b' in place of the ticker).
// A row saved under one of them, for the same market, is the same trade and must not be opened again.
export const legacyIds = (f) => (f && f.ticker && typeof f.id === 'string' && f.id.indexOf('|' + f.ticker + '|') > 0 ? ['a', 'b'].map((k) => f.id.replace('|' + f.ticker + '|', '|' + k + '|')) : []);

export const STOP_WINDOW = 300; // seconds after a plan's stop is reached in which the first real bid is its exit
export const MODEL_VERSION = core.MODEL_VERSION;
export const phi = core.phi; export const phiInv = core.phiInv;
// Share of the game still to play, and the chance the away side (a) wins from here. Both live in assets/core.js, the one
// copy the page uses too, so the logger and the page can never disagree about the same score.
export const fracLeft = core.fracLeft;
export const gameModel = (lg, preA, leadA, period, clock) => core.winProb(lg, preA, leadA, period, clock);

// g: this minute's row from the app. prev: the same game a minute ago (or null). preA: a's price just before the start.
export function gameSignals(g, prev, preA, now, skipped) {
  // g.h: the game is postponed, cancelled, suspended, delayed or a forfeit. Its clock is not running and it may not be
  // finished today, so no setup that reads the score against the clock is opened on it.
  const out = []; if (!g || g.h || g.state !== 'live' || num(preA) === null || num(g.sa) === null || num(g.sb) === null) return out;
  const mA = gameModel(g.lg, preA, g.sa - g.sb, g.period, g.clock); if (mA === null) return out;
  const f = fracLeft(g.lg, g.period, g.clock);
  const S = (k) => ({ bid: k === 'a' ? num(g.ab) : num(g.bb), ask: k === 'a' ? num(g.aa) : num(g.ba), name: (k === 'a' ? g.an : g.bn) || (k === 'a' ? g.a : g.b), ticker: k === 'a' ? g.at : g.bt, askSize: k === 'a' ? g.aq : g.bq, model: k === 'a' ? mA : r3(1 - mA), lead: k === 'a' ? g.sa - g.sb : g.sb - g.sa });
  const P = (k) => (prev ? { bid: k === 'a' ? num(prev.a_bid) : num(prev.b_bid), ask: k === 'a' ? num(prev.a_ask) : num(prev.b_ask) } : null);
  const base = (setup, k, extra) => Object.assign({ setup, lg: g.lg, event: g.event, side: k, name: S(k).name, ticker: S(k).ticker || null, title: (g.an || g.a) + ' v ' + (g.bn || g.b), url: '/#m=' + g.event, entry: S(k).ask, quote: { bid: S(k).bid, ask: S(k).ask, askSize: S(k).askSize }, model: S(k).model, t: now, deadline: exitBy(setup, now) }, extra);
  const score = g.sa + '-' + g.sb + ', ' + (g.period > 4 ? 'OT' : 'Q' + g.period);
  const pfav = Math.max(preA, 1 - preA); const fav = preA >= 0.5 ? 'a' : 'b'; const dog = fav === 'a' ? 'b' : 'a';

  // 1) NFL: a game priced close before kick-off, and the underdog's price has just crossed 62¢.
  // At exactly 50-50 there is no underdog: calling 'b' one was an accident of which side is listed first.
  if (g.lg === 'nfl' && pfav <= 0.62 && Math.abs(preA - 0.5) > 1e-9) {
    const s = S(dog); const p = P(dog);
    if (s.ask !== null && s.ask >= 0.62 && s.ask <= 0.72 && p && p.ask !== null && p.ask < 0.62) {
      out.push(base('nfl_dog_lead', dog, { id: 'nfl_dog_lead|' + g.event, target: 0.8, ctx: { lead: s.lead }, why: s.name + ' were ' + cents(1 - pfav) + ' before the game and are now ' + cents(s.ask) + ' (' + score + '). Plan: sell at 80¢, otherwise hold to the end.' }));
    }
  }
  // 2) NBA: a clear pre-game favourite is behind with plenty of game left, and the price is under what the score model says.
  if (g.lg === 'nba' && pfav >= 0.62 && f !== null && f >= 0.4) {
    const s = S(fav); const behind = -s.lead;
    if (s.ask !== null && behind >= 6 && behind <= 14 && s.model - s.ask >= 0.04) {
      out.push(base('nba_recovery', fav, { id: 'nba_recovery|' + g.event, target: Math.min(0.95, r2(s.ask + 0.12)), ctx: { maxBehind: 20 },
        why: s.name + ' were ' + cents(pfav) + ' before the game, trail by ' + behind + ' (' + score + ') and cost ' + cents(s.ask) + '. Score model says ' + Math.round(s.model * 100) + '%. Plan: sell 12¢ higher, out if the gap reaches 20 points or after 40 minutes.' }));
    }
  }
  // 2b) Either league, halftime to 60% through: the side priced 41¢ or less before the game now costs 40 to 50¢.
  //     The market tends to keep pricing the pre-game favourite as the better team after the game has said otherwise.
  if (f !== null && f >= 0.4 && f <= 0.5 && 1 - pfav <= 0.41) {
    const s = S(dog);
    if (s.ask !== null && s.ask >= 0.4 && s.ask < 0.5) out.push(base('half_dog', dog, { id: 'half_dog|' + g.event, target: null,
      why: s.name + ' were ' + cents(1 - pfav) + ' before the game and cost ' + cents(s.ask) + ' around halftime (' + score + '). Held to the result.' }));
  }
  // 3) Either league: the score changed since last minute and the price moved less than half of what the model did.
  if (prev && num(prev.a_score) !== null && num(prev.b_score) !== null && now - prev.t <= 150 && (prev.a_score !== g.sa || prev.b_score !== g.sb)) {
    const mPrevA = gameModel(g.lg, preA, prev.a_score - prev.b_score, prev.period, prev.clock);
    if (mPrevA !== null && mPrevA !== mA) {
      const k = mA > mPrevA ? 'a' : 'b'; const s = S(k); const p = P(k); const dM = Math.abs(mA - mPrevA);
      const m0 = mid(p.bid, p.ask); const m1 = mid(s.bid, s.ask);
      if (s.ask !== null && m0 !== null && m1 !== null && dM >= 0.04 && m1 - m0 <= 0.5 * dM && s.model - s.ask >= 0.03) {
        const target = r2(Math.min(s.model, s.ask + 0.6 * (dM - Math.max(0, m1 - m0))));
        if (target >= s.ask + 0.02) out.push(base('score_follow', k, { id: 'score_follow|' + g.event + '|' + (s.ticker || k) + '|' + (k === 'a' ? g.sa + '-' + g.sb : g.sb + '-' + g.sa), target, // the id names this market with its own score first, so it is the same whichever way round the game is listed
          why: 'Score went to ' + score + '. Model moved ' + Math.round(dM * 100) + ' points for ' + s.name + ', price moved ' + Math.round((m1 - m0) * 100) + '¢. Plan: sell at ' + cents(target) + ' or after 6 minutes.' }));
      }
    }
  }
  if (g.fm === null) { if (skipped) skipped(out.length); return []; }
  // A series with its own fee multiplier carries it with the trade, so its result is worked out at that market's fees.
  const fm = core.feeMult(num(g.fm)); if (fm !== 1) for (const o of out) o.ctx = Object.assign({}, o.ctx, { fm });
  return out;
}

// UFC: no score to model, so the engine keeps the record instead. Every favourite is bought on paper when it is next up.
export function fightSignals(g, now, skipped) {
  if (!g || g.h || g.lg !== 'ufc' || g.state === 'closing') return []; // the logger calls this once, when the bout before it on the card has just ended
  const mA = mid(g.ab, g.aa); if (mA === null) return [];
  const k = mA >= 0.5 ? 'a' : 'b'; const ask = k === 'a' ? num(g.aa) : num(g.ba); const name = k === 'a' ? g.an : g.bn;
  if (ask === null || ask < 0.5 || ask >= 0.97) return [];
  if (g.fm === null) { if (skipped) skipped(1); return []; }
  return [{ id: 'ufc_fav|' + g.event, setup: 'ufc_fav', lg: 'ufc', event: g.event, side: k, name, ticker: k === 'a' ? g.at : g.bt, title: g.an + ' v ' + g.bn, url: '/#m=' + g.event,
    entry: ask, quote: { bid: k === 'a' ? num(g.ab) : num(g.bb), ask, askSize: k === 'a' ? g.aq : g.bq }, model: null, target: null, deadline: exitBy('ufc_fav', now), t: now, ctx: Object.assign({ card: g.card || null }, core.feeMult(num(g.fm)) !== 1 ? { fm: core.feeMult(num(g.fm)) } : {}), why: name + ' is the favourite at ' + cents(ask) + ' as the bout before it ends. Held to the result.' }];
}
// UFC money test: at least $10k traded on a bout in the last 10 minutes with 70% or more of it on one fighter.
// Opened once per fighter before the fight and once per round, two ways: sold after 15 minutes, and held to the result.
export function flowSignals(g, now, skipped) {
  if (!g || g.h || (g.lg !== 'ufc' && g.lg !== 'nfl') || g.state === 'closing' || !Array.isArray(g.f10)) return []; // (g.h: not on a game that is off its normal course)
  const nfl = g.lg === 'nfl'; const a = num(g.f10[0]) || 0; const b = num(g.f10[1]) || 0; const tot = a + b; if (tot < (nfl ? 25000 : 10000)) return []; // NFL games trade far more, so the bar is higher
  const k = a >= b ? 'a' : 'b'; const share = Math.max(a, b) / tot; if (share < 0.7) return [];
  const ask = k === 'a' ? num(g.aa) : num(g.ba); if (ask === null || ask < 0.1 || ask > 0.9) return [];
  if (g.fm === null) { if (skipped) skipped(2); return []; }
  const name = k === 'a' ? g.an : g.bn; const phase = g.state === 'live' ? (nfl ? 'q' : 'r') + (g.period || 0) : 'pre';
  const base = { lg: g.lg, event: g.event, side: k, name, ticker: k === 'a' ? g.at : g.bt, title: g.an + ' v ' + g.bn, url: '/#m=' + g.event, entry: ask, quote: { bid: k === 'a' ? num(g.ab) : num(g.bb), ask, askSize: k === 'a' ? g.aq : g.bq }, model: null, target: null, t: now, ctx: Object.assign({ card: g.card || null, share: r2(share), usd: Math.round(tot), phase }, core.feeMult(num(g.fm)) !== 1 ? { fm: core.feeMult(num(g.fm)) } : {}), // the series' own fee multiplier travels with the trade
    why: '$' + Math.round(Math.max(a, b) / 1000) + 'k of the $' + Math.round(tot / 1000) + 'k traded on Kalshi in the last 10 minutes was on ' + name + ' (' + Math.round(share * 100) + '%), ' + (phase === 'pre' ? 'before the start' : (nfl ? 'in quarter ' : 'in round ') + (g.period || '?')) + '. Bought at ' + cents(ask) + '.' };
  // Once per market per phase. Keyed by the market ticker, not by 'a' or 'b': when the two sides swap places the same
  // team must not be opened twice, and the other team's signal must not be mistaken for one already taken.
  const mk = (k === 'a' ? g.at : g.bt) || k;
  return [Object.assign({ id: g.lg + '_flow|' + g.event + '|' + mk + '|' + phase, setup: g.lg + '_flow', deadline: exitBy(g.lg + '_flow', now) }, base), Object.assign({ id: g.lg + '_flow_hold|' + g.event + '|' + mk + '|' + phase, setup: g.lg + '_flow_hold', deadline: exitBy(g.lg + '_flow_hold', now) }, base)];
}
// Our own UFC record from those paper trades: how often favourites won at each price, and what rolling the two
// biggest favourites of each card into each other ("a 2x parlay") actually returned.
export function favStats(rows, now) {
  const confirmed = (r) => !r.flag && r.status === 'settled' && core.outcome(r).kind !== 'unconfirmed' && (r.exit === 0 || r.exit === 1);
  const done = rows.filter((r) => r.setup === 'ufc_fav' && confirmed(r));
  const edges = [0.5, 0.6, 0.7, 0.8, 1.01];
  const buckets = edges.slice(0, -1).map((lo, i) => { const x = done.filter((r) => r.entry >= lo && r.entry < edges[i + 1]); return { lo, hi: Math.min(1, edges[i + 1]), n: x.length, won: x.filter((r) => r.exit === 1).length, avg: x.length ? r3(x.reduce((s, r) => s + r.entry, 0) / x.length) : null }; });
  // The two-favourite roll, as a rule fixed before any result is known: on each card, the two favourites taken at the
  // highest prices ARE the pair. They are chosen from every favourite the engine opened on that card, whatever became
  // of it, and never replaced afterwards. If either of the two has no plain win-or-lose result (still open, void, no
  // contest, a draw paid at a set amount, or opened from an input later corrected), the card has no roll: it is counted
  // in `skipped`, not rolled with whichever two happened to finish. Choosing from the settled ones only let a void 92c
  // favourite drop out and two cheaper winners take its place, for +96.8%.
  const cardKey = (r) => { let c = null; try { c = r.ctx ? (typeof r.ctx === 'string' ? JSON.parse(r.ctx) : r.ctx).card : null; } catch (e) { c = null; } return c; };
  const cards = {}; for (const r of rows) { if (r.setup !== 'ufc_fav' || num(r.entry) === null) continue; const c = cardKey(r); if (c) (cards[c] = cards[c] || []).push(r); }
  let n = 0; let hit = 0; let ret = 0; let pay = 0; let skipped = 0;
  const binary = confirmed;
  // The pair is only final once the card is: a later bout can still open at a higher price. So a card with a favourite
  // still open, or whose date (from its code, 26DEC28) is not yet a day and a half behind us, waits.
  const MONTHS = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
  const cardDay = (c) => { const m = /^(\d{2})([A-Z]{3})(\d{2})$/.exec(String(c)); return m && MONTHS[m[2]] !== undefined ? Date.UTC(2000 + Number(m[1]), MONTHS[m[2]], Number(m[3])) / 1000 : null; };
  for (const [card, list] of Object.entries(cards)) {
    if (list.some((r) => r.status === 'open')) { skipped++; continue; }
    if (num(now) !== null && cardDay(card) !== null && now < cardDay(card) + 36 * 3600) { skipped++; continue; }
    if (list.length < 2) continue; const two = list.slice().sort((x, y) => y.entry - x.entry || (x.t || 0) - (y.t || 0) || (String(x.id) < String(y.id) ? -1 : 1)).slice(0, 2);
    if (!binary(two[0]) || !binary(two[1])) { skipped++; continue; }
    const fmOf = (r) => { let c = r.ctx; if (typeof c === 'string') { try { c = JSON.parse(c); } catch (e) { c = null; } } return core.feeMult(c && num(c.fm)); };
    const cost = (r) => r.entry + core.FEES.taker * fmOf(r) * r.entry * (1 - r.entry); const payout = 1 / (cost(two[0]) * cost(two[1])); // $1 rolled through both, fees in
    n++; pay += payout; if (two[0].exit === 1 && two[1].exit === 1) { hit++; ret += payout - 1; } else ret -= 1;
  }
  return { fights: done.length, won: done.filter((r) => r.exit === 1).length, buckets, roll: { cards: n, hit, skipped, avgPayout: n ? r2(pay / n) : null, avgReturn: n ? r3(ret / n) : null, rule: 'The two highest-priced favourites opened on a card, fixed at entry. A card where either has no win-or-lose result is skipped.' } };
}

// Which set a tennis match is in (1, 2 or 3), from every source that says: the scoreboard's list of sets (a finished
// set counts even before the next one is listed), the state, and Kalshi's own set markets. The highest wins. The stop
// "out when this set ends" used to count scoreboard rows only, so it never came when the scoreboard listed the
// finished set alone, or was missing altogether.
export function setNow(m) {
  if (!m) return null; let n = 0;
  const done = (s) => Array.isArray(s) && num(s[0]) !== null && num(s[1]) !== null && ((Math.max(s[0], s[1]) >= 6 && Math.abs(s[0] - s[1]) >= 2) || Math.max(s[0], s[1]) >= 7);
  const sets = m.pm && Array.isArray(m.pm.sets) ? m.pm.sets : null;
  if (sets && sets.length) { const fin = sets.filter(done).length; n = Math.max(n, sets.length, fin + 1); }
  if (m.state === 'set2') n = Math.max(n, 2); if (m.state === 'decider') n = Math.max(n, 3);
  if (m.set1 && m.set1.winner) n = Math.max(n, 2); if (m.set2 && m.set2.winner) n = Math.max(n, 3);
  return n || null;
}
// Tennis, after the first set: the live model against the price to buy. One look per set.
export function tennisSignals(m, now, skipped) {
  const out = []; if (!m || !m.live || num(m.live.a) === null || !m.pm || !m.pm.sets || (m.state !== 'set2' && m.state !== 'decider')) return out;
  // The estimate moves by ten points or more with the server and the point score. Without both, and without a score
  // read in the last two and a half minutes, an apparent gap can be the wrong way round, so nothing is opened.
  if (!m.live.known || !num(m.live.at) || now - m.live.at > 150) return out;
  const nSets = setNow(m);
  for (const k of ['a', 'b']) {
    const fair = k === 'a' ? m.live.a : 1 - m.live.a; const ask = num(m[k].ask); if (ask === null || ask <= 0.05 || ask >= 0.93) continue;
    // This is a candidate count, not a claim it would have passed after fees.
    if (m.fm === null) { if (skipped && fair - ask >= 0.06) skipped(1); continue; }
    const fm = core.feeMult(num(m.fm)); const fee = core.FEES.taker * fm * ask * (1 - ask);
    if (fair - ask - fee < 0.06) continue;
    const target = r2(fair - 0.01); if (target < ask + 0.03) continue;
    out.push({ id: 'tennis_reprice|' + m.event + '|' + nSets, setup: 'tennis_reprice', lg: 'tennis', event: m.event, side: k, name: m[k].name, ticker: m[k].ticker || null, title: m.a.name + ' v ' + m.b.name, url: '/#m=' + m.event,
      entry: ask, quote: { bid: num(m[k].bid), ask, askSize: m[k].askSize }, model: r3(fair), target, deadline: exitBy('tennis_reprice', now), t: now, ctx: Object.assign({ sets: nSets }, fm !== 1 ? { fm } : {}),
      why: m[k].name + ' cost ' + cents(ask) + ' in set ' + nSets + '. Live model says ' + Math.round(fair * 100) + '%. Plan: sell at ' + cents(target) + ', out when this set ends or after 45 minutes.' });
  }
  return out;
}

// What one contract made or lost, in cents, after Kalshi's fees. Whale adds are on Polymarket and carry no fee here.
export function netCents(sig, status, exit) {
  if (num(sig.entry) === null || num(exit) === null) return null;
  if (sig.setup === 'whale_add') return Math.round((exit - sig.entry) * 1000) / 10;
  // The fee schedule is the one in assets/core.js (FEES, dated), times the series' own multiplier when the trade
  // carries one (ctx.fm). Per contract and unrounded: Kalshi rounds the fee up to the cent per ORDER, so one contract
  // bought on its own costs more than this, and a real fill should be costed with core.takerFee for its own size.
  let c = sig.ctx; if (typeof c === 'string') { try { c = JSON.parse(c); } catch (e) { c = null; } }
  const fm = core.feeMult(c && num(c.fm)); const T = core.FEES.taker * 100 * fm; const M = core.FEES.maker * 100 * fm;
  const feeIn = T * sig.entry * (1 - sig.entry);
  const feeOut = status === 'settled' ? 0 : (status === 'target' ? M : T) * exit * (1 - exit); // a resting sell at the target pays the smaller fee
  return Math.round(((exit - sig.entry) * 100 - feeIn - feeOut) * 10) / 10;
}

// How long after a sample or a deadline falls due a quote still counts as "the price at that time".
export const SAMPLE_TOL = 90;
// One open paper trade against a quote. Returns what to store, and whether it is finished.
// q: { bid, ask, size, at, state, behind, sets, result, settle } or null when there is no quote. `at` is when the quote
// was true, in seconds: the source's time when it gives one, otherwise when we received it.
//
// Three rules keep the record honest:
//  1. A sale needs a real bid: above zero, with size behind it, not above the ask, and fresh. An ask with no bid is not
//     a zero-cent sale, it is no sale.
//  2. A 5 or 15 minute sample, and a timed exit, are taken only from a quote seen within SAMPLE_TOL seconds of when they
//     fell due. A quote from minute 20 is never written down as the minute-15 price: the sample is marked missed instead,
//     and a timed exit with no quote in its window ends as 'missed' with no result.
//  3. A quote from after the deadline can never count as reaching the target.
// The exchange's own result always wins, including a zero payout and a draw's fixed amount.
// opt.expiryOnly: nobody was asked about this market this run. Nothing can be sampled or sold, but time still passes:
// a sample or exit whose window has closed is marked missed. A hold-to-result trade is never thrown out on such a run.
export function manage(sig, q, now, opt) {
  const up = {}; const expiryOnly = !!(opt && opt.expiryOnly); if (expiryOnly) q = null; const done = (status, exit) => Object.assign(up, { status, exit, exit_t: now, net: exit === null ? null : netCents(sig, status, exit) });
  const age = now - sig.t; const ctx = sig.ctx || {};
  // A result only counts when the exchange has confirmed it. A 97¢ bid or a vanished quote proves nothing.
  if (q && (q.result === 'yes' || q.result === 'no')) return done('settled', q.result === 'yes' ? 1 : 0);
  if (q && q.result === 'scalar' && num(q.settle) !== null) return done('settled', q.settle); // a draw or no contest: the exchange pays a set amount, usually 50¢
  const at = q && num(q.at) !== null ? q.at : now;
  // A quote read BEFORE the trade was opened is not an observation of the trade. It cannot fill a sample, reach the
  // target or close anything: it is treated as no quote, and the window it would have filled is left to be recorded
  // as missed. (A bid from before the entry was booked as the target being hit.)
  const sell = q && at < sig.t ? { ok: false, why: 'before' } : q ? core.sellable({ bid: q.bid, ask: q.ask, size: q.size, at }, now, SAMPLE_TOL) : { ok: false, why: 'missing' };
  // A bid whose size is not known is a mark, not a sale: it moves "last", the high and the low, and nothing else. Every
  // price that is booked (a sample, a target, a stop, a timed exit) needs contracts known to be behind it. The one
  // exception is a whale add, which follows Polymarket's price and is reported as a mark-out.
  const sized = !!q && (num(q.size) !== null || !!(SETUPS[sig.setup] && SETUPS[sig.setup].mark)); const fill = sell.ok && sized;
  const miss = String(sig.miss || '').split(',').filter(Boolean); const addMiss = (k) => { if (miss.indexOf(k) < 0) { miss.push(k); up.miss = miss.join(','); } };
  for (const [k, due] of [['m5', 300], ['m15', 900]]) {
    if (num(sig[k]) !== null || miss.indexOf(k) >= 0) continue; const dueT = sig.t + due;
    if (sell.ok && sized && at >= dueT && at <= dueT + SAMPLE_TOL) { up[k] = sell.bid; up[k + '_t'] = at; }
    else if (now > dueT + SAMPLE_TOL) addMiss(k); // nobody looked in time: say so, do not fill it in later
  }
  const inLife = !sig.deadline || at <= sig.deadline;
  // The plan's own way out: the score gap it named (maxBehind), or the set it was for ending (sets). That is a fact about
  // the game, not about the order book, so it is recorded the minute it is seen (stop_t, with why in stop) whether or not
  // anyone is bidding. From then on the target can no longer be hit. The trade leaves at the first bid with size behind
  // it inside STOP_WINDOW, or is closed as missed. Before this, a stop reached with no bid was simply forgotten, and a
  // later rally was booked as the target: -20.2c became +10.1c.
  // The score has its own time (scoreAt), which is not the quote's: the bid can come from Kalshi seconds ago while the
  // score beside it is the scoreboard's from a minute before. A score read BEFORE the trade was opened is not something
  // that happened to the trade, and stops nothing. (A 20-point deficit from ten seconds before the entry, paired with
  // a fresh bid, stopped a trade the minute after it opened.)
  let stopT = num(sig.stop_t); let stopWhy = sig.stop || null; const scoreAt = q && num(q.scoreAt) !== null ? q.scoreAt : at;
  if (stopT === null && q && inLife && scoreAt >= sig.t) {
    const why = ctx.maxBehind && num(q.behind) !== null && q.behind >= ctx.maxBehind ? 'behind' : ctx.sets && num(q.sets) !== null && q.sets > ctx.sets ? 'set' : null;
    if (why) { stopT = Math.min(now, at, scoreAt); stopWhy = why; up.stop_t = stopT; up.stop = why; } // when the score that triggered it was read
  }
  if (sell.ok) {
    const bid = sell.bid;
    if (num(sig.last) === null || Math.abs(bid - sig.last) >= 0.01) up.last = bid;
    if (inLife) {
      if (num(sig.hi) === null || bid > sig.hi) up.hi = bid;
      if (num(sig.lo) === null || bid < sig.lo) up.lo = bid;
    }
    if (stopT !== null) { if (fill && at >= stopT && at <= stopT + STOP_WINDOW) return done(stopWhy === 'set' ? 'deadline' : 'invalid', bid); }
    else {
      if (inLife && fill && num(sig.target) !== null && bid >= sig.target - 1e-9) return done('target', sig.target);
      if (fill && sig.deadline && at >= sig.deadline && at <= sig.deadline + SAMPLE_TOL) return done('deadline', bid);
    }
  }
  if (stopT !== null && now > stopT + STOP_WINDOW) { addMiss('stop:' + (sell.ok ? (sized ? 'late' : 'nosize') : sell.why)); return done('missed', null); }
  if (sig.deadline && now > sig.deadline + SAMPLE_TOL) { // the exit window has closed without a price that could be sold into
    addMiss('exit:' + (sell.ok ? (sized ? 'late' : 'nosize') : sell.why)); return done('missed', null);
  }
  // A hold-to-result trade with no quote and no confirmed result waits. It is thrown out only after three days without an answer.
  if (!expiryOnly && !sig.deadline && (!q || (num(q.bid) === null && num(q.ask) === null)) && age > 3 * 86400) return done('void', null);
  return up;
}

// What the numbers on the scoreboard do and do not include. Shown with it, so nobody has to guess.
export const REPORT = {
  model: core.MODEL_VERSION,
  fees: 'Kalshi paper trades are net of fees: 7% of p(1-p) a contract to buy, the same to sell at the market, a quarter of that for a resting sale at the target, nothing at settlement.',
  whales: 'Whale figures are gross: the Polymarket price an hour after the add against the price when we saw it. No fee, spread or slippage is taken off, and we see the add up to five minutes after it happens.',
  won: 'won counts trades that made money after fees. It is not the number of targets reached: a target can be reached at a loss once both fees are paid (out.targetLost).',
  policies: 'Void, missed and corrected (excluded) trades are never scored. A two-favourite roll uses the pair fixed at entry and is skipped when either leg has no win-or-lose result. A market quoted in fractions of a cent is shown as quoted and never filled in as a whole-cent price. Fees are the dated schedule in assets/core.js times the series multiplier.',
  evidence: 'Paper trades on synthetic fills, small samples, no held-out test. They show what the rules did, not that the rules are profitable.',
  outcomes: 'target: sold at the plan\'s price. settled: held to the exchange\'s result. timeout: time ran out and it was sold at the bid. cancelled: the plan\'s own stop. missed: no sellable quote in the exit window, so no result. void: never priced. Missed and void trades are left out of every average.',
};
const SCORED = (r) => r.status !== 'open' && r.status !== 'void' && r.status !== 'missed' && num(r.net) !== null;
// The scoreboard: how each setup has done on closed paper trades, with every kind of ending counted on its own.
export function summarize(rows) {
  // won counts trades that MADE money after fees (net above zero), whatever way they ended. It used to count every
  // target reached, and a target two cents above a 42c entry is reached at a loss of 0.1c once both fees are paid.
  // How a trade ended is counted separately in out (target, settled, timeout...), and targetLost says how many of the
  // targets reached were not profitable.
  const blank = (k) => ({ setup: k, open: 0, n: 0, won: 0, lost: 0, flat: 0, net: 0, best: null, worst: null, m15: 0, m15n: 0, m5n: 0, from: null, to: null,
    out: { target: 0, targetLost: 0, settledWon: 0, settledLost: 0, settledOther: 0, timeoutUp: 0, timeoutDown: 0, cancelled: 0, missed: 0, void: 0, flagged: 0 }, samples: { m5Missed: 0, m15Missed: 0 } });
  const by = {};
  for (const r of rows) {
    const s = by[r.setup] = by[r.setup] || blank(r.setup); const miss = String(r.miss || '');
    if (/(^|,)m5(,|$)/.test(miss)) s.samples.m5Missed++; if (/(^|,)m15(,|$)/.test(miss)) s.samples.m15Missed++;
    // One classification (core.outcome), the same one the phase table and the list of trades use.
    const o = core.outcome(r);
    if (o.kind === 'excluded') { s.out.flagged++; continue; } // opened from an input later found to be wrong (see the pregame table): shown, never scored
    if (o.kind === 'open') { s.open++; continue; }
    if (o.kind === 'void') { s.out.void++; continue; }
    if (o.kind === 'missed') { s.out.missed++; continue; }
    if (o.kind === 'unconfirmed') { s.out.unconfirmed = (s.out.unconfirmed || 0) + 1; continue; } // settled, and Kalshi has not been heard to confirm it: shown as a count, in no score (core.outcome)
    if (o.result === 'none') continue;
    s.n++; s.net += r.net; if (num(r.t) !== null) { s.from = s.from === null ? r.t : Math.min(s.from, r.t); const e = num(r.exit_t) !== null ? r.exit_t : r.t; s.to = s.to === null ? e : Math.max(s.to, e); }
    if (o.result === 'won') s.won++; else if (o.result === 'lost') s.lost++; else s.flat++;
    s.best = s.best === null ? r.net : Math.max(s.best, r.net); s.worst = s.worst === null ? r.net : Math.min(s.worst, r.net);
    if (o.kind === 'target') { s.out.target++; if (o.result !== 'won') s.out.targetLost++; }
    else if (o.kind === 'settledWon') s.out.settledWon++; else if (o.kind === 'settledLost') s.out.settledLost++; else if (o.kind === 'settledOther') s.out.settledOther++;
    else if (o.kind === 'cancelled') s.out.cancelled++;
    else if (o.result === 'won') s.out.timeoutUp++; else s.out.timeoutDown++;
    if (num(r.m5) !== null) s.m5n++;
    if (num(r.m15) !== null && num(r.entry) !== null) { s.m15 += (r.m15 - r.entry) * 100; s.m15n++; }
  }
  return Object.keys(SETUPS).map((k) => by[k] || blank(k)).map((s) => {
    const S = SETUPS[s.setup] || {}; // "no record yet" stops being true the moment there is one
    const basis = s.n ? String(S.basis || '').replace(/\s*New setup with no record yet\.\s*/g, ' ').trim() : S.basis || '';
    return { setup: s.setup, label: S.label || s.setup, basis, research: !S.push, gross: !!S.mark /* a mark-out: no fee, spread or slippage taken off (wallet adds) */, open: s.open, n: s.n, won: s.won, lost: s.lost, flat: s.flat, best: s.best, worst: s.worst, avg: s.n ? Math.round(s.net / s.n * 10) / 10 : null, total: Math.round(s.net * 10) / 10,
      m15: s.m15n ? Math.round(s.m15 / s.m15n * 10) / 10 : null, m15n: s.m15n, out: s.out, samples: s.samples, from: s.from, to: s.to };
  });
}

// The money tests split by when they fired (before the start, or which period), with the average price paid, so a
// result can be read against its price. won uses the same classification as the scoreboard (made money after fees):
// it used to count only exit === 1, so a timed sale at +6.6c was a win in one table and not in the other.
export function phases(rows) {
  const ph = {};
  for (const r of rows) {
    if (!/_flow/.test(r.setup)) continue; const o = core.outcome(r); if (o.result === 'none') continue;
    let c = null; try { c = r.ctx ? (typeof r.ctx === 'string' ? JSON.parse(r.ctx) : r.ctx) : null; } catch (e) { c = null; }
    const k = r.setup + '|' + (c && c.phase === 'pre' ? 'before start' : 'in play'); const x = ph[k] = ph[k] || { n: 0, won: 0, lost: 0, net: 0, entry: 0, events: {} };
    x.n++; x.net += r.net; x.entry += r.entry; if (o.result === 'won') x.won++; else if (o.result === 'lost') x.lost++; x.events[r.event] = 1;
  }
  return Object.keys(ph).sort().map((k) => ({ test: k, n: ph[k].n, games: Object.keys(ph[k].events).length, won: ph[k].won, lost: ph[k].lost, avg: Math.round(ph[k].net / ph[k].n * 10) / 10, avgEntry: Math.round(ph[k].entry / ph[k].n * 100) / 100 }));
}

// Whale grades: does the price move the whale's way in the hour after we see the add? Small samples are pulled toward that category's average.
export function whaleGrades(rows) {
  const closed = rows.filter((r) => r.setup === 'whale_add' && SCORED(r)); // void and missed trades never count, here or in the split below
  const cat = {}; for (const r of closed) { const c = cat[r.lg] = cat[r.lg] || { n: 0, sum: 0 }; c.n++; c.sum += r.net; }
  const by = {}; for (const r of closed) { const k = r.name + '|' + r.lg; const w = by[k] = by[k] || { whale: r.name, cat: r.lg, n: 0, sum: 0 }; w.n++; w.sum += r.net; }
  const K = 10; // an add counts fully only after about ten of them
  const r1 = (x) => Math.round(x * 10) / 10; const ctxOf = (r) => { try { return r.ctx ? (typeof r.ctx === 'string' ? JSON.parse(r.ctx) : r.ctx) : {}; } catch (e) { return {}; } };
  // Markouts: where the price stood 5 and 15 minutes after the add, against the price when we saw it. Before fees.
  // Effective count: one $2M bet beside nine $20k bets is closer to one bet than ten, so (sum of stakes) squared over (sum of squared stakes).
  for (const r of closed) {
    const w = by[r.name + '|' + r.lg]; const c = ctxOf(r);
    for (const k of ['m5', 'm15']) if (num(r[k]) !== null && num(r.entry) !== null) { w[k] = (w[k] || 0) + (r[k] - r.entry) * 100; w[k + 'n'] = (w[k + 'n'] || 0) + 1; }
    if (num(c.usd) !== null && c.usd > 0) { w.s1 = (w.s1 || 0) + c.usd; w.s2 = (w.s2 || 0) + c.usd * c.usd; }
    if (c.mm) w.maker = c.mm;
  }
  return Object.values(by).map((w) => { const base = cat[w.cat].sum / cat[w.cat].n; return { whale: w.whale, cat: w.cat, n: w.n, avg: r1(w.sum / w.n), grade: r1((w.sum + K * base) / (w.n + K)),
    m5: w.m5n ? r1(w.m5 / w.m5n) : null, m15: w.m15n ? r1(w.m15 / w.m15n) : null, gross: true, effN: w.s2 ? r1(w.s1 * w.s1 / w.s2) : null, maker: w.maker || null }; })
    .sort((x, y) => y.grade - x.grade);
}

// Does the market-maker label earn its keep? The same one-hour test, split by whether the wallet was flagged when it bought.
export function whaleSplit(rows) {
  const out = {};
  for (const r of rows) {
    if (r.setup !== 'whale_add' || !SCORED(r)) continue;
    let c = {}; try { c = r.ctx ? (typeof r.ctx === 'string' ? JSON.parse(r.ctx) : r.ctx) : {}; } catch (e) { c = {}; }
    const k = c.mm === undefined ? 'before the label existed' : c.mm ? 'flagged: ' + c.mm : 'not flagged'; const o = out[k] = out[k] || { n: 0, net: 0, m15: 0, m15n: 0 };
    o.n++; o.net += r.net; if (num(r.m15) !== null && num(r.entry) !== null) { o.m15 += (r.m15 - r.entry) * 100; o.m15n++; }
  }
  return Object.keys(out).map((k) => ({ group: k, n: out[k].n, avg: Math.round(out[k].net / out[k].n * 10) / 10, m15: out[k].m15n ? Math.round(out[k].m15 / out[k].m15n * 10) / 10 : null }));
}
