import { SourceError } from './errors.mjs';

export const encoder = new TextEncoder();
export const decoder = new TextDecoder();

export function opaque(value) {
  return btoa(String.fromCharCode(...encoder.encode(JSON.stringify(value)))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export function unpack(value) {
  if (!/^[\w-]{1,1000}$/.test(value)) throw new SourceError('Invalid recording ID', 400);
  try { return JSON.parse(decoder.decode(Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)))); }
  catch { throw new SourceError('Invalid recording ID', 400); }
}
export function text(value) { return typeof value === 'string' ? value.trim() : ''; }
export function names(value) { return (Array.isArray(value) ? value : [value]).map(v => typeof v === 'string' ? v : v?.name || v?.displayName || '').filter(Boolean).join(', '); }
/** Internet Archive labels FLAC as "Flac", or "24bit Flac" for hi-res files; both are real FLAC. */
export function isFlac(format) { return /^(24bit )?flac$/i.test(format || ''); }
export function safeFile(value) {
  return typeof value === 'string' && value.length <= 500 && !value.includes('\\') && !/[\x00-\x1f]/.test(value) &&
    value.split('/').every(p => p && p !== '.' && p !== '..');
}
export function seconds(value) {
  if (typeof value === 'number') return value;
  const parts = String(value || '').split(':');
  return parts.every(p => /^\d+(\.\d+)?$/.test(p)) ? parts.reduce((n, p) => n * 60 + Number(p), 0) : 0;
}
