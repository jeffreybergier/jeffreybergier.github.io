'use strict';
const fs = require('node:fs');
const path = require('node:path');

const relativeBlob = 'assets/data/planner.db.enc';
const sqliteMagic = Buffer.from('SQLite format 3\0');
const journalMagic = Buffer.from('d9d505f920a163d7', 'hex');

function isPlainSqlite(header) {
  if (header.subarray(0, sqliteMagic.length).equals(sqliteMagic) || header.subarray(0, 8).equals(journalMagic)) return true;
  const prefix = header.length >= 4 ? header.readUInt32BE(0) : 0;
  return prefix === 0x377f0682 || prefix === 0x377f0683; // SQLite WAL
}
function isSqliteFilename(file) { return /\.(?:db|sqlite[23]?)(?:-(?:journal|wal|shm))?$/i.test(file); }

function validateEnvelope(header, size) {
  // 52 bytes of envelope overhead plus at least one 512-byte SQLite page.
  if (size < 564 || (size - 52) % 512 || !header.subarray(0, 8).equals(Buffer.from('JEFFPLN1'))) {
    throw new Error('Planner database does not match the expected encrypted envelope');
  }
}

function regularFile(file) {
  if (!fs.lstatSync(file).isFile()) throw new Error(`Expected a regular file: ${file}`);
  return fs.readFileSync(file);
}

function scan(root, directory = root) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) { scan(root, file); continue; }
    const relative = path.relative(root, file);
    if (!entry.isFile()) throw new Error(`Unexpected non-regular publish entry: ${relative}`);
    const fd = fs.openSync(file, 'r');
    const header = Buffer.alloc(sqliteMagic.length);
    try { fs.readSync(fd, header, 0, header.length, 0); } finally { fs.closeSync(fd); }
    if (isPlainSqlite(header) || isSqliteFilename(relative)) throw new Error(`Plaintext SQLite or sidecar in publish tree: ${relative}`);
  }
}

function validatePublish(source, site) {
  const blob = regularFile(source);
  validateEnvelope(blob, blob.length);
  if (!site) return;
  if (!fs.lstatSync(site).isDirectory()) throw new Error('Expected a real publish directory');
  scan(site);
  if (!regularFile(path.join(site, relativeBlob)).equals(blob)) {
    throw new Error('Published planner blob does not match the checked source');
  }
}

if (require.main === module) {
  try {
    const [mode, target] = process.argv.slice(2);
    if (process.argv.length !== (mode === '--source-only' ? 3 : 4) || (mode !== '--source-only' && mode !== '--site')) {
      throw new Error('Use --source-only or --site PATH');
    }
    validatePublish(path.join(__dirname, '../source', relativeBlob), target);
    console.log('Planner publish guard passed (format only; no decryption).');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { validatePublish, validateEnvelope, isPlainSqlite, isSqliteFilename };
