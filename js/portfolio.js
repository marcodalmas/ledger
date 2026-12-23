// portfolio.js — Lettura dei dati pubblicati da The Portfolio (solo lettura: qui non si scrive mai nulla di suo).
// The Portfolio usa lo stesso archivio cifrato (stessa password e stessi parametri della chiave) e pubblica:
// - «feed:ledger»: dividendi, ritenute, vendite con plus/minusvalenza, costi del broker, interessi, versamenti;
// - «val:AAAA-MM-GG»: valore di mercato dei titoli, costo e liquidità sul conto del broker.
// Fonti, unite tenendo per ogni record la versione più recente:
// 1) l'archivio locale di The Portfolio, se è installato su questo dispositivo (stesso indirizzo web);
// 2) la tabella «portfolio_records» del database Supabase, se la sincronizzazione è attiva.
// L'ultima copia letta resta salvata (cifrata) in questo archivio: senza rete il bilancio usa quella.

import { decryptJSON } from './store.js';

const PF_DB = 'the-portfolio';
const CACHE_KEY = 'pf.cache';
const wanted = (id) => id === 'feed:ledger' || id.startsWith('val:');

function readLocalPortfolio() {
  return new Promise((res) => {
    let r;
    try { r = indexedDB.open(PF_DB); } catch { return res(null); }
    r.onupgradeneeded = () => { try { r.transaction.abort(); } catch {} res(null); };
    r.onerror = () => res(null);
    r.onblocked = () => res(null);
    r.onsuccess = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('records') || !db.objectStoreNames.contains('kv')) { db.close(); return res(null); }
      const t = db.transaction(['records', 'kv'], 'readonly');
      let recs = null, meta = null;
      t.objectStore('records').getAll().onsuccess = (e) => { recs = e.target.result || []; };
      t.objectStore('kv').get('meta').onsuccess = (e) => { meta = e.target.result || null; };
      t.oncomplete = () => { db.close(); res({ meta, records: (recs || []).filter((x) => wanted(x.id)) }); };
      t.onerror = () => { db.close(); res(null); };
    };
  });
}

async function readRemote(sync, since) {
  const out = [];
  let last = since || '1970-01-01T00:00:00Z';
  for (const filter of ['id=eq.feed%3Aledger', 'id=like.val%3A*']) {
    let ts = since || '1970-01-01T00:00:00Z';
    for (let page = 0; page < 20; page++) {
      const rows = await sync._rest(`portfolio_records?select=id,updated,deleted,iv,ct,server_ts&${filter}&server_ts=gt.${encodeURIComponent(ts)}&order=server_ts.asc&limit=1000`);
      if (!rows || !rows.length) break;
      for (const r of rows) { out.push({ id: r.id, updated: Number(r.updated), deleted: r.deleted, iv: r.iv, ct: r.ct }); ts = r.server_ts; }
      if (rows.length < 1000) break;
    }
    if (ts > last) last = ts;
  }
  return { records: out, lastTs: last };
}

// Restituisce { events, vals, at, sources, error } oppure null se The Portfolio non ha mai pubblicato nulla.
export async function loadPortfolioFeed(store, sync, { remote = true } = {}) {
  const cache = (await store.getKV(CACHE_KEY)) || { recs: {}, lastTs: null };
  const recs = cache.recs || {};
  const sources = [];
  let error = null;
  const merge = (list) => { for (const r of list) { const cur = recs[r.id]; if (!cur || r.updated > cur.updated) recs[r.id] = r; } };

  const local = await readLocalPortfolio();
  const myMeta = await store.getMeta();
  if (local && local.records.length) {
    if (!local.meta || !myMeta || local.meta.salt === myMeta.salt) { merge(local.records); sources.push('locale'); }
    else error = 'The Portfolio su questo dispositivo usa una password diversa: aprilo per allinearla a quella di The Ledger.';
  }
  if (remote && sync.configured && sync.loggedIn) {
    try {
      const r = await readRemote(sync, cache.lastTs);
      merge(r.records);
      cache.lastTs = r.lastTs;
      sources.push('database');
    } catch (e) {
      if (!/portfolio_records|does not exist|Could not find|non trovata/i.test(e.message)) error = error || 'Database non raggiungibile: uso gli ultimi dati letti.';
    }
  }
  cache.recs = recs;
  await store.setKV(CACHE_KEY, cache);

  let feed = null;
  const vals = [];
  let bad = 0;
  for (const r of Object.values(recs)) {
    if (r.deleted) continue;
    let obj;
    try { obj = await decryptJSON(store.key, r.iv, r.ct); } catch { bad++; continue; }
    if (r.id === 'feed:ledger') feed = obj;
    else if (obj && obj.d) vals.push({ d: obj.d, sec: Number(obj.sec) || 0, cost: Number(obj.cost) || 0, cash: Number(obj.cash) || 0, lat: obj.lat != null ? Number(obj.lat) || 0 : null });
  }
  if (bad && !feed && !vals.length) error = error || 'I dati di The Portfolio sono cifrati con un\'altra password: aprilo per allinearla.';
  if (!feed && !vals.length) return error ? { events: [], vals: [], at: 0, sources, error } : null;
  vals.sort((a, b) => a.d.localeCompare(b.d));
  return { events: (feed && feed.events) || [], vals, at: (feed && feed.at) || 0, sources, error };
}

export async function clearPortfolioCache(store) { await store.setKV(CACHE_KEY, { recs: {}, lastTs: null }); }
