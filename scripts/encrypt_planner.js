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
//   tag    16 bytes  AES-GCM auth tag, LAST — WebCrypto takes ciphertext||tag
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
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0');

function deriveKey(passphrase, salt) {
  return crypto.pbkdf2Sync(passphrase, salt, PBKDF2_ITERATIONS, 32, 'sha256');
}

function encryptDatabase(plaintext, passphrase) {
  if (!Buffer.from(plaintext.subarray(0, SQLITE_MAGIC.length)).equals(SQLITE_MAGIC)) {
    throw new Error('Input does not look like a SQLite database');
  }
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv, { authTagLength: TAG_LEN });
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, ciphertext, cipher.getAuthTag()]);
}

function decryptDatabase(blob, passphrase) {
  const saltStart = MAGIC.length;
  const ivStart = saltStart + SALT_LEN;
  const ciphertextStart = ivStart + IV_LEN;
  const tagStart = blob.length - TAG_LEN;
  if (tagStart <= ciphertextStart || !blob.subarray(0, saltStart).equals(MAGIC)) {
    throw new Error('Invalid planner blob header or length');
  }
  const salt = blob.subarray(saltStart, ivStart);
  const iv = blob.subarray(ivStart, ciphertextStart);
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv, { authTagLength: TAG_LEN });
  decipher.setAuthTag(blob.subarray(tagStart));
  return Buffer.concat([decipher.update(blob.subarray(ciphertextStart, tagStart)), decipher.final()]);
}

function encryptFile(inPath, outPath, passphrase) {
  const plaintext = fs.readFileSync(inPath);
  const blob = encryptDatabase(plaintext, passphrase);
  fs.writeFileSync(outPath, blob);
  console.log(`encrypted ${plaintext.length} bytes -> ${outPath} (${blob.length} bytes)`);
}

function main() {
  const [inPath, outPath] = process.argv.slice(2);
  const passphrase = process.env.PLANNER_PASSPHRASE;
  if (!inPath || !outPath || !passphrase) {
    console.error('usage: PLANNER_PASSPHRASE=... node scripts/encrypt_planner.js <in.sqlite> <out.db.enc>');
    process.exit(1);
  }
  encryptFile(inPath, outPath, passphrase);
}

if (require.main === module) main();
module.exports = { encryptFile, encryptDatabase, decryptDatabase };
