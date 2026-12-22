// Floorlight shelf labels (SELs): type a name and price, print on an A4 sheet of 24 labels (3 x 8, 70 x 37.125 mm).
// The labels are kept on this device only (localStorage); nothing is sent anywhere.

// The publishable key is meant to be public (the same one the apps use). Never put a secret key here.
const SUPABASE_URL = 'https://hffzcfzdjzncooowvajx.supabase.co';
const SUPABASE_KEY = 'sb_publishable_w1pAVOB9CDAqEQwpET9jxQ_5q5WyyRz';

import { qrSvg, cleanBarcode } from './barcode.js?v=20261222g';

const PER_SHEET = 24;
const MM = 96 / 25.4; // CSS px in a mm
const LABEL_W = 70, LABEL_H = 37.125;
const NAME_LEFT = 3.8, NAME_TOP = 5.2, NAME_W = 32, NAME_PT = 11, NAME_MIN_PT = 7, NAME_LINES = 3, NAME_LH = 1.18;
// The QR code, bottom left, with the product code beside it.
const QR_LEFT = 3.8, QR_SIZE = 11, QR_BOTTOM = 2.4;
const PRICE_RIGHT = 5.6, PRICE_BOTTOM = 9.1, PRICE_PT = 37, PRICE_MIN_PT = 14, PRICE_MAX_W = LABEL_W - PRICE_RIGHT - 2.5;

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => { $(id).hidden = !on; };

let session = JSON.parse(sessionStorage.getItem('fl_session') || 'null');
let store = null;
let rows = [];      // { name, price, qty, own, id, code, barcode } (own = the barcode typed in, if any)
let products = [];  // the store's saved products: { id, code, name, price, barcode }
let start = 0;      // first label to print on (0..23)

// ---------- Sign-in (same as the other upload pages) ----------

function saveSession(s) {
  session = s ? { access: s.access_token, refresh: s.refresh_token, email: s.user?.email || session?.email || '',
    expires: Date.now() + (s.expires_in || 3600) * 1000 } : null;
  if (session) sessionStorage.setItem('fl_session', JSON.stringify(session)); else sessionStorage.removeItem('fl_session');
}

async function auth(grant, body) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error_description || j.msg || j.message || 'SIGN_IN_FAILED'); e.code = j.error_code || j.error; throw e; }
  return j;
}

async function freshToken() {
  if (!session) throw new Error('SIGNED_OUT');
  if (Date.now() > session.expires - 60_000) saveSession(await auth('refresh_token', { refresh_token: session.refresh }));
  return session.access;
}

async function rpc(name, args) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await freshToken();
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args || {}) });
    if (r.status === 401 && attempt === 0) { session.expires = 0; continue; }
    const text = await r.text();
    const j = text ? JSON.parse(text) : null;
    if (!r.ok) throw new Error((j && (j.message || j.hint)) || `HTTP_${r.status}`);
    return j;
  }
}

function friendly(e) {
  const m = String(e && e.message || e);
  if (/invalid login credentials|invalid_credentials/i.test(m) || e?.code === 'invalid_credentials') return 'That email or password is wrong.';
  if (/email not confirmed/i.test(m)) return 'This login hasn\'t been confirmed yet. Check the email inbox for the link.';
  if (/SIGNED_OUT|refresh/i.test(m)) return 'You\'ve been signed out. Please sign in again.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Can\'t reach Floorlight. Check the internet connection and try again.';
  return 'Something went wrong: ' + m;
}

function error(id, e) { const el = $(id); el.textContent = e ? (typeof e === 'string' ? e : friendly(e)) : ''; el.hidden = !e; }

function screen(name) {
  for (const id of ['signInCard', 'storeCard', 'selCard']) show(id, id === name);
  show('who', name !== 'signInCard');
  $('whoText').textContent = session?.email || '';
}

