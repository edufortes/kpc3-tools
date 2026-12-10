// The two languages hold the same keys, every key the page and the code use
// exists, and the placeholders match.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { setLang, t } from '../js/i18n.js';
import en from '../js/lang/en.js';
import es from '../js/lang/es.js';
import { validate } from '../js/kpc3.js';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(web, f), 'utf8');
const sources = ['js/app.js', 'js/kpc3.js', 'js/tnc.js', 'js/symbols.js'].map(read).join('\n');
const html = read('index.html');

/** Keys of the fixed page text: data-i18n* in index.html and in the markup the code builds. */
function pageKeys() {
  const keys = new Set();
  for (const m of (html + sources).matchAll(/data-i18n(?:-ph|-title|-aria)?="([^"$]+)"/g)) keys.add(m[1]);
  // Built from data: slot kinds and the common symbols
  for (const kind of ['off', 'object', 'repeater', 'status']) keys.add(`kind.${kind}`);
  return keys;
}

/** Keys the code passes to t() as plain strings. */
function codeKeys() {
  const keys = new Set();
  for (const m of sources.matchAll(/\bt\(\s*'([^']+)'/g)) keys.add(m[1]);
  return keys;
}

const vars = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('every key the code uses is in English and Spanish', () => {
  for (const key of codeKeys()) {
    assert.ok(key in en, `missing in en.js: ${key}`);
    assert.ok(key in es, `missing in es.js: ${key}`);
  }
});

test('every key of the page is in Spanish', () => {
  for (const key of pageKeys()) assert.ok(key in es, `missing in es.js: ${key}`);
});

test('Spanish has no key the page and the code do not use', () => {
  const used = new Set([...pageKeys(), ...Object.keys(en)]);
  const common = sources.match(/export const COMMON = \[([\s\S]*?)\n\];/)[1];
  for (const m of common.matchAll(/\['((?:\\.|[^'])+)'/g)) used.add(`sym.${m[1].replace(/\\\\/g, '\\')}`);
  for (const key of Object.keys(es)) assert.ok(used.has(key), `unused key in es.js: ${key}`);
  for (const key of Object.keys(en)) assert.ok(key in es, `in en.js, not in es.js: ${key}`);
});

test('the placeholders are the same in both languages', () => {
  for (const [key, text] of Object.entries(en)) assert.deepEqual(vars(es[key]), vars(text), key);
});

test('messages follow the language', () => {
  try {
    setLang('es');
    assert.equal(t('st.found', { fw: 'KPC3P 9.1', baud: 9600, call: 'N0CALL' }), 'KPC3P 9.1 a 9600 baudios · MYCALL N0CALL');
    assert.match(validate({ mode: 'fillin', call: 'bad call' }).errors.call, /valor no válido/);
    setLang('en');
    assert.match(validate({ mode: 'fillin', call: 'bad call' }).errors.call, /^invalid callsign/);
    assert.equal(t('no.such.key'), 'no.such.key');
  } finally {
    setLang('en');
  }
});
