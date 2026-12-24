import { SourceError } from '../core/errors.mjs';
import { names, text } from '../core/ids.mjs';

/**
 * Adapter for a remote BitChord add-on: proxies its /search and
 * /stream/:id JSON, then the header probe verifies the file it returns.
 * Base URLs are env-overridable so a rotated instance needs no redeploy.
 */
export function createRemoteAddonSource(ctx, { sourceName, manifest, defaultBase, envKey }) {
  const baseOf = env => String(env?.[envKey] || defaultBase).replace(/\/$/, '');
  return {
    manifest,
    async search(q, _quality, env) {
      if (!baseOf(env)) return [];
      const data = await ctx.request(`${baseOf(env)}/search?q=${encodeURIComponent(q)}&quality=LOSSLESS`);
      const items = Array.isArray(data?.tracks) ? data.tracks : Array.isArray(data) ? data : [];
      return items.flatMap(raw => {
        if (!raw || typeof raw !== 'object') return [];
        const rawId = String(raw.id ?? '');
        const title = text(raw.title);
        const artist = names(raw.artist ?? raw.artists);
        const duration = Number(raw.duration);
        if (!rawId || !title || !artist || !(duration > 0 && duration <= 86400)) return [];
        return [{ id: ctx.encode(sourceName, rawId), title, artist,
          album: text(typeof raw.album === 'string' ? raw.album : raw.album?.name),
          duration,
          artworkURL: text(raw.artworkURL || raw.artwork) }];
      }).slice(0, 20);
    },
    async resolveTarget(id, env) {
      if (!baseOf(env)) throw new SourceError('FLAC recording not found', 404);
      if (id.length !== 2 || typeof id[1] !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(id[1])) {
        throw new SourceError('Invalid recording ID', 400);
      }
      const data = await ctx.request(`${baseOf(env)}/stream/${encodeURIComponent(id[1])}?quality=LOSSLESS`);
      const url = typeof data?.url === 'string' ? data.url : '';
      if (!/^https:\/\//i.test(url)) throw new SourceError('The source did not return an available audio link', 404);
      return { url, catalogueDuration: 0 };
    },
  };
}
