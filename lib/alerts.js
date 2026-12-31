// Big adds: a tracked whale bought into one of its winning categories recently and now holds
// a large stake in that market. Used by /api/alerts (the app polls it every minute) and by
// scripts/whale-alerts.js.
const { getJson, qs, cached, chain } = require('./kalshi');
const W = require('./whales.json');
const core = require('../assets/core.js');
const DATA = 'https://data-api.polymarket.com/v2';
const UA = 'Mozilla/5.0 (compatible; court-edge/1.0)';
const get = (path, params, budget) => getJson(DATA + path + qs(params), Object.assign({ label: 'Polymarket', ua: UA, timeout: 9000, tries: 3 }, budget ? { budget } : {}));
const catOf = (slug) => W.prefix[String(slug || '').split('-')[0]] || 'Other';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const GENERIC = new Set(['yes', 'no', 'over', 'under']);
// One buy is not the whole bet. This adds up everything the wallet holds that the same winner settles:
// shares that pay if this side wins, and shares that pay if it does not. A buy smaller than what is held
// against it is a hedge, and the wallet's real position is on the other side.
// "Will X win the title?" is the same bet as a match only when that match decides the title. Nothing in a wallet's
// positions says so outright, so three things all have to hold before the two are added together, and anything short
// of that leaves the title market out as a different bet:
//   1. the wallet's book has that title market for BOTH teams, under the same title;
//   2. the two Yes prices add up to about one (nobody else is left in it);
//   3. the title is dated, and its year is the year of this match (read from the match's own slug, ...-2026-12-28).
// Without the third, two 2028 championship futures that happened to sit at 50c each turned a 2026 game book round.
// A title with no year in it, or a match whose date is not known, proves nothing and is not netted.
//   4. the match is the WHOLE of what the title turns on: one match that ends it. A single game of a best-of-seven
//      is not. Denver can win Game 1 and lose the series, so "Will Denver win the 2026 Western Conference Finals?"
//      is a different bet from "Denver vs Oklahoma City (Game 1)" even when both teams' series prices add up to one
//      and the year matches. Two such contracts at 50c turned a Game 1 book round from Denver to Oklahoma City and
//      hid a $20k Denver buy. A game says so in its title ("Game 1") or by its league: NBA, NHL, MLB and WNBA titles
//      are settled by series, never by one dated game.
const SERIES_LEAGUES = new Set(['nba', 'nhl', 'mlb', 'wnba']);
const oneOfSeveral = (slug, title) => /\bgame\s*\d/i.test(String(title || '')) || (SERIES_LEAGUES.has(String(slug || '').split('-')[0].toLowerCase()) && /(20\d\d)-\d\d-\d\d$/.test(String(slug || '')));
const yearsIn = (text) => { const out = new Set(); for (const m of String(text || '').matchAll(/(20\d\d)(?:\s*[-\u2013/]\s*(\d\d))?/g)) { out.add(Number(m[1])); if (m[2]) out.add(Math.floor(Number(m[1]) / 100) * 100 + Number(m[2])); } return out; };
const slugYear = (slug) => { const m = /(20\d\d)-\d\d-\d\d$/.exec(String(slug || '')); return m ? Number(m[1]) : null; };
function decidedTitles(list, teamA, teamB, matchSlug, matchTitle) {
  const A = norm(teamA); const B = norm(teamB); const seen = {}; const year = slugYear(matchSlug); if (!A || !B || year === null) return new Set();
  if (oneOfSeveral(matchSlug, matchTitle)) return new Set(); // one game of a series settles no title (rule 4)
  for (const q of list || []) {
    if (q.status !== 'OPEN') continue; const m = /^will (.+?) win (.+?)\??$/i.exec(q.title || ''); const out = norm(q.outcome); if (!m || (out !== 'yes' && out !== 'no')) continue;
    if (!yearsIn(q.title).has(year)) continue; // undated, or dated for another season
    const subj = norm(m[1]); const which = subj === A || subj.endsWith(' ' + A) ? 'a' : subj === B || subj.endsWith(' ' + B) ? 'b' : null; if (!which) continue;
    // A leg with no price cannot be tested by rule 2. It is remembered as "there, unpriced" rather than passed over:
    // a title the book has for both teams, with a price missing, may be this match's own bet or may not, and nothing
    // here can say which. Those titles are listed on the answer as `unsure` (see netExposure and seriesBook).
    const key = norm(m[2]); const has = q.current_price !== undefined && q.current_price !== null && q.current_price !== '' && Number.isFinite(Number(q.current_price)); const price = Number(q.current_price);
    seen[key] = seen[key] || {}; if (!has) { if (typeof seen[key][which] !== 'number') seen[key][which] = null; continue; }
    seen[key][which] = out === 'yes' ? price : 1 - price;
  }
  const done = new Set(Object.keys(seen).filter((k) => typeof seen[k].a === 'number' && typeof seen[k].b === 'number' && Math.abs(seen[k].a + seen[k].b - 1) <= 0.08));
  done.unsure = new Set(Object.keys(seen).filter((k) => 'a' in seen[k] && 'b' in seen[k] && (seen[k].a === null || seen[k].b === null)));
  return done;
}
const titleOf = (q) => { const m = /^will (.+?) win (.+?)\??$/i.exec(q.title || ''); return m ? norm(m[2]) : null; };
// A number that is there. '' and null are not zero, and neither is a field that was never sent.
const given = (v) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v));
// Shares that cannot be counted and cannot be dismissed: a row with no status at all, or one that holds a share or
// more (or an amount nobody gave) under a status this code does not know (PENDING, say). A row that says it is
// finished (CLOSED, REDEEMABLE: the two words the source uses for a position that is over) is finished, whatever is
// left on it. heldIn already refuses an answer with an unknown status in it. The long list of holdings did not:
// 300,000 opposing shares listed there under PENDING were passed over, and the wallet went out as a clean buy of
// the other side.
const DONE = { CLOSED: 1, REDEEMABLE: 1 };
const odd = (q) => q.status !== 'OPEN' && (typeof q.status !== 'string' || !q.status || (!DONE[q.status] && (!given(q.current_size) || Number(q.current_size) >= core.WALLET_DUST)));
function netExposure(p, all) {
  const side = norm(p.outcome); if (!side || GENERIC.has(side)) return null;
  const opp = norm(p.opposite_outcome); const here = given(p.current_price) ? Number(p.current_price) : NaN;
  let f = 0; let a = 0; const legs = []; const decided = decidedTitles(all, side, opp, p.event_slug || p.slug || null, p.title);
  // unsure: a leg that could be on the other side of this position and cannot be placed, because its size or its
  // price was not given. It used to be skipped, which reads as "nothing held against it". With one of these the lean
  // is 'unknown': the two totals are what could be counted, not the position.
  const unsure = [];
  for (const q of all || []) {
    if (!q) continue;
    const same = q.condition_id === p.condition_id;
    if (same && odd(q)) { unsure.push({ title: q.title, outcome: q.outcome, why: 'status' }); continue; }
    if (same && q.status !== 'OPEN') continue; // a leg of this market that is closed out, with nothing left in it
    if (!same && q.status !== 'OPEN' && !odd(q)) continue;
    if (same && !given(q.current_size)) { unsure.push({ title: q.title, outcome: q.outcome, why: 'size' }); continue; } // the other outcome of this very market, held in an amount nobody gave
    const sized = given(q.current_size); const sh = sized ? Number(q.current_size) : 0;
    let dir = 0; const out = norm(q.outcome);
    if (same) { if (!(sh >= 1)) continue; dir = Number(q.outcome_index) === Number(p.outcome_index) ? 1 : -1; }
    else {
      const tk = titleOf(q); const maybe = !!(decided.unsure && decided.unsure.has(tk));
      if (!decided.has(tk) && !maybe) continue; // a title this match is not shown to decide: a different bet, left out
      // "Will X win the title?" counts only when this match decides it: the title price sits next to the match price.
      const m = /^will (.+?) win /i.exec(q.title || ''); const subj = m ? norm(m[1]) : null; if (!subj || (out !== 'yes' && out !== 'no')) continue;
      const isSide = subj === side || subj.endsWith(' ' + side); const isOpp = opp && (subj === opp || subj.endsWith(' ' + opp));
      if (!isSide && !isOpp) continue;
      if (q.status !== 'OPEN') { unsure.push({ title: q.title, outcome: q.outcome, why: 'status' }); continue; } // (odd, above: shares in a title this match decides, under a status that is not OPEN)
      if (!sized) { unsure.push({ title: q.title, outcome: q.outcome, why: 'size' }); continue; } // ...or held in an amount nobody gave: it was passed over as "no shares"
      if (!(sh >= 1)) continue;
      if (maybe) { unsure.push({ title: q.title, outcome: q.outcome, why: 'price' }); continue; } // held for both teams, a price missing: it may be this match's own bet
      // Whether this title sits next to the match is a comparison of two prices. With either missing there is no
      // comparison: compared with "not a number" the leg was silently dropped.
      if (!given(q.current_price) || !Number.isFinite(here)) { unsure.push({ title: q.title, outcome: q.outcome, why: 'price' }); continue; }
      const yes = out === 'yes' ? Number(q.current_price) : 1 - Number(q.current_price);
      if (isSide && Math.abs(yes - here) <= 0.12) dir = out === 'yes' ? 1 : -1;
      else if (isOpp && Math.abs(yes - (1 - here)) <= 0.12 && out === 'yes') dir = -1;
    }
    if (!dir) continue; if (dir > 0) f += sh; else a += sh;
    if (dir < 0 || q.condition_id !== p.condition_id) legs.push({ title: q.title, outcome: q.outcome, shares: Math.round(sh), dir });
  }
  const out = { for: Math.round(f), against: Math.round(a), lean: unsure.length ? 'unknown' : a > f ? 'against' : a >= 0.5 * f ? 'hedged' : 'for', legs: legs.sort((x, y) => y.shares - x.shares).slice(0, 4) };
  if (unsure.length) out.unsure = unsure.slice(0, 4);
  return out;
}

