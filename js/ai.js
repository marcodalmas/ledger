// ai.js — Lettura di frasi e scontrini con un fornitore di AI a scelta (chiave API personale).
// Per cambiare fornitore basta cambiare le impostazioni: il resto dell'app non dipende dall'AI.

const LS = 'bp.ai';

export const PROVIDERS = {
  none: { label: 'Nessuna AI (solo lettura locale)' },
  openai: { label: 'OpenAI', model: 'gpt-4o-mini', base: 'https://api.openai.com/v1' },
  anthropic: { label: 'Anthropic (Claude)', model: 'claude-haiku-5-5', base: 'https://api.anthropic.com/v1' },
  gemini: { label: 'Google Gemini', model: 'gemini-2.5-flash', base: 'https://generativelanguage.googleapis.com/v1beta' },
  compatible: { label: 'Altro compatibile OpenAI (Mistral, OpenRouter, Ollama…)', model: '', base: '' },
};

export function loadAIConfig() {
  try { return { provider: 'none', ...(JSON.parse(localStorage.getItem(LS)) || {}) }; } catch { return { provider: 'none' }; }
}
export function saveAIConfig(c) { localStorage.setItem(LS, JSON.stringify(c)); }
export const aiReady = (c) => c && c.provider !== 'none' && (c.key || c.provider === 'compatible') && (c.model || PROVIDERS[c.provider].model);

function prompt(accounts, todayStr) {
  const cats = accounts.filter((a) => ['expense', 'income'].includes(a.type) && !a.virtual && !a.deleted)
    .map((a) => `${a.id} = ${a.name} (${a.type === 'income' ? 'entrata' : 'costo'})`).join('\n');
  const pays = accounts.filter((a) => ['liquidita', 'debiti_breve'].includes(a.group) && !a.deleted)
    .map((a) => `${a.id} = ${a.name}`).join('\n');
  return `Sei un assistente contabile. Estrai da una frase o da uno scontrino UNA registrazione per un bilancio personale.
Oggi è ${todayStr}. Le date relative (ieri, lunedì…) vanno risolte rispetto a oggi.
Rispondi SOLO con un oggetto JSON con queste chiavi:
{"tipo":"spesa"|"entrata","data":"AAAA-MM-GG","importo":numero (totale pagato, nella valuta originale),"valuta":"EUR"|codice ISO,"descrizione":"breve, max 60 caratteri","esercente":"nome o vuoto","categoria_id":"uno degli id sotto","pagamento_id":"uno degli id sotto o vuoto","detraibile":true|false}
"detraibile" è true solo per spese detraibili nel 730 italiano (mediche, farmaci con scontrino parlante, scolastiche, sport dei figli, ecc.).
Categorie:
${cats}
Mezzi di pagamento:
${pays}`;
}

function extractJSON(text) {
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  if (s < 0 || e < s) throw new Error('Risposta AI non leggibile');
  return JSON.parse(text.slice(s, e + 1));
}

async function post(url, headers, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && (j.error.message || j.error)) || `Errore AI ${r.status}`);
  return j;
}

// input: { text?, image?: {mime, base64} }
export async function aiParse(cfg, input, accounts, todayStr) {
  const p = PROVIDERS[cfg.provider];
  const model = cfg.model || p.model;
  const sys = prompt(accounts, todayStr);
  const userText = input.text ? `Frase: ${input.text}` : 'Leggi questo scontrino.';
  let out;
  if (cfg.provider === 'anthropic') {
    const content = [];
    if (input.image) content.push({ type: 'image', source: { type: 'base64', media_type: input.image.mime, data: input.image.base64 } });
    content.push({ type: 'text', text: userText });
    const j = await post(`${p.base}/messages`, {
      'x-api-key': cfg.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true',
    }, { model, max_tokens: 600, system: sys, messages: [{ role: 'user', content }] });
    out = j.content.map((c) => c.text || '').join('');
  } else if (cfg.provider === 'gemini') {
    const parts = [{ text: sys + '\n\n' + userText }];
    if (input.image) parts.push({ inline_data: { mime_type: input.image.mime, data: input.image.base64 } });
    const j = await post(`${p.base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.key)}`, {},
      { contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } });
    out = j.candidates[0].content.parts.map((x) => x.text || '').join('');
  } else {
    const base = cfg.provider === 'compatible' ? (cfg.base || '').replace(/\/+$/, '') : p.base;
    const content = [{ type: 'text', text: userText }];
    if (input.image) content.push({ type: 'image_url', image_url: { url: `data:${input.image.mime};base64,${input.image.base64}` } });
    const headers = cfg.key ? { Authorization: `Bearer ${cfg.key}` } : {};
    const body = { model, temperature: 0, messages: [{ role: 'system', content: sys }, { role: 'user', content }] };
    if (cfg.provider === 'openai') body.response_format = { type: 'json_object' };
    const j = await post(`${base}/chat/completions`, headers, body);
    out = j.choices[0].message.content;
  }
  const r = extractJSON(out);
  const ids = new Set(accounts.map((a) => a.id));
  const kind = r.tipo === 'entrata' ? 'entrata' : 'spesa';
  return {
    kind,
    date: /^\d{4}-\d{2}-\d{2}$/.test(r.data || '') ? r.data : todayStr,
    dateFound: !!r.data,
    amount: typeof r.importo === 'number' ? r.importo : parseFloat(String(r.importo || '').replace(',', '.')) || null,
    currency: (r.valuta || 'EUR').toUpperCase(),
    desc: [r.descrizione, r.esercente && !String(r.descrizione || '').includes(r.esercente) ? r.esercente : ''].filter(Boolean).join(' · ').slice(0, 80),
    categoryId: ids.has(r.categoria_id) ? r.categoria_id : kind === 'entrata' ? 'r_altri' : 'e_altro',
    payId: ids.has(r.pagamento_id) ? r.pagamento_id : null,
    deductible: !!r.detraibile,
    source: input.image ? 'foto-ai' : 'testo-ai',
  };
}

// Riduce la foto prima dell'invio (meno dati, meno costi, più velocità).
export async function shrinkImage(file, maxSide = 1600, quality = 0.82) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL('image/jpeg', quality);
    return { mime: 'image/jpeg', base64: dataUrl.split(',')[1], dataUrl, canvas: c };
  } finally { URL.revokeObjectURL(url); }
}

// OCR locale e gratuito (Tesseract.js, caricato solo al primo uso). L'immagine non lascia il dispositivo.
let tesseractLoading = null;
export async function localOCR(canvas, onProgress) {
  if (!window.Tesseract) {
    tesseractLoading = tesseractLoading || new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
      s.onload = res; s.onerror = () => rej(new Error('Impossibile caricare il lettore OCR (serve connessione la prima volta).'));
      document.head.appendChild(s);
    });
    await tesseractLoading;
  }
  const r = await window.Tesseract.recognize(canvas, 'ita', { logger: (m) => onProgress && m.status === 'recognizing text' && onProgress(m.progress) });
  return r.data.text;
}
