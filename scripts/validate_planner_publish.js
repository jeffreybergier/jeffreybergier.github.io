'use strict';
const fs = require('node:fs');
const path = require('node:path');

const relativeBlob = 'assets/data/planner.db.enc';
const sqliteMagic = Buffer.from('SQLite format 3\0');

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
    if (header.equals(sqliteMagic)) throw new Error(`Plaintext SQLite in publish tree: ${relative}`);
  }
}

function validatePublish(source, site) {
  const blob = regularFile(source);
  // The envelope adds 52 bytes to a SQLite database, which is at least one 512-byte page.
  if (blob.length < 564 || (blob.length - 52) % 512 ||
      !blob.subarray(0, 8).equals(Buffer.from('JEFFPLN1'))) {
    throw new Error('Planner database does not match the expected encrypted envelope');
  }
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
module.exports = { validatePublish };
