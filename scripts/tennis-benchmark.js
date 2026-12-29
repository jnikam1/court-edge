// How long the tennis fair-value calculation takes, and that its answers have not moved.
//   node scripts/tennis-benchmark.js [path-to-another-checkout]
// With a second checkout it runs the same states through both, compares every number, and prints both timings.
const path = require('path'); const here = path.join(__dirname, '..');
const states = [];
for (const tour of ['ATP', 'WTA']) for (const pre of [0.35, 0.5, 0.6, 0.82]) for (const sets of [[[0, 0]], [[3, 2]], [[5, 4]], [[6, 6]], [[6, 4], [0, 0]], [[6, 4], [2, 3]], [[4, 6], [5, 5]], [[6, 4], [3, 6], [0, 0]], [[6, 4], [3, 6], [4, 4]], [[7, 6], [6, 7], [6, 6]]])
  for (const srv of ['a', 'b', null]) states.push([tour, pre, sets, srv]);
function run(root, rounds) {
  const model = require(path.join(root, 'lib', 'model.js')); const out = []; const fresh = () => { if (model.FIT) model.FIT.clear(); };
  // one "page": the live value and every next-step projection for one match state, as the match page asks for them
  const page = (s) => [model.liveFair(s[0], s[1], s[2], false, s[3], s[3] ? [1, 2] : null), model.paths(s[0], s[1], s[2], s[3], null)];
  for (const s of states) out.push(JSON.stringify(page(s)));
  const t0 = process.hrtime.bigint(); for (let r = 0; r < rounds; r++) for (const s of states) { fresh(); page(s); } // cold: nothing kept between pages
  const cold = Number(process.hrtime.bigint() - t0) / 1e6;
  const t1 = process.hrtime.bigint(); for (let r = 0; r < rounds; r++) for (const s of states) page(s);                // warm: as a running server sees it
  const warm = Number(process.hrtime.bigint() - t1) / 1e6;
  return { out, cold: cold / (rounds * states.length), warm: warm / (rounds * states.length), reuse: !!model.FIT };
}
const rounds = 5; const a = run(here, rounds);
console.log('this checkout : ' + a.cold.toFixed(3) + ' ms a page with nothing kept between pages, ' + a.warm.toFixed(3) + ' ms on a running server' + (a.reuse ? '' : ' (no reuse in this version)'));
const other = process.argv[2];
if (other) {
  const b = run(path.resolve(other), rounds); let diff = 0; const where = {};
  for (let i = 0; i < a.out.length; i++) if (a.out[i] !== b.out[i]) {
    diff++; const x = JSON.parse(a.out[i]); const y = JSON.parse(b.out[i]); const rows = [];
    if (JSON.stringify(x[0]) !== JSON.stringify(y[0])) rows.push('live value');
    const ya = {}; for (const r of (y[1] && y[1].rows) || []) ya[r.k] = r.a; for (const r of (x[1] && x[1].rows) || []) if (ya[r.k] !== r.a) rows.push(r.k);
    const key = JSON.stringify(states[i][2]) + ': ' + rows.join(', '); where[key] = (where[key] || 0) + 1;
  }
  for (const k of Object.keys(where)) console.log('  differs at ' + k + ' (' + where[k] + ' states)');
  console.log('other checkout: ' + b.cold.toFixed(3) + ' ms a page with nothing kept between pages, ' + b.warm.toFixed(3) + ' ms on a running server' + (b.reuse ? '' : ' (no reuse in this version)'));
  console.log('states compared: ' + a.out.length + ', states with any different number: ' + diff);
}
