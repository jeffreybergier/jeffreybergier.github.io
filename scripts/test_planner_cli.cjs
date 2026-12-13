'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, test } = require('node:test');
const { encryptDatabase, decryptDatabase } = require('./encrypt_planner.js');
const initSqlJs = require('../source/assets/js/sql-wasm.js');

const passphrase = 'fictional-cli-password-日本語';
let SQL;
before(async () => { SQL = await initSqlJs({ wasmBinary: fs.readFileSync(path.join(__dirname, '../source/assets/js/sql-wasm.wasm')) }); });
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'planner.db.enc');
  const db = new SQL.Database();
  for (const script of ['planner_schema.sql', 'planner_migrate_v2.sql', 'planner_migrate_v3.sql']) db.run(fs.readFileSync(path.join(__dirname, script), 'utf8'));
  fs.writeFileSync(file, encryptDatabase(db.export(), passphrase));
  db.close();
  return file;
}
function run(file, args, pass = passphrase) {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'planner.js'), '--file', file, ...args], { input: pass, encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}
function ok(file, args) {
  const result = run(file, args);
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.ok, true);
  return body;
}
function unchangedFailure(file, args, pass) {
  const before = fs.readFileSync(file);
  const result = run(file, args, pass);
  assert.notEqual(result.status, 0);
  assert.equal(JSON.parse(result.stderr).ok, false);
  assert.doesNotMatch(result.stderr, /fictional-cli-password|SQLite|UPDATE events|INSERT INTO|SELECT /);
  assert.deepEqual(fs.readFileSync(file), before);
  return result;
}

test('help and preflight work without credentials or a database', () => {
  const help = run('/does/not/exist', ['--help'], '');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /todo complete/);
  const check = run('/does/not/exist', ['--check', 'slot', 'update', '2026-12-13', 'lunch', '--time', '14:30'], '');
  assert.equal(check.status, 0, check.stderr);
  assert.equal(run('/does/not/exist', ['--check', 'slot', 'update', '2026-02-30', 'lunch', '--time', '14:30'], '').status, 1);
});

test('secure CLI meal batch previews, applies once, and keeps the last ciphertext on failure', t => {
  const file = fixture(t);
  const plan = path.join(path.dirname(file), 'week.json');
  const date = '2027-01-04';
  const write = data => fs.writeFileSync(plan, JSON.stringify(data));
  write({ planning: [{ date: '2027-01-03', title: 'Make cucumber pickles', confirmed: false }], dinners: [
    { date, title: 'Tasting dinner', confirmed: false, notes: 'Buy eggs.' },
  ] });
  const before = fs.readFileSync(file);
  const args = action => ['meal', action, date, plan];
  assert.equal(ok(file, args('preview')).wouldChange, true);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(ok(file, args('apply')).changed, true);
  const applied = fs.readFileSync(file);
  assert.notDeepEqual(applied, before);
  assert.equal(ok(file, ['meal', 'week', date]).week.dinners[0].notes, 'Buy eggs.');
  assert.equal(ok(file, args('apply')).changed, false);
  write({ planning: [{ date, title: 'Make cabbage pickles', confirmed: false }], dinners: [{ date: '2027-01-05', notes: 'Miso' }] });
  unchangedFailure(file, args('apply'));
  assert.deepEqual(fs.readFileSync(file), applied);
});

test('preview calendar export reads the two inclusive days without rewriting ciphertext', t => {
  const file = fixture(t);
  ok(file, ['event', 'add', '2027-01-04', '--title', 'First day', '--confirmed']);
  ok(file, ['slot', 'set', '2027-01-05', 'lunch', '--title', 'Second day', '--confirmed']);
  const before = fs.readFileSync(file);
  const result = ok(file, ['preview-calendar', '2027-01-04', '2027-01-05']);
  assert.deepEqual(result.days.map(day => day.date), ['2027-01-04', '2027-01-05']);
  assert.equal(result.days[0].events[0].title, 'First day');
  assert.equal(result.days[1].slots.lunch[0].title, 'Second day');
  assert.deepEqual(fs.readFileSync(file), before);
  unchangedFailure(file, ['preview-calendar', '2027-01-04', '2027-03-01']);
});

