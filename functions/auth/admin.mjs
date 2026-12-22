import { cors, json } from '../core/http.mjs';
import { kvLimit, windowRetryAfter } from './middleware.mjs';
import { SESSION_COOKIE, SESSION_TTL_S, ctEqual, hmacHex, sessionSecret, sha256Hex, validSession } from './session.mjs';
import { deleteTokenEverywhere, expiredBeyondGrace } from './token.mjs';

async function jsonBody(req) {
  const raw = await req.text();
  if (raw.length > 4096) return null;
  try { return JSON.parse(raw || '{}'); } catch { return null; }
}
function fingerprint(token) { return token.length >= 4 ? token.slice(-4) : ''; }
function corsFor(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = String(env.ADMIN_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Vary': 'Origin' };
}
const aj = (req, env, data, status = 200, headers = {}) => json(data, status, { ...corsFor(req, env), ...headers });

export function withAdmin(handler) {
  return async (req, env = {}) => {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/v1/admin/')) return handler(req, env);
    const p = url.pathname.slice(7); // strip "/api/v1", leaving "/admin/..."
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...cors, ...corsFor(req, env),
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } });
    }
    if (p === '/admin/api/me') {
      if (req.method !== 'GET') return aj(req, env, { error: 'Method not allowed' }, 405);
      const configured = !!env.ADMIN_PASSWORD;
      return aj(req, env, { configured, authed: configured && await validSession(req, env) });
    }
    if (p === '/admin/login') {
      if (req.method !== 'POST') return aj(req, env, { error: 'Method not allowed' }, 405);
      if (!env.ADMIN_PASSWORD) return aj(req, env, { error: 'Admin login is not configured' }, 503);
      const limiter = env.ADMIN_LIMITER || env.REQUEST_LIMITER;
      const loginIp = req.headers.get('CF-Connecting-IP') || 'unknown';
      if (limiter?.limit) {
        try {
          const { success } = await limiter.limit({ key: `admin-login:${loginIp}` });
          if (!success) return aj(req, env, { error: 'Too many attempts' }, 429, { 'Retry-After': '60' });
        } catch { /* fail open on binding errors */ }
      } else if (!await kvLimit(env, `login:${loginIp}`, 10, 60)) {
        return aj(req, env, { error: 'Too many attempts' }, 429, { 'Retry-After': String(windowRetryAfter(60)) });
      }
      const body = await jsonBody(req);
      if (!body || !ctEqual(String(body.password ?? ''), env.ADMIN_PASSWORD)) return aj(req, env, { error: 'Invalid password' }, 401);
      const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_S;
      const value = `${exp}.${await hmacHex(sessionSecret(env), String(exp))}`;
      return aj(req, env, { ok: true, session: value }, 200, { 'Set-Cookie': `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${SESSION_TTL_S}` });
    }
    if (p === '/admin/logout') {
      if (req.method !== 'POST') return aj(req, env, { error: 'Method not allowed' }, 405);
      return aj(req, env, { ok: true }, 200, { 'Set-Cookie': `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0` });
    }
    if (!(await validSession(req, env))) return aj(req, env, { error: 'Unauthorized' }, 401);
    if (p !== '/admin/api/tokens') return aj(req, env, { error: 'Not found' }, 404);
    if (req.method === 'GET') {
      const rows = [];
      if (env.TOKENS_KV?.list) {
        let cursor;
        do {
          const page = await env.TOKENS_KV.list(cursor ? { cursor } : {});
          for (const { name } of page.keys) {
            if (name.startsWith('id:') || name.startsWith('rl:')) continue;
            let username = '', createdAt = null, expiresAt = null, activatedAt = null, sweep = false;
            try {
              const v = JSON.parse(await env.TOKENS_KV.get(name) || '{}');
              username = v.username || v.label || ''; createdAt = v.createdAt || null;
              expiresAt = v.expiresAt || null; activatedAt = v.activatedAt || null;
              sweep = expiredBeyondGrace(v);
            } catch { /* keep blanks */ }
            if (sweep) { await deleteTokenEverywhere(env, name); continue; }
            const status = activatedAt ? 'active' : (expiresAt && Date.parse(expiresAt) < Date.now() ? 'expired' : (expiresAt ? 'pending' : 'active'));
            rows.push({ id: await sha256Hex(name), username, createdAt, expiresAt, activatedAt, status, fingerprint: fingerprint(name), source: 'kv' });
          }
          cursor = page.list_complete ? null : page.cursor;
        } while (cursor);
      }
      return aj(req, env, rows);
    }
    if (req.method === 'POST') {
      if (!env.TOKENS_KV?.put) return aj(req, env, { error: 'Token storage (KV) is not configured' }, 503);
      const body = await jsonBody(req);
      if (!body) return aj(req, env, { error: 'Invalid request' }, 400);
      const username = String(body.username ?? body.label ?? '').trim().slice(0, 64);
      if (!username) return aj(req, env, { error: 'Username is required' }, 400);
      const bytes = new Uint8Array(32); crypto.getRandomValues(bytes);
      const token = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
      const createdAt = new Date();
      const expiresAt = new Date(createdAt.getTime() + 15 * 60 * 1000).toISOString();
      await env.TOKENS_KV.put(token, JSON.stringify({ username, createdAt: createdAt.toISOString(), expiresAt, activatedAt: null }));
      await env.TOKENS_KV.put(`id:${await sha256Hex(token)}`, token);
      return aj(req, env, { token, username, expiresAt });
    }
    if (req.method === 'DELETE') {
      if (!env.TOKENS_KV?.delete) return aj(req, env, { error: 'Token storage (KV) is not configured' }, 503);
      const body = await jsonBody(req);
      const id = typeof body?.id === 'string' ? body.id : '';
      if (!/^[0-9a-f]{64}$/.test(id)) return aj(req, env, { error: 'Invalid request' }, 400);
      let token = await env.TOKENS_KV.get(`id:${id}`);
      if (!token && env.TOKENS_KV.list) {
        // Index miss (KV eventual consistency, or a lost index write):
        // find the token by scanning keys for a hash match.
        let cursor;
        do {
          const page = await env.TOKENS_KV.list(cursor ? { cursor } : {});
          for (const { name } of page.keys) {
            if (name.startsWith('id:') || name.startsWith('rl:')) continue;
            if (ctEqual(await sha256Hex(name), id)) { token = name; break; }
          }
          cursor = page.list_complete ? null : page.cursor;
        } while (!token && cursor);
      }
      if (!token) return aj(req, env, { error: 'Not found' }, 404);
      await env.TOKENS_KV.delete(token);
      await env.TOKENS_KV.delete(`id:${id}`);
      return aj(req, env, { ok: true });
    }
    return aj(req, env, { error: 'Method not allowed' }, 405);
  };
}
