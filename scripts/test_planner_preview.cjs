const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createPreviewServer } = require('./planner_preview.js');
const fs = require('node:fs');
const init = require('../source/assets/js/sql-wasm.js');
const { parsePlan } = require('./planner_meal_store.js');

test('localhost preview serves only public renderer assets and its in-memory fictional database', async t => {
  const server = await createPreviewServer();
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const page = await (await fetch(origin)).text();
  assert.match(page, /TEST DATA/);
  assert.doesNotMatch(page, /passphrase/);
  const db = await fetch(origin + '/fixture.sqlite');
  assert.equal(db.headers.get('cache-control'), 'no-store');
  assert.equal(Buffer.from(await db.arrayBuffer()).subarray(0, 16).toString(), 'SQLite format 3\0');
  for (const url of ['/assets/data/planner.db.enc', '/assets/js/planner.js', '/.git/config', '/scripts/planner_preview.js']) {
    assert.equal((await fetch(origin + url)).status, 404);
  }
  const rejection = await new Promise((resolve, reject) => {
    http.get(origin, { headers: { host: 'not-loopback.example' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(rejection, 421);
});

test('explicit private calendar copy preserves real-shaped entries without exposing them at public preview paths', async t => {
  const event = { id: 10, kind: 'event', date: '2027-01-04', title: 'Example appointment', starts_at_utc: '2027-01-04T10:00:00Z', ends_at_utc: '2027-01-05T01:00:00Z', confirmed: true };
  const dinner = { id: 11, kind: 'dinner', date: '2027-01-04', title: 'Dinner out', confirmed: false };
  const date = '2027-01-04';
  const plan = parsePlan({ planning: [{ date: '2027-01-03', title: 'Make cabbage pickles', confirmed: false }], dinners: [
    { date, notes: 'Miso\nBuy tofu.' },
  ] }, date);
  const server = await createPreviewServer({ calendar: [
    { ok: true, date, events: [event], slots: { dinner: [dinner] } },
    { ok: true, date: '2027-01-05', events: [event], slots: {} },
  ], mealPlans: [{ date, plan }] });
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(origin)).status, 404);
  assert.equal((await fetch(origin + '/fixture.sqlite')).status, 404);
  assert.match(await (await fetch(origin + server.previewPath)).text(), /PRIVATE TEST COPY/);
  const response = await fetch(origin + server.previewPath + 'fixture.sqlite');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const SQL = await init({ wasmBinary: fs.readFileSync(require.resolve('../source/assets/js/sql-wasm.wasm')) });
  const db = new SQL.Database(new Uint8Array(await response.arrayBuffer()));
  t.after(() => db.close());
  assert.deepEqual(db.exec("SELECT id, title, ends_at_utc, confirmed FROM events WHERE kind <> 'meal_planning' ORDER BY id")[0].values, [
    [10, 'Example appointment', '2027-01-05T01:00:00Z', 1], [11, 'Dinner out', null, 0],
  ]);
  assert.deepEqual(db.exec('SELECT * FROM todos'), []);
  assert.equal(db.exec('SELECT notes FROM events WHERE id = 11')[0].values[0][0], 'Miso\nBuy tofu.');
  assert.equal(db.exec('PRAGMA table_info(events)')[0].values.some(column => column[1] === 'meal_json'), false);
  assert.deepEqual(db.exec("SELECT date, title FROM events WHERE kind = 'meal_planning'")[0].values, [['2027-01-03', 'Make cabbage pickles']]);
  assert.deepEqual(db.exec("SELECT name FROM sqlite_master WHERE name = 'meal_weeks'"), []);
});
