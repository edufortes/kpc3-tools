// Talking to the TNC over Web Serial: a port of the TNC class in kpc3lib.py
// plus the setup, backup and clock operations of the Python tools.

import {
  BAUDS, ERROR_MARKS, Firmware, KISS_EXIT, KNOWN_PARAMS, SECRET, baseSettings, beaconSettings, displayParams,
  ConfigError, LAST, callOf, checkRemoteCall, commandsFor, remoteSettings, formFromDisplay, mask, modeSettings, norm, parse, parseBanner, parseVersion,
  parseVersionModel, tocall,
} from './kpc3.js';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class TNCError extends Error {}
/** The TNC is in factory NEWUSER mode: DISPLAY is incomplete, some commands are refused. */
export class NewuserError extends TNCError {}
/** The TNC waits at 'ENTER YOUR CALLSIGN=>' and nobody gave a callsign to answer with. */
export class CallsignPromptError extends TNCError {}

const encode = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);

function decode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return s;
}

/**
 * A Web Serial port (or anything shaped like one) as a text line: one reader
 * loop fills a buffer that the TNC code consumes, and every byte also goes to
 * the onData listeners (terminal, monitor).
 */
export class SerialLine {
  constructor(port) {
    this.port = port;
    this.buf = '';
    this.baud = null;
    this.listeners = new Set();
    this.waiters = new Set();
  }

  onData(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get isOpen() {
    return this.baud !== null;
  }

  async open(baud) {
    await this.close();
    await this.port.open({ baudRate: baud, bufferSize: 16384 });
    try {
      await this.port.setSignals?.({ dataTerminalReady: true, requestToSend: true });
    } catch {
      // Some adapters have no control lines: the KPC-3 does not need them
    }
    this.baud = baud;
    this.closing = false;
    this.writer = this.port.writable.getWriter();
    this.loop = this.readLoop();
  }

  async readLoop() {
    // A wrong baud rate gives framing errors: they end one reader but the port
    // offers a new readable, so keep going until close() or a fatal error
    while (this.port.readable && !this.closing) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (value?.length) this.push(decode(value));
        }
      } catch {
        // non-fatal (framing, parity, break, overrun) or the device was unplugged
      } finally {
        this.reader.releaseLock();
      }
    }
  }

  push(text) {
    this.buf += text;
    for (const fn of this.listeners) fn(text);
    for (const wake of this.waiters) wake();
  }

  async close() {
    if (this.baud === null) return;
    this.closing = true;
    try {
      await this.reader?.cancel();
    } catch { /* already gone */ }
    await this.loop;
    try {
      this.writer.releaseLock();
    } catch { /* already released */ }
    try {
      await this.port.close();
    } catch { /* unplugged */ }
    this.baud = null;
  }

  async write(text) {
    if (this.baud === null) throw new TNCError('serial port is not open');
    await this.writer.write(encode(text));
  }

  /** Drop what was received so far (pyserial reset_input_buffer). */
  clear() {
    this.buf = '';
  }

  waitData(ms) {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, Math.max(0, ms));
      this.waiters.add(done);
    });
  }

  /** Read for up to `seconds`, stop early when a pattern in `until` shows up. */
  async readFor(seconds, until = null) {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      if (until && until.some((p) => this.buf.includes(p))) {
        await sleep(100); // let the TNC finish the line
        break;
      }
      await this.waitData(end - Date.now());
    }
    const out = this.buf;
    this.buf = '';
    return out;
  }
}

export class TNC {
  constructor(line, log = () => {}) {
    this.line = line;
    this.log = log;
    this.lastProbe = '';
    this.promptCall = null; // callsign to answer the factory prompt with, if no other is given
  }

  get baud() {
    return this.line.baud;
  }

  async open(baud) {
    if (this.line.baud !== baud) await this.line.open(baud);
  }

  write(text) {
    return this.line.write(text);
  }

