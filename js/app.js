// Floorlight wastage report upload page.
// Signs in with a Floorlight login (Supabase Auth), reads the PDF in the browser, sends the lines to Floorlight.
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
import { readReport, leftOut } from './report.js';

// The publishable key is meant to be public (the same one the apps use). Never put a secret key here.
const SUPABASE_URL = 'https://hffzcfzdjzncooowvajx.supabase.co';
const SUPABASE_KEY = 'sb_publishable_w1pAVOB9CDAqEQwpET9jxQ_5q5WyyRz';
const BATCH = 1500;

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => { $(id).hidden = !on; };
const money = (n) => '£' + Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const count = (n) => Number(n).toLocaleString('en-GB');
const ukDate = (d) => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

// ---- Sign-in session (kept only while this browser tab is open, as shop computers are shared) ----
let session = JSON.parse(sessionStorage.getItem('fl_session') || 'null');
let store = null, info = null, parsed = null;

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
  if (/NOT_A_WASTAGE_REPORT/.test(m)) return 'This isn\'t a Stock Adjustments & Wastage Detail Report. Check you picked the right PDF.';
  if (/NOT_A_MEMBER|NOT_ALLOWED/.test(m)) return 'This login can\'t upload for that store.';
  if (/SIGNED_OUT|refresh/i.test(m)) return 'You\'ve been signed out. Please sign in again.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Can\'t reach Floorlight. Check the internet connection and try again.';
  if (/PasswordException|password/i.test(m)) return 'This PDF is password protected. Save it without a password and try again.';
  if (/InvalidPDF|Invalid PDF/i.test(m)) return 'This file isn\'t a readable PDF.';
  return 'Something went wrong: ' + m;
}

function error(id, e) { const el = $(id); el.textContent = e ? friendly(e) : ''; el.hidden = !e; }

// ---- Screens ----
function screen(name) {
  for (const id of ['signInCard', 'storeCard', 'menuCard', 'uploadCard']) show(id, id === name);
  show('wasteFoot', name === 'uploadCard');
  show('who', name !== 'signInCard');
  $('whoText').textContent = session?.email || '';
}

async function start() {
  if (!session) return screen('signInCard');
  try {
    const stores = (await rpc('my_stores')).filter((s) => s.usable);
    if (!stores.length) { saveSession(null); screen('signInCard'); return error('signInError', new Error('This login isn\'t part of a store that can use Floorlight.')); }
    show('changeStore', stores.length > 1);
    if (stores.length === 1) return openStore(stores[0]);
    // The store picked earlier (here or on another tool page) is kept for this visit.
    const kept = stores.find((s) => s.id === sessionStorage.getItem('fl_store'));
    if (kept) return openStore(kept);
    $('storeList').replaceChildren(...stores.map((s) => {
      const b = document.createElement('button'); b.type = 'button';
      b.textContent = s.name + (s.store_number ? ` (${s.store_number})` : '');
      b.onclick = () => openStore(s); return b;
    }));
    screen('storeCard');
  } catch (e) {
    saveSession(null); screen('signInCard'); error('signInError', e);
  }
}

function openStore(s) {
  store = s;
  sessionStorage.setItem('fl_store', s.id);
  $('menuStore').textContent = s.name;
  if (location.hash === '#wastage') openWaste(); else screen('menuCard');
}

async function openWaste() {
  const s = store;
  screen('uploadCard');
  resetUpload();
  $('storeName').textContent = s.name;
  $('lastUpload').textContent = 'Loading…';
  try {
    info = await rpc('waste_upload_info', { p_store: s.id });
    $('lastUpload').textContent = info.last_day
      ? `Reports uploaded so far cover ${ukDate(info.first_day)} to ${ukDate(info.last_day)}.`
      : 'No reports uploaded yet. Start with the latest one.';
    if (info.me) $('whoText').textContent = `${info.me} · ${session.email}`;
    show('nameRow', !info.me);
    $('whoName').value = localStorage.getItem('fl_upload_name') || '';
  } catch (e) { $('lastUpload').textContent = ''; error('uploadError', e); }
}

function resetUpload() {
  parsed = null;
  $('file').value = '';
  show('drop'); show('progress', false); show('check', false); show('done', false);
  error('uploadError', null);
}

function progress(label, frac) {
  show('progress');
  $('progressLabel').textContent = label;
  $('progressFill').style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
}

