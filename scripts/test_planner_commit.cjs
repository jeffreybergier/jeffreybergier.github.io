'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { encryptDatabase } = require('./encrypt_planner.js');
const guard = path.join(__dirname, 'validate_planner_commit.js');

test('pre-commit validates the index, rejects renamed SQLite and sidecars, and fails on a missing staged blob', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-commit-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  function git(...args) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  function check(expected, message) {
    const result = spawnSync(process.execPath, [guard], { cwd, encoding: 'utf8' });
    assert.equal(result.status, expected, result.stderr);
    if (message) assert.match(result.stderr, message);
  }
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', '--local', 'core.hooksPath', '.githooks');
  fs.mkdirSync(path.join(cwd, '.githooks'));
  fs.copyFileSync(path.join(__dirname, '../.githooks/pre-commit'), path.join(cwd, '.githooks/pre-commit'));
  fs.chmodSync(path.join(cwd, '.githooks/pre-commit'), 0o755);
  fs.symlinkSync(__dirname, path.join(cwd, 'scripts'), 'dir');
  const blob = 'source/assets/data/planner.db.enc';
  const plain = Buffer.alloc(4096);
  plain.write('SQLite format 3\0');
  const encrypted = encryptDatabase(plain, 'fictional test key');
  fs.mkdirSync(path.join(cwd, path.dirname(blob)), { recursive: true });
  fs.writeFileSync(path.join(cwd, blob), encrypted);
  git('add', '--', blob);
  check(0);
  fs.writeFileSync(path.join(cwd, blob), plain);
  check(0); // only the staged encrypted bytes are about to be committed
  git('add', '--', blob);
  fs.writeFileSync(path.join(cwd, blob), encrypted);
  check(1, /encrypted envelope/); // restoring the working copy doesn't fix the index
  git('add', '--', blob);
  const renamed = 'photo with spaces.png';
  fs.writeFileSync(path.join(cwd, renamed), plain);
  git('add', '--', renamed);
  check(1, /Plaintext SQLite/);
  const commit = spawnSync('git', ['commit', '-m', 'test: reject a plaintext fixture'], { cwd, encoding: 'utf8' });
  assert.notEqual(commit.status, 0);
  assert.match(commit.stderr, /Planner pre-commit guard: Plaintext SQLite/);
  git('rm', '--cached', '--', renamed);
  const sidecar = 'copy.sqlite-wal';
  fs.writeFileSync(path.join(cwd, sidecar), 'unrecognizable WAL header');
  git('add', '--', sidecar);
  check(1, /SQLite/);
  git('rm', '--cached', '--', sidecar);
  git('rm', '--cached', '--', blob);
  check(1, /missing/);
});
