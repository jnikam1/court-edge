// Checks for the game-desk rules in assets/game.js (G1 to G8 of the game-intelligence work).
// Offline and deterministic: every number is made up, except where a check says it is one of the dated facts of the
// San Francisco at Kansas City game of 27 December 2026 (see scripts/fixtures/sfkc.js for which is which).
// Nothing here says anything about how well any rule predicts anything. Run with `npm test`.
'use strict';
const assert = require('assert'); const path = require('path');
const root = path.join(__dirname, '..'); const G = require(path.join(root, 'assets', 'game.js'));
const results = [];
const check = (name, fn) => { try { fn(); results.push('ok    ' + name); } catch (e) { process.exitCode = 1; results.push('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').slice(0, 6).join(' / ') + ' @ ' + String(e && e.stack).split('\n').find((l) => /game-checks/.test(l))); } };
const eq = assert.deepStrictEqual;
const SFKC = { a: { id: '25', abbr: 'SF' }, b: { id: '12', abbr: 'KC' } };

// ---------------------------------------------------------------- G5: lines and cover arithmetic
check('G5 line: the sign in the book\'s text is kept, and the handicap is the home team\'s', () => {
  eq(G.parseLine({ text: 'KC -3.5', home: 'KC', away: 'SF' }).home, -3.5);
  eq(G.parseLine({ text: 'SF +3.5', home: 'KC', away: 'SF' }).home, -3.5, 'SF +3.5 is the same line as KC -3.5; it used to be read as SF -3.5');
  eq(G.parseLine({ text: 'SF -1.5', home: 'KC', away: 'SF' }).home, 1.5);
  eq(G.parseLine({ text: 'KC +2', home: 'KC', away: 'SF' }).home, 2);
  eq(G.parseLine({ text: 'KC 3.5', home: 'KC', away: 'SF' }).home, -3.5, 'no sign is the book\'s way of writing the favourite');
  eq([G.parseLine({ text: 'EVEN', home: 'KC', away: 'SF' }).home, G.parseLine({ text: 'PK', home: 'KC', away: 'SF' }).home], [0, 0], 'a pick\'em is a line of zero');
});
check('G5 line: anything that does not add up gives no line, with the reason', () => {
  eq(G.parseLine({ spread: -3.5, home: 'KC', away: 'SF' }), { ok: false, why: 'orientation' }, 'a bare number does not say whose handicap it is');
  eq(G.parseLine({ spread: 3.5, home: 'KC', away: 'SF', homeFav: true }).home, -3.5, 'control: the same number with the feed\'s own favourite flag is a line');
  eq(G.parseLine({ spread: 3.5, home: 'KC', away: 'SF', awayFav: true }).home, 3.5);
  eq(G.parseLine({ text: 'DAL -3', home: 'KC', away: 'SF' }).why, 'team-not-in-game');
  eq(G.parseLine({ text: 'KC -3.5', spread: 7, home: 'KC', away: 'SF' }).why, 'conflict', 'the text and the number disagree');
  eq(G.parseLine({ text: 'KC -3.5', home: 'KC', away: 'SF', awayFav: true }).why, 'conflict', 'the text makes KC the favourite and the flag says SF');
  eq(G.parseLine({ text: 'KC -3.5', home: 'KC', away: 'SF', homeFav: true, awayFav: true }).why, 'conflict');
  eq(G.parseLine({ text: 'KC by a field goal', home: 'KC', away: 'SF' }).why, 'unreadable');
  eq(G.parseLine({ text: 'KC -3.5', home: 'KC', away: 'KC' }).why, 'teams');
  eq(G.parseLine({ home: 'KC', away: 'SF' }).why, 'none');
});
check('G5 cover: the worked example. SF 17 at KC 21 with a hypothetical KC -3.5', () => {
  // now
  let c = G.cover({ line: -3.5, score: 21, opp: 17 }); eq([c.state, c.by, c.lead, c.need.win], ['covers', 0.5, 4, 4], 'KC lead by 4, cover by 0.5 and need to win by at least 4');
  // SF field goal: 20 to 21
  let s = G.step(G.scenario({ a: 17, b: 21 }), 'fg', 'a'); eq([s.a, s.b], [20, 21]);
  c = G.cover({ line: 3.5, score: s.a, opp: s.b }); eq([c.state, c.by], ['covers', 2.5], 'KC still lead; SF +3.5 covers by 2.5');
  eq(G.cover({ line: -3.5, score: s.b, opp: s.a }).state, 'short');
  // SF touchdown and the extra point: 24 to 21
  s = G.step(G.step(G.scenario({ a: 17, b: 21 }), 'td', 'a'), 'pat'); eq([s.a, s.b, s.pending], [24, 21, null]);
  c = G.cover({ line: 3.5, score: s.a, opp: s.b }); eq([c.state, c.by, c.lead], ['covers', 6.5, 3], 'SF lead by 3 and cover by 6.5');
  // no gain on third down changes nothing: there is no "no gain" score to add
  assert.ok(G.allowed(G.scenario({ a: 17, b: 21 })).indexOf('nogain') < 0);
});
check('G5 cover: whole-number lines push, a pick\'em pushes on a tie, and the required margin is in whole points', () => {
  eq(G.cover({ line: -3, score: 24, opp: 21 }).state, 'push'); eq(G.cover({ line: 3, score: 21, opp: 24 }).state, 'push');
  eq(G.cover({ line: 0, score: 20, opp: 20 }).state, 'push'); eq(G.cover({ line: 0, score: 21, opp: 20 }).state, 'covers');
  eq(G.needMargin(-3.5), { win: 4, lose: null, push: null }); eq(G.needMargin(-3), { win: 4, lose: null, push: { win: 3 } });
  eq(G.needMargin(3.5), { win: null, lose: 3, push: null }); eq(G.needMargin(3), { win: null, lose: 2, push: { lose: 3 } });
  eq(G.needMargin(0.5), { win: null, lose: 0, push: null }, '+0.5 covers on a tie'); eq(G.needMargin(0), { win: 1, lose: null, push: { tie: true } });
  eq(G.cover({ line: null, score: 1, opp: 2 }), { ok: false, why: 'line' }); eq(G.cover({ line: -3, score: null, opp: 2 }), { ok: false, why: 'score' }, 'a missing score is not zero');
});
check('G5 totals and exchange thresholds are their own questions', () => {
  eq([G.total({ line: 47.5, a: 9, b: 20 }).state, G.total({ line: 47.5, a: 9, b: 20 }).need], ['short', 19]);
  eq(G.total({ line: 47, a: 27, b: 20 }).state, 'push'); eq(G.total({ line: 47, a: 27, b: 20, kind: 'under' }).state, 'push'); eq(G.total({ line: 47.5, a: 27, b: 20, kind: 'under' }).state, 'covers');
  eq(G.total({ line: 47.5, a: null, b: 20 }).ok, false);
  // a strict binary threshold is not a sportsbook push
  eq(G.threshold({ strike: 3, value: 3 }), { ok: true, yes: false, strict: true, least: 4 }, '"by more than 3" is No on exactly 3, where a book\'s -3 pushes');
  eq(G.threshold({ strike: 3, value: 3, strict: false }).yes, true); eq(G.threshold({ strike: 3.5, value: 4 }).yes, true);
  eq([G.threshold({ strike: 7, value: 0 }).least, G.threshold({ strike: 7.5, value: 0 }).least], [8, 8], 'for whole-number margins, over 7 and over 7.5 are the same event');
});
check('G5 total, both sides: over and under are graded separately at, one under and one over the number, in play and final, whichever team scored the points', () => {
  // 47.5: no push. 47 is under, 48 is over.
  let T = G.totals({ line: 47.5, a: 27, b: 20 }); eq([T.sum, T.overAt, T.underAt, T.pushAt, T.over.state, T.under.state, T.over.need, T.under.room, T.decided], [47, 48, 47, null, 'short', 'covers', 1, 0, false], 'on 47 a 47.5 total is still under, with no room left');
  T = G.totals({ line: 47.5, a: 28, b: 20 }); eq([T.over.state, T.under.state, T.over.need, T.under.room, T.decided], ['covers', 'short', 0, -1, true], 'one more point and it is over for good: points do not come off');
  // 47: a push exactly on it. 46 is under, 48 is over.
  eq([47, 46, 48].map((sum) => { const x = G.totals({ line: 47, a: sum - 20, b: 20 }); return [x.over.state, x.under.state, x.over.need, x.under.room, x.decided]; }),
    [['push', 'push', 1, -1, false], ['short', 'covers', 2, 0, false], ['covers', 'short', 0, -2, true]], 'on the number in play it is a push as it stands and one point from over; a point under it, one more point is the push');
  eq(G.totals({ line: 47, a: 27, b: 20, final: true }).decided, true, 'final on the number: a push, and decided');
  eq([G.totals({ line: 47, a: 26, b: 20, final: true }).under.state, G.totals({ line: 47, a: 26, b: 20, final: true }).over.state], ['covers', 'short']);
  // the worked sample: SF 6 at KC 10 against 47.5, and the final 9 and 20
  T = G.totals({ line: 47.5, a: 6, b: 10 }); eq([T.over.state, T.over.by, T.over.need, T.under.state, T.under.by, T.under.room], ['short', 31.5, 32, 'covers', 31.5, 31]);
  T = G.totals({ line: 47.5, a: 9, b: 20, final: true }); eq([T.over.state, T.over.by, T.under.state, T.under.by], ['short', 18.5, 'covers', 18.5]);
  // which team has which score does not matter to a total
  eq(G.totals({ line: 47.5, a: 10, b: 6 }), G.totals({ line: 47.5, a: 6, b: 10 })); eq(G.totals({ line: 44, a: 0, b: 44, final: true }).over.state, 'push');
  // every over state has the opposite under state, and a push is a push for both
  for (const line of [40, 40.5, 47, 47.5]) for (let sum = 38; sum <= 50; sum++) { const x = G.totals({ line, a: sum, b: 0, final: true }); const flip = { covers: 'short', short: 'covers', push: 'push' }; eq(x.under.state, flip[x.over.state], line + ' on ' + sum); eq(x.over.by, x.under.by); eq(x.over.state === 'push', sum === line); }
  // nothing to work from is not zero
  eq([G.totals({ line: null, a: 1, b: 1 }).why, G.totals({ line: 47, a: null, b: 1 }).why, G.totals({ line: -1, a: 1, b: 1 }).why, G.totals({ line: 47, a: -3, b: 1 }).why], ['line', 'score', 'range', 'range']);
});
check('G5 regulation: the score a regulation-only bet is graded on comes from the periods, or is not known. Overtime, a level regulation, periods that do not add up, the teams either way round', () => {
  const ot = { lines: { a: [3, 3, 7, 7, 3], b: [7, 3, 3, 7, 0] }, a: 23, b: 20, final: true };
  eq(G.regulation(ot), { ok: true, a: 20, b: 20, periods: 4, overtime: true, level: true }, 'won 23 to 20 in overtime: level at 20 after four quarters');
  eq(G.regulation({ lines: { a: ot.lines.b, b: ot.lines.a }, a: 20, b: 23, final: true }), { ok: true, a: 20, b: 20, periods: 4, overtime: true, level: true }, 'the same game with the teams listed the other way');
  eq(G.regulation({ lines: { a: [3, 3, 3, 0], b: [7, 3, 3, 7] }, a: 9, b: 20, final: true }), { ok: true, a: 9, b: 20, periods: 4, overtime: false, level: false }, 'no overtime: regulation is the final');
  eq(G.regulation({ lines: { a: [3, 3, 7, 7, 0], b: [7, 3, 3, 7, 0] }, a: 20, b: 20, final: true }).level, true, 'a game that ended level after overtime');
  // during overtime: regulation is over, the game is not
  eq(G.regulation({ lines: { a: [3, 3, 7, 7, 0], b: [7, 3, 3, 7, 0] }, a: 20, b: 20, period: 5 }), { ok: true, a: 20, b: 20, periods: 4, overtime: true, level: true });
  // not known, each for its own reason, and never a guess
  eq(G.regulation({ lines: { a: [3, 3], b: [7, 3] }, a: 6, b: 10, period: 2 }).why, 'not-over');
  eq(G.regulation({ a: 23, b: 20, final: true }).why, 'no-periods'); eq(G.regulation({ lines: { a: [3, 3, 7], b: [7, 3, 3] }, a: 13, b: 13, final: true }).why, 'short');
  eq(G.regulation({ lines: { a: [3, 3, 7, 7, 3], b: [7, 3, 3, 7, 0] }, a: 26, b: 20, final: true }).why, 'mismatch', 'the periods add up to 23 and the score says 26: one of them is wrong, so neither is used');
  eq(G.regulation({ lines: { a: [3, null, 7, 7], b: [7, 3, 3, 7] }, a: 17, b: 20, final: true }).why, 'unreadable', 'a missing period is not a period with no points');
  eq(G.regulation({ lines: { a: [3, 3, 7, 7], b: [7, 3, 3] }, a: 20, b: 13, final: true }).why, 'unreadable');
  // a bet that does not count overtime, graded on the regulation score: the full score gives a different answer
  const r = G.regulation(ot); eq([G.cover({ line: -1.5, score: 23, opp: 20 }).state, G.cover({ line: -1.5, score: r.a, opp: r.b }).state], ['covers', 'short']);
  eq([G.totals({ line: 41.5, a: 23, b: 20, final: true }).over.state, G.totals({ line: 41.5, a: r.a, b: r.b, final: true }).over.state], ['covers', 'short']);
});
check('G5 exchange strike, both wordings: strict and inclusive differ only exactly on the strike, for a margin and for a total, ahead, level and behind', () => {
  let B = G.thresholds({ strike: 3, value: 3 }); eq([B.strict.yes, B.inclusive.yes, B.differ, B.onStrike, B.strict.least, B.inclusive.least], [false, true, true, true, 4, 3], 'up exactly 3: "more than 3" is No, "3 or more" is Yes');
  eq([2, 4].map((v) => { const x = G.thresholds({ strike: 3, value: v }); return [x.strict.yes, x.inclusive.yes, x.differ]; }), [[false, false, false], [true, true, false]], 'either side of the strike the two wordings agree');
  B = G.thresholds({ strike: 3.5, value: 3 }); eq([B.strict.yes, B.inclusive.yes, B.differ, B.strict.least, B.inclusive.least], [false, false, false, 4, 4], 'a half-point strike: one meaning');
  eq(G.thresholds({ strike: 3, value: -3 }).strict.yes, false, 'down 3 is not up 3'); eq([G.thresholds({ strike: 0, value: 0 }).strict.yes, G.thresholds({ strike: 0, value: 0 }).inclusive.yes], [false, true], 'a level score against a strike of zero');
  // a total: 47 points against "more than 47" and "47 or more"
  B = G.thresholds({ strike: 47, value: 47 }); eq([B.strict.yes, B.inclusive.yes, B.strict.least, B.inclusive.least], [false, true, 48, 47]);
  eq(G.thresholds({ strike: null, value: 3 }).ok, false); eq(G.thresholds({ strike: 3, value: null }).ok, false);
});
check('G5 coherence: the Week 17 BAL at CIN display. A margin band cannot be likelier than the win it is part of', () => {
  // as observed on a public panel on 29 December: game winner 20.8%, "by more than 3" 21.7%
  let c = G.coherent({ win: 0.208, ladder: [{ gt: 3, p: 0.217 }] }); eq([c.ok, c.issues[0].kind], [false, 'subset']);
  c = G.coherent({ win: 0.3, ladder: [{ gt: 3, p: 0.2 }, { gt: 7, p: 0.1 }, { gt: 7.5, p: 0.12 }] }); eq(c.issues.map((i) => i.kind).sort(), ['order', 'same-margin'], 'over 7 and over 7.5 must agree for whole-number scores, and a higher bar cannot be likelier');
  eq(G.coherent({ win: 0.3, ladder: [{ gt: 3, p: 0.2 }, { gt: 7, p: 0.1 }, { gt: 7.5, p: 0.1 }] }).ok, true, 'control: one distribution');
  eq(G.coherent({ win: 0.208, ladder: [{ gt: 3, p: 0.2125 }] }).ok, true, 'rounding to the nearest half point is not an incoherence');
  eq(G.coherent({ win: 0.5, ladder: [] }).ok, true, 'a winner chance alone says nothing about margins: no ladder is made from it');
});
check('G5 what-if scores: only sequences football allows, and never the real score', () => {
  let s = G.scenario({ a: 17, b: 21, period: 4, key: 'nfl:1' }); eq(G.allowed(s), ['td', 'fg', 'safety', 'deftd', 'reset']);
  s = G.step(s, 'td', 'a'); eq([s.a, s.pending], [23, { team: 'a' }], 'a touchdown alone is six, with the try open'); eq(G.allowed(s), ['pat', 'two', 'miss', 'def2', 'reset']);
  const bad = G.step(s, 'fg', 'b'); eq([bad.ok, bad.why, bad.a, bad.b], [false, 'try-open', 23, 21], 'a field goal cannot be added while the try is open, and nothing changes');
  eq(G.step(s, 'two').a, 25); eq(G.step(s, 'miss').a, 23); eq([G.step(s, 'def2').a, G.step(s, 'def2').b], [23, 23], 'a try returned by the defence is two for the other side');
  eq(G.step(G.scenario({ a: 17, b: 21 }), 'pat').why, 'no-try', 'an extra point with no touchdown before it');
  eq(G.step(G.scenario({ a: 17, b: 21 }), 'safety', 'b').b, 23); eq(G.step(G.scenario({ a: 17, b: 21 }), 'deftd', 'b').pending.team, 'b');
  eq(G.step(G.scenario({ a: 17, b: 21 }), 'fg').why, 'team');
  const r = G.step(G.step(s, 'pat'), 'reset'); eq([r.a, r.b, r.steps], [17, 21, []], 'reset goes back to the real score it was started from');
  eq(G.scenario({ a: null, b: 21 }).ok, false, 'no what-if without a real score');
  // basketball has its own scores
  eq(G.allowed(G.scenario({ a: 90, b: 88, league: 'nba' })), ['p1', 'p2', 'p3', 'reset']); eq(G.step(G.scenario({ a: 90, b: 88, league: 'nba' }), 'p3', 'b').b, 91);
});
check('G5 what-if scores are thrown away when the real game moves', () => {
  const s = G.step(G.scenario({ a: 17, b: 21, period: 4, key: 'nfl:1' }), 'fg', 'a');
  eq(G.scenarioStale(s, { a: 17, b: 21, period: 4, key: 'nfl:1' }), false, 'control: nothing changed');
  eq(G.scenarioStale(s, { a: 17, b: 24, period: 4, key: 'nfl:1' }), true, 'a real score'); eq(G.scenarioStale(s, { a: 17, b: 21, period: 5, key: 'nfl:1' }), true, 'a new period');
  eq(G.scenarioStale(s, { a: 14, b: 21, period: 4, key: 'nfl:1' }), true, 'a corrected score'); eq(G.scenarioStale(s, { a: 17, b: 21, period: 4, key: 'nfl:2' }), true, 'another game');
  eq(G.scenarioStale(null, { a: 1, b: 2 }), true);
});

