// store.js — Archivio locale cifrato (IndexedDB + AES-GCM 256, chiave derivata dalla password).
// Ogni record è cifrato singolarmente: sul telefono, nei backup e nel database remoto
// esistono solo dati illeggibili senza la password.

const DB_NAME = 'bilancio-personale';
const DB_VER = 1;
const PBKDF2_ITER = 310000;
const VERIFIER = 'bilancio-personale-ok';

const enc = new TextEncoder();
const dec = new TextDecoder();
export const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function b64big(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function deriveKey(password, saltB64) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64(saltB64), iterations: PBKDF2_ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptJSON(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return { iv: b64(iv), ct: b64big(ct) };
}

export async function decryptJSON(key, iv, ct) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
  return JSON.parse(dec.decode(pt));
}

export async function makeMeta(password) {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  const key = await deriveKey(password, salt);
  const v = await encryptJSON(key, VERIFIER);
  return { meta: { salt, viv: v.iv, vct: v.ct, iter: PBKDF2_ITER, created: Date.now() }, key };
}

export async function keyFromMeta(meta, password) {
  const key = await deriveKey(password, meta.salt);
  try {
    const v = await decryptJSON(key, meta.viv, meta.vct);
    if (v !== VERIFIER) throw new Error();
  } catch { throw new Error('Password errata'); }
  return key;
}

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

