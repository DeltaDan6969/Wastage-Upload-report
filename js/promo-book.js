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
    if (!r.length || !/^PROMOTION NEWS/.test(r[0].text)) continue;
    const t = r.map((x) => x.text).join(' ');
    const code = /\b(\d{1,2}[A-Z])\b/.exec(t)?.[1];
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
        if (!nm) {   // the name is a separate piece on the same line, or (in grid tables) just below
          const same = p.items.filter((i) => Math.abs(i[1] - y) < 2.5 && i[0] > x && i[0] < x + 260 && !CODE.test(String(i[4]).trim()) && !/^Shelf \d/.test(String(i[4]).trim()));
          const stop = codes.filter((o) => Math.abs(o[1] - y) < 2.5 && o[0] > x).map((o) => o[0]).sort((a, b) => a - b)[0] ?? Infinity;
          nm = clean(same.filter((i) => i[0] < stop).sort((a, b) => a[0] - b[0]).map((i) => i[4]).join(' '));
          if (!nm) nm = clean(p.items.filter((i) => i[1] < y && i[1] > y - 14 && Math.abs(i[0] - x) < 40).map((i) => i[4]).join(' '));
        }
        // A wrapped second line ("12 pack (WS)") sits just below the name with no code.
        const wrap = p.items.find((i) => i[1] < y - 2 && i[1] > y - 11 && Math.abs(i[0] - (x + 40)) < 30 && !CODE.test(String(i[4]).trim()) && !/^Shelf/.test(i[4]));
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
      if (items.length) activeSells.push({ page: p.page, from, to, items, y: r[i].y });
    }
  }

  // ---- One-week specials: tickets that are only up for a week or so ----
  const specials = [];
  for (const l of labels) {
    if (!l.from || daysBetween(l.from, l.until) > 7) continue;
    if (/^(Incentive|Shelf Barker \d)/i.test(l.where) && activeSells.some((a) => a.page === l.page)) continue;   // shown with its active sell
    if (specials.some((s) => s.where === l.where && s.from === l.from && s.until === l.until)) continue;
    specials.push({ page: l.page, where: l.where, from: l.from, until: l.until, x: l.x, y: l.y });
  }

  return { period, year, parts, displays, labels, activeSells, specials };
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
    x1: split ? (mine === 'left' ? 20 : mid - 10) : 20, x2: split ? (mine === 'left' ? mid + 10 : page.width - 20) : page.width - 20,
    y1: above ? Math.min(page.height - 10, above.y + 22) : page.height - 40, y2: below ? below.y + 18 : 55,
  };
}

/** True when a location is on the store's leave-out list ("Gondola End 1", "Dump Bin"...). */
export function skipped(where, skip) {
  const w = where.toLowerCase();
  return skip.some((s) => { s = s.toLowerCase().trim(); return s && (w === s || w.startsWith(s + ' ') || (/^dump bin/.test(s) && /^dump bin/.test(w))); });
}

/**
 * Turns a plan into dated tasks using the store's rules:
 *  setUpDaysBefore: ends and stands go up this many days before a change (1 = Tuesday for a Wednesday change)
 *  skip: locations the store doesn't use
 */
export function planTasks(plan, { setUpDaysBefore = 1, skip = [] } = {}) {
  const tasks = [];
  const add = (t) => tasks.push(t);
  for (const pt of plan.parts) {
    if (!pt.live) continue;
    const ends = plan.displays.filter((d) => d.part === pt.code && (!d.changeDay || d.changeDay === pt.live) && !skipped(d.where, skip) && (d.shelves.length || d.labels.length));
    add({ day: addDays(pt.live, -setUpDaysBefore), kind: 'setup', part: pt.code,
      title: `Set up promo ${pt.code} ends and stands`, displays: ends });
    add({ day: addDays(pt.live, -setUpDaysBefore), kind: 'print', part: pt.code, title: `Print the ${pt.code} SELs`, items: [] });
    add({ day: pt.live, kind: 'sels', part: pt.code, title: `Change SELs for ${pt.code}: ${pt.name}`, sections: pt.sections, aisleFins: pt.aisleFins });
  }
  // Changes part-way through ("CHANGING WEDNESDAY 16 DECEMBER")
  const mids = [...new Set(plan.displays.filter((d) => d.changeDay && !plan.parts.some((p) => p.live === d.changeDay)).map((d) => d.changeDay))].sort();
  for (const day of mids) {
    const ds = plan.displays.filter((d) => d.changeDay === day && !skipped(d.where, skip));
    if (!ds.length) continue;
    add({ day: addDays(day, -setUpDaysBefore), kind: 'midchange', title: `Promo change for ${day}: ends and stands`, displays: ds });
  }
  // One-week specials and active sells: on in the morning of the first day, off the morning after the last.
  const specials = plan.specials.filter((s) => !skipped(s.where, skip));
  for (const s of specials) {
    add({ day: s.from, kind: 'special_on', title: `One-week special on: ${s.where}`, special: s });
    add({ day: addDays(s.until, 1), kind: 'special_off', title: `One-week special off: ${s.where}`, special: s });
  }
  for (const a of plan.activeSells) {
    add({ day: a.from, kind: 'active_on', title: `Active sell on: ${a.items.map((i) => i.name).join(', ')}`, sell: a });
    add({ day: addDays(a.to, 1), kind: 'active_off', title: `Active sell off: ${a.items.map((i) => i.name).join(', ')}`, sell: a });
  }
  // Everything else with a "Display until" date comes down the morning after.
  const downs = {};
  for (const l of plan.labels) {
    if (skipped(l.where, skip) || (l.from && daysBetween(l.from, l.until) <= 7)) continue;
    const day = addDays(l.until, 1);
    const w = l.where.replace(/\s+P1\d\s.*$/, '').replace(/\s+(Shelf \w+|Header.*|Front.*|Back.*)$/i, '');
    (downs[day] ||= new Set()).add(w);
  }
  for (const [day, set] of Object.entries(downs)) {
    // Numbered small tickets are counted, not listed one by one: "Shelf barkers (40)".
    const groups = {}, where = [];
    for (const w of set) { const m = /^(Shelf Barker|Hanging Sign|TV Listings|Contingency Strip|Window Poster)\b/i.exec(w); if (m) (groups[m[1]] ||= []).push(w); else where.push(w); }
    for (const [g, ws] of Object.entries(groups)) where.push(ws.length > 1 ? `${g}s (${ws.length})` : ws[0]);
    add({ day, kind: 'takedown', title: 'Take down ended promo tickets', where: where.sort() });
  }
  const order = { setup: 0, midchange: 1, print: 2, sels: 3, special_off: 4, active_off: 5, takedown: 6, special_on: 7, active_on: 8 };
  return tasks.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : order[a.kind] - order[b.kind]));
}
