// ledger.js — Motore contabile in partita doppia per il bilancio personale.
// Nessuna dipendenza esterna. Tutti gli importi sono in centesimi (interi).

export const TYPES = {
  asset: 'Attività',
  liability: 'Passività',
  equity: 'Patrimonio netto',
  income: 'Entrate',
  expense: 'Costi',
};

// Gruppi per tipo di conto, con etichetta e classe del rendiconto finanziario
// (op = gestione corrente, inv = investimenti, fin = finanziamenti, cash = liquidità).
export const GROUPS = {
  immobili:       { type: 'asset', label: 'Immobili', cf: 'inv', order: 1 },
  veicoli:        { type: 'asset', label: 'Veicoli', cf: 'inv', order: 2 },
  beni:           { type: 'asset', label: 'Beni durevoli', cf: 'inv', order: 3 },
  investimenti:   { type: 'asset', label: 'Investimenti finanziari', cf: 'inv', order: 4 },
  crediti:        { type: 'asset', label: 'Crediti', cf: 'op', order: 5 },
  risconti:       { type: 'asset', label: 'Risconti attivi (costi pagati in anticipo)', cf: 'op', order: 8, virtual: true },
  liquidita:      { type: 'asset', label: 'Liquidità', cf: 'cash', order: 7 },
  debiti_lungo:   { type: 'liability', label: 'Debiti a medio-lungo termine', cf: 'fin', order: 1 },
  debiti_breve:   { type: 'liability', label: 'Debiti a breve termine', cf: 'op', order: 2 },
  patrimonio:     { type: 'equity', label: 'Patrimonio iniziale', cf: 'fin', order: 1 },
  riserve:        { type: 'equity', label: 'Riserve di valutazione', cf: 'fin', order: 2, virtual: true },
  ricavi:         { type: 'income', label: 'Entrate correnti', cf: 'op', order: 1 },
  proventi_fin:   { type: 'income', label: 'Proventi finanziari', cf: 'op', order: 2 },
  rivalutazioni:  { type: 'income', label: 'Rivalutazioni', cf: 'op', order: 3 },
  straord_att:    { type: 'income', label: 'Sopravvenienze attive', cf: 'op', order: 4 },
  costi:          { type: 'expense', label: 'Costi correnti', cf: 'op', order: 1 },
  ammortamenti:   { type: 'expense', label: 'Ammortamenti', cf: 'op', order: 2, virtual: true },
  oneri_fin:      { type: 'expense', label: 'Oneri finanziari', cf: 'op', order: 3 },
  svalutazioni:   { type: 'expense', label: 'Svalutazioni', cf: 'op', order: 4 },
  straord_pass:   { type: 'expense', label: 'Sopravvenienze passive', cf: 'op', order: 5 },
  imposte:        { type: 'expense', label: 'Imposte sul reddito', cf: 'op', order: 6 },
};

// Schema del conto economico civilistico (art. 2425 c.c.), adattato a un bilancio personale.
export const CEE = {
  A1: { sec: 'A', label: '1) Redditi da lavoro e compensi' },
  A5: { sec: 'A', label: '5) Altri ricavi e proventi' },
  B6: { sec: 'B', label: '6) Per acquisti di beni' },
  B7: { sec: 'B', label: '7) Per servizi' },
  B8: { sec: 'B', label: '8) Per godimento di beni di terzi' },
  B9: { sec: 'B', label: '9) Per il personale' },
  B10: { sec: 'B', label: '10) Ammortamenti e svalutazioni' },
  B14: { sec: 'B', label: '14) Oneri diversi di gestione' },
  C15: { sec: 'C', label: '15) Proventi da partecipazioni', sign: 1 },
  C16: { sec: 'C', label: '16) Altri proventi finanziari', sign: 1 },
  C17: { sec: 'C', label: '17) Interessi e altri oneri finanziari', sign: -1 },
  D18: { sec: 'D', label: '18) Rivalutazioni', sign: 1 },
  D19: { sec: 'D', label: '19) Svalutazioni', sign: -1 },
  E20: { sec: 'E', label: "20) Imposte sul reddito dell'esercizio" },
};
export const CEE_INCOME = ['A1', 'A5', 'C15', 'C16', 'D18'];
export const CEE_EXPENSE = ['B6', 'B7', 'B8', 'B9', 'B10', 'B14', 'C17', 'D19', 'E20'];
const CEE_BY_ID = {
  r_stip: 'A1', r_sussidi: 'A5', r_affitti: 'A5', r_rimb: 'A5', r_altri: 'A5', r_sopr: 'A5', r_div: 'C15', r_int: 'C16', r_plus: 'C16', r_rival: 'D18',
  e_alim: 'B6', e_carb: 'B6', e_abbigl: 'B6', e_tech: 'B6', e_arredo: 'B6', e_animali: 'B6',
  e_casa: 'B7', e_manut: 'B7', e_rist: 'B7', e_automan: 'B7', e_trasp: 'B7', e_salute: 'B7', e_figli: 'B7', e_sport: 'B7',
  e_svago: 'B7', e_abbon: 'B7', e_viaggi: 'B7', e_assic: 'B7', e_comm: 'B7',
  e_affitto: 'B8', e_pers: 'B9', amm: 'B10', e_tasse: 'B14', e_regali: 'B14', e_altro: 'B14', e_sopr: 'B14', e_donaz: 'B14',
  e_intp: 'C17', e_minus: 'C17', e_sval: 'D19', e_irpef: 'E20', pf_comm: 'C17', pf_rit: 'E20', pf_imp: 'E20',
};
const CEE_BY_GROUP = { ricavi: 'A5', proventi_fin: 'C16', rivalutazioni: 'D18', straord_att: 'A5', costi: 'B7', ammortamenti: 'B10', oneri_fin: 'C17', svalutazioni: 'D19', straord_pass: 'B14', imposte: 'E20' };
export const ceeOf = (a) => (a.cee && CEE[a.cee] ? a.cee : CEE_BY_ID[a.id] || CEE_BY_GROUP[a.group]);

// Area di gestione: corrente (lavoro e tenore di vita) o patrimoniale (investimenti, immobili a reddito).
const PATR_IDS = ['r_affitti', 'r_div', 'r_int', 'r_plus', 'e_minus', 'e_ired_imp', 'e_ired_sp', 'pf_comm'];
export const areaOf = (a) => a.area || (PATR_IDS.includes(a.id) || a.group === 'proventi_fin' ? 'patr' : 'corr');

// Sezione del conto economico riclassificato a cui appartiene un conto di entrata o di costo.
export function riclOf(a) {
  if (a.id === 'amm') return 'AMM';
  if (['rivalutazioni', 'svalutazioni'].includes(a.group)) return 'RETT';
  if (['straord_att', 'straord_pass'].includes(a.group)) return 'NONRIC';
  if (a.group === 'imposte') return 'IMP';
  if (areaOf(a) === 'patr') return 'PATR';
  if (a.type === 'income') return a.group === 'ricavi' ? 'RIC' : 'PATR';
  if (a.group === 'oneri_fin') return ceeOf(a) === 'B7' ? 'COST' : 'FIN';
  return 'COST';
}

// Classificazione finanziaria dell'attivo: corrente se liquidabile entro 12 mesi.
export const isCurrentAsset = (a) => (a.current != null ? !!a.current : ['liquidita', 'crediti', 'risconti'].includes(a.group));
// Investimento vendibile in ogni momento (azioni, ETF, obbligazioni): entra nella PFN anche se lo tieni a lungo.
// Fondi pensione e TFR no, salvo diversa indicazione nel conto.
export const isLiquidInvestment = (a) => a.group === 'investimenti' && (a.liquid != null ? !!a.liquid : !!a.current || !/pension|previden|\btfr\b/i.test(a.name || ''));

// Schema dello stato patrimoniale civilistico (art. 2424 c.c.).
export const SP_SCHEMA = {
  attivo: [
    ['B', 'Immobilizzazioni', [['II', 'Immobilizzazioni materiali', ['immobili', 'veicoli', 'beni']], ['III', 'Immobilizzazioni finanziarie', ['investimenti']]]],
    ['C', 'Attivo circolante', [['II', 'Crediti', ['crediti']], ['IV', 'Disponibilità liquide', ['liquidita']]]],
    ['D', 'Ratei e risconti', [['', 'Risconti attivi', ['risconti']]]],
  ],
  debiti: [['', "Esigibili oltre l'esercizio successivo", ['debiti_lungo']], ['', "Esigibili entro l'esercizio successivo", ['debiti_breve']]],
};

export const VIRTUAL_ACCOUNTS = [
  { id: 'amm', code: '9100', name: 'Ammortamenti', type: 'expense', group: 'ammortamenti', virtual: true },
  { id: 'risc', code: '1600', name: 'Risconti attivi', type: 'asset', group: 'risconti', virtual: true },
  // Conti alimentati da The Portfolio (vedi Ledger._portfolio).
  { id: 'pf_comm', code: '6140', name: 'Commissioni e costi del broker', type: 'expense', group: 'oneri_fin', area: 'patr', virtual: true },
  { id: 'pf_rit', code: '6420', name: 'Ritenute estere sui dividendi', type: 'expense', group: 'imposte', virtual: true },
  { id: 'pf_imp', code: '6430', name: 'Imposte su plusvalenze e dividendi', type: 'expense', group: 'imposte', virtual: true },
  { id: 'pf_tax', code: '2290', name: 'Debiti tributari su titoli', type: 'liability', group: 'debiti_breve', virtual: true },
  { id: 'pf_pn', code: '3110', name: 'Imposte su titoli maturate prima dell\'apertura', type: 'equity', group: 'patrimonio', virtual: true },
  { id: 'pf_via', code: '1790', name: 'Versamenti a DEGIRO non ancora importati dalla banca', type: 'asset', group: 'liquidita', virtual: true },
  { id: 'pf_ris', code: '3200', name: 'Riserva di valutazione titoli', type: 'equity', group: 'riserve', virtual: true },
];

