import { json } from '../core/http.mjs';
import { isPublic, parseRoute } from '../sources/index.mjs';
import { sha256Hex } from './session.mjs';

export const EXPIRY_GRACE_MS = 10 * 60 * 1000;
export function expiredBeyondGrace(rec, now = Date.now()) {
  return Boolean(rec && rec.expiresAt && !rec.activatedAt && Date.parse(rec.expiresAt) + EXPIRY_GRACE_MS < now);
}
export async function deleteTokenEverywhere(env, token) {
  try { await env.TOKENS_KV.delete(token); } catch { /* swept on the next encounter */ }
  try { await env.TOKENS_KV.delete(`id:${await sha256Hex(token)}`); } catch { /* swept on the next encounter */ }
}
/** Token gate (insert device attestation here later, without touching adapters). Fails closed. */
export function withTokenAuth(handler) {
  return async (req, env = {}) => {
    if (req.method === 'OPTIONS') return handler(req, env);
    const { pathname } = new URL(req.url);
    if (isPublic(pathname) || pathname.startsWith('/api/v1/admin/')) return handler(req, env);
    const route = parseRoute(pathname);
    let valid = false;
    if (route && env.TOKENS_KV?.get) {
      try {
        const raw = await env.TOKENS_KV.get(route.token);
        if (raw) {
          valid = true;
          let rec = null;
          try { rec = JSON.parse(raw); } catch { rec = null; }
          // Fresh links expire after 15 minutes unless connected first.
          // The first authenticated request activates the token for good.
          if (rec && rec.expiresAt && !rec.activatedAt) {
            if (expiredBeyondGrace(rec)) { await deleteTokenEverywhere(env, route.token); valid = false; }
            else if (Date.parse(rec.expiresAt) < Date.now()) valid = false;
            else {
              rec.activatedAt = new Date().toISOString();
              try { await env.TOKENS_KV.put(route.token, JSON.stringify(rec)); } catch { /* activation retries on the next request */ }
            }
          }
        }
      } catch { valid = false; }
    }
    if (!valid) return json({ error: 'Unauthorized' }, 401);
    return handler(req, env);
  };
}
