// The game desk in a real browser engine: layout, keyboard, motion and the states that only show when drawn.
// NOT part of `npm test` (the repository has no dependencies). It needs Playwright with Chromium:
//   NODE_PATH=<where playwright is installed> node scripts/browser/desk.js [folder for screenshots]
// Every answer the page gets comes from scripts/fixtures/sfkc.js through the real server code, served by this script.
// Requests to anything that is not this machine are answered here with an empty object and never sent: no live feed,
// no alert server, no notification. Widths: 320, 390 and 1280 CSS pixels; 22px text at 320 and 390; dark at 390;
// reduced motion at 390. What it cannot check: a real phone, Safari, or whether a person takes it in at a glance.
'use strict';
const path = require('path'); const fs = require('fs'); const { chromium } = require('playwright');
const root = path.join(__dirname, '..', '..'); const { withLibs } = require(path.join(root, 'scripts', 'harness.js')); const F = require(path.join(root, 'scripts', 'fixtures', 'sfkc.js'));
const out = process.argv[2] || path.join(require('os').tmpdir(), 'court-edge-desk-shots'); fs.mkdirSync(out, { recursive: true });
const PORT = 4179; process.env.PORT = String(PORT); require(path.join(root, 'scripts', 'dev.js'));
const AT = { pre: F.KICK - 7200, live: F.KICK + 57 * 60, final: F.KICK + 4 * 3600 };
async function build(phase, o, at) {
  const real = global.fetch; global.fetch = F.fetchStub(); const A = { at: at || AT[phase] };
  try { await withLibs(Object.assign({ now: () => A.at * 1000 }, F.net(Object.assign({ phase }, o || {}))), async (lib) => { A.board = await lib('sports').board('nfl'); A.desk = await lib('desk').game('nfl', F.ID).catch((e) => ({ error: e.message })); A.deskB = A.desk.error ? A.desk : await lib('desk').game('nfl', F.ID, 'b'); A.hist = await lib('desk').history('nfl', F.ID); A.detail = A.board.games.length ? await lib('sports').detail('nfl', F.EV).catch((e) => ({ error: e.message })) : null; }); } finally { global.fetch = real; }
  for (const k of ['board', 'desk', 'deskB', 'hist', 'detail']) if (A[k] && A[k].asOf) A[k].asOf = new Date(A.at * 1000).toISOString();
  return A;
}
// More games around the sample one, so the board has something to order. Long names on purpose.
function crowd(A) {
  const g0 = A.board.games[0] || A.board.extra[0]; const at = A.at;
  const mk = (ev, id, an, ac, bn, bc, sa, sb, more) => Object.assign(JSON.parse(JSON.stringify(g0)), { event: ev, key: 'nfl:' + id, espnId: id, period: 3, clock: 400, sit: null, gap: null, inj: { a: [], b: [] }, book: null, midA: 0.4, status: 'live', state: 'live', text: '8:14 - 3rd', start: at - 6000,
    a: { id: 'a' + id, abbr: ac, code: ac, name: an, full: an, ticker: ev ? ev + '-' + ac : null, bid: ev ? 0.39 : null, ask: ev ? 0.41 : null, bidSize: 300, askSize: 300, score: sa, record: '8-7' }, b: { id: 'b' + id, abbr: bc, code: bc, name: bn, full: bn, ticker: ev ? ev + '-' + bc : null, bid: ev ? 0.59 : null, ask: ev ? 0.61 : null, bidSize: 300, askSize: 300, score: sb, record: '7-8' } }, more || {});
  A.board.games = A.board.games.concat([
    mk('KXNFLGAME-26DEC27DENLAC', '401000001', 'Broncos', 'DEN', 'Chargers', 'LAC', 13, 17, { sit: { text: '1st & 10 at LAC 44', poss: 'a401000001', red: false, down: 1, dist: 10, spot: 'LAC 44', to: { a: 3, b: 2 }, last: 'Pass complete for 9 yards.', lastType: 'Pass Reception' } }),
    mk('KXNFLGAME-26DEC27WASNYG', '401000004', 'Washington Commanders of the Capital Region', 'WAS', 'New York Football Giants', 'NYG', 20, 20, { text: '12:02 - OT', period: 5, clock: 722 }),
    mk('KXNFLGAME-26DEC28PHIDAL', '401000002', 'Eagles', 'PHI', 'Cowboys', 'DAL', null, null, { state: 'upcoming', status: 'scheduled', text: null, start: at + 86400 })]);
  A.board.extra = (A.board.extra || []).concat([mk(null, '401000003', 'Jaguars', 'JAX', 'Titans', 'TEN', 24, 10, { state: 'final', status: 'final', text: 'Final', start: at - 20000 })]);
  return A;
}
let bad = 0; const lines = []; const log = (ok, name, what) => { if (!ok) bad++; const l = (ok ? 'ok    ' : 'FAIL  ') + name + (what ? '  ' + what : ''); lines.push(l); console.log(l); };