// Conti del piano usati per i dati di The Portfolio; se l'utente li ha eliminati si usano quelli virtuali.
const PF_ACC = { div: ['r_div', 'pf_div', 'Dividendi', 'proventi_fin', 'income'], plus: ['r_plus', 'pf_plus', 'Plusvalenze realizzate', 'proventi_fin', 'income'],
  minus: ['e_minus', 'pf_minus', 'Minusvalenze realizzate', 'oneri_fin', 'expense'], int: ['r_int', 'pf_int', 'Interessi attivi', 'proventi_fin', 'income'] };

// Piano dei conti iniziale (modificabile dall'utente).
export function defaultAccounts() {
  const a = (id, code, name, group, extra = {}) => ({ id, code, name, type: GROUPS[group].type, group, ...extra });
  return [
    a('conto', '1710', 'Conto corrente', 'liquidita', { keywords: ['bancomat', 'bonifico', 'addebito', 'conto'] }),
    a('contanti', '1720', 'Contanti', 'liquidita', { keywords: ['contanti', 'cash'] }),
    a('carta', '2210', 'Carta di credito', 'debiti_breve', { keywords: ['carta di credito', 'carta', 'visa', 'mastercard', 'amex'] }),
    a('azioni', '1410', 'Azioni', 'investimenti'),
    a('auto1', '1210', 'Auto 1', 'veicoli', { depr: { years: 8 } }),
    a('auto2', '1220', 'Auto 2', 'veicoli', { depr: { years: 8 } }),
    a('mac', '1310', 'Mac', 'beni', { depr: { years: 4 } }),
    a('pn', '3100', 'Patrimonio iniziale', 'patrimonio'),

    a('r_stip', '4110', 'Stipendio e compensi', 'ricavi', { keywords: ['stipendio', 'busta paga', 'compenso', 'compensi', 'emolumento'] }),
    a('r_affitti', '4120', 'Affitti incassati', 'ricavi', { keywords: ['affitto incassato', 'canone incassato', 'inquilino'] }),
    a('r_rimb', '4130', 'Rimborsi', 'ricavi', { keywords: ['rimborso', 'rimborsi', 'reso'] }),
    a('r_sussidi', '4140', 'Assegno unico e sussidi', 'ricavi', { keywords: ['assegno unico', 'inps', 'bonus', 'sussidio'] }),
    a('r_altri', '4190', 'Altre entrate', 'ricavi', { keywords: ['entrata', 'regalo ricevuto', 'vendita'] }),
    a('r_div', '4210', 'Dividendi', 'proventi_fin', { keywords: ['dividendo', 'dividendi', 'cedola'] }),
    a('r_int', '4220', 'Interessi attivi', 'proventi_fin', { keywords: ['interessi attivi'] }),
    a('r_plus', '4230', 'Plusvalenze realizzate', 'proventi_fin', { keywords: ['plusvalenza'] }),
    a('r_rival', '4310', 'Rivalutazioni di beni e titoli', 'rivalutazioni'),
    a('r_sopr', '4410', 'Sopravvenienze attive', 'straord_att'),

    a('e_casa', '5110', 'Casa: utenze e condominio', 'costi', { fixed: true, keywords: ['luce', 'gas', 'acqua', 'condominio', 'internet', 'fibra', 'bolletta', 'enel', 'hera', 'a2a', 'iren', 'utenze'] }),
    a('e_affitto', '5115', 'Casa: affitto pagato', 'costi', { fixed: true, keywords: ['affitto', 'pigione'] }),
    a('e_manut', '5120', 'Casa: manutenzione', 'costi', { keywords: ['idraulico', 'elettricista', 'ferramenta', 'manutenzione', 'riparazione', 'imbianchino', 'bricoman', 'leroy merlin'] }),
    a('e_arredo', '5130', 'Arredamento e casalinghi', 'costi', { keywords: ['ikea', 'mobili', 'arredamento', 'casalinghi', 'tende'] }),
    a('e_alim', '5210', 'Alimentari e spesa', 'costi', { keywords: ['spesa', 'supermercato', 'esselunga', 'coop', 'conad', 'carrefour', 'lidl', 'eurospin', 'pam', 'despar', 'mercato', 'panetteria', 'macelleria', 'frutta', 'alimentari', 'iper', 'aldi', 'penny'] }),
    a('e_rist', '5220', 'Ristoranti e bar', 'costi', { keywords: ['ristorante', 'pizzeria', 'pizza', 'bar', 'caffe', 'colazione', 'pranzo', 'cena', 'aperitivo', 'sushi', 'trattoria', 'osteria', 'gelato', 'deliveroo', 'glovo', 'just eat'] }),
    a('e_carb', '5310', 'Auto: carburante', 'costi', { keywords: ['benzina', 'gasolio', 'diesel', 'carburante', 'rifornimento', 'distributore', 'eni', 'q8', 'esso', 'tamoil', 'ip ', 'pieno'] }),
    a('e_automan', '5320', 'Auto: manutenzione, pedaggi, parcheggi', 'costi', { keywords: ['tagliando', 'gomme', 'pneumatici', 'meccanico', 'autostrada', 'pedaggio', 'parcheggio', 'telepass', 'revisione', 'lavaggio', 'carrozzeria'] }),
    a('e_trasp', '5330', 'Trasporti', 'costi', { keywords: ['treno', 'trenitalia', 'italo', 'metro', 'taxi', 'uber', 'aereo', 'volo', 'autobus', 'biglietto', 'atm'] }),
    a('e_salute', '5410', 'Salute', 'costi', { deductible: true, keywords: ['farmacia', 'medico', 'dentista', 'visita', 'analisi', 'ottico', 'pediatra', 'ticket', 'ospedale', 'fisioterapia', 'medicinali'] }),
    a('e_figli', '5420', 'Figli e scuola', 'costi', { keywords: ['scuola', 'asilo', 'mensa', 'giocattoli', 'zaino', 'quaderni', 'retta', 'gita scolastica'] }),
    a('e_pers', '5450', 'Personale domestico (colf, babysitter, badante)', 'costi', { fixed: true, keywords: ['colf', 'babysitter', 'baby sitter', 'badante', 'domestica', 'collaboratrice', 'tata', 'contributi colf'] }),
    a('e_sport', '5430', 'Sport e benessere', 'costi', { keywords: ['palestra', 'piscina', 'calcio', 'sport', 'tennis', 'decathlon', 'parrucchiere', 'barbiere'] }),
    a('e_abbigl', '5440', 'Abbigliamento', 'costi', { keywords: ['vestiti', 'scarpe', 'abbigliamento', 'zara', 'h&m', 'giacca', 'maglione', 'pantaloni'] }),
    a('e_svago', '5510', 'Svago e cultura', 'costi', { keywords: ['cinema', 'teatro', 'libro', 'libri', 'concerto', 'museo', 'mostra', 'giochi', 'feltrinelli'] }),
    a('e_abbon', '5520', 'Abbonamenti e telefonia', 'costi', { fixed: true, keywords: ['netflix', 'spotify', 'abbonamento', 'disney', 'prime', 'icloud', 'telefono', 'cellulare', 'tim', 'vodafone', 'iliad', 'wind', 'dazn', 'sky'] }),
    a('e_viaggi', '5530', 'Viaggi e vacanze', 'costi', { keywords: ['hotel', 'albergo', 'vacanza', 'vacanze', 'airbnb', 'booking', 'viaggio', 'resort', 'crociera'] }),
    a('e_tech', '5540', 'Tecnologia', 'costi', { keywords: ['elettronica', 'apple', 'mediaworld', 'unieuro', 'cavo', 'caricatore', 'software', 'app store'] }),
    a('e_regali', '5550', 'Regali', 'costi', { keywords: ['regalo', 'regali', 'compleanno', 'fiori'] }),
    a('e_donaz', '5570', 'Donazioni ed erogazioni liberali', 'costi', { deductible: true, keywords: ['donazione', 'unicef', 'onlus', 'beneficenza', 'erogazione liberale'] }),
    a('e_animali', '5560', 'Animali', 'costi', { keywords: ['veterinario', 'mangime', 'animali', 'terrario'] }),
    a('e_assic', '5610', 'Assicurazioni', 'costi', { fixed: true, keywords: ['assicurazione', 'polizza', 'rc auto', 'kasko'] }),
    a('e_ired_imp', '5710', 'Immobili a reddito: IMU e imposte', 'costi', { area: 'patr', fixed: true, keywords: ['imu appartamento affittato', 'imu affitto', 'imu immobile locato', 'imu seconda casa'] }),
    a('e_ired_sp', '5720', 'Immobili a reddito: spese e manutenzioni', 'costi', { area: 'patr', keywords: ['condominio appartamento affittato', 'appartamento affittato', 'immobile locato', 'inquilino', 'spese appartamento in affitto'] }),
    a('e_tasse', '5620', 'Imposte e tasse (IMU, TARI, bollo)', 'costi', { fixed: true, keywords: ['imu', 'tari', 'bollo', 'tasse', 'f24', 'tassa', 'multa', 'canone rai'] }),
    a('e_altro', '5990', 'Altre spese', 'costi'),
    a('e_intp', '6110', 'Interessi passivi', 'oneri_fin', { fixed: true, keywords: ['interessi passivi', 'interessi'] }),
    a('e_comm', '6120', 'Commissioni e spese bancarie', 'oneri_fin', { keywords: ['commissione', 'commissioni', 'canone conto', 'spese bancarie', 'imposta di bollo conto'] }),
    a('e_minus', '6130', 'Minusvalenze realizzate', 'oneri_fin'),
    a('e_sval', '6210', 'Svalutazioni di beni e titoli', 'svalutazioni'),
    a('e_sopr', '6310', 'Sopravvenienze passive', 'straord_pass'),
    a('e_irpef', '6410', 'Imposte sul reddito (IRPEF, addizionali)', 'imposte', { keywords: ['irpef', 'addizionale', 'saldo imposte', 'acconto imposte'] }),
  ];
}

