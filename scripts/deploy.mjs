// Interactive deploy TUI: one Pages project (web/ static + functions/ API).
// Run via deploy.bat, or directly: node scripts/deploy.mjs [--dry-run]
// Prompts for everything needed; secrets go through `wrangler pages secret
// bulk` from a temp file that is deleted right after. Re-runnable: existing
// wrangler.toml values (KV id) are reused.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WRANGLER_JS = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const TOML = join(ROOT, 'wrangler.toml');
const PLACEHOLDER_ID = '0123456789abcdef0123456789abcdef';
const DRY = process.argv.includes('--dry-run');
const COLOR = !!process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code, s) => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = s => c('1', s);
const dim = s => c('2', s);
const red = s => c('31', s);
const green = s => c('32', s);
const yellow = s => c('33', s);
const cyan = s => c('36', s);
const sanitize = s => s.replace(/[^\x00-\x7F]/g, '');
const RULE = '-'.repeat(51);

// Single owner of stdin: a raw-mode line reader for every prompt.
// Readline's terminal mode fought the masked prompt (plain echo, doubled
// later input, hangs on empty answers), so prompts go through this.
const IS_TTY = !!process.stdin.isTTY;
class LineReader {
  constructor() {
    this.queue = [];
    this.waiter = null;
    this.buf = '';
    this.secret = false;
    this.esc = false;
    if (IS_TTY) process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', d => this.onData(d.toString()));
    process.stdin.on('end', () => this.pushLine());
  }
  pause() { process.stdin.pause(); }
  resume() { process.stdin.resume(); }
  close() {
    if (IS_TTY) process.stdin.setRawMode(false);
    process.stdin.pause();
  }
  pushLine() {
    const line = this.buf;
    this.buf = '';
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      if (IS_TTY) process.stdout.write('\n');
      w(line);
    } else this.queue.push(line);
  }
  onData(text) {
    for (const ch of text) {
      if (this.esc) {
        if ((ch >= '@' && ch <= '~')) this.esc = false;
        continue;
      }
      if (ch === '\u001b') { this.esc = true; continue; }
      if (ch === '\u0003') { this.close(); process.exit(130); }
      if (ch === '\r' || ch === '\n') { this.pushLine(); continue; }
      if (ch === '\u007f' || ch === '\b') {
        this.buf = this.buf.slice(0, -1);
        if (IS_TTY && !this.secret) process.stdout.write('\b \b');
        continue;
      }
      if (ch < ' ' && ch !== '\t') continue;
      this.buf += ch;
      if (IS_TTY && !this.secret) process.stdout.write(ch);
    }
  }
  async readLine(prompt, secret = false) {
    process.stdout.write(prompt);
    this.secret = secret;
    this.buf = '';
    if (this.queue.length) {
      const line = this.queue.shift();
      if (IS_TTY) process.stdout.write('\n');
      return line;
    }
    return new Promise(res => { this.waiter = res; });
  }
}
const reader = new LineReader();
const ask = (q, def = '') => (DRY ? Promise.resolve(def) : reader.readLine(q).then(a => a.trim() || def));

function section(title) { console.log(`\n${bold(title + ':')}`); }
function ok(msg) { console.log(`\t${green('[ok]')} ${msg}`); }
function warn(msg) { console.log(`\t${yellow('[!]')} ${msg}`); }
function fail(msg) { console.log(`\t${red('[x]')} ${msg}`); }
function rule() { console.log('\n' + RULE); }

async function askSecret(q) {
  if (DRY) return 'dry-run-password';
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  for (;;) {
    const pw = await reader.readLine(q, true);
    if (pw.trim().length >= 8) return pw.trim();
    console.log(`\t${yellow('[!]')} Password too short (min 8 chars).`);
  }
}

function spawnCapture(file, args, { cwd = ROOT, input = null, inheritStdin = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, stdio: [inheritStdin ? 'inherit' : 'pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, out: sanitize(out) }));
    if (input !== null && !inheritStdin) { child.stdin.write(input); child.stdin.end(); }
  });
}
const wrangler = (args, opts) => {
  if (DRY) { console.log(dim(`\t[dry-run] wrangler ${args.join(' ')}`)); return Promise.resolve({ code: 0, out: '' }); }
  return spawnCapture(process.execPath, [WRANGLER_JS, ...args], opts);
};
async function withSpinner(label, fn) {
  if (!process.stdout.isTTY || DRY) return fn();
  const frames = ['-', '\\', '|', '/'];
  let i = 0;
  process.stdout.write(`\t${label} `);
  const tick = setInterval(() => { process.stdout.write(`\r\t${frames[i++ % 4]} ${label}`); }, 90);
  try { return await fn(); }
  finally { clearInterval(tick); process.stdout.write(`\r\t${' '.repeat(label.length + 4)}\r`); }
}
function tomlGet(text, key) {
  const m = text.match(new RegExp(`^${key} = "([^"]*)"`, 'm'));
  return m ? m[1] : '';
}
function tomlSet(text, key, value) {
  const re = new RegExp(`^${key} = ".*"`, 'm');
  return re.test(text) ? text.replace(re, () => `${key} = "${value}"`) : text;
}
const newToken = () => randomBytes(32).toString('base64url');
const newHex = () => randomBytes(32).toString('hex');
const errOut = (what, r) => { const e = new Error(`${what} failed (exit ${r.code})`); e.out = r.out; return e; };

