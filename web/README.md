# KPC-3 Plus web setup

A browser page that talks to a Kantronics KPC-3 Plus over the serial port (Web
Serial API) and sets it up as an APRS digipeater, a plain packet digipeater
or a personal mailbox (PBBS). It is a JavaScript port of
the Python tools in the parent folder and follows the same steps.

Plain HTML, CSS and JavaScript modules: no framework, no build step.

## What it does

- **Connect**: finds the TNC at any baud rate, gets it out of KISS mode or a
  converse session, and reads the model, firmware and `MYCALL`.
- **Setup** (wizard): choose what the TNC does, set the station, then review
  the exact commands and apply:
  - **fill-in** (WIDE1-1) or **wide coverage** (high site) APRS digipeater,
    with an optional position beacon set on a map;
  - **packet digipeater** (no APRS): `DIGIPEAT ON` with an optional alias,
    relays connected-mode frames too (e.g. to a Winlink gateway);
  - **personal mailbox (PBBS)**: memory size, PBBS callsign (default MYCALL
    with the next SSID), greeting (default: a welcome line with the main
    commands, `%` for none) and, on 9.x, users at once (`PBUSERS`).

  It runs the same sequence as `kpc3-setup.py fillin` / `fillin-beacon` /
  `wide` / `digi` / `pbbs`: `RESTORE DEFAULT`,
  autobaud, callsign, `INTFACE TERMINAL`, reset, firmware check (settings the
  firmware lacks, such as `UIDUPE` on 8.3, are skipped), clock, settings. A
  full setup asks for a backup or an explicit confirmation first. **Update the
  beacon only** changes the beacon on a running TNC without a reset.
- **Read settings from TNC**: reads the running configuration (`DISPLAY`) and
  fills in the wizard. The kind of setup comes from `UIDIGI` with WIDE1-1
  (fill-in, or wide when `UITRACE WIDE` is set), else `PBBS` with a `MYPBBS`
  (mailbox), else `DIGIPEAT ON` (packet digipeater). Then callsign, alias, trap
  paths (`UIDIGI` minus WIDE1-1), `DWAIT`, `UIDUPE`, `CD`, `TXDELAY`, the PBBS
  settings, and the beacon from `LT 1` / `LTP 1` / `BLT 1` (position, symbol,
  comment, path, interval). Changes nothing on the TNC. It notes what it could
  not load, e.g. a TNC in factory state or an `LT 1` that is not a plain
  position.
- **Transmit beacon now**: sends the beacon stored on the TNC (`LT 1` to the
  `LTP 1` destination and path) once, to test it. The firmware has no command
  for this, so the page sets `UNPROTO` to the beacon's path and `CR OFF`, sends
  the text in `CONVERSE` mode, leaves with Ctrl-C and restores `UNPROTO` and
  `CR`.
- **Terminal and monitor**: a raw terminal, plus a list of heard stations parsed
  from the packets the TNC prints with `MONITOR ON`.
- **Backup**: downloads the `DISPLAY` output in the `kpc3-backup.py` format.
  On 9.x the model and version come from `VERSION`, so no reset is needed;
  8.3 has no `VERSION` and is reset once to read its banner.
- **Restore**: loads a backup file (from this page or `kpc3-backup.py`, also a
  raw `DISPLAY` capture) the way `kpc3-backup.py restore` does:
  1. Checks that the TNC's model and firmware match the file; a different one
     needs "restore anyway", and settings it lacks are skipped and listed.
  2. Asks for a backup of the current setup first (or a confirmation).
  3. `RESTORE DEFAULT` at the backup's baud rate (also from NEWUSER mode or the
     callsign prompt), `INTFACE TERMINAL`, reset, `XMITOK OFF`, clock.
  4. Reads the factory defaults and sends only the settings that differ.
  5. `XMITOK` and `ABAUD` from the file, then reads `DISPLAY` back and lists
     every restored setting the TNC does not show as in the file.
  6. `INTFACE` last: a backup taken in KISS mode leaves the TNC in KISS (the
     page warns before; "Exit KISS" in the terminal gets the prompt back).

  A backup can also be opened in the setup wizard, to start a new setup from it.
- **NEWUSER mode and new TNCs**: a TNC in factory NEWUSER mode (after a reset to
  defaults or a cold start, e.g. a flat coin cell) shows only a few settings in
  `DISPLAY` and refuses some commands. The page says so in a banner and offers
  to switch it to TERMINAL mode (`INTFACE TERMINAL` and a reset, nothing else
  changes); reading settings and backups need that. A setup or restore handles
  it by itself. A brand-new TNC waiting at `ENTER YOUR CALLSIGN=>` answers
  nothing else: the page asks for the callsign to give it.
- **Clock**: reads the TNC clock or sets it from the computer (local or UTC).

`RTEXT` (the remote password) is masked on screen, as in the Python tools.
Backups contain it in clear text.

Not in the page (yet): the `kiss` and `remote` modes.

## Browsers

Web Serial works in Chrome, Edge and Opera on desktop. Firefox and Safari do
not have it; the page then shows the commands it would send but cannot connect.
The page must be served over HTTPS or from `localhost`.

## Run locally

```sh
cd web
python3 -m http.server 8000
# open http://localhost:8000 in Chrome
```

Opening `index.html` as a `file://` URL does not work (JavaScript modules and
Web Serial need a server).

The map uses Leaflet and OpenStreetMap tiles from the internet. Without a
connection, type the latitude and longitude instead.

## Files

| File | What it holds |
|---|---|
| `js/kpc3.js` | Firmware parameter lists, `DISPLAY` parsing, APRS coordinates, validation and the fill-in / wide / beacon commands (from `kpc3lib.py` and `kpc3-setup.py`) |
| `js/tnc.js` | Web Serial line, the TNC protocol (find, autobaud, commands, reset, factory reset) and the setup, beacon, backup and clock operations |
| `js/app.js` | The page: wizard, map, terminal, monitor, tools |
| `tests/` | Node tests, with `fake-tnc.mjs` simulating a TNC shaped like a serial port |

When a setting changes in `kpc3-setup.py`, change it in `js/kpc3.js` too.

## Tests

```sh
cd web
node --test tests/
```

The tests run the real protocol code against the simulated TNC: finding it at
another baud rate, leaving KISS mode, a full setup from `NEWUSER` mode on 8.3,
reading the settings back after a setup, updating only the beacon,
transmitting the beacon, a PBBS setup read back, a backup, NEWUSER mode and
the callsign prompt, a
backup, restore onto another TNC and second backup giving the same file, and a
restore refused onto another firmware unless forced.

## Not yet tested on a real TNC

The protocol is a line-by-line port of the Python tools, which are tested on
8.3, 9.0N and 9.1, but the web version itself has only run against the
simulator. To check on hardware: connecting through a USB serial adapter,
finding the TNC at a wrong baud rate, the full setup, and **transmit beacon
now** (new: the `CONVERSE` method is not in the Python tools).
