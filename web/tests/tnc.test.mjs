// Runs the serial protocol code against the simulated TNC in fake-tnc.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readBackup, validate } from '../js/kpc3.js';
import {
  CallsignPromptError, NewuserError, SerialLine, TNC, backup, beaconOnly, readSettings, remoteControl, restore, setup,
  transmitBeacon,
} from '../js/tnc.js';
import { FakeTNC } from './fake-tnc.mjs';

function connect(fake) {
  const line = new SerialLine(fake);
  const log = [];
  return { line, log, tnc: new TNC(line, (m) => log.push(m)) };
}

test('finds a TNC at another baud and reads a command', async () => {
  const fake = new FakeTNC({ baud: 4800 });
  const { line, tnc } = connect(fake);
  assert.equal(await tnc.find(9600), 4800);
  assert.equal(await tnc.cmd('MYCALL'), 'MYCALL N0CALL-10');
  await assert.rejects(tnc.cmd('BOGUS'), /rejected/);
  await line.close();
});

test('leaves KISS mode', async () => {
  const fake = new FakeTNC({ state: 'kiss' });
  const { line, tnc } = connect(fake);
  await tnc.find(9600);
  assert.equal(fake.state, 'prompt');
  await line.close();
});

test('detect reads version and MYCALL', async () => {
  const { line, tnc } = connect(new FakeTNC({ version: '9.0N' }));
  await tnc.find(9600);
  const { fw, mycall } = await tnc.detect();
  assert.equal(fw.version, '9.0N');
  assert.equal(fw.tocall, 'APN390');
  assert.equal(mycall, 'N0CALL-10');
  assert.ok(fw.params.has('UISSID'));
  await line.close();
});

test('full fill-in setup from NEWUSER mode on 8.3', { timeout: 60000 }, async () => {
  const fake = new FakeTNC({ version: '8.3', intface: 'NEWUSER' });
  const { line, tnc, log } = connect(fake);
  const { cfg, errors } = validate({ call: 'LU0ABC-10', beacon: true, lat: -41.13, lon: -71.31 });
  assert.deepEqual(errors, {});
  await setup(tnc, cfg, 9600);
  assert.equal(fake.values.MYCALL, 'LU0ABC-10');
  assert.equal(fake.values.UIDIGI, 'ON WIDE1-1');
  assert.equal(fake.values.XMITOK, 'ON');
  assert.equal(fake.multi['LTP 1'], 'APN383 VIA WIDE2-1');
  assert.ok(!fake.sent.includes('UIDUPE 30'), 'UIDUPE is not sent to 8.3');
  assert.ok(log.some((l) => l.includes('refused in NEWUSER')));
  assert.ok(log.some((l) => l.startsWith('skip  UIDUPE 30')));
  assert.match(fake.clock, /^\d{12}$/);
  const { values } = await readSettings(tnc, 9600);
  assert.deepEqual(values, {
    call: 'LU0ABC-10', mode: 'fillin', dwaitMs: 0, cd: 'software', txdelay: '', beacon: true,
    lat: -41.13, lon: -71.31, symbol: '/#', comment: 'WIDE1-1 Fill-in Digi', path: 'WIDE2-1', interval: 30,
    remoteOn: false, remoteCall: '',
  });
  await line.close();
});

