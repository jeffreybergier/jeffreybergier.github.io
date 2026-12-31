'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { before, test } = require('node:test');
const initSqlJs = require('../source/assets/js/sql-wasm.js');

let SQL;
before(async () => {
  SQL = await initSqlJs({ wasmBinary: fs.readFileSync(path.join(__dirname, '../source/assets/js/sql-wasm.wasm')) });
});

function database(t) {
  const db = new SQL.Database();
  t.after(() => db.close());
  db.run(fs.readFileSync(path.join(__dirname, 'planner_schema.sql'), 'utf8'));
  return db;
}

function rows(db, query) {
  return db.exec(query)[0]?.values ?? [];
}

test('schema accepts exactly one valid event range', (t) => {
  const db = database(t);
  db.run("INSERT INTO events(title, start_date, end_date_exclusive) VALUES ('All day', '2027-01-01', '2027-01-02')");
  db.run("INSERT INTO events(title, starts_at_utc, ends_at_utc) VALUES ('Timed', '2027-01-02T23:00:00Z', '2027-01-03T01:00:00Z')");
  for (const values of [
    "'No dates', NULL, NULL, NULL, NULL",
    "'Half a range', '2027-01-01', NULL, NULL, NULL",
    "'Mixed', '2027-01-01', '2027-01-02', '2027-01-01T01:00:00Z', '2027-01-01T02:00:00Z'",
    "'Same-day end', '2027-01-01', '2027-01-01', NULL, NULL",
    "'Invalid date', '2027-02-29', '2027-03-01', NULL, NULL",
    "'Invalid timestamp', NULL, NULL, '2027-02-30T01:00:00Z', '2027-03-01T00:00:00Z'",
    "'Reversed', NULL, NULL, '2027-01-02T02:00:00Z', '2027-01-02T01:00:00Z'",
    "'   ', '2027-01-01', '2027-01-02', NULL, NULL",
  ]) assert.throws(() => db.run(`INSERT INTO events(title, start_date, end_date_exclusive, starts_at_utc, ends_at_utc) VALUES (${values})`));
  assert.deepEqual(rows(db, 'PRAGMA user_version'), [[1]]);
  assert.deepEqual(rows(db, 'SELECT confirmed FROM events ORDER BY id'), [[0], [0]]);
  db.run('UPDATE events SET confirmed = 1 WHERE id = 2');
  assert.throws(() => db.run('UPDATE events SET confirmed = 2'));
  assert.throws(() => db.run('UPDATE events SET confirmed = NULL'));
  assert.deepEqual(rows(db, 'SELECT confirmed FROM events ORDER BY id'), [[0], [1]]);
});

test('to-dos default to med and reject invalid difficulty and dates', (t) => {
  const db = database(t);
  db.run("INSERT INTO todos(title) VALUES ('Default'); INSERT INTO todos(title, difficulty) VALUES ('Easy', 'low'), ('Hard', 'hard')");
  assert.deepEqual(rows(db, 'SELECT difficulty FROM todos ORDER BY id'), [['med'], ['low'], ['hard']]);
  assert.throws(() => db.run("INSERT INTO todos(title, difficulty) VALUES ('Invalid', 'high')"));
  assert.throws(() => db.run("INSERT INTO todos(title, due_date) VALUES ('Invalid', '2027-13-01')"));
  assert.throws(() => db.run("INSERT INTO todos(title) VALUES ('   ')"));
});

