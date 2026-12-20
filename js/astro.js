/* ÓRBITA — astro.js
 * Tempo (JD/MJD, DATE-OBS), coordenadas, projeção gnomônica, WCS do cabeçalho
 * (TAN + SIP) e solução de placa polinomial (ordem 1–3) com rejeição sigma.
 */
(function () {
  'use strict';
  const ORB = (window.ORB = window.ORB || {});
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const AS2R = D2R / 3600;

  // ---------------- tempo ----------------
  function jdFromDate(y, mo, d, h = 0, mi = 0, s = 0) {
    if (mo <= 2) { y -= 1; mo += 12; }
    const A = Math.floor(y / 100);
    const B = 2 - A + Math.floor(A / 4);
    const dayFrac = (h + mi / 60 + s / 3600) / 24;
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (mo + 1)) + d + dayFrac + B - 1524.5;
  }
  function dateFromJD(jd) {
    const z = Math.floor(jd + 0.5);
    const f = jd + 0.5 - z;
    let A = z;
    if (z >= 2299161) { const a = Math.floor((z - 1867216.25) / 36524.25); A = z + 1 + a - Math.floor(a / 4); }
    const B = A + 1524, C = Math.floor((B - 122.1) / 365.25), D = Math.floor(365.25 * C), E = Math.floor((B - D) / 30.6001);
    const day = B - D - Math.floor(30.6001 * E) + f;
    const month = E < 14 ? E - 1 : E - 13;
    const year = month > 2 ? C - 4716 : C - 4715;
    return { year, month, day };
  }
  function parseISO(s) {
    if (!s) return null;
    const m = String(s).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?))?/);
    if (!m) return null;
    return jdFromDate(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  }
  function parseHMS(s) {
    const m = String(s).trim().match(/^(\d{1,2})[:\s](\d{1,2})[:\s](\d{1,2}(?:\.\d+)?)/);
    return m ? +m[1] + +m[2] / 60 + +m[3] / 3600 : null;
  }
  /** Determina o instante médio da exposição (JD UTC) a partir do cabeçalho. */
  function midTimeFromHeader(h) {
    const exp = num(h.EXPTIME ?? h.EXPOSURE ?? h.EXP_TIME ?? h.ITIME ?? 0);
    let jdStart = null, src = '';
    if (h['MJD-OBS'] !== undefined && Number.isFinite(+h['MJD-OBS'])) { jdStart = +h['MJD-OBS'] + 2400000.5; src = 'MJD-OBS'; }
    if (h['MJD-MID'] !== undefined) return { jd: +h['MJD-MID'] + 2400000.5, exp, src: 'MJD-MID' };
    if (h['JD-MID'] !== undefined) return { jd: +h['JD-MID'], exp, src: 'JD-MID' };
    if (jdStart === null && h['DATE-OBS']) {
      jdStart = parseISO(h['DATE-OBS']);
      src = 'DATE-OBS';
      if (jdStart !== null && !/T|\d:\d/.test(String(h['DATE-OBS']).slice(10))) {
        const t = parseHMS(h['TIME-OBS'] || h['UT'] || h['UTSTART'] || h['UT-START'] || '');
        if (t !== null) { jdStart += t / 24; src += '+TIME-OBS'; }
      }
    }
    if (jdStart === null && h['JD'] !== undefined) { jdStart = +h['JD']; src = 'JD'; }
    if (jdStart === null) return null;
    return { jd: jdStart + exp / 2 / 86400, exp, src };
  }
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

  // ---------------- coordenadas ----------------
  function norm360(a) { a %= 360; return a < 0 ? a + 360 : a; }
  function sexa(v, decimals, signed) {
    const sign = v < 0 ? '-' : '+';
    let a = Math.abs(v);
    const scale = Math.pow(10, decimals);
    let total = Math.round(a * 3600 * scale);
    const s = (total % (60 * scale)) / scale;
    total = Math.floor(total / (60 * scale));
    const m = total % 60;
    const d = Math.floor(total / 60);
    const ss = s.toFixed(decimals).padStart(decimals ? 3 + decimals : 2, '0');
    return (signed ? sign : '') + String(d).padStart(2, '0') + ' ' + String(m).padStart(2, '0') + ' ' + ss;
  }
  function raStr(raDeg, dec = 2) { let r = norm360(raDeg) / 15; const s = sexa(r, dec, false); return s.startsWith('24') ? sexa(0, dec, false) : s; }
  function decStr(decDeg, dec = 1) { return sexa(decDeg, dec, true); }
  function parseRA(s) {
    s = String(s).trim();
    if (/^[\d.]+$/.test(s)) return +s; // graus
    const p = s.split(/[\s:hms]+/).filter(Boolean).map(Number);
    return (p[0] + (p[1] || 0) / 60 + (p[2] || 0) / 3600) * 15;
  }
  function parseDec(s) {
    s = String(s).trim();
    if (/^[+-]?[\d.]+$/.test(s)) return +s;
    const neg = s.startsWith('-');
    const p = s.replace(/^[+-]/, '').split(/[\s:d'"°]+/).filter(Boolean).map(Number);
    const v = p[0] + (p[1] || 0) / 60 + (p[2] || 0) / 3600;
    return neg ? -v : v;
  }
  function angSep(ra1, de1, ra2, de2) {
    const a = Math.sin(((de2 - de1) * D2R) / 2) ** 2 + Math.cos(de1 * D2R) * Math.cos(de2 * D2R) * Math.sin(((ra2 - ra1) * D2R) / 2) ** 2;
    return 2 * Math.asin(Math.min(1, Math.sqrt(a))) * R2D;
  }

  // ------------- projeção gnomônica (TAN) -------------
  /** céu -> coordenadas padrão (ξ, η) em graus */
  function sky2std(ra, dec, ra0, dec0) {
    const a = ra * D2R, d = dec * D2R, a0 = ra0 * D2R, d0 = dec0 * D2R;
    const cosc = Math.sin(d0) * Math.sin(d) + Math.cos(d0) * Math.cos(d) * Math.cos(a - a0);
    const xi = (Math.cos(d) * Math.sin(a - a0)) / cosc;
    const eta = (Math.cos(d0) * Math.sin(d) - Math.sin(d0) * Math.cos(d) * Math.cos(a - a0)) / cosc;
    return [xi * R2D, eta * R2D];
  }
  function std2sky(xi, eta, ra0, dec0) {
    const x = xi * D2R, y = eta * D2R, a0 = ra0 * D2R, d0 = dec0 * D2R;
    const den = Math.cos(d0) - y * Math.sin(d0);
    const a = a0 + Math.atan2(x, den);
    const d = Math.atan2(Math.sin(d0) + y * Math.cos(d0), Math.sqrt(x * x + den * den));
    return [norm360(a * R2D), d * R2D];
  }

  // ------------- WCS do cabeçalho -------------
  class HeaderWCS {
    constructor(h) {
      const ct1 = String(h.CTYPE1 || ''), ct2 = String(h.CTYPE2 || '');
      if (!/RA/.test(ct1) || !/DEC/.test(ct2)) throw new Error('Sem WCS RA/DEC');
      this.crval = [+h.CRVAL1, +h.CRVAL2];
      this.crpix = [+h.CRPIX1, +h.CRPIX2];
      if (h.CD1_1 !== undefined) {
        this.cd = [[+h.CD1_1, +(h.CD1_2 || 0)], [+(h.CD2_1 || 0), +h.CD2_2]];
      } else {
        const c1 = +(h.CDELT1 ?? 1), c2 = +(h.CDELT2 ?? 1);
        if (h.PC1_1 !== undefined || h.PC001001 !== undefined) {
          const p = (i, j) => +(h[`PC${i}_${j}`] ?? h[`PC00${i}00${j}`] ?? (i === j ? 1 : 0));
          this.cd = [[c1 * p(1, 1), c1 * p(1, 2)], [c2 * p(2, 1), c2 * p(2, 2)]];
        } else {
          const rot = +(h.CROTA2 ?? h.CROTA1 ?? 0) * D2R;
          this.cd = [[c1 * Math.cos(rot), -c2 * Math.sin(rot)], [c1 * Math.sin(rot), c2 * Math.cos(rot)]];
        }
      }
      if (![...this.crval, ...this.crpix, ...this.cd.flat()].every(Number.isFinite)) throw new Error('WCS incompleto');
      const det = this.cd[0][0] * this.cd[1][1] - this.cd[0][1] * this.cd[1][0];
      if (det === 0) throw new Error('Matriz CD singular');
      this.cdi = [[this.cd[1][1] / det, -this.cd[0][1] / det], [-this.cd[1][0] / det, this.cd[0][0] / det]];
      this.sip = null;
      if (/-SIP/.test(ct1) && h.A_ORDER) {
        const read = (pfx, ord) => { const c = []; for (let p = 0; p <= ord; p++) for (let q = 0; q <= ord - p; q++) { const v = h[`${pfx}_${p}_${q}`]; if (v) c.push([p, q, +v]); } return c; };
        this.sip = { a: read('A', h.A_ORDER), b: read('B', h.B_ORDER || h.A_ORDER) };
      }
      this.scale = Math.sqrt(Math.abs(det)) * 3600; // "/px
    }
    pix2sky(x, y) { // x,y 0-based
      let u = x + 1 - this.crpix[0], v = y + 1 - this.crpix[1];
      if (this.sip) {
        let du = 0, dv = 0;
        for (const [p, q, c] of this.sip.a) du += c * u ** p * v ** q;
        for (const [p, q, c] of this.sip.b) dv += c * u ** p * v ** q;
        u += du; v += dv;
      }
      const xi = this.cd[0][0] * u + this.cd[0][1] * v;
      const eta = this.cd[1][0] * u + this.cd[1][1] * v;
      return std2sky(xi, eta, this.crval[0], this.crval[1]);
    }
    sky2pix(ra, dec) {
      const [xi, eta] = sky2std(ra, dec, this.crval[0], this.crval[1]);
      let u = this.cdi[0][0] * xi + this.cdi[0][1] * eta;
      let v = this.cdi[1][0] * xi + this.cdi[1][1] * eta;
      if (this.sip) { // inverso iterativo
        const u0 = u, v0 = v;
        for (let it = 0; it < 6; it++) {
          let du = 0, dv = 0;
          for (const [p, q, c] of this.sip.a) du += c * u ** p * v ** q;
          for (const [p, q, c] of this.sip.b) dv += c * u ** p * v ** q;
          u = u0 - du; v = v0 - dv;
        }
      }
      return [u + this.crpix[0] - 1, v + this.crpix[1] - 1];
    }
  }

  /** WCS aproximado a partir de RA/DEC do cabeçalho + escala configurada. */
  class SimpleWCS {
    constructor(ra0, dec0, scaleArcsec, width, height, rotDeg = 0, flip = false) {
      this.ra0 = ra0; this.dec0 = dec0; this.cx = width / 2; this.cy = height / 2;
      // norte para cima (y crescente), leste à esquerda; rotação r; flip espelha x
      const s = scaleArcsec / 3600, c = Math.cos(rotDeg * D2R), sn = Math.sin(rotDeg * D2R);
      const b00 = flip ? s : -s, b11 = s;
      this.cd = [[c * b00, -sn * b11], [sn * b00, c * b11]];
      const det = this.cd[0][0] * this.cd[1][1] - this.cd[0][1] * this.cd[1][0];
      this.cdi = [[this.cd[1][1] / det, -this.cd[0][1] / det], [-this.cd[1][0] / det, this.cd[0][0] / det]];
      this.scale = scaleArcsec;
    }
    pix2sky(x, y) { const u = x - this.cx, v = y - this.cy; return std2sky(this.cd[0][0] * u + this.cd[0][1] * v, this.cd[1][0] * u + this.cd[1][1] * v, this.ra0, this.dec0); }
    sky2pix(ra, dec) { const [xi, eta] = sky2std(ra, dec, this.ra0, this.dec0); return [this.cdi[0][0] * xi + this.cdi[0][1] * eta + this.cx, this.cdi[1][0] * xi + this.cdi[1][1] * eta + this.cy]; }
  }

  // ------------- álgebra -------------
  function solveLinear(A, b) { // Gauss com pivotamento; A n×n (arrays), b n
    const n = b.length;
    const M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-300) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((r, i) => r[n] / r[i]);
  }
  function lstsq(rows, ys, w) { // normal equations
    const n = rows[0].length;
    const A = Array.from({ length: n }, () => new Array(n).fill(0));
    const b = new Array(n).fill(0);
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k], wk = w ? w[k] : 1;
      for (let i = 0; i < n; i++) { b[i] += wk * r[i] * ys[k]; for (let j = 0; j < n; j++) A[i][j] += wk * r[i] * r[j]; }
    }
    return solveLinear(A, b);
  }

  function terms(order) { const t = []; for (let d = 0; d <= order; d++) for (let j = 0; j <= d; j++) t.push([d - j, j]); return t; }
  const NTERMS = { 1: 3, 2: 6, 3: 10 };

  /** Solução de placa: ξ,η (graus) = polinômio em (x - cx)/S, (y - cy)/S. */
  class PlateSolution {
    constructor(o) { Object.assign(this, o); this.T = terms(this.order); }
    _basis(x, y) { const u = (x - this.cx) / this.S, v = (y - this.cy) / this.S; return this.T.map(([p, q]) => u ** p * v ** q); }
    pix2std(x, y) { const b = this._basis(x, y); let xi = 0, eta = 0; for (let i = 0; i < b.length; i++) { xi += this.a[i] * b[i]; eta += this.b[i] * b[i]; } return [xi, eta]; }
    pix2sky(x, y) { const [xi, eta] = this.pix2std(x, y); return std2sky(xi, eta, this.ra0, this.dec0); }
    sky2pix(ra, dec) {
      const [xi, eta] = sky2std(ra, dec, this.ra0, this.dec0);
      // inverso linear como chute + Newton
      const a = this.a, b = this.b, S = this.S;
      const det = a[1] * b[2] - a[2] * b[1];
      let u = ((xi - a[0]) * b[2] - (eta - b[0]) * a[2]) / det;
      let v = ((eta - b[0]) * a[1] - (xi - a[0]) * b[1]) / det;
      let x = u * S + this.cx, y = v * S + this.cy;
      if (this.order > 1) {
        for (let it = 0; it < 8; it++) {
          const [x0, e0] = this.pix2std(x, y);
          const [x1, e1] = this.pix2std(x + 1, y);
          const [x2, e2] = this.pix2std(x, y + 1);
          const j11 = x1 - x0, j12 = x2 - x0, j21 = e1 - e0, j22 = e2 - e0;
          const dt = j11 * j22 - j12 * j21;
          const rx = xi - x0, ry = eta - e0;
          const dx = (rx * j22 - ry * j12) / dt, dy = (ry * j11 - rx * j21) / dt;
          x += dx; y += dy;
          if (Math.abs(dx) + Math.abs(dy) < 1e-6) break;
        }
      }
      return [x, y];
    }
    get scale() { // "/px
      const a = this.a, b = this.b;
      return Math.sqrt(Math.abs(a[1] * b[2] - a[2] * b[1])) / this.S * 3600;
    }
    get rotation() { return Math.atan2(this.a[2], this.b[2]) * R2D; }
    get flipped() { return this.a[1] * this.b[2] - this.a[2] * this.b[1] > 0; }
  }

  /**
   * Ajusta a solução de placa a pares {x,y,ra,dec}. Rejeição iterativa a 3σ (ou clip).
   * Devolve {plate, used, rejected, rmsRA, rmsDec} (″).
   */
  function fitPlate(pairs, opts) {
    const order = Math.min(opts.order || 1, pairs.length >= 30 ? 3 : pairs.length >= 12 ? 2 : 1);
    const cx = opts.width / 2, cy = opts.height / 2, S = Math.max(opts.width, opts.height) / 2;
    let ra0 = opts.ra0, dec0 = opts.dec0;
    if (ra0 === undefined) { // centro médio
      let sx = 0, sy = 0, sz = 0;
      pairs.forEach((p) => { sx += Math.cos(p.dec * D2R) * Math.cos(p.ra * D2R); sy += Math.cos(p.dec * D2R) * Math.sin(p.ra * D2R); sz += Math.sin(p.dec * D2R); });
      ra0 = norm360(Math.atan2(sy, sx) * R2D); dec0 = Math.atan2(sz, Math.hypot(sx, sy)) * R2D;
    }
    const T = terms(order);
    let use = pairs.map(() => true);
    let plate = null, resid = [];
    const clip = opts.clip || 3;
    for (let iter = 0; iter < 8; iter++) {
      const rows = [], xs = [], es = [];
      pairs.forEach((p, i) => {
        if (!use[i]) return;
        const u = (p.x - cx) / S, v = (p.y - cy) / S;
        rows.push(T.map(([a, b]) => u ** a * v ** b));
        const [xi, eta] = sky2std(p.ra, p.dec, ra0, dec0);
        xs.push(xi); es.push(eta);
      });
      if (rows.length < NTERMS[order] + 2) break;
      const a = lstsq(rows, xs), b = lstsq(rows, es);
      if (!a || !b) break;
      plate = new PlateSolution({ ra0, dec0, cx, cy, S, order, a, b });
      resid = pairs.map((p) => {
        const [r, d] = plate.pix2sky(p.x, p.y);
        return { dra: (r - p.ra) * Math.cos(p.dec * D2R) * 3600, ddec: (d - p.dec) * 3600 };
      });
      const used = resid.filter((_, i) => use[i]);
      const rms = Math.sqrt(used.reduce((s, r) => s + r.dra ** 2 + r.ddec ** 2, 0) / Math.max(1, used.length) / 2);
      let changed = false;
      resid.forEach((r, i) => {
        const bad = Math.hypot(r.dra, r.ddec) > Math.max(clip * rms * 1.4142, opts.minClip || 0.05);
        if (use[i] && bad) { use[i] = false; changed = true; }
      });
      if (!changed) break;
    }
    if (!plate) return null;
    const used = resid.filter((_, i) => use[i]);
    const rmsRA = Math.sqrt(used.reduce((s, r) => s + r.dra ** 2, 0) / Math.max(1, used.length - NTERMS[order]));
    const rmsDec = Math.sqrt(used.reduce((s, r) => s + r.ddec ** 2, 0) / Math.max(1, used.length - NTERMS[order]));
    pairs.forEach((p, i) => { p.dra = resid[i].dra; p.ddec = resid[i].ddec; p.used = use[i]; });
    return { plate, nUsed: used.length, nRejected: pairs.length - used.length, rmsRA, rmsDec, order };
  }

  ORB.Astro = {
    D2R, R2D, AS2R, jdFromDate, dateFromJD, parseISO, midTimeFromHeader, raStr, decStr, parseRA, parseDec,
    angSep, sky2std, std2sky, HeaderWCS, SimpleWCS, PlateSolution, fitPlate, solveLinear, lstsq, norm360,
  };
})();
