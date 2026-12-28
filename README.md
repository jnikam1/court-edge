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

## What the consolidated audit changed (December 28, 2026)

**One rule for a price you can act on.** `assets/core.js` now answers three questions the same way for the page, the server and the logger: can this ask be taken (`buyable`: inside 0 to 100¢, something offered at it when the venue says how much, not under the bid, current), can this bid be sold into (`sellable`), and can the app fill this price in for you (`entry`: all of that, and on the whole-cent grid). An ask with nothing behind it, a crossed book, a closed or crossed Polymarket market, a quote older than 90 seconds and a price in fractions of a cent are never filled in. You can still type what you actually paid. Exact 10¢ spreads all count as a pre-game quote, and fees take the series' own multiplier (`takerFee(p, n, mult)`).

**The market, not the row.** A trade sheet holds the market's ticker. The page keeps refreshing behind an open sheet and the two teams can swap rows, so the side is worked out again from the ticker at every use. Every list and every matchup page feeds one quote store through one door (`takeList`, `takeOne`), each with the time the server built it, and an answer older than the one already held is refused. An alert can only be reached by a price from after it was made or last changed.

**Storage that says no.** Writing the journal or the alerts can fail (full storage, private browsing). The page now says so, undoes the change and sends nothing to the logger for it. With more than 60 alerts, fired history is dropped first and an armed alert never is.

**Alerts that end the same way in any order.** The logger compares revisions inside the statement that writes, in one transaction with the switch-off record and the cancelling of queued alerts. The same revision sent twice is one change. Rules are checked market by market (the 120 least recently asked about, then every open alert on them), and everything written about an alert is conditional on it still being the alert that was read. Jobs are claimed with a 90-second lease before they are pushed, eight pushes at a time, and the wake-ups for shared notes are a recorded debt that the next run pays if queueing failed.

**Research alerts are opt-in.** The paper-trade setups (`nfl_dog_lead`, `nba_recovery`, `tennis_reprice`) have a short record or none. Their alerts are titled "Paper test", say "Research, not a recommendation", and go only to a phone that has switched on **Research alerts** in the Alerts tab. Your own price alerts, wallet moves and injury news do not depend on that switch. `RESEARCH_ALERTS = "all"` in `worker/wrangler.toml` sends them to every phone, as before.

**The record.** `won` counts trades that made money after fees. Targets reached are counted separately, with how many of them were reached at a loss (`out.targetLost`). A trade opened from a pre-game price that was later corrected is flagged, left out of every total and shown as excluded. Each paper trade stores its terms (`ctx.terms`: model version, fee schedule date, contracts offered at entry, quote age, fill assumption). UFC favourites are bought only when a bout before them on the card has really ended, and a card is scored only when all its favourites have settled.

**Wallets.** Direction is net shares. `added` is what the net shares cost, `cut` is what the net shares sold brought in, `cash` is dollars out minus dollars in and is never used as direction. "Sold out" needs a positions answer showing nothing left. A window that was not read to its start produces no alert. Both sides of a market are read from that market's own positions answer. A "Will X win the title?" future is netted with a match only when the wallet's book has that title for both teams and the two prices add to one.

**Limits, in one place.** `GET /status` on the logger lists them (`limits`), with when each source last answered (`sources`), the last day of alert delivery (`own24h`: shown, seconds to shown, undelivered, never confirmed) and the queue. D1 takes 100 bound values a statement, and every list sent to it is cut to 90 or fewer. Working tables are trimmed daily (`RETENTION` in `worker/src/index.js`). History tables are kept.

| Limit | Value |
| --- | --- |
| Phones signed up | 500 |
| Open price alerts per phone | 30 |
| Markets priced for alerts per run | 120 (more take turns, least recently asked first) |
| Open paper trades managed per run | 300 (more take turns) |
| Pushes in flight | 8 |
| A request from the app's server | 20 seconds in all, retries included |
| Server cache | 600 keys |

**Where things live.** On your device only: positions, alerts as you set them, watchlist, budget. On the logger: your push address (it is the key to your alerts there), your armed alerts and the record of ones you switched off (14 days), queued alerts (2 days), and the research history. Turning alerts off removes your address and alerts from the logger.

## Releases and rollback

- Pull requests and pushes to main run `.github/workflows/checks.yml`: the offline checks on Node 24, with read-only access and no secrets.
- The logger deploy tests first, then looks the D1 database up **by name** (`court-edge`, or the repository variable `D1_DATABASE`) and stops if it is not there. It no longer falls back to the only database in the account.
- Schema changes are a numbered, append-only list (`MIGRATIONS`). The count applied is kept in `kv` (`schema`), so a start applies only what is new. Every change is an added column or table, so the previous logger build runs on the new schema unchanged: to roll back, redeploy the previous commit. Nothing needs to be undone in the database.
- The page and the logger can be released in either order. A new page works with an old logger (unknown fields are ignored, research alerts simply stay as they were) and an old page works with a new logger (requests without a revision are treated as the newest change).
- Optional, off by default: `ORIGINS` in `worker/wrangler.toml` limits changes to pages on the listed addresses. List every address you open the app from before turning it on.

## Checks

`npm test` runs `scripts/checks.js`, `scripts/review-checks.js` and `scripts/audit-checks.js`, all offline: the network, the clock, the database, the page and the phone are faked in `scripts/harness.js`. `node scripts/tennis-benchmark.js [other-checkout]` times the tennis calculation and compares every number with another checkout.

## Evidence

Nothing in this repository shows that a model here beats the market. It holds fitted numbers and paper-trade summaries on small samples with no held-out test. `node scripts/evaluate.js <records.json>` is the measuring stick for when dated observations exist: it scores the model against the market's own price on later events only, with every record of an event on one side of the split, and reports probability quality, calibration and the return from buying at the ask as three separate things, with an interval resampled by event. With no file it prints "Empirical results unavailable". `--example` runs it on made-up records to show the output.

## Not built yet (planned, none needs a paid service)

- One snapshot of each list per minute, written once and read by the page, the logger and the alert check, in place of each asking separately.
- Wallet activity read incrementally from a saved cursor per wallet, in place of re-reading three hours for all 43 wallets on every scan. This is the largest remaining cost on the hosting allowance.
- Kalshi's authenticated market stream as an optional source of quotes with exchange timestamps. It needs an API key and a process that stays connected, which the free logger is not, so it stays optional.
- Research data: record every decision the engine was asked to make, taken or not, with its inputs and the quote it saw, so `scripts/evaluate.js` has something to score. Today only opened paper trades are stored. Replay with delay, partial depth and slippage comes after that. NFL possession, down and distance, NBA late fouling and tennis serve data are separate experiments for later.
- Retention for the history tables (price rows, wallet log, injury changes, paper trades). They are kept in full today.