// One wallet's whole position on one match, read the same way from either side: what it is paid if each team wins.
// Counts only markets the series winner settles: the match market itself, and "Will X win the title?" when this match decides it.
// Single games, handicaps and totals are different bets and stay out.
function seriesBook(all, eventSlug) {
  const open = (all || []).filter((q) => q && q.status === 'OPEN' && Number(q.current_size) >= 1);
  // The match's own market is the one tagged with the match on both counts, and any row that shares that market's
  // condition is the same market, whatever its tags say or leave out. The other outcome of the market, listed with
  // no slug or no event, was read as some other bet: a larger holding against a purchase went uncounted and the
  // purchase was sent as the wallet's whole position, with nothing on the other side.
  const tagged = (q) => q.event_slug === eventSlug && q.slug === eventSlug; const cid = (q) => (q.condition_id === undefined || q.condition_id === null ? null : q.condition_id);
  const conds = new Set(); for (const q of all || []) if (q && tagged(q) && cid(q) !== null) conds.add(cid(q));
  const isMain = (q) => tagged(q) || (cid(q) !== null && conds.has(cid(q)));
  // Which side is listed first can change every poll. Prefer a priced leg.
  const ranked = q => (tagged(q) ? 2 : 0) + (given(q.current_price) && +q.current_price >= 0 && +q.current_price <= 1 ? 1 : 0);
  const main = open.filter(isMain).sort((x, y) => ranked(y) - ranked(x)); if (!eventSlug || !main.length || !tagged(main[0])) return null;
  // unsure: something on this match that may be part of the position and cannot be counted. A row of the match's own
  // market with no status or no size (an open holding of unknown size is not "under one share"), or a title leg with
  // no price to place it by. A book with one of these has no lead that can be relied on.
  const unsure = [];
  for (const q of all || []) { if (!q || !isMain(q)) continue;
    if (typeof q.status !== 'string' || !q.status) unsure.push('status'); else if (q.status === 'OPEN' && !given(q.current_size)) unsure.push('size'); else if (odd(q)) unsure.push('status'); }
  const A = main[0].outcome; const B = main[0].opposite_outcome; if (!A || !B || GENERIC.has(norm(A))) return null;
  const p0 = main[0].current_price === undefined || main[0].current_price === null || main[0].current_price === '' ? NaN : Number(main[0].current_price);
  if (!Number.isFinite(p0) || p0 < 0 || p0 > 1) return null; // no price for the match itself: which side-titles it decides cannot be told (every comparison with "not a number" is false, so all of them used to be let in)
  const price = { [A]: p0, [B]: 1 - p0 };
  const pay = { [A]: 0, [B]: 0 }; const cost = { [A]: 0, [B]: 0 }; const costKnown = { [A]: true, [B]: true }; const legs = [];
  // (what a side cost is known only when every leg on it says what it was bought at: a leg with no average price used to add nothing, and the stake came out low)
  const put = (team, q) => { const sh = Number(q.current_size); pay[team] += sh; if (given(q.avg_price)) cost[team] += sh * Number(q.avg_price); else costKnown[team] = false; legs.push({ team, title: q.title, outcome: q.outcome, shares: Math.round(sh) }); };
  const decided = decidedTitles(open, A, B, eventSlug, main[0].title);
  // (a title this match decides, held for one of the two teams under a status that is not OPEN: the same unknown)
  for (const q of all || []) { if (!q || q.event_slug === eventSlug || isMain(q) || q.status === 'OPEN' || !odd(q)) continue; const tk0 = titleOf(q); if (!decided.has(tk0) && !(decided.unsure && decided.unsure.has(tk0))) continue;
    const m0 = /^will (.+?) win /i.exec(q.title || ''); const s0 = m0 ? norm(m0[1]) : null; if (s0 && [A, B].some((t) => s0 === norm(t) || s0.endsWith(' ' + norm(t)))) unsure.push('status'); }
  for (const q of open) {
    if (isMain(q)) { put(norm(q.outcome) === norm(A) ? A : B, q); continue; }
    if (q.event_slug === eventSlug) continue;
    const tk = titleOf(q); const maybe = !!(decided.unsure && decided.unsure.has(tk));
    if (!decided.has(tk) && !maybe) continue; // only a title this match decides (see decidedTitles)
    const m = /^will (.+?) win /i.exec(q.title || ''); const out = norm(q.outcome); if (!m || (out !== 'yes' && out !== 'no')) continue;
    const subj = norm(m[1]); const team = [A, B].find((t) => subj === norm(t) || subj.endsWith(' ' + norm(t))); if (!team) continue;
    if (maybe) { unsure.push('price'); continue; } // the book has this title for both teams and a price is missing: whether this match decides it cannot be told
    if (!given(q.current_price)) { unsure.push('price'); continue; } // no price to place it by: with "not a number" the test below let it IN, on whichever side its name was
    const yes = out === 'yes' ? Number(q.current_price) : 1 - Number(q.current_price);
    if (Math.abs(yes - price[team]) > 0.12) continue; // a title this match does not decide
    put(out === 'yes' ? team : (team === A ? B : A), q);
  }
  const lead = pay[A] >= pay[B] ? A : B; const other = lead === A ? B : A;
  const out = { a: A, b: B, lead, other, pay, cost, costKnown, price, cond: main[0].condition_id, title: main[0].title, legs: legs.sort((x, y) => y.shares - x.shares).slice(0, 6) };
  if (unsure.length) out.unsure = [...new Set(unsure)];
  return out;
}

