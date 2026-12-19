// Reads a "Stock Adjustments & Wastage Detail Report" PDF into lines.
// Works in the browser and in Node (pass in pdf.js). No other dependencies.

const DATA = /(Adjustment|Wastage)\s+(\S+)\s+(\d\d)\/(\d\d)\/(\d{4})\s+(\w+)\s+(\S+)\s+(-?[\d,]*\.?\d+)\s+(-?[\d,]*\.?\d+)\s+(-?[\d,]*\.?\d+)\s*$/;
const SUMMARY = /^(Adjustment|Wastage)\s+(\w{1,10})\s*(.*?)\s*(-?[\d,]*\.\d\d)\s+(-?[\d,]*\.\d\d)$/;
const CODE_START = /^(\d{5,7})(?:\s+(.*))?$/;
const num = (s) => Number(String(s).replace(/,/g, ''));

/** Text lines of one page, top to bottom, built from where each piece of text sits. */
export function pageLines(items) {
  const runs = items
    .filter((it) => it.str)
    .map((it) => ({ x: it.transform[4], y: it.transform[5], w: it.width || 0, s: it.str }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const r of runs) {
    const row = rows.length ? rows[rows.length - 1] : null;
    if (row && Math.abs(row.y - r.y) <= 2.5) row.runs.push(r);
    else rows.push({ y: r.y, runs: [r] });
  }
  return rows.map((row) => {
    row.runs.sort((a, b) => a.x - b.x);
    let out = '', end = null;
    for (const r of row.runs) {
      if (end !== null) out += r.x - end > 0.8 ? ' ' : '';
      out += r.s;
      end = r.x + r.w;
    }
    return out.replace(/\s+/g, ' ').trim();
  });
}

const HEADER = /^(Selling|Code|Product Recipe|Product\b.*Retail$|Stock Adjustments & Wastage|\*+ End Of Report)/;

/** Turns the report's text lines into wastage lines and the reason codes it explains. */
export function parseLines(allLines) {
  const out = [], reasons = new Map();
  let group = null, inSummary = false, cur = null, pending = [], lastCode = null;

  const finish = () => {
    if (!cur) return;
    const name = cur.parts.join(' ').replace(/\s+/g, ' ').trim();
    for (const d of cur.datas) out.push({ ...d, pcode: cur.code, name, grp: group });
    cur = null;
  };
  const addFragment = (t) => { if (lastCode && !lastCode.desc && lastCode.after === false) { lastCode.desc = (lastCode.before + ' ' + t).trim(); lastCode.after = true; } else pending.push(t); };

  for (const raw of allLines) {
    const t = raw.trim();
    if (!t) continue;
    if (t.startsWith('Sub Group:')) { finish(); group = t.slice(10).trim(); inSummary = false; lastCode = null; pending = []; continue; }
    if (HEADER.test(t)) continue;
    if (group === null) continue;
    if (t === 'Reason Code' || t === 'Summary' || t.startsWith('Reason Code')) { finish(); inSummary = true; lastCode = null; pending = []; continue; }
    if (inSummary) {
      if (/^Type\s+Code\s+Description/.test(t) || /^Grand Total/.test(t) || /^-?[\d,]*\.\d\d\s+-?[\d,]*\.\d\d$/.test(t)) { pending = []; continue; }
      const m = SUMMARY.exec(t);
      if (m) {
        const key = m[1] + '|' + m[2];
        const rec = { kind: m[1], code: m[2], desc: m[3].trim(), before: pending.join(' '), after: m[3].trim() !== '' };
        pending = [];
        if (!rec.desc && !rec.before) rec.after = false; // description may come on the next line
        else if (!rec.desc) { rec.desc = rec.before; rec.after = false; }
        lastCode = rec;
        if (!reasons.has(key) || (!reasons.get(key).desc && rec.desc)) reasons.set(key, rec);
      } else if (lastCode && lastCode.after === false) {
        lastCode.desc = (lastCode.desc ? lastCode.desc + ' ' : '') + t; lastCode.after = true;
        reasons.set(lastCode.kind + '|' + lastCode.code, lastCode);
      } else pending.push(t);
      continue;
    }
    const m = DATA.exec(t);
    if (m) {
      const prefix = t.slice(0, m.index).trim();
      const c = CODE_START.exec(prefix);
      if (c) { finish(); cur = { code: c[1], parts: c[2] ? [c[2]] : [], datas: [] }; }
      else {
        if (!cur) cur = { code: '', parts: [], datas: [] };
        if (prefix) cur.parts.push(prefix);
      }
      cur.datas.push({ kind: m[1], doc: m[2], day: `${m[5]}-${m[4]}-${m[3]}`, reason: m[6], unit: m[7],
        qty: num(m[8]), cost: num(m[9]), retail: num(m[10]) });
      continue;
    }
    const c = CODE_START.exec(t);
    if (c) { finish(); cur = { code: c[1], parts: c[2] ? [c[2]] : [], datas: [] }; continue; }
    if (cur) cur.parts.push(t);
  }
  finish();

  // A key for each line, so the same line sent twice is only counted once (identical lines in one report are numbered).
  const seen = new Map();
  for (const l of out) {
    const base = [l.doc, l.pcode, l.day, l.kind, l.reason, l.qty, l.cost].join('|');
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    l.k = base + '|' + n;
  }
  const reasonList = [...reasons.values()].map((r) => ({ kind: r.kind, code: r.code, description: (r.desc || '').trim() }));
  return { lines: out, reasons: reasonList };
}

/** Reads the whole PDF. onProgress(pagesDone, pagesTotal). */
export async function readReport(pdfjs, data, onProgress) {
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const all = [];
  let title = '';
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const lines = pageLines(tc.items);
    if (p === 1) title = lines.slice(0, 3).join(' ');
    all.push(...lines);
    page.cleanup();
    if (onProgress) onProgress(p, doc.numPages);
  }
  await doc.destroy();
  if (!/Stock Adjustments/i.test(title) && !all.some((l) => /Stock Adjustments & Wastage/i.test(l))) {
    throw new Error('NOT_A_WASTAGE_REPORT');
  }
  return parseLines(all);
}

/** True when a product name starts with one of the leave-out words (e.g. "OW"). */
export function leftOut(name, prefixes) {
  const n = String(name).toUpperCase().trim();
  return prefixes.some((p) => n === p.toUpperCase() || n.startsWith(p.toUpperCase() + ' '));
}
