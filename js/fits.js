/* ÓRBITA — LIASTRA Astrometry Suite
 * fits.js — leitor/gravador FITS completo (imagem primária, extensões IMAGE,
 * imagens comprimidas em tile RICE_1 (fpack .fz), .fits.gz, BSCALE/BZERO,
 * BLANK, escala asinh do Pan-STARRS (BSOFTEN/BOFFSET)).
 */
(function () {
  'use strict';
  const ORB = (window.ORB = window.ORB || {});

  const BLOCK = 2880;

  function readCardValue(raw) {
    let s = raw;
    if (s.trimStart().startsWith("'")) {
      // string com aspas, '' = aspas literal
      const start = s.indexOf("'");
      let out = '';
      let i = start + 1;
      while (i < s.length) {
        if (s[i] === "'") {
          if (s[i + 1] === "'") { out += "'"; i += 2; continue; }
          break;
        }
        out += s[i++];
      }
      return { value: out.replace(/\s+$/, ''), comment: s.slice(i + 1).replace(/^\s*\/\s?/, '').trim() };
    }
    const slash = s.indexOf('/');
    const v = (slash >= 0 ? s.slice(0, slash) : s).trim();
    const comment = slash >= 0 ? s.slice(slash + 1).trim() : '';
    if (v === 'T') return { value: true, comment };
    if (v === 'F') return { value: false, comment };
    if (v === '') return { value: null, comment };
    const n = Number(v.replace(/D/g, 'E'));
    if (!Number.isNaN(n)) return { value: n, comment };
    return { value: v, comment };
  }

  function parseHeader(u8, offset) {
    const cards = [];
    const map = Object.create(null);
    let pos = offset;
    let ended = false;
    while (!ended) {
      if (pos + BLOCK > u8.length) throw new Error('Cabeçalho FITS truncado');
      for (let c = 0; c < 36; c++) {
        let card = '';
        for (let k = 0; k < 80; k++) card += String.fromCharCode(u8[pos + c * 80 + k]);
        const key = card.slice(0, 8).trim();
        if (key === 'END') { ended = true; break; }
        if (card.slice(8, 10) === '= ') {
          const { value, comment } = readCardValue(card.slice(10));
          cards.push({ key, value, comment, card });
          if (!(key in map)) map[key] = value;
        } else if (key.startsWith('HIERARCH')) {
          const eq = card.indexOf('=');
          if (eq > 0) {
            const k2 = card.slice(9, eq).trim();
            const { value, comment } = readCardValue(card.slice(eq + 1));
            cards.push({ key: k2, value, comment, card });
            if (!(k2 in map)) map[k2] = value;
          }
        } else {
          cards.push({ key, value: null, comment: card.slice(8).trim(), card });
        }
      }
      pos += BLOCK;
    }
    return { cards, map, dataStart: pos };
  }

  function bytesPerPixel(bitpix) { return Math.abs(bitpix) / 8; }

  function readImageData(u8, start, bitpix, n, bscale, bzero, blank) {
    const dv = new DataView(u8.buffer, u8.byteOffset + start, n * bytesPerPixel(bitpix));
    const out = new Float32Array(n);
    const hasBlank = blank !== undefined && blank !== null;
    switch (bitpix) {
      case 8: for (let i = 0; i < n; i++) { const v = dv.getUint8(i); out[i] = hasBlank && v === blank ? NaN : v * bscale + bzero; } break;
      case 16: for (let i = 0; i < n; i++) { const v = dv.getInt16(i * 2); out[i] = hasBlank && v === blank ? NaN : v * bscale + bzero; } break;
      case 32: for (let i = 0; i < n; i++) { const v = dv.getInt32(i * 4); out[i] = hasBlank && v === blank ? NaN : v * bscale + bzero; } break;
      case 64: for (let i = 0; i < n; i++) { const v = Number(dv.getBigInt64(i * 8)); out[i] = v * bscale + bzero; } break;
      case -32: for (let i = 0; i < n; i++) out[i] = dv.getFloat32(i * 4) * bscale + bzero; break;
      case -64: for (let i = 0; i < n; i++) out[i] = dv.getFloat64(i * 8) * bscale + bzero; break;
      default: throw new Error('BITPIX não suportado: ' + bitpix);
    }
    return out;
  }

  // ---------- Descompressão RICE_1 (algoritmo do cfitsio, fits_rdecomp) ----------
  const NONZERO = new Uint8Array(256);
  for (let i = 1; i < 256; i++) NONZERO[i] = 32 - Math.clz32(i);

  function riceDecompress(c, nx, nblock, bytepix, out) {
    const fsbits = bytepix === 1 ? 3 : bytepix === 2 ? 4 : 5;
    const fsmax = bytepix === 1 ? 6 : bytepix === 2 ? 14 : 25;
    const bbits = 1 << fsbits;
    let p = 0;
    let lastpix = 0;
    if (bytepix === 1) lastpix = c[p++];
    else if (bytepix === 2) { lastpix = (c[p] << 8) | c[p + 1]; p += 2; }
    else { lastpix = ((c[p] << 24) | (c[p + 1] << 16) | (c[p + 2] << 8) | c[p + 3]) >>> 0; p += 4; }
    let b = c[p++];
    let nbits = 8;
    const wrap = bytepix === 4 ? (v) => v | 0 : bytepix === 2 ? (v) => (v << 16) >> 16 : (v) => v & 0xff;
    lastpix = wrap(lastpix);
    for (let i = 0; i < nx;) {
      nbits -= fsbits;
      while (nbits < 0) { b = (b << 8) | c[p++]; nbits += 8; }
      const fs = (b >>> nbits) - 1;
      b &= (1 << nbits) - 1;
      let imax = i + nblock;
      if (imax > nx) imax = nx;
      if (fs < 0) {
        for (; i < imax; i++) out[i] = lastpix;
      } else if (fs === fsmax) {
        for (; i < imax; i++) {
          let k = bbits - nbits;
          let diff = k >= 32 ? 0 : (b * Math.pow(2, k)) >>> 0;
          for (k -= 8; k >= 0; k -= 8) { b = c[p++]; diff = (diff + b * Math.pow(2, k)) >>> 0; }
          if (nbits > 0) { b = c[p++]; diff = (diff | (b >>> -k)) >>> 0; b &= (1 << nbits) - 1; } else b = 0;
          const d = (diff & 1) === 0 ? diff >>> 1 : ~(diff >>> 1);
          lastpix = wrap(d + lastpix);
          out[i] = lastpix;
        }
      } else {
        for (; i < imax; i++) {
          while (b === 0) { nbits += 8; b = c[p++]; }
          const nzero = nbits - NONZERO[b];
          nbits -= nzero + 1;
          b ^= 1 << nbits;
          nbits -= fs;
          while (nbits < 0) { b = (b << 8) | c[p++]; nbits += 8; }
          const diff = nzero * Math.pow(2, fs) + (b >>> nbits);
          b &= (1 << nbits) - 1;
          const d = diff % 2 === 0 ? Math.floor(diff / 2) : -Math.floor(diff / 2) - 1;
          lastpix = wrap(d + lastpix);
          out[i] = lastpix;
        }
      }
    }
  }

  // sequência pseudoaleatória do dithering (cfitsio, fits_init_randoms)
  let RANDS = null;
  function randoms() {
    if (RANDS) return RANDS;
    RANDS = new Float64Array(10000);
    const a = 16807, m = 2147483647;
    let seed = 1;
    for (let i = 0; i < 10000; i++) {
      const temp = a * seed;
      seed = temp - m * Math.floor(temp / m);
      RANDS[i] = seed / m;
    }
    return RANDS;
  }

  function parseBinTableColumns(h) {
    const ncol = h.TFIELDS || 0;
    const cols = [];
    let off = 0;
    for (let i = 1; i <= ncol; i++) {
      const tform = String(h['TFORM' + i] || '').trim();
      const name = String(h['TTYPE' + i] || '').trim().toUpperCase();
      const m = tform.match(/^(\d*)([LXBIJKAEDCMPQ])(.*)$/);
      if (!m) throw new Error('TFORM inválido ' + tform);
      const rep = m[1] === '' ? 1 : parseInt(m[1], 10);
      const t = m[2];
      const size = { L: 1, X: 1, B: 1, I: 2, J: 4, K: 8, A: 1, E: 4, D: 8, C: 8, M: 16, P: 8, Q: 16 }[t];
      const inner = (m[3] || '').match(/^([BIJKED])/);
      cols.push({ name, type: t, rep, offset: off, inner: inner ? inner[1] : null });
      off += t === 'X' ? Math.ceil(rep / 8) : size * rep;
    }
    return cols;
  }

  function decompressTileImage(u8, hdr) {
    const h = hdr.map;
    const cmp = String(h.ZCMPTYPE || '').trim();
    const nx = h.ZNAXIS1, ny = h.ZNAXIS2 || 1;
    const tx = h.ZTILE1 || nx, ty = h.ZTILE2 || 1;
    const zbitpix = h.ZBITPIX;
    const rowLen = h.NAXIS1, nrows = h.NAXIS2;
    const cols = parseBinTableColumns(h);
    const heapStart = hdr.dataStart + (h.THEAP || rowLen * nrows);
    const col = (n) => cols.find((c) => c.name === n);
    const cData = col('COMPRESSED_DATA');
    const cScale = col('ZSCALE'), cZero = col('ZZERO'), cBlank = col('ZBLANK');
    const cUnc = col('UNCOMPRESSED_DATA') || col('GZIP_COMPRESSED_DATA');
    if (!cData) throw new Error('Coluna COMPRESSED_DATA ausente');
    if (cmp !== 'RICE_1' && cmp !== 'RICE_ONE') throw new Error('Compressão ' + cmp + ' ainda não suportada (use RICE_1 ou descompacte com funpack)');
    let nblock = 32, bytepix = 4;
    for (let i = 1; i <= 4; i++) {
      const nm = String(h['ZNAME' + i] || '').trim().toUpperCase();
      if (nm === 'BLOCKSIZE') nblock = h['ZVAL' + i];
      if (nm === 'BYTEPIX') bytepix = h['ZVAL' + i];
    }
    if (zbitpix === 16 && !h.ZVAL2) bytepix = 2;
    if (zbitpix === 8) bytepix = 1;
    const quant = String(h.ZQUANTIZ || 'NO_DITHER').trim();
    const dither0 = h.ZDITHER0 || 1;
    const R = quant.startsWith('SUBTRACTIVE') ? randoms() : null;
    const out = new Float32Array(nx * ny);
    const dv = new DataView(u8.buffer, u8.byteOffset);
    const ntx = Math.ceil(nx / tx);
    const tileBuf = new Int32Array(tx * ty);
    const readNum = (c, rowOff) => {
      const o = rowOff + c.offset;
      switch (c.type) {
        case 'D': return dv.getFloat64(o);
        case 'E': return dv.getFloat32(o);
        case 'J': return dv.getInt32(o);
        case 'K': return Number(dv.getBigInt64(o));
        case 'I': return dv.getInt16(o);
        default: return 0;
      }
    };
    const scaleKey = h.ZSCALE, zeroKey = h.ZZERO, blankKey = h.ZBLANK;
    for (let r = 0; r < nrows; r++) {
      const rowOff = hdr.dataStart + r * rowLen;
      const desc = rowOff + cData.offset;
      let cnt, off;
      if (cData.type === 'Q') { cnt = Number(dv.getBigInt64(desc)); off = Number(dv.getBigInt64(desc + 8)); }
      else { cnt = dv.getInt32(desc); off = dv.getInt32(desc + 4); }
      const tileX = r % ntx, tileY = Math.floor(r / ntx);
      const x0 = tileX * tx, y0 = tileY * ty;
      const w = Math.min(tx, nx - x0), hh = Math.min(ty, ny - y0);
      const npix = w * hh;
      if (cnt === 0) {
        if (cUnc) throw new Error('Tile sem compressão RICE (UNCOMPRESSED/GZIP) não suportado');
        continue;
      }
      const comp = u8.subarray(heapStart + off, heapStart + off + cnt);
      riceDecompress(comp, npix, nblock, bytepix, tileBuf);
      const scale = cScale ? readNum(cScale, rowOff) : scaleKey !== undefined ? scaleKey : 1;
      const zero = cZero ? readNum(cZero, rowOff) : zeroKey !== undefined ? zeroKey : 0;
      const blank = cBlank ? readNum(cBlank, rowOff) : blankKey;
      let iseed = 0, nextrand = 0;
      if (R) { iseed = (r + dither0 - 1) % 10000; nextrand = Math.floor(R[iseed] * 500); }
      for (let j = 0; j < hh; j++) {
        for (let i = 0; i < w; i++) {
          const k = j * w + i;
          const iv = tileBuf[k];
          let v;
          if (blank !== undefined && iv === blank) v = NaN;
          else if (R) {
            if (iv === -2147483646 && quant === 'SUBTRACTIVE_DITHER_2') v = 0;
            else v = (iv - R[nextrand] + 0.5) * scale + zero;
            nextrand++;
            if (nextrand === 10000) { iseed++; if (iseed === 10000) iseed = 0; nextrand = Math.floor(R[iseed] * 500); }
          } else v = iv * scale + zero;
          out[(y0 + j) * nx + x0 + i] = v;
        }
      }
    }
    return { data: out, width: nx, height: ny };
  }

  // Pan-STARRS guarda alguns produtos em escala asinh (BSOFTEN/BOFFSET)
  function applyPS1Asinh(data, h) {
    if (h.BSOFTEN === undefined || h.BOFFSET === undefined) return false;
    const a = 2.5 / Math.LN10;
    const bs = h.BSOFTEN, bo = h.BOFFSET;
    for (let i = 0; i < data.length; i++) {
      const x = data[i];
      if (Number.isFinite(x)) data[i] = bo + bs * 2 * Math.sinh(x / a);
    }
    return true;
  }

  async function maybeGunzip(buf) {
    const u8 = new Uint8Array(buf);
    if (u8[0] === 0x1f && u8[1] === 0x8b) {
      if (typeof DecompressionStream === 'undefined') throw new Error('Este navegador não descompacta .gz');
      const ds = new DecompressionStream('gzip');
      const stream = new Blob([u8]).stream().pipeThrough(ds);
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    return u8;
  }

  /** Lê um FITS e devolve a primeira imagem 2D encontrada. */
  async function readFITS(buffer, name) {
    const u8 = await maybeGunzip(buffer);
    let offset = 0;
    let primaryCards = null;
    let hduIndex = 0;
    while (offset < u8.length) {
      const hdr = parseHeader(u8, offset);
      const h = hdr.map;
      if (hduIndex === 0) primaryCards = hdr;
      const bitpix = h.BITPIX;
      const naxis = h.NAXIS || 0;
      let n = 1;
      for (let i = 1; i <= naxis; i++) n *= h['NAXIS' + i];
      if (naxis === 0) n = 0;
      const pcount = h.PCOUNT || 0, gcount = h.GCOUNT || 1;
      const dataBytes = naxis === 0 ? 0 : bytesPerPixel(bitpix) * gcount * (pcount + n);
      const xt = String(h.XTENSION || '').trim();
      // imagem comprimida
      if (xt === 'BINTABLE' && h.ZIMAGE === true) {
        const img = decompressTileImage(u8, hdr);
        const merged = mergeHeaders(primaryCards, hdr, true);
        applyPS1Asinh(img.data, merged.map);
        return finalize(img.data, img.width, img.height, merged, name);
      }
      if ((hduIndex === 0 || xt === 'IMAGE') && naxis >= 2 && h.NAXIS1 > 1 && h.NAXIS2 > 1) {
        const w = h.NAXIS1, hh = h.NAXIS2;
        const data = readImageData(u8, hdr.dataStart, bitpix, w * hh, h.BSCALE ?? 1, h.BZERO ?? 0, h.BLANK);
        const merged = hduIndex === 0 ? hdr : mergeHeaders(primaryCards, hdr, false);
        applyPS1Asinh(data, merged.map);
        return finalize(data, w, hh, merged, name);
      }
      offset = hdr.dataStart + Math.ceil(dataBytes / BLOCK) * BLOCK;
      hduIndex++;
    }
    throw new Error('Nenhuma imagem 2D encontrada em ' + name);
  }

  function mergeHeaders(primary, ext, compressed) {
    const map = Object.create(null);
    const cards = [];
    const skip = new Set(['XTENSION', 'TFIELDS', 'PCOUNT', 'GCOUNT', 'THEAP']);
    const add = (c) => {
      let key = c.key;
      if (compressed) {
        if (/^(TTYPE|TFORM|TUNIT|ZNAME|ZVAL)\d+$/.test(key) || ['ZIMAGE', 'ZCMPTYPE', 'ZQUANTIZ', 'ZDITHER0', 'ZTENSION', 'ZPCOUNT', 'ZGCOUNT', 'ZSIMPLE', 'ZEXTEND', 'ZBLOCKED', 'ZHECKSUM', 'ZDATASUM'].includes(key)) return;
        if (/^ZTILE\d$/.test(key)) return;
        if (key === 'ZBITPIX') key = 'BITPIX';
        else if (/^ZNAXIS\d?$/.test(key)) key = key.slice(1);
        else if (['NAXIS', 'NAXIS1', 'NAXIS2', 'BITPIX'].includes(key)) return;
      }
      if (skip.has(key)) return;
      cards.push({ ...c, key });
      map[key] = c.value;
    };
    if (primary) primary.cards.forEach((c) => { if (!['SIMPLE', 'EXTEND', 'NAXIS', 'BITPIX'].includes(c.key)) add(c); });
    ext.cards.forEach(add);
    return { cards, map };
  }

  function finalize(data, width, height, hdr, name) {
    return { name, width, height, data, header: hdr.map, cards: hdr.cards };
  }

  /** Grava um FITS float32 simples (BITPIX -32). */
  function writeFITS(img, extraCards) {
    const cards = [
      ['SIMPLE', true, 'conforme o padrão FITS'],
      ['BITPIX', -32, ''],
      ['NAXIS', 2, ''],
      ['NAXIS1', img.width, ''],
      ['NAXIS2', img.height, ''],
    ];
    const reserved = new Set(['SIMPLE', 'BITPIX', 'NAXIS', 'NAXIS1', 'NAXIS2', 'END', 'BSCALE', 'BZERO', 'BLANK', 'EXTEND']);
    const src = extraCards || [];
    src.forEach((c) => { if (!reserved.has(c[0])) cards.push(c); });
    const fmt = (k, v, cm) => {
      if (k === 'COMMENT' || k === 'HISTORY') return (k.padEnd(8) + String(cm || v || '')).slice(0, 80).padEnd(80);
      let vs;
      if (typeof v === 'boolean') vs = (v ? 'T' : 'F').padStart(20);
      else if (typeof v === 'number') vs = (Number.isInteger(v) ? String(v) : v.toPrecision(15).replace(/0+$/, '').replace(/\.$/, '.0')).padStart(20);
      else vs = ("'" + String(v).replace(/'/g, "''").padEnd(8) + "'").padEnd(20);
      return (k.padEnd(8) + '= ' + vs + (cm ? ' / ' + cm : '')).slice(0, 80).padEnd(80);
    };
    let head = cards.map((c) => fmt(c[0], c[1], c[2])).join('') + 'END'.padEnd(80);
    while (head.length % BLOCK) head += ' ';
    const n = img.width * img.height;
    const dataLen = Math.ceil((n * 4) / BLOCK) * BLOCK;
    const out = new Uint8Array(head.length + dataLen);
    for (let i = 0; i < head.length; i++) out[i] = head.charCodeAt(i);
    const dv = new DataView(out.buffer, head.length);
    for (let i = 0; i < n; i++) dv.setFloat32(i * 4, img.data[i]);
    return out;
  }

  ORB.FITS = { readFITS, writeFITS, parseHeader, riceDecompress };
})();
