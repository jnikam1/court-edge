// UFC fights from Kalshi (series KXUFCFIGHT). No score or clock: a fight is a price until it ends.
// Kalshi's time on each bout is when it expects a result, hours after the walkouts, so it only gives the order of the card.
// Nothing here claims a bout is under way or over from its price. A bout is "closing" only when Kalshi's own market
// says so (a result, or a status that is not open) or the scoreboard lists it as finished. A 97c bid is a price.
const { getJson, kget, num, mid, cached, chain } = require('./kalshi');
const core = require('../assets/core.js');

const SERIES = 'KXUFCFIGHT';
const PROPS = [['KXUFCDISTANCE', 'Goes the distance'], ['KXUFCMOV', 'How it ends'], ['KXUFCROUNDS', 'Rounds']];
const UA = 'Mozilla/5.0 (compatible; court-edge/1.0)';
const r3 = (x) => Math.round(x * 1000) / 1000;

// How Kalshi's own pre-fight favourites have done, by price (684 bouts, May 2025 to Nov 2026, from Kalshi's published UFC record).
// Shown as context next to a price. It is a record, not a forecast.
const RECORD = [
  { lo: 0.5, hi: 0.6, won: 0.61, avg: 0.55, n: 161 },
  { lo: 0.6, hi: 0.7, won: 0.64, avg: 0.65, n: 219 },
  { lo: 0.7, hi: 0.8, won: 0.71, avg: 0.74, n: 175 },
  { lo: 0.8, hi: 1.01, won: 0.89, avg: 0.85, n: 129 },
];
const bucket = (p) => (num(p) === null ? null : RECORD.find((b) => p >= b.lo && p < b.hi) || null);

const side = (m) => {
  const b = num(m.yes_bid_dollars); const a = num(m.yes_ask_dollars);
  return { code: String(m.ticker).split('-').pop(), name: m.yes_sub_title || m.title, full: m.yes_sub_title || m.title, ticker: m.ticker,
    bid: b !== null && b > 0 ? b : null, ask: a !== null && a > 0 && a < 1 ? a : null, bidSize: b !== null && b > 0 ? num(m.yes_bid_size_fp) : null, askSize: a !== null && a > 0 && a < 1 ? num(m.yes_ask_size_fp) : null, last: num(m.last_price_dollars), score: null, record: null, vol: num(m.volume_fp) || 0 };
};

