// Invite-only lossless addon: resolves recordings, probes headers, returns upstream URL + measured metadata. No proxying/transcoding.
// Adapter shapes adapted from OpenTune services/lossless-addon (GPL-3.0); see NOTICE.
const MONO = 'https://tracks.monochrome.st';
const ARCHIVE = 'https://archive.org';
const MUSOPEN_ITEM = 'musopen-dvd-in-lossless-flac-format';
const UA = 'lossless-addon/0.1 (invite-only)';
const MAX_JSON = 2 * 1024 * 1024;
const MAX_HEADER = 65536;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept', 'Access-Control-Expose-Headers': 'Retry-After' };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
class SourceError extends Error {
  constructor(message, status = 502, retryAfter = null) { super(message); this.status = status; this.retryAfter = retryAfter; }
}
const sources = {
  archive: { id: 'com.grayguava.losslessaddon.archive', name: 'Archive (invite)',
    description: 'FLAC recordings from Internet Archive. Catalogue includes live recordings and independent releases; it is not a substitute for a studio catalogue.' },
  musopen: { id: 'com.grayguava.losslessaddon.musopen', name: 'Musopen (invite)',
    description: 'Musopen collection on Internet Archive: original classical FLAC recordings. Collection credits are preserved when performer metadata is absent.' },
  monochrome: { id: 'com.grayguava.losslessaddon.monochrome', name: 'Monochrome (invite)',
    description: 'Independent adapter for Monochrome public Track Streamer. Availability and quotas depend on that service.' },
  all: { id: 'com.grayguava.losslessaddon', name: 'Invite-based lossless server',
    description: 'All sources in one add-on: Internet Archive, Musopen, and Monochrome. Search aggregates every source; streams resolve from the recording ID.' },
};
function manifest(source) {
  return { ...sources[source], version: '1.0.0', resources: ['search', 'stream'], allowDownloads: true,
    checkValidLossless: false, settings: [{ key: 'quality', type: 'select', default: 'best', options: [
      { label: 'Best available (verified FLAC)', value: 'best' } ] }] };
}
/**
 * Canonical: /api/v1/token/<token>/... Source is null for the combined
 * single-link routes. Null for public paths. No legacy aliases: v1 is
 * the only schema (no userbase yet, clean start).
 */
function parseRoute(pathname) {
  const parts = pathname.split('/').filter(Boolean);
  if (!(parts[0] === 'api' && parts[1] === 'v1' && parts[2] === 'token' && parts.length >= 4)) return null;
  if (Object.hasOwn(sources, parts[4])) return { token: parts[3], source: parts[4], rest: parts.slice(5) };
  return { token: parts[3], source: null, rest: parts.slice(4) };
}
function isPublic(pathname) { return pathname === '/' || pathname === '/api/v1/health'; }