// ---------------------------------------------------------------- G3: the field, the clock
check('G3 field: the spot comes from the feed\'s own words, and is the same whichever way the teams are listed', () => {
  let f = G.field({ down: 3, dist: 6, spot: 'KC 38', poss: '25' }, SFKC); eq([f.ok, f.x, f.toGoal, f.first, f.dir, f.poss, f.goal, f.red], [true, 62, 38, 68, 1, 'a', false, false], 'SF ball, third and six at the KC 38');
  f = G.field({ down: 2, dist: 2, spot: 'KC 2', poss: '25' }, SFKC); eq([f.x, f.toGoal, f.goal, f.first, f.red], [98, 2, true, null, true], 'goal to go: the line to gain is the goal line, so there is no first-down marker');
  f = G.field({ down: 1, dist: 10, spot: 'KC 25', poss: '12' }, SFKC); eq([f.x, f.toGoal, f.first, f.dir], [75, 75, 65, -1], 'KC ball on their own 25, going the other way');
  f = G.field({ down: 1, dist: 10, spot: '50', poss: '12' }, SFKC); eq([f.x, f.toGoal], [50, 50], 'midfield has no team in front of it');
  // teams reversed in the feed: a is now KC. The picture flips, the facts do not.
  f = G.field({ down: 3, dist: 6, spot: 'KC 38', poss: '25' }, { a: SFKC.b, b: SFKC.a }); eq([f.poss, f.toGoal, f.x, f.first], ['b', 38, 38, 32], 'still SF ball, still 38 from the goal line');
});
check('G3 field: an ambiguous spot or an unknown possession gives the words and no marker', () => {
  eq([G.field({ down: 1, dist: 10, spot: 'DAL 30', poss: '25', text: '1st & 10' }, SFKC).ok, G.field({ down: 1, dist: 10, spot: 'DAL 30', poss: '25', text: '1st & 10' }, SFKC).why], [false, 'spot']);
  eq(G.field({ down: 1, dist: 10, spot: '38', poss: '25' }, SFKC).why, 'spot', 'a bare yard line does not say which side of the field');
  eq(G.field({ down: 1, dist: 10, spot: 'KC 38', poss: null }, SFKC).why, 'possession'); eq(G.field({ down: 1, dist: 10, spot: 'KC 38', poss: '99' }, SFKC).why, 'possession');
  eq(G.field({ down: 1, dist: 10, spot: 'KC 38', poss: '25' }, { a: { id: '25', abbr: 'KC' }, b: { id: '12', abbr: 'KC' } }).why, 'spot', 'two sides with one code: not guessed');
  eq(G.field(null, SFKC).why, 'none'); eq(G.field({ text: 'Halftime' }, SFKC).text, 'Halftime');
  const k = G.field({ down: 0, dist: 0, spot: 'KC 35', poss: '12' }, SFKC); eq([k.ok, k.down, k.first], [true, null, null], 'a kick-off has a spot and no down');
});
check('G3 clock: what the side behind needs, and no kneel-out called from the clock alone', () => {
  eq(G.comeback({ a: 17, b: 21 }), { ok: true, tied: false, leader: 'b', trailing: 'a', margin: 4, toTie: 4, toLead: 5, scores: 1, oneScore: true, unit: 'possessions' });
  eq([G.comeback({ a: 9, b: 20 }).scores, G.comeback({ a: 9, b: 20 }).oneScore], [2, false]); eq(G.comeback({ a: 20, b: 20 }).tied, true); eq(G.comeback({ a: null, b: 20 }).ok, false);
  eq(G.kneel({ league: 'nfl', leader: 'b', period: 4, clock: 70 }).known, false, 'the clock alone says nothing');
  assert.ok(G.kneel({ league: 'nfl', leader: 'b', period: 4, clock: 70 }).need.indexOf('who has the ball') >= 0);
  eq(G.kneel({ league: 'nfl', leader: 'b', poss: 'b', down: 1, oppTimeouts: 0, clock: 100, period: 4 }).can, true, 'first down, no timeouts against, 1:40: three kneels run it out');
  eq(G.kneel({ league: 'nfl', leader: 'b', poss: 'b', down: 1, oppTimeouts: 3, clock: 100, period: 4 }).can, false, 'three timeouts against stop every one of them');
  eq(G.kneel({ league: 'nfl', leader: 'b', poss: 'a', down: 1, oppTimeouts: 0, clock: 30, period: 4 }).can, false, 'the side behind has the ball');
  eq(G.kneel({ league: 'nfl', leader: 'b', poss: 'b', down: 4, oppTimeouts: 0, clock: 20, period: 4 }).can, false, 'fourth down has to be played');
  eq(G.kneel({ league: 'nfl', leader: 'b', poss: 'b', down: 1, oppTimeouts: 0, clock: 100, period: 3 }).can, false);
});
check('G3 questions: built from the facts given, ranked, each with a check and a counter, and silent without facts', () => {
  eq(G.questions({ a: { name: '49ers' }, b: { name: 'Chiefs' } }), [], 'no ranks, no absences, no situation: no question');
  const ranks = { a: { offPassRank: 3, offRushRank: 5, defPassRank: 9, defRushRank: 11 }, b: { offPassRank: 8, offRushRank: 20, defPassRank: 2, defRushRank: 14 } };
  const base = { a: { name: '49ers', ranks: ranks.a }, b: { name: 'Chiefs', ranks: ranks.b }, n: 32 };
  let q = G.questions(base); assert.ok(q.length >= 4 && q.every((x) => x.q && x.obs && x.effect && x.check && x.counter));
  assert.ok(/3rd of 32/.test(q.find((x) => x.id === 'pass-a').obs) && /2nd of 32/.test(q.find((x) => x.id === 'pass-a').obs) && /1st is strongest/.test(q.find((x) => x.id === 'pass-a').obs), 'both directions of a rank, with which end is good');
  // a missing guard moves the run question up, and is named next to the unit it bears on
  q = G.questions(Object.assign({}, base, { out: [{ side: 'a', unit: 'Offensive line', name: 'Dominick Puni', label: 'Inactive' }] }));
  assert.ok(/Dominick Puni \(inactive\)/.test(q.find((x) => x.id === 'run-a').obs)); assert.ok(!/Puni/.test(q.find((x) => x.id === 'run-b').obs), 'not next to the other team\'s run game');
  // a missing receiver: who gets the targets, with no replacement named
  q = G.questions(Object.assign({}, base, { out: [{ side: 'a', unit: 'Skill', name: 'Mike Evans', label: 'Inactive' }] })); const cv = q.find((x) => x.id === 'cover-a');
  assert.ok(/Mike Evans/.test(cv.q) && /not named here unless a depth chart confirms it/.test(cv.counter));
  // inside the 20 right now: finishing the drive leads
  const sit = G.field({ down: 2, dist: 2, spot: 'KC 2', poss: '25' }, SFKC);
  q = G.questions(Object.assign({}, base, { live: true, sit, down: 2, dist: 2, red: 'a', stats: { a: { rzTrips: 1, rzTd: 0, rushAtt: 9, rushYds: 21 }, b: null } }));
  eq(q[0].id, 'finish-a'); assert.ok(/0 touchdowns on 1 red-zone trip so far/.test(q[0].obs) && /small sample/.test(q[0].check), 'a count, and a word about the sample');
  // fourth down: the consequences, not a verdict
  q = G.questions(Object.assign({}, base, { live: true, sit: G.field({ down: 4, dist: 1, spot: 'KC 1', poss: '25' }, SFKC), down: 4, dist: 1 }));
  eq(q[0].id, 'fourth'); assert.ok(/conversion keeps the ball/i.test(q[0].effect) && /18-yard kick/.test(q[0].effect));
  // late and behind: points needed, and timeouts only when known
  q = G.questions(Object.assign({}, base, { live: true, period: 4, margin: G.comeback({ a: 17, b: 21 }), timeouts: { a: null, b: 2 } })); const ck = q.find((x) => x.id === 'clock');
  assert.ok(/trail by 4: 4 to tie, 5 to lead/.test(ck.obs) && /Timeouts are not in this feed/.test(ck.obs) && /fourth-down try/.test(ck.counter));
  // running the clock out: said only with every input confirmed, and never without them
  const late = Object.assign({}, base, { live: true, period: 4, margin: G.comeback({ a: 17, b: 21 }), timeouts: { a: 0, b: 2 } });
  eq(G.questions(Object.assign({}, late, { kneel: G.kneel({ league: 'nfl', leader: 'b', period: 4, clock: 70 }) })).some((x) => x.id === 'kneel'), false, 'the clock alone: nothing is said');
  q = G.questions(Object.assign({}, late, { kneel: G.kneel({ league: 'nfl', leader: 'b', poss: 'b', down: 1, oppTimeouts: 0, clock: 100, period: 4 }) })); assert.ok(/3 snaps before fourth down/.test(q.find((x) => x.id === 'kneel').obs) && /not a ruling/.test(q.find((x) => x.id === 'kneel').effect));
  eq(G.questions(Object.assign({}, late, { kneel: G.kneel({ league: 'nfl', leader: 'b', poss: 'b', down: 1, oppTimeouts: 3, clock: 100, period: 4 }) })).some((x) => x.id === 'kneel'), false, 'three timeouts against: not said');
  eq(G.rankText(1, 32), '1st of 32'); eq(G.rankText(22, 32), '22nd of 32'); eq(G.rankText(13, 32), '13th of 32'); eq(G.rankText(null, 32), null); eq(G.rankText(40, 32), null);
});

