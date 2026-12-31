# Court Edge

Phone page for Kalshi tennis. Lists every open ATP, WTA and ATP Challenger match. Tap one for
the live score, a fair value from the score, the price path, taker money flow on Kalshi,
Polymarket wallets split by lifetime profit, recent form and ratings.

## Injury alerts

In **Alerts**, turn on phone notifications first. The separate **Injury alerts** switch starts off on both existing and new phones. Leave it off to keep personal prices and wallet news without injury pushes. Research alerts remain a separate choice. The injury timeline stays available in the app.

When enabled, this phone shares up to 256 NFL and NBA game IDs from open journal entries and saved games, with open entries taking priority. The logger stores only the combined set and when each game was added. It cannot tell from that list which games are positions. Changes sync through the open app and retry on refresh. Turning the switch off clears that server list once confirmed. Signing up under a new push address requires a new opt-in.

Within six hours of a scheduled start, the logger groups key player updates for each game into one notification per check. Only an explicit Out or Inactive designation or a confirmed return to Active or Available can qualify. A same-date change to Out carries a warning. Missing dates, Questionable, Doubtful and disappearing from a report stay in the app. An injury notice does not imply a market move. The underlying status feed can still be delayed.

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
- NBA and NFL scores, situations, drives, plays, box scores, sportsbook lines and injury reports: ESPN's public scoreboard and game summary (unofficial, no key; every read may fail and the page says what is missing).
- NFL schedules and results since 1999, and team efficiency by week: the open nflverse data files, read at run time. Attribution: nflverse (https://github.com/nflverse/nflverse-data). The checks carry a 56-row excerpt of the schedules file.
- Ratings and serve numbers: `lib/players.json`, built from tour results to June 2026.
- Set-break fair values: `lib/rules.json`, fitted on settled Kalshi matches.

## Layout of the front end
- `index.html` is markup only. Styles are in `assets/app.css` and `assets/desk.css`, behaviour in `assets/app.js` and `assets/desk.js`, shared rules in `assets/core.js` and `assets/game.js`. No build step.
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
A confirmed match to an ESPN competition can supply the round and clock. Duplicate copies of one bout count once. Different or conflicting candidates stay unresolved. Scheduled times and price moves cannot confirm a live bout.
The logger can record a paper favourite after the preceding bout ends, subject to a valid listing, quote and fee schedule. Historical results do not establish a profitable strategy.

## Corrections and missing data

The game page can reopen a premature final on a newer live scoreboard for the same teams with no period rollback. A slower game summary cannot veto a later score. A lagging play log leaves completed drive points visible with a warning. An overturned score within a drive counts only in the final change for that drive. A new play alone leaves a hypothetical score intact. A real score or period change clears it.

On a tied or missing report date, a new, worse injury designation can raise a warning without opening a paper entry. A clearance needs a later timestamp. An unchanged legacy designation can establish its original publication date. Until then the logger protects against older clearances. Tied conflicting statuses remain visible on the game page. A buy seen with incomplete holdings or an uncertain related position can qualify on a later complete scan while still in the scanner window. A later complete scan is not guaranteed.

Fee refresh starts after five hours. A transport error during the last hour preserves the original expiry. An explicitly unsupported schedule stops new pricing immediately. The logger counts candidate checks blocked for unknown fees, including rechecks, in `/status` under `skippedFees`. A manual journal fill with both price and quantity entered can still be recorded with an unknown fee and total. These rows are excluded from performance totals.

The current server returns a null fee multiplier for unsupported or missing series terms. This withholds the affected net comparisons, new paper entries and new Kalshi journal costs. Winner, spread and total series are checked separately. In compact feeds an omitted multiplier still means the standard rate. The last verified multiplier is available as a labelled historical reference for up to 24 hours in the same process. After six hours it cannot authorize a priced comparison. Failed lookups wait 15 seconds before another attempt. A skipped paper entry is never invented retroactively. Old clients, cached responses from an older server and existing journal entries can carry older assumptions. Stored fills keep their original fee basis. No historical costs are re-priced.

Cancellation and withdrawal never count as finishes. A confirmed finish can advance past a cancelled middle bout. Postponement, suspension, a delay and an early market close without a result cannot advance the card. Conflicting rounds on the same live bout keep it live without a round number. When duplicate observations of the same bout agree on the round but disagree on its clock, the round stays visible without a clock. Scoreboard-only tennis matches in set two or a deciding set carry the same fee state as those with a first-set market.

The desk compares server stamps on slow devices with up to five minutes of clock offset. A regressing quote may display the previous matching contract for reference only. A missing listing by itself keeps a score scenario intact. The play list can also be one score ahead. Consistent drive details in that list are provisional. Divergent scores on opposite teams remain disputed. Same-source updates can worsen a tied injury designation, while a clearance still needs a newer report. For a legacy undated record a worse designation published in the last three hours can raise a warning without triggering a paper entry.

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

## The game desk (December 29, 2026)

A game is shown as a game first and as a market second. Discover lists games in play in the order that matters, an NBA or NFL card opens the game desk (`#g=<league>:<scoreboard id>`), and the market page it had before (`#m=<Kalshi event>`) is one tap further and works as it did. The desk does not need a Kalshi listing: a game with no market, or one whose market has closed, can still be read.

Nothing on the desk sets an alert, changes a position, opens a paper trade or feeds an estimate. It adds no prediction, no threshold and no automatic action, no tracking, no new push sign-up, and no paid or keyed source.

### What is where

| Part | Files | Source | How fresh | Checks |
| --- | --- | --- | --- | --- |
| G1 Board: order, cards, since you looked | `assets/app.js` (Discover), `assets/desk.js`, `assets/game.js` (`boardOrder`, `seenOpen`, `since`) | The board answer the page already asked for (`lib/sports.js` `board`), plus what this device recorded when a card was on screen (`ce-seen-v1`) | Board every 15 s while the tab is in front; not at all while hidden | `game-checks.js` "G1 ..."; `desk-checks.js` "G1 board ...", "G1 since you looked ...", "G1 links ...", "G1 a wide screen ..." |
| G2 Timeline and looking back | `assets/desk.js` (`tlBox`, `pickBox`, `observe`), `assets/game.js` (`timeline`, `thin`, `around`), `lib/desk.js` (`quotePath`) | Plays: ESPN game summary. Prices: Kalshi one-minute candles for the chosen team's own market, or the quotes this device saw (`ce-obs-v1`) once the market is gone | Summary 8 s in play, 60 s otherwise; candles 50 s | `game-checks.js` "G2 ..."; `desk-checks.js` "G2 timeline ...", "G2 looking back ...", "G2 price history ..." |
| G3 NFL field, drives, questions | `assets/game.js` (`field`, `comeback`, `kneel`, `questions`), `assets/desk.js` (`fieldBox`, `qBox`, `matchBox`), `lib/desk.js` (`readDrives`, `redZone`, `readStats`), `lib/sports.js` (`slimSit`, `nflStrength`) | ESPN scoreboard situation and summary drives; nflverse team stats for the season ranks | As the board and the summary; ranks 6 h | `game-checks.js` "G3 ..."; `desk-checks.js` "G4/G3 sample game ...", "G3 in play ...", "G3 efficiency file ..." |
| G4 People and history | `assets/game.js` (`availability`, `availTake`, `index`, `series`, `form`), `lib/desk.js` (`readPeople`, `archive`, `historyFor`) | ESPN game summary and league injury report; nflverse schedules file (every game since 1999) | Report 45 s; archive 6 h on the server and 1 h at the edge, asked for only when History is opened | `game-checks.js` "G4 ..."; `desk-checks.js` "G4 ..." |
| G5 Lines, cover arithmetic, what-if scores | `assets/game.js` (`parseLine`, `cover`, `needMargin`, `total`, `threshold`, `coherent`, `scenario`, `step`), `assets/desk.js` (`scnBox`), `lib/sports.js` (`parseOdds`) | The scoreboard's sportsbook line (current before kick-off, closing after), or a number you type | The line carries no time in the feed, and the page says so | `game-checks.js` "G5 ..."; `desk-checks.js` "G5 ..." |
| G6 Price someone could get, wallets | `assets/game.js` (`fillable`, `roundTrip`, `vwap`, `positionChange`, `concentration`), `assets/desk.js` (`mktBox`), `lib/desk.js` (`walletScreen`), `lib/alerts.js` (`paidOf`) | Kalshi top of book from the board; the saved wallet list (`lib/whales.json`) | Quote age is counted on the page; older than 45 s is not offered as a price | `game-checks.js` "G6 ..."; `desk-checks.js` "G6 ..."; `followup5-checks.js` "Wallet alerts ..." |
| G7 Tennis, basketball, UFC | `assets/game.js` (`tennisTop`, `nbaTop`, `ufcTop`), `assets/desk.js` (`tennisFlags`, basketball tables), `lib/desk.js` (`readPlays`, `run`) | Existing tennis feeds; ESPN summary for basketball | As before | `game-checks.js` "G7 ..."; `desk-checks.js` "G7 basketball ..."; `followup5-checks.js` "Tennis card ..." |
| G8 Seams, time, load, older paths | `assets/game.js` (`gameKey`, `marketKey`, `resolveSide`, `stamp`, `ageOf`, `accept`), `scripts/desk-measure.js`, `scripts/followup5-checks.js` | | | `game-checks.js` "G8 ..."; `desk-checks.js` "G8 ..."; all of `followup5-checks.js` |

### What it does not know, and says so

Each of these is a tested state on the page, with the reason shown where the gap is.

- **Ball spot, down, possession, timeouts.** Read from the scoreboard's situation. When the feed does not name the side of the field there is no marker, only its words. The bare yard-line number the feed also sends is not used: it does not say whose goal line it counts from. A real play-by-play feed would carry all of these on every snap.
- **Game-day inactives.** The ESPN feeds here list practice and game designations. The desk gives a game-day list precedence when one is present, but this source does not reliably carry it. It would need the official inactives each club publishes 90 minutes before kick-off.
- **Depth charts, snaps, routes, targets by player, coverages, pressure, time to throw.** Not in these feeds. No replacement is named, and "active" is never read as a full workload.
- **Win probability by play.** Not in the feed. Key plays are scores, turnovers, missed kicks, fourth-down tries and gains of 20 yards or more, with the count shown ("16 of 34").
- **Field position, possession and timeouts in the estimate.** `core.winProb` takes the league, a pre-game price, the lead, the period and the clock. Up four with the ball at the other one-yard line and up four defending your own are the same number to it. It is labelled "Score and clock estimate" with that list beside it. Nothing was added to it.
- **A line's timestamp, and what a line covers.** The feed gives a number and a book's name: no time, and nothing about overtime, a tie or a game that is not completed. After kick-off the scoreboard keeps only the closing line, and it is called that. No settlement rule is stated anywhere on the desk; the score a regulation-only bet is graded on is shown when the points by period give it, and called not known when they do not.
- **A contract's rules.** Kalshi's own wording for the winner contract is shown as listed when the market list carries it, and "not read" when it does not. Nothing is worked out from it.
- **Depth beyond the top of the book.** The board carries one bid, one ask and their sizes. A number of contracts larger than what is showing is reported as partly unknown, never filled at the same price.
- **All-time records.** The schedules file starts in 1999. Every history figure is labelled with its coverage and none is called all-time.
- **Basketball possession, fouls, the bonus, who is on the floor.** Not in the scoreboard feed. Possessions are estimated from the box score and called an estimate.
- **UFC round activity.** Strike and control counts are not shown: there is no source for them here, and they would not be a scorecard.
- **Not verified from this environment:** the live shapes of ESPN's `situation`, `drives`, `boxscore` and `injuries` answers. This build was written against their documented shapes and made-up answers in the same shape; ESPN was not reachable from where it was written. Every field is read defensively and a missing one is a stated gap, but the first live game is the real test.

### The sample game

San Francisco at Kansas City, 27 December 2026 is the acceptance case (`scripts/fixtures/sfkc.js`). The final score, San Francisco's totals, the two red-zone trips and the availability facts are the dated facts; the plays, clocks and prices around them are made up to carry those facts through the real code, and are used nowhere but in checks. The history figures in the checks come from a 56-row excerpt of the nflverse schedules file (`scripts/fixtures/nfl-games-excerpt.csv`). Within that file's coverage San Francisco had lost five straight to Kansas City before the game (two of them Super Bowls at neutral sites), three of three at Kansas City, and had won seven straight overall; the game itself is in none of those figures.

### Kept on the device

`ce-seen-v1` (what each game looked like when its card was last on screen: at most 60 games, three days), `ce-obs-v1` (quotes seen while a game was open: at most 8 games, 240 points each, three days), `ce-gd-side` (the team picked on the desk, by team id), `ce-gd-folds`, `ce-sub` (this phone's confirmed push address, so a replaced one is noticed). None of it leaves the device. Deleting any of them loses nothing but that convenience.

### What it costs

`npm run measure` (made-up feeds, the server code in-process, the page on the fake DOM; it measures how the work grows, not production):

| Games in play | Board: upstream requests, cold / warm | Board answer | One game: upstream, cold / warm | Game answer | History: upstream, cold / warm | History answer |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 5 / 0 | 1.0 kB | 4 / 0 | 13.6 kB | 1 / 0 | 6.5 kB |
| 16 | 5 / 0 | 14.7 kB | 4 / 0 | 13.6 kB | 1 / 0 | 6.5 kB |
| 32 | 5 / 0 | 29.4 kB | 4 / 0 | 13.6 kB | 1 / 0 | 6.5 kB |

The page makes one request for the board whatever the number of cards, none per card, one to open a game, and none for history until its section is opened. A hidden tab asks for nothing. The board now reads yesterday's scoreboard as well as today's (one more upstream read per league per cold cache; every five minutes unless Kalshi still lists one of yesterday's games). The schedules file is 2.2 MB, read at most every six hours per server instance and only on the history path. The logger's schedule is unchanged. No measurement was made on Vercel or Cloudflare, and no budget or uptime claim is made.

### Rolling it back

- The desk is three added files (`assets/game.js`, `assets/desk.js`, `assets/desk.css`), one added server file (`lib/desk.js`) and additive fields on existing answers (`key`, `espnId`, `status`, `extra`, a wider `sit` while a game is in play, team `id` and `abbr`). The service worker does not cache these assets. The accompanying logger changes add two nullable columns, described below.
- Release the API and page together, with the matching logger build. The logger and page import the shared outcome rules. An old logger may still grade unconfirmed settlements and notify on incomplete books. Avoid treating a mixed rollout as a verified record.
- The worker adds `subs.igames` and `subs.irev` for per-phone injury settings, plus `notes.game` and `notes.kickoff` for delivery. Older notes have no game key and are ineligible. Rolling the worker back to the old policy restores broad injury delivery. The worker migration list also adds nullable integers `inj.et` (report time in seconds) and `signals.asked` (last failed exchange check). A null confirmation leaves a ticker settlement out of the totals, including before its first check. Existing rows and recorded prices stay intact.
- For rollback, restore the prior page and API and then the corresponding logger bundle. Keep the added columns and the stored migration count. Confirm the existing subscription and rule revisions against mock storage before restoring forward. Keep service-worker delivery IDs, rules, journal and queued sign-offs. The previous page ignores the optional ticker in `ce-gd-side`. Device observations use separate game and ticker keys in the bounded `ce-obs-v1` store. A legacy chart can use a saved observation only if its market identity matches.
- Mixed versions are tested: the page without the desk's files lists and opens games as before, and the new page with an older server answer (none of the new fields) draws its cards and opens market pages. A link straight to a game against a server from before the desk gets that server's list back instead of a game: the desk says the game could not be loaded and shows nothing, rather than waiting.
- One marker changed in the page shell: the screen-reader status region is now `id="srLive"`. It shared the id `live` with the list of games in play, so every banner replaced that list until the next refresh.

### What the independent review of 567c0dc changed (December 29, 2026)

An outside review held the merge on three partial areas (G4, G5, G6) and on verification gaps. This is what changed, by finding. The reviewer's own assertions were not available here, so every scenario below was written from the finding and the code; `scripts/followup6-checks.js` and the added checks in `game-checks.js` and `desk-checks.js` all fail on `567c0dc`.

**G5: both sides of a total, and no settlement rule that nobody sent.**
- The total is a row for the over and a row for the under, each with how it stands and what it needs (`G.totals`). They are not mirror images in play: over is in for good once the total passes the number, under can only be lost before the end. A whole number says what a push is, for both sides. A total can be typed in when the feed has none.
- The desk used to say a line was "Full game, overtime included" and the contract "Winner of the game, overtime included". Neither came from a feed. Both are gone. In their place: which score the arithmetic used, the score at the end of regulation when the points by period give it (`G.regulation`: every period a number, and the periods adding up to the score, or it is "not known"), and for a game that went to overtime the same line and total graded on the regulation score beside the full one. What a tie pays, and what happens to a game that is postponed, cancelled or suspended, are stated as the book's or the exchange's rule and not known here. A postponed or cancelled game is not graded at all.
- An exchange strike is shown in both wordings side by side ("more than 3" and "3 or more"), for a margin or a total, with the one result on which they differ.
- **On the market page, a defect from before this branch:** every Kalshi spread and total contract was labelled "by more than" its strike whatever its type, and a contract at a whole-number strike was priced against the sportsbook's line at the same number and could be flagged as a gap. On a 3-point win the book refunds both sides and the contract pays one. The wording now comes from Kalshi's own `strike_type` (or says the list did not give it), and no comparison is made where the book can push (`sameBet`).

**G4: history frozen at the kick-off.**
- The schedule archive's date and Eastern clock time are kept as one instant (`G.kickoffET`, summer and winter time from the platform's own zone data). A missing or impossible time is "not known", not midnight.
- A game counts as history only when it was over before kick-off: it kicked off at least four hours earlier (`G.cutAt`). A game on the same day that kicked off later than that, or has no time, is left out and counted, and the page says so before any figure. With no time for the game itself, nothing else from its day is counted either way.
- The page sends the scoreboard's kick-off with the request. When archive and scoreboard disagree by more than half an hour (a moved game), the earlier is the cut-off, and the page says there are two start times.
- The first game of a season says the gap is the off-season and that "coming in" is last season's. A playoff game counts the playoff games already played, gives the regular season on its own, and its season comparison is the whole regular season. A comparison read from another season's file is withheld. An earlier game with no result in the archive yet is listed as missing.
- **An expectation that changed on purpose:** an existing check treated a game 1,000 seconds earlier on the same day as history. That game was not over. Its made-up times are now five hours apart, and the new rule has its own check.

**G6: four different things about wallets.**
- The desk shows them as four labelled sections, each with its scope, what it is out of, and its own time: the saved record (profit when the list was built, as a share of the wallets that pass), recent buying and selling (dollars in the scan's window), the net change in shares over that window, and what is held now (`G.walletView`). A scan that has not loaded, is more than ten minutes old, or could not read every wallet says so, and "none" is only claimed when every wallet was read whole. Only alerts the server itself matched to the game are shown for it; one tied to no game is counted and left on the Alerts tab.
- **Netting defects, fixed in `lib/alerts.js`:** the other outcome of a market held in an amount nobody gave, or a title market held for both teams with a price missing, used to be skipped, and the wallet went out as a clean one-sided position. Such a position now has no lean: the alert is withheld and counted as unread, so the wallet is not taken as read whole either. A title leg with no price was being let in on whichever side its name was. A holding with no average price had its cost counted as $0.
- The Alerts cards label the three figures, say "known so far" when the holdings were not all read (the card showed the two payouts with nothing to say so), and a sale with shares left and no cost on record says the shares instead of "Under $1".

**Games that are postponed, cancelled, suspended or delayed.** The scoreboard files a postponed game under "finished" and a suspended one under "in play". Read by that alone, a postponed game was "Game over. The market is settling." and a suspended one had a live estimate and was open to every in-play paper-trade rule. One reading (`coarse` in `lib/sports.js`) now gives the board, the market page, the desk and the logger's list the same answer, with the reason (`halt`). No estimate, no comparison and no paper trade is made on such a game, the card says what it is in place of a clock, and "since you looked" says it was stopped rather than that it finished.

**Two tabs.** A tab that had not looked at a game for a while wrote its old picture of it back over what another tab had looked at since, so the next visit listed changes already seen (`G.seenMerge`). Saving or pinning in a tab that had been open a while wrote that tab's old list back and dropped what another tab had saved; both now act on what is stored at the tap, and a save the device does not keep is undone and said.

**Focus.** Redrawing a section used to drop the keyboard's focus to the top of the page, on every score change and on a person's own tap of a filter. The same control gets it back, and text typed but not yet entered is kept.

**Checked, no change:** a lost acknowledgement (the existing "U5 push recovery" check: the alert is not shown twice and the acknowledgement is repeated), a restarted logger, the first covered second of money flow, level games and drawn bouts in an evaluation.

**New in answers, all additive.** Board rows and the logger's list: `halt` (`h` in the compact list). One game: `halt`, `reg`, `market.rules`, `book.scope`. History: `cutoff`, `incomplete`, per team `regular`, `opener`, `restFrom`, `streak.spans`. Wallet alerts: `refMiss`, `seriesUnsure`, `shares` on a grouped alert; `left` and `stake` can be null. Market-page ladders: `kind`, `noFair`. An older page ignores them. An older logger ignores `h` and behaves as it did. `market.rule` and `book.period` are still sent as plain sentences for a page from before this change.

**Still not verified:** anything against a live ESPN, Kalshi or Polymarket answer (including that Kalshi's list carries `rules_primary` and `strike_type` for these contracts: when it does not, the page says "not read" and "the list did not say"); a real phone; Safari; whether a person takes the screen in at a glance.

### What the second independent run changed (December 29, 2026)

The reviewer ran the same private suites against 567c0dc and against 2aab302 and got the same score on both. Those suites are not in this repository and were not available here, so that score could not be rerun or explained case by case. What was done instead: each area the reviewer named was driven with made-up inputs of our own, through the same entry points (the scanner, the board, the logger, the page), and what came out wrong was fixed. `scripts/followup7-checks.js` pins each one; every check in it fails on 2aab302 and passes now. None of them is the reviewer's assertion, and passing them says nothing about the reviewer's count.

**Found wrong, and fixed.**

- **Tennis, fallback scoreboard only.** With no set market to go by, a match the scoreboard called over, or stopped part-way, stayed "upcoming" in the scanner and on the match page, with a pre-match read worked out from the current price. The card had been fixed in the last round; the server had not. It is now `closing` ("The scoreboard says this match is over"), or the set it stopped in, marked `paused` ("No call: the scoreboard says this match is not in play"). Over and in play at once is its own "No call".
- **A game whose status cannot be taken at its word.** No status at all once the listed start has passed, or in play and completed at once. The row said in play, and the logger opened a paper trade on the side in front at 0:00 of the fourth quarter. It is flagged `halt: 'unsure'` (`h` in the logger's list), shown as "Status not given" on the card and the desk with no live mark, has no estimate and no pre-game line, and nothing is opened on it. The desk no longer shows a live mark beside "Suspended" or "Delayed" either.
- **Injury report, an entry with no status.** A quarterback who was Out and came back in the next report with the status left out, empty, or not a word was "upgraded to listed", and a paper trade was opened on his side. He now keeps the status he had. A word the logger does not know ("Under review") is reported as that word ("now listed as under review (was out)"), not as an upgrade, and opens nothing. Active, Available, Probable and Day-to-day are the statuses that count as better.
- **Wallets, the long list of holdings.** Shares on the other side of a buy, listed there under a status nobody knows (PENDING), were passed over and the buy went out clean. They now make the position unreadable: the alert is withheld and counted. The same for a title the match decides, under such a status or in an amount nobody gave. CLOSED and REDEEMABLE still mean finished. A buy that neither the holding nor the fills name is not announced (it went out with no outcome, and the logger opened a paper trade on a side with no name). A list with a row that is not a row is not "everything this wallet holds".
- **A change the logger did not confirm.** Pause, delete, sign-up, sign-off and choices are confirmed by the logger's own `ok`. A 200 with an empty object, null or a bare word used to count, so Pause read "Paused" while the phone was still pushed.
- **Two tabs, Delete.** A tab still showing a position as open deleted it after another tab had marked it sold, taking the result with it. It is refused and says so, as that card's other buttons already did.
- **A settlement value no contract can pay.** A market "settled" at $1.20 or at a negative value closed a 45¢ paper trade at +73.3¢ a contract. Only $0 to $1 is a payout; anything else is no result yet.

**Checked with made-up inputs, nothing found.** A stale alert sheet against a newer level, a delete or a pause in another tab; a stale tab editing, selling or settling a position closed elsewhere; a damaged journal in two tabs; Pause against a 503 with any body, a dropped connection, or an answer lost after the logger applied it; a level reached before the pause arrived; a report that does not arrive, arrives empty, loses a team's section, or drops a player once; a sale against a holding with no size, no cost, no status or an unreadable page; markets finished with no result, an empty result or "void"; level games and results that disagree in an evaluation.

**Left as it is, on purpose.** After the browser replaces a phone's push address the old one is signed off and the new one waits for a tap: a sign-up is never made without one. A holdings list that was not read whole still produces the alert, marked as partial and never called the whole position. A player listed twice in one report takes the entry with the newer date.

**Still not verified then:** the reviewer's own cases (they were shared afterwards: see the next section); a status change that arrives with a date older than the one already held (fixed there); a player whose name and status both change under the same source id (still open).

### What the first run of the reviewer's suites here changed (December 29, 2026)

The reviewer's four suites (96 cases) were then shared and run here unchanged, from a clean export of each revision, on Node 24: 61 of 96 on 567c0dc and on 2aab302, as the reviewer had found, and 64 on 1f4ee7b. Each of the 32 that still failed was traced to its cause. All 32 were real: no case failed because of its harness, and none was set aside as a matter of taste. They are fixed, and the 96 pass. The suites themselves are not in this repository. `scripts/followup8-checks.js` pins each fix on made-up inputs of our own (17 checks, every one failing on 1f4ee7b), and one older check was raised (see the end of this section).

**The page.**

- **Prices finer than a cent.** A bid between two cents read as the higher one on the quote strip and the alert sheet, beside a valuation that gave it exactly. An alert kept a fraction above a cent read as that cent and did not go off there. Prices are shown to the tenth of a cent when they are not whole, on the page, the desk, the server's reads and the logger's messages ("Reached with 71.3¢ bid").
- **Target and stop both changed in another tab.** Only the target was named. The sheet kept the stop typed here while saying it showed what is stored, and the next Save wrote it over the other tab's. Both are named, both boxes go back to what is stored.
- **Editing an alert whose market left the game's listing.** The sheet opened on whichever team sat in the alert's old seat, and Save with nothing changed moved a Denver alert to Kansas City. It is edited as the alert it is.
- **Positions after the phone's sign-up is gone.** The card went on reading "Alert on" until the next refresh. It is redrawn when the page learns.

**Delivery.**

- **A push still waiting when a late change gets through.** An alert reached while the push service was down, then paused (or its level moved and reached on screen) while the logger could not be reached: when the phone was back the old hit's push still went out. The owed change now switches the logger's copy off, which is what takes a waiting push back.
- **An old level after a save the device refused.** Target raised from 80¢ to 90¢ with no room to store the alert's change, then 81¢ seen on screen: the 90¢ alert was made and 80¢ stayed armed on the logger beside it.
- **A sign-off held up on the way.** It arrived after the phone had signed up again on the same address, and removed the new sign-up. The logger now tells the phone which sign-up it holds (`gen`), the phone names it when it signs off, and a sign-off naming an older one removes nothing. One that names none is treated as before.
- **Every acknowledgement of a burst lost.** The fourth of four wallet notes was never shown, because only an acknowledgement asked for another wake-up. The logger books one wake-up two minutes on whenever it hands shared notes over, and takes it back on any acknowledgement: at most one a phone a quarter of an hour.

**Sports and wallets.**

- **Player reports.** Missing dates, future dates, older reports and conflicting statuses at the same timestamp cannot establish an upgrade. The open game retains prior dated designations within that event and labels them as last confirmed.
- **Tennis, a scoreboard only the match page found.** The page went by Kalshi's set market alone and gave a set-break call on a match its own scoreboard showed as stopped, over, or into the second set.
- **Money flow.** A trade in the first second both tapes are whole from was left out of a window called covered, so one side's money went missing from the split.
- **Wallets.** A sale under a slug that read as no category did not cancel a purchase on the same market. The other outcome of the match's own market, listed with no slug or no event, was not counted against a purchase. A balance below zero, or the sold outcome named at the other place in the market, was "sold out".
- **UFC, two bouts at the same listed minute.** Which was next went by the order Kalshi listed them in. It goes by which is in the cage; with neither, or with a bout missing from the list at that minute, nothing is opened.

**Paper trades and the evaluation.**

- **Closed Polymarket markets.** A price given as nothing was read as $0, a loss; both outcomes at $1, a win. A closed market settles a trade only when its prices are amounts from $0 to $1 that come to a dollar.
- **What is due comes first.** 200 wallet trades with nothing due used up the Polymarket budget ahead of one whose mark was due; 300 fifteen-minute samples just opened came ahead of a five-minute sample whose window was about to close.
- **A settlement Kalshi has not confirmed.** A recorded ticker settlement stays visible as unconfirmed and is excluded from grades, phase totals, UFC rolls and evaluation until its exchange result is verified. This also applies before the first check.
- **The evaluation's reader.** One `/games` object saved with indentation could not be read, and the "tracked" list of a `/signals` answer was left out of the plan summary.

**One expectation of ours was raised.** `scripts/followup4-checks.js` pinned "with every try of the acknowledgement refused, only the first three of four can be shown" as the limit of what a phone can do alone. The reviewer's case asks for all four, and the follow-up wake-up above gives them, so that check now expects four, each shown once. No other existing assertion was changed.

**Left open for the owner, as before:** signing a phone up again by itself after the browser replaces its push address, and whether a holdings list that was not read whole should still produce an alert.

### Research that is not in this build

Kept apart on purpose. None of it is implemented, enabled or implied by anything above.

1. **A possession-aware estimate.** Compare the present score-and-clock baseline with a frozen candidate that also takes down, distance, yard line, timeouts and who receives the kick-off, on the same games, with and without a market price as an input, and report coverage by game phase. It needs a play-by-play history with those fields, which this app does not store.
2. **The price someone could actually get.** Record when a play was available, when it was seen here and when an alert could be read, and compare achievable size and exit after fees at the delays actually observed. The logger samples once a minute and wallets every five; anything faster needs a recorder that does not exist yet.
3. **Trust before predictions.** Any candidate is frozen before it is scored, split by whole games and by season, compared with the market at the same moment, and kept in research until it holds on a held-out period and a prospective paper run. `scripts/evaluate.js` is the measuring stick and now says how many records a report leaves out.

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
| Phones signed up | 500 (the cap is part of the write) |
| Open price alerts per phone | 30 (the cap is part of the write) |
| Markets priced for alerts per run | 120 (more take turns, least recently asked first) |
| Open paper trades managed per run | 300 (more take turns) |
| Markets whose 5 and 15 minute samples are asked for per run | 120. With more due at once, the rest are recorded as missed, not filled in later |
| Phones woken per run | 400, one push each, phones with an alert of their own first |
| Alerts shown per wake-up | 6 of the phone's own, 3 shared |
| Pushes in flight | 8 |
| A request from the app's server | 20 seconds in all, retries included |
| The pages of one list (games, matches, a trade tape, a wallet's activity) | 20 seconds in all |
| Server cache | 600 keys |

**Where things live.** The journal, watchlist and budget live on the device. With injury alerts enabled the combined game IDs also sync as described above. On the logger: your push address (it is the key to your alerts there), your armed alerts and the record of ones you switched off (14 days), queued alerts (2 days), and the research history. Turning alerts off removes your address and alerts from the logger.

## What the 935881e follow-up changed (December 28, 2026)

**The journal has one writer.** Every change to your positions goes through one function (`updateJ` in `assets/app.js`): it reads the list as the device has it at that moment, changes it by position id, writes it back, and only then is anything shown as done or any alert made or removed. A tab never writes its own copy over what another tab saved, so Delete or Reopen on a closed row cannot remove a position saved elsewhere a moment before. If the device does not keep the write, the screen stays as it was and says "Not saved".

**A journal that cannot be read is not an empty one.** Damaged text in storage is shown as an error on Positions. Nothing is written over it and no alert is removed on its account. "Set it aside and start a new list" keeps the damaged text on the device (`ce-journal-damaged`) and turns the alerts that belonged to its positions into alerts of their own, still armed.

**Target and stop are merged, not overwritten.** The sheet saves only the levels changed in it and takes the others from the journal as stored at the tap. The same level changed in two tabs is a conflict: nothing is saved, the sheet shows what is stored, and you decide. Levels are whole cents; 80.4 is refused in both sheets.

**The logger's copy is reconciled by what it is.** An alert reached on the page is left for the logger to push only if the logger has the same alert (same market, direction and level). If the logger still has an older version (a change to it never arrived), that version is switched off. A removed alert stays owed for as long as the logger lists it, reached or not, so a push still waiting for a deleted position is cancelled. Positions checks its alerts against the logger when it is opened and labels them: on, on in the app only, saving, not confirmed, reached, expired, market closed.

**One identity and one price on every screen.** The matchup page uses the same outcome check as Positions for a Polymarket holding, and both show a bid that is not a whole cent to a tenth of a cent.

**Signing off.** The logger ties a sign-off to the sign-up it was sent for, like a push expiry: a replayed sign-off cannot remove a newer sign-up on the same address. Once the browser has given the address up, no alert on the page says it will be pushed to this phone.

**Shared notes.** The service worker tries its acknowledgement up to three times and treats an error page as a failure. The logger counts every unshown note of the window, not the first 40.

**Injuries.** A clearance needs two different reports that both leave the player out. The app stamps each report once when it is read, and the logger compares those times, so one report handed over twice is one observation. Players are also matched by the source's own id, so another spelling of a name is the same player.

**Scores have their own time.** A paper trade's stop is judged on a score read after the trade was opened, whatever the age of the quote beside it.

**Tennis.** The scanner makes one in-play decision per match (`boardLive`). When the scoreboard says the match is not in play or is over, there is no live estimate and no set-break call, on the list, on the match page or in the logger. Evidence that a point has been played closes the set-break window whatever the live flag says.

**Money flow.** A tape that stopped early covers nothing in the second it stopped in. A print whose yes and no prices do not add up to a dollar is unreadable. A Money row says `flow: unavailable` when a tape could not be read, which is not the same as no trades.

**Wallets.** Fills are netted by market before anything is left out by sport, a fill with no slug takes its market's, and a row that does not say what kind it is makes the window unread. A holding with shares under any status but OPEN is not counted and not denied. "Whole position" is said only when the wallet's whole list of holdings was read.

**UFC.** An ended bout opens the favourite of the bout immediately after it, once. The Polymarket market for a bout has to be the same two fighters, and its outcome ids are passed on.

**Timed exits.** A reached stop waiting for its bid ranks ahead of everything, and windows open now rank ahead of windows not yet due, in both the row selection and the quote budget. Reached stops are counted in the coverage report.

**Evidence.** A game whose result is not settled is in no score: two equally new exports naming different winners, or a closing score followed by a later row in play. The evaluation reports how many (`unresolvedGames`).

### Policies decided in this follow-up

| Question | Policy |
| --- | --- |
| A target or stop that is not a whole cent | Refused at entry. One stored earlier is shown exactly and left alone |
| The same level edited in two tabs | Conflict: nothing saved, the stored value is shown, the other box keeps what was typed |
| Stored journal text that cannot be parsed | An error state. No writes, no alert changes, and a way to set it aside that keeps the text |
| A scoreboard that says a tennis match is not in play | No live estimate and no set-break call anywhere until it says otherwise |
| More shared notes than a phone can be shown | Three per wake-up, one wake-up per run, 15 minutes: about 45. Past that the oldest age out. Not a digest |
| A wallet holding with shares under an unknown status | The market is unread: no add, and no "sold out" |
| A trade in the second a tape stopped in | In no figure |
| Two equally new exports that disagree about a final | The game is unresolved and in no score |
| UFC bouts listed with the same start time | The order between them is not known, so only "used once" applies |
| The two older disputed wallet checks | Unchanged, as before |

## What the 420cb5b follow-up changed (December 28, 2026)

**A button on the sheet is a market, not a row.** Each outcome button on the position sheet is made for one Kalshi ticker and keeps it while the sheet is open. Its label, its price and what a tap on it picks are worked out from that ticker against the matchup as the page has it at that moment, and the buttons keep their places. With a box in focus the sheet is updated in place, so the buttons are refreshed in place too, without taking the focus. A market that has left the list says so on its button and cannot be picked. Polymarket's own id for each outcome now travels from the server to the page, is stored with the position, and a holding is not priced from a different outcome of the same market.

**A change behind the sheet is confirmed on its own.** When the fee, the terms or the quote change what Save would store, that is owed one confirmation. Typing in another box does not give it: the warning stays, the first Save shows the totals and stores nothing, and the second stores what was shown. If the change goes back before you do anything, nothing is owed. Contracts are whole numbers (1.9 is refused, not saved as 1). A sale is shown at the price that is stored, to a tenth of a cent when the bid is not on the cent grid.

**A position's alerts are all of its alerts.** An alert reached while the app is open is marked reached on the phone, but the logger samples once a minute and may still have it armed. Selling, deleting or re-levelling a position now switches those off as well, and saving the target and stop leaves exactly one alert per level.

**Removed means confirmed removed.** A removal is written down before the alert leaves the list: in the list of removals, or, when the device will not store that, on the alert itself, which then stays in Alerts as "Removing…" with nothing to tap. A failed look-up of the phone's subscription is not read as "not signed up", so nothing owed is thrown away. The page says an alert "is being switched off" or "being updated" until the logger has answered, then says so if it could not be reached, and shows what is still owed in Alerts. Owed removals are sent again when the app opens.

**Turn off is two steps, and both are tracked.** The phone's push address is kept before the browser gives it up. Until the logger has confirmed the sign-off the panel says so, the button sends it again, and so does opening the app. A sign-off is never sent for the address the phone is using now.

**An answer is about the sign-up it was sent for.** A "gone" from the push service, and a research choice, apply only to the sign-up they were issued for. If the phone has signed up again in the meantime they change nothing. `/status` replaces every error message in the run's note that is not the logger's own wording, wherever it sits.

**Nothing shared stands in front of your own alerts.** The bookkeeping writes (`health`, `busy`, `board_t`) and the run's summary are inside the same fence as the rest of the shared work. A failed one is named on the run's note (`bookFailed`) and the personal price check still runs. An alert that runs out after four days with its market still open is "Expired after 4 days" and can be set again; "Market closed first" is only for a market that finished. When a phone reports what it showed and shared notes are still unshown, it is woken once more on the next run.

**Injuries: off the report means not listed.** The app sends the logger every name the report lists for each team, not only the players worth a note. A player is cleared only when the team is covered and none of those names is his (the same full name, or the same surname with nothing in the first name against it). A player filed under another team's name makes that section clear nobody.

**Tennis: when, and of which game.** A point score needs a time of its own; one from the future or with none is not used. A point score that came from the feed is checked again on the server against the score as it is at that request, so one collected in the previous game is not applied to the next. A list of matches older than 90 seconds is set aside whole by the logger, a tennis quote is dated by the tennis list, and a quote from before a paper trade was opened closes nothing. A scoreboard that says the match is not in play, or is over, gives no live estimate.

**A print that cannot be read.** Every trade on a tape is read whole (its market, time, direction, size and price) by one function for games, UFC and tennis. One that cannot be read makes the tape unusable and both sides are withheld.

**Wallets.** A fill is read whole or the wallet's window is unread: size, direction, market, outcome, a time that is not in the future, one name per outcome. An empty page that says there is more is followed. A holding has to say it is open, the two outcomes have to have different names, and the two reads of a market have to agree on each balance (within one share or a tenth). "Sold out" is said only when the balance is under a hundredth of a share; up to one share it is "under 1 share left".

**UFC.** The next favourite is opened on paper only when the bout before it is shown to be over (Kalshi's result, or the scoreboard for the same two fighters) and its own market is open with an ask. A bout that leaves the list with no answer from Kalshi opens nothing, is counted (`unverifiedEnds`), and is asked about again each minute for 15 minutes. A scoreboard bout is the same bout only when both fighters match, first names included.

**Timed exits come first, from all of them.** With more open paper trades than one run handles, the ones with an exit or sample due are selected before anything is cut, exits first, and what was due and could not be read is counted (`windows.notRead`).

**Evidence.** A history row is written with "input not recorded yet" and marked once the input is written. A row whose input write failed is never scored. Exports are pooled by game before scoring, so overlapping exports give each minute once, on the latest result. Records from rows older than the input marker are scored apart.

**Layout.** Names are not hyphenated by the browser. A browser without container queries always stacks the match header. A two-tap button (Delete, a sale of unknown size) is not redrawn between its taps.

### Policies decided in this follow-up

| Question | Policy |
| --- | --- |
| A point score with no time of its own | Not used, even from a feed fetched a second ago. (Reversed from the previous follow-up, which dated it by the fetch.) |
| A bout seen under way that leaves the list with no confirmation | Nothing is opened. (Reversed: it used to open an entry marked unverified, which could be counted in the record.) |
| More shared notes in a minute than a wake-up shows | Delivered later: three per wake-up, one more wake-up per run while any from the last 15 minutes are unshown. Not summarised. |
| An alert older than four days on an open market | Retired as expired (`fired = -2`), no push, can be set again. `-1` still means the market finished. |
| A wallet balance under one share | Under 0.01 of a share is nothing. From there to one share is a holding, worded "under 1 share left". |
| The two reads of a wallet's market disagree | More than one share and more than a tenth apart: the alert is withheld. |
| A holdings row with no condition id | Still accepted (unchanged). A row for a different market is refused. This is the earlier disputed check, kept as policy. |
| A game export row from before inputs were recorded | Usable only for a game never corrected, marked, and scored apart from the main figures. |

## What the 1f3f333 follow-up changed (December 28, 2026)

**The sheet is for the market that was picked.** A position sheet fixes its market when you pick it: the venue, the matchup, the Kalshi ticker, and on Polymarket the market's own id and the outcome's token. The page goes on refreshing behind the sheet and the sheet follows it, but if Polymarket has replaced the market for the matchup, nothing is suggested from the replacement and Save records nothing against it until you pick the outcome again. A fill you typed by hand is a record of something that already happened: it can still be saved, on the market you picked, after one more tap that says so.

**Save stores only what you last had in front of you.** The sheet keeps one preview of what Save would store: market, how it filled and on what fee terms, price, size, fee, total, target and stop. When the page changes any of it behind the sheet (the fee doubling, a resting-order fee appearing, the ask moving), the sheet shows the new numbers and says they changed, and the first tap on Save shows the old and new totals and stores nothing. A resting order is never suggested from a crossed book.

**One alert, several tabs.** Before a Pause or Delete is sent again, and before any answer from the alert server is applied, the alert is read again from storage. A request that has been overtaken (another tab resumed the alert while the pause was on its way) is dropped. Two saves that carry the same revision and different prices are a conflict: the one that was not stored is told so, with the price the server has.

**A position's alerts follow the position.** Its alerts are looked up from storage at the tap, so a tab that had not heard of a new alert still removes it when the position is closed. When the device cannot store a change, the app says what is true: an alert that could not be changed is "still at 80¢", and Delete does not say the alerts were removed. An owed change is brought into line by level and price the next time Positions is drawn, alerts that outlived their position are removed, and opening Positions checks unconfirmed alerts against the alert server.

**Your own alerts do not wait on shared work.** The history rows and the wallet, injury and research notes are fenced off from the personal price check, the queue and the sending. A shared write that fails is counted and tried again from the same sources next minute. An alert is retired only when its market is finished (a result, or a status Kalshi uses after trading has ended): a paused market or an answer with no status leaves it armed. The shared notes a phone is offered are chosen for that phone before the list is cut, wallet and injury notes first.

**What a source did not say, again.** An injury section covers its team only when it is whole: it has a list and every entry can be placed. A point score is joined to a match by one rule for the page, the server and the logger (`pointsFor` in `assets/core.js`): the same two people, the same tour, one row, no older than 150 seconds, agreeing on every set. An old one still counts as proof that play has resumed, and for nothing else. A trade tape follows its cursor past an empty page, and which way a trade went is read from Kalshi's current field (`taker_outcome_side`), then the older one, never guessed. Tennis flow uses the same cover rule as games. A wallet answer with no list of fills is not a quiet window, a holding with no balance is not "sold out", fills and holdings have to name the same outcome, and when the two reads of a wallet's holdings disagree about a market nothing is said about it. A UFC bout that leaves the list is over only if Kalshi says so when asked by name.

**Tennis listings carry their age.** A Polymarket listing keeps the time it was received however often the board is rebuilt. One older than 90 seconds is still the right listing, but its score and bid are not passed on, and the set-break call is not offered as live on it. A search is kept under the day of the match.

**Large text.** Bars and grids can shrink below their labels, and the scoreboard puts each name on its own line when the card is narrow for its text size.

**Point-in-time evidence.** The logger writes the pre-game figure the score model had on each minute's own row. The export uses that figure for that minute, counts one record per observation of the source, takes the last closing score as the result (a tie is none), and reports games whose figure was corrected on their own. Plans opened with no probability are counted by how they ended.

## What the 324f131 follow-up changed (December 28, 2026)

**A holding is priced by its own contract.** A Polymarket position remembers the market it was bought on (its condition id). The quote kept for a matchup says which market it is for, when it was true, when it arrived and whether it can be traded. A quote for another market prices nothing, an older quote never replaces a newer one for the same market, and a sale at a bid whose size is not known takes a second tap. Every close and delete starts from the journal as the device has it at that moment.

**The total you see is the total that is saved.** The trade sheet works the contracts, fee and total out in one place (`recordOf`) for the line on the screen and for Save, on every keystroke. A budget of $0 stays $0 after a reload. Offers are whole contracts: half a contract offered is nothing offered. A matchup page with no time on it, or an unreadable one, fills in nothing. A position planned as a resting order is recorded as one: the resting price, the resting-order fee where the market charges it and none where it does not.

**A control says what the server did.** Pause and Delete read the logger's answer. If it holds a newer change and still has the alert armed, the tap is sent again above that change; if that is refused too, the alert shows "Paused here, not confirmed" and the removal stays on record. A level whose alert the device could not store is never "Alerts updated": the alert is owed, and is made when the device has room.

**A crossing survives a failed write.** The logger records the crossing for every alert it reached in one transaction, before any phone alert is queued, and queueing is picked up again by the next run. A shared note (wallet move, injury change, research alert) is written in the same transaction as the record that stops it being announced twice. Delivery goes phone by phone, so one phone with thirty alerts waiting does not use thirty places.

**What a source did not say is not known.** A player comes off the injury report only when the report covers his team. A period and clock that cannot both be true give no estimate. A market row that says it is closed is not a game. A UFC bout is over when Kalshi or the scoreboard says so, not when a bid reaches 97¢. A trade tape is read past its cut-off, and an answer with no list of trades is not "no trades". Tennis: Kalshi's settled sets and the scoreboard have to agree before there is a live estimate, on the list, on the match page and in the logger's history, and a listing for the other tour or other first names is not the match.

**Wallets.** A title future is netted with a match only when the pair is there, the prices add to one and the title is dated for the match's year. Holdings that came back cut off, or for another market, are not used. A sale whose remaining holdings could not be read says so and never says "nothing left". Each wallet is baselined by the first answer that read it whole. A wallet scan more than 15 minutes old is set aside. The phone alert, the page banner and `scripts/whale-alerts.js` use one wording and one test of what is worth a notification (`whaleNote` in `assets/core.js`).

**One account of a result.** `outcome` in `assets/core.js` classifies a closed paper trade once, for the scoreboard, the phase table and the list. A draw paid at a set amount is "Settled at 50¢". A wallet add is a gross price move and is worded as one.

### Policies

These are choices, written down so they can be changed on purpose.

| Question | What the app does |
| --- | --- |
| A void, missed or corrected paper trade | Never scored. Shown, with why |
| The UFC two-favourite roll | The two highest-priced favourites opened on a card are the pair, fixed at entry. If either has no win-or-lose result (void, draw, excluded, still open) the card has no roll. A card is rolled only once it is over |
| A market quoted in fractions of a cent | Shown as quoted. Never filled in as a whole-cent price. You can type the price you were filled at |
| Fees | The dated schedule in `assets/core.js` (`FEES`), times the series' own multiplier, carried on each paper trade |
| A request from an old copy of the page (no revision) | Accepted until that phone has sent one change with a revision. After that it is refused (409), because it can only be an old tab |
| A list or page with no time on it | A matchup page with no readable time fills in and values nothing. A list with an unreadable time fires no alert. A list with no time at all is dated by when it arrived, as before |
| Research alerts | Off unless a phone switches them on |
| A wallet's holdings row with no market id on it | Taken as an answer to the question asked, which named one market. A row that names ANOTHER market makes the answer unusable. A row with no outcome or no balance does too |
| The two reads of a wallet's holdings disagree about a market | Nothing is sent about that market, in either direction |
| A title future and a match | Netted only when the match settles the title by itself. One dated NBA, NHL, MLB or WNBA game, or a title that says "Game 1", never does |
| A UFC bout that leaves Kalshi's list | Kalshi is asked about it by name. Finished there: the next favourite is opened. Still trading there: nothing. No answer: nothing is opened, and it is asked about again (changed in the 420cb5b follow-up; it used to open an entry marked unverified when the bout had been seen under way) |
| A corrected game in an evaluation | Scored apart (`correctedGames`), in none of the main figures |
| A Polymarket price for a tennis match that has not started | Comes from a list refreshed every five minutes, and now says how old it is. Past 90 seconds it is shown as an old price and not filled in |
| Background tennis history | Off unless `TENNIS = "1"` |

### What the logger keeps about a phone

Its push address (the key to its alerts there), its armed alerts and switch-off records (14 days), queued alerts (2 days), and two records under a hash of the address: what it has shown and its test notes (30 days from the last write). Signing off, or the push service retiring the address, removes all of it at once. Errors shown by the app's routes and by `/status` are the app's own wording; another system's error text is logged and not passed on.

## Releases and rollback

- Pull requests and pushes to main run `.github/workflows/checks.yml`: the offline checks on Node 24, with read-only access and no secrets.
- The logger deploy tests first, then looks the D1 database up **by name** (`court-edge`, or the repository variable `D1_DATABASE`) and stops if it is not there. It no longer falls back to the only database in the account.
- Schema changes are a numbered, append-only list (`MIGRATIONS`). The count applied is kept in `kv` (`schema`), so a start applies only what is new. Every change is an added column or table, so the previous logger build runs on the new schema unchanged: to roll back, redeploy the previous commit. Nothing needs to be undone in the database.
- The page and the logger can be released in either order. A new page works with an old logger (unknown fields are ignored, research alerts simply stay as they were). An old page works with a new logger until that phone has loaded the new page once: from then on a request without a revision is refused, and the old tab shows the change as not saved.
- A new logger with an old build of the app clears nobody from the injury report by absence, because the old build does not say which teams the report covers. Release the app first, or together.
- This release includes the six additive logger columns documented in “Rolling it back”. It also preserves these device changes. an alert paused while the logger could not be reached remembers the version it was pausing (`wasRev` on the stored alert), so a hit the logger made first is shown as reached; the phone's confirmed push address is kept (`ce-sub`), so one the browser replaced is signed off; and a second damaged journal is kept as `ce-journal-damaged-1` instead of written over the first. An older page ignores all three.
- The 935881e follow-up adds one column (`inj.aid`). The previous logger build runs on it unchanged. `inj.gone` now holds the time the first report without a player was read (it held the time of the run); either build reads either. The app's games feed gains `rosterIds` and `injAt`, which an older logger ignores; this logger with an older app counts two boards as two reports, as before. The page keeps a damaged journal under `ce-journal-damaged` and never deletes it.
- The 420cb5b follow-up adds no column, table or index. It starts writing `gsnaps.pre_k = 0` on new rows (the previous build left it empty and reads either), and a new value, `-2`, in `rules.fired` for an alert that ran out: the previous logger and the previous page both treat any negative value as "not armed", so going back needs nothing undone. The app now sends `roster` in the games feed; a logger from before this ignores it, and this logger with an older app clears players on coverage alone, as before. Release the app first, or together.
- The 1f3f333 follow-up adds three columns (`subs.gen`, `gsnaps.pre`, `gsnaps.pre_k`) and four indexes. The previous logger build runs on them unchanged. A sign-up made before it has no `gen`, which is treated as its own generation.
- The earlier follow-up adds five columns and one table (`notes`). The previous logger build runs on them unchanged. One thing to know about going back: shared notes moved from one stored list to the `notes` table, so a note written by the new build in the minute before a rollback is not sent by the old one.
- The deploy tools are named exactly: the two GitHub actions by commit, wrangler by version (`WRANGLER` in the workflow). Change them in a pull request.
- Optional, off by default: `ORIGINS` in `worker/wrangler.toml` limits changes to pages on the listed addresses. List every address you open the app from before turning it on.

## Checks

`npm test` runs `scripts/checks.js`, `scripts/review-checks.js`, `scripts/audit-checks.js`, `scripts/followup-checks.js`, `scripts/followup2-checks.js`, `scripts/followup3-checks.js`, `scripts/followup4-checks.js`, `scripts/game-checks.js`, `scripts/desk-checks.js`, `scripts/followup5-checks.js`, `scripts/followup6-checks.js`, `scripts/followup7-checks.js` and `scripts/followup8-checks.js`, all offline: the network, the clock, the database, the page and the phone are faked in `scripts/harness.js`. `node scripts/tennis-benchmark.js [other-checkout]` times the tennis calculation and compares every number with another checkout.

`scripts/browser/desk.js` is the one check that needs a real browser, so it is not part of `npm test` and does not run in the pull-request workflow. With Playwright installed, `node scripts/browser/desk.js [folder-for-screenshots]` starts `scripts/dev.js`, answers every `/api` call itself from the sample game, refuses any request that is not to this machine, and draws the board and the desk at 320, 390 and 1280 CSS pixels, with 22px text at 320 and 390, in dark colours, with reduced motion and with forced colours (the system's high-contrast palette). It checks sideways scroll, clipped controls, 44px targets, keyboard order and focus under the fixed bars, focus and typed text when a section is redrawn, text contrast in light, dark and forced colours, names on every field, table, drawing and group, the one score animation, and each state (before kick-off, in play, final, level in overtime, won in overtime, postponed, status not given, partial, stale, market gone). `ONLY=w390,w1280` runs just those configurations. It is a Chromium check: it says nothing about Safari on a phone, and nothing about whether a person understands the screen in five seconds.

## Evidence

Nothing in this repository shows that a model here beats the market. It holds fitted numbers and paper-trade summaries on small samples with no held-out test. `node scripts/evaluate.js <records.json>` is the measuring stick for when dated observations exist: it scores the model against the market's own price on later events only, with every record of an event on one side of the split, and reports probability quality, calibration and the return from buying at the ask as three separate things, with an interval resampled by event. With no file it prints "Empirical results unavailable". `--example` runs it on made-up records to show the output.

Three things are kept apart in its output: how good the probabilities were, what buying at the ask and holding would have returned, and how the paper plans themselves ended (`plans`, on the logger's own fill rules). A record with no readable time is unreadable, a record the logger flagged is in no score, and an event with records on both sides of the cut-off is in neither half. `node scripts/evaluate.js --games <file>` builds one record per minute in play from the logger's own history (`/games?event=...` now returns the stored pre-game price with the rows), which is every decision the score model could be asked, not only the plans that were opened. Each record uses the pre-game figure the model had that minute (written on the row by the logger), so a later correction cannot rewrite an earlier decision; games that were corrected are scored apart, and rows from before the figure was written down are counted separately. There is still no dataset in the repository, so there are still no results.

## Not built yet (planned, none needs a paid service)

- A second secret for each phone. A phone's push address is still the key to its alerts on the logger. Binding changes to a token the phone keeps would mean the page and the service worker both storing and sending it, and a phone that lost it having to sign up again; that needs testing on a real installed iPhone, which these checks cannot do. `ORIGINS` (off by default) limits changes to pages on the listed addresses in the meantime.
- A cap on write-ups across server instances (the optional Claude write-up is limited per instance and is off without a key), and spend accounting per route.
- The point feed's default 15-minute cache is longer than the 150 seconds a point score is used for, because a free key allows about 100 requests a day. A score older than 150 seconds is dropped, so with the default most minutes have no point score. `LIVETENNIS_TTL` shortens it on a paid key.

- Three of the logger's reads still sort in memory: which markets to price (grouped over every open alert), which phones to wake (grouped over the queue), and open paper trades when more than 300 are open. Each is bounded by the limits on `/status`. At the full 500 phones with 30 alerts each, the first reads 15,000 rows a minute, which is past a free database's daily allowance; a per-market table would remove it and has not been built.
- More than 120 markets with a sample or exit due in the same minute: the rest wait a minute, exits first, and the run reports it (`signals.windows`). A sample whose 90-second window closes first is recorded as missed.
- The tab labels at the bottom are sized in pixels and do not grow with the system text size. Forced to 22px on a 320px screen they wrap inside words; nothing is wider than the screen.

- One snapshot of each list per minute, written once and read by the page, the logger and the alert check, in place of each asking separately.
- Wallet activity read incrementally from a saved cursor per wallet, in place of re-reading three hours for all 43 wallets on every scan. This is the largest remaining cost on the hosting allowance.
- Kalshi's authenticated market stream as an optional source of quotes with exchange timestamps. It needs an API key and a process that stays connected, which the free logger is not, so it stays optional.
- Research data for the setups other than the score model: record every decision each rule was asked to make, taken or not, with its inputs and the quote it saw. The score model's own minutes can be rebuilt from history now (`--games`); the trading rules on top of it, tennis and the wallet test cannot. Replay with delay, partial depth and slippage comes after that. NFL possession, down and distance, NBA late fouling and tennis serve data are separate experiments for later.
- Retention for the history tables (price rows, wallet log, injury changes, paper trades). They are kept in full today.

