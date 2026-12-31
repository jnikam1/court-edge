// The game desk: one game as a game. The scoreboard, the field, the drives and plays, who is missing, how the two
// teams compare and what they have done before. A Kalshi market is attached when there is one and is not needed when
// there is not: a game whose market has closed (or never opened) can still be read here.
//
// Sources: ESPN's public scoreboard and game summary (unofficial, so every read may fail and the answer says what is
// missing), Kalshi for prices, and the open nflverse files for NFL schedules, results and team efficiency. No key.
// Text from a feed is passed on as text. Nothing in it is ever treated as an instruction or as markup.
const { cached, kget, num, ts } = require('./kalshi');
const S = require('./sports');
const G = require('../assets/game.js');
const { site, rich, injuries, nflStrength, csvRows, parseOdds, statusKind, pregameQuote, liveModel, LEAGUES, ESPN_CODE, NFLVERSE_CODE, UA, seriesFee, coarse } = S._desk;

const str = (x) => (x === null || x === undefined ? '' : String(x));
const n0 = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const numOf = (x) => { if (x === null || x === undefined || String(x).trim() === '') return null; const v = Number(x); return Number.isFinite(v) ? v : null; };
const clip = (x, n) => str(x).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n) || null; // one line of plain text, bounded
const pair = (x) => { const m = /^\s*(\d+)\s*[-/]\s*(\d+)\s*$/.exec(str(x)); return m ? [Number(m[1]), Number(m[2])] : null; };
const PLAY_MAX = 260; const DRIVE_MAX = 40; const PATH_MAX = 420;

// ---------- reading a game summary ----------
// Which of our two sides a team id is. a is the visiting team, b the home team, as everywhere else in the app.
const sideOf = (teams, id) => (id === null || id === undefined ? null : str(id) === str(teams.a.id) ? 'a' : str(id) === str(teams.b.id) ? 'b' : null);

// The two teams and the state of the game from the summary's own header. Used when the scoreboard no longer lists the
// game (a replay of an older one).
function readHeader(sum) {
  const c = sum && sum.header && Array.isArray(sum.header.competitions) ? sum.header.competitions[0] : null; if (!c) return null;
  const home = (c.competitors || []).find((x) => x.homeAway === 'home'); const away = (c.competitors || []).find((x) => x.homeAway === 'away'); if (!home || !away) return null;
  const team = (x) => { const t = x.team || {}; const rec = (x.record || []).find((r) => r.type === 'total') || (x.record || [])[0]; return { id: t.id !== undefined && t.id !== null ? String(t.id) : null, abbr: t.abbreviation || null, code: t.abbreviation || null, name: t.name || t.shortDisplayName || t.abbreviation || null, full: t.displayName || null, score: S._test.scoreOf(x), record: rec && rec.summary ? String(rec.summary) : null }; };
  const st = c.status || {}; const ty = st.type || {};
  // Points by period, as the feed lists them. Every entry has to be a number or the whole list is left out: a period
  // that is missing is not a period with no points.
  const per = (x) => { const ls = Array.isArray(x.linescores) ? x.linescores : null; if (!ls || !ls.length) return null; const out = ls.map((q) => (q && n0(q.value) !== null ? q.value : q && q.displayValue !== undefined && q.displayValue !== null && String(q.displayValue).trim() !== '' && Number.isFinite(Number(q.displayValue)) ? Number(q.displayValue) : null)); return out.some((v) => v === null) ? null : out; };
  const la = per(away); const lb = per(home);
  const cz = coarse(ty.state, statusKind(ty)); // (the same reading of a postponed, suspended or delayed game as the board's)
  return { start: ts(c.date), state: cz.state === 'closing' ? 'final' : cz.state, halt: cz.halt || (S._desk.mixed(ty.state, ty.completed) ? 'unsure' : null), status: statusKind(ty), text: ty.shortDetail || ty.detail || ty.description || '', period: n0(st.period) || 0, clock: n0(st.clock), a: team(away), b: team(home), neutral: !!c.neutralSite, lines: la && lb ? { a: la, b: lb } : null };
}

