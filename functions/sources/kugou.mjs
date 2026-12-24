import { SourceError } from '../core/errors.mjs';
import { text } from '../core/ids.mjs';

const SEARCH_URL = 'https://mobiles.kugou.com/api/v3/search/song';
const RESOLVER = 'https://yy.kxwa.top/lx/api/';
const HAITANG_BASES = ['https://musicapi.haitangw.net/kgqq/kg.php', 'https://music.haitangw.cc/kgqq/kg.php'];
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';

function cleanText(value) {
  return String(value).replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ').replace(/<[^>]*>/g, '').trim();
}
function positive(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}
function str(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() || undefined : undefined;
}
function kugouArtwork(value) {
  if (!value) return '';
  const raw = value.replace(/\{size\}/gi, '400').replace(/^http:\/\//i, 'https://');
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && /(^|\.)kugou\.com$/i.test(url.hostname) ? url.toString() : '';
  } catch { return ''; }
}
function isPublicHttps(url) {
  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  const labels = host.split('.');
  const isIp = labels.length === 4 && labels.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255);
  return url.protocol === 'https:' && host.includes('.') && !isIp &&
    host !== 'localhost' && !host.endsWith('.localhost') && !host.endsWith('.local') && !host.endsWith('.internal');
}
function safeKugouUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' && /(^|\.)kugou\.com$/i.test(url.hostname)) url.protocol = 'https:';
    return isPublicHttps(url) ? url : null;
  } catch { return null; }
}
function resolverValue(doc) {
  const v = doc.url ?? doc.play_url ?? doc.audio_url ?? doc.playUrl;
  return Array.isArray(v) ? v.find(x => typeof x === 'string') : v;
}
const LOSSY_EXT = /\.(mp3|m4a|aac|ogg|opus|kgm|mflac)(?:$|\?)/i;

