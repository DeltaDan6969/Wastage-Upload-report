// Reads a monthly promo book (the pages the promo page extracts with pdf.js) into a changeover plan:
// the parts and their change days, the SEL sections, every end and stand shelf by shelf, every dated
// point-of-sale label, and the one-week specials. Works in the browser and in Node. No dependencies.
//
// A page is { page, width, height, items: [[x, y, width, height, text], ...] } with y from the bottom.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const LOCATION = /^(GONDOLA END \d+|PERMANENT STAND \d+|EVENT STAND \d+|SEASONAL BAY|WINE HOT ?SPOT|DUMP BIN(?: \d+)?|COUNTER(?: UNIT)?|CHILLER END \d*|FREEZER END \d*)$/;
const LABEL = /P(\d{1,2})\s*GHOTE\w{3}\s+(.{3,80}?)\s+Display\s+(until\s+(\d\d)\.(\d\d)\.(\d{4})|(\d\d)\.(\d\d)\.(\d{4})\s*-\s*(\d\d)\.(\d\d)\.(\d{4}))/g;
const CODE = /^(\d{6})(?:\s+(.*))?$/;

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export function addDays(day, n) {
  const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000);
const title = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bHot ?Spot\b/i, 'Hotspot');
const clean = (s) => s.replace(/\s+/g, ' ').trim();

/** "Wednesday 25 November" (ordinals may be split off) → ISO date, using the book's year. */
function dayFrom(text, year, near) {
  const m = /(\d{1,2})\s*(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|october|november|december)/i.exec(text);
  if (!m) return null;
  const mon = MONTHS.indexOf(m[2].toLowerCase()) + 1;
  // A book can run over the new year: pick the year that puts the day closest to the book's own dates.
  const best = [year - 1, year, year + 1].map((y) => iso(y, mon, +m[1])).sort((a, b) => Math.abs(daysBetween(near, a)) - Math.abs(daysBetween(near, b)));
  return best[0];
}

