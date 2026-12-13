'use strict';
const fs = require('node:fs');
const path = require('node:path');

const schemaVersion = db => db.exec('PRAGMA user_version')[0]?.values[0][0];
// Caller owns the transaction (or a disposable preview database).
function upgradeCalendar(db) {
  let version = schemaVersion(db);
  if (![3, 4, 5].includes(version)) throw new Error('Unsupported planner schema');
  for (; version < 5; version++) {
    db.run(fs.readFileSync(path.join(__dirname, `planner_migrate_v${version + 1}.sql`), 'utf8'));
  }
}
module.exports = { schemaVersion, upgradeCalendar };
