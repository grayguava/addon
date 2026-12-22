import { SourceError } from '../core/errors.mjs';
import { isFlac, names, safeFile, seconds, text } from '../core/ids.mjs';
import { ARCHIVE, MUSOPEN_ITEM, archiveFileTarget, createArchiveApi } from './archive.mjs';

export function createMusopenSource(ctx) {
  const api = createArchiveApi(ctx);
  return {
    manifest: {
      id: 'com.grayguava.losslessaddon.musopen', name: 'Musopen (invite)',
      description: 'Musopen collection on Internet Archive: original classical FLAC recordings. Collection credits are preserved when performer metadata is absent.',
    },
    async search(q, quality = 'lossless') {
      const data = await api.metadata(MUSOPEN_ITEM);
      if (!Array.isArray(data.files)) throw new SourceError('Musopen archive returned an invalid catalogue');
      const normalize = value => String(value).normalize('NFKC').toLowerCase();
      const terms = normalize(q).match(/[\p{L}\p{N}]+/gu) || [];
      if (!terms.length) return [];
      return data.files.flatMap(f => {
        if (!isFlac(f.format) || !safeFile(f.name)) return [];
        if (quality === 'hires' && !/^24bit/i.test(f.format || '')) return [];
        // This curated collection uses descriptive filenames, unlike arbitrary Archive uploads.
        const title = text(f.title) || f.name.split('/').at(-1).replace(/\.flac$/i, '');
        const artist = names(f.creator || f.artist || data.metadata?.creator);
        const duration = seconds(f.length);
        if (!/[\p{L}]/u.test(title) || !artist || !(duration > 0 && duration <= 86400)) return [];
        const album = f.name.includes('/') ? f.name.split('/').slice(0, -1).join(' / ') : text(data.metadata?.title);
        const haystack = normalize(`${title} ${album} ${artist} Musopen`);
        if (!terms.every(term => haystack.includes(term))) return [];
        return [{ id: ctx.encode('musopen', MUSOPEN_ITEM, f.name), title, artist, album, duration,
          artworkURL: `${ARCHIVE}/services/img/${MUSOPEN_ITEM}`, format: 'flac', audioQuality: 'LOSSLESS' }];
      }).slice(0, 40);
    },
    resolveTarget: id => archiveFileTarget(api, id, MUSOPEN_ITEM),
  };
}
