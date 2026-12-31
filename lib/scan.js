// Lists open Kalshi tennis match markets, works out the set state from Kalshi's own
// set-winner markets and Polymarket's live score, and compares the price in the break after
// set 1 with a fair value fitted on Kalshi's settled matches. Public data only, no API key.
const { kget, num, ts, fee, mid, cached, lastName, chain } = require('./kalshi');
const { RULES, afterSet1, liveFair, settle, pointCounts, firstServer } = require('./model');
const core = require('../assets/core.js'); // the quote rules shared with the games, the logger and the page
const feedLive = () => require('./feed').live().catch(() => ({ off: true }));
const poly = require('./poly');
const TOURS = [
  { tour: 'ATP', label: 'ATP', match: 'KXATPMATCH', set: 'KXATPSETWINNER' },
  { tour: 'WTA', label: 'WTA', match: 'KXWTAMATCH', set: 'KXWTASETWINNER' },
  { tour: 'CH', label: 'ATP Challenger', match: 'KXATPCHALLENGERMATCH', set: null },
];
const BREAK_WINDOW_S = 420; // verdicts only count in the first 7 minutes after set 1 really ended
const MIN_EDGE = 0.03; // after fees
const Z = 1.64; // gap must also clear this many standard errors of the fair value
const SLAM = /(Australian Open|Roland Garros|French Open|Wimbledon|US Open)/i;
const tournamentOf = (rules) => { const m = /in the (?:\d{4} )?(.+?) after a ball/.exec(rules || ''); return m ? m[1].replace(/\s+(Men|Women)('s)? Singles.*$/i, '').trim() : null; };

// One player's ask, if it is an offer somebody could take: strictly inside 0 to 1, something offered at it (when Kalshi
// says how much) and not under the bid. The same rule the games and the logger use (assets/core.js). A 0c ask was
// showing an 82.7c edge, and a stake was suggested against an ask with nothing behind it or with an 83c bid above it.
const askOf = (side) => { if (!side) return null; const b = core.buyable({ bid: side.bid, ask: side.ask, askSize: side.askSize }); return b.ok ? b.ask : null; };
// A match's two books, taken together: a price outside 0 to 1 or a bid above its own ask on EITHER player means the
// quotes cannot be trusted this minute, so no gap is read off the other player's book either.
const bookOk = (m) => ['a', 'b'].every((k) => { const q = m[k]; const bid = q.bid; const ask = q.ask; return !(bid !== null && (bid < 0 || bid >= 1)) && !(ask !== null && (ask <= 0 || ask > 1)) && !(bid !== null && ask !== null && bid > ask + 1e-9); });
const setWon = (s) => (Array.isArray(s) && ((Math.max(s[0], s[1]) >= 6 && Math.abs(s[0] - s[1]) >= 2) || Math.max(s[0], s[1]) >= 7) ? (s[0] > s[1] ? 'a' : 'b') : null);

// Do Kalshi's own set results and the scoreboard tell the same story? Kalshi settles a set ten to fifteen minutes
// after it ends, so the scoreboard being AHEAD of Kalshi is normal. The other way round is not: if Kalshi has a
// winner for a set and the scoreboard shows somebody else winning it, or does not show that set as finished at all,
// the scoreboard is wrong or old, and a model fed with it is answering a different question. (One set each on Kalshi
// with the scoreboard still at 6-4, 0-0 was opening a third-set trade on the second-set estimate.)
// Returns null when they agree, otherwise a short reason.
function scoreDisagrees(m, sets) {
  if (!m || !Array.isArray(sets) || !sets.length) return null;
  const k = [m.set1 && m.set1.closed ? m.set1.winner : null, m.set2 ? m.set2.winner : null]; // only results Kalshi has settled (closed), never a winner inferred from the price or from the scoreboard itself
  for (let i = 0; i < k.length; i++) {
    if (!k[i]) continue; const w = setWon(sets[i]);
    if (!w) return 'Kalshi has settled set ' + (i + 1) + ' and the scoreboard does not show it finished';
    if (w !== k[i]) return 'Kalshi and the scoreboard name different winners of set ' + (i + 1);
  }
  return null;
}

// Unknown terms suppress a priced call. Only a verified multiplier of one can be omitted on the wire.
const feeMultOf = (series) => require('./sports').seriesFee(series).then((f) => f.verified ? f.mult : null).catch(() => null);

async function openMarkets(series) {
  const out = []; let cursor; const clock = chain();
  for (let page = 0; page < 4; page++) {
    if (page && clock.out()) throw new Error('Kalshi did not finish listing the matches in time.'); // one time budget for the pages; a list cut short would drop matches without saying so
    const d = await kget('/markets', { series_ticker: series, status: 'open', limit: 1000, cursor }, clock.opts());
    out.push(...(d.markets || []));
    cursor = d.cursor; if (!cursor) break;
  }
  return out;
}

async function byTickers(tickers) {
  const out = {};
  for (let i = 0; i < tickers.length; i += 50) {
    const d = await kget('/markets', { tickers: tickers.slice(i, i + 50).join(','), limit: 200 });
    for (const m of d.markets || []) out[m.ticker] = m;
  }
  return out;
}

// The set break is over at the first point of the second set, not the first game. By then the price is moving on who
// is serving and the point score: at 0-40 on serve the set-break figure can say +4.5¢ while the points say -3.6¢.
// pts: [a, b] point counts in the game being played, when a point feed has them. Without a feed, a game on the board is the only sign.
function resumed(sets, pts) {
  if (sets && sets.length >= 2 && sets[1][0] + sets[1][1] > 0) return true;
  return !!(sets && sets.length >= 1 && Array.isArray(pts) && (pts[0] > 0 || pts[1] > 0) && settle(sets).length >= 2);
}
// When the point feed's score for one match was true, in seconds. The feed stamps each score; the time we fetched the
// feed says nothing about how old the point is. Whichever is older wins, and an unreadable stamp falls back to the fetch.
function sourceTime(stamp, fetchedAt) {
  let t = null;
  if (typeof stamp === 'number' && Number.isFinite(stamp)) t = stamp > 1e12 ? Math.floor(stamp / 1000) : Math.floor(stamp);
  else if (typeof stamp === 'string' && stamp) { const n = Number(stamp); const p = Number.isFinite(n) ? (n > 1e12 ? n / 1000 : n) : Date.parse(stamp) / 1000; if (Number.isFinite(p)) t = Math.floor(p); }
  if (t !== null && (t < 1e9 || t > 4e9)) t = null;
  return t === null ? (fetchedAt || null) : fetchedAt ? Math.min(t, fetchedAt) : t;
}

async function scan() {
  const now = Math.floor(Date.now() / 1000);
  const matches = [];
  const boardP = poly.board().catch(() => []);
  for (const T of TOURS) {
    let ms = [];
    try { ms = await openMarkets(T.match); } catch (e) { if (T.tour !== 'CH') throw e; }
    const events = {};
    // Asked for open markets, and each row is still checked (as the games are): a row that says it is closed is not a
    // market anybody can trade, and a match with one such side is not listed.
    for (const m of ms) { if (m.status !== undefined && m.status !== null && m.status !== 'active' && m.status !== 'open') continue; (events[m.event_ticker] = events[m.event_ticker] || []).push(m); }
    const list = Object.entries(events).filter(([, v]) => v.length === 2);
    const setTickers = [];
    for (const [ev, v] of list) {
      v.sort((x, y) => (x.ticker < y.ticker ? -1 : 1));
      const code = ev.split('-').slice(1).join('-');
      const suf = v[0].ticker.split('-').pop();
      if (T.set) for (const n of [1, 2, 3]) setTickers.push(`${T.set}-${code}-${n}-${suf}`);
    }
    const sets = setTickers.length ? await byTickers(setTickers) : {};
    for (const [ev, v] of list) {
      const code = ev.split('-').slice(1).join('-');
      const suf = v[0].ticker.split('-').pop();
      const side = (m) => ({ name: (m.yes_sub_title || '').trim(), ticker: m.ticker, bid: num(m.yes_bid_dollars), ask: num(m.yes_ask_dollars), last: num(m.last_price_dollars), bidSize: num(m.yes_bid_size_fp), askSize: num(m.yes_ask_size_fp) });
      const A = side(v[0]); const B = side(v[1]);
      const setInfo = [1, 2, 3].map((n) => {
        const m = sets[`${T.set}-${code}-${n}-${suf}`];
        if (!m) return null;
        const res = (m.result || '').toLowerCase();
        return { winner: res === 'yes' ? 'a' : res === 'no' ? 'b' : null, closed: res ? ts(m.close_time) : null, aBid: num(m.yes_bid_dollars), aAsk: num(m.yes_ask_dollars) };
      });
      const bestOf5 = T.tour === 'ATP' && SLAM.test(v[0].rules_primary || '');
      // Require explicit match format for a match-point label. A tour or an absent
      // rule is insufficient. Conflicting formats and special rules stay unknown.
      const formats = new Set();
      for (const market of v) {
        const rules = market.rules_primary || '';
        if (/\b(no[ -]?ad|short sets?|match tie[ -]?break)\b/i.test(rules)) formats.add(null);
        for (const hit of rules.matchAll(/\bbest[ -]of[ -](three|3|five|5)[ -]sets?\b/gi)) {
          formats.add(/^(3|three)$/i.test(hit[1]) ? 3 : 5);
        }
      }
      const bestOf = formats.size === 1 ? [...formats][0] : null;
      const s1 = setInfo[0]; const s2 = setInfo[1];
      let state = 'upcoming'; let since = null;
      if (s1 && s1.winner) {
        state = 'set2'; since = s1.closed ? now - s1.closed : null;
        if (s2 && s2.winner) {
          state = s2.winner === s1.winner ? 'closing' : 'decider';
          since = s2.closed ? now - s2.closed : null;
        }
      }
      matches.push({
        tour: T.tour, tourLabel: T.label, series: T.match, event: ev, a: A, b: B, state, since, bestOf5, bestOf,
        tournament: tournamentOf(v[0].rules_primary),
        volume: Math.round((num(v[0].volume_fp) || 0) + (num(v[1].volume_fp) || 0)),
        listedStart: v[0].occurrence_datetime || null,
        set1: s1 ? { winner: s1.winner, closed: s1.closed, aMid: mid(s1.aBid, s1.aAsk), ticker: `${T.set}-${code}-1-${suf}` } : null,
        set2: s2 ? { winner: s2.winner } : null,
        hasSetMarkets: !!s1,
      });
    }
  }

  // Live score from Polymarket, where it lists the same match.
  const board = await boardP;
  for (const m of matches) {
    const t = Date.parse(m.listedStart || '') / 1000;
    // pick() itself refuses a listing more than a day and a half from this match (an earlier meeting of the same two
    // players, still flagged live, was supplying today's score) and one it cannot tell from another.
    const e = poly.orient(poly.pick(board, m.a.name, m.b.name, Number.isFinite(t) ? t : now, m.tour), m.a.name, m.b.name);
    if (!e || !e.start || Math.abs(Date.parse(e.start) / 1000 - (Number.isFinite(t) ? t : now)) > poly.NEAR) continue;
    // The two score sources have to tell the same story. If Kalshi has settled the first set for one player and the
    // scoreboard shows the other winning it, neither is used to model the match.
    const clash = scoreDisagrees(m, e.sets); if (clash) { m.scoreConflict = true; m.scoreNote = clash; }
    // old: Polymarket lists the match, but what we hold of it was received too long ago to act on (the live list
    // could not be refreshed and this came from the kept one). Its score is not passed on (poly.orient), and below the
    // set-break call is not offered as live: whether play has resumed is exactly what an old score cannot say.
    m.pm = { slug: e.slug, live: e.live, ended: e.ended, period: e.period, sets: e.sets, start: e.start, price: e.price, at: e.at || null, old: !!e.old };
    // The state used to be taken from this scoreboard only while it said "live". With no set market on Kalshi to say
    // otherwise, a match the scoreboard said had ENDED, or had stopped part-way, stayed "upcoming": its page gave a
    // pre-match read ("Pass pre-match. Watch X in play") with the current price taken as the pre-match one, on a
    // match that was over.
    //   ended                      over, the market is settling: 'closing', whatever else is known. over says who
    //                              said so, and 'conflict' when the same scoreboard also says it is in play.
    //   games played, not in play  stopped (rain, darkness, between sessions): it has started, so the state is the
    //                              set it stopped in, and paused says no live read is to be made of it.
    // An old copy of the listing still counts for "ended" (a match does not un-end); for the rest it is not used.
    const played = !!(e.sets && e.sets.some((s) => s[0] + s[1] > 0));
    if (e.ended) { m.state = 'closing'; m.since = null; m.over = e.live ? 'conflict' : 'board'; }
    else if (e.sets && m.state === 'upcoming' && (e.live || (played && !e.old))) {
      let sa = 0; let sb = 0;
      for (const [x, y] of e.sets.slice(0, -1)) { if (x > y) sa++; else sb++; }
      m.state = sa + sb === 0 ? 'set1' : sa === 1 && sb === 1 ? 'decider' : sa + sb === 1 ? 'set2' : 'closing';
      if (!m.set1 && sa + sb >= 1) m.set1 = { winner: e.sets[0][0] > e.sets[0][1] ? 'a' : 'b', timing: 'score' };
    }
    if (!e.ended && !e.live && played && !e.old) m.paused = true;
  }

  // Is a match with no finished set already under way? Kalshi has no start flag, so look
  // at the last 20 minutes of prices: pre-match quotes barely move, in-play ones swing.
  // Kalshi's listed time is roughly when the match should be over, about two hours after the start.
  const farOff = (m) => (m.pm && m.pm.start && Date.parse(m.pm.start) / 1000 - now > 1800) || (m.listedStart && Date.parse(m.listedStart) / 1000 - now > 3.5 * 3600);
  const waiting = matches.filter((m) => m.state === 'upcoming' && !farOff(m));
  for (let i = 0; i < waiting.length; i += 25) {
    const part = waiting.slice(i, i + 25);
    let d = { markets: [] };
    try { d = await kget('/markets/candlesticks', { market_tickers: part.map((m) => m.a.ticker).join(','), start_ts: now - 20 * 60, end_ts: now, period_interval: 1 }); } catch (e) { /* state stays 'upcoming' */ }
    const byT = {}; for (const x of d.markets || []) byT[x.market_ticker] = x.candlesticks || [];
    for (const m of part) {
      const v = (byT[m.a.ticker] || []).map((c) => {
        const b = num(c.yes_bid && c.yes_bid.close_dollars); const a = num(c.yes_ask && c.yes_ask.close_dollars);
        return b !== null && a !== null && a - b <= 0.04 ? mid(b, a) : null; // ignore thin, wide quotes
      }).filter((x) => x !== null);
      const range = v.length ? Math.max(...v) - Math.min(...v) : 0;
      const s1 = m.set1 && m.set1.aMid;
      if (range >= 0.03 || (s1 !== null && s1 !== undefined && (s1 >= 0.9 || s1 <= 0.1))) m.state = 'set1';
    }
  }

  // When did set 1 really end? Kalshi settles the set market 10-15 minutes late, so its
  // close time is no use. Use the price instead: the minute from which the set-1 market
  // has stayed locked at 98.5c+ for one player. A lock must hold 3 minutes to count,
  // because a player holding set points can touch 99c and still lose the set.
  const LOCK_MIN = 3;
  const lockable = matches.filter((m) => m.set1 && m.set1.ticker && (m.set1.winner ? (m.set1.closed && now - m.set1.closed < 3 * 3600) : (m.set1.aMid !== null && (m.set1.aMid >= 0.985 || m.set1.aMid <= 0.015))));
  for (let i = 0; i < lockable.length; i += 10) {
    const part = lockable.slice(i, i + 10);
    const from = Math.min(...part.map((m) => (m.set1.closed || now))) - 45 * 60;
    let d = { markets: [] };
    try { d = await kget('/markets/candlesticks', { market_tickers: part.map((m) => m.set1.ticker).join(','), start_ts: from, end_ts: now, period_interval: 1 }); } catch (e) { /* fall back below */ }
    const byT = {}; for (const x of d.markets || []) byT[x.market_ticker] = x.candlesticks || [];
    for (const m of part) {
      const settled = !!m.set1.winner;
      const cs = (byT[m.set1.ticker] || []).filter((c) => !settled || c.end_period_ts <= m.set1.closed + 60);
      let lockTs = null; let lastTs = null; let winner = m.set1.winner;
      for (let k = cs.length - 1; k >= 0; k--) {
        const b = num(cs[k].yes_bid && cs[k].yes_bid.close_dollars); const a = num(cs[k].yes_ask && cs[k].yes_ask.close_dollars);
        if (b === null && a === null) continue;
        if (settled && b === 0 && a === 1) continue; // empty book after settlement
        const side = b !== null && b >= 0.985 ? 'a' : a !== null && a <= 0.015 ? 'b' : null;
        if (!side || (winner && side !== winner)) break;
        winner = winner || side; lockTs = cs[k].end_period_ts; if (lastTs === null) lastTs = cs[k].end_period_ts;
      }
      if (settled) {
        m.set1.ended = lockTs || m.set1.closed; m.set1.timing = lockTs ? 'price' : 'settlement';
      } else if (lockTs !== null && (lastTs - lockTs) / 60 + 1 >= LOCK_MIN) {
        m.set1.winner = winner; m.set1.ended = lockTs; m.set1.timing = 'price';
      }
      if (m.set1.winner && m.set1.ended && (m.state === 'upcoming' || m.state === 'set1' || m.state === 'set2')) { m.state = 'set2'; m.since = now - m.set1.ended; }
    }
  }

  // Pre-match price and price at the set break, from 1-minute candles (same definition as
  // the backtest: pre = 70-180 min before set 1 ended; break = 1-4 min after).
  const live = matches.filter((m) => m.set1 && m.set1.winner && m.set1.ended && now - m.set1.ended < 5 * 3600);
  // The worker can compute a live estimate from the scoreboard alone, without
  // a settled first-set market or a price timing. Cover those matches too.
  const needsTerms = new Set([...live, ...matches.filter(m => m.state === 'set2' || m.state === 'decider')]);
  const rates = new Map();
  for (const m of needsTerms) if (!rates.has(m.series)) rates.set(m.series, feeMultOf(m.series));
  for (const m of needsTerms) {
    const rate = await rates.get(m.series);
    if (rate !== 1) m.fm = rate;
  }
  if (live.length) {
    const start = Math.min(...live.map((m) => m.set1.ended)) - 180 * 60;
    const candles = {};
    for (let i = 0; i < live.length; i += 12) {
      const part = live.slice(i, i + 12);
      const d = await kget('/markets/candlesticks', { market_tickers: part.map((m) => m.a.ticker).join(','), start_ts: start, end_ts: now, period_interval: 1 });
      for (const x of d.markets || []) candles[x.market_ticker] = x.candlesticks || [];
    }
    for (const m of live) {
      const cs = candles[m.a.ticker] || [];
      const avg = (lo, hi) => {
        const v = [];
        for (const c of cs) {
          if (c.end_period_ts < lo || c.end_period_ts > hi) continue;
          const x = mid(num(c.yes_bid && c.yes_bid.close_dollars), num(c.yes_ask && c.yes_ask.close_dollars));
          if (x !== null) v.push(x);
        }
        return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
      };
      const t1 = m.set1.ended;
      const pre = avg(t1 - 180 * 60, t1 - 70 * 60);
      const brk = avg(t1 + 60, t1 + 240);
      m.pre = pre; m.atBreak = brk;
      // After set one: the live model's chance for a, for the logger's decision engine. The estimate swings with who is serving
      // and the point score, so it is only marked usable when the point feed has both and agrees with the game score.
      // (...and only while the scoreboard says the match is IN PLAY. One that is not live, suspended or not yet resumed,
      // has a score, and a point score read against it is the score of a game nobody is playing: no estimate.)
      // ONE answer to "is this match in play as far as the scoreboard knows", used by everything below: the live
      // estimate, the set-break window, and (through them) the match page, the history row and the logger's engine.
      // A scoreboard that is there and says "not live" or "over" is a source that disagrees with the set markets, and
      // nothing is offered as live until they agree. (The logger stood aside on such a match, while this list reopened
      // the set-break window and the match page recommended a side at 51c.)
      m.boardLive = !(m.pm && (m.pm.live === false || m.pm.ended));
      if (pre !== null && !m.bestOf5 && m.pm && m.pm.sets && !m.scoreConflict) {
        const sets = m.pm.sets; const fd = await feedLive(); let srv = null; let pts = null; let at = null;
        // The point feed's row is used only when it is THIS match, now: the same two people (first names too, where
        // both sources give them), not the other tour, the only row that fits, no older than core.POINT_MAX_MS, and
        // agreeing with the scoreboard on EVERY set. One rule, shared with the logger and the page (core.pointsFor).
        // Joined on surnames alone, a women's match at 0-40 was read as the point score of a men's match between two
        // other people, and the estimate it produced (74.7% against a 51c ask) opened a paper trade.
        const pf = sets.length ? core.pointsFor(m, fd.matches || [], sets, Date.now(), fd.asOf) : null;
        // A point score from this match's own row that is too OLD to model from is still evidence of one thing: a
        // point has been played in this set. That is all "has play resumed?" asks, so it is kept for that question
        // alone (m.played) and for nothing else. Dropped altogether, a ten-minute-old 40-0 would have left the
        // set-break call open on a set that was plainly under way.
        if (pf && pf.ok && pf.row && Array.isArray(pf.row.points) && pf.row.points.length === 2) {
          const rp = pf.flip ? [pf.row.points[1], pf.row.points[0]] : pf.row.points; const c0 = settle(sets); const g0 = c0[c0.length - 1];
          const seen = pointCounts(rp[0], rp[1], g0[0] === 6 && g0[1] === 6); if (seen && (seen[0] > 0 || seen[1] > 0)) m.played = seen;
        }
        // (The evidence above is taken whatever the scoreboard's live flag says: a point played is a point played. The
        // estimate below is only made while the scoreboard says the match is in play.)
        if (m.boardLive && m.pm.live && pf && pf.ok && pf.fresh && pf.server) {
          srv = pf.server; at = pf.at;
          const raw = pf.points; const c = settle(sets); const g = c[c.length - 1]; const tb = g[0] === 6 && g[1] === 6;
          pts = raw ? pointCounts(raw[0], raw[1], tb) : null; if (pts && !tb && Math.max(pts[0], pts[1]) >= 4 && Math.abs(pts[0] - pts[1]) >= 2) pts = null;
          if (pts && tb) srv = firstServer(srv, pts);
        }
        const lf = m.boardLive && m.pm.live ? liveFair(m.tour, pre, sets, false, srv, pts) : null;
        if (lf && typeof lf.a === 'number') m.live = { a: Math.round(lf.a * 1000) / 1000, basis: lf.basis, known: !!(srv && pts && at), srv: srv || null, at, pts: pts || null };
      }
      if (pre === null || m.bestOf5) continue;
      if (m.scoreConflict) continue; // the sources disagree about who won the first set
      // Read for player a whichever of the two is the favourite; at exactly even money neither is (model.afterSet1).
      const f = afterSet1(m.tour, pre, m.set1.winner === 'a');
      if (!f) continue;
      const fairA = f.a; const favA = f.even ? null : f.favA; const favWon = f.even ? null : f.favWon;
      m.fair = { a: fairA, b: 1 - fairA, se: f.se, n: f.n, favWonSet1: favWon, fav: favA === null ? null : favA ? 'a' : 'b' };
      const inWindow = m.state === 'set2' && m.set1.timing === 'price' && m.since !== null && m.since <= BREAK_WINDOW_S && !resumed(m.pm && m.pm.sets, (m.live && m.live.pts) || m.played) && !(m.pm && m.pm.old && m.pm.live) && m.boardLive; // ...and not on a match the scoreboard says is over (a retirement) or not in play: the set markets do not say that
      m.inWindow = inWindow;
      // Net edge of buying each side at its ask, live price if the window is open,
      // otherwise the price that was on screen at the break.
      // In the window the price is the ask somebody could take right now, on books that make sense together.
      const sane = bookOk(m); const fm = m.fm === undefined ? 1 : m.fm; if (fm === null) continue;
      const priceA = inWindow ? (sane ? askOf(m.a) : null) : brk; const priceB = inWindow ? (sane ? askOf(m.b) : null) : brk === null ? null : 1 - brk;
      const eA = priceA === null ? null : fairA - priceA - fee(priceA) * fm;
      const eB = priceB === null ? null : (1 - fairA) - priceB - fee(priceB) * fm;
      const best = eA !== null && (eB === null || eA >= eB) ? { side: 'a', edge: eA, price: priceA } : eB !== null ? { side: 'b', edge: eB, price: priceB } : null;
      if (best) {
        const need = Math.max(MIN_EDGE, Z * f.se);
        const spreadOk = !inWindow || (m[best.side].ask !== null && m[best.side].bid !== null && m[best.side].ask - m[best.side].bid <= 0.03);
        m.call = { side: best.side, edge: best.edge, price: best.price, need, live: inWindow, bet: best.edge >= need && spreadOk };
      }
    }
  }
  const rank = (m) => (m.call && m.call.bet && m.call.live ? 0 : m.inWindow ? 1 : m.state === 'set2' || m.state === 'decider' || m.state === 'closing' ? 2 : m.state === 'set1' ? 3 : 4);
  matches.sort((x, y) => rank(x) - rank(y) || (x.since ?? 1e9) - (y.since ?? 1e9) || String(x.listedStart).localeCompare(String(y.listedStart)));
  return {
    asOf: new Date().toISOString(),
    rules: RULES ? { fitted: RULES.fitted_utc, n: RULES.n_total } : null,
    thresholds: { minEdge: MIN_EDGE, z: Z, windowSeconds: BREAK_WINDOW_S },
    matches,
  };
}

module.exports = { scan: () => cached('scan', 6000, scan), TOURS, resumed, sourceTime, askOf, bookOk, scoreDisagrees, setWon };
