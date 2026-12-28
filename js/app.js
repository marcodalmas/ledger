// app.js — Interfaccia di The Ledger.
import {
  GROUPS, TYPES, Ledger, defaultAccounts, makeEntry, validateEntry, expense, income, transfer, installment,
  openingLines, valuationLines, toCents, today, yearOf, ymd, parseYmd, pad, minDate,
  CEE, CEE_INCOME, CEE_EXPENSE, SP_SCHEMA, ceeOf, areaOf, isCurrentAsset, isLiquidInvestment,
} from './ledger.js';
import { parseText, parseReceipt, toNumber } from './parse.js';
import { Store, decryptJSON } from './store.js';
import { Sync } from './sync.js';
import { loadPortfolioFeed, clearPortfolioCache } from './portfolio.js';
import { PROVIDERS, loadAIConfig, saveAIConfig, aiReady, aiParse, shrinkImage, localOCR } from './ai.js';
import { readPdfLines, isAmex, parseAmex, isAmexXlsx, parseAmexXlsx, txnBaseKey, classify, merchantKey, detectBankTable, parseUniCreditBank, parseUniCreditCard, genericBaseKey, classifyBank } from './importer.js';
import { readXlsx } from './xlsx.js';
import { readXls } from './xls.js';

const VERSION = '2.2.1';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Formato italiano con il punto per le migliaia sempre, anche sotto 10.000 (5.007,14 €).
const group = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
// I valori negativi si mostrano tra parentesi, come nei bilanci: (1.234,56 €).
function fmtN(n, dec = 2, minus = '()', unit = '') {
  if (n == null || !isFinite(n)) return '—';
  const [i, d] = Math.abs(n).toFixed(dec).split('.');
  const body = group(i) + (d ? ',' + d : '') + unit;
  const neg = n < 0 && Number(Math.abs(n).toFixed(dec)) !== 0;
  if (!neg) return body;
  return minus === '()' ? `(${body})` : minus + body;
}
const eur = (c) => fmtN((c || 0) / 100, 2, '()', ' €');
const num = (c) => fmtN((c || 0) / 100);
const inputNum = (c) => fmtN((c || 0) / 100, 2, '-');
const csvNum = (c) => ((c || 0) / 100).toFixed(2).replace('.', ',');
const fmtDec = (n, max = 2) => { const s = fmtN(n, max, '-'); return s.includes(',') ? s.replace(/0+$/, '').replace(/,$/, '') : s; };
const fdate = (s) => (s ? s.split('-').reverse().join('/') : '');
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const MONTHS = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
const CURRENCIES = ['EUR', 'USD', 'MXN', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'BRL', 'CNY', 'DKK', 'NOK', 'SEK', 'PLN', 'CZK', 'HUF', 'TRY', 'AED', 'THB'];
const LS_BACKUP = 'bp.lastBackup';
const LS_SNOOZE = 'bp.backupSnooze';
const BACKUP_FREQ = [['day', 'Ogni giorno', 1], ['week', 'Ogni settimana', 7], ['2weeks', 'Ogni due settimane', 14], ['month', 'Ogni mese', 30], ['never', 'Mai', 0]];
const BACKUP_FILE = 'the-ledger-backup.json';
function lastBackup() { return Math.max(Number(localStorage.getItem(LS_BACKUP) || 0), Number(app.state?.cfg?.lastBackup || 0)); }
function backupDue() {
  const f = BACKUP_FREQ.find(([k]) => k === (app.state.cfg.backupFreq || 'week')) || BACKUP_FREQ[1];
  if (!f[2] || app.state.entries.size < 1) return false;
  if (Date.now() < Number(localStorage.getItem(LS_SNOOZE) || 0)) return false;
  const last = lastBackup();
  // Scade a mezzanotte del giorno previsto, così il promemoria compare all'apertura di quel giorno.
  const due = new Date(last); due.setHours(0, 0, 0, 0); due.setDate(due.getDate() + f[2]);
  return !last || Date.now() >= due.getTime();
}
function backupReminder() {
  if (!backupDue()) return '';
  const last = lastBackup();
  return `<div class="banner warn" id="bkrem"><div><b>È ora di fare il backup</b><br><span class="small">${last ? 'Ultimo backup ' + ago(last) : 'Non hai ancora fatto un backup'}.</span></div>
    <div class="bk-acts"><button class="btn sm ghost" data-bk-later>Più tardi</button><button class="btn sm primary" data-bk-now>Esegui backup ora</button></div></div>`;
}
const LS_RECEIPT = 'bp.receiptMode';

const app = {
  store: null, sync: new Sync(), state: null, ledger: null, ai: loadAIConfig(),
  tab: 'registra', report: 'ce', year: new Date().getFullYear(), asOf: null, compare: true,
  filter: { year: new Date().getFullYear(), month: '', q: '', acc: '', deductible: false },
  syncStatus: { state: 'idle', msg: '' }, hiddenAt: 0,
  schema: 'ricl', open: new Set(), expandAll: false,
};

// ---------------- Utilità interfaccia ----------------
function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, kind === 'err' ? 4500 : 2500);
}

function modal(title, html, { wide = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Chiudi">✕</button></div>
    <div class="modal-body">${html}</div></div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('noscroll');
  const close = () => { wrap.remove(); if (!$('.modal-wrap')) document.body.classList.remove('noscroll'); };
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  return { el: $('.modal-body', wrap), close };
}

function confirmBox(title, text, okLabel = 'Conferma', danger = false) {
  return new Promise((res) => {
    const m = modal(title, `<p>${text}</p><div class="actions"><button class="btn" data-no>Annulla</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okLabel)}</button></div>`);
    m.el.addEventListener('click', (e) => {
      if (e.target.closest('[data-ok]')) { m.close(); res(true); }
      if (e.target.closest('[data-no]')) { m.close(); res(false); }
    });
  });
}

const accs = () => app.ledger.accountsAll().filter((a) => !a.virtual && !a.archived);
const accName = (id) => (app.ledger.account(id) || { name: id }).name;
const parseAmount = (v) => { const n = toNumber(String(v || '').trim()); return isNaN(n) ? NaN : n; };

function accountOptions(filterFn, selected, { empty = false } = {}) {
  const list = accs().filter(filterFn);
  // Debito per le imposte sui titoli (da The Portfolio): si può scegliere come categoria dell'F24 che lo paga.
  if (filterFn !== isPay && (selected === 'pf_tax' || app.ledger.balanceOf('pf_tax', today()))) { const t = app.ledger.account('pf_tax'); if (filterFn === isCostOrAsset || filterFn(t)) list.push(t); }
  const groups = Object.keys(GROUPS).sort((a, b) => Object.keys(TYPES).indexOf(GROUPS[a].type) - Object.keys(TYPES).indexOf(GROUPS[b].type) || GROUPS[a].order - GROUPS[b].order);
  let html = empty ? `<option value="">${typeof empty === 'string' ? esc(empty) : '—'}</option>` : '';
  for (const g of groups) {
    const items = list.filter((a) => a.group === g).sort((a, b) => a.name.localeCompare(b.name, 'it'));
    if (!items.length) continue;
    html += `<optgroup label="${esc(GROUPS[g].label)}">${items.map((a) => `<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</optgroup>`;
  }
  return html;
}

const isPay = (a) => ['liquidita', 'debiti_breve'].includes(a.group);
const isBS = (a) => ['asset', 'liability'].includes(a.type);
const isCostOrAsset = (a) => a.type === 'expense' || ['immobili', 'veicoli', 'beni', 'investimenti', 'crediti'].includes(a.group);

// ---------------- Persistenza ----------------
async function persistAccount(acc) {
  await app.store.put('acc:' + acc.id, acc);
  app.state.accounts.set(acc.id, acc);
  changed();
}
async function persistEntry(e) {
  await app.store.put('ent:' + e.id, e);
  app.state.entries.set(e.id, e);
  changed();
}
async function removeEntry(id) {
  await app.store.remove('ent:' + id);
  app.state.entries.delete(id);
  changed();
}
async function persistYear(rec) {
  await app.store.put('yr:' + rec.year, rec);
  app.state.years.set(String(rec.year), rec);
  changed();
}
async function persistCfg(patch) {
  app.state.cfg = { ...app.state.cfg, ...patch };
  await app.store.put('cfg:shared', app.state.cfg);
  changed();
}
function changed() { app.ledger.invalidate(); scheduleSync(); }

// ---------------- Sincronizzazione ----------------
let syncTimer = null;
function scheduleSync(delay = 2500) {
  if (!app.sync.configured || !app.sync.loggedIn) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, delay);
}
async function runSync(manual = false) {
  if (!app.sync.configured || !app.sync.loggedIn || !app.store.key || app.rekeying || app.syncing) return;
  app.syncStatus = { state: 'busy', msg: 'Sincronizzazione…' };
  renderStatus();
  app.syncing = true;
  try {
    const r = await app.sync.run(app.store);
    app.syncStatus = { state: 'ok', msg: 'Sincronizzato' };
    if (r.pulled) { app.state = await app.store.loadState(); app.ledger = new Ledger(app.state); render(); }
    if (manual) toast(`Sincronizzato: ${r.pulled} ricevuti, ${r.pushed} inviati`);
    refreshPortfolio({ remote: true });
  } catch (e) {
    app.syncStatus = { state: 'err', msg: e.message };
    if (e.code === 'rekeyed') { app.syncing = false; renderRekey(e.rmeta, app.store.key); return; }
    if (manual) toast(e.message, 'err');
  } finally { app.syncing = false; }
  renderStatus();
}

function renderStatus() {
  const el = $('#sync-pill');
  if (!el) return;
  let cls = 'local', label = 'Solo su questo dispositivo';
  if (app.sync.configured && app.sync.loggedIn) {
    if (app.syncStatus.state === 'busy') { cls = 'busy'; label = 'Sincronizzo…'; }
    else if (app.syncStatus.state === 'err') { cls = 'err'; label = 'Sync non riuscita'; }
    else { cls = 'ok'; label = app.sync.cfg.lastSync ? 'Sincronizzato ' + ago(app.sync.cfg.lastSync) : 'Database collegato'; }
  }
  el.className = 'sync ' + cls;
  el.setAttribute('aria-label', label);
  el.title = app.syncStatus.msg || label;
  for (const x of [$('#sync-txt'), $('#side-sync')]) if (x) x.textContent = label;
}
function ago(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'ora';
  if (m < 60) return `${m} min fa`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h fa`;
  return `${Math.round(h / 24)} g fa`;
}

// ---------------- Tema: giorno e notte ----------------
const LS_THEME = 'bp.theme';
const THEMES = [['sun', 'Giorno e notte (alba e tramonto)'], ['auto', 'Come iPhone / Mac'], ['light', 'Sempre chiaro'], ['dark', 'Sempre scuro']];
// Alba e tramonto (algoritmo NOAA), calcolati per il centro Italia: nessuna posizione richiesta.
function sunTimes(date, lat = 41.9, lon = 12.5) {
  const rad = Math.PI / 180;
  const day0 = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const N = Math.round((day0 - Date.UTC(date.getFullYear(), 0, 1)) / 86400000) + 1;
  const g = (2 * Math.PI / 365) * (N - 1);
  const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const ha = Math.acos(Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl)) / rad;
  return { rise: new Date(day0 + (720 - 4 * (lon + ha) - eq) * 60000), set: new Date(day0 + (720 - 4 * (lon - ha) - eq) * 60000) };
}
const themeMode = () => localStorage.getItem(LS_THEME) || 'sun';
function resolveTheme() {
  const m = themeMode();
  if (m === 'light' || m === 'dark') return m;
  if (m === 'auto') return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const now = new Date(), t = sunTimes(now);
  return now >= t.rise && now < t.set ? 'light' : 'dark';
}
function applyTheme() {
  const r = resolveTheme();
  const root = document.documentElement;
  if (root.dataset.theme !== r) root.dataset.theme = r;
  let meta = document.querySelector('meta[name=theme-color]:not([media])');
  if (!meta) { document.querySelectorAll('meta[name=theme-color]').forEach((x) => x.remove()); meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.appendChild(meta); }
  meta.content = r === 'dark' ? '#0f1516' : '#ffffff';
}
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// ---------------- Avvio, creazione e sblocco ----------------
async function boot() {
  applyTheme();
  setInterval(applyTheme, 60000);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  app.store = await new Store().open();
  const meta = await app.store.getMeta();
  if (meta) renderLock(); else renderSetup();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) app.hiddenAt = Date.now();
    else if (applyTheme() || app.store.key) {
      if (app.hiddenAt && Date.now() - app.hiddenAt > 15 * 60000) { lockApp(); return; }
      scheduleSync(300);
      if (!app.sync.configured || !app.sync.loggedIn) refreshPortfolio({ remote: false });
    }
  });
  setInterval(() => { if (app.store.key && !document.hidden) { scheduleSync(0); renderStatus(); } }, 5 * 60000);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

function shell(html) { $('#root').innerHTML = html; }

function renderSetup() {
  shell(`<div class="setup">
    <div class="brand"><h1>The Ledger</h1><p class="muted">Conto economico, stato patrimoniale e rendiconto finanziario della tua vita, come in azienda.</p></div>
    <section class="card">
      <h2>Nuovo archivio</h2>
      <p class="muted small">Tutti i dati vengono cifrati con questa password, sul dispositivo. Nessuno può leggerli senza: nemmeno chi gestisce il database. Se la perdi, i dati non si recuperano: salvala nel Portachiavi iCloud o nel tuo gestore password.</p>
      <label>Password<input type="password" id="np1" autocomplete="new-password" minlength="8"></label>
      <label>Ripeti password<input type="password" id="np2" autocomplete="new-password"></label>
      <button class="btn primary full" id="create">Crea archivio</button>
    </section>
    <section class="card">
      <h2>Ho già un archivio su un altro dispositivo</h2>
      <p class="muted small">Collega questo dispositivo al tuo database Supabase.</p>
      <label>URL del progetto<input id="lu" placeholder="https://xxxx.supabase.co" autocapitalize="off" value="${esc(app.sync.cfg.url || '')}"></label>
      <label>Chiave pubblica (anon / publishable)<input id="lk" autocapitalize="off" value="${esc(app.sync.cfg.key || '')}"></label>
      <label>Email<input id="le" type="email" autocapitalize="off"></label>
      <label>Password dell'utente Supabase<input id="lp" type="password"></label>
      <label>Password dell'archivio<input id="la" type="password"></label>
      <button class="btn full" id="link">Collega e scarica</button>
    </section>
    <section class="card">
      <h2>Ripristina da un backup</h2>
      <label>File di backup<input type="file" id="bf" accept=".json,application/json"></label>
      <label>Password dell'archivio<input id="bp" type="password"></label>
      <button class="btn full" id="restore">Ripristina</button>
    </section>
  </div>`);
  $('#create').onclick = async () => {
    const p1 = $('#np1').value, p2 = $('#np2').value;
    if (p1.length < 8) return toast('Usa almeno 8 caratteri', 'err');
    if (p1 !== p2) return toast('Le password non coincidono', 'err');
    await app.store.createVault(p1);
    for (const a of defaultAccounts()) await app.store.put('acc:' + a.id, a);
    await app.store.put('cfg:shared', { defaultPayment: 'carta', durableThreshold: 500, created: today() });
    await enter();
    openingWizard(true);
  };
  $('#link').onclick = async (ev) => {
    const btn = ev.target; btn.disabled = true; btn.textContent = 'Collegamento…';
    try {
      app.sync.setServer($('#lu').value, $('#lk').value);
      await app.sync.signIn($('#le').value.trim(), $('#lp').value);
      const meta = await app.sync.remoteMeta();
      if (!meta) throw new Error('Nel database non c\'è ancora nessun archivio. Crea un nuovo archivio e poi collega il database dalle impostazioni.');
      await app.store.adoptMeta(meta, $('#la').value);
      await app.sync.run(app.store);
      await enter();
      toast('Dispositivo collegato');
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; btn.textContent = 'Collega e scarica'; }
  };
  $('#restore').onclick = async () => {
    const f = $('#bf').files[0];
    if (!f) return toast('Scegli il file di backup', 'err');
    try {
      const data = JSON.parse(await f.text());
      const n = await app.store.importBackup(data, $('#bp').value);
      await enter();
      toast(`Ripristinati ${n} elementi`);
    } catch (e) { toast(e.message, 'err'); }
  };
}

function renderLock() {
  shell(`<div class="setup lock">
    <div class="brand"><h1>The Ledger</h1></div>
    <form class="card" id="unlock-form">
      <label>Password dell'archivio<input type="password" id="pw" autocomplete="current-password" autofocus></label>
      <button class="btn primary full" type="submit">Sblocca</button>
      <p class="muted small center">Dati cifrati su questo dispositivo con AES-256.</p>
    </form>
    <button class="link center" id="forgot">Password dimenticata?</button>
  </div>`);
  $('#unlock-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', e.target); btn.disabled = true; btn.textContent = 'Apertura…';
    const pw = $('#pw').value;
    try { await app.store.unlock(pw); await enter(); }
    catch (err) {
      // Password nuova scelta su un altro dispositivo? Allora questo dispositivo va aggiornato.
      try {
        if (app.sync.loggedIn) {
          const lm = await app.store.getMeta(), rm = await app.sync.remoteMeta();
          if (rm && lm && rm.salt !== lm.salt && (rm.prev || []).includes(lm.salt)) { await app.store.keyFor(rm, pw); renderRekey(rm, null, pw); return; }
        }
      } catch {}
      toast(err.message, 'err'); btn.disabled = false; btn.textContent = 'Sblocca';
    }
  };
  $('#forgot').onclick = forgotPassword;
}

// «Password dimenticata?»: chi ha in mano il telefono sbloccato non deve poter cancellare l'archivio.
// - Con il database collegato, si cancella solo la copia su questo dispositivo e solo dopo aver dimostrato di essere
//   il proprietario con email e password dell'utente Supabase; prima si inviano al database le modifiche non ancora inviate.
//   Le registrazioni restano nel database e si riscaricano con la password dell'archivio.
// - Senza database i dati esistono solo qui: niente cancellazione da questa schermata (si fa dall'app sbloccata, in Altro).
function forgotPassword() {
  const synced = app.sync.configured && app.sync.loggedIn;
  if (!synced) {
    modal('Password dimenticata', `<p>Senza la password i dati non si possono decifrare: è il prezzo della riservatezza. Nessuno può recuperarla.</p>
      <p>Questo archivio non è collegato a un database, quindi le registrazioni esistono solo su questo dispositivo. Per proteggerle, da questa schermata non si possono cancellare.</p>
      <p>Se hai un backup di cui ricordi la password, potrai ripartire da quello. Per cancellare l'archivio devi prima sbloccare l'app (Altro → Sicurezza).</p>
      <div class="actions"><button class="btn primary" data-close>Ho capito</button></div>`);
    return;
  }
  const email = (app.sync.cfg.session && app.sync.cfg.session.email) || '';
  const m = modal('Password dimenticata', `<p>Senza la password dell'archivio i dati non si possono decifrare: nessuno può recuperarla.</p>
    <p><b>Le tue registrazioni sono al sicuro nel database</b> e questa schermata non le tocca. Puoi solo togliere la copia da questo dispositivo, per poi ricollegarlo all'archivio («Ho già un archivio su un altro dispositivo») se ritrovi la password o la cambi da un altro dispositivo sbloccato.</p>
    <p class="small muted">Per farlo, conferma di essere il proprietario con l'utente del database (Supabase).</p>
    <form id="fg" class="stack">
      <label>Email dell'utente Supabase<input name="email" type="email" autocomplete="username" value="${esc(email)}" required></label>
      <label>Password dell'utente Supabase<input name="pw" type="password" autocomplete="current-password" required></label>
      <div class="actions"><button type="button" class="btn" data-close>Annulla</button><button class="btn danger" type="submit">Togli da questo dispositivo</button></div>
    </form>`);
  $('#fg', m.el).onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true; btn.textContent = 'Verifico…';
    try {
      const j = await app.sync._auth('token?grant_type=password', { email: e.target.email.value.trim(), password: e.target.pw.value });
      const uid = app.sync.cfg.session && app.sync.cfg.session.user_id;
      if (!j || !j.access_token || (uid && j.user && j.user.id !== uid)) throw new Error('Questo utente non è il proprietario dell\'archivio.');
      // Prima invia al database le modifiche fatte qui e non ancora sincronizzate.
      const c = await app.store.counts();
      if (c.dirty) {
        btn.textContent = 'Invio le ultime modifiche…';
        try { await app.sync.run(app.store); } catch (er) { throw new Error('Non riesco a inviare al database le ultime modifiche fatte qui (' + er.message + '). Riprova quando sei online.'); }
      }
      await app.store.wipe();
      m.close();
      toast('Copia locale tolta. I dati restano nel database.');
      renderSetup();
    } catch (er) {
      btn.disabled = false; btn.textContent = 'Togli da questo dispositivo';
      toast(/Invalid login|credentials|400/i.test(er.message) ? 'Email o password dell\'utente Supabase non corrette' : er.message, 'err');
    }
  };
}

// ---------------- Cambio password ----------------
// La password è stata cambiata su un altro dispositivo: chiede la nuova e aggiorna la copia locale.
function renderRekey(rmeta, oldKey, typed = '') {
  shell(`<div class="setup lock">
    <div class="brand"><h1>The Ledger</h1></div>
    <form class="card" id="rekey-form">
      <p>La password dell'archivio è stata cambiata su un altro dispositivo. Inserisci la nuova password per aggiornare anche questo.</p>
      <label>Nuova password<input type="password" id="np" autocomplete="current-password" value="${esc(typed)}"></label>
      ${oldKey ? '' : `<label>Password di prima<input type="password" id="op" autocomplete="off"></label>
      <p class="muted small">Serve per conservare le modifiche fatte qui e non ancora sincronizzate. Se non la ricordi lascia vuoto: i dati verranno riscaricati dal database.</p>`}
      <button class="btn primary full" type="submit">Aggiorna</button>
    </form></div>`);
  $('#rekey-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      let k = oldKey;
      if (!k) {
        const op = $('#op').value;
        if (op) { try { k = await app.store.keyFor(await app.store.getMeta(), op); } catch { throw new Error('La password di prima non è corretta.'); } }
        else {
          const n = (await app.store.counts()).dirty;
          if (n && !(await confirmBox('Modifiche non sincronizzate', `${n} modifiche fatte su questo dispositivo non sono ancora sincronizzate e andranno perse. Continuare?`, 'Continua', true))) return;
        }
      }
      try { await app.store.adoptRekey(rmeta, $('#np').value, k); } catch { throw new Error('La nuova password non è corretta.'); }
      app.sync.resetCursor();
      await enter();
      toast('Archivio aggiornato con la nuova password');
    } catch (err) { toast(err.message, 'err'); }
  };
}

