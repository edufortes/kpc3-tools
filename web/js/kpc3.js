// Firmware data, DISPLAY parsing and the fill-in / wide settings.
// A port of kpc3lib.py and kpc3-setup.py: keep the two in step.

export const BAUDS = [9600, 1200, 19200, 4800, 2400, 300];
export const KISS_EXIT = '\xc0\xff\xc0';
// Parameters holding a password: never shown (the TNC echoes the old value too)
export const SECRET = new Set(['RTEXT']);
export const ERROR_MARKS = ['not available', 'Input ignored', 'out of range'];

export function isSecret(line) {
  const t = line.trim();
  const i = t.indexOf(' ');
  if (i < 0) return false;
  const value = t.slice(i + 1).trim();
  return SECRET.has(t.slice(0, i).toUpperCase()) && value !== '' && value !== '%';
}

/** A command or DISPLAY line as it may be shown, password hidden. */
export function mask(line) {
  return isSecret(line) ? `${line.trim().split(/\s+/)[0]} ********` : line;
}

// --- firmware ------------------------------------------------------------------

const BANNER_RE = /KANTRONICS\s+(\S+)\s+VERSION\s+(\S+)/;
const NAME_RE = /^([0-9A-Z]{2,8})( +|$)/;
// Parameters whose value is free text: taken verbatim, never trimmed
export const TEXT = new Set(['BTEXT', 'CTEXT', 'HTEXT', 'NTEXT', 'PTEXT', 'RTEXT', 'CWIDTEXT', 'GPSINIT', 'DAYSTR']);
// Parameters shown as numbered sub-lines (1..4)
export const MULTI = new Set(['BLT', 'GPSHEAD', 'LT', 'LTP']);

// DISPLAY parameter names per firmware, from real dumps. Only used before a
// TNC is connected; with a TNC attached its own DISPLAY is the reference.
const PARAMS_83 = new Set(`
  8BITCONV ABAUD AUTOLF AX25L2V2 AXDELAY AXHANG BEACON BKONDEL BLT BREAK BTEXT
  BUDLIST CANLINE CANPAC CD CHECK CMDTIME CMSG COMMAND CONLIST CONMODE CONOK
  CONPERM CPACTIME CR CRSUP CSTAMP CTEXT CTRL CWID CWIDTEXT DAMA DAMACHCK DAYSTR
  DAYTIME DAYTWEAK DBLDISC DELETE DIGIPEAT DWAIT ECHO ESCAPE FILTER FLOW FRACK
  FULLDUP GPSHEAD GPSINIT GPSPORT GPSTIME HBAUD HEADERLN HID HTEXT INTFACE
  KNTIMER LCOK LEDS LFADD LFSUP LGETCHAR LLIST LT LTP LTRACK MALL MAXFRAME
  MAXUSERS MBEACON MCOM MCON MHEADER MONITOR MRESP MRPT MSTAMP MXMIT MYALIAS
  MYCALL MYDGPS MYDROP MYNODE MYPBBS MYREMOTE NDWILD NEWMODE NOMODE NTEXT
  NUMNODES PACLEN PACTIME PASS PASSALL PBBS PBFORWRD PBHEADER PBHOLD PBKILLFW
  PBLIST PBLO PBPERSON PBREVERS PERSIST PID PMODE PTEXT REDISPLA RELINK RETRY
  RING RNRTIME RTEXT SCREENL SENDPAC SLOTTIME START STOP STREAMCA STREAMEV
  STREAMSW SUPLIST SWP TELEMTRY TRACE TRFLOW TRIES TXDELAY TXFLOW UIDIGI UIDWAIT
  UIFLOOD UITRACE UNPROTO USERS XFLOW XKCHKSUM XKPOLLED XMITLVL XMITOK XOFF XON
`.trim().split(/\s+/));
// 9.1 adds the K-Net node, extra PBBS options, telemetry ranges and UIDUPE
const PARAMS_91 = new Set([...PARAMS_83, 'NETALIAS', 'NETBUFFS', 'NETCALL', 'NETCIRCS', 'NETDESTS',
  'NETLINKS', 'NETROUTE', 'NETUSERS', 'PBMAIL', 'PBSIZE', 'PBUSERS', 'RANGE', 'UIDUPE']);