// ESPN's free MMA scoreboard: one event with every bout, each with its status (not started, round and clock, finished),
// the fighters' records, the weight class and the scheduled rounds. It has no ages and no strike counts.
const nk = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').replace(/\s+/g, ' ').trim();
const lastOf = (s) => nk(s).split(' ').pop();
async function espnBouts() {
  return cached('ufc:espn', 15000, async () => {
    const d = await getJson('https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard', { label: 'ESPN', ua: UA, timeout: 6000, tries: 1 });
    const out = [];
    for (const ev of d.events || []) for (const c of ev.competitions || []) {
      const f = (c.competitors || []).map((x) => ({ name: x.athlete && x.athlete.displayName, record: x.records && x.records[0] ? x.records[0].summary : null, winner: x.winner === true }));
      if (f.length !== 2 || !f[0].name || !f[1].name) continue; const st = c.status || {}; const ty = st.type || {};
      out.push({ id: c.id == null ? null : String(c.id), card: ev.name || null, date: Math.floor(Date.parse(c.date || ev.date) / 1000) || null, f, state: ty.state || null, round: num(st.period), clock: st.displayClock && st.displayClock !== '-' ? st.displayClock : null, desc: ty.description || null,
        weight: c.type && c.type.abbreviation ? c.type.abbreviation : null, rounds: c.format && c.format.regulation ? num(c.format.regulation.periods) : null });
    }
    return out;
  }).catch(() => []);
}
// Two fighters can meet again. A bout on another source only matches when it is also within three days of ours, so a
// rematch, or last year's fight, is never taken for this one. An unknown date on either side does not block the match.
function sameDay(t1, t2, days) { if (!t1 || !t2 || !Number.isFinite(t1) || !Number.isFinite(t2)) return true; return Math.abs(t1 - t2) <= (days || 3) * 86400; }
function withEspn(g, bouts) {
  // The same two FIGHTERS, each matched to a different one of the scoreboard's two: the same full name, or the same
  // surname with nothing in the first name against it ("J. Smith" is Jack Smith; "Adam Smith" is not). On surnames
  // alone, another pair of fighters who shared them was taken for this bout, and their finished fight opened the next
  // favourite here as a confirmed end.
  const same = (x, name) => nk(x.name) === nk(name) || (lastOf(x.name) === lastOf(name) && core.sameFirst(x.name, name));
  const pair = (b) => { const ia = b.f.findIndex((x) => same(x, g.a.name)); if (ia < 0) return null; const ib = b.f.findIndex((x, i) => i !== ia && same(x, g.b.name)); return ib < 0 ? null : [b.f[ia], b.f[ib]]; };
  // Repeated copies of the same named competition are common. Distinct ids,
  // undated anonymous duplicates and conflicting versions stay ambiguous.
  const seen = new Map();
  const matches = bouts.map((b) => ({ ...b })).filter((b) => {
    const fighters = pair(b);
    if (!sameDay(g.start, b.date) || !fighters) return false;
    if (!b.id) return true;
    const key = JSON.stringify([b.id, b.date, fighters, b.state, b.state === 'in' ? null : b.round, b.rounds, b.desc]);
    if (seen.has(key)) {
      // Two clocks for a single bout do not make it two fights. Retain
      // the shared round but do not guess which time is current.
      if (seen.get(key).round !== b.round) {
        seen.get(key).round = null;
        seen.get(key).clock = null;
      }
      if (seen.get(key).clock !== b.clock) seen.get(key).clock = null;
      return false;
    }
    seen.set(key, b);
    return true;
  });
  if (matches.length !== 1) return false;
  const hit = matches[0];
  const two = pair(hit); const pick = (name) => (name === g.a.name ? two[0] : two[1]);
  const ea = pick(g.a.name); const eb = pick(g.b.name); if (ea) g.a.record = ea.record; if (eb) g.b.record = eb.record;
  g.weight = hit.weight; g.rounds = hit.rounds; g.cardName = hit.card; g.espn = true;
  if (/postpon|suspend|delay|interrupt|reschedul/i.test(hit.desc || '')) {
    g.halt = /postpon|reschedul/i.test(hit.desc) ? 'postponed' : /suspend|interrupt/i.test(hit.desc) ? 'suspended' : 'delayed';
    g.state = 'upcoming';
    g.text = g.halt.charAt(0).toUpperCase() + g.halt.slice(1);
    return true;
  }
  if (hit.state === 'post' && g.halt === 'unconfirmed') {
    delete g.halt;
    g.state = 'upcoming'; // use the scoreboard's description below
  }
  if (/\bwithdraw(?:al|n|s)?\b|\bwithdrew\b|\bcancel(?:l)?ed\b/i.test(hit.desc || '')) {
    g.state = 'closing';
    g.halt = 'canceled';
    g.text = /cancel/i.test(hit.desc) ? 'Cancelled' : 'Fighter withdrawal';
  } else if (hit.state === 'post' && /overturn|no contest|\bdraw\b/i.test(hit.desc || '')) {
    g.state = 'closing';
    g.text = /overturn/i.test(hit.desc) ? 'Result overturned' : /no contest/i.test(hit.desc) ? 'No contest' : 'Draw';
  }
  if (g.state !== 'closing') {
    if (hit.state === 'in') { g.state = 'live'; g.period = hit.round; g.text = hit.round ? 'Round ' + hit.round + (hit.rounds ? ' of ' + hit.rounds : '') + (hit.clock ? ' · ' + hit.clock : '') : 'Under way'; }
    else if (hit.state === 'post') { g.state = 'closing'; g.text = 'Finished'; }
  }
  return true;
}

