# KPC-3 Plus web setup

A browser page that talks to a Kantronics KPC-3 Plus over the serial port (Web
Serial API) and sets it up as an APRS digipeater. It is a JavaScript port of
the Python tools in the parent folder and follows the same steps.

Plain HTML, CSS and JavaScript modules: no framework, no build step.

## What it does

- **Connect**: finds the TNC at any baud rate, gets it out of KISS mode or a
  converse session, and reads the model, firmware and `MYCALL`.
- **Digipeater setup** (wizard): choose **fill-in** (WIDE1-1) or **wide
  coverage** (high site), set the station, an optional position beacon (on a
  map), then review the exact commands and apply. It runs the same sequence as
  `kpc3-setup.py fillin` / `fillin-beacon` / `wide`: `RESTORE DEFAULT`,
  autobaud, callsign, `INTFACE TERMINAL`, reset, firmware check (settings the
  firmware lacks, such as `UIDUPE` on 8.3, are skipped), clock, settings. A
  full setup asks for a backup or an explicit confirmation first. **Update the
  beacon only** changes the beacon on a running TNC without a reset.
- **Read settings from TNC**: reads the running configuration (`DISPLAY`) and
  fills in the wizard: fill-in or wide (wide when `UITRACE WIDE` is set),
  callsign, alias, trap paths (`UIDIGI` minus WIDE1-1), `DWAIT`, `UIDUPE`, `CD`,
  `TXDELAY`, and the beacon from `LT 1` / `LTP 1` / `BLT 1` (position, symbol,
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
- **Clock**: reads the TNC clock or sets it from the computer (local or UTC).

`RTEXT` (the remote password) is masked on screen, as in the Python tools.
Backups contain it in clear text.

Not in the page (yet): restore, the `digi`, `kiss`, `pbbs` and `remote` modes.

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
transmitting the beacon and a backup.

## Not yet tested on a real TNC

The protocol is a line-by-line port of the Python tools, which are tested on
8.3, 9.0N and 9.1, but the web version itself has only run against the
simulator. To check on hardware: connecting through a USB serial adapter,
finding the TNC at a wrong baud rate, the full setup, and **transmit beacon
now** (new: the `CONVERSE` method is not in the Python tools).
