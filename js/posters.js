// Floorlight bus stop posters: A4 portrait, the price in a yellow box at the top and the product underneath.
// Posters are kept on this device only (localStorage); nothing is sent anywhere. Sign-in is the same as the other pages.
// The publishable key is meant to be public (the same one the apps use). Never put a secret key here.

const SUPABASE_URL = 'https://hffzcfzdjzncooowvajx.supabase.co';
const SUPABASE_KEY = 'sb_publishable_w1pAVOB9CDAqEQwpET9jxQ_5q5WyyRz';
const MM = 96 / 25.4; // CSS px in a mm
const PAGE_W = 210, PAGE_H = 297;
const SMALL_PRINT = 'Prices shown are for single product only. Subject to availability';
// Smallest the text may shrink to before a poster counts as "doesn't fit".
const MIN_PRICE_PT = 40, MIN_TOP_PT = 24, MIN_NAME_PT = 20, MIN_EXTRA_PT = 12;

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => { $(id).hidden = !on; };
let session = JSON.parse(sessionStorage.getItem('fl_session') || 'null');
let store = null;
let posters = [];  // { price, name, extra, top, ends, small, copies }
let current = 0;

// ---------- Sign-in (same as the other pages) ----------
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
  for (const id of ['signInCard', 'storeCard', 'posterCard']) show(id, id === name);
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
  $('storeName').textContent = `Bus stop posters · ${s.name}`;
  load();
  screen('posterCard');
  fillForm();
  refresh();
}

// ---------- Saved on this device ----------
const key = () => `fl_posters_${store?.id || 'x'}`;
const blank = () => ({ price: '', name: '', extra: '', top: 'ONLY', ends: '', small: SMALL_PRINT, copies: 1, frame: true });
function load() {
  try { posters = JSON.parse(localStorage.getItem(key()) || '[]'); } catch { posters = []; }
  if (!Array.isArray(posters) || !posters.length) posters = [blank()];
  current = Math.min(current, posters.length - 1);
}
function save() { try { localStorage.setItem(key(), JSON.stringify(posters)); } catch { /* full or private mode: still works this visit */ } }