async function fights() {
  return cached('ufc:fights', 8000, async () => {
    const d = await kget('/markets', { series_ticker: SERIES, status: 'open', limit: 200 });
    const by = new Map(); for (const m of d.markets || []) { if (!by.has(m.event_ticker)) by.set(m.event_ticker, []); by.get(m.event_ticker).push(m); }
    const now = Date.now() / 1000; const out = [];
    for (const [event, ms] of by) {
      if (ms.length !== 2) continue;
      const code = event.split('-').pop().replace(/^\d{2}[A-Z]{3}\d{2}/, ''); // GANHOK
      ms.sort((x, y) => (String(x.ticker).endsWith('-' + code.slice(0, 3)) ? -1 : String(y.ticker).endsWith('-' + code.slice(0, 3)) ? 1 : x.ticker < y.ticker ? -1 : 1));
      const a = side(ms[0]); const b = side(ms[1]); const start = Math.floor(Date.parse(ms[0].occurrence_datetime || ms[0].expected_expiration_time) / 1000) || null;
      // A market Kalshi has paused (a status it gives, and it is not open) still shows its last bid and ask. Nobody can
      // take them. They are cleared, and the side is marked: with the bout before it confirmed over, an inactive next
      // favourite was bought on paper at the 68c it was last quoted at.
      for (const [x, m] of [[a, ms[0]], [b, ms[1]]]) if (m.status !== undefined && m.status !== null && !core.marketOpen(m.status) && !core.marketOver(m.status, m.result)) { x.halt = true; x.bid = null; x.ask = null; x.bidSize = null; x.askSize = null; }
      // A market may close before the bout, without a result.
      const decided = ms.some(m => /^(yes|no)$/i.test(m.result || ''));
      const unconfirmed = !decided && ms.some(m => core.marketOver(m.status, m.result));
      const nearCertain = (a.bid !== null && a.bid >= 0.97) || (b.bid !== null && b.bid >= 0.97);
      const state = decided || unconfirmed ? 'closing' : 'upcoming'; const cardCode = (event.split('-').pop().match(/^\d{2}[A-Z]{3}\d{2}/) || [''])[0];
      const cd = /^(\d{2})([A-Z]{3})(\d{2})$/.exec(cardCode); const when = cd ? cd[2].charAt(0) + cd[2].slice(1).toLowerCase() + ' ' + Number(cd[3]) + ' card' : 'Upcoming card';
      const mA = mid(a.bid, a.ask); const midA = mA !== null ? r3(mA) : a.last;
      const favA = midA === null ? true : midA >= 0.5; const fp = midA === null ? null : favA ? midA : 1 - midA; const bk = bucket(fp);
      out.push({ league: 'ufc', event, card: cardCode, start, when, state, nearCertain, halt: unconfirmed ? 'unconfirmed' : undefined, text: unconfirmed ? 'Market closed, result unknown' : null, period: null, clock: null,
        a, b, midA, favA, volume: Math.round(a.vol + b.vol), book: null, gap: null, sit: null, inj: null, note: null,
        hist: bk ? { won: bk.won, avg: bk.avg, n: bk.n } : null,
        blurb: bk && fp !== null ? (favA ? a.name : b.name) + ' ' + Math.round(fp * 100) + '¢. Favourites priced here have won ' + Math.round(bk.won * 100) + '% (' + bk.n + ' Kalshi bouts).' : null });
    }
    out.sort((x, y) => (x.start || 0) - (y.start || 0));
    // order on the card: the last bout of a night is the main event
    const cards = {}; for (const f of out) (cards[f.card] = cards[f.card] || []).push(f);
    for (const list of Object.values(cards)) list.forEach((f, i) => { f.note = i === list.length - 1 ? 'Main event' : i === list.length - 2 && list.length > 2 ? 'Co-main event' : null; });
    const bouts = await espnBouts(); for (const f of out) { withEspn(f, bouts); if (f.weight) f.note = [f.note, f.weight + (f.rounds ? ', ' + f.rounds + ' rounds' : '')].filter(Boolean).join(' · '); }
    return out;
  });
}