const tx = (db, store, mode, fn) => new Promise((res, rej) => {
  const t = db.transaction(store, mode);
  const s = t.objectStore(store);
  let out;
  Promise.resolve(fn(s)).then((v) => { out = v; });
  t.oncomplete = () => res(out);
  t.onerror = () => rej(t.error);
});
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export class Store {
  async open() {
    this.db = await idb();
    // Chiede al sistema di non cancellare i dati (Safari e iOS lo rispettano per le app installate).
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch {}
    return this;
  }

  async getMeta() { return tx(this.db, 'kv', 'readonly', (s) => req(s.get('meta'))); }
  async setMeta(meta) { return tx(this.db, 'kv', 'readwrite', (s) => s.put(meta, 'meta')); }
  async getKV(k) { return tx(this.db, 'kv', 'readonly', (s) => req(s.get(k))); }
  async setKV(k, v) { return tx(this.db, 'kv', 'readwrite', (s) => s.put(v, k)); }

  async createVault(password) {
    const { meta, key } = await makeMeta(password);
    await this.setMeta(meta);
    this.key = key;
    this.meta = meta;
    return meta;
  }

  async adoptMeta(meta, password) {
    const key = await keyFromMeta(meta, password);
    await this.setMeta(meta);
    this.key = key;
    this.meta = meta;
  }

  async unlock(password) {
    const meta = await this.getMeta();
    if (!meta) throw new Error('Nessun archivio');
    this.key = await keyFromMeta(meta, password);
    this.meta = meta;
  }

  lock() { this.key = null; }

  // Verifica una password rispetto a dei parametri (locali, remoti o di un backup) e restituisce la chiave.
  async keyFor(meta, password) { return keyFromMeta(meta, password); }

  // ---- Cambio password ----
  // Ricifra tutti i record con una chiave nuova (newMeta/newKey già pronti, oppure creati qui dalla nuova password).
  // Non salva nulla: restituisce i record pronti e i nuovi parametri. In meta.prev restano i «sali» delle
  // password precedenti, così gli altri dispositivi e i vecchi backup vengono riconosciuti come lo stesso archivio.
  async prepareRekey(oldPassword, newPassword, given) {
    const meta = this.meta || (await this.getMeta());
    const oldKey = await keyFromMeta(meta, oldPassword);
    let nm, nk;
    if (given) { nm = given.meta; nk = given.key; }
    else {
      ({ meta: nm, key: nk } = await makeMeta(newPassword));
      nm.prev = [...(meta.prev || []), meta.salt];
      nm.changed = Date.now();
    }
    const records = [];
    for (const r of await this.rawAll()) {
      let obj;
      try { obj = await decryptJSON(oldKey, r.iv, r.ct); } catch { continue; }
      const { iv, ct } = await encryptJSON(nk, obj);
      records.push({ ...r, iv, ct });
    }
    return { meta: nm, key: nk, records };
  }

  // Sostituisce in un'unica transazione i record locali e i parametri della chiave.
  async commitRekey(p, markDirty) {
    await new Promise((res, rej) => {
      const t = this.db.transaction(['records', 'kv'], 'readwrite');
      const rs = t.objectStore('records');
      rs.clear();
      for (const r of p.records) rs.put({ ...r, dirty: markDirty ? 1 : (r.dirty || 0) });
      t.objectStore('kv').put(p.meta, 'meta');
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
    this.key = p.key; this.meta = p.meta;
  }

  // La password è stata cambiata su un altro dispositivo: ricifra la copia locale con la chiave nuova.
  // Senza la vecchia chiave la copia locale si svuota e i dati si riscaricano dal database.
  async adoptRekey(rmeta, newPassword, oldKey) {
    const nk = await keyFromMeta(rmeta, newPassword);
    const records = [];
    if (oldKey) {
      for (const r of await this.rawAll()) {
        try {
          const obj = await decryptJSON(oldKey, r.iv, r.ct);
          const { iv, ct } = await encryptJSON(nk, obj);
          records.push({ ...r, iv, ct });
        } catch { /* illeggibile: lo salto */ }
      }
    }
    await this.commitRekey({ meta: rmeta, key: nk, records }, true);
  }

  async rawAll() { return tx(this.db, 'records', 'readonly', (s) => req(s.getAll())); }
  async rawGet(id) { return tx(this.db, 'records', 'readonly', (s) => req(s.get(id))); }
  async rawPut(rec) { return tx(this.db, 'records', 'readwrite', (s) => s.put(rec)); }
  async rawPutMany(recs) { return tx(this.db, 'records', 'readwrite', (s) => { for (const r of recs) s.put(r); }); }

  // Salva un oggetto cifrato. id con prefisso di tipo: acc:, ent:, yr:, cfg:
  async put(id, obj) {
    const { iv, ct } = await encryptJSON(this.key, obj);
    const rec = { id, updated: Date.now(), deleted: false, iv, ct, dirty: 1 };
    await this.rawPut(rec);
    return rec;
  }

  async remove(id) {
    const { iv, ct } = await encryptJSON(this.key, { deleted: true });
    await this.rawPut({ id, updated: Date.now(), deleted: true, iv, ct, dirty: 1 });
  }

  // Decifra tutto e restituisce lo stato per il Ledger.
  async loadState() {
    const recs = await this.rawAll();
    const state = { accounts: new Map(), entries: new Map(), years: new Map(), cfg: {} };
    for (const r of recs) {
      if (r.deleted) continue;
      let obj;
      try { obj = await decryptJSON(this.key, r.iv, r.ct); } catch { continue; }
      const [kind, ...rest] = r.id.split(':');
      const id = rest.join(':');
      if (kind === 'acc') state.accounts.set(id, { ...obj, id });
      else if (kind === 'ent') state.entries.set(id, { ...obj, id });
      else if (kind === 'yr') state.years.set(id, { ...obj, year: Number(id) });
      else if (kind === 'cfg') state.cfg = { ...state.cfg, ...obj };
    }
    return state;
  }

  async counts() {
    const recs = await this.rawAll();
    return { total: recs.length, dirty: recs.filter((r) => r.dirty).length };
  }

  // Backup: file JSON con i record cifrati e i parametri della chiave (senza password).
  async exportBackup() {
    const records = (await this.rawAll()).map(({ dirty, ...r }) => r);
    return { app: 'bilancio-personale', version: 1, exported: new Date().toISOString(), meta: this.meta || (await this.getMeta()), records };
  }

  // Ripristino: unisce i record del backup tenendo, per ciascuno, la versione più recente.
  async importBackup(data, password) {
    if (!data || data.app !== 'bilancio-personale' || !data.meta) throw new Error('File non valido');
    const local = await this.getMeta();
    if (local && local.salt !== data.meta.salt) {
      if (!(local.prev || []).includes(data.meta.salt)) throw new Error('Questo backup appartiene a un archivio diverso da quello aperto.');
      // Backup salvato prima di un cambio password: si apre con la password di allora e si ricifra con quella attuale.
      if (!password || !this.key) { const e = new Error('Questo backup è stato salvato con una password precedente dell’archivio.'); e.code = 'oldpw'; throw e; }
      const oldKey = await keyFromMeta(data.meta, password);
      const existing = new Map((await this.rawAll()).map((r) => [r.id, r]));
      const toPut = [];
      for (const r of data.records) {
        const cur = existing.get(r.id);
        if (cur && !(r.updated > cur.updated)) continue;
        try { const obj = await decryptJSON(oldKey, r.iv, r.ct); const x = await encryptJSON(this.key, obj); toPut.push({ ...r, iv: x.iv, ct: x.ct, dirty: 1 }); } catch {}
      }
      await this.rawPutMany(toPut);
      return toPut.length;
    }
    if (!local) await this.adoptMeta(data.meta, password);
    else if (!this.key) await this.unlock(password);
    const existing = new Map((await this.rawAll()).map((r) => [r.id, r]));
    const toPut = [];
    for (const r of data.records) {
      const cur = existing.get(r.id);
      if (!cur || r.updated > cur.updated) toPut.push({ ...r, dirty: 1 });
    }
    await this.rawPutMany(toPut);
    return toPut.length;
  }

  async wipe() {
    await tx(this.db, 'records', 'readwrite', (s) => s.clear());
    await tx(this.db, 'kv', 'readwrite', (s) => s.clear());
    this.key = null; this.meta = null;
  }
}
