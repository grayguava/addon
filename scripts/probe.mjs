// Opt-in live probe: manifest -> search -> stream for one source.
// Usage: LOSSLESS_BASE=https://your-worker.example LOSSLESS_TOKEN=<token> node probe.mjs [source] [query]
// Token URLs are redacted from the report. Never commit output containing a token.
const base = (process.env.LOSSLESS_BASE || '').replace(/\/$/, '');
const token = process.env.LOSSLESS_TOKEN || '';
const source = process.argv[2] || 'archive';
const query = process.argv[3] || 'beethoven';
if (!base || !token) { console.error('Set LOSSLESS_BASE and LOSSLESS_TOKEN'); process.exit(2); }
const redact = s => String(s).split(token).join('<token>');
async function get(path) {
  const res = await fetch(`${base}/api/v1/token/${token}${path}`);
  const text = redact(await res.text());
  console.log(`GET ${redact(path)} -> ${res.status}`);
  console.log(text.slice(0, 2000));
  return res.status === 200 ? JSON.parse(text) : null;
}
const manifest = await get(`/${source}/manifest.json`);
const results = manifest && await get(`/${source}/search?q=${encodeURIComponent(query)}&quality=best`);
if (results?.tracks?.length) await get(`/${source}/stream/${results.tracks[0].id}?quality=best`);