function askPassword(title, text) {
  return new Promise((res) => {
    const m = modal(title, `<p>${text}</p><form class="form" data-f><label>Password<input type="password" data-pw autocomplete="off"></label>
      <div class="actions"><button type="button" class="btn" data-no>Annulla</button><button class="btn primary" type="submit">OK</button></div></form>`);
    $('[data-pw]', m.el).focus();
    $('[data-f]', m.el).onsubmit = (e) => { e.preventDefault(); const v = $('[data-pw]', m.el).value; m.close(); res(v || null); };
    $('[data-no]', m.el).onclick = () => { m.close(); res(null); };
  });
}

function changePassword() {
  const m = modal('Cambia password', `<p class="small muted">La password cifra tutto l'archivio: qui, sugli altri dispositivi e nel database. Dopo il cambio, gli altri dispositivi chiedono la nuova password alla prima sincronizzazione. I backup salvati finora restano apribili con la password attuale.</p>
    <p class="small muted"><b>The Portfolio usa la stessa password.</b> Dopo il cambio aprilo: in Altro, «Password dell'archivio» ti proporrà di allinearlo alla nuova password di The Ledger.</p>
    <form class="form" data-f>
      <label>Password attuale<input type="password" name="a" autocomplete="current-password"></label>
      <label>Nuova password (almeno 8 caratteri)<input type="password" name="b" autocomplete="new-password"></label>
      <label>Ripeti la nuova password<input type="password" name="c" autocomplete="new-password"></label>
      <p class="small muted">Conviene salvare prima un backup. Se dimentichi la nuova password i dati non si possono recuperare.</p>
      <p class="small" data-err style="color:var(--neg,#c0392b)" hidden></p>
      <div class="actions"><button type="button" class="btn" data-no>Annulla</button><button class="btn primary" type="submit" data-go>Cambia password</button></div>
    </form>`);
  const f = $('[data-f]', m.el), er = $('[data-err]', m.el), go = $('[data-go]', m.el);
  const fail = (t) => { er.hidden = false; er.textContent = t; };
  $('[data-no]', m.el).onclick = m.close;
  f.onsubmit = async (e) => {
    e.preventDefault(); er.hidden = true;
    const a = f.a.value, b = f.b.value, c = f.c.value;
    if (!a) return fail('Inserisci la password attuale.');
    if (b.length < 8) return fail('La nuova password deve avere almeno 8 caratteri.');
    if (b !== c) return fail('Le due nuove password non coincidono.');
    if (a === b) return fail('La nuova password è uguale a quella attuale.');
    clearTimeout(syncTimer); app.rekeying = true;
    while (app.syncing) await new Promise((r) => setTimeout(r, 200));
    go.disabled = true; go.textContent = 'Cambio in corso…';
    try {
      const online = app.sync.configured && app.sync.loggedIn;
      if (online) { try { await app.sync.run(app.store); } catch (ex) { throw new Error('Prima del cambio devo allineare il database, ma non ci riesco: ' + ex.message + ' Riprova quando sei connesso.'); } }
      const p = await app.store.prepareRekey(a, b);
      if (online) { try { await app.sync.pushRekey(p.records, p.meta); } catch (ex) { throw new Error('Cambio non riuscito, la password resta quella di prima. ' + ex.message); } }
      await app.store.commitRekey(p, !online);
      localStorage.removeItem(LS_BACKUP);
      app.state = await app.store.loadState(); app.ledger = new Ledger(app.state);
      app.rekeying = false;
      await persistCfg({ lastBackup: 0 });
      m.close(); render();
      await confirmBox('Password cambiata', (online ? 'Sugli altri dispositivi ti verrà chiesta la nuova password alla prossima apertura. ' : '') + 'Salva subito un nuovo backup: quelli fatti finora si aprono con la password di prima. Poi apri The Portfolio per allineare anche la sua password.', 'Ho capito');
    } catch (ex) {
      fail(ex.message && ex.message.startsWith('Password errata') ? 'La password attuale non è corretta.' : ex.message);
    } finally { app.rekeying = false; go.disabled = false; go.textContent = 'Cambia password'; scheduleSync(800); }
  };
}

async function enter() {
  app.state = await app.store.loadState();
  app.ledger = new Ledger(app.state);
  app.asOf = null;
  app.schema = app.state.cfg.schema || 'ricl';
  await refreshPortfolio({ remote: false, silent: true });
  renderMain();
  scheduleSync(500);
}

// ---------------- Collegamento con The Portfolio ----------------
// Quadratura: dal valore dei titoli in The Portfolio al conto Azioni dello stato patrimoniale.
function pfCheck(st) {
  const sec = Math.round(st.val.sec * 100), cash = Math.round(st.val.cash * 100), other = st.book - sec - cash;
  const r = (l, v, c = '') => `<tr class="${c}"><td>${l}</td><td class="num">${eur(v)}</td></tr>`;
  return `<h3>Quadratura con The Portfolio</h3><table class="mini"><tbody>
    ${r(`Titoli alla chiusura del ${fdate(st.val.d)}`, sec)}${r('Liquidità su DEGIRO', cash)}
    ${other ? r('Movimenti dopo quella data', other) : ''}
    ${r(`${esc(app.ledger.account(Ledger.feed.acc).name)} nello stato patrimoniale`, st.book, 'strong')}</tbody></table>
    <p class="small muted">The Portfolio mostra in grande i soli titoli, al prezzo del momento: tra una chiusura e l'altra può differire. La riserva di valutazione è già dentro questo valore, quindi non va sommata.</p>
    ${st.debitoTax || st.latente ? `<table class="mini"><tbody>${st.debitoTax ? r('Imposte su titoli da pagare (debito)', st.debitoTax) : ''}${st.latente ? r('Tasse stimate se vendessi tutto (solo nella PFN)', st.latente) : ''}</tbody></table>` : ''}`;
}
function pfSection() {
  const f = app.pf, cfg = app.state.cfg;
  const invAccs = app.ledger.accountsAll().filter((a) => a.group === 'investimenti' && !a.virtual && !a.archived);
  const head = '<section class="card" id="pfsec"><h2>The Portfolio</h2>';
  if (!f) return `${head}<p class="small muted">Dividendi, vendite, costi del broker e valore di mercato dei titoli possono arrivare da soli da The Portfolio. Non ho ancora trovato suoi dati: apri The Portfolio (versione 1.8.0 o successiva) e aggiorna i prezzi; poi torna qui.</p>
    <div class="actions"><button class="btn" data-pf-refresh>Cerca di nuovo</button></div></section>`;
  const on = cfg.pfLink !== false;
  const st = on && Ledger.feed ? app.ledger.portfolioStatus(today()) : null;
  const n = (c) => eur(c);
  return `${head}
    <label class="check"><input type="checkbox" id="pfon" ${on ? 'checked' : ''}> Usa i dati di The Portfolio nel bilancio</label>
    <label>Conto dei titoli<select id="pfacc">${invAccs.map((a) => `<option value="${a.id}" ${(cfg.pfAccount || 'azioni') === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
    ${f.error ? `<p class="small warn-text">${esc(f.error)}</p>` : ''}
    ${st ? `<table class="mini"><tbody>
      <tr><td>Dividendi lordi</td><td class="num">${n(st.div)}</td></tr>
      ${st.rit ? `<tr><td>Ritenute estere</td><td class="num">${n(-st.rit)}</td></tr>` : ''}
      ${st.sale ? `<tr><td>Plus/minusvalenze realizzate</td><td class="num">${n(st.sale)}</td></tr>` : ''}
      ${st.fee ? `<tr><td>Costi del broker</td><td class="num">${n(-st.fee)}</td></tr>` : ''}
      ${st.int ? `<tr><td>Interessi</td><td class="num">${n(st.int)}</td></tr>` : ''}
      ${st.imposte ? `<tr><td>Imposte maturate su plusvalenze e dividendi</td><td class="num">${n(-st.imposte)}</td></tr>` : ''}
      <tr><td>Riserva di valutazione</td><td class="num">${st.val ? n(st.riserva) : '—'}</td></tr>
    </tbody></table>
    ${st.val ? pfCheck(st) : ''}
    <p class="small muted">Dal ${fdate(st.open)} (saldi di apertura) a oggi. ${st.val ? '' : 'Nessuna valutazione di mercato ancora: apri The Portfolio con i prezzi aggiornati.'}</p>
    ${st.pending > 50 ? `<p class="small warn-text">Versamenti su DEGIRO non ancora importati dall'estratto conto della banca: ${n(st.pending)}. Sono già nel conto dei titoli e già tolti dalla liquidità, in una riga a parte che sparisce quando importi la banca: non registrarli a mano.</p>` : ''}`
    : on ? '<p class="small muted">Inserisci prima i saldi di apertura: i dati di The Portfolio entrano dalla loro data.</p>' : ''}
    <p class="small muted">I dividendi, le plusvalenze e minusvalenze realizzate (LIFO, commissioni comprese), i costi del broker, le ritenute e le imposte italiane che maturano vanno nel conto economico (le imposte restano un debito fino all'F24 dell'anno dopo); la differenza tra valore di mercato e valore contabile va nella riserva di valutazione del patrimonio netto, così l'EAT non oscilla con la borsa. Non registrare a mano versamenti, dividendi o valutazioni dei titoli, per non contarli due volte.</p>
    <div class="actions"><span class="small muted grow">${app.pfChecked ? 'Letti ' + ago(app.pfChecked) + (f.sources.length ? ' · ' + f.sources.join(' e ') : '') : ''}</span><button class="btn" data-pf-refresh>Aggiorna ora</button></div>
  </section>`;
}
function bindPfSection(v) {
  const sec = $('#pfsec', v);
  if (!sec) return;
  const rerender = () => { applyPortfolio(); const y = window.scrollY; render(); window.scrollTo(0, y); };
  $('[data-pf-refresh]', sec).onclick = async (e) => {
    e.target.textContent = 'Leggo…'; e.target.disabled = true;
    await refreshPortfolio({ remote: true, silent: true });
    rerender(); toast(app.pf ? 'Dati di The Portfolio aggiornati' : 'Nessun dato di The Portfolio trovato');
  };
  const on = $('#pfon', sec); if (on) on.onchange = async () => { await persistCfg({ pfLink: on.checked }); rerender(); };
  const acc = $('#pfacc', sec); if (acc) acc.onchange = async () => { await persistCfg({ pfAccount: acc.value }); rerender(); };
}

// I dati arrivano dall'archivio locale di The Portfolio (stesso dispositivo) e dal database; vedi portfolio.js.
function pfAccount() {
  const id = app.state.cfg.pfAccount || 'azioni';
  const a = app.state.accounts.get(id);
  return a && !a.deleted ? id : null;
}
function applyPortfolio() {
  const f = app.pf;
  const on = app.state.cfg.pfLink !== false;
  const next = f && on && pfAccount() ? { acc: pfAccount(), events: f.events, vals: f.vals } : null;
  const sig = next ? JSON.stringify([next.acc, next.events.length, next.vals.length, f.at, next.vals.length ? next.vals[next.vals.length - 1] : 0]) : '';
  const changedFeed = sig !== app.pfSig;
  Ledger.feed = next; app.pfSig = sig;
  if (changedFeed && app.ledger) app.ledger.invalidate();
  return changedFeed;
}
async function refreshPortfolio({ remote = true, silent = false } = {}) {
  if (!app.store.key || app.pfLoading) return;
  app.pfLoading = true;
  try {
    app.pf = await loadPortfolioFeed(app.store, app.sync, { remote });
    app.pfChecked = Date.now();
  } catch (e) { app.pf = app.pf || null; }
  finally { app.pfLoading = false; }
  if (applyPortfolio() && !silent && app.ledger && $('#view')) render();
}

function lockApp() {
  app.store.lock();
  app.state = null; app.ledger = null; app.pf = null; app.pfSig = ''; Ledger.feed = null;
  renderLock();
}

// ---------------- Struttura principale ----------------
const TABS = [
  ['registra', 'Registra', '<path d="M12 5v14M5 12h14"/>'],
  ['movimenti', 'Movimenti', '<path d="M4 6h16M4 12h16M4 18h10"/>'],
  ['bilancio', 'Bilancio', '<path d="M4 5h16M4 10h16M4 16h16M4 19.5h16"/>'],
  ['indici', 'Indici', '<path d="M4 18a8 8 0 1 1 16 0"/><path d="M12 18l4-6"/>'],
  ['conti', 'Conti', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>'],
  ['altro', 'Altro', '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'],
];

function renderMain() {
  shell(`<header class="top"><div class="mast">
      <button id="sync-pill" class="sync local"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18h10a4 4 0 0 0 .6-8A6 6 0 0 0 6.2 9.6 4.2 4.2 0 0 0 7 18z"/></svg></button>
      <div class="name"><span class="nm"><span class="nm-app">The Ledger</span><span class="brand-wide" data-day="full"></span></span><span class="pg" aria-hidden="true"></span></div>
      <button id="lockbtn" aria-label="Blocca" title="Blocca"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="11" width="13" height="9"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/></svg></button></div></header>
    <div class="dateline" id="dateline"><span data-day></span><span class="st" id="sync-txt"></span></div>
    <nav class="tabs" aria-label="Sezioni"><span class="side-brand">The Ledger</span>${TABS.map(([id, label, icon]) => `<button data-tab="${id}" class="${app.tab === id ? 'on' : ''}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${label}</span></button>`).join('')}<div class="side-foot"><span id="side-sync"></span><br><span id="side-last"></span></div></nav>
    <main id="view"></main>`);
  $('.tabs').onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) { app.tab = b.dataset.tab; render(); window.scrollTo(0, 0); } };
  $('#lockbtn').onclick = lockApp;
  $('#sync-pill').onclick = () => { if (app.sync.loggedIn) runSync(true); else { app.tab = 'altro'; render(); } };
  render();
}

// ---------------- Testata bloccata ----------------
// La riga del titolo resta in alto mentre si scorre; quando il titolo della pagina (o la scelta del periodo) esce,
// il suo nome prende il posto di «The Ledger». In Bilancio restano fissi anche i nomi dei prospetti.
function paintHeader() {
  const bar = $('header.top'), root = document.documentElement;
  if (!bar) { root.style.removeProperty('--hb'); return; }
  const cs = getComputedStyle(bar), pinned = cs.position === 'sticky', hb = pinned ? bar.offsetHeight + parseFloat(cs.top) : 0;
  root.style.setProperty('--hb', `${hb}px`);
  const period = $('#view > .pbar'), ref = period || $('#view > .pt'), pg = $('.pg', bar);
  const text = period ? `${TABS.find((t) => t[0] === app.tab)[1]} al ${fdate(periodFor(app.year).to)}` : ref ? ref.textContent : '';
  if (pg.textContent !== text) pg.textContent = text;
  const seg = $('#view > .seg.wide'), under = pinned && !!seg && window.scrollY > 0 && seg.getBoundingClientRect().top <= hb + 1;
  bar.classList.toggle('stuck', pinned && window.scrollY > 8);
  bar.classList.toggle('named', pinned && !!ref && ref.getBoundingClientRect().bottom < hb + 4);
  bar.classList.toggle('under', under);
  if (seg) seg.classList.toggle('stuck', under);
}
window.addEventListener('scroll', paintHeader, { passive: true });
window.addEventListener('resize', paintHeader);
let paintQueued = false;
new MutationObserver(() => { if (!paintQueued) { paintQueued = true; requestAnimationFrame(() => { paintQueued = false; paintHeader(); }); } }).observe($('#root'), { childList: true, subtree: true });

function render() {
  if (!app.ledger) return;
  if (!$('#view')) return renderMain();
  $$('.tabs [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === app.tab));
  $$('[data-day]').forEach((x) => { const d = new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', ...(x.dataset.day ? { year: 'numeric' } : {}) }); x.textContent = d[0].toUpperCase() + d.slice(1); });
  const lastE = app.ledger.entriesSorted().filter((e) => e.source !== 'apertura' && e.date <= today()).pop();
  $('#side-last').innerHTML = lastE ? `Ultimo movimento: <span class="nb">${new Date(lastE.date + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' })}</span>` : '';
  $('#dateline').hidden = ['bilancio', 'indici'].includes(app.tab); // lì al suo posto c'è la scelta del periodo
  // Nuovo contenitore a ogni cambio di vista: elimina i gestori di eventi precedenti.
  const old = $('#view');
  const v = old.cloneNode(false);
  delete v.dataset.bound;
  old.replaceWith(v);
  ({ registra: viewRegistra, movimenti: viewMovimenti, bilancio: viewBilancio, indici: viewIndici, conti: viewConti, altro: viewAltro })[app.tab](v);
  showBackupReminder(v);
  renderStatus();
  publishLiquiditySoon();
}

// Pubblica per The Portfolio la liquidità disponibile per investimenti (record «pub:liquidita», cifrato e sincronizzato).
// The Portfolio la mostra sommando la propria liquidità sul broker, sempre aggiornata.
let pubTimer;
function publishLiquiditySoon() {
  clearTimeout(pubTimer);
  pubTimer = setTimeout(async () => {
    try {
      if (!app.ledger || !app.store.key) return;
      const ic = app.ledger.investibleCash(today(), app.state.cfg.safetyCash || 0);
      const rec = { v: 1, d: ic.asOf, liquidita: ic.liquidita, carte: ic.carte, pending: ic.pending, scorta: ic.scorta };
      const sig = JSON.stringify(rec);
      if (sig === app.pubSig) return;
      if (app.pubSig === undefined) {
        const raw = await app.store.rawGet('pub:liquidita');
        const old = raw && !raw.deleted ? await decryptJSON(app.store.key, raw.iv, raw.ct).catch(() => null) : null;
        if (old && JSON.stringify({ v: old.v, d: old.d, liquidita: old.liquidita, carte: old.carte, pending: old.pending, scorta: old.scorta }) === sig) { app.pubSig = sig; return; }
      }
      await app.store.put('pub:liquidita', { ...rec, at: Date.now() });
      app.pubSig = sig;
      scheduleSync(3000);
    } catch {}
  }, 1500);
}
function showBackupReminder(v) {
  $('#bkrem')?.remove();
  const html = backupReminder();
  if (!html) return;
  v.insertAdjacentHTML('afterbegin', html);
  const el = $('#bkrem');
  $('[data-bk-now]', el).onclick = () => exportBackup();
  $('[data-bk-later]', el).onclick = () => {
    const t = new Date(); t.setHours(24, 0, 0, 0);
    localStorage.setItem(LS_SNOOZE, String(t.getTime()));
    el.remove();
  };
}

// ---------------- Registra ----------------
function banners() {
  let html = '';
  const hasOpening = [...app.state.entries.values()].some((e) => e.source === 'apertura' && !e.deleted);
  if (!hasOpening) html += `<div class="banner info"><div><b>Inserisci la situazione di partenza</b><br><span class="small">Saldi di conti e carte, valore di case, auto, azioni e debiti residui. Serve per lo stato patrimoniale.</span></div><button class="btn sm" data-act="opening">Inizia</button></div>`;
  const open = openPastYears();
  if (open.length) html += `<div class="banner info"><div><b>Esercizio ${open[0]} da chiudere</b><br><span class="small">La chiusura guidata verifica i saldi, aggiorna le valutazioni e blocca l'anno.</span></div><button class="btn sm" data-act="close" data-year="${open[0]}">Chiudi</button></div>`;
  return html;
}

function openPastYears() {
  const first = yearOf(app.ledger.firstDate());
  const cur = new Date().getFullYear();
  const out = [];
  for (let y = first; y < cur; y++) if (!app.ledger.isClosed(y) && app.state.entries.size) out.push(y);
  return out;
}

function bindBanners(v) {
  v.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'opening') openingWizard();
    if (b.dataset.act === 'backup') exportBackup();
    if (b.dataset.act === 'close') closingWizard(Number(b.dataset.year));
  });
}

function viewRegistra(v) {
  const mode = localStorage.getItem(LS_RECEIPT) || (aiReady(app.ai) ? 'ai' : 'local');
  const aiOn = aiReady(app.ai);
  v.innerHTML = `${banners()}
    <h1 class="pt">Nuovo movimento</h1>
    <section class="card quick">
      <label class="sr" for="q">Descrivi il movimento</label>
      <textarea id="q" rows="2" placeholder="Es. «ieri benzina 60 € con carta» o «stipendio 3.200»"></textarea>
      <div class="row">
        <button class="btn primary grow" id="go">Analizza</button>
        <label class="btn cam" title="Foto dello scontrino"><input type="file" accept="image/*" id="photo" hidden><svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg><span>Scontrino</span></label>
      </div>
      <div class="row between"><button class="link" id="stmt">Importa movimenti</button><button class="link" id="manual">Inserimento manuale</button></div>
      <p class="small muted">Lettura ${aiOn ? `con ${esc(PROVIDERS[app.ai.provider].label)}, scontrini con ${mode === 'ai' ? 'AI' : 'OCR locale'}` : 'locale, senza AI'}.</p>
    </section>
    <div id="draft"></div>
    <section><h2 class="sec">Ultime registrazioni</h2><div id="recent">${entryList(app.ledger.entriesSorted().filter((e) => e.source !== 'apertura').slice(-8).reverse())}</div></section>`;
  bindBanners(v);
  const q = $('#q');
  const analyze = async () => {
    const text = q.value.trim();
    if (!text) return;
    const btn = $('#go'); btn.disabled = true; btn.textContent = 'Analizzo…';
    let d;
    try {
      if (aiOn) d = await aiParse(app.ai, { text }, accs(), today());
    } catch (e) { toast('AI non disponibile, uso la lettura locale: ' + e.message, 'err'); }
    if (!d) d = parseText(text, accs(), { defaultPayment: app.state.cfg.defaultPayment || 'carta' });
    if (!d.payId) d.payId = d.kind === 'entrata' ? 'conto' : app.state.cfg.defaultPayment || 'carta';
    btn.disabled = false; btn.textContent = 'Analizza';
    showDraft(draftFromParse(d, text));
  };
  $('#go').onclick = analyze;
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); analyze(); } });
  $('#stmt').onclick = importWizard;
  $('#manual').onclick = () => showDraft({ type: 'spesa', date: today(), payId: app.state.cfg.defaultPayment || 'carta', currency: 'EUR' });
  $('#photo').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const box = $('#draft');
    box.innerHTML = `<section class="card"><p class="muted">Leggo lo scontrino… <span id="prog"></span></p></section>`;
    try {
      const img = await shrinkImage(f);
      let d;
      if (aiOn && mode === 'ai') {
        try { d = await aiParse(app.ai, { image: img }, accs(), today()); }
        catch (err) { toast('AI non disponibile, uso l\'OCR locale: ' + err.message, 'err'); }
      }
      if (!d) {
        const text = await localOCR(img.canvas, (p) => { const el = $('#prog'); if (el) el.textContent = Math.round(p * 100) + '%'; });
        d = parseReceipt(text, accs(), { defaultPayment: app.state.cfg.defaultPayment || 'carta' });
      }
      if (!d.payId) d.payId = app.state.cfg.defaultPayment || 'carta';
      const draft = draftFromParse(d, '');
      draft.thumb = img.dataUrl;
      showDraft(draft);
    } catch (err) { box.innerHTML = ''; toast(err.message, 'err'); }
    e.target.value = '';
  };
  bindEntryList(v);
}

