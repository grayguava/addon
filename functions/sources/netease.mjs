import { SourceError } from '../core/errors.mjs';
import { names, text } from '../core/ids.mjs';

const NETEASE = 'https://music.163.com';
const METING = 'https://api.qijieya.cn/meting/';

/**
 * Only NetEase audio CDN hosts may ever become stream URLs. The Meting
 * redirect chain is validated hop by hop through this check.
 */
export function neteaseMediaUrl(value, base) {
  let url;
  try { url = new URL(value, base); } catch { throw new SourceError('Invalid NetEase audio link'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !(url.hostname === 'music.126.net' || url.hostname.endsWith('.music.126.net'))) {
    throw new SourceError('The source returned an unsupported audio host');
  }
  return url.toString();
}

export function createNeteaseSource(ctx) {
  return {
    manifest: {
      id: 'com.grayguava.losslessaddon.netease', name: 'NetEase (invite)',
      description: 'NetEase catalogue with public Meting audio resolution. Native FLAC is checked before playback; availability and original resolution vary by recording.',
    },
    async search(q) {
      const params = new URLSearchParams({ s: q, type: '1', limit: '20' });
      const data = await ctx.request(`${NETEASE}/api/cloudsearch/pc?${params}`);
      if (data.code !== 200 || (!Array.isArray(data.result?.songs) && data.result?.songCount !== 0)) {
        throw new SourceError('NetEase returned an unavailable catalogue');
      }
      return (data.result.songs || []).slice(0, 20).flatMap(t => {
        if (!t) return [];
        const id = String(t.id || ''), title = text(t.name), artist = names(t.ar || t.artists);
        const duration = Number(t.dt || t.duration) / 1000;
        if (!/^[1-9][0-9]{0,15}$/.test(id) || !title || !artist || !(duration > 0 && duration <= 86400)) return [];
        return [{ id: ctx.encode('netease', id), title, artist, duration,
          album: text(t.al?.name || t.album?.name),
          artworkURL: text(t.al?.picUrl || t.album?.picUrl).replace(/^http:\/\//, 'https://'),
          isrc: text(t.isrc) }];
      });
    },
    async resolveTarget(id) {
      if (id.length !== 2 || typeof id[1] !== 'string' || !/^[1-9][0-9]{0,15}$/.test(id[1])) {
        throw new SourceError('Invalid recording ID', 400);
      }
      const params = new URLSearchParams({ server: 'netease', type: 'url', id: id[1], br: '999000' });
      const url = await ctx.resolveLink(`${METING}?${params}`, u => neteaseMediaUrl(u));
      return { url, catalogueDuration: 0 };
    },
  };
}