// 9.0N has all of 9.1 plus UISSID
const PARAMS_90 = new Set([...PARAMS_91, 'UISSID']);
export const KNOWN_PARAMS = { '8.3': PARAMS_83, '9.0N': PARAMS_90, '9.1': PARAMS_91 };

// 9.1 prints "KPC3PMX" or "KPC3P" seemingly at random from one reset to the next
const MODEL_ALIASES = { KPC3PMX: 'KPC3P' };

export function parseBanner(banner) {
  const m = BANNER_RE.exec(banner || '');
  if (!m) return [null, null];
  return [MODEL_ALIASES[m[1]] || m[1], m[2]];
}

/** Version from the VERSION answer (9.x only), e.g. KPC3P-F7FC05160-9.1. */
export function parseVersion(answer) {
  const m = /-(\d+\.\d+[A-Z]*)\s*$/.exec(answer || '');
  return m ? m[1] : null;
}

export const DEFAULT_TOCALL = 'APN391'; // when the version is unknown: the latest firmware

/** APRS tocall of a firmware: APN3 plus the version digits (9.0N -> APN390). */
export function tocall(version) {
  const m = /^(\d)\.(\d)/.exec(version || '');
  return m ? `APN3${m[1]}${m[2]}` : DEFAULT_TOCALL;
}

export function displayParams(display) {
  const names = new Set();
  for (const line of display.split(/\r?\n/)) {
    const m = NAME_RE.exec(line);
    if (m) names.add(m[1]);
  }
  return names;
}

/** What a firmware understands. params null = unknown, nothing is filtered. */
export class Firmware {
  constructor(model, version, params) {
    Object.assign(this, { model, version, params });
  }

  static offline(version, model = 'KPC3P') {
    return new Firmware(model, version, KNOWN_PARAMS[version] || null);
  }

  toString() {
    return `${this.model} ${this.version}`;
  }

  get tocall() {
    return tocall(this.version);
  }

  supports(command) {
    return this.params === null || this.params.has(command.trim().split(/\s+/)[0].toUpperCase());
  }

  /** [supported, unsupported] commands */
  split(cmds) {
    return [cmds.filter((c) => this.supports(c)), cmds.filter((c) => !this.supports(c))];
  }
}

/** DISPLAY output to [meta, {key: raw value}]; sub-lines get keys like 'LT 1'. */
export function parse(text) {
  const meta = {};
  const settings = {};
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('# ')) {
      const [key, ...rest] = line.slice(2).split(' ');
      meta[key] = rest.join(' ');
      continue;
    }
    if (!line.trim()) continue;
    let m = /^([1-4])(?: (.*))?$/.exec(line);
    if (MULTI.has(current) && m) {
      settings[`${current} ${m[1]}`] = m[2] || '';
      continue;
    }
    m = /^(BLT|GPSHEAD|LTP|LT) ([1-4])(?: (.*))?$/.exec(line);
    if (m) {
      current = null;
      settings[`${m[1]} ${m[2]}`] = m[3] || '';
      continue;
    }
    m = NAME_RE.exec(line);
    if (!m) continue; // e.g. "cmd:" or monitored packets
    const name = (current = m[1]);
    if (MULTI.has(name) || name === 'DAYTIME') continue;
    // DISPLAY pads names to 9 columns; keep text values verbatim after that
    const end = m[0].length;
    settings[name] = end === 9 ? line.slice(9) : line.slice(end);
  }
  return [meta, settings];
}

export const norm = (raw) => raw.trim().replace(/\s+/g, ' ');

// --- APRS ------------------------------------------------------------------------

function degMin(value, degDigits) {
  // Round to 1/100 minute first, so 59.999' becomes the next degree, not 60.00'
  const hundredths = Math.round(Math.abs(value) * 6000);
  const deg = Math.floor(hundredths / 6000);
  const min = (hundredths - deg * 6000) / 100;
  return String(deg).padStart(degDigits, '0') + min.toFixed(2).padStart(5, '0');
}

