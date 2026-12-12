'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../source/assets/js/planner.js'), 'utf8');
const page = fs.readFileSync(path.join(__dirname, '../source/unlisted/planner.html'), 'utf8');

function boot(href, isSecureContext) {
  let mounted = false;
  let canSubmit = false;
  const status = { textContent: '', append(link) { this.link = link; } };
  const template = { content: { cloneNode: () => ({}) }, replaceWith() { mounted = true; } };
  const form = { addEventListener(type) { assert.equal(type, 'submit'); canSubmit = true; } };
  const elements = { 'planner-status': status, 'planner-unlock-template': template,
    'planner-unlock': form, 'planner-passphrase': {}, 'planner-output': {} };
  const document = {
    getElementById(id) {
      if (id === 'planner-unlock' || id === 'planner-passphrase') assert.ok(mounted, 'password controls must not be active before mounting');
      return elements[id];
    },
    createElement(tag) { assert.equal(tag, 'a'); return {}; },
  };
  vm.runInNewContext(source, { document, URL, window: { location: new URL(href), isSecureContext } });
  return { mounted, canSubmit, status };
}

test('the password form is inert in the initial HTML', () => {
  assert.match(page, /<template id="planner-unlock-template">\s*<form[^>]*>[\s\S]*<input type="password"[^>]*>[\s\S]*<\/form>\s*<\/template>/);
  assert.equal(page.match(/type="password"/g)?.length, 1);
});

test('public HTTP offers an HTTPS link instead of mounting the form', () => {
  const { mounted, canSubmit, status } = boot('http://jeffburg.com/unlisted/planner.html?preview=1', false);
  assert.equal(mounted, false);
  assert.equal(canSubmit, false);
  assert.match(status.textContent, /HTTPS/);
  assert.equal(status.link.href, 'https://jeffburg.com/unlisted/planner.html?preview=1');
  assert.equal(status.link.target, '_top');
});

test('HTTPS inside an insecure context cannot mount the form', () => {
  assert.equal(boot('https://jeffburg.com/unlisted/planner.html', false).mounted, false);
});

test('secure HTTPS and loopback development mount the unlock form', () => {
  for (const url of ['https://jeffburg.com/unlisted/planner.html', 'http://localhost:9090/', 'http://127.0.0.1:9090/', 'http://[::1]:9090/']) {
    const { mounted, canSubmit, status } = boot(url, true);
    assert.ok(mounted && canSubmit, url);
    assert.equal(status.textContent, 'Locked.');
  }
  assert.equal(boot('http://localhost:9090/', false).mounted, false);
  assert.equal(boot('http://jeffburg.com/unlisted/planner.html', true).mounted, false);
});