/** Text rows of a page, top to bottom: { y, x, x2, h, text, items }. */
function rows(page) {
  const its = page.items.filter((i) => String(i[4]).trim()).map(([x, y, w, h, s]) => ({ x, y, w, h, s: String(s) }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const out = [];
  for (const it of its) {
    const r = out.find((r) => Math.abs(r.y - it.y) <= 2.5);
    if (r) r.items.push(it); else out.push({ y: it.y, items: [it] });
  }
  for (const r of out) {
    r.items.sort((a, b) => a.x - b.x);
    r.text = clean(r.items.map((i) => i.s).join(' '));
    r.x = r.items[0].x; r.x2 = Math.max(...r.items.map((i) => i.x + i.w)); r.h = Math.max(...r.items.map((i) => i.h));
  }
  return out.sort((a, b) => b.y - a.y);
}

/** Big blue headings (16 pt), with split ordinals joined back: "CHANGING WEDNESDAY 23" + "rd" + "DECEMBER". */
function headings(page) {
  const big = page.items.filter((i) => i[3] >= 15 && i[3] <= 17.5 && /[A-Z]{3}/.test(i[4]) && String(i[4]) === String(i[4]).toUpperCase())
    .map(([x, y, w, h, s]) => ({ x, y, w, s: clean(String(s)) }));
  const out = [];
  for (const b of big.sort((a, b) => b.y - a.y || a.x - b.x)) {
    const prev = out.find((o) => Math.abs(o.y - b.y) <= 3 && b.x - (o.x + o.w) < 30 && b.x > o.x);
    if (prev) { prev.s += ' ' + b.s; prev.w = b.x + b.w - prev.x; } else out.push({ ...b });
  }
  return out;
}

export function readPromoBook(pages) {
  pages = [...pages].sort((a, b) => a.page - b.page);
  const text = (p) => clean(p.items.map((i) => i[4]).join(' '));

  // ---- Every dated point-of-sale label (the small print on each ticket) ----
  const labels = [];
  let period = null;
  for (const p of pages) {
    const seen = new Set();
    // Join the pieces in the order the PDF draws them, remembering where each piece starts.
    let joined = ''; const starts = [];
    for (const it of p.items) { starts.push([joined.length, it]); joined += String(it[4]) + ' '; }
    const at = (off) => { let f = starts[0][1]; for (const [o, it] of starts) { if (o > off) break; f = it; } return f; };
    for (const m of joined.replace(/\s/g, ' ').matchAll(LABEL)) {
      const where = clean(m[2]);
      const from = m[4] ? null : iso(m[9], m[8], m[7]);
      const until = m[4] ? iso(m[6], m[5], m[4]) : iso(m[12], m[11], m[10]);
      const key = where + until + from;
      if (seen.has(key)) continue; seen.add(key);
      const it = at(m.index);
      labels.push({ page: p.page, period: +m[1], where, from, until, x: it[0], y: it[1], vertical: it[2] < it[3] * 2 && String(it[4]).length > 4 });
    }
  }
  const counts = {}; for (const l of labels) counts[l.period] = (counts[l.period] || 0) + 1;
  period = +Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || null;
  const dates = labels.flatMap((l) => [l.from, l.until]).filter(Boolean).sort();
  const near = dates[Math.floor(dates.length / 2)] || new Date().toISOString().slice(0, 10);
  const year = +near.slice(0, 4);

  // ---- Parts: a cover page each ("PROMOTION NEWS", "11A", franchise live date) ----
  const parts = [];
  for (const p of pages) {
    const r = rows(p);
    // Cover page: "PROMOTION NEWS" near the top (any case, may say "PROMOTIONS NEWS" or "PROMO NEWS")
    const head = r.slice(0, 3).findIndex((x) => /^\s*PROMO(?:TIONS?)?\s+NEWS/i.test(x.text));
    if (head < 0) continue;
    if (head > 0) r.unshift(r.splice(head, 1)[0]);
    const t = r.map((x) => x.text).join(' ');
    const code = /\b(\d{1,2}[A-Z])\b/.exec(t)?.[1] || /\b(\d{1,2})\s*([A-D])\b/.exec(t)?.slice(1).join('');
    const franchise = /FRANCHISE STORES LIVE:(.*?)(?:•|COMPANY STORES)/i.exec(t)?.[1] || '';
    const company = /COMPANY STORES LIVE:(.*?)(?:Promotion SELs|WHAT TO KEEP|$)/i.exec(t)?.[1] || '';
    const name = r.find((x) => x.y < r[0].y - 5 && x.h >= 12 && !/\d[A-Z]\b|LIVE/.test(x.text))?.text || '';
    const until = /until\s+\w+\s+(\d{1,2})\s*(?:st|nd|rd|th)?\s+(\w+)/i.exec(franchise.replace(/\b(st|nd|rd|th)\b/g, ''));
    parts.push({
      code, name: clean(name + ' ' + (r.find((x) => x.text !== name && x.y < r[0].y - 5 && x.y > r[0].y - 60 && x.h >= 12 && !/\d[A-Z]\b|LIVE/.test(x.text))?.text || '')),
      live: dayFrom(franchise.replace(/\b(st|nd|rd|th)\b/g, ''), year, near),
      liveCompany: dayFrom(company.replace(/\b(st|nd|rd|th)\b/g, ''), year, near),
      ends: until ? dayFrom(until[1] + ' ' + until[2], year, near) : null,
      firstPage: p.page, sections: [], aisleFins: false,
    });
  }
  parts.forEach((pt, i) => { pt.lastPage = (parts[i + 1]?.firstPage || pages.length + 1) - 1; });
  const partOf = (page) => parts.find((pt) => page >= pt.firstPage && page <= pt.lastPage) || null;

  // ---- SEL sections: "PROMOTION SELS TO BE CHANGED ON THE FOLLOWING SECTIONS…" ----
  for (const p of pages) {
    const hs = headings(p);
    const top = hs.find((h) => /^PROMOTION SELS TO BE CHANGED/.test(h.s));
    if (!top) continue;
    const pt = partOf(p.page); if (!pt) continue;
    const next = hs.filter((h) => h.y < top.y - 5).sort((a, b) => b.y - a.y)[0];
    const floor = next ? next.y + 10 : 0;
    const its = p.items.filter((i) => i[1] < top.y - 5 && i[1] > floor && i[3] >= 6.5 && i[3] <= 10).map(([x, y, w, h, s]) => ({ x, y, s: clean(String(s)) }));
    const groups = its.filter((i) => /:$/.test(i.s)).sort((a, b) => a.x - b.x);
    for (const i of its.sort((a, b) => b.y - a.y || a.x - b.x)) {
      if (/:$/.test(i.s) || i.s.length < 3) continue;
      if (/^Store Specific/i.test(i.s)) { pt.aisleFins = true; continue; }
      if (/^(Please|their|from your)/i.test(i.s) || i.s.length > 60 || /\.$/.test(i.s)) continue;
      const g = groups.filter((g) => g.x <= i.x + 2 && g.y > i.y).sort((a, b) => b.x - a.x)[0];
      pt.sections.push({ group: g ? g.s.replace(/:$/, '') : '', name: i.s });
    }
  }

  // ---- Ends and stands, shelf by shelf ----
  const displays = [];
  for (const p of pages) {
    const hs = headings(p);
    const changing = hs.find((h) => /^CHANGING\b/.test(h.s));
    const changeDay = changing ? dayFrom(changing.s.replace(/\b(ST|ND|RD|TH)\b/g, ''), year, near) : null;
    const locs = hs.filter((h) => LOCATION.test(h.s.replace(/\s+/g, ' ')));
    if (!locs.length) continue;
    // Side-by-side headings split the page into columns.
    const cols = locs.map((h) => {
      const twin = locs.filter((o) => o !== h && Math.abs(o.y - h.y) < 6);
      let left = 0, right = p.width;
      for (const o of twin) { const mid = ((o.x + o.w / 2) + (h.x + h.w / 2)) / 2; if (o.x < h.x) left = Math.max(left, mid); else right = Math.min(right, mid); }
      return { h, left, right };
    });
    for (const c of cols) {
      const below = hs.filter((o) => o.y < c.h.y - 5 && o.x + o.w > c.left && o.x < c.right).sort((a, b) => b.y - a.y)[0];
      c.bottom = below ? below.y + 20 : 40;
      c.top = c.h.y + 22;
    }
    const inCol = (c, x, y) => x >= c.left - 2 && x < c.right && y < c.h.y && y > c.bottom - 20;
    const shelves = p.items.filter((i) => /^Shelf \d+[A-Z]?$/.test(String(i[4]).trim()) && i[3] >= 9 && i[3] <= 11).map(([x, y]) => ({ x, y, s: null }));
    for (const s of shelves) s.s = p.items.find((i) => i[0] === s.x && i[1] === s.y)[4].trim();
    const codes = p.items.filter((i) => CODE.test(String(i[4]).trim()) && i[3] >= 7 && i[3] <= 9.5);
    for (const c of cols) {
      const name = title(c.h.s.replace(/\s+/g, ' '));
      const d = { page: p.page, part: partOf(p.page)?.code || null, where: name, changeDay, shelves: [], notes: [],
        box: { x1: c.left, x2: c.right, y1: c.top, y2: c.bottom } };
      for (const [x, y, , , s] of codes) {
        if (!inCol(c, x, y)) continue;
        const m = CODE.exec(String(s).trim());
        let nm = m[2] || '';
        const cw = String(s).trim().length > 6 ? 0 : (p.items.find((i) => i[0] === x && i[1] === y)?.[2] || 25);
        const rowCodes = codes.filter((o) => Math.abs(o[1] - y) < 2.5 && o !== undefined).map((o) => o[0]).sort((a, b) => a - b);
        const nextRight = p.items.filter((i) => Math.abs(i[1] - y) < 2.5 && i[0] > x + 1 && !CODE.test(String(i[4]).trim())).sort((a, b) => a[0] - b[0])[0];
        const grid = !m[2] && (!nextRight || nextRight[0] > x + cw + 14);
        if (!nm && !grid) {   // the name is a separate piece on the same line
          const stop = rowCodes.find((cx) => cx > x) ?? Infinity;
          nm = clean(p.items.filter((i) => Math.abs(i[1] - y) < 2.5 && i[0] > x && i[0] < Math.min(stop, x + 260) && !CODE.test(String(i[4]).trim()) && !/^Shelf \d/.test(String(i[4]).trim()))
            .sort((a, b) => a[0] - b[0]).map((i) => i[4]).join(' '));
        }
        if (!nm && grid) {   // a grid (Wine Hotspot): the name sits under the code, the brand in the header cell above
          const k = rowCodes.indexOf(x), left = k > 0 ? (rowCodes[k - 1] + x) / 2 : x - 45, right = k >= 0 && k < rowCodes.length - 1 ? (x + rowCodes[k + 1]) / 2 + cw / 2 : x + cw + 45;
          const mid = (i) => i[0] + i[2] / 2;
          const cc = x + cw / 2, under = (i) => (Math.abs(mid(i) - cc) < 26 || (i[0] < cc && i[0] + i[2] > cc)) && mid(i) > left && mid(i) < right;
          const below = p.items.filter((i) => i[1] < y - 1 && i[1] > y - 27 && i[3] >= 6.5 && i[3] <= 10 && under(i) && !CODE.test(String(i[4]).trim()) && !/^£/.test(String(i[4]).trim()))
            .sort((a, b) => b[1] - a[1]);
          const kept = [];   // stacked words, stopping at the first gap of more than one line
          for (const i of below) { if (kept.length && kept[kept.length - 1][1] - i[1] > 11) break; if (!kept.length && y - i[1] > 12) break; kept.push(i); }
          nm = clean(kept
            .sort((a, b) => b[1] - a[1] || a[0] - b[0]).map((i) => i[4]).join(' '));
          const c = x + cw / 2;
          const head = p.items.filter((i) => i[1] > y + 4 && i[1] < y + 32 && Math.abs(mid(i) - c) < 70 && i[3] >= 6.5 && i[3] <= 10
              && !CODE.test(String(i[4]).trim()) && !/^£|^\d|^NOTE/.test(String(i[4]).trim()))
            .sort((a, b) => Math.abs(mid(a) - c) - Math.abs(mid(b) - c))[0];
          // The header cell can be two lines ("Stella Artois" / "0.0%"): take every line stacked over the code.
          const isHead = (i) => i[1] > y + 4 && i[1] < y + 32 && i[3] >= 6.5 && i[3] <= 10 && !CODE.test(String(i[4]).trim()) && !/^£|^NOTE/.test(String(i[4]).trim());
          const stack = p.items.filter((i) => isHead(i) && (Math.abs(mid(i) - c) < 12 || (i[0] < c - 6 && i[0] + i[2] > c + 6))).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
          const words = stack.length ? clean(stack.map((i) => i[4]).join(' ')) : head && !/^\d/.test(String(head[4]).trim()) ? clean(head[4]) : '';
          if (words && !nm.toLowerCase().includes(words.toLowerCase())) nm = clean(words + ' ' + nm);
        }
        // A wrapped second line ("12 pack (WS)") sits just below the name with no code.
        const wrap = grid ? null : p.items.find((i) => i[1] < y - 2 && i[1] > y - 11 && Math.abs(i[0] - (x + 40)) < 30 && !CODE.test(String(i[4]).trim()) && !/^Shelf/.test(i[4]));
        if (wrap && !codes.some((o) => Math.abs(o[1] - wrap[1]) < 2.5 && Math.abs(o[0] - x) < 5) && /^[a-z0-9(-]/i.test(wrap[4]) && String(wrap[4]).length < 40) nm += ' ' + clean(String(wrap[4]));
        const shelf = shelves.filter((s) => s.y > y && s.y - y < 200 && s.x <= x + 5 && s.x > x - 60 && inCol(c, s.x, s.y)).sort((a, b) => a.y - b.y)[0];
        const label = shelf ? shelf.s : 'Products';
        let sh = d.shelves.find((s) => s.shelf === label);
        if (!sh) { sh = { shelf: label, y: shelf?.y ?? y, products: [] }; d.shelves.push(sh); }
        const ws = /\(WS\)/.test(nm), st = /\(ST\)/.test(nm);
        const area = /England & Wales Only|England Only|Scotland Only|Wales Only/i.exec(nm)?.[0] || null;
        nm = clean(nm.replace(/\((WS|ST)\)/g, '').replace(/-?\s*(England & Wales Only|England Only|Scotland Only|Wales Only)/gi, ''));
        sh.products.push({ code: m[1], name: nm, whereStocked: ws, sellThrough: st, only: area });
      }
      d.shelves.sort((a, b) => (a.shelf > b.shelf ? 1 : -1));
      for (const s of d.shelves) delete s.y;
      // Notes in the yellow boxes ("POS changes to shelf 2 only", "Keep Header on display").
      const r = rows(p);
      for (let i = 0; i < r.length; i++) {
        if (r[i].text === 'NOTE:' && inCol(c, r[i].x, r[i].y) && r[i + 1] && r[i + 1].y > r[i].y - 30) {
          let n = r[i + 1].text; if (r[i + 2] && r[i + 1].y - r[i + 2].y < 14 && r[i + 2].x === r[i + 1].x) n += ' ' + r[i + 2].text;
          n = clean(n).replace(/^((ONLY|£[\d.]+)\s+)+/, '');
          if (/POS change|Keep Header|remain|additional Shelf Strip|products? change|Display/i.test(n) && !/£/.test(n) && n.length < 140) d.notes.push(n);
        }
      }
      d.labels = labels.filter((l) => l.page === p.page && l.where.toLowerCase().startsWith(name.toLowerCase().replace('hotspot', 'hot spot')));
      displays.push(d);
    }
  }

  // ---- Floor stacks and stands: the table for stores under 2,000 sq ft ("NON-HFSS"), one row per stack, with a
  // column for each store size marked 1 when that size gets it. ----
  const floorStacks = [];
  for (const p of pages) {
    const r = rows(p);
    if (!r.some((x) => /NON-HFSS STORES/i.test(x.text))) continue;
    const head = p.items.find((i) => String(i[4]).trim() === 'Product Description');
    if (!head) continue;
    const hy = head[1];
    // Size columns: labels right of the description; "Extra" sits above "Large"/"Small" in the same column.
    const lab = p.items.filter((i) => Math.abs(i[1] - hy) < 9 && i[0] > head[0] + head[2] + 20 && /^[A-Za-z ]+$/.test(String(i[4]).trim()));
    const cols = [];
    for (const i of lab.sort((a, b) => b[1] - a[1])) {
      const cx = i[0] + i[2] / 2;
      const c = cols.find((c) => Math.abs(c.x - cx) < 8);
      if (c) c.name = clean(c.name + ' ' + i[4]); else cols.push({ x: cx, name: clean(String(i[4])) });
    }
    cols.sort((a, b) => a.x - b.x);
    // The first column holds a few lines per row ("Christmas / Confectionery / Stand - Display / until Saturday 26th...").
    const prodX = Math.min(...p.items.filter((i) => /\(\s*\d{6}\s*\)|^Various/.test(String(i[4])) && i[1] < hy).map((i) => i[0]), head[0] - 40);
    const foot = Math.max(60, ...p.items.filter((i) => /^For non-receipt/i.test(String(i[4]).trim())).map((i) => i[1] + 8));
    const cell = p.items.filter((i) => i[0] + i[2] <= prodX - 2 && i[1] < hy - 5 && i[1] > foot && String(i[4]).trim() && !/^NEW$/.test(String(i[4]).trim()))
      .sort((a, b) => b[1] - a[1]);
    const blocks = [];
    for (const i of cell) {
      const last = blocks[blocks.length - 1];
      if (last && last.yMin - i[1] <= 11.5) { last.lines.push(String(i[4]).trim()); last.yMin = i[1]; }
      else blocks.push({ yMax: i[1], yMin: i[1], lines: [String(i[4]).trim()] });
    }
    const labels = blocks.map((bk) => {
      const full = clean(bk.lines.join(' ').replace(/-\s*$/, ''));
      const name = clean(full.split(/\s+-\s+|\s*-\s*Display until|\s*-\s*Do not/i)[0].replace(/\s*-$/, ''));
      const until = /Display until\s+\w+day\s+(\d{1,2})(?:st|nd|rd|th)?\s+(\w+)/i.exec(full);
      return [0, (bk.yMax + bk.yMin) / 2, 0, 0, name, until ? dayFrom(until[1] + ' ' + until[2], year, near) : null, full];
    });
    labels.forEach((l, k) => {
      const top = k === 0 ? hy - 6 : (labels[k - 1][1] + l[1]) / 2;
      const bottom = k === labels.length - 1 ? foot : (labels[k + 1][1] + l[1]) / 2;
      const inRow = (i) => i[1] < top && i[1] >= bottom;
      const text = p.items.filter((i) => inRow(i) && i[0] >= prodX - 2 && i[0] < cols[0].x - 15).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
      const seenText = new Set();
      const joined = clean(text.filter((i) => { const k = Math.round(i[1]) + '|' + i[4]; if (seenText.has(k)) return false; seenText.add(k); return true; })
        .map((i) => i[4]).join(' ').replace(/For non-receipt of display stands.*$/i, '').replace(/\(\s*(\d{6})\s*\)/g, '($1)'));
      const products = [...joined.matchAll(/([^()]+?)\s*\((\d{6})\)\s*(\((?:WS|ST)\))?/g)].map((m) => ({
        code: m[2], name: clean(m[1].replace(/^(England & Wales Only|England Only|Scotland Only|Wales Only)\s*/i, '')),
        whereStocked: m[3] === '(WS)', sellThrough: m[3] === '(ST)', only: null }));
      const only = /(England & Wales Only|England Only|Scotland Only|Wales Only)\s*$/i.exec(joined)?.[1] || null;
      if (only && products.length) products[products.length - 1].only = only;
      // How many of this stack each store size gets ("1", "2"); "Selected Stores" means the supplier decides.
      const sizes = {};
      for (const c of cols) {
        const cnt = p.items.find((i) => inRow(i) && /^\d$/.test(String(i[4]).trim()) && Math.abs(i[0] + i[2] / 2 - c.x) < 10);
        if (cnt) sizes[c.name] = +String(cnt[4]).trim();
      }
      const selected = p.items.some((i) => inRow(i) && /Selected Stores/i.test(String(i[4])));
      const kind = clean(String(l[4]));
      const uniq = [];
      for (const pr of products) {
        const h = pr.name.split(' '); const half = h.length / 2;   // "Name 8 pack Name 8 pack" (text drawn twice)
        if (Number.isInteger(half) && h.slice(0, half).join(' ') === h.slice(half).join(' ')) pr.name = h.slice(0, half).join(' ');
        pr.name = clean(pr.name.replace(/^[-;,\s]+/, ''));
        if (!uniq.some((u) => u.code === pr.code)) uniq.push(pr);
      }
      floorStacks.push({ page: p.page, part: partOf(p.page)?.code || null, kind, until: l[5], products: uniq, sizes, selected,
        isNew: p.items.some((i) => inRow(i) && i[0] < head[0] - 40 && /^NEW$/.test(String(i[4]).trim())),
        text: clean(joined.replace(/[^()]+?\s*\(\d{6}\)\s*(\((?:WS|ST)\))?/g, ' ').replace(/-?\s*Clipstrip/gi, ''))
           .replace(/^(England & Wales Only|England Only|Scotland Only|Wales Only)$/i, '') });
    });
  }

  // ---- Active sells: "Wednesday 25th November - Tuesday 1st December" + "Elf Doll (405807) - £3.75" ----
  const activeSells = [];
  for (const p of pages) {
    const r = rows(p);
    for (let i = 0; i < r.length; i++) {
      const t = r[i].text.replace(/\b(st|nd|rd|th)\b/g, '');
      const m = /^\w+day\s+(\d{1,2})\s+(\w+)\s*-\s*\w+day\s+(\d{1,2})\s+(\w+)$/i.exec(t)
        || (/^\w+day\s+\d{1,2}\s+\w+\s*-\s*\w+day\s+\d{1,2}$/i.test(t) && r[i + 1] ? null : null);
      let from = null, to = null;
      if (m) { from = dayFrom(m[1] + ' ' + m[2], year, near); to = dayFrom(m[3] + ' ' + m[4], year, near); }
      else {   // the ordinals sit on their own row above, the rest below: "Wednesday 2 December - Tuesday 8 December"
        const m2 = /^\w+day\s+(\d{1,2})\s+(\w+)\s*-\s*\w+day\s+(\d{1,2})$/i.exec(t);
        const nxt = r[i + 1]?.text;
        if (m2 && nxt && MONTHS.includes(nxt.toLowerCase())) { from = dayFrom(m2[1] + ' ' + m2[2], year, near); to = dayFrom(m2[3] + ' ' + nxt, year, near); }
      }
      if (!from || !to || daysBetween(from, to) > 8) continue;
      const items = [];
      for (let k = i + 1; k < Math.min(r.length, i + 8); k++) {
        const mm = /^(.+?)\s*\((\d{6})\)\s*-\s*((?:any\s+)?(?:\d+\s+for\s+)?(?:£[\d.]+|\d+p))/i.exec(r[k].text);
        if (mm) items.push({ name: clean(mm[1]), code: mm[2], price: mm[3] });
      }
      if (!items.length) continue;
      // The picture: from the dates down to the next big heading (or a third of a page).
      const below = headings(p).filter((h) => h.y < r[i].y - 30).sort((a, b) => b.y - a.y)[0];
      activeSells.push({ page: p.page, from, to, items, y: r[i].y,
        box: { x1: 20, x2: p.width - 20, y1: Math.min(p.height - 10, r[i].y + 40), y2: Math.max(below ? below.y + 20 : 60, r[i].y - 300) } });
    }
  }

  // An active sell's picture stops just above the next one on the same page (they are stacked down the page).
  for (const a of activeSells) {
    const nextBelow = activeSells.filter((o) => o.page === a.page && o.y < a.y - 20).sort((p1, p2) => p2.y - p1.y)[0];
    if (nextBelow) a.box.y2 = Math.max(a.box.y2, nextBelow.y + 30);
  }

  // ---- One-week specials: tickets that are only up for a week or so ----
  const specials = [];
  for (const l of labels) {
    if (!l.from || daysBetween(l.from, l.until) > 7) continue;
    if (/^(Incentive|Shelf Barker \d)/i.test(l.where) && activeSells.some((a) => a.page === l.page)) continue;   // shown with its active sell
    if (specials.some((s) => s.where === l.where && s.from === l.from && s.until === l.until)) continue;
    specials.push({ page: l.page, where: l.where, from: l.from, until: l.until, x: l.x, y: l.y });
  }

  const pageSizes = {}; for (const p of pages) pageSizes[p.page] = { page: p.page, width: p.width, height: p.height, items: p.items };
  const first = parts.map((p) => p.live).filter(Boolean).sort()[0] || null;
  const last = parts.map((p) => p.ends).filter(Boolean).sort().pop() || null;
  // The same product can be printed with a short name on one page ("Chalice") and in full on
  // another ("Stella Artois Chalice"): use the fullest name that ends with the short one.
  const best = new Map();
  for (const d of displays) for (const sh of d.shelves) for (const pr of sh.products) {
    const b = best.get(pr.code);
    if (!b || (pr.name.length > b.length && pr.name.toLowerCase().endsWith(b.toLowerCase().replace(/^.*?(\d|[a-z])/i, '$1').slice(-Math.min(b.length, 12))))) best.set(pr.code, pr.name);
  }
  for (const d of displays) for (const sh of d.shelves) for (const pr of sh.products) {
    const b = best.get(pr.code);
    if (b && b.length > pr.name.length && b.toLowerCase().includes(pr.name.toLowerCase().slice(-8))) pr.name = b;
  }
  return { period, year, name: period ? 'P' + period : 'Promo', first, last, parts, displays, labels, activeSells, specials, floorStacks, pageSizes };
}

/**
 * The part of a page a ticket sits in, for cutting a picture out of the page: from the nearest heading above it
 * ("Stack Cards", "GONDOLA END 3") down to the next heading, in its half of the page when the page is split.
 */
export function region(page, x, y) {
  const mid = page.width / 2;
  const heads = page.items.filter((i) => i[3] >= 13 && i[3] <= 17.5 && /^[A-Za-z][A-Za-z '&’-]{3,}$/.test(String(i[4]).trim()) && !/^(ONLY|HFSS|GREEN|RED|NOTE|GREAT|OFFERS)\b/i.test(String(i[4]).trim()))
    .map(([hx, hy, w]) => ({ x1: hx, x2: hx + w, y: hy }));
  const side = (h) => (h.x1 < mid - 20 && h.x2 > mid + 20) ? 'both' : (h.x1 + h.x2) / 2 < mid ? 'left' : 'right';
  const mine = x < mid ? 'left' : 'right';
  const fits = (h) => side(h) === 'both' || side(h) === mine;
  const above = heads.filter((h) => h.y > y && fits(h)).sort((a, b) => a.y - b.y)[0];
  const below = heads.filter((h) => h.y < y - 5 && fits(h)).sort((a, b) => b.y - a.y)[0];
  const split = heads.some((h) => Math.abs(h.y - (above?.y ?? -99)) < 8 && side(h) !== side(above || h)) || (above && side(above) !== 'both');
  return {
    x1: split ? (mine === 'left' ? 20 : mid - 30) : 20, x2: split ? (mine === 'left' ? mid + 10 : page.width - 20) : page.width - 20,
    y1: above ? Math.min(page.height - 10, above.y + 22) : page.height - 40, y2: below ? below.y + 18 : 55,
  };
}

/**
 * Window posters and other big tickets have a number badge ("1b", "2c") at their top-left and their small print
 * (the label) at the bottom. Cut from the badge down to the small print, up to the next badge across, so the
 * picture shows that poster and not the whole page. Null when the ticket has no badge above it.
 */
export function ticketBox(page, x, y, labels = []) {
  if (!page?.items) return null;
  const badges = page.items.filter((i) => i[3] >= 9 && /^\d{1,2}[a-z]$/i.test(String(i[4]).trim()))
    .map(([bx, by]) => ({ x: bx, y: by }));
  // A poster is at most about 260pt wide and 320pt tall on the page: small print further away belongs to something else.
  const owner = (lx, ly) => badges.filter((b) => b.y > ly && b.y - ly < 320 && b.x <= lx + 5 && lx - b.x < 260).sort((a, b) => b.x - a.x || a.y - b.y)[0];
  const b = owner(x, y);
  if (!b) return null;
  const next = badges.filter((o) => o !== b && o.x > b.x + 20 && Math.abs(o.y - b.y) < 60).sort((a, c) => a.x - c.x)[0];
  // Every label under the same badge (a poster can have a smaller one in front): the picture covers them all.
  const mine = labels.filter((l) => l.page === page.page && owner(l.x, l.y) === b);
  const items = page.items.filter((i) => mine.some((l) => Math.abs(i[0] - l.x) < 1 && Math.abs(i[1] - l.y) < 1));
  const right = Math.max(b.x + 225, x + 20, ...items.map((i) => i[0] + i[2] + 15), ...mine.map((l) => l.x + 20));
  const bottom = Math.min(y, ...mine.map((l) => l.y)) - 12;
  return {
    x1: Math.max(10, b.x - 10), x2: Math.min(next ? next.x - 8 : page.width - 10, right),
    y1: Math.min(page.height - 5, b.y + 18), y2: Math.max(5, bottom),
  };
}

/** True when a location is on the store's leave-out list ("Gondola End 1", "Dump Bin"...). */
export function skipped(where, skip) {
  // Compared without spaces: the book writes both "Wine Hotspot" and "Wine Hot Spot".
  const flat = (x) => x.toLowerCase().replace(/\s+/g, '');
  const w = flat(where);
  return skip.some((s) => {
    s = flat(s);
    if (!s) return false;
    if (s.startsWith('dumpbin')) return w.startsWith('dumpbin');
    // "Gondola End 1" must not catch "Gondola End 12": the next character can't be a digit.
    return w === s || (w.startsWith(s) && !(/\d$/.test(s) && /\d/.test(w[s.length])));
  });
}

/** The set-up day for a change: the last set-up weekday before it (the day before if the change is on that weekday). */
export function setUpDayFor(change, setUpDay = 2) {
  const wd = new Date(change + 'T12:00:00Z').getUTCDay();
  const back = (wd - setUpDay + 7) % 7;
  return addDays(change, back === 0 ? -1 : -back);
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Thu 3 Dec" */
export function shortDay(day) {
  const d = new Date(day + 'T12:00:00Z');
  return `${DAY_NAMES[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()} ${MONTH_SHORT[d.getUTCMonth()]}`;
}
const list = (xs, n = 4) => xs.length <= n ? xs.join(', ') : xs.slice(0, n).join(', ') + ` and ${xs.length - n} more`;

/** Whether a floor stack is for this store: its size gets at least one, or nobody's size is set yet. */
function stackFor(fs, size) {
  if (!size) return true;
  return (fs.sizes[size] || 0) > 0;
}

/** A short name for a floor stack: "Floor Stack: Carling 3.4% 440ml 10 pack & Budweiser 440ml 10 pack". */
function stackName(fs) {
  const k = /floor stack/i.test(fs.kind) ? 'Floor stack' : fs.kind;
  if (!fs.products.length) return k;
  return `${k}: ${fs.products.slice(0, 2).map((p) => p.name).join(' & ')}${fs.products.length > 2 ? ' +' + (fs.products.length - 2) : ''}`;
}

/**
 * Turns a book into the tasks Floorlight stores, using the store's settings:
 *  setup_day: the weekday ends and stands go up (2 = Tuesday); each change is set up on the last such day before it.
 *  skip: locations the store doesn't use ("Gondola End 1", "Dump Bin").
 *  stack_size: the store's column in the floor stack table ("Small"); empty = list every stack with its sizes.
 *  aisle_fins: add the aisle fins check to SEL changes.
 * Returns { tasks: [{day, slot, kind, title, subtitle, body, keys, sort}], pictures: [{key, page, box}] }.
 * slot: morning (before opening), day, evening (before closing).
 */
export function planTasks(plan, settings = {}) {
  const setUpDay = settings.setup_day ?? 2, skip = settings.skip || [], size = settings.stack_size || '', fins = !!settings.aisle_fins;
  const tasks = [], pictures = [];
  let sort = 0;
  const add = (t) => tasks.push({ sort: sort++, subtitle: '', body: {}, keys: ['done'], ...t });
  const pic = (key, page, box) => { if (!pictures.some((p) => p.key === key)) pictures.push({ key, page, box }); return key; };
  const displayBody = (d) => ({
    where: d.where, page: d.page, notes: d.notes, shelves: d.shelves,
    picture: pic(`D:${d.page}:${d.where}`, d.page, d.box),
    tickets: d.labels.map((l) => ({ where: l.where, from: l.from, until: l.until })),
  });

  for (const pt of plan.parts) {
    if (!pt.live) continue;
    const setDay = setUpDayFor(pt.live, setUpDay);
    const ends = plan.displays.filter((d) => d.part === pt.code && (!d.changeDay || d.changeDay === pt.live) && !skipped(d.where, skip)
      && (d.shelves.length || d.labels.length));
    const stacks = plan.floorStacks.filter((f) => f.part === pt.code && !skipped(f.kind, skip) && (stackFor(f, size) || f.selected));
    const stackBody = stacks.map((f, n) => ({ id: `F${n + 1}`, name: stackName(f), kind: f.kind, products: f.products, text: f.text, until: f.until,
      count: size ? (f.sizes[size] || 0) : null, sizes: f.sizes, selected: f.selected && !(size && f.sizes[size]), isNew: f.isNew, page: f.page }));
    if (ends.length || stacks.length) {
      add({ day: setDay, slot: 'day', kind: 'setup', title: `Set up promo ${pt.code} ends and stands`,
        subtitle: list([...ends.map((d) => d.where), ...(stacks.length ? [`${stacks.length} floor stack${stacks.length === 1 ? '' : 's'} and stands`] : [])]),
        body: { part: pt.code, change: pt.live, displays: ends.map(displayBody), stacks: stackBody },
        keys: [...ends.map((d) => 'L:' + d.where), ...stackBody.map((f) => 'F:' + f.id)] });
      // Stock check the Friday before (4 days before a Tuesday set-up): everything going on the ends and stacks.
      const prods = [];
      for (const d of ends) for (const sh of d.shelves) for (const p of sh.products) if (!prods.some((x) => x.code === p.code)) prods.push({ code: p.code, name: p.name, where: d.where });
      for (const f of stackBody) for (const p of f.products) if (!prods.some((x) => x.code === p.code)) prods.push({ code: p.code, name: p.name, where: f.name });
      if (prods.length) add({ day: addDays(setDay, -4), slot: 'day', kind: 'stockcheck', title: `Stock check for promo ${pt.code}`,
        subtitle: `${prods.length} products going on ends and stands on ${shortDay(setDay)}. Tick what you have; mark what to order.`,
        body: { part: pt.code, setup: setDay, products: prods }, keys: prods.map((p) => 'P:' + p.code) });
    }
    add({ day: setDay, slot: 'day', kind: 'print', title: `Print the ${pt.code} SELs`,
      subtitle: `Promotional Labels: the "P${plan.period} from launch" set. Not before ${shortDay(setDay)}.`, body: { part: pt.code } });
    const sections = pt.sections.map((x) => x.name);
    const finKey = fins && pt.aisleFins ? ['S:Aisle fins'] : [];
    add({ day: pt.live, slot: 'morning', kind: 'sels', title: `Put up the ${pt.code} SELs`, subtitle: list(sections, 6),
      body: { part: pt.code, name: pt.name, sections: pt.sections, aisle_fins: fins && pt.aisleFins,
        steps: ['Put up all the promotion SELs you printed on these sections', 'Take down any permanent offers that have ended'] },
      keys: [...sections.map((n) => 'S:' + n), ...finKey] });
    // The part's SELs come off on the evening it ends (a Wednesday in the book), before closing.
    if (pt.ends) add({ day: pt.ends, slot: 'evening', kind: 'sels_off', title: `Take off the ${pt.code} SELs`,
      subtitle: `Ran ${shortDay(pt.live)} to ${shortDay(pt.ends)}. ${list(sections, 4)}`,
      body: { part: pt.code, name: pt.name, sections: pt.sections, aisle_fins: fins && pt.aisleFins,
        steps: [`Take down the ${pt.code} promotion SELs on these sections before closing`,
                ...(finKey.length ? ['Check supplier aisle fins and remove any past their offer end / display until date'] : [])] },
      keys: [...sections.map((n) => 'S:' + n), ...finKey] });
  }

  // Changes part-way through ("CHANGING THURSDAY 3 DECEMBER"), set up on the set-up day before.
  const mids = [...new Set(plan.displays.filter((d) => d.changeDay && !plan.parts.some((p) => p.live === d.changeDay)).map((d) => d.changeDay))].sort();
  for (const day of mids) {
    const ds = plan.displays.filter((d) => d.changeDay === day && !skipped(d.where, skip));
    if (!ds.length) continue;
    add({ day: setUpDayFor(day, setUpDay), slot: 'day', kind: 'midchange', title: `Set up for the ${shortDay(day)} change`,
      subtitle: list(ds.map((d) => d.where)), body: { part: ds[0].part, change: day, displays: ds.map(displayBody), stacks: [] },
      keys: ds.map((d) => 'L:' + d.where) });
  }

  // The store takes tickets down on Wednesday night when the book says "until" a Thursday (mid-week changes).
  const offDay = (until) => (new Date(until + 'T12:00:00Z').getUTCDay() === 4 ? addDays(until, -1) : until);
  const offNote = (until) => (offDay(until) === until ? 'Comes off that evening.' : `Comes off ${shortDay(offDay(until))} evening.`);

  // One-week specials: on the morning they start, off the evening they end (before closing).
  // Tickets on one stand or poster with the same dates are one job ("Event Stand 2, shelves 1 to 4", "Window Poster 1, front and back").
  const baseOf = (w) => w.replace(/\s+(Shelf\s+\w+|Front|Back)$/i, '').trim();
  const groupsS = new Map();
  // A ticket code can get caught in the name ("Gondola End 5 P12 GHOTEWS0 Gondola End 5 Shelf 3"): keep the last place named.
  const tidy = (w) => w.replace(/^.*\sP1?\d\s+[A-Z0-9]{5,}\s+/, '').trim();
  for (const s0 of plan.specials.filter((x) => !skipped(x.where, skip))) {
    const s = { ...s0, where: tidy(s0.where) };
    const k = `${baseOf(s.where)}|${s.from}|${s.until}`;
    if (!groupsS.has(k)) groupsS.set(k, []);
    groupsS.get(k).push(s);
  }
  const partsText = (base, ws) => {
    const shelves = [...new Set(ws.map((w) => /Shelf\s+(\w+)$/i.exec(w)?.[1]).filter(Boolean))].sort((x, y) => parseInt(x) - parseInt(y) || x.localeCompare(y));
    const sides = [...new Set(ws.map((w) => /(Front|Back)$/i.exec(w)?.[1]?.toLowerCase()).filter(Boolean))];
    const bits = [];
    if (shelves.length) bits.push(shelves.length === 1 ? `shelf ${shelves[0]}` : `shelves ${shelves.slice(0, -1).join(', ')} and ${shelves.at(-1)}`);
    if (sides.length) bits.push(sides.join(' and '));
    if (ws.includes(base) && shelves.length) bits.unshift('whole stand');
    return bits.length ? `${base} (${bits.join(', ')})` : base;
  };
  for (const group of groupsS.values()) {
    const s = group[0], base = baseOf(s.where);
    const where = group.length > 1 ? partsText(base, group.map((g) => g.where)) : s.where;
    const d = plan.displays.find((d) => d.page === s.page && s.where.toLowerCase().replace('hot spot', 'hotspot').startsWith(d.where.toLowerCase()));
    // A poster with a number badge ("2c") is cut on its own; otherwise the display, or the part of the page it sits in.
    const box = (group.length > 1 && d ? d.box : null) || ticketBox(plan.pageSizes[s.page], s.x, s.y, plan.labels) || (d ? d.box : region(plan.pageSizes[s.page], s.x + 25, s.y));   // +25: the middle of the small print, not its start
    const picture = pic(`S:${s.page}:${group.length > 1 ? base : s.where}`, s.page, box);
    const body = { where, from: s.from, until: s.until, picture, page: s.page, tickets: group.map((g) => g.where) };
    add({ day: s.from, slot: 'morning', kind: 'special_on', title: `One-week special on: ${where}`, subtitle: `Until ${shortDay(s.until)}. ${offNote(s.until)}`, body });
    add({ day: offDay(s.until), slot: 'evening', kind: 'special_off', title: `One-week special off: ${where}`, subtitle: `Ran ${shortDay(s.from)} to ${shortDay(s.until)}. Take it down before closing.`, body });
  }
  for (const a of plan.activeSells) {
    const names = a.items.map((i) => `${i.name} ${i.price}`);
    const picture = pic(`A:${a.page}:${a.from}`, a.page, a.box);
    const body = { from: a.from, until: a.to, items: a.items, picture, page: a.page };
    add({ day: a.from, slot: 'morning', kind: 'active_on', title: `Active sell on: ${list(a.items.map((i) => i.name), 2)}`,
      subtitle: `${list(names, 3)}. Stack card and shelf barker until ${shortDay(a.to)}.`, body });
    add({ day: offDay(a.to), slot: 'evening', kind: 'active_off', title: `Active sell off: ${list(a.items.map((i) => i.name), 2)}`,
      subtitle: `Ran ${shortDay(a.from)} to ${shortDay(a.to)}. Take the stack card and barker down before closing.`, body });
  }

  // Everything else with a "Display until" date comes down in the evening of that day (a Thursday: the Wednesday before).
  const downs = {};
  for (const l of plan.labels) {
    if (skipped(l.where, skip) || (l.from && daysBetween(l.from, l.until) <= 7)) continue;
    const w = l.where.replace(/\s+P1?\d\s.*$/, '').replace(/\s+(Shelf \w+|Header.*|Front.*|Back.*)$/i, '');
    if (skipped(w, skip)) continue;
    (downs[offDay(l.until)] ||= new Set()).add(w);
  }
  for (const f of plan.floorStacks) {
    if (f.until && !skipped(f.kind, skip) && (stackFor(f, size) || f.selected)) (downs[offDay(f.until)] ||= new Set()).add(stackName(f));
  }
  for (const [day, set] of Object.entries(downs).sort()) {
    const groups = {}, where = [];
    for (const w of set) { const m = /^(Shelf Barker|Hanging Sign|TV Listings|Contingency Strip|Window Poster)\b/i.exec(w); if (m) (groups[m[1]] ||= []).push(w); else where.push(w); }
    for (const [g, ws] of Object.entries(groups)) where.push(ws.length > 1 ? `${/s$/.test(g) ? g : g + "s"} (${ws.length})` : ws[0]);
    where.sort();
    add({ day, slot: 'evening', kind: 'takedown', title: `Take down promo ${plan.period ? 'P' + plan.period + ' ' : ''}tickets ending today`, subtitle: list(where), body: { where }, keys: where.map((w) => 'T:' + w) });
  }

  const order = { sels: 0, special_on: 1, active_on: 2, setup: 3, midchange: 4, print: 5, stockcheck: 6, special_off: 7, active_off: 8, sels_off: 9, takedown: 10 };
  tasks.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : order[a.kind] - order[b.kind] || a.sort - b.sort));
  tasks.forEach((t, n) => { t.sort = n; t.keys = [...new Set(t.keys)]; });
  return { tasks, pictures };
}