async function startUp() {
  if (!session) return screen('signInCard');
  try {
    const stores = (await rpc('my_stores')).filter((s) => s.usable);
    if (!stores.length) { saveSession(null); screen('signInCard'); return error('signInError', 'This login isn\'t part of a store that can use Floorlight.'); }
    if (stores.length === 1) return openStore(stores[0]);
    const kept = stores.find((s) => s.id === sessionStorage.getItem('fl_store'));
    if (kept) return openStore(kept);
    $('storeList').replaceChildren(...stores.map((s) => {
      const b = document.createElement('button'); b.type = 'button';
      b.textContent = s.name + (s.store_number ? ` (${s.store_number})` : '');
      b.onclick = () => openStore(s); return b;
    }));
    screen('storeCard');
  } catch (e) { saveSession(null); screen('signInCard'); error('signInError', e); }
}

function openStore(s) {
  store = s;
  sessionStorage.setItem('fl_store', s.id);
  $('storeName').textContent = `Shelf labels · ${s.name}`;
  load();
  screen('selCard');
  drawRows();
  refresh();
  loadProducts();
}

async function loadProducts() {
  try { products = await rpc('sel_products_list', { p_store: store.id }) || []; } catch { products = []; }
  $('productNames').replaceChildren(...products.map((p) => {
    const o = document.createElement('option'); o.value = p.name; o.label = `${p.price} · ${p.code}`; return o;
  }));
}

// ---------- Products: each gets a product code (and a barcode) when it's first saved ----------

const saving = new Map();   // row -> promise
function rowInfo(r) {
  if (r.error) return r.error;
  if (r.saving) return 'Saving…';
  if (r.code) return `Product code ${r.code} · barcode ${r.barcode}` + (r.own ? '' : ' (in-store)');
  return r.name.trim() ? 'Gets a product code when it\'s saved.' : '';
}

/** Saves the row's product (making it, with a new product code, the first time). */
function saveProduct(r) {
  if (!r.name.trim()) return Promise.resolve();
  const own = cleanBarcode(r.own);
  if (own === null) { r.error = 'That barcode isn\'t right: check the digits (8, 12 or 13 of them).'; drawInfo(); return Promise.resolve(); }
  const key = JSON.stringify([r.name.trim(), formatPrice(r.price), own]);
  if (r.id && r.savedKey === key) return Promise.resolve();
  const before = saving.get(r) || Promise.resolve();
  const job = before.then(async () => {
    if (r.id && r.savedKey === key) return;
    r.saving = true; r.error = ''; drawInfo();
    try {
      const p = await rpc('sel_product_save', { p_store: store.id, p_id: r.id || null, p_name: r.name.trim(),
        p_price: formatPrice(r.price), p_barcode: own || '', p_by: session?.email || '' });
      r.id = p.id; r.code = p.code; r.barcode = p.barcode; r.savedKey = key;
      const i = products.findIndex((x) => x.id === p.id);
      if (i >= 0) products[i] = p; else products.push(p);
    } catch (e) {
      r.error = /BAD_BARCODE/.test(e.message) ? 'That barcode isn\'t right: check the digits.' : 'Couldn\'t save it: ' + friendly(e);
    } finally { r.saving = false; drawInfo(); refresh(); }
  });
  saving.set(r, job);
  return job;
}

function drawInfo() {
  [...$('rows').children].forEach((w) => {
    const r = rows[Number(w.dataset.i)]; if (!r) return;
    const info = w.querySelector('.sel-info');
    info.textContent = rowInfo(r); info.classList.toggle('err', !!r.error);
  });
}

// ---------- Prices ----------

/** "4.5" -> "£4.50", "2" -> "£2", "0.85" / "85p" / ".85" -> "85p". Anything else ("2 for £3") is printed as typed. */
export function formatPrice(raw) {
  const t = String(raw || '').trim();
  if (!t) return '';
  let m = t.match(/^(\d{1,2})\s*p$/i);
  if (m) return `${Number(m[1])}p`;
  m = t.replace(/,/g, '.').match(/^£?\s*(\d*)(?:\.(\d{1,2}))?$/);
  if (m && (m[1] || m[2])) {
    const pounds = Number(m[1] || 0);
    const pence = m[2] ? Number(m[2].padEnd(2, '0')) : 0;
    if (pounds === 0) return pence ? `${pence}p` : '£0';
    return pence ? `£${pounds}.${String(pence).padStart(2, '0')}` : `£${pounds}`;
  }
  return t;
}

// ---------- Saved on this device ----------

