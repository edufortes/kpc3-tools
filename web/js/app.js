// The page: wizard, connection, terminal/monitor and tools.

import {
  ConfigError, DEFAULTS, Firmware, MODES, beaconSettings, beaconText, checkCall, checkPassword, formFromDisplay, mask,
  plan, readBackup, restorePlan, validate, weakPassword,
} from './kpc3.js';
import {
  CallsignPromptError, NewuserError, SerialLine, TNC, TNCError, backup, beaconOnly, readClock, readRemote, readSettings,
  remoteControl, restore, sendClock, setup, transmitBeacon,
} from './tnc.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const form = $('#form');
const STORE = 'kpc3-web:v1';

const state = {
  port: null,
  line: null,
  tnc: null,
  fw: null, // Firmware once detected
  busy: false,
  step: 1,
  touched: new Set(),
  backedUp: false,
  newuser: false, // TNC seen in factory NEWUSER mode
  restore: null, // backup file picked for a restore: { name, text, bk }
  logEl: null,
};

// --- form values ---------------------------------------------------------------

const FIELDS = ['call', 'alias', 'traps', 'dwaitMs', 'uidupe', 'cd', 'txdelay', 'lat', 'lon', 'comment', 'path',
  'interval', 'pbbsCall', 'pbbsSize', 'ptext', 'pbbsUsers', 'remoteCall', 'remotePass', 'remotePass2'];
// Never written to the browser's storage
const SECRET_FIELDS = ['remotePass', 'remotePass2'];
const STEP_FIELDS = {
  2: ['call', 'alias', 'traps', 'dwait', 'uidupe', 'cd', 'txdelay', 'pbbsCall', 'pbbsSize', 'ptext', 'pbbsUsers',
    'remoteCall', 'remotePass', 'remotePass2'],
  3: ['lat', 'lon', 'symbol', 'comment', 'path', 'interval'],
};
// validate() reports dwait under its own name; the input is dwaitMs
const INPUT_OF = { dwait: 'dwaitMs', symbol: 'symbolCustom' };

function readForm() {
  const v = { mode: form.mode.value, beacon: form.beacon.checked, remoteOn: form.remoteOn.checked };
  for (const f of FIELDS) v[f] = form[f].value;
  const preset = form.symbolPreset.value;
  v.symbol = preset === 'custom' ? form.symbolCustom.value : preset;
  v.symbolPreset = preset;
  v.symbolCustom = form.symbolCustom.value;
  v.action = form.action.value;
  return v;
}

function writeForm(v) {
  form.mode.value = v.mode;
  form.beacon.checked = Boolean(v.beacon);
  form.remoteOn.checked = Boolean(v.remoteOn);
  for (const f of FIELDS) form[f].value = v[f] ?? '';
  form.symbolPreset.value = v.symbolPreset || (['/#', '1#', 'S#'].includes(v.symbol) ? v.symbol : 'custom');
  form.symbolCustom.value = v.symbolCustom || v.symbol || '';
}

function load() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORE)) || {};
  } catch { /* first visit */ }
  writeForm({ ...DEFAULTS, ...saved });
}

function save() {
  const { action, ...v } = readForm();
  for (const f of SECRET_FIELDS) delete v[f];
  localStorage.setItem(STORE, JSON.stringify(v));
}

// --- rendering --------------------------------------------------------------------

const firmware = () => state.fw || new Firmware('?', '?', null);

