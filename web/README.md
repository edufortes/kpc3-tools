# KPC-3 Plus web setup

*[Leer en español](README.es.md)*

A web page that talks to a **Kantronics KPC-3 Plus** TNC over its serial port,
straight from the browser (Web Serial API). It sets the TNC up as an APRS
digipeater, a plain packet digipeater, a personal mailbox (PBBS) or a KISS
modem, reads its current settings, backs it up and restores it, sets its clock,
manages remote control, sends a test beacon, and shows the packets it hears.

It is a JavaScript port of the Python tools in the parent folder
(`kpc3-setup.py`, `kpc3-backup.py`, `kpc3-clock.py`) and runs the same command
sequences, so everything learned there about firmware 8.3, 9.0N and 9.1 applies
here too. Plain HTML, CSS and JavaScript modules: no framework, no build step.

![The setup wizard, connected to a TNC](docs/screenshots/setup-type.png)

- [Quick start](#quick-start)
- [Language](#language)
- [Requirements](#requirements)
- [Connecting](#connecting)
- [Setup wizard](#setup-wizard)
- [Read settings from TNC](#read-settings-from-tnc)
- [Terminal and monitor](#terminal-and-monitor)
- [Backup, clock and beacon](#backup-clock-and-beacon)
- [Passwords and privacy](#passwords-and-privacy)
- [How it works](#how-it-works)
- [Tests](#tests)
- [Hosting](#hosting)
- [Limitations](#limitations)

## Quick start

**Online:** open <https://edufortes.github.io/kpc3-tools/> in Chrome or Edge,
press **Connect TNC** and choose the serial port.

**Locally:**

```sh
cd web
python3 -m http.server 8000
```

Open <http://localhost:8000> in Chrome or Edge, pick the baud rate the TNC uses
(9600 if unsure, the page tries all of them), press **Connect TNC** and choose
the serial port.

Opening `index.html` as a `file://` URL does not work: JavaScript modules and
Web Serial need a web server (`localhost` or HTTPS).

## Language

The page speaks **English and Spanish**. It starts in the browser's language
and the **EN / ES** switch at the top changes it at once, without losing what
is in the form; the choice is kept for the next visit. A link can set it:
<https://edufortes.github.io/kpc3-tools/?lang=es>.

The commands, the TNC's answers and the beacon texts stay as they are: they go
to the TNC and over the air. The default beacon comments (`WIDE1-1 Fill-in
Digi`, `Wide-area Digi`) and the PBBS greeting stay in English too; change them
freely.

## Requirements

- **Browser**: Web Serial works in Chrome, Edge and Opera on desktop (Windows,
  macOS, Linux, ChromeOS). Firefox and Safari do not have it; the page then
  says so, and the wizard still shows the commands it would send.
- **Serial port**: the TNC's DB-25 or DB-9 serial port, usually through a USB
  serial adapter. On Linux the user needs access to the port (the `uucp` or
  `dialout` group).
- **Internet**, only for the map (Leaflet and OpenStreetMap tiles). Without it,
  type the latitude and longitude.

## Connecting

**Connect TNC** opens the port at the selected baud rate and looks for the
`cmd:` prompt, whatever state the TNC is in:

1. It tries the selected baud rate. If nothing answers, it sends the KISS exit
   (`C0 FF C0`) and Ctrl-C there, for a TNC in KISS mode or in a converse or
   connected session. Leaving KISS sets `INTFACE TERMINAL`.
2. Then it tries 9600, 1200, 19200, 4800, 2400 and 300, and the KISS exit at
   each of them.
3. Last, it sends `*` for a TNC waiting for autobaud.

Then it reads the model and firmware (`VERSION` on 9.x, the `RESET` banner on
8.3, which has no `VERSION`), the list of parameters this firmware has
(`DISPLAY`) and `MYCALL`. The status line shows them, e.g.
`KPC3P 9.1 at 9600 baud · MYCALL N0CALL-10`, and the command preview from then
on leaves out settings the firmware does not have.

**Disconnect** closes the port. Unplugging the adapter is noticed too.

### NEWUSER mode

![NEWUSER banner](docs/screenshots/newuser.png)

After `RESTORE DEFAULT`, or a cold start (a flat coin cell, a new EPROM), the
TNC is in its factory `NEWUSER` mode: `DISPLAY` lists only about a dozen
parameters and some commands are refused, `RESTORE DEFAULT` among them on 9.x.
The page says so in a banner. **Switch to TERMINAL mode** sends
`INTFACE TERMINAL` and a reset and changes nothing else; reading the settings,
making a backup and the full terminal need that. A full setup or a restore deals
with NEWUSER mode by itself.

### A brand-new TNC

A new TNC, or one reset to defaults that already learned the baud rate, can sit
at `ENTER YOUR CALLSIGN=>` and answer nothing else. Any action then asks for the
callsign to give it (prefilled from the wizard), answers the prompt and goes on.

## Setup wizard

Four steps. The **Commands** panel on the right always shows the exact commands
the TNC will receive, checked against its firmware once connected (with
**Copy**, e.g. to type them in by hand). The form is kept in the browser between
visits, except passwords.

### 1. Type

| Card | Use | Python equivalent |
|---|---|---|
| **Fill-in (WIDE1-1)** | Home or low-level digi filling holes in coverage | `kpc3-setup.py fillin` / `fillin-beacon` |
| **Wide coverage (high site)** | Mountaintop or tower, WIDEn-N with tracing and trap paths | `kpc3-setup.py wide` |
| **Packet digipeater (no APRS)** | Plain AX.25 repeater, e.g. to reach a Winlink gateway | `kpc3-setup.py digi` |
| **Personal mailbox (PBBS)** | Mailbox stations connect to over the air | `kpc3-setup.py pbbs` |
| **KISS TNC** | Modem for Dire Wolf, APRX, Xastir, `kissattach`, Winlink clients | `kpc3-setup.py kiss` |

Picking a type fills in what usually goes with it, as long as the field still
holds the previous type's value (or nothing), so whatever you typed stays:

| Type | SSID | Symbol | Beacon comment |
|---|---|---|---|
| Fill-in | `-1` | `1#` (digipeater, overlay 1) | `WIDE1-1 Fill-in Digi` |
| Wide coverage | `-2` | `/#` (digipeater) | `Wide-area Digi` |
| Packet digipeater | `-3` | | |
| PBBS | none (the mailbox gets the next SSID) | | |
| KISS | unchanged | | |

The APRS SSID recommendations give `-1` to `-4` to digipeaters; change the SSID
to the one your station uses.

### 2. Station

![Station step of a wide-coverage digi, with remote control](docs/screenshots/setup-station.png)

| Field | Modes | Default | Notes |
|---|---|---|---|
| Callsign (`MYCALL`) | all | SSID of the type | With SSID, e.g. `N0CALL-1` |
| Alias (`MYALIAS`) | wide, packet digi | none | A second name to route through, e.g. a place name |
| Trap paths | wide | `WIDE3-3,WIDE3-2` | Up to 3; repeated once and marked used |
| `DWAIT` (ms) | fill-in, wide | 0 | 0 to 2550 in 10 ms steps; a fill-in may wait 100-300 ms |
| `UIDUPE` (s) | fill-in, wide | 30 | 9.x only; 0 is off (the 9.1 factory default) |
| PBBS callsign (`MYPBBS`) | PBBS | `MYCALL` with the next SSID | Must differ from `MYCALL` |
| PBBS memory (KB) | PBBS | 100 | Battery-backed RAM for messages |
| Users at once (`PBUSERS`) | PBBS | firmware (1) | 9.x only |
| Greeting (`PTEXT`) | PBBS | welcome line with the main commands | Up to 127 characters; `%` for none |
| Carrier detect (`CD`) | all | software | `software` decodes the audio; `internal`, `external` |
| `TXDELAY` (10 ms) | all | firmware (30) | Empty keeps the firmware default |
| Remote control | all but KISS | off | See below |

![Station step of a PBBS](docs/screenshots/setup-pbbs.png)

**Remote control** (optional): a station that connects to the remote callsign
(`MYREMOTE`) and answers the password (`RTEXT`) challenge gets the command
prompt over the air. The remote callsign must not be one the TNC already
answers to (`MYCALL`, `MYALIAS`, the PBBS callsign). The password is typed
twice, 1 to 127 printable characters, not starting with `%` (that clears it);
under 20 characters the page warns: each login sends some of its characters in
the clear, as amateur radio may not be encrypted. The login itself is described
in the main [README](../README.md#remote-control---remote-remote-mode).

### 3. Beacons

![Beacons step: the station, a repeater, an object and a status text](docs/screenshots/setup-beacon.png)

Only for the APRS digipeaters (fill-in and wide); the other modes send none.
The TNC has four beacon slots (`LT 1` to `LT 4`), each with its own text,
destination and path (`LTP n`) and interval (`BLT n`). They use `LT`, not
`BTEXT`, so every beacon gets the proper APRS destination: the Kantronics
tocall for the firmware found (`APN383` on 8.3, `APN390` on 9.0N, `APN391` on
9.1).

| Beacon | What it can be |
|---|---|
| 1 | This station's position |
| 2 to 4 | Off, an **object**, a **repeater** or a **status text** |

One map holds a marker for every beacon with a position, showing its symbol
and number. **Clicking the map places** the beacon picked next to the map
(picking a kind of object switches it there; clicking a marker picks it too).
**Use my location** places it at the browser's location.

**Symbols** come from a picker, as on aprs.fi: a list of the common ones with
their names (digipeater, fill-in, repeater, EchoLink, IRLP, iGate, house,
weather station, ...), and the full primary (`/`) and alternate (`\`) tables,
with an overlay character (0-9, A-Z) for the alternate one. The images are the
[aprs.fi symbol set](https://github.com/hessu/aprs-symbols) by OH7LZB and
contributors.

![The symbol picker](docs/screenshots/symbols.png)

**Beacon 1, this station:**

| Field | Default | Notes |
|---|---|---|
| Position | | Map, **Use my location**, or decimal degrees (south and west negative) |
| Symbol | of the type: `1#` or `/#` | |
| Comment | of the type | Printable ASCII |
| Path | `WIDE2-1` | Empty for direct |
| Interval | 30 min | 1 to 30 |

**Object:** a place or a thing with its own position, e.g. a club station, a
net's meeting point or an event. Name (1 to 9 characters, shown on maps),
position, symbol, comment, path (`WIDE2-1`) and interval (30 min). Sent as a
permanent APRS object: `;Clubhouse*111111z5005.21N/00837.62E;Meets Fridays`.

**Repeater:** a voice repeater object in the APRS frequency format, which
APRS radios (Kenwood, Yaesu) show with a button to tune to it.

| Field | Notes | In the packet |
|---|---|---|
| Frequency | 100 to 999.995 MHz | `146.940MHz` |
| Tone | CTCSS on access (`T`), tone squelch both ways (`C`), DCS (`D`), no tone (`Toff`) or not given | `T088`, `C067`, `D023` |
| Offset | kHz, e.g. -600, +5000; 0 for simplex; empty to leave out | `-060` (10 kHz steps) |
| Range | km, 1 to 99, optional | `R40k` |
| Name | Up to 9 characters; empty: the frequency, as the spec suggests | `146.940` |
| Comment | After the fields above, e.g. a net time | |

Repeater objects go direct (no path) every 10 minutes by default, as the APRS
frequency spec recommends. Example:
`;146.940  *111111z5012.00N/00842.00Er146.940MHz T088 -060 R40k Net Wed 20h`.

**Status text:** up to 62 characters without a position, e.g. a net time or
what powers the digi: `>Fill-in digi, 12 V battery`.

Every beacon shows **Beacon as transmitted**, as other stations will see it,
with its length: the TNC takes at most 127 characters per `LT` text. Beacons
with the same interval go out together; that is fine for a few packets, but
on a busy channel give them different intervals.

### 4. Review and apply

![Review and apply, after a setup](docs/screenshots/setup-review.png)

The summary lists what the TNC will do. Two actions:

- **Full setup**: factory reset and configure from scratch. It wipes the
  current configuration and the PBBS messages, so it is only enabled after
  **Download a backup first** or ticking that no backup is needed, and asks
  once more before it starts.
- **Update the beacons only** (APRS digipeaters): sends only the four beacon
  slots to the running TNC, no reset. Slots that are off are cleared on the
  TNC (`BLT n EVERY 00:00:00`, `LT n %`, `LTP n GPS`, the factory value: 9.1
  refuses `LTP n %`). It warns if the TNC's `MYCALL` is not the one in the
  form.

A full setup runs the same sequence as `kpc3-setup.py`, shown step by step in
**Progress**:

1. Find the TNC (any baud rate, out of KISS, answering the callsign prompt).
2. `RESTORE DEFAULT`. In NEWUSER mode, which refuses it, first
   `INTFACE TERMINAL` and a reset.
3. Autobaud: send `*` at the selected baud rate, answer the callsign prompt.
4. `MYCALL`, `INTFACE TERMINAL`, `RESET` (TERMINAL only takes effect after a
   reset). The banner gives the firmware version, `DISPLAY` its parameters.
5. `XMITOK OFF`, set the clock from the computer (`DAYTIME`), the settings of
   the mode (those the firmware lacks are skipped and listed), `XMITOK ON`.
6. KISS only: `INTFACE KISS` and a reset.

Afterwards the main settings are read back into the log. A KISS TNC no longer
answers commands: disconnect and use it from the packet software. To change it
again, connect here; the page sends the KISS exit first.

### Commands per mode

All modes start with `CD SOFTWARE` (or the chosen carrier detect) and
`TXDELAY` if one is given, and end with `MYREMOTE` / `RTEXT` when remote
control is on.

| Fill-in | Wide coverage | Packet digipeater | PBBS |
|---|---|---|---|
| `UIDIGI ON WIDE1-1` | `UIDIGI ON WIDE1-1,WIDE3-3,WIDE3-2` | `DIGIPEAT ON` | `PBBS 100` |
| `DWAIT 0` | `UITRACE WIDE,30` | `MYALIAS` (alias or `%`) | `MYPBBS N0CALL-11` |
| `UIDWAIT ON` | `UIFLOOD %` | `UIDIGI OFF` | `HID OFF` |
| `DIGIPEAT OFF` | `DWAIT 0` | `HID OFF` | `BEACON EVERY 0` |
| `HID OFF` | `UIDWAIT OFF` | `BEACON EVERY 0` | `PTEXT` (greeting or `%`) |
| `BEACON EVERY 0` | `DIGIPEAT ON` | `MONITOR ON` | `PBUSERS` (if given, 9.x) |
| `MONITOR ON` | `MYALIAS` (alias or `%`) | `MRPT ON` | |
| `MRPT ON` | `HID OFF`, `BEACON EVERY 0` | `PBBS 0` | |
| `PBBS 0` | `MONITOR ON`, `MRPT ON` | | |
| `UIDUPE 30` (9.x) | `PBBS 0`, `UIDUPE 30` (9.x) | | |

With beacons, `BEACON EVERY 0` is followed by `BTEXT %` and, for every beacon
`n` that is on, `LT n <text>`, `LTP n <tocall> VIA <path>` (or just
`<tocall>` for direct) and `BLT n EVERY 00:<interval>:00`. KISS sends no
mode settings. The reasons behind each setting are in the main
[README](../README.md#kpc3-setuppy-setup-modes).

## Read settings from TNC

**Read settings from TNC** (next to the wizard steps) reads the running
configuration and fills in the wizard. Nothing changes on the TNC. The kind of
setup is recognised in this order:

| The TNC shows | Read as |
|---|---|
| `INTFACE KISS` | KISS TNC |
| `UIDIGI ON` with `WIDE1-1`, and `UITRACE WIDE` | wide coverage |
| `UIDIGI ON` with `WIDE1-1` | fill-in |
| `PBBS` above 0 and a `MYPBBS` | PBBS |
| `DIGIPEAT ON` | packet digipeater |

Then the callsign, alias, trap paths (the `UIDIGI` calls other than WIDE1-1),
`DWAIT`, `UIDUPE`, `CD`, `TXDELAY` (left empty when it is the default 30), the
PBBS settings (a greeting equal to the default one stays implicit, so it
follows a changed callsign) and the four beacons from `LT`, `LTP` and `BLT`:
the station's position in slot 1, and objects, repeaters (with frequency,
tone, offset and range taken apart again) and status texts in slots 2 to 4.
A slot with a text that `BLT` does not send is read as off. `MYREMOTE` is read back, the
password is not: type it again to keep remote control in a new setup.

Notes in the log point out what could not be loaded: a TNC that is none of the
above, an `LT 1` that is not a plain position, an `LT 2` to `4` that is not
an object or a status text, a beacon interval over 30 minutes, an active `BTEXT` beacon that a setup replaces. A TNC in NEWUSER mode
is refused with a pointer to the banner.

So a running digi can be loaded, changed (say its `DWAIT`) and set up again, or
loaded and switched to **Update the beacon only**.

## Terminal and monitor

![Terminal and the heard stations list](docs/screenshots/terminal.png)

A raw terminal on the TNC: type a command and Enter, or use the buttons
(**Ctrl-C**, **Exit KISS**, **MHEARD**, **MONITOR ON**). **Follow** keeps the
view at the newest line.

With `MONITOR ON` (set by every digipeater setup) the TNC prints each packet it
hears at the `cmd:` prompt. Packet headers are highlighted and collected in
**Heard stations**: callsign, number of packets, last time heard and the path.
A path with `*` was digipeated (the station marked `*` repeated it); without
it the station was heard direct.

The terminal shows everything the TNC sends, also while the page runs a setup
or a backup, so every step can be followed there.

## Backup, clock and beacon

![The tools tab, with a backup loaded for a restore](docs/screenshots/tools.png)

Messages of these tools appear in the log at the top of the tab.

### Transmit beacon now

Sends one of the beacons stored on the TNC (pick 1 to 4: `LT n`, to the
`LTP n` destination and path) once, right away, to check that it reaches the
network (look on aprs.fi or at a nearby station). The firmware has no command
for this, so the page:

1. reads `LT n` and `LTP n` and checks `XMITOK` is on;
2. saves `UNPROTO` and `CR`, sets `UNPROTO` to the beacon's destination and
   path and `CR OFF` (so no carriage return is added to the packet);
3. sends `K` (`CONVERS`, converse mode), the beacon text, then Ctrl-C back to
   the prompt;
4. waits up to 8 seconds for the TNC to show its own frame in the monitor,
   which confirms it went on the air (with `MONITOR ON`, as every digipeater
   setup sets);
5. restores `UNPROTO` and `CR`, also if something failed.

It asks before keying the transmitter. Nothing in the configuration changes.

### Remote control

Enables, changes or disables remote control on a running TNC, without a reset
(`kpc3-setup.py remote`). **Read current state** shows `MYREMOTE` and whether a
password is set (its length only). **Enable or change** checks that the remote
callsign is not one the TNC already answers to (`MYCALL`, `MYALIAS`, `MYPBBS`
while the PBBS is on, `MYNODE` while the node is on). Changing `MYREMOTE`
reboots the TNC; the page waits for it. **Disable** clears both.

### Backup

Downloads the configuration as `kantronics-<MODEL>-<VERSION>-<date>.txt`, the
same format as `kpc3-backup.py backup` (three `# MODEL`, `# VERSION`, `# DATE`
lines, then the `DISPLAY` output), so files work with both. On 9.x the version
comes from `VERSION`, without a reset; 8.3 is reset once to read the banner. A
TNC in NEWUSER mode is refused: the file would hold only a dozen settings.

### Restore

Loads a backup file (from this page, from `kpc3-backup.py`, or a raw
`DISPLAY` capture from a terminal program) into the TNC, like
`kpc3-backup.py restore`. After picking the file the page shows where it comes
from, its `MYCALL`, baud rate and `INTFACE`, whether it holds a remote password,
and the commands in it.

1. **Checks** the TNC's model and firmware against the file. A different one
   (or a file without the header) needs **Restore anyway**; settings that
   firmware lacks are skipped and listed.
2. **Asks for a backup** of the current setup first, or a confirmation.
3. **Factory reset** at the backup's baud rate (also from NEWUSER mode or the
   callsign prompt, answered with the file's `MYCALL`), `INTFACE TERMINAL`,
   reset, `XMITOK OFF`, the clock.
4. **Reads the factory defaults** and sends only the settings that differ.
   Settings the firmware refuses are listed at the end.
5. **`XMITOK` and `ABAUD`** from the file, then **reads `DISPLAY` back** and
   lists every restored setting the TNC does not show as in the file.
6. **`INTFACE`** last. A backup taken in KISS mode leaves the TNC in KISS; the
   page warns before.

Afterwards the page talks to the TNC at the backup's baud rate. **Open in the
setup wizard** loads a backup file into the wizard instead, to start a new
setup from it (the TNC is not touched).

### Clock

**Read clock** compares the TNC clock with the computer's. **Set from this
computer** sends `DAYTIME` exactly at a second boundary and reads it back. The
TNC has no time zone: it keeps local time (or UTC with **Use UTC**), so local
time has to be set again after a daylight saving change. Unlike
`kpc3-clock.py` the page cannot check that the computer clock is synchronised:
make sure it is.

### Current configuration

**Read configuration** shows the full `DISPLAY` output, with the remote
password hidden.

## Passwords and privacy

- The remote password (`RTEXT`) is never stored by the page and never shown:
  the password fields are not saved with the rest of the form, the command
  preview and the logs show `RTEXT ********`, and the terminal masks it too,
  also the old value the TNC echoes when it changes.
- **Backups contain the password in clear text**, because a restore needs it.
  Keep backup files private.
- Nothing leaves the computer except requests for map tiles (OpenStreetMap)
  and the Leaflet library (unpkg.com). There is no server side: the page only
  talks to the serial port.

## How it works

| File | What it holds |
|---|---|
| `index.html`, `style.css` | The page |
| `js/kpc3.js` | Firmware parameter lists, `DISPLAY` parsing, APRS coordinates, form validation, the commands of every mode, reading a configuration back into the form, the restore translation (from `kpc3lib.py`, `kpc3-setup.py`, `kpc3-backup.py`) |
| `js/tnc.js` | The serial line and the TNC protocol (find, autobaud, commands, reset, factory reset, NEWUSER), and the operations: setup, beacon only, transmit beacon, remote control, backup, restore, clock |
| `js/app.js` | The user interface: wizard, map, terminal, monitor, tools |
| `js/i18n.js`, `js/lang/` | The language switch and the texts: `en.js` holds what the code builds (the fixed English text is in `index.html`), `es.js` holds everything in Spanish |
| `js/symbols.js`, `img/` | APRS symbol images ([aprs.fi symbol set](https://github.com/hessu/aprs-symbols)) and the symbol picker |
| `tests/` | Node tests and `fake-tnc.mjs`, a simulated TNC |
| `tools/screenshots.mjs` | Regenerates `docs/screenshots/` (and `es/`, in Spanish) |

A few details of the serial side:

- One reader loop runs while the port is open. Everything it receives goes to
  a buffer the TNC code reads from, and to the terminal.
- At a wrong baud rate the adapter reports framing errors. In Web Serial such
  an error ends the current reader but the port stays usable, so the loop just
  takes a new reader.
- Trying another baud rate means closing and reopening the port.
- Commands work like the Python tools: clear the buffer, send the line, read
  until `cmd:`, drop the echo, and treat `EH?`, `?...`, `Input ignored`,
  `out of range` and `not available` as errors.

When a setting changes in the Python tools, change it in `js/kpc3.js` too: the
two are kept in step by hand.

Text on the page comes in two kinds. Fixed text is written in English in
`index.html` (or in markup the code builds) with a key, `data-i18n="key"` for
the content, `data-i18n-ph`, `data-i18n-title` and `data-i18n-aria` for
attributes; its Spanish goes in `js/lang/es.js`. Text the code builds goes
through `t('key', {values})`, with the English in `js/lang/en.js` and the
Spanish in `es.js`. The tests fail if a key is missing in either language.

## Tests

```sh
cd web
node --test tests/*.test.mjs
```

The tests run the real protocol code against `tests/fake-tnc.mjs`, a small
KPC-3 simulator shaped like a Web Serial port. It knows the prompt, autobaud,
the callsign prompt, KISS, NEWUSER mode, `RESET`, `DISPLAY`, `VERSION`,
`CONVERS` and setting parameters. Covered: finding the TNC at another baud
rate and in KISS mode; a full setup from NEWUSER mode on 8.3 (skipping
`UIDUPE`) and reading it back; PBBS and KISS setups; updating only the beacon;
transmitting the beacon; remote control (including a refused callsign, and the
password never in the log); a backup, restore onto another TNC and second
backup giving the same file; a restore refused onto another firmware unless
forced; NEWUSER mode and the callsign prompt; and the pure functions (settings
of every mode, validation, APRS coordinates, `DISPLAY` parsing, restore
translation). A test also checks the two languages: every key the page and the
code use exists in both, with the same placeholders.

The screenshots come from the same simulator:

```sh
cd web
npm install --no-save playwright-core
node tools/screenshots.mjs                 # uses the installed Google Chrome
CHROME=/path/to/chrome node tools/screenshots.mjs
```

## Hosting

The page is published on GitHub Pages by
[`.github/workflows/pages.yml`](../.github/workflows/pages.yml) on every push to
`main` that changes `web/`: it runs the tests, then publishes `index.html`,
`style.css`, `js/` and `img/` (not the tests, tools or screenshots). Any
other static web server over HTTPS works too; there is nothing to build.

## Limitations

- **Tested on a real KPC-3 Plus with firmware 9.1** (through a USB serial
  adapter), using the page's protocol code: finding the TNC at a wrong baud
  rate, in KISS mode and in NEWUSER mode, reading the settings, backup
  (identical to `kpc3-backup.py`), the clock, every setup mode read back,
  transmit beacon now, update the beacon only, remote control, and a restore
  over a different setup (with the reboots of `PBBS` and `MYREMOTE` mid-way)
  giving an identical backup. Firmware 8.3 and 9.0N have only run in the
  simulator so far, and the page's buttons themselves only in a browser
  against the simulator.
- The heard stations list understands the TNC's default monitor format
  (`CALL>DEST,PATH: <UI>:`); other `MSTAMP` or `HEADERLN` settings may not be
  recognised.
- In KISS mode the page has no monitor: it would have to decode KISS frames.
