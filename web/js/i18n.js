// Page language: English and Spanish.
//
// Text the code builds comes from t('key', {vars}) and the files in lang/.
// Fixed page text stays written in English in index.html; elements carry
// data-i18n="key" (their HTML), data-i18n-ph (placeholder), data-i18n-title
// and data-i18n-aria (aria-label), and the Spanish file holds those keys too.
// What the TNC says and the commands themselves are never translated.

import en from './lang/en.js';
import es from './lang/es.js';

export const LANGS = { en, es };
const STORE = 'kpc3-web:lang';

let lang = 'en';

export const getLang = () => lang;

/** The language to start with: ?lang=, then the saved choice, then the browser's. */
export function initialLang() {
  if (typeof window === 'undefined') return 'en';
  const param = new URLSearchParams(window.location.search).get('lang');
  if (param in LANGS) return param;
  try {
    const saved = localStorage.getItem(STORE);
    if (saved in LANGS) return saved;
  } catch { /* storage off */ }
  const browser = (navigator.languages || [navigator.language]).map((l) => String(l).slice(0, 2).toLowerCase());
  return browser.find((l) => l in LANGS) || 'en';
}

/** Switch the language for t(); save sets it as the choice for later visits. */
export function setLang(code, { save = false } = {}) {
  lang = code in LANGS ? code : 'en';
  if (save && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORE, lang);
    } catch { /* storage off */ }
  }
  return lang;
}

/** The text for key in the current language ({name} filled from vars), English if missing. */
export function t(key, vars = {}) {
  const text = LANGS[lang][key] ?? en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (all, name) => (name in vars ? String(vars[name]) : all));
}

// English as written in the page, to go back to it after another language
const original = new WeakMap();
const ATTRS = { i18nPh: 'placeholder', i18nTitle: 'title', i18nAria: 'aria-label' };

/** Put the current language into the fixed text of root and below. */
export function translatePage(root = document) {
  const sel = '[data-i18n],[data-i18n-ph],[data-i18n-title],[data-i18n-aria]';
  const els = [...root.querySelectorAll(sel)];
  if (root.matches?.(sel)) els.unshift(root);
  for (const el of els) {
    if (!original.has(el)) {
      const o = { html: el.innerHTML };
      for (const attr of Object.values(ATTRS)) o[attr] = el.getAttribute(attr);
      original.set(el, o);
    }
    const o = original.get(el);
    const pick = (key, fallback) => (lang === 'en' || !key ? fallback : LANGS[lang][key] ?? fallback);
    if (el.dataset.i18n) el.innerHTML = pick(el.dataset.i18n, o.html);
    for (const [data, attr] of Object.entries(ATTRS)) {
      if (el.dataset[data]) el.setAttribute(attr, pick(el.dataset[data], o[attr]));
    }
  }
  if (root === document) document.documentElement.lang = lang;
}