function render() {
  const v = readForm();
  const { cfg, errors } = validate(v);
  const mode = v.mode;

  $$('[data-mode]').forEach((el) => { el.hidden = !el.dataset.mode.split(' ').includes(mode); });
  $('[data-symbol-custom]').hidden = v.symbolPreset !== 'custom';
  $('#beacon-fields').hidden = !v.beacon;
  $('#remote-fields').hidden = !v.remoteOn;
  $('#remote-pass-help').textContent = passwordHelp(v.remotePass);
  const aprs = MODES[mode].aprs;
  if (aprs) {
    form.comment.placeholder = MODES[mode].comment;
    $('#comment-help').textContent = `Empty means "${MODES[mode].comment}".`;
  }
  if (mode === 'pbbs') {
    form.pbbsCall.placeholder = cfg.pbbsCall && !v.pbbsCall ? cfg.pbbsCall : 'N0CALL-11';
    form.ptext.placeholder = cfg.ptext && !v.ptext ? cfg.ptext : 'Welcome to ...';
    $('#ptext-help').textContent = `Up to 127 characters (${v.ptext.length} now). Empty: the greeting shown, `
      + 'with the main commands. % for none.';
  }

  // Field errors: only for fields the user has been through
  $$('.field-error', form).forEach((el) => el.remove());
  $$('[aria-invalid]', form).forEach((el) => el.removeAttribute('aria-invalid'));
  for (const [name, msg] of Object.entries(errors)) {
    if (!state.touched.has(name)) continue;
    const input = form[INPUT_OF[name] || name] || form[name];
    if (!input || input.closest('[hidden]')) continue;
    input.setAttribute('aria-invalid', 'true');
    const small = document.createElement('small');
    small.className = 'field-error';
    small.textContent = msg;
    input.insertAdjacentElement('afterend', small);
  }

  // Beacon text
  let beacon = '';
  if (cfg.beacon && !errors.lat && !errors.lon && !errors.symbol && !errors.comment) {
    const text = beaconText(cfg);
    beacon = `${cfg.call || 'N0CALL'}>${firmware().tocall}${cfg.path ? `,${cfg.path}` : ''}:${text}\n`
      + `${text.length} of 128 characters`;
  }
  $('#beacon-preview').textContent = beacon;

  // Command preview
  const fw = firmware();
  const label = $('#fw-label');
  label.textContent = state.fw ? `${fw} · ${fw.tocall}` : 'firmware not detected';
  label.classList.toggle('ok', Boolean(state.fw));
  const beaconOnlyAction = v.action === 'beacon';
  $('#action-beacon').hidden = !cfg.beacon;
  if (!cfg.beacon && beaconOnlyAction) form.action.value = 'full';

  const errs = Object.values(errors);
  if (errs.length) {
    $('#preview').textContent = `Fix first:\n- ${errs.join('\n- ')}`;
    $('#skipped').textContent = '';
  } else if (form.action.value === 'beacon') {
    $('#preview').textContent = beaconSettings(cfg, fw.tocall).join('\n');
    $('#skipped').textContent = 'No reset: only the beacon changes.';
  } else {
    const p = plan(cfg, fw);
    $('#preview').textContent = p.steps.map(mask).join('\n');
    $('#skipped').textContent = p.skipped.length
      ? `Not in firmware ${fw.version}, skipped: ${p.skipped.join(', ')}`
      : (state.fw ? '' : 'Connect the TNC to check the commands against its firmware.');
  }

  // Summary and gate
  $('#summary').innerHTML = '';
  const items = [`${MODES[mode].name} as ${cfg.call || '(no callsign)'}`];
  if (mode === 'wide') {
    items.push(`Answers WIDE1-1${cfg.traps?.length ? `, traps ${cfg.traps.join(', ')}` : ''}, WIDEn-N traced`
      + (cfg.alias ? `, alias ${cfg.alias}` : ''));
  } else if (mode === 'fillin') {
    items.push('Answers WIDE1-1 only');
  } else if (mode === 'digi') {
    items.push(`Repeats frames via ${cfg.call || 'MYCALL'}${cfg.alias ? ` or ${cfg.alias}` : ''}, no APRS digipeating`);
  } else if (mode === 'kiss') {
    items.push(`KISS at ${$('#baud').value} baud, for software on a computer; nothing else is set`);
  } else {
    items.push(`Mailbox ${cfg.pbbsCall || '?'}, ${v.pbbsSize} KB`
      + (cfg.pbbsUsers ? `, ${cfg.pbbsUsers} users at once` : ''));
    items.push(cfg.ptext === '%' ? 'No greeting' : `Greeting: ${cfg.ptext || '?'}`);
  }
  items.push((aprs ? `DWAIT ${v.dwaitMs || 0} ms, UIDUPE ${v.uidupe} s, ` : '') + `CD ${String(v.cd).toUpperCase()}`);
  if (aprs) items.push(cfg.beacon ? `Beacon every ${v.interval} min via ${cfg.path || 'direct'}` : 'No beacon');
  if (mode !== 'kiss') {
    items.push(cfg.remote ? `Remote control via ${cfg.remote}, password of ${v.remotePass.length} characters`
      : 'No remote control');
  }
  for (const text of items) {
    const li = document.createElement('li');
    li.textContent = text;
    $('#summary').append(li);
  }
  $('#backup-gate').hidden = form.action.value !== 'full';
  $('#gate-ok').checked ||= state.backedUp;
  $('#errors').hidden = !errs.length || state.step !== 4;
  $('#errors').textContent = errs.join(' · ');
  updateButtons(errs.length > 0);
  save();
  return { cfg, errors };
}