async function readFile(file) {
  if (!file) return;
  resetUpload();
  show('drop', false);
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    show('drop'); return error('uploadError', new Error('Please choose the report as a PDF file.'));
  }
  try {
    progress('Opening the report…', 0);
    const data = new Uint8Array(await file.arrayBuffer());
    const r = await readReport(pdfjs, data, (done, total) => progress(`Reading page ${done} of ${total}…`, done / total));
    if (!r.lines.length) throw new Error('No lines found in this report. Check it\'s the detail report, not the summary.');
    const prefixes = info?.excludes || ['OW'];
    const keep = r.lines.filter((l) => !leftOut(l.name, prefixes));
    const days = keep.map((l) => l.day).sort();
    const waste = keep.filter((l) => l.kind === 'Wastage');
    parsed = { file: file.name, lines: keep, reasons: r.reasons, left: r.lines.length - keep.length };
    show('progress', false);

    const facts = [
      ['File', file.name],
      ['Days', days.length ? (days[0] === days[days.length - 1] ? ukDate(days[0]) : `${ukDate(days[0])} to ${ukDate(days[days.length - 1])}`) : '—'],
      ['Lines to send', count(keep.length)],
      ['Wastage', `${money(-waste.reduce((a, l) => a + l.cost, 0))} at cost · ${count(-waste.reduce((a, l) => a + l.qty, 0))} items`],
      ['Products', count(new Set(keep.map((l) => l.pcode || l.name)).size)],
    ];
    if (parsed.left) facts.push(['Left out', `${count(parsed.left)} lines (${prefixes.join(', ')} products)`]);
    fillFacts('facts', facts);
    show('check');
  } catch (e) {
    show('progress', false); show('drop'); error('uploadError', e);
  }
}

function fillFacts(id, rows) {
  $(id).replaceChildren(...rows.flatMap(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    return [dt, dd];
  }));
}

async function send() {
  if (!parsed || !store) return;
  const name = $('whoName').value.trim();
  if (name) localStorage.setItem('fl_upload_name', name);
  $('sendBtn').disabled = true; $('cancelBtn').disabled = true;
  show('check', false); error('uploadError', null);
  const total = { added: 0, already: 0, left_out: parsed.left };
  try {
    const lines = parsed.lines;
    for (let i = 0; i < lines.length; i += BATCH) {
      progress(`Sending to Floorlight… ${count(Math.min(i, lines.length))} of ${count(lines.length)}`, i / lines.length);
      const r = await rpc('waste_upload', { p_store: store.id, p_name: name, p_lines: lines.slice(i, i + BATCH),
        p_reasons: i === 0 ? parsed.reasons : [] });
      total.added += r.added; total.already += r.already; total.left_out += r.left_out;
    }
    progress('Done', 1);
    show('progress', false);
    const rows = [['New lines added', count(total.added)]];
    if (total.already) rows.push(['Already in Floorlight', `${count(total.already)} (skipped)`]);
    if (total.left_out) rows.push(['Left out', count(total.left_out)]);
    fillFacts('doneFacts', rows);
    $('done').querySelector('h2').textContent = total.added ? 'Sent to Floorlight' : 'Already uploaded: nothing new in this report';
    show('done');
    info = await rpc('waste_upload_info', { p_store: store.id }).catch(() => info);
    if (info?.last_day) $('lastUpload').textContent = `Reports uploaded so far cover ${ukDate(info.first_day)} to ${ukDate(info.last_day)}.`;
  } catch (e) {
    show('progress', false); show('check'); error('uploadError', e);
  } finally {
    $('sendBtn').disabled = false; $('cancelBtn').disabled = false;
  }
}

// ---- Events ----
$('signInForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  error('signInError', null);
  $('signInBtn').disabled = true; $('signInBtn').textContent = 'Signing in…';
  try {
    const s = await auth('password', { email: $('email').value.trim(), password: $('password').value });
    saveSession(s);
    $('password').value = '';
    await start();
  } catch (e) { error('signInError', e); }
  finally { $('signInBtn').disabled = false; $('signInBtn').textContent = 'Sign in'; }
});

$('signOut').addEventListener('click', async () => {
  try { if (session) await fetch(`${SUPABASE_URL}/auth/v1/logout`, { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access}` } }); } catch {}
  sessionStorage.removeItem('fl_store');
  saveSession(null); store = null; info = null; resetUpload(); screen('signInCard');
});

const drop = $('drop');
drop.addEventListener('click', () => $('file').click());
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); readFile(e.dataTransfer.files[0]); });
$('file').addEventListener('change', () => readFile($('file').files[0]));
$('sendBtn').addEventListener('click', send);
$('cancelBtn').addEventListener('click', resetUpload);
$('againBtn').addEventListener('click', resetUpload);

start();

$('goWaste').addEventListener('click', () => { history.pushState(null, '', '#wastage'); openWaste(); });
$('backMenu').addEventListener('click', (e) => { e.preventDefault(); history.pushState(null, '', './'); resetUpload(); screen('menuCard'); });
window.addEventListener('popstate', () => { if (!store) return; if (location.hash === '#wastage') openWaste(); else { resetUpload(); screen('menuCard'); } });
$('changeStore').addEventListener('click', () => { sessionStorage.removeItem('fl_store'); store = null; start(); });