  readFor(seconds, until) {
    return this.line.readFor(seconds, until);
  }

  async probe(baud) {
    await this.open(baud);
    this.line.clear();
    await this.write('\r');
    this.lastProbe = await this.readFor(1.0, ['cmd:', 'CALLSIGN=>']);
    return this.lastProbe.includes('cmd:');
  }

  /** A new or freshly reset TNC can wait at 'ENTER YOUR CALLSIGN=>' and answer nothing else. */
  async answerCallsign(mycall) {
    mycall ||= this.promptCall;
    if (!mycall) {
      throw new CallsignPromptError("the TNC is at its factory 'ENTER YOUR CALLSIGN' prompt (nothing configured yet): "
        + 'run the setup first');
    }
    this.log(`TNC asks for callsign, sending ${mycall}`);
    await this.write(`${mycall}\r`);
    await this.readFor(3, ['cmd:']);
    return this.probe(this.baud);
  }

  /** Locate the command prompt, whatever state the TNC is in. */
  async find(preferred, mycall = null) {
    const bauds = [preferred, ...BAUDS.filter((b) => b !== preferred)];
    const breakOut = async (baud) => {
      await this.open(baud);
      await this.write(KISS_EXIT);
      await sleep(300);
      await this.write('\x03');
      await sleep(2500);
      return this.probe(baud);
    };
    const left = ' (left KISS mode or a converse session: INTFACE is TERMINAL now)';
    for (const baud of bauds) {
      if (await this.probe(baud)) return this.found(baud);
      if (this.lastProbe.includes('CALLSIGN=>') && await this.answerCallsign(mycall)) return this.found(baud);
      // A TNC in KISS mode is usually at the expected baud rate: try that first
      if (baud === preferred && await breakOut(baud)) return this.found(baud, left);
    }
    // Maybe in KISS mode or a connected/converse session at another baud rate
    for (const baud of bauds.slice(1)) {
      if (await breakOut(baud)) return this.found(baud, left);
    }
    // Maybe waiting for autobaud
    await this.open(preferred);
    if (await this.autobaud(8)) return this.found(preferred);
    throw new TNCError('no response from the TNC: check cable, power and port');
  }

  found(baud, how = '') {
    this.log(`TNC found at ${baud} baud${how}`);
    return baud;
  }

  /** After a default restore the TNC waits for '*' to learn the baud rate. */
  async autobaud(timeout = 30, mycall = null) {
    this.log(`Autobaud: sending '*' at ${this.baud} baud`);
    const end = Date.now() + timeout * 1000;
    let buf = '';
    while (Date.now() < end) {
      await this.write('*');
      buf += await this.readFor(1.0, ['cmd:', 'callsign', 'CALLSIGN']);
      if (buf.toLowerCase().includes('callsign') && mycall) {
        this.log('TNC asks for callsign');
        await this.write(`${mycall}\r`);
        buf += await this.readFor(3, ['cmd:']);
      }
      if (buf.includes('cmd:')) {
        await sleep(500);
        this.line.clear();
        return this.probe(this.baud);
      }
    }
    return false;
  }

  async cmd(line, { timeout = 3, check = true, quiet = false } = {}) {
    this.line.clear();
    await this.write(`${line}\r`);
    const resp = await this.readFor(timeout, ['cmd:']);
    const body = resp.replaceAll('\r', '').replaceAll('cmd:', '').trim();
    // Drop the echoed command line
    const lines = body.split('\n').filter((l) => l.trim() && l.trim() !== line);
    const errors = lines.filter((l) => l.trim().startsWith('?') || l.trim().startsWith('EH?')
      || ERROR_MARKS.some((e) => l.includes(e)));
    // For a password only errors are shown, never the echoed old value
    const hide = line.trim() ? SECRET.has(line.trim().split(/\s+/)[0].toUpperCase()) : false;
    const shown = mask(line);
    const shownLines = hide ? errors : lines;
    if (!quiet) this.log(`> ${shown}` + (shownLines.length ? `   [${shownLines.join(' | ')}]` : ''));
    if (check && errors.length) throw new TNCError(`TNC rejected '${shown}': ${errors.join(' | ')}`);
    if (check && !resp.includes('cmd:')) throw new TNCError(`no prompt after '${shown}'`);
    return lines.join('\n');
  }

