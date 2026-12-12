#!/usr/bin/env node
// Encrypts the plaintext planner SQLite database into the ciphertext blob
// committed to source/assets/data/planner.db.enc and read by
// source/unlisted/planner.html.
//
// File format (all big-endian, no padding):
//   magic   8 bytes  "JEFFPLN1"
//   salt   16 bytes  random, PBKDF2 salt
//   iv     12 bytes  random, AES-GCM nonce
//   ct      n bytes  AES-256-GCM ciphertext of the whole SQLite file
//   tag    16 bytes  AES-GCM auth tag, LAST — WebCrypto's decrypt() wants
//                    ciphertext||tag as one trailing block (the `tag`
//                    algorithm property is not universally supported)
//
// Key derivation: PBKDF2-HMAC-SHA256(passphrase, salt, 310000 iters, 32 bytes)
//
// Usage:
//   PLANNER_PASSPHRASE='...' node scripts/encrypt_planner.js <in.sqlite> <out.db.enc>
//
// The plaintext database must never be committed. Keep it outside the repo
// (e.g. in an encrypted folder or pass it in from /tmp).

'use strict';
const crypto = require('crypto');
const fs = require('fs');

const MAGIC = Buffer.from('JEFFPLN1');
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const PBKDF2_ITERATIONS = 310000;

function encryptFile(inPath, outPath, passphrase) {
  const plaintext = fs.readFileSync(inPath);
  if (plaintext.subarray(0, 15).toString() !== 'SQLite format 3') {
    throw new Error(`${inPath} does not look like a SQLite database`);
  }
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = crypto.pbkdf2Sync(passphrase, salt, PBKDF2_ITERATIONS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const out = Buffer.concat([MAGIC, salt, iv, ciphertext, cipher.getAuthTag()]);
  fs.writeFileSync(outPath, out);
  console.log(`encrypted ${plaintext.length} bytes -> ${outPath} (${out.length} bytes)`);
}

function main() {
  const [inPath, outPath, passphraseArg] = process.argv.slice(2);
  const passphrase = passphraseArg || process.env.PLANNER_PASSPHRASE;
  if (!inPath || !outPath || !passphrase) {
    console.error('usage: PLANNER_PASSPHRASE=... node scripts/encrypt_planner.js <in.sqlite> <out.db.enc>');
    process.exit(1);
  }
  encryptFile(inPath, outPath, passphrase);
}

if (require.main === module) main();
module.exports = { encryptFile, MAGIC, SALT_LEN, IV_LEN, TAG_LEN, PBKDF2_ITERATIONS };