export function aprsLat(lat) {
  if (!(lat >= -90 && lat <= 90)) throw new ConfigError('latitude must be -90 to 90');
  return degMin(lat, 2) + (lat >= 0 ? 'N' : 'S');
}

export function aprsLon(lon) {
  if (!(lon >= -180 && lon <= 180)) throw new ConfigError('longitude must be -180 to 180');
  return degMin(lon, 3) + (lon >= 0 ? 'E' : 'W');
}

// --- configuration -------------------------------------------------------------

export class ConfigError extends Error {}

const CALL_RE = /^[A-Z0-9]{3,6}(-([0-9]|1[0-5]))?$/;
const PRINTABLE_RE = /^[\x20-\x7e]*$/;

export function checkCall(value, what = 'callsign') {
  const call = String(value ?? '').trim().toUpperCase();
  if (!CALL_RE.test(call)) throw new ConfigError(`invalid ${what}: ${call || '(empty)'}`);
  return call;
}

function intIn(value, lo, hi, what) {
  const n = Number(value);
  if (String(value).trim() === '' || !Number.isInteger(n) || n < lo || n > hi) {
    throw new ConfigError(`${what} must be a whole number from ${lo} to ${hi}`);
  }
  return n;
}

const list = (value) => (Array.isArray(value) ? value : String(value ?? '').split(','))
  .map((s) => s.trim()).filter(Boolean);

// aprs: the APRS digipeaters, which can also send a position beacon
export const MODES = {
  fillin: { name: 'Fill-in digipeater', comment: 'WIDE1-1 Fill-in Digi', aprs: true },
  wide: { name: 'Wide-area digipeater', comment: 'Wide-area Digi', aprs: true },
  digi: { name: 'Packet digipeater', aprs: false },
  pbbs: { name: 'Personal mailbox (PBBS)', aprs: false },
  kiss: { name: 'KISS TNC', aprs: false },
};

export const TEXT_MAX = 127; // PTEXT, RTEXT: longer input is refused ("Input ignored")

export function nextSsid(call) {
  const [base, ssid] = call.split('-');
  return `${base}-${(Number(ssid || 0) + 1) % 16}`;
}

/** Greeting with the commands a visitor needs; at most 114 chars for any callsign. */
export function defaultPtext(pbbsCall, call) {
  const sysop = call.split('-')[0];
  return `Welcome to ${pbbsCall} PBBS, sysop ${sysop}. L=list LM=mine R n=read `
    + 'S call=send SB ALL=bulletin K n=kill H=help B=bye';
}

export const DEFAULTS = {
  mode: 'fillin',
  call: '',
  cd: 'software',
  txdelay: '',
  dwaitMs: 0,
  uidupe: 30,
  alias: '',
  traps: 'WIDE3-3,WIDE3-2',
  beacon: false,
  lat: '',
  lon: '',
  symbol: '/#',
  comment: '',
  path: 'WIDE2-1',
  interval: 30,
  pbbsCall: '', // empty: MYCALL with SSID + 1
  pbbsSize: 100,
  ptext: '', // empty: the default greeting, '%': none
  pbbsUsers: '', // empty: firmware default
  remoteOn: false,
  remoteCall: '',
  remotePass: '', // never stored
  remotePass2: '',
};

// --- remote control ------------------------------------------------------------------

/** RTEXT rules (kpc3-setup.py check_password). */
export function checkPassword(pw) {
  if (!pw || pw !== pw.trim()) throw new ConfigError('password must not be empty or start or end with spaces');
  if (pw.startsWith('%')) throw new ConfigError('password must not start with % (that clears RTEXT)');
  if (pw.length > TEXT_MAX) throw new ConfigError(`password too long (${pw.length} > ${TEXT_MAX} characters)`);
  if (!PRINTABLE_RE.test(pw)) throw new ConfigError('password must be printable ASCII');
  return pw;
}

/** Login characters go over the air in the clear: short passwords leak fast. */
export const weakPassword = (pw) => pw.length < 20;

