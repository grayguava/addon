import { json } from '../core/http.mjs';
import { isPublic, parseRoute } from '../sources/index.mjs';

/**
 * Approximate fixed-window counter in KV (Pages has no ratelimits binding).
 * Races undercount; that is acceptable for a ceiling, same as the binding's
 * per-location approximation. Returns true when the request may proceed.
 */
export async function kvLimit(env, key, limit, windowSec) {
  const kv = env.TOKENS_KV;
  if (!kv?.get || !kv?.put) return true;
  const win = Math.floor(Date.now() / 1000 / windowSec);
  const k = `rl:${key}:${win}`;
  let count = 0;
  try { count = parseInt(await kv.get(k) || '0', 10) || 0; } catch { return true; }
  if (count >= limit) return false;
  try { await kv.put(k, String(count + 1), { expirationTtl: windowSec * 2 }); } catch { /* fail open */ }
  return true;
}
export const windowRetryAfter = windowSec => Math.max(1, windowSec - (Math.floor(Date.now() / 1000) % windowSec));
/** Per-IP limit: ratelimits binding when bound, else the KV counter. */
export function withRateLimit(handler) {
  return async (req, env = {}) => {
    if (req.method === 'OPTIONS' || isPublic(new URL(req.url).pathname)) return handler(req, env);
    const limiter = env.REQUEST_LIMITER;
    const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
    if (!limiter?.limit) {
      if (!await kvLimit(env, `req:${ip}`, 240, 60))
        return json({ error: 'Too many requests' }, 429, { 'Retry-After': String(windowRetryAfter(60)) });
      return handler(req, env);
    }
    try {
      const { success } = await limiter.limit({ key: ip });
      if (!success) return json({ error: 'Too many requests' }, 429, { 'Retry-After': '60' });
    } catch { /* fail open on binding errors */ }
    return handler(req, env);
  };
}
/** PAUSED=true: search/stream answer 503 (manifests still served), before limiter/auth. */
export const PAUSED_RETRY_S = 21600;
export function withPause(handler) {
  return async (req, env = {}) => {
    if (env.PAUSED !== 'true' || req.method === 'OPTIONS') return handler(req, env);
    const route = parseRoute(new URL(req.url).pathname);
    if (!route || (route.rest[0] !== 'search' && route.rest[0] !== 'stream')) return handler(req, env);
    return json({ error: 'Paused by its owner', paused: true }, 503, { 'Retry-After': String(PAUSED_RETRY_S) });
  };
}
