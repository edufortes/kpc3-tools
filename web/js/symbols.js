// APRS symbols: the sprite images and a picker. The artwork is the aprs.fi
// symbol set (github.com/hessu/aprs-symbols), in img/: 16 x 6 cells per table.

import { t, translatePage } from './i18n.js';

/** Symbols worth having at hand, with their English names (sym.<symbol> in lang/ for others). */
export const COMMON = [
  ['/#', 'Digipeater'],
  ['1#', 'Fill-in digipeater (WIDE1-1)'],
  ['/r', 'Repeater'],
  ['/m', 'Mic-E repeater'],
  ['E0', 'EchoLink node'],
  ['I0', 'IRLP node'],
  ['A0', 'AllStar node'],
  ['I&', 'iGate (Internet gateway)'],
  ['R&', 'Receive-only iGate'],
  ['/&', 'HF gateway'],
  ['/n', 'Packet node'],
  ['/B', 'BBS'],
  ['/]', 'Mailbox (PBBS)'],
  ['/-', 'House'],
  ['/y', 'Yagi antenna at home'],
  ['/`', 'Dish antenna'],
  ['/_', 'Weather station'],
  ['/W', 'National Weather Service site'],
  ['/o', 'Emergency operations center'],
  ['/c', 'Incident command post'],
  ['/h', 'Hospital'],
  ['/+', 'Red Cross'],
  ['/K', 'School'],
  ['/H', 'Hotel'],
  ['/;', 'Campground'],
  ['/E', 'Event (eyeball)'],
  ['\\L', 'Lighthouse'],
  ['/>', 'Car'],
  ['/[', 'Person'],
  ['/O', 'Balloon'],
];
const NAMES = Object.fromEntries(COMMON);

/** Table characters that put an overlay on an alternate-table symbol. */
export const isOverlay = (t) => /^[0-9A-Z]$/.test(t);

const cell = (sheet, ch, size) => {
  const i = ch.charCodeAt(0) - 33;
  return { image: `url(img/aprs-symbols-24-${sheet}@2x.png)`, pos: `${-(i % 16) * size}px ${-Math.floor(i / 16) * size}px` };
};

/** An element showing the symbol (table + code), with its overlay if any. */
export function symbolIcon(symbol, size = 24) {
  const el = document.createElement('span');
  el.className = 'sym';
  el.style.width = el.style.height = `${size}px`;
  el.style.backgroundSize = `${16 * size}px ${6 * size}px`;
  const [table, code] = String(symbol || '');
  if (!code || code.charCodeAt(0) < 33 || code.charCodeAt(0) > 126) return el;
  const layers = [cell(table === '/' ? 0 : 1, code, size)];
  if (isOverlay(table)) layers.unshift(cell(2, table, size));
  el.style.backgroundImage = layers.map((l) => l.image).join(',');
  el.style.backgroundPosition = layers.map((l) => l.pos).join(',');
  el.title = `${symbol}${NAMES[symbol] ? `: ${symbolName(symbol)}` : ''}`;
  return el;
}

/** The symbol's name in the page language, '' for symbols outside COMMON. */
export function symbolName(symbol) {
  if (!NAMES[symbol]) return '';
  const name = t(`sym.${symbol}`);
  return name === `sym.${symbol}` ? NAMES[symbol] : name;
}

const CODES = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i));

let dialog = null;

/** Build the picker again on next use, e.g. in another language. */
export function resetPicker() {
  dialog?.remove();
  dialog = null;
}

/** Open the picker for a hidden input holding the symbol; calls done() after a pick. */
export function pickSymbol(input, done) {
  dialog ??= buildDialog();
  dialog.target = { input, done };
  const overlay = dialog.querySelector('[name=overlay]');
  overlay.value = isOverlay(input.value[0]) ? input.value[0] : '';
  overlay.dispatchEvent(new Event('input'));
  dialog.showModal();
  dialog.querySelectorAll('.sym-pane').forEach((p) => { p.scrollTop = 0; });
}

function buildDialog() {
  const d = document.createElement('dialog');
  d.className = 'sym-dialog';
  d.innerHTML = `<form method="dialog">
    <header><h3 data-i18n="sym.title">APRS symbol</h3><button value="cancel" aria-label="Close" data-i18n-aria="sym.close">×</button></header>
    <div class="sym-tabs" role="tablist">
      <button type="button" data-tab="common" class="on" data-i18n="sym.common">Common</button>
      <button type="button" data-tab="primary" data-i18n="sym.primary">Primary table /</button>
      <button type="button" data-tab="alternate" data-i18n="sym.alternate">Alternate table \\</button>
    </div>
    <div class="sym-pane" data-pane="common"></div>
    <div class="sym-pane sym-grid" data-pane="primary" hidden></div>
    <div class="sym-pane" data-pane="alternate" hidden>
      <label><span data-i18n="sym.overlay">Overlay character</span> <input name="overlay" maxlength="1" size="2" class="upper"
        placeholder="none" data-i18n-ph="sym.overlay.ph"> <small data-i18n="sym.overlay.help">0-9 or A-Z on top of the symbol, e.g. 1 for a fill-in digipeater</small></label>
      <div class="sym-grid"></div>
    </div>
    <p class="muted small"><span data-i18n="sym.credit">Symbols: aprs.fi symbol set,</span>
      <a href="https://github.com/hessu/aprs-symbols" target="_blank" rel="noopener">github.com/hessu/aprs-symbols</a>.</p>
  </form>`;
  const pick = (symbol) => {
    const { input, done } = d.target;
    input.value = symbol;
    d.close();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    done?.(symbol);
  };
  const button = (symbol, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.append(symbolIcon(symbol, 32));
    if (label) {
      const span = document.createElement('span');
      span.innerHTML = `${label} <code></code>`;
      span.querySelector('code').textContent = symbol;
      b.append(span);
    } else {
      b.title = symbol;
    }
    b.addEventListener('click', () => pick(symbol));
    return b;
  };
  const common = d.querySelector('[data-pane=common]');
  common.classList.add('sym-list');
  for (const [symbol] of COMMON) common.append(button(symbol, symbolName(symbol)));
  const primary = d.querySelector('[data-pane=primary]');
  for (const ch of CODES) primary.append(button(`/${ch}`));
  const altGrid = d.querySelector('[data-pane=alternate] .sym-grid');
  const overlay = d.querySelector('[name=overlay]');
  const fillAlt = () => {
    const table = isOverlay(overlay.value.toUpperCase()) ? overlay.value.toUpperCase() : '\\';
    altGrid.replaceChildren(...CODES.map((ch) => button(`${table}${ch}`)));
  };
  overlay.addEventListener('input', fillAlt);
  fillAlt();
  d.querySelectorAll('.sym-tabs button').forEach((b) => b.addEventListener('click', () => {
    d.querySelectorAll('.sym-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    d.querySelectorAll('.sym-pane').forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
  }));
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  document.body.append(d);
  translatePage(d);
  // Opening it again on the overlay tab keeps the overlay field in step
  d.addEventListener('close', fillAlt);
  return d;
}