// ---------------------------------------------------------------- G1: the board, and since you looked
check('G1 board order: saved games in play, then confirmed changes, then the rest, each by start; nothing moves while it is touched', () => {
  const rows = [{ key: 'u1', live: false, start: 50 }, { key: 'l3', live: true, start: 30 }, { key: 'l1', live: true, start: 10 }, { key: 'c1', live: true, change: true, start: 40 }, { key: 'p1', live: true, pinned: true, start: 99 }, { key: 'f1', final: true, start: 1 }, { key: 'l2', live: true, start: 10 }];
  eq(G.boardOrder(rows, [], false), ['p1', 'c1', 'l1', 'l2', 'l3', 'u1', 'f1']);
  eq(G.boardOrder(rows.slice().reverse(), [], false), ['p1', 'c1', 'l1', 'l2', 'l3', 'u1', 'f1'], 'the same order whatever order the feed lists them in');
  const prev = ['l1', 'l2', 'l3', 'c1']; const now = rows.filter((r) => r.key !== 'l2').concat([{ key: 'new', live: true, pinned: true, start: 5 }]);
  eq(G.boardOrder(now, prev, true), ['l1', 'l3', 'c1', 'new', 'p1', 'u1', 'f1'], 'held: what is on screen keeps its place (a game that ended is dropped), new rows go after');
  eq(G.boardOrder(now, prev, false)[0], 'new', 'control: released, the saved game goes to the top');
});
check('G1 since you looked: a first visit says nothing, a return compares with what was looked at, a reload neither repeats nor loses it', () => {
  const g0 = { state: 'live', period: 2, a: { id: '25', score: 6 }, b: { id: '12', score: 7 }, px: 0.47, mk: 'kalshi|T' }; const g1 = { state: 'live', period: 3, a: { id: '25', score: 6 }, b: { id: '12', score: 17 }, px: 0.33, mk: 'kalshi|T' };
  let st = G.seenOpen(null, 1000); eq(st.first, true); eq(G.since(st, 'k', G.snapshot(g0, 1000), 1000), null, 'first visit: no deltas');
  G.seenMark(st, 'k', G.snapshot(g0, 1000), 1000, true);
  // a poll in a background tab records nothing
  G.seenMark(st, 'k', G.snapshot(g1, 1500), 1500, false); eq(st.seen.k.b, 7, 'a tab that is not in front of anyone does not move the baseline');
  // back 40 minutes later
  st = G.seenOpen(JSON.parse(JSON.stringify(st)), 3400); eq([st.first, st.at], [false, 3400]);
  const s = G.since(st, 'k', G.snapshot(g1, 3400), 3400); eq(s.changes.map((c) => c.kind), ['score', 'price']); eq(s.changes[0].add, [0, 10]); eq(s.changes[1].by, -14); eq([s.from, s.gap], [1000, 2400]);
  G.seenMark(st, 'k', G.snapshot(g1, 3400), 3400, true);
  // reload twenty seconds later: the same visit, the same answer, once
  const again = G.seenOpen(JSON.parse(JSON.stringify(st)), 3420); eq(again.at, 3400, 'still the same visit'); eq(G.since(again, 'k', G.snapshot(g1, 3420), 3420).changes.map((c) => c.kind), ['score', 'price']);
  // next visit: the baseline is what was seen last time, so the old change is not announced again
  const later = G.seenOpen(JSON.parse(JSON.stringify(again)), 9000); eq(G.since(later, 'k', G.snapshot(g1, 9000), 9000).changes, []);
});
check('G1 since you looked: a correction is not a play, a new leader is said, teams swapped by the feed are still themselves, and old state expires', () => {
  const mk = (a, b, o) => G.snapshot(Object.assign({ state: 'live', period: 4, a: { id: '25', score: a }, b: { id: '12', score: b } }, o || {}), 0);
  const st = { first: false, base: { k: mk(17, 21) }, seen: {} }; st.base.k.t = 100;
  eq(G.since(st, 'k', mk(14, 21), 200).changes.map((c) => c.kind), ['correction'], 'a score that went down was corrected: it is not announced as points');
  let s = G.since(st, 'k', mk(24, 21), 200); eq(s.changes.map((c) => c.kind), ['score', 'lead']); eq(G.topChange(s).kind, 'lead');
  // the feed lists the home team first now: same game, same teams
  const flipped = G.snapshot({ state: 'live', period: 4, a: { id: '12', score: 21 }, b: { id: '25', score: 24 } }, 0);
  s = G.since(st, 'k', flipped, 200); eq(s.changes.map((c) => c.kind), ['score', 'lead']); eq(s.changes[0].add, [0, 7], 'SF (now listed second) scored the seven'); eq(s.changes[1].now, 'b');
  eq(G.since(st, 'k', G.snapshot({ state: 'live', a: { id: '1', score: 3 }, b: { id: '2', score: 0 } }, 0), 200).changes.map((c) => c.kind), ['identity'], 'a different game under the same key is not compared');
  // a replaced market: its price is not a move of the old one
  const a0 = mk(17, 21, { px: 0.4, mk: 'kalshi|OLD' }); a0.t = 100; eq(G.since({ first: false, base: { k: a0 } }, 'k', mk(17, 21, { px: 0.7, mk: 'kalshi|NEW' }), 200).changes.map((c) => c.kind), ['market']);
  // finished while away, a long time ago: flagged long, so the page gives a summary and not a play-by-play
  const fin = G.since(st, 'k', mk(17, 31, { state: 'final' }), 100 + 7 * 3600); eq([fin.long, fin.changes.some((c) => c.kind === 'state')], [true, true]);
  // status changes of named players, including a return
  const o0 = mk(0, 0, { out: [{ id: 'g', name: 'Dre Greenlaw', tag: 'Questionable' }] }); o0.t = 100;
  eq(G.since({ first: false, base: { k: o0 } }, 'k', mk(0, 0, { out: [{ id: 'g', name: 'Dre Greenlaw', tag: 'Active' }] }), 200).changes[0], { kind: 'status', id: 'g', name: 'Dre Greenlaw', was: 'Questionable', now: 'Active' });
  // expiry and bounds
  const old = G.seenOpen({ v: 1, last: 10, at: 10, seen: { stale: { t: 10 }, fresh: { t: 4 * 86400 - 10 } }, base: {} }, 4 * 86400); eq(Object.keys(old.seen), ['fresh'], 'state older than three days is dropped');
  const many = {}; for (let i = 0; i < 90; i++) many['g' + i] = { t: 1000 + i }; eq(Object.keys(G.seenOpen({ last: 1090, seen: many }, 1100).seen).length, G.SEEN.max);
  eq(G.seenOpen('not an object', 5).seen, {}); eq(G.seenOpen([1, 2], 5).first, true, 'damaged storage is a first visit, not an error');
});

