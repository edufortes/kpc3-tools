import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  Firmware, aprsLat, aprsLon, commandsFor, displayParams, callOf, formFromDisplay, mask, parseVersionModel, readBackup,
  restorePlan, defaultPtext, modeSettings, nextSsid, remoteSettings, weakPassword, parse, parseBanner, parseVersion, plan, tocall,
  validate, beaconSettings, modeDefaults, parseRepeater, repeaterComment,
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

test('formFromDisplay reads a configured wide digi back', () => {
  const display = [
    'CD       SOFTWARE', 'DWAIT    12', 'MYALIAS  OTTO', 'MYCALL   LU0ABC-1', 'TXDELAY  25', 'UIDUPE   30',
    'UIDIGI   ON WIDE1-1,WIDE3-3', 'UITRACE  WIDE,30', 'BEACON   EVERY 0', 'BTEXT    ',
    'LT', '1 !4108.01S107118.62W#Cerro Otto', '2', 'LTP', '1 APN391 VIA WIDE2-1', '2 CQ', 'BLT', '1 EVERY 00:15:00 START 00:00:00',
  ].join('\n');
  const { values, notes } = formFromDisplay(display);
  assert.deepEqual(notes, []);
  assert.deepEqual(values, {
    call: 'LU0ABC-1', mode: 'wide', traps: 'WIDE3-3', alias: 'OTTO', dwaitMs: 120, uidupe: 30, cd: 'software',
    txdelay: 25, beacon: true, lat: -41.1335, lon: -71.31033, symbol: '1#', comment: 'Cerro Otto', path: 'WIDE2-1',
    interval: 15, remoteOn: false, remoteCall: '',
  });
});

test('formFromDisplay on a factory TNC', () => {
  const { values, notes } = formFromDisplay('MYCALL   NOCALL\nUIDIGI   OFF\nUITRACE  disabled,30\nTXDELAY  30\nLT\n1\n');
  assert.equal(values.call, undefined);
  assert.equal(values.mode, 'fillin');
  assert.equal(values.beacon, false);
  assert.equal(values.txdelay, '');
  assert.match(notes[0], /neither an APRS digipeater/);
});

test('commandsFor translates DISPLAY entries like kpc3-backup.py', () => {
  assert.deepEqual(commandsFor('FRACK', '4 (4 sec)'), ['FRACK 4']);
  assert.deepEqual(commandsFor('BEACON', 'EVERY 30 min'), ['BEACON EVERY 30']);
  assert.deepEqual(commandsFor('CTRL', 'A OFF B OFF'), ['CTRL A OFF', 'CTRL B OFF']);
  assert.deepEqual(commandsFor('UIFLOOD', 'disabled,28,ID'), ['UIFLOOD NONE,28,ID', 'UIFLOOD %']);
  assert.deepEqual(commandsFor('MYALIAS', 'disabled'), ['MYALIAS %']);
  assert.deepEqual(commandsFor('BTEXT', ''), ['BTEXT %']);
  assert.deepEqual(commandsFor('BTEXT', ' two  spaces '), ['BTEXT  two  spaces ']);
  assert.deepEqual(commandsFor('GPSHEAD 1', ''), ['GPSHEAD 1']);
  assert.deepEqual(commandsFor('LT 1', '!x'), ['LT 1 !x']);
  assert.throws(() => commandsFor('CWIDTEXT', ''), /CWIDTEXT/);
});

test('readBackup and restorePlan', () => {
  const text = '# MODEL KPC3P\n# VERSION 9.1\n# DATE 2026-12-10 10:00:00\nABAUD    9600\nINTFACE  KISS\n'
    + 'MYCALL   N0CALL-10\nRTEXT    secret\nUIDUPE   30\nXMITOK   ON\n';
  const bk = readBackup(text);
  assert.equal(bk.baud, 9600);
  assert.equal(bk.source, 'KPC3P 9.1');
  assert.equal(bk.intface, 'KISS');
  assert.equal(bk.secret, true);
  const p = restorePlan(bk, Firmware.offline('8.3'));
  assert.deepEqual(p.skipped, ['UIDUPE']);
  assert.deepEqual(p.cmds, ['MYCALL N0CALL-10', 'RTEXT secret', 'XMITOK ON', 'ABAUD 9600', 'INTFACE KISS', 'RESET']);
  assert.throws(() => readBackup('hello'), /does not look like a backup/);
  assert.throws(() => readBackup('MYCALL   X\nABAUD    1234\n'), /unsupported ABAUD/);
  assert.equal(parseVersionModel('KPC3PMX-D62703122-9.0N'), 'KPC3P');
});

