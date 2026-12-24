import { createMemo } from './core/cache.mjs';
import { SourceError } from './core/errors.mjs';
import { cors, createUpstreamClient, json } from './core/http.mjs';
import { opaque, unpack } from './core/ids.mjs';
import { COMBINED_MANIFEST, SOURCE_NAMES, createSources, isPublic, parseRoute } from './sources/index.mjs';
import { createResolver } from './stream/resolve.mjs';

function manifestFor(sources, name, displayName) {
  const meta = name === 'all' ? COMBINED_MANIFEST : sources[name].manifest;
  return { ...meta, ...(displayName ? { name: displayName } : {}), version: '1.0.0', resources: ['search', 'stream'], allowDownloads: true,
    checkValidLossless: false, settings: [{ key: 'quality', type: 'select', default: 'lossless', options: [
      { label: 'Verified FLAC', value: 'lossless' },
      { label: 'Any FLAC', value: 'flac' },
      { label: 'Hi-Res FLAC', value: 'hires' } ] }] };
}

export function createAddon({ fetcher = fetch, now = Date.now } = {}) {
  const client = createUpstreamClient({ fetcher, now });
  const memo = createMemo(now);
  const ctx = { request: client.request, resolveLink: client.resolveLink, memo, encode: (src, ...parts) => opaque([src, ...parts]) };
  const sources = createSources(ctx);
  const resolve = createResolver(ctx, sources);
  // Combined search skips sources that keep failing (public resolvers die
  // often); per-source routes always try. Backoff doubles per failure, cap 5 min.
  const failures = new Map();
  async function searchGuarded(s, q, quality, env) {
    const st = failures.get(s);
    if (st && st.until > Date.now()) return [];
    try {
      const rows = await memo(`${s}:search:${quality}:${q}`, 60000, () => sources[s].search(q, quality, env));
      failures.delete(s);
      return rows;
    } catch (e) {
      const count = (st?.count || 0) + 1;
      failures.set(s, { count, until: Date.now() + Math.min(300000, 30000 * count) });
      throw e;
    }
  }
  return async (req, env = {}) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET') return json({ error: 'Method not allowed' }, 405, { Allow: 'GET, OPTIONS' });
    const url = new URL(req.url);
    if (isPublic(url.pathname)) return json({ status: 'ok', service: 'lossless-addon' });
    const route = parseRoute(url.pathname);
    if (!route || (route.source && !Object.hasOwn(sources, route.source))) return json({ error: 'Not found' }, 404);
    const { source, rest } = route;
    try {
      if (rest.join('/') === 'manifest.json') {
        let displayName;
        if (!source && env.TOKENS_KV?.get) {
          try {
            const rec = JSON.parse(await env.TOKENS_KV.get(route.token) || '{}');
            const uname = rec.username || rec.label || '';
            if (uname) displayName = `${uname.charAt(0).toUpperCase()}${uname.slice(1)}'s private addon`;
          } catch { /* fall back to the default manifest name */ }
        }
        return json(manifestFor(sources, source || 'all', displayName));
      }
      if (rest.join('/') === 'health') return json({ status: 'adapter-ready', source, upstreamVerified: false,
        note: 'Adapter availability only. Resolve a recording to check its lossless header.' });
      const rawQuality = (url.searchParams.get('quality') || 'lossless').toLowerCase();
      const quality = rawQuality === 'best' ? 'flac' : rawQuality; // pre-picker clients stored 'best'
      if (!['lossless', 'flac', 'hires'].includes(quality)) return json({ error: 'Unsupported quality; choose lossless, flac, or hires' }, 400);
      if (rest.length === 1 && rest[0] === 'search') {
        const q = (url.searchParams.get('q') || '').trim();
        if (q.length > 200) return json({ error: 'Search is too long' }, 400);
        if (!q) return json({ tracks: [] });
        if (source) {
          const tracks = await memo(`${source}:search:${quality}:${q}`, 60000, () => sources[source].search(q, quality, env));
          return json({ tracks });
        }
        const settled = await Promise.allSettled(SOURCE_NAMES.map(s => searchGuarded(s, q, quality, env)));
        const tracks = settled.flatMap(r => r.status === 'fulfilled' ? r.value : []).slice(0, 60);
        if (!tracks.length && settled.some(r => r.status === 'rejected')) throw settled.find(r => r.status === 'rejected').reason;
        return json({ tracks });
      }
      if (rest.length === 2 && rest[0] === 'stream') {
        let streamSource = source;
        if (!streamSource) {
          const id = unpack(rest[1]);
          streamSource = Array.isArray(id) ? id[0] : null;
          if (!streamSource || !Object.hasOwn(sources, streamSource)) throw new SourceError('Invalid recording ID', 400);
        }
        const stream = await memo(`${streamSource}:stream:${quality}:${rest[1]}`, 30000, () => resolve(streamSource, rest[1], quality, env));
        return json(stream);
      }
      return json({ error: 'Not found' }, 404);
    } catch (e) {
      return json({ error: e instanceof SourceError ? e.message : 'Invalid source response' }, e instanceof SourceError ? e.status : 502,
        e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {});
    }
  };
}
