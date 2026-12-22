import { SourceError } from '../core/errors.mjs';
import { isFlac, names, safeFile, seconds, text } from '../core/ids.mjs';

export const ARCHIVE = 'https://archive.org';
export const MUSOPEN_ITEM = 'musopen-dvd-in-lossless-flac-format';

export function archiveMedia(item, file) {
  return `${ARCHIVE}/download/${encodeURIComponent(item)}/${file.split('/').map(encodeURIComponent).join('/')}`;
}
export function createArchiveApi(ctx) {
  return {
    metadata: (id, signal) => ctx.memo(`item:${id}`, 120000, () => ctx.request(`${ARCHIVE}/metadata/${encodeURIComponent(id)}`, { signal })),
  };
}
export async function archiveFileTarget(api, id, itemLock = null) {
  if (id.length !== 3 || typeof id[1] !== 'string' || !/^[\w.-]{1,160}$/.test(id[1]) || ['.', '..'].includes(id[1]) || !safeFile(id[2])) {
    throw new SourceError('Invalid recording ID', 400);
  }
  if (itemLock && id[1] !== itemLock) throw new SourceError('Invalid Musopen collection', 400);
  const data = await api.metadata(id[1]);
  const file = (data.files || []).find(f => f.name === id[2] && isFlac(f.format));
  if (!file) throw new SourceError('FLAC recording not found', 404);
  return { url: archiveMedia(id[1], id[2]), catalogueDuration: seconds(file.length) };
}

export function createArchiveSource(ctx) {
  const api = createArchiveApi(ctx);
  return {
    manifest: {
      id: 'com.grayguava.losslessaddon.archive', name: 'Archive (invite)',
      description: 'FLAC recordings from Internet Archive. Catalogue includes live recordings and independent releases; it is not a substitute for a studio catalogue.',
    },
    async search(q, quality = 'lossless') {
      // Treat user terms as literals; never accept a caller-provided Lucene expression.
      const terms = q.match(/[\p{L}\p{N}]+/gu) || [];
      if (!terms.length) return [];
      const query = `mediatype:audio AND format:Flac AND (${terms.map(t => `"${t}"`).join(' AND ')})`;
      const queryUrl = new URL(`${ARCHIVE}/advancedsearch.php`);
      for (const [k, v] of Object.entries({ q: query, 'fl[]': 'identifier', rows: '3', output: 'json' })) queryUrl.searchParams.set(k, v);
      const signal = AbortSignal.timeout(7500);
      const data = await ctx.request(queryUrl.toString(), { signal });
      if (!Array.isArray(data.response?.docs)) throw new SourceError('Internet Archive returned an invalid search response');
      const results = await Promise.allSettled(data.response.docs.slice(0, 3).map(async item => {
        const id = item.identifier;
        if (!/^[\w.-]{1,160}$/.test(id) || id === '.' || id === '..') return [];
        const data = await api.metadata(id, signal);
        const files = (data.files || []).filter(f => isFlac(f.format) && safeFile(f.name) &&
          (quality !== 'hires' || /^24bit/i.test(f.format || '')));
        return files.flatMap(f => {
          const title = text(f.title) || (files.length === 1 ? text(data.metadata?.title) : '');
          const artist = names(f.creator || f.artist || data.metadata?.creator);
          const duration = seconds(f.length);
          if (!title || !artist || !(duration > 0) || duration > 86400) return [];
          return [{ id: ctx.encode('archive', id, f.name), title, artist, duration,
            album: text(data.metadata?.title), artworkURL: `${ARCHIVE}/services/img/${encodeURIComponent(id)}`,
            format: 'flac', audioQuality: 'LOSSLESS' }];
        });
      }));
      const tracks = results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
      if (!tracks.length && results.some(r => r.status === 'rejected')) throw results.find(r => r.status === 'rejected').reason;
      return tracks.slice(0, 40);
    },
    resolveTarget: id => archiveFileTarget(api, id),
  };
}