async function board() {
  const games = await fights();
  return { asOf: new Date().toISOString(), league: 'ufc', label: 'UFC', games, watch: [], scores: true, rounds: games.some((g) => g.espn), injuries: false };
}

async function pricePath(ticker, from, to) {
  const d = await kget('/series/' + SERIES + '/markets/' + ticker + '/candlesticks', { start_ts: from, end_ts: to, period_interval: 1 });
  const pts = [];
  for (const c of d.candlesticks || []) {
    const b = num(c.yes_bid && c.yes_bid.close_dollars); const a = num(c.yes_ask && c.yes_ask.close_dollars);
    let x = b !== null && a !== null && a - b <= 0.06 ? mid(b, a) : null;
    if (x === null && c.price && num(c.volume_fp) > 0) x = num(c.price.close_dollars);
    if (x !== null && x > 0 && x < 1) pts.push([c.end_period_ts, r3(x)]);
  }
  return pts;
}
// Other Kalshi markets on the same bout (distance, method, rounds), when they are listed.
async function props(event) {
  const key = event.split('-').pop(); const out = [];
  await Promise.all(PROPS.map(async ([series, label]) => {
    try {
      const d = await cached('ufc:props:' + series, 30000, () => kget('/markets', { series_ticker: series, status: 'open', limit: 500 }));
      for (const m of d.markets || []) if (String(m.event_ticker).endsWith(key)) { const b = num(m.yes_bid_dollars); const a = num(m.yes_ask_dollars); out.push({ group: label, title: m.yes_sub_title || m.title, ticker: m.ticker, bid: b > 0 ? b : null, ask: a > 0 && a < 1 ? a : null }); }
    } catch (e) { /* that series is not listed for this bout */ }
  }));
  return out.sort((x, y) => (x.group < y.group ? -1 : x.group > y.group ? 1 : (y.bid || 0) - (x.bid || 0)));
}

