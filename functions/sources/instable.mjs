import { SourceError } from '../core/errors.mjs';
import { text } from '../core/ids.mjs';

const DEFAULT_BASE = 'https://instable.arcod.xyz';

function headersFor(base) {
  return {
    accept: 'application/json',
    'accept-language': 'en-US,en;q=0.9',
    'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131 Safari/537.36',
    referer: `${base}/`,
    origin: base,
  };
}
function toTrack(raw) {
  const performer = raw.performer && typeof raw.performer === 'object' ? raw.performer : undefined;
  const album = raw.album && typeof raw.album === 'object' ? raw.album : undefined;
  const image = album && album.image && typeof album.image === 'object' ? album.image : undefined;
  return {
    upstreamId: String(raw.id ?? ''),
    title: typeof raw.title === 'string' ? raw.title.trim() : '',
    artist: performer && typeof performer.name === 'string' ? performer.name.trim() : '',
    album: typeof album?.title === 'string' ? album.title : '',
    duration: Number(raw.duration),
    artworkURL: typeof image?.large === 'string' ? image.large : '',
    format: typeof raw.maximum_bit_depth === 'number' ? 'flac' : undefined,
    audioQuality: typeof raw.maximum_bit_depth === 'number' ? 'LOSSLESS' : undefined,
  };
}

export function createInstableSource(ctx) {
  const baseOf = env => String(env?.INSTABLE_BASE_URL || DEFAULT_BASE).replace(/\/$/, '');
  return {
    manifest: {
      id: 'com.grayguava.losslessaddon.instable', name: 'Instable (invite)',
      description: 'Tracks via the public Instable resolver. Header verification still applies; availability depends on that service.',
    },
    async search(q, _quality, env) {
      const base = baseOf(env);
      const data = await ctx.request(`${base}/api/search?q=${encodeURIComponent(q)}`, { headers: headersFor(base), timeoutMs: 15000 });
      if (data?.success === false) throw new SourceError(String(data.error || 'Instable request failed'));
      const items = Array.isArray(data?.data?.tracks?.items) ? data.data.tracks.items : [];
      return items.flatMap(raw => {
        if (!raw || typeof raw !== 'object') return [];
        const t = toTrack(raw);
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(t.upstreamId) || !t.title || !t.artist || !(t.duration > 0 && t.duration <= 86400)) return [];
        return [{ id: ctx.encode('instable', t.upstreamId), title: t.title, artist: t.artist, album: t.album,
          duration: t.duration, artworkURL: t.artworkURL,
          ...(t.format ? { format: t.format, audioQuality: t.audioQuality } : {}) }];
      }).slice(0, 20);
    },
    async resolveTarget(id, env) {
      if (id.length !== 2 || typeof id[1] !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id[1])) {
        throw new SourceError('Invalid recording ID', 400);
      }
      const base = baseOf(env);
      const data = await ctx.request(`${base}/api/player/stream/${encodeURIComponent(id[1])}?quality=27`, { headers: headersFor(base), timeoutMs: 15000 });
      const url = typeof data?.url === 'string' ? data.url : '';
      if (!/^https:\/\//i.test(url)) throw new SourceError('The source did not return an available audio link', 404);
      return { url, catalogueDuration: 0 };
    },
  };
}