const key = () => `fl_sels_${store?.id || 'x'}`;
function load() {
  try {
    const j = JSON.parse(localStorage.getItem(key()) || 'null');
    rows = Array.isArray(j?.rows) ? j.rows.map((r) => ({ name: String(r.name || ''), price: String(r.price || ''), qty: Math.max(1, Math.min(99, Number(r.qty) || 1)),
      own: String(r.own || ''), id: r.id || null, code: r.code || null, barcode: r.barcode || '', savedKey: r.savedKey || '' })) : [];
    start = Math.max(0, Math.min(PER_SHEET - 1, Number(j?.start) || 0));
  } catch { rows = []; start = 0; }
  if (!rows.length) rows = [emptyRow()];
}
function save() {
  const keep = rows.map(({ name, price, qty, own, id, code, barcode, savedKey }) => ({ name, price, qty, own, id, code, barcode, savedKey }));
  try { localStorage.setItem(key(), JSON.stringify({ rows: keep, start })); } catch {}
}
const emptyRow = () => ({ name: '', price: '', qty: 1, own: '', id: null, code: null, barcode: '', savedKey: '' });

// ---------- The form ----------

function drawRows(focusIndex) {
  $('rows').replaceChildren(...rows.map((r, i) => {
    const wrap = document.createElement('div'); wrap.className = 'sel-row'; wrap.dataset.i = i;
    const name = document.createElement('input'); name.type = 'text'; name.placeholder = 'e.g. Cad Roses 240g';
    name.value = r.name; name.maxLength = 80; name.setAttribute('aria-label', 'Product name');
    const price = document.createElement('input'); price.type = 'text'; price.placeholder = '£4.50'; price.inputMode = 'decimal';
    price.value = r.price; price.maxLength = 20; price.setAttribute('aria-label', 'Price');
    name.setAttribute('list', 'productNames');
    const own = document.createElement('input'); own.type = 'text'; own.placeholder = 'Optional'; own.inputMode = 'numeric';
    own.value = r.own; own.maxLength = 14; own.setAttribute('aria-label', 'Barcode (leave blank for an in-store one)');
    const qty = document.createElement('input'); qty.type = 'number'; qty.min = 1; qty.max = 99; qty.value = r.qty; qty.setAttribute('aria-label', 'How many');
    const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.textContent = '×'; x.title = 'Remove this label';
    name.oninput = () => {
      // Picking a saved product brings back its price, barcode and product code.
      const p = !r.id && products.find((x) => x.name.toLowerCase() === name.value.trim().toLowerCase());
      if (p) {
        Object.assign(r, { name: p.name, price: p.price, id: p.id, code: p.code, barcode: p.barcode,
          own: p.barcode.startsWith('200000') ? '' : p.barcode });
        r.savedKey = JSON.stringify([p.name, formatPrice(p.price), cleanBarcode(r.own)]);
        name.value = r.name; price.value = r.price; own.value = r.own;
      } else r.name = name.value;
      refresh(); drawInfo();
    };
    own.oninput = () => { r.own = own.value; r.error = ''; refresh(); };
    price.oninput = () => { r.price = price.value; refresh(); };
    price.onblur = () => { const f = formatPrice(price.value); if (f && f !== price.value) { price.value = f; r.price = f; refresh(); } };
    qty.oninput = () => { r.qty = Math.max(1, Math.min(99, Number(qty.value) || 1)); refresh(); };
    // Enter on the price (or name) moves on to a new label, so a list can be typed quickly.
    const next = (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      if (ev.target === name) { price.focus(); return; }
      if (i === rows.length - 1) { rows.push(emptyRow()); drawRows(rows.length - 1); refresh(); }
      else $('rows').children[i + 1].querySelector('input').focus();
    };
    name.onkeydown = next; price.onkeydown = next; own.onkeydown = next;
    // Leaving the row saves the product (and gives it a product code the first time).
    wrap.addEventListener('focusout', (ev) => { if (!wrap.contains(ev.relatedTarget)) saveProduct(r); });
    x.onclick = () => {
      rows.splice(i, 1);
      if (!rows.length) rows.push(emptyRow());
      drawRows(); refresh();
    };
    const note = document.createElement('div'); note.className = 'sel-note'; note.hidden = true;
    const info = document.createElement('div'); info.className = 'sel-info';
    wrap.append(name, price, own, qty, x, info, note);
    return wrap;
  }));
  if (focusIndex != null) $('rows').children[focusIndex]?.querySelector('input').focus();
  drawInfo();
}