// Is this wallet making markets rather than picking winners? A market maker's position is what other people traded
// against it, not an opinion, so its buys are not a signal. Three tells, any one is enough:
// lifetime profit under 1% of everything it has traded, merging Yes and No pairs back into cash, or buying both
// outcomes of the same market (in two or more markets) inside the window. A wallet that has lost money over its
// life on large volume is flagged too, as 'losing': not a market maker, but no reason to follow it either.
// 'maker' means it was seen merging or buying both sides; 'thin' means only the margin says so, which could also be
// a bettor near break-even. On a check of all 43 wallets (Nov 16) the thin-margin ones still trading were mostly
// also buying both sides of 5 to 29 markets a day, and two wallets above 1% were caught by hundreds of merges.
// The profit and volume figures are the ones saved when the wallet list was built, so they lag by days.
const money = (x) => (x >= 1e9 ? '$' + Math.round(x / 1e8) / 10 + 'B' : x >= 1e6 ? '$' + (x >= 1e7 ? Math.round(x / 1e6) : Math.round(x / 1e5) / 10) + 'M' : '$' + Math.round(x / 1000) + 'k');
function makerRead(w, trades, stats) {
  const why = []; const ratio = w.volume > 0 && typeof w.pnl === 'number' ? w.pnl / w.volume : null; const big = w.volume >= 20e6;
  const losing = ratio !== null && big && ratio < 0;
  if (losing) why.push('it is down ' + money(-w.pnl) + ' over its life on ' + money(w.volume) + ' traded');
  else if (ratio !== null && big && ratio < 0.01) why.push('its lifetime profit is ' + (Math.round(ratio * 1000) / 10) + '% of the ' + money(w.volume) + ' it has traded');
  if (stats.merges > 0) why.push('it merged Yes and No pairs back into cash ' + stats.merges + (stats.merges === 1 ? ' time' : ' times') + ' in the last 3 hours');
  const conds = {}; for (const b of trades || []) if (b.side === 'BUY' && Number(b.usdc_size) >= 500) (conds[b.condition_id] = conds[b.condition_id] || new Set()).add(String(b.outcome_index));
  const both = Object.values(conds).filter((s) => s.size > 1).length; if (both >= 2) why.push('it bought both sides of ' + both + ' markets in the last 3 hours');
  const is = why.length > 0; const acts = stats.merges > 0 || both >= 2; // seen doing it, not just a thin margin
  return { is, kind: !is ? null : acts ? 'maker' : losing ? 'losing' : 'thin', why, ratio: ratio === null ? null : Math.round(ratio * 1000) / 1000, fills: stats.fills || 0, merges: stats.merges || 0, both };
}

