'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { encryptDatabase, decryptDatabase } = require('./encrypt_planner.js');
const initSqlJs = require('../source/assets/js/sql-wasm.js');

const DEMO = Buffer.from('planner-demo');

function checkDatabase(db) {
  const rows = db.exec('PRAGMA integrity_check')[0]?.values;
  if (rows?.length !== 1 || rows[0][0] !== 'ok') {
    throw new Error('SQLite integrity check failed');
  }
}

function replaceBlob(file, blob) {
  const staging = fs.mkdtempSync(path.join(path.dirname(file), '.planner-'));
  try {
    const next = path.join(staging, 'planner.db.enc');
    fs.writeFileSync(next, blob, { flag: 'wx' });
    fs.renameSync(next, file);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

async function main() {
  const [action, file, sqlFile, ...extra] = process.argv.slice(2);
  if (!['verify', 'rotate-demo', 'edit'].includes(action) || !file || extra.length ||
      (action === 'edit') !== Boolean(sqlFile) || process.stdin.isTTY) {
    console.error('Usage: pipe the passphrase to node scripts/update_planner.js <verify|rotate-demo|edit> <blob> [edit.sql]');
    process.exitCode = 1;
    return;
  }

  const passphrase = fs.readFileSync(0);
  try {
    if (!passphrase.length || passphrase.includes(10) || passphrase.includes(13) || passphrase.equals(DEMO)) {
      console.error('Planner passphrase must be nonempty, single-line, and different from the demo passphrase.');
      process.exitCode = 1;
      return;
    }

    const plain = decryptDatabase(fs.readFileSync(file), action === 'rotate-demo' ? DEMO : passphrase);
    const wasmBinary = fs.readFileSync(path.join(__dirname, '../source/assets/js/sql-wasm.wasm'));
    const SQL = await initSqlJs({ wasmBinary });
    const db = new SQL.Database(plain);
    try {
      checkDatabase(db);
      if (action === 'verify') {
        console.log('Planner ciphertext and SQLite integrity verified.');
        return;
      }
      let updated = plain;
      if (action === 'edit') {
        db.run('BEGIN');
        db.run(fs.readFileSync(sqlFile, 'utf8'));
        db.run('COMMIT');
        checkDatabase(db);
        updated = db.export();
      }
      const blob = encryptDatabase(updated, passphrase);
      const reopened = new SQL.Database(decryptDatabase(blob, passphrase));
      try { checkDatabase(reopened); }
      finally { reopened.close(); }
      replaceBlob(file, blob);
      console.log('Planner ciphertext updated and verified.');
    } finally {
      db.close();
    }
  } finally {
    passphrase.fill(0);
  }
}

main().catch(() => {
  // SQL or library errors may include plaintext. Do not print them in service logs.
  console.error('Planner operation failed. Check the passphrase, encrypted blob, and (for edits) SQL.');
  process.exitCode = 1;
});
