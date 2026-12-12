'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, test } = require('node:test');
const { encryptDatabase, decryptDatabase } = require('./encrypt_planner.js');
const initSqlJs = require('../source/assets/js/sql-wasm.js');

const passphrase = ' test-only-日本語 ';
const demo = 'planner-demo';
let SQL, sample;
before(async () => {
  SQL = await initSqlJs({ wasmBinary: fs.readFileSync(path.join(__dirname, '../source/assets/js/sql-wasm.wasm')) });
  const db = new SQL.Database();
  db.run("CREATE TABLE hello(value TEXT); INSERT INTO hello VALUES ('hello from qwen4')");
  sample = db.export();
  db.close();
});

function fixture(t, pass) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'planner.db.enc');
  fs.writeFileSync(file, encryptDatabase(sample, pass));
  return file;
}

function run(command, file, pass, sql) {
  const args = [path.join(__dirname, 'update_planner.js'), command, file];
  if (sql !== undefined) {
    const sqlPath = path.join(path.dirname(file), 'edit.sql');
    fs.writeFileSync(sqlPath, sql);
    args.push(sqlPath);
  }
  const result = spawnSync(process.execPath, args, { input: pass, encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

function value(file, pass) {
  const db = new SQL.Database(decryptDatabase(fs.readFileSync(file), pass));
  try { return db.exec('SELECT value FROM hello')[0].values[0][0]; }
  finally { db.close(); }
}

test('fresh ciphertext interoperates with WebCrypto and rejects corrupted blobs', async () => {
  const blob = encryptDatabase(sample, passphrase);
  const second = encryptDatabase(sample, passphrase);
  assert.notDeepEqual(blob.subarray(8, 24), second.subarray(8, 24));
  assert.notDeepEqual(blob.subarray(24, 36), second.subarray(24, 36));
  const keyMaterial = await webcrypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await webcrypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: blob.subarray(8, 24), iterations: 310000, hash: 'SHA-256' },
    keyMaterial, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const plain = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(24, 36) }, key, blob.subarray(36));
  assert.deepEqual(new Uint8Array(plain), sample);
  for (const offset of [0, 8, 24, 36, blob.length - 1]) {
    const changed = Buffer.from(blob);
    changed[offset] ^= 1;
    assert.throws(() => decryptDatabase(changed, passphrase));
  }
  assert.throws(() => decryptDatabase(blob.subarray(0, 40), passphrase));
  assert.throws(() => decryptDatabase(blob, demo));
});

test('rotates only the demo and verifies the replacement without changing it again', (t) => {
  const file = fixture(t, demo);
  assert.equal(run('rotate-demo', file, demo).status, 1);
  assert.equal(run('rotate-demo', file, 'test\npassword').status, 1);
  assert.equal(run('rotate-demo', file, passphrase).status, 0);
  const rotated = fs.readFileSync(file);
  assert.equal(value(file, passphrase), 'hello from qwen4');
  assert.throws(() => decryptDatabase(rotated, demo));
  assert.equal(run('verify', file, passphrase).status, 0);
  assert.equal(run('rotate-demo', file, passphrase).status, 1);
  assert.deepEqual(fs.readFileSync(file), rotated);
});

test('applies SQL, then leaves the last good ciphertext intact on errors', (t) => {
  const file = fixture(t, passphrase);
  assert.equal(run('edit', file, passphrase, "UPDATE hello SET value = 'くま' RETURNING value;").status, 0);
  assert.equal(value(file, passphrase), 'くま');
  const edited = fs.readFileSync(file);
  for (const [pass, sql] of [
    ['', 'DELETE FROM hello;'],
    [demo, 'DELETE FROM hello;'],
    [passphrase, 'DELETE FROM hello; INSERT INTO missing VALUES (1);'],
    [passphrase, 'BEGIN; DELETE FROM hello;'],
  ]) {
    const result = run('edit', file, pass, sql);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /missing|くま|DELETE FROM/);
    assert.deepEqual(fs.readFileSync(file), edited);
  }
});
