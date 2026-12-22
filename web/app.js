// Static admin UI. Talks to the Worker admin API; holds no secrets.
// API base comes from config.js (window.LOSSLESS_API_BASE), '' = same origin.
const API = (window.LOSSLESS_API_BASE || '').replace(/\/$/, '');
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/&<>"'/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
// Bearer session token: browsers may refuse the cross-site cookie when
// the UI is hosted on a different origin (e.g. Pages) than the Worker.
const sessionKey = 'lossless_admin_session';
const getToken = () => { try { return localStorage.getItem(sessionKey) || ''; } catch { return ''; } };
const setToken = t => { try { t ? localStorage.setItem(sessionKey, t) : localStorage.removeItem(sessionKey); } catch {} };
function sessionExpired() { setToken(''); setStatus(false, 'Session expired'); show('login'); }
// theme: dark default, `t` key toggles (same as portfolio); no button
function toggleTheme() {
  const light = document.documentElement.getAttribute('data-theme') !== 'light';
  if (light) document.documentElement.setAttribute('data-theme', 'light');
  else document.documentElement.removeAttribute('data-theme');
  try { localStorage.setItem('theme', light ? 'light' : 'dark'); } catch {}
}
document.addEventListener('keydown', ev => {
  if (ev.key.toLowerCase() !== 't') return;
  if (!$('confirmModal').hidden) return;
  const tag = (ev.target && ev.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ev.target.isContentEditable) return;
  toggleTheme();
});
async function api(path, init = {}) {
  const token = getToken();
  return fetch(API + path, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(init.headers || {}) } });
}
const linkBase = () => API || location.origin;
const manifestLink = t => linkBase() + '/api/v1/token/' + t + '/manifest.json';
let expiryTimer = null;
function hexRgb(hex) {
  const n = parseInt(hex.trim().slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function startExpiryCountdown(expiresAt) {
  if (expiryTimer) clearInterval(expiryTimer);
  const el = $('expTimer');
  const css = getComputedStyle(document.documentElement);
  const stops = ['--danger', '--warn', '--ok'].map(v => hexRgb(css.getPropertyValue(v) || '#888888'));
  const lerp = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const tick = () => {
    const left = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
    const m = Math.floor(left / 60), s = String(left % 60).padStart(2, '0');
    if (el) {
      el.textContent = `${m}:${s}`;
      const t = Math.min(1, left / 900); // 15 min window: green -> amber -> red
      const rgb = t > 0.5 ? lerp(stops[1], stops[2], (t - 0.5) * 2) : lerp(stops[0], stops[1], t * 2);
      el.style.color = `rgb(${rgb.join(',')})`;
    }
    if (left <= 0 && expiryTimer) { clearInterval(expiryTimer); expiryTimer = null; }
  };
  tick();
  expiryTimer = setInterval(tick, 1000);
}
function show(which) {
  $('loginView').hidden = which !== 'login';
  $('adminView').hidden = which !== 'admin';
}
function showView(v) {
  $('generateView').hidden = v !== 'generate';
  $('manageView').hidden = v !== 'manage';
  $('navGenerate').classList.toggle('active', v === 'generate');
  $('navManage').classList.toggle('active', v === 'manage');
  if (v === 'manage') load();
}
$('navGenerate').onclick = () => showView('generate');
$('navManage').onclick = () => showView('manage');
let tokenRows = [];
let sortMode = 0;   // 0 newest, 1 oldest, 2 A-Z, 3 Z-A
let filterMode = 0; // 0 all, 1 active, 2 pending, 3 expired
const SORTS = ['Newest first', 'Oldest first', 'A-Z', 'Z-A'];
const FILTERS = ['All', 'Active', 'Pending', 'Expired'];
function visibleRows() {
  const q = $('searchInput').value.trim().toLowerCase();
  let rows = tokenRows.filter(t => !q || String(t.username || '').toLowerCase().includes(q));
  if (filterMode) rows = rows.filter(t => (t.status || 'active') === FILTERS[filterMode].toLowerCase());
  const byDate = (a, b) => (Date.parse(a.createdAt || 0) || 0) - (Date.parse(b.createdAt || 0) || 0);
  return [...rows].sort((a, b) => {
    if (sortMode === 0) return byDate(b, a);
    if (sortMode === 1) return byDate(a, b);
    const la = String(a.username || ''), lb = String(b.username || '');
    return sortMode === 2 ? la.localeCompare(lb) : lb.localeCompare(la);
  });
}
$('searchInput').addEventListener('input', () => renderTokens());
function closeMenus() {
  for (const id of ['filterMenu', 'sortMenu']) $(id).hidden = true;
  $('filterBtn').setAttribute('aria-expanded', 'false');
  $('sortBtn').setAttribute('aria-expanded', 'false');
}
function toggleMenu(btnId, menuId) {
  const menu = $(menuId);
  const willOpen = menu.hidden;
  closeMenus();
  menu.hidden = !willOpen;
  $(btnId).setAttribute('aria-expanded', String(willOpen));
}
$('sortBtn').onclick = e => { e.stopPropagation(); toggleMenu('sortBtn', 'sortMenu'); };
$('filterBtn').onclick = e => { e.stopPropagation(); toggleMenu('filterBtn', 'filterMenu'); };
document.addEventListener('click', e => { if (!e.target.closest('.menu-wrap')) closeMenus(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenus(); });
document.querySelectorAll('#sortMenu button').forEach(b => b.onclick = () => {
  sortMode = +b.dataset.sort;
  document.querySelectorAll('#sortMenu button').forEach(x => x.classList.toggle('sel', x === b));
  $('sortBtn').title = 'Sort: ' + SORTS[sortMode];
  $('sortBtn').classList.toggle('active', sortMode > 0);
  closeMenus();
  renderTokens();
});
document.querySelectorAll('#filterMenu button').forEach(b => b.onclick = () => {
  filterMode = +b.dataset.filter;
  document.querySelectorAll('#filterMenu button').forEach(x => x.classList.toggle('sel', x === b));
  $('filterBtn').title = 'Filter: ' + FILTERS[filterMode];
  $('filterBtn').classList.toggle('active', filterMode > 0);
  closeMenus();
  renderTokens();
});
$('refreshBtn').onclick = async () => {
  const btn = $('refreshBtn');
  btn.disabled = true;
  btn.textContent = 'Refreshing…';
  try { await load(); } finally { btn.disabled = false; btn.textContent = 'Refresh'; }
};
function setStatus(ok, text) {
  const pill = $('apiStatus');
  pill.className = 'status ' + (ok ? 'on' : 'off');
  $('apiStatusText').textContent = text;
}
// themed replacement for window.confirm: Esc/backdrop/Cancel resolve
// false; focus is trapped between the two buttons while open.
let confirmResolve = null;
let confirmReturnFocus = null;
function closeConfirm(result) {
  if (!confirmResolve) return;
  const resolve = confirmResolve;
  confirmResolve = null;
  $('confirmModal').hidden = true;
  if (confirmReturnFocus) confirmReturnFocus.focus();
  confirmReturnFocus = null;
  resolve(result);
}
function askConfirm(title, desc, okLabel, returnFocusEl) {
  return new Promise(resolve => {
    confirmResolve = resolve;
    confirmReturnFocus = returnFocusEl || document.activeElement;
    $('confirmTitle').textContent = title;
    $('confirmDesc').textContent = desc;
    $('confirmOk').textContent = okLabel;
    $('confirmModal').hidden = false;
    $('confirmCancel').focus();
  });
}
$('confirmCancel').onclick = () => closeConfirm(false);
$('confirmOk').onclick = () => closeConfirm(true);
$('confirmModal').addEventListener('click', ev => { if (ev.target === $('confirmModal')) closeConfirm(false); });
document.addEventListener('keydown', ev => {
  if ($('confirmModal').hidden) return;
  const btns = [$('confirmCancel'), $('confirmOk')];
  if (ev.key === 'Escape') { ev.preventDefault(); closeConfirm(false); }
  else if (ev.key === 'Tab') {
    const idx = btns.indexOf(document.activeElement);
    ev.preventDefault();
    btns[(idx + (ev.shiftKey ? btns.length - 1 : 1)) % btns.length].focus();
  }
});
function fmtDate(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return String(iso).slice(0, 10);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${p(d.getFullYear() % 100)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function renderTokens() {
  const rows = visibleRows();
  $('searchEmpty').hidden = !(tokenRows.length && !rows.length);
  if (!tokenRows.length) { $('list').innerHTML = '<p class="empty">No tokens yet — generate a token first.</p>'; return; }
  if (!rows.length) { $('list').innerHTML = ''; return; }
  let h = '<table><thead><tr><th>Username</th><th>Created</th><th>Token</th><th>Source</th><th>Status</th><th></th></tr></thead><tbody>';
  for (const t of rows) {
    const action = t.source === 'kv'
      ? '<button type="button" class="danger" data-revoke="' + esc(t.id) + '">Revoke</button>'
      : '<span class="muted">via secret</span>';
    const created = t.createdAt ? esc(fmtDate(t.createdAt)) : '—';
    h += '<tr><td>' + esc(t.username || '') + '</td><td class="date-cell">' + created + '</td><td><code>••••' + esc(t.fingerprint) + '</code></td><td><span class="badge">' + esc(t.source) + '</span></td><td><span class="status-text st-' + esc(t.status || 'active') + '">' + esc(t.status || 'active') + '</span></td><td style="text-align:right">' + action + '</td></tr>';
  }
  $('list').innerHTML = h + '</tbody></table>';
  document.querySelectorAll('[data-revoke]').forEach(b => b.onclick = async () => {
    const username = b.closest('tr').querySelector('td').textContent;
    if (!await askConfirm('Revoke "' + username + '"?', 'Its links stop working immediately. This cannot be undone.', 'Revoke', b)) return;
    const r = await api('/api/v1/admin/api/tokens', { method: 'DELETE', body: JSON.stringify({ id: b.dataset.revoke }) });
    if (r.ok) load(); else alert('Revoke failed (' + r.status + ')');
  });
}
async function load() {
  const r = await api('/api/v1/admin/api/tokens');
  if (r.status === 401) { sessionExpired(); return; }
  if (!r.ok) { $('list').innerHTML = '<p class="err">Could not load tokens (' + r.status + '). Reload the page to retry.</p>'; return; }
  tokenRows = await r.json();
  renderTokens();
}
document.addEventListener('click', async ev => {
  const c = ev.target.closest('[data-copy]'); if (!c) return;
  try { await navigator.clipboard.writeText(c.dataset.copy); c.textContent = 'Copied'; setTimeout(() => c.textContent = 'Copy', 1200); }
  catch { c.textContent = 'Copy failed'; setTimeout(() => c.textContent = 'Copy', 1600); }
});
$('loginForm').addEventListener('submit', async ev => {
  ev.preventDefault(); $('loginErr').textContent = '';
  const r = await api('/api/v1/admin/login', { method: 'POST', body: JSON.stringify({ password: $('pw').value }) });
  const b = await r.json().catch(() => ({}));
  if (r.ok) { if (b.session) setToken(b.session); setStatus(true, 'Connected'); show('admin'); showView('generate'); }
  else { $('loginErr').textContent = b.error || 'Sign-in failed (' + r.status + ')'; }
});
$('mintForm').addEventListener('submit', async ev => {
  ev.preventDefault(); $('mintErr').textContent = '';
  const username = $('username').value.trim();
  if (!username) { $('mintErr').textContent = 'Username is required.'; $('username').focus(); return; }
  const r = await api('/api/v1/admin/api/tokens', { method: 'POST', body: JSON.stringify({ username }) });
  const b = await r.json().catch(() => ({}));
  if (r.status === 401) { sessionExpired(); return; }
  if (!r.ok) { $('mintErr').textContent = b.error || 'Mint failed (' + r.status + ')'; return; }
  const fresh = $('fresh');
  const url = manifestLink(b.token);
  fresh.innerHTML = '<div class="fresh"><p class="muted" style="margin-top:0">New token for <b>' + esc(b.username) + '</b>:</p>'
    + '<div class="dualbox"><div class="dual-link"><code>' + esc(url) + '</code></div>'
    + '<div class="dual-row"><span class="dual-exp">expires in <span class="exp-time" id="expTimer">15:00</span></span>'
    + '<button type="button" class="ghost dual-copy" data-copy="' + esc(url) + '">Copy</button></div></div></div>';
  startExpiryCountdown(b.expiresAt);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  fresh.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
  $('username').value = ''; load();
});
$('out').onclick = async () => {
  if (!await askConfirm('Log out?', 'Your session ends. Tokens you minted keep working; this only signs you out here.', 'Log out', $('out'))) return;
  await api('/api/v1/admin/logout', { method: 'POST' }).catch(() => {}); setToken(''); setStatus(false, 'Signed out'); show('login');
};
(async () => {
  try {
    const me = await (await api('/api/v1/admin/api/me')).json();
    if (me.authed) { setStatus(true, 'Connected'); show('admin'); showView('generate'); }
    else { setStatus(true, 'Connected'); show('login'); }
  } catch { setStatus(false, 'API unreachable'); show('login'); }
})();