function updateButtons(hasErrors = Object.keys(validate(readForm()).errors).length > 0) {
  const connected = Boolean(state.tnc);
  const full = form.action.value === 'full';
  $('#apply').disabled = state.busy || !connected || hasErrors || (full && !$('#gate-ok').checked);
  $('#apply').textContent = connected ? 'Apply to TNC' : 'Connect the TNC to apply';
  for (const id of ['tx-beacon', 'do-backup', 'clock-read', 'clock-set', 'show', 'gate-backup', 'load-tnc',
    'to-terminal']) {
    $(`#${id}`).disabled = state.busy || !connected;
  }
  $('#restore-go').disabled = state.busy || !connected || !state.restore || !$('#restore-ok').checked
    || (restoreNeedsForce() && !$('#restore-force').checked);
  $('#restore-backup').disabled = state.busy || !connected;
  for (const id of ['rc-read', 'rc-set', 'rc-off']) $(`#${id}`).disabled = state.busy || !connected;
  $('#term-line').disabled = !connected || state.busy;
  $$('[data-send]').forEach((b) => { b.disabled = !connected || state.busy; });
  $('#connect').disabled = state.busy || !('serial' in navigator);
  $('#prev').disabled = state.step === 1;
  $('#next').hidden = state.step === 4;
}

// --- wizard -----------------------------------------------------------------------

function showStep(n) {
  state.step = n;
  $$('.step').forEach((el) => { el.hidden = Number(el.dataset.step) !== n; });
  $$('.steps button').forEach((b) => {
    const s = Number(b.dataset.step);
    b.classList.toggle('on', s === n);
    b.classList.toggle('done', s < n);
  });
  if (n === 3) {
    initMap();
    map?.invalidateSize();
  }
  render();
}

function touchStep(n) {
  for (const f of STEP_FIELDS[n] || []) state.touched.add(f);
}

$('#next').addEventListener('click', () => {
  touchStep(state.step);
  const { errors } = render();
  const blocking = (STEP_FIELDS[state.step] || []).filter((f) => errors[f]);
  if (blocking.length) return;
  showStep(Math.min(4, state.step + 1));
});
$('#prev').addEventListener('click', () => showStep(Math.max(1, state.step - 1)));
$$('.steps button').forEach((b) => b.addEventListener('click', () => {
  const n = Number(b.dataset.step);
  for (let s = 2; s < n; s++) touchStep(s);
  showStep(n);
}));

form.addEventListener('input', (e) => {
  const name = e.target.name;
  if (name) state.touched.add(Object.keys(INPUT_OF).find((k) => INPUT_OF[k] === name) || name);
  if (name === 'lat' || name === 'lon') moveMarker();
  render();
});
form.addEventListener('submit', (e) => e.preventDefault());
$('#gate-ok').addEventListener('change', () => updateButtons());

$('#copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('#preview').textContent);
  $('#copy').textContent = 'Copied';
  setTimeout(() => { $('#copy').textContent = 'Copy'; }, 1500);
});

// --- map ----------------------------------------------------------------------------

let map = null;
let marker = null;

function initMap() {
  if (map || !form.beacon.checked) return;
  if (!window.L) {
    $('.map-wrap').classList.add('map-off');
    return;
  }
  const lat = Number(form.lat.value);
  const lon = Number(form.lon.value);
  const has = form.lat.value !== '' && form.lon.value !== '';
  map = L.map('map').setView(has ? [lat, lon] : [20, 0], has ? 12 : 2);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(map);
  map.on('click', (e) => setPosition(e.latlng.lat, e.latlng.lng, false));
  moveMarker();
}

function setPosition(lat, lon, center = true) {
  form.lat.value = lat.toFixed(5);
  form.lon.value = lon.toFixed(5);
  state.touched.add('lat');
  state.touched.add('lon');
  moveMarker(center);
  render();
}

