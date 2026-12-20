// Floorlight promo book upload page.
// Reads the promo book PDF in the browser and sends each page's text (with positions) and a small picture of it.
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';

// The publishable key is meant to be public (the same one the apps use). Never put a secret key here.
const SUPABASE_URL = 'https://hffzcfzdjzncooowvajx.supabase.co';
const SUPABASE_KEY = 'sb_publishable_w1pAVOB9CDAqEQwpET9jxQ_5q5WyyRz';
const IMAGE_WIDTH = 800;

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => { $(id).hidden = !on; };
const count = (n) => Number(n).toLocaleString('en-GB');

let session = JSON.parse(sessionStorage.getItem('fl_session') || 'null');
let store = null, busy = false;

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
    $('storeList').replaceChildren(...stores.map((s) => {
      const b = document.createElement('button'); b.type = 'button';
      b.textContent = s.name + (s.store_number ? ` (${s.store_number})` : '');
      b.onclick = () => openStore(s); return b;
    }));
    screen('storeCard');
  } catch (e) { saveSession(null); screen('signInCard'); error('signInError', e); }
}

function openStore(s) { store = s; screen('uploadCard'); reset(); $('storeName').textContent = `Promo book · ${s.name}`; }

function reset() {
  $('file').value = '';
  show('drop'); show('progress', false); show('done', false); error('uploadError', null);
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

/** A small JPEG of the page, so Floorlight can see the layout. */
async function pageImage(page) {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(2, IMAGE_WIDTH / base.width) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  let q = 0.6, url = canvas.toDataURL('image/jpeg', q);
  while (url.length > 580000 && q > 0.2) { q -= 0.15; url = canvas.toDataURL('image/jpeg', q); }
  canvas.width = canvas.height = 0;
  return url.length > 580000 ? null : url;
}

async function readFile(file) {
  if (!file || busy) return;
  reset();
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return error('uploadError', new Error('Please choose the promo book as a PDF file.'));
  busy = true; show('drop', false);
  let pdf = null;
  try {
    progress('Opening the promo book…', 0);
    pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const n = pdf.numPages;
    const book = await retry(() => rpc('promo_book_begin', { p_store: store.id, p_file: file.name, p_pages: n, p_size: file.size }));
    let words = 0;
    for (let i = 1; i <= n; i++) {
      progress(`Reading and sending page ${i} of ${n}…`, (i - 1) / n);
      const page = await pdf.getPage(i);
      const items = await pageItems(page);
      const image = await pageImage(page);
      const vp = page.getViewport({ scale: 1 });
      words += items.length;
      await retry(() => rpc('promo_book_page', { p_book: book, p_page: i, p_width: r1(vp.width), p_height: r1(vp.height), p_items: items, p_image: image }));
      page.cleanup();
    }
    const res = await retry(() => rpc('promo_book_finish', { p_book: book }));
    show('progress', false);
    const rows = [['File', file.name], ['Pages sent', `${count(res.received)} of ${count(res.pages)}`], ['Text pieces', count(words)]];
    $('doneFacts').replaceChildren(...rows.flatMap(([k, v]) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v; return [dt, dd];
    }));
    $('done').querySelector('h2').textContent = res.complete ? 'Sent to Floorlight' : 'Some pages didn\'t send. Please try again.';
    if (!words) $('done').querySelector('h2').textContent = 'Sent, but no text was found (the book may be scanned pictures)';
    show('done');
  } catch (e) {
    show('progress', false); show('drop'); error('uploadError', e);
  } finally { busy = false; if (pdf) pdf.destroy(); }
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
  saveSession(null); store = null; reset(); screen('signInCard');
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

start();