// ---------- Date e importi ----------
export const toCents = (n) => Math.round(Number(n) * 100);
export const fromCents = (c) => c / 100;
export const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const today = () => ymd(new Date());
export const yearOf = (s) => Number(s.slice(0, 4));
const monthEnd = (y, m) => ymd(new Date(y, m + 1, 0)); // m 0-based
const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000) + 1; // inclusivo
const addMonths = (s, k) => { const d = parseYmd(s); return ymd(new Date(d.getFullYear(), d.getMonth() + k, 1)); };
export const minDate = (a, b) => (a < b ? a : b);
export const maxDate = (a, b) => (a > b ? a : b);

// ---------- Ledger ----------
// state = { accounts: Map(id->acc), entries: Map(id->entry), years: Map(year->rec) }
// entry = { id, date, desc, lines:[{acc, d, c}] (centesimi), source, spread:{months}, tags:[], fx }

export class Ledger {
  // Dati pubblicati da The Portfolio ({ acc, events, vals }), impostati dall'app; null se non collegato.
  static feed = null;

  constructor(state) {
    this.state = state;
    this._cache = new Map();
  }

  invalidate() { this._cache.clear(); }

  accountsAll() {
    const list = [...this.state.accounts.values()].filter((a) => !a.deleted);
    return [...list, ...VIRTUAL_ACCOUNTS, ...this._pfFallback()];
  }

  account(id) {
    return this.state.accounts.get(id) || VIRTUAL_ACCOUNTS.find((a) => a.id === id) || this._pfFallback().find((a) => a.id === id);
  }

  // Conto per un tipo di dato di The Portfolio: quello del piano dei conti o, se eliminato, uno virtuale.
  _pfAcc(kind) {
    const [id, vid] = PF_ACC[kind];
    const a = this.state.accounts.get(id);
    return a && !a.deleted ? id : vid;
  }
  _pfFallback() {
    if (!Ledger.feed) return [];
    return Object.values(PF_ACC).filter(([id]) => { const a = this.state.accounts.get(id); return !a || a.deleted; })
      .map(([, vid, name, group, type]) => ({ id: vid, code: '', name, type, group, area: 'patr', virtual: true }));
  }

