/* ÓRBITA — catalog.js
 * Catálogos de referência online (VizieR com CORS) com correção de movimento
 * próprio para a época da imagem, cache e catálogo local (CSV).
 */
(function () {
  'use strict';
  const ORB = (window.ORB = window.ORB || {});

  const CATALOGS = {
    gaia3: { name: 'Gaia DR3', vizier: 'I/355/gaiadr3', ra: 'RA_ICRS', dec: 'DE_ICRS', mag: 'Gmag', pmra: 'pmRA', pmde: 'pmDE', epoch: 2016.0, ades: 'Gaia3', net: 'Gaia DR3' },
    gaia2: { name: 'Gaia DR2', vizier: 'I/345/gaia2', ra: 'RA_ICRS', dec: 'DE_ICRS', mag: 'Gmag', pmra: 'pmRA', pmde: 'pmDE', epoch: 2015.5, ades: 'Gaia2', net: 'Gaia DR2' },
    gaia1: { name: 'Gaia DR1', vizier: 'I/337/gaia', ra: 'RA_ICRS', dec: 'DE_ICRS', mag: '<Gmag>', epoch: 2015.0, ades: 'Gaia1', net: 'Gaia DR1' },
    ucac4: { name: 'UCAC4', vizier: 'I/322A/out', ra: 'RAJ2000', dec: 'DEJ2000', mag: 'f.mag', pmra: 'pmRA', pmde: 'pmDE', epoch: 2000.0, ades: 'UCAC4', net: 'UCAC-4' },
    ps1: { name: 'Pan-STARRS DR1', vizier: 'II/349/ps1', ra: 'RAJ2000', dec: 'DEJ2000', mag: 'rmag', epoch: 2010.0, ades: 'PS1_DR1', net: 'PS1 DR1' },
    usnob1: { name: 'USNO-B1.0', vizier: 'I/284/out', ra: 'RAJ2000', dec: 'DEJ2000', mag: 'R2mag', epoch: 2000.0, ades: 'USNOB1', net: 'USNO-B1.0' },
  };
  const MIRRORS = ['https://vizier.cfa.harvard.edu', 'https://vizier.cds.unistra.fr', 'https://vizier.iucaa.in'];
  const cache = new Map();
  let localCatalog = null;

  function yearFromJD(jd) { return 2000 + (jd - 2451545.0) / 365.25; }

  async function fetchWithTimeout(url, ms) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try { return await fetch(url, { signal: ctl.signal }); } finally { clearTimeout(t); }
  }

  /**
   * Busca estrelas num cone. raDeg, decDeg, radiusDeg; opts.magLimit, opts.max, opts.epochJD.
   * Devolve [{ra, dec, mag}] já propagadas para a época.
   */
  async function query(catKey, raDeg, decDeg, radiusDeg, opts = {}, log = () => {}) {
    if (catKey === 'local') {
      if (!localCatalog) throw new Error('Nenhum catálogo local carregado');
      return localCatalog.filter((s) => ORB.Astro.angSep(raDeg, decDeg, s.ra, s.dec) <= radiusDeg);
    }
    const cat = CATALOGS[catKey];
    if (!cat) throw new Error('Catálogo desconhecido ' + catKey);
    const magLimit = opts.magLimit ?? 20.5;
    const key = [catKey, raDeg.toFixed(4), decDeg.toFixed(4), radiusDeg.toFixed(4), magLimit].join('|');
    let rows = cache.get(key);
    if (!rows) {
      const cols = [cat.ra, cat.dec, cat.mag, cat.pmra, cat.pmde].filter(Boolean);
      const params = new URLSearchParams();
      params.set('-source', cat.vizier);
      params.set('-c', `${raDeg.toFixed(6)} ${decDeg >= 0 ? '+' : ''}${decDeg.toFixed(6)}`);
      params.set('-c.rm', (radiusDeg * 60).toFixed(3));
      params.set('-out', cols.join(','));
      params.set('-out.max', String(opts.max || 20000));
      params.set('-sort', cat.mag);
      params.set(cat.mag, `<${magLimit}`);
      let text = null, lastErr = null;
      for (const m of MIRRORS) {
        const url = `${m}/viz-bin/asu-tsv?${params.toString()}`;
        try {
          log(ORB.I18N.t('log.catalog', { cat: cat.name, host: new URL(m).host }));
          const r = await fetchWithTimeout(url, 45000);
          if (!r.ok) throw new Error('HTTP ' + r.status);
          text = await r.text();
          if (!/RA|DE/.test(text)) throw new Error('resposta inesperada');
          break;
        } catch (e) { lastErr = e; log('  ' + ORB.I18N.t('log.catalogFail', { err: e.message || e }), 'warn'); }
      }
      if (text === null) throw new Error('Catálogo indisponível: ' + (lastErr && lastErr.message));
      rows = parseTSV(text, cols);
      cache.set(key, rows);
    }
    const ep = opts.epochJD ? yearFromJD(opts.epochJD) : cat.epoch;
    const dt = ep - cat.epoch;
    return rows.map((r) => {
      let ra = r[cat.ra], dec = r[cat.dec];
      if (cat.pmra && Number.isFinite(r[cat.pmra]) && Number.isFinite(r[cat.pmde])) {
        dec += (r[cat.pmde] * dt) / 3.6e6;
        ra += (r[cat.pmra] * dt) / 3.6e6 / Math.cos((dec * Math.PI) / 180);
      }
      return { ra, dec, mag: r[cat.mag] };
    }).filter((s) => Number.isFinite(s.ra) && Number.isFinite(s.dec));
  }

  function parseTSV(text, cols) {
    const lines = text.split('\n');
    const out = [];
    let header = null, skip = 0;
    for (const ln of lines) {
      if (!ln.trim() || ln.startsWith('#')) continue;
      if (!header) { header = ln.split('\t').map((s) => s.trim()); skip = 2; continue; }
      if (skip > 0) { skip--; continue; } // unidades e traços
      const p = ln.split('\t');
      const o = {};
      header.forEach((h, i) => { o[h] = parseFloat(p[i]); });
      out.push(o);
    }
    // VizieR às vezes remove <> do nome (ex.: <Gmag> -> Gmag)
    cols.forEach((c) => { const plain = c.replace(/[<>]/g, ''); if (plain !== c) out.forEach((o) => { if (o[c] === undefined) o[c] = o[plain]; }); });
    return out;
  }

  /** Catálogo local: CSV/TSV com colunas ra, dec, mag (graus ou sexagesimal). */
  function loadLocal(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
    const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
    const head = lines[0].toLowerCase().split(sep).map((s) => s.trim());
    const iRa = head.findIndex((h) => /^ra/.test(h)), iDe = head.findIndex((h) => /^de/.test(h)), iM = head.findIndex((h) => /mag/.test(h));
    const start = iRa >= 0 ? 1 : 0;
    const ir = iRa >= 0 ? iRa : 0, id = iDe >= 0 ? iDe : 1, im = iM >= 0 ? iM : 2;
    localCatalog = lines.slice(start).map((l) => {
      const p = l.split(sep);
      return { ra: ORB.Astro.parseRA(p[ir]), dec: ORB.Astro.parseDec(p[id]), mag: parseFloat(p[im]) };
    }).filter((s) => Number.isFinite(s.ra) && Number.isFinite(s.dec));
    return localCatalog.length;
  }
  function setLocal(stars) { localCatalog = stars; }

  ORB.Catalog = { CATALOGS, query, loadLocal, setLocal, yearFromJD };
})();
