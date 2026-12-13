'use strict';
const { execFileSync, spawn } = require('node:child_process');
const { validateEnvelope, isPlainSqlite, isSqliteFilename } = require('./validate_planner_publish.js');

const expected = 'source/assets/data/planner.db.enc';
const git = args => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const paths = output => output.split('\0').filter(Boolean);

async function prefix(oid) {
  const child = spawn('git', ['cat-file', 'blob', oid], { stdio: ['ignore', 'pipe', 'ignore'] });
  const completion = new Promise(resolve => {
    child.once('error', () => resolve(false));
    child.once('close', code => resolve(code === 0));
  });
  const header = Buffer.alloc(16);
  let length = 0;
  for await (const bytes of child.stdout) {
    if (length < 16) length += bytes.copy(header, length, 0, 16 - length);
  }
  if (!await completion) throw new Error('Could not read a staged Git blob');
  return header.subarray(0, length);
}

async function validateIndex() {
  const index = new Map();
  for (const line of paths(git(['ls-files', '--stage', '-z']))) {
    const tab = line.indexOf('\t');
    const [mode, oid, stage] = line.slice(0, tab).split(' ');
    if (stage !== '0') throw new Error('Resolve staged merge conflicts before validating the planner');
    index.set(line.slice(tab + 1), { mode, oid });
  }
  const blob = index.get(expected);
  if (!blob) throw new Error(`Encrypted planner is missing from the staged index: ${expected}`);
  if (!['100644', '100755'].includes(blob.mode)) throw new Error('Staged planner must be a regular file');
  validateEnvelope(await prefix(blob.oid), Number(git(['cat-file', '-s', blob.oid]).trim()));
  for (const file of paths(git(['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=ACMRT', '-z', '--']))) {
    if (file === expected) continue;
    const entry = index.get(file);
    if (!entry) throw new Error(`Cannot inspect staged path ${JSON.stringify(file)}`);
    if (isSqliteFilename(file) || (entry.mode.startsWith('100') && isPlainSqlite(await prefix(entry.oid)))) {
      throw new Error(`Plaintext SQLite or sidecar staged: ${JSON.stringify(file)}`);
    }
  }
}

if (require.main === module) validateIndex().catch(error => {
  console.error(`Planner pre-commit guard: ${error.message}`);
  process.exitCode = 1;
});
module.exports = { validateIndex };