  entriesSorted() {
    return [...this.state.entries.values()].filter((e) => !e.deleted).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  firstDate() {
    const e = this.entriesSorted();
    return e.length ? e[0].date : today();
  }

  // ---- Esercizi ----
  isClosed(year) {
    const y = this.state.years.get(String(year));
    return !!(y && y.closed);
  }

  closedYears() {
    return [...this.state.years.values()].filter((y) => y.closed).map((y) => y.year).sort();
  }

  canEditDate(date) { return !this.isClosed(yearOf(date)); }

  // ---- Scritture effettive (reali + virtuali) fino a una data ----
  // Restituisce un elenco di movimenti {date, acc, amt (dare +, avere -), entry, virtual, kind}
  postings(asOf) {
    const key = 'p:' + asOf;
    if (this._cache.has(key)) return this._cache.get(key);
    const out = [];
    const entries = this.entriesSorted();
    for (const e of entries) {
      if (e.date > asOf) continue;
      for (const l of e.lines) {
        const amt = (l.d || 0) - (l.c || 0);
        if (!amt) continue;
        const acc = this.account(l.acc);
        const months = e.spread && e.spread.months > 1 ? Math.floor(e.spread.months) : 0;
        if (months && acc && acc.type === 'expense') {
          // Costo da ripartire: oggi va tra i risconti, poi matura mese per mese.
          out.push({ date: e.date, acc: 'risc', amt, entry: e, virtual: false, kind: 'risconto' });
          let assigned = 0;
          for (let k = 0; k < months; k++) {
            const when = k === 0 ? e.date : addMonths(e.date, k);
            const part = k === months - 1 ? amt - assigned : Math.round(amt / months);
            assigned += part;
            if (when > asOf) continue;
            out.push({ date: when, acc: l.acc, amt: part, entry: e, virtual: true, kind: 'quota' });
            out.push({ date: when, acc: 'risc', amt: -part, entry: e, virtual: true, kind: 'quota' });
          }
        } else {
          out.push({ date: e.date, acc: l.acc, amt, entry: e, virtual: false, kind: 'reale' });
        }
      }
    }
    // Ammortamenti calcolati a quote giornaliere, registrati a fine mese (o alla data richiesta).
    for (const acc of this.state.accounts.values()) {
      if (acc.deleted || !acc.depr || !(acc.depr.years > 0)) continue;
      out.push(...this._depreciation(acc, asOf, out));
    }
    out.push(...this._portfolio(asOf, out));
    out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    this._cache.set(key, out);
    return out;
  }

  // ---- Titoli da The Portfolio ----
  // Dalla data dei saldi di apertura in poi:
  // - conto economico: dividendi lordi, ritenute estere, plus/minusvalenze realizzate (LIFO, commissioni comprese),
  //   costi del broker, interessi; ognuno alla sua data, contro il conto dei titoli;
  // - patrimonio netto: alla data dell'ultima valutazione disponibile, la differenza tra valore di mercato
  //   (titoli + liquidità sul conto del broker) e valore contabile va nella «Riserva di valutazione titoli».
  // I versamenti dal conto corrente restano quelli importati dalla banca: quelli visti da The Portfolio servono solo
  // a non scambiare per plusvalenza un versamento non ancora importato.
  _portfolio(asOf, real) {
    const f = Ledger.feed;
    const res = [];
    if (!f || !f.acc || !this.state.accounts.get(f.acc) || this.state.accounts.get(f.acc).deleted) return res;
    const open = this.openingDate();
    if (!open || open > asOf) return res;
    const A = f.acc;
    const push = (date, acc, cents, desc, kind) => {
      if (!cents) return;
      const entry = { id: `pf-${kind}-${date}-${res.length}`, date, desc, source: 'portfolio', lines: [] };
      res.push({ date, acc: A, amt: cents, entry, virtual: true, kind: 'portfolio' });
      res.push({ date, acc, amt: -cents, entry, virtual: true, kind: 'portfolio' });
    };
    // Imposte italiane sui titoli: maturano con vendite e dividendi, sono un debito fino all'F24 dell'anno dopo.
    const tax = (date, debit, credit, cents, desc, kind = 'tax') => {
      if (!cents) return;
      const entry = { id: `pf-${kind}-${date}-${res.length}`, date, desc, source: 'portfolio', lines: [] };
      res.push({ date, acc: debit, amt: cents, entry, virtual: true, kind: 'portfolio' }, { date, acc: credit, amt: -cents, entry, virtual: true, kind: 'portfolio' });
    };
    const taxEv = (f.events || []).filter((e) => e.k === 'tax' && e.d <= asOf && e.y >= yearOf(open));
    // Quelle dell'anno di apertura maturate prima dei saldi iniziali erano già un debito: riducono il patrimonio iniziale.
    tax(open, 'pf_pn', 'pf_tax', taxEv.filter((e) => e.d < open).reduce((t, e) => t + toCents(e.amt), 0), 'Imposte su titoli maturate prima dell\'apertura');
    for (const e of taxEv) if (e.d >= open) tax(e.d, 'pf_imp', 'pf_tax', toCents(e.amt), `Imposta su ${e.t === 'div' ? 'dividendo' : 'plusvalenza'}${e.n ? ' ' + e.n : ''}`);
    // A fine dell'anno in cui le paghi, la differenza tra stima e F24 passa in conto economico e il debito si chiude.
    for (const y of [...new Set(taxEv.map((e) => e.y))]) {
      const end = `${y + 1}-12-31`;
      if (end > asOf) continue;
      const paid = real.filter((p) => p.acc === 'pf_tax' && !p.virtual && yearOf(p.date) === y + 1).reduce((t, p) => t + p.amt, 0);
      if (paid > 0) tax(end, 'pf_imp', 'pf_tax', paid - taxEv.filter((e) => e.y === y).reduce((t, e) => t + toCents(e.amt), 0), `Differenza tra imposta stimata e pagata sui titoli ${y}`);
    }
    let dep = 0;
    for (const e of f.events || []) {
      if (e.d < open || e.d > asOf) continue;
      const nm = e.n ? ' ' + e.n : '';
      if (e.k === 'div') {
        push(e.d, this._pfAcc('div'), toCents(e.gross), 'Dividendo' + nm, 'div');
        push(e.d, 'pf_rit', -toCents(e.wh), 'Ritenuta estera' + nm, 'rit');
        push(e.d, 'pf_comm', -toCents(e.fx), 'Costo del cambio sul dividendo' + nm, 'fx');
      } else if (e.k === 'sale') {
        const c = toCents(e.pl);
        push(e.d, this._pfAcc(c >= 0 ? 'plus' : 'minus'), c, (c >= 0 ? 'Plusvalenza' : 'Minusvalenza') + ' realizzata' + nm, 'sale');
      } else if (e.k === 'fee') push(e.d, 'pf_comm', -toCents(e.amt), e.n || 'Costi del broker', 'fee');
      else if (e.k === 'int') push(e.d, this._pfAcc('int'), toCents(e.amt), e.n || 'Interessi', 'int');
      else if (e.k === 'dep') dep += toCents(e.amt);
    }
    const isTransfer = (p) => p.entry.source !== 'apertura' && p.entry.lines && p.entry.lines.length > 1
      && p.entry.lines.every((l) => l.acc === A || (this.account(l.acc) || {}).group === 'liquidita');
    // Valutazione: l'ultima disponibile entro la data richiesta.
    const v = this.portfolioValue(asOf);
    if (v) {
      const upTo = (list, pred) => list.filter((p) => p.acc === A && p.date <= v.d && (!pred || pred(p))).reduce((t, p) => t + p.amt, 0);
      const realBook = upTo(real);
      const transfers = upTo(real, (p) => !p.virtual && isTransfer(p));
      const depTo = (f.events || []).filter((e) => e.k === 'dep' && e.d >= open && e.d <= v.d).reduce((t, e) => t + toCents(e.amt), 0);
      const auto = upTo(res);
      const market = toCents(v.sec) + toCents(v.cash);
      const plug = market - (realBook - transfers) - depTo - auto;
      push(v.d, 'pf_ris', plug, 'Valutazione dei titoli al valore di mercato', 'val');
    }
    // Versamenti: il conto dei titoli segue il broker. Finché la banca non è importata, la contropartita riduce la liquidità
    // in un conto a parte («pf_via»), che si azzera da solo quando arriva il giroconto dell'estratto conto.
    const deps = (f.events || []).filter((e) => e.k === 'dep' && e.d >= open);
    if (deps.length) {
      for (const e of deps) if (e.d <= asOf) push(e.d, 'pf_via', toCents(e.amt), 'Versamento a DEGIRO', 'via');
      for (const p of real) if (p.acc === A && !p.virtual && isTransfer(p)) push(p.date, 'pf_via', -p.amt, 'Versamento a DEGIRO importato dalla banca', 'via');
    }
    this._pfInfo = { asOf, dep };
    return res;
  }

  // ---- Liquidità investibile ----
  // Conto corrente e contanti, meno i debiti delle carte ancora da addebitare, più la liquidità già sul conto
  // del broker (da The Portfolio), meno la scorta di sicurezza decisa dall'utente. Importi in centesimi.
  isCardAccount(a) {
    if (!a || a.group !== 'debiti_breve') return false;
    const src = (this.state.cfg.sources || []).find((x) => x.account === a.id);
    if (src) return src.format === 'amex' || src.format === 'uc-card';
    return a.id === 'carta' || /carta|card|amex|american express|flexia|visa|mastercard/i.test(a.name || '');
  }
  investibleCash(asOf, scortaEuro) {
    const liqAcc = this.accountsAll().filter((a) => a.group === 'liquidita' && !a.virtual);
    const liquidita = liqAcc.reduce((t, a) => t + this.balanceOf(a.id, asOf), 0);
    const carte = this.accountsAll().filter((a) => this.isCardAccount(a)).reduce((t, a) => t + Math.max(0, -this.balanceOf(a.id, asOf)), 0);
    let broker = 0, pending = 0, brokerDate = null;
    const st = Ledger.feed ? this.portfolioStatus(asOf) : null;
    if (st && st.val) {
      broker = toCents(st.val.cash); brokerDate = st.val.d;
      // Un versamento già arrivato al broker ma non ancora importato dalla banca è ancora nel conto corrente: non contarlo due volte.
      pending = Math.max(0, st.pending);
    }
    const scorta = toCents(scortaEuro || 0);
    const investibile = liquidita - carte + broker - pending - scorta;
    return { asOf, liquidita, carte, broker, brokerDate, pending, scorta, investibile };
  }

  openingDate() {
    const ap = this.entriesSorted().find((e) => e.source === 'apertura');
    return ap ? ap.date : null;
  }

  // Ultima valutazione a prezzi di chiusura entro una data.
  portfolioValue(asOf) {
    const f = Ledger.feed, open = f && this.openingDate();
    return (open && (f.vals || []).filter((x) => x.d >= open && x.d <= asOf).pop()) || null;
  }
  // Imposta che pagheresti vendendo tutti i titoli a quella valutazione (in centesimi). Solo per la PFN: è un'ipotesi, non un debito.
  latentTax(asOf) {
    const f = Ledger.feed, a = f && f.acc && this.state.accounts.get(f.acc), v = this.portfolioValue(asOf);
    if (!a || a.deleted || !v || !isLiquidInvestment(a)) return 0;
    return toCents(v.lat != null ? v.lat : Math.max(0, v.sec - v.cost) * 0.26);
  }

  // Situazione del collegamento con The Portfolio a una data (per la pagina Altro e i controlli).
  portfolioStatus(asOf) {
    const f = Ledger.feed;
    if (!f || !f.acc) return null;
    const open = this.openingDate();
    const A = f.acc;
    const ps = this.postings(asOf);
    const v = (f.vals || []).filter((x) => (!open || x.d >= open) && x.d <= asOf).pop() || null;
    const sum = (pred) => ps.filter(pred).reduce((t, p) => t + p.amt, 0);
    const pf = (k) => -sum((p) => p.kind === 'portfolio' && p.entry.id.startsWith('pf-' + k + '-') && p.acc !== A);
    const isTransfer = (p) => !p.virtual && p.acc === A && p.entry.source !== 'apertura' && p.entry.lines.length > 1
      && p.entry.lines.every((l) => l.acc === A || (this.account(l.acc) || {}).group === 'liquidita');
    const transfers = sum(isTransfer);
    const dep = (f.events || []).filter((e) => e.k === 'dep' && open && e.d >= open && e.d <= asOf).reduce((t, e) => t + toCents(e.amt), 0);
    return { open, val: v, book: this.balanceOf(A, asOf), div: pf('div'), rit: -pf('rit'), sale: pf('sale'), fee: -(pf('fee') + pf('fx')), int: pf('int'),
      riserva: pf('val'), transfers, dep, pending: dep - transfers,
      imposte: sum((p) => p.kind === 'portfolio' && p.acc === 'pf_imp'), debitoTax: -this.balanceOf('pf_tax', asOf), latente: this.latentTax(asOf) };
  }

  _depreciation(acc, asOf, realPostings) {
    const mine = realPostings.filter((p) => p.acc === acc.id && !p.virtual);
    const acquisitions = mine.filter((p) => p.amt > 0 && p.entry.source !== 'valutazione');
    if (!acquisitions.length) return [];
    const lifeDays = acc.depr.years * 365;
    const res = [];
    let accumulated = 0;
    let cursor = acquisitions[0].date.slice(0, 7) + '-01';
    while (cursor <= asOf) {
      const y = yearOf(cursor), m = Number(cursor.slice(5, 7)) - 1;
      const periodEnd = minDate(monthEnd(y, m), asOf);
      let quota = 0;
      for (const a of acquisitions) {
        if (a.date > periodEnd) continue;
        const endLife = ymd(new Date(parseYmd(a.date).getTime() + (lifeDays - 1) * 86400000));
        const s = maxDate(a.date, cursor), e = minDate(periodEnd, endLife);
        if (s > e) continue;
        quota += (a.amt * daysBetween(s, e)) / lifeDays;
      }
      // Non si ammortizza oltre il valore contabile residuo (es. bene venduto).
      const book = mine.filter((p) => p.date <= periodEnd).reduce((s, p) => s + p.amt, 0) - accumulated;
      quota = Math.max(0, Math.min(Math.round(quota), book));
      if (quota > 0) {
        accumulated += quota;
        const fake = { id: 'amm-' + acc.id + '-' + cursor.slice(0, 7), date: periodEnd, desc: 'Ammortamento ' + acc.name, source: 'ammortamento' };
        res.push({ date: periodEnd, acc: 'amm', amt: quota, entry: fake, virtual: true, kind: 'ammortamento', of: acc.id });
        res.push({ date: periodEnd, acc: acc.id, amt: -quota, entry: fake, virtual: true, kind: 'ammortamento', of: acc.id });
      }
      cursor = addMonths(cursor, 1);
    }
    return res;
  }

  // Saldi per conto nell'intervallo [from, to] (dare positivo).
  balances(from, to) {
    const map = new Map();
    for (const p of this.postings(to)) {
      if (from && p.date < from) continue;
      map.set(p.acc, (map.get(p.acc) || 0) + p.amt);
    }
    return map;
  }

  balanceOf(accId, asOf) {
    return this.balances(null, asOf).get(accId) || 0;
  }

  // ---- Conto economico ----
  incomeStatement(from, to) {
    const bal = this.balances(from, to);
    const sec = (group) => {
      const rows = this.accountsAll().filter((a) => a.group === group)
        .map((a) => ({ acc: a, amount: a.type === 'income' ? -(bal.get(a.id) || 0) : bal.get(a.id) || 0 }))
        .filter((r) => r.amount !== 0)
        .sort((x, y) => y.amount - x.amount);
      return { group, label: GROUPS[group].label, rows, total: rows.reduce((s, r) => s + r.amount, 0) };
    };
    const s = {};
    for (const g of Object.keys(GROUPS)) {
      if (['income', 'expense'].includes(GROUPS[g].type)) s[g] = sec(g);
    }
    const ricavi = s.ricavi.total;
    const costi = s.costi.total;
    const margine = ricavi - costi; // risparmio della gestione corrente
    const operativo = margine - s.ammortamenti.total;
    const finanziario = s.proventi_fin.total - s.oneri_fin.total;
    const valutazioni = s.rivalutazioni.total - s.svalutazioni.total;
    const straordinari = s.straord_att.total - s.straord_pass.total;
    const anteImposte = operativo + finanziario + valutazioni + straordinari;
    const risultato = anteImposte - s.imposte.total;
    const fixed = this.accountsAll().filter((a) => a.fixed && a.type === 'expense').reduce((t, a) => t + (bal.get(a.id) || 0), 0);
    return { from, to, sections: s, ricavi, costi, margine, operativo, finanziario, valutazioni, straordinari, anteImposte, risultato, fixed };
  }

  // ---- Conto economico secondo lo schema civilistico ----
  incomeStatementCEE(from, to) {
    const bal = this.balances(from, to);
    const voci = {};
    for (const k of Object.keys(CEE)) voci[k] = { key: k, ...CEE[k], rows: [], total: 0 };
    for (const a of this.accountsAll()) {
      if (!['income', 'expense'].includes(a.type)) continue;
      const v = a.type === 'income' ? -(bal.get(a.id) || 0) : bal.get(a.id) || 0;
      if (!v) continue;
      const k = ceeOf(a);
      voci[k].rows.push({ acc: a, amount: v });
      voci[k].total += v;
    }
    for (const k of Object.keys(voci)) voci[k].rows.sort((x, y) => y.amount - x.amount);
    const t = (k) => voci[k].total;
    const A = t('A1') + t('A5');
    const B = t('B6') + t('B7') + t('B8') + t('B9') + t('B10') + t('B14');
    const C = t('C15') + t('C16') - t('C17');
    const D = t('D18') - t('D19');
    const ante = A - B + C + D;
    return { voci, A, B, diff: A - B, C, D, ante, imposte: t('E20'), risultato: ante - t('E20') };
  }

  // ---- Stato patrimoniale ----
  balanceSheet(asOf) {
    const bal = this.balances(null, asOf);
    const y = yearOf(asOf);
    const yearStart = `${y}-01-01`;
    const groupRows = (type) => Object.keys(GROUPS).filter((g) => GROUPS[g].type === type)
      .sort((a, b) => GROUPS[a].order - GROUPS[b].order)
      .map((g) => {
        const rows = this.accountsAll().filter((a) => a.group === g)
          .map((a) => ({ acc: a, amount: type === 'asset' ? bal.get(a.id) || 0 : -(bal.get(a.id) || 0) }))
          .filter((r) => r.amount !== 0);
        return { group: g, label: GROUPS[g].label, rows, total: rows.reduce((s, r) => s + r.amount, 0) };
      }).filter((g) => g.rows.length);
    const attivo = groupRows('asset');
    const passivo = groupRows('liability');
    const totAttivo = attivo.reduce((s, g) => s + g.total, 0);
    const totPassivo = passivo.reduce((s, g) => s + g.total, 0);
    const iniziale = -this.accountsAll().filter((a) => a.type === 'equity' && a.group !== 'riserve').reduce((s, a) => s + (bal.get(a.id) || 0), 0);
    const riserve = -this.accountsAll().filter((a) => a.group === 'riserve').reduce((s, a) => s + (bal.get(a.id) || 0), 0);
    const yPrev = ymd(new Date(y, 0, 0));
    const precedenti = this.firstDate() <= yPrev ? this.incomeStatement(null, yPrev).risultato : 0;
    const esercizio = this.incomeStatement(yearStart, asOf).risultato;
    const pn = iniziale + riserve + precedenti + esercizio;
    return { asOf, attivo, passivo, totAttivo, totPassivo, pn: { iniziale, riserve, precedenti, esercizio, totale: pn }, quadra: totAttivo - totPassivo - pn };
  }

  // ---- Rendiconto finanziario (metodo diretto) ----
  cashFlow(from, to) {
    const isCash = (id) => { const a = this.account(id); return a && a.group === 'liquidita'; };
    const flows = { op: new Map(), inv: new Map(), fin: new Map() };
    let apertura = 0;
    for (const e of this.entriesSorted()) {
      if (e.date < from || e.date > to) continue;
      if (e.source === 'apertura') {
        // I saldi di apertura non sono flussi: entrano nella liquidità iniziale.
        apertura += e.lines.filter((l) => isCash(l.acc)).reduce((s, l) => s + (l.d || 0) - (l.c || 0), 0);
        continue;
      }
      const cashNet = e.lines.filter((l) => isCash(l.acc)).reduce((s, l) => s + (l.d || 0) - (l.c || 0), 0);
      if (!cashNet) continue;
      for (const l of e.lines) {
        if (isCash(l.acc)) continue;
        const flow = (l.c || 0) - (l.d || 0);
        if (!flow) continue;
        const acc = this.account(l.acc);
        const cls = acc ? GROUPS[acc.group].cf : 'op';
        const m = flows[cls === 'cash' ? 'op' : cls];
        m.set(l.acc, (m.get(l.acc) || 0) + flow);
      }
    }
    // Versamenti al broker non ancora importati dalla banca: sono già usciti dalla liquidità.
    for (const p of this.postings(to)) {
      if (p.acc !== 'pf_via' || p.date < from) continue;
      flows.inv.set(Ledger.feed.acc, (flows.inv.get(Ledger.feed.acc) || 0) + p.amt);
    }
    const dayBefore = ymd(new Date(parseYmd(from).getTime() - 86400000));
    const liq = (d) => this.accountsAll().filter((a) => a.group === 'liquidita').reduce((s, a) => s + this.balanceOf(a.id, d), 0);
    const mk = (m) => {
      const rows = [...m.entries()].map(([id, v]) => ({ acc: this.account(id), amount: v })).filter((r) => r.amount).sort((a, b) => b.amount - a.amount);
      return { rows, total: rows.reduce((s, r) => s + r.amount, 0) };
    };
    const op = mk(flows.op), inv = mk(flows.inv), fin = mk(flows.fin);
    const iniziale = (this.firstDate() <= dayBefore ? liq(dayBefore) : 0) + apertura;
    const finale = liq(to);
    return { from, to, op, inv, fin, netto: op.total + inv.total + fin.total, iniziale, apertura, finale, quadra: iniziale + op.total + inv.total + fin.total - finale };
  }

  // ---- Conto economico riclassificato a margini (EBITDA, EBIT, EBT) ----
  incomeStatementRicl(from, to) {
    const B = {};
    const bucket = (k) => (B[k] = B[k] || { total: 0, rows: new Map() });
    const add = (k, id, name, amt, virtual = false) => {
      const b = bucket(k);
      b.total += amt;
      const r = b.rows.get(id) || { acc: { id, name, virtual }, amount: 0 };
      r.amount += amt;
      b.rows.set(id, r);
    };
    const costByVoce = {};
    let nonMon = 0;
    for (const p of this.postings(to)) {
      if (from && p.date < from) continue;
      const a = this.account(p.acc);
      if (!a || !['income', 'expense'].includes(a.type)) continue;
      // Importo con segno "economico": entrate positive, costi positivi nel proprio bucket.
      const inc = a.type === 'income' ? -p.amt : p.amt;
      if (p.kind === 'portfolio') nonMon += p.amt; // dividendi e plusvalenze restano sul conto del broker
      let k = riclOf(a);
      if (k === 'AMM') {
        const asset = this.account(p.of) || { name: '?', id: p.of };
        nonMon += p.amt;
        if (areaOf(asset) === 'patr') { add('PATR', 'amm:' + asset.id, 'Ammortamento ' + asset.name, -p.amt, true); continue; }
        add('AMM', 'amm:' + asset.id, 'Ammortamento ' + asset.name, p.amt, true);
        continue;
      }
      if (k === 'RETT') {
        nonMon += p.amt; // svalutazioni (+) e rivalutazioni (−) non muovono liquidità
        const assetLine = (p.entry.lines || []).find((l) => { const x = this.account(l.acc); return x && ['veicoli', 'beni'].includes(x.group); });
        if (assetLine) { const x = this.account(assetLine.acc); add('AMM', 'val:' + x.id, (p.amt > 0 ? 'Svalutazione ' : 'Rivalutazione ') + x.name, p.amt, true); continue; }
        add('RETT', a.id, a.name, -p.amt); // con segno: rivalutazioni +, svalutazioni −
        continue;
      }
      if (k === 'PATR' || k === 'NONRIC') { add(k, a.id, a.name, a.type === 'income' ? inc : -inc); continue; }
      if (k === 'COST') {
        const v = ceeOf(a);
        const voce = (costByVoce[v] = costByVoce[v] || { key: v, label: CEE[v] ? CEE[v].label.replace(/^\d+\)\s*/, '') : v, total: 0, rows: new Map() });
        voce.total += inc;
        const r = voce.rows.get(a.id) || { acc: a, amount: 0 };
        r.amount += inc; voce.rows.set(a.id, r);
      }
      add(k, a.id, a.name, inc);
    }
    const fin = (k) => { const b = B[k] || { total: 0, rows: new Map() }; return { total: b.total, rows: [...b.rows.values()].filter((r) => r.amount).sort((x, y) => Math.abs(y.amount) - Math.abs(x.amount)) }; };
    const ric = fin('RIC'), costi = fin('COST'), amm = fin('AMM'), patr = fin('PATR'), oneri = fin('FIN'), rett = fin('RETT'), nonric = fin('NONRIC'), imp = fin('IMP');
    const voci = ['B6', 'B7', 'B8', 'B9', 'B14'].map((k) => costByVoce[k]).concat(Object.keys(costByVoce).filter((k) => !['B6', 'B7', 'B8', 'B9', 'B14'].includes(k)).map((k) => costByVoce[k]))
      .filter((v) => v && v.total).map((v) => ({ ...v, rows: [...v.rows.values()].filter((r) => r.amount).sort((x, y) => y.amount - x.amount) }));
    const ebitda = ric.total - costi.total;
    const ebit = ebitda - amm.total;
    const ebt = ebit + patr.total - oneri.total + rett.total + nonric.total;
    const netto = ebt - imp.total;
    return { from, to, ric, costi, voci, ebitda, amm, ebit, patr, oneri, rett, nonric, ebt, imp, netto, nonMon, autofin: netto + nonMon };
  }

