// Kalshi public market data. No API key.
const BASE = 'https://api.elections.kalshi.com/trade-api/v2';

// One request, with retries that fit inside ONE time budget (o.budget, 20 seconds unless said otherwise). Five tries of
// seven seconds each could run to 35 seconds, past the 30 the hosting gives a function and the 20 the logger waits, so
// the caller had given up long before the last try. Now a try is only started if it can finish in what is left.
// A refusal that will not change (400, 401, 403, 404...) is thrown at once and never retried. A "slow down" (429) or a
// server fault (5xx) is retried after the delay the server asks for (Retry-After), or a short growing one.
async function getJson(url, opts) {
  const o = opts || {}; const tries = o.tries || 5; const per = o.timeout || 7000; const budget = o.budget || 20000; const t0 = Date.now(); let last = null;
  const left = () => budget - (Date.now() - t0);
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt && left() < 1000) break; // not enough of the budget left for another try to be worth starting
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), Math.max(500, Math.min(per, left())));
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': o.ua || 'court-edge/1.0' }, signal: ctl.signal });
      if (r.status === 429 || r.status >= 500) {
        last = new Error((o.label || 'HTTP') + ' ' + r.status);
        const ra = r.headers && typeof r.headers.get === 'function' ? Number(r.headers.get('retry-after')) : NaN;
        const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 350 * (attempt + 1);
        if (attempt === tries - 1 || wait >= left() - 500) break; // asked to wait longer than there is: give up now
        await new Promise((ok) => setTimeout(ok, wait)); continue;
      }
      if (!r.ok) { const e = new Error((o.label || 'HTTP') + ' ' + r.status); e.permanent = true; throw e; }
      return await r.json();
    } catch (e) {
      if (e && e.permanent) throw e;
      last = e; if (attempt === tries - 1) throw e;
    } finally { clearTimeout(timer); }
  }
  throw last || new Error((o.label || 'HTTP') + ' rate limit');
}

function qs(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null) q.set(k, String(v));
  const s = q.toString();
  return s ? '?' + s : '';
}

// opts.budget: milliseconds this one request may take in all (see chain).
const kget = (path, params, opts) => getJson(BASE + path + qs(params), Object.assign({ label: 'Kalshi' }, opts && opts.budget ? { budget: opts.budget } : {}));
// One time budget for a CHAIN of requests: the pages of one list. Each request already fits its own 20 seconds, but
// a list read in six pages could take six times that, long after the caller (30 seconds for a function here, 20 for
// the logger) had given up. A chain is given CHAIN_MS in all: every page gets what is left of it, and when too
// little is left for another page the chain stops and the caller treats the list as incomplete, which is what it is.
const CHAIN_MS = 20000;
function chain(ms) { const t0 = Date.now(); const all = ms || CHAIN_MS; const left = () => all - (Date.now() - t0); return { left, out: () => left() < 1000, opts: () => ({ budget: Math.max(1000, left()) }) }; }

const num = (x) => { const v = parseFloat(x); return Number.isFinite(v) ? v : null; };
const ts = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? Math.floor(t / 1000) : null; };
const sig = (z) => 1 / (1 + Math.exp(-z));
const logit = (p) => Math.log(p / (1 - p));
const fee = (p) => 0.07 * p * (1 - p); // Kalshi taker fee per contract, before cent rounding
// What an order really pays: the fee is rounded up to the next cent per order, not per contract.
const orderFee = (p, contracts) => Math.ceil(0.07 * contracts * p * (1 - p) * 100 - 1e-9) / 100;
const mid = (b, a) => (b !== null && a !== null && a >= b && a > 0 && b < 1 ? (a + b) / 2 : null);
const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const lastName = (s) => { const p = norm(s).split(' '); return p[p.length - 1] || ''; };

// tiny in-memory cache with shared in-flight promises
// Bounded: an entry past its time is dropped when the store is next swept, and the store never holds more than
// CACHE_MAX keys (the oldest go first). Keys are per market and per wallet, so a long-lived server instance used to
// keep every one it had ever seen.
const store = new Map(); const CACHE_MAX = 600; const stats = { hits: 0, misses: 0, swept: 0 };
function sweep(now) {
  for (const [k, v] of store) if (now - v.at >= v.ttl) { store.delete(k); stats.swept++; }
  while (store.size >= CACHE_MAX) { store.delete(store.keys().next().value); stats.swept++; } // room for the one about to be added
}
function cached(key, ttlMs, fn) {
  const hit = store.get(key);
  const now = Date.now();
  if (hit && now - hit.at < ttlMs) { stats.hits++; return hit.p; }
  stats.misses++; if (store.size >= CACHE_MAX) sweep(now);
  const p = Promise.resolve().then(fn);
  store.delete(key); store.set(key, { at: now, ttl: ttlMs, p }); // re-inserted, so the Map's order is oldest first
  p.catch(() => { if (store.get(key) && store.get(key).p === p) store.delete(key); });
  return p;
}
const cacheStats = () => ({ keys: store.size, max: CACHE_MAX, hits: stats.hits, misses: stats.misses, swept: stats.swept });

module.exports = { BASE, getJson, qs, kget, num, ts, sig, logit, fee, orderFee, mid, norm, lastName, cached, cacheStats, CACHE_MAX, chain, CHAIN_MS };
