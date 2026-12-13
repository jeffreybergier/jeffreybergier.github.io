const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const init = require('../source/assets/js/sql-wasm.js');
const { operate, rows } = require('./planner_store.js');
const { operateMeal, parsePlan } = require('./planner_meal_store.js');
const { upgradeCalendar } = require('./planner_version.js');
const view = require('../source/assets/js/planner-view.js');

const sql = name => fs.readFileSync(path.join(__dirname, name + '.sql'), 'utf8');
async function v3(t) {
  const SQL = await init({ wasmBinary: fs.readFileSync(require.resolve('../source/assets/js/sql-wasm.wasm')) });
  const db = new SQL.Database();
  t.after(() => db.close());
  for (const name of ['planner_schema', 'planner_migrate_v2', 'planner_migrate_v3']) db.run(sql(name));
  db.run(`INSERT INTO events (id, date, kind, title, confirmed, notes) VALUES
    (10, '2027-01-05', 'dinner', 'Christmas party', 1, NULL),
    (11, '2027-01-03', 'event', 'Make pickles', 0, 'Existing note')`);
  return db;
}
const date = '2027-01-04';
const patch = () => parsePlan({ planning: [
  { id: 11, date: '2027-01-03' },
  { date: '2026-12-30', title: 'Coop order deadline', time: '22:00', confirmed: true },
], dinners: [
  { id: 10, date: '2027-01-05', notes: '味噌汁\nBuy eggs.' },
  { date: '2027-01-06', title: 'Leftovers', confirmed: false, notes: '八宝菜\nBuy tofu.' },
] }, date);

test('preview rolls back V5 and apply promotes an existing reminder without duplicating it', async t => {
  const db = await v3(t);
  const plan = patch();
  const preview = operateMeal(db, { action: 'preview', date, plan });
  assert.equal(preview.changed, false);
  assert.equal(preview.wouldChange, true);
  assert.equal(preview.planningEntries[0].date, '2027-01-03');
  assert.equal(preview.planningEntries[1].time, '22:00');
  assert.equal(db.exec('PRAGMA user_version')[0].values[0][0], 3);
  assert.equal(rows(db, 'SELECT kind FROM events WHERE id = 11')[0].kind, 'event');
  assert.equal(operateMeal(db, { action: 'apply', date, plan }).changed, true);
  const week = operateMeal(db, { action: 'week', date }).week;
  assert.equal(week.dinners[0].title, 'Christmas party');
  assert.equal(week.dinners[0].notes, '味噌汁\nBuy eggs.');
  const events = view.readPlanner(db).events;
  assert.equal(events.find(e => e.title === 'Christmas party').notes, '味噌汁\nBuy eggs.');
  assert.deepEqual(events.filter(e => e.kind === 'meal_planning').map(e => e.notes), ['Existing note', null]);
  assert.equal(operateMeal(db, { action: 'apply', date, plan }).changed, false);
  operate(db, { group: 'slot', action: 'delete', id: 10 });
  assert.equal(operateMeal(db, { action: 'week', date }).week.dinners.length, 1);
});

test('migration preserves old notes, recipe links and gates, then drops both legacy meal stores', async t => {
  const db = await v3(t);
  db.run(sql('planner_migrate_v4'));
  const url = 'https://example.org/soup?a=b';
  db.run('UPDATE events SET notes = ?, meal_json = ? WHERE id = 10', ['Reservation note', JSON.stringify({ main: `Soup ${url}`, notes: 'Reservation note', buy: ['Eggs', 'Tofu'], status: 'planned' })]);
  const expected = `Reservation note\n\nメイン: Soup ${url}\nBuy: Eggs · Tofu\nMeal status: planned`;
  assert.equal(view.readPlanner(db).events.find(e => e.id === 10).notes, expected);
  db.run('INSERT INTO meal_weeks VALUES (?, ?)', [date, JSON.stringify({ pickleBatch: 'Carrot', buy: ['Eggs'], gates: {
    coopDeadline: { date: '2026-12-31', time: '02:00' }, delivery: null,
  } })]);
  upgradeCalendar(db);
  assert.deepEqual(rows(db, "SELECT name FROM sqlite_master WHERE name = 'meal_weeks'"), []);
  const events = view.readPlanner(db).events;
  assert.equal(events.find(e => e.id === 10).notes, expected);
  assert.equal(rows(db, 'PRAGMA table_info(events)').some(column => column.name === 'meal_json'), false);
  assert.equal(rows(db, 'PRAGMA user_version')[0].user_version, 6);
  const markers = events.filter(e => e.kind === 'meal_planning');
  assert.equal(markers.length, 2);
  assert.match(markers[0].notes, /Pickle batch: Carrot\nShopping: Eggs/);
  assert.equal(markers[1].starts_at_utc, '2026-12-30T17:00:00Z');
});

test('rejects invalid patches and rolls back earlier changes when a dinner is missing', async t => {
  const db = await v3(t);
  assert.throws(() => parsePlan({ dinners: [{ date: '2027-01-11' }] }, date), /week/);
  assert.throws(() => parsePlan({ planning: [{ date, wrong: true }] }, date), /Unknown/);
  assert.throws(() => parsePlan({ dinners: [{ date, notes: { status: 'confirmed' } }] }, date), /Meal text/);
  const plan = parsePlan({ planning: [{ date, title: 'First change', confirmed: false }],
    dinners: [{ date: '2027-01-06', notes: 'Soup' }] }, date);
  assert.throws(() => operateMeal(db, { action: 'apply', date, plan }), /existing dinner/);
  assert.equal(db.exec('PRAGMA user_version')[0].values[0][0], 3);
});
