#!/usr/bin/env node
// Command-line version of the app's big-adds alert.
//   node scripts/whale-alerts.js [--minutes 70] [--min-stake 50000] [--min-add 10000]
// Behind a proxy: NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=<ca bundle> node scripts/whale-alerts.js
const { scanAlerts } = require('../lib/alerts');
const core = require('../assets/core.js');
const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? Number(process.argv[i + 1]) : def; };
const money = (x) => (Math.abs(x) >= 1e6 ? '$' + (x / 1e6).toFixed(2) + 'M' : '$' + Math.round(x / 1000) + 'k');
const cents = (x) => Math.round(x * 100) + 'c';
// One line per alert, worded by the same function as the phone alert and the page banner (core.whaleNote), with the same
// test of what is worth a notification. A sale used to be printed here as "added to ... bought $0k": this script had
// its own wording, written before sales were reported at all.
function lines(a, now) {
  const n = core.whaleNote(a, money); const mins = Math.round((now - a.last) / 60);
  const tag = n.tell ? '' : ' [not notified: ' + (a.maker && a.maker.is ? 'market maker or losing wallet' : a.lean === 'against' ? 'a hedge' : 'the lighter side') + ']';
  const out = ['- ' + n.title + tag, '  ' + n.body.replace(/¢/g, 'c') + (a.cur !== null && a.cur !== undefined ? ' Price now ' + cents(a.cur) + '.' : '') + ' ' + mins + ' min ago.'];
  if (a.rec) out.push('  their ' + a.cat + ' record: ' + money(a.rec.net) + (a.rec.n ? ' over ' + a.rec.n + ' markets' : '') + (a.slug ? ' | https://polymarket.com/event/' + a.slug : ''));
  return out;
}
if (require.main === module) scanAlerts({ minutes: arg('minutes', 70), minStake: arg('min-stake', 50000), minAdd: arg('min-add', 10000), maxPages: 8 }).then((r) => {
  console.log('WHALE ALERTS: ' + r.alerts.length + ' (window ' + r.minutes + ' min, stake ' + money(r.minStake) + '+, added ' + money(r.minAdd) + '+, ' + r.wallets + ' wallets, ' + r.failed + ' failed' + (r.partial ? ', ' + r.partial + ' read only in part and left out' : '') + (r.unread ? ', ' + r.unread + ' markets left out because holdings could not be read whole' : '') + ')');
  const now = Date.now() / 1000; for (const a of r.alerts) for (const l of lines(a, now)) console.log(l);
  if (r.failed > r.wallets / 2) process.exitCode = 2;
}).catch((e) => { console.error('whale-alerts failed: ' + (e && e.message)); process.exit(1); });
module.exports = { lines };