function draftFromParse(d, text) {
  const dr = {
    type: d.kind === 'entrata' ? 'entrata' : 'spesa', date: d.date, desc: d.desc, currency: d.currency || 'EUR',
    amount: d.amount, categoryId: d.categoryId, payId: d.payId, deductible: d.deductible, source: d.source, original: text,
  };
  if (dr.currency !== 'EUR') { dr.fxAmount = d.amount; dr.amount = null; }
  return dr;
}

function showDraft(draft) {
  const box = $('#draft');
  box.innerHTML = '<section class="card draft"></section>';
  draftForm($('.draft', box), draft, () => { box.innerHTML = ''; render(); }, () => { box.innerHTML = ''; });
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------------- Modulo di registrazione ----------------
const DRAFT_TYPES = [['spesa', 'Spesa'], ['entrata', 'Entrata'], ['trasferimento', 'Trasferimento'], ['rata', 'Rata'], ['avanzata', 'Avanzata']];

function draftForm(el, draft, onSaved, onCancel) {
  const d = { lines: [], ...draft };
  const editing = !!d.id;
  const draw = () => {
    const amountField = (name, label, val) => `<label>${label}<input inputmode="decimal" name="${name}" value="${val != null && val !== '' && !isNaN(val) ? String(val).replace('.', ',') : ''}" placeholder="0,00"></label>`;
    const fx = d.currency && d.currency !== 'EUR';
    let body = '';
    if (d.type === 'spesa' || d.type === 'entrata') {
      body = `<div class="grid2">
          <label>Data<input type="date" name="date" value="${d.date}"></label>
          <label>Valuta<select name="currency">${CURRENCIES.map((c) => `<option ${c === (d.currency || 'EUR') ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
        </div>
        ${fx ? `<div class="grid2">${amountField('fxAmount', 'Importo in ' + esc(d.currency), d.fxAmount)}${amountField('fxRate', '1 € = … ' + esc(d.currency), d.fxRate)}</div>
               <p class="small muted" id="fxres"></p>` : amountField('amount', 'Importo (€)', d.amount)}
        <label>Descrizione<input name="desc" value="${esc(d.desc || '')}" maxlength="120"></label>
        <label>${d.type === 'spesa' ? 'Categoria (costo o bene)' : 'Categoria di entrata'}<select name="categoryId">${accountOptions(d.type === 'spesa' ? isCostOrAsset : (a) => a.type === 'income', d.categoryId)}</select></label>
        <label>${d.type === 'spesa' ? 'Pagato con' : 'Incassato su'}<select name="payId">${accountOptions(d.type === 'spesa' ? isPay : (a) => a.group === 'liquidita' || a.group === 'crediti', d.payId)}</select></label>
        ${d.type === 'spesa' ? `<div class="grid2">
          <label>Competenza<select name="spread">${[[0, 'Tutta in questa data'], [3, 'Spalma su 3 mesi'], [6, 'Spalma su 6 mesi'], [12, 'Spalma su 12 mesi'], [24, 'Spalma su 24 mesi']].map(([v, l]) => `<option value="${v}" ${Number(d.spread || 0) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" name="deductible" ${d.deductible ? 'checked' : ''}> Detraibile (730)</label></div>` : ''}`;
    } else if (d.type === 'trasferimento') {
      body = `<label>Data<input type="date" name="date" value="${d.date}"></label>
        ${amountField('amount', 'Importo (€)', d.amount)}
        <label>Da<select name="fromId">${accountOptions(isBS, d.fromId || 'conto')}</select></label>
        <label>A<select name="toId">${accountOptions(isBS, d.toId || 'carta')}</select></label>
        <label>Descrizione<input name="desc" value="${esc(d.desc || '')}" placeholder="Es. saldo carta, prelievo, acquisto azioni"></label>
        <p class="small muted">Per spostamenti tra i tuoi conti e beni: saldo della carta di credito, prelievo di contanti, acquisto o vendita di titoli. Non sono costi né entrate.</p>`;
    } else if (d.type === 'rata') {
      body = `<label>Data<input type="date" name="date" value="${d.date}"></label>
        <label>Finanziamento<select name="debtId">${accountOptions((a) => a.group === 'debiti_lungo', d.debtId, { empty: true })}</select></label>
        <div class="grid2">${amountField('capital', 'Quota capitale (€)', d.capital)}${amountField('interest', 'Quota interessi (€)', d.interest)}</div>
        <label>Pagata da<select name="payId">${accountOptions((a) => a.group === 'liquidita', d.payId && (app.ledger.account(d.payId) || {}).group === 'liquidita' ? d.payId : 'conto')}</select></label>
        <label>Descrizione<input name="desc" value="${esc(d.desc || '')}" placeholder="Es. rata mutuo novembre"></label>
        <p class="small muted">La quota capitale riduce il debito (stato patrimoniale), gli interessi sono un costo (conto economico). Le trovi nel piano di ammortamento della banca.</p>`;
    } else {
      const lines = d.lines.length ? d.lines : [{ acc: '', d: '', c: '' }, { acc: '', d: '', c: '' }];
      d.lines = lines;
      body = `<div class="grid2"><label>Data<input type="date" name="date" value="${d.date}"></label><label>Descrizione<input name="desc" value="${esc(d.desc || '')}"></label></div>
        <table class="lines"><thead><tr><th>Conto</th><th>Dare</th><th>Avere</th><th></th></tr></thead><tbody>
        ${lines.map((l, i) => `<tr data-i="${i}"><td><select data-f="acc">${accountOptions(() => true, l.acc, { empty: true })}</select></td>
          <td><input inputmode="decimal" data-f="d" value="${l.d !== '' && l.d != null ? String(l.d).replace('.', ',') : ''}"></td>
          <td><input inputmode="decimal" data-f="c" value="${l.c !== '' && l.c != null ? String(l.c).replace('.', ',') : ''}"></td>
          <td><button class="icon-btn" data-del="${i}" aria-label="Rimuovi riga">✕</button></td></tr>`).join('')}
        </tbody></table>
        <div class="row between"><button class="link" data-addline>+ Aggiungi riga</button><span class="small" id="bal"></span></div>`;
    }
    el.innerHTML = `<div class="row between"><h3>${editing ? 'Modifica registrazione' : 'Conferma registrazione'}</h3>${d.thumb ? `<img class="thumb" src="${d.thumb}" alt="Scontrino">` : ''}</div>
      ${d.original ? `<p class="small muted">«${esc(d.original)}»</p>` : ''}
      <div class="seg">${DRAFT_TYPES.map(([k, l]) => `<button data-type="${k}" class="${d.type === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <form class="form">${body}
        <div class="actions">${editing ? '<button type="button" class="btn danger" data-delete>Elimina</button>' : ''}<span class="grow"></span>
        <button type="button" class="btn" data-cancel>Annulla</button><button type="submit" class="btn primary">Salva</button></div></form>`;
    updateFx(); updateBal();
  };
  const read = () => {
    const f = $('form', el);
    for (const inp of $$('input[name],select[name]', f)) d[inp.name] = inp.type === 'checkbox' ? inp.checked : inp.value;
    if (d.type === 'avanzata') {
      d.lines = $$('tbody tr', f).map((tr) => ({ acc: $('[data-f=acc]', tr).value, d: $('[data-f=d]', tr).value, c: $('[data-f=c]', tr).value }));
    }
  };
  const updateFx = () => {
    const r = $('#fxres', el);
    if (!r) return;
    const a = parseAmount($('[name=fxAmount]', el).value), k = parseAmount($('[name=fxRate]', el).value);
    r.textContent = a > 0 && k > 0 ? `= ${eur(toCents(a / k))} al cambio indicato` : 'Inserisci il cambio del giorno (lo trovi sull\'estratto conto o su bancaditalia.it).';
  };
  const updateBal = () => {
    const b = $('#bal', el);
    if (!b) return;
    let s = 0;
    for (const tr of $$('tbody tr', el)) s += toCents(parseAmount($('[data-f=d]', tr).value) || 0) - toCents(parseAmount($('[data-f=c]', tr).value) || 0);
    b.textContent = s === 0 ? 'Quadra ✓' : `Differenza ${eur(s)}`;
    b.className = 'small ' + (s === 0 ? 'ok' : 'bad');
  };
  el.addEventListener('input', (e) => { if (e.target.name === 'fxAmount' || e.target.name === 'fxRate') updateFx(); if (e.target.dataset.f) updateBal(); });
  el.addEventListener('change', (e) => { if (e.target.name === 'currency') { read(); draw(); } });
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-type]');
    if (t) { read(); d.type = t.dataset.type; draw(); return; }
    if (e.target.closest('[data-cancel]')) return onCancel();
    if (e.target.closest('[data-addline]')) { read(); d.lines.push({ acc: '', d: '', c: '' }); draw(); return; }
    const del = e.target.closest('[data-del]');
    if (del) { read(); d.lines.splice(Number(del.dataset.del), 1); draw(); return; }
    if (e.target.closest('[data-delete]')) {
      if (!app.ledger.canEditDate(d.date)) return toast(`L'esercizio ${yearOf(d.date)} è chiuso`, 'err');
      if (await confirmBox('Elimina registrazione', 'Vuoi eliminare questa registrazione?', 'Elimina', true)) { await removeEntry(d.id); toast('Eliminata'); onSaved(); }
    }
  });
  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    read();
    try {
      const entry = await buildEntry(d);
      if (!entry) return;
      await persistEntry(entry);
      toast('Registrato');
      onSaved(entry);
    } catch (err) { toast(err.message, 'err'); }
  });
  draw();
}

async function buildEntry(d) {
  const id = d.id || uid();
  const C = (v) => { const n = parseAmount(v); if (!(n > 0)) throw new Error('Importo non valido'); return toCents(n); };
  let lines, extra = {};
  const form = { type: d.type };
  if (d.type === 'spesa' || d.type === 'entrata') {
    let amount;
    if (d.currency && d.currency !== 'EUR') {
      const a = parseAmount(d.fxAmount), k = parseAmount(d.fxRate);
      if (!(a > 0) || !(k > 0)) throw new Error('Indica importo in valuta e cambio');
      amount = toCents(a / k);
      extra.fx = { cur: d.currency, amount: a, rate: k };
    } else amount = C(d.amount);
    if (!d.categoryId || !d.payId) throw new Error('Scegli categoria e conto');
    if (d.type === 'spesa') {
      lines = expense(amount, d.categoryId, d.payId);
      if (Number(d.spread) > 1) extra.spread = { months: Number(d.spread) };
      extra.deductible = !!d.deductible;
      const cat = app.ledger.account(d.categoryId);
      const threshold = toCents(app.state.cfg.durableThreshold || 500);
      const durableCat = DURABLE_CATS.includes(cat.id) || (cat.group === 'costi' && !cat.fixed && !NEVER_DURABLE.includes(cat.id));
      if (!d.id && cat.type === 'expense' && amount >= threshold && !Number(d.spread) && (durableCat || cat.fixed)) {
        const choice = await durablePrompt(d, amount, durableCat);
        if (choice === null) return null;
        if (choice && choice.asset) { lines = expense(amount, choice.asset, d.payId); d.categoryId = choice.asset; }
        if (choice && choice.spread) extra.spread = { months: choice.spread };
      }
    } else lines = income(amount, d.categoryId, d.payId);
    Object.assign(form, { categoryId: d.categoryId, payId: d.payId, currency: d.currency || 'EUR' });
  } else if (d.type === 'trasferimento') {
    if (d.fromId === d.toId) throw new Error('Origine e destinazione coincidono');
    lines = transfer(C(d.amount), d.fromId, d.toId);
    Object.assign(form, { fromId: d.fromId, toId: d.toId });
  } else if (d.type === 'rata') {
    if (!d.debtId) throw new Error('Scegli il finanziamento (aggiungilo in Conti se manca)');
    const cap = parseAmount(d.capital) > 0 ? toCents(parseAmount(d.capital)) : 0;
    const int = parseAmount(d.interest) > 0 ? toCents(parseAmount(d.interest)) : 0;
    if (!cap && !int) throw new Error('Inserisci almeno una quota');
    lines = installment(cap, int, d.debtId, d.payId);
    Object.assign(form, { debtId: d.debtId, payId: d.payId });
  } else {
    lines = d.lines.filter((l) => l.acc).map((l) => ({ acc: l.acc, d: toCents(parseAmount(l.d) || 0), c: toCents(parseAmount(l.c) || 0) }));
  }
  const entry = makeEntry({ id, date: d.date, desc: (d.desc || '').trim() || accName(d.categoryId || d.toId || d.debtId || ''), lines, source: d.source || 'manuale', ...extra });
  entry.form = form;
  if (d.created) entry.created = d.created; else entry.created = Date.now();
  if (d.original) entry.original = d.original;
  const errs = validateEntry(entry, app.ledger);
  if (errs.some((x) => x.includes('chiuso'))) {
    const ok = await confirmBox(`Esercizio ${yearOf(entry.date)} chiuso`, `L'anno ${yearOf(entry.date)} è chiuso e non si modifica. Puoi registrare questo movimento oggi come <b>sopravvenienza</b> (rettifica di un anno passato), come si fa in azienda. In alternativa riapri l'esercizio da <i>Altro → Esercizi</i>.`, 'Registra come sopravvenienza');
    if (!ok) return null;
    const orig = entry.date;
    entry.date = today();
    entry.desc = `Rettifica ${yearOf(orig)}: ${entry.desc}`;
    entry.lines = entry.lines.map((l) => {
      const a = app.ledger.account(l.acc);
      if (a.type === 'expense') return { ...l, acc: 'e_sopr' };
      if (a.type === 'income') return { ...l, acc: 'r_sopr' };
      return l;
    });
    entry.tags = [...(entry.tags || []), 'rettifica:' + orig];
    if (entry.form.categoryId) entry.form.categoryId = entry.form.type === 'spesa' ? 'e_sopr' : 'r_sopr';
    const errs2 = validateEntry(entry, app.ledger);
    if (errs2.length) throw new Error(errs2.join(' · '));
    return entry;
  }
  if (errs.length) throw new Error(errs.join(' · '));
  return entry;
}

// Spesa sopra soglia: costo del mese, costo da ripartire o bene durevole da ammortizzare?
const DURABLE_CATS = ['e_tech', 'e_arredo', 'e_manut', 'e_altro', 'e_sport', 'e_svago'];
const NEVER_DURABLE = ['e_ired_imp', 'e_ired_sp', 'e_pers', 'e_alim', 'e_rist', 'e_carb', 'e_trasp', 'e_viaggi', 'e_regali', 'e_salute', 'e_figli', 'e_abbigl', 'e_animali', 'e_automan'];
function durablePrompt(d, amount, allowAsset) {
  return new Promise((res) => {
    const assetPart = allowAsset ? `<p>Se è qualcosa che userai per più anni (computer, elettrodomestico, mobili), conviene registrarlo come <b>bene</b>: entra nello stato patrimoniale e il costo si ripartisce negli anni con l'ammortamento, invece di pesare tutto su questo mese.</p>
      <form class="form" id="dur">
        <label>Nome del bene<input name="name" value="${esc(d.desc || '')}"></label>
        <div class="grid2"><label>Tipo<select name="group"><option value="beni">Bene durevole</option><option value="veicoli">Veicolo</option><option value="immobili">Immobile</option></select></label>
        <label>Vita utile (anni)<input name="years" inputmode="numeric" value="5"></label></div>
      </form>` : '';
    const m = modal(allowAsset ? 'Spesa o bene durevole?' : 'Di competenza di più mesi?', `<p>Hai registrato <b>${eur(amount)}</b>.</p>
      ${assetPart}
      <p>${allowAsset ? 'Oppure, se' : 'Se'} copre un periodo (assicurazione annuale, bollo, abbonamento annuo), puoi <b>spalmarlo su 12 mesi</b>: così il conto economico di questo mese non risulta falsato.</p>
      <div class="actions wrap"><button class="btn" data-cost>Tutta in questa data</button><button class="btn" data-spread>Spalma su 12 mesi</button>${allowAsset ? '<button class="btn primary" data-asset>Registra come bene</button>' : ''}</div>`);
    m.el.addEventListener('click', async (e) => {
      if (e.target.closest('[data-cost]')) { m.close(); res(false); }
      if (e.target.closest('[data-spread]')) { m.close(); res({ spread: 12 }); }
      if (e.target.closest('[data-asset]')) {
        const f = $('#dur', m.el);
        const years = Number(f.years.value) || 0;
        const acc = { id: 'a_' + uid().slice(0, 8), code: '', name: f.name.value.trim() || 'Bene', type: 'asset', group: f.group.value };
        if (years > 0) acc.depr = { years };
        await persistAccount(acc);
        m.close(); res({ asset: acc.id });
      }
    });
    const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); res(null); } });
    obs.observe(document.body, { childList: true });
  });
}

// ---------------- Elenco movimenti ----------------
function entrySummary(e) {
  let inc = 0, exp = 0, other = 0;
  for (const l of e.lines) {
    const a = app.ledger.account(l.acc);
    if (!a) continue;
    if (a.type === 'income') inc += (l.c || 0) - (l.d || 0);
    else if (a.type === 'expense') exp += (l.d || 0) - (l.c || 0);
    else other += l.d || 0;
  }
  const kind = e.source === 'apertura' ? 'apertura' : inc && !exp ? 'in' : exp ? 'out' : 'move';
  const isAssetBuy = !inc && !exp && e.form && e.form.type === 'spesa';
  const amount = kind === 'in' ? inc : kind === 'out' ? exp : other;
  const main = e.form && (e.form.categoryId || e.form.toId || e.form.debtId);
  const label = e.source === 'apertura' ? 'Saldi di apertura' : main ? accName(main) : e.lines.map((l) => accName(l.acc)).slice(0, 2).join(' / ');
  return { kind: isAssetBuy ? 'asset' : kind, amount, label };
}