function drawPicker() {
  $('picker').replaceChildren(...Array.from({ length: PER_SHEET }, (_, i) => {
    const b = document.createElement('button'); b.type = 'button';
    b.textContent = i + 1;
    b.className = i < start ? 'used' : i === start ? 'start' : '';
    b.setAttribute('aria-label', `Start at label ${i + 1}` + (i === start ? ' (chosen)' : ''));
    b.onclick = () => { start = i; refresh(); };
    return b;
  }));
}

// ---------- Labels ----------

function labelsToPrint() {
  const out = [];
  rows.forEach((r, i) => {
    const name = r.name.trim(), price = formatPrice(r.price);
    if (!name && !price) return;
    for (let n = 0; n < r.qty; n++) out.push({ name, price, row: i, code: r.code, barcode: r.code ? r.barcode : cleanBarcode(r.own) || '' });
  });
  return out;
}

function makeLabel(l) {
  const d = document.createElement('div'); d.className = 'sel';
  if (l === 'skip') { d.classList.add('blank'); return d; }   // already used on this sheet
  if (!l) return d;
  const n = document.createElement('div'); n.className = 'name'; n.textContent = l.name;
  const p = document.createElement('div'); p.className = 'price'; p.textContent = l.price;
  d.append(n, p);
  // Bottom left: a QR code holding the product's number (its own barcode number, or the in-store one), with the
  // product code beside it.
  const num = l.barcode ? cleanBarcode(l.barcode) : '';
  const qr = num ? qrSvg(num, QR_SIZE) : null;
  if (qr) { qr.classList.add('qr'); d.append(qr); }
  if (l.code) {
    const c = document.createElement('div'); c.className = 'code'; c.textContent = l.code;
    if (!qr) c.classList.add('alone');
    d.append(c);
  }
  return d;
}

/**
 * Shrinks a label's name (to 3 lines in 31 mm) and price (to fit the label without running into the name).
 * Works on a label that is in the page, at its real mm size. Returns a problem, or null.
 */
function fit(d) {
  const n = d.querySelector('.name'), p = d.querySelector('.price');
  if (!n) return null;
  let problem = null;
  let pt = NAME_PT;
  const nameOk = () => {
    const lineH = pt * (96 / 72) * NAME_LH;
    return n.scrollHeight <= lineH * NAME_LINES + 1 && n.scrollWidth <= n.clientWidth + 1;
  };
  n.style.fontSize = pt + 'pt';
  while (!nameOk() && pt > NAME_MIN_PT) { pt -= 0.5; n.style.fontSize = pt + 'pt'; }
  if (!nameOk()) problem = 'The name is too long for the label. Shorten it.';

  const nameBottom = NAME_TOP + n.offsetHeight / MM;      // mm from the top
  const nameRight = NAME_LEFT + Math.min(NAME_W, n.scrollWidth / MM);
  let ppt = PRICE_PT;
  const priceOk = () => {
    const w = p.offsetWidth / MM, h = p.offsetHeight / MM;
    const left = LABEL_W - PRICE_RIGHT - w;
    const capTop = LABEL_H - PRICE_BOTTOM - h * 0.95;      // where the tops of the figures are (box bottom sits below the line)
    const clearsName = left >= nameRight + 1 || capTop >= nameBottom + 0.5;
    const clearsQr = !d.querySelector('.qr') || left >= QR_LEFT + QR_SIZE + 1;   // the price box comes down beside the QR
    return w <= PRICE_MAX_W && clearsName && clearsQr;
  };
  p.style.fontSize = ppt + 'pt';
  while (!priceOk() && ppt > PRICE_MIN_PT) { ppt -= 1; p.style.fontSize = ppt + 'pt'; }
  if (!priceOk() && !problem) problem = 'The price is too long for the label. Shorten it.';
  return problem;
}

