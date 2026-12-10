// A small KPC-3 simulator shaped like a Web Serial port, for the tests.
// It knows the prompt, autobaud, the callsign prompt, KISS exit, NEWUSER mode,
// RESET, DISPLAY, VERSION and setting parameters. Not a full TNC.

import { KNOWN_PARAMS } from '../js/kpc3.js';

const FACTORY = {
  MYCALL: 'NOCALL', INTFACE: 'NEWUSER', ABAUD: '0', UIDIGI: 'OFF', DIGIPEAT: 'ON', HID: 'ON',
  CD: 'INTERNAL', DWAIT: '0', UIDWAIT: 'OFF', UIDUPE: '0', PBBS: '100', MONITOR: 'ON', MRPT: 'ON',
  BEACON: 'EVERY 0', BTEXT: '', MYALIAS: 'disabled', XMITOK: 'ON', TXDELAY: '30', UITRACE: 'disabled,30',
  UIFLOOD: 'disabled,28,ID', RTEXT: '', UNPROTO: 'CQ', CR: 'ON',
  // 9.1 shows an unset call as "disabled" and picks MYPBBS and MYNODE by itself
  MYREMOTE: 'disabled', NUMNODES: '0',
};

export class FakeTNC {
  constructor({ baud = 9600, version = '9.1', state = 'prompt', intface = 'TERMINAL', mycall = 'N0CALL-10' } = {}) {
    this.tncBaud = baud;
    this.version = version;
    this.state = state; // prompt | autobaud | callsign | kiss
    const base = mycall.split('-')[0];
    this.values = { ...FACTORY, INTFACE: intface, MYCALL: mycall, ABAUD: String(baud), MYPBBS: `${base}-1`, MYNODE: `${base}-7` };
    this.active = intface; // INTFACE only changes on RESET
    this.multi = {};
    this.input = '';
    this.sent = []; // command lines received at the prompt
    this.transmitted = []; // frames sent in converse mode
    this.portBaud = null;
  }

  // --- SerialPort shape ---
  async open({ baudRate }) {
    if (this.portBaud !== null) throw new Error('already open');
    this.portBaud = baudRate;
    this.readable = new ReadableStream({ start: (c) => { this.out = c; } });
    this.writable = new WritableStream({ write: (chunk) => this.receive(chunk) });
  }

  async close() {
    this.portBaud = null;
    this.readable = null;
    this.writable = null;
  }

  async setSignals() {}

  // --- behaviour ---
  emit(text) {
    if (this.portBaud !== this.tncBaud) return; // wrong speed: nothing readable
    const out = this.out;
    setTimeout(() => {
      try {
        out.enqueue(Uint8Array.from(text, (c) => c.charCodeAt(0)));
      } catch { /* closed meanwhile */ }
    }, 5);
  }

  receive(bytes) {
    const text = String.fromCharCode(...bytes);
    if (this.state === 'autobaud') {
      if (text.includes('*')) {
        this.tncBaud = this.portBaud;
        this.values.ABAUD = String(this.portBaud);
        this.state = 'callsign';
        this.emit('\r\nENTER YOUR CALLSIGN=>');
      }
      return;
    }
    if (this.portBaud !== this.tncBaud) return;
    if (this.state === 'kiss') {
      if (text.includes('\xc0\xff\xc0')) this.state = 'prompt';
      return;
    }
    for (const ch of text) {
      if (ch === '\x03') {
        if (this.state === 'converse') {
          this.state = 'prompt';
          this.input = '';
          this.emit('\r\ncmd:');
        }
        continue;
      }
      if (ch !== '\r') {
        this.input += ch;
        continue;
      }
      const line = this.input.trim();
      this.input = '';
      if (this.state === 'converse') {
        const frame = { from: this.values.MYCALL, to: this.values.UNPROTO, cr: this.values.CR, text: line };
        this.transmitted.push(frame);
        // On the air a little later, then shown by the monitor like the real 9.1
        const path = frame.to.replace(/\s+VIA\s+/i, ',');
        if (this.values.MONITOR === 'ON') setTimeout(() => this.emit(`${frame.from}>${path}: <UI>:\r\n${line}\r\n`), 700);
        continue;
      }
      if (this.state === 'callsign') {
        if (line) {
          this.values.MYCALL = line;
          this.state = 'prompt';
          this.emit('\r\ncmd:');
        } else {
          this.emit('\r\nENTER YOUR CALLSIGN=>');
        }
        continue;
      }
      this.command(line);
    }
  }

