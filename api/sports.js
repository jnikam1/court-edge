const S = require('../lib/sports');
const U = require('../lib/ufc');
const D = require('../lib/desk');
const { send, param } = require('../lib/http');
// ?league=nba|nfl|ufc lists games or fights. Add &event=<Kalshi event> for one game. ?view=watch is the compact feed the logger reads.
// &game=<scoreboard id> is the game desk for one game (market or no market); with &view=history, its teams' record
// before that game. History changes once a day, so it is kept at the edge for an hour and never asked for by the board.
module.exports = (req, res) => {
  const event = param(req, 'event'); const league = param(req, 'league'); const game = param(req, 'game');
  if (game && param(req, 'view') === 'history') return send(res, 3600, () => D.history(league, game, param(req, 'start'))); // start: the kick-off the page was given by the scoreboard, a second opinion on the cut-off
  if (game) return send(res, 5, () => D.game(league, game, param(req, 'side')));
  if (param(req, 'view') === 'watch') return send(res, 20, () => S.watch());
  if (param(req, 'view') === 'money') return send(res, 15, () => S.money());
  if (league === 'ufc') return event ? send(res, 5, () => U.detail(event)) : send(res, 6, () => U.board());
  if (event) return send(res, 5, () => S.detail(league, event));
  return send(res, 6, () => S.board(league));
};