  // ---- Stato patrimoniale riclassificato (criterio finanziario) ----
  balanceSheetRicl(asOf) {
    const bal = this.balances(null, asOf);
    const sp = this.balanceSheet(asOf);
    const rows = (pred, sign) => this.accountsAll().filter(pred).map((a) => ({ acc: a, amount: sign * (bal.get(a.id) || 0) })).filter((r) => r.amount);
    const sum = (r) => r.reduce((t, x) => t + x.amount, 0);
    const assets = (a) => a.type === 'asset';
    const corrente = rows((a) => assets(a) && isCurrentAsset(a), 1);
    const nonCorrente = rows((a) => assets(a) && !isCurrentAsset(a), 1);
    // Quota dei mutui da rimborsare entro 12 mesi: stimata sui rimborsi degli ultimi 12 mesi.
    const yearAgo = ymd(new Date(parseYmd(asOf).getTime() - 365 * 86400000));
    const breve = [], lungo = [];
    for (const a of this.accountsAll().filter((x) => x.type === 'liability')) {
      const b = -(bal.get(a.id) || 0);
      if (!b) continue;
      if (a.group === 'debiti_breve') { breve.push({ acc: a, amount: b }); continue; }
      const repaid = this.postings(asOf).filter((p) => p.acc === a.id && p.amt > 0 && p.date > yearAgo && p.entry.source !== 'apertura');
      let est = 0;
      if (repaid.length) {
        // Periodo coperto = numero di rate × intervallo medio tra le rate (mensile se ce n'è una sola).
        const n = repaid.length;
        const span = n > 1 ? daysBetween(repaid[0].date, repaid[n - 1].date) - 1 : 0;
        const covered = n > 1 ? (span / (n - 1)) * n : 30.4;
        est = Math.round(repaid.reduce((t, p) => t + p.amt, 0) * 365 / Math.max(30, Math.min(365, covered)));
      }
      if (a.shortTerm != null) est = a.shortTerm; // valore indicato dall'utente
      est = Math.max(0, Math.min(est, b));
      if (est) breve.push({ acc: { ...a, name: a.name + ' (quota entro 12 mesi)' }, amount: est, estimated: a.shortTerm == null });
      if (b - est) lungo.push({ acc: a, amount: b - est });
    }
    const totCorr = sum(corrente), totNonCorr = sum(nonCorrente), totBreve = sum(breve), totLungo = sum(lungo);
    const liquidita = sum(corrente.filter((r) => r.acc.group === 'liquidita'));
    const invCorr = sum(corrente.filter((r) => r.acc.group === 'investimenti'));
    const invLiq = sum([...corrente, ...nonCorrente].filter((r) => isLiquidInvestment(r.acc)));
    const debitiFin = totBreve + totLungo;
    const tasseVendita = Math.min(invLiq, this.latentTax(asOf));
    return {
      asOf, corrente, nonCorrente, breve, lungo, pn: sp.pn,
      totCorr, totNonCorr, totAttivo: totCorr + totNonCorr, totBreve, totLungo, totPassivo: totBreve + totLungo,
      ccn: totCorr - totBreve,
      margineStruttura: sp.pn.totale - totNonCorr,
      pfn: liquidita + invLiq - tasseVendita - debitiFin, // positiva = cassa netta, negativa = debito netto
      // Debito netto per il capitale investito (ROIC, EVA): i titoli restano capitale investito, perché il loro rendimento è nel NOPAT.
      debitoCin: debitiFin - liquidita - invCorr,
      invCorr, invLiq, tasseVendita,
      liquidita, quadra: sp.quadra,
    };
  }