  command(line) {
    if (line) this.sent.push(line);
    const echo = line ? `${line}\r\n` : '\r\n';
    const reply = (body) => this.emit(echo + (body ? `${body}\r\n` : '') + 'cmd:');
    const upper = line.toUpperCase();
    const known = KNOWN_PARAMS[this.version];

    if (!line) return reply('');
    if (upper === 'RESTORE DEFAULT') {
      if (this.active === 'NEWUSER') return reply('Command not available in NEWUSER mode');
      this.values = { ...FACTORY, MYCALL: 'NOCALL' };
      this.active = 'NEWUSER';
      this.multi = {};
      this.emit(echo);
      this.state = 'autobaud';
      return;
    }
    if (upper === 'RESET') {
      this.active = this.values.INTFACE;
      if (this.active === 'KISS') {
        this.state = 'kiss'; // no banner, no prompt: KISS frames only
        return;
      }
      return this.emit(`${echo}\r\nKANTRONICS KPC3P VERSION ${this.version}\r\n(C) 1985-2005 KANTRONICS CO., INC.\r\ncmd:`);
    }
    if (upper === 'VERSION') {
      return reply(this.version === '8.3' ? 'EH?' : `KPC3P-F7FC05160-${this.version}`);
    }
    if (upper === 'DISPLAY') {
      const names = this.active === 'NEWUSER' ? ['ABAUD', 'INTFACE', 'MYCALL', 'XMITOK'] : [...known].sort();
      const lines = names.flatMap((n) => (['LT', 'LTP', 'BLT', 'GPSHEAD'].includes(n)
        ? [n, ...[1, 2, 3, 4].map((i) => `${i} ${this.multi[`${n} ${i}`] || ''}`.trimEnd())]
        : [`${n.padEnd(9)}${this.values[n] ?? 'OFF'}`]));
      return reply(lines.join('\r\n'));
    }
    if (['K', 'CONV', 'CONVE', 'CONVER', 'CONVERS'].includes(upper)) {
      this.state = 'converse';
      return this.emit(echo);
    }
    const m = /^(\S+)(?: (.*))?$/.exec(line);
    const name = m[1].toUpperCase();
    let value = m[2];
    if (!known.has(name)) return reply('?EH');
    if (this.active === 'NEWUSER' && ['XMITOK', 'UIDIGI'].includes(name)) {
      return reply('Command not available in NEWUSER mode');
    }
    if (['LT', 'LTP', 'BLT'].includes(name) && !value) {
      return reply([name, ...[1, 2, 3, 4].map((n) => `${n} ${this.multi[`${name} ${n}`] || ''}`.trimEnd())].join('\r\n'));
    }
    if (['LT', 'LTP', 'BLT'].includes(name) && value) {
      const [, slot, rest] = /^([1-4])(?: (.*))?$/.exec(value) || [];
      if (!slot) return reply('?bad');
      // Like 9.1: LTP cannot be cleared with %, and LT takes at most 127 characters
      if (name === 'LTP' && rest === '%') return reply('EH?');
      if (name === 'LT' && rest && rest.length > 127) return reply('Input ignored');
      this.multi[`${name} ${slot}`] = rest && rest !== '%' ? rest : '';
      return reply('');
    }
    if (name === 'DAYTIME') {
      if (value) this.clock = value;
      return reply(value ? '' : 'DAYTIME 12/09/2026 10:00:00');
    }
    const old = this.values[name] ?? '';
    if (value === undefined) return reply(`${name} ${old}`);
    if (value === '%' && (name === 'UIFLOOD' || name === 'UITRACE')) {
      // Disabling the alias keeps the numbers: "disabled,28,ID"
      this.values[name] = `disabled,${old.split(',').slice(1).join(',')}`;
    } else {
      this.values[name] = value !== '%' ? value : /^MY/.test(name) ? 'disabled' : '';
    }
    return reply(`${name} was ${old}`);
  }
}
