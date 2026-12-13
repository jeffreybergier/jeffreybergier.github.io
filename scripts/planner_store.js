'use strict';

const { schemaVersion, upgradeCalendar, supported } = require('./planner_version.js');
const { mergeLegacyNotes } = require('../source/assets/js/planner-notes.js');
class PlannerError extends Error {}
const fail = (message) => { throw new PlannerError(message); };
const slots = ['work_departure', 'lunch', 'meal_planning', 'dinner'];
const own = (object, key) => Object.hasOwn(object, key);

function validDate(value) {
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01' || value > '9998-12-31' ||
      !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) fail('Use a real YYYY-MM-DD date between 1900 and 9998.');
  return value;
}
function validTime(value) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) fail('Use a 24-hour Japan time: HH:MM.');
  return value;
}
const shiftDate = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const instant = (date, time) => new Date(`${date}T${time}:00+09:00`).toISOString().replace('.000Z', 'Z');
const local = (utc) => utc ? new Date(Date.parse(utc) + 9 * 3600000).toISOString() : null;
const localDate = (utc) => local(utc)?.slice(0, 10) || null;
const localTime = (utc) => local(utc)?.slice(11, 16) || null;
function rows(db, sql, params = []) {
  const result = db.exec(sql, params)[0];
  return result ? result.values.map(values => Object.fromEntries(result.columns.map((column, index) => [column, values[index]]))) : [];
}
function present(row, table) {
  if (!row) return null;
  if (table === 'todos') return row;
  const { meal_json, ...entry } = row;
  return { ...entry, notes: mergeLegacyNotes(row.notes, meal_json ? JSON.parse(meal_json) : null), confirmed: Boolean(row.confirmed), time: localTime(row.starts_at_utc),
    end_time: localTime(row.ends_at_utc), end_date: localDate(row.ends_at_utc),
    through: row.end_date_exclusive ? shiftDate(row.end_date_exclusive, -1) : null, timezone: 'Asia/Tokyo' };
}
function required(row) {
  if (!row) fail('Entry not found. Read the day or list to-dos before updating or deleting.');
  return row;
}
function textFields(next, options) {
  for (const field of ['title', 'notes', 'location']) {
    if (own(options, field)) next[field] = options[field];
    if (options[`clear-${field}`]) next[field] = null;
  }
}
function schedule(next, previous, options) {
  const wasAllDay = Boolean(previous?.end_date_exclusive);
  if (options.date) {
    const delta = Date.parse(`${options.date}T00:00:00Z`) - Date.parse(`${next.date}T00:00:00Z`);
    for (const field of ['starts_at_utc', 'ends_at_utc']) {
      if (next[field]) next[field] = new Date(Date.parse(next[field]) + delta).toISOString().replace('.000Z', 'Z');
    }
    if (next.end_date_exclusive) next.end_date_exclusive = shiftDate(next.end_date_exclusive, delta / 86400000);
    next.date = options.date;
  }
  if (options['all-day']) {
    next.starts_at_utc = next.ends_at_utc = null;
    next.end_date_exclusive = shiftDate(options.through || (wasAllDay ? shiftDate(next.end_date_exclusive, -1) : next.date), 1);
  } else {
    if (options.timed) next.end_date_exclusive = null;
    if (wasAllDay && !options.timed && (options.time || options['end-time'] || options['end-date'] || options['clear-time'] || options['clear-end'])) {
      fail('Use --timed with --time to convert an all-day event to a timed event.');
    }
    if (options.time) next.starts_at_utc = instant(next.date, options.time);
    if (options['clear-time']) {
      if (next.ends_at_utc && !options['clear-end']) fail('Use --clear-end with --clear-time when an end time exists.');
      next.starts_at_utc = null;
    }
    if (options['clear-end']) next.ends_at_utc = null;
    if (options['end-time'] || options['end-date']) {
      const time = options['end-time'] || localTime(next.ends_at_utc);
      if (!time) fail('--end-date requires an existing end time or --end-time.');
      next.ends_at_utc = instant(options['end-date'] || localDate(next.ends_at_utc) || next.date, time);
    }
    if (options.through) {
      if (!next.end_date_exclusive) fail('--through requires an all-day event; use --all-day to convert it.');
      next.end_date_exclusive = shiftDate(options.through, 1);
    }
  }
  if (next.end_date_exclusive && next.end_date_exclusive <= next.date) fail('The inclusive --through date must not precede the start date.');
  if (next.starts_at_utc && localDate(next.starts_at_utc) !== next.date) fail('The start time must be on the entry date in Japan.');
  if (next.ends_at_utc && (!next.starts_at_utc || next.ends_at_utc <= next.starts_at_utc)) fail('The end must be later than the start. Use --end-date for an overnight event.');
  if (options.timed && !next.starts_at_utc) fail('--timed requires a start time.');
}
function persist(db, table, previous, next, fields) {
  const changedFields = fields.filter(field => !previous || previous[field] !== next[field]);
  if (!changedFields.length) return { changed: false, entry: present(previous, table) };
  // Table and column names come only from fixed code, never command input.
  if (previous) db.run(`UPDATE ${table} SET ${changedFields.map(field => `${field} = ?`).join(', ')} WHERE id = ?`, [...changedFields.map(field => next[field]), previous.id]);
  else db.run(`INSERT INTO ${table} (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`, fields.map(field => next[field]));
  const id = previous?.id || rows(db, 'SELECT last_insert_rowid() AS id')[0].id;
  const saved = rows(db, `SELECT * FROM ${table} WHERE id = ?`, [id])[0];
  if (!saved || fields.some(field => saved[field] !== next[field])) fail('Saved entry did not match the requested change. Nothing was written.');
  return { changed: true, entry: present(saved, table) };
}
function remove(db, table, row) {
  required(row);
  db.run(`DELETE FROM ${table} WHERE id = ?`, [row.id]);
  if (rows(db, `SELECT id FROM ${table} WHERE id = ?`, [row.id]).length) fail('Delete verification failed. Nothing was written.');
  return { changed: true, entry: present(row, table), deleted: true };
}
const slotOrder = 'starts_at_utc IS NULL, starts_at_utc, id';
function findSlot(db, { date, kind, id }) {
  if (id !== undefined) return rows(db, "SELECT * FROM events WHERE id = ? AND kind <> 'event'", [id])[0];
  const matches = rows(db, 'SELECT * FROM events WHERE date = ? AND kind = ?', [date, kind]);
  if (matches.length > 1) fail('More than one entry has that date and kind. Read the day and use an entry ID.');
  return matches[0];
}
function operate(db, command) {
  const version = schemaVersion(db);
  if (!supported.includes(version)) fail('Unsupported planner schema. Use the documented migration first.');
  const { group, action, date, kind, id, options } = command;
  if (group === 'preview-calendar') {
    return { changed: false, days: command.dates.map(day => ({ ok: true, ...operate(db, { group: 'day', date: day }) })) };
  }
  if (group === 'day') {
    const records = rows(db, `SELECT * FROM events WHERE date <= ? AND
      (date = ? OR end_date_exclusive > ? OR ends_at_utc > ?)
      ORDER BY CASE WHEN end_date_exclusive IS NOT NULL THEN 0 WHEN starts_at_utc IS NULL THEN 1 ELSE 2 END,
      COALESCE(starts_at_utc, date), id`, [date, date, date, instant(date, '00:00')]);
    return { changed: false, date, timezone: 'Asia/Tokyo',
      slots: Object.fromEntries(slots.map(slot => [slot, records.filter(row => row.kind === slot && row.date === date)
        .sort((a, b) => {
          const startA = a.starts_at_utc ?? '\uffff', startB = b.starts_at_utc ?? '\uffff';
          return startA < startB ? -1 : startA > startB ? 1 : a.id - b.id;
        }).map(row => present(row, 'events'))])),
      events: records.filter(row => row.kind === 'event').map(row => present(row, 'events')) };
  }
  if (group === 'todo') {
    if (action === 'list') {
      const status = options.status || 'all';
      return { changed: false, todos: rows(db, `SELECT * FROM todos
        ${status === 'all' ? '' : `WHERE completed_at_utc IS ${status === 'open' ? '' : 'NOT '}NULL`}
        ORDER BY completed_at_utc IS NOT NULL, due_date IS NULL, due_date, id`) };
    }
    const previous = action === 'add' ? null : required(rows(db, 'SELECT * FROM todos WHERE id = ?', [id])[0]);
    if (action === 'delete') return remove(db, 'todos', previous);
    const next = previous ? { ...previous } : { title: options.title, notes: null, due_date: null, difficulty: 'med', completed_at_utc: null };
    textFields(next, options);
    if (options.due) next.due_date = options.due;
    if (options['clear-due']) next.due_date = null;
    if (options.difficulty) next.difficulty = options.difficulty;
    if (action === 'complete' && !next.completed_at_utc) next.completed_at_utc = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    if (action === 'reopen') next.completed_at_utc = null;
    return persist(db, 'todos', previous, next, ['title', 'notes', 'due_date', 'difficulty', 'completed_at_utc']);
  }
  const editingLegacyNotes = (version === 4 || version === 5) && options && (own(options, 'notes') || options['clear-notes']);
  if (editingLegacyNotes || (group === 'slot' && (action === 'add' || (action === 'set' && kind === 'meal_planning'))) || options?.['as-meal-planning']) {
    upgradeCalendar(db);
  }
  const previous = action === 'add' ? null : group === 'slot' ? findSlot(db, command) :
    rows(db, "SELECT * FROM events WHERE id = ? AND kind = 'event'", [id])[0];
  if (action === 'delete') return remove(db, 'events', previous);
  if (action === 'update') required(previous);
  if (!previous && !own(options, 'confirmed') && !own(options, 'unconfirmed')) fail('New entries require --confirmed or --unconfirmed.');
  const next = previous ? { ...previous } : { date, kind: kind || 'event', title: options.title,
    location: null, notes: null, starts_at_utc: null, ends_at_utc: null, end_date_exclusive: null, confirmed: 0 };
  if (options['as-meal-planning']) next.kind = 'meal_planning';
  textFields(next, options);
  if (options.confirmed) next.confirmed = 1;
  if (options.unconfirmed) next.confirmed = 0;
  schedule(next, previous, options);
  return persist(db, 'events', previous, next, ['date', 'kind', 'title', 'location', 'notes', 'starts_at_utc', 'ends_at_utc', 'end_date_exclusive', 'confirmed']);
}

module.exports = { PlannerError, fail, slots, slotOrder, findSlot, validDate, validTime, operate, rows, present };