// ---------------------------------------------------------------- G2: the timeline
check('G2 timeline: plays sit at their recorded time or not on the chart at all; lines break at gaps and at a change of market', () => {
  const plays = [{ id: 'p1', t: 1000, period: 1, key: 'score', score: { a: 3, b: 0 } }, { id: 'p2', t: null, period: 2, clock: '11:02', key: null }, { id: 'p3', t: 1600, period: 2, key: 'turnover' }, { id: 'p4', t: 1300, period: 1, key: null }];
  const q = (t, bid, ask, more) => Object.assign({ t, bid, ask, mk: 'M1' }, more || {});
  const quotes = [q(900, 0.5, 0.52), q(960, 0.5, 0.52), q(1020, 0.55, 0.57), q(1500, 0.4, 0.42), q(1560, 0.4, 0.42, { mk: 'M2' }), q(1620, 0.41, 0.43, { mk: 'M2' }), q(1680, 0.6, 0.5), q(1740, null, null)];
  const tl = G.timeline({ plays, quotes, gap: 180 });
  eq(tl.events.map((e) => e.id), ['p1', 'p4', 'p3'], 'in order of recorded time'); eq(tl.unaligned.map((e) => e.id), ['p2'], 'no recorded time: listed apart, not placed by the game clock');
  eq(tl.price.segs.map((s) => s.length), [3, 1, 2], 'three joined, then a gap; one point alone; then another market'); eq(tl.gaps, [[1020, 1500]]);
  eq(tl.price.n, 6, 'the crossed quote and the empty one are not points'); eq(tl.price.segs[0][0].kind, 'mid'); eq(tl.score, [{ t: 1000, a: 3, b: 0 }]);
  eq([tl.t0, tl.t1], [900, 1620]);
  eq(G.timeline({ plays: [], quotes: [] }).ok, false);
  const one = G.timeline({ plays: [], quotes: [q(5, 0.5, 0.52)] }); eq([one.price.single, one.price.segs[0].length], [true, 1], 'a single point stays a point');
  eq(G.timeline({ plays: [], quotes: [{ t: 5, last: 0.5 }, { t: 60, bid: 0.48 }] }).price.segs[0].map((p) => p.kind), ['last', 'bid'], 'what each point is (a last trade is not a quote) is kept');
  const halt = G.timeline({ plays: [], quotes: [q(0, 0.5, 0.52), q(60, 0.5, 0.52, { halt: true }), q(120, 0.5, 0.52)] }); eq(halt.price.segs.map((s) => s.length), [1, 1, 1], 'a halt breaks the line on both sides');
});
check('G2 timeline: thinning keeps the first, the last, the high, the low and every marked point', () => {
  const pts = []; for (let i = 0; i < 400; i++) pts.push({ t: i, v: 0.5 + Math.sin(i / 20) * 0.1 }); pts[137].v = 0.95; pts[260].v = 0.04; pts[301].mark = true;
  const out = G.thin(pts, 40); assert.ok(out.length <= 40 && out.length >= 30);
  for (const i of [0, 399, 137, 260, 301]) assert.ok(out.indexOf(pts[i]) >= 0, 'point ' + i + ' kept');
  eq(G.thin(pts.slice(0, 10), 40).length, 10, 'nothing is dropped when it already fits');
  const qs = []; for (let i = 0; i < 500; i++) qs.push({ t: i * 60, bid: 0.4, ask: 0.42, mk: 'M' }); qs[250].bid = 0.9; qs[250].ask = 0.92;
  const tl = G.timeline({ plays: [], quotes: qs, max: 120 }); assert.ok(tl.price.segs[0].length <= 125 && tl.price.segs[0].some((p) => p.v > 0.9), 'the extreme survives');
});
check('G2 timeline: the quotes either side of a play, with their delay, and the sellable bid kept apart from the ask', () => {
  const quotes = [{ t: 100, bid: 0.61, ask: 0.63 }, { t: 160, bid: 0.7, ask: 0.6 }, { t: 230, bid: 0.55, ask: 0.58, last: 0.57 }];
  const a = G.around(quotes, 200, 600); eq([a.prev.t, a.before, a.next.t, a.after], [100, 100, 230, 30], 'the crossed quote at 160 is skipped'); eq([a.next.bid, a.next.ask, a.next.last], [0.55, 0.58, 0.57]);
  eq(G.around(quotes, 5000, 600).prev, null, 'a quote 80 minutes old is not lined up with a play'); eq(G.around([], 200).next, null);
});