async function main() {
  console.log(`\n${bold('Lossless add-on interactive deployment')}`);
  console.log(RULE);
  if (DRY) console.log(dim('(dry run: prompts use defaults, nothing is changed or deployed)'));

  section('Checking prerequisites');
  if (!existsSync(WRANGLER_JS)) {
    if (DRY) warn('node_modules missing (would run npm install)');
    else {
      console.log('\tInstalling dependencies...');
      const npmCli = [
        join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      ].find(p => existsSync(p));
      const r = npmCli
        ? await spawnCapture(process.execPath, [npmCli, 'install'], { cwd: ROOT })
        : await new Promise(res => {
            const child = spawn('npm install', { cwd: ROOT, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
            let out = '';
            child.stdout.on('data', d => { out += d; });
            child.stderr.on('data', d => { out += d; });
            child.on('close', code => res({ code, out: sanitize(out) }));
          });
      if (r.code !== 0) throw errOut('npm install', r);
      if (!existsSync(WRANGLER_JS)) throw new Error('wrangler not found after npm install. If esbuild/workerd postinstall was blocked, run: npm install-scripts approve esbuild workerd && npm install');
    }
  } else ok('wrangler ready (node_modules)');

  if (DRY) warn('[dry-run] login check skipped');
  else {
    let r = await withSpinner('Checking login', () => wrangler(['whoami']));
    if (r.code !== 0 || !r.out.includes('@')) {
      warn('Not logged in to Cloudflare.');
      const ans = (await ask('\tRun wrangler login now (opens browser)? [y/n]: ', 'y')).toLowerCase();
      if (!ans.startsWith('y')) throw new Error('Aborted: wrangler login required.');
      reader.pause();
      const login = spawn(process.execPath, [WRANGLER_JS, 'login'], { cwd: ROOT, stdio: 'inherit' });
      await new Promise(res => login.on('close', res));
      reader.resume();
      r = await wrangler(['whoami']);
      if (r.code !== 0 || !r.out.includes('@')) throw new Error('Still not logged in. Run: npx wrangler login, then re-run deploy.bat');
    }
    ok('Logged in to Cloudflare');
  }

  for (const [example, target] of [['wrangler.toml.example', 'wrangler.toml'], ['.dev.vars.example', '.dev.vars']]) {
    const dst = join(ROOT, target);
    if (!existsSync(dst)) { copyFileSync(join(ROOT, example), dst); warn(`Created ${target} from example (gitignored)`); }
  }
  ok('wrangler.toml and .dev.vars present (gitignored)');

  let toml = readFileSync(TOML, 'utf8');
  let kvId = tomlGet(toml, 'id');
  if (kvId && kvId !== PLACEHOLDER_ID) ok(`Reusing KV id already in wrangler.toml: ${kvId}`);
  else {
    const r = await withSpinner('Creating KV namespace', () => wrangler(['kv', 'namespace', 'create', 'TOKENS_KV']));
    const m = r.out.match(/id\s*=\s*"([0-9a-f]{32})"/);
    if (m) kvId = m[1];
    if (!kvId) {
      warn('KV create yielded no id (namespace may already exist).');
      kvId = await ask('\tPaste existing KV namespace id: ', PLACEHOLDER_ID);
    }
    if (!DRY) { toml = tomlSet(toml, 'id', kvId); writeFileSync(TOML, toml); }
    ok(`KV id: ${kvId}`);
  }
  rule();

  section('Taking inputs');
  const defaultProject = tomlGet(readFileSync(TOML, 'utf8'), 'name') || 'legato-addon';
  const pagesProject = await ask('\tPages project name: ', defaultProject);
  let customDomain = await ask('\tCustom domain for Pages origin [enter to skip]: ', '');
  customDomain = customDomain.replace(/^https?:\/\//i, '').split('/')[0].trim();
  let adminPassword = await askSecret('\tAdmin password: ');
  if (!process.env.ADMIN_PASSWORD && !DRY) {
    for (;;) {
      const again = await askSecret('\tRepeat admin password: ');
      if (again === adminPassword) break;
      warn('Passwords do not match. Try again.');
      adminPassword = await askSecret('\tAdmin password: ');
    }
  }
  const sessionSecret = newHex();
  const generate = (await ask('\tGenerate initial invite token? [y/n]: ', 'y')).toLowerCase().startsWith('y');
  let firstToken = '', firstLabel = '';
  if (generate) {
    firstLabel = (await ask('\tLabel for generated invite token: ', 'owner')).replace(/["\\]/g, '').trim().slice(0, 64) || 'owner';
    firstToken = newToken();
  }
  rule();

  section('Finalizing');
  console.log(`\tPages project: ${pagesProject}`);
  if (!DRY) {
    const go = (await ask('\tDeploy now? [y/n]: ', 'y')).toLowerCase();
    if (!go.startsWith('y')) { console.log(dim('Aborted before deploying.')); return; }
  }

  section('Setting secrets');
  if (!DRY) {
    const created = await wrangler(['pages', 'project', 'create', pagesProject, '--production-branch=main']);
    if (created.code !== 0) warn('Pages project create skipped/failed (project may already exist).');
    else ok(`Pages project ready: ${pagesProject}`);
  }
  const secretEntries = [['ADMIN_PASSWORD', adminPassword], ['ADMIN_SESSION_SECRET', sessionSecret]];
  if (DRY) for (const [name] of secretEntries) console.log(dim(`\t[dry-run] wrangler pages secret bulk (${name})`));
  else {
    const file = join(tmpdir(), `lossless-secrets-${process.pid}.json`);
    try {
      writeFileSync(file, JSON.stringify(Object.fromEntries(secretEntries)), { mode: 0o600 });
      const r = await withSpinner('Setting secrets', () => wrangler(['pages', 'secret', 'bulk', file, '--project-name', pagesProject]));
      if (r.code !== 0) throw errOut('wrangler pages secret bulk', r);
    } finally { rmSync(file, { force: true }); }
  }
  for (const [name] of secretEntries) ok(`${name} set`);
  if (firstToken) {
    const now = new Date();
    const record = JSON.stringify({
      label: firstLabel,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
      activatedAt: null,
    });
    const idKey = `id:${createHash('sha256').update(firstToken).digest('hex')}`;
    for (const [key, value] of [[firstToken, record], [idKey, firstToken]]) {
      const r = await withSpinner('Writing first token to KV', () => wrangler(['kv', 'key', 'put', '--binding', 'TOKENS_KV', key, value]));
      if (r.code !== 0) throw errOut('wrangler kv key put', r);
    }
    ok(`First invite token stored for "${firstLabel}"`);
  }

  section('Deploying');
  let pagesOrigin = '';
  if (DRY) { warn('[dry-run] would deploy Pages (web/ + functions/)'); pagesOrigin = `https://${pagesProject}.example.pages.dev`; }
  else {
    reader.pause(); // wrangler may prompt; do not compete for stdin
    const r = await withSpinner('Deploying Pages', () => wrangler(
      ['pages', 'deploy', 'web', '--project-name', pagesProject, '--branch', 'main', '--commit-dirty=true'], { inheritStdin: true }));
    reader.resume();
    if (r.code !== 0) throw errOut('wrangler pages deploy', r);
    const urls = [...r.out.matchAll(/https:\/\/[^\s()"]+\.pages\.dev/g)].map(m => m[0]);
    // Prefer the stable project origin over per-deployment hash subdomains.
    const pick = urls.find(u => u === `https://${pagesProject}.pages.dev`) || urls.find(u => u.includes(pagesProject)) || urls[0] || '';
    pagesOrigin = pick.replace(/^(https:\/\/[^/\s]+).*$/, '$1');
    if (!pagesOrigin) pagesOrigin = (await ask('\tPaste the Pages URL (https://...pages.dev): ', '')).replace(/\/$/, '');
    if (!pagesOrigin) throw new Error('No Pages URL available; aborting.');
  }
  ok(`Pages origin: ${cyan(pagesOrigin)}`);
  const adminOrigin = customDomain ? `https://${customDomain}` : pagesOrigin;

  section('Smoke checks');
  if (DRY) warn('[dry-run] smoke checks skipped');
  else {
    const health = await (await fetch(`${adminOrigin}/health`)).json().catch(() => ({}));
    ok(`GET /health -> ${health.status || '?'}`);
    const man = await fetch(`${adminOrigin}/api/v1/token/nope/archive/manifest.json`);
    if (man.status === 401) ok('GET manifest without token -> 401');
    else fail(`GET manifest without token -> ${man.status} (expected 401)`);
    const home = await fetch(`${adminOrigin}/`);
    console.log(home.status === 200 ? `  ${green('[ok]')} GET / -> 200 (admin UI)` : `  ${red('[x]')} GET / -> ${home.status} (expected 200)`);
  }
  rule();

  console.log(`\n${bold('Done! 🎉')}`);
  console.log(`  Pages:   ${cyan(pagesOrigin)}`);
  console.log(`  Admin:   ${cyan(adminOrigin)}`);

  if (firstToken) {
    rule();
    console.log(`\nYour first manifest link for ${firstLabel}:`);
    console.log(`${adminOrigin}/api/v1/token/${firstToken}/manifest.json`);
  }
}

main()
  .catch(e => {
    fail(e.message);
    if (e.out) { console.log(dim('--- wrangler output ---')); console.log(e.out.split('\n').slice(-25).join('\n')); }
    reader.close();
    process.exit(1);
  })
  .finally(() => reader.close());