test('digi settings match kpc3-setup.py', () => {
  const cfg = ok({ mode: 'digi', call: 'N0CALL-10', alias: 'relay', beacon: true, lat: 1, lon: 1 });
  assert.equal(cfg.beacon, false, 'no beacon outside the APRS modes');
  assert.deepEqual(modeSettings(cfg, 'APN391'), [
    'CD SOFTWARE', 'DIGIPEAT ON', 'MYALIAS RELAY', 'UIDIGI OFF', 'HID OFF', 'BEACON EVERY 0', 'MONITOR ON',
    'MRPT ON', 'PBBS 0',
  ]);
  assert.ok(modeSettings(ok({ mode: 'digi', call: 'N0CALL' }), 'X').includes('MYALIAS %'));
});

test('pbbs settings match kpc3-setup.py', () => {
  const cfg = ok({ mode: 'pbbs', call: 'N0CALL-10', pbbsUsers: 3 });
  assert.equal(cfg.pbbsCall, 'N0CALL-11');
  assert.deepEqual(modeSettings(cfg, 'APN391'), [
    'CD SOFTWARE', 'PBBS 100', 'MYPBBS N0CALL-11', 'HID OFF', 'BEACON EVERY 0',
    `PTEXT ${defaultPtext('N0CALL-11', 'N0CALL-10')}`, 'PBUSERS 3',
  ]);
  assert.equal(nextSsid('N0CALL-15'), 'N0CALL-0');
  assert.ok(defaultPtext('ABCDEF-15', 'ABCDEF-14').length <= 114);
  assert.ok(modeSettings(ok({ mode: 'pbbs', call: 'N0CALL', ptext: '%' }), 'X').includes('PTEXT %'));
  assert.ok(modeSettings(ok({ mode: 'pbbs', call: 'N0CALL', ptext: 'Hi' }), 'X').includes('PTEXT Hi'));
  const bad = validate({ mode: 'pbbs', call: 'N0CALL-1', pbbsCall: 'n0call-1', ptext: 'x'.repeat(128), pbbsUsers: 11 });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['pbbsCall', 'pbbsUsers', 'ptext']);
});

test('formFromDisplay recognises digi and pbbs', () => {
  const digi = formFromDisplay('MYCALL   N0CALL-10\nDIGIPEAT ON\nUIDIGI   OFF\nMYALIAS  RELAY\nPBBS     0\n');
  assert.equal(digi.values.mode, 'digi');
  assert.equal(digi.values.alias, 'RELAY');
  assert.deepEqual(digi.notes, []);
  const pbbs = formFromDisplay(`MYCALL   N0CALL-10\nDIGIPEAT ON\nUIDIGI   OFF\nPBBS     480\nMYPBBS   N0CALL-1\n`
    + `PTEXT    ${defaultPtext('N0CALL-1', 'N0CALL-10')}\nPBUSERS  2\n`);
  assert.deepEqual(pbbs.values, {
    call: 'N0CALL-10', mode: 'pbbs', pbbsCall: 'N0CALL-1', pbbsSize: 480, ptext: '', pbbsUsers: 2, beacon: false,
    remoteOn: false, remoteCall: '',
  });
  assert.equal(formFromDisplay('MYCALL   X\nPBBS     100\nMYPBBS   X-1\nPTEXT    \n').values.ptext, '%');
});

test('kiss plan ends with INTFACE KISS and has no remote', () => {
  const cfg = ok({ mode: 'kiss', call: 'N0CALL-10', remoteOn: true, remoteCall: 'N0CALL-8' });
  assert.equal(cfg.remote, null);
  assert.deepEqual(modeSettings(cfg, 'X'), ['CD SOFTWARE']);
  assert.deepEqual(plan(cfg, Firmware.offline('9.1')).steps.slice(-3), ['XMITOK ON', 'INTFACE KISS', 'RESET']);
});