  /** Soft reset, wait for the prompt, return the banner. */
  async reset() {
    this.line.clear();
    await this.write('RESET\r');
    this.log('> RESET');
    const banner = await this.readFor(6, ['cmd:']);
    for (let i = 0; i < 5; i++) {
      if (await this.probe(this.baud)) return banner;
      await sleep(1000);
    }
    throw new TNCError('TNC did not come back after RESET');
  }

  async factoryReset(baud, mycall) {
    this.log('> RESTORE DEFAULT');
    this.line.clear();
    await this.write('RESTORE DEFAULT\r');
    if ((await this.readFor(2, ['cmd:'])).includes('NEWUSER')) {
      // Refused in the factory NEWUSER mode (9.0N, 9.1), e.g. after a cold start
      this.log('RESTORE DEFAULT refused in NEWUSER mode, switching to TERMINAL first');
      await this.cmd('INTFACE TERMINAL');
      await this.reset();
      this.log('> RESTORE DEFAULT');
      this.line.clear();
      await this.write('RESTORE DEFAULT\r');
    }
    await sleep(4000);
    await this.readFor(1);
    if (this.line.baud !== baud) await this.line.open(baud);
    if (!await this.autobaud(40, mycall)) throw new TNCError('autobaud after RESTORE DEFAULT failed');
  }

  async display() {
    return this.cmd('DISPLAY', { timeout: 40, quiet: true });
  }

  /** Model, version and parameters. The version is only in the RESET banner on 8.3. */
  async identify(banner = null) {
    if (banner === null) banner = await this.reset();
    const [model, version] = parseBanner(banner);
    const display = await this.display();
    let params = displayParams(display);
    if (isNewuser(display) || !params.has('UIDIGI')) {
      // NEWUSER mode lists only a few parameters: not a usable reference
      this.log('warning: TNC is in NEWUSER mode, firmware parameters unknown');
      params = null;
    }
    if (version && params && !(version in KNOWN_PARAMS)) {
      this.log(`note: firmware ${version} not tested, using the parameters it reports`);
    }
    return { fw: new Firmware(model || '?', version || '?', params), display };
  }

  /** Version without a reset where possible: VERSION exists on 9.x only. */
  async version() {
    const answer = await this.cmd('VERSION', { check: false, quiet: true });
    const v = parseVersion(answer);
    if (v) return { model: parseVersionModel(answer), version: v, banner: null };
    const banner = await this.reset();
    const [model, version] = parseBanner(banner);
    return { model, version, banner };
  }

  /** Detect without changing anything (one soft RESET on 8.3). */
  async detect() {
    const { model, version } = await this.version();
    const display = await this.display();
    let params = displayParams(display);
    if (isNewuser(display) || !params.has('UIDIGI')) params = null;
    const fw = new Firmware(model || 'KPC3P', version || '?', params);
    const mycall = /^MYCALL\s+(\S+)/m.exec(display)?.[1] || null;
    return { fw, display, mycall, newuser: isNewuser(display) };
  }

  /** Leave NEWUSER mode: INTFACE TERMINAL and a reset, nothing else changes. */
  async leaveNewuser() {
    await this.cmd('INTFACE TERMINAL');
    await this.reset();
    return this.detect();
  }
}

export const isNewuser = (display) => /^INTFACE\s+NEWUSER/m.test(display);

function refuseNewuser(display, what) {
  if (isNewuser(display)) {
    throw new NewuserError(`the TNC is in NEWUSER mode (factory state), ${what}: switch it to TERMINAL first`);
  }
}

