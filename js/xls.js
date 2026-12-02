// xls.js — Lettore minimo dei vecchi file Excel (.xls, formato BIFF8) e delle "finte" .xls
// esportate dalle banche come pagine HTML o testo CSV. Nessuna libreria esterna.

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const i32 = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
const f64 = (b, o) => new DataView(b.buffer, b.byteOffset + o, 8).getFloat64(0, true);

// ---------- Contenitore OLE / Compound File ----------
function cfbStream(b, wantedNames) {
  if (u32(b, 0) !== 0xe011cfd0 || u32(b, 4) !== 0xe11ab1a1) throw new Error('Non è un file Excel 97-2003');
  const secSize = 1 << u16(b, 30), miniSize = 1 << u16(b, 32);
  const nFat = u32(b, 44), dirStart = u32(b, 48), miniCutoff = u32(b, 56), miniFatStart = u32(b, 60), nMiniFat = u32(b, 64);
  const difStart = u32(b, 68), nDif = u32(b, 72);
  const sec = (n) => 512 + n * secSize;
  // Settori della FAT: 109 nell'intestazione, gli altri nella DIFAT
  const fatSecs = [];
  for (let i = 0; i < 109 && fatSecs.length < nFat; i++) fatSecs.push(u32(b, 76 + i * 4));
  let d = difStart;
  for (let k = 0; k < nDif && d < 0xfffffffa; k++) {
    for (let i = 0; i < secSize / 4 - 1 && fatSecs.length < nFat; i++) fatSecs.push(u32(b, sec(d) + i * 4));
    d = u32(b, sec(d) + secSize - 4);
  }
  const fat = [];
  for (const s of fatSecs) for (let i = 0; i < secSize / 4; i++) fat.push(u32(b, sec(s) + i * 4));
  const chain = (start, table) => { const out = []; let s = start; let guard = 0; while (s < 0xfffffffa && guard++ < 1e6) { out.push(s); s = table[s]; } return out; };
  const readChain = (start, size) => {
    const parts = chain(start, fat).map((s) => b.subarray(sec(s), sec(s) + secSize));
    const all = new Uint8Array(parts.length * secSize);
    parts.forEach((p, i) => all.set(p, i * secSize));
    return size != null ? all.subarray(0, size) : all;
  };
  const dir = readChain(dirStart);
  const entries = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nameLen = u16(dir, o + 64);
    let name = '';
    for (let i = 0; i < Math.max(0, nameLen / 2 - 1); i++) name += String.fromCharCode(u16(dir, o + i * 2));
    entries.push({ name, type: dir[o + 66], start: u32(dir, o + 116), size: u32(dir, o + 120) });
  }
  const root = entries.find((e) => e.type === 5);
  const e = entries.find((x) => wantedNames.includes(x.name));
  if (!e) throw new Error('Foglio di lavoro non trovato nel file .xls');
  if (e.size >= miniCutoff) return readChain(e.start, e.size);
  // Stream piccolo: sta nel mini-stream
  const miniStream = readChain(root.start, root.size);
  const miniFat = [];
  if (nMiniFat) { const mf = readChain(miniFatStart); for (let i = 0; i < mf.length / 4; i++) miniFat.push(u32(mf, i * 4)); }
  const parts = chain(e.start, miniFat);
  const out = new Uint8Array(parts.length * miniSize);
  parts.forEach((s, i) => out.set(miniStream.subarray(s * miniSize, (s + 1) * miniSize), i * miniSize));
  return out.subarray(0, e.size);
}

// ---------- BIFF8 ----------
function rkValue(rk) {
  let v;
  if (rk & 2) v = rk >> 2; // intero
  else { const buf = new DataView(new ArrayBuffer(8)); buf.setUint32(4, rk & 0xfffffffc, true); v = buf.getFloat64(0, true); }
  return rk & 1 ? v / 100 : v;
}

// Legge una stringa Unicode BIFF8 che può proseguire nei record CONTINUE.
function makeReader(segments) {
  let si = 0, pos = 0;
  const cur = () => segments[si];
  const need = () => { while (si < segments.length && pos >= segments[si].length) { si++; pos = 0; } };
  return {
    u8() { need(); return cur()[pos++]; },
    u16() { const a = this.u8(), b2 = this.u8(); return a | (b2 << 8); },
    u32() { return (this.u16() | (this.u16() << 16)) >>> 0; },
    skip(n) { while (n > 0) { need(); const k = Math.min(n, cur().length - pos); pos += k; n -= k; } },
    str() {
      const cch = this.u16();
      let flags = this.u8();
      const rich = flags & 8 ? this.u16() : 0, ext = flags & 4 ? this.u32() : 0;
      let s = '', left = cch;
      need();
      let lastSi = si;
      while (left > 0) {
        need();
        if (si !== lastSi) { lastSi = si; flags = this.u8(); } // nuovo segmento CONTINUE: ripete il flag di compressione
        const wide = flags & 1;
        const avail = Math.floor((cur().length - pos) / (wide ? 2 : 1));
        const n = Math.min(left, Math.max(avail, 1));
        for (let i = 0; i < n; i++) s += String.fromCharCode(wide ? this.u16() : this.u8());
        left -= n;
      }
      this.skip(rich * 4 + ext);
      return s;
    },
    done() { need(); return si >= segments.length; },
  };
}