test('remote control in the wizard', () => {
  const pass = 'a-long-random-password-1234';
  const cfg = ok({ mode: 'fillin', call: 'N0CALL-10', remoteOn: true, remoteCall: 'n0call-8', remotePass: pass,
    remotePass2: pass });
  assert.deepEqual(modeSettings(cfg, 'X').slice(-2), ['MYREMOTE N0CALL-8', `RTEXT ${pass}`]);
  assert.ok(!plan(cfg, Firmware.offline('9.1')).steps.map(mask).join('\n').includes(pass), 'masked in the preview');
  const bad = validate({ mode: 'pbbs', call: 'N0CALL-10', remoteOn: true, remoteCall: 'N0CALL-11', remotePass: '%x',
    remotePass2: '%x' });
  assert.match(bad.errors.remoteCall, /already MYPBBS/);
  assert.match(bad.errors.remotePass, /must not start with %/);
  const differ = validate({ call: 'N0CALL-10', remoteOn: true, remoteCall: 'N0CALL-8', remotePass: 'abc',
    remotePass2: 'abd' });
  assert.match(differ.errors.remotePass2, /differ/);
  assert.equal(weakPassword('short'), true);
  assert.deepEqual(remoteSettings('off'), ['MYREMOTE %', 'RTEXT %']);
});

test('formFromDisplay: kiss and remote', () => {
  assert.equal(formFromDisplay('MYCALL   N0CALL-10\nINTFACE  KISS\n').values.mode, 'kiss');
  const r = formFromDisplay('MYCALL   N0CALL-10\nUIDIGI   ON WIDE1-1\nMYREMOTE N0CALL-8\nRTEXT    secret\n');
  assert.equal(r.values.remoteOn, true);
  assert.equal(r.values.remoteCall, 'N0CALL-8');
  assert.equal(r.values.remotePass, undefined, 'the password is never read into the form');
  assert.match(r.notes.join(), /type the password again/);
});

test('reads the 9.1 factory state as nothing set up', () => {
  const display = ['DIGIPEAT ON', 'HID      ON', 'MYALIAS  disabled', 'MYCALL   N0CALL', 'MYPBBS   N0CALL-1',
    'MYREMOTE disabled', 'PBBS     100', 'PTEXT    ', 'UIDIGI   OFF NONE'].join('\n');
  const { values, notes } = formFromDisplay(display);
  assert.equal(values.mode, 'fillin');
  assert.equal(values.remoteOn, false);
  assert.equal(values.remoteCall, '');
  assert.match(notes.join(), /factory defaults/);
  // a PBBS set up from the page has HID OFF
  const pbbs = formFromDisplay(display.replace('HID      ON', 'HID      OFF'));
  assert.equal(pbbs.values.mode, 'pbbs');
  assert.equal(pbbs.values.pbbsCall, 'N0CALL-1');
  assert.equal(callOf('disabled'), '');
});

const SLOTS = {
  mode: 'wide', call: 'N0CALL-2', beacon: true, lat: 50.1, lon: 8.68, comment: 'Wide-area Digi',
  b2kind: 'repeater', b2freq: '146.94', b2offset: '-600', b2toneType: 'T', b2tone: '88.5', b2range: 40, b2lat: 50.2,
  b2lon: 8.7, b2symbol: '/r', b2path: '', b2interval: 10, b2comment: 'Net Wed 20h',
  b3kind: 'object', b3name: 'Club', b3lat: 50, b3lon: 8.5, b3symbol: '/;', b3path: 'WIDE2-1', b3interval: 30,
  b4kind: 'status', b4comment: 'Fill-in digi on battery', b4path: 'WIDE2-1', b4interval: 30,
};

test('four beacon slots: station, repeater, object, status', () => {
  const { cfg, errors } = validate(SLOTS);
  assert.deepEqual(errors, {});
  assert.deepEqual(cfg.slots.map((s) => s.kind), ['station', 'repeater', 'object', 'status']);
  const cmds = beaconSettings(cfg, 'APN391');
  assert.ok(cmds.includes('LT 2 ;146.940  *111111z5012.00N/00842.00Er146.940MHz T088 -060 R40k Net Wed 20h'));
  assert.ok(cmds.includes('LTP 2 APN391'));
  assert.ok(cmds.includes('BLT 2 EVERY 00:10:00'));
  assert.ok(cmds.includes('LT 3 ;Club     *111111z5000.00N/00830.00E;'));
  assert.ok(cmds.includes('LT 4 >Fill-in digi on battery'));
  assert.ok(modeSettings(cfg, 'APN391').includes('BLT 4 EVERY 00:30:00'));
});