// --- operations ----------------------------------------------------------------

function clockStamp(date, utc) {
  const p = (n) => String(n).padStart(2, '0');
  const g = utc
    ? [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()]
    : [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()];
  return p(g[0] % 100) + g.slice(1).map(p).join('');
}

/** Send DAYTIME right at a second boundary, so the TNC starts in step. */
export async function sendClock(tnc, utc = false) {
  const now = Date.now();
  const target = Math.floor(now / 1000) * 1000 + (now % 1000 < 800 ? 1000 : 2000);
  await sleep(target - Date.now());
  await tnc.cmd(`DAYTIME ${clockStamp(new Date(target), utc)}`);
}

const DAYTIME_RE = /(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})/;

/** [raw DAYTIME text, TNC minus computer in seconds or null] */
export async function readClock(tnc, utc = false) {
  const raw = (await tnc.cmd('DAYTIME', { quiet: true })).replace('DAYTIME', '').trim();
  const host = Date.now();
  const m = DAYTIME_RE.exec(raw);
  if (!m) return [raw, null];
  const [mo, d, y, hh, mi, ss] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return [raw, null];
  const t = utc ? Date.UTC(y, mo - 1, d, hh, mi, ss) : new Date(y, mo - 1, d, hh, mi, ss).getTime();
  return [raw, (t - host) / 1000];
}

/** Factory reset and configure (kpc3-setup.py fillin / fillin-beacon / wide). */
export async function setup(tnc, cfg, baud) {
  await tnc.find(baud, cfg.call);
  await tnc.factoryReset(baud, cfg.call);
  for (const c of baseSettings(cfg)) await tnc.cmd(c);
  // Factory default may be NEWUSER mode; TERMINAL only takes effect after a reset
  const { fw } = await tnc.identify(await tnc.reset());
  tnc.log(`Firmware ${fw}`);
  const [keep, skipped] = fw.split(modeSettings(cfg, fw.tocall));
  for (const c of skipped) tnc.log(`skip  ${c}   (not in firmware ${fw})`);
  await tnc.cmd('XMITOK OFF');
  try {
    await sendClock(tnc);
  } catch (e) {
    tnc.log(`warning: could not set clock (${e.message})`);
  }
  for (const c of keep) await tnc.cmd(c);
  await tnc.cmd('XMITOK ON');
  const display = await tnc.display();
  if (cfg.mode === 'kiss') {
    // Last: from here on the TNC speaks KISS and has no prompt
    await tnc.cmd('INTFACE KISS');
    await tnc.write('RESET\r');
    tnc.log(`> RESET   (TNC now in KISS mode at ${tnc.baud} baud)`);
  }
  return { fw, display };
}

/** MYREMOTE and whether RTEXT is set (its length, never its text). */
export async function readRemote(tnc) {
  const value = async (name) => (await tnc.cmd(name, { quiet: true })).trim().replace(new RegExp(`^${name}\\s*`), '');
  return { remote: callOf(await value('MYREMOTE')), passLength: (await value('RTEXT')).length };
}

/** Enable, change or disable remote control on a running TNC, no reset (kpc3-setup.py remote). */
export async function remoteControl(tnc, remote, pass, baud) {
  await tnc.find(baud);
  if (remote !== 'off') {
    // Not a callsign the TNC already answers to; MYPBBS and MYNODE only while in use
    const value = async (name) => (await tnc.cmd(name, { quiet: true })).trim().split(/\s+/)[1] || '';
    const taken = { MYCALL: await value('MYCALL'), MYALIAS: callOf(await value('MYALIAS')) };
    if (await value('PBBS') !== '0') taken.MYPBBS = callOf(await value('MYPBBS'));
    if (!['', '0'].includes(await value('NUMNODES'))) taken.MYNODE = callOf(await value('MYNODE'));
    try {
      checkRemoteCall(remote, taken);
    } catch (e) {
      throw new TNCError(e.message);
    }
  }
  // Changing MYREMOTE reboots the TNC: cmd() waits for the prompt that follows
  for (const c of remoteSettings(remote, pass)) await tnc.cmd(c, { timeout: 8 });
  return readRemote(tnc);
}

