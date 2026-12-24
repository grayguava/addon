import { SourceError } from './errors.mjs';
import { decoder } from './ids.mjs';

const UA = 'lossless-addon/0.1 (invite-only)';
const MAX_JSON = 2 * 1024 * 1024;
const MAX_HEADER = 65536;
export const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept', 'Access-Control-Expose-Headers': 'Retry-After' };
export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });

async function readBounded(response, limit, prefix = false) {
  const reader = response.body?.getReader();
  if (!reader) throw new SourceError('The source returned an empty response');
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!prefix && size + value.length > limit) throw new SourceError('The source response exceeded the size limit');
      const chunk = value.subarray(0, limit - size); chunks.push(chunk); size += chunk.length;
      if (prefix && size >= limit) break;
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

/**
 * Bounded upstream fetch with per-host 429 cooldown. Media requests
 * return the probed header bytes (<=64 KiB); callers classify them.
 */
export function createUpstreamClient({ fetcher = fetch, now = Date.now } = {}) {
  const cooldown = new Map();
  async function fetchChecked(url, { media = false, signal = null, manual = false, timeoutMs = 6000, method = 'GET', body = null, headers = {} } = {}) {
    const host = new URL(url).host;
    const wait = Math.ceil(((cooldown.get(host) || 0) - now()) / 1000);
    if (wait > 0) throw new SourceError('Source rate limit: please retry later', 429, wait);
    const deadline = AbortSignal.timeout(timeoutMs);
    try {
      const r = await fetcher(url, { signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        redirect: manual ? 'manual' : 'follow', method, ...(body !== null ? { body } : {}),
        headers: { 'User-Agent': UA, Accept: media ? 'audio/flac, application/octet-stream' : 'application/json',
          ...(media ? { Range: `bytes=0-${MAX_HEADER - 1}` } : {}), ...headers } });
      if (r.status === 429) {
        const raw = r.headers.get('Retry-After');
        const numeric = raw && /^\d+$/.test(raw) ? Number(raw) : (Date.parse(raw || '') - now()) / 1000;
        const retry = Math.max(1, Math.min(3600, Math.ceil(Number.isFinite(numeric) ? numeric : 60)));
        cooldown.set(host, now() + retry * 1000); await r.body?.cancel();
        throw new SourceError('Source rate limit: please retry later', 429, retry);
      }
      if (manual && r.status >= 300 && r.status < 400) return r;
      if (![200, 206].includes(r.status)) {
        await r.body?.cancel();
        const message = r.status === 401 || r.status === 403 ? 'Source refused access' : 'Source request failed';
        throw new SourceError(`${message} (HTTP ${r.status})`, r.status === 404 ? 404 : 502);
      }
      return r;
    } catch (e) {
      if (e instanceof SourceError) throw e;
      throw new SourceError(signal?.aborted || deadline.aborted ? 'Source request timed out' : 'Source network request failed');
    }
  }
  async function request(url, { media = false, signal, method, body, headers, timeoutMs, rawText = false } = {}) {
    const r = await fetchChecked(url, { media, signal, method, body, headers, timeoutMs });
    if (media && r.status === 206 && !/^bytes 0-\d+\/\d+$/.test(r.headers.get('Content-Range') || '')) {
      await r.body?.cancel(); throw new SourceError('The source returned an invalid byte range');
    }
    const bytes = await readBounded(r, media ? MAX_HEADER : MAX_JSON, media);
    if (media) return bytes;
    if (rawText) return decoder.decode(bytes);
    try { return JSON.parse(decoder.decode(bytes)); } catch { throw new SourceError('The source returned invalid JSON'); }
  }
  /**
   * Follow at most 3 redirects manually, running validate(url) on every
   * hop (it throws on a disallowed host). Returns the validated final URL.
   */
  async function resolveLink(url, validate) {
    let current = url;
    for (let hop = 0; hop < 3; hop++) {
      // Meting is slow to answer (measured ~7s); searches/media keep the 6s budget.
      const r = await fetchChecked(current, { manual: true, timeoutMs: 15000 });
      if (!(r.status >= 300 && r.status < 400)) {
        await r.body?.cancel();
        if (hop > 0) return current; // already-validated target answered; done
        throw new SourceError('The source did not return an available audio link', 404);
      }
      const location = r.headers.get('Location');
      await r.body?.cancel();
      if (!location) throw new SourceError('The source returned an empty audio link');
      current = validate(new URL(location, current).toString());
    }
    throw new SourceError('The source returned too many redirects');
  }
  return { request, resolveLink };
}
