#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { PlannerError, fail, slots, validDate, validTime, operate } = require('./planner_store.js');
const { withDatabase } = require('./planner_file.js');
const { monday, loadPlan, operateMeal } = require('./planner_meal_store.js');
const { shift } = require('./planner_days.js');
const HELP = `Planner CLI — explicit dates, 24-hour Japan times (Asia/Tokyo)

planner-update preview [START THROUGH] [--meal-week MONDAY /absolute/plan.json]
planner-update day YYYY-MM-DD
planner-update meal week MONDAY
planner-update meal preview MONDAY /absolute/path/to/plan.json
planner-update meal apply MONDAY /absolute/path/to/plan.json
planner-update slot add YYYY-MM-DD KIND --title TEXT --confirmed|--unconfirmed [OPTIONS]
planner-update slot set YYYY-MM-DD KIND --title TEXT [OPTIONS]  # only if unambiguous
planner-update slot update ID [OPTIONS]
planner-update slot delete ID
planner-update event add YYYY-MM-DD --title TEXT --confirmed|--unconfirmed [OPTIONS]
planner-update event update ID [OPTIONS]
planner-update event delete ID
planner-update todo list [--status all|open|completed]
planner-update todo add --title TEXT [--due YYYY-MM-DD] [--difficulty low|med|hard] [--notes TEXT]
planner-update todo update ID [--title TEXT] [--due YYYY-MM-DD|--clear-due] [--difficulty low|med|hard] [--notes TEXT|--clear-notes]
planner-update todo complete ID
planner-update todo reopen ID
planner-update todo delete ID

KIND: work_departure, lunch, meal_planning, dinner
Legacy slot update/delete DATE KIND works only when exactly one entry matches.
Entry options: --title TEXT, --location TEXT|--clear-location,
  --notes TEXT|--clear-notes, --confirmed|--unconfirmed,
  --time HH:MM|--clear-time, --end-time HH:MM [--end-date YYYY-MM-DD]|--clear-end
Event options: --date YYYY-MM-DD (update only), --as-meal-planning (update only),
  --all-day [--through YYYY-MM-DD], --timed --time HH:MM
--through is the INCLUSIVE last all-day date (defaults to the start date).
Changing --date preserves local times and duration; explicitly override end options if needed.
Use --all-day or --timed to convert event types. Use --clear-end with --clear-time
when an end exists. Omitted fields are preserved. New entries require a title
and explicit confirmation. Existing slot set operations may omit confirmation.
All responses are JSON; no-op changes leave ciphertext untouched.
Advanced maintenance: planner-update verify | edit SQL_FILE | rotate-demo
`;
const entryValues = ['title', 'location', 'notes', 'time', 'end-time', 'end-date'];
const entryFlags = ['clear-location', 'clear-notes', 'clear-time', 'clear-end', 'confirmed', 'unconfirmed'];
const todoValues = ['title', 'notes', 'due', 'difficulty'];
const todoFlags = ['clear-notes', 'clear-due'];

