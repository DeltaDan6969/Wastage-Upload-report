// Floorlight reports: the cleaning log and temperature checks from the app, for a fortnight, a month or chosen dates.
// Read straight from Floorlight (nothing to upload); print or save as PDF from the browser.
// The publishable key is meant to be public (the same one the apps use). Never put a secret key here.

const SUPABASE_URL = 'https://hffzcfzdjzncooowvajx.supabase.co';
const SUPABASE_KEY = 'sb_publishable_w1pAVOB9CDAqEQwpET9jxQ_5q5WyyRz';
// Fortnights run Monday to Sunday, counted from this Monday.
const FORTNIGHT_START = '2026-12-14';

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => { $(id).hidden = !on; };
let session = JSON.parse(sessionStorage.getItem('fl_session') || 'null');
let store = null;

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
  if (/BAD_RANGE/.test(m)) return 'Choose a date range of up to a year, with the start before the end.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Can\'t reach Floorlight. Check the internet connection and try again.';
  return 'Something went wrong: ' + m;
}
function error(id, e) { const el = $(id); el.textContent = e ? (typeof e === 'string' ? e : friendly(e)) : ''; el.hidden = !e; }
function screen(name) {
  for (const id of ['signInCard', 'storeCard', 'pickCard', 'reportCard']) show(id, id === name);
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

// ---------- Dates (all as yyyy-mm-dd, worked out in UTC so clocks changing can't shift a day) ----------
const iso = (d) => d.toISOString().slice(0, 10);
const parse = (s) => new Date(s + 'T00:00:00Z');
const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
function today() {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}
const fmt = (s, o) => parse(s).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
const dayShort = (s) => fmt(s, { weekday: 'short', day: 'numeric', month: 'short' });
const dayLong = (s) => fmt(s, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const time = (at) => at ? new Date(at).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }) : '';
const ukDay = (at) => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(at));
  const g = (t) => p.find((x) => x.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};

function openStore(s) {
  store = s;
  sessionStorage.setItem('fl_store', s.id);
  $('storeName').textContent = `Reports · ${s.name}`;
  const t = today();
  // Fortnights: the current one first, then the 11 before it.
  const n = Math.floor((parse(t) - parse(FORTNIGHT_START)) / 86400000 / 14);
  const list = [];
  for (let i = n; i >= Math.max(0, n - 11); i--) {
    const from = addDays(FORTNIGHT_START, i * 14), to = addDays(from, 13);
    list.push({ from, to: to > t ? t : to, label: `${fmt(from, { day: 'numeric', month: 'short' })} – ${fmt(to, { day: 'numeric', month: 'short', year: 'numeric' })}`,
      note: to > t ? 'This fortnight, so far' : 'Ready', current: to > t });
  }
  $('fortnights').replaceChildren(...list.map(button));
  // Months: this month so far and the 5 before.
  const months = [];
  for (let i = 0; i < 6; i++) {
    const d = parse(t.slice(0, 8) + '01'); d.setUTCMonth(d.getUTCMonth() - i);
    const from = iso(d); const e = new Date(d); e.setUTCMonth(e.getUTCMonth() + 1); e.setUTCDate(0);
    const to = iso(e);
    months.push({ from, to: to > t ? t : to, label: fmt(from, { month: 'long', year: 'numeric' }), note: i === 0 ? 'This month, so far' : 'Whole month', current: i === 0 });
  }
  $('months').replaceChildren(...months.map(button));
  $('from').value = addDays(t, -13); $('to').value = t; $('from').max = t; $('to').max = t;
  error('pickError', null);
  screen('pickCard');
}

function button(r) {
  const b = document.createElement('button'); b.type = 'button';
  if (r.current) b.className = 'current';
  const strong = document.createElement('b'); strong.textContent = r.label;
  const small = document.createElement('small'); small.textContent = r.note;
  b.append(strong, small);
  b.onclick = () => view(r.from, r.to);
  return b;
}

// ---------- The report ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const ordinal = (n) => n + ((n % 100 >= 11 && n % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'));
const freqLabel = (j) => j.freq === 'weekly' ? `Weekly, ${WEEKDAYS[(j.weekday || 1) - 1]}s` : j.freq === 'monthly' ? `Monthly, from the ${ordinal(j.monthday || 1)}` : 'Daily';
const temp = (v) => v == null ? '–' : `${Number.isInteger(+v) ? +v : (+v).toFixed(1)}°C`;