/** MYREMOTE must not be a callsign the TNC already answers to. taken: {MYCALL: 'N0CALL-10', ...} */
export function checkRemoteCall(remote, taken) {
  for (const [name, call] of Object.entries(taken)) {
    if (call && call === remote) throw new ConfigError(`${remote} is already ${name}, pick another SSID`);
  }
  return remote;
}

/** remote: a callsign, or 'off' to disable. */
export function remoteSettings(remote, pass) {
  if (remote === 'off') return ['MYREMOTE %', 'RTEXT %'];
  return [`MYREMOTE ${remote}`, `RTEXT ${pass}`];
}

/**
 * Check the form values. Returns { cfg, errors }: cfg holds the cleaned values
 * (only trustworthy when errors is empty), errors maps field names to messages.
 */
export function validate(input) {
  const o = { ...DEFAULTS, ...input };
  const mode = o.mode in MODES ? o.mode : 'fillin';
  const cfg = { mode, beacon: Boolean(o.beacon) && MODES[mode].aprs };
  const errors = {};
  const field = (name, fn) => {
    try {
      cfg[name] = fn();
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      errors[name] = e.message;
    }
  };

  field('call', () => checkCall(o.call));
  field('cd', () => {
    const cd = String(o.cd).toLowerCase();
    if (!['software', 'internal', 'external'].includes(cd)) throw new ConfigError('unknown carrier detect');
    return cd;
  });
  field('txdelay', () => (String(o.txdelay).trim() === '' ? null : intIn(o.txdelay, 0, 120, 'TXDELAY')));
  if (MODES[mode].aprs) {
    field('dwait', () => Math.round(intIn(o.dwaitMs, 0, 2550, 'DWAIT (ms)') / 10));
    field('uidupe', () => intIn(o.uidupe, 0, 255, 'UIDUPE (seconds)'));
  }
  if (mode === 'wide' || mode === 'digi') {
    field('alias', () => (String(o.alias).trim() ? checkCall(o.alias, 'alias') : null));
  }
  if (mode === 'pbbs') {
    field('pbbsCall', () => {
      const call = String(o.pbbsCall).trim() ? checkCall(o.pbbsCall, 'PBBS callsign')
        : (errors.call ? null : nextSsid(cfg.call));
      if (call && call === cfg.call) throw new ConfigError('the PBBS callsign must differ from MYCALL');
      return call;
    });
    field('pbbsSize', () => intIn(o.pbbsSize, 1, 1024, 'PBBS memory (KB)'));
    field('ptext', () => {
      const t = String(o.ptext ?? '');
      if (!PRINTABLE_RE.test(t)) throw new ConfigError('greeting must be plain printable ASCII');
      if (t.length > TEXT_MAX) throw new ConfigError(`greeting too long (${t.length} > ${TEXT_MAX} characters)`);
      if (t.trim() === '%') return '%';
      return t.trim() ? t : (cfg.pbbsCall && cfg.call ? defaultPtext(cfg.pbbsCall, cfg.call) : '');
    });
    field('pbbsUsers', () => (String(o.pbbsUsers).trim() === '' ? null : intIn(o.pbbsUsers, 1, 10, 'PBBS users')));
  }

  if (mode !== 'kiss' && o.remoteOn) {
    field('remoteCall', () => checkRemoteCall(checkCall(o.remoteCall, 'remote callsign'), {
      MYCALL: cfg.call, MYALIAS: cfg.alias, MYPBBS: mode === 'pbbs' ? cfg.pbbsCall : null,
    }));
    field('remotePass', () => checkPassword(String(o.remotePass ?? '')));
    if (!errors.remotePass && o.remotePass !== o.remotePass2) errors.remotePass2 = 'the two passwords differ';
  }
  cfg.remote = mode !== 'kiss' && o.remoteOn ? cfg.remoteCall : null;

  if (mode === 'wide') {
    field('traps', () => {
      const traps = list(o.traps).map((t) => checkCall(t, 'trap path'));
      if (traps.length > 3) throw new ConfigError('at most 3 trap paths (UIDIGI takes 4 calls, one is WIDE1-1)');
      if (traps.includes('WIDE1-1')) throw new ConfigError('WIDE1-1 is always answered, do not list it as a trap');
      return traps;
    });
  }

  if (cfg.beacon) {
    field('lat', () => {
      if (String(o.lat).trim() === '') throw new ConfigError('latitude is needed for the beacon');
      aprsLat(Number(o.lat));
      return Number(o.lat);
    });
    field('lon', () => {
      if (String(o.lon).trim() === '') throw new ConfigError('longitude is needed for the beacon');
      aprsLon(Number(o.lon));
      return Number(o.lon);
    });
    field('symbol', () => {
      const s = String(o.symbol);
      if (s.length !== 2 || !PRINTABLE_RE.test(s)) {
        throw new ConfigError('symbol must be 2 characters (table + code), e.g. /# or 1#');
      }
      return s;
    });
    field('comment', () => {
      const c = String(o.comment ?? '') || MODES[cfg.mode].comment;
      if (!PRINTABLE_RE.test(c)) throw new ConfigError('comment must be plain printable ASCII');
      return c;
    });
    field('path', () => {
      const hops = list(o.path).map((p) => checkCall(p, 'path hop'));
      if (hops.length > 8) throw new ConfigError('at most 8 hops');
      return hops.join(',');
    });
    field('interval', () => intIn(o.interval, 1, 30, 'beacon interval (minutes)'));
    if (!errors.lat && !errors.lon && !errors.symbol && !errors.comment) {
      const len = beaconText(cfg).length;
      if (len > 128) errors.comment = `beacon text too long (${len} > 128 characters), shorten the comment`;
    }
  }
  return { cfg, errors };
}

