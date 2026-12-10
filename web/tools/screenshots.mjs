// Regenerates the screenshots in docs/screenshots/ (English) and
// docs/screenshots/es/ (Spanish) against the simulated TNC.
//
//   cd web
//   npm install --no-save playwright-core
//   node tools/screenshots.mjs            # uses the installed Google Chrome
//   CHROME=/path/to/chrome node tools/screenshots.mjs
//
// Placeholder callsigns (N0CALL-...) and the sample position of the main README
// only: nothing personal ends up in the pictures.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright-core';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(web, 'docs', 'screenshots');
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
};

// A small static server for the page (modules and Web Serial need http://localhost)
const server = http.createServer((req, res) => {
  const file = path.join(web, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(web) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    const index = path.join(file, 'index.html');
    if (file.startsWith(web) && fs.existsSync(index)) {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(fs.readFileSync(index));
    }
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  return res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 860 }, colorScheme: 'light', acceptDownloads: true, locale: 'en-US',
});
const page = await ctx.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message));
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'N0CALL-10' : undefined));

// navigator.serial replaced by the simulator: a wide digi, or a TNC in NEWUSER mode
await page.addInitScript(() => {
  const target = new EventTarget();
  target.requestPort = async () => {
    const { FakeTNC } = await import('/tests/fake-tnc.mjs');
    let f;
    if (sessionStorage.getItem('fake') === 'newuser') {
      f = new FakeTNC({ version: '9.1', intface: 'NEWUSER', mycall: 'N0CALL-10' });
    } else {
      f = new FakeTNC({ version: '9.1', mycall: 'N0CALL-10' });
      Object.assign(f.values, {
        UIDIGI: 'ON WIDE1-1,WIDE3-3,WIDE3-2', UITRACE: 'WIDE,30', MYALIAS: 'CITY', UIDWAIT: 'OFF', HID: 'OFF',
        CD: 'SOFTWARE', UIDUPE: '30', PBBS: '0', MYREMOTE: 'N0CALL-8', RTEXT: 'a long random remote password here',
      });
      Object.assign(f.multi, {
        'LT 1': '!5006.00N/00840.80E#Wide-area Digi', 'LTP 1': 'APN391 VIA WIDE2-1', 'BLT 1': 'EVERY 00:30:00',
      });
    }
    window.__fake = f;
    return f;
  };
  Object.defineProperty(navigator, 'serial', { value: target });
});

const shot = async (name, opts = {}) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(out, name), ...opts });
  console.log('wrote', name);
};
const waitText = (sel, re, timeout = 90000) => page.waitForFunction(
  ([s, r]) => new RegExp(r).test(document.querySelector(s).textContent), [sel, re], { timeout },
);
const connect = async () => {
  await page.click('#connect');
  await waitText('#status', 'baud', 60000);
};

fs.mkdirSync(out, { recursive: true });
await page.goto(base);
await page.evaluate(() => { localStorage.clear(); sessionStorage.setItem('fake', 'newuser'); });
await page.reload();

await connect();
await shot('newuser.png', { clip: { x: 0, y: 0, width: 1280, height: 330 } });
await page.click('#to-terminal');
await page.waitForFunction(() => document.querySelector('#newuser').hidden, null, { timeout: 60000 });
await page.click('#disconnect');
await page.evaluate(() => sessionStorage.setItem('fake', 'wide'));

await connect();
await shot('setup-type.png');

await page.click('#load-tnc');
await waitText('#setup-log', 'Nothing was changed');
await page.click('[data-step="2"]');
await page.fill('[name=remotePass]', 'a long random remote password here');
await page.fill('[name=remotePass2]', 'a long random remote password here');
await shot('setup-station.png', { fullPage: true });

await page.click('[data-step="3"]');
// Beacons 2 to 4: a repeater, an object and a status text near the sample position
await page.selectOption('[name=b2kind]', 'repeater');
await page.selectOption('[name=b2toneType]', 'T');
for (const [k, v] of Object.entries({ b2freq: '439.250', b2offset: '-7600', b2tone: '67', b2range: '30',
  b2lat: '50.11334', b2lon: '8.73276', b2comment: 'Net Wed 20h' })) await page.fill(`[name=${k}]`, v);