async function view(from, to) {
  const withClean = $('withClean').checked, withTemps = $('withTemps').checked;
  if (!withClean && !withTemps) return error('pickError', 'Tick the cleaning log, temperature checks or both.');
  if (!from || !to || from > to) return error('pickError', 'Choose a start date before the end date.');
  error('pickError', null);
  $('report').innerHTML = '<p class="muted">Loading…</p>';
  screen('reportCard');
  try {
    const args = { p_store: store.id, p_from: from, p_to: to };
    const [clean, temps] = await Promise.all([withClean ? rpc('cleaning_report', args) : null, withTemps ? rpc('temp_report', args) : null]);
    $('report').innerHTML = render(clean, temps, from, to);
    document.title = `Floorlight ${withClean && withTemps ? 'checks' : withClean ? 'cleaning log' : 'temperatures'} ${from} to ${to}`;
  } catch (e) { $('report').innerHTML = `<p class="error">${esc(friendly(e))}</p>`; }
}

function render(clean, temps, from, to) {
  const t = today();
  const title = clean && temps ? 'Cleaning log and temperature checks' : clean ? 'Cleaning log' : 'Temperature checks';
  let h = `<div class="band"></div><h1>${title}</h1><p class="sub">${esc(store.name)} · ${dayLong(from)} to ${dayLong(to)}</p>`;
  if (clean) {
    const jobs = clean.jobs || [];
    const done = jobs.reduce((n, j) => n + (j.periods || []).filter((p) => p.signed).length, 0);
    const missed = jobs.reduce((n, j) => n + (j.periods || []).filter((p) => !p.signed && p.end < t).length, 0);
    h += `<h2>Cleaning log</h2><p class="sum ${missed ? 'bad' : 'good'}">${done} signed off, ${missed ? `${missed} missed` : 'none missed'}</p>`;
    if (!jobs.length) h += '<p class="empty">No cleaning jobs in this period.</p>';
    else {
      h += '<table><thead><tr><th style="width:24%">Due</th><th style="width:34%">Signed off by</th><th style="width:14%">Time</th><th>Note</th></tr></thead><tbody>';
      for (const j of jobs) {
        h += `<tr class="job"><td colspan="4">${esc(j.name)}<span>${esc([j.area, freqLabel(j)].filter(Boolean).join(' · '))}${j.removed ? ' · removed' : ''}</span></td></tr>`;
        if (!(j.periods || []).length) h += '<tr><td colspan="4" class="grey">Nothing due yet.</td></tr>';
        for (const p of j.periods || []) {
          const when = p.start === p.end || j.freq === 'daily' ? dayShort(p.start) : `${dayShort(p.start)} to ${dayShort(p.end)}`;
          if (p.signed) {
            const d = ukDay(p.signed.at);
            h += `<tr><td>${when}</td><td>${esc(p.signed.by)}</td><td>${time(p.signed.at)}${p.start !== p.end ? `, ${dayShort(d)}` : ''}</td><td>${esc(p.signed.note || '')}</td></tr>`;
          } else if (p.end < t) h += `<tr><td>${when}</td><td class="no">Not done</td><td></td><td></td></tr>`;
          else h += `<tr><td>${when}</td><td class="todo">Still to do</td><td></td><td></td></tr>`;
        }
      }
      h += '</tbody></table>';
    }
  }
  if (temps) {
    const logs = temps.logs || [];
    const fails = logs.reduce((n, l) => n + (l.items || []).filter((i) => !i.pass).length, 0);
    h += `<h2>Temperature checks</h2><p class="sum ${fails ? 'bad' : 'good'}">${logs.length} check${logs.length === 1 ? '' : 's'}, ${fails ? `${fails} reading${fails === 1 ? '' : 's'} below the limit` : 'all readings passed'}</p>`;
    if (!logs.length) h += '<p class="empty">No temperature checks in this period.</p>';
    else {
      h += '<table><thead><tr><th style="width:28%">Product</th><th>Core</th><th>T1 probe</th><th>Result</th><th>Note</th></tr></thead><tbody>';
      for (const l of logs) {
        h += `<tr class="job"><td colspan="5">${dayShort(l.day)} ${time(l.at)} · ${esc(l.oven || 'Oven')} ${temp(l.oven_temp)}<span>Checked by ${esc(l.by || '–')}</span></td></tr>`;
        for (const i of l.items || []) {
          h += `<tr><td>${esc(i.name)}</td><td>${temp(i.core)} <span class="grey">(min ${temp(i.core_min)})</span></td><td>${temp(i.t1)} <span class="grey">(min ${temp(i.t1_min)})</span></td>` +
               `<td class="${i.pass ? 'pass' : 'fail'}">${i.pass ? 'Pass' : 'FAIL'}</td><td>${esc(i.note || '')}</td></tr>`;
        }
        if (l.notes) h += `<tr><td colspan="5" class="grey">Note: ${esc(l.notes)}</td></tr>`;
      }
      h += '</tbody></table>';
    }
  }
  h += '<div class="signs"><div>Checked by (name and signature)</div><div>Date</div></div>';
  return h;
}

// ---------- Buttons ----------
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
$('rangeBtn').addEventListener('click', () => view($('from').value, $('to').value));
$('backBtn').addEventListener('click', () => screen('pickCard'));
$('printBtn').addEventListener('click', () => window.print());

startUp();