const dayLabel = (d) => new Date(d + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', ...(yearOf(d) === new Date().getFullYear() ? {} : { year: 'numeric' }) });
function entryList(list) {
  if (!list.length) return '<p class="muted empty">Nessuna registrazione.</p>';
  let html = '<ul class="entries">', lastDate = '';
  for (const e of list) {
    if (e.date !== lastDate) { html += `<li class="day">${dayLabel(e.date)}</li>`; lastDate = e.date; }
    const s = entrySummary(e);
    const sign = s.kind === 'in' ? '+' : '';
    const fx = e.fx ? `<span class="small muted"> · ${fmtDec(e.fx.amount)} ${esc(e.fx.cur)}</span>` : '';
    html += `<li class="entry" data-entry="${e.id}"><div class="e-main"><span class="e-desc">${esc(e.desc)}</span><span class="e-cat small muted">${esc(s.label)}${e.spread ? ' · su ' + e.spread.months + ' mesi' : ''}${e.deductible ? ' · 730' : ''}${app.ledger.isClosed(yearOf(e.date)) ? ' · chiuso' : ''}</span></div>
      <div class="e-amt ${s.kind}">${sign}${eur(s.kind === 'out' ? -s.amount : s.amount)}${fx}</div></li>`;
  }
  return html + '</ul>';
}

function bindEntryList(v) {
  v.addEventListener('click', (ev) => {
    const li = ev.target.closest('[data-entry]');
    if (!li) return;
    const e = app.state.entries.get(li.dataset.entry);
    if (e) editEntry(e);
  });
}

function editEntry(e) {
  const d = { id: e.id, date: e.date, desc: e.desc, source: e.source, created: e.created, original: e.original };
  const f = e.form || {};
  const firstD = (pred) => (e.lines.find((l) => l.d && pred(app.ledger.account(l.acc))) || {});
  if (f.type === 'spesa' || f.type === 'entrata') {
    Object.assign(d, { type: f.type, categoryId: f.categoryId, payId: f.payId, deductible: e.deductible, spread: e.spread ? e.spread.months : 0 });
    const amt = e.lines[0].d || e.lines[0].c;
    if (e.fx) Object.assign(d, { currency: e.fx.cur, fxAmount: e.fx.amount, fxRate: e.fx.rate });
    else Object.assign(d, { currency: 'EUR', amount: amt / 100 });
  } else if (f.type === 'trasferimento') {
    Object.assign(d, { type: 'trasferimento', fromId: f.fromId, toId: f.toId, amount: e.lines[0].d / 100 });
  } else if (f.type === 'rata') {
    const cap = firstD((a) => a.group === 'debiti_lungo').d || 0;
    const int = firstD((a) => a.type === 'expense').d || 0;
    Object.assign(d, { type: 'rata', debtId: f.debtId, payId: f.payId, capital: cap / 100, interest: int / 100 });
  } else {
    Object.assign(d, { type: 'avanzata', lines: e.lines.map((l) => ({ acc: l.acc, d: l.d ? l.d / 100 : '', c: l.c ? l.c / 100 : '' })) });
  }
  const m = modal('Registrazione', '<div class="draft"></div>', { wide: true });
  if (!app.ledger.canEditDate(e.date)) {
    m.el.innerHTML = `<p class="banner info">L'esercizio ${yearOf(e.date)} è chiuso: la registrazione è in sola lettura. Per correggerla registra una rettifica nell'anno in corso o riapri l'esercizio.</p>
      ${e.lines.map((l) => `<div class="row between"><span>${esc(accName(l.acc))}</span><span>${l.d ? 'Dare ' + eur(l.d) : 'Avere ' + eur(l.c)}</span></div>`).join('')}`;
    return;
  }
  draftForm($('.draft', m.el), d, () => { m.close(); render(); }, m.close);
}

function viewMovimenti(v) {
  const F = app.filter;
  const years = yearsRange();
  let list = app.ledger.entriesSorted().reverse().filter((e) => yearOf(e.date) === Number(F.year));
  if (F.month) list = list.filter((e) => Number(e.date.slice(5, 7)) === Number(F.month));
  if (F.acc) list = list.filter((e) => e.lines.some((l) => l.acc === F.acc));
  if (F.deductible) list = list.filter((e) => e.deductible);
  if (F.q) { const q = F.q.toLowerCase(); list = list.filter((e) => (e.desc || '').toLowerCase().includes(q) || e.lines.some((l) => accName(l.acc).toLowerCase().includes(q))); }
  const totIn = list.reduce((s, e) => s + (entrySummary(e).kind === 'in' ? entrySummary(e).amount : 0), 0);
  const totOut = list.reduce((s, e) => s + (entrySummary(e).kind === 'out' ? entrySummary(e).amount : 0), 0);
  const nf = (F.month ? 1 : 0) + (F.acc ? 1 : 0) + (F.deductible ? 1 : 0) + (Number(F.year) !== new Date().getFullYear() ? 1 : 0);
  const sumF = [F.month ? `${MESI[Number(F.month) - 1].toLowerCase()} ${F.year}` : String(F.year), F.acc ? accName(F.acc) : '', F.deductible ? 'solo 730' : ''].filter(Boolean).join(', ');
  v.innerHTML = `<h1 class="pt">Movimenti</h1>
    <section class="stats"><div><div class="lbl">Entrate</div><div class="v in">${num(totIn)}</div></div><div><div class="lbl">Uscite</div><div class="v">${num(-totOut)}</div></div><div><div class="lbl">Differenza</div><div class="v">${num(totIn - totOut)}</div></div></section>
    <section class="mbar">
      <div class="mbar-row"><input id="fq" type="search" placeholder="Cerca" aria-label="Cerca" value="${esc(F.q)}"><button class="fbtn ${app.filtOpen ? 'on' : ''}" id="fopen" aria-expanded="${!!app.filtOpen}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4"/></svg>Filtri${nf ? `<b>${nf}</b>` : ''}</button></div>
      <div class="fpanel" ${app.filtOpen ? '' : 'hidden'}><div class="grid2">
        <label>Anno<select id="fy">${years.map((y) => `<option ${y === Number(F.year) ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
        <label>Mese<select id="fm"><option value="">Tutti i mesi</option>${MESI.map((m, i) => `<option value="${i + 1}" ${Number(F.month) === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></label></div>
        <label>Conto o categoria<select id="fa">${accountOptions(() => true, F.acc, { empty: 'Tutti i conti' })}</select></label>
        <div class="row between"><label class="check"><input type="checkbox" id="fd" ${F.deductible ? 'checked' : ''}>Solo spese per il 730</label>${nf ? '<button class="link" id="freset">Azzera</button>' : ''}</div></div>
      <div class="mbar-sum small"><span>${esc(sumF)}: ${list.length} moviment${list.length === 1 ? 'o' : 'i'}</span><button class="link small" id="csv">Esporta CSV</button></div>
    </section>
    <section id="list">${entryList(list)}</section>`;
  $('#fopen').onclick = () => { app.filtOpen = !app.filtOpen; viewMovimenti(v); };
  if ($('#freset')) $('#freset').onclick = () => { Object.assign(F, { year: new Date().getFullYear(), month: '', acc: '', deductible: false }); viewMovimenti(v); };
  const set = (k, val) => { F[k] = val; viewMovimenti(v); };
  $('#fy').onchange = (e) => set('year', e.target.value);
  $('#fm').onchange = (e) => set('month', e.target.value);
  $('#fa').onchange = (e) => set('acc', e.target.value);
  $('#fd').onchange = (e) => set('deductible', e.target.checked);
  let t; $('#fq').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { F.q = e.target.value; const pos = e.target.selectionStart; viewMovimenti(v); const n = $('#fq'); n.focus(); n.setSelectionRange(pos, pos); }, 250); };
  $('#csv').onclick = () => exportCSV(list);
  if (!v.dataset.bound) { bindEntryList(v); v.dataset.bound = '1'; }
}

function yearsRange() {
  const first = yearOf(app.ledger.firstDate());
  const cur = new Date().getFullYear();
  const out = [];
  for (let y = cur; y >= Math.min(first, cur); y--) out.push(y);
  return out;
}

// ---------------- Bilancio ----------------
function periodFor(year) {
  const cur = new Date().getFullYear();
  const asOf = app.asOf && yearOf(app.asOf) === year ? app.asOf : year === cur ? today() : `${year}-12-31`;
  return { from: `${year}-01-01`, to: asOf };
}
function prevPeriod(p) {
  const y = yearOf(p.from) - 1;
  const md = p.to.slice(5);
  const to = md === '02-29' ? `${y}-02-28` : `${y}-${md}`;
  return { from: `${y}-01-01`, to };
}

// Scelta di esercizio, data e confronto: comune a Bilancio e Indici.
function periodControls(v, again) {
  const years = yearsRange();
  if (!years.includes(app.year)) app.year = years[0];
  const p = periodFor(app.year);
  const pp = prevPeriod(p);
  const hasPrev = app.ledger.firstDate() <= pp.to && app.compare;
  const closed = app.ledger.isClosed(app.year);
  const note = closed ? 'Esercizio chiuso.' : p.to === `${app.year}-12-31` ? 'Situazione di fine anno.' : `Situazione al ${fdate(p.to)}, come se fosse il giorno di chiusura: ammortamenti e quote di competenza maturati fino a questa data.`;
  const html = `<section class="pbar" title="${esc(note)}">
      <select id="by" aria-label="Esercizio" class="yr">${years.map((y) => `<option value="${y}" ${y === app.year ? 'selected' : ''}>${y}${app.ledger.isClosed(y) ? ' (chiuso)' : ''}</option>`).join('')}</select>
      <span class="pbar-al">al</span>
      <input type="date" id="bd" aria-label="Situazione al" value="${p.to}" min="${p.from}" max="${app.year}-12-31">
      <label class="chip-check"><input type="checkbox" id="bc" ${app.compare ? 'checked' : ''}><span>vs ${app.year - 1}</span></label>
    </section>`;
  const bind = () => {
    $('#by').onchange = (e) => { app.year = Number(e.target.value.slice(0, 4)); app.asOf = null; again(); };
    $('#bd').onchange = (e) => { app.asOf = e.target.value || null; again(); };
    $('#bc').onchange = (e) => { app.compare = e.target.checked; again(); };
  };
  return { p, pp: hasPrev ? pp : null, html, bind };
}

function viewIndici(v) {
  const { p, pp, html, bind } = periodControls(v, () => viewIndici(v));
  v.innerHTML = `${html}<section id="ind"></section>`;
  bind();
  repInd($('#ind'), p, pp);
}

function viewBilancio(v) {
  const { p, pp, html, bind } = periodControls(v, () => viewBilancio(v));
  if (app.report === 'ind') app.report = 'ce';
  const R = [['ce', 'Economico'], ['sp', 'Patrimoniale'], ['rf', 'Rendiconto'], ['mesi', 'Mesi']];
  const scorta = app.state.cfg.safetyCash || 0;
  const ic = scorta ? app.ledger.investibleCash(p.to, scorta) : null;
  v.innerHTML = `${html}
    <div class="seg wide">${R.map(([k, l]) => `<button data-r="${k}" class="${app.report === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div id="rhero"></div>
    ${ic ? `<button class="inv-line ${ic.investibile < 0 ? 'neg' : ''}" id="invline"><span>Liquidità disponibile per investimenti finanziari</span><b>${eur(ic.investibile)}</b>${ICON_INFO}</button>` : ''}
    <section id="rep" class="report"></section>`;
  bind();
  $('.seg.wide').onclick = (e) => { const b = e.target.closest('[data-r]'); if (!b) return;
    const fixed = $('.seg.wide').classList.contains('stuck');
    app.report = b.dataset.r; viewBilancio(v);
    // Se i nomi dei prospetti erano bloccati, il nuovo prospetto parte dall'inizio, appena sotto.
    if (fixed) { paintHeader(); window.scrollTo(0, $('#rhero').getBoundingClientRect().top + window.scrollY - $('header.top').getBoundingClientRect().bottom - $('.seg.wide').offsetHeight); }
  };
  if ($('#invline')) $('#invline').onclick = () => {
    const r = app.ledger.ratios(p.from, p.to, { ke: (app.state.cfg.ke ?? 12) / 100, scorta }).find((x) => x.key === 'investibile');
    if (r) howModal(r, null, p, null);
  };
  const rep = $('#rep');
  const draw = () => { $('#rhero').innerHTML = ({ ce: repCE, sp: repSP, rf: repRF, mesi: repMesi })[app.report](rep, p, pp) || ''; };
  draw();
  rep.onclick = (e) => {
    const t = e.target.closest('[data-toggle]');
    if (t) { const k = t.dataset.toggle; if (app.open.has(k)) app.open.delete(k); else app.open.add(k); app.expandAll = false; return draw(); }
    if (e.target.closest('[data-expandall]')) { app.expandAll = !app.expandAll; if (!app.expandAll) app.open.clear(); return draw(); }
    const w = e.target.closest('[data-view]');
    if (w) { localStorage.setItem('bp.ceView', w.dataset.view); return draw(); }
    const m = e.target.closest('[data-schema]');
    if (m) { app.schema = m.dataset.schema; return draw(); }
    const a = e.target.closest('[data-acc]');
    if (a) { Object.assign(app.filter, { year: app.year, month: '', acc: a.dataset.acc, q: '', deductible: false }); app.tab = 'movimenti'; render(); }
  };
}

const cols = (cur, prev, has) => `<td class="num">${num(cur)}</td>${has ? `<td class="num muted">${num(prev)}</td>` : ''}`;
const cols0 = (cur, prev, has) => `<td class="num">${fmtN(cur / 100, 0)}</td>${has ? `<td class="num muted">${fmtN(prev / 100, 0)}</td>` : ''}`;
function head(p, pp, label = '') {
  return `<thead><tr><th>${label || (pp ? 'euro' : '')}</th><th class="num">${pp ? yearOf(p.to) : 'euro'}</th>${pp ? `<th class="num">${yearOf(pp.to)}</th>` : ''}</tr></thead>`;
}
const ICON_INFO = '<svg class="ico-i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.8v.1"/></svg>';

// Testata di un prospetto: la cifra che conta, in grande, con una frase che la spiega.
function hero(label, cents, text = '') {
  const v = fmtN(cents / 100, 0, '()', ' €');
  return `<section class="hero"><div class="lbl">${label}</div><h1 class="big ${v.length > 10 ? 'long' : ''}">${v}</h1>${text ? `<p>${text}</p>` : ''}</section>`;
}
const schemaLink = () => (app.schema === 'cee' ? '<button class="link" data-schema="ricl">Riclassificato</button>' : '<button class="link" data-schema="cee">Civilistico</button>');
const expandLink = () => `<button class="link" data-expandall>${app.expandAll ? 'Comprimi tutto' : 'Espandi tutto'}</button>`;
const repHead = (title, right = '') => `<div class="rh"><h2>${title}</h2>${right}</div>`;

// L'indicatore «si apre» resta attaccato all'ultima parola, così non va mai a capo da solo.
const chevLabel = (label) => { const w = label.split(' '), last = w.pop(); return `${esc(w.join(' '))}${w.length ? ' ' : ''}<span class="nb">${esc(last)}<span class="chev" aria-hidden="true"></span></span>`; };
// Voce di riepilogo apribile: mostra il totale e, se aperta, i conti che la compongono.
function voceRows(key, label, cur, prev, has, rowsCur, rowsPrev, sign = 1, cls = '') {
  if (!cur && !prev) return '';
  const open = app.expandAll || app.open.has(key);
  return `<tr class="voce ${cls} ${open ? 'open' : ''}" data-toggle="${key}"><td>${chevLabel(label)}${has ? pctChange(cur, prev) : ''}</td>${cols(sign * cur, sign * prev, has)}</tr>` +
    (open ? subRows(has, rowsCur, rowsPrev, sign).map((r) => `<tr class="acc sub ${r.attr ? '' : 'plain'}" ${r.attr}><td>${r.name}</td>${cols(r.cur, r.prev, has)}</tr>`).join('') : '');
}
function subRows(has, rowsCur, rowsPrev, sign = 1) {
  const amt = (rows, id) => ((rows || []).find((r) => r.acc.id === id) || { amount: 0 }).amount;
  const names = new Map([...(rowsPrev || []), ...rowsCur].map((r) => [r.acc.id, r.acc.name + (r.estimated ? ' · stimata' : '')]));
  const ids = [...new Set([...rowsCur.map((r) => r.acc.id), ...(rowsPrev || []).map((r) => r.acc.id)])].sort((a, b) => Math.abs(amt(rowsCur, b)) - Math.abs(amt(rowsCur, a)));
  return ids.map((id) => ({ name: esc(names.get(id) || accName(id)), attr: app.state.accounts.get(id) ? `data-acc="${id}"` : '', cur: sign * amt(rowsCur, id), prev: sign * amt(rowsPrev, id) }));
}

// ---- Tabella a cascata ----
// Ogni riga è { t: 'flow' (si somma al progressivo) | 'grp' (totale di un gruppo, seguito dalle sue voci) | 'res' (risultato), cur, … }.
// La barra di una voce parte da dove finisce quella sopra.
function cascadeCells(items) {
  let run = 0; const pos = [0];
  for (const it of items) {
    if (it.t === 'res') { it.a = 0; it.b = it.cur; run = it.cur; }
    else if (it.t === 'grp') { it.a = run; it.b = run + it.cur; }
    else { it.a = run; it.b = run + it.cur; run = it.b; }
    pos.push(it.a, it.b);
  }
  let lo = Math.min(...pos), hi = Math.max(...pos);
  if (hi === lo) hi = lo + 1;
  const raw = (hi - lo) / 2, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [5, 2.5, 2, 1].map((m) => m * mag).find((s) => s <= raw) || mag;
  if (lo < 0) lo -= (hi - lo) * 0.02;
  const X = (v) => (((v - lo) / (hi - lo)) * 100).toFixed(2) + '%';
  const ticks = []; for (let v = 0; v <= hi; v += step) ticks.push(v);
  const grid = ticks.map((v) => `<i class="g ${v ? '' : 'z'}" style="left:${X(v)}"></i>`).join('');
  const tick = (v) => (v === 0 ? '0' : step >= 100000 ? group(String(v / 100000).replace('.', ',')) + ' mila' : fmtN(v / 100, 0));
  // In testa solo lo zero e l'ultima tacca che ci sta: di più, su iPhone, si sovrapporrebbero.
  const lastT = [...ticks].reverse().find((v) => (v - lo) / (hi - lo) <= 0.86) || 0;
  const headCell = `<th class="wf"><div class="wfi"><i class="tk ${lo < 0 ? '' : 'z'}" style="left:${X(0)}">0</i>${lastT ? `<i class="tk" style="left:${X(lastT)}">${tick(lastT)}</i>` : ''}</div></th>`;
  const cell = (it) => {
    const l = Math.min(it.a, it.b), w = Math.abs(it.b - it.a);
    const cls = it.t === 'res' ? '' : it.t === 'grp' ? 'grp' : it.first ? '' : it.cur < 0 ? 'out' : 'add';
    return `<td class="wf"><div class="wfi" aria-hidden="true">${grid}${w ? `<i class="b ${cls}" style="left:${X(l)};width:${((w / (hi - lo)) * 100).toFixed(2)}%"></i>` : ''}</div></td>`;
  };
  const pass = () => `<td class="wf"><div class="wfi" aria-hidden="true">${grid}</div></td>`;
  return { headCell, cell, pass };
}
const ceView = () => (localStorage.getItem('bp.ceView') === 'cascata' ? 'cascata' : 'pct');

// Conto economico riclassificato a margini: EBITDA, EBIT, EBT, EAT, autofinanziamento.
// Due viste della stessa tabella: incidenza % sui ricavi oppure cascata dai ricavi all'EAT.
function repCERicl(el, p, pp) {
  const c = app.ledger.incomeStatementRicl(p.from, p.to);
  const o = pp ? app.ledger.incomeStatementRicl(pp.from, pp.to) : null;
  const has = !!o, casc = ceView() === 'cascata';
  const items = [];
  const flow = (key, label, cur, prev, sign, extra = {}) => { if (cur.total || (prev && prev.total)) items.push({ t: 'flow', key: 'rc:' + key, label, sign, cur: sign * cur.total, prev: prev ? sign * prev.total : 0, rc: cur.rows, rp: prev ? prev.rows : [], ...extra }); };
  const res = (label, cur, prev, final) => items.push({ t: 'res', label, cur, prev: prev || 0, final });
  flow('ric', 'Ricavi totali', c.ric, o && o.ric, 1, { first: true });
  if (c.costi.total || (o && o.costi.total)) items.push({ t: 'grp', label: 'Costi totali', cur: -c.costi.total, prev: o ? -o.costi.total : 0 });
  const zero = { total: 0, rows: [] };
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const NOMI = { B6: 'Acquisti di beni', B7: 'Servizi', B8: 'Affitti e noleggi', B14: 'Oneri diversi' };
  const keys = [...new Set([...c.voci, ...(o ? o.voci : [])].map((v) => v.key))];
  for (const k of keys) {
    const v = c.voci.find((x) => x.key === k), ov = o && o.voci.find((x) => x.key === k);
    flow(k, NOMI[k] || cap((v || ov).label), v || zero, ov || (o ? zero : null), -1, { child: true });
  }
  res('EBITDA', c.ebitda, o && o.ebitda);
  flow('amm', 'Ammortamenti e svalutazioni', c.amm, o && o.amm, -1);
  res('EBIT', c.ebit, o && o.ebit);
  flow('patr', 'Gestione degli investimenti', c.patr, o && o.patr, 1);
  flow('fin', 'Oneri finanziari', c.oneri, o && o.oneri, -1);
  flow('rett', 'Rettifiche di valore', c.rett, o && o.rett, 1);
  flow('nonric', 'Componenti non ricorrenti', c.nonric, o && o.nonric, 1);
  res('EBT', c.ebt, o && o.ebt);
  flow('imp', 'Imposte sul reddito', c.imp, o && o.imp, -1);
  res('EAT', c.netto, o && o.netto, true);
  const W = cascadeCells(items);
  const cc = casc && has ? cols0 : cols; // cascata e confronto insieme: euro interi, altrimenti su iPhone non ci stanno
  // Incidenza sui ricavi: i costi si leggono come quota (20,4), non come numero negativo.
  const pc = (v, cost) => `<td class="num pc">${c.ric.total > 0 ? fmtN(((cost ? -v : v) / c.ric.total) * 100, 1) : '—'}</td>`;
  const body = items.map((it, i) => {
    const mid = casc ? W.cell(it) : pc(it.cur, it.t === 'grp' || (it.t === 'flow' && it.sign < 0));
    if (it.t === 'res') return `<tr class="${it.final ? 'f' : 'r'}"><td>${it.label}</td>${mid}${cc(it.cur, it.prev, has)}</tr>`;
    if (it.t === 'grp') return `<tr class="lead"><td>${it.label}</td>${mid}${cc(it.cur, it.prev, has)}</tr>`;
    const open = app.expandAll || app.open.has(it.key);
    return `<tr class="voce ${it.first ? 'lead' : ''} ${it.child ? 'child' : ''} ${open ? 'open' : ''}" data-toggle="${it.key}"><td>${chevLabel(it.label)}</td>${mid}${cc(it.cur, it.prev, has)}</tr>` +
      (open ? subRows(has, it.rc, it.rp, it.sign).map((r) => `<tr class="acc sub ${r.attr ? '' : 'plain'}" ${r.attr}><td>${it.key === 'rc:amm' ? r.name.replace('Ammortamento ', '') : r.name}</td>${casc ? W.pass(it) : pc(r.cur, it.sign < 0)}${cc(r.cur, r.prev, has)}</tr>`).join('') : '');
  }).join('');
  const quota = c.ric.total > 0 ? (c.netto / c.ric.total) * 100 : null;
  const text = quota == null ? '' : c.netto >= 0 ? `Di ogni 100 € di ricavi ne restano <b>${fmtN(quota, 1)}</b> dopo costi, ammortamenti, investimenti e imposte.` : 'I costi hanno superato le entrate del periodo.';
  el.innerHTML = `<section class="rsec">${repHead('Conto economico', schemaLink())}
    <div class="rbar"><div class="sw2" role="group" aria-label="Vista della tabella"><button data-view="pct" class="${casc ? '' : 'on'}" aria-pressed="${!casc}">% sui ricavi</button><button data-view="cascata" class="${casc ? 'on' : ''}" aria-pressed="${casc}">Cascata</button></div>${expandLink()}</div>
    <table class="rep ricl ${casc ? 'casc' : ''} ${has ? 'cmp' : ''}"><thead><tr><th>Riclassificato</th>${casc ? W.headCell : '<th class="num">% ricavi</th>'}<th class="num">${has ? yearOf(p.to) : 'euro'}</th>${has ? `<th class="num">${yearOf(pp.to)}</th>` : ''}</tr></thead><tbody>${body}</tbody></table>
    ${casc ? `<div class="legend"><span><i></i>Ricavi e risultati</span><span><i class="out"></i>Costi</span><span><i class="add"></i>Si aggiunge</span></div>` : ''}</section>
    <section class="rsec">${repHead('Autofinanziamento')}<div style="height:8px"></div>
    <table class="rep ${has ? 'cmp' : ''}">${head(p, has ? pp : null)}<tbody>
      <tr><td>EAT</td>${cols(c.netto, o && o.netto, has)}</tr>
      <tr><td>Poste non monetarie</td>${cols(c.nonMon, o && o.nonMon, has)}</tr>
      <tr class="f"><td>Autofinanziamento</td>${cols(c.autofin, o && o.autofin, has)}</tr></tbody></table></section>
    <section class="rsec" id="mch">${repHead('Ricavi e costi, mese per mese')}<div class="mchart"></div></section>`;
  drawMonths($('#mch .mchart', el), app.ledger.monthly(yearOf(p.from), p.to));
  return hero("EAT, risultato dell'esercizio", c.netto, text);
}

function repCE(el, p, pp) {
  if (app.schema !== 'cee') return repCERicl(el, p, pp);
  const c = app.ledger.incomeStatementCEE(p.from, p.to);
  const o = pp ? app.ledger.incomeStatementCEE(pp.from, pp.to) : null;
  const has = !!o;
  const voce = (k) => {
    const v = c.voci[k], ov = o ? o.voci[k] : null;
    return voceRows('ce:' + k, v.label, v.total, ov ? ov.total : 0, has, v.rows, ov && ov.rows, v.sign || 1, 'child');
  };
  const sec = (label, cur, prev, keys) => {
    const body = keys.map(voce).join('');
    return body ? `<tr class="grp"><td>${label}</td>${cols(cur, prev, has)}</tr>${body}` : '';
  };
  const total = (label, cur, prev, strong = false) => `<tr class="tot ${strong ? 'strong' : ''}"><td>${label}</td>${cols(cur, prev, has)}</tr>`;
  el.innerHTML = `<section class="rsec">${repHead('Conto economico', schemaLink())}<div class="rbar">${expandLink()}</div>
    <table class="rep ${has ? 'cmp' : ''}">${head(p, pp, 'Civilistico')}<tbody>
    ${sec('A) Valore della produzione', c.A, o && o.A, ['A1', 'A5'])}
    ${sec('B) Costi della produzione', c.B, o && o.B, ['B6', 'B7', 'B8', 'B9', 'B10', 'B14'])}
    ${total('Differenza tra valore e costi della produzione (A − B)', c.diff, o && o.diff)}
    ${sec('C) Proventi e oneri finanziari', c.C, o && o.C, ['C15', 'C16', 'C17'])}
    ${sec('D) Rettifiche di valore di attività', c.D, o && o.D, ['D18', 'D19'])}
    ${total('Risultato prima delle imposte (A − B ± C ± D)', c.ante, o && o.ante)}
    ${voce('E20')}
    ${total("21) Risultato dell'esercizio", c.risultato, o && o.risultato, true)}
    </tbody></table>
    <p class="rep-note">Schema del codice civile (art. 2425) adattato a un bilancio personale. Tocca una voce per vedere le categorie che la compongono, poi una categoria per i movimenti.</p></section>`;
  return hero("Risultato dell'esercizio", c.risultato);
}

function pctChange(cur, prev) {
  if (!prev) return '';
  const d = (cur - prev) / Math.abs(prev);
  if (Math.abs(d) < 0.005) return '';
  return ` <span class="delta ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${fmtN(Math.round(d * 100), 0, '()', '%')}</span>`;
}

// Attivo e fonti in proporzione: due colonne alte uguali. Le fasce troppo sottili si leggono nelle righe sotto.
function compChart(left, right) {
  const H = 264, MIN = 44;
  const col = (title, list) => {
    const L = list.filter((x) => x.v > 0), tot = L.reduce((t, x) => t + x.v, 0);
    const avail = H - 2 * (L.length - 1);
    const hs = L.map((x) => Math.max(4, (x.v / tot) * avail));
    return `<div><div class="ch">${title}</div>${L.map((x, i) => `<div class="bk ${x.cls}" style="height:${hs[i].toFixed(1)}px;${hs[i] < MIN ? 'padding:0;' : ''}${i === L.length - 1 ? 'margin-bottom:0' : ''}">${hs[i] >= MIN ? `${x.label}<b>${fmtN(x.v / 100, 0)}</b>` : ''}</div>`).join('')}
      ${L.map((x, i) => (hs[i] < MIN ? `<div class="bl"><span><i class="bk ${x.cls}" style="padding:0;margin:0"></i>${x.label}</span><b>${fmtN(x.v / 100, 0)}</b></div>` : '')).join('')}</div>`;
  };
  return `<div class="comp" role="img" aria-label="Composizione di attivo e fonti in proporzione">${col('Quello che possiedi', left)}${col('Come è finanziato', right)}</div>`;
}
function heroPN(s) {
  const q = s.totAttivo > 0 ? (s.pn.totale / s.totAttivo) * 100 : null;
  const text = q == null ? '' : s.totPassivo <= 0 ? 'Non hai debiti: tutto quello che possiedi è tuo.' : s.pn.totale > 0 ? `Il <b>${fmtN(q, 0)}%</b> di quello che possiedi è tuo, il resto è finanziato da debiti.` : 'I debiti superano il valore di quello che possiedi.';
  return hero('Patrimonio netto', s.pn.totale, text);
}

function repSPRicl(el, p, pp) {
  const s = app.ledger.balanceSheetRicl(p.to);
  const prevEnd = `${yearOf(p.to) - 1}-12-31`;
  const has = !!pp && app.ledger.firstDate() <= prevEnd;
  const o = has ? app.ledger.balanceSheetRicl(prevEnd) : null;
  const sum = (rows) => rows.reduce((t, r) => t + r.amount, 0);
  // Attivo: una voce apribile per gruppo di conti.
  const byGroup = (side, key) => {
    const groups = [...new Set([...s[side], ...(o ? o[side] : [])].map((r) => r.acc.group))].sort((a, b) => GROUPS[a].order - GROUPS[b].order);
    return groups.map((g) => {
      const rc = s[side].filter((r) => r.acc.group === g), rp = o ? o[side].filter((r) => r.acc.group === g) : [];
      return voceRows(`sr:${key}:${g}`, GROUPS[g].label, sum(rc), sum(rp), has, rc, rp, 1, 'child');
    }).join('');
  };
  const plainRows = (side) => {
    const ids = [...new Set([...s[side], ...(o ? o[side] : [])].map((r) => r.acc.id + '|' + r.acc.name))];
    return ids.map((k) => {
      const [id, name] = k.split('|');
      const f = (sh) => (sh ? (sh[side].find((r) => r.acc.id === id && r.acc.name === name) || { amount: 0 }).amount : 0);
      const est = (s[side].find((r) => r.acc.id === id && r.acc.name === name) || {}).estimated;
      return `<tr class="child" ${app.state.accounts.get(id) ? `data-acc="${id}"` : ''}><td>${esc(name)}${est ? ' <span class="small muted">stimata sulle rate</span>' : ''}</td>${cols(f(s), f(o), has)}</tr>`;
    }).join('');
  };
  const grp = (label, cur, prev) => `<tr class="grp"><td>${label}</td>${cols(cur, prev, has)}</tr>`;
  const pnRow = (label, cur, prev) => `<tr class="child"><td>${label}</td>${cols(cur, prev, has)}</tr>`;
  const h = spHead(p, has);
  const margin = (label, cur, prev, hint) => `<tr><td>${label}<div class="small muted thin">${hint}</div></td>${cols(cur, prev, has)}</tr>`;
  el.innerHTML = `${s.pn.totale > 0 && s.totAttivo > 0 ? `<section class="rsec">${repHead('Come si compone')}
      ${compChart([{ label: 'Attivo non corrente', v: s.totNonCorr, cls: '' }, { label: 'Attivo corrente', v: s.totCorr, cls: 'lite' }], [{ label: 'Patrimonio netto', v: s.pn.totale, cls: 'pn' }, { label: 'Debiti a lungo', v: s.totLungo, cls: 'lun' }, { label: 'Debiti a breve', v: s.totBreve, cls: 'bre' }])}</section>` : ''}
    <div class="sp"><div class="rsec">${repHead('Attivo', `<span class="rl">${expandLink()}${schemaLink()}</span>`)}<div style="height:8px"></div>
    <table class="rep ${has ? 'cmp' : ''}">${h}<tbody>
      ${grp('Attivo corrente', s.totCorr, o && o.totCorr)}${byGroup('corrente', 'c')}
      ${grp('Attivo non corrente', s.totNonCorr, o && o.totNonCorr)}${byGroup('nonCorrente', 'n')}
      <tr class="f"><td>Totale attivo</td>${cols(s.totAttivo, o && o.totAttivo, has)}</tr></tbody></table></div>
    <div class="rsec">${repHead('Patrimonio netto e passività')}<div style="height:8px"></div>
    <table class="rep ${has ? 'cmp' : ''}">${h}<tbody>
      ${grp('Patrimonio netto', s.pn.totale, o && o.pn.totale)}
      ${pnRow('Patrimonio iniziale', s.pn.iniziale, o && o.pn.iniziale)}
      ${s.pn.riserve || (o && o.pn.riserve) ? pnRow('Riserva di valutazione titoli<div class="small muted thin">Già compresa nel valore delle azioni</div>', s.pn.riserve, o && o.pn.riserve) : ''}
      ${s.pn.precedenti || (o && o.pn.precedenti) ? pnRow('Risultati degli esercizi precedenti', s.pn.precedenti, o && o.pn.precedenti) : ''}
      ${pnRow("EAT dell'esercizio", s.pn.esercizio, o && o.pn.esercizio)}
      ${s.totBreve || (o && o.totBreve) ? grp('Passività a breve termine', s.totBreve, o && o.totBreve) + plainRows('breve') : ''}
      ${s.totLungo || (o && o.totLungo) ? grp('Passività a lungo termine', s.totLungo, o && o.totLungo) + plainRows('lungo') : ''}
      <tr class="f"><td>Totale a pareggio</td>${cols(s.pn.totale + s.totPassivo, o && o.pn.totale + o.totPassivo, has)}</tr></tbody></table></div>
    </div>
    <section class="rsec">${repHead('Margini')}<div style="height:8px"></div><table class="rep ${has ? 'cmp' : ''}">${h}<tbody>
      ${margin('Capitale circolante netto', s.ccn, o && o.ccn, 'Attivo corrente meno passività a breve termine')}
      ${margin('Margine di struttura', s.margineStruttura, o && o.margineStruttura, 'Patrimonio netto meno attivo non corrente')}
      ${margin('Posizione finanziaria netta', s.pfn, o && o.pfn, 'Liquidità e titoli vendibili, tolte le tasse sulla vendita, meno i debiti (negativa = debito netto)')}
    </tbody></table></section>
    ${s.quadra ? `<p class="banner warn">Squadratura di ${eur(s.quadra)}.</p>` : ''}
    <p class="rep-note">Criterio finanziario: è corrente ciò che diventa liquidità, o va pagato, entro 12 mesi. La quota dei mutui in scadenza entro 12 mesi è stimata sulle rate pagate nell'ultimo anno; puoi indicarla tu nel conto del mutuo. Investimenti e crediti si classificano come correnti o non correnti nel singolo conto.</p>`;
  return heroPN(s);
}
const spHead = (p, has) => `<thead><tr><th>${has ? 'euro' : ''}</th><th class="num">${has ? fdate(p.to) : 'euro'}</th>${has ? `<th class="num">31/12/${yearOf(p.to) - 1}</th>` : ''}</tr></thead>`;

function repSP(el, p, pp) {
  if (app.schema !== 'cee') return repSPRicl(el, p, pp);
  const s = app.ledger.balanceSheet(p.to);
  const prevEnd = `${yearOf(p.to) - 1}-12-31`;
  const has = !!pp && app.ledger.firstDate() <= prevEnd;
  const o = has ? app.ledger.balanceSheet(prevEnd) : null;
  const rowsOf = (sheet, side, groups) => (sheet ? sheet[side].filter((g) => groups.includes(g.group)).flatMap((g) => g.rows) : []);
  const sum = (rows) => rows.reduce((t, r) => t + r.amount, 0);
  const sub = (side, key, label, groups) => {
    const rc = rowsOf(s, side, groups), rp = rowsOf(o, side, groups);
    return { html: voceRows('sp:' + key, label, sum(rc), sum(rp), has, rc, rp, 1, 'child'), cur: sum(rc), prev: sum(rp) };
  };
  let attivo = '';
  for (const [L, label, subs] of SP_SCHEMA.attivo) {
    const parts = subs.map(([R, sl, groups]) => sub('attivo', L + R, (R ? R + ') ' : '') + sl, groups));
    const cur = parts.reduce((t, x) => t + x.cur, 0), prev = parts.reduce((t, x) => t + x.prev, 0);
    if (!cur && !prev) continue;
    attivo += `<tr class="grp"><td>${L}) ${esc(label)}</td>${cols(cur, prev, has)}</tr>${parts.map((x) => x.html).join('')}`;
  }
  const debParts = SP_SCHEMA.debiti.map(([, sl, groups], i) => sub('passivo', 'D' + i, sl, groups));
  const pnRow = (label, cur, prev) => `<tr class="child"><td>${label}</td>${cols(cur, prev, has)}</tr>`;
  const h = spHead(p, has);
  el.innerHTML = `<div class="sp"><div class="rsec">${repHead('Attivo', `<span class="rl">${expandLink()}${schemaLink()}</span>`)}<div style="height:8px"></div>
    <table class="rep ${has ? 'cmp' : ''}">${h}<tbody>${attivo}
      <tr class="f"><td>Totale attivo</td>${cols(s.totAttivo, o && o.totAttivo, has)}</tr></tbody></table></div>
    <div class="rsec">${repHead('Passivo')}<div style="height:8px"></div>
    <table class="rep ${has ? 'cmp' : ''}">${h}<tbody>
      <tr class="grp"><td>A) Patrimonio netto</td>${cols(s.pn.totale, o && o.pn.totale, has)}</tr>
      ${pnRow('I) Patrimonio iniziale', s.pn.iniziale, o && o.pn.iniziale)}
      ${s.pn.riserve || (o && o.pn.riserve) ? pnRow('III) Riserve di valutazione', s.pn.riserve, o && o.pn.riserve) : ''}
      ${pnRow('VIII) Risultati degli esercizi precedenti', s.pn.precedenti, o && o.pn.precedenti)}
      ${pnRow("IX) Risultato dell'esercizio", s.pn.esercizio, o && o.pn.esercizio)}
      ${s.totPassivo || (o && o.totPassivo) ? `<tr class="grp"><td>D) Debiti</td>${cols(s.totPassivo, o && o.totPassivo, has)}</tr>${debParts.map((x) => x.html).join('')}` : ''}
      <tr class="f"><td>Totale passivo</td>${cols(s.totPassivo + s.pn.totale, o && o.totPassivo + o.pn.totale, has)}</tr></tbody></table></div>
    </div>${s.quadra ? `<p class="banner warn">Squadratura di ${eur(s.quadra)}: controlla le registrazioni avanzate.</p>` : ''}
    <p class="rep-note">Schema del codice civile (art. 2424). I beni sono al costo meno gli ammortamenti, titoli e immobili all'ultimo valore registrato. Il confronto è con la chiusura dell'anno precedente. Tocca una voce per il dettaglio.</p>`;
  return heroPN(s);
}

function repRF(el, p, pp) {
  const c = app.ledger.cashFlow(p.from, p.to);
  const o = pp ? app.ledger.cashFlow(pp.from, pp.to) : null;
  const has = !!o;
  const items = [
    { t: 'flow', first: true, lead: true, label: 'Liquidità iniziale', cur: c.iniziale, prev: o ? o.iniziale : 0 },
    { t: 'flow', label: 'Gestione corrente', cur: c.op.total, prev: o ? o.op.total : 0 },
    { t: 'flow', label: 'Investimenti', cur: c.inv.total, prev: o ? o.inv.total : 0 },
    { t: 'flow', label: 'Finanziamenti', cur: c.fin.total, prev: o ? o.fin.total : 0 },
    { t: 'res', label: 'Liquidità finale', cur: c.finale, prev: o ? o.finale : 0 }];
  const W = cascadeCells(items);
  const sec = (key, label) => {
    const ids = new Set([...c[key].rows.map((r) => r.acc.id), ...(o ? o[key].rows.map((r) => r.acc.id) : [])]);
    const pr = (id) => (o ? (o[key].rows.find((r) => r.acc.id === id) || { amount: 0 }).amount : 0);
    const cr = (id) => (c[key].rows.find((r) => r.acc.id === id) || { amount: 0 }).amount;
    return `<tr class="grp"><td>${label}</td>${cols(c[key].total, o && o[key].total, has)}</tr>` +
      [...ids].sort((a, b) => cr(b) - cr(a)).map((id) => `<tr class="child" data-acc="${id}"><td>${esc(accName(id))}</td>${cols(cr(id), pr(id), has)}</tr>`).join('');
  };
  el.innerHTML = `<section class="rsec">${repHead('Da dove viene la variazione')}<div style="height:10px"></div>
    <table class="rep casc ${has ? 'cmp' : ''}"><thead><tr><th></th>${W.headCell}<th class="num">${has ? yearOf(p.to) : 'euro'}</th>${has ? `<th class="num">${yearOf(pp.to)}</th>` : ''}</tr></thead><tbody>
    ${items.map((it, i) => `<tr class="${it.t === 'res' ? 'f' : it.lead ? 'lead' : ''}"><td>${it.label}</td>${W.cell(it)}${(has ? cols0 : cols)(it.cur, it.prev, has)}</tr>`).join('')}</tbody></table>
    <div class="legend"><span><i></i>Liquidità</span><span><i class="add"></i>Entrate nette</span><span><i class="out"></i>Uscite nette</span></div></section>
    <section class="rsec">${repHead('Rendiconto finanziario')}<div style="height:8px"></div>
    <table class="rep ${has ? 'cmp' : ''}">${head(p, pp)}<tbody>
    <tr class="lead"><td>Liquidità iniziale${c.apertura ? ' (con saldi di apertura)' : ''}</td>${cols(c.iniziale, o && o.iniziale, has)}</tr>
    ${sec('op', 'A. Flusso della gestione corrente')}
    ${sec('inv', 'B. Flusso degli investimenti')}
    ${sec('fin', 'C. Flusso dei finanziamenti')}
    <tr class="tot"><td>Flusso netto (A+B+C)</td>${cols(c.netto, o && o.netto, has)}</tr>
    <tr class="f"><td>Liquidità finale</td>${cols(c.finale, o && o.finale, has)}</tr>
    </tbody></table>${c.quadra ? `<p class="banner warn">Squadratura di ${eur(c.quadra)}.</p>` : ''}
    <p class="rep-note">Movimenti effettivi di conti correnti e contanti (metodo diretto). Le spese con carta di credito diventano flusso quando la carta viene addebitata sul conto. Gestione corrente: entrate e spese di tutti i giorni. Investimenti: acquisti e vendite di case, auto, beni e titoli. Finanziamenti: mutui e prestiti ottenuti o rimborsati.</p></section>`;
  const abs = eur(Math.abs(c.netto));
  return hero('Liquidità finale', c.finale, c.netto ? `È ${c.netto > 0 ? 'aumentata' : 'diminuita'} di <b>${abs}</b> ${c.apertura ? 'dai saldi di apertura' : "dall'inizio dell'anno"}.` : '');
}

function fmtRatio(r) {
  if (r.value == null || !isFinite(r.value)) return '—';
  return fmtVal(r.value, r.fmt);
}
function fmtVal(v, fmt) {
  if (v == null || !isFinite(v)) return '—';
  if (fmt === 'pct') return fmtN(v * 100, 1, '()', '%');
  if (fmt === 'mesi') return fmtN(v, 1, '()', ' mesi');
  if (fmt === 'anni') return fmtN(v, 1, '()', ' anni');
  if (fmt === 'eur') return fmtN(v, 0, '()', ' €');
  if (fmt === 'cents') return eur(v);
  if (fmt === 'n') return fmtN(v, 1);
  return fmtN(v, 2, '()', '×');
}

// Indici con una soglia di riferimento: barra con il segno della soglia (la stessa che decide i colori in ledger.js).
const TRACKS = { ebitda_m: 0.2, corrente: 1.5, copertura: 6, struttura: 1, fissi: 0.5, dscr: 1.5, cop_int: 5, leva: 0.5 };
function repInd(el, p, pp) {
  const ke = (app.state.cfg.ke ?? 12) / 100;
  const scorta = app.state.cfg.safetyCash || 0;
  const cur = app.ledger.ratios(p.from, p.to, { ke, scorta });
  const prev = pp ? app.ledger.ratios(pp.from, pp.to, { ke, scorta }) : null;
  let html = '', area = '';
  if (scorta) {
    const ic = app.ledger.investibleCash(p.to, scorta), i = cur.findIndex((r) => r.key === 'investibile');
    const seg = [['saf', ic.investibile >= 0 ? ic.scorta : Math.max(0, ic.scorta + ic.investibile), 'Scorta'], ['', Math.max(0, ic.investibile), 'Disponibile'], ['out', ic.carte + ic.pending, ic.pending ? 'Carte e versamenti in corso' : 'Carte da addebitare']].filter((x) => x[1] > 0);
    html += hero(esc(cur[i].label), ic.investibile, ic.investibile < 0 ? 'Sei sotto la scorta di sicurezza che hai deciso.' : '')
      + `<div class="liq" aria-hidden="true">${seg.map(([c, v]) => `<div class="${c}" style="flex:${v} 1 0"></div>`).join('')}</div>
      <div class="legend">${seg.map(([c, v, l]) => `<span><i class="${c}"></i>${l} ${fmtN(v / 100, 0)}</span>`).join('')}</div><button class="link small" data-how="${i}">Come si calcola</button>`;
  }
  cur.forEach((r, i) => {
    if (scorta && r.key === 'investibile') return;
    if (r.area !== area) { html += `${area ? '</div>' : ''}<h2 class="sec">${esc(r.area)}</h2><div class="ratios">`; area = r.area; }
    const ok = r.value != null && isFinite(r.value);
    const st = !ok ? '' : r.good && r.good(r.value) ? 'good' : r.warn && r.warn(r.value) ? 'warn' : r.good ? 'mid' : '';
    const th = TRACKS[r.key];
    const tr = th && ok ? `<div class="r-tr" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, (r.value / (th * 2.5)) * 100)).toFixed(1)}%"></i><b style="left:40%"></b></div>` : '';
    html += `<div class="ratio ${st} ${tr ? 'tr' : ''}" data-how="${i}" role="button" tabindex="0" aria-label="${esc(r.label)}, ${fmtRatio(r)}: come si calcola"><div class="r-head"><span class="r-label">${esc(r.label)}</span>${ICON_INFO}<span class="r-val">${fmtRatio(r)}</span></div>${tr}
      <div class="r-foot"><span>${esc(r.formula)}</span>${prev ? `<span>${yearOf(pp.to)}: ${fmtRatio(prev[i])}</span>` : tr ? `<span>soglia ${fmtVal(th, r.fmt)}</span>` : ''}</div></div>`;
  });
  el.innerHTML = `${html}</div>
    <p class="rep-note">Le soglie sono riferimenti prudenziali, non regole: petrolio dalla parte giusta della soglia, ocra da tenere d'occhio. Gli indici sui flussi si riferiscono al periodo (riportati all'anno dove serve), quelli patrimoniali alla data scelta.</p>`;
  el.onclick = (e) => {
    const b = e.target.closest('[data-how]');
    if (b) howModal(cur[Number(b.dataset.how)], prev && prev[Number(b.dataset.how)], p, pp);
  };
  el.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.ratio')) { e.preventDefault(); e.target.click(); } };
}

function howModal(r, pr, p, pp) {
  const fmtPart = (x) => (x.fmt === 'eur' ? eur(x.value) : fmtVal(x.value, x.fmt));
  modal(r.label, `<div class="how-val">${fmtRatio(r)}</div>
    <p class="small muted">Dal ${fdate(p.from)} al ${fdate(p.to)}${pr ? ` · ${yearOf(pp.to)}: ${fmtRatio(pr)}` : ''}</p>
    <h3>Formula</h3><p class="formula">${esc(r.formula)}</p>
    <h3>Con i tuoi numeri</h3>
    <table class="rep how-tab"><tbody>${r.parts.map((x) => `<tr><td>${esc(x.label)}</td><td class="num">${fmtPart(x)}</td></tr>`).join('')}</tbody></table>
    ${r.note ? `<p class="small muted">${esc(r.note)}</p>` : ''}
    <h3>Come leggerlo</h3><p>${esc(r.meaning)}</p>${r.scale ? `<p class="small muted">${esc(r.scale)}</p>` : ''}`);
}

// Ricavi e costi per mese, a coppie. Un tocco sul mese ne mostra i valori sopra il grafico.
function drawMonths(box, all, sel) {
  const first = all.findIndex((r) => r.ricavi || r.costi);
  if (!box) return;
  if (first < 0) { box.innerHTML = '<p class="muted">Nessun movimento nel periodo.</p>'; return; }
  const rows = all.slice(first);
  const cur = sel == null ? rows.length - 1 : sel;
  const W = Math.round(Math.max(300, Math.min(900, box.clientWidth || 350))), H = 178, T = 18, B = 26, L = 44;
  const hi = Math.max(1, ...rows.map((r) => Math.max(r.ricavi, r.costi)));
  const raw = hi / 3, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw), top = Math.ceil(hi / step) * step;
  const Y = (v) => T + (1 - Math.max(0, v) / top) * (H - T - B);
  const slot = Math.min(84, (W - L) / rows.length), bw = Math.min(26, slot * 0.4);
  let g = ''; for (let v = step; v <= top + 1; v += step) g += `<path class="gl" d="M0 ${Y(v).toFixed(1)}H${W}"/><text x="0" y="${(Y(v) - 4).toFixed(1)}">${fmtN(v / 100, 0)}</text>`;
  const bars = rows.map((r, i) => {
    const cx = L + slot * (i + 0.5), b = (v, x, c) => `<rect class="${c}" x="${x.toFixed(1)}" y="${Y(v).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, H - B - Y(v)).toFixed(1)}"/>`;
    return `<g class="m ${i === cur ? 'on' : ''}">${b(r.ricavi, cx - bw - 0.5, 'ri')}${b(r.costi, cx + 0.5, 'co')}<text class="${i === cur ? 'on' : ''}" x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle">${slot > 34 ? MONTHS[r.month] : MONTHS[r.month][0]}</text><rect class="hit" data-m="${i}" x="${(cx - slot / 2).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${H}"/></g>`;
  }).join('');
  const r = rows[cur];
  box.innerHTML = `<div class="mcap"><span class="d">${MESI[r.month]} ${r.from.slice(0, 4)}</span><div><b>${eur(r.ricavi)}</b><span class="i"><i></i>Ricavi</span></div><div><b>${eur(r.costi)}</b><span class="i"><i class="out"></i>Costi</span></div><div><b>${eur(r.ebitda)}</b><span class="i">EBITDA</span></div></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ricavi e costi mensili">${g}${bars}<path class="ax" d="M0 ${H - B}H${W}"/></svg>`;
  box.onclick = (e) => { const h = e.target.closest('[data-m]'); if (h) drawMonths(box, all, Number(h.dataset.m)); };
}
const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];