function moveMarker(center = false) {
  if (!map) return;
  const lat = Number(form.lat.value);
  const lon = Number(form.lon.value);
  if (form.lat.value === '' || form.lon.value === '' || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
  if (marker) {
    marker.setLatLng([lat, lon]);
  } else {
    marker = L.marker([lat, lon]).addTo(map);
    center = true;
  }
  if (center) map.setView([lat, lon], Math.max(map.getZoom(), 13));
}

form.beacon.addEventListener('change', () => {
  if (form.beacon.checked) setTimeout(initMap);
});

$('#locate').addEventListener('click', () => {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (p) => setPosition(p.coords.latitude, p.coords.longitude),
    (e) => alert(`Could not get the location: ${e.message}`),
    { enableHighAccuracy: true, timeout: 15000 },
  );
});

// --- logging ------------------------------------------------------------------------

function log(msg, cls = '') {
  const el = state.logEl;
  if (!el) return;
  if (el.id === 'setup-log') $('#setup-log-wrap').hidden = false;
  const line = document.createElement('div');
  line.textContent = msg;
  if (cls) line.className = cls;
  else if (msg.startsWith('>')) line.className = 'cmd';
  else if (/^(warning|skip)/.test(msg)) line.className = 'err';
  el.append(line);
  el.scrollTop = el.scrollHeight;
  // Bring the log into view if the action that writes to it is far down the page
  const box = el.getBoundingClientRect();
  if (box.bottom < 0 || box.top > window.innerHeight) el.scrollIntoView({ block: 'nearest' });
}

function showNewuser(on) {
  state.newuser = on;
  $('#newuser').hidden = !on;
}

/** A new TNC waits for its callsign before anything else: ask for one. */
function askCallsign() {
  const answer = prompt('The TNC is new and asks for its callsign (MYCALL) before anything else. '
    + 'Callsign to give it:', form.call.value);
  if (answer === null) return null;
  try {
    return checkCall(answer);
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    alert(e.message);
    return null;
  }
}

/** Run one TNC operation: one at a time, logged, errors shown. */
async function run(logEl, fn) {
  if (state.busy) return;
  state.busy = true;
  state.logEl = logEl;
  updateButtons();
  try {
    try {
      return await fn(state.tnc);
    } catch (e) {
      if (!(e instanceof CallsignPromptError)) throw e;
      const call = askCallsign();
      if (!call) throw e;
      state.tnc.promptCall = call;
      log(`Answering the callsign prompt with ${call}`);
      return await fn(state.tnc);
    }
  } catch (e) {
    if (e instanceof NewuserError) showNewuser(true);
    log(`Error: ${e.message}`, 'err');
    if (!(e instanceof TNCError || e instanceof ConfigError)) console.error(e);
    return undefined;
  } finally {
    state.busy = false;
    updateButtons();
  }
}

// --- connection -----------------------------------------------------------------------

function setStatus(text, cls = '') {
  const el = $('#status');
  el.textContent = text;
  el.className = `status ${cls}`;
}

async function detect() {
  const baud = Number($('#baud').value);
  setStatus('Looking for the TNC…');
  const result = await run($('#tools-log'), async (tnc) => {
    const found = await tnc.find(baud);
    const info = await tnc.detect();
    return { found, ...info };
  });
  if (!result) {
    setStatus('Port open, no TNC found (see log below the tools)', 'err');
    return;
  }
  state.fw = result.fw.params ? result.fw : new Firmware(result.fw.model, result.fw.version, null);
  showNewuser(result.newuser);
  renderRestore();
  setStatus(`${result.fw} at ${result.found} baud · MYCALL ${result.mycall || '?'}`
    + (result.newuser ? ' · NEWUSER mode' : ''), result.newuser ? '' : 'ok');
  if (!form.call.value && result.mycall && result.mycall !== 'NOCALL') {
    form.call.value = result.mycall;
  }
  render();
}

$('#connect').addEventListener('click', async () => {
  try {
    const port = await navigator.serial.requestPort();
    await disconnect();
    state.port = port;
    state.line = new SerialLine(port);
    state.line.onData(termWrite);
    state.tnc = new TNC(state.line, (m) => log(m));
    await state.line.open(Number($('#baud').value));
    $('#disconnect').hidden = false;
    await detect();
  } catch (e) {
    if (e.name !== 'NotFoundError') setStatus(`Could not open the port: ${e.message}`, 'err');
  }
});