// --- commands (mirrors kpc3-setup.py) ---------------------------------------------

export function baseSettings(cfg) {
  return [`MYCALL ${cfg.call}`, 'INTFACE TERMINAL'];
}

function commonSettings(cfg) {
  // Software DCD detects packets in the audio, not just squelch/noise
  const cmds = [`CD ${cfg.cd.toUpperCase()}`];
  if (cfg.txdelay !== null && cfg.txdelay !== undefined) cmds.push(`TXDELAY ${cfg.txdelay}`);
  return cmds;
}

function fillinSettings(cfg) {
  // Only answer WIDE1-1, no plain digipeating, no ID packets
  return [
    'UIDIGI ON WIDE1-1',
    `DWAIT ${cfg.dwait}`, // with UIDWAIT ON, repeats wait DWAIT x 10 ms
    'UIDWAIT ON',
    'DIGIPEAT OFF',
    'HID OFF',
    'BEACON EVERY 0',
    'MONITOR ON',
    'MRPT ON',
    'PBBS 0', // factory default enables a PBBS
    `UIDUPE ${cfg.uidupe}`,
  ];
}

function wideSettings(cfg) {
  // High site, New-N paradigm: WIDE1-1 plus trap paths via UIDIGI, WIDEn-N via UITRACE
  return [
    `UIDIGI ON ${['WIDE1-1', ...cfg.traps].join(',')}`,
    'UITRACE WIDE,30',
    'UIFLOOD %',
    `DWAIT ${cfg.dwait}`,
    'UIDWAIT OFF',
    'DIGIPEAT ON',
    `MYALIAS ${cfg.alias || '%'}`,
    'HID OFF',
    'BEACON EVERY 0',
    'MONITOR ON',
    'MRPT ON',
    'PBBS 0',
    `UIDUPE ${cfg.uidupe}`,
  ];
}

export function beaconText(cfg) {
  const [table, code] = cfg.symbol;
  return `!${aprsLat(cfg.lat)}${table}${aprsLon(cfg.lon)}${code}${cfg.comment}`;
}

/** LT/LTP/BLT location beacon: unlike BTEXT, LTP sets the APRS destination and path. */
export function beaconSettings(cfg, toCall) {
  return [
    'BEACON EVERY 0',
    'BTEXT %',
    `LT 1 ${beaconText(cfg)}`,
    `LTP 1 ${toCall}` + (cfg.path ? ` VIA ${cfg.path}` : ''),
    `BLT 1 EVERY 00:${String(cfg.interval).padStart(2, '0')}:00`,
  ];
}