function slimPlay(p, side) {
  const st = p.start || {}; const en = p.end || {}; const down = n0(st.down);
  const sc = n0(p.awayScore) !== null && n0(p.homeScore) !== null ? { a: p.awayScore, b: p.homeScore } : null;
  return {
    id: p.id !== undefined && p.id !== null ? String(p.id) : null, t: p.wallclock ? ts(p.wallclock) : null, // t: when the play was recorded. Never worked out from the game clock.
    period: p.period && n0(p.period.number) !== null ? p.period.number : null, clock: p.clock && p.clock.displayValue ? clip(p.clock.displayValue, 8) : null,
    text: clip(p.text, 240), type: p.type && p.type.text ? clip(p.type.text, 48) : null, side,
    down: down !== null && down >= 1 && down <= 4 ? down : null, dist: n0(st.distance), spot: st.possessionText ? clip(st.possessionText, 12) : null,
    toGoal: n0(st.yardsToEndzone), endToGoal: n0(en.yardsToEndzone), yards: n0(p.statYardage), score: sc, scoring: !!p.scoringPlay,
  };
}
// Why a play is worth a line of its own. Decided from what the feed recorded (points, a change of possession, a
// fourth-down try, a long gain), not from a win-probability swing, which this feed does not give play by play.
function keyOf(p) {
  const ty = str(p.type).toLowerCase(); const tx = str(p.text).toLowerCase();
  if (p.scoring) return 'score';
  if (/intercept|fumble recovery \(opponent\)|turnover on downs|blocked (punt|field goal)|safety/.test(ty) || /\bintercepted\b|\bfumbles?\b.*\brecovered by\b/.test(tx) && /opponent|intercept/.test(ty)) return 'turnover';
  if (/missed field goal|field goal missed/.test(ty) || /field goal is no good/.test(tx)) return 'miss';
  if (p.down === 4 && !/punt|field goal|penalty|timeout|kneel/.test(ty)) return 'fourth';
  if (p.yards !== null && p.yards >= 20) return 'big';
  return null;
}
// Deduplicate before applying the display cap or deriving points. Use a revision if the
// feed supplies one, otherwise the last copy in the snapshot wins. Keep undated plays
// in feed order rather than inventing an alignment from the game clock.
function uniqueRows(rows) {
  const seen = new Map();
  for (const row of rows || []) {
    if (!row || typeof row !== 'object') continue;
    const key = str(row.id) || row;
    const prior = seen.get(key);
    if (prior && (numOf(prior.revision ?? prior.rev) || 0) > (numOf(row.revision ?? row.rev) || 0)) continue;
    seen.set(key, row);
  }
  return Array.from(seen.values());
}
function chronological(rows, time) {
  if (rows.every((row) => Number.isFinite(time(row)))) rows.sort((a, b) => time(a) - time(b));
  return rows;
}
function playRows(rows) {
  return chronological(uniqueRows(Array.isArray(rows) ? rows : []), (p) => p.wallclock ? ts(p.wallclock) : null);
}
// The drives of an NFL game, oldest first, each with what it produced and how close it got. A red-zone trip is a
// drive with at least one scrimmage play that STARTED 20 yards or less from the goal line. Points are read from the
// scores recorded on the plays, so a drive that reached the 1 and kicked shows as a trip and as three points.
function readDrives(sum, teams) {
  const d = sum && sum.drives; if (!d || (!Array.isArray(d.previous) && !d.current)) return { ok: false, why: 'none', list: [], plays: [] };
  const all = uniqueRows([...(Array.isArray(d.previous) ? d.previous : []), d.current])
    .map((dr) => ({ ...dr, plays: playRows(dr.plays) }));
  const raw = chronological(all, (dr) => {
    const first = dr.plays.find((p) => p.wallclock);
    return first ? ts(first.wallclock) : null;
  }).slice(-DRIVE_MAX);
  const ids = new Set();
  let disputed = all.length > DRIVE_MAX;
  const list = []; const plays = []; let last = { a: 0, b: 0 }; let unplaced = 0;
  for (const dr of raw) {
    const side = sideOf(teams, dr.team && dr.team.id) || (dr.team && dr.team.abbreviation ? (str(dr.team.abbreviation) === str(teams.a.abbr) ? 'a' : str(dr.team.abbreviation) === str(teams.b.abbr) ? 'b' : null) : null);
    if (!side) unplaced++;
    const ps = dr.plays.map((p) => slimPlay(p, side)).filter((p) => {
      if (!p.id || ids.has(p.id)) { disputed = true; return false; }
      ids.add(p.id);
      return true;
    });
    const before = { a: last.a, b: last.b }; let closest = null; let rz = false; let scrimmage = 0;
    for (const p of ps) {
      if (p.down !== null) { scrimmage++; if (p.toGoal !== null) { closest = closest === null ? p.toGoal : Math.min(closest, p.toGoal); if (p.toGoal <= 20) rz = true; } }
      if (p.down !== null && p.endToGoal !== null && !p.scoring && !/intercept|fumble|punt/.test(str(p.type).toLowerCase())) closest = closest === null ? p.endToGoal : Math.min(closest, p.endToGoal);
      if (p.score) {
        // A score can be overturned within a possession. Count the net
        // change at the end of the drive, never a provisional peak.
        for (const k of ['a', 'b']) {
          if (p.score[k] < before[k] || p.score[k] - before[k] > 8) disputed = true;
        }
        last = p.score;
      }
      p.key = keyOf(p); p.drive = dr.id !== undefined ? String(dr.id) : null;
    }
    const res = clip(dr.shortDisplayResult || dr.result, 24); const td = /^(td|touchdown)$/i.test(str(res)) || /touchdown/i.test(str(dr.displayResult));
    const pts = side && ps.some((p) => p.score) ? last[side] - before[side] : null;
    const over = dr.end || (d.current && dr.id === d.current.id ? null : {});
    const drive = {
      id: dr.id !== undefined && dr.id !== null ? String(dr.id) : null, side, result: res, label: clip(dr.displayResult || dr.result, 40), live: !!(d.current && dr.id === d.current.id && !dr.result),
      n: n0(dr.offensivePlays), yards: n0(dr.yards), time: dr.timeElapsed && dr.timeElapsed.displayValue ? clip(dr.timeElapsed.displayValue, 8) : null,
      start: { spot: dr.start && dr.start.text ? clip(dr.start.text, 12) : null, period: dr.start && dr.start.period && n0(dr.start.period.number), clock: dr.start && dr.start.clock && dr.start.clock.displayValue ? clip(dr.start.clock.displayValue, 8) : null, toGoal: ps.length && ps.find((p) => p.down !== null) ? ps.find((p) => p.down !== null).toGoal : null },
      end: over && over.text ? clip(over.text, 12) : null, score: !!dr.isScore, td: td && (pts === null || pts >= 6), rz: scrimmage ? rz : null, closest, points: pts, plays: ps.map((p) => p.id),
    };
    list.push(drive); for (const p of ps) plays.push(p);
  }
  // A score ahead of the summary says nothing about which possession
  // scored. Keep the observed drives and label their narrower scope.
  const delta = ['a', 'b'].map(k => n0(teams[k].score) === null ? 0 : teams[k].score - last[k]);
  const lagging = delta.some(x => x > 0);
  const playsAhead = delta.some(x => x < 0);
  // The feed can miss one scoring play, even when subsequent drives
  // have arrived. Show the consistent play ledger as provisional. If
  // each feed leads on a different team there is no unambiguous order.
  if (playsAhead && (lagging || delta.some(x => x < -8))) disputed = true;
  if (lagging) for (const dr of list) if (dr.live) dr.points = null;
  if (disputed) for (const dr of list) dr.points = null;
  return { disputed, lagging, playsAhead: playsAhead && !disputed, ok: list.length > 0, why: list.length ? null : 'empty', list, plays: plays.slice(-PLAY_MAX), cut: plays.length > PLAY_MAX ? plays.length - PLAY_MAX : 0, unplaced };
}
// Red-zone trips for one side, counted from the drives: trips, touchdowns, points, and how close each trip got.
function redZone(drives, side) {
  if (!drives || !drives.ok || drives.disputed || drives.unplaced) return null; const mine = drives.list.filter((d) => d.side === side && !d.live);
  if (mine.some((d) => d.rz === null)) return null; // a drive whose plays did not come: the count would be a guess
  const trips = mine.filter((d) => d.rz);
  return { trips: trips.length, td: trips.filter((d) => d.td).length, points: trips.every((d) => d.points !== null) ? trips.reduce((s, d) => s + d.points, 0) : null, closest: trips.map((d) => d.closest), results: trips.map((d) => d.result), drives: mine.length };
}
// A flat play list (basketball).
function readPlays(sum, teams) {
  if (!sum || !Array.isArray(sum.plays)) return { ok: false, why: 'none', list: [] };
  const list = playRows(sum.plays).map((p) => { const x = slimPlay(p, sideOf(teams, p.team && p.team.id)); x.pts = n0(p.scoreValue); x.key = x.scoring ? 'score' : null; return x; }).filter((p) => p.id);
  return { ok: list.length > 0, why: list.length ? null : 'empty', list: list.slice(-PLAY_MAX), cut: Math.max(0, list.length - PLAY_MAX) };
}
// Unanswered points at the end of the scoring so far, from the play list's own running score. Corrections arrive as
// changed plays, so this is only called when every scoring play carries a score.
function run(list, teams) {
  const sc = chronological(uniqueRows(list), (p) => p.t).filter((p) => p.scoring && p.score && p.side); if (sc.length < 2) return null;
  const who = sc[sc.length - 1].side; let i = sc.length - 1; while (i >= 0 && sc[i].side === who) i--;
  const from = i >= 0 ? sc[i].score : { a: 0, b: 0 }; const to = sc[sc.length - 1].score;
  if (teams && ['a', 'b'].some((k) => n0(teams[k].score) !== null && teams[k].score !== to[k])) return null;
  for (let j = i + 1; j < sc.length; j++) {
    const prev = j > 0 ? sc[j - 1].score : from;
    const delta = sc[j].score[who] - prev[who];
    if (delta < 1 || delta > 3 || (n0(sc[j].pts) !== null && sc[j].pts !== delta)) return null;
  }
  const pts = to[who] - from[who]; const other = to[who === 'a' ? 'b' : 'a'] - from[who === 'a' ? 'b' : 'a'];
  return other !== 0 || pts <= 0 ? null : { side: who, pts, baskets: sc.length - 1 - i, since: sc[i + 1].t };
}