/** Replace only the beacons on a running TNC, no reset (--beacon-only); unused slots are cleared. */
export async function beaconOnly(tnc, cfg, baud) {
  await tnc.find(baud);
  const { version } = await tnc.version();
  const mycall = (await tnc.cmd('MYCALL')).trim().split(/\s+/).pop();
  if (mycall !== cfg.call) tnc.log(`warning: TNC MYCALL is ${mycall}, not ${cfg.call}`);
  for (const c of beaconSettings(cfg, tocall(version), { clear: true })) await tnc.cmd(c);
}

/**
 * Transmit the stored beacon of slot n (LT n) once, now. The firmware has no
 * command for that, so: UNPROTO = LTP n (destination and path), CONVERS (K),
 * send the LT n text as one UI frame, Ctrl-C back to the prompt, then restore
 * UNPROTO and CR (CR OFF so no carriage return is appended to the packet).
 */
export async function transmitBeacon(tnc, baud, n = 1) {
  await tnc.find(baud);
  // The reply is "LT" plus numbered sub-lines; cmd() drops the "LT" line as the echo
  const slots = async (name) => parse(`${name}\n${await tnc.cmd(name, { quiet: true })}`)[1];
  const lt = await slots('LT');
  const ltp = await slots('LTP');
  const text = (lt[`LT ${n}`] || '').trim();
  const dest = norm(ltp[`LTP ${n}`] || '');
  if (!text) throw new TNCError(`no beacon stored on the TNC (LT ${n} is empty): set up a beacon first`);
  if (!dest) throw new TNCError(`LTP ${n} (beacon destination) is empty on the TNC`);
  const value = (name) => (/^\S+\s+(.*)$/.exec(name) || [])[1]?.trim() || '';
  if (value(await tnc.cmd('XMITOK', { quiet: true })) === 'OFF') {
    throw new TNCError('XMITOK is OFF: the TNC is not allowed to transmit');
  }
  const unproto = value(await tnc.cmd('UNPROTO', { quiet: true })) || 'CQ';
  const cr = value(await tnc.cmd('CR', { quiet: true })) || 'ON';
  await tnc.cmd(`UNPROTO ${dest}`);
  await tnc.cmd('CR OFF');
  let heard = false;
  try {
    tnc.log(`> K (CONVERS), sending to ${dest}: ${text}`);
    tnc.line.clear();
    await tnc.write('K\r');
    // In converse mode the TNC prints no prompt; a prompt means it refused
    const answer = await tnc.readFor(1, ['cmd:']);
    if (answer.includes('cmd:')) throw new TNCError(`CONVERS refused: ${answer.replace(/\s+/g, ' ').trim()}`);
    await tnc.write(`${text}\r`);
    await sleep(500);
    await tnc.write('\x03'); // Ctrl-C: back to command mode
    if (!(await tnc.readFor(3, ['cmd:'])).includes('cmd:') && !(await tnc.probe(tnc.baud))) {
      throw new TNCError('no prompt after leaving converse mode');
    }
    // With MONITOR ON the TNC prints its own frame once it is on the air; wait
    // for it so it does not end up in the answers to the commands below
    heard = (await tnc.readFor(8, [text])).includes(text);
  } finally {
    await tnc.cmd(`UNPROTO ${unproto}`);
    await tnc.cmd(`CR ${cr}`);
  }
  tnc.log(heard ? 'Beacon transmitted (the TNC monitored its own frame)'
    : 'Beacon handed to the TNC; it transmits when the channel is clear');
  return heard;
}