test('beacons only: unused slots are cleared', () => {
  const { cfg } = validate({ ...SLOTS, beacon: false, b2kind: 'off', b4kind: 'off' });
  const cmds = beaconSettings(cfg, 'APN391', { clear: true });
  for (const n of [1, 2, 4]) {
    assert.ok(cmds.includes(`BLT ${n} EVERY 00:00:00`) && cmds.includes(`LT ${n} %`) && cmds.includes(`LTP ${n} GPS`));
  }
  assert.ok(cmds.some((c) => c.startsWith('LT 3 ;Club')));
  // a full setup does not clear: the factory reset already did
  assert.ok(!beaconSettings(cfg, 'APN391').includes('LT 1 %'));
});

test('beacon slot errors', () => {
  const { errors } = validate({ ...SLOTS, b2freq: '', b3name: '', b3lat: '', b4comment: 'x'.repeat(63),
    b2toneType: 'D', b2tone: '89' });
  assert.match(errors.b2freq, /frequency/);
  assert.match(errors.b2tone, /octal/);
  assert.match(errors.b3name, /needed/);
  assert.match(errors.b3lat, /latitude/);
  assert.match(errors.b4comment, /62/);
  // no beacons in the non-APRS modes
  assert.deepEqual(validate({ ...SLOTS, mode: 'digi' }).cfg.slots, []);
});

test('repeater tone is optional', () => {
  const { b2toneType, b2tone, ...noTone } = SLOTS;
  const { cfg, errors } = validate(noTone);
  assert.deepEqual(errors, {});
  assert.ok(beaconSettings(cfg, 'APN391').includes('LT 2 ;146.940  *111111z5012.00N/00842.00Er146.940MHz -060 R40k Net Wed 20h'));
  // a repeater without a subtone, said so on the air
  const off = validate({ ...SLOTS, b2toneType: 'off', b2tone: '' });
  assert.deepEqual(off.errors, {});
  assert.match(beaconSettings(off.cfg, 'APN391').find((c) => c.startsWith('LT 2')), /MHz Toff -060/);
});

test('repeater comment and its parsing', () => {
  const c = repeaterComment({ freq: 439.25, toneType: 'C', tone: '067', offset: -7600, range: 30 });
  assert.equal(c, '439.250MHz C067 -760 R30k');
  assert.deepEqual(parseRepeater(`${c} Net Wed`), {
    freq: 439.25, toneType: 'C', tone: '67', offset: -7600, range: 30, comment: 'Net Wed',
  });
  assert.equal(repeaterComment({ freq: 145.5, toneType: 'off', offset: 0, range: null }), '145.500MHz Toff +000');
  assert.equal(parseRepeater('just a comment'), null);
});

test('slots read back from DISPLAY', () => {
  const { cfg } = validate(SLOTS);
  const display = ['MYCALL   N0CALL-2', 'UIDIGI   ON WIDE1-1', 'LT', ...cfg.slots.map((s) => `${s.n} ${s.text}`),
    'LTP', ...cfg.slots.map((s) => `${s.n} APN391${s.path ? ` VIA ${s.path}` : ''}`),
    'BLT', ...cfg.slots.map((s) => `${s.n} EVERY 00:${String(s.interval).padStart(2, '0')}:00`)].join('\n');
  const { values } = formFromDisplay(display);
  const again = validate({ ...values, mode: 'wide' }).cfg;
  assert.deepEqual(again.slots.map((s) => s.text), cfg.slots.map((s) => s.text));
  assert.equal(values.b2kind, 'repeater');
  assert.equal(values.b3name, 'Club');
  assert.equal(values.b4kind, 'status');
});

test('mode change fills in SSID, symbol and comment unless changed by hand', () => {
  assert.deepEqual(modeDefaults({ call: 'N0CALL', comment: '', symbol: '' }, 'kiss', 'fillin'),
    { call: 'N0CALL-1', comment: 'WIDE1-1 Fill-in Digi', symbol: '1#' });
  assert.deepEqual(modeDefaults({ call: 'N0CALL-1', comment: 'WIDE1-1 Fill-in Digi', symbol: '1#' }, 'fillin', 'wide'),
    { call: 'N0CALL-2', comment: 'Wide-area Digi', symbol: '/#' });
  assert.deepEqual(modeDefaults({ call: 'N0CALL-7', comment: 'My digi', symbol: '/r' }, 'fillin', 'wide'), {});
  assert.deepEqual(modeDefaults({ call: 'N0CALL-2' }, 'wide', 'pbbs'), { call: 'N0CALL' });
});