function parseCommand(args) {
  const rest = [...args];
  const group = rest.shift();
  // Internal transport for the loopback preview; not a plaintext DB export.
  if (group === 'preview-calendar') {
    if (rest.length !== 2) fail('Preview needs a start date and inclusive end date.');
    const [start, end] = rest.map(validDate);
    if (end < start || end > shift(start, 30)) fail('Choose a preview range of 1–31 days.');
    const dates = [];
    for (let date = start; date <= end; date = shift(date, 1)) dates.push(date);
    return { group, dates };
  }
  if (group === 'day') {
    if (rest.length !== 1) fail('Usage: planner-update day YYYY-MM-DD');
    return { group, date: validDate(rest[0]), options: {} };
  }
  if (group === 'meal') {
    const [action, day, file] = rest;
    if (!['week', 'preview', 'apply'].includes(action) || rest.length !== (action === 'week' ? 2 : 3) || (file && !path.isAbsolute(file))) {
      fail('Use meal week MONDAY or meal preview|apply MONDAY /absolute/plan.json.');
    }
    const date = monday(day);
    return { group, action, date, plan: action === 'week' ? undefined : loadPlan(file, date) };
  }
  if (!['slot', 'event', 'todo'].includes(group)) fail('Choose day, slot, event, todo, or meal. Use planner-update --help.');
  const action = rest.shift();
  const actions = group === 'slot' ? ['add', 'set', 'update', 'delete'] : group === 'event' ? ['add', 'update', 'delete'] : ['list', 'add', 'update', 'complete', 'reopen', 'delete'];
  if (!actions.includes(action)) fail(`Invalid ${group} action. Use planner-update --help.`);
  const command = { group, action, options: {} };
  const slotByDate = group === 'slot' && (['add', 'set'].includes(action) || rest[0]?.includes('-'));
  if (slotByDate || (group === 'event' && action === 'add')) command.date = validDate(rest.shift() || '');
  if (slotByDate) {
    command.kind = rest.shift();
    if (!slots.includes(command.kind)) fail('Slot kind must be work_departure, lunch, meal_planning, or dinner.');
  } else if (!['add', 'list'].includes(action)) {
    const raw = rest.shift() || '';
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) fail('Use a positive integer entry ID.');
    command.id = Number(raw);
  }
  let values = [], flags = [];
  if (['set', 'add', 'update'].includes(action)) {
    values = group === 'todo' ? todoValues : [...entryValues, ...(group === 'event' ? ['through'] : []),
      ...(action === 'update' && (group === 'event' || !slotByDate) ? ['date'] : [])];
    flags = group === 'todo' ? todoFlags : [...entryFlags, ...(group === 'event' ? ['all-day', 'timed',
      ...(action === 'update' ? ['as-meal-planning'] : [])] : [])];
  } else if (action === 'list') values = ['status'];
  while (rest.length) {
    const token = rest.shift();
    const key = token.startsWith('--') ? token.slice(2) : '';
    if (!values.includes(key) && !flags.includes(key)) fail('Unknown or misplaced option. Use planner-update --help.');
    if (Object.hasOwn(command.options, key)) fail('Do not repeat an option.');
    if (flags.includes(key)) command.options[key] = true;
    else {
      if (!rest.length || rest[0].startsWith('--')) fail('This option requires a value.');
      command.options[key] = rest.shift();
    }
  }
  const o = command.options;
  for (const key of ['date', 'end-date', 'through', 'due']) if (o[key]) validDate(o[key]);
  for (const key of ['time', 'end-time']) if (Object.hasOwn(o, key)) validTime(o[key]);
  for (const key of ['date', 'end-date', 'through', 'due']) if (Object.hasOwn(o, key) && !o[key]) fail('Date values cannot be empty; use a clear option.');
  if (Object.hasOwn(o, 'title') && !o.title.trim()) fail('Title must not be empty.');
  if (['add', 'set'].includes(action) && !Object.hasOwn(o, 'title')) fail('Creating or setting an entry requires --title.');
  if (action === 'add' && group !== 'todo' && !o.confirmed && !o.unconfirmed) fail('New entries require --confirmed or --unconfirmed.');
  if (action === 'update' && !Object.keys(o).length) fail('Specify at least one field to update.');
  for (const [a, b] of [['confirmed', 'unconfirmed'], ['time', 'clear-time'], ['notes', 'clear-notes'], ['location', 'clear-location'], ['due', 'clear-due'], ['end-time', 'clear-end'], ['end-date', 'clear-end'], ['all-day', 'timed']]) {
    if (Object.hasOwn(o, a) && Object.hasOwn(o, b)) fail(`Do not combine --${a} and --${b}.`);
  }
  if (o['all-day'] && ['time', 'end-time', 'end-date', 'clear-time', 'clear-end'].some(key => Object.hasOwn(o, key))) fail('--all-day cannot be combined with time options.');
  if (o.timed && (!o.time || o.through)) fail('--timed requires --time and cannot be combined with --through.');
  if (o.difficulty && !['low', 'med', 'hard'].includes(o.difficulty)) fail('Difficulty must be low, med, or hard.');
  if (o.status && !['all', 'open', 'completed'].includes(o.status)) fail('Status must be all, open, or completed.');
  if (Object.hasOwn(o, 'difficulty') && !o.difficulty) fail('Difficulty must be low, med, or hard.');
  if (Object.hasOwn(o, 'status') && !o.status) fail('Status must be all, open, or completed.');
  return command;
}
async function main(argv) {
  const args = [...argv];
  let file = path.join(__dirname, '../source/assets/data/planner.db.enc');
  if (args[0] === '--file') { args.shift(); file = args.shift(); if (!file) fail('--file requires a path.'); }
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) { process.stdout.write(HELP); return; }
  const check = args[0] === '--check';
  if (check) args.shift();
  const command = parseCommand(args);
  if (check) return;
  if (process.stdin.isTTY) fail('Use the secure planner-update launcher; credentials must arrive on stdin.');
  const passphrase = fs.readFileSync(0);
  try {
    if (!passphrase.length || passphrase.includes(10) || passphrase.includes(13) || passphrase.equals(Buffer.from('planner-demo'))) fail('A valid non-demo single-line passphrase is required.');
    const result = await withDatabase(file, passphrase, db => command.group === 'meal' ? operateMeal(db, command) : operate(db, command));
    process.stdout.write(`${JSON.stringify({ ok: true, ...result })}\n`);
  } finally { passphrase.fill(0); }
}
if (require.main === module) main(process.argv.slice(2)).catch(error => {
  process.stderr.write(`${JSON.stringify({ ok: false, error: error instanceof PlannerError ? error.message : 'Planner operation failed. Check credentials, file access, and database integrity; no internal details were logged.' })}\n`);
  process.exitCode = 1;
});
module.exports = { parseCommand, main };
