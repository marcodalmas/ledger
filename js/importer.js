// importer.js — Lettura degli estratti conto in PDF e classificazione automatica dei movimenti.
// Il PDF viene letto sul dispositivo (pdf.js incluso nell'app): nulla viene inviato fuori.
import { norm, guessAccount, toNumber } from './parse.js';

// ---------- Lettura del PDF ----------
let pdfjs = null;
async function loadPdfJs() {
  if (pdfjs) return pdfjs;
  pdfjs = await import('./vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
  return pdfjs;
}

// Restituisce, pagina per pagina, le righe di testo con le posizioni delle parole.
export async function readPdfLines(data) {
  const lib = await loadPdfJs();
  const doc = await lib.getDocument({ data, isEvalSupported: false }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    pages.push(groupLines(tc.items.filter((i) => i.str && i.str.trim()).map((i) => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5] }))));
  }
  return pages;
}

export function groupLines(items) {
  const lines = [];
  for (const it of items.slice().sort((a, b) => b.y - a.y || a.x - b.x)) {
    let l = lines.find((L) => Math.abs(L.y - it.y) < 2.5);
    if (!l) { l = { y: it.y, items: [] }; lines.push(l); }
    l.items.push(it);
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => b.y - a.y);
}

// ---------- Estratto conto American Express (Italia) ----------
const DATE6 = /^(\d{2})\.(\d{2})\.(\d{2})$/;
const DATE8 = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const AMOUNT = /^-?\d{1,3}(\.\d{3})*,\d{2}$/;
const d6 = (s) => { const m = s.match(DATE6); return m ? `20${m[3]}-${m[2]}-${m[1]}` : null; };
const d8 = (s) => { const m = s.match(DATE8); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const cents = (s) => Math.round(toNumber(s) * 100);

export function isAmex(pages) {
  return pages.some((lines) => lines.some((l) => l.items.some((i) => /American Express/i.test(i.s))));
}

export function parseAmex(pages) {
  const out = { issuer: 'American Express', product: '', card: '', closing: null, period: null, summary: null, txns: [], totals: {}, warnings: [] };
  let section = 'pre'; // pre (pagamenti/accrediti prima dei nuovi addebiti) | nuovi | altri | fine
  let last = null;
  for (const lines of pages) {
    let euroX = 480, fxX = 340, descX = 110;
    for (let li = 0; li < lines.length; li++) {
      const items = lines[li].items;
      const text = items.map((i) => i.s).join(' ');
      if (!out.product) { const p = items.find((i) => /^Carta .*American Express$/i.test(i.s)); if (p) out.product = p.s; }
      if (/^Titolare$/.test(items[0].s) && lines[li + 1]) {
        const nx = lines[li + 1].items;
        const card = nx.find((i) => /x{4}-x+-\d+/i.test(i.s));
        if (card && !out.card) out.card = card.s;
        const dates = nx.map((i) => d8(i.s)).filter(Boolean);
        if (dates.length && !out.closing) out.closing = dates[0];
      }
      if (/Saldo Precedente/.test(text) && !out.summary) {
        // La riga con gli importi è due righe più sotto: Saldo prec. − Accrediti + Addebiti = Saldo attuale
        for (let k = li + 1; k < Math.min(lines.length, li + 4); k++) {
          const nums = lines[k].items.filter((i) => AMOUNT.test(i.s)).map((i) => cents(i.s));
          if (nums.length >= 4) { out.summary = { prev: nums[0], credits: nums[1], debits: nums[2], balance: nums[3] }; break; }
        }
      }
      if (/Operazioni contabilizzate nel periodo/.test(text)) {
        const ds = items.map((i) => d8(i.s)).filter(Boolean);
        if (ds.length === 2) out.period = { from: ds[0], to: ds[1] };
      }
      if (/Importo in Euro/.test(text)) {
        const e = items.find((i) => /Importo in Euro/.test(i.s)); if (e) euroX = e.x;
        const f = items.find((i) => /valuta non Euro/.test(i.s)); if (f) fxX = f.x;
        const d = items.find((i) => /^Descrizione/.test(i.s)); if (d) descX = d.x;
        continue;
      }
      if (/^Nuovi addebiti per/.test(text)) { section = 'nuovi'; last = null; continue; }
      if (/^INTERESSI, ALTRI ADDEBITI E ACCREDITI/.test(text)) { section = 'altri'; last = null; continue; }
      if (/^Totale nuove operazioni/.test(text) || /^Totale interessi/.test(text)) {
        const a = items.find((i) => AMOUNT.test(i.s));
        const isCr = lines[li + 1] && lines[li + 1].items.length === 1 && lines[li + 1].items[0].s === 'CR';
        const key = /^Totale nuove/.test(text) ? 'nuove' : 'altri';
        if (a) out.totals[key] = (out.totals[key] || 0) + (isCr ? -cents(a.s) : cents(a.s));
        if (key === 'altri') section = 'fine';
        last = null;
        continue;
      }
      if (section === 'fine') continue;
      // Riga di movimento: data operazione, data contabile, descrizione, importo
      if (items.length >= 3 && DATE6.test(items[0].s) && DATE6.test(items[1].s)) {
        const amt = [...items].reverse().find((i) => AMOUNT.test(i.s) && i.x > euroX - 60);
        if (!amt) continue;
        const descItems = items.slice(2).filter((i) => i !== amt && i.x < fxX - 5);
        const fxItems = items.slice(2).filter((i) => i !== amt && i.x >= fxX - 5);
        const parts = descItems.map((i) => i.s);
        const t = {
          date: d6(items[0].s), booked: d6(items[1].s),
          merchant: parts[0] || '', place: parts.slice(1).join(' '),
          desc: parts.join(' '), amount: cents(amt.s), credit: false, hint: '', section,
        };
        if (fxItems.length) {
          const fxText = fxItems.map((i) => i.s).join(' ');
          const m = fxText.match(/(-?[\d.,]+)\s*([A-Z]{3})?/);
          if (m) t.fx = { amount: toNumber(m[1]), cur: m[2] || '' };
        }
        out.txns.push(t);
        last = t;
        continue;
      }
      if (last) {
        if (items.length === 1 && items[0].s === 'CR') { last.credit = true; continue; }
        // Categoria merceologica stampata sotto la descrizione
        if (items[0].x >= descX - 4 && items[0].x < fxX - 5 && !last.hint && !AMOUNT.test(items[0].s)) { last.hint = items.map((i) => i.s).join(' '); continue; }
        last = null;
      }
    }
  }
  return finalize(out);
}

// Tipo di ogni movimento e controlli di quadratura (comune a PDF ed Excel).
function finalize(out) {
  for (const t of out.txns) {
    const n = norm(t.desc);
    if (/addebito in c\/c/.test(n)) t.kind = 'pagamento';
    else if (/sconto shop with points/.test(n)) t.kind = 'premio';
    else if (/imposta di bollo|interessi|quota annuale|commission/.test(n)) t.kind = t.credit ? 'premio' : 'onere';
    else if (t.credit) t.kind = 'storno';
    else t.kind = 'spesa';
  }
  // Controlli di quadratura con il riepilogo dell'estratto
  const deb = out.txns.filter((t) => !t.credit).reduce((s, t) => s + t.amount, 0);
  const cre = out.txns.filter((t) => t.credit).reduce((s, t) => s + t.amount, 0);
  out.check = { debits: deb, credits: cre, ok: true, msgs: [] };
  if (out.summary) {
    if (deb !== out.summary.debits) { out.check.ok = false; out.check.msgs.push(`Addebiti letti ${deb / 100} contro ${out.summary.debits / 100} dell'estratto`); }
    if (cre !== out.summary.credits) { out.check.ok = false; out.check.msgs.push(`Accrediti letti ${cre / 100} contro ${out.summary.credits / 100} dell'estratto`); }
  } else { out.check.ok = false; out.check.msgs.push('Riepilogo dell\'estratto non trovato'); }
  if (!out.txns.length) { out.check.ok = false; out.check.msgs.push('Nessun movimento trovato'); }
  return out;
}

// ---------- Estratto conto American Express in Excel (.xlsx) ----------
// Foglio "Dettagli transazione": Data | Descrizione | Importo | Dettagli completi | … | Riferimento | Categoria
// Foglio "Riepilogo transazioni": prodotto, periodo, carta, saldi.
const MONTHS_EN = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12, gen: 1, mag: 5, giu: 6, lug: 7, ago: 8, set: 9, ott: 10, dic: 12 };
const pad2 = (n) => String(n).padStart(2, '0');
function excelDate(v) { // numero seriale di Excel
  const d = new Date(Math.round((v - 25569) * 86400000));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function isAmexXlsx(sheets) {
  const names = Object.keys(sheets);
  const det = sheets[names.find((n) => /dettagli transazion/i.test(n))] || sheets[names[0]] || [];
  const head = (det[0] || []).map((x) => String(x).toLowerCase());
  const sum = sheets[names.find((n) => /riepilogo/i.test(n))] || [];
  return head.includes('data') && head.includes('importo') && (head.some((h) => /compare sul tuo estratto/.test(h)) || sum.some((r) => /american express/i.test(String(r[1] || r[0]))));
}

export function parseAmexXlsx(sheets) {
  const names = Object.keys(sheets);
  const det = sheets[names.find((n) => /dettagli transazion/i.test(n))] || sheets[names[0]];
  const sum = sheets[names.find((n) => /riepilogo/i.test(n))] || [];
  const out = { issuer: 'American Express', product: '', card: '', closing: null, period: null, summary: null, txns: [], totals: {}, warnings: [], format: 'xlsx' };
  // Riepilogo
  for (const r of sum) {
    const a = String(r[0] || ''), b = r[1];
    const head = String(r[1] || '');
    const pm = head.match(/^(.*?)\s*\/\s*(\d{1,2}) (\w{3}),? (\d{4}) a (\d{1,2}) (\w{3}),? (\d{4})/);
    if (pm) {
      out.product = pm[1].replace(/®/g, '').trim();
      const mk = (d, m, y) => `${y}-${pad2(MONTHS_EN[m.toLowerCase()] || 1)}-${pad2(+d)}`;
      out.period = { from: mk(pm[2], pm[3], pm[4]), to: mk(pm[5], pm[6], pm[7]) };
      out.closing = out.period.to;
    }
    if (/^x{4}-x+-\d+$/i.test(a.trim())) out.card = a.trim().toLowerCase().replace(/^x+/i, (m) => m.toLowerCase());
    if (typeof b === 'number') {
      out.summary = out.summary || {};
      if (/saldo precedente/i.test(a)) out.summary.prev = Math.round(b * 100);
      else if (/pagamenti e crediti/i.test(a)) out.summary.credits = Math.round(Math.abs(b) * 100);
      else if (/^addebiti/i.test(a)) out.summary.debits = Math.round(b * 100);
      else if (/saldo totale/i.test(a)) out.summary.balance = Math.round(b * 100);
    }
  }
  if (out.summary && (out.summary.debits == null || out.summary.credits == null)) out.summary = null;
  // Movimenti
  const head = det[0].map((x) => String(x).toLowerCase().trim());
  const col = (re) => head.findIndex((h) => re.test(h));
  const cDate = col(/^data$/), cDesc = col(/^descrizione$/), cAmt = col(/^importo$/), cDet = col(/dettagli completi/), cAs = col(/compare sul tuo estratto/), cRef = col(/riferimento/);
  const rows = det.slice(1).filter((r) => r[cDate] !== '' && r[cAmt] !== '' && r[cAmt] != null);
  // Le date testuali possono essere GG/MM/AAAA o MM/GG/AAAA: si sceglie quella coerente con il periodo dell'estratto.
  const raw = rows.map((r) => r[cDate]);
  const parseAs = (v, us) => {
    if (typeof v === 'number') return excelDate(v);
    const m = String(v).match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    if (!m) return null;
    const [a, b2] = [+m[1], +m[2]];
    const [d, mo] = us ? [b2, a] : [a, b2];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return `${m[3]}-${pad2(mo)}-${pad2(d)}`;
  };
  const fits = (us) => {
    const ds = raw.map((v) => parseAs(v, us));
    if (ds.some((d) => !d)) return -1;
    if (!out.period) return ds.length;
    const from = new Date(out.period.from); from.setDate(from.getDate() - 45);
    const lo = from.toISOString().slice(0, 10);
    return ds.filter((d) => d >= lo && d <= out.period.to).length;
  };
  const us = fits(true) > fits(false);
  for (const r of rows) {
    const desc = String((cAs >= 0 && r[cAs]) || r[cDesc] || '').trim();
    const parts = desc.split(/\s{2,}/);
    const amount = Number(r[cAmt]);
    out.txns.push({
      date: parseAs(r[cDate], us), booked: null,
      merchant: parts[0] || desc, place: parts.slice(1).join(' '), desc: parts.join(' '),
      amount: Math.round(Math.abs(amount) * 100), credit: amount < 0,
      hint: cDet >= 0 ? String(r[cDet] || '').split('\n')[0].trim() : '',
      ref: cRef >= 0 ? String(r[cRef] || '') : '',
    });
  }
  out.txns.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return finalize(out);
}

// Chiave del movimento, uguale per PDF ed Excel: evita di importare due volte lo stesso estratto.
export function txnBaseKey(card, t) {
  const last = (String(card).match(/(\d{4,5})$/) || [])[1] || card;
  return `amex|${last}|${t.date}|${t.amount}|${t.credit ? 'c' : 'd'}`;
}

// ---------- Classificazione ----------
// Esercenti noti → categoria (id dei conti predefiniti).
export const MERCHANT_RULES = [
  [/\b(openai|chatgpt|linkedin|netflix|spotify|disney plus|disney\+|dazn|now tv|sky|icloud|apple\.com\/bill|amazon prime|kindle unlimited|youtube premium|google one|microsoft 365|dropbox|audible)\b/, 'e_abbon'],
  [/\b(kindle svcs|kindle)\b/, 'e_svago'],
  [/\b(allianz|generali|unipol|unipolsai|axa|zurich|reale mutua|cattolica|genertel|linear|prima assicurazioni|verti|conte\.it|quixa)\b/, 'e_assic'],
  [/\b(autostrade|telepass|emv carte italiane|pedaggi|parcheggio|easypark|mycicero)\b/, 'e_automan'],
  [/\b(booking|airbnb|expedia|hotel|hotels\.com|ryanair|easyjet|ita airways|vueling|wizz|volotea)\b/, 'e_viaggi'],
  [/\b(trenitalia|italo|frecciarossa|flixbus|atm milano|cless ticket|centrale m2|tper|gtt|uber|free now|itabus|taxi)\b/, 'e_trasp'],
  [/\b(unicef|emergency|msf|medici senza frontiere|save the children|airc|telethon|amnesty|wwf|caritas)\b/, 'e_donaz'],
  [/\b(ottica|ottico|occhiali|farmacia|drmax|dr max|parafarmacia)\b/, 'e_salute'],
  [/\b(bricofer|brico|leroy merlin|obi|bricoman|ferramenta|bricocenter)\b/, 'e_manut'],
  [/\b(supermercat\w*|minimarket|market|alimentari)\b/, 'e_alim'],
  [/\b(enel|hera|a2a|iren|edison|plenitude|sorgenia|acegas|acea|estra|gas naturale)\b/, 'e_casa'],
  [/\b(termoidraulic\w*|idraulic\w*|elettricista|impianti)\b/, 'e_manut'],
  [/\b(arriva|busitalia|autobus|saf autoservizi|tpl fvg|trieste trasporti)\b/, 'e_trasp'],
  [/\b(bar|tabacchi|caffe|caffetteria|pasticceria|gelateria|pizzeria|ristorante|trattoria|osteria)\b/, 'e_rist'],
  [/\b(lidl|ldil|esselunga|coop|conad|carrefour|eurospin|despar|interspar|spar|aldi|penny|pam|konzum|studenac|tuodi|famila|iper|ipercoop|naturasi)\b/, 'e_alim'],
  [/\b(glovo|deliveroo|just eat|mc ?donald|burger king|old wild west|roadhouse|autogrill)\b/, 'e_rist'],
  [/\b(eni\d*|q8|esso|tamoil|petrol bp|petrol|shell|totalenergies|repsol)\b/, 'e_carb'],
  [/\b(decathlon|palestra|piscina|virgin active|mcfit)\b/, 'e_sport'],
  [/\b(yoox|zalando|ovs|zara|h&m|primark|uniqlo|benetton|calzedonia|intimissimi|bershka|coin)\b/, 'e_abbigl'],
  [/\b(mediaworld|unieuro|euronics|apple store|trony)\b/, 'e_tech'],
  [/\bimposta di bollo\b|\bcommission/, 'e_comm'],
  [/\bquota annuale\b/, 'e_comm'],
  [/\binteressi\b/, 'e_intp'],
  [/sconto shop with points|cashback/, 'r_altri'],
];

// Categoria merceologica stampata da Amex → categoria (null = non basta da sola).
export const AMEX_HINTS = {
  'supermercato': 'e_alim', 'discount': 'e_alim', 'alimentari vari': 'e_alim',
  'ristoranti': 'e_rist', 'fast food': 'e_rist', 'bar, tavola calda, pub': 'e_rist',
  'stazioni di servizio': 'e_carb', 'pedaggi': 'e_automan', 'parcheggi': 'e_automan',
  'trasporti ferroviari': 'e_trasp', 'trasporti locali': 'e_trasp', 'compagnie aeree': 'e_viaggi', 'alberghi': 'e_viaggi',
  'farmacia': 'e_salute', 'abbigliamento': 'e_abbigl', 'calzature': 'e_abbigl',
  'servizi di ricreazione vari': 'e_svago', 'organizzazioni varie e professionali': null,
  'grandi magazzini': null, 'empori': null, 'servizi personali generico': null, 'vendita servizi via internet': null,
};

// Esercenti dove ogni acquisto può essere di natura diversa: non si impara una regola fissa.
export const MARKETPLACE = /\b(amzn mktp|amazon\.it\*|amazon\.it|amazon eu|amzn|paypal|ebay|aliexpress|temu|shein)\b/;

// Chiave stabile dell'esercente, per le regole apprese: senza codici, numeri e località.
export function merchantKey(t) {
  // Toglie i codici dopo l'asterisco (es. AMZN MKTP IT*CL1UW6KX5) e le cifre (ENI14236 → eni).
  const m = norm(t.merchant || t.desc).replace(/\*[a-z0-9]{6,}/g, ' ').replace(/\d+/g, ' ').replace(/[^a-z&' ]+/g, ' ')
    .split(' ').filter((w) => w.length > 1).join(' ').trim();
  return m.split(' ').slice(0, 4).join(' ');
}

// Propone una categoria. rules = regole apprese [{key, acc}].
export function classify(t, accounts, rules = [], opts = {}) {
  const has = (id) => accounts.some((a) => a.id === id && !a.archived);
  const n = norm(t.desc);
  const key = merchantKey(t);
  if (t.kind === 'pagamento') return { acc: opts.bankAccount || null, how: 'pagamento della carta', sure: !!opts.bankAccount };
  const learned = rules.find((r) => r.key === key);
  if (learned && has(learned.acc)) return { acc: learned.acc, how: 'appresa', sure: true };
  if (/pagopa/.test(n) && has('e_tasse')) return { acc: 'e_tasse', how: 'pagoPA: tasse, multe, rette o servizi pubblici', sure: false };
  if (MARKETPLACE.test(n)) {
    if (opts.marketplaceDefault && has(opts.marketplaceDefault)) return { acc: opts.marketplaceDefault, how: 'predefinita', sure: false, marketplace: true };
    return { acc: null, how: 'da chiedere', sure: false, marketplace: true };
  }
  for (const [re, acc] of MERCHANT_RULES) if (re.test(n) && (has(acc) || acc === 'e_donaz')) return { acc, how: 'esercente', sure: true };
  const h = AMEX_HINTS[norm(t.hint)];
  if (h && has(h)) return { acc: h, how: 'categoria Amex', sure: true };
  if (t.kind === 'storno' || t.kind === 'premio') return { acc: null, how: 'da chiedere', sure: false };
  const g = guessAccount(t.desc + ' ' + (t.hint || ''), accounts.filter((a) => !a.archived), ['expense']);
  if (g) return { acc: g.id, how: 'parole chiave', sure: false };
  return { acc: null, how: 'da chiedere', sure: false };
}


// ---------- UniCredit (export .xls dal sito) ----------
const xdate = (v) => {
  if (typeof v === 'number') { const d = new Date(Math.round((v - 25569) * 86400000)); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; }
  const m = String(v).trim().match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  return m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${pad2(+m[2])}-${pad2(+m[1])}` : null;
};
const xnum = (v) => (typeof v === 'number' ? v : toNumber(String(v).replace(/[€\s]/g, '')));

function findHeader(rows, test) {
  for (let i = 0; i < Math.min(rows.length, 30); i++) if (test((rows[i] || []).map((c) => norm(String(c)).trim()))) return i;
  return -1;
}

export function detectBankTable(sheets) {
  for (const [name, rows] of Object.entries(sheets)) {
    const hBank = findHeader(rows, (h) => h.includes('causale') && h.some((x) => /^importo/.test(x)) && h.some((x) => /data registrazione/.test(x)));
    if (hBank >= 0) return { type: 'uc-bank', name, header: hBank };
    const hCard = findHeader(rows, (h) => h.some((x) => /data registrazione/.test(x)) && h.some((x) => /ora operazione/.test(x)) && h.includes('descrizione'));
    if (hCard >= 0) return { type: 'uc-card', name, header: hCard };
  }
  return null;
}

// Controparte di un movimento bancario: chi paga o chi riceve.
export function counterparty(desc) {
  const d = desc.replace(/\s+/g, ' ').trim();
  let m = d.match(/\bDA:\s*(.+?)(?:\s+PER:|$)/i) || d.match(/\bA:\s*(.+?)(?:\s+PER:|$)/i) || d.match(/\bINCASSO\s+(.+?)(?:\s+(?:SOCIETA|S\.?P\.?A|S\.?R\.?L|MANDATO)\b|$)/i) || d.match(/\bPRESSO\s+(.+?)(?:\s+CARTA|\s+DEL\s+\d|$)/i);
  return (m ? m[1] : d).trim();
}

function causaleLabel(desc) {
  const m = desc.match(/^(BONIFICO A VOSTRO FAVORE|DISPOSIZIONE DI BONIFICO|ADDEBITO SEPA DD|PAGAMENTO DELEGHE F23\/F24|COMMISSIONI|VERSAMENTO|PRELEVAMENTO|PAGAMENTO PER UTILIZZO CARTE DI CREDITO|RICARICA TELEFONICA|PAGAMENTO POS|PAGOBANCOMAT|ACCREDITO|ADDEBITO)/i);
  return m ? m[1].charAt(0) + m[1].slice(1).toLowerCase() : '';
}

export function parseUniCreditBank(sheets, det) {
  const rows = sheets[det.name];
  const h = rows[det.header].map((c) => norm(String(c)).trim());
  const c = (re) => h.findIndex((x) => re.test(x));
  const cDate = c(/data registrazione/), cVal = c(/data valuta/), cCau = c(/^causale/), cDesc = c(/^descrizione/), cAmt = c(/^importo/);
  const out = { issuer: 'UniCredit', product: 'Conto corrente UniCredit', account: 'bank', card: '', closing: null, period: null, summary: null, txns: [], totals: {}, warnings: [], format: 'xls' };
  for (const r of rows.slice(det.header + 1)) {
    const date = xdate(r[cDate]);
    const amt = xnum(r[cAmt]);
    if (!date || !isFinite(amt) || !amt) continue;
    const desc = String(r[cDesc] || '').replace(/\s+/g, ' ').trim();
    const cp = counterparty(desc);
    out.txns.push({ date, booked: cVal >= 0 ? xdate(r[cVal]) : null, merchant: cp, place: '', desc, amount: Math.round(Math.abs(amt) * 100), credit: amt > 0, hint: causaleLabel(desc), code: cCau >= 0 ? String(r[cCau]).trim() : '', source: 'uc-bank' });
  }
  return finalizeGeneric(out);
}

export function parseUniCreditCard(sheets, det) {
  const rows = sheets[det.name];
  const title = rows.slice(0, det.header).map((r) => (r || []).join(' ')).join(' ');
  const pm = title.match(/della carta\s+(.+)$/i);
  const h = rows[det.header].map((c) => norm(String(c)).trim());
  const c = (re) => h.findIndex((x) => re.test(x));
  const cDate = c(/data registrazione/), cVal = c(/data valuta/), cDesc = c(/^descrizione/), cAmt = c(/^importo/);
  const out = { issuer: 'UniCredit', product: pm ? 'Carta ' + pm[1].trim() : 'Carta di credito UniCredit', account: 'card', card: pm ? pm[1].trim() : 'unicredit', closing: null, period: null, summary: null, txns: [], totals: {}, warnings: [], format: 'xls' };
  for (const r of rows.slice(det.header + 1)) {
    const date = xdate(r[cDate]);
    const amt = xnum(r[cAmt]);
    if (!date || !isFinite(amt) || !amt) continue;
    const desc = String(r[cDesc] || '').replace(/\s+/g, ' ').trim();
    out.txns.push({ date, booked: cVal >= 0 ? xdate(r[cVal]) : null, merchant: desc, place: '', desc, amount: Math.round(Math.abs(amt) * 100), credit: amt > 0, hint: '', source: 'uc-card' });
  }
  return finalizeGeneric(out);
}

// Senza riepilogo dell'estratto: niente quadratura, solo il periodo coperto.
function finalizeGeneric(out) {
  out.txns.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const t of out.txns) {
    const n = norm(t.desc);
    const head = norm(t.desc.split(/\bPER:/i)[0]);
    if (t.source === 'uc-bank' && (/american express|amex/.test(n) && /addebito sepa|incasso/.test(n) && !/commission/.test(n) || /pagamento per utilizzo carte di credito/.test(n))) t.kind = 'pagamento';
    else if (t.source === 'uc-bank' && (/^versamento|sportello automatico|prelevamento|prelievo|giroconto/.test(head) || /investiment|titoli/.test(n) && !t.credit && /bonifico/.test(n))) t.kind = 'trasferimento';
    else t.kind = t.credit ? (t.source === 'uc-card' ? 'storno' : 'entrata') : 'spesa';
  }
  if (out.txns.length) out.period = { from: out.txns[0].date, to: out.txns[out.txns.length - 1].date };
  const deb = out.txns.filter((t) => !t.credit).reduce((s, t) => s + t.amount, 0);
  const cre = out.txns.filter((t) => t.credit).reduce((s, t) => s + t.amount, 0);
  out.check = { debits: deb, credits: cre, ok: !!out.txns.length, noTotals: true, msgs: out.txns.length ? [] : ['Nessun movimento trovato'] };
  return out;
}

export function genericBaseKey(parsed, t) {
  return `${parsed.issuer === 'UniCredit' ? 'uc' : 'x'}|${parsed.account}|${norm(parsed.card || parsed.product)}|${t.date}|${t.amount}|${t.credit ? 'c' : 'd'}`;
}

// Classificazione dei movimenti del conto corrente.
export function classifyBank(t, accounts, rules = [], opts = {}) {
  const live = accounts.filter((a) => !a.archived);
  const has = (id) => live.some((a) => a.id === id) || ['r_sussidi', 'e_donaz'].includes(id);
  const find = (re, groups) => live.find((a) => groups.includes(a.group) && re.test(norm(a.name)));
  const n = norm(t.desc), cpn = norm(t.merchant);
  const head = norm(t.desc.split(/\bPER:/i)[0]);
  if (t.kind === 'pagamento') {
    const card = /american express|amex/.test(n) ? find(/amex|american/, ['debiti_breve']) : /flexia/.test(n) ? find(/flexia/, ['debiti_breve']) : null;
    return card ? { acc: card.id, how: 'pagamento della carta', sure: true } : { acc: null, how: 'pagamento di una carta: scegli quale', sure: false, wantBS: true };
  }
  if (!t.credit && /investiment|titoli|trading|broker/.test(n) && /bonifico/.test(n)) {
    const inv = find(/azion|titol|invest/, ['investimenti']) || live.find((a) => a.group === 'investimenti');
    if (inv) return { acc: inv.id, how: 'bonifico verso investimenti', sure: false };
  }
  if (/^versamento|sportello automatico|prelevamento|prelievo/.test(head)) {
    const cash = find(/contant/, ['liquidita']);
    return cash ? { acc: cash.id, how: t.credit ? 'versamento di contanti' : 'prelievo di contanti', sure: true } : { acc: null, how: 'contanti', sure: false, wantBS: true };
  }
  if (/commission|costo fisso|canone|spese tenuta|imposta di bollo|my genius/.test(n)) return { acc: 'e_comm', how: 'spese bancarie', sure: true };
  const learned = rules.find((r) => r.key === merchantKey(t));
  if (learned && live.some((a) => a.id === learned.acc)) return { acc: learned.acc, how: 'appresa', sure: true };
  if (/pagopa/.test(n)) return { acc: 'e_tasse', how: 'pagoPA: tasse, multe, rette o servizi pubblici', sure: false };
  if (/interessi/.test(n)) return { acc: t.credit ? 'r_int' : 'e_intp', how: 'interessi', sure: true };
  if (/ricarica telefonica/.test(n)) return { acc: 'e_abbon', how: 'ricarica telefonica', sure: true };
  if (/f23|f24|entratel|deleghe/.test(n)) return { acc: 'e_tasse', how: 'F24: verifica se IMU, IRPEF o altro', sure: false };
  if (t.credit) {
    if (/stipendio|emolument|retribuz|cedolino/.test(n)) return { acc: 'r_stip', how: 'stipendio', sure: true };
    if (/assegno unico|inps/.test(n)) return { acc: 'r_sussidi', how: 'INPS', sure: true };
    if (/dividend/.test(n)) return { acc: 'r_div', how: 'dividendi', sure: true };
    if (/rimbors/.test(n)) return { acc: 'r_rimb', how: 'rimborso', sure: false };
    if (/affitto|canone locazione|pigione/.test(n)) return { acc: 'r_affitti', how: 'affitto', sure: false };
  }
  for (const [re, acc] of MERCHANT_RULES) if (re.test(cpn) && has(acc)) return { acc, how: 'controparte', sure: true };
  const g = guessAccount(t.merchant, live, [t.credit ? 'income' : 'expense']);
  if (g) return { acc: g.id, how: 'parole chiave', sure: false };
  return { acc: null, how: 'da chiedere', sure: false };
}