/** Read the running configuration back as wizard values (nothing changes on the TNC). */
export async function readSettings(tnc, baud) {
  await tnc.find(baud);
  const display = await tnc.display();
  if (!display.includes('MYCALL')) throw new TNCError('DISPLAY output looks incomplete');
  refuseNewuser(display, 'DISPLAY shows only a few settings');
  return formFromDisplay(display);
}

/** Read the configuration as a backup file (kpc3-backup.py backup). On 9.x the
 *  version comes from VERSION; 8.3 has none and needs the RESET banner. */
export async function backup(tnc, baud) {
  await tnc.find(baud);
  const { model, version } = await tnc.version();
  if (!model || !version) throw new TNCError('could not read the model and firmware version');
  tnc.log(`Model ${model}, firmware ${version}`);
  const display = await tnc.display();
  if (!display.includes('MYCALL')) throw new TNCError('DISPLAY output looks incomplete');
  refuseNewuser(display, 'a backup would hold only a few settings');
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  const time = `${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`;
  return {
    filename: `kantronics-${model}-${version}-${date}.txt`,
    text: `# MODEL ${model}\n# VERSION ${version}\n# DATE ${date} ${time}\n${display.trimEnd()}\n`,
  };
}

/**
 * Factory-reset the TNC and load a backup (kpc3-backup.py restore), then read
 * it back and list what the TNC does not show as in the file.
 */
export async function restore(tnc, bk, { force = false } = {}) {
  await tnc.find(bk.baud, bk.mycall);
  const [model, version] = parseBanner(await tnc.reset());
  if (!model) throw new TNCError('could not read the firmware version from the RESET banner');
  if (model !== bk.meta.MODEL || version !== bk.meta.VERSION) {
    const msg = bk.source ? `backup is from ${bk.source}, TNC is ${model} ${version}`
      : `backup has no MODEL/VERSION header, TNC is ${model} ${version}`;
    if (!force) throw new TNCError(`${msg} (allow a different firmware to restore anyway)`);
    tnc.log(`warning: ${msg}`);
  }

  await tnc.factoryReset(bk.baud, bk.mycall);
  await tnc.cmd('INTFACE TERMINAL');
  await tnc.reset();
  await tnc.cmd('XMITOK OFF');
  try {
    await sendClock(tnc);
  } catch (e) {
    tnc.log(`warning: could not set clock (${e.message})`);
  }

  // Only send what differs from the factory defaults; the same DISPLAY tells
  // which parameters this firmware has
  const display = await tnc.display();
  const [, defaults] = parse(display);
  const fw = new Firmware(model, version, displayParams(display));
  const sent = [];
  const skipped = [];
  const failed = [];
  for (const [key, raw] of Object.entries(bk.wanted)) {
    if (LAST.includes(key) || norm(raw) === norm(defaults[key] ?? '')) continue;
    if (!fw.supports(key)) {
      skipped.push(key);
      continue;
    }
    try {
      for (const c of commandsFor(key, raw)) {
        await tnc.cmd(c);
        await sleep(200);
      }
      sent.push(key);
    } catch (e) {
      if (!(e instanceof TNCError || e instanceof ConfigError)) throw e;
      failed.push(`${key}: ${e.message}`);
    }
  }
  await tnc.cmd(`XMITOK ${norm(bk.wanted.XMITOK || 'ON')}`);
  await tnc.cmd(`ABAUD ${bk.baud}`);

  // Read back before INTFACE changes (KISS leaves no prompt to ask)
  const [, after] = parse(await tnc.display());
  const differ = sent.filter((k) => norm(after[k] ?? '') !== norm(bk.wanted[k]));
  if (bk.intface !== 'TERMINAL') {
    await tnc.cmd(`INTFACE ${bk.intface}`);
    await tnc.write('RESET\r');
    tnc.log(`> RESET   (INTFACE ${bk.intface})`);
  }
  return { fw, sent, skipped, failed, differ };
}
