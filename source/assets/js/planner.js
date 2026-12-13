// Client-side decryption and querying of the planner database.
//
// File format produced by scripts/encrypt_planner.js:
//   magic 8 | salt 16 | iv 12 | AES-256-GCM ciphertext | GCM tag 16
// WebCrypto decrypt() takes the ciphertext and tag as one block.
// Key derivation: PBKDF2-HMAC-SHA256, 310000 iterations, 32-byte key.

(function () {
  'use strict';

  const MAGIC = 'JEFFPLN1';
  const PBKDF2_ITERATIONS = 310000;

  const status = document.getElementById('planner-status');
  const { protocol, hostname, href } = window.location;
  const localPreview = protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  if (!window.isSecureContext || (protocol !== 'https:' && !localPreview)) {
    // Refuse to mount the form on HTTP. This is a safety prompt, not a redirect
    // enforced by the server: a modified HTTP response could bypass it.
    const secureUrl = new URL(href);
    secureUrl.protocol = 'https:';
    const link = document.createElement('a');
    link.href = secureUrl.href;
    link.target = '_top';
    link.textContent = 'HTTPSプランナーを開く';
    status.textContent = 'ロック解除には安全なHTTPSページが必要です。';
    status.append(link);
    return;
  }
  const template = document.getElementById('planner-unlock-template');
  template.replaceWith(template.content.cloneNode(true));
  const form = document.getElementById('planner-unlock');
  const input = document.getElementById('planner-passphrase');
  const output = document.getElementById('planner-output');
  status.textContent = 'ロック中。';

  function setStatus(text) {
    status.textContent = text;
  }

  async function decryptBlob(blob, passphrase) {
    const bytes = new Uint8Array(blob);
    if (new TextDecoder().decode(bytes.subarray(0, MAGIC.length)) !== MAGIC) {
      throw new Error('プランナーのデータベースではありません。');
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

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const passphrase = input.value;
    input.disabled = true;
    form.querySelector('button').disabled = true;
    try {
      setStatus('暗号化データベースを取得中…');
      const response = await fetch(window.PLANNER_CONFIG.db, { cache: 'no-cache' });
      if (!response.ok) {
        throw new Error('暗号化データベースを取得できませんでした（HTTP ' + response.status + '）。');
      }
      const blob = await response.arrayBuffer();

      setStatus('復号中…');
      const plain = await decryptBlob(blob, passphrase);

      if (!sqlModule) {
        setStatus('SQLiteを起動中…');
        sqlModule = await initSqlJs({
          locateFile: (file) => window.PLANNER_CONFIG.wasmDir + file,
        });
      }
      const db = new sqlModule.Database(plain);
      try {
        PlannerView.renderPlanner(output, PlannerView.readPlanner(db));
      } finally {
        db.close();
      }
      input.value = '';
      form.hidden = true;
      setStatus('ロック解除済み。');
    } catch (err) {
      output.textContent = '';
      const authFailure = err && err.name === 'OperationError';
      setStatus(authFailure ? 'パスフレーズが正しくないか、ファイルが破損しています。' : 'エラー: ' + err.message);
      input.disabled = false;
      form.querySelector('button').disabled = false;
    }
  });
})();