// Where the money went on Kalshi: every trade is one side crossing the spread to get in. Buying a fighter's Yes, or the
// other fighter's No, is money on that fighter. Summed over the last 10 and 60 minutes, with the largest single trades.
// One market's trades, newest first, a page at a time, back to a cutoff. complete means the tape was read all the way
// back to the cutoff (or to its start); when it is not, oldest is as far back as it goes.
// end (optional): the moment the window closes. Kalshi is asked for nothing later (max_ts) and anything later that
// comes back anyway is dropped here, so two tapes read a few seconds apart still describe the same stretch of time.
// A fill that appears on two pages (the tape moves while it is being read) is counted once.
async function tape(ticker, cutoff, maxPages, end) {
  const out = []; let cursor; let complete = false; let oldest = null; const seen = new Set(); const stop = Number.isFinite(end) ? end : null; let bad = false; const clock = chain();
  for (let p = 0; p < (maxPages || 3); p++) {
    if (p && clock.out()) break; // the pages share one time budget; out of time is an incomplete tape, and is reported as one
    const d = await kget('/markets/trades', Object.assign({ ticker, limit: 1000, min_ts: Math.floor(cutoff), cursor }, stop !== null ? { max_ts: Math.floor(stop) } : {}), clock.opts());
    // An answer without a list of trades is not "no trades". It says nothing, so the tape is not whole.
    if (!d || !Array.isArray(d.trades)) { bad = true; complete = false; break; }
    const rows = d.trades;
    for (const t of rows) {
      const at = Date.parse(t && t.created_time) / 1000; if (!Number.isFinite(at)) { bad = true; continue; } // a trade that does not say when it happened cannot be placed in any window: the tape is unreadable (see fill)
      if (at && (oldest === null || at < oldest)) oldest = at;
      // After the end of the window: a trade from the seconds since the window was fixed is simply not part of it. One
      // dated more than a minute past it was not asked for and cannot have happened yet; the answer is not to be trusted.
      if (stop !== null && at > stop) { if (at > stop + 60) bad = true; continue; }
      if (t.trade_id !== undefined && t.trade_id !== null) { if (seen.has(t.trade_id)) continue; seen.add(t.trade_id); }
      out.push(t);
    }
    // Whole when Kalshi says there is no more (no cursor to follow), or when the tape has gone PAST the cutoff.
    // Reaching the cutoff's own second is not past it: more fills can share that second on the next page, and
    // stopping there counted $1,000 of a side that had traded $21,000. A page that still carries a cursor is not the
    // end, however short it is, and that includes a page with nothing on it: the cursor is followed, and if the pages
    // run out first the tape is incomplete. (An empty page with a cursor was taken for the end, and $21,000 on the
    // page after it went unread: $40,000 against $0.) The one cursor that is not followed is the one just sent: an
    // answer that hands the same cursor back is going nowhere, and the tape is left incomplete.
    if (!d.cursor || (oldest !== null && oldest < Math.floor(cutoff))) { complete = true; break; }
    if (d.cursor === cursor) break;
    cursor = d.cursor;
  }
  return { trades: out, complete: complete && !bad, oldest, bad, ticker };
}
// One trade off a market's tape, read in full or not at all. It has to be FOR that market (a row that names another
// ticker is not this market's trade), say when it happened, which way it went (core.takerYes), how many contracts and
// at what price. null: it cannot be read, and a tape with such a row in it is unreadable. The row is not skipped:
// skipped, a $21,000 print with no quantity, no price or no time simply vanished from its side, the other side's
// $40,000 was reported against $0, and two paper trades were opened on the difference.
function fill(t, ticker, now) {
  if (!t || typeof t !== 'object') return null;
  if (t.ticker !== undefined && t.ticker !== null && ticker && String(t.ticker) !== String(ticker)) return null;
  const n = num(t.count_fp); const at = Date.parse(t.created_time) / 1000; const yes = core.takerYes(t);
  if (n === null || !(n > 0) || !Number.isFinite(at) || at > now + 60 || yes === null) return null;
  const yp = num(t.yes_price_dollars); const np = num(t.no_price_dollars); const price = yes ? yp : np !== null ? np : yp !== null ? Math.round((1 - yp) * 10000) / 10000 : null;
  // A trade has one price: what the yes side paid and what the no side paid add up to a dollar. A print that gives both
  // and they do not (1c and 50c) contradicts itself, and neither is used. Read as it stood, a $21,000 print became
  // $420, and $40,000 against $420 opened two paper plans.
  if (yp !== null && np !== null && Math.abs(yp + np - 1) > 0.011) return null;
  if (price === null || !(price > 0 && price < 1)) return null;
  return { yes, n, price, at: Math.min(at, now), yp };
}
// How far back one tape can be relied on, and whether a window is covered by a set of tapes. The same two rules for
// every sport (UFC and NFL flow here, tennis flow in detail.js): they used to be written twice, and tennis called five
// minutes covered when a tape had stopped inside the very second the window starts, or had a page with no list on it.
//   reach    whole back to the cutoff when the tape was read to its end; back to (not including) the second it
//            stopped in when the pages ran out; nowhere at all when a page could not be read or a trade was unreadable.
//   covered  a window of s seconds is covered when every tape reaches back past its start: to it when the tape is
//            whole, strictly beyond it when the tape stopped early (the rest of that second is on the unread page).
// How far back a tape is known to be whole. One that stopped early is whole only AFTER the second it stopped in (the
// rest of that second may be on the page it did not read), so its reach is the START OF THE NEXT SECOND, and a trade in
// the second it stopped in is not part of any figure. (The reach used to be the oldest trade's own time, and that
// trade was counted: $40,000 on a side whose tape had not been read past it.)
const reach = (t, cutoff, now) => (!t || t.failed || t.bad ? now : t.complete ? cutoff : t.oldest === null || t.oldest === undefined ? now : Math.min(now, Math.floor(t.oldest) + 1));
const covered = (tapes, cutoff, now, s) => tapes.every((t) => now - s >= reach(t, cutoff, now));
// Kalshi's trade tape for a matchup, split by which side the buyer backed.
// The two markets are read separately, and a busy one can hold far more trades than a quiet one. So both are cut at the
// SAME point in time: the later of the two places the tapes reach back to. A window is only reported when both tapes
// cover all of it. Without that, ten minutes of one side was being compared with three minutes of the other, which
// turned a 53% split into 82%.
// The two markets of a game are read together, back to the same cutoff and up to the same moment, and the result is kept
// (for 20 seconds) as one thing. Kept separately, one side that answered and one that failed and was read again ten
// seconds later covered different ten minutes: 82% where the true figure was 68.3%. If either read fails, nothing is kept.
function flow(g, span, maxPages) {
  const secs = span || 3600;
  return cached('flow:' + g.a.ticker + ':' + g.b.ticker + ':' + secs + ':' + (maxPages || 3), 20000, () => flowNow(g, secs, maxPages));
}
async function flowNow(g, secs, maxPages) {
  // One start and one end for both markets, fixed before either is asked. `now` below is that end, not the clock: a
  // side that answers three seconds later (or is retried) must not bring three more seconds of trades with it. That
  // made 50% look like 82% and opened two paper trades.
  const now = Math.floor(Date.now() / 1000); const cutoff = now - secs; const rows = [];
  const sides = await Promise.all([['a', g.a.ticker], ['b', g.b.ticker]].map(async ([k, ticker]) => ({ k, t: await tape(ticker, cutoff, maxPages, now) })));
  // Which way each trade went is read by one rule (core.takerYes). A trade that does not say is not counted as a
  // "no": it makes its tape unreadable (bad), which covers nothing, exactly like a page that could not be read.
  // ...and every other part of a trade is read by one rule too (fill): its market, its time, its size and its price.
  for (const { k, t: tp } of sides) for (const t of tp.trades) {
    const f = fill(t, tp.ticker, now); if (!f) { tp.bad = true; tp.complete = false; continue; }
    rows.push({ side: f.yes ? k : (k === 'a' ? 'b' : 'a'), usd: f.n * f.price, price: f.price, t: f.at });
  }
  const complete = sides.every((x) => x.t.complete);
  // Both tapes are whole from here on. One that stopped early is only known to be whole AFTER the second it stopped
  // in (the rest of that second may be on the page it did not read), and one that gave no list covers nothing.
  const since = Math.max(...sides.map((x) => reach(x.t, cutoff, now)));
  const use = rows.filter((r) => r.t >= since);
  const sum = (s) => { const o = { a: 0, b: 0, n: 0 }; for (const r of use) if (now - r.t <= s) { o[r.side] += r.usd; o.n++; } return { a: Math.round(o.a), b: Math.round(o.b), n: o.n }; };
  // exactly: 599.5 seconds of one side is not ten minutes. And when a tape stopped early, the second it stopped in is
  // not covered either (the rest of that second is on the page it did not read), so the window has to start after it.
  const covers = (s) => s <= secs && covered(sides.map((x) => x.t), cutoff, now, s);
  if (!rows.length && complete) return null;
  return { end: now, m10: covers(600) ? sum(600) : null, m60: covers(3600) ? sum(3600) : null, complete, since: complete ? null : Math.max(0, Math.round(now - since)), all: complete ? null : sum(Math.max(0, now - since)),
    big: use.filter((r) => now - r.t <= 3600).sort((x, y) => y.usd - x.usd).slice(0, 6).map((r) => ({ side: r.side, usd: Math.round(r.usd), price: r.price, t: Math.round(r.t) })) };
}
// The same bout on Polymarket, found by both fighters' names, so the page can show its price and who holds each side there.
async function polyFight(g) {
  const evs = await cached('ufc:pm', 60000, () => getJson('https://gamma-api.polymarket.com/events?limit=60&closed=false&tag_slug=ufc&order=volume24hr&ascending=false', { label: 'Polymarket', ua: UA, timeout: 7000, tries: 2 }));
  for (const e of Array.isArray(evs) ? evs : []) {
    const m = (e.markets || []).find((x) => x.slug === e.slug); if (!m) continue;
    let o; let p; try { o = JSON.parse(m.outcomes); p = JSON.parse(m.outcomePrices).map(Number); } catch (err) { continue; }
    if (!Array.isArray(o) || o.length !== 2) continue; const n = o.map(nk);
    // The same two FIGHTERS, by the rule the scoreboard match uses (withEspn): the same full name, or the same surname
    // with nothing in the first name against it. On surnames alone, "Adam AAA v Adam BBB" on the same day was taken
    // for "Jack AAA v Jack BBB" and its prices were shown as this bout's.
    const who = (name, skip) => o.findIndex((x, i) => i !== skip && (n[i] === nk(name) || (lastOf(x) === lastOf(name) && core.sameFirst(x, name))));
    const ia = who(g.a.name, -1); const ib = ia < 0 ? -1 : who(g.b.name, ia);
    if (ia < 0 || ib < 0 || ia === ib) continue;
    if (!sameDay(g.start, Math.floor(Date.parse(m.gameStartTime || e.startTime || e.endDate || m.endDate) / 1000))) continue; // same names, another date: a rematch, not this bout
    // tokens: Polymarket's own id for each outcome, in OUR fighter order, as on the other matchup pages
    let tk = null; try { tk = JSON.parse(m.clobTokenIds).map(String); } catch (err) { tk = null; }
    return { slug: e.slug, cond: m.conditionId, tokens: Array.isArray(tk) && tk.length === 2 ? [tk[ia], tk[ib]] : null, title: e.title, price: [p[ia], p[ib]].every((x) => x >= 0 && x <= 1) ? [p[ia], p[ib]] : null, bid: null, volume: num(m.volume) };
  }
  return null;
}

