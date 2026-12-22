import { encoder } from '../core/ids.mjs';

export const SESSION_COOKIE = 'admin_session';
export const SESSION_TTL_S = 12 * 3600;

export function ctEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (i < a.length ? a.charCodeAt(i) : 0) ^ (i < b.length ? b.charCodeAt(i) : 0);
  return diff === 0;
}
export function sessionSecret(env) { return env.ADMIN_SESSION_SECRET || env.ADMIN_PASSWORD || ''; }
export async function sha256Hex(msg) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(msg));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(msg));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function validSession(req, env) {
  const secret = sessionSecret(env);
  if (!secret) return false;
  const auth = req.headers.get('Authorization') || '';
  const cookie = (req.headers.get('Cookie') || '').split(';').map(s => s.trim()).find(s => s.startsWith(SESSION_COOKIE + '='));
  const raw = auth.startsWith('Bearer ') ? auth.slice(7) : cookie ? cookie.slice(SESSION_COOKIE.length + 1) : '';
  const [exp, sig] = raw.split('.');
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000) return false;
  return ctEqual(sig, await hmacHex(secret, exp));
}
