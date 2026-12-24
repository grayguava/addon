import { SourceError } from '../core/errors.mjs';
import { text } from '../core/ids.mjs';

const COMMONS = 'https://commons.wikimedia.org';
const LOSSLESS_MIMES = new Set(['audio/flac', 'audio/wav', 'audio/x-wav']);

function stripTags(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}
async function fetchPage(ctx, pageid) {
  const params = new URLSearchParams({
    action: 'query', prop: 'imageinfo', iiprop: 'url|mime|duration',
    pageids: String(pageid), format: 'json', formatversion: '2',
  });
  const data = await ctx.request(`${COMMONS}/w/api.php?${params}`);
  return data.query?.pages?.[0] || null;
}

export function createWikimediaSource(ctx) {
  return {
    manifest: {
      id: 'com.grayguava.losslessaddon.wikimedia', name: 'Wikimedia (invite)',
      description: 'Audio files from Wikimedia Commons with lossless formats (FLAC/WAV). Public-domain and CC media; header-checked before playback.',
    },
    async search(q) {
      const base = {
        action: 'query', prop: 'imageinfo',
        iiprop: 'url|mime|duration|extmetadata', format: 'json', formatversion: '2',
      };
      const cirrus = new URLSearchParams({
        ...base, generator: 'search', gsrsearch: `${q} filetype:audio`,
        gsrnamespace: '6', gsrlimit: '50',
      });
      let data = await ctx.request(`${COMMONS}/w/api.php?${cirrus}`);
      if (data.error?.code === 'cirrussearch-too-busy-error') {
        // Cirrus overloads often; title prefix search is a different backend.
        const prefix = new URLSearchParams({
          ...base, generator: 'prefixsearch', gpssearch: q,
          gpsnamespace: '6', gpslimit: '50',
        });
        data = await ctx.request(`${COMMONS}/w/api.php?${prefix}`);
      }
      const pages = data.query?.pages;
      if (!Array.isArray(pages)) throw new SourceError('Wikimedia Commons returned an invalid search response');
      return pages.flatMap(p => {
        const ii = p.imageinfo?.[0];
        if (!ii || !LOSSLESS_MIMES.has(ii.mime)) return [];
        const title = String(p.title || '').replace(/^File:\s*/i, '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ').trim();
        const artist = stripTags(ii.extmetadata?.Artist?.value);
        // Commons audio imageinfo often carries no duration; rows without one still resolve.
        const dur = Number(ii.duration);
        const duration = Number.isFinite(dur) && dur > 0 && dur <= 86400 ? dur : 0;
        if (!/^\d+$/.test(String(p.pageid || '')) || !title || !artist || !ii.url) return [];
        return [{ id: ctx.encode('wikimedia', String(p.pageid)), title, artist,
          album: '', duration,
          artworkURL: ii.thumburl || '',
          format: ii.mime.includes('flac') ? 'flac' : 'wav', audioQuality: 'LOSSLESS' }];
      }).slice(0, 20);
    },
    async resolveTarget(id) {
      if (id.length !== 2 || typeof id[1] !== 'string' || !/^\d+$/.test(id[1])) {
        throw new SourceError('Invalid recording ID', 400);
      }
      const page = await fetchPage(ctx, id[1]);
      const ii = page?.imageinfo?.[0];
      if (!ii?.url || !LOSSLESS_MIMES.has(ii.mime)) throw new SourceError('FLAC recording not found', 404);
      const u = new URL(ii.url);
      return { url: u.origin + u.pathname, catalogueDuration: Number(ii.duration) || 0 };
    },
  };
}
