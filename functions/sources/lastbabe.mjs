import { createHash } from 'node:crypto';
import { SourceError } from '../core/errors.mjs';
import { names, text } from '../core/ids.mjs';

const DEFAULT_BASE = 'https://lastbabe.velixir.run';
const MIN_TIMEOUT_MS = 15000;

export function createLastBabeSource(ctx) {
  let minted = null;
  let minting = null;

  async function mintFreshUrl(landing) {
    const root = landing.endsWith('/') ? landing : `${landing}/`;
    const challenge = await ctx.request(`${root}challenge`, { timeoutMs: MIN_TIMEOUT_MS });
    if (typeof challenge?.challenge !== 'string') throw new SourceError('LastBabe challenge was malformed');
    const difficulty = typeof challenge.difficulty === 'number' && challenge.difficulty >= 1 && challenge.difficulty <= 8
      ? challenge.difficulty : 4;
    const prefix = '0'.repeat(difficulty);
    let nonce = 0;
    let found;
    while (!found) {
      for (let i = 0; i < 20000 && !found; i++) {
        nonce += 1;
        const candidate = String(nonce);
        if (createHash('sha256').update(challenge.challenge + candidate).digest('hex').startsWith(prefix)) found = candidate;
      }
      if (!found) await new Promise(res => setTimeout(res, 0));
    }
    const mintedResp = await ctx.request(`${root}mint`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ challenge: challenge.challenge, nonce: found }),
      timeoutMs: MIN_TIMEOUT_MS,
    });
    const manifestUrl = typeof mintedResp?.manifestUrl === 'string' ? mintedResp.manifestUrl
      : typeof mintedResp?.addonUrl === 'string' ? mintedResp.addonUrl : undefined;
    if (!manifestUrl || !/^https:\/\//i.test(manifestUrl)) throw new SourceError('LastBabe mint response was malformed');
    const base = manifestUrl.replace(/\/manifest\.json$/, '').replace(/\/$/, '');
    minted = {
      base,
      expiresAt: typeof mintedResp.expiresAt === 'number' ? mintedResp.expiresAt * 1000 : Date.now() + 48 * 60 * 60 * 1000,
    };
    return base;
  }

  async function resolveBase(env) {
    const configured = String(env?.LASTBABE_BASE_URL || DEFAULT_BASE).replace(/\/$/, '');
    if (!configured.includes('lastbabe.velixir.run') || /\/e\/[^/]+\/[^/]+/.test(configured)) return configured;
    if (minted && minted.expiresAt - 60000 > Date.now()) return minted.base;
    minting ??= mintFreshUrl(configured).finally(() => { minting = null; });
    return minting;
  }

  return {
    manifest: {
      id: 'com.grayguava.losslessaddon.lastbabe', name: 'LastBabe (invite)',
      description: 'Tracks via the public LastBabe resolver (session URL minted per isolate). Header verification still applies.',
    },
    async search(q, _quality, env) {
      const base = await resolveBase(env);
      const data = await ctx.request(`${base}/search?q=${encodeURIComponent(q)}`);
      const items = Array.isArray(data?.tracks) ? data.tracks : [];
      return items.flatMap(raw => {
        if (!raw || typeof raw !== 'object') return [];
        const upstreamId = String(raw.trackId ?? raw.id ?? '');
        const title = text(raw.title);
        const artist = names(raw.artist ?? raw.artists);
        const duration = Number(raw.duration);
        if (!upstreamId || !title || !artist || !(duration > 0 && duration <= 86400)) return [];
        return [{ id: ctx.encode('lastbabe', upstreamId), title, artist,
          album: text(typeof raw.album === 'string' ? raw.album : ''),
          duration, artworkURL: text(raw.artworkURL || raw.artwork),
          ...(typeof raw.format === 'string' ? { format: raw.format } : {}) }];
      }).slice(0, 20);
    },
    async resolveTarget(id, env) {
      if (id.length !== 2 || typeof id[1] !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(id[1])) {
        throw new SourceError('Invalid recording ID', 400);
      }
      const base = await resolveBase(env);
      const data = await ctx.request(`${base}/stream/${encodeURIComponent(id[1])}?quality=LOSSLESS`);
      const url = typeof data?.url === 'string' ? data.url : '';
      if (!/^https:\/\//i.test(url)) throw new SourceError('The source did not return an available audio link', 404);
      return { url, catalogueDuration: 0 };
    },
  };
}