function digiSettings(cfg) {
  // Plain AX.25 digipeater, no APRS: repeats any frame (also connected mode,
  // e.g. Winlink) whose next unused hop is MYCALL or MYALIAS
  return [
    'DIGIPEAT ON',
    `MYALIAS ${cfg.alias || '%'}`,
    'UIDIGI OFF',
    'HID OFF',
    'BEACON EVERY 0',
    'MONITOR ON',
    'MRPT ON',
    'PBBS 0',
  ];
}

function pbbsSettings(cfg) {
  const cmds = [
    `PBBS ${cfg.pbbsSize}`,
    `MYPBBS ${cfg.pbbsCall}`,
    'HID OFF',
    'BEACON EVERY 0',
    `PTEXT ${cfg.ptext || '%'}`,
  ];
  if (cfg.pbbsUsers !== null && cfg.pbbsUsers !== undefined) cmds.push(`PBUSERS ${cfg.pbbsUsers}`); // 9.x only
  return cmds;
}

const SETTINGS = {
  fillin: fillinSettings, wide: wideSettings, digi: digiSettings, pbbs: pbbsSettings, kiss: () => [],
};

export function modeSettings(cfg, toCall) {
  let cmds = SETTINGS[cfg.mode](cfg);
  if (cfg.beacon) cmds = cmds.filter((c) => !c.startsWith('BEACON')).concat(beaconSettings(cfg, toCall));
  if (cfg.remote) cmds = cmds.concat(remoteSettings(cfg.remote, cfg.remotePass));
  return commonSettings(cfg).concat(cmds);
}

/** The whole factory-reset setup as the TNC will see it, for the preview. */
export function plan(cfg, fw) {
  const [keep, skipped] = fw.split(modeSettings(cfg, fw.tocall));
  return {
    steps: ['RESTORE DEFAULT', ...baseSettings(cfg), 'RESET', 'XMITOK OFF', 'DAYTIME (from this computer)',
      ...keep, 'XMITOK ON', ...(cfg.mode === 'kiss' ? ['INTFACE KISS', 'RESET'] : [])],
    skipped,
  };
}

// --- reading a configured TNC back into the form ---------------------------------

/** "4108.01S" -> -41.13350, "07118.62W" -> -71.31033; null if not a position. */
export function fromAprs(text) {
  const m = /^(\d{2,3})(\d{2}\.\d{2})([NSEW])$/.exec(text);
  if (!m) return null;
  const deg = Number(m[1]) + Number(m[2]) / 60;
  return Number(((m[3] === 'S' || m[3] === 'W') ? -deg : deg).toFixed(5));
}

const firstNumber = (raw) => /^\s*(\d+)/.exec(raw || '')?.[1] ?? null;

/**
 * Turn a TNC's DISPLAY output into wizard values. Returns { values, notes }:
 * values holds only what could be read, notes says what looked odd.
 */
/** A callsign setting as DISPLAY shows it: 9.1 prints "disabled" for none. */
export const callOf = (value) => {
  const v = norm(value || '');
  return /^(disabled|%)$/i.test(v) ? '' : v;
};