export function createKugouSource(ctx) {
  return {
    manifest: {
      id: 'com.grayguava.losslessaddon.kugou', name: 'Kugou (invite)',
      description: 'Kugou catalogue via its mobile search API and public resolvers. FLAC (sqhash) renditions are header-checked before playback.',
    },
    async search(q) {
      const params = new URLSearchParams({ format: 'json', keyword: q, page: '1', pagesize: '30' });
      const body = await ctx.request(`${SEARCH_URL}?${params}`, {
        headers: { accept: 'application/json,*/*', 'user-agent': BROWSER_UA }, timeoutMs: 8500,
      });
      if (!body || typeof body !== 'object' || !(Number(body.status) === 1 || (body.status === undefined && Number(body.errcode ?? 0) === 0))) {
        throw new SourceError('Kugou returned an invalid search response');
      }
      const info = Array.isArray(body.data?.info) ? body.data.info : [];
      const seen = new Set();
      return info.flatMap(row => {
        if (!row || typeof row !== 'object') return [];
        const hash = str(row.hash), sqhash = str(row.sqhash);
        const title = str(row.songname) ?? str(row.songname_original) ?? '';
        if (!hash || !sqhash || !title || !/^[a-f0-9]{16,64}$/i.test(hash) ||
            !/^[a-f0-9]{16,64}$/i.test(sqhash) || seen.has(hash) ||
            (row.sqfilesize !== undefined && positive(row.sqfilesize) === undefined)) return [];
        seen.add(hash);
        const duration = positive(row.duration) || 0;
        const cover = row.trans_param && typeof row.trans_param === 'object' ? row.trans_param.union_cover : undefined;
        return [{ id: ctx.encode('kugou', hash, sqhash, String(duration), str(row.album_id) || '', str(row.album_audio_id) || ''),
          title: cleanText(title), artist: cleanText(str(row.singername) || 'Kugou'),
          album: cleanText(str(row.album_name) || ''), duration,
          artworkURL: kugouArtwork(cover) || kugouArtwork(str(row.album_sizable_cover)),
          format: 'flac', audioQuality: 'LOSSLESS' }];
      }).slice(0, 20);
    },
    async resolveTarget(id) {
      if (id.length !== 6) throw new SourceError('Invalid recording ID', 400);
      const [, hashPart, sqhashPart, durPart, albumId, albumAudioId] = id;
      const hash = hashPart || '';
      const sqhash = sqhashPart || hash;
      const expectedDuration = positive(durPart) || 0;
      if (!/^[a-f0-9]{16,64}$/i.test(hash) || !/^[a-f0-9]{16,64}$/i.test(sqhash)) {
        throw new SourceError('Invalid recording ID', 400);
      }

      const addCommon = (endpoint, key, resourceHash) => {
        endpoint.searchParams.set(key, resourceHash);
        if (albumId) endpoint.searchParams.set('album_id', albumId);
        if (albumAudioId) endpoint.searchParams.set('album_audio_id', albumAudioId);
      };
      const jsonDoc = async (endpoint, ua) => {
        const body = await ctx.request(endpoint.toString(), {
          headers: { accept: 'application/json,*/*', 'user-agent': ua }, timeoutMs: 8500,
        });
        const doc = body && typeof body === 'object' && body.data && typeof body.data === 'object' ? body.data : body;
        if (!doc || typeof doc !== 'object' || (doc.code !== undefined && Number(doc.code) !== 200)) {
          throw new SourceError('Kugou resolver returned no stream', 502);
        }
        return doc;
      };
      const resolveForHash = resourceHash => {
        const attempts = [];
        const run = resolve => attempts.push((async () => {
          const found = await resolve();
          const audio = safeKugouUrl(found);
          if (!audio || LOSSY_EXT.test(audio.pathname + audio.search)) throw new SourceError('Kugou resolver returned no FLAC stream', 502);
          return audio.toString();
        })());
        const addCommonHash = (endpoint, key) => addCommon(endpoint, key, resourceHash);
        for (const quality of ['flac24bit', 'flac']) run(async () => {
          const endpoint = new URL(RESOLVER);
          endpoint.searchParams.set('source', 'kg');
          addCommonHash(endpoint, 'songmid');
          endpoint.searchParams.set('quality', quality);
          const doc = await jsonDoc(endpoint, 'lx-music');
          if (/^(mp3|aac|m4a|ogg|opus|kgm|mflac)/i.test(String(doc.format ?? doc.ext ?? doc.extname ?? ''))) {
            throw new SourceError('kxwa returned a lossy format', 502);
          }
          return resolverValue(doc);
        });
        for (const base of HAITANG_BASES) for (const level of ['hires', 'lossless']) run(async () => {
          const endpoint = new URL(base);
          endpoint.searchParams.set('type', 'json');
          addCommonHash(endpoint, 'id');
          endpoint.searchParams.set('level', level);
          return resolverValue(await jsonDoc(endpoint, BROWSER_UA));
        });
        run(async () => {
          const endpoint = new URL('https://cocodownloader.markqq.com/api/url');
          addCommonHash(endpoint, 'id');
          endpoint.searchParams.set('hash', resourceHash);
          endpoint.searchParams.set('provider', 'kugou');
          return resolverValue(await jsonDoc(endpoint, BROWSER_UA));
        });
        run(async () => {
          const endpoint = new URL('https://api.chksz.com/api/kugou_music');
          addCommonHash(endpoint, 'id');
          endpoint.searchParams.set('hash', resourceHash);
          endpoint.searchParams.set('size', 'master');
          return resolverValue(await jsonDoc(endpoint, BROWSER_UA));
        });
        run(async () => {
          const endpoint = new URL('https://api.baka.plus/meting/');
          for (const [k, v] of Object.entries({ server: 'kugou', type: 'url', id: resourceHash, br: '2000' })) endpoint.searchParams.set(k, v);
          return ctx.resolveLink(endpoint.toString(), u => {
            const audio = safeKugouUrl(u);
            if (!audio) throw new SourceError('Kugou resolver returned an unsupported audio host', 502);
            return audio.toString();
          });
        });
        return Promise.any(attempts);
      };

      let url;
      try { url = await resolveForHash(hash); }
      catch {
        if (sqhash === hash) throw new SourceError('No Kugou resolver returned a FLAC stream', 502);
        try { url = await resolveForHash(sqhash); }
        catch { throw new SourceError('No Kugou resolver returned a FLAC stream', 502); }
      }
      return { url, catalogueDuration: expectedDuration };
    },
  };
}
