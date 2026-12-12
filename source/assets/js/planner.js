// Client-side decryption and querying of the planner database.
//
// File format produced by scripts/encrypt_planner.js:
//   magic 8 | salt 16 | iv 12 | AES-256-GCM ciphertext | GCM tag 16
// (the tag trails the ciphertext; WebCrypto decrypt() takes them as one
// block and does not get a separate `tag` property — that property is
// not reliably supported across engines)
// Key derivation: PBKDF2-HMAC-SHA256, 310000 iterations, 32-byte key.

(function () {
  'use strict';

  const MAGIC = 'JEFFPLN1';
  const PBKDF2_ITERATIONS = 310000;

  const form = document.getElementById('planner-unlock');
  const input = document.getElementById('planner-passphrase');
  const status = document.getElementById('planner-status');
  const output = document.getElementById('planner-output');

  function setStatus(text) {
    status.textContent = text;
  }

  async function decryptBlob(blob, passphrase) {
    const bytes = new Uint8Array(blob);
    if (new TextDecoder().decode(bytes.subarray(0, MAGIC.length)) !== MAGIC) {
      throw new Error('Not a planner database (bad magic).');
    }
    const salt = bytes.slice(8, 24);
    const iv = bytes.slice(24, 36);
    // Everything after the IV is ciphertext||tag, which is exactly what
    // decrypt() expects when no separate tag property is given.
    const ciphertextWithTag = bytes.slice(36);

    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(passphrase),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    // Throws on wrong passphrase (GCM auth tag mismatch).
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertextWithTag
    );
    return new Uint8Array(plain);
  }

  let sqlModule = null;

  function render(sqliteDb) {
    output.textContent = '';
    const tables = sqliteDb.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    );
    if (!tables.length) {
      output.textContent = 'Database opened, but it has no tables.';
      return;
    }
    for (const table of tables[0].values) {
      const name = table[0];
      const rows = sqliteDb.exec(
        'SELECT * FROM "' + name.replace(/"/g, '""') + '"'
      );
      const section = document.createElement('section');
      const h2 = document.createElement('h2');
      h2.textContent = name;
      section.appendChild(h2);
      const ul = document.createElement('ul');
      if (rows.length) {
        for (const row of rows[0].values) {
          const li = document.createElement('li');
          li.textContent = row.map((v) => String(v)).join(' | ');
          ul.appendChild(li);
        }
      } else {
        const li = document.createElement('li');
        li.textContent = '(no rows)';
        ul.appendChild(li);
      }
      section.appendChild(ul);
      output.appendChild(section);
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const passphrase = input.value;
    input.disabled = true;
    form.querySelector('button').disabled = true;
    try {
      setStatus('Fetching encrypted database…');
      const response = await fetch(window.PLANNER_CONFIG.db, { cache: 'no-cache' });
      if (!response.ok) {
        throw new Error('Could not fetch the encrypted database (HTTP ' + response.status + ').');
      }
      const blob = await response.arrayBuffer();

      setStatus('Decrypting…');
      const plain = await decryptBlob(blob, passphrase);

      if (!sqlModule) {
        setStatus('Starting SQLite…');
        sqlModule = await initSqlJs({
          locateFile: (file) => window.PLANNER_CONFIG.wasmDir + file,
        });
      }
      const db = new sqlModule.Database(plain);
      setStatus('Unlocked.');
      render(db);
      db.close();
    } catch (err) {
      const wrongPassword =
        err && err.name === 'OperationError'; // AES-GCM auth failure
      setStatus(wrongPassword ? 'Wrong passphrase.' : 'Error: ' + err.message);
      input.disabled = false;
      form.querySelector('button').disabled = false;
    }
  });
})();