function repMesi(el, p) {
  const all = app.ledger.monthly(yearOf(p.from), p.to);
  const first = all.findIndex((r) => r.ricavi || r.costi || r.netto);
  const rows = first < 0 ? [] : all.slice(first);
  const tot = rows.reduce((a, r) => ({ ricavi: a.ricavi + r.ricavi, costi: a.costi + r.costi, ebitda: a.ebitda + r.ebitda, netto: a.netto + r.netto }), { ricavi: 0, costi: 0, ebitda: 0, netto: 0 });
  const n0 = (c) => fmtN(c / 100, 0);
  el.innerHTML = `<section class="rsec" id="mch">${repHead('Ricavi e costi')}<div class="mchart"></div></section>
    <section class="rsec">${repHead('Mese per mese')}<div style="height:8px"></div>
    <table class="rep mesi"><thead><tr><th>euro</th><th class="num">Ricavi</th><th class="num">Costi</th><th class="num">EBITDA</th><th class="num">EAT</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${MESI[r.month]}</td><td class="num">${n0(r.ricavi)}</td><td class="num">${n0(r.costi)}</td><td class="num">${n0(r.ebitda)}</td><td class="num">${n0(r.netto)}</td></tr>`).join('')}
    <tr class="tot"><td>Totale</td><td class="num">${n0(tot.ricavi)}</td><td class="num">${n0(tot.costi)}</td><td class="num">${n0(tot.ebitda)}</td><td class="num">${n0(tot.netto)}</td></tr></tbody></table>
    <p class="rep-note">L'EAT include ammortamenti, gestione degli investimenti, oneri finanziari, rettifiche e imposte di ciascun mese.</p></section>`;
  drawMonths($('#mch .mchart', el), all);
  return rows.length ? hero('EBITDA medio al mese', Math.round(tot.ebitda / rows.length), rows.length > 1 ? `In media entrano <b>${n0(tot.ricavi / rows.length)} €</b> e ne escono <b>${n0(tot.costi / rows.length)} €</b> al mese.` : '') : '';
}

