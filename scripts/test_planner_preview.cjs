const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createPreviewServer } = require('./planner_preview.js');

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