// A wallet's fills inside the window, newest first. partial says the window was NOT read to its start: the pages ran
// out, or the feed said there was more and gave no way to ask for it. Either way what follows only knows the newest
// part of the window, and an older sale could cancel a buy it can see.
async function recentBuys(wallet, cutoff, maxPages) {
  const out = []; let cursor; const stats = { merges: 0, fills: 0 }; const seen = new Set(); const clock = chain(); let bad = null; const names = new Map(); const nowS = Date.now() / 1000; const slugOf = new Map(); const noSlug = [];
  // a fill with no slug takes the slug of its condition; one whose condition nobody names cannot be placed in any sport, and the window is unread
  const placed = () => { for (const i of noSlug) { const sl = slugOf.get(out[i].condition_id); if (sl) out[i] = Object.assign({}, out[i], { slug: sl }); else bad = bad || 'unreadable'; } noSlug.length = 0; };
  for (let page = 0; page < maxPages; page++) {
    if (page && clock.out()) return { out, partial: true, why: 'time', stats }; // the pages share one time budget: out of time is a window read only in part
    const d = await get('/activity', { user: wallet, limit: 500, cursor }, clock.opts().budget);
    // An answer without a list of fills is not "no fills". It says nothing about the window, and a wallet read that
    // way has not been read: it is reported as partial, so it is neither announced from nor taken for the baseline.
    // (An error object in place of the list was read as a quiet window; the wallet was baselined on it, and a
    // two-hour-old $20k fill in the next answer was then announced as new.)
    if (!d || !Array.isArray(d.data)) return { out, partial: true, why: 'unanswered', stats };
    const rows = d.data; let older = false;
    for (let r of rows) {
      // Every row has to say when it happened, and a trade has to say which way it went, in which market and outcome,
      // and how much. One that does not is not skipped and is not read as zero: the wallet's window has not been read
      // (unreadable). A sale with no quantity was counted as selling nothing, so the buy it cancelled was announced.
      // And a fill dated after now did not happen in this window, whatever it is: the clock of one of the two sources
      // is wrong, and nothing is announced from it (future). A minute of drift between clocks is allowed.
      if (!r || typeof r !== 'object' || !Number.isFinite(Number(r.timestamp)) || r.timestamp === null || r.timestamp === '') { bad = bad || 'unreadable'; continue; }
      if (Number(r.timestamp) > nowS + 60) { bad = bad || 'future'; continue; }
      if (r.timestamp < cutoff) { older = true; continue; }
      const id = r.id || (r.transaction_hash ? r.transaction_hash + '|' + r.condition_id + '|' + r.outcome_index + '|' + r.side + '|' + r.size : null);
      if (id) { if (seen.has(id)) continue; seen.add(id); } // the feed moves while it is read: a fill on two pages is one fill
      // What KIND of row it is has to be said. A row that looks like a fill (it has a side and a size) and does not say
      // it is a trade is not skipped as "something else": it may be the sale that cancels a buy, and the window is
      // unread. (A sale with its type missing was passed over, and the buy it cancelled was announced as a $20k add.)
      if (typeof r.type !== 'string' || !r.type) { bad = bad || 'unreadable'; continue; }
      if (r.type === 'MERGE') stats.merges++;
      if (r.type === 'TRADE') {
        // (The dollars: the fill's own figure, or its size times its price when it gives a price and no dollar
        // figure. A fill with neither has no size in dollars and is unreadable.)
        const given = (v) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v));
        const n = Number(r.size); const usd = given(r.usdc_size) ? Number(r.usdc_size) : given(r.price) && given(r.size) ? Number(r.price) * n : NaN;
        const whole = (r.side === 'BUY' || r.side === 'SELL') && r.condition_id && given(r.outcome_index) && given(r.size) && n > 0 && Number.isFinite(usd) && usd >= 0;
        if (!whole) { bad = bad || 'unreadable'; continue; }
        if (!given(r.usdc_size)) r = Object.assign({}, r, { usdc_size: usd });
        // One place in a market is one outcome. Fills that call outcome 0 "Denver" and then "Oklahoma City" cannot
        // both be right, and adding them up as one side announced a $25k purchase of whichever name came first.
        const leg = r.condition_id + '|' + Number(r.outcome_index); const nm = norm(r.outcome);
        if (nm) { if (names.has(leg) && names.get(leg) !== nm) bad = bad || 'labels'; else names.set(leg, nm); }
        // Which market a fill is in is its condition. The slug only says which sport, and it is taken from any other
        // fill of the same condition when a fill does not carry its own (below). Fills are netted by condition and
        // outcome BEFORE anything is left out by sport: a sale with no slug used to be dropped as "not a sport we
        // watch", and the buy it cancelled was announced.
        if (typeof r.slug === 'string' && r.slug) slugOf.set(r.condition_id, r.slug); else noSlug.push(out.length);
        stats.fills++; out.push(r);
      }
    }
    const pg = (d && d.pagination) || {}; const next = pg.next_cursor;
    // The window has been read to its start when a row older than it turned up, or the feed says there is no more.
    // A page with nothing on it that still says there is more is NOT the start of the window: the continuation is
    // followed. (An empty page between a buy and the sale that cancelled it ended the read there, and the buy was
    // announced as an add.) The one continuation not followed is the one just sent, which goes nowhere.
    if (older || !pg.has_more) { placed(); return bad ? { out, partial: true, why: bad, stats } : { out, partial: false, stats }; }
    if (!next || next === cursor) { placed(); return { out, partial: true, why: 'cursor', stats }; }
    cursor = next;
  }
  placed(); return { out, partial: true, why: bad || 'pages', stats };
}
// The wallet's open positions, largest first, following the cursor. partial: the list is not whole.
const BOOK_PAGES = 3;
async function holdings(wallet) {
  const rows = []; let cursor; let torn = false; const clock = chain();
  for (let page = 0; page < BOOK_PAGES; page++) {
    if (page && clock.out()) return { rows, partial: true };
    const d = await get('/positions', { user: wallet, limit: 500, cursor }, clock.opts().budget);
    if (!d || !Array.isArray(d.data)) return { rows, partial: true }; // an answer with no list is not "holds nothing else": the list was not read
    // A row that is not a row (null, a string) is a holding that could not be read: it is left out, and the list is
    // no longer "everything this wallet holds".
    let bad = false; for (const r of d.data) { if (r && typeof r === 'object' && !Array.isArray(r)) rows.push(r); else bad = true; }
    if (bad) torn = true;
    const pg = (d && d.pagination) || {}; cursor = pg.next_cursor;
    if (!pg.has_more) return { rows, partial: torn };
    if (!cursor) return { rows, partial: true };
  }
  return { rows, partial: true };
}
const legKey = (q) => q.condition_id + '|' + Number(q.outcome_index);
// Two sources naming the outcome at one place in a market: they agree when either gives no name, or the names match.
const sameOutcome = (x, y) => { const a = norm(x); const b = norm(y); return !a || !b || a === b; };
// What the wallet holds in ONE market, asked for by its condition. whole is true only when the answer can be relied
// on for "what is held here, on both outcomes": a list came back, it says there is no more of it, and every row in it
// is for the market that was asked about. An answer that is cut off (more pages), is for another market, or is not a
// list at all says nothing: no stake, no "held against it", and above all no "nothing left".
async function heldIn(wallet, cond) {
  const d = await get('/positions', { user: wallet, condition: cond, limit: 50 }).catch(() => null);
  if (!d || !Array.isArray(d.data)) return { whole: false, why: 'unanswered', rows: [] };
  if (d.pagination && d.pagination.has_more) return { whole: false, why: 'more', rows: [] };
  // Every row has to be for this market: one that names another market makes the whole answer unusable. (A row that
  // names no market at all is taken as an answer to the question that was asked, which was about this market only.)
  // And every row has to say which outcome it is and carry a balance that is a number. "No size given" is not
  // "nothing held": read as zero it was announced as sold out.
  const condOf = (q) => (q.condition_id !== undefined && q.condition_id !== null ? q.condition_id : q.conditionId !== undefined && q.conditionId !== null ? q.conditionId : null);
  if (d.data.some((q) => !q || typeof q !== 'object')) return { whole: false, why: 'unanswered', rows: [] };
  if (d.data.some((q) => condOf(q) !== null && condOf(q) !== cond)) return { whole: false, why: 'other-market', rows: [] };
  if (d.data.some((q) => !Number.isFinite(Number(q.outcome_index)) || q.outcome_index === null || q.outcome_index === '' || q.current_size === undefined || q.current_size === null || q.current_size === '' || !Number.isFinite(Number(q.current_size)))) return { whole: false, why: 'no-balance', rows: [] };
  // ...and say whether it is open. Everything below picks the holding by "status is OPEN", so a row with no status
  // was passed over as if it were not there: 120,000 shares still held, announced as "sold out, nothing left".
  // ...and a balance is not below zero. A negative holding was "under a share", so a sale was announced as sold out.
  if (d.data.some((q) => Number(q.current_size) < 0)) return { whole: false, why: 'no-balance', rows: [] };
  if (d.data.some((q) => typeof q.status !== 'string' || !q.status)) return { whole: false, why: 'no-status', rows: [] };
  // ...and a row that HOLDS something has to be open. Shares under a status this code does not know (PENDING, say) are
  // neither a holding it can count nor proof there is none: 120,000 shares under PENDING were announced as "sold out",
  // and 300,000 opposing shares under it were left out of "the whole position". A row with nothing in it can have
  // any status.
  if (d.data.some((q) => q.status !== 'OPEN' && Number(q.current_size) >= core.WALLET_DUST)) return { whole: false, why: 'status', rows: [] };
  // One market, two outcomes, two different names. The same name at both places, or one place listed twice, is an
  // answer that contradicts itself, and it is not used for either side.
  const at = new Map(); const nameAt = new Map();
  for (const q of d.data) { const i = Number(q.outcome_index); const n = norm(q.outcome); if (at.has(i)) return { whole: false, why: 'twice', rows: [] }; at.set(i, q); if (n) { if (nameAt.has(n) && nameAt.get(n) !== i) return { whole: false, why: 'labels', rows: [] }; nameAt.set(n, i); } }
  return { whole: true, why: null, rows: d.data };
}