// ---------------- Conti ----------------
function viewConti(v) {
  const t = today();
  const yStart = `${new Date().getFullYear()}-01-01`;
  const bal = app.ledger.balances(null, t);
  const ytd = app.ledger.balances(yStart, t);
  const groups = Object.keys(GROUPS).filter((g) => !GROUPS[g].virtual)
    .sort((a, b) => Object.keys(TYPES).indexOf(GROUPS[a].type) - Object.keys(TYPES).indexOf(GROUPS[b].type) || GROUPS[a].order - GROUPS[b].order);
  const sp = app.ledger.balanceSheet(t), n0 = (c) => fmtN(c / 100, 0, '()', ' €');
  let html = `<h1 class="pt">Conti</h1>
    <section class="stats"><div><div class="lbl">Attivo</div><div class="v">${n0(sp.totAttivo)}</div></div><div><div class="lbl">Debiti</div><div class="v">${n0(sp.totPassivo)}</div></div><div><div class="lbl">Patrimonio netto</div><div class="v">${n0(sp.pn.totale)}</div></div></section>
    <section class="row wrap"><button class="btn primary" id="newacc">+ Nuovo conto o bene</button><button class="btn" id="opening">Saldi di apertura</button></section>`;
  let lastType = '';
  for (const g of groups) {
    const list = app.ledger.accountsAll().filter((a) => a.group === g && !a.virtual).sort((a, b) => (a.code || '').localeCompare(b.code || ''));
    if (!list.length) continue;
    const type = GROUPS[g].type;
    if (type !== lastType) { html += `<h2 class="sec">${TYPES[type]}${['income', 'expense'].includes(type) ? " dall'inizio dell'anno" : ''}</h2>`; lastType = type; }
    html += `<section class="card list"><div class="list-head">${esc(GROUPS[g].label)}</div>${list.map((a) => {
      const raw = ['income', 'expense'].includes(type) ? ytd.get(a.id) || 0 : bal.get(a.id) || 0;
      const shown = ['liability', 'equity', 'income'].includes(type) ? -raw : raw;
      return `<button class="list-row ${a.archived ? 'archived' : ''}" data-acc="${a.id}"><span>${esc(a.name)}<span class="small muted">${a.depr ? ` · ammortamento ${a.depr.years} anni` : ''}${a.fixed ? ' · fisso' : ''}${a.archived ? ' · archiviato' : ''}</span></span><span class="num">${eur(shown)}</span></button>`;
    }).join('')}${g === 'liquidita' && bal.get('pf_via') ? `<div class="list-row"><span>${esc(app.ledger.account('pf_via').name)}</span><span class="num">${eur(bal.get('pf_via'))}</span></div>` : ''}</section>`;
  }
  v.innerHTML = html;
  $('#newacc').onclick = () => accountForm(null);
  $('#opening').onclick = () => openingWizard();
  v.onclick = (e) => { const b = e.target.closest('[data-acc]'); if (b) accountForm(app.state.accounts.get(b.dataset.acc)); };
}

