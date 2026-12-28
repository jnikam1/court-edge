# Court Edge

Phone page for Kalshi tennis. Lists every open ATP, WTA and ATP Challenger match. Tap one for
the live score, a fair value from the score, the price path, taker money flow on Kalshi,
Polymarket wallets split by lifetime profit, recent form and ratings.

## Whales tab

Tracks 43 top Polymarket wallets graded per category on their full betting history, shows what
they hold right now, and lists profitable Kalshi profiles that show their positions. The
grades live in `lib/whales.json` and `lib/kalshi_profiles.json` and are rebuilt offline.

## Deploy

Connected to Vercel through GitHub. Every push to `main` redeploys. No build step and no
dependencies.

## Optional: Claude write-up

In the Vercel project, Settings > Environment Variables, add `ANTHROPIC_API_KEY`. The
"Write analysis" button then calls Claude once per tap. `ANTHROPIC_MODEL` overrides the model.
Never put the key in the code or the page.

## Where the data comes from

- Prices, trades, set markets, recent results: Kalshi public API, no key.
- Live game score and wallet positions: Polymarket public APIs, no key.
- Ratings and serve numbers: `lib/players.json`, built from tour results to June 2026.
- Set-break fair values: `lib/rules.json`, fitted on settled Kalshi matches.

## Layout of the front end
- `index.html` is markup only. Styles are in `assets/app.css`, behaviour in `assets/app.js`. No build step.
- Four main screens: Discover (All, Tennis, NBA, NFL), Watchlist, Positions, Alerts. The whale tracker is linked from the sidebar on desktop and from Discover on a phone.
- Watchlist, positions and price alerts are stored on the device (`localStorage`). Positions are entered by hand; nothing is read from or sent to a Kalshi or Polymarket account.
- Price alerts are pushed by the logger (`worker/`) only when phone alerts are on. Otherwise they are checked while the app is open, and the app says so.

## Run and check locally
- `node scripts/dev.js` serves the page and the `api/` handlers on http://localhost:4173.
- `npm test` runs the checks in `scripts/checks.js`.

## The decision engine
`worker/src/brain.js` holds the trading setups as pure functions. Once a minute the logger runs them on every live game and match, opens a paper trade when one fires, manages it (target, deadline, cancel, settlement) and scores it. The record is at `/signals` on the logger and under Trade setups in the Alerts tab.
- `nfl_dog_lead`: a game priced close before kick-off where the underdog's price crosses 62¢. Sell at 80¢. Backed by 137 past games.
- `nba_recovery`, `score_follow`, `tennis_reprice`: new, no record yet. They exist so the record can say whether they work.
- Whale alerts carry a `maker` read (`lib/alerts.js` `makerRead`): `maker` when the wallet merged pairs or bought both sides of two or more markets in the window, `thin` when its lifetime profit is under 1% of $20M+ traded, `losing` when that figure is negative. Flagged wallets show on the Alerts tab with the reason and are never sent to the phone. Cards also list the wallet's other open markets on the same game (`net.also`), the sportsbook line without its margin and Kalshi's ask for NBA and NFL game winners (`ref`, pre-game line only), and the wallet's tracked markouts from `/brief` (`whales`: 5 and 15 minute moves, an hour net of fees, and a size-weighted count `effN`). `/brief` `whaleSplit` scores the label itself: one-hour results for flagged and unflagged wallets side by side.
- `injury_news`, `whale_add`: not trades to copy. They measure how the price moves after late injury news and after a big whale add, and grade each whale by sport.

## UFC
`lib/ufc.js` lists Kalshi's fight markets (`KXUFCFIGHT`) and, on a fight's page, its method, rounds and distance markets. Served through `/api/sports?league=ufc`.
There is no live round feed yet, and Kalshi's time on a bout is its expected result time, not the walkout, so the app does not claim a fight is under way.
The engine's `ufc_fav` setup buys every favourite on paper when the bout before it ends and holds to the result. It is record keeping, not a tip: it builds our own table of how often favourites win at each price, and what rolling the two biggest favourites of a card returns.

## Rules shared by the page, the server and the logger

