import { SourceError } from '../core/errors.mjs';
import { text } from '../core/ids.mjs';

const DEFAULT_BASE = 'https://qobuz-dll.foreyou.workers.dev';

function toTrack(raw) {
  const id = raw.id;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const album = raw.album && typeof raw.album === 'object' ? raw.album : undefined;
  const performer = raw.performer && typeof raw.performer === 'object' ? raw.performer : undefined;
  const image = album && album.image && typeof album.image === 'object' ? album.image : undefined;
  const artist = performer && typeof performer.name === 'string' ? performer.name.trim() : '';
  const duration = Number(raw.duration);
  if ((typeof id !== 'number' && typeof id !== 'string') || !title || !artist || !(duration > 0 && duration <= 86400)) return null;
  return {
    upstreamId: String(id), title, artist,
    album: typeof album?.title === 'string' ? album.title : '',
    duration,
    artworkURL: typeof image?.large === 'string' ? image.large : '',
    format: typeof raw.maximum_bit_depth === 'number' ? 'flac' : undefined,
    audioQuality: typeof raw.maximum_bit_depth === 'number' ? 'LOSSLESS' : undefined,
  };
}

export function createQobuzDlSource(ctx) {
  const baseOf = env => String(env?.QOBUZDL_BASE_URL || DEFAULT_BASE).replace(/\/$/, '');
  return {
    manifest: {
      id: 'com.grayguava.losslessaddon.qobuzdl', name: 'Qobuz-DL (invite)',
      description: 'Tracks via the public Qobuz-DL resolver. FLAC is header-checked before playback; availability depends on the public instance.',
    },
    async search(q, _quality, env) {
      const data = await ctx.request(`${baseOf(env)}/api/get-music?q=${encodeURIComponent(q)}&offset=0`);
      const items = Array.isArray(data?.data?.tracks?.items) ? data.data.tracks.items : [];
      if (data?.success === false) throw new SourceError(String(data.error || 'Qobuz-DL request failed'));
      return items.flatMap(raw => {
        if (!raw || typeof raw !== 'object') return [];
        const t = toTrack(raw);
        return t ? [{ id: ctx.encode('qobuzdl', t.upstreamId), title: t.title, artist: t.artist, album: t.album,
          duration: t.duration, artworkURL: t.artworkURL,
          ...(t.format ? { format: t.format, audioQuality: t.audioQuality } : {}) }] : [];
      }).slice(0, 20);
    },
    async resolveTarget(id, env) {
      if (id.length !== 2 || typeof id[1] !== 'string' || !/^\d{1,20}$/.test(id[1])) {
        throw new SourceError('Invalid recording ID', 400);
      }
      const data = await ctx.request(`${baseOf(env)}/api/download-music?track_id=${encodeURIComponent(id[1])}&quality=27`);
      const url = data?.data?.url;
      if (typeof url !== 'string' || !/^https:\/\//i.test(url)) throw new SourceError('The source did not return an available audio link', 404);
      return { url, catalogueDuration: 0 };
    },
  };
}
