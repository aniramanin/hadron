/* ÓRBITA — detect.js
 * Estatística robusta, mapa de fundo em malha, detecção de fontes, ajuste de PSF
 * gaussiana 2D (Levenberg–Marquardt), fotometria de abertura com SNR.
 */
(function () {
  'use strict';
  const ORB = (window.ORB = window.ORB || {});

  function median(arr) {
    if (!arr.length) return NaN;
    const a = Float64Array.from(arr).sort();
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : 0.5 * (a[m - 1] + a[m]);
  }
  function sampleStats(data, maxSamples = 200000) {
    const step = Math.max(1, Math.floor(data.length / maxSamples));
    const s = [];
    for (let i = 0; i < data.length; i += step) { const v = data[i]; if (Number.isFinite(v)) s.push(v); }
    return clippedStats(s);
  }
  function clippedStats(s, iters = 4) {
    let arr = Float64Array.from(s).sort();
    let med = NaN, sig = NaN;
    for (let it = 0; it < iters && arr.length > 5; it++) {
      med = arr[arr.length >> 1];
      const dev = arr.map((v) => Math.abs(v - med)).sort();
      sig = 1.4826 * dev[dev.length >> 1];
      if (!(sig > 0)) break;
      const lo = med - 3 * sig, hi = med + 3 * sig;
      const nxt = arr.filter((v) => v >= lo && v <= hi);
      if (nxt.length === arr.length) break;
      arr = nxt;
    }
    if (!(sig > 0)) sig = Math.max(1e-6, Math.abs(med) * 1e-3);
    return { median: med, sigma: sig, min: arr[0], max: arr[arr.length - 1] };
  }
  function percentiles(data, ps, maxSamples = 300000) {
    const step = Math.max(1, Math.floor(data.length / maxSamples));
    const s = [];
    for (let i = 0; i < data.length; i += step) { const v = data[i]; if (Number.isFinite(v)) s.push(v); }
    const a = Float64Array.from(s).sort();
    return ps.map((p) => a[Math.min(a.length - 1, Math.max(0, Math.round((p / 100) * (a.length - 1))))]);
  }

  /** Mapa de fundo: mediana com clipping em caixas, interpolação bilinear. */
  function backgroundMap(img, box = 64) {
    const { width: W, height: H, data } = img;
    const nx = Math.max(1, Math.ceil(W / box)), ny = Math.max(1, Math.ceil(H / box));
    const grid = new Float64Array(nx * ny), rmsGrid = new Float64Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const s = [];
      const x1 = Math.min(W, (i + 1) * box), y1 = Math.min(H, (j + 1) * box);
      const st = Math.max(1, Math.floor(((x1 - i * box) * (y1 - j * box)) / 1500));
      let c = 0;
      for (let y = j * box; y < y1; y++) for (let x = i * box; x < x1; x++) { if ((c++ % st) === 0) { const v = data[y * W + x]; if (Number.isFinite(v)) s.push(v); } }
      const cs = s.length > 10 ? clippedStats(s, 3) : { median: NaN, sigma: NaN };
      grid[j * nx + i] = cs.median; rmsGrid[j * nx + i] = cs.sigma;
    }
    // preenche buracos e filtra 3x3 pela mediana
    const gmed = median(Array.from(grid).filter(Number.isFinite));
    const rmed = median(Array.from(rmsGrid).filter(Number.isFinite));
    const filt = new Float64Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const v = [];
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii >= 0 && jj >= 0 && ii < nx && jj < ny && Number.isFinite(grid[jj * nx + ii])) v.push(grid[jj * nx + ii]);
      }
      filt[j * nx + i] = v.length ? median(v) : gmed;
    }
    const bg = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      let gy = (y + 0.5) / box - 0.5; gy = Math.min(ny - 1, Math.max(0, gy));
      const j0 = Math.floor(gy), j1 = Math.min(ny - 1, j0 + 1), fy = gy - j0;
      for (let x = 0; x < W; x++) {
        let gx = (x + 0.5) / box - 0.5; gx = Math.min(nx - 1, Math.max(0, gx));
        const i0 = Math.floor(gx), i1 = Math.min(nx - 1, i0 + 1), fx = gx - i0;
        bg[y * W + x] = (1 - fy) * ((1 - fx) * filt[j0 * nx + i0] + fx * filt[j0 * nx + i1]) + fy * ((1 - fx) * filt[j1 * nx + i0] + fx * filt[j1 * nx + i1]);
      }
    }
    return { bg, rms: rmed > 0 ? rmed : sampleStats(data).sigma, level: gmed };
  }

  /** Detecção: suaviza (gaussiana σ≈1), procura máximos locais acima de k·σ. */
  function detectSources(img, opts = {}) {
    const { width: W, height: H, data } = img;
    const bgm = img.bgModel || (img.bgModel = backgroundMap(img, opts.box || 64));
    const { bg, rms } = bgm;
    const k = opts.sigma ?? 4;
    const sat = opts.saturation ?? Infinity;
    const border = opts.border ?? 8;
    const kern = [0.0625, 0.125, 0.0625, 0.125, 0.25, 0.125, 0.0625, 0.125, 0.0625];
    const sm = new Float32Array(W * H);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      let s = 0, kk = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const i = (y + dy) * W + x + dx;
        const v = data[i] - bg[i];
        s += (Number.isFinite(v) ? v : 0) * kern[kk++];
      }
      sm[y * W + x] = s;
    }
    const thr = k * rms * 0.55; // ruído reduzido pela suavização
    const peaks = [];
    const r = 2;
    for (let y = border; y < H - border; y++) for (let x = border; x < W - border; x++) {
      const v = sm[y * W + x];
      if (v < thr) continue;
      let isMax = true;
      for (let dy = -r; dy <= r && isMax; dy++) for (let dx = -r; dx <= r; dx++) {
        if (!dx && !dy) continue;
        const w = sm[(y + dy) * W + x + dx];
        if (w > v || (w === v && (dy < 0 || (dy === 0 && dx < 0)))) { isMax = false; break; }
      }
      if (!isMax) continue;
      // rejeita pixel quente isolado: vizinhos precisam ter sinal
      let nb = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && data[(y + dy) * W + x + dx] - bg[(y + dy) * W + x + dx] > 1.5 * rms) nb++;
      if (nb < 3) continue;
      peaks.push({ x, y, peak: v });
    }
    peaks.sort((a, b) => b.peak - a.peak);
    const maxN = opts.maxSources ?? 1500;
    const out = [];
    for (const p of peaks) {
      if (out.length >= maxN) break;
      const fit = fitPSF(img, p.x, p.y, { fwhm: opts.fwhm || 3, radius: opts.fitRadius });
      if (!fit) continue;
      if (fit.fwhm < 0.8 || fit.fwhm > (opts.maxFwhm || 25)) continue;
      fit.saturated = data[Math.round(fit.y) * W + Math.round(fit.x)] >= sat;
      out.push(fit);
    }
    // remove duplicatas
    out.sort((a, b) => b.flux - a.flux);
    const kept = [];
    for (const s of out) if (!kept.some((t) => Math.abs(t.x - s.x) < 2 && Math.abs(t.y - s.y) < 2)) kept.push(s);
    return kept;
  }

  /**
   * Ajuste gaussiano circular 2D: I = B + A·exp(-r²/2σ²). Retorna posição subpixel,
   * FWHM, fluxo da PSF, fotometria de abertura e SNR.
   */
  function fitPSF(img, x0, y0, opts = {}) {
    const { width: W, height: H, data } = img;
    const bgm = img.bgModel || (img.bgModel = backgroundMap(img));
    const fw = opts.fwhm || 3;
    const R = Math.max(4, Math.round(opts.radius || fw * 1.8));
    // 1) recentra pelo máximo próximo (raio de busca)
    let cx = Math.round(x0), cy = Math.round(y0);
    const sr = opts.search || 0;
    if (sr) {
      let best = -Infinity;
      for (let dy = -sr; dy <= sr; dy++) for (let dx = -sr; dx <= sr; dx++) {
        const xx = Math.round(x0) + dx, yy = Math.round(y0) + dy;
        if (xx < 1 || yy < 1 || xx >= W - 1 || yy >= H - 1) continue;
        let s = 0;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) s += data[(yy + a) * W + xx + b] - bgm.bg[(yy + a) * W + xx + b];
        if (s > best) { best = s; cx = xx; cy = yy; }
      }
    }
    if (cx - R < 0 || cy - R < 0 || cx + R >= W || cy + R >= H) return null;
    const pts = [];
    for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) {
      const v = data[y * W + x];
      if (Number.isFinite(v)) pts.push([x, y, v]);
    }
    if (pts.length < 12) return null;
    const B0 = bgm.bg[cy * W + cx];
    // momento inicial
    let sw = 0, sx = 0, sy = 0;
    for (const [x, y, v] of pts) { const w = Math.max(0, v - B0); sw += w; sx += w * x; sy += w * y; }
    let p = [Math.max(1e-6, data[cy * W + cx] - B0), sw > 0 ? sx / sw : cx, sw > 0 ? sy / sw : cy, fw / 2.3548, B0];
    let lambda = 1e-3;
    const model = (q, x, y) => { const dx = x - q[1], dy = y - q[2]; return q[4] + q[0] * Math.exp(-(dx * dx + dy * dy) / (2 * q[3] * q[3])); };
    const chi = (q) => { let c = 0; for (const [x, y, v] of pts) { const d = v - model(q, x, y); c += d * d; } return c; };
    let c0 = chi(p);
    for (let it = 0; it < 40; it++) {
      const JTJ = Array.from({ length: 5 }, () => new Array(5).fill(0));
      const JTr = new Array(5).fill(0);
      for (const [x, y, v] of pts) {
        const dx = x - p[1], dy = y - p[2], s2 = p[3] * p[3];
        const e = Math.exp(-(dx * dx + dy * dy) / (2 * s2));
        const g = [e, (p[0] * e * dx) / s2, (p[0] * e * dy) / s2, (p[0] * e * (dx * dx + dy * dy)) / (s2 * p[3]), 1];
        const rr = v - (p[4] + p[0] * e);
        for (let i = 0; i < 5; i++) { JTr[i] += g[i] * rr; for (let j = 0; j < 5; j++) JTJ[i][j] += g[i] * g[j]; }
      }
      let improved = false;
      for (let tries = 0; tries < 8; tries++) {
        const A = JTJ.map((row, i) => row.map((v, j) => (i === j ? v * (1 + lambda) : v)));
        const d = ORB.Astro.solveLinear(A, JTr);
        if (!d) break;
        const q = p.map((v, i) => v + d[i]);
        q[3] = Math.abs(q[3]);
        if (q[3] < 0.3 || q[3] > R) { lambda *= 10; continue; }
        const c1 = chi(q);
        if (c1 < c0) { p = q; const rel = (c0 - c1) / c0; c0 = c1; lambda = Math.max(1e-7, lambda / 10); improved = true; if (rel < 1e-7) it = 99; break; }
        lambda *= 10;
      }
      if (!improved) break;
    }
    if (!(p[0] > 0) || Math.abs(p[1] - cx) > R || Math.abs(p[2] - cy) > R) return null;
    const fwhm = 2.3548 * p[3];
    const ph = aperture(img, p[1], p[2], opts.apRadius || Math.max(2, 1.5 * fwhm), opts.gain || 1);
    // incerteza de posição (Cramér–Rao aproximado): σ/SNR
    const snr = ph.snr;
    const posErr = snr > 0 ? p[3] / snr : NaN;
    return {
      x: p[1], y: p[2], amp: p[0], sigma: p[3], fwhm, bg: p[4],
      flux: ph.flux, fluxPSF: 2 * Math.PI * p[0] * p[3] * p[3], snr, posErr,
      peak: p[0] + p[4], rmsResid: Math.sqrt(c0 / pts.length), apRadius: ph.r,
    };
  }

  /** Fotometria de abertura com anel de céu (mediana com clipping). */
  function aperture(img, x, y, r, gain = 1) {
    const { width: W, height: H, data } = img;
    const rin = r + 3, rout = r + 9;
    const sky = [];
    let sum = 0, npix = 0;
    const x0 = Math.max(0, Math.floor(x - rout)), x1 = Math.min(W - 1, Math.ceil(x + rout));
    const y0 = Math.max(0, Math.floor(y - rout)), y1 = Math.min(H - 1, Math.ceil(y + rout));
    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
      const v = data[yy * W + xx];
      if (!Number.isFinite(v)) continue;
      const d = Math.hypot(xx - x, yy - y);
      if (d <= r) { sum += v; npix++; } else if (d >= rin && d <= rout) sky.push(v);
    }
    const st = sky.length > 8 ? clippedStats(sky, 3) : { median: 0, sigma: 1 };
    const flux = sum - npix * st.median;
    const noise = Math.sqrt(Math.max(0, flux) / gain + npix * st.sigma * st.sigma * (1 + npix / Math.max(1, sky.length)));
    return { flux, snr: noise > 0 ? flux / noise : 0, sky: st.median, skySigma: st.sigma, npix, r };
  }

  /** Perfil radial para o painel de inspeção. */
  function radialProfile(img, x, y, rmax = 12) {
    const { width: W, data } = img;
    const pts = [];
    for (let yy = Math.floor(y - rmax); yy <= Math.ceil(y + rmax); yy++) for (let xx = Math.floor(x - rmax); xx <= Math.ceil(x + rmax); xx++) {
      if (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height) continue;
      const d = Math.hypot(xx - x, yy - y);
      if (d <= rmax) pts.push([d, data[yy * W + xx]]);
    }
    return pts;
  }

  ORB.Detect = { median, sampleStats, clippedStats, percentiles, backgroundMap, detectSources, fitPSF, aperture, radialProfile };
})();