test('multiple daily entries use stable IDs and older locators refuse ambiguity', t => {
  const file = fixture(t);
  const day = '2027-01-04';
  const first = ok(file, ['slot', 'add', day, 'dinner', '--title', 'Early dinner', '--time', '18:00', '--confirmed']).entry;
  const second = ok(file, ['slot', 'add', day, 'dinner', '--title', 'Later dinner', '--time', '20:00', '--unconfirmed']).entry;
  const marker = ok(file, ['slot', 'add', day, 'meal_planning', '--title', 'Make pickles', '--unconfirmed']).entry;
  const current = ok(file, ['day', day]);
  assert.deepEqual(current.slots.dinner.map(entry => entry.id), [first.id, second.id]);
  assert.equal(current.slots.meal_planning[0].id, marker.id);
  assert.match(unchangedFailure(file, ['slot', 'delete', day, 'dinner']).stderr, /More than one/);
  ok(file, ['slot', 'update', String(second.id), '--title', 'Late meal']);
  ok(file, ['slot', 'delete', String(first.id)]);
  assert.deepEqual(ok(file, ['day', day]).slots.dinner.map(entry => entry.title), ['Late meal']);
});

test('slots use Japan time, preserve omitted fields, verify mutations, and avoid no-op rewrites', (t) => {
  const file = fixture(t);
  const title = "そば ' quoted";
  const created = ok(file, ['slot', 'set', '2026-12-13', 'lunch', '--title', title, '--time', '14:30', '--confirmed', '--notes', 'Window seat']);
  assert.equal(created.changed, true);
  assert.equal(created.entry.time, '14:30');
  assert.equal(created.entry.starts_at_utc, '2026-12-13T05:30:00Z');
  assert.equal(created.entry.confirmed, true);
  const changed = ok(file, ['slot', 'update', '2026-12-13', 'lunch', '--time', '00:15']);
  assert.equal(changed.entry.starts_at_utc, '2026-12-12T15:15:00Z');
  assert.equal(changed.entry.notes, 'Window seat');
  assert.equal(changed.entry.title, title);
  assert.equal(changed.entry.confirmed, true);
  const before = fs.readFileSync(file);
  assert.equal(ok(file, ['slot', 'update', '2026-12-13', 'lunch', '--time', '00:15']).changed, false);
  const day = ok(file, ['day', '2026-12-13']);
  assert.equal(day.slots.lunch[0].title, title);
  assert.deepEqual(day.slots.dinner, []);
  assert.deepEqual(day.events, []);
  assert.deepEqual(fs.readFileSync(file), before);
  const cleared = ok(file, ['slot', 'update', '2026-12-13', 'lunch', '--clear-time', '--clear-notes', '--unconfirmed']);
  assert.equal(cleared.entry.time, null);
  assert.equal(cleared.entry.notes, null);
  assert.equal(cleared.entry.confirmed, false);
  assert.equal(ok(file, ['slot', 'delete', '2026-12-13', 'lunch']).entry.title, title);
  unchangedFailure(file, ['slot', 'delete', '2026-12-13', 'lunch']);
});

