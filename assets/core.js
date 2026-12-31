// Court Edge core: the few rules the page, the server and the logger must all apply the same way.
// One file, loaded three ways: a script tag in the page (window.CourtCore), require() on the server, and an import in
// the logger. If the score model or a quote rule changes, it changes here once and MODEL_VERSION moves with it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CourtCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var MODEL_VERSION = 'score-2026-12-28.2'; // .2: a period and clock that cannot both be true give no estimate
  var SD = { nba: 12, nfl: 13.5 };     // spread of the final margin, in points
  var PLEN = { nba: 720, nfl: 900 };   // seconds in a regulation period
  var PERIODS = 4;
  var num = function (x) { return typeof x === 'number' && isFinite(x) ? x : null; };

  function phi(x) { // normal distribution function
    var t = 1 / (1 + 0.2316419 * Math.abs(x)); var d = 0.3989423 * Math.exp(-x * x / 2);
    var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return x > 0 ? 1 - p : p;
  }
  function phiInv(p) { // its inverse (Acklam)
    var a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
    var b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    var c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    var d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    var lo = 0.02425; var q; var r;
    if (p < lo) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - lo) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  // Share of a regulation game still to play. In overtime the clock is all that is left, so the share is small but not zero.
  // A period and a clock that cannot both be true (15:00 left in a 12-minute NBA quarter, a negative clock, period
  // 40) are not a game state: there is no share left to work out, so no estimate and no trade. Read as given, a
  // 900-second first-quarter clock made the model 63.4% and opened a paper trade.
  var OT_LEN = { nba: 300, nfl: 900 }; var MAX_PERIOD = 12; // overtime is 5 minutes in the NBA, 10 or 15 in the NFL
  function clockOk(lg, period, clock) {
    var pl = PLEN[lg]; if (!pl || num(period) === null || period < 1 || period > MAX_PERIOD || Math.floor(period) !== period || num(clock) === null || clock < 0) return false;
    return clock <= (period <= PERIODS ? pl : OT_LEN[lg]) + 1e-9;
  }
  function fracLeft(lg, period, clock) {
    var pl = PLEN[lg]; if (!pl || !clockOk(lg, period, clock)) return null;
    var left = period <= PERIODS ? (PERIODS - period) * pl + clock : clock;
    return Math.max(0.004, Math.min(1, left / (PERIODS * pl)));
  }
  // Chance that one side wins from here (Stern 1994): the score gap as a random walk around the pre-game expectation.
  // pre: that side's pre-game chance. lead: its lead in points. It knows the score, the clock and the pre-game price.
  // It does not know who has the ball. The better team keeps its edge in overtime, scaled to the time that is left:
  // an 80% pre-game side level at the start of overtime is about 61% (NBA) or 63% (NFL), not a coin flip.
  function winProb(lg, pre, lead, period, clock) {
    var f = fracLeft(lg, period, clock); if (f === null || num(pre) === null || num(lead) === null) return null;
    var sd = SD[lg]; var mu = sd * phiInv(Math.min(0.98, Math.max(0.02, pre)));
    var p = phi((lead + mu * f) / (sd * Math.sqrt(f)));
    return Math.round(Math.min(0.995, Math.max(0.005, p)) * 1000) / 1000;
  }

  // The pre-game price, strictly: the last two-sided, uncrossed quote seen at or before the start, and no more than six
  // hours before it. There is no grace after the start: a one-minute candle that closes a minute after tip-off already
  // has the first baskets in it, and using it turned an 80% favourite into a 40% one on the page while the logger still
  // had 80%. samples: [{ t, bid, ask }] for ONE market, t being when the price was true (for a candle, when it closed).
  // Returns { p, t } or null. Whoever calls this first for a game should keep the answer: it must never change.
  function pregame(samples, start, opts) {
    var o = opts || {}; var grace = o.grace === undefined ? 0 : o.grace; var maxAge = o.maxAge === undefined ? 6 * 3600 : o.maxAge; var best = null;
    for (var i = 0; i < (samples || []).length; i++) {
      var s = samples[i]; if (!s || num(s.t) === null) continue;
      if (num(start) !== null && (s.t > start + grace || s.t < start - maxAge)) continue;
      var b = num(s.bid); var a = num(s.ask); var p = num(s.p);
      if (p === null) { if (b === null || a === null || b <= 0 || a >= 1 || b > a || a - b > 0.1 + 1e-9) continue; p = (b + a) / 2; } // 1e-9: 0.11 - 0.01 is 0.09999999999999999 but 0.4 - 0.3 is 0.10000000000000003, and both are a 10c spread
      if (p <= 0 || p >= 1) continue;
      if (!best || s.t >= best.t) best = { p: Math.round(p * 1000) / 1000, t: s.t };
    }
    return best;
  }

  // Which side of a matchup a market ticker is, right now. The two sides can swap places between refreshes (the order
  // comes from whichever score source answered), so nothing that is kept between refreshes may remember "a" or "b".
  // m: { a: { ticker }, b: { ticker } } or a logger row { at, bt }. Returns 'a', 'b' or null.
  function sideOf(m, ticker) {
    if (!m || !ticker) return null;
    var ta = m.a && typeof m.a === 'object' ? m.a.ticker : m.at; var tb = m.b && typeof m.b === 'object' ? m.b.ticker : m.bt;
    return ta === ticker ? 'a' : tb === ticker ? 'b' : null;
  }

  // Can this quote be sold into, right now? q: { bid, ask, size, at }. now and at in the same unit (seconds).
  // No bid, a bid with nothing behind it, a bid above the ask, or a quote older than maxAge is not a price.
  function sellable(q, now, maxAge) {
    if (!q) return { ok: false, why: 'missing' };
    var bid = num(q.bid); var ask = num(q.ask); var size = num(q.size);
    if (bid === null || bid <= 0) return { ok: false, why: 'no_bid' };
    if (bid >= 1) return { ok: false, why: 'bad' };
    if (size !== null && Math.floor(size + 1e-9) < 1) return { ok: false, why: 'empty' }; // less than one whole contract bid for is nothing to sell into
    if (ask !== null && ask > 0 && bid > ask + 1e-9) return { ok: false, why: 'crossed' };
    if (num(maxAge) !== null && num(now) !== null) { if (num(q.at) === null) return { ok: false, why: 'stale' }; if (now - q.at > maxAge) return { ok: false, why: 'stale' }; }
    return { ok: true, bid: bid, why: null };
  }
  // The same for buying: an ask strictly between 0 and 1, not under the bid, and fresh.
  function buyable(q, now, maxAge) {
    if (!q) return { ok: false, why: 'missing' };
    var bid = num(q.bid); var ask = num(q.ask);
    if (ask === null || ask <= 0 || ask >= 1) return { ok: false, why: 'no_ask' };
    // askSize: how many contracts are offered at the ask, when the feed says. Known and zero is an empty offer, not a
    // price. Not known (null or absent) is left as it was: most feeds do not say.
    // Contracts are whole here: half a contract offered is nothing that can be bought, the same as none.
    var offered = num(q.askSize); if (offered !== null && Math.floor(offered + 1e-9) < 1) return { ok: false, why: 'empty' };
    if (bid !== null && bid > ask + 1e-9) return { ok: false, why: 'crossed' };
    if (num(maxAge) !== null && num(now) !== null) { if (num(q.at) === null || now - q.at > maxAge) return { ok: false, why: 'stale' }; }
    return { ok: true, ask: ask, why: null };
  }

  // Kalshi's fee for taking a price: 7% of p(1-p) per contract, rounded up to the cent for the whole order.
  // mult: the series' own fee multiplier (Kalshi publishes one per series; 1 for the game and match markets as of
  // FEES.asOf). It scales both fees. Left out or not a positive number, it is 1.
  var FEES = { asOf: '2026-12-28', taker: 0.07, maker: 0.0175, note: 'per contract, times p(1-p), rounded up to the cent per order; times the series multiplier' };
  function feeMult(m) { return typeof m === 'number' && isFinite(m) && m > 0 ? m : 1; }
  function takerFee(p, n, mult) { return Math.ceil(FEES.taker * feeMult(mult) * n * p * (1 - p) * 100 - 1e-9) / 100; }
  function makerFee(p, n, mult) { return Math.ceil(FEES.maker * feeMult(mult) * n * p * (1 - p) * 100 - 1e-9) / 100; }
  // Is a price on the cent grid? Kalshi quotes some markets in fractions of a cent. This app keeps whole cents, so a
  // 27.4c ask is not "27c": there is no 27c offer. Off the grid, a price is shown as it is and never filled in for you.
  function onCent(p) { return typeof p === 'number' && isFinite(p) && Math.abs(p * 100 - Math.round(p * 100)) < 1e-6; }
  // What a quote can be used for when buying, in one answer, so every screen words it the same way.
  // Returns { ok, ask, why, size, sized }: size is how many are offered at the ask (null when the venue does not say).
  function entry(q, now, maxAge) {
    var b = buyable(q, now, maxAge); var size = q ? num(q.askSize) : null; if (size !== null) size = Math.max(0, Math.floor(size + 1e-9)); // whole contracts, rounded down
    if (!b.ok) return { ok: false, ask: null, why: b.why, size: size, sized: size !== null };
    if (!onCent(b.ask)) return { ok: false, ask: b.ask, why: 'grid', size: size, sized: size !== null };
    return { ok: true, ask: b.ask, why: null, size: size, sized: size !== null };
  }
  // The most contracts a budget buys once the fee is counted. $50 at 27c is 176 contracts ($49.95 all in), not the
  // 185 that $50 / 27c suggests, which would cost $52.51.
  // The cost with the fee only ever rises with the count, so the answer is found by halving the range: about twenty
  // fee sums for any budget, where counting down one contract at a time took six million for $1M at 1c.
  function contractsFor(stake, price, feeFn) {
    if (!(stake > 0) || !(price > 0) || !(price < 1) || !isFinite(stake)) return 0;
    var fee = feeFn || function () { return 0; }; var fits = function (n) { return n * price + fee(price, n) <= stake + 1e-9; };
    var lo = 0; var hi = Math.floor(stake / price + 1e-9);
    if (fits(hi)) return hi;
    while (hi - lo > 1) { var mid = Math.floor((lo + hi) / 2); if (fits(mid)) lo = mid; else hi = mid; }
    return lo;
  }
  // What selling n contracts into a bid really brings in: only as many as are bid for at that price.
  // size null means the venue does not say how much is bid, and the whole amount is assumed (and should be labelled so).
  function sellNow(n, bid, size) {
    var can = size === null || size === undefined ? n : Math.max(0, Math.min(n, Math.floor(size)));
    return { can: can, left: n - can, gross: Math.round(can * bid * 100) / 100 };
  }

  // When something was true, in milliseconds, from a stamp that may be an ISO string, seconds or milliseconds. null
  // when there is no stamp or it cannot be read. An unreadable time is UNKNOWN: it is never taken for "now".
  function stampMs(x) {
    if (x === null || x === undefined || x === '' || typeof x === 'boolean') return null;
    var t = typeof x === 'number' ? x : /^\d+(\.\d+)?$/.test(String(x)) ? Number(x) : Date.parse(String(x));
    if (!isFinite(t) || t <= 0) return null; if (t < 1e11) t = t * 1000; // seconds
    return t;
  }
  // How one closed paper trade came out, in one place, so the scoreboard, the phase table, the list of trades and any
  // export all say the same thing. kind: how it ended. result: whether it made money (net after fees for a Kalshi
  // trade; the gross price move for a wallet mark, which carries no fee here).
  //   won / lost / flat   by the sign of net
  //   none                no result: still open, never priced, no sellable quote at the exit, or opened from an input
  //                       that was later corrected (flag)
  //   unconfirmed         Retain the recorded settlement, but withhold it from
  //                       scoring until an exchange check confirms it.
  function outcome(r) {
    if (!r) return { result: 'none', kind: 'none' };
    var unconfirmed = r.status === 'settled' && r.verified !== 1 && !!r.ticker && r.setup !== 'whale_add';
    var kind = r.flag ? 'excluded' : unconfirmed ? 'unconfirmed' : r.status === 'open' ? 'open' : r.status === 'void' ? 'void' : r.status === 'missed' ? 'missed'
      : r.status === 'target' ? 'target' : r.status === 'invalid' ? 'cancelled'
      : r.status === 'settled' ? (r.exit === 1 ? 'settledWon' : r.exit === 0 ? 'settledLost' : 'settledOther') : 'timeout';
    var net = num(r.net); var counted = !r.flag && kind !== 'open' && kind !== 'void' && kind !== 'missed' && kind !== 'unconfirmed' && net !== null;
    return { kind: kind, result: !counted ? 'none' : net > 0 ? 'won' : net < 0 ? 'lost' : 'flat', net: counted ? net : null };
  }
  // Does a point feed's games-per-set agree with the scoreboard on EVERY set? ga, gb: games won by a and by b, one
  // number a set. One source at 6-4 and the other at 4-6, both 0-0 in the second, is a different match or a swapped pair.
  function setsAgree(sets, ga, gb) {
    if (!Array.isArray(sets) || !sets.length || !Array.isArray(ga) || !Array.isArray(gb) || ga.length !== sets.length || gb.length !== sets.length) return false;
    for (var i = 0; i < sets.length; i++) if (!Array.isArray(sets[i]) || ga[i] !== sets[i][0] || gb[i] !== sets[i][1]) return false;
    return true;
  }
  // ---- joining a tennis point feed to a match: one rule for the scanner, the logger and the page ----
  // The point feed knows a match only by its players' names. Surnames alone joined a WTA match's points to an ATP match
  // between two other people with the same surnames, and a point score from two hours ago was kept as this minute's.
  // So before anybody uses a point score or a server from the feed, all of this has to hold:
  //   people   both surnames match, and where both sources give a first name the first names agree as well;
  //   tour     the feed's row is not for the other tour (men's against women's), when both say;
  //   one row  exactly one row of the feed fits, not two;
  //   time     the row has a time of its own, not in the future, and is no older than POINT_MAX_MS by the older of
  //            that time and when the feed was fetched;
  //   score    its games agree with the scoreboard on EVERY set. With no scoreboard to compare with there is no join.
  // Returns { ok, why, fresh, at, age, points, server, flip, row }; points and server are null unless all of it held.
  var POINT_MAX_MS = 150000;
  function nameParts(n) { var s = String(n === null || n === undefined ? '' : n); try { s = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { /* no normalize: use it as it is */ } return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean); }
  function lastKey(n) { var p = nameParts(n); return p[p.length - 1] || ''; }
  // Two names for one player? What comes before the surname has to agree where both give it: "Arthur Able" and
  // "A. Able" or "Art Able" can be one player, "Arthur Able" and "Anna Able" cannot.
  function sameFirst(n1, n2) { var f = function (n) { var p = nameParts(n); return p.length > 1 ? p[0] : ''; }; var a = f(n1), b = f(n2); return !a || !b || a.indexOf(b) === 0 || b.indexOf(a) === 0; }
  function tourKind(t) { var s = String(t === null || t === undefined ? '' : t).toLowerCase(); if (!s) return null; if (/wta|women|ladies|girls|\bw\d|itf w/.test(s)) return 'w'; if (/atp|challenger|^ch$|\bmen|boys|davis|itf m/.test(s)) return 'm'; return null; }
  function pointsFor(m, rows, sets, nowMs, fetched) {
    var no = function (why, x) { return { ok: false, why: why, fresh: false, at: null, age: null, points: null, server: null, flip: false, row: x || null }; };
    if (!m || !m.a || !m.b || !Array.isArray(rows)) return null;
    var la = lastKey(m.a.name), lb = lastKey(m.b.name); if (!la || !lb || la === lb) return null;
    var named = []; var mk = tourKind(m.tour);
    for (var i = 0; i < rows.length; i++) { var q = rows[i]; if (!q) continue; var k1 = q.k1 || lastKey(q.p1), k2 = q.k2 || lastKey(q.p2);
      if (k1 === la && k2 === lb) named.push({ q: q, flip: false }); else if (k1 === lb && k2 === la) named.push({ q: q, flip: true }); }
    if (!named.length) return null; // the feed does not have this pair at all
    var fit = named.filter(function (h) { var pa = h.flip ? h.q.p2 : h.q.p1, pb = h.flip ? h.q.p1 : h.q.p2; var qk = tourKind(h.q.tour); return sameFirst(pa, m.a.name) && sameFirst(pb, m.b.name) && !(mk && qk && mk !== qk); });
    if (!fit.length) return no('other-match', named[0].q);
    if (fit.length > 1) return no('two-rows', fit[0].q);
    var x = fit[0].q, flip = fit[0].flip;
    // When the point score was true is the feed's OWN time for that row. When the feed was fetched only bounds it from
    // above (the answer cannot be newer than its fetch), so the older of the two is used, and a row with no time of its
    // own has no time: a fetch a second ago says nothing about how long the provider had been showing that score. A
    // row stamped more than a minute AHEAD of now is not from the future, it is wrong, and it is not used either.
    // (Dated by the fetch alone, and with a future stamp cut down to the fetch time, both were taken as current.)
    var own = stampMs(x.t), got = stampMs(fetched); var ahead = own !== null && own - nowMs > 60000;
    var at = own === null || ahead ? null : got !== null ? Math.min(own, got) : own;
    var age = at === null ? null : nowMs - at; var fresh = age !== null && age <= POINT_MAX_MS && age > -60000;
    var g = Array.isArray(x.games) ? x.games : []; var ga = flip ? g[1] : g[0], gb = flip ? g[0] : g[1];
    var agree = setsAgree(sets, ga, gb);
    var out = { ok: agree, why: !agree ? (Array.isArray(sets) && sets.length ? 'score' : 'no-score') : !fresh ? (ahead ? 'future' : age === null ? 'no-time' : 'old') : null, fresh: fresh, at: at === null ? null : Math.floor(at / 1000), age: age === null ? null : Math.round(age / 1000), points: null, server: null, flip: flip, row: x };
    if (agree && fresh) { out.points = Array.isArray(x.points) && x.points.length === 2 ? (flip ? [x.points[1], x.points[0]] : [x.points[0], x.points[1]]) : null; out.server = x.server === 1 || x.server === 2 ? ((x.server === 1) !== flip ? 'a' : 'b') : null; }
    return out;
  }
  // ---- which way a Kalshi trade went: one rule for every sport ----
  // Kalshi reports the outcome the taker ended up long in taker_outcome_side ('yes' or 'no'); the older taker_side says
  // the same and is being withdrawn, and taker_book_side says it in book words ('bid' is yes). Read in that order.
  // null: the trade does not say, and it is NOT counted as a "no" (that turned $40k on one side into $40k on the other).
  function takerYes(t) {
    if (!t) return null; var v = function (x) { return String(x === null || x === undefined ? '' : x).toLowerCase(); };
    var o = v(t.taker_outcome_side); if (o === 'yes') return true; if (o === 'no') return false;
    var s = v(t.taker_side); if (s === 'yes') return true; if (s === 'no') return false;
    var b = v(t.taker_book_side); if (b === 'bid') return true; if (b === 'ask') return false;
    return null;
  }
  // Is a Kalshi market finished for good? Only a result, or a status Kalshi uses after trading has ended. A market
  // that is paused ('inactive'), not yet open, or whose status did not come through is NOT finished: it retired a
  // price alert for good, and opened the next bout's favourite before anybody had fought.
  var ENDED = { closed: 1, determined: 1, finalized: 1, settled: 1, disputed: 1, amended: 1 };
  function marketOver(status, result) { var r = String(result === null || result === undefined ? '' : result).toLowerCase(); return r === 'yes' || r === 'no' || r === 'scalar' || !!ENDED[String(status === null || status === undefined ? '' : status).toLowerCase()]; }
  function marketOpen(status) { return status === 'active' || status === 'open'; }

  // One wallet alert, worded once for the phone, the page and the command line, with whether it is worth a
  // notification at all. tell is false for a market maker's fill (or a wallet that loses over its life), a hedge, and a
  // trim of the lighter side. A sale is known from the fills; when what is left could not be read, the note says so
  // and never says "nothing left". money: a function that formats dollars (each caller has its own).
  var WALLET_DUST = 0.01; // shares. Under this a wallet's balance is rounding, and it holds nothing; from here up to one share it still holds something
  // Temporary evidence gaps must never acknowledge a fill. A confirmed hedge
  // is different: recording it as seen prevents a later change in exposure
  // from announcing an old trade as a new one.
  function pendingAdd(a) {
    return !!(a && !a.sell && (a.bookPartial || a.seriesUnsure || a.lean === 'unknown' ||
      (a.net && a.net.unsure && a.net.unsure.length) ||
      (a.net && Array.isArray(a.net.adds) && a.net.adds.some(function (x) { return !x.outcome; }))));
  }
  function directionalAdd(a) {
    return !!a && !a.sell && !a.bookPartial && !a.quiet && !a.seriesUnsure &&
      a.lean !== 'against' && a.lean !== 'unknown' &&
      !(a.net && (a.net.both || (a.net.unsure && a.net.unsure.length) ||
        (Array.isArray(a.net.adds) && a.net.adds.some(function (x) { return !x.outcome || x.outcome !== a.outcome; }))));
  }
  function whaleNote(a, money) {
    var k = money || function (x) { return '$' + Math.round(x / 1000) + 'k'; }; var c = function (x) { return Math.round(x * 100) + '¢'; };
    var maker = !!(a.maker && a.maker.is); var where = a.title + (a.cat ? ' (' + a.cat + ')' : '');
    if (a.sell) {
      var left = a.kind === 'switch' ? ', bought ' + k(a.bought) + ' of ' + a.to : a.heldShares === null || a.heldShares === undefined ? '. What it still holds could not be read' : a.dust ? ', under 1 share left' : a.left ? ', still holds ' + k(a.left) : a.kind === 'exit' ? ', nothing left' : (a.left === null || a.left === undefined) && a.heldShares >= 1 ? ', still holds ' + Math.round(a.heldShares).toLocaleString('en-US') + ' shares' : ''; // shares, when the holdings gave no cost for them
      return { tell: !maker, sell: true, title: a.whale + (a.kind === 'switch' ? ' switched from ' + a.outcome + ' to ' + a.to : a.kind === 'exit' ? ' sold out of ' + a.outcome : ' sold ' + k(a.sold) + ' of ' + a.outcome),
        body: where + '. Sold ' + k(a.sold) + (a.price ? ' at ' + c(a.price) : '') + left + '.' };
    }
    var tell = !maker && directionalAdd(a);
    if (a.grouped) return { tell: tell, sell: false, title: a.whale + ' added ' + k(a.added) + ' on ' + a.outcome + (a.lean === 'hedged' ? ' (works both sides)' : ''),
      // "Whole position" only when the wallet's whole list of holdings was read. When that list failed or stopped
      // early (bookPartial), this is what is known of it: its other markets on this game may be missing.
      body: where + '. ' + (a.bookPartial ? 'Known so far (its other holdings could not all be read)' : 'Whole position') + ': paid ' + k(a.net.for) + ' if ' + a.outcome + ' win, ' + k(a.net.against) + ' if ' + a.other + ' win.' };
    return { tell: tell, sell: false, title: a.whale + (a.fresh ? ' opened ' : ' added ') + k(a.added) + ' on ' + (a.outcome || 'one side') + (a.lean === 'hedged' ? ' (partly hedged)' : a.lean === 'against' ? ' (a hedge)' : ''),
      body: where + '. Bought at ' + c(a.paid) + ', stake now ' + k(a.stake) + '.' };
  }

  return { WALLET_DUST: WALLET_DUST, POINT_MAX_MS: POINT_MAX_MS, pointsFor: pointsFor, nameParts: nameParts, lastKey: lastKey, sameFirst: sameFirst, tourKind: tourKind, takerYes: takerYes, marketOver: marketOver, marketOpen: marketOpen, MODEL_VERSION: MODEL_VERSION, clockOk: clockOk, stampMs: stampMs, outcome: outcome, setsAgree: setsAgree, pendingAdd: pendingAdd, directionalAdd: directionalAdd, whaleNote: whaleNote, SD: SD, PLEN: PLEN, phi: phi, phiInv: phiInv, fracLeft: fracLeft, winProb: winProb, pregame: pregame,
    sideOf: sideOf, sellable: sellable, buyable: buyable, entry: entry, onCent: onCent, FEES: FEES, feeMult: feeMult, takerFee: takerFee, makerFee: makerFee, contractsFor: contractsFor, sellNow: sellNow,
    QUOTE_MAX_MS: 90000 }; // how old a quote may be and still be acted on, in the page and everywhere else
});