function opaque(value) {
  return btoa(String.fromCharCode(...encoder.encode(JSON.stringify(value)))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
function unpack(value) {
  if (!/^[\w-]{1,1000}$/.test(value)) throw new SourceError('Invalid recording ID', 400);
  try { return JSON.parse(decoder.decode(Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)))); }
  catch { throw new SourceError('Invalid recording ID', 400); }
}
function text(value) { return typeof value === 'string' ? value.trim() : ''; }
function names(value) { return (Array.isArray(value) ? value : [value]).map(v => typeof v === 'string' ? v : v?.name || v?.displayName || '').filter(Boolean).join(', '); }
/** Internet Archive labels FLAC as "Flac", or "24bit Flac" for hi-res files; both are real FLAC. */
function isFlac(format) { return /^(24bit )?flac$/i.test(format || ''); }
function safeFile(value) {
  return typeof value === 'string' && value.length <= 500 && !value.includes('\\') && !/[\x00-\x1f]/.test(value) &&
    value.split('/').every(p => p && p !== '.' && p !== '..');
}
function archiveMedia(item, file) {
  return `${ARCHIVE}/download/${encodeURIComponent(item)}/${file.split('/').map(encodeURIComponent).join('/')}`;
}
function seconds(value) {
  if (typeof value === 'number') return value;
  const parts = String(value || '').split(':');
  return parts.every(p => /^\d+(\.\d+)?$/.test(p)) ? parts.reduce((n, p) => n * 60 + Number(p), 0) : 0;
}
function asciiAt(bytes, offset, s) {
  if (bytes.length < offset + s.length) return false;
  for (let i = 0; i < s.length; i++) if (bytes[offset + i] !== s.charCodeAt(i)) return false;
  return true;
}
function findAscii(bytes, s) {
  outer: for (let i = 0; i + s.length <= bytes.length; i++) {
    for (let j = 0; j < s.length; j++) if (bytes[i + j] !== s.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}
/** Offset of the fLaC marker: 0, or after an optional ID3v2 tag; -1 if absent. */
export function flacOffset(bytes) {
  if (asciiAt(bytes, 0, 'fLaC')) return 0;
  if (bytes.length >= 10 && asciiAt(bytes, 0, 'ID3')) {
    const size = (bytes[6] & 127) * 2 ** 21 + (bytes[7] & 127) * 2 ** 14 + (bytes[8] & 127) * 2 ** 7 + (bytes[9] & 127);
    const offset = 10 + size + (bytes[5] & 16 ? 10 : 0);
    if (asciiAt(bytes, offset, 'fLaC')) return offset;
  }
  return -1;
}
function parseStreaminfo(bytes, offset) {
  if (bytes.length < offset + 42 || (bytes[offset + 4] & 127) !== 0 ||
      bytes[offset + 5] !== 0 || bytes[offset + 6] !== 0 || bytes[offset + 7] !== 34) return null;
  const b = bytes.subarray(offset + 8, offset + 42);
  const sampleRate = b[10] * 4096 + b[11] * 16 + (b[12] >> 4);
  const channels = ((b[12] >> 1) & 7) + 1;
  const bitDepth = ((b[12] & 1) << 4 | b[13] >> 4) + 1;
  const samples = (b[13] & 15) * 2 ** 32 + b[14] * 2 ** 24 + b[15] * 2 ** 16 + b[16] * 256 + b[17];
  if (sampleRate < 8000 || sampleRate > 768000 || bitDepth < 8 || bitDepth > 32 || samples <= 0) return null;
  return { sampleRate, bitDepth, channels, duration: samples / sampleRate };
}
/** Never infer precision from names or sizes; STREAMINFO only. */
export function flacInfo(bytes) {
  const offset = flacOffset(bytes);
  const info = offset >= 0 ? parseStreaminfo(bytes, offset) : null;
  if (!info) throw new SourceError('The source did not return a native FLAC file');
  if (info.bitDepth < 16 || info.sampleRate < 16000) throw new SourceError('The source file is below lossless music quality');
  return info;
}
/**
 * Returns {kind:'flac',...info} (measured),
 * {kind:'unchecked',codec} (container accepted, player verifies on decode), or throws 502.
 */
export function classifyHeader(bytes) {
  if (!bytes.length) throw new SourceError('The source returned an empty audio response');
  const offset = flacOffset(bytes);
  if (offset >= 0) return { kind: 'flac', ...flacInfo(bytes) };
  if (asciiAt(bytes, 0, 'ID3')) throw new SourceError('The source did not return a native FLAC file');
  if (asciiAt(bytes, 4, 'ftyp')) {
    if (findAscii(bytes, 'dfLa') >= 0) return { kind: 'unchecked', codec: 'flac', container: 'mp4' };
    if (findAscii(bytes, 'alac') >= 0) return { kind: 'unchecked', codec: 'alac', container: 'mp4' };
    if (findAscii(bytes, 'mp4a') >= 0 || findAscii(bytes, 'Opus') >= 0 ||
        findAscii(bytes, 'ac-3') >= 0 || findAscii(bytes, 'ec-3') >= 0) {
      throw new SourceError('The source file is not lossless (lossy codec in MP4 container)');
    }
    return { kind: 'unchecked', codec: 'unknown', container: 'mp4' };
  }
  if (asciiAt(bytes, 0, 'OggS')) {
    if (findAscii(bytes, 'OpusHead') >= 0) throw new SourceError('The source file is not lossless (Ogg Opus)');
    if (findAscii(bytes, 'fLaC') >= 0) return { kind: 'unchecked', codec: 'flac', container: 'ogg' };
    throw new SourceError('The source did not return a lossless audio file');
  }
  if (asciiAt(bytes, 0, 'RIFF') && asciiAt(bytes, 8, 'WAVE')) return { kind: 'unchecked', codec: 'wav', container: 'wav' };
  if (asciiAt(bytes, 0, 'FORM') && (asciiAt(bytes, 8, 'AIFF') || asciiAt(bytes, 8, 'AIFC'))) {
    return { kind: 'unchecked', codec: 'aiff', container: 'aiff' };
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { kind: 'unchecked', codec: 'matroska', container: 'matroska' };
  }
  throw new SourceError('The source did not return a verified lossless audio file');
}
async function readBounded(response, limit, prefix = false) {
  const reader = response.body?.getReader();
  if (!reader) throw new SourceError('The source returned an empty response');
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!prefix && size + value.length > limit) throw new SourceError('The source response exceeded the size limit');
      const chunk = value.subarray(0, limit - size); chunks.push(chunk); size += chunk.length;
      if (prefix && size >= limit) break;
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
export function createAddon({ fetcher = fetch, now = Date.now } = {}) {
  const cache = new Map(), pending = new Map(), cooldown = new Map();
  function memo(key, ttl, fn) {
    const hit = cache.get(key);
    if (hit && hit.until > now()) return Promise.resolve(hit.value);
    if (pending.has(key)) return pending.get(key);
    const task = fn().then(value => {
      if (cache.size >= 100) cache.delete(cache.keys().next().value);
      cache.set(key, { until: now() + ttl, value }); return value;
    }).finally(() => pending.delete(key));
    pending.set(key, task); return task;
  }
  async function request(url, { media = false, signal } = {}) {
    const host = new URL(url).host;
    const wait = Math.ceil(((cooldown.get(host) || 0) - now()) / 1000);
    if (wait > 0) throw new SourceError('Source rate limit: please retry later', 429, wait);
    const deadline = AbortSignal.timeout(6000);
    try {
      const r = await fetcher(url, { signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        headers: { 'User-Agent': UA, Accept: media ? 'audio/flac, application/octet-stream' : 'application/json',
          ...(media ? { Range: `bytes=0-${MAX_HEADER - 1}` } : {}) } });
      if (r.status === 429) {
        const raw = r.headers.get('Retry-After');
        const numeric = raw && /^\d+$/.test(raw) ? Number(raw) : (Date.parse(raw || '') - now()) / 1000;
        const retry = Math.max(1, Math.min(3600, Math.ceil(Number.isFinite(numeric) ? numeric : 60)));
        cooldown.set(host, now() + retry * 1000); await r.body?.cancel();
        throw new SourceError('Source rate limit: please retry later', 429, retry);
      }
      if (![200, 206].includes(r.status)) {
        await r.body?.cancel();
        const message = r.status === 401 || r.status === 403 ? 'Source refused access' : 'Source request failed';
        throw new SourceError(`${message} (HTTP ${r.status})`, r.status === 404 ? 404 : 502);
      }
      if (media && r.status === 206 && !/^bytes 0-\d+\/\d+$/.test(r.headers.get('Content-Range') || '')) {
        await r.body?.cancel(); throw new SourceError('The source returned an invalid byte range');
      }
      const bytes = await readBounded(r, media ? MAX_HEADER : MAX_JSON, media);
      if (media) return classifyHeader(bytes);
      try { return JSON.parse(decoder.decode(bytes)); } catch { throw new SourceError('The source returned invalid JSON'); }
    } catch (e) {
      if (e instanceof SourceError) throw e;
      throw new SourceError(signal?.aborted || deadline.aborted ? 'Source request timed out' : 'Source network request failed');
    }
  }
  async function searchMono(q) {
    const data = await request(`${MONO}/search/tracks?q=${encodeURIComponent(q)}&limit=20`);
    if (!Array.isArray(data.tracks)) throw new SourceError('Monochrome returned an invalid search response');
    return data.tracks.filter(t => t && t.playable !== false).flatMap(t => {
      const rawId = String(t.trackId || t.id || '');
      const artist = names(t.artistNames?.length ? t.artistNames : t.artists);
      const duration = Number(t.duration);
      if (!/^[\w-]{1,128}$/.test(rawId) || !text(t.title) || !artist || !Number.isFinite(duration) || duration <= 0) return [];
      return [{ id: opaque(['monochrome', rawId]), title: t.title, artist,
        album: text(t.albumTitle || t.releaseTitle || t.release?.title),
        // Track Streamer uses milliseconds. Legacy catalogues report seconds, even for long mixes.
        duration: duration > 10_000 ? duration / 1000 : duration,
        artworkURL: text(t.artwork || t.cover), isrc: text(t.isrc), format: 'flac', audioQuality: 'LOSSLESS' }];
    }).slice(0, 20);
  }
  async function archiveMetadata(id, signal) {
    return memo(`item:${id}`, 120000, () => request(`${ARCHIVE}/metadata/${encodeURIComponent(id)}`, { signal }));
  }
  async function searchMusopen(q) {
    const data = await archiveMetadata(MUSOPEN_ITEM);
    if (!Array.isArray(data.files)) throw new SourceError('Musopen archive returned an invalid catalogue');
    const normalize = value => String(value).normalize('NFKC').toLowerCase();
    const terms = normalize(q).match(/[\p{L}\p{N}]+/gu) || [];
    if (!terms.length) return [];
    return data.files.flatMap(f => {
      if (!isFlac(f.format) || !safeFile(f.name)) return [];
      // This curated collection uses descriptive filenames, unlike arbitrary Archive uploads.
      const title = text(f.title) || f.name.split('/').at(-1).replace(/\.flac$/i, '');
      const artist = names(f.creator || f.artist || data.metadata?.creator);
      const duration = seconds(f.length);
      if (!/[\p{L}]/u.test(title) || !artist || !(duration > 0 && duration <= 86400)) return [];
      const album = f.name.includes('/') ? f.name.split('/').slice(0, -1).join(' / ') : text(data.metadata?.title);
      const haystack = normalize(`${title} ${album} ${artist} Musopen`);
      if (!terms.every(term => haystack.includes(term))) return [];
      return [{ id: opaque(['musopen', MUSOPEN_ITEM, f.name]), title, artist, album, duration,
        artworkURL: `${ARCHIVE}/services/img/${MUSOPEN_ITEM}`, format: 'flac', audioQuality: 'LOSSLESS' }];
    }).slice(0, 40);
  }
  async function searchArchive(q) {
    // Treat user terms as literals; never accept a caller-provided Lucene expression.
    const terms = q.match(/[\p{L}\p{N}]+/gu) || [];
    if (!terms.length) return [];
    const query = `mediatype:audio AND format:Flac AND (${terms.map(t => `"${t}"`).join(' AND ')})`;
    const queryUrl = new URL(`${ARCHIVE}/advancedsearch.php`);
    for (const [k, v] of Object.entries({ q: query, 'fl[]': 'identifier', rows: '3', output: 'json' })) queryUrl.searchParams.set(k, v);
    const signal = AbortSignal.timeout(7500);
    const data = await request(queryUrl.toString(), { signal });
    if (!Array.isArray(data.response?.docs)) throw new SourceError('Internet Archive returned an invalid search response');
    const results = await Promise.allSettled(data.response.docs.slice(0, 3).map(async item => {
      const id = item.identifier;
      if (!/^[\w.-]{1,160}$/.test(id) || id === '.' || id === '..') return [];
      const data = await archiveMetadata(id, signal);
      const files = (data.files || []).filter(f => isFlac(f.format) && safeFile(f.name));
      return files.flatMap(f => {
        const title = text(f.title) || (files.length === 1 ? text(data.metadata?.title) : '');
        const artist = names(f.creator || f.artist || data.metadata?.creator);
        const duration = seconds(f.length);
        if (!title || !artist || !(duration > 0) || duration > 86400) return [];
        return [{ id: opaque(['archive', id, f.name]), title, artist, duration,
          album: text(data.metadata?.title), artworkURL: `${ARCHIVE}/services/img/${encodeURIComponent(id)}`,
          format: 'flac', audioQuality: 'LOSSLESS' }];
      });
    }));
    const tracks = results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
    if (!tracks.length && results.some(r => r.status === 'rejected')) throw results.find(r => r.status === 'rejected').reason;
    return tracks.slice(0, 40);
  }
  async function resolve(source, token) {
    const id = unpack(token);
    if (!Array.isArray(id) || id[0] !== source) throw new SourceError('Invalid recording ID', 400);
    let url, catalogueDuration = 0;
    if (source === 'monochrome') {
      if (id.length !== 2 || typeof id[1] !== 'string' || !/^[\w-]{1,128}$/.test(id[1])) throw new SourceError('Invalid recording ID', 400);
      url = `${MONO}/track/${encodeURIComponent(id[1])}`;
    } else {
      if (id.length !== 3 || typeof id[1] !== 'string' || !/^[\w.-]{1,160}$/.test(id[1]) || ['.', '..'].includes(id[1]) || !safeFile(id[2])) throw new SourceError('Invalid recording ID', 400);
      if (source === 'musopen' && id[1] !== MUSOPEN_ITEM) throw new SourceError('Invalid Musopen collection', 400);
      const data = await archiveMetadata(id[1]);
      const file = (data.files || []).find(f => f.name === id[2] && isFlac(f.format));
      if (!file) throw new SourceError('FLAC recording not found', 404);
      catalogueDuration = seconds(file.length);
      url = archiveMedia(id[1], id[2]);
    }
    const probed = await request(url, { media: true });
    if (probed.kind === 'unchecked') {
      return { url, codec: probed.codec, container: probed.container, format: probed.codec,
        manifest: 'none', encrypted: false,
        ...(catalogueDuration > 0 ? { durationMs: Math.round(catalogueDuration * 1000) } : {}) };
    }
    if (catalogueDuration > 0 &&
        Math.abs(probed.duration - catalogueDuration) > Math.max(5, probed.duration * 0.02)) {
      throw new SourceError('The source file duration does not match the catalogue');
    }
    const khz = probed.sampleRate >= 1000 ? `${Number((probed.sampleRate / 1000).toFixed(2))}` : `${probed.sampleRate}`;
    return { url, codec: 'flac', container: 'flac', format: 'flac', manifest: 'none', encrypted: false,
      quality: `Lossless · ${probed.bitDepth}-bit / ${khz} kHz`,
      sampleRate: probed.sampleRate, bitDepth: probed.bitDepth, channels: probed.channels,
      durationMs: Math.round(probed.duration * 1000) };
  }
  return async req => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET') return json({ error: 'Method not allowed' }, 405, { Allow: 'GET, OPTIONS' });
    const url = new URL(req.url);
    if (isPublic(url.pathname)) return json({ status: 'ok', service: 'lossless-addon' });
    const route = parseRoute(url.pathname);
    if (!route || (route.source && !Object.hasOwn(sources, route.source))) return json({ error: 'Not found' }, 404);
    const { source, rest } = route;
    try {
      if (rest.join('/') === 'manifest.json') return json(manifest(source || 'all'));
      if (rest.join('/') === 'health') return json({ status: 'adapter-ready', source, upstreamVerified: false,
        note: 'Adapter availability only. Resolve a recording to check its lossless header.' });
      if ((url.searchParams.get('quality') || 'best').toLowerCase() !== 'best') return json({ error: 'Unsupported quality; choose best' }, 400);
      if (rest.length === 1 && rest[0] === 'search') {
        const q = (url.searchParams.get('q') || '').trim();
        if (q.length > 200) return json({ error: 'Search is too long' }, 400);
        if (!q) return json({ tracks: [] });
        const run = s => s === 'monochrome' ? searchMono(q) : s === 'musopen' ? searchMusopen(q) : searchArchive(q);
        if (source) {
          const tracks = await memo(`${source}:search:${q}`, 60000, () => run(source));
          return json({ tracks });
        }
        const settled = await Promise.allSettled(['archive', 'musopen', 'monochrome'].map(s => memo(`${s}:search:${q}`, 60000, () => run(s))));
        const tracks = settled.flatMap(r => r.status === 'fulfilled' ? r.value : []).slice(0, 60);
        if (!tracks.length && settled.some(r => r.status === 'rejected')) throw settled.find(r => r.status === 'rejected').reason;
        return json({ tracks });
      }
      if (rest.length === 2 && rest[0] === 'stream') {
        let streamSource = source;
        if (!streamSource) {
          const id = unpack(rest[1]);
          streamSource = Array.isArray(id) ? id[0] : null;
          if (!streamSource || streamSource === 'all' || !Object.hasOwn(sources, streamSource)) throw new SourceError('Invalid recording ID', 400);
        }
        const stream = await memo(`${streamSource}:stream:${rest[1]}`, 30000, () => resolve(streamSource, rest[1]));
        return json(stream);
      }
      return json({ error: 'Not found' }, 404);
    } catch (e) {
      return json({ error: e instanceof SourceError ? e.message : 'Invalid source response' }, e instanceof SourceError ? e.status : 502,
        e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {});
    }
  };
}
function ctEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (i < a.length ? a.charCodeAt(i) : 0) ^ (i < b.length ? b.charCodeAt(i) : 0);
  return diff === 0;
}