test('invalid commands and missing entries fail safely', (t) => {
  const file = fixture(t);
  for (const args of [
    ['slot', 'update', '2026-12-13', 'lunch', '--time', '14:30'],
    ['slot', 'set', '2026-12-13', 'lunch', '--title', 'Needs confirmation'],
    ['slot', 'set', '2026-12-13', 'lunch', '--title', ' ', '--confirmed'],
    ['slot', 'update', '2026-02-30', 'lunch', '--time', '14:30'],
    ['slot', 'update', '2026-99-99', 'lunch', '--time', '14:30'],
    ['slot', 'update', '2026-12-13', 'lunch', '--time', '14:30', '--time', '15:00'],
    ['slot', 'update', '2026-12-13', 'breakfast', '--time', '14:30'],
    ['slot', 'update', '2026-12-13', 'lunch', '--time', '24:00'],
    ['slot', 'update', '2026-12-13', 'lunch', '--time', '14:30', '--clear-time'],
    ['slot', 'update', '2026-12-13', 'lunch', '--confirmed', '--unconfirmed'],
    ['slot', 'update', '2026-12-13', 'lunch', '--confirmed', '--confirmed'],
    ['slot', 'update', '2026-12-13', 'lunch'],
    ['slot', 'delete', '2026-12-13', 'lunch', '--title', 'No'],
    ['event', 'update', '0', '--title', 'No'],
    ['event', 'update', '999', '--title', 'Missing'],
    ['event', 'add', '2026-12-13', '--title', 'Bad', '--confirmed', '--unknown'],
    ['event', 'add', '2026-12-13', '--title', 'Bad', '--confirmed', '--all-day', '--time', '10:00'],
    ['event', 'add', '2026-12-13', '--title', 'Bad', '--confirmed', '--through', '2026-12-14'],
    ['event', 'add', '2026-12-13', '--title', 'Bad', '--confirmed', '--end-time', '10:00'],
    ['event', 'add', '2026-12-13', '--title', 'Bad', '--confirmed', '--timed'],
    ['todo', 'list', '--status', 'invalid'],
    ['todo', 'update', '1', '--due', '2026-12-13', '--clear-due'],
  ]) unchangedFailure(file, args);
  unchangedFailure(file, ['day', '2026-12-13'], 'wrong password');
});

test('events support rescheduling, overnight end times, and explicit all-day conversions', (t) => {
  const file = fixture(t);
  const added = ok(file, ['event', 'add', '2026-12-13', '--title', 'Late appointment', '--time', '23:30', '--end-date', '2026-12-14', '--end-time', '00:30', '--unconfirmed']);
  const id = String(added.entry.id);
  assert.equal(added.entry.ends_at_utc, '2026-12-13T15:30:00Z');
  assert.equal(ok(file, ['day', '2026-12-14']).events[0].id, Number(id));
  unchangedFailure(file, ['event', 'update', id, '--time', '23:45', '--end-time', '22:00', '--end-date', '2026-12-13']);
  unchangedFailure(file, ['event', 'update', id, '--clear-time']);
  const allDay = ok(file, ['event', 'update', id, '--all-day', '--through', '2026-12-15']);
  assert.equal(allDay.entry.time, null);
  assert.equal(allDay.entry.end_time, null);
  assert.equal(allDay.entry.through, '2026-12-15');
  assert.equal(allDay.entry.end_date_exclusive, '2026-12-16');
  assert.equal(ok(file, ['day', '2026-12-15']).events[0].id, Number(id));
  assert.equal(ok(file, ['day', '2026-12-16']).events.length, 0);
  unchangedFailure(file, ['event', 'update', id, '--time', '10:00']);
  const timed = ok(file, ['event', 'update', id, '--timed', '--date', '2026-12-16', '--time', '10:00', '--end-time', '11:00', '--confirmed']);
  assert.equal(timed.entry.date, '2026-12-16');
  assert.equal(timed.entry.end_date_exclusive, null);
  assert.equal(timed.entry.confirmed, true);
  const moved = ok(file, ['event', 'update', id, '--date', '2026-12-17']);
  assert.equal(moved.entry.time, '10:00');
  assert.equal(moved.entry.end_date, '2026-12-17');
  assert.equal(ok(file, ['event', 'update', id, '--clear-end']).entry.ends_at_utc, null);
  const dateOnly = ok(file, ['event', 'update', id, '--clear-time']);
  assert.equal(dateOnly.entry.time, null);
  assert.equal(dateOnly.entry.end_date_exclusive, null);
  assert.equal(ok(file, ['event', 'delete', id]).entry.id, Number(id));
});

test('all-day creation, single days, and day ordering use local dates', (t) => {
  const file = fixture(t);
  const all = ok(file, ['event', 'add', '2026-12-13', '--title', 'Holiday', '--all-day', '--confirmed']).entry;
  assert.equal(all.through, '2026-12-13');
  ok(file, ['event', 'add', '2026-12-13', '--title', 'Timed', '--time', '01:00', '--confirmed']);
  ok(file, ['event', 'add', '2026-12-13', '--title', 'Untimed', '--unconfirmed']);
  assert.deepEqual(ok(file, ['day', '2026-12-13']).events.map(e => e.title), ['Holiday', 'Untimed', 'Timed']);
  unchangedFailure(file, ['event', 'update', String(all.id), '--through', '2026-12-12']);
});