export function formFromDisplay(display) {
  const [, s] = parse(display);
  const values = {};
  const notes = [];

  if (s.MYCALL && norm(s.MYCALL) !== 'NOCALL') values.call = norm(s.MYCALL);

  // UIDIGI "ON WIDE1-1,WIDE3-3,WIDE3-2" (or "OFF ..."): the calls it answers once
  const uidigi = norm(s.UIDIGI || '');
  const uidigiOn = /^ON\b/.test(uidigi);
  const uiCalls = uidigi.replace(/^(ON|OFF)\s*/, '').split(',').map((c) => c.trim()).filter(Boolean);
  const traced = /^WIDE\b/.test(norm(s.UITRACE || ''));
  const pbbsKb = Number(firstNumber(s.PBBS) || 0);
  const mypbbs = callOf(s.MYPBBS);
  const ptextRaw = (s.PTEXT || '').trim();
  // Factory state: 9.1 gives PBBS 100 and a MYPBBS by itself, with DIGIPEAT and
  // HID on and no greeting; a PBBS set up from here has HID OFF
  const factory = pbbsKb > 0 && !ptextRaw && /^ON\b/.test(norm(s.HID || ''))
    && /^ON\b/.test(norm(s.DIGIPEAT || '')) && !uidigiOn;
  if (norm(s.INTFACE || '') === 'KISS') {
    values.mode = 'kiss';
  } else if (uidigiOn && uiCalls.includes('WIDE1-1')) {
    values.mode = traced ? 'wide' : 'fillin';
  } else if (factory) {
    values.mode = 'fillin';
    notes.push('the TNC shows the factory defaults: nothing is set up yet');
  } else if (pbbsKb > 0 && mypbbs) {
    values.mode = 'pbbs';
  } else if (/^ON\b/.test(norm(s.DIGIPEAT || ''))) {
    values.mode = 'digi';
    if (pbbsKb > 0) notes.push('PBBS memory is on without a MYPBBS: this looks like the factory defaults');
  } else {
    values.mode = 'fillin';
    notes.push('neither an APRS digipeater, a packet digipeater nor a PBBS is set up on the TNC');
  }
  // MYREMOTE is read back; the password is not, it has to be typed again
  const myremote = callOf(s.MYREMOTE);
  values.remoteOn = Boolean(myremote) && values.mode !== 'kiss';
  values.remoteCall = myremote;
  if (values.remoteOn) notes.push(`remote control is on (MYREMOTE ${myremote}): type the password again to keep it`);
  if (values.mode === 'wide') values.traps = uiCalls.filter((c) => c !== 'WIDE1-1').join(',');
  if (values.mode === 'wide' || values.mode === 'digi') values.alias = callOf(s.MYALIAS);
  if (values.mode === 'pbbs') {
    values.pbbsCall = mypbbs;
    values.pbbsSize = pbbsKb;
    const ptext = ptextRaw;
    // The default greeting stays implicit, so it follows a changed callsign
    values.ptext = !ptext ? '%' : (values.call && ptext === defaultPtext(mypbbs, values.call) ? '' : ptext);
    const users = firstNumber(s.PBUSERS);
    if (users !== null) values.pbbsUsers = Number(users);
  }

  const dwait = firstNumber(s.DWAIT);
  if (dwait !== null) values.dwaitMs = Number(dwait) * 10;
  const uidupe = firstNumber(s.UIDUPE);
  if (uidupe !== null) values.uidupe = Number(uidupe);
  const cd = norm(s.CD || '').toLowerCase();
  if (['software', 'internal', 'external'].includes(cd)) values.cd = cd;
  const txdelay = firstNumber(s.TXDELAY);
  // 30 is the firmware default: leave the box empty for it
  if (txdelay !== null) values.txdelay = txdelay === '30' ? '' : Number(txdelay);

  // Beacon: LT 1 "!DDMM.mmN/DDDMM.mmE#comment", LTP 1 "APN391 VIA WIDE2-1", BLT 1 "EVERY 00:30:00"
  const lt = (s['LT 1'] || '').trim();
  const pos = /^[!=](\d{4}\.\d{2}[NS])(.)(\d{5}\.\d{2}[EW])(.)(.*)$/.exec(lt);
  const every = /EVERY\s+(\d+):(\d+):(\d+)/.exec(s['BLT 1'] || '');
  const minutes = every ? Math.round((Number(every[1]) * 3600 + Number(every[2]) * 60 + Number(every[3])) / 60) : 0;
  if (pos) {
    values.beacon = minutes > 0;
    values.lat = fromAprs(pos[1]);
    values.lon = fromAprs(pos[3]);
    values.symbol = pos[2] + pos[4];
    values.comment = pos[5];
    const via = /\bVIA\s+(.*)$/i.exec(norm(s['LTP 1'] || ''));
    values.path = via ? via[1].replace(/\s+/g, '') : '';
    if (minutes) values.interval = minutes;
    if (!minutes) notes.push('LT 1 holds a position but BLT 1 does not send it: beacon left off');
    if (minutes > 30) notes.push(`beacon interval on the TNC is ${minutes} min; this page allows 1 to 30`);
  } else {
    values.beacon = false;
    if (lt) notes.push(`LT 1 is not a plain position beacon, not loaded: ${lt}`);
  }
  if (/^EVERY\s+[1-9]/.test(norm(s.BEACON || '')) && norm(s.BTEXT || '')) {
    notes.push('a BTEXT beacon is active; a setup from this page replaces it with the LT beacon');
  }
  return { values, notes };
}