// ---------- Prices ----------
/** "2.95" -> "£2.95", "2" -> "£2", "0.85" / "85p" -> "85p". Anything else ("2 for £5") is printed as typed. */
function formatPrice(raw) {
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
const endsText = (d) => d ? `Offer ends ${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '';

// ---------- Building a poster ----------
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

/** The poster as it prints: 210 x 297 mm. Text is shrunk to fit once it's on the page (see fit). */
function build(p) {
  const page = el('div', 'poster' + (p.frame === false ? '' : ' framed'));
  const inner = el('div', 'inner');
  const box = el('div', 'box');
  const top = (p.top ?? '').trim();
  if (top) box.append(el('div', 'top', top));
  box.append(el('div', 'price' + (top ? '' : ' notop'), formatPrice(p.price) || ' '));
  const text = el('div', 'text');
  text.append(el('div', 'name', (p.name || '').trim()));
  if ((p.extra || '').trim()) text.append(el('div', 'extra', p.extra.trim()));
  const foot = el('div', 'foot');
  foot.append(el('span', '', endsText(p.ends)), el('span', '', (p.small ?? '').trim()));
  inner.append(box, text, foot);
  page.append(inner);
  return page;
}

/** Shrinks a one-line element until it fits its width. Returns false if it still doesn't at the smallest size. */
const cssPt = (e) => { e.style.fontSize = ''; return Math.round(parseFloat(getComputedStyle(e).fontSize) * 0.75); };
function shrinkLine(e, minPt) {
  let pt = cssPt(e);
  e.style.fontSize = pt + 'pt';
  while (e.scrollWidth > e.clientWidth + 1 && pt > minPt) { pt -= 2; e.style.fontSize = pt + 'pt'; }
  return e.scrollWidth <= e.clientWidth + 1;
}
/** Shrinks the product name and details together until they fit the space under the box. */
function fit(page) {
  const problems = [];
  const top = page.querySelector('.top'), price = page.querySelector('.price');
  if (top && !shrinkLine(top, MIN_TOP_PT)) problems.push('the words above the price are too long');
  if (!shrinkLine(price, MIN_PRICE_PT)) problems.push('the price is too long');
  const text = page.querySelector('.text'), name = page.querySelector('.name'), extra = page.querySelector('.extra');
  let n = cssPt(name), x = extra ? cssPt(extra) : 0;
  const set = () => { name.style.fontSize = n + 'pt'; if (extra) extra.style.fontSize = x + 'pt'; };
  set();
  while ((text.scrollHeight > text.clientHeight + 1 || name.scrollWidth > name.clientWidth + 1) && n > MIN_NAME_PT) {
    n -= 2; x = Math.max(MIN_EXTRA_PT, Math.round(x - 1.2)); set();
  }
  if (text.scrollHeight > text.clientHeight + 1 || name.scrollWidth > name.clientWidth + 1) problems.push('the product text is too long');
  return problems;
}

/** Shows a poster scaled into a box (the preview, a thumbnail or the full-size view). */
function scaled(box, p) {
  const page = build(p);
  box.replaceChildren(page);
  const problems = fit(page);
  const s = box.clientWidth / (PAGE_W * MM);
  page.style.transform = `scale(${s})`;
  return problems;
}

// ---------- The form ----------
const fields = { fPrice: 'price', fName: 'name', fExtra: 'extra', fTop: 'top', fEnds: 'ends', fSmall: 'small', fCopies: 'copies' };
function fillForm() {
  const p = posters[current];
  for (const [id, k] of Object.entries(fields)) $(id).value = p[k] ?? '';
  $('fFrame').checked = p.frame !== false;
  $('removeBtn').hidden = posters.length < 2;
  $('tabs').replaceChildren(...posters.map((q, i) => {
    const b = el('button', i === current ? 'on' : '', (formatPrice(q.price) || 'New') + (q.name ? ' · ' + q.name.trim().split(/\s+/).slice(0, 2).join(' ') : ''));
    b.type = 'button'; b.role = 'tab'; b.onclick = () => { current = i; fillForm(); refresh(); };
    return b;
  }));
  $('tabs').hidden = posters.length < 2;
}
$('fFrame').addEventListener('change', () => { posters[current].frame = $('fFrame').checked; save(); refresh(); });
for (const [id, k] of Object.entries(fields)) {
  $(id).addEventListener('input', () => {
    let v = $(id).value;
    if (k === 'copies') v = Math.max(1, Math.min(20, parseInt(v, 10) || 1));
    posters[current][k] = v;
    save(); refresh();
    if (k === 'price' || k === 'name') fillTabsOnly();
  });
}
function fillTabsOnly() {
  [...$('tabs').children].forEach((b, i) => {
    const q = posters[i];
    b.textContent = (formatPrice(q.price) || 'New') + (q.name ? ' · ' + q.name.trim().split(/\s+/).slice(0, 2).join(' ') : '');
  });
}

let pending = 0;
function refresh() {
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(draw);
}
function draw() {
  const p = posters[current];
  const problems = scaled($('bigPreview'), p);
  for (const id of ['fPrice', 'fName', 'fExtra', 'fTop']) $(id).classList.remove('bad');
  if (problems.some((t) => t.includes('price'))) $('fPrice').classList.add('bad');
  if (problems.some((t) => t.includes('above'))) $('fTop').classList.add('bad');
  if (problems.some((t) => t.includes('product'))) { $('fName').classList.add('bad'); $('fExtra').classList.add('bad'); }
  error('fitError', problems.length ? `This poster doesn't fit: ${problems.join(', ')}. Make it shorter.` : null);

  const bad = new Set();
  $('thumbs').replaceChildren(...posters.map((q, i) => {
    const wrap = el('div');
    const b = el('button', 'preview' + (i === current ? ' on' : ''));
    b.type = 'button'; b.setAttribute('aria-label', `Poster ${i + 1}`);
    b.onclick = () => { current = i; fillForm(); refresh(); };
    wrap.append(b, el('div', 'cap', `${q.copies > 1 ? q.copies + ' × ' : ''}${formatPrice(q.price) || 'No price'} ${q.name || ''}`.trim()));
    requestAnimationFrame(() => { if (scaled(b, q).length) { b.classList.add('bad'); bad.add(i); } });
    return wrap;
  }));
  const pages = posters.reduce((n, q) => n + (ready(q) ? Number(q.copies) || 1 : 0), 0);
  const skipped = posters.filter((q) => !ready(q)).length;
  $('summary').textContent = `${pages} A4 page${pages === 1 ? '' : 's'} to print` +
    (skipped ? `. ${skipped} poster${skipped === 1 ? ' has' : 's have'} no price or product yet and won't print.` : '.');
  $('printBtn').disabled = !pages;
}
const ready = (q) => (q.price || '').trim() && (q.name || '').trim();

