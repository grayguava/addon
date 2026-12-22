import { SourceError } from '../core/errors.mjs';
import { names, text } from '../core/ids.mjs';

const MONO = 'https://tracks.monochrome.st';

export function createMonochromeSource(ctx) {
  return {
    manifest: {
      id: 'com.grayguava.losslessaddon.monochrome', name: 'Monochrome (invite)',
      description: 'Independent adapter for Monochrome public Track Streamer. Availability and quotas depend on that service.',
    },
    async search(q) {
      const data = await ctx.request(`${MONO}/search/tracks?q=${encodeURIComponent(q)}&limit=20`);
      if (!Array.isArray(data.tracks)) throw new SourceError('Monochrome returned an invalid search response');
      return data.tracks.filter(t => t && t.playable !== false).flatMap(t => {
        const rawId = String(t.trackId || t.id || '');
        const artist = names(t.artistNames?.length ? t.artistNames : t.artists);
        const duration = Number(t.duration);
        if (!/^[\w-]{1,128}$/.test(rawId) || !text(t.title) || !artist || !Number.isFinite(duration) || duration <= 0) return [];
        return [{ id: ctx.encode('monochrome', rawId), title: t.title, artist,
          album: text(t.albumTitle || t.releaseTitle || t.release?.title),
          // Track Streamer uses milliseconds. Legacy catalogues report seconds, even for long mixes.
          duration: duration > 10_000 ? duration / 1000 : duration,
          artworkURL: text(t.artwork || t.cover), isrc: text(t.isrc), format: 'flac', audioQuality: 'LOSSLESS' }];
      }).slice(0, 20);
    },
    async resolveTarget(id) {
      if (id.length !== 2 || typeof id[1] !== 'string' || !/^[\w-]{1,128}$/.test(id[1])) throw new SourceError('Invalid recording ID', 400);
      return { url: `${MONO}/track/${encodeURIComponent(id[1])}`, catalogueDuration: 0 };
    },
  };
}
