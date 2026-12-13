'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { fail, validDate, validTime, operate, rows, present } = require('./planner_store.js');
const Meals = require('../source/assets/js/planner-meals.js');
const migration = path.join(__dirname, 'planner_migrate_v4.sql');
const own = Object.hasOwn;

function monday(value) {
  const date = validDate(value);
  // Gate dates need the preceding week, and dinners need the succeeding six days.
  if (Meals.monday(date) !== date || Meals.shift(date, 6) > '9998-12-31') fail('Use a Monday as the meal week date.');
  return date;
}
function object(value, keys, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${name} must be an object.`);
  if (keys && Object.keys(value).some(key => !keys.includes(key))) fail(`Unknown field in ${name}.`);
  return value;
}
function text(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000 || value.includes('\0')) fail('Meal text must have 1–2000 characters. Use null to clear it.');
  return value.trim();
}
function buyList(value) {
  if (!Array.isArray(value) || value.length > 50) fail('Buy must be a list of up to 50 shopping items.');
  return value.length ? [...new Set(value.map(text))] : null;
}
function dateValue(value) { return validDate(typeof value === 'string' ? value : ''); }
function timeValue(value) { return validTime(typeof value === 'string' ? value : ''); }

function parsePlan(raw, date) {
  object(raw, ['week', 'dinners'], 'meal plan');
  let week;
  if (own(raw, 'week')) {
    week = raw.week === null ? null : {};
    if (week) {
      object(raw.week, ['pickleBatch', 'gates', 'buy', 'notes'], 'weekly plan');
      for (const key of ['pickleBatch', 'notes', 'buy']) if (own(raw.week, key)) {
        const value = raw.week[key];
        week[key] = value === null ? null : key === 'buy' ? buyList(value) : text(value);
      }
      if (own(raw.week, 'gates')) {
        if (raw.week.gates === null) week.gates = null;
        else week.gates = Object.fromEntries(Object.entries(object(raw.week.gates, Object.keys(Meals.labels), 'gates')).map(([key, gate]) => {
          if (gate === null || gate === 'default') return [key, gate];
          object(gate, ['date', 'time'], 'gate');
          const value = { date: dateValue(gate.date) };
          if (own(gate, 'time')) { timeValue(gate.time); value.time = gate.time; }
          return [key, value];
        }));
      }
    }
  }
  const dinners = {};
  if (own(raw, 'dinners')) for (const [day, update] of Object.entries(object(raw.dinners, null, 'dinners'))) {
    dateValue(day);
    if (day < date || day > Meals.shift(date, 6)) fail('Dinner date must be in the selected week.');
    object(update, ['dinner', 'details'], 'dinner update');
    const entry = {};
    if (own(update, 'dinner')) {
      const dinner = object(update.dinner, ['title', 'time', 'confirmed'], 'dinner');
      entry.dinner = {};
      if (own(dinner, 'title')) entry.dinner.title = text(dinner.title);
      if (own(dinner, 'time')) {
        if (dinner.time === null) entry.dinner['clear-time'] = entry.dinner['clear-end'] = true;
        else { timeValue(dinner.time); entry.dinner.time = dinner.time; }
      }
      if (own(dinner, 'confirmed')) {
        if (typeof dinner.confirmed !== 'boolean') fail('Dinner confirmed must be true or false.');
        entry.dinner[dinner.confirmed ? 'confirmed' : 'unconfirmed'] = true;
      }
    }
    if (own(update, 'details')) {
      entry.details = update.details === null ? null : Object.fromEntries(
        Object.entries(object(update.details, Object.keys(Meals.fields), 'meal details')).map(([key, value]) => {
          if (value === null) return [key, null];
          if (key === 'status' && (typeof value !== 'string' || !own(Meals.statuses, value))) fail('Meal status must be planned, eaten, or skipped.');
          if (key === 'buy') return [key, buyList(value)];
          return [key, text(value)];
        }));
    }
    dinners[day] = entry;
  }
  return { week, dinners };
}

function loadPlan(file, date) {
  // The path is the only plan argument passed across the launcher boundary.
  // Never log the JSON, parser diagnostics, or the contents of a failed file.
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
function weekRow(db, date) { return rows(db, 'SELECT plan_json FROM meal_weeks WHERE monday = ?', [date])[0]; }
function dinnerRow(db, date) { return rows(db, "SELECT * FROM events WHERE date = ? AND kind = 'dinner'", [date])[0]; }
function readWeek(db, date, version) {
  const settings = JSON.parse(version === 4 ? weekRow(db, date)?.plan_json ?? '{}' : '{}');
  const dinnerRows = rows(db, "SELECT * FROM events WHERE kind = 'dinner' AND date BETWEEN ? AND ? ORDER BY date", [date, Meals.shift(date, 6)]);
  const dinners = Object.fromEntries(dinnerRows.map(row => [row.date, { dinner: present(row, 'events'), details: JSON.parse(row.meal_json ?? 'null') }]));
  return { monday: date, timezone: 'Asia/Tokyo', settings, gates: Meals.gates(date, settings.gates), dinners,
    shopping: Meals.shopping([settings, ...Object.values(dinners).map(entry => entry.details)]) };
}
function merge(existing, patch) {
  if (patch === null) return {};
  const next = { ...existing };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}
const jsonOrNull = value => Object.keys(value).length ? JSON.stringify(value) : null;

function writeWeek(db, date, patch) {
  const before = weekRow(db, date)?.plan_json ?? null;
  const existing = JSON.parse(before ?? '{}');
  const next = merge(existing, patch);
  if (patch?.gates) {
    const gates = { ...existing.gates };
    for (const [key, gate] of Object.entries(patch.gates)) {
      if (gate === 'default') delete gates[key];
      else gates[key] = gate;
    }
    if (Object.keys(gates).length) next.gates = gates; else delete next.gates;
  }
  const after = jsonOrNull(next);
  if (before === after) return false;
  if (after === null) db.run('DELETE FROM meal_weeks WHERE monday = ?', [date]);
  else db.run('INSERT INTO meal_weeks VALUES (?, ?) ON CONFLICT(monday) DO UPDATE SET plan_json = excluded.plan_json', [date, after]);
  if ((weekRow(db, date)?.plan_json ?? null) !== after) fail('Saved week did not match the requested change.');
  return true;
}
function writeDinner(db, day, patch) {
  let row = dinnerRow(db, day);
  let changed = false;
  if (patch.dinner && Object.keys(patch.dinner).length) {
    if (!row && !patch.dinner.title) fail('A new dinner needs a title and explicit confirmation.');
    changed = operate(db, { group: 'slot', action: row ? 'update' : 'set', kind: 'dinner', date: day, options: patch.dinner }).changed;
    row = dinnerRow(db, day);
  }
  if (!own(patch, 'details')) return changed;
  if (!row) fail('Meal details require an existing dinner or a new dinner in the same patch.');
  const before = row.meal_json;
  const after = jsonOrNull(merge(JSON.parse(before ?? '{}'), patch.details));
  if (before === after) return changed;
  db.run('UPDATE events SET meal_json = ? WHERE id = ?', [after, row.id]);
  if (dinnerRow(db, day)?.meal_json !== after) fail('Saved meal did not match the requested change.');
  return true;
}
function operateMeal(db, { action, date, plan }) {
  const version = rows(db, 'PRAGMA user_version')[0]?.user_version;
  if (![3, 4].includes(version)) fail('Meals require planner schema V3 or V4.');
  if (action === 'week') return { changed: false, week: readWeek(db, date, version) };
  db.run('SAVEPOINT meal_batch');
  try {
    if (version === 3) db.run(fs.readFileSync(migration, 'utf8'));
    let changed = plan.week === undefined ? false : writeWeek(db, date, plan.week);
    for (const [day, patch] of Object.entries(plan.dinners)) if (writeDinner(db, day, patch)) changed = true;
    const week = readWeek(db, date, 4);
    if (action === 'preview' || !changed) db.run('ROLLBACK TO meal_batch');
    db.run('RELEASE meal_batch');
    return action === 'preview' ? { changed: false, wouldChange: changed, week } : { changed, week };
  } catch (error) {
    db.run('ROLLBACK TO meal_batch; RELEASE meal_batch');
    throw error;
  }
}
module.exports = { monday, loadPlan, parsePlan, operateMeal };