// What one wallet did in the window, per market and outcome, as four separate things, because each answers a
// different question and one was being read as another:
//   netShares  shares bought minus shares sold. The DIRECTION. Zero or less is not an add, whatever the dollars say:
//              buying 100k at 80c and selling 120k at 50c is $20k of net cash out and 20k fewer shares, and was being
//              announced as "$20k added".
//   added      what the shares it ended up with cost: net shares at its average buy price. The size of an add.
//   cut        what the shares it got rid of brought in: net shares sold at its average sale price. The size of a sale.
//   cash       dollars paid minus dollars received. Kept for the record, never used as the direction.
// What it HOLDS now is a fifth thing and comes from its positions, not from the fills.
function tally(buys, strong) {
  const by = new Map();
  // A fill belongs to its market (its condition), and a market to one category. The category is read from the slug,
  // and one fill of a market can carry a slug that reads as nothing (the same slug without its league in front):
  // it was dropped, so a sale that cancelled a purchase on the same market went unseen and the purchase was
  // announced as an add. Such a fill takes the category the market's other fills give it.
  const catOfCond = new Map(); for (const b of buys) { const c0 = catOf(b.slug); if (strong[c0] && b.condition_id !== undefined && b.condition_id !== null && !catOfCond.has(b.condition_id)) catOfCond.set(b.condition_id, c0); }
  for (const b of buys) {
    let cat = catOf(b.slug); if (!strong[cat] && catOfCond.has(b.condition_id)) cat = catOfCond.get(b.condition_id); if (!strong[cat]) continue;
    const key = b.condition_id + '|' + b.outcome_index;
    const x = by.get(key) || { cond: b.condition_id, idx: b.outcome_index, title: b.title, slug: b.slug, cat, outcome: b.outcome, usd: 0, shares: 0, sold: 0, soldShares: 0, lastSell: 0, last: 0, first: Infinity };
    if (b.side === 'SELL') { x.sold += Number(b.usdc_size || 0); x.soldShares += Number(b.size || 0); x.lastSell = Math.max(x.lastSell, b.timestamp); }
    else { x.usd += Number(b.usdc_size || 0); x.shares += Number(b.size || 0); x.last = Math.max(x.last, b.timestamp); x.first = Math.min(x.first, b.timestamp); }
    by.set(key, x);
  }
  for (const x of by.values()) {
    x.netShares = x.shares - x.soldShares; x.paid = x.shares > 0 ? x.usd / x.shares : null; x.soldAt = x.soldShares > 0 ? x.sold / x.soldShares : null; x.cash = x.usd - x.sold;
    x.added = x.netShares > 0 && x.paid !== null ? x.netShares * x.paid : 0; x.cut = x.netShares < 0 && x.soldAt !== null ? -x.netShares * x.soldAt : 0;
  }
  return by;
}