test('beacon only, transmit beacon now, backup', async () => {
  const fake = new FakeTNC();
  const { line, tnc } = connect(fake);
  const { cfg } = validate({ mode: 'wide', call: 'N0CALL-10', beacon: true, lat: 1, lon: 2, interval: 15 });
  await beaconOnly(tnc, cfg, 9600);
  assert.equal(fake.multi['BLT 1'], 'EVERY 00:15:00');
  assert.ok(!fake.sent.includes('RESTORE DEFAULT'));
  assert.equal(await transmitBeacon(tnc, 9600), true);
  assert.deepEqual(fake.transmitted, [{
    from: 'N0CALL-10', to: 'APN391 VIA WIDE2-1', cr: 'OFF', text: '!0100.00N/00200.00E#Wide-area Digi',
  }]);
  assert.equal(fake.values.UNPROTO, 'CQ');
  assert.equal(fake.values.CR, 'ON');
  // an object in slot 3, then sent on its own
  const obj = validate({ mode: 'wide', call: 'N0CALL-10', beacon: true, lat: 1, lon: 2, b3kind: 'object',
    b3name: 'Club', b3lat: 1.5, b3lon: 2.5, b3symbol: '/;', b3interval: 30 }).cfg;
  await beaconOnly(tnc, obj, 9600);
  assert.equal(fake.multi['LT 3'], ';Club     *111111z0130.00N/00230.00E;');
  assert.equal(fake.multi['LT 2'], '');
  assert.equal(fake.multi['BLT 2'], 'EVERY 00:00:00');
  assert.equal(await transmitBeacon(tnc, 9600, 3), true);
  assert.equal(fake.transmitted[1].text, ';Club     *111111z0130.00N/00230.00E;');
  assert.equal(fake.transmitted[1].to, 'APN391');
  const { filename, text } = await backup(tnc, 9600);
  assert.match(filename, /^kantronics-KPC3P-9\.1-\d{4}-\d{2}-\d{2}\.txt$/);
  assert.match(text, /^# MODEL KPC3P\n# VERSION 9\.1\n# DATE /);
  assert.match(text, /\nMYCALL   N0CALL-10\n/);
  await line.close();
});

test('NEWUSER mode: detected, refused for reading, left with INTFACE TERMINAL', async () => {
  const fake = new FakeTNC({ intface: 'NEWUSER' });
  const { line, tnc } = connect(fake);
  await tnc.find(9600);
  assert.equal((await tnc.detect()).newuser, true);
  await assert.rejects(readSettings(tnc, 9600), NewuserError);
  await assert.rejects(backup(tnc, 9600), NewuserError);
  const after = await tnc.leaveNewuser();
  assert.equal(after.newuser, false);
  assert.ok(after.fw.params.has('UIDUPE'));
  assert.equal((await readSettings(tnc, 9600)).values.call, 'N0CALL-10');
  await line.close();
});

test('callsign prompt: refused without a callsign, answered with one', async () => {
  const fake = new FakeTNC({ state: 'callsign' });
  const { line, tnc } = connect(fake);
  await assert.rejects(tnc.find(9600), CallsignPromptError);
  tnc.promptCall = 'LU0ABC-2';
  await tnc.find(9600);
  assert.equal(fake.values.MYCALL, 'LU0ABC-2');
  await line.close();
});

const withoutDate = (text) => text.replace(/^# DATE .*\n/m, '');

test('backup, restore onto another TNC, backup again: same file', { timeout: 90000 }, async () => {
  const a = new FakeTNC();
  const ca = connect(a);
  const { cfg } = validate({ mode: 'wide', call: 'LU0ABC-1', alias: 'OTTO', beacon: true, lat: -41.1, lon: -71.3 });
  await setup(ca.tnc, cfg, 9600);
  a.values.RTEXT = 'secret pass';
  const first = (await backup(ca.tnc, 9600)).text;
  await ca.line.close();

  const b = new FakeTNC({ intface: 'NEWUSER', mycall: 'NOCALL', baud: 4800 });
  const cb = connect(b);
  const result = await restore(cb.tnc, readBackup(first));
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.differ, []);
  assert.ok(result.sent.includes('LT 1') && result.sent.includes('RTEXT'));
  assert.ok(!cb.log.some((l) => l.includes('secret pass')), 'the password is never logged');
  assert.equal(b.tncBaud, 9600);
  assert.equal(withoutDate((await backup(cb.tnc, 9600)).text), withoutDate(first));
  await cb.line.close();
});

test('restore refuses another firmware unless forced', { timeout: 90000 }, async () => {
  const text = '# MODEL KPC3P\n# VERSION 9.1\nABAUD    9600\nINTFACE  TERMINAL\nMYCALL   N0CALL-10\n'
    + 'UIDUPE   30\nHID      OFF\nXMITOK   ON\n';
  const fake = new FakeTNC({ version: '8.3' });
  const { line, tnc } = connect(fake);
  await assert.rejects(restore(tnc, readBackup(text)), /backup is from KPC3P 9\.1, TNC is KPC3P 8\.3/);
  assert.ok(!fake.sent.includes('RESTORE DEFAULT'));
  const result = await restore(tnc, readBackup(text), { force: true });
  assert.deepEqual(result.skipped, ['UIDUPE']);
  assert.equal(fake.values.HID, 'OFF');
  await line.close();
});

test('pbbs setup and read back', { timeout: 60000 }, async () => {
  const fake = new FakeTNC();
  const { line, tnc } = connect(fake);
  const { cfg } = validate({ mode: 'pbbs', call: 'LU0ABC-5', pbbsSize: 200, ptext: 'Hello there' });
  await setup(tnc, cfg, 9600);
  assert.equal(fake.values.MYPBBS, 'LU0ABC-6');
  assert.equal(fake.values.PBBS, '200');
  const { values } = await readSettings(tnc, 9600);
  assert.equal(values.mode, 'pbbs');
  assert.equal(values.ptext, 'Hello there');
  await line.close();
});

test('kiss setup leaves the TNC in KISS, find gets it out', { timeout: 60000 }, async () => {
  const fake = new FakeTNC();
  const { line, tnc } = connect(fake);
  const { cfg } = validate({ mode: 'kiss', call: 'N0CALL-10' });
  await setup(tnc, cfg, 9600);
  assert.equal(fake.state, 'kiss');
  assert.equal(fake.values.INTFACE, 'KISS');
  await tnc.find(9600);
  assert.equal(fake.state, 'prompt');
  await line.close();
});

test('remote control on a running TNC', { timeout: 60000 }, async () => {
  const fake = new FakeTNC({ mycall: 'N0CALL-10' });
  fake.values.PBBS = '100';
  fake.values.MYPBBS = 'N0CALL-1';
  const { line, tnc, log } = connect(fake);
  await assert.rejects(remoteControl(tnc, 'N0CALL-1', 'x'.repeat(30), 9600), /already MYPBBS/);
  const on = await remoteControl(tnc, 'N0CALL-8', 'my long remote password', 9600);
  assert.deepEqual(on, { remote: 'N0CALL-8', passLength: 23 });
  assert.equal(fake.values.RTEXT, 'my long remote password');
  assert.ok(!log.join('\n').includes('my long remote password'), 'never logged');
  assert.deepEqual(await remoteControl(tnc, 'off', null, 9600), { remote: '', passLength: 0 });
  await line.close();
});