// ---------------------------------------------------------------- G4: people and history
check('G4 availability: a game-day list is not undone by an older report read again, and an unreadable record is unknown', () => {
  const fri = 1000; const gd = 5000;
  const rec = (status, reported, observed, more) => Object.assign({ id: '9003', name: 'Dominick Puni', pos: 'G', team: 'a', status, reported, observed, source: 's', event: 'E1' }, more || {});
  let av = G.availability([rec('Questionable', fri, fri), rec('Inactive', gd, gd), rec('Questionable', fri, gd + 600)]);
  eq([av.list.length, av.list[0].key, av.list[0].unit], [1, 'inactive', 'Offensive line'], 'Friday\'s "questionable", fetched again after the inactive list, changes nothing');
  av = G.availability([rec('Inactive', gd, gd), rec('Questionable', gd + 60, gd + 60, { event: null })]); eq(av.list[0].key, 'inactive', 'a weaker kind of statement does not undo the game-day list');
  av = G.availability([rec('Inactive', gd, gd), rec('Questionable', gd + 86400 * 5, gd + 86400 * 5, { event: 'E2' })]); eq(av.list[0].key, 'questionable', 'control: next week\'s report is a new event');
  // questionable to active is a return, and "active" is not a workload
  const was = G.availability([{ id: '9005', name: 'Dre Greenlaw', pos: 'LB', team: 'a', status: 'Questionable', reported: fri }]);
  av = G.availability([{ id: '9005', name: 'Dre Greenlaw', pos: 'LB', team: 'a', status: 'Questionable', reported: fri }, { id: '9005', name: 'Dre Greenlaw', pos: 'LB', team: 'a', status: 'Active', reported: gd, event: 'E1' }], was);
  eq([av.list[0].key, av.list[0].change.was, av.list[0].change.back, av.list[0].unit], ['active', 'questionable', true, 'Linebackers']);
  // unknown is unknown
  av = G.availability([{ name: '', status: 'Out', reported: fri }, { id: '1', name: 'A', status: '', reported: fri }, { id: '2', name: 'B', status: 'Out' }, { id: '3', name: 'C', status: 'Day-to-day', reported: fri }, null]);
  eq([av.list.length, av.unreadable], [0, 5], 'no name, no status, no date, an unknown word, nothing at all: none of them is a status');
  eq([G.statusKey('Injured Reserve'), G.statusKey('Did Not Practice'), G.statusKey('Limited Participation'), G.statusKey('Full'), G.statusKey('Game-day inactive'), G.statusKey(null)], ['out', 'dnp', 'limited', 'full', 'inactive', null]);
  eq([G.unitOf('G'), G.unitOf('CB'), G.unitOf('K'), G.unitOf('QB'), G.unitOf('DT'), G.unitOf('XX')], ['Offensive line', 'Defensive backs', 'Kicking', 'QB', 'Defensive front', null]);
});
check('G4 availability: an unknown line-up inhibits what depends on it', () => {
  eq(G.lineupKnown({ covered: true, at: 1000, now: 2000, needQb: true, qb: 'active' }), { ok: true, why: [] });
  eq(G.lineupKnown({ covered: false, at: 1000, now: 2000 }).why, ['report']); eq(G.lineupKnown({ covered: true, partial: true, at: 1000, now: 2000 }).why, ['partial']);
  eq(G.lineupKnown({ covered: true, now: 2000 }).why, ['undated']); eq(G.lineupKnown({ covered: true, at: 1000, now: 1000 + 7 * 3600 }).why, ['old']);
  eq(G.lineupKnown({ covered: true, at: 1000, now: 2000, needQb: true, qb: 'questionable' }).why, ['quarterback']); eq(G.lineupKnown({ covered: true, at: 1000, now: 2000, needQb: true }).why, ['quarterback']);
});
const fs = require('fs'); const csv = fs.readFileSync(path.join(__dirname, 'fixtures', 'nfl-games-excerpt.csv'), 'utf8').trim().split('\n').map((l) => l.split(','));
const H = csv[0]; const rowsOf = () => csv.slice(1).map((x) => { const g = (k) => x[H.indexOf(k)]; const n = (k) => (g(k) === '' ? null : Number(g(k))); return { id: g('game_id'), season: n('season'), type: g('game_type'), day: g('gameday'), away: g('away_team'), home: g('home_team'), as: n('away_score'), hs: n('home_score'), neutral: g('location') === 'Neutral', ot: g('overtime') === '1' }; });
check('G4 history: the dated facts. Before 27 December SF had won seven straight overall and lost five straight to KC, two of them Super Bowls', () => {
  const ix = G.index(rowsOf()); const asOf = { id: '2026_16_SF_KC', day: '2026-12-27' };
  const s = G.series(ix, 'SF', 'KC', { asOf }); eq([s.n, s.aWins, s.bWins, s.post, s.neutral, s.streak.team, s.streak.n], [10, 3, 7, 2, 2, 'KC', 5], 'since 1999: ten meetings, the last five to KC, two of them at neutral sites in the playoffs');
  eq(s.allTime, false, 'the archive starts in 1999: never an all-time record (all meetings were 7 to 10 before this game, which this data cannot show)');
  const f = G.form(ix, 'SF', { asOf, last: 40 }); eq([f.streak.res, f.streak.n], ['W', 7], 'seven straight wins overall: a different sample from the five straight losses to KC');
  const l5 = G.series(ix, 'SF', 'KC', { asOf, last: 5 }); eq([l5.n, l5.aWins, l5.bWins, l5.of], [5, 0, 5, 10], 'a rolling last five is 0 and 5');
  const atKC = G.series(ix, 'SF', 'KC', { asOf, venue: 'atB' }); eq([atKC.n, atKC.bWins, atKC.games.every((g) => g.home === 'KC' && !g.neutral)], [3, 3, true], 'true games at Kansas City: the neutral-site Super Bowls are not among them');
  eq(G.series(ix, 'SF', 'KC', { asOf, venue: 'neutral' }).n, 2); eq(G.series(ix, 'SF', 'KC', { asOf, playoffs: false }).n, 8, 'regular season only is a separate count');
  eq(G.form(ix, 'SF', { asOf, season: 2026 }).n, 14, 'the game itself is in none of it');
});
check('G4 history: after the final the streak is six and the last five is still 0 and 5; the final counts once, a correction replaces it', () => {
  const rows = rowsOf(); const later = { day: '2027-01-03' };
  let s = G.series(G.index(rows), 'SF', 'KC', { asOf: later }); eq([s.n, s.aWins, s.bWins, s.streak.n], [11, 3, 8, 6]); eq(G.series(G.index(rows), 'SF', 'KC', { asOf: later, last: 5 }).bWins, 5);
  // the same final delivered twice is one game
  const dup = rows.concat([Object.assign({}, rows.find((r) => r.id === '2026_16_SF_KC'))]); eq(G.series(G.index(dup), 'SF', 'KC', { asOf: later }).n, 11);
  // a correction (a higher revision) replaces the result and the streak is worked out again
  const fix = rows.concat([Object.assign({}, rows.find((r) => r.id === '2026_16_SF_KC'), { as: 23, hs: 20, rev: 2 })]); s = G.series(G.index(fix), 'SF', 'KC', { asOf: later });
  eq([s.n, s.aWins, s.bWins, s.streak.team, s.streak.n], [11, 4, 7, 'SF', 1], 'one game, with its corrected score'); eq(G.form(G.index(fix), 'SF', { asOf: later, last: 40 }).streak, { n: 8, res: 'W', open: false });
  // an older revision arriving late does not undo the correction
  eq(G.series(G.index(fix.concat([Object.assign({}, rows.find((r) => r.id === '2026_16_SF_KC'), { rev: 1 })])), 'SF', 'KC', { asOf: later }).aWins, 4);
});
check('G4 history: another pair, so nothing is hard-coded. Seattle and New England, with a tie, a neutral game and a franchise that moved', () => {
  const ix = G.index(rowsOf()); const s = G.series(ix, 'SEA', 'NE', { asOf: { day: '2026-12-27' } });
  eq([s.n, s.aWins, s.bWins, s.post, s.neutral, s.streak.team, s.streak.n], [9, 6, 3, 2, 2, 'SEA', 5]); eq(G.series(ix, 'NE', 'SEA', { asOf: { day: '2026-12-27' } }).aWins, 3, 'the same games from the other side');
  eq(G.series(ix, 'SEA', 'NE', { asOf: { day: '2026-12-27' }, venue: 'atA' }).games.map((g) => g.id), ['2008_14_NE_SEA', '2012_06_NE_SEA', '2020_02_NE_SEA', '2026_01_NE_SEA']);
  // made-up rows for the rules the excerpt cannot show
  const mk = (id, day, away, home, as, hs, more) => Object.assign({ id, season: Number(day.slice(0, 4)), type: 'REG', day, away, home, as, hs }, more || {});
  const jx = G.index([mk('a', '2001-09-09', 'OAK', 'SD', 20, 20), mk('b', '2002-09-09', 'SD', 'OAK', 10, 13), mk('c', '2024-09-09', 'LV', 'LAC', 10, 22), mk('pre', '2024-08-09', 'LV', 'LAC', 30, 0, { type: 'PRE' }), mk('np', '2024-12-09', 'LAC', 'LV', null, null), mk('cx', '2024-11-09', 'LAC', 'LV', 7, 3, { cancelled: true }), mk('nf', '2024-12-20', 'LAC', 'LV', 14, 3, { final: false }), { id: 'bad', day: 'tomorrow', away: 'LV', home: 'LAC', as: 1, hs: 2 }, mk('self', '2024-01-01', 'LV', 'LV', 1, 2)]);
  const r = G.series(jx, 'LV', 'LAC'); eq([r.n, r.aWins, r.bWins, r.ties], [3, 1, 1, 1], 'Oakland and San Diego are Las Vegas and the Chargers; preseason, unplayed, cancelled, not-final and unreadable rows are out');
  eq(G.form(jx, 'LV', {}).streak, { n: 1, res: 'L', open: false }); eq(G.series(jx, 'LV', 'LAC', { asOf: { day: '2024-09-09' } }).n, 2, 'a game is not part of its own day\'s history');
  eq(G.series(jx, 'LV', 'LAC', { asOf: { day: '2024-09-09', t: 2000 } }).n, 2); // (The earlier game here used to be 1,000 seconds before the later one. A game that kicked off 17 minutes earlier was
  // not over, so its result was not history yet: see the same-day check below. Five hours apart, it is.)
  eq(G.series(G.index([mk('m', '2024-09-09', 'LV', 'LAC', 1, 2, { t: 100000 })]), 'LV', 'LAC', { asOf: { day: '2024-09-09', t: 100000 + 5 * 3600 } }).n, 1, 'two games on one day are told apart by their times when both have one');
  eq(G.series(jx, 'DAL', 'PHI').n, 0); eq(G.series(jx, 'DAL', 'PHI').streak, null);
});

