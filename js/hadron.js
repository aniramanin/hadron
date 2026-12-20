/* Hadron — observatório virtual da LIASTRA.
 * Página própria do observatório; os pacotes seguem para o Astrometry pelo ORB.Handoff.
 * Este arquivo fornece ao observatory.js o pequeno "App" de que ele precisa.
 */
(function () {
  'use strict';
  const ORB = window.ORB;
  const { I18N, Handoff } = ORB;
  const T = I18N.t;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const store = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } } };

  let toastT;
  function toast(msg, level = '', action) {
    const el = $('#toast'), b = $('#toastAct');
    $('#toastText').textContent = msg;
    if (action) { b.hidden = false; b.textContent = action.label; b.onclick = () => { el.className = 'toast'; action.fn(); }; } else b.hidden = true;
    el.className = 'toast on ' + level;
    clearTimeout(toastT); toastT = setTimeout(() => (el.className = 'toast'), action ? 12000 : 3600);
  }
  function download(name, content, type = 'text/plain') {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ---- envio para o Astrometry ----
  // A aba é aberta já no clique (antes de gravar) para o navegador não bloquear.
  function send(item) {
    const win = window.open('', 'liastra-astrometry');
    toast(T('hd.sending'));
    Handoff.put(item).then((id) => {
      const url = Handoff.ASTROMETRY_URL + '?hadron=' + id;
      if (win && !win.closed) { win.location.href = url; win.focus(); toast(T('hd.sent')); }
      else toast(T('hd.popup'), 'warn', { label: T('hd.toAstro'), fn: () => window.open(url, 'liastra-astrometry') });
    }).catch((e) => { if (win) win.close(); toast(String(e && e.message || e), 'err'); });
  }

  // ---- tema, idioma, tela cheia ----
  const themePref = () => store.get('orbita.theme', 'light');
  function applyTheme(pref = themePref()) {
    const t = pref === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : pref;
    document.documentElement.dataset.theme = t;
  }
  $('#btnTheme').onclick = () => { const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; store.set('orbita.theme', next); applyTheme(next); };
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (themePref() === 'auto') applyTheme(); });
  window.addEventListener('storage', (e) => { if (e.key === 'orbita.theme') applyTheme(); });
  function renderLangMenu() { $('#langMenu').innerHTML = I18N.names().map(([c, n]) => `<button data-l="${c}" class="${c === I18N.lang ? 'on' : ''}">${esc(n)}<small>${c}</small></button>`).join(''); }
  $('#btnLang').onclick = (e) => { e.stopPropagation(); renderLangMenu(); $('#langMenu').hidden = !$('#langMenu').hidden; };
  $('#langMenu').onclick = (e) => { const b = e.target.closest('[data-l]'); if (b) { I18N.set(b.dataset.l); $('#langMenu').hidden = true; } };
  document.addEventListener('click', (e) => { if (!e.target.closest('.lang-wrap')) $('#langMenu').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#langMenu').hidden = true; });
  $('#btnFull').onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); };
  document.addEventListener('fullscreenchange', () => { $('#btnFull').classList.toggle('on', !!document.fullscreenElement); document.body.classList.toggle('hd-full', !!document.fullscreenElement); });
  function applyLang() {
    I18N.apply();
    $('#langCode').textContent = I18N.lang.toUpperCase();
    document.documentElement.lang = { pt: 'pt-BR', zh: 'zh-CN' }[I18N.lang] || I18N.lang;
  }
  I18N.onChange(applyLang);
  applyTheme();
  applyLang();

  ORB.App = {
    T, toast, download,
    log: () => {},
    showModal: () => {},
    loadExternal: (pack) => send({ kind: 'pack', pack }),
    loadFiles: (files) => send({ kind: 'files', files }),
  };
})();