async function check(w, cutoff, o) {
  const strong = {}; for (const c of w.cats) if (c.grade === 'strong') strong[c.k] = c;
  const { out: buys, partial, why, stats } = await recentBuys(w.w, cutoff, o.maxPages);
  const by = tally(buys, strong); const minSell = o.minSell || 25000;
  let cands = [...by.values()].filter((x) => x.added >= o.minAdd);
  let cuts = [...by.values()].filter((x) => x.cut >= minSell);
  // With only part of the window read there is no direction to report, either way. The wallet is counted (partial,
  // withheld) and nothing is said about it: no card, no phone alert, no paper trade, no grade.
  if (partial) { const withheld = cands.length + cuts.length; return { alerts: [], partial: true, why: why || null, withheld }; }
  // The other direction: a strong wallet ending the window with fewer shares. A trim, a switch to the other side, or,
  // only when its positions confirm nothing is left, sold out.
  const sells = []; let unread = 0; // unread: markets whose holdings could not be relied on (see heldIn)
  for (const c of cuts) {
    const h = await heldIn(w.w, c.cond); const pos = h.rows;
    const p = pos.find((q) => Number(q.outcome_index) === Number(c.idx) && q.status === 'OPEN'); const held = p ? Number(p.current_size || 0) : 0;
    // ...and the outcome that was sold must not turn up, by name, at the OTHER place in the market. Fills that say
    // Denver is outcome 0 and a holding that says Denver is outcome 1 cannot both be right: with nothing listed at
    // outcome 0, a holding listed under the same name at outcome 1 was announced as sold out, nothing left.
    const elsewhere = !!norm(c.outcome) && pos.some((q) => Number(q.outcome_index) !== Number(c.idx) && norm(q.outcome) === norm(c.outcome));
    const answered = h.whole && !elsewhere && !(p && !sameOutcome(p.outcome, c.outcome)); // (the holding at that place has to be the outcome that was sold: see sameOutcome)
    // "Sold out" means nothing is held: a balance under core.WALLET_DUST of a share, which is what rounding leaves.
    // Anything from there up to one share is still a holding. It is reported as a sale with "under 1 share left"
    // (dust), never as sold out: under one share used to count as none.
    const other = [...by.values()].find((x) => x.cond === c.cond && Number(x.idx) !== Number(c.idx) && x.added >= minSell); // ended the window with more of the opposite outcome
    const g = strong[c.cat];
    // heldShares and left are null when the holdings were not read: "sold $50k" is known from the fills, "nothing left" is not.
    sells.push({ id: 'sell|' + w.w + '|' + c.cond + '|' + c.idx, sell: true,
      // A matching winner holding must corroborate the fill's condition, index and slug.
      main: !!(answered && p && p.slug === c.slug && p.event_slug === c.slug && p.condition_id === c.cond),
      kind: other ? 'switch' : answered && held < core.WALLET_DUST ? 'exit' : 'trim', dust: answered && !other && held >= core.WALLET_DUST && held < 1 ? true : undefined, whale: w.name, w: w.w, cond: c.cond, cat: c.cat, rec: { net: g.net, n: g.n, roi: g.roi },
      title: c.title, outcome: c.outcome || (p && p.outcome) || 'one side', to: other ? other.outcome : null, bought: other ? Math.round(other.added) : null, sold: Math.round(c.cut), price: c.soldAt,
      shares: Math.round(-c.netShares), heldShares: answered ? (held >= core.WALLET_DUST && held < 1 ? Math.round(held * 100) / 100 : Math.round(held)) : null, cash: Math.round(c.cash),
      // left: what is still held, at cost. Null when that cannot be said: the holdings were not read, or shares are held and
      // the answer gave no average price for them (that used to come out as 0, and the page said "Under $1" of 120,000 shares).
      left: answered ? (held >= core.WALLET_DUST && !(p && given(p.avg_price)) ? null : Math.round(held * Number(p ? p.avg_price || 0 : 0))) : null, cur: p && given(p.current_price) ? Number(p.current_price) : null, last: c.lastSell, slug: c.slug, added: 0, lean: null });
    if (!answered) unread++;
  }
  if (!cands.length) { const mk0 = makerRead(w, buys, stats || {}); for (const a of sells) a.maker = mk0; return { alerts: sells, partial: false, unread }; }
  const alerts = []; let book = null; const legs = new Map(); // the wallet's open positions, read once; and both legs of each market asked about
  for (const c of cands) {
    // Ask for this one market, so a wallet with hundreds of open bets cannot push it off the page. Both of its
    // outcomes come back in the same answer, and that is where "held against it" is read from: the long list of all
    // positions can stop before it reaches the other leg, and 300k opposing shares went unseen behind 120k.
    // ...and only from an answer that is whole and is for this market (heldIn). A cut-off answer, or one for another
    // market, was being read as this market's holdings and sent out as "$20k added, whole position...".
    const h = await heldIn(w.w, c.cond); if (!h.whole) { unread++; continue; } const pos = h.rows;
    const p = pos.find((q) => Number(q.outcome_index) === Number(c.idx) && q.status === 'OPEN');
    if (!p) continue; // nothing held now: sold out, or not confirmed. Either way there is no stake to report.
    // The fills and the holdings have to name the SAME outcome at this place in the market. Fills that say "Denver"
    // at outcome 0 and a holding that says "Oklahoma City" at outcome 0 cannot both be right, and taking the
    // holding's word turned a $20k Denver purchase into an Oklahoma City alert and paper trade. Nothing is said.
    if (!sameOutcome(p.outcome, c.outcome)) { unread++; continue; }
    // What is still held, at cost. With no average price there is no cost: the stake came out as 0, the add was dropped
    // as too small, and the wallet was still taken as read whole. It is counted as a market that could not be read.
    if (!given(p.avg_price)) { unread++; continue; }
    const stake = Number(p.current_size || 0) * Number(p.avg_price); // what is still held, at cost
    const paid = c.paid;
    if (stake < o.minStake || paid === null || paid < 0.05 || paid > 0.95) continue; // skip near-certain parking bets
    const g = strong[c.cat];
    // What was bought has to have a name. The holding's own, or the fills' when the holding gives none (heldIn has
    // already refused the two disagreeing). With neither, an alert went out on "undefined" and the logger opened a
    // paper trade on a side with no name.
    const named = (typeof p.outcome === 'string' && p.outcome.trim()) || (typeof c.outcome === 'string' && c.outcome.trim()) || null;
    if (!named) { unread++; continue; }
    if (book === null) book = await holdings(w.w).catch(() => false);
    const me = Object.assign({}, p, { condition_id: c.cond, outcome: named }); const same = pos.filter((q) => Number(q.outcome_index) !== Number(c.idx) && q.status === 'OPEN').map((q) => Object.assign({}, q, { condition_id: c.cond }));
    for (const q of [me].concat(same)) legs.set(legKey(q), q);
    const net = netExposure(me, [me].concat(same));
    // A leg of this market that could not be placed (see netExposure): there is no lean to state, for or against.
    if (net && net.unsure) { unread++; continue; }
    // The price now has to be a price. One that is missing is not "already decided" and is not fine either: compared
    // with 0.02 and 0.98 as "not a number" it passed both tests and went out as an alert with no current price.
    const curP = p.current_price === undefined || p.current_price === null || p.current_price === '' ? NaN : Number(p.current_price);
    if (!Number.isFinite(curP) || curP < 0 || curP > 1) { unread++; continue; }
    if (curP <= 0.02 || curP >= 0.98) continue; // already decided
    alerts.push({ id: w.w + '|' + c.cond + '|' + c.idx, whale: w.name, w: w.w, cond: c.cond, cat: c.cat, rec: { net: g.net, n: g.n, roi: g.roi },
      title: c.title, outcome: named, added: Math.round(c.added), paid, shares: Math.round(c.netShares), cash: Math.round(c.cash), stake: Math.round(stake), avg: Number(p.avg_price), cur: Number(p.current_price),
      fresh: p.first_entry_at >= cutoff, last: c.last, slug: p.event_slug || p.slug || c.slug, net, lean: net ? net.lean : null, ev: p.event_slug || null, main: !!p.event_slug && p.slug === p.event_slug });
  }
  // One book for the match-level read: the long list, with the legs asked for one market at a time laid over it (they
  // are newer, and they are both sides). bookPartial: the long list stopped early, so side markets may be missing.
  const merged = new Map(); for (const q of (book && book.rows) || []) merged.set(legKey(q), q); for (const [k, q] of legs) merged.set(k, q);
  // The two reads have to agree about each market an alert is for. The market was asked about on its own and the
  // answer was whole: both outcomes, with balances. If the long list then shows an open holding in that same market
  // which the whole answer does not have, one of the two is wrong, and nothing here can say which. That alert is
  // withheld (counted in unread, so the wallet is not taken as read whole this time), rather than sent out with a
  // lead that one of its own sources contradicts.
  // ...and the same goes for a leg both reads have, at sizes that are not the same holding: 300,000 opposing shares
  // on the long list against 5 in the market's own answer was sent out as "$120k for it, $0k against". "Not the same"
  // is more than one share AND more than a tenth of the larger apart (the two reads are seconds apart, and a wallet
  // that is trading moves a little between them).
  const far = (x, y) => { const a = Number(x); const b = Number(y); return !Number.isFinite(a) || !Number.isFinite(b) || (Math.abs(a - b) > 1 && Math.abs(a - b) > 0.1 * Math.max(Math.abs(a), Math.abs(b))); };
  const clash = new Set(); for (const q of (book && book.rows) || []) if (q && q.status === 'OPEN' && alerts.some((x) => x.cond === q.condition_id) && (legs.has(legKey(q)) ? far(q.current_size, legs.get(legKey(q)).current_size) : Number(q.current_size) >= 1)) clash.add(q.condition_id);
  if (clash.size) { for (let i = alerts.length - 1; i >= 0; i--) if (clash.has(alerts[i].cond)) { alerts.splice(i, 1); unread++; } for (const k of [...merged.keys()]) if (clash.has(merged.get(k).condition_id)) merged.delete(k); }
  const bookPartial = !book || !!book.partial;
  const held = []; const mk = makerRead(w, buys, stats || {}); const all = group(w, alerts, [...merged.values()], held).concat(sells); for (const a of all) { a.maker = mk; if (bookPartial && !a.sell) a.bookPartial = true; }
  unread += held.length; // matches whose book had a leg that could not be placed: nothing is said about them (see group)
  return { alerts: all, partial: false, unread, bookPartial: bookPartial && all.some((a) => !a.sell) };
}

