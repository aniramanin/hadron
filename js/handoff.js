/* LIASTRA — handoff.js
 * Passa pacotes de imagens do Hadron (observatório) para o Astrometry (medição).
 * Os dois sites ficam no mesmo domínio, então compartilham o IndexedDB do navegador.
 */
(function () {
  'use strict';
  const ORB = (window.ORB = window.ORB || {});
  const DB = 'liastra-handoff', STORE = 'items', MAX_AGE = 2 * 86400000;
  function db() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(STORE, mode), s = t.objectStore(STORE);
      let out;
      Promise.resolve(fn(s)).then((v) => { out = v; });
      t.oncomplete = () => { d.close(); res(out); };
      t.onerror = () => { d.close(); rej(t.error); };
    });
  }
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  /** Guarda um item ({kind:'pack', pack} ou {kind:'files', files:[File]}) e devolve o id. */
  async function put(item) {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    await tx('readwrite', async (s) => {
      // limpa envios antigos
      const keys = await req(s.getAllKeys());
      for (const k of keys) { const t = parseInt(String(k).slice(0, -6), 36); if (!(Date.now() - t < MAX_AGE)) s.delete(k); }
      s.put({ ...item, t: Date.now() }, id);
    });
    return id;
  }
  /** Lê e apaga o item. */
  async function take(id) {
    let item = null;
    await tx('readwrite', async (s) => { item = (await req(s.get(id))) || null; s.delete(id); });
    return item;
  }
  ORB.Handoff = { put, take, ASTROMETRY_URL: '../astrometry/', HADRON_URL: '../hadron/' };
})();
