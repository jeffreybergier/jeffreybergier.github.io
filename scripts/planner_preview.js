#!/usr/bin/env node
'use strict';
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { homedir } = require('node:os');
const path = require('node:path');
const assets = path.join(__dirname, '../source/assets');
const initSqlJs = require('../source/assets/js/sql-wasm.js');
const Meals = require('./planner_days.js');
const { mergeLegacyNotes } = require('../source/assets/js/planner-notes.js');
const { calendarWindow } = require('../source/assets/js/planner-view.js');
const { parsePlan, operateMeal, monday, loadPlan } = require('./planner_meal_store.js');
const { upgradeCalendar } = require('./planner_version.js');
const { parseCommand } = require('./planner.js');
const maxCalendarBytes = 1024 * 1024;
const japanToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

function copyCalendar(db, days) {
  const entries = new Map();
  const dates = new Set();
  for (const day of days) {
    if (!day?.ok || !/^\d{4}-\d{2}-\d{2}$/.test(day.date) || dates.has(day.date) || !Array.isArray(day.events) || !day.slots) {
      throw new Error('Use one successful planner-update day JSON response per date.');
    }
    dates.add(day.date);
    for (const entry of [...day.events, ...Object.values(day.slots).flat().filter(Boolean)]) {
      if (!Number.isSafeInteger(entry?.id) || entry.id <= 0 || typeof entry.confirmed !== 'boolean') {
        throw new Error('Calendar copy contains an invalid entry.');
      }
      const values = [entry.id, entry.kind, entry.date, entry.title, entry.location ?? null, mergeLegacyNotes(entry.notes, entry.meal),
        entry.starts_at_utc ?? null, entry.ends_at_utc ?? null, entry.end_date_exclusive ?? null, Number(entry.confirmed)];
      const previous = entries.get(entry.id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(values)) throw new Error('Calendar changed during the copy. Try again.');
      entries.set(entry.id, values);
    }
  }
  // Only calendar fields are copied: no todos, source ciphertext, or passphrase.
  for (const values of entries.values()) db.run(`INSERT INTO events
    (id, kind, date, title, location, notes, starts_at_utc, ends_at_utc, end_date_exclusive, confirmed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, values);
}

async function fixture(wasmBinary, calendar, mealPlans) {
  const SQL = await initSqlJs({ wasmBinary });
  const db = new SQL.Database();
  try {
    const scripts = ['planner_schema', ...(calendar ? [] : ['planner_demo']), 'planner_migrate_v2', 'planner_migrate_v3'];
    for (const script of scripts) db.run(readFileSync(path.join(__dirname, `${script}.sql`), 'utf8'));
    upgradeCalendar(db);
    if (calendar) {
      copyCalendar(db, calendar);
      for (const { date, plan } of mealPlans) operateMeal(db, { action: 'apply', date, plan });
      return db.export();
    }
    const first = Meals.monday(japanToday());
    for (const date of [first, Meals.shift(first, 7)]) {
      const pickles = date === first ? 'みょうが＆キャベツ' : 'きゅうり';
      const plan = parsePlan({ planning: [
        { date: Meals.shift(date, -1), title: `Make tsukemono · ${pickles}`, confirmed: true },
        { date: Meals.shift(date, -1), title: 'Buy eggs from the konbini', confirmed: false },
        { date: Meals.shift(date, -3), title: 'Greenbeans order cutoff', time: '18:00', confirmed: true },
        { date: Meals.shift(date, 1), title: 'Coop delivery', confirmed: true },
      ], dinners: [
        { date, title: 'Dinner out', confirmed: true, time: '19:00' },
        { date: Meals.shift(date, 1), title: '八宝菜', confirmed: true, time: '19:30',
          notes: `漬物: ${pickles}\n味噌汁: 玉ねぎ・ニラ・あさり\nサイド: 冷奴\nBuy eggs from the konbini.` },
        { date: Meals.shift(date, 2), title: 'Leftovers', confirmed: false, notes: '昨日の八宝菜' },
        { date: Meals.shift(date, 3), title: 'Soup night', confirmed: false, notes: '野菜スープ\nBuy tofu.' },
      ] }, date);
      operateMeal(db, { action: 'apply', date, plan });
    }
    return db.export();
  } finally { db.close(); }
}

async function createPreviewServer({ calendar, mealPlans = [] } = {}) {
  const prefix = calendar ? `/private-${randomBytes(24).toString('hex')}` : '';
  const files = new Map();
  function add(route, type, bytes) { files.set(prefix + route, { type, bytes }); }
  function local(name) { return readFileSync(path.join(__dirname, 'planner-preview', name)); }
  const page = local('index.html');
  add('/', 'text/html; charset=utf-8', calendar ? page.toString('utf8')
    .replace('KumaUsa Planner — Test Data', 'KumaUsa Planner — Private Test Copy')
    .replace('TEST DATA</strong> · Local synthetic preview · No real planner data',
      `PRIVATE TEST COPY</strong> · ${mealPlans.length ? 'Calendar and draft meal plans' : 'Local snapshot'} · Not the live planner`) : page);
  add('/preview.js', 'text/javascript; charset=utf-8', local('preview.js'));
  add('/preview.css', 'text/css; charset=utf-8', local('preview.css'));
  for (const name of ['sql-wasm.js', 'planner-notes.js', 'planner-view.js']) {
    add(`/assets/js/${name}`, 'text/javascript; charset=utf-8', readFileSync(path.join(assets, 'js', name)));
  }
  const wasm = readFileSync(path.join(assets, 'js/sql-wasm.wasm'));
  add('/assets/js/sql-wasm.wasm', 'application/wasm', wasm);
  add('/assets/css/planner.css', 'text/css; charset=utf-8', readFileSync(path.join(assets, 'css/planner.css')));
  add('/fixture.sqlite', 'application/octet-stream', await fixture(wasm, calendar, mealPlans));
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; frame-ancestors 'none'; object-src 'none'");
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) { res.writeHead(421).end(); return; }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
    const response = files.get(req.url);
    if (!response) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': response.type });
    res.end(req.method === 'GET' ? response.bytes : undefined);
  });
  server.previewPath = `${prefix}/`;
  return server;
}

function previewOptions(args) {
  const [mode, ...rest] = args;
  if (!mode) return { mealPlans: [] };
  if (!['--calendar-stdin', '--from-planner'].includes(mode)) throw new Error('Use planner-update preview for a private calendar copy.');
  let exportArgs;
  if (mode === '--from-planner') {
    const { first, last } = calendarWindow(japanToday());
    const dates = rest.length && !rest[0].startsWith('--') ? rest.splice(0, 2) : [first, last];
    exportArgs = ['preview-calendar', ...dates];
    parseCommand(exportArgs); // check before starting the credential service
  }
  const mealPlans = [];
  for (let i = 0; i < rest.length; i += 3) {
    if (rest[i] !== '--meal-week' || !rest[i + 2] || !path.isAbsolute(rest[i + 2])) throw new Error('Use --meal-week MONDAY /absolute/plan.json.');
    const date = monday(rest[i + 1]);
    if (mealPlans.some(week => week.date === date)) throw new Error('Provide at most one meal patch for each week.');
    mealPlans.push({ date, plan: loadPlan(rest[i + 2], date) });
  }
  return { mode, exportArgs, mealPlans };
}

function secureCalendar(args) {
  // No plaintext database or passphrase leaves the updater, only the scoped day
  // records. Capture both streams so private service output is never printed.
  const result = spawnSync(path.join(homedir(), '.local/bin/planner-update'), args, {
    encoding: 'utf8', maxBuffer: maxCalendarBytes, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.status === 0) {
    try {
      const response = JSON.parse(result.stdout);
      if (response.ok && Array.isArray(response.days) && response.days.length) return response.days;
    } catch { /* No response contents in the error. */ }
  }
  throw new Error('Could not read the private calendar. Try a smaller range or run planner-update verify.');
}

async function calendarFromStdin() {
  if (process.stdin.isTTY) throw new Error('Use planner-update preview, or supply private day JSON lines on stdin.');
  let length = 0;
  const chunks = [];
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > maxCalendarBytes) throw new Error('Calendar copy exceeds 1 MiB. Choose a smaller date range.');
    chunks.push(chunk);
  }
  try { return Buffer.concat(chunks).toString('utf8').trim().split('\n').map(line => JSON.parse(line)); }
  catch { throw new Error('Calendar copy needs successful planner-update day JSON lines.'); }
}

async function main(args) {
  const { mode, exportArgs, mealPlans } = previewOptions(args);
  const calendar = exportArgs ? secureCalendar(exportArgs) : mode ? await calendarFromStdin() : undefined;
  // No errors from SQLite or JSON containing calendar data should reach logs.
  const server = await createPreviewServer({ calendar, mealPlans }).catch(error => {
    if (calendar) throw new Error('Could not build the private calendar copy from the supplied days.');
    throw error;
  });
  const port = exportArgs ? 0 : calendar ? 9092 : 9091;
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`Planner preview (${calendar ? 'private test copy' : 'fictional data'}): http://127.0.0.1:${server.address().port}${server.previewPath}`));
}
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { createPreviewServer };
