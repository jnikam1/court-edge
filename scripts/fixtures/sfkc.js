// San Francisco at Kansas City, 27 December 2026, as a set of made-up feed answers for the checks.
//
// WHAT IS REAL HERE: the dated facts the game desk was specified against. The final score (KC 20, SF 9), San
// Francisco's totals (no touchdown on two red-zone trips, 37 rushing yards on 16 carries, three turnovers), the opening
// drive that reached the one-yard line and ended in a field goal, the second trip inside the three that ended with no
// points, the four players named inactive and the linebacker who went from questionable to active, and the two clubs'
// results before the game (in nfl-games-excerpt.csv, cut from the nflverse schedules file).
// WHAT IS MADE UP: everything else. Play wording, clocks, times of day, yard lines, Kansas City's totals, prices, the
// practice-report statuses before game day and every timestamp. They exist to carry the facts through the same code
// the live feeds go through. None of it is a record of the game, and none of it is used anywhere but in checks.
'use strict';
const fs = require('fs'); const path = require('path');
const ID = '401873153'; const EV = 'KXNFLGAME-26DEC27SFKC'; const TSF = EV + '-SF'; const TKC = EV + '-KC';
const KICK = Date.parse('2026-12-27T21:25:00Z') / 1000;
const SF = { id: '25', abbreviation: 'SF', displayName: 'San Francisco 49ers', name: '49ers', shortDisplayName: '49ers' };
const KC = { id: '12', abbreviation: 'KC', displayName: 'Kansas City Chiefs', name: 'Chiefs', shortDisplayName: 'Chiefs' };
const iso = (t) => new Date(t * 1000).toISOString();

