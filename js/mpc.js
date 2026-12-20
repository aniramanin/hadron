/* ÓRBITA — mpc.js
 * Relatórios MPC1992 (80 colunas) e ADES (PSV e XML), designações empacotadas,
 * validação do relatório, objetos conhecidos (SkyBoT/IMCCE) e MPChecker (MPC).
 */
(function () {
  'use strict';
  const ORB = (window.ORB = window.ORB || {});
  const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

  // ---------------- designações ----------------
  function packNumber(n) {
    n = Number(n);
    if (!Number.isInteger(n) || n <= 0) return '';
    if (n < 100000) return String(n).padStart(5, '0');
    if (n < 620000) return B62[Math.floor(n / 10000)] + String(n % 10000).padStart(4, '0');
    let m = n - 620000, s = '';
    for (let i = 0; i < 4; i++) { s = B62[m % 62] + s; m = Math.floor(m / 62); }
    return '~' + s;
  }
  function packProvisional(des) {
    const m = String(des).trim().match(/^(\d{2})(\d{2})\s*([A-HJ-Y])([A-HJ-Z])(\d*)$/);
    if (!m) return null;
    const cent = { 18: 'I', 19: 'J', 20: 'K' }[m[1]];
    if (!cent) return null;
    const cyc = m[5] ? parseInt(m[5], 10) : 0;
    let cc;
    if (cyc < 100) cc = String(cyc).padStart(2, '0');
    else if (cyc < 620) cc = B62[Math.floor(cyc / 10)] + String(cyc % 10);
    else return null;
    return cent + m[2] + m[3] + cc + m[4];
  }
  /** Converte o que o usuário digitou em {num5, des7}. Aceita "(292352)", "292352 2006 SU218", "2022 OD31", "LIA0001". */
  function designationFields(input) {
    let s = String(input || '').trim();
    let num = '', des = '';
    const mNum = s.match(/^\(?(\d{1,7})\)?(?:\s+|$)/);
    if (mNum && !/^\d{4}\s*[A-Z]{2}/.test(s)) { num = packNumber(+mNum[1]); s = s.slice(mNum[0].length).trim(); }
    if (s) {
      const pp = packProvisional(s);
      if (pp) des = pp;
      else if (/^[A-Za-z0-9]{1,7}$/.test(s)) des = s; // designação temporária do observador
      else if (!num) des = s.replace(/\s+/g, '').slice(0, 7);
    }
    if (num) des = ''; // para numerados, a designação provisória vai em branco
    return { num5: num.padEnd(5).slice(0, 5), des7: des.padEnd(7).slice(0, 7), packedNum: num, packedDes: des };
  }

  // ---------------- formatação 80 colunas ----------------
  function mpcDate(jd, decimals = 5) {
    const scale = Math.pow(10, decimals);
    // arredonda o instante antes de converter (evita "dia 32" na virada do mês)
    const jdr = Math.round((jd + 0.5) * scale) / scale - 0.5;
    const d = ORB.Astro.dateFromJD(jdr + 0.1 / scale);
    const dd = Math.floor(d.day);
    const frac = Math.max(0, Math.floor((d.day - dd) * scale) / scale).toFixed(decimals).slice(1);
    return `${d.year} ${String(d.month).padStart(2, '0')} ${String(dd).padStart(2, '0')}${frac}`;
  }
  function obsLine(o, cfg) {
    const f = designationFields(o.designation);
    const disc = o.discovery ? '*' : ' ';
    const note1 = (o.note1 || ' ').slice(0, 1);
    const note2 = 'C';
    const date = mpcDate(o.jd, cfg.timeDecimals || 5).padEnd(17).slice(0, 17);
    const ra = ORB.Astro.raStr(o.ra, cfg.raDecimals ?? 2).padEnd(12).slice(0, 12);
    const de = ORB.Astro.decStr(o.dec, cfg.decDecimals ?? 1).padEnd(12).slice(0, 12);
    const mag = Number.isFinite(o.mag) && cfg.includeMag !== false ? o.mag.toFixed(1).padStart(4).padEnd(5) : '     ';
    const band = Number.isFinite(o.mag) && cfg.includeMag !== false ? (cfg.band || 'R').slice(0, 1) : ' ';
    const line = f.num5 + f.des7 + disc + note1 + note2 + date + ra + de + ' '.repeat(9) + mag + band + ' '.repeat(6) + (cfg.obsCode || 'XXX').padEnd(3).slice(0, 3);
    return line;
  }
  function headerLines(cfg) {
    const L = [];
    const add = (k, v) => { if (v && String(v).trim()) splitLong(k, String(v).trim()).forEach((s) => L.push(s)); };
    L.push('COD ' + (cfg.obsCode || 'XXX'));
    add('CON', cfg.contact);
    add('OBS', cfg.observers);
    add('MEA', cfg.measurers);
    add('TEL', cfg.telescope);
    add('NET', cfg.net);
    add('COM', cfg.comment);
    add('ACK', cfg.ack);
    add('AC2', cfg.ac2);
    return L;
  }
  function splitLong(key, text) {
    const max = 76;
    const out = [];
    let cur = '';
    for (const w of text.split(/\s+/)) {
      if ((cur + ' ' + w).trim().length > max) { out.push(key + ' ' + cur.trim()); cur = w; } else cur += ' ' + w;
    }
    if (cur.trim()) out.push(key + ' ' + cur.trim());
    return out;
  }
  function report80(observations, cfg) {
    const obs = [...observations].sort((a, b) => (a.designation || '').localeCompare(b.designation || '') || a.jd - b.jd);
    const lines = headerLines(cfg);
    // NUM: número de linhas de observação
    lines.push('NUM ' + obs.length);
    obs.forEach((o) => lines.push(obsLine(o, cfg)));
    return lines.join('\n') + '\n';
  }

  /** Validação estrita do relatório 80 colunas. */
  function validate80(text) {
    const problems = [];
    const lines = text.replace(/\n$/, '').split('\n');
    if (!/^COD [A-Z0-9]{3}$/.test(lines[0] || '')) problems.push(['rep.v.cod']);
    const perObj = new Map();
    lines.forEach((l, i) => {
      if (l.length > 80) problems.push(['rep.v.long', { n: i + 1 }]);
      if (/\t/.test(l)) problems.push(['rep.v.tab', { n: i + 1 }]);
      if (/^[A-Z0-9]{3} /.test(l) && l.length < 80) return; // cabeçalho
      if (l.length === 80) {
        const id = l.slice(0, 12);
        if (!/^\d{4} \d{2} \d{2}\.\d+/.test(l.slice(15, 32))) problems.push(['rep.v.date', { n: i + 1 }]);
        if (!/^\d{2} \d{2} \d{2}\.\d/.test(l.slice(32, 44))) problems.push(['rep.v.ra', { n: i + 1 }]);
        if (!/^[+-]\d{2} \d{2} \d{2}/.test(l.slice(44, 56))) problems.push(['rep.v.dec', { n: i + 1 }]);
        if (!perObj.has(id)) perObj.set(id, []);
        perObj.get(id).push(l);
      }
    });
    perObj.forEach((ls, id) => {
      if (ls.length < 2) problems.push(['rep.v.one', { id: id.trim(), n: ls.length }]);
      else if (ls.length < 3) problems.push(['rep.v.two', { id: id.trim(), n: ls.length }]);
      const discs = ls.filter((l) => l[12] === '*').length;
      if (discs > 1) problems.push(['rep.v.disc', { id: id.trim() }]);
    });
    return problems;
  }

  // ---------------- ADES ----------------
  function isoTime(jd) {
    const ms = Math.round((jd - 2440587.5) * 86400000);
    return new Date(ms).toISOString().replace(/(\.\d{3})Z$/, (m, f) => f + 'Z');
  }
  function adesFields(o, cfg) {
    const f = designationFields(o.designation);
    const isTemp = f.packedDes && !packProvisional(o.designation) && !f.packedNum;
    return {
      permID: f.packedNum ? String(unpackNumber(f.packedNum)) : '',
      provID: !isTemp && f.packedDes ? unpackProvisional(o.designation) : '',
      trkSub: isTemp ? f.packedDes : '',
      mode: 'CCD', stn: cfg.obsCode || 'XXX', obsTime: isoTime(o.jd),
      ra: o.ra.toFixed(7), dec: (o.dec >= 0 ? '+' : '') + o.dec.toFixed(7),
      rmsRA: Number.isFinite(o.rmsRA) ? o.rmsRA.toFixed(3) : '', rmsDec: Number.isFinite(o.rmsDec) ? o.rmsDec.toFixed(3) : '',
      astCat: cfg.adesCat || 'Gaia3',
      mag: Number.isFinite(o.mag) ? o.mag.toFixed(2) : '', rmsMag: Number.isFinite(o.rmsMag) ? o.rmsMag.toFixed(2) : '',
      band: Number.isFinite(o.mag) ? (cfg.band || 'R') : '', photCat: Number.isFinite(o.mag) ? (cfg.adesCat || 'Gaia3') : '',
      disc: o.discovery ? '*' : '',
      remarks: o.remarks || '',
    };
  }
  function unpackNumber(p) {
    if (/^\d{5}$/.test(p)) return parseInt(p, 10);
    if (p[0] === '~') { let n = 0; for (const c of p.slice(1)) n = n * 62 + B62.indexOf(c); return n + 620000; }
    return B62.indexOf(p[0]) * 10000 + parseInt(p.slice(1), 10);
  }
  function unpackProvisional(s) { return String(s).trim().replace(/^(\d{4})\s*([A-Z]{2})(\d*)$/, (m, y, l, c) => `${y} ${l}${c}`); }
  function adesPSV(observations, cfg) {
    const L = ['# version=2017', '# observatory', `! mpcCode ${cfg.obsCode || 'XXX'}`];
    if (cfg.contact) L.push('# submitter', `! name ${cfg.contactName || cfg.contact}`);
    if (cfg.observers) { L.push('# observers'); cfg.observers.split(',').forEach((n) => L.push(`! name ${n.trim()}`)); }
    if (cfg.measurers) { L.push('# measurers'); cfg.measurers.split(',').forEach((n) => L.push(`! name ${n.trim()}`)); }
    L.push('# telescope', `! design ${cfg.telDesign || 'Reflector'}`, `! aperture ${cfg.aperture || 1.8}`, `! detector CCD`);
    if (cfg.comment) L.push('# comment', `! line ${cfg.comment}`);
    const cols = ['permID', 'provID', 'trkSub', 'mode', 'stn', 'obsTime', 'ra', 'dec', 'rmsRA', 'rmsDec', 'astCat', 'mag', 'rmsMag', 'band', 'photCat', 'disc', 'remarks'];
    const rows = observations.map((o) => adesFields(o, cfg));
    const widths = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c]).length)));
    L.push(cols.map((c, i) => c.padEnd(widths[i])).join('|'));
    rows.forEach((r) => L.push(cols.map((c, i) => String(r[c]).padEnd(widths[i])).join('|')));
    return L.join('\n') + '\n';
  }
  function adesXML(observations, cfg) {
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const names = (s) => (s || '').split(',').map((n) => n.trim()).filter(Boolean).map((n) => `        <name>${esc(n)}</name>`).join('\n');
    let x = `<?xml version="1.0" encoding="UTF-8"?>\n<ades version="2017">\n  <obsBlock>\n    <obsContext>\n      <observatory><mpcCode>${esc(cfg.obsCode || 'XXX')}</mpcCode></observatory>\n`;
    if (cfg.contact) x += `      <submitter><name>${esc(cfg.contactName || cfg.contact)}</name></submitter>\n`;
    if (cfg.observers) x += `      <observers>\n${names(cfg.observers)}\n      </observers>\n`;
    if (cfg.measurers) x += `      <measurers>\n${names(cfg.measurers)}\n      </measurers>\n`;
    x += `      <telescope><design>${esc(cfg.telDesign || 'Reflector')}</design><aperture>${cfg.aperture || 1.8}</aperture><detector>CCD</detector></telescope>\n    </obsContext>\n    <obsData>\n`;
    observations.forEach((o) => {
      const f = adesFields(o, cfg);
      x += '      <optical>\n';
      Object.entries(f).forEach(([k, v]) => { if (v !== '') x += `        <${k}>${esc(v)}</${k}>\n`; });
      x += '      </optical>\n';
    });
    return x + '    </obsData>\n  </obsBlock>\n</ades>\n';
  }

  // ---------------- objetos conhecidos ----------------
  /** SkyBoT (IMCCE): devolve [{name, num, ra, dec, mag, cls, err, dra("/h, com cosδ), ddec("/h)}] */
  async function skybot(raDeg, decDeg, radiusDeg, jd, obsCode) {
    const p = new URLSearchParams({ '-ep': String(jd), '-ra': raDeg.toFixed(5), '-dec': decDeg.toFixed(5), '-rd': radiusDeg.toFixed(4), '-mime': 'text', '-output': 'basic', '-loc': obsCode || '500', '-filter': '120', '-objFilter': '111', '-from': 'LIASTRA-Astrometry' });
    const r = await fetch('https://ssp.imcce.fr/webservices/skybot/api/conesearch.php?' + p.toString());
    if (!r.ok) throw new Error('SkyBoT HTTP ' + r.status);
    const t = await r.text();
    const out = [];
    t.split('\n').forEach((l) => {
      if (!l.trim() || l.startsWith('#')) return;
      const c = l.split('|').map((s) => s.trim());
      if (c.length < 10) return;
      out.push({
        num: c[0] === '-' ? '' : c[0], name: c[1], ra: ORB.Astro.parseRA(c[2]), dec: ORB.Astro.parseDec(c[3]), cls: c[4],
        mag: parseFloat(c[5]), err: parseFloat(c[6]), dra: parseFloat(c[8]), ddec: parseFloat(c[9]), jd0: jd,
      });
    });
    if (/^# Flag: -1/m.test(t)) throw new Error('SkyBoT: ' + (t.split('\n').find((l) => /error|Error/.test(l)) || 'erro'));
    return out;
  }

  function mpcheckParams(jd, raDeg, decDeg, radiusArcmin, obsCode, limitMag) {
    const d = ORB.Astro.dateFromJD(jd);
    return new URLSearchParams({
      year: String(d.year), month: String(d.month).padStart(2, '0'), day: d.day.toFixed(5), which: 'pos',
      ra: ORB.Astro.raStr(raDeg, 1), decl: ORB.Astro.decStr(decDeg, 0), TextArea: '', radius: String(Math.round(radiusArcmin)),
      limit: String(limitMag || 24), oc: obsCode || '500', sort: 'd', mot: 'h', tmot: 's', pdes: 'u', needed: 'f', ps: 'n', type: 'p',
    });
  }
  /** MPChecker por posição: devolve objetos com AR/Dec/V/movimento. */
  async function mpcheck(jd, raDeg, decDeg, radiusArcmin, obsCode, limitMag) {
    const url = 'https://minorplanetcenter.net/cgi-bin/mpcheck.cgi?' + mpcheckParams(jd, raDeg, decDeg, radiusArcmin, obsCode, limitMag).toString();
    const r = await fetch(url);
    if (!r.ok) throw new Error('MPChecker HTTP ' + r.status);
    const html = await r.text();
    return { url, objects: parseMPCheck(html, jd), raw: html };
  }
  /** MPChecker com as observações do usuário (equivalente ao checkmp.cgi). */
  async function mpcheckObs(obsLines80, radiusArcmin = 5, limitMag = 24) {
    const p = new URLSearchParams({ which: 'obs', TextArea: obsLines80, radius: String(radiusArcmin), limit: String(limitMag), oc: '500', sort: 'd', mot: 'h', tmot: 's', pdes: 'u', needed: 'f', ps: 'n', type: 'p' });
    const r = await fetch('https://minorplanetcenter.net/cgi-bin/mpcheck.cgi', { method: 'POST', body: p });
    if (!r.ok) throw new Error('MPChecker HTTP ' + r.status);
    const html = await r.text();
    const pres = [...html.matchAll(/<pre>([\s\S]*?)<\/pre>/gi)].map((m) => m[1].replace(/<[^>]+>/g, '').replace(/&#176;/g, '°').replace(/&amp;/g, '&'));
    const text = pres.length ? pres.join('\n\n') : html.replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 6000);
    return text;
  }
  function parseMPCheck(html, jd) {
    const m = html.match(/<pre>([\s\S]*?)<\/pre>/i);
    if (!m) return [];
    const out = [];
    m[1].replace(/<[^>]+>/g, '').split('\n').forEach((l) => {
      const r = l.match(/^\s*(.{24})\s+(\d{2} \d{2} \d{2}\.\d)\s+([+-]\d{2} \d{2} \d{2})\s+(\d+\.\d)?\s+([\d.]+[EW])\s+([\d.]+[NS])\s+(\d+)([+-])\s+(\d+)([+-])/);
      if (!r) return;
      const name = r[1].trim();
      const num = (name.match(/^\((\d+)\)/) || [])[1] || '';
      // MPChecker "Motion/hr" em ″/min? (mot=h → ″/hora)
      out.push({ name: name.replace(/^\(\d+\)\s*/, ''), num, ra: ORB.Astro.parseRA(r[2]), dec: ORB.Astro.parseDec(r[3]), mag: r[4] ? parseFloat(r[4]) : NaN, dra: (r[8] === '-' ? -1 : 1) * +r[7], ddec: (r[10] === '-' ? -1 : 1) * +r[9], jd0: jd, src: 'MPC' });
    });
    return out;
  }

  ORB.MPC = { packNumber, packProvisional, designationFields, mpcDate, obsLine, report80, validate80, adesPSV, adesXML, skybot, mpcheck, mpcheckObs, mpcheckParams, isoTime };
})();