async function detail(event) {
  const g = (await fights()).find((x) => x.event === event);
  if (!g) throw new Error('This fight is no longer listed on Kalshi. It has probably settled.');
  const now = Math.floor(Date.now() / 1000); const live = false;
  const from = now - 12 * 3600;
  const [terms, chart, pr, fl, pm] = await Promise.all([seriesTerms(), pricePath(g.a.ticker, from, now).catch(() => []), props(event).catch(() => []), flow(g, 3600, 2).catch(() => null), polyFight(g).catch(() => null)]);
  const at = (secs) => { const t = now - secs; let v = null; for (const p of chart) { if (p[0] <= t) v = p[1]; else break; } return v; };
  const cur = g.midA; const mv = (s) => (cur !== null && at(s) !== null ? r3(cur - at(s)) : null);
  const pre = cur;
  const fav = g.favA ? g.a : g.b; const fp = cur === null ? null : g.favA ? cur : 1 - cur; const bk = bucket(fp);
  const why = [];
  if (bk) why.push('Favourites Kalshi priced between ' + Math.round(bk.lo * 100) + '¢ and ' + Math.round(Math.min(bk.hi, 1) * 100) + '¢ before the card won ' + Math.round(bk.won * 100) + '% of ' + bk.n + ' bouts, against an average price of ' + Math.round(bk.avg * 100) + '¢.');
  why.push(g.espn ? 'Round and clock come from ESPN\'s free scoreboard and can run a minute or so behind the cage. There are no live strike or judge counts.' : 'This bout is not matched to a live round feed, so the app cannot tell you when it starts. A price move alone cannot confirm the start.');
  const read = { level: 'none', title: fp !== null ? fav.name + ' is the favourite at ' + Math.round(fp * 100) + '¢. No tested setup on this fight.' : 'No price yet.', why, side: null };
  return Object.assign({}, g, { asOf: new Date().toISOString(), kind: 'game', label: 'UFC', pre, chart, move: { m5: mv(300), m15: mv(900), m60: mv(3600) }, read, props: pr, flow: fl,
    lines: null, strength: null, form: null, rest: null, model: { live: null, espn: null, proj: null }, pm, makerFee: terms.maker, feeMult: terms.mult, previousFee: terms.previous, fees: terms.verified ? core.FEES.asOf : null, hasScores: true });
}

