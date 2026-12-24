import { SourceError } from '../core/errors.mjs';
import { names, text } from '../core/ids.mjs';

const DEFAULT_BASE = 'https://music-api.gdstudio.xyz/api.php';
const SITE_URL = 'https://music.gdstudio.xyz/';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';

function isJooxHost(host) {
  return host === 'joox.com' || host.endsWith('.joox.com');
}
function jooxMediaUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new SourceError('Invalid JOOX audio link', 502); }
  if (url.protocol !== 'https:' || !isJooxHost(url.hostname)) {
    throw new SourceError('The source returned an unsupported audio host', 502);
  }
  return url.toString();
}

export function createJooxSource(ctx) {
  const baseOf = env => String(env?.GDSTUDIO_BASE_URL || DEFAULT_BASE);
  const headers = {
    accept: 'application/json, text/javascript, */*;q=0.9',
    'user-agent': BROWSER_UA,
    origin: SITE_URL.slice(0, -1),
    referer: SITE_URL,
    'x-requested-with': 'XMLHttpRequest',
  };
  return {
    manifest: {
      id: 'com.grayguava.losslessaddon.joox', name: 'JOOX (invite)',
      description: 'JOOX catalogue via the public GDStudio music API. FLAC renditions are header-checked before playback.',
    },
    async search(q, _quality, env) {
      const params = new URLSearchParams({ types: 'search', source: 'joox', name: q, count: '20', pages: '1' });
      const body = await ctx.request(`${baseOf(env)}?${params}`, { headers, timeoutMs: 8500 });
      if (!Array.isArray(body)) throw new SourceError('JOOX returned an invalid search response');
      const seen = new Set();
      return body.flatMap(row => {
        if (!row || typeof row !== 'object') return [];
        const id = String(row.id ?? '').trim();
        const title = text(row.name || row.title);
        const artist = names(row.artist);
        const dur = Number(row.play_duration ?? row.duration);
        const duration = Number.isFinite(dur) && dur > 0 ? Math.round(dur) : 0; // GDStudio search omits duration
        if (!id || id.length > 512 || !title || !artist || seen.has(id)) return [];
        seen.add(id);
        return [{ id: ctx.encode('joox', id), title, artist, album: text(row.album), duration, artworkURL: '' }];
      }).slice(0, 20);
    },
    async resolveTarget(id, env) {
      if (id.length !== 2 || typeof id[1] !== 'string' || !/^[A-Za-z0-9_\-=]{1,512}$/.test(id[1])) {
        throw new SourceError('Invalid recording ID', 400);
      }
      let lastError = null;
      for (const br of ['999', '740']) {
        try {
          const params = new URLSearchParams({ types: 'url', source: 'joox', id: id[1], br });
          const body = await ctx.request(`${baseOf(env)}?${params}`, { headers, timeoutMs: 8500 });
          const url = typeof body?.url === 'string' ? body.url : '';
          if (!url) continue;
          return { url: jooxMediaUrl(url), catalogueDuration: 0 };
        } catch (e) { lastError = e; }
      }
      if (lastError) throw lastError;
      throw new SourceError('The source did not return an available audio link', 404);
    },
  };
}
