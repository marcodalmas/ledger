// parse.js — Lettura di frasi in italiano e di testo di scontrini, senza AI.
import { ymd, parseYmd } from './ledger.js';

const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const MONTHS_SHORT = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const WEEKDAYS = ['domenica', 'lunedi', 'martedi', 'mercoledi', 'giovedi', 'venerdi', 'sabato'];

export const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`]/g, "'");

const INCOME_WORDS = /\b(stipendio|busta paga|incassat\w*|ricevut\w*|entrata|accredit\w*|dividend\w*|cedola|rimborso|rimborsat\w*|compenso|compensi|bonifico in entrata|venduto|vendita)\b/;

function fixYear(d, explicitYear, ref) {
  if (!explicitYear && d > ref) d.setFullYear(d.getFullYear() - 1);
  return d;
}

// Restituisce { date, rest } dove rest è il testo senza la parte di data.
export function extractDate(text, refDate = new Date()) {
  const ref = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  let t = norm(text);
  let date = null;
  const take = (re, fn) => {
    if (date) return;
    const m = t.match(re);
    if (m) { const d = fn(m); if (d && !isNaN(d)) { date = d; t = t.replace(m[0], ' '); } }
  };
  take(/\bl'?altro\s?ieri\b|\baltroieri\b/, () => new Date(ref.getTime() - 2 * 86400000));
  take(/\bieri\b/, () => new Date(ref.getTime() - 86400000));
  take(/\boggi\b|\bstamattina\b|\bstasera\b|\bstamani\b/, () => new Date(ref));
  take(/\b(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?\b/, (m) => {
    const dd = +m[1], mm = +m[2];
    if (dd < 1 || dd > 31 || mm < 1 || mm > 12) return null;
    let yy = m[3] ? +m[3] : ref.getFullYear();
    if (yy < 100) yy += 2000;
    return fixYear(new Date(yy, mm - 1, dd), !!m[3], ref);
  });
  take(new RegExp(`\\b(\\d{1,2})\\s+(${MONTHS.join('|')}|${MONTHS_SHORT.join('|')})\\.?(?:\\s+(\\d{4}))?\\b`), (m) => {
    let mi = MONTHS.indexOf(m[2]);
    if (mi < 0) mi = MONTHS_SHORT.indexOf(m[2]);
    const yy = m[3] ? +m[3] : ref.getFullYear();
    return fixYear(new Date(yy, mi, +m[1]), !!m[3], ref);
  });
  take(new RegExp(`\\b(${WEEKDAYS.join('|')})(\\s+scors[oa])?\\b`), (m) => {
    const wd = WEEKDAYS.indexOf(m[1]);
    let diff = (ref.getDay() - wd + 7) % 7;
    if (m[2] && diff === 0) diff = 7;
    return new Date(ref.getTime() - diff * 86400000);
  });
  return { date: date ? ymd(date) : null, rest: t };
}

// Converte "1.234,56" / "1234.56" / "12,5" / "60" in numero.
export function toNumber(s) {
  s = s.replace(/\s/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) return parseFloat(s.replace(/\./g, '').replace(',', '.'));
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) return parseFloat(s.replace(/,/g, ''));
  if (/^\d+,\d{1,2}$/.test(s)) return parseFloat(s.replace(',', '.'));
  if (/^\d+\.\d{1,2}$/.test(s)) return parseFloat(s);
  if (/^\d+\.\d{3}$/.test(s)) return parseFloat(s.replace('.', ''));
  return parseFloat(s.replace(',', '.'));
}

const CURRENCIES = { '€': 'EUR', eur: 'EUR', euro: 'EUR', '$': 'USD', usd: 'USD', dollari: 'USD', dollaro: 'USD', mxn: 'MXN', pesos: 'MXN', peso: 'MXN', '£': 'GBP', gbp: 'GBP', sterline: 'GBP', chf: 'CHF', franchi: 'CHF' };

export function extractAmount(text) {
  const re = /([€$£])?\s*(\d{1,3}(?:[.\s]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(€|\$|£|euro|eur|usd|dollari|dollaro|mxn|pesos|peso|gbp|sterline|chf|franchi|k)?\b/gi;
  const found = [];
  let m;
  while ((m = re.exec(text))) {
    let v = toNumber(m[2]);
    if (isNaN(v)) continue;
    let cur = null;
    const sym = (m[1] || m[3] || '').toLowerCase();
    if (sym === 'k') v *= 1000;
    else if (sym) cur = CURRENCIES[sym] || null;
    found.push({ value: v, currency: cur, marked: !!(m[1] || m[3]), index: m.index });
  }
  if (!found.length) return null;
  const marked = found.filter((f) => f.marked && f.currency);
  const pick = marked.length ? marked[marked.length - 1] : found[found.length - 1];
  return { amount: pick.value, currency: pick.currency || 'EUR' };
}

// Punteggio per parole chiave: le parole più lunghe e più specifiche pesano di più.
export function guessAccount(text, accounts, types) {
  const t = ' ' + norm(text).replace(/[^\p{L}\p{N}&' ]+/gu, ' ') + ' ';
  let best = null, bestScore = 0;
  for (const a of accounts) {
    if (types && !types.includes(a.type)) continue;
    if (['liquidita', 'debiti_breve', 'debiti_lungo', 'patrimonio', 'crediti'].includes(a.group) || a.deleted || a.virtual) continue;
    let score = 0;
    const words = [...(a.keywords || []), ...(a.userKeywords || [])];
    for (const k of words) {
      const kw = norm(k).trim();
      if (!kw) continue;
      if (t.includes(' ' + kw + ' ') || t.includes(' ' + kw + 's ') || (kw.length >= 5 && t.includes(' ' + kw))) score += kw.length + (kw.includes(' ') ? 5 : 0);
    }
    const nm = norm(a.name);
    if (nm.length > 3 && t.includes(' ' + nm + ' ')) score += nm.length;
    if (score > bestScore) { best = a; bestScore = score; }
  }
  return best;
}

export function guessPayment(text, accounts, fallbackId) {
  const t = norm(text);
  const cards = accounts.filter((a) => a.group === 'debiti_breve' && !a.deleted);
  const cash = accounts.filter((a) => a.group === 'liquidita' && !a.deleted);
  // Nome esplicito di un conto (es. "carta amex", "conto fineco")
  for (const a of [...cards, ...cash]) {
    const nm = norm(a.name);
    if (nm.length > 3 && t.includes(nm)) return a.id;
  }
  if (/\b(contanti|cash|in contante)\b/.test(t)) return (cash.find((a) => /contant/.test(norm(a.name))) || cash[0] || {}).id;
  if (/\b(carta di credito|credito|amex|american express|visa|mastercard)\b/.test(t) && cards.length) return cards[0].id;
  if (/\b(bancomat|bonifico|addebito|rid|sdd|pagobancomat|debito)\b/.test(t)) return (cash.find((a) => /conto/.test(norm(a.name))) || cash[0] || {}).id;
  if (/\bcarta\b/.test(t) && cards.length) return cards[0].id;
  return fallbackId;
}

function cleanDescription(rest, text) {
  let d = rest
    .replace(/([€$£])?\s*\d+(?:[.,]\d+)*\s*(€|\$|£|euro|eur|usd|dollari|mxn|pesos|gbp|chf)?/gi, ' ')
    .replace(/\b(ho|abbiamo|pagato|pagata|pagati|speso|spesa di|con|la|il|lo|di|da|per|in|a|al|alla|un|una|euro|carta|contanti|bancomat|ricevuto|incassato)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (!d) d = text.trim();
  return d.charAt(0).toUpperCase() + d.slice(1);
}

// Analisi di una frase libera. Restituisce una proposta da confermare.
export function parseText(text, accounts, opts = {}) {
  const { date, rest } = extractDate(text, opts.refDate);
  const amt = extractAmount(rest);
  const t = norm(text);
  const incomeCat = guessAccount(text, accounts, ['income']);
  const expenseCat = guessAccount(text, accounts, ['expense', 'asset']);
  let kind = INCOME_WORDS.test(t) ? 'entrata' : 'spesa';
  if (/\baffitto\b/.test(t) && /\b(incass|ricev|inquilin)/.test(t)) kind = 'entrata';
  const category = kind === 'entrata' ? incomeCat || accounts.find((a) => a.id === 'r_altri') : expenseCat || accounts.find((a) => a.id === 'e_altro');
  const fallbackPay = kind === 'entrata' ? opts.defaultIncomeAccount || 'conto' : opts.defaultPayment || 'conto';
  return {
    kind,
    date: date || ymd(opts.refDate || new Date()),
    dateFound: !!date,
    amount: amt ? amt.amount : null,
    currency: amt ? amt.currency : 'EUR',
    desc: cleanDescription(rest, text),
    categoryId: category ? category.id : null,
    payId: guessPayment(text, accounts, fallbackPay),
    deductible: !!(category && category.deductible),
    source: 'testo',
  };
}

// Analisi del testo OCR di uno scontrino.
export function parseReceipt(ocr, accounts, opts = {}) {
  const lines = ocr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let total = null;
  const totalRe = /(totale\s*(complessivo|euro|eur|€)?|tot\.?\s*(eur|€)?|importo\s+pagato|da\s+pagare|pagamento\s+elettronico|contante)\b[^\d\n]*(\d{1,3}(?:[.\s]\d{3})*[.,]\d{2})/i;
  const candidates = [];
  for (const l of lines) {
    const m = l.match(totalRe);
    if (m) {
      const v = toNumber(m[4].replace(/\s/g, ''));
      if (!isNaN(v)) candidates.push({ v, strong: /totale/i.test(m[1]) && !/sub/i.test(l) });
    }
  }
  if (candidates.length) {
    const strong = candidates.filter((c) => c.strong);
    total = (strong.length ? strong : candidates).reduce((a, b) => (b.v > a.v ? b : a)).v;
  } else {
    // Ripiego: l'importo più alto con due decimali.
    const all = [...ocr.matchAll(/\b(\d{1,4}[.,]\d{2})\b/g)].map((m) => toNumber(m[1])).filter((v) => !isNaN(v));
    if (all.length) total = Math.max(...all);
  }
  let date = null;
  const dm = ocr.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/);
  if (dm) {
    let yy = +dm[3]; if (yy < 100) yy += 2000;
    const d = new Date(yy, +dm[2] - 1, +dm[1]);
    if (!isNaN(d)) date = ymd(d);
  }
  const merchant = (lines.find((l) => /[a-z]{3,}/i.test(l) && !/scontrino|documento|commerciale|fiscale|p\.?\s?iva|via |tel/i.test(l)) || '').replace(/[^\p{L}\p{N}&' .-]/gu, '').trim();
  const cat = guessAccount(merchant + ' ' + ocr, accounts, ['expense']);
  const pay = /contant/i.test(ocr) ? guessPayment('contanti', accounts, opts.defaultPayment) : /carta|pos|elettronico|bancomat/i.test(ocr) ? opts.defaultPayment : opts.defaultPayment;
  return {
    kind: 'spesa',
    date: date || ymd(opts.refDate || new Date()),
    dateFound: !!date,
    amount: total,
    currency: 'EUR',
    desc: merchant ? merchant.charAt(0).toUpperCase() + merchant.slice(1).toLowerCase() : 'Scontrino',
    categoryId: (cat || accounts.find((a) => a.id === 'e_altro') || {}).id,
    payId: pay || 'conto',
    deductible: !!(cat && cat.deductible),
    source: 'foto',
  };
}

export { parseYmd };
