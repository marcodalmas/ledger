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
  // Tipo di ogni movimento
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
  if (t.kind === 'pagamento') return { acc: null, how: 'pagamento', sure: true };
  const learned = rules.find((r) => r.key === key);
  if (learned && has(learned.acc)) return { acc: learned.acc, how: 'appresa', sure: true };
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