test('to-dos support CRUD, due dates, difficulty, completion and reopening', (t) => {
  const file = fixture(t);
  const added = ok(file, ['todo', 'add', '--title', '買い物', '--due', '2026-12-13', '--difficulty', 'hard', '--notes', 'そば']).entry;
  const id = String(added.id);
  assert.equal(added.difficulty, 'hard');
  assert.equal(added.completed_at_utc, null);
  assert.equal(ok(file, ['todo', 'list']).todos[0].id, added.id);
  const updated = ok(file, ['todo', 'update', id, '--title', 'Updated', '--clear-due', '--clear-notes']).entry;
  assert.equal(updated.due_date, null);
  assert.equal(updated.difficulty, 'hard');
  assert.equal(updated.notes, null);
  const completed = ok(file, ['todo', 'complete', id]);
  assert.match(completed.entry.completed_at_utc, /^\d{4}-/);
  const before = fs.readFileSync(file);
  assert.equal(ok(file, ['todo', 'complete', id]).changed, false);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(ok(file, ['todo', 'list', '--status', 'open']).todos.length, 0);
  assert.equal(ok(file, ['todo', 'list', '--status', 'completed']).todos.length, 1);
  assert.equal(ok(file, ['todo', 'reopen', id]).entry.completed_at_utc, null);
  assert.equal(ok(file, ['todo', 'delete', id]).entry.id, added.id);
  unchangedFailure(file, ['todo', 'update', id, '--title', 'Missing']);
  unchangedFailure(file, ['todo', 'add', '--title', 'Bad', '--difficulty', 'high']);
  unchangedFailure(file, ['todo', 'add', '--title', 'Bad', '--due', '2026-02-30']);
});

test('event IDs cannot mutate slots and unsupported schema versions remain untouched', (t) => {
  const file = fixture(t);
  const slot = ok(file, ['slot', 'set', '2026-12-13', 'dinner', '--title', 'Dinner', '--unconfirmed']).entry;
  unchangedFailure(file, ['event', 'delete', String(slot.id)]);
  unchangedFailure(file, ['event', 'update', String(slot.id), '--title', 'Wrong kind']);
  const db = new SQL.Database(decryptDatabase(fs.readFileSync(file), passphrase));
  db.run('PRAGMA user_version = 2');
  fs.writeFileSync(file, encryptDatabase(db.export(), passphrase));
  db.close();
  unchangedFailure(file, ['day', '2026-12-13']);
});

test('storage failures roll back in memory and leave ciphertext and staging directories intact', async t => {
  const file = fixture(t);
  const before = fs.readFileSync(file);
  const { withDatabase } = require('./planner_file.js');
  await assert.rejects(withDatabase(file, Buffer.from(passphrase), db => {
    db.run("INSERT INTO todos (title) VALUES ('Must not persist')");
    throw new Error('synthetic operation failure');
  }));
  assert.deepEqual(fs.readFileSync(file), before);
  const { operate } = require('./planner_store.js');
  const { parseCommand } = require('./planner.js');
  t.mock.method(fs, 'renameSync', () => { throw new Error('synthetic rename failure'); });
  await assert.rejects(withDatabase(file, Buffer.from(passphrase), db =>
    operate(db, parseCommand(['todo', 'add', '--title', 'Must not persist']))));
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['planner.db.enc']);
});

test('unexpected SQLite errors never expose private titles or internal SQL', t => {
  const file = fixture(t);
  const db = new SQL.Database(decryptDatabase(fs.readFileSync(file), passphrase));
  db.run("CREATE TRIGGER reject_todo BEFORE INSERT ON todos BEGIN SELECT RAISE(ABORT, 'private diagnostic MUST_NOT_LEAK'); END");
  fs.writeFileSync(file, encryptDatabase(db.export(), passphrase));
  db.close();
  const result = unchangedFailure(file, ['todo', 'add', '--title', 'Private title MUST_NOT_LEAK']);
  assert.equal(result.stdout, '');
  assert.doesNotMatch(result.stderr, /MUST_NOT_LEAK|private diagnostic|Private title/);
});