const EXPIRY_GRACE_MS = 10 * 60 * 1000;
function expiredBeyondGrace(rec, now = Date.now()) {
  return Boolean(rec && rec.expiresAt && !rec.activatedAt && Date.parse(rec.expiresAt) + EXPIRY_GRACE_MS < now);
}
async function deleteTokenEverywhere(env, token) {
  try { await env.TOKENS_KV.delete(token); } catch { /* swept on the next encounter */ }
  try { await env.TOKENS_KV.delete(`id:${await sha256Hex(token)}`); } catch { /* swept on the next encounter */ }
}
/** Token gate (insert device attestation here later, without touching adapters). Fails closed. */
export function withTokenAuth(handler) {
  return async (req, env = {}) => {
    if (req.method === 'OPTIONS') return handler(req, env);
    const { pathname } = new URL(req.url);
    if (isPublic(pathname) || pathname.startsWith('/api/v1/admin/')) return handler(req, env);
    const route = parseRoute(pathname);
    let valid = false;
    if (!valid && route && env.TOKENS_KV?.get) {
      try {
        const raw = await env.TOKENS_KV.get(route.token);
        if (raw) {
          valid = true;
          let rec = null;
          try { rec = JSON.parse(raw); } catch { rec = null; }
          // Fresh links expire after 15 minutes unless connected first.
          // The first authenticated request activates the token for good.
          if (rec && rec.expiresAt && !rec.activatedAt) {
            if (expiredBeyondGrace(rec)) { await deleteTokenEverywhere(env, route.token); valid = false; }
            else if (Date.parse(rec.expiresAt) < Date.now()) valid = false;
            else {
              rec.activatedAt = new Date().toISOString();
              try { await env.TOKENS_KV.put(route.token, JSON.stringify(rec)); } catch { /* activation retries on the next request */ }
            }
          }
        }
      } catch { valid = false; }
    }
    if (!valid) return json({ error: 'Unauthorized' }, 401);
    return handler(req, env);
  };
}
/**
 * Approximate fixed-window counter in KV (Pages has no ratelimits binding).
 * Races undercount; that is acceptable for a ceiling, same as the binding's
 * per-location approximation. Returns true when the request may proceed.
 */