// Team totals for this game from the box score, by name. A total that is not there stays missing.
function readStats(sum, teams, league) {
  const bt = sum && sum.boxscore && Array.isArray(sum.boxscore.teams) ? sum.boxscore.teams : null; if (!bt) return { ok: false, why: 'none', a: null, b: null };
  const out = { ok: false, a: null, b: null, scope: 'This game so far' };
  for (const t of bt) {
    const side = sideOf(teams, t && t.team && t.team.id); if (!side) continue;
    const by = {}; for (const s of (t.statistics || [])) if (s && s.name) by[s.name] = s.displayValue !== undefined ? s.displayValue : s.value;
    const v = (k) => numOf(by[k]); const p = (k) => pair(by[k]);
    if (league === 'nfl') {
      const rz = p('redZoneAttempts'); const third = p('thirdDownEff'); const fourth = p('fourthDownEff');
      out[side] = { rushYds: v('rushingYards'), rushAtt: v('rushingAttempts'), passYds: v('netPassingYards'), turnovers: v('turnovers'), rzTd: rz ? rz[0] : null, rzTrips: rz ? rz[1] : null, third, fourth, drives: v('totalDrives'), plays: v('totalOffensivePlays'), yards: v('totalYards'), top: by.possessionTime ? clip(by.possessionTime, 8) : null };
    } else {
      const fg = p('fieldGoalsMade-fieldGoalsAttempted'); const tp = p('threePointFieldGoalsMade-threePointFieldGoalsAttempted'); const ft = p('freeThrowsMade-freeThrowsAttempted');
      const orb = v('offensiveRebounds'); const tov = v('turnovers') !== null ? v('turnovers') : v('totalTurnovers');
      out[side] = { fg, tp, ft, orb, tov, fouls: v('fouls'), efg: fg && tp && fg[1] > 0 ? Math.round(((fg[0] + 0.5 * tp[0]) / fg[1]) * 1000) / 1000 : null,
        poss: fg && ft && orb !== null && tov !== null ? Math.round(fg[1] - orb + tov + 0.44 * ft[1]) : null }; // an estimate from the box score, not a count of possessions
    }
    if (Object.values(out[side]).some((x) => x !== null)) out.ok = true;
  }
  if (!out.ok) out.why = 'empty';
  return out;
}