async function disconnect() {
  if (!state.line) return;
  await state.line.close();
  Object.assign(state, { port: null, line: null, tnc: null, fw: null });
  showNewuser(false);
  $('#disconnect').hidden = true;
  setStatus('Not connected');
  render();
}

$('#disconnect').addEventListener('click', disconnect);
if ('serial' in navigator) {
  navigator.serial.addEventListener('disconnect', (e) => {
    if (e.target === state.port) disconnect().then(() => setStatus('TNC unplugged', 'err'));
  });
}

// --- apply -------------------------------------------------------------------------------

$('#apply').addEventListener('click', async () => {
  const { cfg, errors } = render();
  if (Object.keys(errors).length) return;
  const baud = Number($('#baud').value);
  const logEl = $('#setup-log');
  logEl.innerHTML = '';
  if (form.action.value === 'beacon') {
    const ok = await run(logEl, async (tnc) => {
      await beaconOnly(tnc, cfg, baud);
      return true;
    });
    if (ok) log('Beacon updated.', 'ok');
    return;
  }
  if (!confirm(`Factory-reset the TNC and set it up as a ${MODES[cfg.mode].name.toLowerCase()} for ${cfg.call}?`)) return;
  const result = await run(logEl, (tnc) => setup(tnc, cfg, baud));
  if (!result) return;
  state.fw = result.fw.params ? result.fw : state.fw;
  showNewuser(false);
  if (cfg.mode === 'kiss') {
    log(`Done: the TNC now speaks KISS at ${baud} baud. Disconnect here and use it from your packet software. `
      + 'To change it again, connect here: the page sends the KISS exit first.', 'ok');
    setStatus(`${result.fw} at ${baud} baud · KISS mode`, 'ok');
    return;
  }
  log(`Done: ${cfg.call} is a ${MODES[cfg.mode].name.toLowerCase()} on firmware ${result.fw}.`, 'ok');
  const keys = /^(MYCALL|MYALIAS|MYPBBS|MYREMOTE|INTFACE|ABAUD|DIGIPEAT|UIDIGI|UIDWAIT|UIFLOOD|UITRACE|UIDUPE|HID|DWAIT|CD|BEACON|BTEXT|PBBS|PBUSERS|PTEXT|TXDELAY)\s/;
  for (const line of result.display.split('\n')) if (keys.test(line)) log(mask(line));
  setStatus(`${result.fw} at ${baud} baud · MYCALL ${cfg.call}`, 'ok');
  render();
});

$('#to-terminal').addEventListener('click', async () => {
  const logEl = $('#newuser-log');
  logEl.innerHTML = '';
  const baud = Number($('#baud').value);
  const result = await run(logEl, async (tnc) => {
    const found = await tnc.find(baud);
    return { found, ...(await tnc.leaveNewuser()) };
  });
  if (!result) return;
  if (result.newuser) {
    log('Still in NEWUSER mode after the reset.', 'err');
    return;
  }
  state.fw = result.fw.params ? result.fw : state.fw;
  showNewuser(false);
  setStatus(`${result.fw} at ${result.found} baud · MYCALL ${result.mycall || '?'}`, 'ok');
  render();
});

// --- read the TNC into the form -----------------------------------------------------------

const PRESETS = ['/#', '1#', 'S#'];

/** Put values read from a TNC or a backup into the wizard. */
function applyValues({ values, notes }, source) {
  const merged = { ...readForm(), ...values };
  if (values.symbol) {
    merged.symbolPreset = PRESETS.includes(values.symbol) ? values.symbol : 'custom';
    merged.symbolCustom = values.symbol;
  }
  writeForm(merged);
  // Show any problem in what was read right away
  for (const n of [2, 3]) touchStep(n);
  moveMarker(true); // only if the map exists; step 3 builds it otherwise
  render();
  const what = MODES[merged.mode].aprs ? (values.beacon ? `, beacon every ${values.interval} min` : ', no beacon') : '';
  log(`Loaded from ${source}: ${MODES[merged.mode].name.toLowerCase()} ${merged.call || ''}${what}`, 'ok');
  for (const note of notes) log(`note: ${note}`, 'err');
  log('Nothing was changed on the TNC. Review the steps, then apply.');
}