  // ---- Indici di bilancio ----
  // Ogni indice porta con sé la formula e i valori usati, per la spiegazione "Come si calcola".
  ratios(from, to, opts = {}) {
    const ke = opts.ke != null ? opts.ke : 0.12;
    const r = this.incomeStatementRicl(from, to);
    const s = this.balanceSheetRicl(to);
    const cf = this.cashFlow(from, to);
    const months = Math.max(1, daysBetween(from, to) / 30.4375);
    const annual = 12 / months;
    const ann = (v) => Math.round(v * annual);
    const div = (a, b) => (b ? a / b : null);
    const dayBefore = ymd(new Date(parseYmd(from).getTime() - 86400000));
    const s0 = this.firstDate() <= dayBefore ? this.balanceSheetRicl(dayBefore) : null;
    // Valori di inizio periodo: chiusura precedente, oppure la situazione di apertura.
    const pnStart = s0 ? s0.pn.totale : s.pn.iniziale + s.pn.riserve + s.pn.precedenti;
    const avg = (a, b) => Math.round((a + b) / 2);
    const pnAvg = avg(pnStart, s.pn.totale);
    const attStart = s0 ? s0.totAttivo : s.totAttivo;
    const attAvg = avg(attStart, s.totAttivo);
    // Capitale investito netto = patrimonio netto + debiti − liquidità (titoli compresi: il loro rendimento è nel NOPAT).
    const debt = -s.pfn; // debito netto (positivo se ci sono più debiti che liquidità)
    const debtCin = s.debitoCin;
    const cinEnd = s.pn.totale + debtCin;
    const cinStart = s0 ? s0.pn.totale + s0.debitoCin : cinEnd;
    const cinAvg = avg(cinStart, cinEnd);
    const nopat = r.ebit + r.patr.total - r.imp.total;
    const debitiLordi = s.totPassivo;
    const kd = div(ann(r.oneri.total), debitiLordi);
    const wE = debtCin > 0 ? div(s.pn.totale, cinEnd) : 1;
    const wD = debtCin > 0 ? div(debtCin, cinEnd) : 0;
    const wacc = ke * (wE || 0) + (kd || 0) * (wD || 0);
    const eva = ann(nopat) - Math.round(wacc * cinAvg);
    const interestPaid = -cf.op.rows.filter((x) => x.acc && riclOf(x.acc) === 'FIN').reduce((t, x) => t + x.amount, 0);
    const fcff = cf.op.total + cf.inv.total + interestPaid;
    const capitale = cf.fin.rows.filter((x) => x.acc && x.acc.group === 'debiti_lungo' && x.amount < 0).reduce((t, x) => t - x.amount, 0);
    const servizio = capitale + r.oneri.total;
    const pfnBreve = s.liquidita + s.invCorr - s.totBreve;
    const investiti = this.accountsAll().filter((a) => a.type === 'asset' && (a.group === 'investimenti' || (['immobili', 'veicoli', 'beni'].includes(a.group) && areaOf(a) === 'patr')))
      .reduce((t, a) => t + this.balanceOf(a.id, to), 0);
    const fixed = r.costi.rows.filter((x) => (this.account(x.acc.id) || {}).fixed).reduce((t, x) => t + x.amount, 0);
    const E = (label, value) => ({ label, value, fmt: 'eur' });
    const P = (label, value) => ({ label, value, fmt: 'pct' });
    const A = annual > 1.001 ? `Il periodo è di ${months.toFixed(1).replace('.', ',')} mesi: i flussi sono riportati all'anno (× ${annual.toFixed(2).replace('.', ',')}).` : '';
    const list = [
      // Redditività
      { area: 'Redditività', key: 'ebitda_m', label: 'EBITDA margin', value: div(r.ebitda, r.ric.total), fmt: 'pct',
        formula: 'EBITDA ÷ Ricavi totali', parts: [E('EBITDA', r.ebitda), E('Ricavi totali', r.ric.total)],
        meaning: 'La quota dei ricavi che resta dopo i costi monetari della vita corrente: è il tuo tasso di risparmio.', good: (v) => v >= 0.2, warn: (v) => v < 0.05, scale: 'Sopra il 20% ottimo, sotto il 5% il margine è sottile.' },
      { area: 'Redditività', key: 'ros', label: 'ROS (EBIT margin)', value: div(r.ebit, r.ric.total), fmt: 'pct',
        formula: 'EBIT ÷ Ricavi totali', parts: [E('EBIT', r.ebit), E('Ricavi totali', r.ric.total)],
        meaning: 'Come l\'EBITDA margin, ma tiene conto anche dell\'usura dei beni (ammortamenti).' },
      { area: 'Redditività', key: 'roe', label: 'ROE', value: div(ann(r.netto), pnAvg), fmt: 'pct',
        formula: 'EAT annualizzato ÷ Patrimonio netto medio', parts: [E('EAT del periodo', r.netto), E('EAT annualizzato', ann(r.netto)), E('Patrimonio netto a inizio periodo', pnStart), E('Patrimonio netto a fine periodo', s.pn.totale), E('Patrimonio netto medio', pnAvg)],
        meaning: 'Di quanto cresce in un anno il tuo patrimonio netto, in percentuale.', note: A },
      { area: 'Redditività', key: 'roa', label: 'ROA', value: div(ann(r.ebit + r.patr.total), attAvg), fmt: 'pct',
        formula: '(EBIT + Gestione degli investimenti) annualizzati ÷ Totale attivo medio', parts: [E('EBIT', r.ebit), E('Gestione degli investimenti', r.patr.total), E('Somma annualizzata', ann(r.ebit + r.patr.total)), E('Totale attivo medio', attAvg)],
        meaning: 'Quanto rende l\'insieme di ciò che possiedi, prima di oneri finanziari e imposte. Casa e auto pesano sull\'attivo senza produrre ricavi.', note: A },
      { area: 'Redditività', key: 'roic', label: 'ROIC', value: div(ann(nopat), cinAvg), fmt: 'pct',
        formula: 'NOPAT annualizzato ÷ Capitale investito netto medio', parts: [E('EBIT', r.ebit), E('+ Gestione degli investimenti', r.patr.total), E('− Imposte sul reddito', -r.imp.total), E('= NOPAT del periodo', nopat), E('NOPAT annualizzato', ann(nopat)), E('Capitale investito netto (PN + debiti − liquidità) medio', cinAvg)],
        meaning: 'Il rendimento di tutto il capitale impiegato, comunque finanziato (con mezzi propri o a debito). Le rettifiche di valore non realizzate sono escluse. Lo stipendio è già netto, quindi le imposte sono solo quelle pagate direttamente.', note: A },
      { area: 'Redditività', key: 'eva', label: 'EVA', value: eva / 100, fmt: 'eur',
        formula: 'NOPAT annualizzato − WACC × Capitale investito netto medio', parts: [E('NOPAT annualizzato', ann(nopat)), P('Costo del capitale proprio (Ke)', ke), P('Costo del debito (Kd = interessi ÷ debiti)', kd || 0), P('Peso del capitale proprio', wE || 0), P('Peso del debito netto', wD || 0), P('WACC', wacc), E('Capitale investito netto medio', cinAvg), E('Costo del capitale (WACC × capitale)', Math.round(wacc * cinAvg)), E('EVA', eva)],
        meaning: 'Il valore creato oltre il rendimento minimo che pretendi dal tuo capitale. Se è positivo, il patrimonio rende più dell\'alternativa; se è negativo, rende meno. Il costo del capitale proprio si cambia in Altro → Preferenze.', good: (v) => v > 0, warn: (v) => v < 0, note: A },
      { area: 'Redditività', key: 'rend', label: 'Rendimento degli investimenti', value: div(ann(r.patr.total + r.rett.total), investiti), fmt: 'pct',
        formula: '(Gestione degli investimenti + Rettifiche di valore) annualizzate ÷ Valore di titoli e beni a reddito', parts: [E('Gestione degli investimenti', r.patr.total), E('Rettifiche di valore', r.rett.total), E('Totale annualizzato', ann(r.patr.total + r.rett.total)), E('Titoli e beni a reddito a fine periodo', investiti)],
        meaning: 'Quanto rendono, al netto dei loro costi, i soldi messi in titoli e immobili affittati. Confrontalo con l\'EVA e con il costo del capitale proprio.', note: A },
      // Cassa e debito
      ...(() => {
        const ic = this.investibleCash(to, opts.scorta);
        const parts = [E('Conto corrente e contanti', ic.liquidita), E('− Carte di credito da addebitare', -ic.carte)];
        if (ic.broker || ic.pending) parts.push(E(`+ Liquidità sul conto del broker${ic.brokerDate ? ' al ' + ic.brokerDate.split('-').reverse().join('/') : ''}`, ic.broker));
        if (ic.pending) parts.push(E('− Versamenti al broker non ancora importati dalla banca', -ic.pending));
        parts.push(E('− Scorta di sicurezza', -ic.scorta), E('= Liquidità disponibile per investimenti', ic.investibile));
        return [{ area: 'Cassa e debito', key: 'investibile', label: 'Liquidità disponibile per investimenti finanziari', value: ic.investibile / 100, fmt: 'eur',
          formula: 'Conto corrente e contanti − Carte di credito da addebitare + Liquidità sul conto del broker − Scorta di sicurezza', parts,
          meaning: ic.scorta ? 'Quanto puoi investire senza scendere sotto la scorta di sicurezza che hai deciso. Se è negativa, tra parentesi, sei già sotto la scorta.'
            : 'Quanto puoi investire senza scendere sotto la scorta di sicurezza. Non hai ancora indicato la scorta: impostala in Altro → Preferenze.',
          good: (v) => v > 0, warn: (v) => v < 0, note: ic.scorta ? '' : 'Scorta di sicurezza non impostata.' }];
      })(),
      { area: 'Cassa e debito', key: 'fcff', label: 'Free Cash Flow to the Firm', value: fcff / 100, fmt: 'eur',
        formula: 'Flusso della gestione corrente + Flusso degli investimenti + Interessi pagati', parts: [E('A. Flusso della gestione corrente', cf.op.total), E('B. Flusso degli investimenti', cf.inv.total), E('+ Interessi pagati', interestPaid), E('= FCFF del periodo', fcff)],
        meaning: 'La cassa generata nel periodo, dopo spese e investimenti e prima di pagare i debiti. È preso dal rendiconto finanziario.', good: (v) => v > 0, warn: (v) => v < 0 },
      { area: 'Cassa e debito', key: 'pfn', label: 'PFN', value: s.pfn / 100, fmt: 'eur',
        formula: 'Liquidità + Titoli vendibili al netto delle tasse sulla vendita − Debiti', parts: [E('Liquidità', s.liquidita), E('+ Titoli vendibili, al valore di mercato', s.invLiq), ...(s.tasseVendita ? [E('− Tasse stimate se li vendessi oggi', -s.tasseVendita)] : []), E('− Passività a breve termine', -s.totBreve), E('− Passività a lungo termine', -s.totLungo), E('= PFN', s.pfn)],
        meaning: 'Positiva: vendendo i titoli, pagate le tasse, e usando la liquidità ripagheresti tutti i debiti (cassa netta). Negativa, tra parentesi: resterebbe un debito netto. Il fondo pensione non conta, perché non puoi venderlo quando vuoi.', good: (v) => v >= 0 },
      { area: 'Cassa e debito', key: 'pfn_breve', label: 'PFN a breve', value: pfnBreve / 100, fmt: 'eur',
        formula: 'Liquidità + Investimenti nell\'attivo corrente − Passività a breve termine', parts: [E('Liquidità', s.liquidita), E('+ Investimenti nell\'attivo corrente', s.invCorr), E('− Passività a breve termine', -s.totBreve), E('= PFN a breve', pfnBreve)],
        meaning: 'Se è positiva, la liquidità copre già tutti i debiti da pagare entro 12 mesi; se è negativa, non basta.', good: (v) => v >= 0, warn: (v) => v < 0 },
      { area: 'Cassa e debito', key: 'pfn_fcff', label: 'PFN / FCFF', value: debt <= 0 ? 0 : fcff > 0 ? div(debt, ann(fcff)) : null, fmt: 'anni',
        formula: 'Debito netto (PFN cambiata di segno) ÷ FCFF annualizzato', parts: [E('PFN', s.pfn), E('Debito netto', Math.max(0, debt)), E('FCFF annualizzato', ann(fcff))],
        meaning: 'In quanti anni la cassa libera estinguerebbe il debito netto. Zero se la PFN è positiva (nessun debito netto).' + (fcff <= 0 && debt > 0 ? ' Nel periodo il FCFF è negativo (spesso per un acquisto importante): l\'indice non è significativo, guarda PFN / EBITDA.' : ''), good: (v) => v <= 3, warn: (v) => v > 5, note: A },
      { area: 'Cassa e debito', key: 'pfn_ebitda', label: 'PFN / EBITDA', value: debt <= 0 ? 0 : r.ebitda > 0 ? div(debt, ann(r.ebitda)) : null, fmt: 'anni',
        formula: 'Debito netto (PFN cambiata di segno) ÷ EBITDA annualizzato', parts: [E('PFN', s.pfn), E('Debito netto', Math.max(0, debt)), E('EBITDA annualizzato', ann(r.ebitda))],
        meaning: 'Come PFN / FCFF, ma non risente degli anni con grandi acquisti.', good: (v) => v <= 3, warn: (v) => v > 5, note: A },
      { area: 'Cassa e debito', key: 'dscr', label: 'DSCR', value: servizio ? div(r.ebitda - r.imp.total, servizio) : null, fmt: 'x',
        formula: '(EBITDA − Imposte) ÷ (Quota capitale rimborsata + Interessi)', parts: [E('EBITDA', r.ebitda), E('− Imposte', -r.imp.total), E('Quota capitale rimborsata', capitale), E('Interessi', r.oneri.total), E('Servizio del debito', servizio)],
        meaning: 'Quante volte la cassa operativa copre le rate di mutui e finanziamenti. È l\'indice che usano le banche.', good: (v) => v >= 1.5, warn: (v) => v < 1.2, scale: 'Le banche chiedono di solito almeno 1,2–1,3.' },
      { area: 'Cassa e debito', key: 'cop_int', label: 'Copertura degli interessi', value: r.oneri.total ? div(r.ebitda, r.oneri.total) : null, fmt: 'x',
        formula: 'EBITDA ÷ Oneri finanziari', parts: [E('EBITDA', r.ebitda), E('Oneri finanziari', r.oneri.total)],
        meaning: 'Quante volte l\'EBITDA copre gli interessi passivi.', good: (v) => v >= 5, warn: (v) => v < 2 },
      { area: 'Cassa e debito', key: 'leva', label: 'Leva (Debito netto / PN)', value: div(Math.max(0, debt), s.pn.totale), fmt: 'x',
        formula: 'Debito netto (PFN cambiata di segno, zero se positiva) ÷ Patrimonio netto', parts: [E('PFN', s.pfn), E('Debito netto', Math.max(0, debt)), E('Patrimonio netto', s.pn.totale)],
        meaning: 'Quanto debito netto c\'è per ogni euro di patrimonio tuo. Zero se hai più liquidità che debiti.', good: (v) => v <= 0.5, warn: (v) => v > 1.5 },
      // Liquidità e struttura
      { area: 'Liquidità e struttura', key: 'corrente', label: 'Indice di liquidità corrente', value: div(s.totCorr, s.totBreve), fmt: 'x',
        formula: 'Attivo corrente ÷ Passività a breve termine', parts: [E('Attivo corrente', s.totCorr), E('Passività a breve termine', s.totBreve)],
        meaning: 'Se è sopra 1, ciò che diventa liquido entro un anno copre ciò che va pagato entro un anno.', good: (v) => v >= 1.5, warn: (v) => v < 1 },
      { area: 'Liquidità e struttura', key: 'copertura', label: 'Copertura della liquidità', value: div(s.liquidita, r.costi.total / months), fmt: 'mesi',
        formula: 'Liquidità ÷ Costi totali medi mensili', parts: [E('Liquidità', s.liquidita), E('Costi totali del periodo', r.costi.total), { label: 'Mesi del periodo', value: months, fmt: 'n' }, E('Costi medi mensili', Math.round(r.costi.total / months))],
        meaning: 'Per quanti mesi potresti vivere con la sola liquidità: è il tuo fondo di emergenza.', good: (v) => v >= 6, warn: (v) => v < 3, scale: 'Di solito si consigliano da 3 a 6 mesi.' },
      { area: 'Liquidità e struttura', key: 'struttura', label: 'Copertura delle immobilizzazioni', value: div(s.pn.totale + s.totLungo, s.totNonCorr), fmt: 'x',
        formula: '(Patrimonio netto + Passività a lungo termine) ÷ Attivo non corrente', parts: [E('Patrimonio netto', s.pn.totale), E('Passività a lungo termine', s.totLungo), E('Attivo non corrente', s.totNonCorr)],
        meaning: 'Se è sopra 1, case, auto e investimenti a lungo termine sono finanziati con fonti stabili, non con debiti a breve.', good: (v) => v >= 1, warn: (v) => v < 0.9 },
      // Personali
      { area: 'Indici personali', key: 'fissi', label: 'Incidenza dei costi fissi', value: div(fixed, r.ric.total), fmt: 'pct',
        formula: 'Costi fissi ÷ Ricavi totali', parts: [E('Costi fissi (categorie segnate come fisse)', fixed), E('Ricavi totali', r.ric.total)],
        meaning: 'Quanto dei ricavi è già impegnato in costi ricorrenti difficili da ridurre (casa, assicurazioni, abbonamenti, personale). Le categorie si segnano come fisse in Conti.', good: (v) => v <= 0.5, warn: (v) => v > 0.7 },
      { area: 'Indici personali', key: 'indip', label: 'Indipendenza finanziaria', value: div(r.patr.total, r.costi.total), fmt: 'pct',
        formula: 'Gestione degli investimenti ÷ Costi totali', parts: [E('Gestione degli investimenti', r.patr.total), E('Costi totali', r.costi.total)],
        meaning: 'Quanta parte del tuo tenore di vita è coperta dalle rendite, senza lavorare. Al 100% sei finanziariamente indipendente.', good: (v) => v >= 1 },
    ];
    return list;
  }