// --- restore (mirrors kpc3-backup.py) -------------------------------------------------

/** Set last, in this order: XMITOK and ABAUD, then INTFACE (which may leave the prompt). */
export const LAST = ['XMITOK', 'ABAUD', 'INTFACE'];

/** Model from the VERSION answer, e.g. KPC3PMX-D62703122-9.0N -> KPC3P. */
export function parseVersionModel(answer) {
  const m = /\b([A-Z0-9]+)-[0-9A-F]+-\d+\.\d+[A-Z]*\s*$/.exec(answer || '');
  return m ? (MODEL_ALIASES[m[1]] || m[1]) : null;
}

/** Translate one DISPLAY entry into the command(s) that set it. */
export function commandsFor(key, raw) {
  const name = key.split(' ')[0];
  if (TEXT.has(name) || name === 'LT' || name === 'GPSHEAD') {
    if (raw.trim()) return [`${key} ${raw}`];
    if (name === 'CWIDTEXT') throw new ConfigError('empty CWIDTEXT cannot be set on this firmware, left at default');
    // GPSHEAD stores '%' literally; an empty argument clears it
    return name === 'GPSHEAD' ? [key] : [`${key} %`];
  }
  const val = raw.trim()
    .replace(/\s*\([^)]*\)$/, '') // "4 (4 sec)" -> "4"
    .replace(/\s+min$/, '') // "EVERY 30 min" -> "EVERY 30"
    .replace(/\s+/g, ' ');
  if (name === 'CTRL') return [...val.matchAll(/[AB] \S+/g)].map((m) => `CTRL ${m[0]}`); // one port per command
  if ((name === 'UIFLOOD' || name === 'UITRACE') && val.startsWith('disabled,')) {
    // Set the numbers with a placeholder alias, then disable the alias
    return [`${name} NONE,${val.slice('disabled,'.length)}`, `${name} %`];
  }
  if (val === 'disabled') return [`${key} %`];
  return [`${key} ${val}`.trimEnd()];
}

/** Check a backup file and pull out what the restore needs. */
export function readBackup(text) {
  const [meta, wanted] = parse(text);
  if (!wanted.MYCALL || !wanted.ABAUD) {
    throw new ConfigError('this file does not look like a backup (no MYCALL or ABAUD)');
  }
  const baud = Number(wanted.ABAUD.trim().split(/\s+/)[0]);
  if (!BAUDS.includes(baud)) throw new ConfigError(`unsupported ABAUD ${wanted.ABAUD.trim()} in the backup`);
  return {
    meta,
    wanted,
    mycall: wanted.MYCALL.trim().split(/\s+/)[0],
    baud,
    intface: norm(wanted.INTFACE || 'TERMINAL'),
    source: meta.VERSION ? `${meta.MODEL} ${meta.VERSION}` : null,
    secret: isSecret(`RTEXT ${wanted.RTEXT || ''}`),
    newuser: norm(wanted.INTFACE || '') === 'NEWUSER',
  };
}

/** The commands a restore can send, for the preview (fw null: nothing filtered). */
export function restorePlan(bk, fw = null) {
  const cmds = [];
  const skipped = [];
  const problems = [];
  for (const [key, raw] of Object.entries(bk.wanted)) {
    if (LAST.includes(key)) continue;
    if (fw && !fw.supports(key)) {
      skipped.push(key);
      continue;
    }
    try {
      cmds.push(...commandsFor(key, raw));
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      problems.push(`${key}: ${e.message}`);
    }
  }
  cmds.push(`XMITOK ${norm(bk.wanted.XMITOK || 'ON')}`, `ABAUD ${bk.baud}`);
  if (bk.intface !== 'TERMINAL') cmds.push(`INTFACE ${bk.intface}`, 'RESET');
  return { cmds, skipped, problems };
}