`assets/core.js` is loaded three ways: a script tag in the page, `require()` in `lib/`, and an import in the logger (so a change to it redeploys the logger too). It holds the things that must never differ between them:

- `winProb` (version in `MODEL_VERSION`): the score model for NBA and NFL. In overtime the better team keeps its edge, scaled to the time left.
- `pregame`: the pre-game price, strictly from before the start (no grace minute): the last two-sided quote, not crossed, no wider than 10¢. The server reads it from Kalshi's own minute-by-minute history (`pregameQuote` in `lib/sports.js`), the game's page shows it, and the compact feed carries the same figure to the logger (`pa`, `pt`, with `pv` marking a build that sends it). The logger stores it once per game (`pregame` table: the figure, its market ticker, the quote's time, the start it was judged against and where that start came from) and then only reads it back. A start time guessed without the score feed is marked (`ss: 'est'`): nothing is stored and no trade that needs the pre-game price is opened until the start is confirmed. If a stored figure turns out to rest on the wrong start it is corrected before the next minute is scored, the open trades it opened are closed with no result, and every trade it opened is flagged and left out of the record. The logger falls back to its own saved rows only for an older build of the app that sends no figure.
- `sideOf`: which side of a matchup a market ticker is right now. The two sides can swap places between refreshes (the order comes from whichever score source answered), so nothing that is kept between refreshes may remember "a" or "b". Positions, alerts, paper trades and stored game rows are all read by ticker.
- `sellable` and `buyable`: when a quote is a price. No bid, a bid with no size, a bid above the ask, an ask known to have nothing offered at it, or a quote older than 90 seconds (`QUOTE_MAX_MS`) is not one.
- `takerFee`, `contractsFor`: the fee, and how many contracts a budget buys with the fee counted (a binary search, a few dozen fee calculations whatever the budget).
- `sellNow`: how many of a position's contracts the bid shown would actually take. Proceeds are only ever quoted for that many.

Every feed carries what those checks need: the compact game list sends each side's bid size (`az`, `bz`) and the time it was built (`t`), and a quote the logger fetches itself is timed when the answer arrived, not when it was asked for. A games list more than 90 seconds old, or older than one already used, is set aside for that run. A market that has stopped trading has no price, only (later) a result. Polymarket's two outcomes are matched to the two teams by name on every read (what is cached is Polymarket's own answer and the time it arrived, never an already-ordered pair); if the match is not certain no Polymarket price is shown, and a market that is closed, inactive, not taking orders or crossed gives no sell price. The two trade tapes of a game are read together to one end time and cached as a pair, so the ten minutes are the same ten minutes on both sides. A point score from the tennis point feed is used for 150 seconds from the time it was true.

## How a paper trade is opened

Each setup in `SETUPS` (`worker/src/brain.js`) either has a `life` in seconds or is held to the result, and a trade's deadline is always `exitBy(setup, now)` from that table. Before a trade is saved or any phone is told, `entryCheck` refuses it unless the setup is known, the deadline matches the setup, and the entry is a real ask not crossed by its own bid. Each run reports what it refused. A whale add is the one setup marked `mark`: it follows Polymarket's price and is scored as a mark-out, not a trade at a quote.

## How a paper trade can end

`target` (sold at the plan's price), `settled` (Kalshi's own result, including a zero payout and a draw's set amount), `deadline` (time ran out, sold at the bid), `invalid` (the plan's own stop), `missed` (no sellable quote within 90 seconds of the exit time, so no result), `void` (never priced). Anything booked as a sale (a target, a stop, a timed exit, a 5 or 15 minute sample) needs a bid whose size is known and above zero; a bid of unknown depth only moves the last mark, the high and the low. A plan's own way out (the score gap it named, or the tennis set it was for ending) is recorded the minute it is seen, with or without a bid (`stop_t`, `stop`); the target can no longer be hit, and the trade leaves at the first bid with size behind it inside five minutes (`STOP_WINDOW`) or is closed as missed. Missed, void and flagged trades are left out of every average, for setups and for wallet grades alike. The 5 and 15 minute samples carry the time they were really seen (`m5_t`, `m15_t`); a sample nobody saw in time is listed in `miss` and never filled in from a later quote. Trades that are waiting on a sample or a deadline have Kalshi's quote for their own market asked for directly each minute, so they do not depend on how often the app's lists are polled. Up to 120 markets are asked about each minute, soonest-due first; a trade that could not be asked about is still told that time has passed, so every sample ends as an observation or a recorded miss. Money-flow trades are identified by market ticker, not by which side of the screen the team was on.

## Phone alerts

A price alert that is reached is marked and queued in one database transaction (`jobs`), then delivered: one push per phone however many alerts are waiting, tried again after 1, 2, 4 and 8 minutes if the push service is briefly unreachable, dropped after half an hour. A phone's own alerts are listed first by `/latest` and shown by `sw.js`, up to six at a time, beside up to three shared notes. `/latest` changes nothing: an alert stops being offered, and its job is finished, only when the phone reports it was displayed (`/ack`); if more are waiting than one wake-up shows, the phone is woken again. The service worker tries the fetch three times inside a wake-up and shows each alert once even when two wake-ups overlap. If the logger has heard nothing ten minutes after a wake-up was accepted it wakes the phone once more, and after half an hour closes the alert as never confirmed (`/status` shows `queue.unconfirmed`). Removing, pausing or editing a rule cancels anything queued for it. A phone still on the old service worker is handed the three alerts it will show and no more. The service worker keeps the ids it has shown where a restart cannot lose them (the Cache API, one day, 100 at most), treats an error answer as a failed fetch, and an alert offered a second time is shown without a second buzz. An alert's text says what the price was when it was reached, and the phone adds how long ago if it shows it late. The alert is queued only if its rule is unchanged and its phone still signed up at that moment, and that is checked again before sending. In the page, every change to an alert goes through `syncRule`, which sends changes for one alert in order and reads the alert as it is when its turn comes; `pullRules` compares the phone's list with the logger's for the push address the phone has now and sends each difference. Each change carries a revision (`rev`, the phone's clock), and the logger refuses one older than what it has; switching an alert off is itself recorded (`rules_off`), so an old tab or a slow request cannot switch it back on. The page reads the alerts from storage again before it acts (other tabs share it) and listens for their changes. Until the logger confirms a change the alert shows as pending; if the logger cannot be reached it shows as not saved and is retried; if the logger no longer knows the phone's push address nothing claims to be pushed and the page says to sign up again. A position's target and stop alerts carry the position's id (`pos`); an alert you set yourself never does and is never changed or removed by a position. With more open alerts than one run can price (120 markets), the least recently asked about go first (answered or not, so markets that keep failing do not hold the queue); `/status` shows the queue and each run reports how long the longest-waiting rule has gone unchecked.

## What the page will not do on an old price

The matchup page and the Positions tab judge a sale the same way (`saleOf`): by the quote's own time, and on Kalshi only for the contracts known to be bid for. An amount that cannot be verified is shown as an estimate. "Mark sold at" and an untouched "Track a position" sheet are both checked again at the tap against the price as it is then: if it has moved, nothing is recorded and the new figure is shown. Numbers that were typed are kept as typed. All of these are records on the device; nothing is sent to Kalshi or Polymarket.

## Checks

`npm test` runs `scripts/checks.js` and `scripts/review-checks.js`, both offline. `node scripts/tennis-benchmark.js [other-checkout]` times the tennis calculation and compares every number with another checkout.

## Not built yet (planned, none needs a paid service)

- One snapshot of each list per minute, written once and read by the page, the logger and the alert check, in place of each asking separately.
- Wallet activity read incrementally from a saved cursor per wallet, in place of re-reading three hours for all 43 wallets on every scan. This is the largest remaining cost on the hosting allowance.
- Kalshi's authenticated market stream as an optional source of quotes with exchange timestamps. It needs an API key and a process that stays connected, which the free logger is not, so it stays optional.
- Research: score win probability, "target before stop or deadline" and executable return after delay and depth as three separate things; test on later weeks grouped by game; compare with the market's own price as the baseline; keep a setup out of phone alerts until it has passed. NFL possession, down and distance, NBA late fouling and tennis serve data come after the data checks above have held for a while.