test('both tables stamp creation and refresh only the update time on edits', (t) => {
  const db = database(t);
  db.run("INSERT INTO events(title, start_date, end_date_exclusive) VALUES ('Event', '2027-01-01', '2027-01-02'); INSERT INTO todos(title) VALUES ('Task')");
  for (const table of ['events', 'todos']) {
    const [[created, updated]] = rows(db, `SELECT created_at_utc, updated_at_utc FROM ${table}`);
    assert.match(created, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.equal(created, updated);
    db.run(`UPDATE ${table} SET updated_at_utc = '2000-01-01T00:00:00Z'`);
    if (table === 'todos') db.run("UPDATE todos SET completed_at_utc = '2027-01-01T00:00:00Z'");
    else db.run('UPDATE events SET confirmed = 1');
    const [[nextCreated, nextUpdated]] = rows(db, `SELECT created_at_utc, updated_at_utc FROM ${table}`);
    assert.equal(nextCreated, created);
    assert.ok(nextUpdated >= created);
  }
});

test('fictional seed covers both event types and task states', (t) => {
  const db = database(t);
  db.run(fs.readFileSync(path.join(__dirname, 'planner_demo.sql'), 'utf8'));
  assert.deepEqual(rows(db, 'SELECT DISTINCT start_date IS NULL FROM events ORDER BY 1'), [[0], [1]]);
  assert.deepEqual(rows(db, 'SELECT DISTINCT confirmed FROM events ORDER BY 1'), [[0], [1]]);
  assert.deepEqual(rows(db, 'SELECT DISTINCT completed_at_utc IS NULL FROM todos ORDER BY 1'), [[0], [1]]);
  assert.deepEqual(rows(db, 'SELECT DISTINCT difficulty FROM todos ORDER BY 1'), [['hard'], ['low'], ['med']]);
  assert.ok(rows(db, "SELECT count(*) FROM events WHERE ends_at_utc <= strftime('%Y-%m-%dT%H:%M:%SZ','now') OR end_date_exclusive <= date('now','localtime')")[0][0] > 0);
});

const view = () => require('../source/assets/js/planner-view.js');

test('reader projects only planner fields and distinguishes empty from unsupported', (t) => {
  const db = database(t);
  assert.deepEqual(view().readPlanner(db), { events: [], todos: [] });
  db.run("CREATE TABLE unrelated(secret TEXT); INSERT INTO unrelated VALUES ('not for display'); INSERT INTO todos(title) VALUES ('A task')");
  const result = view().readPlanner(db);
  assert.deepEqual(result.todos, [{ id: 1, title: 'A task', notes: null, due_date: null, completed_at_utc: null, difficulty: 'med' }]);
  db.run('DROP TABLE events');
  assert.throws(() => view().readPlanner(db), /プランナーの形式/);
  db.run('PRAGMA user_version = 99');
  assert.throws(() => view().readPlanner(db), /プランナーの形式/);
});

test('V2 migration preserves events and tasks and validates daily slots', (t) => {
  const db = database(t);
  db.run("INSERT INTO events(title, start_date, end_date_exclusive) VALUES ('Event', '2027-01-01', '2027-01-02'); INSERT INTO todos(title) VALUES ('Task')");
  const before = view().readPlanner(db);
  db.run(fs.readFileSync(path.join(__dirname, 'planner_migrate_v2.sql'), 'utf8'));
  assert.deepEqual(rows(db, 'PRAGMA user_version'), [[2]]);
  assert.deepEqual(view().readPlanner(db), before);
  db.run("INSERT INTO daily_slots(date, slot, label) VALUES ('2027-01-01', 'lunch', 'Provided by work')");
  db.run("INSERT INTO daily_slots VALUES ('2027-01-01', 'dinner', 'Reserved bistro', 1)");
  for (const values of [
    "'2027-01-01', 'lunch', 'Duplicate', 0",
    "'2027-02-29', 'lunch', 'Impossible day', 0",
    "NULL, 'lunch', 'Missing date', 0",
    "'2027-01-02', 'breakfast', 'Wrong slot', 0",
    "'2027-01-02', 'lunch', '  ' || char(9), 0",
    "'2027-01-02', 'dinner', 'Invalid confirmation', 2",
  ]) assert.throws(() => db.run(`INSERT INTO daily_slots VALUES (${values})`));
  const slots = view().readPlanner(db).events.filter(e => e.kind !== 'event');
  assert.deepEqual(slots.map(({ date, kind, title, confirmed }) => [date, kind, title, confirmed]), [
    ['2027-01-01', 'lunch', 'Provided by work', 0], ['2027-01-01', 'dinner', 'Reserved bistro', 1],
  ]);
  db.run('DROP TABLE daily_slots');
  assert.throws(() => view().readPlanner(db), /プランナーの形式/);
});

test('V3 migration merges slots and events, preserves ranges, and permits a start without an end', (t) => {
  const db = database(t);
  db.run(fs.readFileSync(path.join(__dirname, 'planner_migrate_v2.sql'), 'utf8'));
  db.run(`INSERT INTO events (id, title, starts_at_utc, ends_at_utc) VALUES
    (42, 'Overnight', '2027-01-01T15:05:00Z', '2027-01-01T16:00:00Z');
    INSERT INTO events (title, start_date, end_date_exclusive) VALUES ('Trip', '2027-01-01', '2027-01-03');
    INSERT INTO todos (title) VALUES ('Task');
    INSERT INTO daily_slots VALUES ('2027-01-02', 'dinner', 'Bistro', 1);`);
  const before = view().readPlanner(db);
  const metadata = rows(db, 'SELECT id, created_at_utc, updated_at_utc FROM events WHERE id = 42');
  db.run(fs.readFileSync(path.join(__dirname, 'planner_migrate_v3.sql'), 'utf8'));
  assert.deepEqual(rows(db, 'PRAGMA user_version'), [[3]]);
  assert.deepEqual(rows(db, 'SELECT id, created_at_utc, updated_at_utc FROM events WHERE id = 42'), metadata);
  assert.deepEqual(rows(db, "SELECT name FROM sqlite_schema WHERE name='daily_slots'"), []);
  const after = view().readPlanner(db);
  assert.deepEqual(after.todos, before.todos);
  assert.deepEqual(after.events.filter(e => e.kind === 'event'), before.events.filter(e => e.kind === 'event'));
  assert.deepEqual(rows(db, "SELECT date, title, confirmed FROM events WHERE kind='dinner'"), [['2027-01-02', 'Bistro', 1]]);
  db.run("UPDATE events SET starts_at_utc='2027-01-02T10:00:00Z' WHERE kind='dinner'");
  db.run("INSERT INTO events (date, title) VALUES ('2027-01-02', 'Time not set'), ('2027-01-02', 'Another event')");
  assert.throws(() => db.run("INSERT INTO events (date, kind, title) VALUES ('2027-01-02', 'dinner', 'Duplicate')"));
  assert.throws(() => db.run("UPDATE events SET starts_at_utc='2027-01-02T15:00:00Z' WHERE kind='dinner'"));
  assert.throws(() => db.run("UPDATE events SET ends_at_utc='2027-01-02T09:00:00Z' WHERE kind='dinner'"));
  assert.throws(() => db.run("UPDATE events SET ends_at_utc='2027-01-02T11:00:00Z' WHERE title='Time not set'"));
});

test('calendar anchors each event on its first visible Japan date, all-day first', () => {
  const { groupEvents } = view();
  const events = [
    { id: 1, date: '2027-01-01', end_date_exclusive: '2027-01-03' },
    { id: 2, date: '2027-01-02', end_date_exclusive: '2027-01-05' },
    { id: 3, date: '2027-01-04', starts_at_utc: '2027-01-03T15:30:00Z', ends_at_utc: '2027-01-03T16:00:00Z' },
    { id: 4, date: '2027-01-04', end_date_exclusive: '2027-01-05' },
    { id: 5, date: '2027-01-03', starts_at_utc: '2027-01-03T00:00:00Z', ends_at_utc: '2027-01-03T01:00:00Z' },
    { id: 6, date: '2027-01-04', starts_at_utc: '2027-01-03T23:00:00Z', ends_at_utc: '2027-01-04T00:00:00Z' },
    { id: 7, date: '2027-01-02', starts_at_utc: '2027-01-02T13:00:00Z', ends_at_utc: '2027-01-02T15:00:00Z' },
    { id: 8, date: '2027-01-02', starts_at_utc: '2027-01-02T10:00:00Z', ends_at_utc: '2027-01-03T10:00:00Z' },
    { id: 9, date: '2027-01-02', starts_at_utc: '2027-01-02T11:00:00Z', ends_at_utc: '2027-01-03T11:00:00Z' },
    { id: 10, date: '2027-01-04', starts_at_utc: null },
  ];
  const groups = groupEvents(events, '2027-01-03');
  assert.deepEqual([...groups].map(([date, entries]) => [date, entries.map(e => e.id)]), [
    ['2027-01-03', [2, 8, 9, 5]], ['2027-01-04', [4, 10, 3, 6]],
  ]);
});

test('to-dos stay in due-date order regardless of difficulty', () => {
  const tasks = [
    { id: 1, due_date: null, difficulty: 'low' },
    { id: 2, due_date: '2027-01-04', difficulty: 'low' },
    { id: 3, due_date: '2027-01-01', difficulty: 'hard' },
    { id: 4, due_date: '2027-01-01', completed_at_utc: '2027-01-02T00:00:00Z' },
    { id: 5, due_date: null, completed_at_utc: '2027-01-03T00:00:00Z' },
  ];
  const { open, completed } = view().sortTodos(tasks);
  assert.deepEqual(open.map(t => t.id), [3, 2, 1]);
  assert.deepEqual(completed.map(t => t.id), [5, 4]);
});

// Minimal DOM double: setting innerHTML is intentionally unsupported.
const document = { createElement(tag) {
  return { tag, textContent: '', className: '', children: [], append(...nodes) { this.children.push(...nodes); },
    addEventListener(type, handler) { this[`on${type}`] = handler; }, focus() { this.focused = true; },
    setAttribute(name, value) { (this.attributes ??= {})[name] = value; },
    set innerHTML(_) { throw new Error('Do not render database values as markup'); } };
} };
const flatten = (node) => [node, ...node.children.flatMap(flatten)];

test('saved slots appear in both the audit and the timeline, ordered with ordinary events', () => {
  const output = document.createElement('div');
  const events = [
    { kind: 'dinner', date: '2027-01-03', title: 'Bistro', location: 'Station', notes: 'Window seat', confirmed: 1, starts_at_utc: '2027-01-03T10:00:00Z' },
    { kind: 'event', date: '2027-01-03', title: 'Hair appointment', starts_at_utc: '2027-01-03T09:00:00Z' },
    { kind: 'lunch', date: '2027-01-03', title: 'Cafeteria', confirmed: 0 },
    { kind: 'event', date: '2027-01-03', title: 'Pick up parcel' },
  ];
  view().renderPlanner(output, { events, todos: [] }, new Date('2027-01-03T04:00:00Z'), document);
  const today = flatten(output).filter(n => n.tag === 'tbody')[6];
  const slot = today.children[0].children[4];
  const scheduled = today.children.find(row => row.className === 'planner-event-row');
  const time = date => new Intl.DateTimeFormat('ja', { timeZone: 'Asia/Tokyo', hour: 'numeric', minute: '2-digit' }).format(new Date(date));
  assert.ok(flatten(slot).some(n => n.textContent === `${time(events[0].starts_at_utc)} · Bistro`));
  assert.ok(flatten(slot).some(n => n.textContent === 'Station'));
  assert.ok(flatten(today.children[0].children[2]).some(n => n.textContent === 'Cafeteria'));
  assert.equal(today.children[0].children[1].textContent, '未定');
  const items = flatten(scheduled).filter(n => n.tag === 'li');
  assert.deepEqual(items.map(item => flatten(item).find(n => ['strong', 'button'].includes(n.tag)).textContent),
    ['Cafeteria', 'Pick up parcel', 'Hair appointment', 'Bistro']);
  const itemText = (index) => flatten(items[index]).map(n => n.textContent);
  assert.ok(itemText(2).includes(time(events[1].starts_at_utc)));
  for (const value of [time(events[0].starts_at_utc), '夕食', 'Station']) assert.ok(itemText(3).includes(value));
  assert.ok(itemText(0).includes('昼食'));
  assert.ok(!itemText(0).includes('Time not set'));
  assert.equal(flatten(items[1]).some(n => n.className === 'planner-event-time'), false);
  assert.ok(!flatten(scheduled).some(n => n.textContent === '未定' || n.textContent === '終日' || n.textContent === 'Time not set'));
  const [slotButton, auditButton] = [slot, items[3]].map(entry => flatten(entry).find(n => n.tag === 'button'));
  const panels = flatten(today).filter(node => node.className === 'planner-entry-notes');
  assert.equal(panels.length, 1);
  assert.equal(items[3].children.at(-1), panels[0], 'notes belong beneath the audit entry, not in a separate calendar row');
  const header = items[3].children[0];
  const [panel] = panels;
  assert.equal(slotButton.attributes['aria-controls'], panel.id);
  assert.equal(auditButton.attributes['aria-controls'], panel.id);
  assert.equal(panel.hidden, true);
  slotButton.onclick();
  assert.equal(panel.hidden, false);
  assert.equal(items[3].children[0], header);
  assert.ok(flatten(header).includes(auditButton), 'the original disclosure stays in the heading');
  assert.equal(auditButton.attributes['aria-expanded'], 'true');
  assert.ok(flatten(panel).some(n => n.textContent === 'Window seat'));
  auditButton.onclick();
  assert.equal(panel.hidden, true);
  assert.equal(slotButton.attributes['aria-expanded'], 'false');
  assert.equal(flatten(items[1]).some(n => n.tag === 'button' || n.tag === 'dialog'), false);
});

test('planning entries share notes with the event list and multiple dinners expand independently', () => {
  const output = document.createElement('div');
  const events = [
    { id: 5, kind: 'dinner', date: '2027-01-05', title: 'Test meal', confirmed: 0, notes: 'みそ汁\nBuy: Eggs'  },
    { id: 4, kind: 'dinner', date: '2027-01-05', title: 'Earlier dinner', starts_at_utc: '2027-01-05T09:00:00Z', confirmed: 1, notes: 'Tofu' },
    { id: 1, kind: 'meal_planning', date: '2027-01-03', title: 'Make pickles for next week', notes: 'Use cabbage', confirmed: 0 },
    { id: 2, kind: 'meal_planning', date: '2027-01-03', title: 'Buy eggs', confirmed: 1 },
    { id: 6, kind: 'work_departure', date: '2027-01-05', title: 'Leave for office', confirmed: 1 },
    { id: 7, kind: 'work_departure', date: '2027-01-05', title: 'Leave for client', confirmed: 1 },
    { id: 8, kind: 'lunch', date: '2027-01-05', title: 'Lunch at work', confirmed: 1 },
    { id: 9, kind: 'lunch', date: '2027-01-05', title: 'Later lunch', confirmed: 1 },
  ];
  view().renderPlanner(output, { events, todos: [] }, new Date('2027-01-05T04:00:00Z'), document);
  const rows = flatten(output).filter(node => node.tag === 'tbody');
  const text = node => flatten(node).map(n => n.textContent || '').join('\n');
  assert.match(text(rows[4].children[0].children[3]), /Make pickles[\s\S]+Buy eggs/);
  const planningCell = rows[4].children[0].children[3];
  const planningToggle = flatten(planningCell).find(node => node.tag === 'button');
  const eventList = rows[4].children.find(row => row.className === 'planner-event-row');
  const planningItem = flatten(eventList).find(node => node.tag === 'li' && /Make pickles/.test(text(node)));
  const listToggle = flatten(planningItem).find(node => node.tag === 'button');
  const planningPanel = planningItem.children.find(node => node.className === 'planner-entry-notes');
  assert.equal(planningToggle.attributes['aria-controls'], planningPanel.id);
  assert.equal(listToggle.attributes['aria-controls'], planningPanel.id);
  assert.equal(flatten(planningCell).some(node => node.className === 'planner-entry-notes'), false);
  assert.equal(planningPanel.hidden, true);
  planningToggle.onclick();
  assert.equal(planningPanel.hidden, false);
  listToggle.onclick();
  assert.equal(planningPanel.hidden, true);
  assert.match(text(eventList), /Buy eggs/);
  assert.match(text(rows[6].children[0].children[1]), /Leave for office[\s\S]+Leave for client/);
  assert.match(text(rows[6].children[0].children[2]), /Lunch at work[\s\S]+Later lunch/);
  assert.equal(rows[6].children[0].children[3].textContent, '—');
  assert.equal(rows[6].children[0].children[3].className.includes('warning'), false);
  const buttons = flatten(rows[6].children[0].children[4]).filter(n => n.className === 'planner-entry-toggle');
  const details = flatten(rows[6]).filter(n => n.className === 'planner-entry-notes');
  assert.match(buttons[0].textContent, /Earlier dinner/);
  assert.match(buttons[1].textContent, /Test meal/);
  assert.notEqual(buttons[0].attributes['aria-controls'], buttons[1].attributes['aria-controls']);
  buttons[1].onclick();
  const first = details.find(n => n.id === buttons[0].attributes['aria-controls']);
  const second = details.find(n => n.id === buttons[1].attributes['aria-controls']);
  assert.equal(first.hidden, true);
  assert.equal(second.hidden, false);
  assert.match(text(second), /みそ汁/);
});

test('daily plan warns on unconfirmed prep from today onward without warning on empty planning cells', () => {
  const output = document.createElement('div');
  const events = [
    { id: 1, date: '2027-01-03', kind: 'meal_planning', title: 'Past prep', confirmed: 0 },
    { id: 2, date: '2027-01-04', kind: 'meal_planning', title: 'Chop cabbage', confirmed: 0 },
    { id: 3, date: '2027-01-04', kind: 'meal_planning', title: 'Buy eggs', confirmed: 1 },
    { id: 4, date: '2027-01-05', kind: 'meal_planning', title: 'Make pickles', confirmed: 0 },
  ];
  view().renderPlanner(output, { events, todos: [] }, new Date('2027-01-04T04:00:00Z'), document);
  const cells = flatten(output).filter(n => n.tag === 'tbody').map(n => n.children[0].children[3]);
  const states = cell => cell.children.map(item => [
    item.children[0].textContent, item.className.includes('planner-slot-warning'), item.children[1]?.textContent,
  ]);
  assert.deepEqual(states(cells[5]), [['Past prep', false, '未確定']]);
  assert.deepEqual(states(cells[6]), [['Chop cabbage', true, '未確定'], ['Buy eggs', false, undefined]]);
  assert.deepEqual(states(cells[7]), [['Make pickles', true, '未確定']]);
  assert.equal(cells[8].textContent, '—');
  assert.equal(cells[8].className, '');
});

test('calendar notes keep recipe URLs clickable without swallowing punctuation or interpreting HTML', () => {
  const output = document.createElement('div');
  const urls = ['https://example.com/daikon', 'https://example.com/onion?size=1&unit=whole'];
  const events = [{ kind: 'event', date: '2027-01-03', title: 'Make pickles',
    notes: `大根 (${urls[0]}), 玉ねぎ ${urls[1]}。\n<script> javascript:alert(1)` }];
  view().renderPlanner(output, { events, todos: [] }, new Date('2027-01-03T04:00:00Z'), document);
  const panel = flatten(output).find(n => n.className === 'planner-entry-notes');
  assert.ok(panel);
  assert.equal(panel.hidden, true);
  assert.deepEqual(flatten(panel).filter(n => n.tag === 'a').map(n => [n.href, n.textContent]),
    urls.map(url => [url, url]));
  assert.equal(flatten(panel).some(n => n.tag === 'script'), false);
});

test('today lunch and the weekend work note appear in both saved-slot views', (t) => {
  const db = database(t);
  db.run(fs.readFileSync(path.join(__dirname, 'planner_migrate_v2.sql'), 'utf8'));
  db.run(fs.readFileSync(path.join(__dirname, 'planner_migrate_v3.sql'), 'utf8'));
  db.run("INSERT INTO events (date, kind, title, starts_at_utc, confirmed) VALUES ('2026-12-12', 'lunch', 'そば', '2026-12-12T13:00:00Z', 1)");
  db.run("INSERT INTO events (date, kind, title, confirmed) VALUES ('2026-12-12', 'work_departure', 'Weekend — no work today', 1)");
  const events = view().readPlanner(db).events;
  const output = document.createElement('div');
  // 2026-12-12T14:00:00Z is 11:00 p.m. JST on Dec 12; 15:00Z would already be Dec 13 in Japan.
  view().renderPlanner(output, { events, todos: [] }, new Date('2026-12-12T14:00:00Z'), document);
  const days = flatten(output).filter(n => n.tag === 'tbody');
  assert.equal(days.length, 21);
  const today = days[6];
  const audit = today.children[0].children;
  const eventRows = today.children.filter(row => row.className === 'planner-event-row');
  assert.equal(eventRows.length, 1, 'Saved plans also render in the day timeline');
  const timeline = eventRows[0].children[0].children[0].children; // tr > td > ul > li
  const time = new Intl.DateTimeFormat('ja', { timeZone: 'Asia/Tokyo', hour: 'numeric', minute: '2-digit' }).format(new Date('2026-12-12T13:00:00Z'));
  assert.ok(flatten(audit[2]).some(node => node.textContent === `${time} · そば`));
  assert.ok(flatten(audit[1]).some(node => node.textContent === 'Weekend — no work today'));
  // Only the still-undecided dinner slot warns; decided slots stay quiet.
  assert.equal(audit[1].className, '');
  assert.equal(audit[2].className, '');
  assert.equal(audit[3].className, '');
  assert.equal(audit[4].className, 'planner-slot-warning');
  // Untimed plans sort before timed ones in the timeline.
  assert.deepEqual(timeline.map(n => flatten(n).find(child => child.tag === 'strong').textContent),
    ['Weekend — no work today', 'そば']);
  assert.deepEqual(events.map(e => [e.date, e.kind, e.title, e.starts_at_utc, e.confirmed]), [
    ['2026-12-12', 'lunch', 'そば', '2026-12-12T13:00:00Z', 1],
    ['2026-12-12', 'work_departure', 'Weekend — no work today', null, 1],
  ]);
});

test('daily plan covers today when its date has no saved plans', () => {
  const output = document.createElement('div');
  view().renderPlanner(output, { events: [], todos: [] }, new Date('2026-12-12T14:00:00Z'), document);
  const days = flatten(output).filter(n => n.tag === 'tbody');
  assert.equal(days.length, 21);
  assert.match(days[6].children[0].children[0].textContent, /^今日 · /);
  assert.equal(days[6].children[0].children[2].textContent, '未定');
});

test('daily plan shows 6 muted days, Japan Today, and 14 days ahead with 3 slot states', () => {
  const output = document.createElement('div');
  const events = [
    { date: '2026-12-26', kind: 'dinner', title: 'First visible dinner', confirmed: 0 },
    { date: '2027-01-01', kind: 'work_departure', title: '08:10', confirmed: 1 },
    { date: '2027-01-01', kind: 'dinner', title: '<b>Coop kit</b>', confirmed: 0 },
    { date: '2027-01-15', kind: 'lunch', title: 'Provided by work', confirmed: 1 },
    { date: '2027-01-16', kind: 'dinner', title: 'Outside window', confirmed: 1 },
  ];
  view().renderPlanner(output, { events, todos: [] },
    new Date('2026-12-31T15:00:00Z'), document);
  const daily = output.children[0];
  const header = flatten(daily).find(n => n.tag === 'thead').children[0];
  assert.deepEqual(header.children.map(n => n.textContent), ['日付', '出勤', '昼食', '献立', '夕食']);
  const days = flatten(daily).filter(n => n.tag === 'tbody').map(n => n.children[0]);
  assert.equal(days.length, 21);
  assert.equal(days.filter(n => n.className === 'planner-day-past').length, 6);
  assert.equal(days[5].className, 'planner-day-past');
  assert.equal(days[6].className, 'planner-day-today');
  assert.match(days[6].children[0].textContent, /^今日 · /);
  assert.deepEqual(days.map(n => n.children.length), Array(21).fill(5));
  assert.deepEqual(days[0].children[4].children[0].children.map(n => n.textContent), ['First visible dinner', '未確定']);
  assert.equal(days[0].children[4].children[0].className, 'planner-slot-item');
  assert.ok(flatten(days[5]).some(n => n.textContent === '未定'));
  assert.equal(flatten(days[5]).some(n => n.className === 'planner-slot-warning'), false);
  assert.ok(flatten(days[20].children[2]).some(node => node.textContent === 'Provided by work'));
  const [, work, lunch, planning, dinner] = days[6].children;
  assert.ok(flatten(work).some(node => node.textContent === '08:10'));
  assert.equal(work.className, '');
  assert.equal(lunch.textContent, '未定');
  assert.equal(lunch.className, 'planner-slot-warning');
  assert.equal(planning.className, '');
  assert.equal(dinner.children[0].className, 'planner-slot-item planner-slot-warning');
  assert.deepEqual(dinner.children[0].children.map(n => n.textContent), ['<b>Coop kit</b>', '未確定']);
  assert.equal(flatten(daily).some(n => n.textContent === 'Outside window'), false);
});

test('calendar inlines events on their dates, preserves task labels, and renders database text safely', () => {
  const output = document.createElement('div');
  const events = [
    { id: 1, kind: 'event', title: '<img src=x>', confirmed: 0, date: '2027-01-03', end_date_exclusive: '2027-01-04' },
    { id: 2, kind: 'event', title: 'Booked', confirmed: 1, date: '2027-01-03', end_date_exclusive: '2027-01-05' },
    { id: 3, kind: 'event', title: 'Past idea', confirmed: 0, date: '2027-01-02', end_date_exclusive: '2027-01-03' },
    { id: 4, kind: 'event', title: 'Morning appointment', confirmed: 1, date: '2027-01-03', starts_at_utc: '2027-01-03T00:00:00Z', ends_at_utc: '2027-01-03T01:00:00Z', location: 'Clinic', notes: 'Bring ID' },
  ];
  const todos = [
    { id: 1, title: 'Overdue', difficulty: 'hard', due_date: '2027-01-02' },
    { id: 2, title: 'Done', difficulty: 'low', completed_at_utc: '2027-01-02T00:00:00Z' },
  ];
  view().renderPlanner(output, { events, todos }, new Date('2027-01-03T04:00:00Z'), document);
  assert.equal(output.children.length, 2);
  const [calendar, tasks] = output.children;
  const days = flatten(calendar).filter(n => n.tag === 'tbody');
  assert.equal(days[4].children.length, 1);
  assert.ok(flatten(days[5].children[1]).some(n => n.textContent === 'Past idea'));
  const todayEvents = days[6].children.find(row => row.className === 'planner-event-row');
  assert.equal(todayEvents.children[0].colSpan, 5);
  assert.deepEqual(flatten(todayEvents).filter(n => ['strong', 'button'].includes(n.tag)).map(n => n.textContent),
    ['<img src=x>', 'Booked', 'Morning appointment']);
  const eventText = flatten(todayEvents).map(n => n.textContent);
  const jstTime = date => new Intl.DateTimeFormat('ja', { timeZone: 'Asia/Tokyo', hour: 'numeric', minute: '2-digit' }).format(new Date(date));
  assert.ok(eventText.includes(`${jstTime('2027-01-03T00:00:00Z')} – ${jstTime('2027-01-03T01:00:00Z')}`));
  for (const value of ['予定', 'Clinic']) assert.ok(eventText.includes(value));
  assert.ok(flatten(todayEvents).some(n => n.textContent === 'Bring ID'));
  assert.equal(flatten(calendar).some(n => n.tag === 'img'), false);
  const taskText = flatten(tasks).map(n => n.textContent);
  for (const value of ['高', '低', '完了済み (1)']) assert.ok(taskText.includes(value));
  assert.ok(taskText.some(value => value.startsWith('期限切れ · ')));
});

test('Show later dates appends scheduled dates within the same calendar', () => {
  const output = document.createElement('div');
  const events = [
    { id: 1, kind: 'event', title: 'Later event', confirmed: 1, date: '2027-02-09', end_date_exclusive: '2027-02-10' },
    { id: 2, kind: 'event', title: 'Farther event', confirmed: 0, date: '2027-03-02', end_date_exclusive: '2027-03-03' },
    { kind: 'lunch', date: '2027-02-09', title: 'Cafeteria', confirmed: 1 },
    { kind: 'dinner', date: '2027-03-03', title: 'Meal-only date', confirmed: 1 },
  ];
  view().renderPlanner(output, { events, todos: [] }, new Date('2027-01-03T04:00:00Z'), document);
  const [calendar] = output.children;
  const days = () => flatten(calendar).filter(n => n.tag === 'tbody');
  const button = flatten(calendar).find(n => n.tag === 'button');
  assert.equal(button.textContent, '以降の日付を表示');
  assert.equal(days().length, 21);
  button.onclick();
  assert.equal(days().length, 24);
  const [later, farther, mealOnly] = days().slice(-3);
  assert.ok(flatten(later).some(n => n.textContent === 'Cafeteria'));
  assert.ok(flatten(later).some(n => n.textContent === 'Later event'));
  assert.ok(flatten(farther).some(n => n.textContent === 'Farther event'));
  assert.ok(flatten(mealOnly).some(n => n.textContent === 'Meal-only date'));
  assert.equal(button.hidden, true);
  assert.equal(flatten(output).filter(n => n.tag === 'table').length, 1);
});