// Several buys by one wallet on one match become one alert that states the net position.
// Without this, a wallet working both sides shows up as a row of cards that contradict each other.
// The average price of several adds: dollars over shares, and only when they are all the same outcome. Averaged by
// dollars (as it was), 100 shares at 20c and 100 at 80c came out at 68c; the price paid for 200 shares for $100 is 50c.
// Adds to two different outcomes are two positions, and have no one price.
function paidOf(use) {
  if (!use.length || new Set(use.map((x) => norm(x.outcome))).size !== 1) return null;
  let usd = 0; let sh = 0; for (const x of use) { if (!(x.usd > 0) || !(x.paid > 0)) return null; usd += x.usd; sh += x.usd / x.paid; }
  return sh > 0 ? usd / sh : null;
}
// withheld (optional): an array that is given the ids of alerts left out because the match's book had a leg that could
// not be placed (seriesBook's `unsure`). A lead worked out from part of a position is not a lead: nothing is said.
function group(w, alerts, book, withheld) {
  const out = []; const books = {}; const bookOf = (ev) => (ev in books ? books[ev] : (books[ev] = seriesBook(book, ev)));
  const mains = {};
  for (const a of alerts) {
    const sb = a.ev ? bookOf(a.ev) : null;
    // Never switch a missing-price buy from its event id to a fill id.
    if (a.main && a.ev && !sb && (book || []).some(q => q && q.event_slug === a.ev && q.slug === a.ev &&
        !GENERIC.has(norm(q.outcome)) && q.opposite_outcome &&
        (!given(q.current_price) || +q.current_price < 0 || +q.current_price > 1))) {
      if (Array.isArray(withheld)) withheld.push(a.id);
      continue;
    }
    if (a.main && sb) { (mains[a.ev] = mains[a.ev] || []).push(a); continue; }
    if (sb && !sb.unsure) a.series = { lead: sb.lead, other: sb.other, for: Math.round(sb.pay[sb.lead]), against: Math.round(sb.pay[sb.other]) }; // a side market: say where the wallet stands on the match itself
    else if (sb && sb.unsure) a.seriesUnsure = true; // ...unless that cannot be told
    out.push(a);
  }
  for (const ev of Object.keys(mains)) {
    const sb = bookOf(ev); const g = mains[ev];
    if (sb.unsure) { if (Array.isArray(withheld)) for (const x of g) withheld.push(x.id); continue; } const adds = g.map((x) => ({ outcome: x.outcome, usd: x.added, paid: x.paid, shares: x.shares, last: x.last })).sort((x, y) => y.last - x.last);
    const mine = adds.filter((x) => norm(x.outcome) === norm(sb.lead)); const use = mine.length ? mine : adds; const usd = use.reduce((s, x) => s + x.usd, 0);
    const f = Math.round(sb.pay[sb.lead]); const ag = Math.round(sb.pay[sb.other]);
    out.push({ id: w.w + '|' + ev, whale: w.name, w: w.w, cond: sb.cond, cat: g[0].cat, rec: g[0].rec, title: sb.title, slug: ev, grouped: true,
      outcome: sb.lead, other: sb.other, added: usd, paid: paidOf(use), stake: sb.costKnown[sb.lead] ? Math.round(sb.cost[sb.lead]) : null, avg: sb.costKnown[sb.lead] && sb.pay[sb.lead] ? sb.cost[sb.lead] / sb.pay[sb.lead] : null, cur: sb.price[sb.lead],
      shares: Math.round(g.filter((x) => norm(x.outcome) === norm(sb.lead)).reduce((s, x) => s + (x.shares || 0), 0) - g.filter((x) => norm(x.outcome) !== norm(sb.lead)).reduce((s, x) => s + (x.shares || 0), 0)), // net change in the window, in shares of the side it leads on: adds to the other side count against it
      fresh: mine.length > 0 && g.every((x) => x.fresh), last: Math.max(...use.map((x) => x.last)),
      quiet: !mine.length, // the only recent buying was on its lighter side: it trimmed, it did not add to its position
      lean: f >= 2 * ag ? 'for' : 'hedged', net: { for: f, against: ag, lean: f >= 2 * ag ? 'for' : 'hedged', legs: sb.legs, adds, both: adds.some((x) => norm(x.outcome) !== norm(sb.lead)),
        // spreads, totals and props it holds on the same game: part of the same book, shown so one leg is never read alone
        also: book.filter((q) => q.status === 'OPEN' && q.event_slug === ev && q.slug !== ev && Number(q.current_size) >= 1 && Number(q.current_price) > 0.02 && Number(q.current_price) < 0.98).map((q) => ({ title: q.title, outcome: q.outcome, usd: Math.round(Number(q.current_size) * Number(q.avg_price || 0)) })).filter((x) => x.usd >= 1000).sort((x, y) => y.usd - x.usd).slice(0, 4) } });
  }
  return out;
}