function accountForm(acc) {
  const isNew = !acc;
  const a = acc ? { ...acc } : { group: 'liquidita' };
  const groupOpts = Object.keys(GROUPS).filter((g) => !GROUPS[g].virtual).map((g) => `<option value="${g}" ${a.group === g ? 'selected' : ''}>${TYPES[GROUPS[g].type]} · ${GROUPS[g].label}</option>`).join('');
  const used = !isNew && app.ledger.entriesSorted().some((e) => e.lines.some((l) => l.acc === a.id));
  const valuable = ['investimenti', 'immobili', 'veicoli', 'beni', 'crediti'].includes(a.group);
  const m = modal(isNew ? 'Nuovo conto o bene' : a.name, `<form class="form" id="af">
    <label>Nome<input name="name" value="${esc(a.name || '')}" required placeholder="Es. Casa di Milano, Mutuo Intesa, Carta Amex"></label>
    <label>Tipo<select name="group" ${used ? 'disabled' : ''}>${groupOpts}</select></label>
    <div class="grid2"><label>Codice<input name="code" value="${esc(a.code || '')}" placeholder="facoltativo"></label>
    <label data-show="depr">Ammortamento (anni)<input name="years" inputmode="numeric" value="${a.depr ? a.depr.years : ''}" placeholder="0 = nessuno"></label></div>
    <div data-show="exp"><label class="check"><input type="checkbox" name="fixed" ${a.fixed ? 'checked' : ''}> Costo fisso (ricorrente)</label>
    <label class="check"><input type="checkbox" name="deductible" ${a.deductible ? 'checked' : ''}> Di solito detraibile (730)</label></div>
    <label data-show="cee">Voce del conto economico (civilistico)<select name="cee"></select></label>
    <label data-show="area">Area di gestione (riclassificato)<select name="area"><option value="corr">Gestione corrente (lavoro e vita quotidiana)</option><option value="patr" ${areaOf(a) === 'patr' ? 'selected' : ''}>Gestione degli investimenti (a reddito)</option></select></label>
    <label class="check" data-show="cur"><input type="checkbox" name="current" ${isCurrentAsset(a) ? 'checked' : ''}> Attivo corrente (liquidabile entro 12 mesi)</label>
    <label class="check" data-show="liq"><input type="checkbox" name="liquid" ${isLiquidInvestment({ ...a, group: 'investimenti' }) ? 'checked' : ''}> Vendibile in ogni momento (entra nella PFN)</label>
    <label data-show="short">Quota capitale da rimborsare entro 12 mesi (€)<input name="short" inputmode="decimal" value="${a.shortTerm != null ? inputNum(a.shortTerm) : ''}" placeholder="vuoto = stima automatica dalle rate"></label>
    <label data-show="kw">Parole chiave per il riconoscimento<input name="kw" value="${esc([...(a.keywords || []), ...(a.userKeywords || [])].join(', '))}" placeholder="separate da virgola"></label>
    ${isNew ? `<div data-show="bs" class="grid2"><label>Saldo o valore iniziale (€)<input name="opening" inputmode="decimal" placeholder="0,00"></label><label>Alla data<input type="date" name="odate" value="${today()}"></label></div>
      <p data-show="bs" class="small muted">Per un debito (mutuo, carta) indica il residuo da rimborsare. Il valore entra nel patrimonio iniziale.</p>` : ''}
    ${!isNew && !used ? '' : ''}
    <div class="actions">${!isNew ? `<button type="button" class="btn ${used ? '' : 'danger'}" data-arch>${used ? (a.archived ? 'Ripristina' : 'Archivia') : 'Elimina'}</button>` : ''}
      ${!isNew && valuable ? '<button type="button" class="btn" data-val>Aggiorna valore</button>' : ''}
      ${!isNew ? '<button type="button" class="btn" data-mov>Movimenti</button>' : ''}<span class="grow"></span>
      <button type="submit" class="btn primary">Salva</button></div></form>`);
  const f = $('#af', m.el);
  const vis = () => {
    const g = f.group.value, T = GROUPS[g].type;
    $$('[data-show]', f).forEach((x) => {
      const k = x.dataset.show;
      x.hidden = !((k === 'depr' && ['immobili', 'veicoli', 'beni'].includes(g)) || (k === 'exp' && T === 'expense') || (['kw', 'cee'].includes(k) && ['income', 'expense'].includes(T)) || (k === 'bs' && ['asset', 'liability'].includes(T))
        || (k === 'area' && (['income', 'expense'].includes(T) || ['immobili', 'veicoli', 'beni'].includes(g)) && !['rivalutazioni', 'svalutazioni', 'straord_att', 'straord_pass', 'imposte'].includes(g))
        || (k === 'cur' && ['investimenti', 'crediti'].includes(g)) || (k === 'liq' && g === 'investimenti') || (k === 'short' && g === 'debiti_lungo'));
    });
    if (['income', 'expense'].includes(T)) {
      const list = T === 'income' ? CEE_INCOME : CEE_EXPENSE;
      const cur = list.includes(f.cee.value) ? f.cee.value : ceeOf({ ...a, group: g });
      f.cee.innerHTML = list.map((k) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${k[0]}) ${esc(CEE[k].label)}</option>`).join('');
    }
  };
  f.group.onchange = vis; vis();
  m.el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-mov]')) { Object.assign(app.filter, { year: new Date().getFullYear(), month: '', acc: a.id, q: '', deductible: false }); app.tab = 'movimenti'; m.close(); render(); }
    if (e.target.closest('[data-val]')) { m.close(); valuationForm(a); }
    if (e.target.closest('[data-arch]')) {
      if (used) { await persistAccount({ ...acc, archived: !acc.archived }); }
      else if (await confirmBox('Elimina conto', `Eliminare «${esc(a.name)}»?`, 'Elimina', true)) { await app.store.remove('acc:' + a.id); app.state.accounts.delete(a.id); changed(); }
      m.close(); render();
    }
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const group = f.group.value;
    const out = { ...(acc || {}), id: a.id || 'a_' + uid().slice(0, 8), name: f.name.value.trim(), code: f.code.value.trim(), group, type: GROUPS[group].type };
    const years = Number(f.years.value);
    if (['immobili', 'veicoli', 'beni'].includes(group) && years > 0) out.depr = { years }; else delete out.depr;
    out.fixed = out.type === 'expense' && f.fixed.checked;
    out.deductible = out.type === 'expense' && f.deductible.checked;
    const kws = f.kw.value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    out.keywords = kws; delete out.userKeywords;
    if (['income', 'expense'].includes(out.type)) out.cee = f.cee.value; else delete out.cee;
    if (!$('[data-show=area]', f).hidden) out.area = f.area.value; else delete out.area;
    if (['investimenti', 'crediti'].includes(group)) out.current = f.current.checked; else delete out.current;
    if (group === 'investimenti') out.liquid = f.liquid.checked; else delete out.liquid;
    if (group === 'debiti_lungo' && f.short.value.trim() !== '' && !isNaN(parseAmount(f.short.value))) out.shortTerm = toCents(parseAmount(f.short.value)); else delete out.shortTerm;
    if (!out.name) return toast('Inserisci un nome', 'err');
    await persistAccount(out);
    if (isNew && f.opening && parseAmount(f.opening.value) > 0) {
      const entry = makeEntry({ id: uid(), date: f.odate.value || today(), desc: 'Apertura ' + out.name, lines: openingLines({ [out.id]: toCents(parseAmount(f.opening.value)) }, app.ledger), source: 'apertura' });
      const errs = validateEntry(entry, app.ledger);
      if (errs.length) toast(errs.join(' · '), 'err'); else await persistEntry(entry);
    }
    toast('Salvato'); m.close(); render();
  };
}

function valuationForm(a) {
  const t = today();
  const m = modal('Aggiorna valore: ' + a.name, `<form class="form" id="vf">
    <label>Alla data<input type="date" name="date" value="${t}"></label>
    <p>Valore contabile attuale: <b id="book"></b></p>
    <label>Valore di mercato (€)<input name="value" inputmode="decimal" required></label>
    <p class="small muted">La differenza viene registrata come rivalutazione o svalutazione nel conto economico, separata dal risparmio della gestione corrente.</p>
    <div class="actions"><span class="grow"></span><button class="btn primary" type="submit">Registra</button></div></form>`);
  const f = $('#vf', m.el);
  const upd = () => { $('#book', m.el).textContent = eur(app.ledger.balanceOf(a.id, f.date.value || t)); };
  f.date.onchange = upd; upd();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const book = app.ledger.balanceOf(a.id, f.date.value);
    const mv = toCents(parseAmount(f.value.value));
    if (isNaN(mv)) return toast('Valore non valido', 'err');
    const lines = valuationLines(a.id, book, mv);
    if (!lines.length) { m.close(); return toast('Nessuna differenza'); }
    const entry = makeEntry({ id: uid(), date: f.date.value, desc: 'Valutazione ' + a.name, lines, source: 'valutazione' });
    const errs = validateEntry(entry, app.ledger);
    if (errs.length) return toast(errs.join(' · '), 'err');
    await persistEntry(entry);
    toast('Valore aggiornato'); m.close(); render();
  };
}

function openingWizard(first = false) {
  const list = accs().filter((a) => isBS(a)).sort((a, b) => (GROUPS[a.group].type === 'liability') - (GROUPS[b.group].type === 'liability') || GROUPS[a.group].order - GROUPS[b.group].order);
  const m = modal('Situazione di partenza', `${first ? '<p><b>Archivio creato.</b> Ora la fotografia di partenza: puoi farla adesso o più tardi da Conti.</p>' : ''}
    <p class="small muted">Indica i saldi a una data (per esempio oggi o il 1° gennaio). Per i beni usa il valore attuale stimato, per i debiti il residuo da rimborsare. Lascia vuoto ciò che non hai: i conti che mancano (case, mutui, altre carte) li aggiungi con «+ Nuovo conto».</p>
    <form class="form" id="of"><label>Data dei saldi<input type="date" name="date" value="${today()}"></label>
    ${list.map((a) => `<div class="op-row"><span>${esc(a.name)}<span class="small muted"> · ${esc(GROUPS[a.group].label)}</span></span><input inputmode="decimal" name="${a.id}" placeholder="0,00"></div>`).join('')}
    <div class="actions"><button type="button" class="btn" data-new>+ Nuovo conto</button><span class="grow"></span><button class="btn primary" type="submit">Registra saldi</button></div></form>`, { wide: true });
  const f = $('#of', m.el);
  $('[data-new]', m.el).onclick = () => { m.close(); accountForm(null); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const bals = {};
    for (const a of list) { const v = parseAmount(f[a.id].value); if (v > 0) bals[a.id] = toCents(v); }
    if (!Object.keys(bals).length) return toast('Nessun saldo inserito', 'err');
    const entry = makeEntry({ id: uid(), date: f.date.value, desc: 'Saldi di apertura', lines: openingLines(bals, app.ledger), source: 'apertura' });
    const errs = validateEntry(entry, app.ledger);
    if (errs.length) return toast(errs.join(' · '), 'err');
    await persistEntry(entry);
    toast('Situazione di partenza registrata'); m.close(); render();
  };
}

// ---------------- Chiusura dell'esercizio ----------------
function closingWizard(year) {
  const end = `${year}-12-31`;
  if (end > today()) return toast(`L'esercizio ${year} si può chiudere dal 31/12/${year}`, 'err');
  for (let y = yearOf(app.ledger.firstDate()); y < year; y++) if (!app.ledger.isClosed(y)) return toast(`Chiudi prima l'esercizio ${y}`, 'err');
  const cash = accs().filter((a) => ['liquidita', 'debiti_breve'].includes(a.group));
  const vals = accs().filter((a) => ['investimenti', 'immobili'].includes(a.group));
  const sb = (a) => { const b = app.ledger.balanceOf(a.id, end); return a.type === 'liability' ? -b : b; };
  const m = modal(`Chiusura esercizio ${year}`, `<form class="form" id="cf">
    <h3>1. Quadratura con banca e carte al 31/12/${year}</h3>
    <p class="small muted">Confronta con gli estratti conto. Se c'è una differenza, viene registrata come sopravvenienza.</p>
    ${cash.map((a) => `<div class="op-row"><span>${esc(a.name)}<span class="small muted"> · contabile ${eur(sb(a))}</span></span><input inputmode="decimal" name="c_${a.id}" value="${inputNum(sb(a))}"></div>`).join('')}
    <h3>2. Valutazioni al 31/12/${year}</h3>
    <p class="small muted">Valore di mercato di titoli e immobili (estratto titoli, stima). Le differenze diventano rivalutazioni o svalutazioni.</p>
    ${vals.length ? vals.map((a) => `<div class="op-row"><span>${esc(a.name)}<span class="small muted"> · contabile ${eur(sb(a))}</span></span><input inputmode="decimal" name="v_${a.id}" value="${inputNum(sb(a))}"></div>`).join('') : '<p class="small muted">Nessun titolo o immobile.</p>'}
    <h3>3. Riepilogo</h3>
    <div id="sum"></div>
    <label class="check"><input type="checkbox" name="ok"> Ho controllato: chiudi l'esercizio e bloccalo in sola lettura</label>
    <div class="actions"><span class="grow"></span><button class="btn primary" type="submit">Chiudi ${year}</button></div></form>`, { wide: true });
  const ce = app.ledger.incomeStatement(`${year}-01-01`, end);
  $('#sum', m.el).innerHTML = `<p>Risultato dell'esercizio prima delle rettifiche: <b>${eur(ce.risultato)}</b><br>Risparmio della gestione corrente: <b>${eur(ce.margine)}</b></p>`;
  const f = $('#cf', m.el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!f.ok.checked) return toast('Spunta la conferma', 'err');
    const lines = [];
    for (const a of cash) {
      const real = toCents(parseAmount(f['c_' + a.id].value));
      const book = sb(a);
      if (isNaN(real) || real === book) continue;
      const diff = real - book; // positivo: più soldi (o meno debito) del previsto
      const sign = a.type === 'liability' ? -1 : 1;
      const d = diff * sign;
      if (d > 0) lines.push({ desc: 'Quadratura ' + a.name, lines: [{ acc: a.id, d }, { acc: 'r_sopr', c: d }] });
      else lines.push({ desc: 'Quadratura ' + a.name, lines: [{ acc: 'e_sopr', d: -d }, { acc: a.id, c: -d }] });
    }
    for (const a of vals) {
      const mv = toCents(parseAmount(f['v_' + a.id].value));
      const vl = valuationLines(a.id, sb(a), mv);
      if (!isNaN(mv) && vl.length) lines.push({ desc: 'Valutazione ' + a.name, lines: vl, source: 'valutazione' });
    }
    for (const x of lines) await persistEntry(makeEntry({ id: uid(), date: end, desc: x.desc, lines: x.lines, source: x.source || 'chiusura' }));
    const ce2 = app.ledger.incomeStatement(`${year}-01-01`, end);
    const sp2 = app.ledger.balanceSheet(end);
    const prev = app.state.years.get(String(year));
    await persistYear({
      year, closed: true, closedAt: new Date().toISOString(),
      snapshot: { risultato: ce2.risultato, margine: ce2.margine, ricavi: ce2.ricavi, costi: ce2.costi, attivo: sp2.totAttivo, passivo: sp2.totPassivo, pn: sp2.pn.totale },
      log: [...((prev && prev.log) || []), { at: new Date().toISOString(), action: 'chiusura' }],
    });
    m.close();
    toast(`Esercizio ${year} chiuso. Il ${year + 1} riparte dai saldi al 31/12.`);
    render();
  };
}

async function reopenYear(year) {
  const later = app.ledger.closedYears().filter((y) => y > year);
  if (later.length) return toast(`Riapri prima l'esercizio ${later[later.length - 1]}`, 'err');
  const m = modal(`Riapri esercizio ${year}`, `<p>Riaprendo l'esercizio potrai modificarne le registrazioni. La riapertura resta annotata nello storico. In alternativa puoi registrare la correzione nell'anno in corso come sopravvenienza.</p>
    <form class="form" id="rf"><label>Motivo<input name="why" required placeholder="Es. correzione importo rata dicembre"></label>
    <div class="actions"><span class="grow"></span><button class="btn danger" type="submit">Riapri ${year}</button></div></form>`);
  $('#rf', m.el).onsubmit = async (e) => {
    e.preventDefault();
    const rec = app.state.years.get(String(year));
    await persistYear({ ...rec, year, closed: false, log: [...(rec.log || []), { at: new Date().toISOString(), action: 'riapertura', reason: e.target.why.value }] });
    m.close(); toast(`Esercizio ${year} riaperto`); render();
  };
}

// ---------------- Altro: impostazioni ----------------
function viewAltro(v) {
  const s = app.sync, ai = app.ai, cfg = app.state.cfg;
  const years = yearsRange().slice().reverse();
  const lastB = lastBackup();
  const mode = localStorage.getItem(LS_RECEIPT) || (aiReady(ai) ? 'ai' : 'local');
  v.innerHTML = `<h1 class="pt">Impostazioni</h1><div class="altro">
  <section class="card"><h2>Esercizi</h2>
    ${years.map((y) => {
      const rec = app.state.years.get(String(y));
      const closed = app.ledger.isClosed(y);
      const canClose = !closed && `${y}-12-31` <= today();
      return `<div class="list-row static"><span><b>${y}</b> <span class="small muted">${closed ? `chiuso il ${fdate(rec.closedAt.slice(0, 10))} · risultato ${eur(rec.snapshot.risultato)}` : 'aperto'}${rec && rec.log && rec.log.some((l) => l.action === 'riapertura') ? ' · riaperto in passato' : ''}</span></span>
        ${closed ? `<button class="btn sm" data-reopen="${y}">Riapri</button>` : canClose ? `<button class="btn sm primary" data-close="${y}">Chiudi</button>` : '<span class="small muted">chiusura dal 31/12</span>'}</div>`;
    }).join('')}
  </section>

  <section class="card"><h2>Database e sincronizzazione</h2>
    <p class="small muted">Supabase personale (piano gratuito, regione UE). Riceve solo dati cifrati. Istruzioni nel file LEGGIMI.</p>
    <form class="form" id="sf">
      <label>URL del progetto<input name="url" value="${esc(s.cfg.url || '')}" placeholder="https://xxxx.supabase.co" autocapitalize="off"></label>
      <label>Chiave pubblica (anon / publishable)<input name="key" value="${esc(s.cfg.key || '')}" autocapitalize="off"></label>
      ${s.loggedIn ? `<p>Collegato come <b>${esc(s.cfg.session.email || '')}</b>${s.cfg.lastSync ? ` · ultima sincronizzazione ${ago(s.cfg.lastSync)}` : ''}</p>
        ${app.syncStatus.state === 'err' ? `<p class="banner warn small">${esc(app.syncStatus.msg)}</p>` : ''}
        <div class="actions"><button type="button" class="btn" data-signout>Scollega</button><span class="grow"></span><button type="button" class="btn primary" data-syncnow>Sincronizza ora</button></div>`
      : `<div class="grid2"><label>Email<input name="email" type="email" autocapitalize="off"></label><label>Password dell'utente Supabase<input name="pw" type="password"></label></div>
        <div class="actions"><button type="button" class="btn" data-signup>Crea utente</button><span class="grow"></span><button type="button" class="btn primary" data-signin>Accedi e sincronizza</button></div>`}
    </form>
  </section>

  <section class="card"><h2>Lettura con AI</h2>
    <p class="small muted">Facoltativa. Usi la tua chiave API e paghi a consumo il fornitore che scegli. La chiave resta solo su questo dispositivo. Al fornitore arriva solo la frase o la foto dello scontrino, mai il bilancio.</p>
    <form class="form" id="aif">
      <label>Fornitore<select name="provider">${Object.entries(PROVIDERS).map(([k, p]) => `<option value="${k}" ${ai.provider === k ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></label>
      <div data-ai><label>Chiave API<input name="key" type="password" value="${esc(ai.key || '')}" autocomplete="off"></label>
      <div class="grid2"><label>Modello<input name="model" value="${esc(ai.model || '')}" placeholder="${esc((PROVIDERS[ai.provider] || {}).model || '')}"></label>
      <label data-base>Indirizzo API<input name="base" value="${esc(ai.base || '')}" placeholder="https://…/v1"></label></div>
      <label>Scontrini<select name="receipt"><option value="ai" ${mode === 'ai' ? 'selected' : ''}>Con AI (più preciso)</option><option value="local" ${mode === 'local' ? 'selected' : ''}>OCR locale (la foto non esce dal telefono)</option></select></label></div>
      <div class="actions"><button type="button" class="btn" data-test>Prova</button><span class="grow"></span><button type="submit" class="btn primary">Salva</button></div>
    </form>
  </section>

  <section class="card"><h2>Aspetto</h2>
    <label>Colori<select id="theme">${THEMES.map(([k, l]) => `<option value="${k}" ${themeMode() === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <p class="small muted">${(() => { const t = sunTimes(new Date()); return `Oggi chiaro dalle ${hhmm(t.rise)} alle ${hhmm(t.set)}, scuro di notte (orari calcolati per il centro Italia). «Come iPhone / Mac» segue l'aspetto del sistema: su iPhone, con Aspetto «Automatico», cambia anch'esso al tramonto.`; })()}</p>
  </section>

  <section class="card"><h2>Preferenze</h2>
    <form class="form" id="pf">
      <label>Pagamento predefinito per le spese<select name="pay">${accountOptions(isPay, cfg.defaultPayment || 'carta')}</select></label>
      <label>Prospetti da mostrare per primi<select name="schema"><option value="ricl" ${(cfg.schema || 'ricl') === 'ricl' ? 'selected' : ''}>Riclassificati (EBITDA, EBIT, attivo corrente…)</option><option value="cee" ${cfg.schema === 'cee' ? 'selected' : ''}>Civilistici (schema del codice civile)</option></select></label>
      <label>Costo del capitale proprio per l'EVA (%)<input name="ke" inputmode="decimal" value="${fmtDec(cfg.ke ?? 12)}"></label>
      <label>Scorta di sicurezza di liquidità (€)<input name="scorta" inputmode="decimal" placeholder="Es. 30.000" value="${cfg.safetyCash ? inputNum(Math.round(cfg.safetyCash * 100)) : ''}"></label>
      <p class="small muted">La liquidità oltre questa soglia (conto corrente e contanti, meno le carte da addebitare, più la liquidità sul conto del broker) è la «Liquidità disponibile per investimenti finanziari», in Bilancio, in Indici e in The Portfolio.</p>
      <label>Soglia per chiedere «spesa o bene durevole?» (€)<input name="thr" inputmode="decimal" value="${cfg.durableThreshold ?? 500}"></label>
      <div class="actions"><span class="grow"></span><button class="btn primary" type="submit">Salva</button></div>
    </form>
  </section>

  ${pfSection()}

  <section class="card"><h2>Importazione movimenti</h2>
    <p class="small muted">Scegli la fonte (carta o conto) e carica il file scaricato dalla banca. I movimenti vengono letti su questo dispositivo, classificati e registrati solo dopo la tua revisione.${(app.state.cfg.rules || []).length ? ` Regole imparate: ${(app.state.cfg.rules || []).length}.` : ''}</p>
    <div class="actions wrap"><button class="btn primary" data-import>Importa movimenti</button>${(app.state.cfg.rules || []).length ? '<button class="btn" data-rules>Regole imparate</button>' : ''}</div>
  </section>

  <section class="card"><h2>Backup ed esportazione</h2>
    <p class="small muted">${lastB ? 'Ultimo backup ' + ago(lastB) : 'Nessun backup ancora'}. Il backup è cifrato e si chiama sempre «${BACKUP_FILE}»: su iPhone scegli «Salva su File», sempre nella stessa cartella di iCloud Drive, e conferma «Sostituisci» per sovrascrivere il precedente.</p>
    <label>Promemoria backup<select id="bkfreq">${BACKUP_FREQ.map(([k, l]) => `<option value="${k}" ${(cfg.backupFreq || 'week') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <p class="small muted">Quando è il momento, all'apertura dell'app compare l'avviso «Esegui backup ora».</p>
    <div class="actions wrap"><button class="btn primary" data-backup>Salva backup cifrato</button><label class="btn">Ripristina backup<input type="file" accept=".json,application/json" hidden data-restore></label></div>
    <div class="actions wrap"><button class="btn" data-csv>Tutte le scritture (CSV)</button><button class="btn" data-json>Dati leggibili (JSON)</button></div>
    <p class="small muted">CSV e JSON leggibili non sono cifrati: conservali con cura. Il formato è standard (partita doppia) e si apre con Excel, Numbers o qualunque altro software.</p>
  </section>

  <section class="card"><h2>Sicurezza</h2>
    <p class="small muted">Archivio cifrato con AES-256-GCM, chiave derivata dalla password (PBKDF2, 310.000 iterazioni). L'app si blocca dopo 15 minuti in background.</p>
    <div class="actions wrap"><button class="btn" data-chpw>Cambia password</button><button class="btn" data-lock>Blocca ora</button><button class="btn danger" data-wipe>Cancella dati da questo dispositivo</button></div>
  </section>

  <section class="card"><h2>Ripartire da zero</h2>
    <p class="small muted">Elimina tutte le registrazioni (saldi di apertura compresi) e gli esercizi chiusi, su tutti i dispositivi collegati. Restano conti, categorie, fonti di importazione, regole imparate, password e database. Prima viene salvato un backup.</p>
    <div class="actions wrap"><button class="btn danger" data-reset>Elimina tutte le registrazioni</button></div>
  </section>
  </div><p class="center small muted">The Ledger ${VERSION} · i tuoi dati, il tuo codice<br><button class="link small" data-update>Cerca aggiornamenti</button></p>`;

  // Esercizi
  v.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => closingWizard(Number(b.dataset.close))));
  v.querySelectorAll('[data-reopen]').forEach((b) => (b.onclick = () => reopenYear(Number(b.dataset.reopen))));

  // Sync
  const sf = $('#sf');
  const saveServer = () => {
    const changedServer = sf.url.value.trim().replace(/\/+$/, '') !== (s.cfg.url || '');
    s.setServer(sf.url.value.trim(), sf.key.value.trim());
    if (changedServer) { delete s.cfg.lastTs; s.save(); }
  };
  sf.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-signin]')) {
        saveServer();
        await s.signIn(sf.email.value.trim(), sf.pw.value);
        await runSync(true); viewAltro(v);
      }
      if (e.target.closest('[data-signup]')) {
        saveServer();
        const ok = await s.signUp(sf.email.value.trim(), sf.pw.value);
        if (ok) { await runSync(true); viewAltro(v); }
        else toast('Utente creato: conferma l\'email ricevuta, poi premi «Accedi e sincronizza».');
      }
      if (e.target.closest('[data-syncnow]')) { saveServer(); await runSync(true); viewAltro(v); }
      if (e.target.closest('[data-signout]')) { s.signOut(); toast('Database scollegato da questo dispositivo'); viewAltro(v); renderStatus(); }
    } catch (err) { toast(err.message, 'err'); }
  });

  // AI
  const aif = $('#aif');
  const aiVis = () => {
    const p = aif.provider.value;
    $('[data-ai]', aif).hidden = p === 'none';
    $('[data-base]', aif).hidden = p !== 'compatible';
    aif.model.placeholder = (PROVIDERS[p] || {}).model || '';
  };
  aif.provider.onchange = aiVis; aiVis();
  const readAI = () => ({ provider: aif.provider.value, key: aif.key.value.trim(), model: aif.model.value.trim(), base: aif.base.value.trim() });
  aif.onsubmit = (e) => { e.preventDefault(); app.ai = readAI(); saveAIConfig(app.ai); localStorage.setItem(LS_RECEIPT, aif.receipt.value); toast('Impostazioni AI salvate'); };
  $('[data-test]', aif).onclick = async () => {
    try {
      const r = await aiParse(readAI(), { text: 'ieri benzina 60 euro con carta' }, accs(), today());
      toast(`Funziona: ${r.desc} · ${r.amount} € · ${accName(r.categoryId)}`);
    } catch (err) { toast('Errore: ' + err.message, 'err'); }
  };

  // Aspetto
  $('#theme').onchange = (e) => { localStorage.setItem(LS_THEME, e.target.value); applyTheme(); };

  // Preferenze
  $('#pf').onsubmit = async (e) => {
    e.preventDefault();
    await persistCfg({ defaultPayment: e.target.pay.value, durableThreshold: parseAmount(e.target.thr.value) || 500, schema: e.target.schema.value, ke: isNaN(parseAmount(e.target.ke.value)) ? 12 : parseAmount(e.target.ke.value), safetyCash: Math.max(0, parseAmount(e.target.scorta.value) || 0) });
    app.schema = e.target.schema.value;
    toast('Preferenze salvate');
  };

  // The Portfolio
  bindPfSection(v);

  // Backup
  $('[data-backup]', v).onclick = exportBackup;
  $('#bkfreq', v).onchange = async (e) => { localStorage.removeItem(LS_SNOOZE); await persistCfg({ backupFreq: e.target.value }); toast('Promemoria aggiornato'); };
  $('[data-restore]', v).onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      let n;
      try { n = await app.store.importBackup(data); }
      catch (ex) {
        if (ex.code !== 'oldpw') throw ex;
        const pw = await askPassword('Backup con la password di prima', 'Questo backup è stato salvato con una password precedente dell’archivio. Inseriscila per ripristinarlo.');
        if (!pw) return;
        n = await app.store.importBackup(data, pw);
      }
      app.state = await app.store.loadState(); app.ledger = new Ledger(app.state);
      toast(`Ripristinati ${n} elementi`); scheduleSync(); render();
    } catch (err) { toast(err.message, 'err'); }
  };
  $('[data-csv]', v).onclick = () => exportCSV(app.ledger.entriesSorted());
  $('[data-json]', v).onclick = () => {
    const data = { app: 'bilancio-personale', exported: new Date().toISOString(), accounts: [...app.state.accounts.values()], entries: app.ledger.entriesSorted(), years: [...app.state.years.values()], settings: app.state.cfg };
    download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `bilancio-dati-${today()}.json`);
  };
  $('[data-lock]', v).onclick = lockApp;
  $('[data-chpw]', v).onclick = changePassword;
  $('[data-reset]', v).onclick = resetEntries;
  $('[data-import]', v).onclick = importWizard;
  if ($('[data-rules]', v)) $('[data-rules]', v).onclick = rulesEditor;
  // Scarica subito l'ultima versione dell'app (i dati non vengono toccati).
  $('[data-update]', v).onclick = async () => {
    try {
      const reg = navigator.serviceWorker && (await navigator.serviceWorker.getRegistration());
      if (reg) await reg.update();
      if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
    } catch {}
    location.reload();
  };
  $('[data-wipe]', v).onclick = async () => {
    if (await confirmBox('Cancella dati da questo dispositivo', 'Vengono cancellati i dati salvati su questo dispositivo. Se il database è collegato o hai un backup, potrai recuperarli. Continuare?', 'Cancella', true)) {
      await app.store.wipe(); localStorage.removeItem('bp.sync'); app.sync = new Sync(); renderSetup();
    }
  };
}

async function resetEntries() {
  const n = app.state.entries.size;
  if (!n) return toast('Non ci sono registrazioni da eliminare');
  const m = modal('Elimina tutte le registrazioni', `<p>Stai per eliminare <b>${n} registrazioni</b>, saldi di apertura compresi, su questo e sugli altri dispositivi collegati. Conti, categorie, fonti e regole restano.</p>
    <p class="small muted">Prima viene preparato un backup cifrato: salvalo, così potrai tornare indietro.</p>
    <form class="form" id="rsf"><label>Per confermare scrivi <b>AZZERA</b><input name="ok" autocomplete="off" autocapitalize="characters"></label>
    <div class="actions"><span class="grow"></span><button class="btn danger" type="submit">Elimina tutto</button></div></form>`);
  $('#rsf', m.el).onsubmit = async (e) => {
    e.preventDefault();
    if (e.target.ok.value.trim().toUpperCase() !== 'AZZERA') return toast('Scrivi AZZERA per confermare', 'err');
    await exportBackup();
    for (const id of [...app.state.entries.keys()]) await app.store.remove('ent:' + id);
    for (const y of [...app.state.years.keys()]) await app.store.remove('yr:' + y);
    app.state.entries.clear(); app.state.years.clear();
    changed();
    m.close();
    toast('Registrazioni eliminate: puoi inserire i nuovi saldi di apertura');
    app.tab = 'registra'; render();
  };
}

async function exportBackup() {
  const data = await app.store.exportBackup();
  const name = BACKUP_FILE;
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  try {
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPhone|iPad|Mac/.test(navigator.userAgent) && 'ontouchend' in document) {
      await navigator.share({ files: [file], title: 'Backup The Ledger' });
    } else download(blob, name);
    const now = Date.now();
    localStorage.setItem(LS_BACKUP, String(now));
    localStorage.removeItem(LS_SNOOZE);
    await persistCfg({ lastBackup: now });
    toast('Backup pronto');
    render();
  } catch (e) { if (e.name !== 'AbortError') toast(e.message, 'err'); }
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------- Importazione estratti conto ----------------
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s\-/.(])([a-zàèéìòù])/g, (m, a, b) => a + b.toUpperCase());

function ensureDefaultAccount(id) {
  if (!id || app.state.accounts.has(id)) return null;
  return defaultAccounts().find((a) => a.id === id) || null;
}

async function readStatement(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  const unknown = 'Non riconosco questo file. L\'app legge gli estratti American Express (Excel o PDF) e i movimenti UniCredit di conto corrente e carta (Excel .xls).';
  if (data[0] === 0x25 && data[1] === 0x50) { // %PDF
    const pages = await readPdfLines(data);
    if (!isAmex(pages)) throw new Error(unknown);
    return { ...parseAmex(pages), account: 'card', format: 'amex' };
  }
  if (data[0] === 0x50 && data[1] === 0x4b) { // .xlsx (zip)
    const sheets = await readXlsx(data);
    if (isAmexXlsx(sheets)) return { ...parseAmexXlsx(sheets), account: 'card', format: 'amex' };
    const det = detectBankTable(sheets);
    if (det) return { ...(det.type === 'uc-bank' ? parseUniCreditBank(sheets, det) : parseUniCreditCard(sheets, det)), format: det.type };
    throw new Error(unknown);
  }
  const sheets = readXls(data); // .xls binario, HTML o CSV
  const det = detectBankTable(sheets);
  if (det) return { ...(det.type === 'uc-bank' ? parseUniCreditBank(sheets, det) : parseUniCreditCard(sheets, det)), format: det.type };
  throw new Error(unknown);
}

// Fonti dei movimenti: ogni fonte ha un tipo di file e il conto su cui registrare.
const SOURCE_FORMATS = {
  amex: { label: 'American Express (Excel o PDF)', kind: 'card', how: 'Dall\'app o dal sito American Express apri l\'estratto conto del mese e scaricalo in Excel (consigliato) oppure in PDF.' },
  'uc-bank': { label: 'UniCredit, conto corrente (Excel .xls)', kind: 'bank', how: 'Dal sito UniCredit (dall\'app non si può): I miei conti → elenco movimenti → Scarica → Export XLS.' },
  'uc-card': { label: 'UniCredit, carta di credito (Excel .xls)', kind: 'card', how: 'Dal sito UniCredit: sezione Carte → movimenti della carta → Scarica in Excel.' },
};
const LS_SOURCE = 'bp.lastSource';

function getSources() {
  if (app.state.cfg.sources && app.state.cfg.sources.length) return app.state.cfg.sources;
  const find = (re, group) => (accs().find((a) => a.group === group && re.test(a.name)) || {}).id || null;
  return [
    { id: 'src-amex', name: 'Carta American Express', format: 'amex', account: find(/amex|american/i, 'debiti_breve') },
    { id: 'src-flexia', name: 'Carta Flexia UniCredit', format: 'uc-card', account: find(/flexia/i, 'debiti_breve') },
    { id: 'src-ucbank', name: 'Conto corrente UniCredit', format: 'uc-bank', account: find(/unicredit/i, 'liquidita') || find(/conto/i, 'liquidita') },
  ];
}
async function saveSources(list) { await persistCfg({ sources: list }); }
const sourceGroup = (fmt) => (SOURCE_FORMATS[fmt].kind === 'card' ? 'debiti_breve' : 'liquidita');
const liveAccount = (id) => { const a = id && app.state.accounts.get(id); return a && !a.archived ? a : null; };

function importWizard() {
  const m = modal('Importa movimenti', `<div id="impsrc"></div><div id="impres"></div>`, { wide: true });
  let sel = localStorage.getItem(LS_SOURCE);
  const draw = () => {
    const sources = getSources();
    if (!sources.some((x) => x.id === sel)) sel = null;
    const src = sources.find((x) => x.id === sel);
    $('#impsrc', m.el).innerHTML = `
      <p class="small muted">Scegli da dove arrivano i movimenti, poi carica il file scaricato dalla banca. Il file viene letto solo su questo dispositivo: nulla viene inviato a nessuno.</p>
      <div class="src-list" role="radiogroup" aria-label="Fonte dei movimenti">
        ${sources.map((x) => { const acc = liveAccount(x.account); return `<button class="src ${x.id === sel ? 'on' : ''}" role="radio" aria-checked="${x.id === sel}" data-src="${x.id}"><b>${esc(x.name)}</b><span class="small muted">${acc ? 'Registra su: ' + esc(acc.name) : 'Il conto verrà creato al primo import'}</span></button>`; }).join('')}
        <button class="src add" data-addsrc><b>+ Aggiungi fonte</b><span class="small muted">Un'altra carta o un altro conto</span></button>
      </div>
      ${src ? `<div class="src-step">
        <p class="small">${esc(SOURCE_FORMATS[src.format].how)}</p>
        <div class="actions wrap"><label class="btn primary">Carica il file<input type="file" accept=".xlsx,.xls,.csv,.pdf,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden id="impf"></label>
        <button class="link" data-editsrc>Modifica questa fonte</button></div></div>` : ''}`;
    const f = $('#impf', m.el);
    if (f) f.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const box = $('#impres', m.el);
      box.innerHTML = '<p class="muted">Leggo il file…</p>';
      try {
        const parsed = await readStatement(file);
        if (parsed.format !== src.format) throw new Error(`Questo file sembra «${SOURCE_FORMATS[parsed.format].label}», ma hai scelto la fonte «${src.name}». Scegli la fonte giusta oppure controlla di aver scaricato il file corretto.`);
        if (!parsed.txns.length) throw new Error('Nel file non ci sono movimenti.');
        renderImport(box, setupImport(parsed, file.name, src), m);
      } catch (err) { box.innerHTML = `<p class="banner warn">${esc(err.message)}</p>`; }
      e.target.value = '';
    };
  };
  m.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-src]');
    if (b) { sel = b.dataset.src; localStorage.setItem(LS_SOURCE, sel); $('#impres', m.el).innerHTML = ''; draw(); return; }
    if (e.target.closest('[data-addsrc]')) return sourceForm(null, (id) => { sel = id; localStorage.setItem(LS_SOURCE, id); draw(); });
    if (e.target.closest('[data-editsrc]')) return sourceForm(getSources().find((x) => x.id === sel), (id) => { sel = id; draw(); });
  });
  draw();
}

function sourceForm(src, done) {
  const isNew = !src;
  const s0 = src ? { ...src } : { id: 'src-' + uid().slice(0, 8), name: '', format: 'amex', account: null };
  const m = modal(isNew ? 'Nuova fonte' : 'Modifica fonte', `<form class="form" id="srcf">
    <label>Nome<input name="name" value="${esc(s0.name)}" placeholder="Es. Carta Amex Oro, Conto UniCredit cointestato" required></label>
    <label>Tipo di file<select name="format">${Object.entries(SOURCE_FORMATS).map(([k, f]) => `<option value="${k}" ${s0.format === k ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select></label>
    <label>Registra i movimenti su<select name="account"></select></label>
    <p class="small muted">Per un'altra banca o un'altra carta serve aggiungere il suo formato: mandami un file di esempio e lo aggiungo.</p>
    <div class="actions">${isNew ? '' : '<button type="button" class="btn danger" data-del>Elimina fonte</button>'}<span class="grow"></span><button class="btn primary" type="submit">Salva</button></div></form>`);
  const f = $('#srcf', m.el);
  const fill = () => {
    const g = sourceGroup(f.format.value);
    const cur = liveAccount(s0.account) && liveAccount(s0.account).group === g ? s0.account : '__new';
    f.account.innerHTML = accs().filter((a) => a.group === g).map((a) => `<option value="${a.id}" ${a.id === cur ? 'selected' : ''}>${esc(a.name)}</option>`).join('') +
      `<option value="__new" ${cur === '__new' ? 'selected' : ''}>+ Crea un nuovo conto con il nome della fonte</option>`;
  };
  f.format.onchange = fill; fill();
  m.el.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-del]')) return;
    if (!(await confirmBox('Elimina fonte', `Eliminare la fonte «${esc(s0.name)}»? I movimenti già importati e il conto collegato restano.`, 'Elimina', true))) return;
    await saveSources(getSources().filter((x) => x.id !== s0.id));
    m.close(); done(null);
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const name = f.name.value.trim();
    if (!name) return toast('Inserisci un nome', 'err');
    const out = { ...s0, name, format: f.format.value, account: f.account.value === '__new' ? null : f.account.value };
    const list = getSources().filter((x) => x.id !== out.id);
    const pos = getSources().findIndex((x) => x.id === out.id);
    list.splice(pos < 0 ? list.length : pos, 0, out);
    await saveSources(list);
    m.close(); done(out.id);
  };
}

function setupImport(parsed, fileName, source) {
  const isCard = parsed.account === 'card';
  const imp = {
    parsed, fileName, isCard, source,
    main: liveAccount(source.account) ? source.account : '__new',
    newName: source.name,
    bank: (accs().find((a) => a.group === 'liquidita' && /conto/i.test(a.name)) || accs().find((a) => a.group === 'liquidita') || {}).id,
    marketplaceDefault: app.state.cfg.marketplaceDefault || '',
    rules: [...(app.state.cfg.rules || [])],
    newRules: new Map(),
  };
  const openings = app.ledger.entriesSorted().filter((e) => e.source === 'apertura');
  imp.openDate = openings.length ? openings[0].date : null;
  const seen = new Map();
  imp.rows = parsed.txns.map((t) => {
    const base = parsed.issuer === 'American Express' ? txnBaseKey(parsed.card, t) : genericBaseKey(parsed, t);
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    return { t, key: `${base}|${n}`, include: true, flags: [] };
  });
  classifyRows(imp);
  checkRows(imp);
  return imp;
}

function classifyRows(imp, onlyUnset = false) {
  const all = app.ledger.accountsAll().concat(defaultAccounts().filter((d) => !app.state.accounts.has(d.id)));
  const rules = imp.rules.concat([...imp.newRules].map(([key, acc]) => ({ key, acc })));
  for (const r of imp.rows) {
    if (onlyUnset && r.acc) continue;
    if (r.manual) continue;
    const c = imp.parsed.account === 'bank'
      ? classifyBank(r.t, all, rules)
      : classify(r.t, all, rules, { marketplaceDefault: imp.marketplaceDefault, bankAccount: imp.bank });
    // F24: se c'è un debito per le imposte sui titoli dell'anno prima, probabilmente è quello che si sta pagando.
    if (c.acc === 'e_tasse' && /f23|f24|deleghe|entratel/i.test(r.t.desc || '') && !r.t.credit) {
      const due = -app.ledger.balanceOf('pf_tax', `${yearOf(r.t.date) - 1}-12-31`), left = -app.ledger.balanceOf('pf_tax', r.t.date);
      if (due > 0 && left > 0 && r.t.amount >= due * 0.5 && r.t.amount <= due * 1.5) Object.assign(c, { acc: 'pf_tax', how: `F24: sembra il pagamento delle imposte sui titoli (stimate ${eur(due)}). Se riguarda altro, cambia categoria`, sure: false });
    }
    r.acc = c.acc; r.how = c.how; r.sure = c.sure; r.marketplace = !!c.marketplace;
    r.spread = r.acc === 'e_assic' && !r.t.credit;
  }
}

// Esclude ciò che è già registrato: stessa importazione, oppure stesso importo sullo stesso conto in date vicine.
function checkRows(imp) {
  const existing = app.ledger.entriesSorted();
  const keys = new Set(existing.filter((e) => e.importKey).map((e) => e.importKey));
  for (const r of imp.rows) {
    r.flags = []; r.include = true;
    if (imp.openDate && r.t.date < imp.openDate) { r.flags.push('Prima della data di apertura dei conti: è già compresa nei saldi iniziali'); r.include = false; }
    if (app.ledger.isClosed(yearOf(r.t.date))) { r.flags.push(`Esercizio ${yearOf(r.t.date)} chiuso`); r.include = false; }
    if (keys.has(r.key)) { r.flags.push('Già importata'); r.include = false; continue; }
    if (imp.main === '__new' || !r.include) continue;
    const d0 = parseYmd(r.t.date).getTime();
    const other = app.ledger.account(r.acc);
    const days = other && ['asset', 'liability'].includes(other.type) ? 7 : 3;
    const twin = existing.find((e) => e.source !== 'apertura' && e.importKey !== r.key && Math.abs(parseYmd(e.date).getTime() - d0) <= days * 86400000 &&
      e.lines.some((l) => l.acc === imp.main && (r.t.credit ? l.d : l.c) === r.t.amount));
    if (twin) { r.flags.push(`Già presente il ${fdate(twin.date)}: «${twin.desc}»${twin.importKey ? ' (da un altro estratto)' : ''}`); r.include = false; }
  }
}

function categoryOptions(r, selected, main) {
  const filter = (a) => a.id !== main && a.type !== 'equity' && (
    r.t.credit ? (a.type === 'income' || a.type === 'expense' || isBS(a)) : (a.type === 'expense' || isBS(a) || a.type === 'income'));
  let html = accountOptions(filter, selected, { empty: true });
  const d = ensureDefaultAccount(selected);
  if (d) html += `<option value="${selected}" selected>${esc(d.name)} (nuova)</option>`;
  return html;
}

function renderImport(box, imp, m) {
  const p = imp.parsed;
  const rows = imp.rows;
  const active = rows.filter((r) => r.include);
  const todo = active.filter((r) => !r.acc);
  const sum = (list, pred) => list.filter(pred).reduce((t, r) => t + r.t.amount, 0);
  const inLabel = imp.isCard ? 'CR' : 'entrata';
  const rowHtml = (r, i) => {
    const t = r.t;
    const amt = `${eur(t.amount)}${t.credit ? ` <span class="cr">${inLabel}</span>` : ''}`;
    const isTransfer = t.kind === 'pagamento' || t.kind === 'trasferimento';
    return `<div class="imp-row ${r.include ? '' : 'off'} ${!r.acc && r.include ? 'needs' : ''}">
      <div class="imp-top"><span class="imp-desc">${esc(titleCase(t.merchant && p.account === 'bank' ? t.merchant : t.desc))}</span><span class="num">${amt}</span></div>
      <div class="small muted">${fdate(t.date)}${t.hint ? ' · ' + esc(t.hint) : ''}${r.how ? ` · <i>${esc(r.how)}</i>` : ''}${r.marketplace ? ' · acquisto da marketplace' : ''}</div>
      ${p.account === 'bank' && t.merchant !== t.desc ? `<div class="small muted imp-full">${esc(t.desc)}</div>` : ''}
      <label class="sr" for="cat${i}">${isTransfer ? 'Conto collegato' : 'Categoria'}</label>
      <select id="cat${i}" data-cat="${i}" class="${r.acc ? '' : 'todo'}">${categoryOptions(r, r.acc, imp.main)}</select>
      <div class="imp-opts small">
        <label class="check"><input type="checkbox" data-inc="${i}" ${r.include ? 'checked' : ''}> Importa</label>
        ${r.acc === 'e_assic' || r.spread ? `<label class="check"><input type="checkbox" data-spread="${i}" ${r.spread ? 'checked' : ''}> Spalma su 12 mesi</label>` : ''}
      </div>
      ${r.flags.map((f) => `<div class="small flag">${esc(f)}</div>`).join('')}
    </div>`;
  };
  const idx = rows.map((r, i) => i);
  const needIdx = idx.filter((i) => rows[i].include && !rows[i].acc);
  const okIdx = idx.filter((i) => !needIdx.includes(i));
  const check = p.check.noTotals
    ? `<div class="small muted">Il file non contiene i totali dell'estratto: dopo l'importazione confronta il saldo del conto con quello della banca.</div>`
    : `<div class="small ${p.check.ok ? 'ok' : 'bad'}">${p.check.ok ? `✓ Totali verificati con l'estratto: addebiti ${eur(p.check.debits)}, accrediti ${eur(p.check.credits)}` : '⚠ ' + esc(p.check.msgs.join(' · '))}</div>`;
  box.innerHTML = `
    <div class="imp-head">
      <div><b>${esc(p.product || p.issuer)}</b> ${esc(p.issuer === 'American Express' ? p.card : '')}<br><span class="small muted">Movimenti dal ${fdate(p.period && p.period.from)} al ${fdate(p.period && p.period.to)} · ${rows.length} righe</span></div>
      ${check}
    </div>
    <p class="small imp-dest">Registra su: <b>${imp.main === '__new' ? esc(imp.newName) + '</b> (nuovo conto, creato con l\'importazione)' : esc(accName(imp.main)) + '</b>'}</p>
    <div class="grid3 imp-set">
      ${imp.isCard && p.issuer === 'American Express' ? `<label>Addebitata sul conto<select id="imp-bank">${accountOptions((a) => a.group === 'liquidita', imp.bank)}</select></label>` : ''}
      ${imp.isCard ? `<label>Acquisti Amazon e simili<select id="imp-mkt"><option value="">Chiedi ogni volta</option>${accountOptions(isCostOrAsset, imp.marketplaceDefault)}</select></label>` : ''}
    </div>
    ${imp.openDate ? '' : '<p class="banner warn small">Non hai ancora inserito i saldi di apertura: conviene farlo prima, altrimenti questi movimenti si sommano a saldi incompleti.</p>'}
    ${needIdx.length ? `<h3 class="sec">Da classificare (${needIdx.length})</h3><p class="small muted">Scegli la categoria o, per pagamenti di carte, prelievi e giroconti, il conto collegato. L'app ricorderà la scelta per gli stessi esercenti o controparti (non per Amazon e i marketplace).</p>${needIdx.map((i) => rowHtml(rows[i], i)).join('')}` : ''}
    <h3 class="sec">${needIdx.length ? 'Classificati' : 'Movimenti'} (${okIdx.length})</h3>
    ${okIdx.map((i) => rowHtml(rows[i], i)).join('')}
    <div class="imp-foot">
      <div class="small">${active.length} da importare · uscite ${eur(sum(active, (r) => !r.t.credit))} · entrate ${eur(sum(active, (r) => r.t.credit))}${todo.length ? ` · <span class="bad">${todo.length} senza categoria</span>` : ''}</div>
      <button class="btn primary" id="imp-go" ${todo.length || !active.length ? 'disabled' : ''}>Importa ${active.length} movimenti</button>
    </div>`;
  const rerender = () => { const body = box.closest('.modal-body'); const y = body.scrollTop; renderImport(box, imp, m); body.scrollTop = y; };
  if ($('#imp-bank', box)) $('#imp-bank', box).onchange = (e) => { imp.bank = e.target.value; for (const r of rows) if (r.t.kind === 'pagamento' && !r.manual) r.acc = imp.bank; checkRows(imp); rerender(); };
  if ($('#imp-mkt', box)) $('#imp-mkt', box).onchange = (e) => { imp.marketplaceDefault = e.target.value; for (const r of rows) if (r.marketplace && !r.manual) r.acc = null; classifyRows(imp, true); rerender(); };
  box.onchange = (e) => {
    const c = e.target.closest('[data-cat]');
    if (c) {
      const r = rows[Number(c.dataset.cat)];
      r.acc = c.value || null; r.manual = true; r.how = 'scelta tua'; r.spread = r.acc === 'e_assic' && !r.t.credit;
      const k = merchantKey(r.t);
      if (r.acc && !r.marketplace && r.t.kind !== 'premio' && r.t.kind !== 'pagamento' && k) {
        imp.newRules.set(k, r.acc);
        for (const o of rows) if (o !== r && !o.manual && merchantKey(o.t) === k && o.t.credit === r.t.credit) { o.acc = r.acc; o.how = 'come la riga sopra'; }
      }
      checkRows(imp);
      return rerender();
    }
    const inc = e.target.closest('[data-inc]');
    if (inc) { rows[Number(inc.dataset.inc)].include = inc.checked; return rerender(); }
    const sp = e.target.closest('[data-spread]');
    if (sp) rows[Number(sp.dataset.spread)].spread = sp.checked;
  };
  $('#imp-go', box).onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = 'Importo…';
    try { const n = await commitImport(imp); m.close(); toast(`Importati ${n} movimenti`); render(); }
    catch (err) { toast(err.message, 'err'); e.target.disabled = false; e.target.textContent = 'Importa'; }
  };
}

async function commitImport(imp) {
  let main = imp.main;
  if (main === '__new') {
    const acc = imp.isCard
      ? { id: 'a_' + uid().slice(0, 8), code: '', name: imp.newName, type: 'liability', group: 'debiti_breve' }
      : { id: 'a_' + uid().slice(0, 8), code: '', name: imp.newName, type: 'asset', group: 'liquidita' };
    await persistAccount(acc);
    main = acc.id;
    // La fonte ricorda il conto appena creato
    await saveSources(getSources().map((x) => (x.id === imp.source.id ? { ...x, account: main } : x)));
  }
  let n = 0;
  for (const r of imp.rows) {
    if (!r.include) continue;
    const t = r.t;
    if (!r.acc) throw new Error('Ci sono righe senza categoria');
    const missing = ensureDefaultAccount(r.acc);
    if (missing) await persistAccount(missing);
    const other = app.ledger.account(r.acc);
    // Dal punto di vista del conto importato: entrata = dare sul conto, uscita = avere.
    const lines = t.credit ? [{ acc: main, d: t.amount }, { acc: r.acc, c: t.amount }] : [{ acc: r.acc, d: t.amount }, { acc: main, c: t.amount }];
    let form = null;
    if (isBS(other)) form = t.credit ? { type: 'trasferimento', fromId: r.acc, toId: main } : { type: 'trasferimento', fromId: main, toId: r.acc };
    else if (!t.credit && other.type === 'expense') form = { type: 'spesa', categoryId: r.acc, payId: main, currency: 'EUR' };
    else if (t.credit && other.type === 'income' && !imp.isCard) form = { type: 'entrata', categoryId: r.acc, payId: main, currency: 'EUR' };
    const label = imp.parsed.account === 'bank' ? (t.kind === 'pagamento' ? 'Addebito carta di credito' : t.merchant || t.desc) : t.kind === 'pagamento' ? 'Addebito estratto conto carta' : t.desc;
    const entry = makeEntry({ id: uid(), date: t.date, desc: titleCase(label).slice(0, 120), lines, source: 'import',
      spread: r.spread ? { months: 12 } : null, deductible: !t.credit && !!other.deductible, tags: ['import:' + (imp.parsed.issuer || '')] });
    if (form) entry.form = form;
    entry.importKey = r.key;
    entry.original = t.desc + (t.hint ? ` (${t.hint})` : '');
    entry.created = Date.now();
    const errs = validateEntry(entry, app.ledger);
    if (errs.length) throw new Error(`${entry.desc}: ${errs.join(' · ')}`);
    await persistEntry(entry);
    n++;
  }
  const rules = (app.state.cfg.rules || []).filter((x) => !imp.newRules.has(x.key));
  for (const [key, acc] of imp.newRules) rules.push({ key, acc, at: today() });
  await persistCfg({ rules, marketplaceDefault: imp.marketplaceDefault });
  return n;
}

function rulesEditor() {
  const rules = [...(app.state.cfg.rules || [])].sort((a, b) => a.key.localeCompare(b.key));
  const m = modal('Regole imparate', `<p class="small muted">Esercenti che l'app classifica da sola perché hai scelto tu la categoria in un'importazione precedente.</p>
    <div id="rl">${rules.map((r, i) => `<div class="op-row"><span>«${esc(r.key)}» → ${esc(accName(r.acc))}</span><button class="icon-btn" data-del="${i}" aria-label="Elimina regola">✕</button></div>`).join('') || '<p class="muted">Nessuna regola.</p>'}</div>`);
  m.el.onclick = async (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    rules.splice(Number(b.dataset.del), 1);
    await persistCfg({ rules });
    m.close(); rulesEditor();
  };
}

function exportCSV(list) {
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const rows = [['Data', 'ID', 'Descrizione', 'Codice conto', 'Conto', 'Tipo conto', 'Dare', 'Avere', 'Origine', 'Competenza mesi', 'Valuta', 'Importo valuta', 'Detraibile'].map(q).join(';')];
  for (const e of [...list].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    for (const l of e.lines) {
      const a = app.ledger.account(l.acc) || {};
      rows.push([fdate(e.date), e.id, e.desc, a.code, a.name, TYPES[a.type], l.d ? csvNum(l.d) : '', l.c ? csvNum(l.c) : '', e.source, e.spread ? e.spread.months : '', e.fx ? e.fx.cur : '', e.fx ? e.fx.amount : '', e.deductible ? 'sì' : ''].map(q).join(';'));
    }
  }
  download(new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `bilancio-scritture-${today()}.csv`);
}

boot().catch((e) => { document.getElementById('root').innerHTML = `<p style="padding:2rem">Errore di avvio: ${esc(e.message)}</p>`; });