$('#load-tnc').addEventListener('click', async () => {
  const logEl = $('#setup-log');
  logEl.innerHTML = '';
  const result = await run(logEl, (tnc) => readSettings(tnc, Number($('#baud').value)));
  if (result) applyValues(result, 'the TNC');
});

async function downloadBackup(logEl) {
  const result = await run(logEl, (tnc) => backup(tnc, Number($('#baud').value)));
  if (!result) return false;
  const url = URL.createObjectURL(new Blob([result.text], { type: 'text/plain' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: result.filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  log(`Saved ${result.filename}`, 'ok');
  state.backedUp = true;
  return true;
}

$('#gate-backup').addEventListener('click', async () => {
  $('#setup-log').innerHTML = '';
  if (await downloadBackup($('#setup-log'))) {
    $('#gate-ok').checked = true;
    updateButtons();
  }
});

// --- restore -----------------------------------------------------------------------------------

function restoreNeedsForce() {
  const r = state.restore;
  if (!r) return false;
  const fw = state.fw;
  return !r.bk.source || Boolean(fw && fw.version !== '?' && (fw.model !== r.bk.meta.MODEL || fw.version !== r.bk.meta.VERSION));
}

function renderRestore() {
  const r = state.restore;
  $('#restore-info').hidden = !r;
  if (!r) return;
  const { bk } = r;
  const items = [
    bk.source ? `${r.name}: ${bk.source}${bk.meta.DATE ? `, saved ${bk.meta.DATE}` : ''}`
      : `${r.name}: no MODEL/VERSION header (a raw DISPLAY capture?)`,
    `MYCALL ${bk.mycall}, ${bk.baud} baud, INTFACE ${bk.intface}, ${Object.keys(bk.wanted).length} settings`,
  ];
  if (bk.secret) items.push('Holds a remote control password (RTEXT); it is restored but never shown.');
  if (bk.intface === 'KISS') {
    items.push('Ends in KISS mode: after the restore the TNC no longer answers commands. Use "Exit KISS" in the '
      + 'terminal to get the prompt back.');
  }
  if (bk.newuser) items.push('Saved in NEWUSER mode: it holds only a few settings.');
  if (bk.baud !== Number($('#baud').value)) items.push(`The computer will talk to the TNC at ${bk.baud} baud afterwards.`);
  $('#restore-summary').innerHTML = '';
  for (const text of items) {
    const li = document.createElement('li');
    li.textContent = text;
    $('#restore-summary').append(li);
  }
  const force = restoreNeedsForce();
  $('#restore-force-wrap').hidden = !force;
  $('#restore-force-text').textContent = bk.source
    ? `Restore anyway: the backup is from ${bk.source}, the TNC runs ${state.fw}. Settings this firmware lacks are skipped.`
    : 'Restore anyway: the file does not say which firmware it came from.';
  const fw = state.fw?.params ? state.fw : null;
  const p = restorePlan(bk, fw);
  $('#restore-cmds').textContent = [
    '# only the settings that differ from the factory defaults are sent',
    ...p.cmds.map(mask),
    ...p.skipped.map((k) => `# skipped, not in firmware ${fw.version}: ${k}`),
    ...p.problems.map((m) => `# ${m}`),
  ].join('\n');
  updateButtons();
}

$('#restore-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  state.restore = null;
  state.logEl = $('#tools-log');
  if (file) {
    const text = await file.text();
    try {
      state.restore = { name: file.name, text, bk: readBackup(text) };
    } catch (err) {
      if (!(err instanceof ConfigError)) throw err;
      log(`Error: ${file.name}: ${err.message}`, 'err');
    }
  }
  $('#restore-force').checked = false;
  renderRestore();
});

$('#restore-force').addEventListener('change', () => updateButtons());
$('#restore-ok').addEventListener('change', () => updateButtons());

$('#restore-backup').addEventListener('click', async () => {
  if (await downloadBackup($('#tools-log'))) {
    $('#restore-ok').checked = true;
    updateButtons();
  }
});

$('#restore-go').addEventListener('click', async () => {
  const { bk, name } = state.restore;
  if (!confirm(`Factory-reset the TNC and load ${name} (${bk.mycall})?`)) return;
  const result = await run($('#tools-log'), (tnc) => restore(tnc, bk, { force: $('#restore-force').checked }));
  if (!result) return;
  state.fw = result.fw;
  $('#baud').value = String(bk.baud);
  showNewuser(false);
  setStatus(`${result.fw} at ${bk.baud} baud · MYCALL ${bk.mycall}`
    + (bk.intface !== 'TERMINAL' ? ` · INTFACE ${bk.intface}` : ''), 'ok');
  log(`Restored ${result.sent.length} settings that differ from the factory defaults.`, 'ok');
  if (result.skipped.length) log(`Skipped, not in firmware ${result.fw.version}: ${result.skipped.join(', ')}`, 'err');
  for (const f of result.failed) log(`Not restored: ${f}`, 'err');
  if (result.differ.length) {
    log(`Read back different from the file: ${result.differ.join(', ')}`, 'err');
  } else if (!result.failed.length) {
    log('Read back: the TNC shows every restored setting as in the file.', 'ok');
  }
  renderRestore();
  render();
});

$('#restore-wizard').addEventListener('click', () => {
  const logEl = $('#setup-log');
  logEl.innerHTML = '';
  state.logEl = logEl;
  $('[data-tab="setup"]').click();
  applyValues(formFromDisplay(state.restore.text), state.restore.name);
});

// --- remote control ---------------------------------------------------------------------------

function passwordHelp(pw) {
  if (!pw) return 'Up to 127 printable characters. Never saved by this page and never shown.';
  return `${pw.length} characters.` + (weakPassword(pw) ? ' Short: every login sends some of its characters in '
    + 'the clear (amateur radio may not be encrypted). 40 or more random characters is much safer.' : '');
}

$('#rc-pass').addEventListener('input', () => { $('#rc-help').textContent = passwordHelp($('#rc-pass').value); });

function showRemote({ remote, passLength }) {
  $('#rc-out').textContent = remote
    ? `Remote control on: MYREMOTE ${remote}\nRTEXT ${passLength ? `set (${passLength} characters)` : 'empty!'}`
    : 'Remote control off (no MYREMOTE)';
  if (remote) $('#rc-call').value = remote;
}

$('#rc-read').addEventListener('click', async () => {
  const r = await run($('#tools-log'), async (tnc) => {
    await tnc.find(Number($('#baud').value));
    return readRemote(tnc);
  });
  if (r) showRemote(r);
});

$('#rc-set').addEventListener('click', async () => {
  const r = await run($('#tools-log'), (tnc) => {
    const call = checkCall($('#rc-call').value, 'remote callsign');
    const pass = checkPassword($('#rc-pass').value);
    if (pass !== $('#rc-pass2').value) throw new ConfigError('the two passwords differ');
    return remoteControl(tnc, call, pass, Number($('#baud').value));
  });
  if (!r) return;
  $('#rc-pass').value = '';
  $('#rc-pass2').value = '';
  showRemote(r);
  log(`Remote control set: ${r.remote}.`, 'ok');
});

$('#rc-off').addEventListener('click', async () => {
  if (!confirm('Disable remote control (clear MYREMOTE and RTEXT)?')) return;
  const r = await run($('#tools-log'), (tnc) => remoteControl(tnc, 'off', null, Number($('#baud').value)));
  if (r) {
    showRemote(r);
    log('Remote control disabled.', 'ok');
  }
});

// --- tools ----------------------------------------------------------------------------------

$('#do-backup').addEventListener('click', () => downloadBackup($('#tools-log')));

$('#tx-beacon').addEventListener('click', async () => {
  if (!confirm('Key the transmitter now and send the beacon stored on the TNC?')) return;
  const ok = await run($('#tools-log'), async (tnc) => {
    await transmitBeacon(tnc, Number($('#baud').value));
    return true;
  });
  if (ok) log('Check aprs.fi or a nearby station to see if it was received.', 'ok');
});

const utc = () => $('#clock-utc').checked;

function fmtOffset(off) {
  if (off === null) return 'unknown (clock not set or not readable)';
  if (Math.abs(off) < 1.5) return 'in sync (within 1 s)';
  return `${off > 0 ? '+' : ''}${Math.round(off)} s (${off > 0 ? 'ahead' : 'behind'})`;
}

async function showClock(prefix = '') {
  const [raw, off] = await readClock(state.tnc, utc());
  const now = new Date();
  const host = utc() ? `${now.toISOString().slice(0, 19).replace('T', ' ')} UTC` : now.toLocaleString();
  $('#clock-out').textContent = `${prefix}TNC clock:      ${raw}\nThis computer:  ${host}\nOffset:         ${fmtOffset(off)}`;
  return off;
}

$('#clock-read').addEventListener('click', () => run($('#tools-log'), async (tnc) => {
  await tnc.find(Number($('#baud').value));
  await showClock();
}));

$('#clock-set').addEventListener('click', () => run($('#tools-log'), async (tnc) => {
  await tnc.find(Number($('#baud').value));
  await sendClock(tnc, utc());
  const off = await showClock('Set. ');
  if (off === null || Math.abs(off) >= 2) throw new TNCError('the TNC clock does not match after setting it');
}));

$('#show').addEventListener('click', () => run($('#tools-log'), async (tnc) => {
  await tnc.find(Number($('#baud').value));
  $('#show-out').textContent = (await tnc.display()).split('\n').map(mask).join('\n');
}));

// --- terminal and monitor ---------------------------------------------------------------------

const term = $('#term');
let partial = null; // text node of the unfinished last line
const MAX_LINES = 3000;
// "N0CALL-9>APRS,WIDE1-1*,WIDE2-1 <UI>:", possibly after the prompt or a time stamp
const HEADER_RE = /^(?:cmd:)?(?:[\d/:\s]+)?([A-Z0-9]{1,6}(?:-\d{1,2})?)>([A-Z0-9]{1,6}(?:-\d{1,2})?)((?:,[A-Z0-9]{1,6}(?:-\d{1,2})?\*?)*)/i;
const heard = new Map();

function termWrite(text) {
  const clean = text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  const parts = clean.split('\n');
  for (let i = 0; i < parts.length; i++) {
    if (!partial) {
      partial = document.createElement('div');
      partial.raw = '';
      term.append(partial);
    }
    partial.raw += parts[i];
    partial.textContent = maskTerm(partial.raw);
    if (i < parts.length - 1) finishLine(partial);
  }
  while (term.childElementCount > MAX_LINES) term.firstElementChild.remove();
  if ($('#term-scroll').checked) term.scrollTop = term.scrollHeight;
}

/** mask() for terminal lines, which may start with the prompt: "cmd:RTEXT ..." */
function maskTerm(text) {
  return text.startsWith('cmd:') ? `cmd:${mask(text.slice(4))}` : mask(text);
}

function finishLine(el) {
  const text = el.raw;
  const m = HEADER_RE.exec(text);
  if (m) {
    el.className = 'pkt';
    noteHeard(m[1].toUpperCase(), m[3].slice(1));
  }
  partial = null;
}

function noteHeard(call, path) {
  const entry = heard.get(call) || { count: 0 };
  heard.set(call, { count: entry.count + 1, time: new Date(), path });
  const rows = [...heard.entries()].sort((a, b) => b[1].time - a[1].time).slice(0, 100);
  const tbody = $('#heard');
  tbody.innerHTML = '';
  for (const [c, h] of rows) {
    const tr = document.createElement('tr');
    // A zero-width space after each comma: long paths wrap between hops only
    for (const v of [c, h.count, h.time.toLocaleTimeString(), (h.path || 'direct').replaceAll(',', ',\u200b')]) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.append(td);
    }
    tbody.append(tr);
  }
}

$('#term-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.line || state.busy) return;
  const line = $('#term-line').value;
  $('#term-line').value = '';
  await state.line.write(`${line}\r`);
});

$$('[data-send]').forEach((b) => b.addEventListener('click', () => {
  if (!state.line || state.busy) return;
  // data-send holds escapes like \x03 and \r as text
  const text = b.dataset.send.replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\r/g, '\r');
  state.line.write(text);
}));

$('#term-clear').addEventListener('click', () => {
  term.innerHTML = '';
  partial = null;
});

// --- tabs and start -----------------------------------------------------------------------------

$$('[data-tab]').forEach((b) => b.addEventListener('click', () => {
  $$('[data-tab]').forEach((t) => t.setAttribute('aria-selected', String(t === b)));
  $$('.tab').forEach((s) => { s.hidden = s.id !== `tab-${b.dataset.tab}`; });
  if (b.dataset.tab === 'terminal') $('#term-line').focus();
}));

if (!('serial' in navigator)) {
  $('#unsupported').hidden = false;
  $('#connect').disabled = true;
}

load();
showStep(1);