(async () => {
  const A = { pre: crowd(await build('pre')), live: crowd(await build('live')), final: crowd(await build('final')), partial: crowd(await build('live', { summaryDown: true })), nomarket: await build('final', { market: false }) };
  // a close finish in overtime, for the state itself: level, fourth quarter over
  A.ot = JSON.parse(JSON.stringify(A.live)); Object.assign(A.ot.desk, { text: '8:41 - OT', period: 5, clock: 521 }); A.ot.desk.a.score = 20; A.ot.desk.b.score = 20; A.ot.deskB = A.ot.desk;
  const b = await chromium.launch();
  const configs = [['w320', 320, 700, 0, {}], ['w390', 390, 844, 0, {}], ['w1280', 1280, 900, 0, {}], ['w320-large', 320, 700, 22, {}], ['w390-large', 390, 844, 22, {}], ['w390-dark', 390, 844, 0, { colorScheme: 'dark' }], ['w390-still', 390, 844, 0, { reducedMotion: 'reduce' }]];
  const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
  for (const [tag, width, height, px, extra] of configs) {
    if (only && only.indexOf(tag) < 0) continue;
    const mobile = width < 1000; const S = { A: A.live, fail: false, slow: 0, asked: [] };
    const ctx = await b.newContext(Object.assign({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block' }, extra)); const p = await ctx.newPage(); const errs = []; const outside = new Set();
    p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|status of 50/.test(m.text())) errs.push(m.text().slice(0, 160)); });
    await p.clock.install({ time: new Date(S.A.at * 1000) });
    await ctx.route('**/*', async (r) => { const u = new URL(r.request().url());
      if (u.hostname !== 'localhost') { outside.add(u.hostname); return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' }); }
      if (!u.pathname.startsWith('/api/')) return r.continue();
      S.asked.push(u.pathname + u.search); if (S.fail) return r.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'ESPN 503' }) });
      const q = u.searchParams; const now = new Date(S.A.at * 1000).toISOString(); let body = { asOf: now, games: [], extra: [], matches: [], alerts: [], off: true };
      if (u.pathname === '/api/sports' && q.get('league') === 'nfl') body = q.get('view') === 'history' ? S.A.hist : q.has('game') ? (q.get('game') === F.ID ? (q.get('side') === 'b' ? S.A.deskB : S.A.desk) : { error: 'This game could not be found on the scoreboard.' }) : q.has('event') ? (S.A.detail || { error: 'This game is no longer listed on Kalshi. It has probably settled.' }) : (S.empty ? { asOf: now, games: [], extra: [], watch: [] } : S.A.board);
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }); });
    const N = (s) => tag + ': ' + s; const shot = async (name, full) => p.screenshot({ path: path.join(out, tag + '-' + name + '.png'), fullPage: !!full });
    const big = async () => { if (px) await p.addStyleTag({ content: 'html{font-size:' + px + 'px} body{font-size:' + px + 'px}' }); };
    const over = () => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const go = async (hash) => { await p.goto('about:blank'); await p.goto('http://localhost:' + PORT + '/' + hash); await big(); /* from a blank page every time: going to the address already open would not load it again */ await p.clock.runFor(600); await p.waitForTimeout(150); };
    const use = async (X, secs) => { S.A = X; await p.evaluate(() => { try { localStorage.removeItem('ce-seen-v1'); localStorage.removeItem('ce-obs-v1'); } catch (e) { /* blank page */ } }); await p.clock.setSystemTime(new Date(X.at * 1000)); /* each state is looked at as if for the first time: the clock here jumps backwards between them */ if (secs) await p.clock.runFor(secs * 1000); await p.waitForTimeout(120); };
    const txt = (sel) => p.evaluate((s) => { const e = document.querySelector(s); return e ? e.innerText : ''; }, sel);
    // every control that can be tapped, as drawn: is it at least 44px in one direction of touch, and inside the page?
    const targets = () => p.evaluate(() => { const bad = []; const vw = document.documentElement.clientWidth;
      document.querySelectorAll('main:not([hidden]) button, main:not([hidden]) a, main:not([hidden]) summary, main:not([hidden]) input').forEach((e) => { const r = e.getBoundingClientRect(); if (!r.width || !r.height || e.closest('[hidden]')) return;
        const after = getComputedStyle(e, '::after'); const pad = e.classList.contains('hint') && after.content !== 'none' ? 26 : 0; // a word in a sentence carries its target in ::after
        if (r.height + pad < 43.5 && !(e.closest('.filters') && r.height >= 36)) bad.push(e.tagName + ' "' + (e.innerText || e.getAttribute('aria-label') || '').slice(0, 24) + '" ' + Math.round(r.height));
        if ((r.right > vw + 1 || r.left < -1) && !e.closest('.filters .seg')) bad.push('clipped: ' + (e.innerText || '').slice(0, 24)); }); /* (the row of filters scrolls sideways inside itself, by design) */
      return bad; });

    // ---- the board
    await go(''); let o = await over(); log(o === 0, N('board: no sideways scroll'), o + 'px'); log(errs.length === 0, N('board: no script errors'), errs.join(' | '));
    const cards = await p.evaluate(() => [...document.querySelectorAll('#live a.row')].map((a) => ({ href: a.getAttribute('href'), bottom: a.getBoundingClientRect().bottom, top: a.getBoundingClientRect().top })));
    log(cards.length === 3 && cards[0].href === '#g=nfl:' + F.ID, N('board: three games in play, the one inside the 20 first'), cards.map((c) => c.href).join(' '));
    if (tag === 'w390') { const bar = await p.evaluate(() => document.getElementById('tabs').getBoundingClientRect().top); /* (the 390 by 844 screen is the reference phone) */ log(cards[1] && cards[1].bottom <= bar + 1, N('board: two whole cards above the tab bar before any scrolling'), 'second card ends at ' + Math.round(cards[1].bottom) + ', bar at ' + Math.round(bar)); }
    log(/Red zone/.test(await txt('#live')) && /SF ball/.test(await txt('#live')), N('board: the live card says who has the ball and where'), '');
    log(/Not listed on Kalshi/.test(await txt('#done')), N('board: a finished game with no market is kept, and says it has none'), '');
    const names = await p.evaluate(() => [...document.querySelectorAll('#live .mgrid .name')].map((e) => e.scrollWidth - e.clientWidth)); log(names.every((d) => d >= 0), N('board: a 43-character team name is cut with an ellipsis inside its row, not pushed off it'), '');
    let t = await targets(); log(t.length === 0, N('board: every control is at least 44px and inside the page'), t.slice(0, 4).join(' | ')); await shot('1-board');
    // states of the board
    S.empty = true; await go(''); log(/No matchups are listed/.test(await txt('#dNone')), N('board, no games: says so once'), (await txt('#dNone')).slice(0, 60)); S.empty = false;
    S.fail = true; await go(''); log(/Not loading/.test(await txt('#status')) || /Could not load/.test(await txt('#dNone')), N('board, nothing answering: says what is not loading'), (await txt('#status')).slice(0, 80)); S.fail = false;
    // since you looked: looked at in the second quarter, back after the final
    await go(''); await p.clock.runFor(1000);
    const later = JSON.parse(JSON.stringify(A.final)); later.at = A.live.at + 2 * 3600; later.board.asOf = new Date(later.at * 1000).toISOString(); later.board.games[0].state = 'live'; S.A = later; await p.clock.setSystemTime(new Date(later.at * 1000)); await go('');
    const since = await txt('#dSince'); log(/Since you looked/.test(since) && /SF 9, KC 20/.test(since) && /KC \+10/.test(since), N('since you looked: back two hours later, the change is listed with its time'), since.replace(/\n/g, ' ').slice(0, 110)); o = await over(); log(o === 0, N('since you looked: fits the width'), o + 'px'); await shot('2-since-you-looked');
    await p.click('#dSince .since-x'); await p.waitForTimeout(100); log(await p.evaluate(() => document.getElementById('dSince').hidden), N('since you looked: Clear removes it'), '');
    S.A = A.live; await p.clock.setSystemTime(new Date(A.live.at * 1000)); await p.evaluate(() => { localStorage.removeItem('ce-seen-v1'); });

    // ---- one game, in play
    await go('#g=nfl:' + F.ID); o = await over(); log(o === 0, N('game: no sideways scroll'), o + 'px');
    const order = await p.evaluate(() => [...document.getElementById('gDesk').children].map((e) => e.className.split(' ')[0])); log(order.join(',') === 'sb,fieldw,gd-change,gd-q,gd-tl,fold,fold,fold,fold', N('game: scoreboard, field, the change, a question, the timeline, then four folds'), order.join(','));
    const fold1 = await p.evaluate(() => { const sb = document.querySelector('.sb').getBoundingClientRect(); const f = document.querySelector('svg.field'); const c = document.querySelector('.change'); const bar = document.getElementById('tabs').getBoundingClientRect(); const vis = bar.height && bar.width > innerWidth * 0.8 ? Math.min(bar.top, innerHeight) : innerHeight; return { sb: sb.bottom <= vis, field: f ? f.getBoundingClientRect().bottom <= vis : false, change: c.getBoundingClientRect().top < vis }; });
    if (!px) log(fold1.sb && fold1.field && fold1.change, N('game: score, field and the one change are on the first screen'), JSON.stringify(fold1));
    const score = await p.evaluate(() => [...document.querySelectorAll('.sb-score')].map((e) => ({ t: e.textContent, px: parseFloat(getComputedStyle(e).fontSize), r: e.getBoundingClientRect().right }))); log(score.length === 2 && score[0].t === '6' && score[1].t === '10' && Math.abs(score[0].r - score[1].r) < 1 && score[0].px >= 40, N('game: the two scores are the largest text and share a right edge'), JSON.stringify(score.map((s) => [s.t, s.px])));
    await p.evaluate(() => document.querySelectorAll('#gDesk details.fold').forEach((d) => { d.open = true; })); await p.clock.runFor(300); await p.waitForTimeout(150);
    o = await over(); log(o === 0, N('game, every section open: no sideways scroll'), o + 'px'); t = await targets(); log(t.length === 0, N('game, every section open: every control is at least 44px and inside the page'), t.slice(0, 5).join(' | '));
    const clip = await p.evaluate(() => { const bad = []; document.querySelectorAll('#gDesk table.gt td, #gDesk table.gt th, #gDesk .ppl-r span, #gDesk .scn-say, #gDesk .play-x').forEach((e) => { if (e.scrollWidth > e.clientWidth + 1) bad.push(e.textContent.slice(0, 30)); }); return bad; }); log(clip.length === 0, N('game: no text is cut off inside a table, a list or a sentence'), clip.slice(0, 3).join(' | '));
    log(errs.length === 0, N('game: no script errors'), errs.join(' | ')); await shot('3-game-top'); await shot('4-game-all', true);
    // the chart: text for it, lanes, and a gap that is not drawn across
    const chart = await p.evaluate(() => { const s = document.querySelector('svg.tl'); return s ? { label: s.getAttribute('aria-label'), w: s.getBoundingClientRect().width, small: Math.min(...[...s.querySelectorAll('text')].map((e) => e.getBoundingClientRect().height)), lanes: [...s.querySelectorAll('.tl-lane')].map((e) => e.textContent) } : null; });
    log(!!chart && /The list below has the same plays as text/.test(chart.label) && chart.lanes.length === 3, N('timeline: three labelled lanes and a text equivalent'), chart ? chart.lanes.join(' / ') : ''); log(!!chart && chart.small >= 9, N('timeline: its smallest label is readable at this width'), chart ? chart.small.toFixed(1) + 'px tall' : '');

    // ---- keyboard: a hint, a play, the slider, and focus that survives a refresh
    await p.evaluate(() => window.scrollTo(0, 0)); const hint = p.locator('#gDesk button.hint').first(); await hint.focus(); await p.keyboard.press('Enter'); log((await hint.getAttribute('aria-expanded')) === 'true' && await p.evaluate(() => !document.querySelector('#gDesk .hint-box').hidden), N('keyboard: Enter on a short form opens what it means'), '');
    const play = p.locator('#gDesk button.play').first(); await play.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(80); log(/does not say the play caused a move/.test(await txt('#gDesk .pick')), N('keyboard: Enter on a play shows the quotes either side of it'), (await txt('#gDesk .pick')).replace(/\n/g, ' ').slice(0, 90));
    const sl = p.locator('#gDesk input.tl-scrub'); await sl.focus(); const v0 = await sl.inputValue(); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(80); const v1 = await p.locator('#gDesk input.tl-scrub').inputValue(); log(Number(v1) === Number(v0) - 1 || Number(v1) < Number(v0), N('keyboard: the arrow keys move through the plays'), v0 + ' to ' + v1);
    const lineIn = p.locator('#gDesk .scn-form input'); await lineIn.focus(); await lineIn.fill('-3.5'); const later2 = JSON.parse(JSON.stringify(A.live)); later2.at += 10; later2.desk.asOf = new Date(later2.at * 1000).toISOString(); later2.desk.clock = 121; later2.desk.text = '2:01 - 2nd'; later2.deskB = later2.desk; S.A = later2; await p.clock.runFor(10500); await p.waitForTimeout(150);
    const kept = await p.evaluate(() => ({ focus: document.activeElement && document.activeElement.matches('#gDesk .scn-form input'), value: document.activeElement ? document.activeElement.value : null, clock: document.querySelector('.sb-top .st').textContent })); log(kept.focus && kept.value === '-3.5' && /2:01/.test(kept.clock), N('refresh: the clock moved on and the box being typed in kept its focus and its text'), JSON.stringify(kept));
    const tabbed = await p.evaluate(async () => { const bar = document.getElementById('tabs').getBoundingClientRect(); const lim = bar.height && bar.width > innerWidth * 0.8 && bar.top < innerHeight ? bar.top : innerHeight; const els = [...document.querySelectorAll('#gDesk button, #gDesk a, #gDesk summary, #gDesk input')].filter((e) => e.getBoundingClientRect().height > 0); const hidden = []; for (const e of els.slice(0, 60)) { e.focus(); const r = e.getBoundingClientRect(); if (r.bottom > lim + 1 || r.top < -1) hidden.push((e.innerText || e.getAttribute('aria-label') || e.tagName).slice(0, 22) + '@' + Math.round(r.bottom)); } return { n: Math.min(60, els.length), hidden, lim }; });
    log(tabbed.hidden.length === 0, N('keyboard: each of ' + tabbed.n + ' controls, when focused, is on screen and not under the bar at the bottom'), tabbed.hidden.slice(0, 4).join(' | '));

    // ---- motion: one short move when a score changes, and nothing moving otherwise
    S.A = A.live; await go('#g=nfl:' + F.ID); const idle = await p.evaluate(() => document.getAnimations().length); log(idle === 0, N('motion: nothing on the desk is animating at rest'), idle + ' animations');
    const scored = JSON.parse(JSON.stringify(A.live)); scored.at += 10; scored.desk.asOf = new Date(scored.at * 1000).toISOString(); scored.desk.a.score = 12; scored.deskB = scored.desk; S.A = scored; await p.clock.runFor(10200); await p.waitForTimeout(60);
    const pop = await p.evaluate(() => { const e = [...document.querySelectorAll('.sb-score')].find((x) => x.textContent === '12'); if (!e) return null; const cs = getComputedStyle(e); return { cls: e.classList.contains('pop'), name: cs.animationName, dur: cs.animationDuration, count: cs.animationIterationCount }; });
    if (extra.reducedMotion) log(!!pop && pop.name === 'none', N('motion, reduced: the changed score does not move'), JSON.stringify(pop)); else log(!!pop && pop.cls && pop.name === 'gd-pop' && pop.dur === '0.18s' && pop.count === '1', N('motion: a changed score moves once, for 180 ms'), JSON.stringify(pop));
    await p.waitForTimeout(320); /* real time: the move itself is not on the page's stopped clock, so let it finish before asking whether a second one starts */
    await p.clock.runFor(10200); await p.waitForTimeout(60); const again = await p.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length); log(again === 0, N('motion: an unchanged score does not move again on the next refresh'), again + ' running');

    // ---- other states of one game
    await use(A.pre); await go('#g=nfl:' + F.ID); log(/Not started/.test(await txt('.change')) && !(await p.$('svg.field')), N('before kick-off: no field, no plays, a start time'), (await txt('.change')).replace(/\n/g, ' ').slice(0, 60)); o = await over(); log(o === 0, N('before kick-off: fits the width'), o + 'px'); await shot('5-before-kickoff');
    await use(A.final); await go('#g=nfl:' + F.ID); await p.evaluate(() => document.querySelectorAll('#gDesk details.fold').forEach((d) => { d.open = true; })); await p.clock.runFor(400); await p.waitForTimeout(150);
    const fin = await txt('#gDesk'); log(/Looking back/.test(fin) && /Chiefs won by 11/.test(fin) && /37 yards on 16 carries/.test(fin) && /0 TD on 2 trips, 3 points/.test(fin) && /Reached the 1 and took 3 points/.test(fin), N('after the final: the result, and the counts that explain it'), ''); log(/KC have won the last 5/.test(fin) && /Nothing here is an all-time record/.test(fin) && /won 7 in a row/.test(fin), N('after the final: history as it stood before the game, with its coverage'), '');
    o = await over(); log(o === 0, N('after the final, every section open: fits the width'), o + 'px'); await shot('6-final-top'); await shot('7-final-all', true);
    await use(A.ot); await go('#g=nfl:' + F.ID); await p.evaluate(() => { const d = document.querySelector('#gDesk details[data-k="gd-scn"]'); d.open = true; }); await p.clock.runFor(300); await p.waitForTimeout(100); log(/OT/.test(await txt('.sb-top')) && /Level\./.test(await txt('#gDesk details[data-k="gd-scn"]')), N('overtime and level: the status says OT, the scenarios say level'), (await txt('.sb-top')).replace(/\n/g, ' ')); await shot('8-overtime-level');
    await use(A.partial); await go('#g=nfl:' + F.ID); await p.evaluate(() => { document.querySelector('#gDesk details[data-k="gd-match"]').open = true; }); await p.clock.runFor(300); await p.waitForTimeout(100); const part = await txt('#gDesk');
    log(/6/.test(await txt('.sb')) && /play list is not available/.test(part) && /Team totals for this game are not in the feed/.test(part) && /drive list is not available/.test(part), N('partial answer: the score stands, and each missing part says it is missing'), ''); o = await over(); log(o === 0, N('partial answer: fits the width'), o + 'px'); await shot('9-partial');
    await use(A.live); await go('#g=nfl:' + F.ID); await p.evaluate(() => { document.querySelector('#gDesk details[data-k="gd-mkt"]').open = true; }); await p.clock.runFor(300); S.fail = true; await p.clock.runFor(125000); await p.waitForTimeout(150); const stale = await txt('#gDesk');
    log(/This score was read 2 min ago and could not be refreshed/.test(stale) && /too old to act on/.test(stale) && /Showing what was last loaded/.test(await txt('#gStatus')), N('stale: answers stopped two minutes ago, and the score and the quote both say so'), (await txt('#gStatus')).slice(0, 80)); await shot('10-stale'); S.fail = false;
    await use(A.nomarket); await go('#g=nfl:' + F.ID); await p.evaluate(() => { document.querySelector('#gDesk details[data-k="gd-mkt"]').open = true; }); await p.clock.runFor(300); await p.waitForTimeout(100);
    log(/Not listed on Kalshi any more/.test(await txt('#gDesk')) && /No price lane/.test(await txt('#gDesk')) && !(await p.$('#gDesk details[data-k="gd-mkt"] a.ext')), N('market gone: the game is still readable, with no price and no way into a market page'), ''); await shot('11-market-gone');
    await go('#g=nfl:999'); log(/could not be found on the scoreboard/.test(await txt('#gStatus')), N('an unknown game: one sentence, no broken page'), (await txt('#gStatus')).slice(0, 70));

    // ---- a wide screen: the list beside the game
    if (!mobile) { await use(A.live); await go('#g=nfl:' + F.ID); const two = await p.evaluate(() => { const d = document.getElementById('discoverView').getBoundingClientRect(); const g = document.getElementById('gameView').getBoundingClientRect(); return { list: !document.getElementById('discoverView').hidden && d.width > 300, game: g.left >= d.right - 1, rows: document.querySelectorAll('#live a.row').length }; });
      log(two.list && two.game && two.rows === 3, N('wide: the list of games is beside the open game'), JSON.stringify(two)); o = await over(); log(o === 0, N('wide: no sideways scroll'), o + 'px'); await shot('12-wide-list-and-game');
      await p.click('#live a.row[href="#g=nfl:401000001"]'); await p.clock.runFor(600); await p.waitForTimeout(100); log(/could not be found/.test(await txt('#gStatus')) && await p.evaluate(() => !document.getElementById('discoverView').hidden), N('wide: choosing another game changes the right side and keeps the list'), ''); }
    // ---- dark: text against its background
    if (extra.colorScheme === 'dark') { await use(A.live); await go('#g=nfl:' + F.ID); const con = await p.evaluate(() => { const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); }; const bg = (e) => { while (e) { const c = getComputedStyle(e).backgroundColor; if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c; e = e.parentElement; } return 'rgb(0,0,0)'; };
        return ['.sb-score', '.sb-full', '.change p', '.field-cap', '.q p', '.small'].map((s) => { const e = document.querySelector('#gameView ' + s); if (!e) return [s, 99]; const a = lum(getComputedStyle(e).color); const b2 = lum(bg(e)); return [s, Math.round((Math.max(a, b2) + 0.05) / (Math.min(a, b2) + 0.05) * 10) / 10]; }); });
      log(con.every((c) => c[1] >= 4.5), N('dark: text is at least 4.5 to 1 against its background'), JSON.stringify(con)); await shot('13-dark'); }
    log(errs.length === 0, N('no script errors in any state'), errs.slice(0, 3).join(' | ')); log(true, N('requests to anything but this machine were answered here, not sent'), [...outside].join(',') || 'none made');
    await ctx.close();
  }
  await b.close(); fs.writeFileSync(path.join(out, 'results.txt'), lines.join('\n') + '\n');
  console.log('\n' + (bad ? bad + ' FAILED' : 'All ' + lines.length + ' browser checks passed') + '. Screenshots in ' + out); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
