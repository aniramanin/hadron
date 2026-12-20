/* ÓRBITA — observatory.js
 * Observatório: o passo antes da medição. Planeja onde e quando olhar, busca imagens
 * reais no arquivo do Pan-STARRS1 (STScI/MAST), procura um asteroide nas imagens de
 * arquivo (precovery), "observa" com um telescópio virtual (estrelas Gaia DR3 e
 * asteroides reais do SkyBoT na posição do instante), gera o plano para um telescópio
 * de verdade e monta o pacote que vai para a análise ou para um ZIP.
 */
(function () {
  'use strict';
  const ORB = window.ORB;
  const { I18N, Astro, Sky, MPC, Catalog, FITS } = ORB;
  const App = ORB.App;
  const T = I18N.t;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = (v, d = 1) => I18N.num(v, d);
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };
  const nowJD = () => Date.now() / 86400000 + 2440587.5;
  const jd2iso = (jd) => new Date((jd - 2440587.5) * 86400000).toISOString();
  const utc = (jd, sec) => jd2iso(jd).slice(0, sec ? 19 : 16).replace('T', ' ');
  const tick = () => new Promise((r) => setTimeout(r, 0));

  // -------------------------------------------------------------------
  // Observatórios e telescópios
  // -------------------------------------------------------------------
  const SITES = [
    { code: 'F51', name: 'Pan-STARRS 1 · Haleakalā', lat: 20.7071, lon: -156.2559 },
    { code: 'I41', name: 'ZTF · Palomar', lat: 33.3563, lon: -116.8648 },
    { code: '874', name: 'Pico dos Dias · LNA (Brasil)', lat: -22.5344, lon: -45.5825 },
    { code: 'W86', name: 'LCO 1 m · Cerro Tololo (Chile)', lat: -30.1674, lon: -70.8048 },
    { code: 'Q63', name: 'LCO 1 m · Siding Spring (Austrália)', lat: -31.2729, lon: 149.0708 },
    { code: 'Z24', name: 'LCO 0,4 m · Teide (Espanha)', lat: 28.3003, lon: -16.5122 },
    { code: '500', name: 'geo', lat: null, lon: null },
    { code: 'custom', name: 'custom', lat: -23.55, lon: -46.63 },
  ];
  const TELS = {
    ps1: { aperture: 1.8, obstruction: 0.4, focal: 7920, pixel: 10, qe: 0.8, readNoise: 6, seeing: 1.1, skyMag: 21.0, exp: 45, frames: 4, interval: 16, W: 1400, H: 1400, filter: 'w' },
    ztf: { aperture: 1.22, obstruction: 0.35, focal: 3060, pixel: 15, qe: 0.8, readNoise: 8, seeing: 2.0, skyMag: 20.6, exp: 30, frames: 4, interval: 20, W: 1400, H: 1400, filter: 'r' },
    lco1: { aperture: 1.0, obstruction: 0.3, focal: 8000, pixel: 15, qe: 0.8, readNoise: 8, seeing: 1.6, skyMag: 20.8, exp: 60, frames: 4, interval: 12, W: 1600, H: 1600, filter: 'rp' },
    lco04: { aperture: 0.4, obstruction: 0.35, focal: 3200, pixel: 9, qe: 0.6, readNoise: 14, seeing: 2.0, skyMag: 20.3, exp: 90, frames: 4, interval: 12, W: 1500, H: 1000, filter: 'rp' },
    school: { aperture: 0.2, obstruction: 0.33, focal: 1000, pixel: 3.76, qe: 0.8, readNoise: 3, seeing: 3.0, skyMag: 19.5, exp: 60, frames: 5, interval: 10, W: 1600, H: 1200, filter: 'L' },
    custom: { aperture: 0.6, obstruction: 0.3, focal: 4800, pixel: 9, qe: 0.7, readNoise: 8, seeing: 2.0, skyMag: 20.5, exp: 60, frames: 4, interval: 15, W: 1400, H: 1400, filter: 'C' },
  };
  const TEL_FIELDS = [['aperture', 0.01], ['obstruction', 0.01], ['focal', 1], ['pixel', 0.01], ['qe', 0.01], ['readNoise', 0.1], ['seeing', 0.1], ['skyMag', 0.1], ['exp', 1], ['frames', 1], ['interval', 0.5], ['W', 1], ['H', 1]];

  const O = Object.assign({ view: 'plan', jd: null, site: 'F51', custom: { lat: -23.55, lon: -46.63, code: '' }, target: null, tel: 'ps1', telp: null, fov: 6, real: true, surprise: 1, artifacts: true, precName: '' }, get('orbita.obs', {}));
  if (!O.jd) O.jd = defaultNight();
  if (!O.telp) O.telp = { ...TELS[O.tel] };
  let suggestions = [], epochs = null, precov = null, fieldKnown = null, pack = null, blinkT = null;
  const save = () => put('orbita.obs', { view: O.view, jd: O.jd, site: O.site, custom: O.custom, target: O.target, tel: O.tel, telp: O.telp, fov: O.fov, real: O.real, surprise: O.surprise, artifacts: O.artifacts, precName: O.precName });

  function site() {
    const s = SITES.find((x) => x.code === O.site) || SITES[0];
    if (s.code === 'custom') return { code: O.custom.code || '500', name: T('obs.site.custom'), lat: +O.custom.lat, lon: +O.custom.lon };
    return { ...s, name: s.code === '500' ? T('obs.site.geo') : s.name };
  }
  function defaultNight(s = SITES[0]) {
    const n = Sky.night(nowJD(), s.lat ?? 0, s.lon ?? 0);
    return n ? (n.start + n.end) / 2 : nowJD();
  }
  const siteName = (s) => (s.code === '500' ? T('obs.site.geo') : s.code === 'custom' ? T('obs.site.custom') : s.name);

  // -------------------------------------------------------------------
  // Interface
  // -------------------------------------------------------------------
  const VIEWS = [['plan', '1'], ['archive', '2'], ['virtual', '3'], ['mine', '4'], ['pack', '5']];
  function open(view) {
    if (view) O.view = view;
    render();
    App.showModal('#mObs');
  }
  function close() { stopBlink(); App.showModal('#mObs', false); }
  function render() {
    stopBlink();
    $('#obsNav').innerHTML = `<h2>${T('obs.title')}</h2><p class="sub">${T('obs.sub')}</p>
      <div class="sec">${T('obs.steps')}</div>
      ${VIEWS.map(([v, n]) => `<button data-v="${v}" class="${O.view === v ? 'on' : ''} ${v === 'pack' && pack ? 'done' : ''}"><span class="num">${n}</span>${T('obs.v.' + v)}</button>`).join('')}
      <div class="obs-target">${targetSummary()}</div>
      <div class="sec"></div>
      <button data-help="1"><span class="num">?</span>${T('obs.howto')}</button>`;
    const main = $('#obsMain');
    main.innerHTML = '<button class="x-btn" data-close-obs>✕</button>' + ({ plan: viewPlan, archive: viewArchive, virtual: viewVirtual, mine: viewMine, pack: viewPack, help: viewHelp }[O.view] || viewPlan)() + '<div class="obs-status" id="obsStatus" hidden><div class="spin"></div><span></span></div>';
    main.scrollTop = 0;
    if (O.view === 'plan') { drawSkyMap(); }
    if (O.view === 'virtual') updateForecast();
    if (O.view === 'pack' && pack) afterPackRender();
    if (O.view === 'mine') $('#planText').textContent = planText();
  }
  const tLabel = (t) => (t.lk ? T(t.lk, t.lv) : t.label);
  function targetSummary() {
    if (O.target && O.target.lk) O.target.label = tLabel(O.target);
    if (!O.target) return `<span class="muted">${T('obs.noTarget')}</span>`;
    return `<b>${esc(O.target.label || T('obs.target'))}</b><br><span class="mono">${Astro.raStr(O.target.ra, 1)} ${Astro.decStr(O.target.dec, 0)}</span><br><span class="muted">${utc(O.jd)} UTC · ${esc(site().code)}</span>`;
  }
  function status(text) {
    const el = $('#obsStatus');
    if (!el) return;
    el.hidden = !text;
    if (text) el.querySelector('span').textContent = text;
  }
  async function work(text, fn) {
    status(text);
    $$('#obsMain button').forEach((b) => (b.disabled = true));
    try { return await fn(); } catch (e) { App.toast(e.message, 'err'); console.error(e); } finally { status(null); $$('#obsMain button').forEach((b) => (b.disabled = false)); }
  }
  function setTarget(ra, dec, label, extra = {}) {
    O.target = { ra: (ra + 360) % 360, dec, label, ...extra };
    fieldKnown = null; epochs = null;
    save();
  }

  // ---------------- 1. Planejar ----------------
  function viewPlan() {
    const s = site();
    const dt = jd2iso(O.jd).slice(0, 16);
    return `<h1>${T('obs.v.plan')}</h1><p class="lead">${T('obs.plan.lead')}</p>
      <div class="obs-grid">
        <div class="card">
          <div class="card-h">${T('obs.when')}</div>
          <div class="grid2">
            <label>${T('obs.dateUTC')}<input type="datetime-local" id="oDate" value="${dt}"></label>
            <label>${T('obs.site')}<select id="oSite">${SITES.map((x) => `<option value="${x.code}" ${x.code === O.site ? 'selected' : ''}>${x.code === '500' || x.code === 'custom' ? '' : x.code + ' · '}${esc(siteName(x))}</option>`).join('')}</select></label>
          </div>
          <div class="grid3" id="oCustom" ${O.site === 'custom' ? '' : 'hidden'}>
            <label>${T('obs.lat')}<input type="number" step="0.0001" id="oLat" value="${O.custom.lat}"></label>
            <label>${T('obs.lon')}<input type="number" step="0.0001" id="oLon" value="${O.custom.lon}"></label>
            <label>${T('obs.code')}<input type="text" id="oCode" maxlength="3" value="${esc(O.custom.code)}" placeholder="500"></label>
          </div>
          <div class="row gap"><button class="btn sm" id="oTonight">${T('obs.tonight')}</button><button class="btn sm" id="oNow">${T('obs.now')}</button></div>
          <div class="kv" id="oNight">${nightInfo(s)}</div>
        </div>
        <div class="card">
          <div class="card-h">${T('obs.where')}</div>
          <div class="row gap nowrap"><input type="text" id="oTarget" placeholder="${esc(T('obs.target.ph'))}" value="${esc(O.target ? O.target.query || '' : '')}" style="flex:1"><button class="btn sm primary" id="oResolve"><span class="sq">⌕</span>${T('obs.resolve')}</button></div>
          <p class="muted small">${T('obs.target.help')}</p>
          <div class="kv" id="oTargetInfo">${targetInfo(s)}</div>
          <div class="row gap">${O.target ? `<button class="btn sm" id="oKnown">${T('obs.knownBtn')}</button>` : ''}</div>
          <div id="oKnownOut">${fieldKnown ? knownTable(fieldKnown) : ''}</div>
        </div>
      </div>
      <div class="card">
        <div class="card-h">${T('obs.map')} <span class="muted">${T('obs.map.hint')}</span></div>
        <canvas id="skyMap" class="skymap" width="1040" height="520"></canvas>
        <div class="legend"><span><i style="background:#5b8cff"></i>${T('obs.lg.ecl')}</span><span><i style="background:#a07cff"></i>${T('obs.lg.gal')}</span><span><i style="background:#ffd36b"></i>${T('obs.lg.sun')}</span><span><i style="background:#cfd6e4"></i>${T('obs.lg.moon')}</span><span><i style="background:#5ee0a0"></i>${T('obs.lg.opp')}</span><span><i style="background:#7cf0ff"></i>${T('obs.lg.sug')}</span><span><i class="dark"></i>${T('obs.lg.below')}</span></div>
      </div>
      <div class="card">
        <div class="card-h">${T('obs.sug')} <span class="muted">${T('obs.sug.hint')}</span></div>
        <div class="row gap"><button class="btn sm primary" id="oSuggest"><span class="sq">✦</span>${T('obs.sug.btn')}</button>${suggestions.length ? `<button class="btn sm" id="oCount">${T('obs.sug.count')}</button>` : ''}</div>
        ${suggestions.length ? sugTable() : ''}
      </div>
      <div class="obs-next">${O.target ? `<span>${T('obs.next')}</span><button class="btn sm" data-v="archive">${T('obs.v.archive')} →</button><button class="btn sm" data-v="virtual">${T('obs.v.virtual')} →</button><button class="btn sm" data-v="mine">${T('obs.v.mine')} →</button>` : `<span class="muted">${T('obs.needTarget')}</span>`}</div>`;
  }
  function nightInfo(s) {
    const sun = Sky.sun(O.jd), moon = Sky.moon(O.jd);
    const rows = [];
    if (s.lat !== null && s.lat !== undefined && s.code !== '500') {
      const sa = Sky.altaz(sun.ra, sun.dec, O.jd, s.lat, s.lon).alt;
      const n = Sky.night(O.jd, s.lat, s.lon);
      rows.push([T('obs.sunAlt'), `${num(sa, 0)}° ${sa < -18 ? '· ' + T('obs.dark') : sa < 0 ? '· ' + T('obs.twilight') : '· ' + T('obs.day')}`]);
      rows.push([T('obs.night'), n ? `${utc(n.start).slice(11)} – ${utc(n.end).slice(11)} UTC` : T('obs.noNight')]);
      const ma = Sky.altaz(moon.ra, moon.dec, O.jd, s.lat, s.lon).alt;
      rows.push([T('obs.moon'), `${num(moon.illum * 100, 0)} % · ${T('obs.alt')} ${num(ma, 0)}°`]);
    } else rows.push([T('obs.moon'), `${num(moon.illum * 100, 0)} %`]);
    const [ora, odec] = Sky.ecl2eq(sun.lam + 180, 0);
    rows.push([T('obs.opp'), `${Astro.raStr(ora, 0)} ${Astro.decStr(odec, 0)}`]);
    return rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
  }
  function targetVis(ra, dec, s, jd = O.jd) {
    const moon = Sky.moon(jd), sun = Sky.sun(jd);
    const [, bgal] = Sky.eq2gal(ra, dec);
    const [lam, bet] = Sky.eq2ecl(ra, dec);
    let elong = Math.acos(Math.cos(bet * Math.PI / 180) * Math.cos((lam - sun.lam) * Math.PI / 180)) * 180 / Math.PI;
    const v = { moonSep: Sky.sep(ra, dec, moon.ra, moon.dec), bgal, bet, elong, alt: null };
    if (s.code !== '500' && Number.isFinite(s.lat)) {
      const a = Sky.altaz(ra, dec, jd, s.lat, s.lon);
      v.alt = a.alt; v.az = a.az; v.airmass = Sky.airmass(a.alt);
      // trânsito: ângulo horário 0
      v.transit = jd - a.ha / 360 / 1.0027379;
      v.maxAlt = 90 - Math.abs(s.lat - dec);
    }
    return v;
  }
  function targetInfo(s) {
    if (!O.target) return '';
    const t = O.target, v = targetVis(t.ra, t.dec, s);
    const rows = [[T('obs.coords'), `${Astro.raStr(t.ra, 1)} ${Astro.decStr(t.dec, 0)}`]];
    if (t.mag) rows.push([T('obs.vmag'), `V ${num(t.mag, 1)}${t.rate ? ` · ${num(t.rate, 2)}″/min` : ''}`]);
    if (v.alt !== null) {
      rows.push([T('obs.altNow'), `${num(v.alt, 0)}°${v.alt > 0 ? ` · ${T('obs.airmass')} ${num(v.airmass, 2)}` : ''} ${v.alt < 20 ? '⚠' : ''}`]);
      rows.push([T('obs.transit'), `${utc(v.transit).slice(11)} UTC · ${T('obs.alt')} ${num(v.maxAlt, 0)}°`]);
    }
    rows.push([T('obs.moonSep'), `${num(v.moonSep, 0)}°${v.moonSep < 30 ? ' ⚠' : ''}`]);
    rows.push([T('obs.elong'), `${num(v.elong, 0)}° · β ${num(v.bet, 1)}°`]);
    rows.push([T('obs.bgal'), `${num(v.bgal, 1)}°${Math.abs(v.bgal) < 12 ? ' · ' + T('obs.dense') : ''}`]);
    return rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
  }
  function knownTable(list) {
    if (!list.length) return `<p class="muted small">${T('obs.known.none')}</p>`;
    const rows = list.slice().sort((a, b) => a.mag - b.mag).slice(0, 60);
    return `<p class="small">${T('obs.known.n', { n: list.length, b: list.filter((o) => o.mag < 20.5).length })}</p>
      <div class="tbl-wrap"><table class="tbl"><tr><th>${T('obs.th.obj')}</th><th>V</th><th>″/min</th><th>${T('obs.th.class')}</th></tr>
      ${rows.map((o) => `<tr><td>${esc((o.num ? `(${o.num}) ` : '') + o.name)}</td><td>${num(o.mag, 1)}</td><td>${num(Math.hypot(o.dra, o.ddec) / 60, 2)}</td><td>${esc(o.cls)}</td></tr>`).join('')}</table></div>`;
  }
  function sugTable() {
    return `<div class="tbl-wrap"><table class="tbl"><tr><th>#</th><th>${T('obs.coords')}</th><th>${T('obs.alt')}</th><th>${T('obs.moonSep')}</th><th>${T('obs.bgal')}</th><th>${T('obs.score')}</th><th>${T('obs.th.ast')}</th><th></th></tr>
      ${suggestions.map((g, i) => `<tr><td>${i + 1}</td><td class="mono">${Astro.raStr(g.ra, 0)} ${Astro.decStr(g.dec, 0)}</td><td>${g.alt === null ? '—' : num(g.alt, 0) + '°'}</td><td>${num(g.moonSep, 0)}°</td><td>${num(g.bgal, 0)}°</td><td><span class="bar"><i style="width:${Math.round(g.score * 100)}%"></i></span></td><td>${g.count === undefined ? '—' : `<b>${g.count}</b> <span class="muted">(${g.bright} &lt; 20,5)</span>`}</td><td><button class="btn sm" data-use="${i}">${T('obs.use')}</button></td></tr>`).join('')}</table></div>`;
  }
  function suggest() {
    const s = site(), sun = Sky.sun(O.jd), opp = sun.lam + 180;
    const out = [];
    for (let dl = -40; dl <= 40; dl += 5) for (const b of [-7, -3.5, 0, 3.5, 7]) {
      const [ra, dec] = Sky.ecl2eq(opp + dl, b);
      const v = targetVis(ra, dec, s);
      if (v.alt !== null && v.alt < 25) continue;
      const altF = v.alt === null ? 1 : Math.min(1, Math.sin((v.alt * Math.PI) / 180) / Math.sin(Math.PI / 3));
      const galF = Math.abs(v.bgal) < 10 ? 0.25 : Math.abs(v.bgal) < 20 ? 0.7 : 1;
      const moonF = v.moonSep < 25 ? 0.2 : v.moonSep < 50 ? 0.7 : 1;
      const score = altF * galF * moonF * Math.exp(-Math.abs(b) / 12) * Math.cos((dl * Math.PI) / 180 / 1.4);
      out.push({ ra, dec, alt: v.alt, moonSep: v.moonSep, bgal: v.bgal, score });
    }
    out.sort((a, b) => b.score - a.score);
    // separa os campos (≥ 4°)
    suggestions = [];
    for (const c of out) { if (suggestions.every((x) => Sky.sep(x.ra, x.dec, c.ra, c.dec) > 6.5)) suggestions.push(c); if (suggestions.length >= 8) break; }
    const mx = Math.max(...suggestions.map((x) => x.score), 1e-9);
    suggestions.forEach((x) => (x.score /= mx));
  }
  async function countSuggestions() {
    for (let i = 0; i < suggestions.length; i++) {
      status(T('obs.st.count', { i: i + 1, n: suggestions.length }));
      try { const l = await MPC.skybot(suggestions[i].ra, suggestions[i].dec, 0.25, O.jd, site().code); suggestions[i].count = l.length; suggestions[i].bright = l.filter((o) => o.mag < 20.5).length; } catch { suggestions[i].count = '?'; suggestions[i].bright = '?'; }
    }
  }
  async function resolve(q) {
    q = q.trim();
    if (!q) return;
    const tok = q.split(/[\s,]+/).filter(Boolean);
    let ra = NaN, dec = NaN;
    if (tok.length === 2 && tok.every((x) => /^[+-]?[\d.:hmsd°'"]+$/.test(x))) { ra = /[:hms]/.test(tok[0]) ? Astro.parseRA(tok[0]) : +tok[0]; dec = Astro.parseDec(tok[1]); }
    else if (tok.length === 6 && tok.every((x) => /^[+-]?[\d.]+$/.test(x))) { ra = Astro.parseRA(tok.slice(0, 3).join(' ')); dec = Astro.parseDec(tok.slice(3).join(' ')); }
    if (Number.isFinite(ra) && Number.isFinite(dec)) { setTarget(ra, dec, T('obs.coordsTarget'), { query: q, lk: 'obs.coordsTarget' }); return; }
    // asteroide ou cometa (Miriade/IMCCE) no instante escolhido
    for (const pre of ['a', 'c']) {
      try {
        const e = await miriade(pre + ':' + q, O.jd, 1, site().code);
        if (e.rows.length) {
          const r = e.rows[0];
          setTarget(r.ra, r.dec, (e.num ? `(${e.num}) ` : '') + e.name, { query: q, sso: e.num ? String(e.num) : e.name, mag: r.mag, rate: Math.hypot(r.dra, r.ddec) });
          return;
        }
      } catch { /* tenta o próximo */ }
    }
    // estrela, galáxia, nebulosa (Sesame/CDS)
    const r = await fetch('https://cds.unistra.fr/cgi-bin/nph-sesame/-oI/A?' + encodeURIComponent(q));
    const t = await r.text();
    const m = t.match(/^%J\s+([\d.]+)\s+([+-]?[\d.]+)/m);
    if (!m) throw new Error(T('obs.notFound', { q }));
    setTarget(+m[1], +m[2], q, { query: q });
  }
  /** Efemérides do Miriade (IMCCE). Devolve {name, num, rows:[{jd, ra, dec, mag, dra, ddec (″/min)}]} */
  async function miriade(name, jd, nbd = 1, code = '500', step = '1d') {
    const p = new URLSearchParams({ '-name': name, '-ep': String(jd), '-nbd': String(nbd), '-step': step, '-mime': 'json', '-from': 'LIASTRA-Astrometry', '-tcoor': '1', '-observer': code || '500' });
    const r = await fetch('https://ssp.imcce.fr/webservices/miriade/api/ephemcc.php?' + p);
    const j = await r.json();
    if (!j.data) throw new Error(j.message || 'Miriade');
    return {
      name: j.sso.name, num: j.sso.num,
      rows: j.data.map((d) => ({ jd: Astro.parseISO(d.Date), ra: Astro.parseRA(d.RA.replace(/^\+/, '')), dec: Astro.parseDec(d.DEC), mag: d.VMag, dra: d.dRAcosDEC, ddec: d.dDEC })),
    };
  }

  // ---------- mapa do céu ----------
  const MAPP = { W: 1040, H: 520 };
  const mx = (ra) => ((360 - ra) / 360) * MAPP.W, my = (dec) => ((90 - dec) / 180) * MAPP.H;
  function drawSkyMap() {
    const cv = $('#skyMap'); if (!cv) return;
    const g = cv.getContext('2d'), { W, H } = MAPP, s = site();
    // céu visível (azul), baixo (azul escuro) e abaixo do horizonte (quase preto)
    const geo = !(s.code !== '500' && Number.isFinite(s.lat));
    g.fillStyle = geo ? '#0c1733' : '#020308'; g.fillRect(0, 0, W, H);
    if (!geo) {
      for (let ra = 0; ra < 360; ra += 2) for (let dec = -90; dec < 90; dec += 2) {
        const a = Sky.altaz(ra + 1, dec + 1, O.jd, s.lat, s.lon).alt;
        if (a > 0) { g.fillStyle = a > 30 ? '#0e1c40' : '#08112a'; g.fillRect(mx(ra + 2), my(dec + 2), W / 180 + 0.7, H / 90 + 0.7); }
      }
    }
    // grade
    g.strokeStyle = 'rgba(140,160,200,0.13)'; g.lineWidth = 1; g.fillStyle = 'rgba(170,185,215,0.55)'; g.font = '11px system-ui';
    for (let h = 0; h <= 24; h += 2) { const x = mx(h * 15); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); if (h < 24) g.fillText(h + 'h', x - 18, H - 6); }
    for (let d = -60; d <= 60; d += 30) { const y = my(d); g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); g.fillText((d > 0 ? '+' : '') + d + '°', 4, y - 3); }
    const curve = (fn, color, w) => {
      g.strokeStyle = color; g.lineWidth = w; g.beginPath(); let px = null;
      for (let t = 0; t <= 360; t += 1) { const [ra, dec] = fn(t); const x = mx(ra), y = my(dec); if (px === null || Math.abs(x - px) > W / 2) g.moveTo(x, y); else g.lineTo(x, y); px = x; }
      g.stroke();
    };
    curve((l) => Sky.gal2eq(l, 0), 'rgba(160,124,255,0.55)', 9);
    curve((l) => Sky.ecl2eq(l, 0), 'rgba(91,140,255,0.9)', 1.5);
    const dot = (ra, dec, r, fill, stroke) => { g.beginPath(); g.arc(mx(ra), my(dec), r, 0, 2 * Math.PI); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.5; g.stroke(); } };
    const sun = Sky.sun(O.jd), moon = Sky.moon(O.jd);
    dot(sun.ra, sun.dec, 9, '#ffd36b');
    dot(moon.ra, moon.dec, 7, `rgba(207,214,228,${0.35 + 0.65 * moon.illum})`, '#cfd6e4');
    const [ora, odec] = Sky.ecl2eq(sun.lam + 180, 0);
    dot(ora, odec, 7, null, '#5ee0a0'); dot(ora, odec, 2, '#5ee0a0');
    suggestions.forEach((c, i) => { dot(c.ra, c.dec, 5, 'rgba(124,240,255,0.9)'); g.fillStyle = '#7cf0ff'; g.fillText(String(i + 1), mx(c.ra) + 7, my(c.dec) - 5); });
    if (O.target) {
      const x = mx(O.target.ra), y = my(O.target.dec);
      g.strokeStyle = '#ffffff'; g.lineWidth = 1.6; g.beginPath(); g.arc(x, y, 9, 0, 2 * Math.PI); g.moveTo(x - 16, y); g.lineTo(x - 5, y); g.moveTo(x + 5, y); g.lineTo(x + 16, y); g.moveTo(x, y - 16); g.lineTo(x, y - 5); g.moveTo(x, y + 5); g.lineTo(x, y + 16); g.stroke();
    }
  }

  // ---------------- 2. Arquivo Pan-STARRS ----------------
  function viewArchive() {
    const t = O.target;
    return `<h1>${T('obs.v.archive')}</h1><p class="lead">${T('obs.arc.lead')}</p>
      <div class="callout">${T('obs.arc.note')}</div>
      <div class="card">
        <div class="card-h">${T('obs.arc.field')}</div>
        ${t ? `<div class="row gap"><span class="mono">${esc(t.label || '')} · ${Astro.raStr(t.ra, 1)} ${Astro.decStr(t.dec, 0)}</span>
          <label class="inline">${T('obs.fov')} <select id="oFov">${[4, 6, 8, 10].map((v) => `<option value="${v}" ${+O.fov === v ? 'selected' : ''}>${v}′ × ${v}′</option>`).join('')}</select></label>
          <button class="btn sm primary" id="oEpochs"><span class="sq">⌕</span>${T('obs.arc.search')}</button></div>` : `<p class="muted">${T('obs.needTarget')}</p><div><button class="btn sm" data-v="plan">← ${T('obs.v.plan')}</button></div>`}
        <div id="oEpochsOut">${epochs ? epochTable(epochs) : ''}</div>
      </div>
      <div class="card">
        <div class="card-h">${T('obs.prec')} <span class="tag">precovery</span></div>
        <p class="small muted">${T('obs.prec.help')}</p>
        <div class="row gap nowrap"><input type="text" id="oPrecName" placeholder="${esc(T('obs.prec.ph'))}" value="${esc(O.precName || (t && t.sso) || '')}" style="flex:1"><button class="btn sm primary" id="oPrec"><span class="sq">⌕</span>${T('obs.prec.btn')}</button></div>
        <div id="oPrecOut">${precov ? precTable(precov) : ''}</div>
      </div>`;
  }
  async function ps1List(ra, dec) {
    const d = (O.fov / 60) * 0.6, pts = [[0, 0], [d, d], [-d, d], [d, -d], [-d, -d]].map(([x, y]) => Astro.std2sky(x, y, ra, dec));
    const fd = new FormData();
    fd.append('file', new Blob([pts.map(([a, b]) => `${a.toFixed(6)} ${b.toFixed(6)}`).join('\n')], { type: 'text/plain' }), 'pos.txt');
    fd.append('type', 'warp'); fd.append('filters', 'grizy');
    const r = await fetch('https://ps1images.stsci.edu/cgi-bin/ps1filenames.py', { method: 'POST', body: fd });
    if (!r.ok) throw new Error('PS1 HTTP ' + r.status);
    return parsePs1(await r.text());
  }
  function parsePs1(txt) {
    const lines = txt.trim().split('\n');
    const head = lines.shift().split(/\s+/);
    const ix = (k) => head.indexOf(k);
    return lines.map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= head.length).map((c) => ({ ra: +c[ix('ra')], dec: +c[ix('dec')], filter: c[ix('filter')], mjd: +c[ix('mjd')], file: c[ix('filename')], bad: +c[ix('badflag')] || 0 }));
  }
  function groupNights(list) {
    const ex = new Map();
    for (const e of list) {
      if (e.bad) continue;
      const k = e.mjd.toFixed(4) + e.filter;
      if (!ex.has(k)) ex.set(k, { mjd: e.mjd, filter: e.filter, file: e.file, files: [] });
      const x = ex.get(k); if (!x.files.includes(e.file)) x.files.push(e.file);
    }
    const by = new Map();
    for (const e of ex.values()) { const k = Math.floor(e.mjd) + '|' + e.filter; if (!by.has(k)) by.set(k, []); by.get(k).push(e); }
    return [...by.values()].map((v) => {
      v.sort((a, b) => a.mjd - b.mjd);
      return { exps: v, mjd: v[0].mjd, filter: v[0].filter, n: v.length, span: (v[v.length - 1].mjd - v[0].mjd) * 1440 };
    }).filter((g) => g.n >= 2).sort((a, b) => b.n - a.n || b.span - a.span);
  }
  function epochTable(ns) {
    if (!ns.length) return `<p class="muted small">${T('obs.arc.none')}</p>`;
    return `<p class="small">${T('obs.arc.found', { n: ns.length })}</p><div class="tbl-wrap"><table class="tbl"><tr><th>${T('obs.th.date')}</th><th>${T('obs.th.filter')}</th><th>${T('obs.th.n')}</th><th>${T('obs.th.span')}</th><th>${T('obs.th.cov')}</th><th>${T('obs.th.ast')}</th><th></th></tr>
      ${ns.slice(0, 60).map((g, i) => `<tr><td class="mono">${utc(g.mjd + 2400000.5)}</td><td>${g.filter}</td><td>${g.n}</td><td>${num(g.span, 0)} min</td><td>${g.cov ? `<span class="bar"><i style="width:${Math.round(g.cov.score * 100)}%"></i></span> ${g.cov.good}/${g.n}` : '—'}</td><td>${g.known === undefined ? `<button class="btn xs" data-nk="${i}">${T('obs.check')}</button>` : `<b>${g.known.length}</b>${g.known.length ? ` <span class="muted">(V ${num(Math.min(...g.known.map((o) => o.mag)), 1)}…)</span>` : ''}`}</td><td><button class="btn sm" data-get="${i}">${T('obs.build')}</button></td></tr>`).join('')}</table></div>`;
  }
  function precTable(p) {
    if (p.error) return `<p class="small" style="color:var(--warn)">${esc(p.error)}</p>`;
    if (!p.nights.length) return `<p class="muted small">${T('obs.prec.none', { name: p.name })}</p>`;
    return `<p class="small">${T('obs.prec.found', { name: p.name, n: p.nights.length })}</p><div class="tbl-wrap"><table class="tbl"><tr><th>${T('obs.th.date')}</th><th>${T('obs.th.filter')}</th><th>${T('obs.th.n')}</th><th>${T('obs.th.cov')}</th><th>V</th><th>″/min</th><th></th></tr>
      ${p.nights.map((g, i) => `<tr><td class="mono">${utc(g.mjd + 2400000.5)}</td><td>${g.filter}</td><td>${g.n}</td><td>${g.cov ? `${g.cov.good}/${g.n}` : '—'}</td><td>${num(g.vmag, 1)}</td><td>${num(g.rate, 2)}</td><td><button class="btn sm" data-pget="${i}">${T('obs.build')}</button></td></tr>`).join('')}</table></div>`;
  }
  async function precovery(name) {
    const start = 2454983.5 + 0.5, end = 2457023.5; // jun/2009 – dez/2014, 12h UTC (noite no Havaí)
    status(T('obs.st.ephem', { name }));
    let e = null;
    for (const pre of ['a', 'c']) { try { e = await miriade(pre + ':' + name, start, Math.round(end - start), 'F51', '1d'); break; } catch { /* */ } }
    if (!e) return { name, error: T('obs.notFound', { q: name }) };
    const label = (e.num ? `(${e.num}) ` : '') + e.name;
    const rows = e.rows.filter((r) => r.mag < 22.3);
    const hits = [];
    for (let i = 0; i < rows.length; i += 400) {
      status(T('obs.st.ps1', { i: Math.min(rows.length, i + 400), n: rows.length }));
      const fd = new FormData();
      fd.append('file', new Blob([rows.slice(i, i + 400).map((r) => `${r.ra.toFixed(6)} ${r.dec.toFixed(6)}`).join('\n')], { type: 'text/plain' }), 'pos.txt');
      fd.append('type', 'warp'); fd.append('filters', 'grizy');
      const r = await fetch('https://ps1images.stsci.edu/cgi-bin/ps1filenames.py', { method: 'POST', body: fd });
      if (!r.ok) throw new Error('PS1 HTTP ' + r.status);
      hits.push(...parsePs1(await r.text()));
    }
    // fica só com as imagens da mesma noite da posição pedida
    const byDay = new Map(e.rows.map((r) => [Math.round(r.jd - 2400000.5 - 0.5), r]));
    const ok = hits.filter((h) => { const r = byDay.get(Math.floor(h.mjd)); return r && Math.abs(h.ra - r.ra) < 0.002 && Math.abs(h.dec - r.dec) < 0.002; });
    const nights = groupNights(ok).map((g) => {
      const mid = (g.exps[0].mjd + g.exps[g.exps.length - 1].mjd) / 2 + 2400000.5;
      const p = interpEphem(e.rows, mid);
      return { ...g, ra: p.ra, dec: p.dec, vmag: p.mag, rate: Math.hypot(p.dra, p.ddec), jdMid: mid };
    }).sort((a, b) => a.mjd - b.mjd);
    for (let i = 0; i < Math.min(12, nights.length); i++) { status(T('obs.st.cov', { i: i + 1, n: Math.min(12, nights.length) })); await nightCoverage(nights[i], nights[i].ra, nights[i].dec, 0.22); }
    return { name: label, sso: e.num ? String(e.num) : e.name, nights, rows: e.rows };
  }
  function interpEphem(rows, jd) {
    let i = rows.findIndex((r) => r.jd > jd);
    if (i <= 0) i = 1;
    const a = rows[i - 1], b = rows[i] || a, u = (jd - a.jd) / ((b.jd - a.jd) || 1);
    let dra = b.ra - a.ra; if (dra > 180) dra -= 360; if (dra < -180) dra += 360;
    return { ra: (a.ra + dra * u + 360) % 360, dec: a.dec + (b.dec - a.dec) * u, mag: a.mag + (b.mag - a.mag) * u, dra: a.dra, ddec: a.ddec };
  }
  /** Sonda (recorte reduzido 64×64 de uma área 2× o campo): onde há dados nesta exposição. */
  const PROBE = 64;
  async function probe(file, ra, dec) {
    const size = Math.round((2 * O.fov * 60) / 0.25);
    const url = `https://ps1images.stsci.edu/cgi-bin/fitscut.cgi?red=${encodeURIComponent(file)}&format=fits&wcs=1&x=${ra.toFixed(6)}&y=${dec.toFixed(6)}&size=${size}&output_size=${PROBE}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('PS1 HTTP ' + r.status);
    const img = await FITS.readFITS(await r.arrayBuffer(), 'probe.fits');
    const n = img.width;
    const sat = new Float32Array((n + 1) * (n + 1)); // tabela de áreas somadas da máscara de dados
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) sat[(y + 1) * (n + 1) + x + 1] = (Number.isFinite(img.data[y * n + x]) ? 1 : 0) + sat[y * (n + 1) + x + 1] + sat[(y + 1) * (n + 1) + x] - sat[y * (n + 1) + x];
    let wcs = null; try { wcs = new Astro.HeaderWCS(img.header); } catch { /* */ }
    return { n, sat, wcs };
  }
  const boxCov = (p, cx, cy, h) => { const n = p.n + 1, x0 = cx - h, y0 = cy - h, x1 = cx + h, y1 = cy + h; return (p.sat[y1 * n + x1] - p.sat[y0 * n + x1] - p.sat[y1 * n + x0] + p.sat[y0 * n + x0]) / (4 * h * h); };
  /** Cobertura de uma noite: escolhe a melhor skycell de cada exposição e o centro (deslocamento ≤ maxShift do campo) em que ≥3 quadros têm mais dados. */
  async function nightCoverage(night, ra, dec, maxShift = 0.5) {
    const exps = night.exps.slice(0, 7);
    const h = PROBE / 4; // meio campo em pixels da sonda
    const covAt = (p, sra, sdec) => {
      if (!p || !p.wcs) return 0;
      const [x, y] = p.wcs.sky2pix(sra, sdec), cx = Math.round(x + 0.5), cy = Math.round(y + 0.5);
      if (cx - h < 0 || cy - h < 0 || cx + h > p.n || cy + h > p.n) {
        // parte do campo fora da sonda (fora da skycell): conta só o que está dentro
        const x0 = Math.max(0, cx - h), y0 = Math.max(0, cy - h), x1 = Math.min(p.n, cx + h), y1 = Math.min(p.n, cy + h);
        if (x1 <= x0 || y1 <= y0) return 0;
        const n = p.n + 1; return (p.sat[y1 * n + x1] - p.sat[y0 * n + x1] - p.sat[y1 * n + x0] + p.sat[y0 * n + x0]) / (4 * h * h);
      }
      return boxCov(p, cx, cy, h);
    };
    // 1) para cada exposição, a skycell que mais cobre o alvo
    const chosen = await Promise.all(exps.map(async (e) => {
      let best = null;
      for (const f of e.files || [e.file]) {
        const p = await probe(f, ra, dec).catch(() => null);
        const c = covAt(p, ra, dec);
        if (!best || c > best.c) best = { p, c, file: f };
        if (c > 0.9) break;
      }
      e.file = best ? best.file : e.file;
      return best ? best.p : null;
    }));
    // 2) melhor centro numa grade no plano tangente
    const step = O.fov / 60 / 16, lim = Math.round((maxShift * 16));
    let best = null;
    for (let j = -lim; j <= lim; j += 1) for (let i = -lim; i <= lim; i += 1) {
      const [sra, sdec] = Astro.std2sky(i * step, j * step, ra, dec);
      const covs = chosen.map((p) => covAt(p, sra, sdec));
      const top = covs.slice().sort((a, b) => b - a).slice(0, Math.min(4, covs.length));
      const score = top.reduce((a, b) => a + b, 0) / top.length - 0.003 * Math.hypot(i, j);
      if (!best || score > best.score) best = { score, covs, ra: sra, dec: sdec };
    }
    const good = best ? best.covs.filter((c) => c > 0.6).length : 0;
    night.cov = { score: best ? Math.max(0, Math.min(1, best.score)) : 0, covs: best ? best.covs : [], ra: best ? best.ra : ra, dec: best ? best.dec : dec, good, shifted: best ? Sky.sep(ra, dec, best.ra, best.dec) * 60 : 0 };
    return night.cov;
  }
  async function rankNights(ns, ra, dec, max = 10) {
    const m = Math.min(max, ns.length);
    for (let i = 0; i < m; i += 3) { status(T('obs.st.cov', { i: Math.min(m, i + 3), n: m })); await Promise.all(ns.slice(i, Math.min(m, i + 3)).map((g) => nightCoverage(g, ra, dec))); }
    ns.sort((a, b) => ((b.cov ? (b.cov.good >= 3 ? 1 : 0) + b.cov.score : -1) - (a.cov ? (a.cov.good >= 3 ? 1 : 0) + a.cov.score : -1)) || b.n - a.n);
  }
  async function ps1Pack(night, ra, dec, extra = {}) {
    const size = Math.round((O.fov * 60) / 0.25);
    const frames = [];
    const cov = night.cov || await nightCoverage(night, ra, dec, extra.maxShift ?? 0.5);
    ra = cov.ra; dec = cov.dec;
    let exps = night.exps.slice(0, 7).filter((e, i) => (cov.covs[i] ?? 1) > 0.25).slice(0, 6);
    if (exps.length < 2) throw new Error(T('obs.err.cov'));
    for (let k = 0; k < exps.length; k++) {
      status(T('obs.st.dl', { i: k + 1, n: exps.length }));
      const url = `https://ps1images.stsci.edu/cgi-bin/fitscut.cgi?red=${encodeURIComponent(exps[k].file)}&format=fits&wcs=1&x=${ra.toFixed(6)}&y=${dec.toFixed(6)}&size=${size}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error('PS1 HTTP ' + r.status);
      const name = `ps1_${utc(exps[k].mjd + 2400000.5).slice(0, 10)}_${night.filter}_${String(k + 1).padStart(2, '0')}.fits`;
      const img = await FITS.readFITS(await r.arrayBuffer(), name);
      img.header.OBSERVAT = 'Pan-STARRS1 (F51)';
      img.cards = img.cards || [];
      if (!img.cards.some((c) => c.key === 'TELESCOP')) img.cards.push({ key: 'TELESCOP', value: 'PS1', comment: 'Pan-STARRS1, Haleakala' }), (img.header.TELESCOP = 'PS1');
      let fin = 0; for (let i = 0; i < img.data.length; i += 17) if (Number.isFinite(img.data[i])) fin++;
      img.coverage = fin / Math.ceil(img.data.length / 17);
      frames.push(img);
      await tick();
    }
    const date = utc(night.mjd + 2400000.5).slice(0, 10);
    pack = {
      source: 'ps1', frames, kind: 'real',
      title: extra.title || T('obs.pk.ps1', { date }),
      goal: extra.goal || T('obs.pk.ps1goal'),
      info: [[T('obs.pk.src'), 'Pan-STARRS1 DR2 · STScI/MAST'], ...(cov.shifted > 0.2 ? [[T('obs.pk.shift'), `${num(cov.shifted, 1)}′`]] : []), [T('obs.th.filter'), night.filter], [T('obs.fov'), `${O.fov}′ × ${O.fov}′ · 0,25″/px`], [T('obs.coords'), `${Astro.raStr(ra, 1)} ${Astro.decStr(dec, 0)}`], ...(extra.info || [])],
      settings: { obsCode: 'F51', pixScale: 0.25, saturation: 30000, catalog: 'gaia3' },
      readme: [`Pan-STARRS1 DR2 warp images (STScI/MAST), ${date}, filter ${night.filter}`, `Center ${Astro.raStr(ra, 2)} ${Astro.decStr(dec, 1)} J2000, ${O.fov}' x ${O.fov}', 0.25"/px`, ...exps.map((x) => `  ${x.file}  MJD ${x.mjd}`), '', 'Credit: Pan-STARRS1 Surveys (PS1) and the PS1 public science archive, STScI/MAST.', 'Observatory code F51.'].join('\n'),
    };
    O.view = 'pack'; render();
  }

  // ---------------- 3. Telescópio virtual ----------------
  function viewVirtual() {
    if (!O.telp || !TELS[O.tel]) { O.tel = TELS[O.tel] ? O.tel : 'ps1'; O.telp = { ...TELS[O.tel] }; }
    const p = O.telp;
    return `<h1>${T('obs.v.virtual')}</h1><p class="lead">${T('obs.vir.lead')}</p>
      ${O.target ? '' : `<div class="callout warn">${T('obs.needTarget')} <button class="btn xs" data-v="plan">${T('obs.v.plan')}</button></div>`}
      <div class="obs-grid">
        <div class="card">
          <div class="card-h">${T('obs.tel')}</div>
          <label class="field">${T('obs.tel.preset')}<select id="oTel">${Object.keys(TELS).map((k) => `<option value="${k}" ${O.tel === k ? 'selected' : ''}>${T('obs.tel.' + k)}</option>`).join('')}</select></label>
          <div class="grid3">${TEL_FIELDS.map(([k, st]) => `<label>${T('obs.p.' + k)}<input type="number" step="${st}" data-p="${k}" value="${p[k]}"></label>`).join('')}
            <label>${T('obs.p.filter')}<input type="text" data-p="filter" value="${esc(p.filter)}" maxlength="4"></label></div>
        </div>
        <div class="card">
          <div class="card-h">${T('obs.forecast')}</div>
          <div class="kv" id="oForecast"></div>
          <div class="sec-h">${T('obs.vir.objects')}</div>
          <label class="check"><input type="checkbox" id="oReal" ${O.real ? 'checked' : ''}>${T('obs.vir.real')}</label>
          <label class="field">${T('obs.vir.surprise')}<select id="oSurprise">${[0, 1, 2, 3].map((v) => `<option ${+O.surprise === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" id="oArt" ${O.artifacts ? 'checked' : ''}>${T('obs.vir.art')}</label>
          <button class="btn primary" id="oObserve" ${O.target ? '' : 'disabled'}><span class="sq">◉</span>${T('obs.vir.go')}</button>
          <p class="muted small">${T('obs.vir.note')}</p>
        </div>
      </div>`;
  }
  function readTel() {
    $$('[data-p]').forEach((i) => { O.telp[i.dataset.p] = i.dataset.p === 'filter' ? i.value : +i.value; });
    O.telp.W = Math.max(200, Math.min(2400, Math.round(O.telp.W))); O.telp.H = Math.max(200, Math.min(2400, Math.round(O.telp.H)));
    O.telp.frames = Math.max(2, Math.min(8, Math.round(O.telp.frames)));
    save();
  }
  function effSky(p, v) {
    // brilho do céu piora com a Lua e com a massa de ar
    const moon = Sky.moon(O.jd);
    let m = p.skyMag;
    if (moon.illum > 0.05) m -= 2.5 * Math.log10(1 + 6 * moon.illum * Math.max(0, 1 - v.moonSep / 140) ** 2);
    if (v.airmass && Number.isFinite(v.airmass)) m -= 0.3 * (v.airmass - 1);
    return m;
  }
  function forecast() {
    const p = O.telp, s = site();
    const v = O.target ? targetVis(O.target.ra, O.target.dec, s) : { moonSep: 90, airmass: 1 };
    const tel = Sky.telescope({ ...p, skyMag: effSky(p, v) });
    const ext = v.airmass && Number.isFinite(v.airmass) ? 0.12 * (v.airmass - 1) : 0;
    return { tel, v, ext, fovW: (p.W * tel.scale) / 60, fovH: (p.H * tel.scale) / 60, span: ((p.frames - 1) * p.interval) };
  }
  function updateForecast() {
    const f = forecast(), p = O.telp, el = $('#oForecast');
    if (!el) return;
    const rows = [
      [T('obs.f.scale'), `${num(f.tel.scale, 2)}″/px · FWHM ${num(f.tel.fwhmPx, 1)} px`],
      [T('obs.f.fov'), `${num(f.fovW, 1)}′ × ${num(f.fovH, 1)}′`],
      [T('obs.f.limit'), `<b>V ≈ ${num(f.tel.limit - f.ext, 1)}</b> (SNR 5, ${p.exp} s)`],
      [T('obs.f.seq'), T('obs.f.seqv', { n: p.frames, exp: p.exp, dt: num(p.interval, 1), span: num(f.span, 0) })],
      [T('obs.f.sky'), `${num(f.tel.sky, 0)} e⁻/px`],
    ];
    if (f.v.alt !== null && f.v.alt !== undefined) rows.push([T('obs.altNow'), `${num(f.v.alt, 0)}°${f.v.alt > 0 ? ` · ${T('obs.airmass')} ${num(f.v.airmass, 2)}` : ''}${f.v.alt < 20 ? ' ⚠ ' + T('obs.low') : ''}`]);
    rows.push([T('obs.moonSep'), `${num(f.v.moonSep, 0)}° · ${num(Sky.moon(O.jd).illum * 100, 0)} %`]);
    const motion = 0.25 * p.exp / 60 / f.tel.scale;
    rows.push([T('obs.f.trail'), `${num(motion, 1)} px ${T('obs.f.trailmba')}`]);
    el.innerHTML = rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
  }
  function rng(seed) { let s = (seed * 2654435761) >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
  function gauss(r) { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }

  async function observeVirtual() {
    if (!O.telp) O.telp = { ...TELS[O.tel] || TELS.ps1 };
    readTel();
    const p = O.telp, s = site(), f = forecast();
    if (s.code !== '500' && Number.isFinite(s.lat)) {
      const sun = Sky.sun(O.jd), sa = Sky.altaz(sun.ra, sun.dec, O.jd, s.lat, s.lon).alt;
      const tEnd = O.jd + ((p.frames - 1) * p.interval) / 1440;
      const a0 = Sky.altaz(O.target.ra, O.target.dec, O.jd, s.lat, s.lon).alt, a1 = Sky.altaz(O.target.ra, O.target.dec, tEnd, s.lat, s.lon).alt;
      if (sa > -12) throw new Error(T('obs.err.day'));
      if (Math.min(a0, a1) < 15) throw new Error(T('obs.err.low', { a: num(Math.min(a0, a1), 0) }));
    }
    const { W, H } = p, scale = f.tel.scale;
    const ra0 = O.target.ra, dec0 = O.target.dec;
    const r = rng(Math.floor(O.jd * 1000) % 100000 + Math.round(ra0 * 10));
    const jd0 = O.jd;
    const times = Array.from({ length: p.frames }, (_, k) => jd0 + (k * p.interval) / 1440);
    const mid = (times[0] + times[times.length - 1]) / 2;
    const limit = f.tel.limit - f.ext;
    const zp = f.tel.zp - f.ext; // mag com 1 e-/s
    const radius = (Math.hypot(W, H) / 2) * scale / 3600;
    // estrelas
    status(T('obs.st.stars'));
    let stars = [], starSrc = 'Gaia DR3';
    try { stars = await Catalog.query('gaia3', ra0, dec0, radius * 1.05, { magLimit: Math.min(21.5, limit + 0.8), epochJD: jd0, max: 12000 }, () => {}); if (stars.length < 15) throw new Error('<15'); }
    catch (e) {
      starSrc = 'synthetic'; stars = [];
      for (let i = 0; i < 600; i++) { const [ra, dec] = Astro.std2sky((r() - 0.5) * W * scale / 3600 * 1.1, (r() - 0.5) * H * scale / 3600 * 1.1, ra0, dec0); stars.push({ ra, dec, mag: 12 + (limit + 0.5 - 12) * Math.pow(r(), 0.4) }); }
      Catalog.setLocal(stars);
    }
    const wcs = new Astro.SimpleWCS(ra0, dec0, scale, W, H, 0.2 + gauss(r) * 0.1, false);
    // asteroides reais
    const objs = [];
    if (O.real) {
      status(T('obs.st.sso'));
      try {
        const list = await MPC.skybot(ra0, dec0, radius * 1.05, mid, s.code);
        for (const o of list) {
          if (!(o.mag < limit + 0.6) || !Number.isFinite(o.dra)) continue;
          const pos = (jd) => { const dth = (jd - o.jd0) * 24, dec = o.dec + (o.ddec * dth) / 3600; return [o.ra + (o.dra * dth) / 3600 / Math.cos((dec * Math.PI) / 180), dec]; };
          objs.push({ name: (o.num ? `(${o.num}) ` : '') + o.name, designation: o.num ? `(${o.num})` : o.name, mag: o.mag, pos, real: true, cls: o.cls });
        }
      } catch (e) { App.log(T('obs.log.ssoFail', { err: e.message }), 'warn'); }
    }
    // objetos-surpresa (simulados, para treino)
    for (let i = 0; i < +O.surprise; i++) {
      const x0 = W * (0.15 + 0.7 * r()), y0 = H * (0.15 + 0.7 * r());
      const [rs, ds] = wcs.pix2sky(x0, y0);
      const rate = (0.15 + 0.45 * r()) / 60 * (r() < 0.12 ? 12 : 1); // ″/s; às vezes um NEO
      const pa = (250 + 40 * r() + (r() < 0.3 ? 180 : 0)) * Math.PI / 180;
      const vra = rate * Math.sin(pa), vde = rate * Math.cos(pa);
      const mag = Math.max(14, limit - 0.4 - 2.6 * r());
      objs.push({ name: 'X' + (i + 1), designation: '', mag, real: false, pos: (jd) => { const dt = (jd - mid) * 86400, dec = ds + (vde * dt) / 3600; return [rs + (vra * dt) / 3600 / Math.cos((dec * Math.PI) / 180), dec]; } });
    }
    // render
    const frames = [], truth = objs.map((o) => ({ name: o.name, designation: o.designation, mag: o.mag, real: o.real, pos: [] }));
    const sat = 62000, gain = 1.0, rn = p.readNoise;
    const skyE = f.tel.sky;
    const hdrErr = [gauss(r) * 4, gauss(r) * 4];
    for (let k = 0; k < p.frames; k++) {
      status(T('obs.st.render', { i: k + 1, n: p.frames }));
      await tick();
      const jd = times[k];
      const data = new Float32Array(W * H);
      const nz = Math.sqrt(skyE + rn * rn);
      for (let i = 0; i < data.length; i++) data[i] = 300 + skyE + gauss(r) * nz;
      const jit = [gauss(r) * 0.8, gauss(r) * 0.8];
      const sig = (f.tel.fwhmPx / 2.3548) * (1 + 0.07 * gauss(r));
      const put = (x, y, mag, trail) => {
        const flux = Math.pow(10, -0.4 * (mag - zp)) * p.exp;
        if (flux < 1) return;
        const nsub = trail ? Math.max(1, Math.ceil(Math.hypot(trail[0], trail[1]) / 0.5)) : 1;
        const A = flux / (2 * Math.PI * sig * sig) / nsub, R = Math.ceil(sig * (flux > 1e6 ? 9 : 5));
        for (let q = 0; q < nsub; q++) {
          const u = nsub === 1 ? 0 : q / (nsub - 1) - 0.5;
          const cx = x + (trail ? trail[0] * u : 0), cy = y + (trail ? trail[1] * u : 0), ix = Math.round(cx), iy = Math.round(cy);
          for (let yy = iy - R; yy <= iy + R; yy++) { if (yy < 0 || yy >= H) continue; for (let xx = ix - R; xx <= ix + R; xx++) {
            if (xx < 0 || xx >= W) continue;
            const v = A * Math.exp(-((xx - cx) ** 2 + (yy - cy) ** 2) / (2 * sig * sig));
            if (v > 0.05) data[yy * W + xx] += v + gauss(r) * Math.sqrt(v / gain);
          } }
        }
      };
      for (const st of stars) {
        const [x, y] = wcs.sky2pix(st.ra, st.dec);
        if (x < -30 || y < -30 || x > W + 30 || y > H + 30 || !Number.isFinite(st.mag)) continue;
        put(x + jit[0], y + jit[1], st.mag);
      }
      objs.forEach((o, i) => {
        const [ra, dec] = o.pos(jd), [x, y] = wcs.sky2pix(ra, dec);
        const [ra2, dec2] = o.pos(jd + p.exp / 2 / 86400), [ra1, dec1] = o.pos(jd - p.exp / 2 / 86400);
        const [x2, y2] = wcs.sky2pix(ra2, dec2), [x1, y1] = wcs.sky2pix(ra1, dec1);
        if (x > -20 && y > -20 && x < W + 20 && y < H + 20) put(x + jit[0], y + jit[1], o.mag + gauss(r) * 0.04, [x2 - x1, y2 - y1]);
        truth[i].pos[k] = { jd, ra, dec, x, y };
      });
      if (O.artifacts) {
        const hr = rng(77);
        for (let h = 0; h < 30; h++) { const hx = Math.floor(hr() * W), hy = Math.floor(hr() * H); data[hy * W + hx] += 2000 + hr() * 20000; }
        for (let c = 0; c < 6 + Math.round(p.exp / 30); c++) {
          const x = Math.floor(r() * W), y = Math.floor(r() * H), len = 1 + Math.floor(r() * 6), ang = r() * Math.PI;
          for (let q = 0; q < len; q++) { const xx = Math.round(x + Math.cos(ang) * q), yy = Math.round(y + Math.sin(ang) * q); if (xx >= 0 && yy >= 0 && xx < W && yy < H) data[yy * W + xx] += 2500 * (1 - q * 0.1) + r() * 1500; }
        }
      }
      for (let i = 0; i < data.length; i++) if (data[i] > sat) data[i] = sat;
      const startJD = jd - p.exp / 2 / 86400;
      const [hra, hdec] = Astro.std2sky(hdrErr[0] / 3600, hdrErr[1] / 3600, ra0, dec0);
      const cd = new Astro.SimpleWCS(hra, hdec, scale, W, H, wcs.rot !== undefined ? wcs.rot : 0.2, false).cd;
      const v = targetVis(ra0, dec0, s, jd);
      const header = {
        SIMPLE: true, BITPIX: -32, NAXIS: 2, NAXIS1: W, NAXIS2: H,
        TELESCOP: 'HADRON-VIRTUAL ' + T('obs.tel.' + O.tel).slice(0, 40), INSTRUME: 'ASTROMETRY-SIM', OBSERVAT: siteName(s), OBJECT: O.target.label || 'field', FILTER: p.filter,
        'DATE-OBS': jd2iso(startJD).slice(0, 23), EXPTIME: p.exp, 'MJD-OBS': startJD - 2400000.5,
        CTYPE1: 'RA---TAN', CTYPE2: 'DEC--TAN', CRVAL1: hra, CRVAL2: hdec, CRPIX1: W / 2 + 1, CRPIX2: H / 2 + 1, CD1_1: cd[0][0], CD1_2: cd[0][1], CD2_1: cd[1][0], CD2_2: cd[1][1],
        SITELAT: Number.isFinite(s.lat) ? s.lat : 0, SITELONG: Number.isFinite(s.lon) ? s.lon : 0, MPCCODE: s.code, AIRMASS: Number.isFinite(v.airmass) ? +v.airmass.toFixed(3) : 1, GAIN: gain, RDNOISE: rn, SATURATE: sat,
        COMMENT: 'Simulated by LIASTRA Astrometry virtual telescope - do not report to the MPC',
      };
      const cards = Object.entries(header).map(([key, value]) => ({ key, value, comment: '' }));
      frames.push({ name: `virtual_${s.code}_${utc(jd).slice(0, 10)}_${String(k + 1).padStart(2, '0')}.fits`, width: W, height: H, data, header, cards, synthetic: true });
    }
    const nReal = objs.filter((o) => o.real).length;
    pack = {
      source: 'virtual', kind: 'sim', frames,
      title: T('obs.pk.vir', { tel: T('obs.tel.' + O.tel), date: utc(jd0).slice(0, 10) }),
      goal: T('obs.pk.virgoal', { n: truth.filter((o) => o.mag < limit - 0.1 && o.pos.some((q) => q && q.x > 0 && q.y > 0 && q.x < W && q.y < H)).length }),
      tip: T('obs.pk.virtip'),
      truth: { objects: truth.filter((o) => o.mag < limit - 0.1 && o.pos.some((q) => q && q.x > 0 && q.y > 0 && q.x < W && q.y < H)), dtMin: p.interval, starSource: starSrc, pixScale: scale },
      info: [[T('obs.pk.src'), T('obs.tel.' + O.tel) + ' · ' + T('obs.pk.simul')], [T('obs.site'), `${s.code} · ${siteName(s)}`], [T('obs.f.scale'), `${num(scale, 2)}″/px · ${num((W * scale) / 60, 1)}′ × ${num((H * scale) / 60, 1)}′`], [T('obs.f.limit'), 'V ≈ ' + num(limit, 1)], [T('obs.pk.stars'), `${stars.length} (${starSrc})`], [T('obs.pk.real'), String(nReal)], [T('obs.pk.surp'), String(+O.surprise)]],
      settings: { obsCode: s.code, pixScale: +scale.toFixed(3), saturation: sat - 2000, catalog: starSrc === 'Gaia DR3' ? 'gaia3' : 'local' },
      readme: [`LIASTRA Astrometry virtual telescope — SIMULATED IMAGES, do not report to the MPC.`, `Telescope: ${T('obs.tel.' + O.tel)} (D=${p.aperture} m, f=${p.focal} mm, ${p.pixel} um, ${num(scale, 3)}"/px)`, `Site: ${s.code} ${siteName(s)}`, `Center ${Astro.raStr(ra0, 2)} ${Astro.decStr(dec0, 1)} J2000`, `${p.frames} x ${p.exp} s every ${p.interval} min from ${utc(jd0, true)} UTC`, `Stars: ${starSrc}. Real asteroids at their SkyBoT (IMCCE) positions; X* objects are simulated.`].join('\n'),
    };
    O.view = 'pack'; render();
  }

  // ---------------- 4. Meu telescópio ----------------
  function viewMine() {
    return `<h1>${T('obs.v.mine')}</h1><p class="lead">${T('obs.mine.lead')}</p>
      <div class="obs-grid">
        <div class="card">
          <div class="card-h">${T('obs.mine.plan')}</div>
          <p class="small muted">${T('obs.mine.planHelp')}</p>
          <pre class="plan" id="planText"></pre>
          <div class="row gap"><button class="btn sm primary" id="oPlanDl"><span class="sq">↓</span>${T('obs.mine.dl')}</button><button class="btn sm" id="oPlanCopy">${T('obs.mine.copy')}</button><button class="btn sm" id="oPlanKnown">${T('obs.knownBtn')}</button></div>
        </div>
        <div class="card">
          <div class="card-h">${T('obs.mine.check')}</div>
          <ol class="checklist">${[1, 2, 3, 4, 5, 6, 7].map((i) => `<li>${T('obs.mine.c' + i)}</li>`).join('')}</ol>
          <div class="sec-h">${T('obs.mine.remote')}</div>
          <p class="small muted">${T('obs.mine.remoteHelp')}</p>
          <label class="btn primary"><span class="sq">↑</span>${T('obs.mine.load')}<input type="file" id="oMyFiles" multiple accept=".fits,.fit,.fts,.fz,.gz,.zip,.FITS,.FIT"></label>
        </div>
      </div>`;
  }
  function planText() {
    const p = O.telp, s = site(), t = O.target;
    const f = forecast();
    const L = [];
    L.push(`LIASTRA Astrometry — ${T('obs.mine.plan')}`, '='.repeat(48));
    L.push(`${T('obs.site')}: ${s.code} · ${siteName(s)}${Number.isFinite(s.lat) ? ` (${num(s.lat, 4)}°, ${num(s.lon, 4)}°)` : ''}`);
    if (!t) { L.push('', T('obs.needTarget')); return L.join('\n'); }
    L.push(`${T('obs.target')}: ${t.label || ''}`, `  ${T('obs.coords')} (J2000): ${Astro.raStr(t.ra, 2)}  ${Astro.decStr(t.dec, 1)}`);
    const n = Number.isFinite(s.lat) && s.code !== '500' ? Sky.night(O.jd, s.lat, s.lon) : null;
    if (n) L.push(`${T('obs.night')}: ${utc(n.start)} – ${utc(n.end).slice(11)} UTC`);
    const v = f.v;
    if (v.alt !== null && v.alt !== undefined) L.push(`${T('obs.transit')}: ${utc(v.transit)} UTC · ${T('obs.alt')} ${num(v.maxAlt, 0)}°`, `${T('obs.altNow')} (${utc(O.jd).slice(11)} UTC): ${num(v.alt, 0)}°${v.alt > 0 ? ' · ' + T('obs.airmass') + ' ' + num(v.airmass, 2) : ''}`);
    L.push(`${T('obs.moon')}: ${num(Sky.moon(O.jd).illum * 100, 0)} % · ${T('obs.moonSep')} ${num(v.moonSep, 0)}°`);
    L.push('', `${T('obs.tel')}: ${T('obs.tel.' + O.tel)} — D ${p.aperture} m, f ${p.focal} mm, pixel ${p.pixel} µm`);
    L.push(`  ${T('obs.f.scale')}: ${num(f.tel.scale, 2)}″/px · ${T('obs.f.fov')}: ${num(f.fovW, 1)}′ × ${num(f.fovH, 1)}′ · ${T('obs.f.limit')}: V ≈ ${num(f.tel.limit - f.ext, 1)}`);
    L.push('', `${T('obs.mine.seq')}: ${p.frames} × ${p.exp} s · ${T('obs.p.filter')} ${p.filter} · ${T('obs.th.span')} ${p.interval} min`);
    for (let k = 0; k < p.frames; k++) L.push(`  ${k + 1}.  ${T('obs.mine.start')} ${utc(O.jd + (k * p.interval) / 1440 - p.exp / 2 / 86400, true)} UTC`);
    if (fieldKnown && fieldKnown.length) {
      L.push('', T('obs.known.n', { n: fieldKnown.length, b: fieldKnown.filter((o) => o.mag < 20.5).length }));
      fieldKnown.slice().sort((a, b) => a.mag - b.mag).slice(0, 15).forEach((o) => L.push(`  ${((o.num ? `(${o.num}) ` : '') + o.name).padEnd(24)} V ${num(o.mag, 1)}  ${Astro.raStr(o.ra, 1)} ${Astro.decStr(o.dec, 0)}`));
    }
    L.push('', T('obs.mine.check') + ':', ...[1, 2, 3, 4, 5, 6, 7].map((i) => `  [ ] ${T('obs.mine.c' + i).replace(/<[^>]+>/g, '')}`));
    L.push('', T('obs.mine.rule'));
    return L.join('\n');
  }

  // ---------------- 5. Pacote ----------------
  function viewPack() {
    if (!pack) return `<h1>${T('obs.v.pack')}</h1><p class="lead">${T('obs.pk.empty')}</p><div class="row gap"><button class="btn sm" data-v="archive">${T('obs.v.archive')}</button><button class="btn sm" data-v="virtual">${T('obs.v.virtual')}</button></div>`;
    const fr = pack.frames;
    const checks = packChecks();
    return `<h1>${esc(pack.title)}</h1><p class="lead">${esc(pack.goal)}</p>
      <div class="obs-grid">
        <div class="card">
          <div class="card-h">${T('obs.pk.preview')} <span class="tag">${pack.kind === 'real' ? T('obs.pk.realTag') : T('obs.pk.simTag')}</span></div>
          <canvas id="pkBlink" class="pk-blink" width="420" height="420"></canvas>
          <div class="row gap"><button class="btn sm" id="pkPlay">${T('obs.pk.blink')}</button><span class="muted small" id="pkLbl"></span></div>
        </div>
        <div class="card">
          <div class="card-h">${T('obs.pk.about')}</div>
          <div class="kv">${pack.info.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('')}</div>
          <div class="sec-h">${T('obs.pk.checks')}</div>
          <ul class="checks">${checks.map(([ok, txt]) => `<li class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '!'} ${txt}</li>`).join('')}</ul>
        </div>
      </div>
      <div class="card">
        <div class="card-h">${T('obs.pk.frames', { n: fr.length })}</div>
        <div class="pk-frames">${fr.map((f, i) => { const t = Astro.midTimeFromHeader(f.header); return `<figure><canvas data-th="${i}" width="150" height="150"></canvas><figcaption><b>${i + 1}</b> · ${t ? utc(t.jd, true).slice(11) : '—'} UTC<br><span class="muted">${f.width}×${f.height} · ${t ? t.exp : '?'} s${f.coverage !== undefined ? ` · ${Math.round(f.coverage * 100)} %` : ''}</span></figcaption></figure>`; }).join('')}</div>
      </div>
      <div class="obs-next"><button class="btn primary" id="pkAnalyze"><span class="sq">→</span>${T('obs.pk.analyze')}</button><button class="btn" id="pkZip">${T('obs.pk.zip')}</button><button class="btn" id="pkDiscard">${T('obs.pk.discard')}</button></div>`;
  }
  function packChecks() {
    const fr = pack.frames, ts = fr.map((f) => Astro.midTimeFromHeader(f.header)).filter(Boolean).map((t) => t.jd).sort((a, b) => a - b);
    const span = ts.length > 1 ? (ts[ts.length - 1] - ts[0]) * 1440 : 0;
    const out = [];
    out.push([fr.length >= 3, T('obs.ck.n', { n: fr.length })]);
    out.push([ts.length === fr.length, T('obs.ck.time')]);
    out.push([span >= 10, T('obs.ck.span', { m: num(span, 0) })]);
    let wcsOk = true; fr.forEach((f) => { try { new Astro.HeaderWCS(f.header); } catch { wcsOk = false; } });
    out.push([wcsOk, T(wcsOk ? 'obs.ck.wcs' : 'obs.ck.nowcs')]);
    const cov = fr.filter((f) => f.coverage !== undefined).map((f) => f.coverage);
    if (cov.length) out.push([Math.min(...cov) > 0.6, T('obs.ck.cov', { p: Math.round(Math.min(...cov) * 100) })]);
    if (pack.kind === 'sim') out.push([true, T('obs.ck.sim')]);
    return out;
  }
  function thumb(f, size) {
    const st = ORB.Detect.sampleStats(f.data), W = f.width, H = f.height;
    const c = document.createElement('canvas'); c.width = size; c.height = size;
    const g = c.getContext('2d'), id = g.createImageData(size, size);
    const s = Math.max(W, H) / size, lo = st.median - 0.8 * st.sigma, hi = st.median + 120 * st.sigma;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const sx = Math.floor((x + 0.5) * s - (Math.max(W, H) - W) / 2), sy = Math.floor((y + 0.5) * s - (Math.max(W, H) - H) / 2);
      let v = sx >= 0 && sy >= 0 && sx < W && sy < H ? f.data[(H - 1 - sy) * W + sx] : NaN;
      const o = (y * size + x) * 4;
      if (!Number.isFinite(v)) { id.data[o] = 20; id.data[o + 1] = 24; id.data[o + 2] = 40; id.data[o + 3] = 255; continue; }
      const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
      const gv = Math.round(255 * Math.asinh(t * 60) / Math.asinh(60));
      id.data[o] = id.data[o + 1] = id.data[o + 2] = gv; id.data[o + 3] = 255;
    }
    g.putImageData(id, 0, 0);
    return c;
  }
  function afterPackRender() {
    const thumbs = pack.frames.map((f) => thumb(f, 420));
    $$('[data-th]').forEach((cv) => cv.getContext('2d').drawImage(thumbs[+cv.dataset.th], 0, 0, 150, 150));
    const cv = $('#pkBlink'), g = cv.getContext('2d');
    let k = 0;
    const show = () => { g.drawImage(thumbs[k], 0, 0); $('#pkLbl').textContent = `${k + 1}/${thumbs.length}`; };
    show();
    $('#pkPlay').onclick = () => { if (blinkT) { stopBlink(); return; } blinkT = setInterval(() => { k = (k + 1) % thumbs.length; show(); }, 550); $('#pkPlay').textContent = T('obs.pk.stop'); };
  }
  function stopBlink() { if (blinkT) { clearInterval(blinkT); blinkT = null; const b = $('#pkPlay'); if (b) b.textContent = T('obs.pk.blink'); } }
  function zipPackNow() {
    const files = pack.frames.map((f) => ({ name: f.name, data: FITS.writeFITS(f, (f.cards || []).filter((c) => !['SIMPLE', 'BITPIX', 'NAXIS', 'NAXIS1', 'NAXIS2', 'EXTEND'].includes(c.key)).map((c) => [c.key, c.value, c.comment || ''])) }));
    const enc = new TextEncoder();
    let txt = pack.readme || '';
    if (pack.truth) txt += '\n\n' + T('obs.pk.key') + '\n' + pack.truth.objects.map((o) => `${o.name}${o.real ? '' : ' (sim)'}  V≈${num(o.mag, 1)}\n` + o.pos.map((q, k) => q ? `  ${k + 1}  ${utc(q.jd, true)} UTC  ${Astro.raStr(q.ra, 2)}  ${Astro.decStr(q.dec, 1)}  x=${q.x.toFixed(1)} y=${q.y.toFixed(1)}` : '').join('\n')).join('\n');
    files.push({ name: pack.truth ? 'LEIAME-gabarito.txt' : 'LEIAME.txt', data: enc.encode(txt) });
    App.download(`orbita-${pack.source}-${new Date().toISOString().slice(0, 10)}.zip`, ORB.Zip.zip(files));
  }

  // ---------------- ajuda ----------------
  function viewHelp() { return `<h1>${T('obs.howto')}</h1><div class="ac-body">${T('obs.help.html')}</div>`; }

  // -------------------------------------------------------------------
  // Eventos
  // -------------------------------------------------------------------
  const modal = $('#mObs');
  modal.addEventListener('click', async (e) => {
    const b = e.target.closest('button, canvas');
    if (!b) return;
    if (b.id === 'skyMap') {
      const r = b.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * MAPP.W, y = ((e.clientY - r.top) / r.height) * MAPP.H;
      setTarget(360 - (x / MAPP.W) * 360, 90 - (y / MAPP.H) * 180, T('obs.mapTarget'), { lk: 'obs.mapTarget' });
      render(); return;
    }
    if (b.dataset.v) { O.view = b.dataset.v; save(); render(); return; }
    if (b.dataset.help) { O.view = 'help'; render(); return; }
    if (b.hasAttribute('data-close-obs')) { close(); return; }
    switch (b.id) {
      case 'oTonight': { const s = site(); O.jd = Number.isFinite(s.lat) && s.code !== '500' ? defaultNight(s) : nowJD(); save(); render(); return; }
      case 'oNow': O.jd = nowJD(); save(); render(); return;
      case 'oResolve': await work(T('obs.st.resolve'), async () => { await resolve($('#oTarget').value); }); render(); return;
      case 'oKnown': case 'oPlanKnown': await work(T('obs.st.known'), async () => { fieldKnown = await MPC.skybot(O.target.ra, O.target.dec, Math.max(0.1, forecast().fovW / 120 * 1.2), O.jd, site().code); }); render(); return;
      case 'oSuggest': suggest(); render(); return;
      case 'oCount': await work(T('obs.st.count', { i: 1, n: suggestions.length }), countSuggestions); render(); return;
      case 'oEpochs': await work(T('obs.st.epochs'), async () => { epochs = groupNights(await ps1List(O.target.ra, O.target.dec)); await rankNights(epochs, O.target.ra, O.target.dec); }); render(); return;
      case 'oPrec': O.precName = $('#oPrecName').value.trim(); save(); if (!O.precName) return; await work(T('obs.st.ephem', { name: O.precName }), async () => { precov = await precovery(O.precName); }); render(); return;
      case 'oObserve': await work(T('obs.st.stars'), observeVirtual); return;
      case 'oPlanDl': App.download(`plano-observacao-${site().code}-${utc(O.jd).slice(0, 10)}.txt`, planText()); return;
      case 'oPlanCopy': try { await navigator.clipboard.writeText(planText()); App.toast(T('obs.copied')); } catch { App.toast(T('obs.copyFail'), 'warn'); } return;
      case 'pkAnalyze': close(); App.loadExternal(pack); return;
      case 'pkZip': zipPackNow(); return;
      case 'pkDiscard': pack = null; render(); return;
    }
    if (b.dataset.use !== undefined) { const g = suggestions[+b.dataset.use]; setTarget(g.ra, g.dec, T('obs.sugTarget', { n: +b.dataset.use + 1 }), { lk: 'obs.sugTarget', lv: { n: +b.dataset.use + 1 } }); render(); return; }
    if (b.dataset.nk !== undefined) {
      const g = epochs[+b.dataset.nk];
      await work(T('obs.st.known'), async () => { if (!g.cov) await nightCoverage(g, O.target.ra, O.target.dec); g.known = await MPC.skybot(O.target.ra, O.target.dec, (O.fov / 60) * 0.72, (g.exps[0].mjd + g.exps[g.exps.length - 1].mjd) / 2 + 2400000.5, 'F51'); });
      $('#oEpochsOut').innerHTML = epochTable(epochs); return;
    }
    if (b.dataset.get !== undefined) { const g = epochs[+b.dataset.get]; await work(T('obs.st.dl', { i: 1, n: g.n }), () => ps1Pack(g, O.target.ra, O.target.dec, { info: g.known ? [[T('obs.th.ast'), String(g.known.length)]] : [] })); return; }
    if (b.dataset.pget !== undefined) {
      const g = precov.nights[+b.dataset.pget];
      await work(T('obs.st.dl', { i: 1, n: g.n }), () => ps1Pack(g, g.ra, g.dec, { maxShift: 0.22, title: T('obs.pk.prec', { name: precov.name, date: utc(g.mjd + 2400000.5).slice(0, 10) }), goal: T('obs.pk.precgoal', { name: precov.name, v: num(g.vmag, 1) }), info: [[T('obs.prec.obj'), precov.name], ['V', num(g.vmag, 1)], ['″/min', num(g.rate, 2)]] }));
    }
  });
  modal.addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'oDate') { const d = Date.parse(el.value + ':00Z'); if (Number.isFinite(d)) { O.jd = d / 86400000 + 2440587.5; save(); render(); } }
    else if (el.id === 'oSite') { O.site = el.value; save(); render(); }
    else if (['oLat', 'oLon', 'oCode'].includes(el.id)) { O.custom = { lat: +$('#oLat').value, lon: +$('#oLon').value, code: $('#oCode').value.trim().toUpperCase() }; save(); render(); }
    else if (el.id === 'oFov') { O.fov = +el.value; save(); }
    else if (el.id === 'oTel') { O.tel = el.value; O.telp = { ...TELS[O.tel] }; save(); render(); }
    else if (el.dataset.p) { readTel(); updateForecast(); }
    else if (el.id === 'oReal') { O.real = el.checked; save(); }
    else if (el.id === 'oSurprise') { O.surprise = +el.value; save(); }
    else if (el.id === 'oArt') { O.artifacts = el.checked; save(); }
    else if (el.id === 'oMyFiles') { const files = [...el.files]; close(); App.loadFiles(files); }
  });
  modal.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'oTarget') { e.preventDefault(); $('#oResolve').click(); } if (e.key === 'Enter' && e.target.id === 'oPrecName') { e.preventDefault(); $('#oPrec').click(); } });
  ['#btnObs', '#btnObsEmpty', '#btnObs2'].forEach((s) => { const b = $(s); if (b) b.onclick = () => open(); });
  I18N.onChange(() => { if (!modal.hidden) render(); });

  ORB.Observatory = { open, close, state: O, getPack: () => pack, observeVirtual, ps1List, groupNights, precovery, resolve, suggest: () => { suggest(); return suggestions; } };
})();
