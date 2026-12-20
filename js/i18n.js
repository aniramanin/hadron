/* ÓRBITA — i18n.js
 * Idiomas: pt, en, es, fr, de, zh. Textos em lang/*.js (window.ORB_LANG).
 * HTML: data-i18n (texto), data-i18n-html (HTML), data-i18n-title, data-i18n-ph, data-i18n-aria.
 */
(function () {
  'use strict';
  const ORB = (window.ORB = window.ORB || {});
  const LANGS = ['pt', 'en', 'es', 'fr', 'de', 'zh'];
  let cur = 'pt';
  const listeners = [];

  function detect() {
    try { const s = localStorage.getItem('orbita.lang'); if (s && LANGS.includes(s)) return s; } catch { /* */ }
    const nav = (navigator.languages || [navigator.language || 'pt']).map((l) => l.toLowerCase().slice(0, 2));
    return nav.find((l) => LANGS.includes(l)) || 'pt';
  }
  function pack(l) { return (window.ORB_LANG || {})[l] || {}; }
  /** Texto traduzido com variáveis {nome}. Cai para inglês e depois português. */
  function t(key, vars) {
    let s = (pack(cur).ui || {})[key];
    if (s === undefined) s = (pack('en').ui || {})[key];
    if (s === undefined) s = (pack('pt').ui || {})[key];
    if (s === undefined) return key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
    return s;
  }
  /** Conteúdo estruturado (lessons, quiz, packs…), com recuo para pt. */
  function content(name) { const c = pack(cur)[name]; return c !== undefined ? c : pack('pt')[name]; }
  function apply(root = document) {
    root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    root.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
    root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
    root.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
    root.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
    document.documentElement.lang = (pack(cur).meta || {}).code || cur;
  }
  function set(l) {
    if (!LANGS.includes(l)) l = 'pt';
    cur = l;
    try { localStorage.setItem('orbita.lang', l); } catch { /* */ }
    apply();
    listeners.forEach((fn) => fn(l));
  }
  /** Número com o separador decimal do idioma. */
  function num(v, d = 2) {
    if (!Number.isFinite(v)) return '—';
    const s = v.toFixed(d);
    return (pack(cur).meta || {}).decimal === ',' ? s.replace('.', ',') : s;
  }
  function names() { return LANGS.map((l) => [l, (pack(l).meta || {}).name || l]).filter(([l]) => window.ORB_LANG && window.ORB_LANG[l]); }

  cur = detect();
  ORB.I18N = { t, content, apply, set, num, names, onChange: (fn) => listeners.push(fn), get lang() { return cur; }, LANGS };
})();