// ---------- Buttons ----------
$('addBtn').addEventListener('click', () => {
  const last = posters[current];
  posters.push({ ...blank(), top: last.top ?? 'ONLY', ends: last.ends || '', small: last.small ?? SMALL_PRINT, frame: last.frame !== false });
  current = posters.length - 1;
  save(); fillForm(); refresh();
  $('fPrice').focus();
});
$('removeBtn').addEventListener('click', () => {
  if (posters.length < 2) return;
  const p = posters[current];
  if ((p.price || p.name) && !confirm(`Remove the poster for ${p.name || formatPrice(p.price)}?`)) return;
  posters.splice(current, 1);
  current = Math.max(0, current - 1);
  save(); fillForm(); refresh();
});
$('bigPreview').addEventListener('click', () => {
  const z = $('zoomPage');
  const h = Math.min(window.innerHeight - 70, (window.innerWidth - 24) * PAGE_H / PAGE_W);
  z.style.height = h + 'px'; z.style.width = (h * PAGE_W / PAGE_H) + 'px';
  show('zoom');
  scaled(z, posters[current]);
});
$('zoom').addEventListener('click', () => show('zoom', false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') show('zoom', false); });
window.addEventListener('resize', refresh);

// Pre-printed paper (the border and yellow box already on it): remembered on this device.
$('fPreprinted').checked = localStorage.getItem('posters.preprinted') !== 'no';
$('fPreprinted').addEventListener('change', () => {
  try { localStorage.setItem('posters.preprinted', $('fPreprinted').checked ? 'yes' : 'no'); } catch { /* private mode */ }
});

$('printBtn').addEventListener('click', () => {
  const list = posters.filter(ready);
  if (!list.length) return;
  const problems = [];
  const holder = $('print');
  holder.replaceChildren();
  // Built and fitted in the print area itself (shown off-screen for a moment so it can be measured),
  // with any copies straight after their poster.
  holder.style.cssText = 'display:block;position:absolute;left:-10000px;top:0';
  for (const q of list) {
    const page = build(q);
    holder.append(page);
    if (fit(page).length) problems.push(q.name || formatPrice(q.price));
    for (let c = 1; c < (Number(q.copies) || 1); c++) holder.append(page.cloneNode(true));
  }
  holder.style.cssText = '';
  holder.classList.toggle('preprinted', $('fPreprinted').checked);
  if (problems.length && !confirm(`These posters don't fit and some text will be cut off: ${problems.join(', ')}. Print anyway?`)) return;
  window.print();
});

$('signInForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  error('signInError', null);
  $('signInBtn').disabled = true;
  try {
    saveSession(await auth('password', { email: $('email').value.trim(), password: $('password').value }));
    $('password').value = '';
    await startUp();
  } catch (e) { error('signInError', e); }
  finally { $('signInBtn').disabled = false; }
});
$('signOut').addEventListener('click', () => { saveSession(null); sessionStorage.removeItem('fl_store'); store = null; screen('signInCard'); });

// Wait for the poster fonts before measuring, so the fitting matches what prints.
Promise.all([document.fonts.load("96pt 'Poster Price'"), document.fonts.load("700 36pt 'Poster Text'")]).catch(() => {}).finally(startUp);
