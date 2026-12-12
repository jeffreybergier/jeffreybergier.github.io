'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { encryptDatabase, decryptDatabase } = require('./encrypt_planner.js');
const initSqlJs = require('../source/assets/js/sql-wasm.js');

function checkDatabase(db) {
  const rows = db.exec('PRAGMA integrity_check')[0]?.values;
  if (rows?.length !== 1 || rows[0][0] !== 'ok') throw new Error('SQLite integrity check failed');
}
function replaceBlob(file, blob) {
  const staging = fs.mkdtempSync(path.join(path.dirname(file), '.planner-'));
  try {
    const next = path.join(staging, 'planner.db.enc');
    fs.writeFileSync(next, blob, { flag: 'wx', mode: 0o600 });
    fs.renameSync(next, file);
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
}
async function withDatabase(file, passphrase, operation) {
  const plain = decryptDatabase(fs.readFileSync(file), passphrase);
  let db;
  try {
    const SQL = await initSqlJs({ wasmBinary: fs.readFileSync(path.join(__dirname, '../source/assets/js/sql-wasm.wasm')) });
    db = new SQL.Database(plain);
    checkDatabase(db);
    db.run('BEGIN');
    const result = operation(db);
    db.run('COMMIT');
    if (result.changed) {
      checkDatabase(db);
      const updated = db.export();
      let reopened, verified;
      try {
        const blob = encryptDatabase(updated, passphrase);
        verified = decryptDatabase(blob, passphrase);
        reopened = new SQL.Database(verified);
        checkDatabase(reopened);
        replaceBlob(file, blob);
      } finally {
        reopened?.close();
        verified?.fill(0);
        updated.fill(0);
      }
    }
    return result;
  } finally { db?.close(); plain.fill(0); }
}
module.exports = { checkDatabase, replaceBlob, withDatabase };