async function scanAlerts(opts) {
  const o = Object.assign({ minutes: 180, minStake: 50000, minAdd: 10000, maxPages: 4 }, opts || {});
  const cutoff = Math.floor(Date.now() / 1000) - o.minutes * 60;
  const all = []; let failed = 0; let partial = 0; let withheld = 0; let unread = 0; let i = 0; const ok = []; // ok: wallets whose window and holdings were read whole this time
  await Promise.all(Array.from({ length: 10 }, async () => {
    while (i < W.wallets.length) { const w = W.wallets[i++]; try { const r = await check(w, cutoff, o); all.push(...r.alerts); if (r.partial) { partial++; withheld += r.withheld || 0; } else if (r.unread) unread += r.unread; else if (!r.bookPartial) ok.push(w.w); } catch (e) { failed++; } }
  }));
  all.sort((a, b) => b.last - a.last);
  return { asOf: new Date().toISOString(), minutes: o.minutes, minStake: o.minStake, minAdd: o.minAdd, wallets: W.wallets.length, failed, partial, withheld, unread, ok, alerts: all };
}

// For NBA and NFL game winners: the sportsbook line with its margin taken out (before the start only) and Kalshi's price
// for the same team, so the price a wallet paid can be judged against something. Skipped quietly when the game is not found.
async function withRef(d) {
  const want = d.alerts.filter((a) => (a.grouped || a.main) && /^(nba|nfl)-/.test(String(a.slug || '')));
  if (!want.length) return d;
  const S = require('./sports'); const seen = {};
  await Promise.all(want.map(async (a) => {
    try {
      // refMiss: why this alert is tied to no game here. 'game': no game on the board matches its market. 'outcome': the
      // game was found and the alert's outcome is neither of its teams. Either way nothing is borrowed from a guess.
      const r = await (seen[a.slug] = seen[a.slug] || S.refBySlug(a.slug)); if (!r) { a.refMiss = 'game'; return; }
      const o = norm(a.outcome); const matches = ['a', 'b'].filter((x) => o && (norm(r[x].name) === o || (' ' + norm(r[x].full) + ' ').includes(' ' + o + ' '))); const k = matches[0]; if (matches.length !== 1) { a.refMiss = 'outcome'; return; }
      a.ref = { event: r.event, state: r.state, book: r.book, fair: r[k].fair, kalshi: r[k].ask, kalshiBid: r[k].bid };
    } catch (e) { a.refMiss = 'error'; /* the reference is a nice-to-have */ }
  }));
  return d;
}

// one shared scan per instance per ~50 seconds, however many phones are polling
const board = () => cached('alerts', 50000, () => scanAlerts().then(withRef));

module.exports = { scanAlerts, board, check, netExposure, seriesBook, group, paidOf, makerRead, withRef, tally, decidedTitles, holdings, heldIn };
