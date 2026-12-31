// NBA and NFL game markets.
// Prices come from Kalshi. Scores, sportsbook lines, injuries and standings come from ESPN's public
// feeds (unofficial, so every ESPN call is allowed to fail and the page still shows Kalshi prices).
// NFL team efficiency comes from the open nflverse data. Nothing here needs a key.
const fs = require('fs');
const path = require('path');
const { getJson, kget, num, ts, mid, fee, cached, chain } = require('./kalshi');
const core = require('../assets/core.js'); // the score model and quote rules shared with the logger and the page
const G = require('../assets/game.js'); // the game-desk rules: lines, cover arithmetic, the field, history

const UA = 'Mozilla/5.0 (compatible; court-edge/1.0)';
const LEAGUES = {
  nba: { key: 'nba', label: 'NBA', series: 'KXNBAGAME', spread: 'KXNBASPREAD', total: 'KXNBATOTAL', espn: 'basketball/nba', sd: 12, periods: 4, plen: 720, ot: 300, horizon: 3, watchH: 36 },
  nfl: { key: 'nfl', label: 'NFL', series: 'KXNFLGAME', spread: 'KXNFLSPREAD', total: 'KXNFLTOTAL', espn: 'football/nfl', sd: 13.5, periods: 4, plen: 900, ot: 600, horizon: 9, watchH: 100 }, // NFL statuses are set from Wednesday on
};
// Kalshi's team codes, where the other sources spell them differently.
const ESPN_CODE = { nba: { GSW: 'GS', NOP: 'NO', NYK: 'NY', SAS: 'SA', UTA: 'UTAH', WAS: 'WSH' }, nfl: { JAC: 'JAX', WAS: 'WSH' } };
const PM_CODE = { nba: {}, nfl: { JAC: 'jax', LAR: 'la' } };
const NFLVERSE_CODE = { JAC: 'JAX', LAR: 'LA' };
const MON = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

// ---------- small maths ----------
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
function Phi(x) { // normal distribution function
  const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989422804 * Math.exp(-x * x / 2);
  const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}
function PhiInv(p) { // its inverse (Acklam)
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - lo) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5; const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
// American odds to the chance they imply, bookmaker margin still in.
function american(o) {
  if (o === null || o === undefined || o === '') return null;
  const s = String(o).trim().toUpperCase(); if (s === 'EVEN' || s === 'EV') return 0.5;
  const v = parseFloat(s.replace('+', '')); if (!Number.isFinite(v) || v === 0) return null;
  return v > 0 ? 100 / (v + 100) : -v / (-v + 100);
}
// Take the bookmaker's margin out of a two-way price.
const novig = (x, y) => (x === null || y === null || !(x + y > 0) ? null : [x / (x + y), y / (x + y)]);
const r3 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 1000) / 1000);
const r1 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const etDay = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms)).replace(/-/g, '');
const nameKey = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z]+/g, '');

