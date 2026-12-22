// Floorlight promo book upload page.
// Reads the promo book PDF in the browser and sends each page's text (with positions) and a small picture of it.
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
import { readPromoBook, planTasks, shortDay } from './promo-book.js?v=20261222d';

// The publishable key is meant to be public (the same one the apps use). Never put a secret key here.
const SUPABASE_URL = 'https://hffzcfzdjzncooowvajx.supabase.co';
const SUPABASE_KEY = 'sb_publishable_w1pAVOB9CDAqEQwpET9jxQ_5q5WyyRz';
const PICTURE_WIDTH = 900;

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => { $(id).hidden = !on; };
const count = (n) => Number(n).toLocaleString('en-GB');

let session = JSON.parse(sessionStorage.getItem('fl_session') || 'null');
let store = null, busy = false, book = null, settings = null, canManage = true;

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

/** Retries a call a few times, waiting longer each time, for patchy shop Wi-Fi. */
async function retry(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= 3 || /NOT_A_MEMBER|BAD_/.test(String(e.message))) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

function friendly(e) {
  const m = String(e && e.message || e);
  if (/invalid login credentials|invalid_credentials/i.test(m) || e?.code === 'invalid_credentials') return 'That email or password is wrong.';
  if (/email not confirmed/i.test(m)) return 'This login hasn\'t been confirmed yet. Check the email inbox for the link.';
  if (/NOT_A_MEMBER|NOT_ALLOWED/.test(m)) return 'This login can\'t upload for that store.';
  if (/NO_TEXT/.test(m)) return 'This PDF is only pictures of the pages, with no text the reader can use. Please use the promo book PDF as it was sent to you, not a scan or a photo.';
  if (/NO_PARTS/.test(m)) return 'This doesn\'t look like a promo book: no promotion parts or change dates were found in it.';
  if (/SIGNED_OUT|refresh/i.test(m)) return 'You\'ve been signed out. Please sign in again.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Can\'t reach Floorlight. Check the internet connection and try again.';
  if (/PasswordException|password/i.test(m)) return 'This PDF is password protected. Save it without a password and try again.';
  if (/InvalidPDF|Invalid PDF/i.test(m)) return 'This file isn\'t a readable PDF.';
  return 'Something went wrong: ' + m;
}

function error(id, e) { const el = $(id); el.textContent = e ? friendly(e) : ''; el.hidden = !e; }

function screen(name) {
  for (const id of ['signInCard', 'storeCard', 'uploadCard']) show(id, id === name);
  show('who', name !== 'signInCard');
  $('whoText').textContent = session?.email || '';
}