function parseBiff(wb) {
  const recs = [];
  for (let o = 0; o + 4 <= wb.length;) {
    const type = u16(wb, o), len = u16(wb, o + 2);
    recs.push({ type, data: wb.subarray(o + 4, o + 4 + len), off: o });
    o += 4 + len;
  }
  const sheetsMeta = [];
  let sst = [];
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (r.type === 0x0085) { // BOUNDSHEET
      const len = r.data[6], wide = r.data[7] & 1;
      let name = '';
      for (let k = 0; k < len; k++) name += String.fromCharCode(wide ? u16(r.data, 8 + k * 2) : r.data[8 + k]);
      sheetsMeta.push({ name, pos: u32(r.data, 0) });
    } else if (r.type === 0x00fc) { // SST + CONTINUE
      const segs = [r.data.subarray(8)];
      while (recs[i + 1] && recs[i + 1].type === 0x003c) segs.push(recs[++i].data);
      const rd = makeReader(segs);
      const n = u32(r.data, 4);
      for (let k = 0; k < n && !rd.done(); k++) sst.push(rd.str());
    }
  }
  const out = {};
  for (const sm of sheetsMeta) {
    const rows = [];
    const set = (row, col, v) => { (rows[row] = rows[row] || [])[col] = v; };
    let i = recs.findIndex((r) => r.off === sm.pos);
    if (i < 0) continue;
    let pendingFormula = null;
    for (i = i + 1; i < recs.length; i++) {
      const { type, data } = recs[i];
      if (type === 0x000a) break; // EOF
      if (type === 0x00fd) set(u16(data, 0), u16(data, 2), sst[u32(data, 6)] ?? '');
      else if (type === 0x0203) set(u16(data, 0), u16(data, 2), f64(data, 6));
      else if (type === 0x027e) set(u16(data, 0), u16(data, 2), rkValue(i32(data, 6)));
      else if (type === 0x00bd) { // MULRK
        const row = u16(data, 0), first = u16(data, 2), last = u16(data, data.length - 2);
        for (let c = first; c <= last; c++) set(row, c, rkValue(i32(data, 4 + (c - first) * 6 + 2)));
      } else if (type === 0x0204) { // LABEL
        const len = u16(data, 6), wide = data[8] & 1;
        let s = ''; for (let k = 0; k < len; k++) s += String.fromCharCode(wide ? u16(data, 9 + k * 2) : data[9 + k]);
        set(u16(data, 0), u16(data, 2), s);
      } else if (type === 0x0006) { // FORMULA
        const row = u16(data, 0), col = u16(data, 2);
        if (u16(data, 12) === 0xffff && data[6] === 0) pendingFormula = { row, col };
        else if (u16(data, 12) !== 0xffff) set(row, col, f64(data, 6));
      } else if (type === 0x0207 && pendingFormula) { // STRING dopo una formula testuale
        const rd = makeReader([data]); set(pendingFormula.row, pendingFormula.col, rd.str()); pendingFormula = null;
      }
    }
    out[sm.name] = Array.from(rows, (r) => Array.from(r || [], (x) => (x === undefined ? '' : x)));
  }
  return out;
}

// ---------- "Excel" in HTML o CSV ----------
const unent = (s) => s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d)).trim();
function parseHtmlTables(text) {
  const rows = [];
  for (const tr of text.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) rows.push([...tr[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => unent(c[1])));
  return { Foglio1: rows };
}
function parseCsv(text) {
  const first = text.split(/\r?\n/)[0] || '';
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : (first.includes('\t') ? '\t' : ',');
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return { Foglio1: rows };
}

// Punto d'ingresso: riconosce .xls binario, HTML o CSV.
export function readXls(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u32(b, 0) === 0xe011cfd0) return parseBiff(cfbStream(b, ['Workbook', 'Book']));
  let text = new TextDecoder('utf-8').decode(b);
  if (text.includes('�')) text = new TextDecoder('windows-1252').decode(b);
  if (/<table/i.test(text)) return parseHtmlTables(text);
  return parseCsv(text.replace(/^﻿/, ''));
}
