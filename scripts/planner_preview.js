#!/usr/bin/env node
'use strict';
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const path = require('node:path');
const assets = path.join(__dirname, '../source/assets');
const initSqlJs = require('../source/assets/js/sql-wasm.js');
const Meals = require('../source/assets/js/planner-meals.js');
const { parsePlan, operateMeal } = require('./planner_meal_store.js');

async function fixture(wasmBinary) {
  const SQL = await initSqlJs({ wasmBinary });
  const db = new SQL.Database();
  try {
    for (const script of ['planner_schema', 'planner_demo', 'planner_migrate_v2', 'planner_migrate_v3']) {
      db.run(readFileSync(path.join(__dirname, `${script}.sql`), 'utf8'));
    }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const first = Meals.monday(today);
    for (const date of [first, Meals.shift(first, 7)]) {
      const plan = parsePlan({ week: { pickleBatch: date === first ? 'みょうが＆キャベツ' : 'きゅうり', gates: {
        greenbeans: { date: Meals.shift(date, -3), time: '18:00' },
      } }, dinners: {
        [date]: { dinner: { title: 'Dinner out', confirmed: true, time: '19:00' } },
        [Meals.shift(date, 1)]: { dinner: { title: '八宝菜', confirmed: true, time: '19:30' }, details: {
          pickles: date === first ? 'みょうが＆キャベツ' : 'きゅうり', soup: '玉ねぎ・ニラ・あさり', side: '冷奴', main: '八宝菜',
          buy: ['Eggs from the konbini'], status: 'planned',
        } },
        [Meals.shift(date, 2)]: { dinner: { title: 'Leftovers', confirmed: false }, details: { main: '昨日の八宝菜', status: 'planned' } },
        [Meals.shift(date, 3)]: { dinner: { title: 'Soup night', confirmed: false }, details: { soup: '野菜スープ', buy: ['Tofu'] } },
      } }, date);
      operateMeal(db, { action: 'apply', date, plan });
    }
    return db.export();
  } finally { db.close(); }
}

async function createPreviewServer() {
  const files = new Map();
  function add(route, type, bytes) { files.set(route, { type, bytes }); }
  function local(name) { return readFileSync(path.join(__dirname, 'planner-preview', name)); }
  add('/', 'text/html; charset=utf-8', local('index.html'));
  add('/preview.js', 'text/javascript; charset=utf-8', local('preview.js'));
  add('/preview.css', 'text/css; charset=utf-8', local('preview.css'));
  for (const name of ['sql-wasm.js', 'planner-meals.js', 'planner-view.js']) {
    add(`/assets/js/${name}`, 'text/javascript; charset=utf-8', readFileSync(path.join(assets, 'js', name)));
  }
  const wasm = readFileSync(path.join(assets, 'js/sql-wasm.wasm'));
  add('/assets/js/sql-wasm.wasm', 'application/wasm', wasm);
  add('/assets/css/planner.css', 'text/css; charset=utf-8', readFileSync(path.join(assets, 'css/planner.css')));
  add('/fixture.sqlite', 'application/octet-stream', await fixture(wasm));
  return createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; frame-ancestors 'none'; object-src 'none'");
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) { res.writeHead(421).end(); return; }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
    const response = files.get(req.url);
    if (!response) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': response.type });
    res.end(req.method === 'GET' ? response.bytes : undefined);
  });
}
if (require.main === module) createPreviewServer().then(server => {
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  server.listen(9091, '127.0.0.1', () => console.log('Planner preview (fictional data): http://127.0.0.1:9091/'));
}).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { createPreviewServer };
