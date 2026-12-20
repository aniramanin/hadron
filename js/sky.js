/* ÓRBITA — sky.js
 * Céu para o planejamento: Sol e Lua (baixa precisão, ~1′), tempo sideral, altura/azimute,
 * conversões eclíptica/galáctica, noite astronômica e magnitude limite de um telescópio.
 */
(function () {
  'use strict';
  const ORB = (window.ORB = window.ORB || {});
  const D = Math.PI / 180;
  const n360 = (a) => ((a % 360) + 360) % 360;
  const EPS = 23.4393 * D;

  function ecl2eq(lam, bet) { // graus → [ra, dec]
    const l = lam * D, b = bet * D;
    const ra = Math.atan2(Math.sin(l) * Math.cos(EPS) - Math.tan(b) * Math.sin(EPS), Math.cos(l));
    const dec = Math.asin(Math.sin(b) * Math.cos(EPS) + Math.cos(b) * Math.sin(EPS) * Math.sin(l));
    return [n360(ra / D), dec / D];
  }
  function eq2ecl(ra, dec) {
    const a = ra * D, d = dec * D;
    const lam = Math.atan2(Math.sin(a) * Math.cos(EPS) + Math.tan(d) * Math.sin(EPS), Math.cos(a));
    const bet = Math.asin(Math.sin(d) * Math.cos(EPS) - Math.cos(d) * Math.sin(EPS) * Math.sin(a));
    return [n360(lam / D), bet / D];
  }
  // pólo galáctico J2000
  const GP = [192.85948 * D, 27.12825 * D], GL0 = 122.93192 * D;
  function eq2gal(ra, dec) {
    const a = ra * D, d = dec * D;
    const sb = Math.sin(d) * Math.sin(GP[1]) + Math.cos(d) * Math.cos(GP[1]) * Math.cos(a - GP[0]);
    const y = Math.cos(d) * Math.sin(a - GP[0]);
    const x = Math.sin(d) * Math.cos(GP[1]) - Math.cos(d) * Math.sin(GP[1]) * Math.cos(a - GP[0]);
    return [n360((GL0 - Math.atan2(y, x)) / D), Math.asin(sb) / D];
  }
  function gal2eq(l, b) {
    const L = l * D, B = b * D;
    const sd = Math.sin(B) * Math.sin(GP[1]) + Math.cos(B) * Math.cos(GP[1]) * Math.cos(GL0 - L);
    const y = Math.cos(B) * Math.sin(GL0 - L);
    const x = Math.sin(B) * Math.cos(GP[1]) - Math.cos(B) * Math.sin(GP[1]) * Math.cos(GL0 - L);
    return [n360((Math.atan2(y, x) + GP[0]) / D), Math.asin(sd) / D];
  }

  function sun(jd) {
    const n = jd - 2451545.0;
    const L = n360(280.46 + 0.9856474 * n), g = n360(357.528 + 0.9856003 * n) * D;
    const lam = L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g);
    const [ra, dec] = ecl2eq(lam, 0);
    return { ra, dec, lam };
  }
  function moon(jd) {
    const T = (jd - 2451545.0) / 36525;
    const Lp = n360(218.3164477 + 481267.88123421 * T), Dm = n360(297.8501921 + 445267.1114034 * T) * D;
    const M = n360(357.5291092 + 35999.0502909 * T) * D, Mp = n360(134.9633964 + 477198.8675055 * T) * D, F = n360(93.272095 + 483202.0175233 * T) * D;
    const lam = Lp + 6.289 * Math.sin(Mp) + 1.274 * Math.sin(2 * Dm - Mp) + 0.658 * Math.sin(2 * Dm) + 0.214 * Math.sin(2 * Mp) - 0.186 * Math.sin(M) - 0.114 * Math.sin(2 * F);
    const bet = 5.128 * Math.sin(F) + 0.281 * Math.sin(Mp + F) + 0.278 * Math.sin(Mp - F) + 0.173 * Math.sin(2 * Dm - F);
    const [ra, dec] = ecl2eq(lam, bet);
    const s = sun(jd);
    const elong = Math.acos(Math.cos(bet * D) * Math.cos((lam - s.lam) * D)) / D;
    return { ra, dec, illum: (1 - Math.cos(elong * D)) / 2, elong };
  }
  function lst(jd, lonEast) { // graus
    const T = (jd - 2451545.0) / 36525;
    return n360(280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * T * T + lonEast);
  }
  function altaz(ra, dec, jd, lat, lonEast) {
    const H = (lst(jd, lonEast) - ra) * D, d = dec * D, p = lat * D;
    const alt = Math.asin(Math.sin(p) * Math.sin(d) + Math.cos(p) * Math.cos(d) * Math.cos(H));
    const az = Math.atan2(-Math.cos(d) * Math.sin(H), Math.sin(d) * Math.cos(p) - Math.cos(d) * Math.sin(p) * Math.cos(H));
    return { alt: alt / D, az: n360(az / D), ha: ((H / D + 540) % 360) - 180 };
  }
  const airmass = (alt) => (alt <= 0 ? Infinity : 1 / (Math.sin(alt * D) + 0.50572 * Math.pow(alt + 6.07995, -1.6364)));
  const sep = (ra1, de1, ra2, de2) => ORB.Astro.angSep(ra1, de1, ra2, de2);

  /** Noite astronômica (Sol < −18°) em torno de jd; devolve {start, end} em JD ou null. */
  function night(jd, lat, lonEast) {
    const step = 5 / 1440;
    const isDark = (t) => { const s = sun(t); return altaz(s.ra, s.dec, t, lat, lonEast).alt < -18; };
    // meia-noite local aproximada mais próxima
    const mid = Math.round(jd - 0.5 + lonEast / 360) + 0.5 - lonEast / 360;
    let a = null, b = null;
    for (let t = mid - 0.5; t <= mid + 0.5; t += step) {
      const dk = isDark(t);
      if (dk && a === null) a = t;
      if (dk) b = t;
    }
    return a === null ? null : { start: a, end: b, mid };
  }

  /**
   * Magnitude limite (SNR=snr) de um telescópio. tel: {aperture m, obstruction 0..1, focal mm,
   * pixel µm, qe, readNoise e-, seeing ″, skyMag mag/″², exp s}. Devolve também a escala e o fluxo.
   */
  function telescope(tel) {
    const scale = (206.265 * tel.pixel) / tel.focal; // ″/px
    const area = Math.PI * (tel.aperture / 2) ** 2 * (1 - (tel.obstruction || 0) ** 2);
    const F0 = 1.0e10 * (tel.qe ?? 0.6) * 0.8; // fótons/s/m² para mag 0 (banda larga), já com transmissão
    const zp = 2.5 * Math.log10(F0 * area); // magnitude com 1 e-/s
    const fwhmPx = Math.max(1.2, Math.hypot(tel.seeing, 1.0 * scale) / scale);
    const npix = Math.PI * (0.8 * fwhmPx) ** 2; // abertura ≈ 1,6 FWHM de diâmetro, ~80 % do fluxo
    const skyRate = Math.pow(10, -0.4 * (tel.skyMag - zp)) * scale * scale; // e-/s/px
    const sky = skyRate * tel.exp;
    const noisePix = sky + (tel.readNoise ?? 8) ** 2 + (tel.dark ?? 0) * tel.exp;
    const snrAt = (mag) => { const S = 0.8 * Math.pow(10, -0.4 * (mag - zp)) * tel.exp; return S / Math.sqrt(S + npix * noisePix); };
    const snr = tel.snr || 5;
    let lo = 5, hi = 30;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (snrAt(m) > snr) lo = m; else hi = m; }
    return { scale, zp, sky, fwhmPx, npix, limit: lo, snrAt };
  }

  ORB.Sky = { sun, moon, lst, altaz, airmass, night, ecl2eq, eq2ecl, eq2gal, gal2eq, sep, telescope };
})();
