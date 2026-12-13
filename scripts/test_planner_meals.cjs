const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const init = require('../source/assets/js/sql-wasm.js');
const { operate } = require('./planner_store.js');
const { operateMeal, parsePlan } = require('./planner_meal_store.js');
const view = require('../source/assets/js/planner-view.js');

async function v3(t) {
  const SQL = await init({ wasmBinary: fs.readFileSync(path.join(__dirname, '../source/assets/js/sql-wasm.wasm')) });
  const db = new SQL.Database();
  t.after(() => db.close());
  for (const name of ['planner_schema', 'planner_migrate_v2', 'planner_migrate_v3']) db.run(fs.readFileSync(path.join(__dirname, name + '.sql'), 'utf8'));
  db.run("INSERT INTO events (date, kind, title, confirmed) VALUES ('2027-01-05', 'dinner', 'Christmas party', 1)");
  return db;
}
const monday = '2027-01-04';
const patch = parse => parse({ week: { pickleBatch: 'みょうが＆キャベツ', gates: { delivery: { date: '2027-01-06' } } }, dinners: {
  '2027-01-05': { details: { soup: '味噌汁', buy: ['Eggs'], status: 'eaten' } },
  '2027-01-06': { dinner: { title: 'Leftovers', confirmed: false }, details: { main: '八宝菜', buy: ['Eggs', 'Tofu'] } },
} }, monday);

test('meal preview is transactional; apply upgrades V3, preserves existing slots and exposes V4 to the calendar', async t => {
  const db = await v3(t);
  const plan = patch(parsePlan);
  const preview = operateMeal(db, { action: 'preview', date: monday, plan });
  assert.equal(preview.changed, false);
  assert.equal(preview.wouldChange, true);
  assert.equal(db.exec('PRAGMA user_version')[0].values[0][0], 3);
  assert.equal(operateMeal(db, { action: 'apply', date: monday, plan }).changed, true);
  const week = operateMeal(db, { action: 'week', date: monday }).week;
  assert.equal(week.dinners['2027-01-05'].dinner.title, 'Christmas party');
  assert.equal(week.dinners['2027-01-05'].details.status, 'eaten');
  assert.deepEqual(week.shopping, ['Eggs', 'Tofu']);
  assert.equal(week.gates.coopDeadline.date, '2026-12-30');
  assert.equal(week.gates.useBy.date, '2027-01-07');
  assert.equal(view.readPlanner(db).events.find(e => e.title === 'Christmas party').meal.soup, '味噌汁');
  assert.equal(view.readPlanner(db).mealWeeks[0].pickleBatch, 'みょうが＆キャベツ');
  assert.equal(operateMeal(db, { action: 'apply', date: monday, plan }).changed, false);
  operate(db, { group: 'slot', action: 'delete', date: '2027-01-05', kind: 'dinner' });
  assert.equal(operateMeal(db, { action: 'week', date: monday }).week.dinners['2027-01-05'], undefined);
});

test('rejects invalid patches and rolls back earlier changes when a dinner is missing', async t => {
  const db = await v3(t);
  assert.throws(() => parsePlan({ dinners: { '2027-01-11': {} } }, monday), /week/);
  assert.throws(() => parsePlan({ week: { gates: { wrong: {} } } }, monday), /Unknown/);
  assert.throws(() => parsePlan({ dinners: { '2027-01-05': { details: { status: 'confirmed' } } } }, monday), /status/);
  const plan = parsePlan({ week: { pickleBatch: 'first change' }, dinners: { '2027-01-06': { details: { soup: 'soup' } } } }, monday);
  assert.throws(() => operateMeal(db, { action: 'apply', date: monday, plan }), /existing dinner/);
  assert.equal(db.exec('PRAGMA user_version')[0].values[0][0], 3);
});