function refresh() {
  save();
  drawPicker();
  const labels = labelsToPrint();
  const slots = [...Array(start).fill('skip'), ...labels];
  const sheets = Math.max(1, Math.ceil(slots.length / PER_SHEET));
  $('summary').textContent = labels.length
    ? `${labels.length} label${labels.length === 1 ? '' : 's'} on ${sheets} sheet${sheets === 1 ? '' : 's'}.`
    : 'Type a name and price above to see the labels here.';

  const previews = [], printSheets = [];
  const problems = new Map();
  for (let s = 0; s < sheets; s++) {
    const box = document.createElement('div'); box.className = 'preview';
    const sheet = document.createElement('div'); sheet.className = 'sheet';
    const items = [];
    for (let k = 0; k < PER_SHEET; k++) {
      const l = slots[s * PER_SHEET + k] || null;
      const d = makeLabel(l); sheet.append(d); items.push([d, l]);
    }
    box.append(sheet); previews.push(box); printSheets.push([sheet, items]);
  }
  $('previews').replaceChildren(...previews);
  // Fit each label now it's in the page at its real size, then scale the preview to the screen.
  for (const [sheet, items] of printSheets) {
    for (const [d, l] of items) { if (!l || l === 'skip') continue; const pr = fit(d); if (pr && !problems.has(l.row)) problems.set(l.row, pr); }
  }
  scalePreviews();
  // The sheets that print: copies of the fitted ones, without the preview marks.
  $('print').replaceChildren(...printSheets.map(([sheet]) => {
    const c = sheet.cloneNode(true);
    c.style.transform = '';
    c.querySelectorAll('.blank').forEach((b) => b.classList.remove('blank'));
    return c;
  }));
  // Notes under rows that don't fit.
  [...$('rows').children].forEach((w) => {
    const pr = problems.get(Number(w.dataset.i));
    const note = w.querySelector('.sel-note'); note.textContent = pr || ''; note.hidden = !pr;
    w.querySelector('input').classList.toggle('bad', !!pr && /name/.test(pr));
    w.querySelectorAll('input')[1].classList.toggle('bad', !!pr && /price/.test(pr));
  });
  error('fitError', problems.size ? 'Some labels don\'t fit. Fix the ones marked in red before printing.' : null);
  $('printBtn').disabled = !labels.length;
}

function scalePreviews() {
  for (const box of $('previews').children) {
    const sheet = box.firstChild;
    sheet.style.transform = `scale(${box.clientWidth / (210 * MM)})`;
  }
}

// ---------- Buttons ----------

$('signInForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  error('signInError', null);
  $('signInBtn').disabled = true; $('signInBtn').textContent = 'Signing in…';
  try {
    saveSession(await auth('password', { email: $('email').value.trim(), password: $('password').value }));
    $('password').value = '';
    await startUp();
  } catch (e) { error('signInError', e); }
  finally { $('signInBtn').disabled = false; $('signInBtn').textContent = 'Sign in'; }
});

$('signOut').addEventListener('click', async () => {
  try { if (session) await fetch(`${SUPABASE_URL}/auth/v1/logout`, { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access}` } }); } catch {}
  sessionStorage.removeItem('fl_store'); saveSession(null); store = null; screen('signInCard');
});

$('addRow').addEventListener('click', () => { rows.push(emptyRow()); drawRows(rows.length - 1); refresh(); });
$('printBtn').addEventListener('click', async () => {
  if ($('rows').querySelector('.bad') && !confirm('Some labels don\'t fit and may be cut off. Print anyway?')) return;
  // Every product gets its code before printing.
  $('printBtn').disabled = true; $('printBtn').textContent = 'Getting product codes…';
  await Promise.all(rows.map(saveProduct));
  $('printBtn').disabled = false; $('printBtn').textContent = 'Print labels';
  if (rows.some((r) => r.name.trim() && !r.code) && !confirm('Some products haven\'t got a product code yet (see the red notes). Print them without one?')) return;
  window.print();
});
$('clearBtn').addEventListener('click', () => {
  if (!confirm('Clear all the labels you\'ve typed?')) return;
  rows = [emptyRow()]; start = 0; drawRows(0); refresh();
});
window.addEventListener('resize', scalePreviews);

// Wait for the label fonts before measuring, so the fitting matches what prints.
if (document.fonts?.load) {
  Promise.all([document.fonts.load('35pt "SEL Price"', '£0123456789p'), document.fonts.load('12pt "SEL Name"', 'Aa')])
    .catch(() => {}).finally(startUp);
} else startUp();