  // Serie mensile per l'anno.
  monthly(year, asOf) {
    const out = [];
    for (let m = 0; m < 12; m++) {
      const from = `${year}-${pad(m + 1)}-01`;
      if (from > asOf) break;
      const to = minDate(monthEnd(year, m), asOf);
      const r = this.incomeStatementRicl(from, to);
      out.push({ month: m, from, to, ricavi: r.ric.total, costi: r.costi.total, ebitda: r.ebitda, netto: r.netto });
    }
    return out;
  }
}

// ---------- Costruzione di scritture standard ----------
export function makeEntry({ id, date, desc, lines, source = 'manuale', spread, tags, fx, deductible }) {
  const clean = lines.map((l) => ({ acc: l.acc, d: Math.round(l.d || 0), c: Math.round(l.c || 0) })).filter((l) => l.d || l.c);
  const e = { id, date, desc: desc || '', lines: clean, source };
  if (spread && spread.months > 1) e.spread = { months: Math.floor(spread.months) };
  if (tags && tags.length) e.tags = tags;
  if (fx) e.fx = fx;
  if (deductible) e.deductible = true;
  return e;
}

export function entryBalance(e) {
  return e.lines.reduce((s, l) => s + (l.d || 0) - (l.c || 0), 0);
}

export function validateEntry(e, ledger) {
  const errs = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || '')) errs.push('Data non valida');
  if (!e.lines || e.lines.length < 2) errs.push('Servono almeno due righe');
  if (entryBalance(e) !== 0) errs.push('Dare e avere non coincidono');
  for (const l of e.lines || []) if (!ledger.account(l.acc)) errs.push('Conto sconosciuto: ' + l.acc);
  if (ledger.isClosed(yearOf(e.date))) errs.push(`L'esercizio ${yearOf(e.date)} è chiuso`);
  return errs;
}