async function kvLimit(env, key, limit, windowSec) {
  const kv = env.TOKENS_KV;
  if (!kv?.get || !kv?.put) return true;
  const win = Math.floor(Date.now() / 1000 / windowSec);
  const k = `rl:${key}:${win}`;
  let count = 0;
  try { count = parseInt(await kv.get(k) || '0', 10) || 0; } catch { return true; }
  if (count >= limit) return false;
  try { await kv.put(k, String(count + 1), { expirationTtl: windowSec * 2 }); } catch { /* fail open */ }
  return true;
}
const windowRetryAfter = windowSec => Math.max(1, windowSec - (Math.floor(Date.now() / 1000) % windowSec));
/** Per-IP limit: ratelimits binding when bound, else the KV counter. */
export function withRateLimit(handler) {
  return async (req, env = {}) => {
    if (req.method === 'OPTIONS' || isPublic(new URL(req.url).pathname)) return handler(req, env);
    const limiter = env.REQUEST_LIMITER;
    const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
    if (!limiter?.limit) {
      if (!await kvLimit(env, `req:${ip}`, 240, 60))
        return json({ error: 'Too many requests' }, 429, { 'Retry-After': String(windowRetryAfter(60)) });
      return handler(req, env);
    }
    try {
      const { success } = await limiter.limit({ key: ip });
      if (!success) return json({ error: 'Too many requests' }, 429, { 'Retry-After': '60' });
    } catch { /* fail open on binding errors */ }
    return handler(req, env);
  };
}
/** PAUSED=true: search/stream answer 503 (manifests still served), before limiter/auth. */
export const PAUSED_RETRY_S = 21600;
export function withPause(handler) {
  return async (req, env = {}) => {
    if (env.PAUSED !== 'true' || req.method === 'OPTIONS') return handler(req, env);
    const route = parseRoute(new URL(req.url).pathname);
    if (!route || (route.rest[0] !== 'search' && route.rest[0] !== 'stream')) return handler(req, env);
    return json({ error: 'Paused by its owner', paused: true }, 503, { 'Retry-After': String(PAUSED_RETRY_S) });
  };
}
// Admin API: password login, KV tokens; the static web/ UI talks to this.
const SESSION_COOKIE = 'admin_session';
const SESSION_TTL_S = 12 * 3600;
function sessionSecret(env) { return env.ADMIN_SESSION_SECRET || env.ADMIN_PASSWORD || ''; }
async function sha256Hex(msg) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(msg));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(msg));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function validSession(req, env) {
  const secret = sessionSecret(env);
  if (!secret) return false;
  const auth = req.headers.get('Authorization') || '';
  const cookie = (req.headers.get('Cookie') || '').split(';').map(s => s.trim()).find(s => s.startsWith(SESSION_COOKIE + '='));
  const raw = auth.startsWith('Bearer ') ? auth.slice(7) : cookie ? cookie.slice(SESSION_COOKIE.length + 1) : '';
  const [exp, sig] = raw.split('.');
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000) return false;
  return ctEqual(sig, await hmacHex(secret, exp));
}
async function jsonBody(req) {
  const raw = await req.text();
  if (raw.length > 4096) return null;
  try { return JSON.parse(raw || '{}'); } catch { return null; }
}
function fingerprint(token) { return token.length >= 4 ? token.slice(-4) : ''; }
function corsFor(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = String(env.ADMIN_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Vary': 'Origin' };
}
const aj = (req, env, data, status = 200, headers = {}) => json(data, status, { ...corsFor(req, env), ...headers });
export function withAdmin(handler) {
  return async (req, env = {}) => {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/v1/admin/')) return handler(req, env);
    const p = url.pathname.slice(7); // strip "/api/v1", leaving "/admin/..."
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...cors, ...corsFor(req, env),
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } });
    }
    if (p === '/admin/api/me') {
      if (req.method !== 'GET') return aj(req, env, { error: 'Method not allowed' }, 405);
      const configured = !!env.ADMIN_PASSWORD;
      return aj(req, env, { configured, authed: configured && await validSession(req, env) });
    }
    if (p === '/admin/login') {
      if (req.method !== 'POST') return aj(req, env, { error: 'Method not allowed' }, 405);
      if (!env.ADMIN_PASSWORD) return aj(req, env, { error: 'Admin login is not configured' }, 503);
      const limiter = env.ADMIN_LIMITER || env.REQUEST_LIMITER;
      const loginIp = req.headers.get('CF-Connecting-IP') || 'unknown';
      if (limiter?.limit) {
        try {
          const { success } = await limiter.limit({ key: `admin-login:${loginIp}` });
          if (!success) return aj(req, env, { error: 'Too many attempts' }, 429, { 'Retry-After': '60' });
        } catch { /* fail open on binding errors */ }
      } else if (!await kvLimit(env, `login:${loginIp}`, 10, 60)) {
        return aj(req, env, { error: 'Too many attempts' }, 429, { 'Retry-After': String(windowRetryAfter(60)) });
      }
      const body = await jsonBody(req);
      if (!body || !ctEqual(String(body.password ?? ''), env.ADMIN_PASSWORD)) return aj(req, env, { error: 'Invalid password' }, 401);
      const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_S;
      const value = `${exp}.${await hmacHex(sessionSecret(env), String(exp))}`;
      return aj(req, env, { ok: true, session: value }, 200, { 'Set-Cookie': `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${SESSION_TTL_S}` });
    }
    if (p === '/admin/logout') {
      if (req.method !== 'POST') return aj(req, env, { error: 'Method not allowed' }, 405);
      return aj(req, env, { ok: true }, 200, { 'Set-Cookie': `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0` });
    }
    if (!(await validSession(req, env))) return aj(req, env, { error: 'Unauthorized' }, 401);
    if (p !== '/admin/api/tokens') return aj(req, env, { error: 'Not found' }, 404);
    if (req.method === 'GET') {
      const rows = [];
      if (env.TOKENS_KV?.list) {
        let cursor;
        do {
          const page = await env.TOKENS_KV.list(cursor ? { cursor } : {});
          for (const { name } of page.keys) {
            if (name.startsWith('id:') || name.startsWith('rl:')) continue;
            let label = '', createdAt = null, expiresAt = null, activatedAt = null, sweep = false;
            try {
              const v = JSON.parse(await env.TOKENS_KV.get(name) || '{}');
              label = v.label || ''; createdAt = v.createdAt || null;
              expiresAt = v.expiresAt || null; activatedAt = v.activatedAt || null;
              sweep = expiredBeyondGrace(v);
            } catch { /* keep blanks */ }
            if (sweep) { await deleteTokenEverywhere(env, name); continue; }
            const status = activatedAt ? 'active' : (expiresAt && Date.parse(expiresAt) < Date.now() ? 'expired' : (expiresAt ? 'pending' : 'active'));
            rows.push({ id: await sha256Hex(name), label, createdAt, expiresAt, activatedAt, status, fingerprint: fingerprint(name), source: 'kv' });
          }
          cursor = page.list_complete ? null : page.cursor;
        } while (cursor);
      }
      return aj(req, env, rows);
    }
    if (req.method === 'POST') {
      if (!env.TOKENS_KV?.put) return aj(req, env, { error: 'Token storage (KV) is not configured' }, 503);
      const body = await jsonBody(req);
      if (!body) return aj(req, env, { error: 'Invalid request' }, 400);
      const label = String(body.label ?? '').trim().slice(0, 64);
      if (!label) return aj(req, env, { error: 'Label is required' }, 400);
      const bytes = new Uint8Array(32); crypto.getRandomValues(bytes);
      const token = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
      const createdAt = new Date();
      const expiresAt = new Date(createdAt.getTime() + 15 * 60 * 1000).toISOString();
      await env.TOKENS_KV.put(token, JSON.stringify({ label, createdAt: createdAt.toISOString(), expiresAt, activatedAt: null }));
      await env.TOKENS_KV.put(`id:${await sha256Hex(token)}`, token);
      return aj(req, env, { token, label, expiresAt });
    }
    if (req.method === 'DELETE') {
      if (!env.TOKENS_KV?.delete) return aj(req, env, { error: 'Token storage (KV) is not configured' }, 503);
      const body = await jsonBody(req);
      const id = typeof body?.id === 'string' ? body.id : '';
      if (!/^[0-9a-f]{64}$/.test(id)) return aj(req, env, { error: 'Invalid request' }, 400);
      let token = await env.TOKENS_KV.get(`id:${id}`);
      if (!token && env.TOKENS_KV.list) {
        // Index miss (KV eventual consistency, or a lost index write):
        // find the token by scanning keys for a hash match.
        let cursor;
        do {
          const page = await env.TOKENS_KV.list(cursor ? { cursor } : {});
          for (const { name } of page.keys) {
            if (name.startsWith('id:') || name.startsWith('rl:')) continue;
            if (ctEqual(await sha256Hex(name), id)) { token = name; break; }
          }
          cursor = page.list_complete ? null : page.cursor;
        } while (!token && cursor);
      }
      if (!token) return aj(req, env, { error: 'Not found' }, 404);
      await env.TOKENS_KV.delete(token);
      await env.TOKENS_KV.delete(`id:${id}`);
      return aj(req, env, { ok: true });
    }
    return aj(req, env, { error: 'Method not allowed' }, 405);
  };
}
export function createWorker(options) {
  return withPause(withRateLimit(withTokenAuth(withAdmin(createAddon(options)))));
}

