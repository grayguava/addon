import { SourceError } from '../core/errors.mjs';
import { text } from '../core/ids.mjs';

const SEARCH_URL = 'https://search.kuwo.cn/r.s';
const RESOLVERS = [
  { name: 'kxwa', base: 'https://yy.kxwa.top/lx/api/', kind: 'kxwa' },
  { name: 'haitangw', base: 'https://musicapi.haitangw.net/music/kw.php', kind: 'json' },
  { name: 'nxinxz', base: 'https://music.nxinxz.com/kw.php', kind: 'json' },
];
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';

function parseKuwo(raw) {
  let t = raw.trim().replace(/^\s*\w+\s*\(/, '').replace(/\);?\s*$/, '');
  try { return JSON.parse(t); } catch { /* Kuwo may emit non-standard JSON. */ }
  t = t.replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
    .replace(/'((?:\\.|[^'\\])*)'/g, (_m, value) => JSON.stringify(value.replace(/\\'/g, "'")));
  try { return JSON.parse(t); } catch { return null; }
}
function decodeHtml(value) {
  let t = String(value).replace(/\\u([0-9a-f]{4})/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
  for (let i = 0; i < 3; i++) {
    const decoded = t
      .replace(/&nbsp;/gi, ' ').replace(/&quot;/gi, '"').replace(/&apos;|&#39;/gi, "'")
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&')
      .replace(/&#(\d+);/g, (_m, n) => { const cp = Number(n); return cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' '; })
      .replace(/&#x([0-9a-f]+);/gi, (_m, h) => { const cp = parseInt(h, 16); return cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' '; });
    if (decoded === t) break;
    t = decoded;
  }
  return t.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}
function cleanArtist(value) {
  return decodeHtml(value)
    .replace(/\s*[\\/]*\\[\\/]*\s*&?\s*/g, ', ')
    .replace(/\s*\/{2,}\s*&?\s*/g, ', ')
    .replace(/\s*&\s*/g, ', ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/(?:,\s*){2,}/g, ', ')
    .replace(/^,\s*|,\s*$/g, '')
    .replace(/\s+/g, ' ').trim();
}
function str(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() || undefined : undefined;
}
function kuwoArtwork(value) {
  const raw = str(value);
  if (!raw || raw.startsWith('../')) return '';
  const normalized = raw.startsWith('//') ? 'https:' + raw : raw.startsWith('http') ? raw :
    'https://img2.kuwo.cn/star/albumcover/' + raw.replace(/^\/+/, '').replace(/^120\//, '300/');
  try {
    const url = new URL(normalized);
    return url.protocol === 'https:' && /(^|\.)kuwo\.(?:cn|com)$/i.test(url.hostname) ? url.toString() : '';
  } catch { return ''; }
}
function isKuwoAudioHost(host) {
  const h = host.toLowerCase();
  return h === 'kuwo.cn' || h.endsWith('.kuwo.cn') || h === 'kuwo.com' || h.endsWith('.kuwo.com');
}
function safeAudioUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const ok = url.protocol === 'https:' && (isKuwoAudioHost(url.hostname) ||
      (url.hostname === 'yy.kxwa.top' && url.pathname.toLowerCase().endsWith('/kwplay.php')));
    return ok ? url : null;
  } catch { return null; }
}

export function createKuwoSource(ctx) {
  return {
    manifest: {
      id: 'com.grayguava.losslessaddon.kuwo', name: 'Kuwo (invite)',
      description: 'Kuwo catalogue via official search and public resolvers. FLAC is header-checked before playback.',
    },
    async search(q) {
      const params = new URLSearchParams({
        client: 'kt', all: q, uid: '0', ver: 'kwplayer_ar_9.2.2.1', vipver: '1',
        show_copyright_off: '1', new_format: '1', ft: 'music', rformat: 'json',
        encoding: 'utf8', pn: '0', rn: '30',
      });
      const rawText = await ctx.request(`${SEARCH_URL}?${params}`, {
        headers: { accept: 'application/json,text/plain,*/*', 'user-agent': BROWSER_UA }, timeoutMs: 8500, rawText: true,
      });
      const parsed = parseKuwo(rawText);
      if (!parsed || !Array.isArray(parsed.abslist)) throw new SourceError('Kuwo returned an invalid search response');
      const seen = new Set();
      return parsed.abslist.flatMap(row => {
        if (!row || typeof row !== 'object') return [];
        const rawDc = str(row.DC_TARGETID);
        const dcId = rawDc && rawDc !== '0' ? rawDc : undefined;
        const musicRid = str(row.MUSICRID)?.replace(/^MUSIC_/i, '');
        const resolverId = dcId ?? musicRid;
        const title = str(row.SONGNAME) ?? str(row.NAME) ?? '';
        const formats = str(row.FORMATS) ?? '';
        const minfo = str(row.MINFO) ?? '';
        if (!resolverId || !/^\w[\w-]{0,127}$/.test(resolverId) ||
            (musicRid !== undefined && !/^\w[\w-]{0,127}$/.test(musicRid)) ||
            !title || seen.has(resolverId)) return [];
        if (!/\b(?:AL|HIR|EX)?FLAC\b/i.test(formats) && !/format:flac/i.test(minfo)) return [];
        seen.add(resolverId);
        const dur = Number(row.DURATION);
        const duration = Number.isFinite(dur) && dur > 0 ? Math.round(dur) : 0;
        return [{ id: ctx.encode('kuwo', dcId ?? '', musicRid ?? '', String(duration)),
          title: decodeHtml(title), artist: cleanArtist(str(row.ARTIST) ?? 'Kuwo'),
          album: decodeHtml(str(row.ALBUM) ?? ''), duration,
          artworkURL: kuwoArtwork(row.web_albumpic_short) || kuwoArtwork(row.hts_MVPIC) || kuwoArtwork(row.albumpic) || kuwoArtwork(row.pic),
          format: 'flac', audioQuality: 'LOSSLESS' }];
      }).slice(0, 20);
    },
    async resolveTarget(id) {
      if (id.length !== 4) throw new SourceError('Invalid recording ID', 400);
      const [, dcPart, ridPart, durPart] = id;
      const dcId = dcPart || ridPart;
      const musicRid = ridPart || dcPart;
      if (!dcId || !/^\w[\w-]{0,127}$/.test(dcId) || !musicRid || !/^\w[\w-]{0,127}$/.test(musicRid)) {
        throw new SourceError('Invalid recording ID', 400);
      }
      const attempts = RESOLVERS.map(async resolver => {
        const endpoint = new URL(resolver.base);
        if (resolver.kind === 'kxwa') {
          endpoint.searchParams.set('source', 'kw');
          endpoint.searchParams.set('songmid', dcId);
          endpoint.searchParams.set('quality', 'flac');
        } else {
          endpoint.searchParams.set('id', musicRid);
          endpoint.searchParams.set('level', 'lossless');
          endpoint.searchParams.set('type', 'json');
        }
        const body = await ctx.request(endpoint.toString(), {
          headers: { accept: 'application/json,text/plain,*/*', 'user-agent': resolver.kind === 'kxwa' ? 'lx-music' : BROWSER_UA },
        });
        const doc = body && typeof body === 'object' && body.data && typeof body.data === 'object' ? body.data : body;
        if (!doc || typeof doc !== 'object' || (doc.code !== undefined && Number(doc.code) !== 200)) {
          throw new SourceError(`${resolver.name} returned no stream`, 502);
        }
        const audio = safeAudioUrl(doc.url);
        if (!audio || /\.(mp3|m4a|aac|ogg|opus|kwm)(?:$|\?)/i.test(audio.pathname + audio.search)) {
          throw new SourceError(`${resolver.name} returned no FLAC stream`, 502);
        }
        return audio.toString();
      });
      try {
        const url = await Promise.any(attempts);
        const dur = Number(durPart);
        return { url, catalogueDuration: Number.isFinite(dur) && dur > 0 ? dur : 0 };
      } catch {
        throw new SourceError('No Kuwo resolver returned a FLAC stream', 502);
      }
    },
  };
}
