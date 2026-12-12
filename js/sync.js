// sync.js — Sincronizzazione con un database Supabase personale tramite API REST standard.
// Nessuna libreria: solo fetch. Sul server arrivano soltanto record già cifrati.

const LS = 'bp.sync';

export function loadSyncConfig() {
  try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; }
}
export function saveSyncConfig(cfg) { localStorage.setItem(LS, JSON.stringify(cfg)); }

export class Sync {
  constructor() { this.cfg = loadSyncConfig(); }

  get configured() { return !!(this.cfg.url && this.cfg.key); }
  get loggedIn() { return !!(this.cfg.session && this.cfg.session.refresh_token); }
  save() { saveSyncConfig(this.cfg); }

  setServer(url, key) {
    // Si tiene solo l'indirizzo base del progetto: chi incolla ".../rest/v1/" dalla pagina API di Supabase non deve preoccuparsene.
    let u = url.trim();
    if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
    try { u = new URL(u).origin; } catch { u = u.replace(/\/+$/, ''); }
    this.cfg.url = u;
    this.cfg.key = key.trim();
    this.save();
  }

  async _auth(path, body) {
    const r = await fetch(`${this.cfg.url}/auth/v1/${path}`, {
      method: 'POST',
      headers: { apikey: this.cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_description || j.msg || j.message || `Errore ${r.status}`);
    return j;
  }

  _setSession(j) {
    if (!j.access_token) return false;
    this.cfg.session = {
      access_token: j.access_token,
      refresh_token: j.refresh_token,
      expires_at: Date.now() + (j.expires_in || 3600) * 1000 - 60000,
      user_id: j.user && j.user.id,
      email: j.user && j.user.email,
    };
    this.save();
    return true;
  }

  async signUp(email, password) {
    const j = await this._auth('signup', { email, password });
    return this._setSession(j); // false se serve la conferma via email
  }

  async signIn(email, password) {
    const j = await this._auth('token?grant_type=password', { email, password });
    this._setSession(j);
  }

  signOut() { delete this.cfg.session; delete this.cfg.lastTs; this.save(); }

  async _token() {
    const s = this.cfg.session;
    if (!s) throw new Error('Accesso al database non effettuato');
    if (Date.now() > s.expires_at) {
      const j = await this._auth('token?grant_type=refresh_token', { refresh_token: s.refresh_token });
      this._setSession(j);
    }
    return this.cfg.session.access_token;
  }

  async _rest(path, opts = {}) {
    const token = await this._token();
    const r = await fetch(`${this.cfg.url}/rest/v1/${path}`, {
      ...opts,
      headers: { apikey: this.cfg.key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
    if (!r.ok) {
      const t = await r.text();
      if (r.status === 404 || /relation .* does not exist|Could not find the table/i.test(t)) throw new Error('Tabella "records" non trovata: esegui lo script supabase.sql nel tuo progetto.');
      throw new Error(`Database: errore ${r.status} ${t.slice(0, 160)}`);
    }
    return r.status === 204 ? null : r.json().catch(() => null);
  }

  async remoteMeta() {
    const rows = await this._rest('records?id=eq.__meta&select=ct');
    return rows && rows[0] ? JSON.parse(rows[0].ct) : null;
  }

  async pushMeta(meta) {
    await this._rest('records?on_conflict=user_id,id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ user_id: this.cfg.session.user_id, id: '__meta', updated: Date.now(), deleted: false, iv: '', ct: JSON.stringify(meta) }]),
    });
  }

  // Cambio password: carica tutti i record ricifrati e i nuovi parametri in un'unica richiesta.
  // Il database la esegue come un'unica operazione: o passa tutto o non cambia nulla.
  async pushRekey(records, meta) {
    const uid = this.cfg.session.user_id;
    const rows = records.map((r) => ({ user_id: uid, id: r.id, updated: r.updated, deleted: r.deleted, iv: r.iv, ct: r.ct }));
    rows.push({ user_id: uid, id: '__meta', updated: Date.now(), deleted: false, iv: '', ct: JSON.stringify(meta) });
    await this._rest(`records?on_conflict=user_id,id`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows),
    });
  }

  resetCursor() { delete this.cfg.lastTs; delete this.cfg.lastId; this.save(); }

  // Scarica le modifiche remote, poi carica quelle locali. Vince la versione più recente.
  async run(store) {
    const meta = await store.getMeta();
    const rmeta = await this.remoteMeta();
    if (!rmeta) await this.pushMeta(meta);
    else if (rmeta.salt !== meta.salt) {
      if ((rmeta.prev || []).includes(meta.salt)) {
        const e = new Error('La password dell’archivio è stata cambiata su un altro dispositivo.');
        e.code = 'rekeyed'; e.rmeta = rmeta; throw e;
      }
      throw new Error('Il database contiene un archivio diverso da quello di questo dispositivo.');
    }

    let pulled = 0, pushed = 0;
    let lastTs = this.cfg.lastTs || '1970-01-01T00:00:00Z';
    for (;;) {
      const rows = await this._rest(`records?select=id,updated,deleted,iv,ct,server_ts&id=neq.__meta&server_ts=gt.${encodeURIComponent(lastTs)}&order=server_ts.asc&limit=500`);
      if (!rows || !rows.length) break;
      const updates = [];
      for (const r of rows) {
        const cur = await store.rawGet(r.id);
        if (!cur || r.updated > cur.updated) updates.push({ id: r.id, updated: Number(r.updated), deleted: r.deleted, iv: r.iv, ct: r.ct, dirty: 0 });
        lastTs = r.server_ts;
      }
      if (updates.length) { await store.rawPutMany(updates); pulled += updates.length; }
      if (rows.length < 500) break;
    }
    const dirty = (await store.rawAll()).filter((r) => r.dirty);
    for (let i = 0; i < dirty.length; i += 200) {
      const batch = dirty.slice(i, i + 200);
      await this._rest('records?on_conflict=user_id,id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(batch.map((r) => ({ user_id: this.cfg.session.user_id, id: r.id, updated: r.updated, deleted: r.deleted, iv: r.iv, ct: r.ct }))),
      });
      // Segna come sincronizzati solo se non sono cambiati nel frattempo.
      const still = [];
      for (const r of batch) {
        const cur = await store.rawGet(r.id);
        if (cur && cur.updated === r.updated) still.push({ ...cur, dirty: 0 });
      }
      await store.rawPutMany(still);
      pushed += batch.length;
    }
    this.cfg.lastTs = lastTs;
    this.cfg.lastSync = Date.now();
    this.save();
    return { pulled, pushed };
  }
}
