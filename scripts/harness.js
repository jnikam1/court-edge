// Test harnesses for scripts/audit-checks.js. Everything outside the code under test is faked here: the network, the
// clock, the database (SQLite in memory), the browser page and the phone. Nothing is fetched, sent or written to disk.
'use strict';
const fs = require('fs'); const path = require('path'); const vm = require('vm');
const root = path.join(__dirname, '..');
let sqlite = null; try { sqlite = require('node:sqlite'); } catch (e) { sqlite = null; }
const turn = () => new Promise((r) => setImmediate(r));
const settle = async (n) => { for (let k = 0; k < (n || 8); k++) await turn(); };

// ---------------------------------------------------------------- the logger, on a real SQLite database
// S.app: what the app answers, by path. S.kalshi: Kalshi's markets, by ticker. S.pushes: every wake-up sent.
// S.hooks: failBatch(list) / failRun(sql) / failBind(sql, args) to make the database fail, onKalshi(url) to act while Kalshi is
// answering, onPush(url) to hold a push open, kalshiFail(url) for a 503, omit(ticker) to leave one out of a good answer.
async function logger(tag, opts) {
  const o = opts || {}; const db = o.db || new sqlite.DatabaseSync(':memory:'); const hooks = {}; // o.db: the database of an earlier logger, for a worker started again
  const st = (sql, args) => ({ bind: (...a) => st(sql, a), sql, first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => db.prepare(sql).run(...args), go: () => db.prepare(sql).run(...args) });
  // failBind(sql, args): fail one statement by what it is bound to (one key of the kv table, say), not only by its text
  const bound = (sql, args) => { if (!(hooks.failBind && hooks.failBind(sql, args))) return st(sql, args); const boom = async () => { throw new Error('D1_ERROR: storage temporarily unavailable'); }; return { run: boom, first: boom, all: boom, go: () => { throw new Error('D1_ERROR: storage temporarily unavailable'); }, sql }; };
  const DB = { prepare: (sql) => { const x = st(sql, []); x.bind = (...a) => bound(sql, a); if (hooks.failRun && hooks.failRun(sql)) { const boom = async () => { throw new Error('D1_ERROR: storage temporarily unavailable'); }; x.run = boom; x.first = boom; x.all = boom; x.bind = () => ({ run: boom, first: boom, all: boom, go: () => { throw new Error('D1_ERROR: storage temporarily unavailable'); }, sql }); } return x; },
    batch: async (list) => { if (hooks.failBatch && hooks.failBatch(list)) throw new Error('D1 batch failed'); db.exec('BEGIN'); try { const out = list.map((x) => x.go()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  const env = Object.assign({ APP_URL: 'https://app.test', DB }, o.env || {});
  const mod = await import(path.join(root, 'worker/src/index.js') + '?audit-' + tag); const worker = mod.default;
  const S = { db, env, mod, worker, hooks, clock: o.start || 1798000200000, app: {}, kalshi: {}, kalshiDown: false, pushStatus: 201, pushes: [], calls: [], gamma: null, gammaClosed: null };
  const realFetch = global.fetch; const realNow = Date.now;
  global.fetch = async (u) => { u = String(u); S.calls.push(u);
    if (u.indexOf('app.test') >= 0) { const k = Object.keys(S.app).find((x) => u.indexOf(x) >= 0); const v = k ? S.app[k] : {}; if (v instanceof Error) return { ok: false, status: 502, json: async () => ({ error: v.message }) }; return { ok: true, status: 200, json: async () => v }; }
    if (u.indexOf('kalshi.com') >= 0 && u.indexOf('/markets?') >= 0) { if (hooks.onKalshi) await hooks.onKalshi(u); if (S.kalshiDown || (hooks.kalshiFail && hooks.kalshiFail(u))) return { ok: false, status: 503, json: async () => ({}) };
      const t = /tickers=([^&]+)/.exec(u); const want = t ? decodeURIComponent(t[1]).split(',') : []; return { ok: true, status: 200, json: async () => ({ markets: want.filter((k) => S.kalshi[k] && !(hooks.omit && hooks.omit(k))).map((k) => Object.assign({ ticker: k, status: 'active', result: '' }, S.kalshi[k])) }) }; }
    if (u.indexOf('kalshi.com') >= 0) { if (S.kalshiDown) return { ok: false, status: 503, json: async () => ({}) }; const tk = decodeURIComponent(u.split('/markets/')[1] || ''); return { ok: true, status: 200, json: async () => ({ market: Object.assign({ result: '' }, S.kalshi[tk] || {}) }) }; }
    if (u.indexOf('gamma-api') >= 0) { if (hooks.onGamma) return hooks.onGamma(u); return { ok: true, status: 200, json: async () => (u.indexOf('closed=true') >= 0 ? S.gammaClosed : S.gamma) || [] }; }
    if (hooks.onPush) await hooks.onPush(u);
    S.pushes.push(u); const stt = typeof S.pushStatus === 'function' ? S.pushStatus(u) : S.pushStatus; if (stt === -1) throw new Error('network'); return { ok: stt < 300, status: stt, json: async () => ({}) }; };
  Date.now = () => S.clock;
  S.now = () => Math.floor(S.clock / 1000);
  S.run = async (mins) => { let p; await worker.scheduled({}, env, { waitUntil: (x) => { p = x; } }); const note = await p; S.clock += (mins === undefined ? 1 : mins) * 60000; return note; };
  S.post = async (p, body, headers) => { const r = await worker.fetch(new Request('https://logger.test' + p, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}), body: JSON.stringify(body) }), env); return { status: r.status, body: await r.json() }; };
  S.get = async (p) => (await worker.fetch(new Request('https://logger.test' + p), env)).json();
  S.done = () => { global.fetch = realFetch; Date.now = realNow; };
  S.q = (bid, ask, size, askSize) => Object.assign({ yes_bid_dollars: bid === null ? '0.0000' : bid.toFixed(4), yes_ask_dollars: ask === null ? '1.0000' : ask.toFixed(4), yes_bid_size_fp: size === undefined ? '500.00' : String(size) }, askSize === undefined ? {} : { yes_ask_size_fp: String(askSize) });
  S.one = (sql, ...a) => db.prepare(sql).get(...a); S.all = (sql, ...a) => db.prepare(sql).all(...a);
  return S;
}

// ---------------------------------------------------------------- the server libraries, with their network replaced
// lib/*.js take getJson, kget and cached from lib/kalshi.js when they are first loaded. So the libraries are loaded
// fresh with the replacements in place, the test runs, and they are unloaded again.
async function withLibs(mocks, fn) {
  const libs = () => Object.keys(require.cache).filter((k) => k.indexOf(path.join(root, 'lib') + path.sep) === 0);
  for (const k of libs()) delete require.cache[k];
  const K = require(path.join(root, 'lib', 'kalshi.js')); const keep = { getJson: K.getJson, kget: K.kget, cached: K.cached };
  K.getJson = mocks.getJson || (async () => ({})); K.kget = mocks.kget || (async () => ({ markets: [], trades: [], candlesticks: [] })); K.cached = mocks.cached || ((k, ttl, f) => Promise.resolve().then(f));
  const realNow = Date.now; if (mocks.now) Date.now = () => mocks.now();
  try { return await fn((name) => require(path.join(root, 'lib', name + '.js')), K); }
  finally { Date.now = realNow; Object.assign(K, keep); for (const k of libs()) delete require.cache[k]; }
}

// ---------------------------------------------------------------- the page, on a made-up DOM
// Just enough of a browser for assets/app.js to run: elements that hold children, text, attributes and listeners.
// P.api(url) answers the app's own /api calls. P.log is a logger from logger() above, or null for none.
// P.mem is localStorage; P.failStore[key] = true makes writing that key throw, as a full or blocked store does.
function page(opts) {
  const o = opts || {}; const els = {}; const P = { els, mem: o.mem || {}, failStore: {}, timers: [], intervals: new Map(), calls: [], busy: 0, now: o.now || 1798000200000, log: o.log || null, api: o.api || (() => ({ matches: [], games: [], alerts: [], off: true })), endpoint: o.endpoint === undefined ? null : o.endpoint };
  let doc = null;
  class El {
    constructor(tag) { this.tagName = String(tag).toUpperCase(); this.attrs = {}; this.dataset = {}; this.handlers = {}; this.style = {}; this.children = []; this.text = ''; this.isConnected = true; this.offsetParent = {};
      const cls = new Set(); this.classList = { add: (c) => { cls.add(c); }, remove: (c) => { cls.delete(c); }, toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) }; }
    set id(v) { this._id = v; els[v] = this; } get id() { return this._id; }
    set textContent(v) { this.text = v === null || v === undefined ? '' : String(v); this.children = []; }
    get textContent() { return [this.text].concat(this.children.map((c) => c.textContent)).filter(Boolean).join(' '); }
    set innerHTML(v) { this.html = v; } get innerHTML() { return this.html || ''; }
    get firstChild() { return this.children[0] || null; } get childNodes() { return this.children; }
    appendChild(c) { this.children.push(c); return c; }
    insertBefore(c) { this.children.unshift(c); return c; }
    replaceChildren(...cs) { this.children = cs; this.text = ''; }
    addEventListener(k, f) { (this.handlers[k] = this.handlers[k] || []).push(f); }
    setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; } removeAttribute(k) { delete this.attrs[k]; }
    fire(k, ev) { for (const f of this.handlers[k] || []) f(Object.assign({ currentTarget: this, target: this, preventDefault() {} }, ev || {})); }
    click() { this.fire('click'); } focus() { if (doc) doc.activeElement = this; }
    get all() { return [this].concat(...this.children.map((c) => c.all)); }
    contains(e) { return this.all.indexOf(e) >= 0; }
    closest() { return this; } querySelector() { return new El('span'); } querySelectorAll() { return []; }
  }
  const document = doc = new El('document'); document.body = new El('body'); document.hidden = false; document.activeElement = null;
  document.createElement = (t) => new El(t); document.createElementNS = (ns, t) => new El(t); document.getElementById = (id) => els[id] || null;
  document.createTextNode = (s) => { const e = new El('#text'); e.text = String(s); return e; };
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const m of html.matchAll(/<([a-zA-Z0-9]+)\b([^>]*?)\bid="([^"]+)"([^>]*)>/g)) { const e = new El(m[1]); e.id = m[3]; if (/\bhidden\b/.test(m[2] + ' ' + m[4])) e.hidden = true; }
  const view = new El('window'); view.scrollTo = () => {}; view.scrollY = 0; view.CourtCore = require(path.join(root, 'assets', 'core.js')); view.matchMedia = () => ({ matches: false });
  const sub = () => (P.endpoint ? { endpoint: P.endpoint, unsubscribe: async () => { P.endpoint = null; return true; } } : null);
  const reg = { pushManager: { getSubscription: async () => sub(), subscribe: async () => { P.endpoint = P.endpoint || 'https://web.push.apple.com/QPage'; return sub(); } } };
  view.navigator = o.push === false ? {} : { serviceWorker: { register: async () => reg, ready: Promise.resolve(reg), getRegistration: async () => reg }, standalone: true }; if (o.push !== false) { view.PushManager = {}; view.Notification = { requestPermission: async () => 'granted' }; }
  class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(P.now); } static now() { return P.now; } }
  const location = { hash: o.hash || '', replace(h) { location.hash = h; view.fire('hashchange'); } };
  const localStorage = { getItem: (k) => (k in P.mem ? P.mem[k] : null), setItem: (k, v) => { if (P.failStore[k]) throw new Error('QuotaExceededError'); P.mem[k] = String(v); }, removeItem: (k) => { delete P.mem[k]; } };
  let iv = 0;
  const ctx = { Date: Clock, document, window: view, location, navigator: view.navigator, localStorage, console, atob: (s) => Buffer.from(s, 'base64').toString('binary'), Uint8Array, Promise, JSON, Math,
    Notification: view.Notification, requestAnimationFrame: (f) => f(), setInterval: (f, ms) => { const id = ++iv; P.intervals.set(id, { f, ms }); return id; }, clearInterval: (id) => { P.intervals.delete(id); },
    setTimeout: (f, ms) => { P.timers.push({ f, ms }); return P.timers.length; }, clearTimeout: () => {},
    fetch: async (u, init) => { P.busy++; try { return await net(u, init); } finally { P.busy--; } } };
  const net = async (u, init) => { u = String(u); P.calls.push(u);
      if (/^https:\/\/court-edge-logger\./.test(u)) { const pth = new URL(u).pathname; P.calls.push('logger:' + pth); if (!P.log) return { ok: true, status: 200, json: async () => ({}) };
        if (P.logFail && P.logFail(pth)) return { ok: false, status: 503, json: async () => ({ error: 'unavailable' }) };
        const r = init && init.body ? await P.log.post(pth, JSON.parse(init.body)) : { status: 200, body: await P.log.get(pth) }; return { ok: r.status < 400, status: r.status, json: async () => r.body }; }
      const body = P.api(new URL(u, 'https://app.local/'), P); if (body instanceof Error) throw body; return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(body)) }; };
  // The page loads core.js, game.js, desk.js and app.js in that order. o.desk === false leaves the desk out, which is
  // how the page runs wherever those two files have not arrived (an old cached shell): everything else must still work.
  if (o.desk !== false) { view.CourtGame = require(path.join(root, 'assets', 'game.js')); vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(root, 'assets', 'desk.js'), 'utf8'), ctx); vm.runInContext(fs.readFileSync(path.join(root, 'assets', 'app.js'), 'utf8'), ctx); }
  else vm.runInNewContext(fs.readFileSync(path.join(root, 'assets', 'app.js'), 'utf8'), ctx);
  P.document = document; P.view = view; P.location = location;
  // Wait until the page has gone quiet: no request on its way for several turns in a row.
  // (Bounded by real time, not by a count of turns: a request to the logger hashes the phone's address on another
  // thread, and several hundred turns can go by here before that comes back. A count of 600 sometimes ran out with a
  // request still on its way, and the check that followed looked at the database a moment too early.)
  P.drain = async () => { const t0 = performance.now(); for (let quiet = 0; quiet < 6 && performance.now() - t0 < 8000;) { await turn(); quiet = P.busy ? 0 : quiet + 1; } };
  P.go = async (hash) => { location.hash = hash; view.fire('hashchange'); await P.drain(); };
  P.wake = async () => { document.fire('visibilitychange'); await P.drain(); };              // the tab comes back to the front: everything on screen is refreshed
  P.button = (box, label) => box.all.find((e) => e.tagName === 'BUTTON' && (label instanceof RegExp ? label.test(e.textContent) : e.textContent === label)) || null;
  P.tap = (box, label) => { const b = P.button(box, label); if (!b) throw new Error('no button "' + label + '" in ' + (box.id || box.tagName) + ': ' + box.all.filter((e) => e.tagName === 'BUTTON').map((e) => e.textContent).join(' | ')); b.click(); return b; };
  P.inputs = (box) => box.all.filter((e) => e.tagName === 'INPUT');
  P.type = (input, v) => { input.value = String(v); input.fire('input'); };
  P.pressed = (box) => box.all.filter((e) => e.attrs['aria-pressed'] === 'true').map((e) => e.textContent);
  P.read = (key) => JSON.parse(P.mem['ce-' + key] || '[]');
  P.runTimers = async (ms) => { const due = P.timers.filter((t) => ms === undefined || t.ms === ms); P.timers = P.timers.filter((t) => due.indexOf(t) < 0); for (const t of due) t.f(); await P.drain(); };
  return P;
}

module.exports = { root, sqlite, logger, withLibs, page, settle, turn };