await page.selectOption('[name=b3kind]', 'object');
for (const [k, v] of Object.entries({ b3name: 'Clubhouse', b3lat: '50.08691', b3lon: '8.62701',
  b3comment: 'Meets Fridays' })) await page.fill(`[name=${k}]`, v);
await page.click('[data-for=b3symbol]');
await page.click('.sym-list button:has-text("Campground")');
await page.selectOption('[name=b4kind]', 'status');
await page.fill('[name=b4comment]', 'Fill-in digi, 12 V battery');
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(2500); // map tiles
await shot('setup-beacon.png', { fullPage: true });
await page.click('[data-for=symbol]');
await page.waitForTimeout(300);
await page.locator('.sym-dialog').screenshot({ path: path.join(out, 'symbols.png') });
console.log('wrote symbols.png');
await page.keyboard.press('Escape');

await page.click('[data-step="4"]');
await page.check('#gate-ok');
await page.click('#apply');
await waitText('#setup-log', 'Done:');
await shot('setup-review.png', { fullPage: true });

await page.click('[data-step="1"]');
await page.click('text=Personal mailbox (PBBS)');
await page.click('[data-step="2"]');
await page.uncheck('[name=remoteOn]');
await page.fill('[name=pbbsUsers]', '2');
await shot('setup-pbbs.png');
await page.click('[data-step="1"]');
await page.click('text=Wide coverage');

await page.click('[data-tab=terminal]');
await page.click('#term-clear');
for (const p of [
  'N0CALL-9>APDR16,N0CALL-10*,WIDE2-1: <UI>:\r\n=5007.20N/00841.30E[Mobile, 13.8V\r\n',
  'N0CALL-7>APK102,WIDE1-1,WIDE2-1: <UI>:\r\n!5005.90N/00838.10E-Home station\r\n',
  'N0CALL-2>APN391,N0CALL-10*,WIDE2*: <UI>:\r\n!5010.00N/00850.00E#Fill-in Digi\r\n',
  'N0CALL-9>APDR16,N0CALL-10*,WIDE2-1: <UI>:\r\n=5007.40N/00841.60E[Mobile, 13.8V\r\n',
  'N0CALL-5>APMI06,WIDE2-2: <UI>:\r\n@101200z5003.00N/00845.00E_000/000g000t045 Weather\r\n',
]) {
  await page.evaluate((t) => window.__fake.emit(t), p);
  await page.waitForTimeout(120);
}
await page.fill('#term-line', 'MYCALL');
await page.press('#term-line', 'Enter');
await page.waitForTimeout(600);
await shot('terminal.png');

await page.click('[data-tab=tools]');
await page.click('#rc-read');
await waitText('#rc-out', 'MYREMOTE');
const [download] = await Promise.all([page.waitForEvent('download'), page.click('#do-backup')]);
const backupFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kpc3-shots-')), 'example-backup.txt');
await download.saveAs(backupFile);
await page.setInputFiles('#restore-file', backupFile);
await shot('tools.png', { fullPage: true });

// The same page in Spanish, for README.es.md (the logs above stay English)
await page.click('[data-lang=es]');
fs.mkdirSync(path.join(out, 'es'), { recursive: true });
await page.evaluate(() => { document.querySelector('#tools-log').textContent = ''; });
await shot('es/tools.png', { fullPage: true });
await page.click('[data-tab=setup]');
await page.evaluate(() => { document.querySelector('#setup-log-wrap').hidden = true; });
await page.click('[data-step="1"]');
await shot('es/setup-type.png');
await page.click('[data-step="3"]');
await page.waitForTimeout(1500);
await shot('es/setup-beacon.png', { fullPage: true });
await page.click('[data-step="4"]');
await shot('es/setup-review.png', { fullPage: true });

await browser.close();
server.close();