// ---------------------------------------------------------------- G6: prices and wallets
check('G6 price: what could be got for a number of contracts, and never a price that is not there', () => {
  const q = { bid: 0.61, ask: 0.63, bidSize: 150, askSize: 200, at: 1000, now: 1010 };
  eq(G.fillable(Object.assign({ side: 'sell', qty: 100 }, q)), { ok: true, price: 0.61, size: 150, qty: 100, want: 100, partial: false, depth: 'top' });
  const part = G.fillable(Object.assign({ side: 'sell', qty: 400 }, q)); eq([part.qty, part.partial, part.want], [150, true, 400], '150 at the bid; the other 250 are not known');
  eq(G.fillable(Object.assign({ side: 'buy', qty: 100 }, q)).price, 0.63);
  eq(G.fillable(Object.assign({ side: 'sell', qty: 100 }, q, { bidSize: null })).depth, 'unknown'); eq(G.fillable(Object.assign({ side: 'sell', qty: 100 }, q, { bidSize: null })).qty, null, 'a price, but not for how many');
  eq(G.fillable(Object.assign({ side: 'sell', qty: 100 }, q, { bid: null })).why, 'no-bid', 'no bid means no sale'); eq(G.fillable(Object.assign({ side: 'buy', qty: 100 }, q, { ask: null })).why, 'no-ask');
  eq(G.fillable(Object.assign({ side: 'sell' }, q, { now: 1100 })).why, 'stale'); eq(G.fillable(Object.assign({ side: 'sell' }, q, { bid: 0.64 })).why, 'crossed'); eq(G.fillable(Object.assign({ side: 'sell' }, q, { bidSize: 0 })).why, 'zero-size');
  eq(G.fillable(Object.assign({ side: 'sell' }, q, { closed: true })).why, 'closed'); eq(G.fillable(Object.assign({ side: 'sell' }, q, { wrongSide: true })).why, 'wrong-side'); eq(G.fillable(Object.assign({ side: 'sell' }, q, { at: null })).why, 'undated');
  const fee = (p, n) => Math.ceil(0.07 * n * p * (1 - p) * 100 - 1e-9) / 100;
  const rt = G.roundTrip(Object.assign({ qty: 100, fee }, q)); eq([rt.ok, rt.qty, rt.partial], [true, 100, false]); assert.ok(Math.abs(rt.loss - (100 * 0.02 + fee(0.63, 100) + fee(0.61, 100))) < 1e-9, 'the gap and the fee both ways');
  eq(G.roundTrip(Object.assign({ qty: 100, fee }, q, { askSize: null })).why, 'depth'); eq(G.roundTrip(Object.assign({ qty: 100 }, q)).why, 'fee'); eq(G.roundTrip(Object.assign({ qty: 100, fee }, q, { bid: null })).why, 'no-bid');
  eq(G.roundTrip(Object.assign({ qty: 400, fee }, q)).partial, true);
});
check('G6 wallets: a trade, a change of position and what is left are three things; missing legs are never a clean direction', () => {
  eq(G.positionChange({ before: 1000, after: 21000, opp: null }).kind, 'increase'); eq(G.positionChange({ before: 21000, after: 9000, opp: null }).kind, 'reduction');
  eq(G.positionChange({ before: 21000, after: 0, opp: null }).kind, 'exit'); eq(G.positionChange({ before: 500, after: 500.001, opp: null }).kind, 'none');
  const off = G.positionChange({ before: 0, after: 20000, opp: { after: 18000 } }); eq([off.kind, off.net, off.oppShares], ['offset', 2000, 18000], 'both outcomes held: shown as two legs');
  eq(G.positionChange({ before: 0, after: 20000 }), { before: 0, after: 20000, change: 20000, kind: 'incomplete', why: 'other-leg' }, 'the other outcome was never looked at');
  eq(G.positionChange({ before: 0, after: 20000, opp: { after: null } }).kind, 'incomplete'); eq(G.positionChange({ before: null, after: 20000, opp: null }).kind, 'incomplete');
  eq(G.positionChange({ before: 0, after: 20000, opp: null, complete: false }).kind, 'incomplete'); eq(G.positionChange({ before: 0, after: 20000, opp: null, mapped: false }), { kind: 'unknown', why: 'mapping' });
  eq(G.positionChange({ before: 0, after: 20000, opp: null, priced: false }).priced, false, 'an increase with no price is said to be unpriced');
});
check('G6 wallets: averages are by shares and only within one outcome; shares of a whole need a positive whole', () => {
  const v = G.vwap([{ token: 'Y', shares: 100, price: 0.2 }, { token: 'Y', shares: 100, price: 0.8 }]); eq([v.ok, v.price, v.shares], [true, 0.5, 200], '100 at 20 cents and 100 at 80 cents average 50 cents, not 68');
  eq(G.vwap([{ token: 'Y', shares: 300, price: 0.2 }, { token: 'Y', shares: 100, price: 0.8 }]).price, 0.35);
  eq(G.vwap([{ token: 'Y', shares: 100, price: 0.2 }, { token: 'N', shares: 100, price: 0.8 }]).why, 'mixed', 'two outcomes are two positions: not blended');
  eq(G.vwap([{ token: 'Y', shares: 100, price: 0.2 }, { token: 'Y', shares: 0, price: 0.8 }]).why, 'unreadable'); eq(G.vwap([]).why, 'none'); eq(G.vwap([{ shares: 1, price: 0.5 }]).why, 'token');
  eq(G.shareOf(1, 4), 0.25); eq(G.shareOf(1, 0), null); eq(G.shareOf(1, -5), null); eq(G.shareOf(-1, 5), null); eq(G.shareOf(null, 5), null);
  const c = G.concentration([9070146, 1200000, 500000, 217160]); eq([c.n, Math.round(c.share * 1000) / 10], [4, 82.6], 'the NFL figure from the saved wallet list: 9,070,146 of 10,987,306');
  eq(G.concentration([5, -100, 0]).share, 1, 'a loss is not a share of the profit'); eq(G.concentration([-5, 0]).ok, false); eq(G.concentration([]).ok, false);
});