// ---------- ESPN ----------
// Set ESPN_FIXTURES to a folder to read saved answers instead of the network (used for local checks).
// Keep receipt time with the cached object. A cache hit must not refresh a stale observation.
const received = new WeakMap();
function readAt(value) { return received.get(value) ?? null; }
function stamp(value) {
  if (value && typeof value === 'object') received.set(value, Math.floor(Date.now() / 1000));
  return value;
}
async function espnGet(url, ttlMs) {
  return cached('espn:' + url, ttlMs, async () => {
    if (process.env.ESPN_FIXTURES) {
      const f = path.join(process.env.ESPN_FIXTURES, url.replace(/^https?:\/\//, '').replace(/[^A-Za-z0-9]+/g, '_').slice(0, 150) + '.json');
      return stamp(JSON.parse(fs.readFileSync(f, 'utf8')));
    }
    return stamp(await getJson(url, { label: 'ESPN', ua: UA, timeout: 6000, tries: 2 }));
  });
}
const site = (L, rest, ttl) => espnGet('https://site.api.espn.com/apis/site/v2/sports/' + L.espn + '/' + rest, ttl);

function parseOdds(o, homeAbbr, awayAbbr) {
  if (!o) return null;
  const pick = (x) => (x && x.close && x.close.odds !== undefined ? x.close.odds : x && x.open ? x.open.odds : undefined);
  const first = (...xs) => { for (const x of xs) if (x !== null && x !== undefined) return x; return null; };
  const ml = o.moneyline || {}; const ps = o.pointSpread || {}; const tot = o.total || {};
  const hT = o.homeTeamOdds || {}; const aT = o.awayTeamOdds || {};
  const h = first(american(pick(ml.home)), american(hT.moneyLine)); const a = first(american(pick(ml.away)), american(aT.moneyLine));
  const nv = novig(a, h);
  // home line: negative when the home team is favoured. Read from the book's own text, which names the team and keeps
  // its sign ("NY -8.5", "SF +3.5"): the number used to be made negative whatever the text said, so a line quoted from
  // the underdog's side came out as the favourite's. A bare number is used only with the feed's own favourite flag.
  // A team that is not in this game, or text and number that disagree, give no line (lineWhy says which).
  const pl = G.parseLine({ text: o.details, spread: typeof o.spread === 'number' ? o.spread : null, home: homeAbbr, away: awayAbbr, homeFav: hT.favorite === true ? true : undefined, awayFav: aT.favorite === true ? true : undefined });
  const line = pl.ok ? pl.home : null;
  const cover = novig(first(american(pick(ps.home)), american(hT.spreadOdds)), first(american(pick(ps.away)), american(aT.spreadOdds)));
  const ou = novig(first(american(pick(tot.over)), american(o.overOdds)), first(american(pick(tot.under)), american(o.underOdds)));
  if (!nv && line === null && typeof o.overUnder !== 'number') return null;
  return {
    name: (o.provider && (o.provider.displayName || o.provider.name)) || 'Sportsbook', text: o.details || null,
    line, total: typeof o.overUnder === 'number' ? o.overUnder : null,
    a: nv ? r3(nv[0]) : null, b: nv ? r3(nv[1]) : null, mlA: first(pick(ml.away), aT.moneyLine), mlB: first(pick(ml.home), hT.moneyLine),
    coverB: cover ? r3(cover[0]) : null, over: ou ? r3(ou[0]) : null, lineWhy: pl.ok ? null : pl.why, lineFrom: pl.ok ? pl.from : null,
  };
}

// A score is a number only when the feed gave one. Missing, null, empty or not a number stays unknown (null): turned
// into 0 it made a team that had not been scored "six behind", opened a recovery trade on it and sent the alert.
function scoreOf(c) {
  const raw = c && c.score && typeof c.score === 'object' ? (c.score.value !== undefined ? c.score.value : c.score.displayValue) : c ? c.score : undefined;
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const v = Number(raw); return Number.isFinite(v) && v >= 0 ? v : null;
}
function slimTeam(c) {
  const t = c.team || {}; const rec = (type) => { const r = (c.records || []).find((x) => x.type === type); return r ? r.summary : null; };
  const leaders = [];
  for (const cat of c.leaders || []) for (const l of cat.leaders || []) if (l.athlete) leaders.push({ cat: cat.name, name: l.athlete.displayName || l.athlete.fullName, value: l.value });
  return { id: t.id !== undefined && t.id !== null ? String(t.id) : null, abbr: t.abbreviation, nick: t.name || t.shortDisplayName || t.abbreviation, full: t.displayName, score: scoreOf(c), record: rec('total'), homeRec: rec('home'), roadRec: rec('road'), leaders };
}
// What the scoreboard says the game IS, apart from its three coarse states: a postponed or cancelled game is "pre" or
// "post" there too, and must not be shown as about to start or as finished.
function statusKind(ty) {
  const n = String((ty && ty.name) || '').toUpperCase(); const d = String((ty && ty.description) || '').toLowerCase();
  if (/POSTPON/.test(n) || /postpon/.test(d)) return 'postponed'; if (/CANCEL/.test(n) || /cancel/.test(d)) return 'canceled';
  if (/SUSPEND/.test(n) || /suspend/.test(d)) return 'suspended'; if (/DELAY/.test(n) || /delay/.test(d)) return 'delayed';
  if (/HALFTIME/.test(n)) return 'halftime'; if (/FORFEIT/.test(n)) return 'forfeit';
  if (!ty || (ty.state !== 'pre' && ty.state !== 'in' && ty.state !== 'post')) return 'unknown'; // the feed did not say: not "scheduled"
  return ty.state === 'in' ? 'live' : ty.state === 'post' ? (ty.completed ? 'final' : 'ended') : 'scheduled';
}
function slimEvent(e) {
  const c = (e.competitions || [])[0] || {}; const st = c.status || e.status || {}; const ty = st.type || {};
  const home = (c.competitors || []).find((x) => x.homeAway === 'home'); const away = (c.competitors || []).find((x) => x.homeAway === 'away');
  if (!home || !away) return null;
  const H = slimTeam(home); const A = slimTeam(away); const sit = c.situation || null;
  return {
    // state: what the feed said, or null when it said nothing. A game with no status used to be read as "pre": not
    // started, with its sportsbook line treated as a pre-game line however long ago it kicked off.
    id: e.id, start: ts(e.date), state: ty.state === 'pre' || ty.state === 'in' || ty.state === 'post' ? ty.state : null, text: ty.shortDetail || ty.detail || ty.description || '', done: !!ty.completed, kind: statusKind(ty),
    period: st.period || 0, clock: typeof st.clock === 'number' ? st.clock : null, home: H, away: A,
    odds: parseOdds((c.odds || [])[0], H.abbr, A.abbr), note: (c.notes || []).map((n) => n.headline).filter(Boolean)[0] || null,
    weather: e.weather ? { text: e.weather.displayValue, temp: e.weather.temperature } : null, indoor: c.venue ? !!c.venue.indoor : null,
    sit: sit ? slimSit(sit) : null,
  };
}
// The situation as the scoreboard gave it, field by field. A number is kept only when it is one: a down of 0 or -1 (a
// kick-off, a break) is no down. spot is the feed's own wording of where the ball is ("KC 38"), which names the side of
// the field; the bare yard-line number it also sends does not say whose goal line it counts from, so it is not used.
// to: timeouts left, a the visitors and b the home team, like everywhere else.
// The three states everything else works from (upcoming, live, closing), and whether the game is OFF its normal
// course (halt). The scoreboard files a postponed or cancelled game under "post" and a delayed one under "pre" or
// "in": read by state alone, a postponed game was "over, the market is settling" and a suspended one was in play with
// the clock running.
//   postponed, cancelled   not played: 'upcoming' (never 'closing': nothing has finished), no line, no score.
//   suspended, delayed     stopped: 'live' once it has started (the score is where it stopped), 'upcoming' before.
//   forfeit                over without being played out: 'closing', flagged.
// halt is the word for it, or null. Nothing that needs a running game (an estimate, a live signal) is worked out
// while it is set.
const HALT = { postponed: 1, canceled: 1, suspended: 1, delayed: 1, forfeit: 1 };
// A status that cannot be taken at its word: "in play" and "completed" at once. (No status at all is the other case:
// see where a row is built, since it turns on the listed start.) The game keeps the state its status gives, flagged
// 'unsure', and is treated like a stopped one: no estimate, no pre-game line, no live setup. A game marked in play
// AND completed, fourth quarter, 0:00, opened a paper trade on the side in front.
const mixed = (state, done) => state === 'in' && !!done;
function coarse(st, kind) {
  const halt = HALT[kind] ? kind : null; const plain = st === 'in' ? 'live' : st === 'post' ? 'closing' : 'upcoming';
  if (!halt) return { state: plain, halt: null };
  if (halt === 'forfeit') return { state: 'closing', halt };
  if (halt === 'suspended' || halt === 'delayed') return { state: st === 'pre' ? 'upcoming' : 'live', halt };
  return { state: 'upcoming', halt };
}
function slimSit(s) {
  const n = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null); const lp = s.lastPlay || null;
  return {
    text: s.downDistanceText || s.shortDownDistanceText || null, poss: s.possession !== undefined && s.possession !== null && s.possession !== '' ? String(s.possession) : null, red: !!s.isRedZone,
    down: n(s.down) !== null && s.down >= 1 && s.down <= 4 ? s.down : null, dist: n(s.distance) !== null && s.distance >= 0 ? s.distance : null, spot: s.possessionText ? String(s.possessionText).slice(0, 12) : null,
    to: { a: n(s.awayTimeouts), b: n(s.homeTimeouts) },
    last: lp && lp.text ? String(lp.text).slice(0, 160) : null, lastType: lp && lp.type && lp.type.text ? String(lp.type.text).slice(0, 40) : null, lastId: lp && lp.id !== undefined && lp.id !== null ? String(lp.id) : null,
  };
}
function scoreboard(L, day, fast) {
  return site(L, 'scoreboard?dates=' + day, fast ? 12000 : 300000).then((d) => (d.events || []).map(slimEvent).filter(Boolean).map((e) => ({ ...e, scoreAt: readAt(d) }))).catch(() => null);
}

function tagOf(i) {
  // The status is the report's own word. When it is not a word (missing, empty, an object), the entry is 'Listed':
  // on the report, with no status read. It used to be turned into text ("[object Object]") and passed on as a status.
  const s = typeof i.status === 'string' ? i.status.trim() : ''; const c = String(i.shortComment || '').toLowerCase();
  if (/^(out|injured reserve|suspension|physically unable|non-football)/i.test(s)) return 'Out';
  if (/^doubtful/i.test(s) || /\bdoubtful\b/.test(c)) return 'Doubtful';
  if (/^questionable/i.test(s) || /\bquestionable\b/.test(c)) return 'Questionable';
  if (/\b(ruled out|won't play|will not play|will miss|will sit)\b/.test(c)) return 'Out';
  if (/\bprobable\b/.test(c)) return 'Probable';
  if (/\b(available|will play|cleared to play|is good to go|will return)\b/.test(c)) return 'Available';
  return /day/i.test(s) ? 'Day-to-day' : s || 'Listed';
}
function slimInj(i) {
  const a = i.athlete || {}; const det = i.details || {};
  return { aid: a.id !== undefined && a.id !== null && a.id !== '' ? String(a.id) : null, name: a.displayName || [a.firstName, a.lastName].filter(Boolean).join(' '), pos: a.position ? a.position.abbreviation : null, status: typeof i.status === 'string' && i.status.trim() ? i.status.trim() : null, tag: tagOf(i), part: det.type || null, t: ts(i.date), note: String(i.shortComment || '').slice(0, 220) || null, back: det.returnDate || null };
}
// Every listed injury in the league, by ESPN team code.
function injuries(L) {
  return site(L, 'injuries', 45000).then((d) => {
    // An answer without the list (or with an empty one: a league always has somebody hurt) is "not known", not "nobody
    // is injured". Read as an empty report it took a quarterback who was out off the list and announced him cleared.
    if (!d || !Array.isArray(d.injuries) || !d.injuries.length) return null;
    // When THIS report was read (seconds). The answer is kept for 45 seconds and handed out again, so the time is put on
    // the answer itself the first time it is seen: every board built from the same answer carries the same time, and
    // the logger can tell a second report from the first one read twice.
    if (!Object.prototype.hasOwnProperty.call(d, 'readAt')) { try { Object.defineProperty(d, 'readAt', { value: Math.floor(Date.now() / 1000), enumerable: false }); } catch (e) { /* frozen: no time */ } }
    // named: the teams this report has a section for, by name, whether or not anybody is listed in it. A team with a
    // section (or with other players listed) is COVERED by the report, so a player of its who is no longer there has
    // come off it. A team the report does not mention at all is not covered: nothing is known about its players, and
    // "not mentioned" was being read as "cleared".
    // ...and a section only covers its team when it is WHOLE: it has a list (an empty one is a list: nobody of theirs
    // is hurt), and every entry on the list names a player and can be placed on a team. A section whose list is
    // missing, or one entry of which has lost its team, says less than it should about that team: its other players
    // are still listed, but nobody is cleared by not being found in it. (A named team with no list, and a quarterback
    // listed as out whose team had dropped off his entry, were both announced as off the report.) The teams of such
    // sections are kept in `partial`; an entry that cannot be placed on any team at all makes the whole report
    // partial (`loose`), since there is no telling whose player it is.
    const by = {}; const named = new Set(); const partial = new Set(); let loose = false;
    for (const t of d.injuries || []) {
      if (!t || typeof t !== 'object') { loose = true; continue; }
      const names = [t.displayName, t.team && t.team.displayName, t.abbreviation, t.team && t.team.abbreviation].filter(Boolean).map(nameKey);
      const own = t.abbreviation || (t.team && t.team.abbreviation) || null; // the section's own team code, when it gives one
      let whole = Array.isArray(t.injuries);
      for (const i of whole ? t.injuries : []) {
        const a = i && i.athlete; const who = a && (a.displayName || a.lastName);
        const ab = (a && a.team && a.team.abbreviation) || own;
        if (!who || !ab) { whole = false; if (!ab && !names.length) loose = true; continue; }
        if (a.team && a.team.abbreviation && own && a.team.abbreviation !== own) { partial.add(nameKey(a.team.abbreviation)); whole = false; } // filed under another team's section: neither section is to be trusted, the one he is in or the one he names
        if (!(a.team && a.team.abbreviation)) whole = false; // placed by his section, not by his own entry: listed, but the section is not whole
        (by[ab] = by[ab] || []).push(slimInj(i));
      }
      for (const nm of names) { named.add(nm); if (!whole) partial.add(nm); }
      if (!whole && !names.length) loose = true;
    }
    return { by, named, partial, loose, at: Number.isFinite(d.readAt) ? d.readAt : null };
  }).catch(() => null);
}
// NBA scoring leaders, used only to decide whose absence is worth a mention.
function stars() {
  return espnGet('https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false&page=1&limit=220&sort=offensive.avgPoints%3Adesc', 6 * 3600 * 1000).then((d) => {
    const idx = (cat, name) => { const c = (d.categories || []).find((x) => x.name === cat); return c ? (c.names || []).indexOf(name) : -1; };
    const iP = idx('offensive', 'avgPoints'); const iM = idx('general', 'avgMinutes'); const iG = idx('general', 'gamesPlayed');
    const out = {};
    for (const row of d.athletes || []) {
      const val = (cat, i) => { const c = (row.categories || []).find((x) => x.name === cat); const v = c && i >= 0 ? (c.values || c.totals || [])[i] : null; const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
      const a = row.athlete || {}; const ppg = val('offensive', iP); if (ppg === null) continue;
      out[nameKey(a.displayName)] = { ppg, mpg: val('general', iM), gp: val('general', iG), team: a.teamShortName || null };
    }
    return out;
  }).catch(() => ({}));
}
// How much a missing player is roughly worth, in points of spread. A guide, not a measurement.
function worth(L, inj, team, starMap) {
  if (L.key === 'nba') {
    const s = starMap && starMap[nameKey(inj.name)];
    if (s && s.gp >= 2) {
      if (s.ppg >= 26) return { lo: 4, hi: 6, why: Math.round(s.ppg) + ' points a game' };
      if (s.ppg >= 21) return { lo: 2.5, hi: 4, why: Math.round(s.ppg) + ' points a game' };
      if (s.ppg >= 16) return { lo: 1, hi: 2.5, why: Math.round(s.ppg) + ' points a game' };
      if (s.mpg >= 31) return { lo: 0.5, hi: 1.5, why: Math.round(s.mpg) + ' minutes a game' };
    }
    if (team && team.leaders.some((l) => nameKey(l.name) === nameKey(inj.name) && /points|rating/i.test(l.cat))) return { lo: 1.5, hi: 4, why: 'team scoring leader' };
    return null;
  }
  const lead = team ? team.leaders.find((l) => nameKey(l.name) === nameKey(inj.name)) : null;
  if (lead && /pass/i.test(lead.cat)) return { lo: 3, hi: 7, why: 'starting quarterback' };
  if (inj.pos === 'QB' && !team) return { lo: 3, hi: 7, why: 'quarterback' };
  if (lead) return { lo: 0.5, hi: 1.5, why: /rush/i.test(lead.cat) ? 'lead runner' : 'lead receiver' };
  return null;
}

function standings(L) {
  return espnGet('https://site.api.espn.com/apis/v2/sports/' + L.espn + '/standings', 30 * 60000).then((d) => {
    const rows = []; let names = null;
    const walk = (n) => { if (n.standings && n.standings.entries) for (const e of n.standings.entries) rows.push(e); for (const c of n.children || []) walk(c); };
    walk(d);
    const by = {};
    for (const e of rows) {
      const S = {}; for (const s of e.stats || []) if (s.name) S[s.name] = typeof s.value === 'number' ? s.value : s.displayValue;
      names = names || Object.keys(S);
      const w = Number(S.wins) || 0; const l = Number(S.losses) || 0; const t = Number(S.ties) || 0; const gp = w + l + t;
      const pf = typeof S.avgPointsFor === 'number' ? S.avgPointsFor : gp ? Number(S.pointsFor) / gp : null;
      const pa = typeof S.avgPointsAgainst === 'number' ? S.avgPointsAgainst : gp ? Number(S.pointsAgainst) / gp : null;
      if (e.team && e.team.abbreviation) by[e.team.abbreviation] = { w, l, t, gp, pf: r1(pf), pa: r1(pa), net: pf !== null && pa !== null ? r1(pf - pa) : null, streak: typeof S.streak === 'number' ? S.streak : null };
    }
    const rank = (key, hiGood, out) => { const list = Object.keys(by).filter((k) => by[k][key] !== null).sort((x, y) => (hiGood ? by[y][key] - by[x][key] : by[x][key] - by[y][key])); list.forEach((k, i) => { by[k][out] = i + 1; }); };
    rank('pf', true, 'offRank'); rank('pa', false, 'defRank'); rank('net', true, 'netRank');
    return { by, n: Object.keys(by).length, names };
  }).catch(() => null);
}

// ---------- NFL efficiency from nflverse ----------
function csvRows(text) {
  const rows = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
// before: only weeks before this one count (the week of the game being looked at), so a comparison shown for a game
// that has kicked off is the one that could be made before it. Without it: the season so far.
// A cell that is empty or not a number is missing. It is left out of that team's sum and counted (gaps); it used to be
// added as 0, which is an average play, not an unknown one.
function nflStrength(before) {
  const cut = Number.isFinite(before) && before > 0 ? before : null;
  return cached('nflverse-team' + (cut ? '-w' + cut : ''), 6 * 3600 * 1000, async () => {
    const year = new Date().getUTCMonth() >= 7 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1; // season starts in September
    const url = 'https://github.com/nflverse/nflverse-data/releases/download/stats_team/stats_team_week_' + year + '.csv';
    const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' }); if (!r.ok) throw new Error('nflverse ' + r.status);
    const rows = csvRows(await r.text()); const head = rows.shift(); const col = (n) => head.indexOf(n);
    const C = { team: col('team'), opp: col('opponent_team'), game: col('game_id'), type: col('season_type'), week: col('week'), att: col('attempts'), sk: col('sacks_suffered'), car: col('carries'), pe: col('passing_epa'), re: col('rushing_epa') };
    if (['team', 'opponent_team', 'game_id', 'season_type', 'week', 'attempts', 'sacks_suffered', 'carries', 'passing_epa', 'rushing_epa'].some((k) => col(k) < 0)) throw new Error('nflverse columns');
    const games = {}; let maxWeek = 0; let gaps = 0;
    const cell = (v) => { if (v === undefined || v === null || String(v).trim() === '' || String(v).trim() === 'NA') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
    for (const x of rows) {
      if (x.length < head.length || x[C.type] !== 'REG') continue;
      const wk = cell(x[C.week]); if (wk === null || (cut && wk >= cut)) continue;
      const att = cell(x[C.att]); const sk = cell(x[C.sk]); const car = cell(x[C.car]); const pe = cell(x[C.pe]); const re = cell(x[C.re]);
      const pass = att !== null && sk !== null && pe !== null && att + sk > 0; const rush = car !== null && re !== null && car > 0; if (!pass || !rush) gaps++;
      games[x[C.game] + '|' + x[C.team]] = { team: x[C.team], opp: x[C.opp], game: x[C.game], drop: pass ? att + sk : 0, car: rush ? car : 0, pe: pass ? pe : 0, re: rush ? re : 0 };
      maxWeek = Math.max(maxWeek, wk);
    }
    const T = {}; const get = (k) => (T[k] = T[k] || { g: 0, oDrop: 0, oCar: 0, oPe: 0, oRe: 0, dDrop: 0, dCar: 0, dPe: 0, dRe: 0 });
    for (const g of Object.values(games)) {
      const t = get(g.team); t.g++; t.oDrop += g.drop; t.oCar += g.car; t.oPe += g.pe; t.oRe += g.re;
      const o = get(g.opp); o.dDrop += g.drop; o.dCar += g.car; o.dPe += g.pe; o.dRe += g.re; // what this team did is what its opponent allowed
    }
    const by = {};
    for (const [k, t] of Object.entries(T)) {
      const div = (x, y) => (y > 0 ? x / y : null);
      by[k] = { g: t.g, plays: { pass: t.oDrop, rush: t.oCar, passFaced: t.dDrop, rushFaced: t.dCar }, off: div(t.oPe + t.oRe, t.oDrop + t.oCar), offPass: div(t.oPe, t.oDrop), offRush: div(t.oRe, t.oCar), def: div(t.dPe + t.dRe, t.dDrop + t.dCar), defPass: div(t.dPe, t.dDrop), defRush: div(t.dRe, t.dCar) };
    }
    const rank = (key, hiGood) => { const list = Object.keys(by).filter((k) => by[k][key] !== null).sort((x, y) => (hiGood ? by[y][key] - by[x][key] : by[x][key] - by[y][key])); list.forEach((k, i) => { by[k][key + 'Rank'] = i + 1; }); };
    ['off', 'offPass', 'offRush'].forEach((k) => rank(k, true)); ['def', 'defPass', 'defRush'].forEach((k) => rank(k, false)); // for a defence, fewer points allowed per play is better
    for (const t of Object.values(by)) for (const k of ['off', 'offPass', 'offRush', 'def', 'defPass', 'defRush']) t[k] = r3(t[k]);
    return { by, week: maxWeek, n: Object.keys(by).length, season: year, before: cut, gaps };
  }).catch(() => null);
}

// ---------- Kalshi ----------
function parseEvent(ev) {
  const m = /^KX[A-Z]+-(\d{2})([A-Z]{3})(\d{2})([A-Z]+)$/.exec(String(ev || '')); if (!m || !MON[m[2]]) return null;
  return { day: '20' + m[1] + MON[m[2]] + m[3], teams: m[4], suffix: ev.slice(ev.indexOf('-') + 1) };
}
const px = (m) => { const b = num(m.yes_bid_dollars); const a = num(m.yes_ask_dollars); return { bid: b !== null && b > 0 ? b : null, ask: a !== null && a > 0 && a < 1 ? a : null, bidSize: b !== null && b > 0 ? num(m.yes_bid_size_fp) : null, askSize: a !== null && a > 0 && a < 1 ? num(m.yes_ask_size_fp) : null }; }; // askSize: null when Kalshi does not say
const KX_PAGES = 6; // pages of 200 open markets read per league: far more than a full slate
function kalshiGames(L) {
  return cached('kx-' + L.key, 4000, async () => {
    // Every page. A game's two markets can fall either side of a page break, and a game with one side was dropped.
    const quoteAt = Math.floor(Date.now() / 1000); // conservative across all pages
    const markets = []; let cursor = ''; const seenCur = new Set(); const clock = chain();
    for (let page = 0; page < KX_PAGES; page++) {
      // The pages share one time budget. A list cut short would silently drop games (and one side of a game), so
      // running out of time is a failure of the whole list, said as one, not a shorter list.
      if (page && clock.out()) throw new Error('Kalshi did not finish listing the games in time.');
      const d = await kget('/markets', Object.assign({ series_ticker: L.series, status: 'open', limit: 200 }, cursor ? { cursor } : {}), clock.opts());
      for (const m of d.markets || []) markets.push(m);
      cursor = d.cursor || ''; if (!cursor || seenCur.has(cursor) || !(d.markets || []).length) break; seenCur.add(cursor);
    }
    const by = new Map();
    for (const m of markets) {
      if (!m || !m.ticker || !m.event_ticker) continue;
      // Asked for open markets, and each row is still checked: one that says it is closed, settled or paused is not a
      // market anybody can trade, whatever list it came back in. (A game with one such side is dropped below.)
      if (m.status !== undefined && m.status !== null && m.status !== 'active' && m.status !== 'open') continue;
      const p = parseEvent(m.event_ticker); if (!p) continue;
      const code = m.ticker.split('-').pop();
      const e = by.get(m.event_ticker) || { event: m.event_ticker, day: p.day, teams: p.teams, suffix: p.suffix, occ: ts(m.occurrence_datetime), sides: {} };
      // rule: the contract's own wording, when the list carries it. Kept as text and shown as text: nothing here reads a settlement rule out of it.
      e.sides[code] = Object.assign({ code, city: m.yes_sub_title, ticker: m.ticker, last: num(m.last_price_dollars), vol: Math.round(num(m.volume_fp) || 0), rule: typeof m.rules_primary === 'string' && m.rules_primary.trim() ? m.rules_primary.trim().slice(0, 400) : null }, px(m));
      by.set(m.event_ticker, e);
    }
    const out = [];
    for (const e of by.values()) {
      const codes = Object.keys(e.sides); if (codes.length !== 2) continue;
      // the ticker lists the visiting team first
      let away = codes.find((c) => e.teams.startsWith(c) && e.teams.slice(c.length) === codes.find((x) => x !== c));
      if (!away) away = codes.find((c) => e.teams.startsWith(c)) || codes[0];
      const home = codes.find((c) => c !== away);
      out.push({ quoteAt, event: e.event, day: e.day, suffix: e.suffix, occ: e.occ, a: e.sides[away], b: e.sides[home] });
    }
    return out;
  });
}
// A failed request must not turn a known schedule into a default, nor
// silently extend its use for new prices. Keep a bounded reference per
// series and suppress immediate repeated attempts during an outage.
const feeHistory = new Map();
const readTerms = (series) => cached('fee-' + series, 5 * 3600 * 1000, async () => {
  const { series: row = {} } = await kget('/series/' + series);
  const raw = row.fee_multiplier;
  const mult = typeof raw === 'number' || (typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw.trim())) ? Number(raw) : NaN;
  if (!['quadratic', 'quadratic_with_maker_fees'].includes(row.fee_type) || !(mult > 0 && Number.isFinite(mult))) {
    throw Object.assign(new Error('Unrecognized series fee'), { unsupported: true });
  }
  return { maker: row.fee_type === 'quadratic_with_maker_fees', mult, verified: true, checked: Date.now() };
});
async function seriesFee(series) {
  const at = Date.now();
  const old = feeHistory.get(series);
  const prior = old && old.last && at >= old.last.checked && at - old.last.checked < 24 * 3600e3 ? old.last : null;
  const unavailable = () => ({ maker: null, mult: null, verified: false,
    previous: prior ? { mult: prior.mult, maker: prior.maker, checked: prior.checked } : null });
  // Refresh an hour early. A failed request never extends the six-hour
  // validity window. An explicit unsupported schedule stops pricing at once.
  const fallback = invalid => !invalid && prior && Date.now() - prior.checked < 6 * 3600e3 ? prior : unavailable();
  if (old && old.retry > at && old.retry - at <= 15000) return fallback(old.invalid);
  if (!old && feeHistory.size >= 64) feeHistory.delete(feeHistory.keys().next().value);
  try {
    const terms = await readTerms(series);
    feeHistory.set(series, { last: terms, retry: 0 });
    return terms;
  } catch (e) {
    const invalid = !!((e && e.unsupported) || (old && old.invalid));
    feeHistory.set(series, { last: prior, invalid, retry: Date.now() + 15000 });
    return fallback(invalid);
  }
}

// The ask of one side, if it is an offer somebody could take: a price strictly inside 0 to 1, something offered at it
// (when Kalshi says how much) and not under the bid. The one rule in assets/core.js, which the logger applies too. A
// gap, a "cheaper than the sportsbook" or a "score model says" built on an empty or crossed ask pointed at a price that
// was not there.
const takeable = (side) => { const b = core.buyable({ bid: side.bid, ask: side.ask, askSize: side.askSize }); return b.ok ? b.ask : null; };

// ---------- the list of games ----------
async function enrich(L) {
  const now = Date.now(); const today = etDay(now); const yest = etDay(now - 86400000);
  const games = await kalshiGames(L);
  // Kalshi's fee for this series, with the series' own multiplier in it, wherever a gap is worked out "after the fee".
  const fm = (await seriesFee(L.series)).mult; const feeOf = (p) => fee(p) * fm;
  const lastDay = etDay(now + L.horizon * 86400000);
  // Today's and yesterday's scoreboards are read whether or not Kalshi lists a game on them: a game is a game without a
  // market (the desk shows it with "not listed"), and one whose market has just closed is still worth looking back at.
  const days = [...new Set(games.map((g) => g.day).concat([today, yest]))].filter((d) => d >= yest && d <= lastDay).sort();
  const [boards, inj, starMap] = await Promise.all([
    Promise.all(days.map((d) => scoreboard(L, d, d === today || (d === yest && games.some((g) => g.day === d))))), // yesterday's board is read every few seconds only while Kalshi still lists one of its games; otherwise every five minutes (its games are over)
    injuries(L), L.key === 'nba' ? stars() : null,
  ]);
  const byDay = {}; days.forEach((d, i) => { byDay[d] = boards[i]; });
  const ec = ESPN_CODE[L.key];
  const out = []; const used = new Set();
  for (const g of games) {
    const ea = ec[g.a.code] || g.a.code; const eb = ec[g.b.code] || g.b.code;
    let e = (byDay[g.day] || []).find((x) => x.home.abbr === eb && x.away.abbr === ea) || null;
    let flipped = false;
    if (!e) { e = (byDay[g.day] || []).find((x) => x.home.abbr === ea && x.away.abbr === eb) || null; flipped = !!e; }
    // Kalshi lists the visitor first. If ESPN disagrees, trust ESPN.
    const A = flipped ? g.b : g.a; const B = flipped ? g.a : g.b; if (e) used.add(e.id);
    // ESPN's start is the real one. Without ESPN it is guessed from the market's expiry (three hours before), which can
    // be a minute or more out, so it is marked as an estimate and nothing that depends on the exact start is settled on it.
    const start = e ? e.start : g.occ ? g.occ - 3 * 3600 : null; const startSrc = e ? 'espn' : start ? 'est' : null;
    const known = !!e && e.state !== null; // the scoreboard has the game AND says where it stands; otherwise the start time is all there is to go on
    const cz = known ? coarse(e.state, e.kind) : null;
    const state = known ? cz.state : (start && start < now / 1000 ? 'live' : 'upcoming');
    // 'unsure': the scoreboard has the game and does not say where it stands. Either it gives no status and the listed
    // start has passed ("in play" is then the clock's word, not the feed's), or what it gives contradicts itself.
    const halt = cz && cz.halt ? cz.halt : e && (known ? mixed(e.state, e.done) : state === 'live') ? 'unsure' : null;
    const side = (k, t) => ({ id: t ? t.id : null, abbr: t ? t.abbr : null, code: k.code, name: t ? t.nick : k.city || k.code, full: t ? t.full : k.city, ticker: k.ticker, bid: k.bid, ask: k.ask, bidSize: k.bidSize, askSize: k.askSize, last: k.last, score: t && state !== 'upcoming' ? t.score : null, record: t ? t.record : null });
    const a = side(A, e ? e.away : null); const b = side(B, e ? e.home : null);
    const midA = mid(a.bid, a.ask); const midB = mid(b.bid, b.ask);
    const book = known && e.odds && e.state === 'pre' && halt !== 'postponed' && halt !== 'canceled' && halt !== 'unsure' ? e.odds : null; // a pre-game line only when the feed itself says the game has not started, and is still to be played as listed
    // is either side cheaper on Kalshi than the sportsbook's price with the margin removed?
    let gap = null;
    if (fm !== null && book && book.a !== null) for (const [k, fair] of [['a', book.a], ['b', book.b]]) {
      const ask = takeable(k === 'a' ? a : b); if (ask === null || ask < 0.15 || ask > 0.85) continue;
      const edge = fair - ask - feeOf(ask); if (!gap || edge > gap.edge) gap = { side: k, edge: r3(edge), fair, ask };
    }
    const listInj = (abbr, team) => {
      const all = (inj && inj.by[abbr]) || []; const key = [];
      const keys = [abbr, team && team.full, team && team.abbr].filter(Boolean).map(nameKey);
      // covered: the report has this team in it, whole. Never when the team's section (or the report) is partial.
      const covered = !!inj && !inj.loose && !keys.some((k) => inj.partial && inj.partial.has(k)) && (all.length > 0 || keys.some((k) => inj.named.has(k)));
      for (const i of all) { const w = worth(L, i, team, starMap); if (w) key.push(Object.assign({}, i, { lo: w.lo, hi: w.hi, why: w.why, fresh: i.t ? now / 1000 - i.t < 86400 : false })); }
      key.sort((x, y) => y.hi - x.hi || (y.t || 0) - (x.t || 0));
      // names: EVERYBODY the report lists for this team, whether or not they are judged worth a mention. Who is "key"
      // changes with what else is known (the scoreboard's leaders, a position), and a player who drops out of the key
      // list is still on the report. The logger uses these to tell "off the report" from "no longer key" (see watch).
      return { key, others: all.length - key.length, covered, names: all.map((i) => i.name).filter(Boolean), ids: all.map((i) => i.aid).filter(Boolean), at: inj ? inj.at : null }; // ids: the source's own id for each listed player; at: when the report was read
    };
    out.push({
      league: L.key, scoreAt: e ? e.scoreAt : null, quoteAt: g.quoteAt, event: g.event, suffix: g.suffix, day: g.day, espnId: e ? e.id : null, status: e ? e.kind : null, halt, start, startSrc, state, text: e ? e.text : null, period: e ? e.period : 0, clock: e ? e.clock : null,
      a, b, midA: r3(midA !== null ? midA : midB !== null ? 1 - midB : null), volume: A.vol + B.vol, book, gap,
      inj: { a: listInj(e ? e.away.abbr : ea, e ? e.away : null), b: listInj(e ? e.home.abbr : eb, e ? e.home : null) },
      note: e ? e.note : null, weather: e && !e.indoor ? e.weather : null, sit: e ? e.sit : null, teams: e ? { a: e.away, b: e.home } : null, hasInj: !!inj, fm,
      rules: { a: A.rule || null, b: B.rule || null }, // for the game desk only: not on the board, not in the logger's list
    });
  }
  out.sort((x, y) => (x.start || 0) - (y.start || 0));
  // Games on today's or yesterday's scoreboard that no Kalshi market was matched to. They ride along on the list (not in
  // it: everything that reads the list expects a market), for the desk.
  const loose = []; const seen = new Set();
  for (const d of [yest, today]) for (const e of byDay[d] || []) {
    if (used.has(e.id) || seen.has(e.id)) continue; seen.add(e.id);
    if (e.state === null) continue; // no status: nothing can be said about where this game stands, so it is not listed as anything
    const cz = coarse(e.state, e.kind); const state = cz.state === 'closing' ? 'final' : cz.state; const halt = cz.halt || (mixed(e.state, e.done) ? 'unsure' : null);
    const side = (t) => ({ id: t.id, abbr: t.abbr, code: t.abbr, name: t.nick, full: t.full, ticker: null, bid: null, ask: null, bidSize: null, askSize: null, last: null, score: state !== 'upcoming' ? t.score : null, record: t.record });
    loose.push({ league: L.key, scoreAt: e.scoreAt, key: L.key + ':' + e.id, event: null, espnId: e.id, start: e.start, startSrc: 'espn', state, status: e.kind, halt, text: e.text, period: e.period, clock: e.clock, a: side(e.away), b: side(e.home), sit: e.sit, note: e.note, book: state === 'upcoming' && halt !== 'unsure' ? e.odds : null });
  }
  loose.sort((x, y) => (x.start || 0) - (y.start || 0)); out.loose = loose;
  return out;
}
const rich = (L) => cached('rich-' + L.key, 5000, () => enrich(L));
const showInj = (i) => /^(Out|Doubtful|Questionable|Day-to-day)$/.test(i.tag);
const injLite = (i) => ({ name: i.name, pos: i.pos, tag: i.tag, part: i.part, t: i.t, fresh: i.fresh, lo: i.lo, hi: i.hi, why: i.why });

async function board(league) {
  const L = LEAGUES[league]; if (!L) throw new Error('Unknown league.');
  const all = await rich(L); const now = Date.now() / 1000;
  const games = all.filter((g) => !(g.state === 'upcoming' && g.start && g.start - now > L.horizon * 86400)).map((g) => ({
    league: g.league, event: g.event, key: g.espnId ? L.key + ':' + g.espnId : L.key + ':k:' + g.event, espnId: g.espnId, status: g.status, halt: g.halt || null, start: g.start, startSrc: g.startSrc, state: g.state, text: g.text, period: g.period, clock: g.clock, a: g.a, b: g.b, midA: g.midA, volume: g.volume,
    book: g.book ? { name: g.book.name, a: g.book.a, b: g.book.b, line: g.book.line, total: g.book.total, text: g.book.text } : null, gap: g.gap, note: g.note,
    sit: g.sit ? (g.state === 'live' ? g.sit : { text: g.sit.text }) : null, // the whole situation only while the game is in play: the board is read every few seconds by every open page
    inj: { a: g.inj.a.key.filter(showInj).slice(0, 3).map(injLite), b: g.inj.b.key.filter(showInj).slice(0, 3).map(injLite) },
  }));
  // injury watch: important players listed for teams that play soon
  const watch = [];
  for (const g of all) {
    if (!(g.state === 'upcoming' && g.start && g.start - now < L.watchH * 3600)) continue;
    for (const k of ['a', 'b']) for (const i of g.inj[k].key.filter(showInj)) watch.push(Object.assign(injLite(i), { team: g[k].code, event: g.event, note: i.note }));
  }
  watch.sort((x, y) => (y.t || 0) - (x.t || 0));
  // extra: games with no Kalshi market (see enrich). Same fields as a game, with no event, no ticker and no prices.
  const extra = (all.loose || []).map((g) => Object.assign({}, g, { sit: g.sit ? (g.state === 'live' ? g.sit : { text: g.sit.text }) : null, book: g.book ? { name: g.book.name, a: g.book.a, b: g.book.b, line: g.book.line, total: g.book.total, text: g.book.text } : null }));
  return { asOf: new Date().toISOString(), league: L.key, label: L.label, games, extra, watch: watch.slice(0, 40), scores: all.some((g) => g.espnId) || extra.length > 0, injuries: all.some((g) => g.hasInj) };
}

// ---------- one game ----------
async function pricePath(L, ticker, from, to) {
  const d = await kget('/series/' + L.series + '/markets/' + ticker + '/candlesticks', { start_ts: from, end_ts: to, period_interval: 1 });
  const pts = [];
  for (const c of d.candlesticks || []) {
    const b = num(c.yes_bid && c.yes_bid.close_dollars); const a = num(c.yes_ask && c.yes_ask.close_dollars);
    let x = b !== null && a !== null && a - b <= 0.06 ? mid(b, a) : null;
    if (x === null && c.price && num(c.volume_fp) > 0) x = num(c.price.close_dollars);
    if (x !== null && x > 0 && x < 1) pts.push([c.end_period_ts, Math.round(x * 1000) / 1000]);
  }
  return pts;
}
// Chance the home team wins from here: the score gap as a random walk around the pre-game expectation
// (Stern 1994). It knows the score, the clock and the pre-game price. It does not know who has the ball.
// The formula itself is in assets/core.js, the one copy the logger and the page also use.
function liveModel(L, preHome, lead, period, clock) { return core.winProb(L.key, preHome, lead, period, clock); }
// kind: how the contract reads its strike, from Kalshi's own field. 'strict': Yes needs MORE than the strike.
// 'inclusive': the strike itself is enough. null: the list did not say, and it is not assumed (it used to be taken as
// strict for every contract). The two only differ when the result lands exactly on a whole-number strike.
const strikeKind = (m) => { const t = String((m && m.strike_type) || '').toLowerCase(); return t === 'greater' ? 'strict' : t === 'greater_or_equal' ? 'inclusive' : null; };
function ladder(markets) {
  return (markets || []).map((m) => Object.assign({ code: (/-([A-Z]+)\d+$/.exec(m.ticker) || [])[1] || null, strike: typeof m.floor_strike === 'number' ? m.floor_strike : num(m.floor_strike), kind: strikeKind(m), vol: Math.round(num(m.volume_fp) || 0) }, px(m))).filter((x) => x.strike !== null);
}
// Is a sportsbook line the same bet as a yes/no contract at the same number? Only at a half point. At a whole number
// the book refunds both sides when the result lands on it and the contract pays one of them, so the book's price
// (worked out between two sides that can both get their money back) is not the chance of the contract's Yes.
// No comparison is made there, and the row says why.
const sameBet = (strike, line) => strike === line && Math.abs(strike - Math.round(strike)) > 1e-9;
const whole = (x) => Math.abs(x - Math.round(x)) < 1e-9;
// Which Polymarket outcome is our side a and which is side b: [index of a, index of b], or null when it is not certain.
function outcomeOrder(names, g) {
  if (!Array.isArray(names) || names.length !== 2) return null;
  const nz = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const is = (team, out) => { const o = nz(out); if (!o) return false; return [team.name, team.full, team.code].map(nz).filter(Boolean).some((t) => t === o || (' ' + t + ' ').includes(' ' + o + ' ') || (' ' + o + ' ').includes(' ' + t + ' ')); };
  const a0 = is(g.a, names[0]); const a1 = is(g.a, names[1]); const b0 = is(g.b, names[0]); const b1 = is(g.b, names[1]);
  if (a0 && b1 && !a1 && !b0) return [0, 1];
  if (a1 && b0 && !a0 && !b1) return [1, 0];
  return null;
}
function polyGame(L, g) {
  const day = g.day.slice(0, 4) + '-' + g.day.slice(4, 6) + '-' + g.day.slice(6, 8);
  const alt = (c) => [...new Set([PM_CODE[L.key][c], c.toLowerCase(), (ESPN_CODE[L.key][c] || c).toLowerCase()].filter(Boolean))];
  // Our order first (away team first, as Polymarket names its games), then the other way round in case ours has flipped.
  const slugs = []; for (const [p, q] of [[g.a.code, g.b.code], [g.b.code, g.a.code]]) for (const x of alt(p)) for (const y of alt(q)) slugs.push(L.key + '-' + x + '-' + y + '-' + day);
  // What is kept for 30 seconds is Polymarket's own answer, in Polymarket's order, with the time it arrived. It is
  // matched to our two teams by name on EVERY read, never once and remembered: the two sides of a game swap places
  // when the score source drops out, and a remembered [a, b] then belongs to the other team (Denver's 18c bid was
  // showing as 81c until the cache ran out). If the names do not settle it one-to-one there is no price at all.
  return cached('pm-game-' + g.event, 30000, async () => {
    for (const slug of [...new Set(slugs)].slice(0, 6)) {
      const d = await getJson('https://gamma-api.polymarket.com/events?slug=' + slug, { label: 'Polymarket', ua: UA, timeout: 6000, tries: 2 }).catch(() => null);
      const e = d && d[0]; if (!e) continue;
      const m = (e.markets || []).find((x) => x.sportsMarketType === 'moneyline') || null; if (!m) continue;
      let prices = null; try { prices = JSON.parse(m.outcomePrices).map(Number); } catch (err) { prices = null; }
      let names = null; try { names = JSON.parse(m.outcomes); } catch (err) { names = null; }
      // What each outcome sells for: the first outcome's best bid, and one minus its best ask for the second (the same order book seen from the other side).
      // ...but only from a book that can be traded: the market open, active and taking orders, and its bid not above
      // its ask. A closed market still reports its last best bid, and a crossed book turned round gives the other
      // outcome a price nobody is quoting (an 81c bid over a 75c ask made Denver 25c).
      const shut = m.closed === true || m.active === false || m.acceptingOrders === false || m.archived === true;
      const bb = Number(m.bestBid); const ba = Number(m.bestAsk); const book = !shut && bb > 0 && bb < 1 && ba > 0 && ba < 1 && bb <= ba + 1e-9;
      const sell = book ? [bb, Math.round((1 - ba) * 1000) / 1000] : null;
      // tokens: Polymarket's own id for each outcome, in the order it lists them. Carried through, turned into our team
      // order below, so a saved position can name the exact outcome it holds and is never priced off the other one.
      let tokens = null; try { tokens = JSON.parse(m.clobTokenIds).map(String); } catch (err) { tokens = null; }
      return { slug, cond: m.conditionId, title: e.title, prices, sell, names, tokens: Array.isArray(tokens) && tokens.length === 2 ? tokens : null, shut, crossed: !shut && bb > 0 && ba > 0 && bb > ba + 1e-9, volume: Math.round(Number(m.volume) || 0), at: Date.now() };
    }
    return null;
  }).then((raw) => {
    if (!raw) return null;
    const ix = outcomeOrder(raw.names, g); const turn = (v) => (ix && v && v.length === 2 ? [v[ix[0]], v[ix[1]]] : null);
    return { slug: raw.slug, cond: raw.cond, title: raw.title, price: turn(raw.prices), bid: turn(raw.sell), names: turn(raw.names), matched: !!ix, tokens: turn(raw.tokens), shut: !!raw.shut, crossed: !!raw.crossed, volume: raw.volume, at: raw.at };
  }).catch(() => null);
}
// The pre-game price of a game that has started: the last two-sided Kalshi quote at or before the start, read from
// Kalshi's own minute-by-minute history for side a's market and judged by assets/core.js pregame (two-sided, not
// crossed, no wider than 10c). The game's page uses it, and the compact feed carries the same figure to the logger,
// which stores it. One source, one rule, one number: the page and the logger used to work it out separately, from
// different samples and with different limits on the spread, and could back opposite teams from the same score.
// Returns { p, t } (p null when no quote qualified), or undefined when the history cannot be read yet.
const PRE_SETTLE = 30; // seconds after the start before the last pre-game minute is taken as final
async function pregameQuote(L, g) {
  const now = Date.now() / 1000; if (!g || !g.start || !g.a || !g.a.ticker || now < g.start + PRE_SETTLE) return undefined;
  try {
    return await cached('pre:' + g.a.ticker + ':' + g.start, 6 * 3600 * 1000, async () => {
      const d = await kget('/series/' + L.series + '/markets/' + g.a.ticker + '/candlesticks', { start_ts: g.start - 6 * 3600, end_ts: g.start, period_interval: 1 });
      const pg = core.pregame((d.candlesticks || []).map((c) => ({ t: c.end_period_ts, bid: num(c.yes_bid && c.yes_bid.close_dollars), ask: num(c.yes_ask && c.yes_ask.close_dollars) })), g.start);
      return pg ? { p: pg.p, t: pg.t } : { p: null, t: null };
    });
  } catch (e) { return undefined; }
}

function buildRead(L, g, x) {
  const out = { level: 'none', title: '', why: [], side: null };
  const nm = (k) => g[k].name; const c = (x) => { const v = Math.round(x * 1000) / 10; return (v === Math.round(v) ? Math.round(v) : v.toFixed(1)) + '¢'; };
  // A game that is off its normal course: nothing is compared with its price. What a bet or a contract does then is
  // the book's or the exchange's rule, which is not known here.
  if (g.halt === 'unsure') { out.title = 'The scoreboard does not say where this game stands. Nothing here compares its price with anything until it does.'; out.why = ['It gives no status, or says in play and completed at once. The score and clock shown are what it listed, and may not be the game as it is.']; return out; }
  if (g.halt) { out.title = 'This game is ' + ({ postponed: 'postponed', canceled: 'cancelled', suspended: 'suspended', delayed: 'delayed', forfeit: 'a forfeit' }[g.halt] || g.halt) + '. Nothing here compares its price with anything until it is being played again.'; out.why = ['Whether a contract on it stands, is void or carries over is in the contract\'s own rules on Kalshi.']; return out; }
  if (g.state === 'closing') { out.title = 'Game over. The market is settling.'; return out; }
  if (x.fm === null) { out.title = 'Fee schedule unavailable. No price comparison.'; return out; }
  const fresh = [];
  for (const k of ['a', 'b']) for (const i of g.inj[k].key) if (i.fresh && showInj(i)) fresh.push(g[k].code + ': ' + i.name + ' ' + i.tag.toLowerCase() + (i.part ? ' (' + i.part.toLowerCase() + ')' : '') + ', updated in the last day. Rough worth ' + i.lo + ' to ' + i.hi + ' points.');
  if (g.state === 'upcoming') {
    if (g.book && g.book.a !== null && g.midA !== null) {
      const diff = Math.abs(g.midA - g.book.a);
      if (g.gap && g.gap.edge >= 0.03) {
        out.level = 'lean'; out.side = g.gap.side;
        out.title = 'Kalshi is cheaper than ' + g.book.name + ' on ' + nm(g.gap.side) + ': ask ' + c(g.gap.ask) + ', sportsbook fair ' + c(g.gap.fair);
        out.why.push('Gap of ' + (g.gap.edge * 100).toFixed(1) + '¢ after the Kalshi fee. That is one sportsbook with its margin removed, not a sharp consensus.');
        out.why.push('Most gaps like this are news: check for a late injury or a line that has just moved before treating it as a price error.');
      } else {
        out.title = 'No gap. Kalshi and ' + g.book.name + ' agree to within ' + Math.max(1, Math.round(diff * 100)) + '¢.';
        out.why.push(nm('a') + ': Kalshi ' + c(g.midA) + ', sportsbook fair ' + c(g.book.a) + '. ' + nm('b') + ': Kalshi ' + c(1 - g.midA) + ', sportsbook fair ' + c(g.book.b) + '.');
      }
    } else { out.title = 'No sportsbook line to compare with yet.'; }
    if (fresh.length) { if (out.level === 'none') out.level = 'watch'; fresh.forEach((f) => out.why.push(f)); out.why.push('Injury news is the main thing that moves these prices before the game. The moneyline usually reprices within a minute or two. Spreads and totals are slower.'); }
    return out;
  }
  // in play
  if (x.model === null) { out.title = g.a.score === null || g.b.score === null ? 'In play. The score is not available, so there is no score model.' : 'In play. No score model without a live clock and a pre-game price.'; return out; }
  const fairA = 1 - x.model; let best = null;
  for (const [k, fair] of [['a', fairA], ['b', x.model]]) {
    const ask = takeable(g[k]); if (ask === null || ask < 0.15 || ask > 0.85) continue;
    const edge = fair - ask - fee(ask) * x.fm; if (!best || edge > best.edge) best = { k, fair, ask, edge };
  }
  if (best && best.edge >= 0.05) {
    out.level = 'watch'; out.side = best.k;
    out.title = 'Score model has ' + nm(best.k) + ' at ' + Math.round(best.fair * 100) + '%. Kalshi asks ' + c(best.ask) + '.';
    out.why.push('Gap of ' + (best.edge * 100).toFixed(1) + '¢ after the fee, on a model that only knows the score, the clock and the pre-game price.');
    if (L.key === 'nba') out.why.push('A 2026 study of 1,438 Kalshi NBA games found live prices move about 64% of what the score implies and drift the rest of the way later. Buying at the ask and selling at the bid still lost money in that study. If you act, rest an order.');
    else out.why.push('The model does not know who has the ball, field position or timeouts, and those matter a lot late in a football game. Treat this as a prompt to look, not a price.');
  } else {
    out.title = 'Kalshi is in line with the score.';
    out.why.push('Score model: ' + nm('a') + ' ' + Math.round(fairA * 100) + '%, ' + nm('b') + ' ' + Math.round(x.model * 100) + '%. Kalshi: ' + c(g.midA !== null ? g.midA : fairA) + ' and ' + c(g.midA !== null ? 1 - g.midA : x.model) + '.');
  }
  if (x.espn !== null) out.why.push("ESPN's own win probability has " + nm('b') + ' at ' + Math.round(x.espn * 100) + '%.');
  return out;
}

async function detail(league, event) {
  const L = LEAGUES[league]; if (!L) throw new Error('Unknown league.');
  const all = await rich(L); const g = all.find((x) => x.event === event);
  if (!g) throw new Error('This game is no longer listed on Kalshi. It has probably settled.');
  const now = Math.floor(Date.now() / 1000); const live = g.state !== 'upcoming';
  const from = live && g.start ? Math.max(now - 8 * 3600, g.start - 45 * 60) : now - 12 * 3600;
  const [path, sum, spreadM, totalM, pm, st, eff, feeInfo] = await Promise.all([
    pricePath(L, g.a.ticker, from, now).catch(() => []),
    g.espnId ? site(L, 'summary?event=' + g.espnId, live ? 8000 : 60000).catch(() => null) : null,
    cached('lad-' + L.spread + g.suffix, 10000, () => kget('/markets', { event_ticker: L.spread + '-' + g.suffix, limit: 200 })).then((d) => ladder(d.markets)).catch(() => []),
    cached('lad-' + L.total + g.suffix, 10000, () => kget('/markets', { event_ticker: L.total + '-' + g.suffix, limit: 200 })).then((d) => ladder(d.markets)).catch(() => []),
    polyGame(L, g), standings(L), L.key === 'nfl' ? nflStrength() : null, seriesFee(L.series),
  ]);
  const pq = live ? await pregameQuote(L, g) : undefined; const preSure = g.startSrc === 'espn'; // on a guessed start the figure is shown as provisional and the model is not run from it
  // pre-game price: the last Kalshi price at or before the start
  let pre = null;
  // Strictly before the start (assets/core.js pregame, the rule the logger uses too). A price from after the start already has the score in it, so it is never used.
  if (pq && pq.p !== null) pre = pq.p; // the same figure the logger is given and stores (pregameQuote)
  const lastP = path.length ? path[path.length - 1] : null;
  const midA = g.midA !== null ? g.midA : lastP ? lastP[1] : null;
  const mv = (sec) => { if (!lastP || midA === null) return null; let ref = null; for (const p of path) { if (p[0] <= now - sec) ref = p[1]; else break; } return ref === null ? null : r3(midA - ref); };
  const step = Math.max(1, Math.ceil(path.length / 180)); const chart = path.filter((p, i) => i % step === 0 || i === path.length - 1);

  // sportsbook line: the scoreboard has it before the game, the summary keeps it afterwards
  const pc = sum && sum.pickcenter && sum.pickcenter[0] ? parseOdds(sum.pickcenter[0], g.teams ? g.teams.b.abbr : null, g.teams ? g.teams.a.abbr : null) : null;
  const book = g.book || pc; const stale = !g.book; // the summary only has the closing line
  const wp = sum && Array.isArray(sum.winprobability) && sum.winprobability.length ? sum.winprobability[sum.winprobability.length - 1] : null;
  const espn = wp && typeof wp.homeWinPercentage === 'number' ? r3(wp.homeWinPercentage) : null;
  const preHome = pre !== null ? 1 - pre : book && book.b !== null ? book.b : null;
  const model = g.state === 'live' && !g.halt && preHome !== null && g.a.score !== null && g.b.score !== null ? r3(liveModel(L, preHome, g.b.score - g.a.score, g.period, g.clock)) : null; // no estimate from a clock that is not running
  const proj = sum && sum.predictor && sum.predictor.homeTeam && sum.predictor.homeTeam.gameProjection !== undefined ? num(sum.predictor.homeTeam.gameProjection) : null;

  // spread and total ladders next to the sportsbook's line
  const lines = { spread: null, total: null, stale };
  if (spreadM.length && book && book.line !== null && book.line !== 0) {
    const favK = book.line < 0 ? 'b' : 'a'; const pts = Math.abs(book.line); const fair = book.coverB === null ? null : favK === 'b' ? book.coverB : r3(1 - book.coverB);
    const rows = spreadM.filter((m) => m.code === g[favK].code).sort((x, y) => Math.abs(x.strike - pts) - Math.abs(y.strike - pts) || x.strike - y.strike).slice(0, 3).sort((x, y) => x.strike - y.strike)
      .map((m) => ({ strike: m.strike, kind: m.kind, bid: m.bid, ask: m.ask, vol: m.vol, fair: !stale && sameBet(m.strike, pts) ? fair : null, noFair: !stale && m.strike === pts && whole(pts) ? 'push' : null }));
    lines.spread = { team: g[favK].name, code: g[favK].code, line: pts, book: book.name, rows };
  }
  if (totalM.length && book && book.total !== null) {
    const rows = totalM.slice().sort((x, y) => Math.abs(x.strike - book.total) - Math.abs(y.strike - book.total) || x.strike - y.strike).slice(0, 3).sort((x, y) => x.strike - y.strike)
      .map((m) => ({ strike: m.strike, kind: m.kind, bid: m.bid, ask: m.ask, vol: m.vol, fair: !stale && sameBet(m.strike, book.total) ? book.over : null, noFair: !stale && m.strike === book.total && whole(book.total) ? 'push' : null }));
    lines.total = { line: book.total, book: book.name, rows };
  }
  // Winner, spread and total are different series. Only request terms for lines we can compare.
  await Promise.all([[lines.spread, L.spread], [lines.total, L.total]].map(async ([set, series]) => {
    if (!set) return;
    for (const r of set.rows) r.gap = null;
    if (!set.rows.some(r => r.fair != null && (r.ask != null || r.bid != null))) return;
    const terms = await seriesFee(series);
    if (!terms.verified) return;
    for (const r of set.rows) {
      if (r.fair == null) continue;
      const yes = r.ask != null ? r.fair - r.ask - fee(r.ask) * terms.mult : null;
      const no = r.bid != null ? (1 - r.fair) - (1 - r.bid) - fee(1 - r.bid) * terms.mult : null;
      if (yes !== null && yes >= 0.03) r.gap = { side: 'yes', at: r.ask, edge: r3(yes) };
      else if (no !== null && no >= 0.03) r.gap = { side: 'no', at: r3(1 - r.bid), edge: r3(no) };
    }
  }));

  // team strength
  const strength = { a: null, b: null, notes: [], source: null, week: null };
  const ea = g.teams ? g.teams.a.abbr : ESPN_CODE[L.key][g.a.code] || g.a.code; const eb = g.teams ? g.teams.b.abbr : ESPN_CODE[L.key][g.b.code] || g.b.code;
  const ord = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd', 'th', 'th', 'th', 'th', 'th', 'th'][n % 10]);
  for (const [k, ab] of [['a', ea], ['b', eb]]) {
    const s = st && st.by[ab] ? Object.assign({}, st.by[ab]) : null; const t = g.teams ? g.teams[k] : null;
    strength[k] = s ? Object.assign(s, { homeRec: t ? t.homeRec : null, roadRec: t ? t.roadRec : null }) : null;
    if (eff) { const e = eff.by[NFLVERSE_CODE[g[k].code] || g[k].code]; if (e) strength[k] = Object.assign(strength[k] || {}, { epa: e }); }
  }
  if (L.key === 'nfl' && eff && strength.a && strength.b && strength.a.epa && strength.b.epa) {
    strength.source = 'nflverse'; strength.week = eff.week;
    for (const [o, d] of [['a', 'b'], ['b', 'a']]) {
      const O = strength[o].epa; const D = strength[d].epa;
      strength.notes.push(g[o].name + ' passing ' + ord(O.offPassRank) + ' against the ' + g[d].name + ' pass defence ' + ord(D.defPassRank) + '. Running ' + ord(O.offRushRank) + ' against the run defence ' + ord(D.defRushRank) + '.');
    }
  } else if (strength.a && strength.b && strength.a.pf !== null && strength.b.pf !== null) {
    for (const [o, d] of [['a', 'b'], ['b', 'a']]) strength.notes.push(g[o].name + ' score ' + strength[o].pf + ' a game (' + ord(strength[o].offRank) + ') against the ' + g[d].name + ' allowing ' + strength[d].pa + ' (' + ord(strength[d].defRank) + ').');
  }

  // last five and rest
  const form = { a: [], b: [] }; const rest = { a: null, b: null };
  if (sum && Array.isArray(sum.lastFiveGames)) for (const blk of sum.lastFiveGames) {
    const k = g.teams && blk.team && blk.team.id === g.teams.a.id ? 'a' : g.teams && blk.team && blk.team.id === g.teams.b.id ? 'b' : null; if (!k) continue;
    const evs = (blk.events || []).map((e) => ({ t: ts(e.gameDate), res: e.gameResult, score: e.score, at: e.atVs === '@' ? '@' : 'v', opp: e.opponent ? e.opponent.abbreviation : '' })).filter((e) => e.t).sort((x, y) => y.t - x.t);
    form[k] = evs.slice(0, 5);
    if (evs.length && g.start) rest[k] = Math.max(0, Math.round((g.start - evs[0].t) / 86400));
  }
  // injuries: the summary's list for this game if it has one, else the league list
  const inj = { a: g.inj.a.key.filter(showInj).map((i) => Object.assign(injLite(i), { note: i.note })), b: g.inj.b.key.filter(showInj).map((i) => Object.assign(injLite(i), { note: i.note })), othersA: g.inj.a.others, othersB: g.inj.b.others };

  const x = { model, espn, fm: feeInfo.mult };
  const gg = Object.assign({}, g, { midA, gap: g.fm === x.fm ? g.gap : null });
  const read = buildRead(L, gg, x);
  return {
    flow: await require('./ufc').flow(g, 3600, 2).catch(() => null), // Kalshi's trade tape for this game, split by side. Two pages a market at most: a busier hour than that is reported as far back as it goes
    asOf: new Date().toISOString(), kind: 'game', league: L.key, label: L.label, event: g.event, espnId: g.espnId || null, halt: g.halt || null, state: g.state, text: g.text, period: g.period, clock: g.clock, start: g.start, note: g.note, weather: g.weather, sit: g.sit,
    a: g.a, b: g.b, midA, pre, preSure: live ? preSure : null, startSrc: g.startSrc || null, favA: (pre !== null ? pre : midA !== null ? midA : 0.5) >= 0.5, volume: g.volume, score: g.start ? { start: new Date(g.start * 1000).toISOString() } : null,
    book: book ? { name: book.name, a: book.a, b: book.b, line: book.line, total: book.total, text: book.text, mlA: book.mlA, mlB: book.mlB, stale: !g.book } : null,
    model: { live: model !== null ? { a: r3(1 - model), basis: pre !== null ? 'Kalshi price at the start' : 'sportsbook line' } : null, espn: espn !== null ? r3(1 - espn) : null, proj: proj !== null ? r3(1 - proj / 100) : null },
    pm: pm ? { price: pm.price, bid: pm.bid || null, cond: pm.cond, tokens: Array.isArray(pm.tokens) && pm.tokens.length === 2 && pm.tokens.every((x) => x !== undefined && x !== null) ? pm.tokens.map(String) : null, slug: pm.slug, volume: pm.volume, at: pm.at || null, shut: !!pm.shut, crossed: !!pm.crossed } : null, // at: when Polymarket answered, which can be up to 30 seconds before this response was built
    read, chart, move: { m5: mv(300), m15: mv(900), m60: mv(3600) }, lines, strength, form, rest, inj, makerFee: feeInfo.maker, feeMult: feeInfo.mult, previousFee: feeInfo.previous, fees: feeInfo.verified ? core.FEES.asOf : null, modelVersion: core.MODEL_VERSION, hasScores: !!g.espnId,
  };
}

// ---------- compact feed for the logger ----------
async function watch() {
  const now = Date.now() / 1000; const games = []; const inj = []; const teams = []; const feeds = {}; const covered = []; const roster = {}; const rosterIds = {}; const injAt = {};
  for (const L of Object.values(LEAGUES)) {
    const all = await rich(L).catch(() => []);
    // the logger only trusts a league's injury list when its sources answered
    feeds[L.key] = all.some((g) => g.hasInj) && (L.key !== 'nba' || Object.keys(await stars()).length > 50);
    for (const g of all) {
      const soon = g.state === 'upcoming' && g.start && g.start - now < L.watchH * 3600;
      if (!(soon || g.state === 'live' || g.state === 'closing')) continue; // a finished game stays until its market closes, so open paper trades can settle
      if (g.state !== 'upcoming' || (g.start && g.start - now < 3 * 3600)) games.push({ lg: L.key, event: g.event, start: g.start, state: g.state, a: g.a.code, b: g.b.code, an: g.a.name, bn: g.b.name, at: g.a.ticker, bt: g.b.ticker, ab: g.a.bid, aa: g.a.ask, bb: g.b.bid, ba: g.b.ask, az: g.a.bidSize, bz: g.b.bidSize, aq: g.a.askSize, bq: g.b.askSize, ss: g.startSrc || null, sa: g.a.score, sb: g.b.score, period: g.period, clock: g.clock, book: g.book ? g.book.a : null, fm: g.fm !== 1 ? g.fm : undefined, h: g.halt || undefined }); // h: the game is postponed, cancelled, suspended, delayed or a forfeit: the logger opens nothing on it
      if (!soon) continue;
      teams.push(L.key + '|' + g.a.code, L.key + '|' + g.b.code);
      for (const k of ['a', 'b']) if (g.inj[k].covered) covered.push(L.key + '|' + g[k].code); // the injury report really has this team in it
      for (const k of ['a', 'b']) roster[L.key + '|' + g[k].code] = g.inj[k].names || []; // every name the report lists for the team
      for (const k of ['a', 'b']) { rosterIds[L.key + '|' + g[k].code] = g.inj[k].ids || []; if (Number.isFinite(g.inj[k].at)) injAt[L.key] = g.inj[k].at; } // ...their ids, and when that league's report was read
      for (const k of ['a', 'b']) for (const i of g.inj[k].key) inj.push({ t: i.t, id: L.key + '|' + g[k].code + '|' + nameKey(i.name), aid: i.aid || null, lg: L.key, team: g[k].code, teamName: g[k].name, event: g.event, start: g.start, h: g.halt || undefined, name: i.name, tag: i.tag, part: i.part, lo: i.lo, hi: i.hi, why: i.why, mid: k === 'a' ? g.midA : g.midA !== null ? r3(1 - g.midA) : null, vs: g[k === 'a' ? 'b' : 'a'].name });
    }
  }
  // Games in play carry their pre-game price for side a's market (pa, with its time pt). pv says this build sends it;
  // pv without pa means the history could not be read this time, and the logger asks again next minute. ss says where
  // the start time came from: the logger only keeps a figure worked out from a confirmed start ('espn').
  await Promise.all(games.filter((r) => r.state !== 'upcoming' && r.at && r.start).map(async (r) => { const pq = await pregameQuote(LEAGUES[r.lg], { start: r.start, a: { ticker: r.at } }); r.pv = 1; if (pq) { r.pa = pq.p; r.pt = pq.t; } }));
  for (const row of await require('./ufc').watchRows()) games.push(row); // UFC bouts ride in the same feed
  // NFL: the last ten minutes of Kalshi money on each game, for the engine's money test
  await Promise.all(games.filter((r) => r.lg === 'nfl' && r.state !== 'closing' && r.at && r.bt).map(async (r) => { const fl = await require('./ufc').flow({ a: { ticker: r.at }, b: { ticker: r.bt } }, 600, 3).catch(() => null); r.f10 = fl && fl.m10 ? [fl.m10.a, fl.m10.b] : null; })); // a whole ten minutes on both markets, or nothing
  return { t: Math.floor(now), games, inj, teams, feeds, covered, roster, rosterIds, injAt };
}

// ---------- self-check ----------
async function diag() {
  const out = {};
  for (const L of Object.values(LEAGUES)) {
    const t0 = Date.now();
    try {
      const all = await rich(L); const st = await standings(L); const eff = L.key === 'nfl' ? await nflStrength() : null; const sm = L.key === 'nba' ? await stars() : null;
      const soon = all.filter((g) => g.start && g.start - Date.now() / 1000 < 4 * 86400);
      const sample = soon.find((g) => g.book) || soon[0] || null;
      out[L.key] = {
        kalshiGames: all.length, withScores: all.filter((g) => g.espnId).length, withBook: all.filter((g) => g.book).length, live: all.filter((g) => g.state === 'live').length, gaps: all.filter((g) => g.gap && g.gap.edge >= 0.03).length,
        injuryFeed: all.some((g) => g.hasInj), keyInjuries: all.reduce((n, g) => n + g.inj.a.key.length + g.inj.b.key.length, 0), standingsTeams: st ? st.n : 0, standingsStats: st ? st.names : null,
        stars: sm ? Object.keys(sm).length : undefined, efficiencyTeams: eff ? eff.n : undefined, efficiencyWeek: eff ? eff.week : undefined,
        sample: sample ? { event: sample.event, state: sample.state, a: sample.a.code + ' ' + sample.a.bid + '/' + sample.a.ask, b: sample.b.code + ' ' + sample.b.bid + '/' + sample.b.ask, book: sample.book ? { text: sample.book.text, line: sample.book.line, a: sample.book.a, b: sample.book.b } : null, gap: sample.gap } : null,
        ms: Date.now() - t0,
      };
    } catch (e) { out[L.key] = { error: require('./http').publicError(e), ms: Date.now() - t0 }; }
  }
  return out;
}

// A Polymarket game slug (nfl-min-gb-2026-11-15) matched to our game, so a whale's price can be set beside the sportsbook
// line with its margin removed and beside Kalshi's price. Returns null when the game or the line is not available.
async function refBySlug(slug) {
  const m = /^(nba|nfl)-([a-z0-9]+)-([a-z0-9]+)-(\d{4})-(\d{2})-(\d{2})$/.exec(String(slug || '')); if (!m) return null; const day = m[4] + m[5] + m[6];
  const L = LEAGUES[m[1]]; const alt = (c) => [PM_CODE[L.key][c], c.toLowerCase(), (ESPN_CODE[L.key][c] || c).toLowerCase()].filter(Boolean);
  const has = (x, p, q) => alt(x.a.code).includes(p) && alt(x.b.code).includes(q);
  // Either order (the two venues do not always agree on who is listed first), but the same day: two teams can meet twice in a week, and the game on the 30th is not the game on the 28th.
  const matches = (await rich(L)).filter((x) => x.day === day && (has(x, m[2], m[3]) || has(x, m[3], m[2])));
  if (matches.length !== 1) return null;
  const g = matches[0];
  const sideOf = (k) => ({ name: g[k].name, full: g[k].full, fair: g.book && typeof g.book[k] === 'number' ? g.book[k] : null, bid: g[k].bid, ask: g[k].ask });
  return { event: g.event, state: g.state, book: g.book ? g.book.name || 'Sportsbook' : null, a: sideOf('a'), b: sideOf('b') };
}

// Money view: the last ten minutes of Kalshi trades on every match in play or about to start, across all sports.
async function money() {
  return cached('money:all', 20000, async () => {
    const now = Date.now() / 1000; const U = require('./ufc'); const rows = [];
    const put = (league, label, event, state, text, a, b) => { if (a && b && a.ticker && b.ticker) rows.push({ league, label, event, state, text: text || null, a: { name: a.name, ticker: a.ticker, bid: a.bid, ask: a.ask }, b: { name: b.name, ticker: b.ticker, bid: b.bid, ask: b.ask } }); };
    try { const sc = await require('./scan').scan(); for (const m of sc.matches || []) if (m.state && m.state !== 'upcoming') put('tennis', 'Tennis', m.event, 'live', null, m.a, m.b); } catch (e) { /* tennis feed down: the other sports still show */ }
    for (const key of ['nba', 'nfl']) { try { for (const g of await rich(LEAGUES[key])) if (g.state === 'live' || (g.state === 'upcoming' && g.start && g.start - now < 3 * 3600)) put(key, LEAGUES[key].label, g.event, g.state, g.text, g.a, g.b); } catch (e) { /* that league is down */ } }
    try { for (const g of await U.fights()) if (g.state !== 'closing') put('ufc', 'UFC', g.event, g.state, g.text, g.a, g.b); } catch (e) { /* no card */ }
    const list = rows.slice(0, 48); let i = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (i < list.length) { const r = list[i++]; let down = false; const fl = await U.flow({ a: { ticker: r.a.ticker }, b: { ticker: r.b.ticker } }, 600, 3).catch(() => { down = true; return null; });
        const w = fl && (fl.m10 || (fl.all && fl.since >= 180 ? fl.all : null)); r.f = w ? { a: w.a, b: w.b, n: w.n, mins: fl.m10 ? 10 : Math.round(fl.since / 60), partial: !fl.m10 } : null; // a shorter stretch is shown with its real length and marked partial
        // flow: what r.f being empty MEANS. 'none': both tapes were read whole and nobody traded. 'whole' / 'partial':
        // there is a figure, for ten minutes or for the shorter stretch both tapes cover. 'unavailable': a tape could
        // not be read, or the two cover less than three minutes together, so nothing is known (cut: the seconds they
        // do cover). One side failing with $40,000 on the other used to come back exactly like an empty pair, and the
        // page said "No trades in the last 10 minutes".
        r.flow = down ? 'unavailable' : !fl ? 'none' : fl.m10 ? 'whole' : w ? 'partial' : 'unavailable'; if (fl && !fl.complete) r.cut = fl.since;
        const top = fl && r.flow !== 'unavailable' && fl.big.find((t) => now - t.t <= 600); r.big = top ? { side: top.side, usd: top.usd, price: top.price, t: top.t } : null; }
    }));
    list.sort((x, y) => ((y.f ? y.f.a + y.f.b : 0) - (x.f ? x.f.a + x.f.b : 0)));
    return { asOf: new Date().toISOString(), rows: list };
  });
}

module.exports = { liveModel, outcomeOrder, polyGame, pregameQuote, money, refBySlug, board, detail, watch, diag, seriesFee, LEAGUES, _test: { scoreOf, Phi, PhiInv, american, novig, liveModel, parseOdds, parseEvent, csvRows, tagOf, slimSit, ladder, sameBet },
  _desk: { site, readAt, rich, statusKind, coarse, mixed, pregameQuote, liveModel, LEAGUES, injuries, nflStrength, standings, csvRows, parseOdds, slimEvent, scoreOf, ESPN_CODE, NFLVERSE_CODE, UA, showInj, seriesFee } }; // what lib/desk.js builds on
