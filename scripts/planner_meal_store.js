'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { fail, validDate, validTime, operate, rows, present, slotOrder, findSlot } = require('./planner_store.js');
const { schemaVersion, upgradeCalendar, supported } = require('./planner_version.js');
const Meals = require('./planner_days.js');
const own = Object.hasOwn;

function monday(value) {
  const date = validDate(value);
  if (Meals.monday(date) !== date || Meals.shift(date, 6) > '9998-12-31') fail('Use a Monday as the meal week date.');
  return date;
}
function object(value, keys, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${name} must be an object.`);
  if (Object.keys(value).some(key => !keys.includes(key))) fail(`Unknown field in ${name}.`);
  return value;
}
function list(value, name) {
  if (!Array.isArray(value) || value.length > 100) fail(`${name} must be an array of up to 100 entries.`);
  return value;
}
function text(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000 || value.includes('\0')) fail('Meal text must have 1–2000 characters. Use null to clear it.');
  return value.trim();
}
function dateValue(value) { return validDate(typeof value === 'string' ? value : ''); }
function entryId(value) {
  if (!Number.isSafeInteger(value) || value < 1) fail('Meal entry ID must be a positive integer.');
  return value;
}
function slotOptions(entry) {
  const options = {};
  if (own(entry, 'title')) options.title = text(entry.title);
  if (own(entry, 'time')) {
    if (entry.time === null) options['clear-time'] = options['clear-end'] = true;
    else options.time = validTime(typeof entry.time === 'string' ? entry.time : '');
  }
  if (own(entry, 'confirmed')) {
    if (typeof entry.confirmed !== 'boolean') fail('Entry confirmed must be true or false.');
    options[entry.confirmed ? 'confirmed' : 'unconfirmed'] = true;
  }
  if (own(entry, 'notes')) {
    if (entry.notes === null) options['clear-notes'] = true;
    else options.notes = text(entry.notes);
  }
  return options;
}
function parsePlan(raw, monday) {
  object(raw, ['planning', 'dinners'], 'meal plan');
  const last = Meals.shift(monday, 6);
  function parseEntries(key, first) {
    if (!own(raw, key)) return [];
    return list(raw[key], key).map(item => {
      object(item, ['id', 'date', 'title', 'time', 'confirmed', 'notes'], `${key} entry`);
      const date = dateValue(item.date);
      if (date < first || date > last) fail(`${key} dates must be within the allowed week range.`);
      const id = own(item, 'id') ? entryId(item.id) : undefined;
      const options = slotOptions(item);
      if (key === 'planning' && !id && (!options.title || !own(item, 'confirmed'))) {
        fail('New planning entries need a title and explicit confirmation.');
      }
      return { date, id, options };
    });
  }
  return { planning: parseEntries('planning', Meals.shift(monday, -7)), dinners: parseEntries('dinners', monday) };
}

function loadPlan(file, date) {
  let raw;
  try {
    const real = fs.realpathSync(file);
    const repo = fs.realpathSync(path.join(__dirname, '..'));
    const stat = fs.statSync(real);
    if (real === repo || real.startsWith(repo + path.sep) || !stat.isFile() || stat.size > 128 * 1024) throw new Error();
    raw = JSON.parse(fs.readFileSync(real, 'utf8'));
  } catch { fail('Use a valid JSON plan file (at most 128 KiB) outside the planner checkout.'); }
  return parsePlan(raw, date);
}
function readWeek(db, date) {
  const entries = rows(db, `SELECT * FROM events WHERE kind IN ('dinner', 'meal_planning') AND date BETWEEN ? AND ?
    ORDER BY date, ${slotOrder}`, [date, Meals.shift(date, 6)]);
  return { monday: date, timezone: 'Asia/Tokyo',
    dinners: entries.filter(row => row.kind === 'dinner').map(row => present(row, 'events')),
    planning: entries.filter(row => row.kind === 'meal_planning').map(row => present(row, 'events')) };
}
function writePlanning(db, { date, id, options }) {
  if (id !== undefined) {
    const row = rows(db, 'SELECT * FROM events WHERE id = ?', [id])[0];
    if (!row || !['event', 'meal_planning'].includes(row.kind) || row.date !== date) fail('Planning ID must refer to a planning or ordinary event on that date.');
    return row.kind === 'event'
      ? operate(db, { group: 'event', action: 'update', id, options: { ...options, 'as-meal-planning': true } })
      : operate(db, { group: 'slot', action: 'update', id, options });
  }
  const matches = rows(db, "SELECT id FROM events WHERE kind = 'meal_planning' AND date = ? AND title = ?", [date, options.title]);
  if (matches.length > 1) fail('More than one planning entry has that date and title. Use an entry ID.');
  return matches.length
    ? operate(db, { group: 'slot', action: 'update', id: matches[0].id, options })
    : operate(db, { group: 'slot', action: 'add', date, kind: 'meal_planning', options });
}
function writeDinner(db, { date, id, options }) {
  const row = findSlot(db, { date, kind: 'dinner', id });
  if (id !== undefined && (!row || row.kind !== 'dinner' || row.date !== date)) fail('Dinner ID must refer to a dinner on that date.');
  if (!row && !options.title) fail('Dinner notes need an existing dinner or a new title and explicit confirmation.');
  return operate(db, { group: 'slot', action: row ? 'update' : 'add', id: row?.id, kind: 'dinner', date, options }).changed;
}
function operateMeal(db, { action, date, plan }) {
  if (!supported.includes(schemaVersion(db))) fail('Unsupported planner schema.');
  if (action === 'week') return { changed: false, week: readWeek(db, date) };
  db.run('SAVEPOINT meal_batch');
  try {
    upgradeCalendar(db);
    const planning = plan.planning.map(item => writePlanning(db, item));
    let changed = planning.some(result => result.changed);
    for (const item of plan.dinners) if (writeDinner(db, item)) changed = true;
    const week = readWeek(db, date);
    const planningEntries = planning.map(result => result.entry);
    if (action === 'preview' || !changed) db.run('ROLLBACK TO meal_batch');
    db.run('RELEASE meal_batch');
    return { changed: action === 'apply' && changed, ...(action === 'preview' ? { wouldChange: changed } : {}), week, planningEntries };
  } catch (error) {
    db.run('ROLLBACK TO meal_batch; RELEASE meal_batch');
    throw error;
  }
}
module.exports = { monday, loadPlan, parsePlan, operateMeal };