// Spesa: Dare costo (o bene), Avere mezzo di pagamento.
export const expense = (amount, costAcc, payAcc) => [{ acc: costAcc, d: amount }, { acc: payAcc, c: amount }];
// Entrata: Dare conto di incasso, Avere ricavo.
export const income = (amount, revAcc, cashAcc) => [{ acc: cashAcc, d: amount }, { acc: revAcc, c: amount }];
// Trasferimento: Dare destinazione, Avere origine.
export const transfer = (amount, fromAcc, toAcc) => [{ acc: toAcc, d: amount }, { acc: fromAcc, c: amount }];
// Rata: Dare debito (capitale) + Dare interessi, Avere conto.
export const installment = (capital, interest, debtAcc, payAcc, interestAcc = 'e_intp') =>
  [{ acc: debtAcc, d: capital }, { acc: interestAcc, d: interest }, { acc: payAcc, c: capital + interest }];

// Scrittura di apertura: saldi iniziali contro Patrimonio iniziale.
export function openingLines(balances, ledger, equityAcc = 'pn') {
  const lines = [];
  let net = 0;
  for (const [accId, amount] of Object.entries(balances)) {
    if (!amount) continue;
    const acc = ledger.account(accId);
    if (!acc) continue;
    if (acc.type === 'asset') { lines.push({ acc: accId, d: amount }); net += amount; }
    else if (acc.type === 'liability') { lines.push({ acc: accId, c: amount }); net -= amount; }
  }
  if (net > 0) lines.push({ acc: equityAcc, c: net });
  else if (net < 0) lines.push({ acc: equityAcc, d: -net });
  return lines;
}

// Valutazione al valore corrente: differenza contro rivalutazioni/svalutazioni.
export function valuationLines(accId, bookValue, marketValue) {
  const diff = marketValue - bookValue;
  if (!diff) return [];
  return diff > 0
    ? [{ acc: accId, d: diff }, { acc: 'r_rival', c: diff }]
    : [{ acc: 'e_sval', d: -diff }, { acc: accId, c: -diff }];
}