// Reuse the same verified schedule for the UFC page and logger.
const seriesTerms = () => require('./sports').seriesFee(SERIES);
// Rows for the logger: every listed bout from six hours before its scheduled start until its market closes.
async function watchRows() {
  const now = Date.now() / 1000; const rows = []; const list = (await fights().catch(() => [])).filter((g) => g.start && g.start - now < 10 * 3600); // Kalshi's time runs hours late, so this starts well before the card
  const { mult: fm } = await seriesTerms();
  const flows = await Promise.all(list.map((g) => (g.state === 'closing' ? null : flow(g, 600, 3).catch(() => null)))); // the last 10 minutes of trades on each bout, for the engine's money test
  for (const g of list) {
    const fl = flows[list.indexOf(g)];
    rows.push({ lg: 'ufc', event: g.event, start: g.start, state: g.state, a: g.a.code, b: g.b.code, an: g.a.name, bn: g.b.name, at: g.a.ticker, bt: g.b.ticker,
      ab: g.a.bid, aa: g.a.ask, bb: g.b.bid, ba: g.b.ask, az: g.a.bidSize, bz: g.b.bidSize, aq: g.a.askSize, bq: g.b.askSize, fm: fm !== 1 ? fm : undefined, sa: null, sb: null, period: g.period || null, clock: null, book: null, card: g.card, h: g.halt || undefined, f10: fl && fl.m10 ? [fl.m10.a, fl.m10.b] : null }); // a ten-minute figure, or nothing: a shorter stretch is never passed off as ten minutes
  }
  return rows;
}