async function start() {
  if (!session) return screen('signInCard');
  try {
    const stores = (await rpc('my_stores')).filter((s) => s.usable);
    if (!stores.length) { saveSession(null); screen('signInCard'); return error('signInError', new Error('This login isn\'t part of a store that can use Floorlight.')); }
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

function openStore(s) { store = s; sessionStorage.setItem('fl_store', s.id); screen('uploadCard'); reset(); $('storeName').textContent = `Promo book · ${s.name}`; }

function reset() {
  if (book?.pdf) book.pdf.destroy();
  book = null;
  $('file').value = '';
  show('drop'); show('progress', false); show('preview', false); show('done', false); error('uploadError', null); error('sendError', null);
}

function progress(label, frac) {
  show('progress');
  $('progressLabel').textContent = label;
  $('progressFill').style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
}

const r1 = (n) => Math.round(n * 10) / 10;

/** Text pieces of a page as [x, y, width, height, text], in PDF points with y from the bottom. */
async function pageItems(page) {
  const tc = await page.getTextContent();
  return tc.items.filter((it) => it.str && it.str.trim())
    .map((it) => [r1(it.transform[4]), r1(it.transform[5]), r1(it.width || 0), r1(it.height || Math.abs(it.transform[3]) || 0), it.str]);
}

/** A JPEG of part of a page. box is in PDF points: x1..x2 across, y1 (top) down to y2, y from the bottom. */
async function picture(pdf, pageNo, box) {
  const page = await pdf.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  const w = Math.max(20, box.x2 - box.x1), h = Math.max(20, box.y1 - box.y2);
  const scale = Math.min(3, PICTURE_WIDTH / w);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(-box.x1 * scale, -(base.height - box.y1) * scale);
  await page.render({ canvasContext: ctx, viewport }).promise;
  let q = 0.75, url = canvas.toDataURL('image/jpeg', q);
  while (url.length > 650000 && q > 0.3) { q -= 0.15; url = canvas.toDataURL('image/jpeg', q); }
  canvas.width = canvas.height = 0;
  page.cleanup();
  return url.length > 650000 ? null : url;
}

async function readFile(file) {
  if (!file || busy) return;
  reset();
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return error('uploadError', new Error('Please choose the promo book as a PDF file.'));
  busy = true; show('drop', false);
  try {
    progress('Opening the promo book…', 0);
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      progress(`Reading page ${i} of ${pdf.numPages}…`, (i - 1) / pdf.numPages);
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      pages.push({ page: i, width: r1(vp.width), height: r1(vp.height), items: await pageItems(page) });
      page.cleanup();
    }
    if (pages.reduce((n, p) => n + p.items.length, 0) < pages.length * 5) throw new Error('NO_TEXT');
    const plan = readPromoBook(pages);
    if (!plan.parts.length) throw new Error('NO_PARTS');
    settings = await rpc('promo_settings', { p_store: store.id }).catch(() => null) || { skip: [], setup_day: 2, aisle_fins: false, stack_size: '' };
    book = { file, pdf, pages, plan };
    show('progress', false);
    fillSettings();
    preview();
    show('preview');
  } catch (e) {
    show('progress', false); show('drop'); error('uploadError', e);
  } finally { busy = false; }
}

// ---- Preview ----
function locations() {
  const p = book.plan, out = new Set();
  for (const d of p.displays) out.add(d.where);
  for (const f of p.floorStacks) if (!/floor stack/i.test(f.kind)) out.add(f.kind);
  if (p.displays.some((d) => /^Dump Bin/i.test(d.where)) || settings.skip.includes('Dump Bin')) out.add('Dump Bin');
  for (const s of settings.skip) out.add(s);
  return [...out].filter((w) => !/^Dump Bin \d/.test(w)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

function fillSettings() {
  $('setSize').value = settings.stack_size || '';
  $('setFins').checked = !!settings.aisle_fins;
  $('setSkip').replaceChildren(...locations().map((w) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'chip' + (settings.skip.includes(w) ? ' off' : '');
    b.textContent = w; b.title = settings.skip.includes(w) ? 'Not used: tap to use it' : 'Used: tap if the store doesn\'t use it';
    b.onclick = () => {
      settings.skip = settings.skip.includes(w) ? settings.skip.filter((x) => x !== w) : [...settings.skip, w];
      fillSettings(); preview();
    };
    return b;
  }));
}

for (const [id, key, get] of [['setSize', 'stack_size', (el) => el.value], ['setFins', 'aisle_fins', (el) => el.checked]]) {
  document.getElementById(id).addEventListener('change', (ev) => { if (settings) { settings[key] = get(ev.target); preview(); } });
}

function preview() {
  const p = book.plan;
  book.out = planTasks(p, settings);
  const t = book.out.tasks;
  $('pvTitle').textContent = `Check before sending: ${p.name}`;
  const facts = [['File', book.file.name], ['Changes', p.parts.map((x) => `${x.code} ${shortDay(x.live)}`).join(' · ')],
    ['Runs', `${shortDay(p.first)} to ${shortDay(p.last)}`], ['Tasks', `${count(t.length)} on ${count(new Set(t.map((x) => x.day)).size)} days`],
    ['One-week specials', count(p.specials.filter((s) => !settings.skip.some((k) => s.where.startsWith(k))).length)],
    ['Pictures from the book', count(book.out.pictures.length)]];
  $('pvFacts').replaceChildren(...facts.flatMap(([k, v]) => { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; return [dt, dd]; }));
  const byDay = {};
  for (const x of t) (byDay[x.day] ||= []).push(x);
  $('pvDays').replaceChildren(...Object.entries(byDay).map(([day, xs]) => {
    const box = document.createElement('div'); box.className = 'day';
    const h = document.createElement('b'); h.textContent = shortDay(day); box.append(h);
    for (const x of xs) {
      const r = document.createElement('div'); r.className = 'task';
      const sl = document.createElement('span'); sl.className = 'slot ' + x.slot; sl.textContent = x.slot === 'morning' ? 'Morning' : x.slot === 'evening' ? 'Before close' : 'Day';
      const tt = document.createElement('span'); tt.textContent = x.title;
      const sub = document.createElement('div'); sub.className = 'sub'; sub.textContent = x.subtitle;
      r.append(sl, tt, sub); box.append(r);
    }
    return box;
  }));
}

async function send() {
  if (!book || busy) return;
  busy = true; $('sendBtn').disabled = true; $('cancelBtn').disabled = true; error('sendError', null);
  try {
    const p = book.plan;
    progress('Saving the store\'s settings…', 0);
    try {
      settings = await rpc('promo_settings_set', { p_store: store.id, p_staff: null, p_skip: settings.skip, p_setup_day: settings.setup_day,
        p_aisle_fins: !!settings.aisle_fins, p_stack_size: settings.stack_size || '' });
    } catch (e) { if (!/NOT_A_MANAGER/.test(e.message)) throw e; canManage = false; }
    progress('Sending the tasks…', 0.05);
    const parts = p.parts.map((x) => ({ code: x.code, name: x.name, live: x.live, ends: x.ends, sections: x.sections.map((s) => s.name) }));
    const saved = await retry(() => rpc('promo_plan_save', { p_store: store.id, p_name: p.name, p_first: p.first, p_last: p.last, p_parts: parts,
      p_file: book.file.name, p_sent_by: session.email, p_tasks: book.out.tasks }));
    const pics = book.out.pictures;
    let sentPics = 0;
    for (let i = 0; i < pics.length; i++) {
      progress(`Sending pictures from the book… ${i + 1} of ${pics.length}`, 0.1 + 0.75 * i / pics.length);
      const url = await picture(book.pdf, pics[i].page, pics[i].box);
      if (!url) continue;
      await retry(() => rpc('promo_picture_save', { p_store: store.id, p_plan: saved.plan, p_key: pics[i].key, p_image: url }));
      sentPics++;
    }
    // The text of each page, so Floorlight can keep the reader up to date with the book's layout.
    try {
      const inbox = await rpc('promo_book_begin', { p_store: store.id, p_file: book.file.name, p_pages: book.pages.length, p_size: book.file.size });
      for (const pg of book.pages) {
        progress(`Sending the text of each page… ${pg.page} of ${book.pages.length}`, 0.85 + 0.15 * pg.page / book.pages.length);
        await retry(() => rpc('promo_book_page', { p_book: inbox, p_page: pg.page, p_width: pg.width, p_height: pg.height, p_items: pg.items, p_image: null }));
      }
      await rpc('promo_book_finish', { p_book: inbox });
    } catch { /* not needed for the tasks */ }
    show('progress', false); show('preview', false);
    const rows = [['Book', `${p.name} · ${book.file.name}`], ['Tasks added', count(saved.tasks)], ['Pictures', count(sentPics)]];
    if (saved.replaced) rows.push(['Replaced', 'the copy sent before (anything already ticked off is kept)']);
    if (!canManage) rows.push(['Settings', 'not saved: only a manager login can change them']);
    $('doneFacts').replaceChildren(...rows.flatMap(([k, v]) => { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; return [dt, dd]; }));
    show('done');
  } catch (e) {
    show('progress', false); error('sendError', e);
  } finally { busy = false; $('sendBtn').disabled = false; $('cancelBtn').disabled = false; }
}

$('signInForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  error('signInError', null);
  $('signInBtn').disabled = true; $('signInBtn').textContent = 'Signing in…';
  try {
    saveSession(await auth('password', { email: $('email').value.trim(), password: $('password').value }));
    $('password').value = '';
    await start();
  } catch (e) { error('signInError', e); }
  finally { $('signInBtn').disabled = false; $('signInBtn').textContent = 'Sign in'; }
});

$('signOut').addEventListener('click', async () => {
  if (busy) return;
  try { if (session) await fetch(`${SUPABASE_URL}/auth/v1/logout`, { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access}` } }); } catch {}
  sessionStorage.removeItem('fl_store'); saveSession(null); store = null; reset(); screen('signInCard');
});

window.addEventListener('beforeunload', (e) => { if (busy) { e.preventDefault(); e.returnValue = ''; } });

const drop = $('drop');
drop.addEventListener('click', () => $('file').click());
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); readFile(e.dataTransfer.files[0]); });
$('file').addEventListener('change', () => readFile($('file').files[0]));
$('againBtn').addEventListener('click', reset);
$('sendBtn').addEventListener('click', send);
$('cancelBtn').addEventListener('click', reset);

start();
