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
// theme: dark default, `t` key or topbar button toggles (same as portfolio)
function toggleTheme() {
  const light = document.documentElement.getAttribute('data-theme') !== 'light';
  if (light) document.documentElement.setAttribute('data-theme', 'light');
  else document.documentElement.removeAttribute('data-theme');
  try { localStorage.setItem('theme', light ? 'light' : 'dark'); } catch {}
}
$('themeBtn').onclick = toggleTheme;
document.addEventListener('keydown', ev => {
  if (ev.key.toLowerCase() !== 't') return;
  const tag = (ev.target && ev.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ev.target.isContentEditable) return;
  toggleTheme();
});
async function api(path, init = {}) {
  const token = getToken();
  return fetch(API + path, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(init.headers || {}) } });
}
const linkBase = () => API || location.origin;
const linkUrls = t => ['archive', 'musopen', 'monochrome'].map(s => linkBase() + '/k/' + t + '/' + s + '/manifest.json');
const links = t => linkUrls(t).map(u =>
  '<div class="linkrow"><code>' + esc(u) + '</code><button type="button" class="ghost" data-copy="' + esc(u) + '">Copy</button></div>').join('');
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
function setStatus(ok, text) {
  const pill = $('apiStatus');
  pill.className = 'status ' + (ok ? 'on' : 'off');
  $('apiStatusText').textContent = text;
}
async function load() {
  const r = await api('/admin/api/tokens');
  if (r.status === 401) { sessionExpired(); return; }
  if (!r.ok) { $('list').innerHTML = '<p class="err">Could not load tokens (' + r.status + '). Reload the page to retry.</p>'; return; }
  const rows = await r.json();
  if (!rows.length) { $('list').innerHTML = '<p class="empty">No tokens yet — generate your first invite above.</p>'; return; }
  let h = '<table><thead><tr><th>Label</th><th>Created</th><th>Token</th><th>Source</th><th></th></tr></thead><tbody>';
  for (const t of rows) {
    const action = t.source === 'kv'
      ? '<button type="button" class="danger" data-revoke="' + esc(t.id) + '">Revoke</button>'
      : '<span class="muted">via secret</span>';
    const created = t.createdAt ? esc(String(t.createdAt).slice(0, 10)) : '—';
    h += '<tr><td>' + esc(t.label || '') + '</td><td>' + created + '</td><td><code>••••' + esc(t.fingerprint) + '</code></td><td><span class="badge">' + esc(t.source) + '</span></td><td style="text-align:right">' + action + '</td></tr>';
  }
  $('list').innerHTML = h + '</tbody></table>';
  document.querySelectorAll('[data-revoke]').forEach(b => b.onclick = async () => {
    if (!confirm('Revoke this token? Its links stop working immediately.')) return;
    const r = await api('/admin/api/tokens', { method: 'DELETE', body: JSON.stringify({ id: b.dataset.revoke }) });
    if (r.ok) load(); else alert('Revoke failed (' + r.status + ')');
  });
}
document.addEventListener('click', async ev => {
  const c = ev.target.closest('[data-copy]'); if (!c) return;
  try { await navigator.clipboard.writeText(c.dataset.copy); c.textContent = 'Copied'; setTimeout(() => c.textContent = 'Copy', 1200); }
  catch { c.textContent = 'Copy failed'; setTimeout(() => c.textContent = 'Copy', 1600); }
});
$('loginForm').addEventListener('submit', async ev => {
  ev.preventDefault(); $('loginErr').textContent = '';
  const r = await api('/admin/login', { method: 'POST', body: JSON.stringify({ password: $('pw').value }) });
  const b = await r.json().catch(() => ({}));
  if (r.ok) { if (b.session) setToken(b.session); setStatus(true, 'Connected'); show('admin'); showView('generate'); }
  else { $('loginErr').textContent = b.error || 'Sign-in failed (' + r.status + ')'; }
});
$('mintForm').addEventListener('submit', async ev => {
  ev.preventDefault(); $('mintErr').textContent = '';
  const r = await api('/admin/api/tokens', { method: 'POST', body: JSON.stringify({ label: $('label').value }) });
  const b = await r.json().catch(() => ({}));
  if (r.status === 401) { sessionExpired(); return; }
  if (!r.ok) { $('mintErr').textContent = b.error || 'Mint failed (' + r.status + ')'; return; }
  const fresh = $('fresh');
  fresh.innerHTML = '<div class="fresh"><p class="muted" style="margin-top:0">New token for <b>' + esc(b.label) + '</b> — copy now, shown once:</p>'
    + '<div class="row" style="margin-bottom:10px"><button type="button" class="ghost" id="copyAll">Copy all three links</button></div>'
    + links(b.token) + '</div>';
  $('copyAll').onclick = async ev2 => {
    try { await navigator.clipboard.writeText(linkUrls(b.token).join('\n')); ev2.target.textContent = 'Copied'; setTimeout(() => ev2.target.textContent = 'Copy all three links', 1200); }
    catch { ev2.target.textContent = 'Copy failed'; setTimeout(() => ev2.target.textContent = 'Copy all three links', 1600); }
  };
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  fresh.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
  $('label').value = ''; load();
});
$('out').onclick = async () => { await api('/admin/logout', { method: 'POST' }).catch(() => {}); setToken(''); setStatus(false, 'Signed out'); show('login'); };
(async () => {
  try {
    const me = await (await api('/admin/api/me')).json();
    if (me.authed) { setStatus(true, 'Connected'); show('admin'); showView('generate'); }
    else { setStatus(true, 'Connected'); show('login'); }
  } catch { setStatus(false, 'API unreachable'); show('login'); }
})();
