import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  Firmware, aprsLat, aprsLon, displayParams, mask, modeSettings, parse, parseBanner, parseVersion, plan, tocall,
  validate,
} from '../js/kpc3.js';

const ok = (input) => {
  const { cfg, errors } = validate(input);
  assert.deepEqual(errors, {});
  return cfg;
};

test('APRS coordinates', () => {
  assert.equal(aprsLat(50.1), '5006.00N');
  assert.equal(aprsLon(8.68), '00840.80E');
  assert.equal(aprsLat(-41.1335), '4108.01S');
  assert.equal(aprsLon(-71.3103), '07118.62W');
  // 59.9999' rounds into the next degree instead of giving 60.00'
  assert.equal(aprsLat(10.999999), '1100.00N');
});

test('tocall and version parsing', () => {
  assert.equal(tocall('8.3'), 'APN383');
  assert.equal(tocall('9.0N'), 'APN390');
  assert.equal(tocall(null), 'APN391');
  assert.deepEqual(parseBanner('\r\nKANTRONICS KPC3PMX VERSION 9.0N\r\n'), ['KPC3P', '9.0N']);
  assert.equal(parseVersion('KPC3P-F7FC05160-9.1'), '9.1');
  assert.equal(parseVersion('EH?'), null);
});

test('mask hides RTEXT only when set', () => {
  assert.equal(mask('RTEXT    secret'), 'RTEXT ********');
  assert.equal(mask('RTEXT %'), 'RTEXT %');
  assert.equal(mask('MYCALL N0CALL'), 'MYCALL N0CALL');
});

test('fill-in settings match kpc3-setup.py', () => {
  const cfg = ok({ mode: 'fillin', call: 'n0call-10' });
  assert.deepEqual(modeSettings(cfg, 'APN391'), [
    'CD SOFTWARE', 'UIDIGI ON WIDE1-1', 'DWAIT 0', 'UIDWAIT ON', 'DIGIPEAT OFF', 'HID OFF', 'BEACON EVERY 0',
    'MONITOR ON', 'MRPT ON', 'PBBS 0', 'UIDUPE 30',
  ]);
});

test('fill-in with beacon', () => {
  const cfg = ok({ mode: 'fillin', call: 'N0CALL-10', beacon: true, lat: 50.1, lon: 8.68, interval: 10, dwaitMs: 120 });
  const cmds = modeSettings(cfg, 'APN383');
  assert.ok(cmds.includes('DWAIT 12'));
  assert.equal(cmds.filter((c) => c.startsWith('BEACON')).length, 1);
  assert.deepEqual(cmds.slice(-5), [
    'BEACON EVERY 0', 'BTEXT %', 'LT 1 !5006.00N/00840.80E#WIDE1-1 Fill-in Digi', 'LTP 1 APN383 VIA WIDE2-1',
    'BLT 1 EVERY 00:10:00',
  ]);
});

test('wide settings with alias and traps', () => {
  const cfg = ok({ mode: 'wide', call: 'N0CALL-10', alias: 'city', traps: 'WIDE3-3', txdelay: 25 });
  const cmds = modeSettings(cfg, 'APN391');
  assert.deepEqual(cmds.slice(0, 5), ['CD SOFTWARE', 'TXDELAY 25', 'UIDIGI ON WIDE1-1,WIDE3-3', 'UITRACE WIDE,30', 'UIFLOOD %']);
  assert.ok(cmds.includes('MYALIAS CITY'));
  assert.ok(cmds.includes('UIDWAIT OFF'));
  assert.ok(ok({ mode: 'wide', call: 'N0CALL-10' }).traps.length === 2);
  assert.ok(modeSettings(ok({ mode: 'wide', call: 'N0CALL', traps: '' }), 'X').includes('UIDIGI ON WIDE1-1'));
});

test('validation errors', () => {
  const { errors } = validate({
    mode: 'wide', call: 'bad call', traps: 'WIDE1-1', beacon: true, lat: '', lon: 200, interval: 45, dwaitMs: 3000,
  });
  assert.deepEqual(Object.keys(errors).sort(), ['call', 'dwait', 'interval', 'lat', 'lon', 'traps']);
  const long = validate({ call: 'N0CALL', beacon: true, lat: 1, lon: 1, comment: 'x'.repeat(120) });
  assert.match(long.errors.comment, /too long/);
});

test('plan drops UIDUPE on 8.3', () => {
  const cfg = ok({ call: 'N0CALL-10' });
  const p = plan(cfg, Firmware.offline('8.3'));
  assert.deepEqual(p.skipped, ['UIDUPE 30']);
  assert.equal(p.steps[0], 'RESTORE DEFAULT');
  assert.equal(p.steps.at(-1), 'XMITOK ON');
  assert.deepEqual(plan(cfg, Firmware.offline('9.1')).skipped, []);
});

test('DISPLAY parsing', () => {
  const display = 'MYCALL   N0CALL-10\nBTEXT    hello  there \nLT\n1 !5006.00N/00840.80E#x\n2\nINTFACE  TERMINAL\ncmd:';
  const [, s] = parse(display);
  assert.equal(s.MYCALL, 'N0CALL-10');
  assert.equal(s.BTEXT, 'hello  there ');
  assert.equal(s['LT 1'], '!5006.00N/00840.80E#x');
  assert.equal(s['LT 2'], '');
  assert.ok(displayParams(display).has('INTFACE'));
});