// ---------------------------------------------------------------- G7: the other sports
check('G7 tennis, basketball and UFC: only what the feed establishes, and terminal or conflicting states call nothing', () => {
  eq(G.tennisTop({ sets: [[6, 4], [3, 2]], server: 'a', points: ['30', '40'] }).flags, ['break-point']); eq(G.tennisTop({ sets: [[6, 4], [3, 2]], server: 'b', points: ['30', '40'] }).flags, [], 'the server is one point from holding: not a break point');
  eq(G.tennisTop({ sets: [[6, 4], [3, 2]], server: 'a', points: ['40', 'AD'] }).flags, ['break-point']); eq(G.tennisTop({ sets: [[6, 4], [3, 2]], server: 'a', points: ['40', '40'] }).flags, []);
  eq(G.tennisTop({ sets: [[6, 4], [6, 6]], server: 'a', points: ['5', '6'] }).flags, ['tiebreak'], 'a tie-break has no 40: nothing is read from its points'); eq(G.tennisTop({ sets: [[6, 4], [0, 0]], server: 'a', points: ['0', '0'] }).flags, ['set-start']);
  assert.ok(G.tennisTop({ sets: [[6, 4], [3, 2]], points: ['30', '40'] }).missing.length === 1 && G.tennisTop({ sets: [[6, 4], [3, 2]], points: ['30', '40'] }).flags.length === 0, 'no server known: no break point');
  eq(G.tennisTop({ sets: null, server: 'a', points: ['30', '40'] }).flags, []); eq(G.tennisTop({ sets: [[6, 4], [3, 2]], server: 'a', points: ['30', 'x'] }).flags, []);
  eq(G.tennisTop({ retired: true, sets: [[6, 4], [3, 2]], server: 'a', points: ['30', '40'] }).flags, ['retired']); eq(G.tennisTop({ walkover: true }).flags, ['walkover']); eq(G.tennisTop({ ended: true, sets: [[6, 4]], server: 'a', points: ['30', '40'] }).flags, ['ended']);
  const mp = { server: 'a', sets: [[6, 3], [5, 4]], points: ['40', '15'], bestOf: 3 };
  eq(G.tennisTop(mp).matchSide, 'a');
  eq(G.tennisTop({ ...mp, server: 'b' }).flags, ['break-point', 'match-point']);
  for (const change of [{ bestOf: 5 }, { bestOf: null }, { sets: [[4, 3], [5, 4]] }, { points: ['40', '40'] }, { conflict: true }, { ended: true }])
    eq(G.tennisTop({ ...mp, ...change }).matchSide, undefined);
  eq(G.tennisTop({ conflict: true, sets: [[6, 4], [3, 2]], server: 'a', points: ['30', '40'] }).flags, ['conflict']);
  eq(G.nbaTop({ state: 'live', text: 'Q3 4:12' }).lines, ['Q3 4:12']); assert.ok(G.nbaTop({ state: 'live', text: 'Q3 4:12' }).missing.some((m) => /bonus/.test(m)), 'possession and the bonus are said to be missing, not guessed');
  eq(G.nbaTop({ state: 'live', run: { n: 4, confirmed: true, text: 'run' } }).lines, ['run']); eq(G.nbaTop({ state: 'live', run: { n: 4, confirmed: false, text: 'run' } }).lines, [], 'an unconfirmed run is not called');
  eq(G.ufcTop({ state: 'live', round: 2, rounds: 3 }).lines, ['Round 2 of 3']); assert.ok(G.ufcTop({ state: 'live', round: 2, rounds: 3 }).missing.some((m) => /judges/.test(m)));
  eq(G.ufcTop({ state: 'live', round: 2 }).missing[0], 'Scheduled length not known.'); eq(G.ufcTop({ result: 'Draw (majority)' }).flags, ['draw']); eq(G.ufcTop({ result: 'No Contest' }).flags, ['no-contest']); eq(G.ufcTop({ result: 'Overturned' }).flags, ['no-contest']);
});

