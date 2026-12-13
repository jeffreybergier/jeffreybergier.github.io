'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { mergeLegacyNotes } = require('../source/assets/js/planner-notes.js');

const schemaVersion = db => db.exec('PRAGMA user_version')[0]?.values[0][0];
const supported = [3, 4, 5, 6];

function migrateNotes(db) {
  db.run('DROP TRIGGER events_touch');
  const legacy = db.exec('SELECT id, notes, meal_json FROM events WHERE meal_json IS NOT NULL')[0]?.values || [];
  for (const [id, notes, json] of legacy) {
    db.run('UPDATE events SET notes = ? WHERE id = ?', [mergeLegacyNotes(notes, JSON.parse(json)), id]);
  }
  db.run(`ALTER TABLE events DROP COLUMN meal_json;
    CREATE TRIGGER events_touch
    AFTER UPDATE OF kind, date, title, location, notes, starts_at_utc, ends_at_utc, end_date_exclusive, confirmed ON events
    BEGIN
      UPDATE events SET updated_at_utc = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = NEW.id;
    END;
    PRAGMA user_version = 6;`);
}

// Caller owns the transaction (or a disposable preview database).
function upgradeCalendar(db) {
  let version = schemaVersion(db);
  if (!supported.includes(version)) throw new Error('Unsupported planner schema');
  for (; version < 5; version++) {
    db.run(fs.readFileSync(path.join(__dirname, `planner_migrate_v${version + 1}.sql`), 'utf8'));
  }
  if (version === 5) migrateNotes(db);
}
module.exports = { schemaVersion, upgradeCalendar, supported };