// One play. at: minutes after kick-off (null: the feed gave no time). spot: the feed's own wording of where the ball is.
let seq = 0;
function play(at, q, clock, type, text, down, dist, spot, toGoal, away, home, o) {
  o = o || {}; seq++;
  const p = { id: ID + String(1000 + seq), type: { text: type }, text, awayScore: away, homeScore: home, period: { number: q }, clock: { displayValue: clock }, scoringPlay: !!o.scoring, statYardage: o.yards === undefined ? 0 : o.yards,
    start: { down: down === null ? 0 : down, distance: dist === null ? 0 : dist, yardsToEndzone: toGoal, possessionText: spot }, end: { yardsToEndzone: o.end === undefined ? null : o.end } };
  if (at !== null) p.wallclock = iso(KICK + Math.round(at * 60) + 23); // 23 seconds into its minute, so a play is never exactly on a price point
  return p;
}
function drive(n, team, result, display, plays, o) {
  o = o || {}; const first = plays.find((p) => p.start.down > 0) || plays[0];
  return { id: ID + 'D' + n, team: { id: team.id, abbreviation: team.abbreviation }, result, shortDisplayResult: result, displayResult: display, isScore: /^(TD|FG)$/.test(result), offensivePlays: o.n || plays.filter((p) => p.start.down > 0).length, yards: o.yards || 0, timeElapsed: { displayValue: o.time || '2:30' },
    start: { text: first.start.possessionText, period: { number: first.period.number }, clock: { displayValue: first.clock.displayValue } }, end: { text: o.end || null }, plays };
}
// The whole game, drive by drive. upTo: how many drives have been played (the rest have not happened yet).
function drives(upTo) {
  seq = 0;
  const all = [
    drive(1, SF, 'FG', 'Field Goal', [
      play(1, 1, '14:54', 'Pass Reception', 'Pass short right for 14 yards.', 1, 10, 'SF 25', 75, 0, 0, { yards: 14, end: 61 }),
      play(4, 1, '12:10', 'Pass Reception', 'Pass deep middle for 31 yards.', 2, 7, 'SF 42', 58, 0, 0, { yards: 31, end: 27 }),
      play(8, 1, '9:48', 'Rush', 'Run left end for 9 yards.', 1, 10, 'KC 13', 13, 0, 0, { yards: 9, end: 4 }),
      play(9, 1, '9:10', 'Rush', 'Run up the middle for 3 yards.', 2, 1, 'KC 4', 4, 0, 0, { yards: 3, end: 1 }),
      play(10, 1, '8:31', 'Rush', 'Run up the middle for no gain.', 1, 1, 'KC 1', 1, 0, 0, { yards: 0, end: 1 }),
      play(11, 1, '7:52', 'Rush', 'Run right guard for no gain.', 2, 1, 'KC 1', 1, 0, 0, { yards: 0, end: 1 }),
      play(12, 1, '7:12', 'Pass Incompletion', 'Pass incomplete short left.', 3, 1, 'KC 1', 1, 0, 0, { end: 1 }),
      play(13, 1, '7:07', 'Field Goal Good', '19 yard field goal is GOOD.', 4, 1, 'KC 1', 1, 3, 0, { scoring: true }),
    ], { n: 12, yards: 74, time: '7:53', end: 'KC 1' }),
    drive(2, KC, 'TD', 'Touchdown', [
      play(17, 1, '6:55', 'Pass Reception', 'Pass short middle for 22 yards.', 1, 10, 'KC 25', 75, 3, 0, { yards: 22, end: 53 }),
      play(24, 1, '1:20', 'Rush', 'Run left tackle for 6 yards, TOUCHDOWN.', 2, 4, 'SF 6', 6, 3, 6, { scoring: true, yards: 6, end: 0 }),
      play(25, 1, '1:14', 'Extra Point Good', 'Extra point is GOOD.', null, null, 'SF 15', 15, 3, 7, { scoring: true }),
    ], { n: 9, yards: 75, time: '5:41', end: 'SF 0' }),
    drive(3, SF, 'FG', 'Field Goal', [
      play(29, 2, '14:40', 'Pass Reception', 'Pass short left for 12 yards.', 1, 10, 'SF 30', 70, 3, 7, { yards: 12, end: 58 }),
      play(null, 2, '11:02', 'Sack', 'Sacked for a loss of 7 yards.', 3, 6, 'KC 26', 26, 3, 7, { yards: -7, end: 33 }), // no time of day on this one
      play(36, 2, '10:21', 'Field Goal Good', '51 yard field goal is GOOD.', 4, 13, 'KC 33', 33, 6, 7, { scoring: true }),
    ], { n: 8, yards: 37, time: '4:25', end: 'KC 33' }),
    drive(4, KC, 'FG', 'Field Goal', [
      play(40, 2, '10:14', 'Rush', 'Run right end for 11 yards.', 1, 10, 'KC 28', 72, 6, 7, { yards: 11, end: 61 }),
      play(47, 2, '5:03', 'Field Goal Good', '39 yard field goal is GOOD.', 4, 6, 'SF 21', 21, 6, 10, { scoring: true }),
    ], { n: 10, yards: 51, time: '5:11', end: 'SF 21' }),
    drive(5, SF, 'INT', 'Interception', [
      play(51, 2, '4:55', 'Pass Reception', 'Pass deep right for 38 yards.', 1, 10, 'SF 27', 73, 6, 10, { yards: 38, end: 35 }),
      play(56, 2, '2:44', 'Rush', 'Run up the middle for 3 yards.', 1, 5, 'KC 5', 5, 6, 10, { yards: 3, end: 2 }),
      play(57, 2, '2:11', 'Pass Interception Return', 'Pass short middle INTERCEPTED at KC 1.', 2, 2, 'KC 2', 2, 6, 10, { end: 2 }),
    ], { n: 7, yards: 71, time: '2:44', end: 'KC 2' }),
    drive(6, KC, 'TD', 'Touchdown', [
      play(84, 3, '14:52', 'Pass Reception', 'Pass deep left for 44 yards.', 1, 10, 'KC 25', 75, 6, 10, { yards: 44, end: 31 }),
      play(90, 3, '10:30', 'Pass Reception', 'Pass short right for 9 yards, TOUCHDOWN.', 3, 6, 'SF 9', 9, 6, 16, { scoring: true, yards: 9, end: 0 }),
      play(91, 3, '10:24', 'Extra Point Good', 'Extra point is GOOD.', null, null, 'SF 15', 15, 6, 17, { scoring: true }),
    ], { n: 8, yards: 75, time: '4:28', end: 'SF 0' }),
    drive(7, SF, 'FUMBLE', 'Fumble', [
      play(95, 3, '10:18', 'Rush', 'Run left guard for 4 yards.', 1, 10, 'SF 25', 75, 6, 17, { yards: 4, end: 71 }),
      play(99, 3, '8:01', 'Fumble Recovery (Opponent)', 'Sacked, FUMBLES, recovered by KC at SF 48.', 2, 8, 'SF 44', 56, 6, 17, { end: 56 }),
    ], { n: 5, yards: 19, time: '2:17', end: 'SF 48' }),
    drive(8, KC, 'FG', 'Field Goal', [
      play(103, 3, '7:54', 'Rush', 'Run up the middle for 8 yards.', 1, 10, 'SF 48', 48, 6, 17, { yards: 8, end: 40 }),
      play(112, 3, '1:40', 'Field Goal Good', '33 yard field goal is GOOD.', 4, 7, 'SF 15', 15, 6, 20, { scoring: true }),
    ], { n: 9, yards: 33, time: '6:14', end: 'SF 15' }),
    drive(9, SF, 'FG', 'Field Goal', [
      play(116, 3, '1:33', 'Pass Reception', 'Pass short middle for 17 yards.', 1, 10, 'SF 25', 75, 6, 20, { yards: 17, end: 58 }),
      play(127, 4, '9:55', 'Field Goal Good', '46 yard field goal is GOOD.', 4, 9, 'KC 28', 28, 9, 20, { scoring: true }),
    ], { n: 11, yards: 47, time: '6:38', end: 'KC 28' }),
    drive(10, KC, 'PUNT', 'Punt', [
      play(131, 4, '9:48', 'Rush', 'Run right tackle for 3 yards.', 1, 10, 'KC 25', 75, 9, 20, { yards: 3, end: 72 }),
      play(136, 4, '6:42', 'Punt', 'Punts 44 yards to SF 22.', 4, 4, 'KC 34', 66, 9, 20, { end: 66 }),
    ], { n: 6, yards: 9, time: '3:06', end: 'KC 34' }),
    drive(11, SF, 'INT', 'Interception', [
      play(140, 4, '6:33', 'Pass Reception', 'Pass short left for 11 yards.', 1, 10, 'SF 22', 78, 9, 20, { yards: 11, end: 67 }),
      play(145, 4, '3:58', 'Pass Interception Return', 'Pass deep middle INTERCEPTED at KC 31.', 3, 10, 'SF 45', 55, 9, 20, { end: 55 }),
    ], { n: 6, yards: 23, time: '2:35', end: 'SF 45' }),
    drive(12, KC, 'END OF GAME', 'End of Game', [
      play(150, 4, '3:50', 'Rush', 'Run up the middle for 5 yards.', 1, 10, 'KC 31', 69, 9, 20, { yards: 5, end: 64 }),
      play(158, 4, '0:38', 'Rush', 'Kneels for a loss of 1 yard.', 2, 4, 'KC 42', 58, 9, 20, { yards: -1, end: 59 }),
    ], { n: 7, yards: 10, time: '3:50', end: 'KC 41' }),
  ];
  return all.slice(0, upTo === undefined ? all.length : upTo);
}
const stat = (name, v) => ({ name, displayValue: String(v) });
const BOX = {
  final: { SF: [stat('rushingYards', 37), stat('rushingAttempts', 16), stat('redZoneAttempts', '0-2'), stat('turnovers', 3), stat('thirdDownEff', '4-13'), stat('fourthDownEff', '0-0'), stat('totalDrives', 6), stat('netPassingYards', 251)],
    KC: [stat('rushingYards', 118), stat('rushingAttempts', 29), stat('redZoneAttempts', '2-3'), stat('turnovers', 0), stat('thirdDownEff', '7-14'), stat('fourthDownEff', '0-0'), stat('totalDrives', 6), stat('netPassingYards', 206)] },
  live: { SF: [stat('rushingYards', 21), stat('rushingAttempts', 9), stat('redZoneAttempts', '0-1'), stat('turnovers', 0), stat('thirdDownEff', '2-6')], KC: [stat('rushingYards', 49), stat('rushingAttempts', 12), stat('redZoneAttempts', '1-1'), stat('turnovers', 0), stat('thirdDownEff', '3-5')] },
};
// Who was listed, and when. `friday`: the practice report. `gameday`: the inactive list, 90 minutes before kick-off.
const inj = (id, name, pos, status, at) => ({ status, date: iso(at), athlete: { id, displayName: name, position: { abbreviation: pos } }, details: { type: 'Not specified' } });
function people(phase) {
  const fri = KICK - 2 * 86400; const gd = KICK - 90 * 60;
  const friday = [inj('9001', 'Mike Evans', 'WR', 'Out', fri), inj('9002', 'Deebo Samuel Sr.', 'WR', 'Questionable', fri), inj('9003', 'Dominick Puni', 'G', 'Questionable', fri), inj('9004', 'Deommodore Lenoir', 'CB', 'Doubtful', fri), inj('9005', 'Dre Greenlaw', 'LB', 'Questionable', fri)];
  const gameday = [inj('9001', 'Mike Evans', 'WR', 'Inactive', gd), inj('9002', 'Deebo Samuel Sr.', 'WR', 'Inactive', gd), inj('9003', 'Dominick Puni', 'G', 'Inactive', gd), inj('9004', 'Deommodore Lenoir', 'CB', 'Inactive', gd), inj('9005', 'Dre Greenlaw', 'LB', 'Active', gd)];
  return [{ team: { id: SF.id, abbreviation: 'SF' }, injuries: phase === 'pre' ? friday : gameday }, { team: { id: KC.id, abbreviation: 'KC' }, injuries: [] }];
}
// phase: 'pre' (Friday before the game), 'live' (second quarter, San Francisco second and goal at the two), 'final'.
// o.flip lists the home team first in the feed's arrays; o.status overrides the status (e.g. 'STATUS_POSTPONED').
// o.score ({ a, b }), o.period, o.detail and o.lines ({ a: [...], b: [...] }, or null for none) replace the phase's own:
// a made-up overtime or level finish is built that way. lines: points by period, visitors and home.
function state(phase, o) {
  o = o || {};
  const st = phase === 'pre' ? { type: { state: 'pre', completed: false, name: 'STATUS_SCHEDULED', shortDetail: '12/27 - 4:25 PM EST' }, period: 0, clock: 0, a: 0, b: 0, lines: null }
    : phase === 'live' ? { type: { state: 'in', completed: false, name: 'STATUS_IN_PROGRESS', shortDetail: '2:11 - 2nd' }, period: 2, clock: 131, a: 6, b: 10, lines: { a: [3, 3], b: [7, 3] } }
      : { type: { state: 'post', completed: true, name: 'STATUS_FINAL', shortDetail: 'Final' }, period: 4, clock: 0, a: 9, b: 20, lines: { a: [3, 3, 3, 0], b: [7, 3, 3, 7] } };
  if (o.score) { st.a = o.score.a; st.b = o.score.b; } if (o.period !== undefined) st.period = o.period; if (o.detail) st.type = Object.assign({}, st.type, { shortDetail: o.detail });
  if (o.lines !== undefined) st.lines = o.lines;
  // o.espnState: which of the scoreboard's three bins the game is filed under ('pre', 'in', 'post'), when that is not
  // the phase's own. A postponed game is filed under 'post' and is not completed.
  if (o.espnState) st.type = Object.assign({}, st.type, { state: o.espnState, completed: false });
  // o.completed: the "completed" mark, when it is not the phase's own (in play AND completed is a status that
  // contradicts itself).
  if (o.completed !== undefined) st.type = Object.assign({}, st.type, { completed: !!o.completed });
  return st;
}
function competitors(st, o) {
  const ls = (k) => (st.lines && st.lines[k] ? { linescores: st.lines[k].map((v) => (v === null ? {} : { value: v, displayValue: String(v) })) } : {});
  const c = [Object.assign({ homeAway: 'home', team: KC, score: String(st.b), records: [{ type: 'total', summary: '9-5' }, { type: 'home', summary: '5-2' }], record: [{ type: 'total', summary: '9-5' }] }, ls('b')),
    Object.assign({ homeAway: 'away', team: SF, score: String(st.a), records: [{ type: 'total', summary: '13-1' }, { type: 'road', summary: '6-1' }], record: [{ type: 'total', summary: '13-1' }] }, ls('a'))];
  return o && o.flip ? c.reverse() : c;
}
const ODDS = { provider: { name: 'DraftKings' }, details: 'SF -1.5', spread: 1.5, overUnder: 47.5, awayTeamOdds: { favorite: true, moneyLine: -125, spreadOdds: -110 }, homeTeamOdds: { favorite: false, moneyLine: 105, spreadOdds: -110 }, overOdds: -110, underOdds: -110 };
function event(phase, o) {
  o = o || {}; const st = state(phase, o); if (o.status) st.type = Object.assign({}, st.type, { name: o.status, description: o.status.replace('STATUS_', '') });
  const comp = { competitors: competitors(st, o), status: { type: st.type, period: st.period, clock: st.clock }, odds: phase === 'pre' ? [o.odds || ODDS] : [], venue: { indoor: false } }; // o.odds: another sportsbook line in place of the usual one
  if (phase === 'live') comp.situation = Object.assign({ down: 2, distance: 2, yardLine: 98, downDistanceText: '2nd & Goal at KC 2', shortDownDistanceText: '2nd & Goal', possessionText: 'KC 2', isRedZone: true, homeTimeouts: 3, awayTimeouts: 2, possession: SF.id, lastPlay: { id: ID + '1017', type: { text: 'Rush' }, text: 'Run up the middle for 3 yards.' } }, o.situation || {});
  return { id: ID, date: iso(KICK + (o.kickShift || 0)), competitions: [comp], status: comp.status }; // o.kickShift: seconds the feed has moved the start by
}
function summary(phase, o) {
  o = o || {}; const st = state(phase, o); if (o.status) st.type = Object.assign({}, st.type, { name: o.status, description: o.status.replace('STATUS_', '') }); const played = phase === 'pre' ? [] : drives(phase === 'live' ? 5 : undefined);
  if (phase === 'live' && played.length) { const cur = played[played.length - 1]; cur.plays = cur.plays.slice(0, 2); delete cur.result; delete cur.shortDisplayResult; delete cur.displayResult; cur.isScore = false; cur.end = null; }
  const s = { header: { competitions: [{ date: iso(KICK + (o.kickShift || 0)), competitors: competitors(st, o), status: { type: st.type, period: st.period, clock: st.clock }, neutralSite: false }] },
    injuries: o.noPeople ? undefined : people(phase), pickcenter: [o.odds || ODDS] };
  if (phase !== 'pre' && !o.noDrives) s.drives = phase === 'live' ? { previous: played.slice(0, -1), current: played[played.length - 1] } : { previous: played };
  if (phase !== 'pre' && !o.noBox) s.boxscore = { teams: [{ team: { id: SF.id, abbreviation: 'SF' }, statistics: BOX[phase].SF }, { team: { id: KC.id, abbreviation: 'KC' }, statistics: BOX[phase].KC }] };
  return s;
}
// The league report as the injuries endpoint gives it (the practice statuses; it has no game-day list).
function report() {
  const row = (x) => ({ status: x.status, date: x.date, athlete: Object.assign({}, x.athlete, { team: { abbreviation: 'SF' } }), details: x.details });
  return { injuries: [{ displayName: SF.displayName, team: { abbreviation: 'SF', displayName: SF.displayName }, injuries: people('pre')[0].injuries.map(row) }, { displayName: KC.displayName, team: { abbreviation: 'KC', displayName: KC.displayName }, injuries: [] }] };
}
// Kalshi's two markets for the game, and a minute-by-minute price history for the San Francisco one. Prices are made up.
function markets(o) {
  o = o || {}; const mk = (code, bid, ask) => ({ ticker: EV + '-' + code, event_ticker: EV, status: 'active', yes_sub_title: code === 'SF' ? 'San Francisco' : 'Kansas City', yes_bid_dollars: String(bid), yes_ask_dollars: String(ask), yes_bid_size_fp: '150', yes_ask_size_fp: '200', last_price_dollars: String(bid), volume_fp: '120000', occurrence_datetime: iso(KICK + 3 * 3600),
    // the contract's wording: made up for this fixture, in the place the list carries it. o.rules === false: the list does not carry it.
    rules_primary: o.rules === false ? undefined : 'Made-up wording for the checks: resolves to Yes if ' + (code === 'SF' ? 'San Francisco' : 'Kansas City') + ' wins the game scheduled for Dec 27, 2026.' });
  return [mk('SF', o.sfBid === undefined ? 0.31 : o.sfBid, o.sfAsk === undefined ? 0.33 : o.sfAsk), mk('KC', o.kcBid === undefined ? 0.67 : o.kcBid, o.kcAsk === undefined ? 0.69 : o.kcAsk)];
}
function candles(from, to) {
  const out = [];
  for (let t = Math.ceil(from / 60) * 60; t <= to; t += 60) {
    const m = (t - KICK) / 60; if (m > 60 && m < 68) continue; // eight minutes with no quote at all: a gap the chart must not draw across
    const mid = m < 0 ? 0.55 : m <= 13 ? 0.57 : m <= 25 ? 0.5 : m <= 47 ? 0.47 : m <= 57 ? 0.44 : m <= 91 ? 0.33 : m <= 112 ? 0.2 : m <= 145 ? 0.12 : 0.03;
    out.push({ end_period_ts: t, yes_bid: { close_dollars: String(Math.round((mid - 0.01) * 100) / 100) }, yes_ask: { close_dollars: String(Math.round((mid + 0.01) * 100) / 100) }, price: { close_dollars: String(mid) }, volume_fp: m % 3 === 0 ? '40' : '0' });
  }
  return { candlesticks: out };
}
// The replacements for the server's network, for withLibs(): what ESPN, Kalshi and the nflverse file answer.
// o.phase, o.market (false: Kalshi lists nothing), o.espnDown, o.summaryDown, o.archiveDown, plus what event() and summary() take.
function net(o) {
  o = Object.assign({ phase: 'final', market: true }, o || {});
  const getJson = async (url) => {
    const u = String(url); if (o.espnDown) throw new Error('ESPN 503');
    if (/scoreboard\?dates=20261227/.test(u)) return { events: o.noEvent ? [] : [event(o.phase, o)] };
    if (/scoreboard/.test(u)) return { events: [] };
    if (/summary\?event=/.test(u)) { if (o.summaryDown) throw new Error('ESPN 503'); return summary(o.phase, o); }
    if (/\/injuries/.test(u)) return o.noReport ? {} : report();
    return {};
  };
  const kget = async (route, q) => {
    if (route === '/markets' && q && q.series_ticker === 'KXNFLGAME') return { markets: o.market ? markets(o) : [] };
    if (/candlesticks/.test(route)) { if (o.pathDown) throw new Error('Kalshi 503'); return candles(q.start_ts, q.end_ts); }
    if (route === '/markets' && q && q.event_ticker && o.ladders) return { markets: o.ladders(String(q.event_ticker)) || [] }; // o.ladders(eventTicker): made-up spread and total contracts for the market page
    if (/^\/series\//.test(route)) return { series: { fee_type: 'quadratic', fee_multiplier: 1 } };
    return { markets: [], trades: [], candlesticks: [] };
  };
  return { getJson, kget };
}
const archiveText = () => fs.readFileSync(path.join(__dirname, 'nfl-games-excerpt.csv'), 'utf8');
// global.fetch for the two nflverse files: the schedule excerpt, and a tiny team-efficiency table (made up).
function fetchStub(o) {
  o = o || {};
  const eff = ['season_type,week,team,opponent_team,game_id,attempts,sacks_suffered,carries,passing_epa,rushing_epa'];
  const add = (wk, t, opp, pe, re) => { eff.push(['REG', wk, t, opp, '2026_' + wk + '_' + t + '_' + opp, 32, 2, 26, pe, re].join(',')); };
  for (let wk = 1; wk <= 16; wk++) { add(wk, 'SF', 'KC', wk === 16 ? -9.5 : 6.2, wk === 16 ? -6.1 : 2.4); add(wk, 'KC', 'SF', 3.1, 0.8); add(wk, 'NE', 'SEA', -1.2, -0.4); add(wk, 'SEA', 'NE', 0.9, 1.6); }
  if (o.badCell) eff.push('REG,3,DAL,NYG,2026_03_DAL_NYG,30,1,25,NA,1.5');
  return async (url) => { const u = String(url);
    if (/schedules\/games\.csv/.test(u)) return o.archiveDown ? { ok: false, status: 503, text: async () => '' } : { ok: true, status: 200, text: async () => (typeof o.archive === 'string' ? o.archive : archiveText()) }; // o.archive: a made-up schedule file in place of the excerpt
    if (/stats_team/.test(u)) return o.effDown ? { ok: false, status: 503, text: async () => '' } : { ok: true, status: 200, text: async () => eff.join('\n') };
    return { ok: false, status: 404, text: async () => '', json: async () => ({}) }; };
}
module.exports = { ID, EV, TSF, TKC, KICK, SF, KC, ODDS, event, summary, report, markets, candles, drives, net, fetchStub, archiveText };