// ---------------------------------------------------------------- G8: identity and time
check('G8 identity: a side is its team, not its place in a list; a replaced market is not adopted', () => {
  const g = { league: 'nfl', espnId: '401', a: { id: '25', ticker: 'E-SF' }, b: { id: '12', ticker: 'E-KC' } }; const flip = { league: 'nfl', espnId: '401', a: g.b, b: g.a };
  eq(G.gameKey(g), 'nfl:401'); eq(G.gameKey({ league: 'nfl', event: 'KXNFLGAME-X' }), 'nfl:k:KXNFLGAME-X'); eq(G.gameKey({ event: 'x' }), null);
  eq(G.resolveSide({ game: 'nfl:401', team: '25' }, g).side, 'a'); eq(G.resolveSide({ game: 'nfl:401', team: '25' }, flip).side, 'b', 'the teams were listed the other way round: still San Francisco');
  eq(G.resolveSide({ ticker: 'E-SF' }, flip).side, 'b'); eq(G.resolveSide({ ticker: 'E2-SF' }, g), { side: null, why: 'replaced' }, 'another market for the same team needs a new choice');
  eq(G.resolveSide({ game: 'nfl:999', team: '25' }, g).why, 'other-game', 'two games on one day are two games'); eq(G.resolveSide({ team: '99' }, g).why, 'unknown'); eq(G.resolveSide({ team: '25' }, { a: { id: '25' }, b: { id: '25' } }).why, 'ambiguous');
  const mk = (o) => G.marketKey(Object.assign({ venue: 'kalshi', ticker: 'T', side: 'yes' }, o));
  assert.notStrictEqual(mk({}), mk({ strike: 3.5 })); assert.notStrictEqual(mk({}), mk({ period: '1H' })); assert.notStrictEqual(mk({}), mk({ rule: 'regulation' })); assert.notStrictEqual(mk({}), mk({ venue: 'polymarket' })); assert.notStrictEqual(mk({}), mk({ side: 'no' }));
  eq(mk({}), mk({})); eq(G.marketKey({ ticker: 'T' }), null, 'a price with no venue is not comparable with anything');
});
check('G8 time: a fresh wrapper does not refresh an old observation; repeats and late arrivals are dropped, revisions are taken', () => {
  const st = G.stamp({ eventAt: 1000, receivedAt: 1900, fetchedAt: 5000 }); eq(G.ageOf(st, 5000), 4000, 'age is from when it happened, not from when the server last answered');
  eq(G.ageOf(G.stamp({ fetchedAt: 5000 }), 5000), null, 'fetched just now, observed nobody knows when: no age'); eq(G.ageOf(G.stamp({ publishedAt: 4000, fetchedAt: 5000 }), 5000), 1000);
  eq(G.stamp({ eventAt: -1, complete: 'yes' }), { eventAt: null, publishedAt: null, receivedAt: null, fetchedAt: null, quality: 'unknown', rev: null, complete: null });
  eq(G.accept(null, { eventAt: 5 }), { take: true, why: 'new' }); eq(G.accept({ eventAt: 5 }, { eventAt: 5 }), { take: false, why: 'duplicate' }); eq(G.accept({ eventAt: 5 }, { eventAt: 4 }), { take: false, why: 'late' });
  eq(G.accept({ eventAt: 5, rev: 1 }, { eventAt: 5, rev: 2 }), { take: true, why: 'revision' }); eq(G.accept({ eventAt: 5, rev: 2 }, { eventAt: 9, rev: 1 }), { take: false, why: 'late' }); eq(G.accept({ eventAt: 5 }, {}), { take: false, why: 'undated' });
});

// ---------------------------------------------------------------- G4: kick-off times and the cut-off (review of 567c0dc)
check('G4 kick-off: the archive\'s date and Eastern clock time become one instant, in winter and in summer time, and a time that is missing or impossible is not midnight', () => {
  eq(new Date(G.kickoffET('2026-12-27', '16:25') * 1000).toISOString(), '2026-12-27T21:25:00.000Z', 'the sample game: 4:25 PM Eastern in winter');
  eq(new Date(G.kickoffET('2026-09-13', '13:00') * 1000).toISOString(), '2026-09-13T17:00:00.000Z', 'September: summer time, four hours from UTC');
  eq(new Date(G.kickoffET('2023-10-08', '09:30') * 1000).toISOString(), '2023-10-08T13:30:00.000Z', 'a morning game played abroad is still listed in Eastern time');
  eq(new Date(G.kickoffET('2026-11-01', '13:00') * 1000).toISOString(), '2026-11-01T18:00:00.000Z', 'the day the clocks go back: one o\'clock is already winter time');
  eq(new Date(G.kickoffET('2027-01-03', '20:20') * 1000).toISOString(), '2027-01-04T01:20:00.000Z', 'a night game is the next day in UTC and the same day on the east coast');
  eq([G.kickoffET('2026-12-27', ''), G.kickoffET('2026-12-27', null), G.kickoffET('2026-12-27', '25:00'), G.kickoffET('2026-02-31', '13:00'), G.kickoffET('27/12/2026', '13:00'), G.kickoffET('2026-03-08', '02:30'), G.kickoffET(null, '13:00')], [null, null, null, null, null, null, null], 'no time, an hour that does not exist, a day that does not exist, a date in another format, a time the clocks skipped');
  eq([G.dayET(Date.parse('2027-01-04T01:20:00Z') / 1000), G.dayET(Date.parse('2026-12-27T21:25:00Z') / 1000), G.dayET(null)], ['2027-01-03', '2026-12-27', null], 'the calendar day is the east coast\'s, as the archive dates its games');
});
check('G4 cut-off: a game counts as history only when it was over before kick-off. Same day with both times, same day with one time missing, a game still going, later games, and the game itself', () => {
  const mk = (id, day, time, away, home, as, hs, more) => Object.assign({ id, season: Number(day.slice(0, 4)), type: 'REG', day, t: time ? G.kickoffET(day, time) : null, away, home, as, hs }, more || {});
  const day = '2026-12-27'; const me = { id: 'late', day, t: G.kickoffET(day, '16:25') };
  const ix = G.index([mk('early', day, '09:30', 'AAA', 'BBB', 20, 10), mk('one', day, '13:00', 'AAA', 'BBB', 3, 0), mk('same', day, '16:25', 'AAA', 'BBB', 0, 3), mk('night', day, '20:20', 'AAA', 'BBB', 7, 0), mk('notime', day, '', 'AAA', 'BBB', 14, 0),
    mk('yest', '2026-12-26', '', 'AAA', 'BBB', 1, 0), mk('tomorrow', '2026-12-28', '13:00', 'AAA', 'BBB', 9, 0), mk('late', day, '16:25', 'AAA', 'BBB', 30, 0), mk('old', '2025-12-28', '13:00', 'AAA', 'BBB', 0, 6)]);
  const c = G.cutAt(ix, me); eq(c.games.map((g) => g.id), ['old', 'yest', 'early'], 'last season, yesterday (no time needed: an earlier day is earlier), and the morning game that was over by 4:25');
  eq(c.left.map((x) => x.g.id + ':' + x.why).sort(), ['notime:no-time', 'one:running'], 'the one o\'clock game may not have been over at 4:25, and the game with no time cannot be placed: both left out and both counted');
  const s = G.series(ix, 'AAA', 'BBB', { asOf: me }); eq([s.n, s.aWins, s.bWins, s.left.slice().sort((x, y) => (x.id < y.id ? -1 : 1))], [3, 2, 1, [{ id: 'notime', day, why: 'no-time' }, { id: 'one', day, why: 'running' }]]);
  eq(G.form(ix, 'AAA', { asOf: me }).left.length, 2); eq(G.form(ix, 'CCC', { asOf: me }).left, [], 'another team is not told about games that are not its own');
  // exactly four hours earlier is over; a minute less is not
  const edge = (mins) => G.cutAt(G.index([mk('x', day, '12:00', 'AAA', 'BBB', 1, 0)]), { id: 'me', day, t: G.kickoffET(day, '12:00') + mins * 60 });
  eq([edge(240).games.length, edge(240).left.length, edge(239).games.length, edge(239).left[0].why, edge(0).games.length, edge(0).left.length, edge(-30).left.length], [1, 0, 0, 'running', 0, 0, 0]);
  // this game's own kick-off not known: its whole day is unplaceable, and nothing from that day is counted
  const noT = G.cutAt(ix, { id: 'late', day }); eq(noT.games.map((g) => g.id), ['old', 'yest']); eq(noT.left.length, 5, 'every other game that day, with or without a time of its own');
  // nothing to place it against at all: nothing is counted
  eq(G.cutAt(ix, { id: 'late' }).games.length, 0); eq(G.cutAt(ix, null).games.length, 9, 'no cut-off asked for: every game');
  // a kick-off time alone is enough: its day is worked out on the east coast
  eq(G.cutAt(ix, { id: 'late', t: me.t }).games.map((g) => g.id), ['old', 'yest', 'early']);
  // a night game after midnight UTC is still that day's game
  const nightIx = G.index([mk('n1', '2027-01-03', '20:20', 'AAA', 'BBB', 1, 0)]); eq(G.cutAt(nightIx, { id: 'z', day: '2027-01-04', t: G.kickoffET('2027-01-04', '13:00') }).games.length, 1);
});

for (const r of results) console.log(r);
const bad = results.filter((r) => r.startsWith('FAIL')).length;
console.log('\n' + (results.length - bad) + ' of ' + results.length + ' checks passed (game-desk rules).');