// Everyone listed for the two teams, from the game's own summary and from the league report, as dated records.
function readPeople(sum, teams, report, espnId, now) {
  const recs = []; const src = { summary: false, report: false };
  for (const blk of (sum && Array.isArray(sum.injuries) ? sum.injuries : [])) {
    const side = sideOf(teams, blk && blk.team && blk.team.id); if (!side || !Array.isArray(blk.injuries)) continue; src.summary = true;
    for (const i of blk.injuries) { const a = (i && i.athlete) || {}; recs.push({ id: a.id, name: a.displayName || a.fullName, pos: a.position ? a.position.abbreviation : null, team: side, status: i.status || (i.type && i.type.description), reported: ts(i.date), observed: S._desk.readAt(sum), source: 'ESPN game summary', event: espnId, part: i.details && i.details.type ? clip(i.details.type, 24) : null }); }
  }
  for (const side of ['a', 'b']) {
    const all = report && report.by ? report.by[teams[side].abbr] : null; if (!all) continue; src.report = true;
    for (const i of all) recs.push({ id: i.aid, name: i.name, pos: i.pos, team: side, status: i.status, reported: i.t, observed: report.at, source: 'ESPN injury report', event: null, part: i.part });
  }
  const av = G.availability(recs); const part = {}; for (const r of recs) part[(r.team || '') + '|' + (r.id !== undefined && r.id !== null && str(r.id) !== '' ? str(r.id) : str(r.name).toLowerCase())] = r.part || null;
  const out = { a: [], b: [], unreadable: av.unreadable, sources: src, at: report && Number.isFinite(report.at) ? report.at : null };
  for (const r of av.list) if (r.team === 'a' || r.team === 'b') out[r.team].push({ id: r.id, name: clip(r.name, 60), pos: r.pos, unit: r.unit, key: r.key, label: r.label, kind: r.kind, reported: r.reported, observed: r.observed, event: r.event, source: r.source, confirmations: r.confirmations, claims: r.claims, part: r.claims ? null : part[r.k] || null, roleBasis: r.pos ? 'position' : null });
  for (const k of ['a', 'b']) out[k].sort((x, y) => y.kind - x.kind || (y.reported || 0) - (x.reported || 0) || (x.name < y.name ? -1 : 1));
  // Whether the report covers each team (see lib/sports.js injuries): a team it does not cover is unknown, not healthy.
  const nk = (s) => str(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
  for (const k of ['a', 'b']) {
    const keys = [teams[k].abbr, teams[k].full].filter(Boolean).map(nk);
    out[k + 'Covered'] = out[k].some((r) => r.event === espnId && r.name && r.id && r.reported > 0) || (!!report && !report.loose && !keys.some((x) => report.partial && report.partial.has(x)) && (((report.by || {})[teams[k].abbr] || []).length > 0 || keys.some((x) => report.named && report.named.has(x))));
  }
  // What this feed does not carry, said once so the page can say it where it matters.
  out.gameDay = out.a.concat(out.b).some((r) => r.key === 'inactive' || r.key === 'active') ? { known: true } : { known: false, why: 'The game-day inactive list is not in this feed. It would need the official inactives each club publishes 90 minutes before kick-off.' };
  out.depth = { known: false, why: 'No depth chart in this feed, so no replacement is named.' };
  return out;
}

// ---------- prices over time ----------
// One point a minute for side a's market: the closing bid and ask of that minute and, when something traded, the last
// trade. They are different things and are kept apart; a minute with neither is not in the list.
async function quotePath(L, ticker, from, to) {
  const d = await kget('/series/' + L.series + '/markets/' + ticker + '/candlesticks', { start_ts: from, end_ts: to, period_interval: 1 });
  const pts = [];
  for (const c of d.candlesticks || []) {
    const t = n0(c.end_period_ts); if (t === null) continue;
    const ok = (x) => (x !== null && x > 0 && x < 1 ? Math.round(x * 1000) / 1000 : null);
    let b = ok(num(c.yes_bid && c.yes_bid.close_dollars)); let a = ok(num(c.yes_ask && c.yes_ask.close_dollars)); const last = c.price && num(c.volume_fp) > 0 ? ok(num(c.price.close_dollars)) : null;
    if (b !== null && a !== null && b >= a) { b = null; a = null; } // a crossed minute is not a quote
    if (b === null && a === null && last === null) continue;
    pts.push([t, b, a, last]);
  }
  pts.sort((x, y) => x[0] - y[0]);
  return pts.slice(-PATH_MAX);
}

// ---------- the saved wallet list, counted ----------
// How many of the tracked wallets pass the static screens for a category (graded strong there; not a wallet whose
// lifetime profit is under 1% of at least $20m traded), and how much of that group's saved category profit is one
// wallet's. These are selected historical records from the day the list was built, before the checks made on live
// activity. They say nothing about what anyone holds now, whether the wallets are different people, or what
// following them would have returned.
function walletScreen(cat) {
  let W; try { W = require('./whales.json'); } catch (e) { return { ok: false, why: 'list' }; }
  const all = Array.isArray(W.wallets) ? W.wallets : []; const pass = [];
  for (const w of all) {
    const c = (w.cats || []).find((x) => x.k === cat && x.grade === 'strong'); if (!c) continue;
    const thin = typeof w.pnl === 'number' && typeof w.volume === 'number' && w.volume >= 20e6 && w.pnl / w.volume < 0.01; if (thin) continue;
    pass.push(c.net);
  }
  const conc = G.concentration(pass);
  return { ok: true, cat, built: W.built || null, tracked: all.length, passing: pass.length, topShare: conc.ok ? Math.round(conc.share * 1000) / 1000 : null, top: conc.ok ? conc.top : null, sum: conc.ok ? conc.sum : null,
    scope: 'Saved category profit of the wallets passing the static screens, on the day the list was built. Not live positions, not recent flow, not a forecast.' };
}

// ---------- one game ----------
// side: whose market the price history is for ('a' or 'b'). Each team has its own market on Kalshi: one team's bid
// is never worked out from the other team's ask.
async function game(league, id, side0) {
  const L = LEAGUES[league]; if (!L) throw new Error('Unknown league.');
  if (!/^\d{1,12}$/.test(str(id))) throw new Error('Unknown game.');
  const now = Math.floor(Date.now() / 1000);
  const all = await rich(L).catch(() => null);
  let g = all ? all.find((x) => str(x.espnId) === str(id)) || (all.loose || []).find((x) => str(x.espnId) === str(id)) || null : null;
  const live0 = !!g && g.state === 'live';
  let sum = await site(L, 'summary?event=' + id, live0 ? 8000 : 60000).catch(() => null);
  let head = readHeader(sum);
  const headerId = sum && sum.header && sum.header.id;
  if ((headerId && str(headerId) !== str(id)) || (g && head && ['a', 'b'].some((k) => {
    const ref = g.teams ? g.teams[k] : g[k];
    return ref && ref.id && head[k].id && str(ref.id) !== str(head[k].id);
  }))) { sum = null; head = null; }
  if (!g && !head) throw new Error('This game could not be found on the scoreboard.');
  // The scoreboard's row when it has one (it is the fresher of the two), else the summary's header.
  const teams = g ? { a: g.teams ? Object.assign({}, g.teams.a, { code: g.a.code }) : g.a, b: g.teams ? Object.assign({}, g.teams.b, { code: g.b.code }) : g.b } : { a: head.a, b: head.b };
  const base = g || { league: L.key, key: L.key + ':' + id, event: null, espnId: str(id), start: head.start, startSrc: 'espn', state: head.state, status: head.status, text: head.text, period: head.period, clock: head.clock, a: Object.assign({ ticker: null, bid: null, ask: null, bidSize: null, askSize: null }, head.a), b: Object.assign({ ticker: null, bid: null, ask: null, bidSize: null, askSize: null }, head.b), sit: null, book: null };
  const state = base.state === 'closing' ? 'final' : base.state; const live = state === 'live'; const listed = !!base.event;
  const side = (k) => ({ id: teams[k].id || base[k].id || null, abbr: teams[k].abbr || base[k].abbr || null, code: base[k].code || teams[k].abbr || null, name: base[k].name || teams[k].nick || teams[k].name || null, full: base[k].full || teams[k].full || null, score: state === 'upcoming' ? null : base[k].score, record: base[k].record || teams[k].record || null });
  const a = side('a'); const b = side('b'); const T = { a, b };

  const drives = L.key === 'nfl' ? readDrives(sum, T) : { ok: false, why: 'sport', list: [], plays: [] };
  const flat = L.key === 'nba' ? readPlays(sum, T) : null;
  const stats = readStats(sum, T, L.key);
  if (L.key === 'nfl') for (const k of ['a', 'b']) { const rz = redZone(drives, k); if (rz) { stats[k] = stats[k] || {}; stats[k].rz = rz; if (stats[k].rzTrips === undefined || stats[k].rzTrips === null) { stats[k].rzTrips = rz.trips; stats[k].rzTd = rz.td; stats[k].rzFrom = 'plays'; } else stats[k].rzFrom = 'box'; stats.ok = true; } }

  // Pre-game comparisons are cut off before this game's own week, so what is shown is what could be said at kick-off.
  // A playoff game: the whole regular season is before it, so nothing has to be cut. A game of another season than the
  // file read (looking back at an old game): the comparison is for the wrong year, and is withheld.
  let week = null; let arch = null; let grow = null;
  if (L.key === 'nfl') { arch = await archive().catch(() => null); grow = arch ? arch.byEspn[str(id)] || null : null; week = grow && grow.type === 'REG' ? grow.week : null; }
  const post = !!grow && grow.type !== 'REG';
  const eff = L.key === 'nfl' ? await nflStrength(post ? undefined : week || undefined).catch(() => null) : null;
  const ranks = { ok: false, a: null, b: null, why: null };
  if (L.key === 'nfl') {
    if (!eff) ranks.why = 'source';
    else if (grow && grow.season !== null && eff.season !== grow.season) ranks.why = 'season'; // the file is this season's; the game is from another
    else if (!week && !post) ranks.why = 'cutoff'; // the week of a game already under way could not be confirmed, so "before this game" cannot be guaranteed: withheld
    else {
      for (const k of ['a', 'b']) { const e = eff.by[NFLVERSE_CODE[T[k].code] || T[k].code] || eff.by[T[k].abbr]; if (e) ranks[k] = { g: e.g, plays: e.plays, offPass: e.offPass, offRush: e.offRush, defPass: e.defPass, defRush: e.defRush, offPassRank: e.offPassRank || null, offRushRank: e.offRushRank || null, defPassRank: e.defPassRank || null, defRushRank: e.defRushRank || null }; }
      ranks.ok = !!(ranks.a && ranks.b); if (!ranks.ok) ranks.why = 'team';
      Object.assign(ranks, { n: eff.n, season: eff.season, through: eff.week, cut: !post, post, gaps: eff.gaps, source: 'nflverse team stats', scope: 'Regular season, whole offence and defence' });
    }
  } else ranks.why = 'sport';

  const report = await injuries(L).catch(() => null);
  const people = readPeople(sum, T, report, str(id), now);

  // The market, when there is one. Quotes carry the time this server read them; the scoreboard carries its own.
  const market = { listed, venue: listed ? 'kalshi' : null, event: base.event || null, state: g && g.state === 'closing' ? 'settling' : listed ? 'open' : null, a: null, b: null, at: null, feeMult: null, why: listed ? null : 'not-listed',
    // rule: the contract's own wording for the visitors' market, as Kalshi lists it, or null when the list did not carry it.
    // Nothing about overtime, a tie or a game that is not completed is worked out here: those are in that wording or they are not known.
    rules: listed && g && g.rules && (g.rules.a || g.rules.b) ? { a: g.rules.a || null, b: g.rules.b || null } : null,
    rule: 'Settled by Kalshi on its own rules.' }; // (a page from before "rules" prints this sentence; it claims nothing about overtime)
  let path = { ok: false, why: listed ? 'none' : 'not-listed', pts: [] }; let pre = null; let preSure = null;
  if (listed) {
    for (const k of ['a', 'b']) market[k] = { ticker: base[k].ticker, bid: base[k].bid, ask: base[k].ask, bidSize: base[k].bidSize, askSize: base[k].askSize, last: base[k].last };
    market.at = base.quoteAt ?? null;
    const fee = await seriesFee(L.series);
    market.feeMult = fee.verified ? fee.mult : null;
    if (fee.previous) market.previousFee = fee.previous;
    const from = base.start ? base.start - 45 * 60 : now - 6 * 3600; const to = Math.min(now, (base.start || now) + 6 * 3600);
    const ps = side0 === 'b' ? 'b' : 'a'; const tk = base[ps].ticker;
    const pts = to > from && tk ? await cached('qp:' + tk + ':' + Math.floor(to / 60), 50000, () => quotePath(L, tk, from, to)).catch(() => null) : [];
    path = pts === null ? { ok: false, why: 'source', pts: [] } : { ok: pts.length > 0, why: pts.length ? null : 'empty', pts, side: ps, ticker: tk, kind: 'Kalshi, one point a minute: closing bid and ask, and the last trade in minutes that had one', from, to };
    if (state !== 'upcoming') { const pq = await pregameQuote(L, base).catch(() => undefined); if (pq && pq.p !== null && pq.p !== undefined) pre = pq.p; preSure = base.startSrc === 'espn'; }
  }
  // The sportsbook line, with what kind of line it is. After kick-off the scoreboard only keeps the closing line.
  const pc = sum && sum.pickcenter && sum.pickcenter[0] ? parseOdds(sum.pickcenter[0], T.b.abbr, T.a.abbr) : null;
  const bk = (state === 'upcoming' && base.book) || pc || null;
  const book = bk ? { name: bk.name, line: bk.line, total: bk.total, text: bk.text, a: bk.a, b: bk.b, kind: state === 'upcoming' ? 'current' : 'closing', at: null, lineWhy: bk.lineWhy || null,
    // What the line covers is not in the feed: it sends a number and a book's name. Whether overtime counts, what a
    // tie does and what happens to a game that is not completed are that book's rules. (period: kept for a page from before this field.)
    period: 'the feed does not say what the line covers', scope: { overtime: null, tie: null, notCompleted: null, from: 'not in the feed' } } : null;
  // The score at the end of regulation, when the periods say so (see G.regulation). A regulation-only bet is graded on it.
  const regN = 4; const fin0 = state === 'final' && !!head && head.status === 'final';
  const regs = head && head.lines ? G.regulation({ lines: head.lines, reg: regN, a: a.score, b: b.score, final: fin0, period: base.period }) : { ok: false, why: 'no-periods' };
  // The estimate: score, clock and a pre-game price. It does not know who has the ball or where.
  const preHome = pre !== null ? 1 - pre : book && n0(book.b) !== null ? book.b : null;
  const halt = base.halt || (head && !g ? head.halt : null) || null;
  const est = live && !halt && preHome !== null && a.score !== null && b.score !== null && preSure !== false ? liveModel(L, preHome, b.score - a.score, base.period, base.clock) : null;
  const model = { label: 'Score and clock estimate', b: est !== null && est !== undefined ? Math.round(est * 1000) / 1000 : null, basis: pre !== null ? 'Kalshi price before kick-off' : preHome !== null ? 'sportsbook line with its margin removed' : null,
    knows: ['the score', 'the period and clock', 'a pre-game price'], missing: L.key === 'nfl' ? ['who has the ball', 'down and distance', 'field position', 'timeouts'] : ['who has the ball', 'fouls and the bonus', 'who is on the floor'],
    why: est !== null && est !== undefined ? null : !live ? 'not-live' : halt === 'unsure' ? 'unsure' : halt ? 'halted' : preHome === null ? 'no-pregame-price' : a.score === null || b.score === null ? 'no-score' : preSure === false ? 'start-not-confirmed' : 'clock' };

  const plays = L.key === 'nfl' ? drives.plays : flat ? flat.list : [];
  const keyN = plays.filter((p) => p.key).length;
  return {
    asOf: new Date().toISOString(), kind: 'desk', league: L.key, label: L.label, key: L.key + ':' + id, espnId: str(id), event: base.event || null,
    state, halt, status: base.status || (head && head.status) || null, text: base.text || (head && head.text) || null, period: base.period, clock: base.clock, start: base.start, startSrc: base.startSrc || null, neutral: head ? head.neutral : null,
    a: Object.assign({}, a, { timeouts: base.sit && base.sit.to ? base.sit.to.a : null }), b: Object.assign({}, b, { timeouts: base.sit && base.sit.to ? base.sit.to.b : null }),
    // Separate clocks for separate things: when the scoreboard row was built, when the summary was read, when quotes were read.
    times: { score: g ? g.scoreAt : S._desk.readAt(sum), summary: S._desk.readAt(sum), quote: market.at, scoreSource: g ? 'scoreboard' : 'summary' },
    sit: live ? base.sit || null : null, market, book, model, pre, preSure,
    reg: regs.ok ? { ok: true, a: regs.a, b: regs.b, periods: regs.periods, overtime: regs.overtime, level: regs.level } : { ok: false, why: regs.why, periods: regN },
    drives: L.key === 'nfl' ? { ok: drives.ok, why: drives.why, lagging: drives.lagging, playsAhead: drives.playsAhead, disputed: drives.disputed, list: drives.list, cut: drives.cut || 0, unplaced: drives.unplaced || 0 } : null,
    plays: { ok: plays.length > 0, why: plays.length ? null : (L.key === 'nfl' ? drives.why : flat ? flat.why : 'none'), list: plays, key: keyN, cut: (L.key === 'nfl' ? drives.cut : flat ? flat.cut : 0) || 0, timed: plays.filter((p) => p.t).length },
    run: L.key === 'nba' && flat && flat.ok && flat.list.filter((p) => p.scoring).every((p) => p.score && p.side) ? run(flat.list, T) : null,
    stats, ranks, people, path, week, replay: state === 'final', wallets: walletScreen(L.key === 'nfl' ? 'NFL' : 'NBA'),
    sources: { summary: !!sum, scoreboard: !!g, archive: !!arch, efficiency: !!eff, report: !!report },
  };
}

// ---------- NFL history ----------
// Every NFL game since the archive begins (1999), from the nflverse schedules file: one row a game with its date,
// teams, score, whether it was at a neutral site and its game type. Read once and kept for six hours; never on the
// path of the board.
const ARCHIVE_URL = 'https://github.com/nflverse/nflverse-data/releases/download/schedules/games.csv';
function parseArchive(text) {
  const rows = csvRows(text); const head = rows.shift() || []; const col = (k) => head.indexOf(k);
  const need = ['game_id', 'season', 'game_type', 'week', 'gameday', 'away_team', 'away_score', 'home_team', 'home_score', 'location'];
  if (need.some((k) => col(k) < 0)) throw new Error('nflverse schedule columns');
  const C = {}; for (const k of need.concat(['overtime', 'espn', 'stadium', 'gametime'])) C[k] = col(k);
  const list = []; const byEspn = {}; const sched = []; let noTime = 0;
  for (const x of rows) {
    if (x.length < need.length) continue;
    // t: the kick-off, from the file's own date and Eastern clock time. Null when the file gives no time (or one that
    // is not a time): such a game can still be placed by its day, except against a game on the same day.
    const day = x[C.gameday]; const time = C.gametime >= 0 ? x[C.gametime] : ''; const t = G.kickoffET(day, time);
    const row = { id: x[C.game_id], season: numOf(x[C.season]), type: x[C.game_type], week: numOf(x[C.week]), day, t, away: x[C.away_team], home: x[C.home_team], as: numOf(x[C.away_score]), hs: numOf(x[C.home_score]), neutral: x[C.location] === 'Neutral', ot: C.overtime >= 0 && x[C.overtime] === '1', place: C.stadium >= 0 ? clip(x[C.stadium], 60) : null };
    if (!row.id || !row.day) continue;
    if (C.espn >= 0 && x[C.espn]) byEspn[str(x[C.espn])] = row;
    list.push(row); if (row.as === null || row.hs === null) sched.push(row); else if (t === null) noTime++;
  }
  const ix = G.index(list);
  return { ix, byEspn, rows: list.length, unplayed: sched.length, pending: sched, noTime, times: C.gametime >= 0 };
}
function archive() {
  return cached('nflverse-games', 6 * 3600 * 1000, async () => {
    const r = await fetch(ARCHIVE_URL, { headers: { 'User-Agent': UA }, redirect: 'follow' }); if (!r.ok) throw new Error('nflverse ' + r.status);
    const out = parseArchive(await r.text()); out.at = Math.floor(Date.now() / 1000); return out;
  });
}
const slimGame = (g) => ({ id: g.id, season: g.season, type: g.type, day: g.day, away: g.away, home: g.home, as: g.as, hs: g.hs, neutral: g.neutral, ot: g.ot, post: g.post, place: g.place });
const slimSeries = (s) => ({ n: s.n, of: s.of, aWins: s.aWins, bWins: s.bWins, ties: s.ties, post: s.post, neutral: s.neutral, streak: s.streak, years: s.years, last: s.lastGame ? slimGame(s.lastGame) : null, venue: s.venue, playoffs: s.playoffs });
const slimForm = (f) => ({ n: f.n, w: f.w, l: f.l, t: f.t, streak: f.streak ? { n: f.streak.n, res: f.streak.res } : null, last: f.lastGame ? slimGame(f.lastGame) : null });
// Two teams' history as it stood before one game. id: the game's ESPN id. start: the kick-off the scoreboard gives
// for it, when the page has one (seconds). The game itself is never counted, and neither is anything that was not over
// when it kicked off (G.cutAt), so the answer for a finished game is the one that was true at kick-off.
async function history(league, id, start) {
  if (league !== 'nfl') return { ok: false, why: 'sport', asOf: new Date().toISOString() };
  if (!/^\d{1,12}$/.test(str(id))) throw new Error('Unknown game.');
  const st = start !== undefined && start !== null && /^\d{9,11}$/.test(str(start)) ? Number(start) : null;
  const arch = await archive().catch(() => null);
  if (!arch) return { ok: false, why: 'source', asOf: new Date().toISOString() };
  const row = arch.byEspn[str(id)]; if (!row) return { ok: false, why: 'not-in-archive', asOf: new Date().toISOString(), coverage: { first: arch.ix.first, last: arch.ix.last } };
  return Object.assign(historyFor(arch, row, { start: st }), { asOf: new Date().toISOString(), readAt: arch.at });
}
// The cut-off for one game. Two sources can say when it kicks off: the archive (a date, and usually a clock time) and
// the scoreboard (an instant). When both are there and agree to within half an hour, the scoreboard's instant is used.
// When they disagree (a game moved to another day or hour, and one source has not caught up), nothing here can say
// which is right, so the EARLIER one is the cut-off: a later cut-off could count a game that had not been played.
function cutoffFor(row, start) {
  const aT = row.t !== undefined && row.t !== null ? row.t : null; const sDay = start !== null ? G.dayET(start) : null;
  if (start === null || sDay === null) return { id: row.id, day: row.day, t: aT, from: 'archive', timeKnown: aT !== null, conflict: false };
  if (aT !== null) {
    if (Math.abs(aT - start) <= 1800) return { id: row.id, day: sDay, t: start, from: 'scoreboard', timeKnown: true, conflict: false };
    const early = Math.min(aT, start); return { id: row.id, day: G.dayET(early), t: early, from: early === aT ? 'archive' : 'scoreboard', timeKnown: true, conflict: true, other: { archive: aT, scoreboard: start } };
  }
  if (sDay === row.day) return { id: row.id, day: sDay, t: start, from: 'scoreboard', timeKnown: true, conflict: false }; // the archive has the day and no time: the scoreboard supplies the time
  // different days and no archive time: the earlier day, and on that day the time only if it is the scoreboard's
  return sDay < row.day ? { id: row.id, day: sDay, t: start, from: 'scoreboard', timeKnown: true, conflict: true, other: { archiveDay: row.day, scoreboard: start } } : { id: row.id, day: row.day, t: null, from: 'archive', timeKnown: false, conflict: true, other: { archiveDay: row.day, scoreboard: start } };
}
function historyFor(arch, row, o) {
  const ix = arch.ix; const A = G.club(row.away); const B = G.club(row.home); const cut = cutoffFor(row, o && o.start !== undefined ? o.start : null); const asOf = { id: cut.id, day: cut.day, t: cut.t };
  const ser = (q) => { const s = G.series(ix, A, B, Object.assign({ asOf }, q)); return Object.assign(slimSeries(s), { left: s.left }); };
  const all = G.series(ix, A, B, { asOf });
  // Earlier games of these two teams that the archive lists with no result yet: they may have been played, and what
  // is below is then missing them. (The file is refreshed overnight; a game from yesterday can be one of these.)
  const pend = (T) => (arch.pending || []).filter((r) => r.id !== row.id && (G.club(r.away) === T || G.club(r.home) === T) && r.day < cut.day).map((r) => ({ id: r.id, day: r.day }));
  const one = (T) => {
    const season = G.form(ix, T, { asOf, season: row.season }); const overall = G.form(ix, T, { asOf, last: 40 }); const prev = overall.lastGame;
    const rest = prev ? Math.round((Date.parse(cut.day + 'T00:00:00Z') - Date.parse(prev.day + 'T00:00:00Z')) / 86400000) : null;
    const run = overall.streak ? overall.games.slice(-overall.streak.n) : [];
    return { team: T, season: slimForm(season), regular: row.type !== 'REG' ? slimForm(G.form(ix, T, { asOf, season: row.season, playoffs: false })) : null, last5: slimForm(G.form(ix, T, { asOf, last: 5 })), home: slimForm(G.form(ix, T, { asOf, season: row.season, where: 'home' })), road: slimForm(G.form(ix, T, { asOf, season: row.season, where: 'road' })),
      // spans: the run of results goes back into an earlier season. capped: it is as long as the window looked at (40 games).
      streak: overall.streak ? { n: overall.streak.n, res: overall.streak.res, capped: overall.streak.n === overall.n, spans: run.length > 0 && run[0].season !== row.season } : null,
      rest, restFrom: prev ? { day: prev.day, season: prev.season, sameSeason: prev.season === row.season } : null, opener: season.n === 0, // opener: nothing played yet this season, so "rest" is the off-season
      left: overall.left, pending: pend(T) };
  };
  const a = one(A); const b = one(B);
  const leftIds = {}; for (const x of all.left.concat(a.left, b.left)) leftIds[x.id] = x; const pendIds = {}; for (const x of a.pending.concat(b.pending)) pendIds[x.id] = x;
  const when = cut.t !== null ? cut.day + ', ' + new Date(cut.t * 1000).toISOString().slice(11, 16) + ' UTC' : cut.day;
  return {
    ok: true, source: 'nflverse schedules', coverage: { first: ix.first, last: ix.last }, allTime: false, // the archive starts in 1999: nothing here is an all-time record
    game: { id: row.id, day: cut.day, season: row.season, type: row.type, week: row.week, away: A, home: B, neutral: row.neutral, played: row.as !== null && row.hs !== null, post: row.type !== 'REG' },
    cut: 'Everything that was over before ' + (cut.t !== null ? 'kick-off on ' + cut.day : cut.day) + '. This game is not counted.', // (a sentence, for a page from before "cutoff")
    cutoff: { day: cut.day, t: cut.t, from: cut.from, timeKnown: cut.timeKnown, conflict: cut.conflict, other: cut.other || null, span: G.GAME_SPAN, when },
    // What is known to be missing or unplaceable, so the figures are not read as complete.
    incomplete: { left: Object.keys(leftIds).map((k) => leftIds[k]), pending: Object.keys(pendIds).map((k) => pendIds[k]), noTimeInArchive: arch.noTime || 0, archiveHasTimes: arch.times !== false },
    series: { all: Object.assign(slimSeries(all), { left: all.left }), regular: ser({ playoffs: false }), atHome: ser({ venue: 'atB' }), neutral: ser({ venue: 'neutral' }), last5: ser({ last: 5 }), games: all.games.slice(-12).reverse().map(slimGame) },
    a, b,
  };
}

module.exports = { game, history, walletScreen, _test: { readHeader, readDrives, readPlays, readStats, readPeople, redZone, run, keyOf, slimPlay, quotePath, parseArchive, historyFor, cutoffFor, archive } };
