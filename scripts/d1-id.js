#!/usr/bin/env node
// Used by the deploy workflow. Reads the output of `wrangler d1 list --json` and prints the id of the ONE database
// the logger is configured for, by name. If that name is not there it stops with an error, whatever else is.
//   node scripts/d1-id.js <d1-list.json> <expected name>
// It used to fall back to "the only database in the account" when the name did not match. That deploys the logger
// onto whatever database happens to be alone there, and the first run creates its tables in it.
const fs = require('fs');
function pick(list, name) {
  if (!Array.isArray(list)) throw new Error('The D1 list could not be read.');
  if (!name) throw new Error('No database name was given.');
  const hits = list.filter((x) => x && x.name === name);
  if (hits.length !== 1) throw new Error(hits.length ? 'More than one D1 database is named ' + name + '.' : 'No D1 database named ' + name + '. Found: ' + (list.map((x) => x && x.name).filter(Boolean).join(', ') || 'none') + '. Create it, or set the repository variable D1_DATABASE to the name of the one the logger should use.');
  const id = hits[0].uuid || hits[0].database_id || hits[0].id; if (!id) throw new Error('The D1 database ' + name + ' has no id in the list.');
  return String(id);
}
if (require.main === module) {
  try { process.stdout.write(pick(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), process.argv[3])); }
  catch (e) { console.error(String(e && e.message ? e.message : e)); process.exit(1); }
}
module.exports = { pick };