// What ESPN's free MMA feed returns, trimmed, so its shape can be checked from a deployment before anything relies on it.
async function espnProbe() {
  const out = {};
  try {
    const d = await getJson('https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard', { label: 'ESPN', ua: UA, timeout: 6000, tries: 1 });
    const ev = (d.events || [])[0]; out.events = (d.events || []).length;
    if (ev) {
      const comps = ev.competitions || []; const c = comps[comps.length - 1] || {};
      out.event = { id: ev.id, name: ev.name, date: ev.date, keys: Object.keys(ev), bouts: comps.length };
      out.bout = { keys: Object.keys(c), date: c.date, type: c.type, status: c.status, format: c.format,
        fighters: (c.competitors || []).map((x) => ({ keys: Object.keys(x), id: x.id, order: x.order, winner: x.winner, name: x.athlete && x.athlete.displayName, athleteKeys: x.athlete ? Object.keys(x.athlete) : null, age: x.athlete && x.athlete.age, dob: x.athlete && x.athlete.dateOfBirth, record: x.records || x.record || null })) };
    }
  } catch (e) { out.error = require('./http').publicError(e); }
  return out;
}

async function diag() {
  const t0 = Date.now(); const out = {};
  try { const f = await fights(); out.fights = f.length; out.live = f.filter((x) => x.state === 'live').length; out.sample = f[0] ? { event: f[0].event, state: f[0].state, a: f[0].a.name + ' ' + f[0].a.bid + '/' + f[0].a.ask, b: f[0].b.name + ' ' + f[0].b.bid + '/' + f[0].b.ask, note: f[0].note } : null; } catch (e) { out.error = require('./http').publicError(e); }
  out.espn = await espnProbe(); out.ms = Date.now() - t0; return out;
}

module.exports = { board, detail, watchRows, diag, fights, bucket, RECORD, withEspn, flow, tape, polyFight, sameDay, reach, covered, fill };
