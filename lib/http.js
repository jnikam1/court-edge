function param(req, name) {
  try { const v = new URL(req.url, 'http://x').searchParams.get(name); return v && /^[A-Za-z0-9_.-]{1,80}$/.test(v) ? v : null; } catch (e) { return null; }
}
// What a caller is told when something fails. Two kinds of message are passed on as they are: a source and the status
// it answered with ("Kalshi 503"), and a sentence this app wrote for the person reading ("This fight is no longer
// listed on Kalshi."). Anything else is another system's or the runtime's own words (a stack fragment, a file path, a
// database's complaint): it is logged here and the caller gets a plain sentence instead.
function publicError(e) {
  const m = String(e && e.message ? e.message : e || '');
  if (/^[A-Za-z][A-Za-z ]{1,24} \d{3}$/.test(m)) return m;                       // "<source> <status>", from getJson
  if (/rate limit$/.test(m) && m.length < 40) return m;
  if (m.length <= 200 && /^[A-Z][^{}<>\\]*[.!?]$/.test(m) && !/\b(undefined|null|NaN|function|Object|at .*:\d+|ECONN|ENOT|EAI_|SQLITE|TypeError|ReferenceError)\b|[/][A-Za-z_]+[/]/.test(m)) return m; // a sentence written for the reader
  try { console.error('error (not shown to the caller):', m); } catch (x) { /* no console */ }
  return /abort|timed? ?out/i.test(m) ? 'A source took too long to answer. Try again in a minute.' : 'Could not load this right now. Try again in a minute.';
}
async function send(res, maxAge, fn) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    const body = JSON.stringify(await fn());
    res.setHeader('Cache-Control', 'public, s-maxage=' + maxAge + ', stale-while-revalidate=' + maxAge * 3);
    res.statusCode = 200; res.end(body);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 502; res.end(JSON.stringify({ error: publicError(e) }));
  }
}
module.exports = { param, send, publicError };
