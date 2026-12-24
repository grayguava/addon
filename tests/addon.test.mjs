import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorker } from '../functions/index.mjs';

const enc = new TextEncoder();
function flacBytes({ sampleRate = 44100, channels = 2, bitDepth = 16, seconds = 200, id3 = false } = {}) {
  const totalSamples = sampleRate * seconds;
  const block = new Uint8Array(34);
  block[8] = 0x10; block[9] = 0x10; // min/max blocksize 4096
  block[10] = sampleRate >> 12; block[11] = (sampleRate >> 4) & 0xff;
  block[12] = ((sampleRate & 0xf) << 4) | ((channels - 1) << 1) | ((bitDepth - 1) >> 4);
  block[13] = (((bitDepth - 1) & 0xf) << 4) | Math.floor(totalSamples / 2 ** 32);
  block[14] = Math.floor(totalSamples / 2 ** 24) & 0xff;
  block[15] = Math.floor(totalSamples / 2 ** 16) & 0xff;
  block[16] = Math.floor(totalSamples / 2 ** 8) & 0xff;
  block[17] = totalSamples & 0xff;
  const body = new Uint8Array(42); body.set(enc.encode('fLaC'), 0); body[7] = 34; body.set(block, 8);
  if (!id3) return body;
  const tag = new Uint8Array(10); tag.set(enc.encode('ID3'), 0); tag[3] = 4; // v2.4, size 20
  tag[6] = 0; tag[7] = 0; tag[8] = 0; tag[9] = 20;
  const out = new Uint8Array(30 + body.length); out.set(tag, 0); out.set(body, 30); return out;
}
function mp4Bytes(marker) {
  const b = new Uint8Array(64);
  b.set([0, 0, 0, 24], 0); b.set(enc.encode('ftyp'), 4); b.set(enc.encode('isom'), 8);
  if (marker) b.set(enc.encode(marker), 32);
  return b;
}
function oggFlacBytes() {
  const b = new Uint8Array(64); b.set(enc.encode('OggS'), 0); b.set(enc.encode('fLaC'), 40); return b;
}
const opaqueId = v => Buffer.from(JSON.stringify(v)).toString('base64url');

// fetcher keyed by upstream URL; `media` bytes/status configurable per test
function mockFetcher({ media = flacBytes(), mediaStatus = 200, catalogueLength = '200', metingLocation = 'https://p1.music.126.net/song.flac', commonsBusy = false } = {}) {
  const calls = [];
  const fetcher = async url => {
    calls.push(String(url));
    const u = String(url);
    if (u.includes('advancedsearch.php'))
      return Response.json({ response: { docs: [{ identifier: 'item1' }] } });
    if (u.includes('musopen-dvd'))
      return Response.json({ metadata: { title: 'Musopen DVD', creator: 'Musopen' },
        files: [{ name: 'Chopin Nocturne.flac', format: 'Flac', length: '200' }] });
    if (u.includes('/metadata/'))
      return Response.json({ metadata: { title: 'Album One', creator: 'The Artist' },
        files: [{ name: '01 Song.flac', format: 'Flac', title: 'Song One', length: catalogueLength }] });
    if (u.includes('tracks.monochrome.st/search'))
      return Response.json({ tracks: [{ trackId: 'mono1', title: 'Mono Song', artistNames: ['Mono Artist'],
        albumTitle: 'Mono Album', duration: 200000, playable: true }] });
    if (u.includes('music.163.com/api/cloudsearch'))
      return Response.json({ code: 200, result: { songs: [{ id: 12345, name: 'Ne Song', ar: [{ name: 'Ne Artist' }], dt: 200000, al: { name: 'Ne Album', picUrl: 'http://p1.music.126.net/art.jpg' } }] } });
    if (u.includes('api.qijieya.cn/meting'))
      return new Response(null, { status: 302, headers: { Location: metingLocation } });
    if (u.includes('music.126.net')) return new Response(media, { status: 200 });
    if (u.includes('commons.wikimedia.org/w/api.php')) {
      if (u.includes('generator=search') && commonsBusy)
        return Response.json({ error: { code: 'cirrussearch-too-busy-error' } });
      return Response.json({ query: { pages: [{ pageid: 111, title: 'File:Folk Song.flac',
        imageinfo: [{ url: 'https://upload.wikimedia.org/folk.flac', mime: 'audio/flac', duration: 200,
          extmetadata: { Artist: { value: '<a href="#">Wiki Artist</a>' } } }] }] } });
    }
    if (u.includes('upload.wikimedia.org')) return new Response(media, { status: 200 });
    if (u.includes('qobuz-dll.foreyou.workers.dev/api/get-music'))
      return Response.json({ success: true, data: { tracks: { items: [{ id: 777, title: 'Qb Song', performer: { name: 'Qb Artist' }, album: { title: 'Qb Album', image: { large: 'https://img/qb.jpg' } }, duration: 200, maximum_bit_depth: 24 }] } } });
    if (u.includes('qobuz-dll.foreyou.workers.dev/api/download-music'))
      return Response.json({ success: true, data: { url: 'https://cdn.qobuz.example/qb.flac' } });
    if (u.includes('dzr.tabs-vs-spaces.wtf/search'))
      return Response.json({ tracks: [{ id: 'dz1', title: 'Dz Song', artist: 'Dz Artist', album: 'Dz Album', duration: 200, artworkURL: 'https://img/dz.jpg' }] });
    if (u.includes('dzr.tabs-vs-spaces.wtf/stream/'))
      return Response.json({ url: 'https://cdn.deezer.example/dz.flac', format: 'flac' });
    if (u.includes('eljohnzc-addon.de.deplexo.com')) {
      if (u.includes('/stream/')) return Response.json({ url: 'https://cdn.eljohnzc.example/el.flac', format: 'flac' });
      return Response.json({ tracks: [{ id: 'el1', title: 'El Song', artist: { name: 'El Artist' }, album: { name: 'El Album' }, duration: 200, artworkURL: 'https://img/el.jpg' }] });
    }
    if (u.includes('instable.arcod.xyz/api/search'))
      return Response.json({ data: { tracks: { items: [{ id: 555, title: 'In Song', performer: { name: 'In Artist' }, album: { title: 'In Album', image: { large: 'https://img/in.jpg' } }, duration: 200, maximum_bit_depth: 16 }] } } });
    if (u.includes('instable.arcod.xyz/api/player/stream/'))
      return Response.json({ url: 'https://cdn.instable.example/in.flac', mimeType: 'audio/flac' });
    if (u.includes('lastbabe.velixir.run/challenge'))
      return Response.json({ challenge: 'abc123', difficulty: 1 });
    if (u.includes('lastbabe.velixir.run/mint'))
      return Response.json({ manifestUrl: 'https://lastbabe.velixir.run/e/tok123/manifest.json', expiresAt: Math.floor(Date.now() / 1000) + 3600 });
    if (u.includes('lastbabe.velixir.run/e/tok123/search'))
      return Response.json({ tracks: [{ trackId: 'lb1', title: 'Lb Song', artist: 'Lb Artist', album: 'Lb Album', duration: 200, artworkURL: 'https://img/lb.jpg' }] });
    if (u.includes('lastbabe.velixir.run/e/tok123/stream/'))
      return Response.json({ url: 'https://cdn.lastbabe.example/lb.flac', format: 'flac' });
    if (u.includes('echo.example/search'))
      return Response.json({ tracks: [{ id: 'ec1', title: 'Echo Song', artist: 'Echo Artist', album: 'Echo Album', duration: 200, artworkURL: 'https://img/ec.jpg' }] });
    if (u.includes('echo.example/stream/'))
      return Response.json({ url: 'https://echo.example/f.flac', format: 'flac' });
    if (u.includes('echo.example/f.flac')) return new Response(media, { status: 200 });
    if (u.includes('search.kuwo.cn/r.s'))
      return Response.json({ abslist: [{ DC_TARGETID: 'dc123', MUSICRID: 'MUSIC_456', SONGNAME: 'Kw Song', ARTIST: 'Kw Artist', ALBUM: 'Kw Album', DURATION: 200, FORMATS: 'FLAC', web_albumpic_short: 'https://img2.kuwo.cn/star/albumcover/120/abc.jpg' }] });
    if (u.includes('yy.kxwa.top/lx/api/')) {
      if (u.includes('source=kw')) return Response.json({ code: 200, url: 'https://sycdn.kuwo.cn/kw.flac' });
      return Response.json({ code: 200, url: 'https://cdn.kugou.example/kg.flac', format: 'flac' });
    }
    if (u.includes('sycdn.kuwo.cn')) return new Response(media, { status: 200 });
    if (u.includes('mobiles.kugou.com/api/v3/search/song'))
      return Response.json({ status: 1, data: { info: [{ hash: 'aabbccddeeff00112233aabbcc', sqhash: 'ffeeddccbbaa00112233ffee', songname: 'Kg Song', singername: 'Kg Artist', album_name: 'Kg Album', duration: 200, sqfilesize: 123456, album_id: '11', album_audio_id: '22', trans_param: { union_cover: 'http://img.kugou.com/cover.jpg' } }] } });
    if (u.includes('music-api.gdstudio.xyz/api.php')) {
      if (u.includes('types=url')) return Response.json({ url: 'https://cdn.joox.com/jx.flac' });
      return Response.json([{ id: 'joox1', name: 'Jx Song', artist: ['Jx Artist'], album: 'Jx Album', play_duration: 200 }]);
    }
    if (u.includes('cdn.joox.com')) return new Response(media, { status: 200 });
    if (u.includes('cdn.') && u.includes('.example/')) return new Response(media, { status: 200 });
    if (u.includes('tracks.monochrome.st/track/') || u.includes('archive.org/download/')) {
      if (mediaStatus === 429) return new Response('slow down', { status: 429, headers: { 'Retry-After': '30' } });
      return new Response(media, { status: mediaStatus });
    }
    return new Response('nope', { status: 404 });
  };
  fetcher.calls = calls;
  return fetcher;
}
function seededKV() {
  const kv = new MockKV();
  kv.map.set('tok-valid-123', JSON.stringify({ username: 'alice', createdAt: '2026-01-01T00:00:00.000Z' }));
  return kv;
}
const makeEnv = () => ({ TOKENS_KV: seededKV() });
const call = (fetchFn, path, e = makeEnv()) => fetchFn(new Request(`https://w.test${path}`), e);
const streamFrom = async (fetchFn, source) => {
  const res = await call(fetchFn, `/api/v1/token/tok-valid-123/${source}/search?q=song`);
  const { tracks } = await res.clone().json();
  assert.equal(tracks.length, 1, JSON.stringify(tracks));
  return tracks[0].id;
};

test('auth: missing/unknown token -> 401 on every source route, token not echoed', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  for (const source of ['archive', 'musopen', 'monochrome']) {
    for (const suffix of ['manifest.json', 'search?q=x', 'stream/abc']) {
      const missing = await call(fetchFn, `/api/v1/token/${source}/${suffix}`);
      assert.equal(missing.status, 401);
      const wrong = await call(fetchFn, `/api/v1/token/tok-wrong-999/${source}/${suffix}`);
      assert.equal(wrong.status, 401);
      assert.ok(!(await wrong.text()).includes('tok-wrong-999'));
    }
  }
  // valid token passes; root stays public
  assert.equal((await call(fetchFn, '/api/v1/token/tok-valid-123/archive/manifest.json')).status, 200);
  assert.equal((await fetchFn(new Request('https://w.test/'), makeEnv())).status, 200);
  // no KV configured: fail closed
  assert.equal((await call(fetchFn, '/api/v1/token/tok-valid-123/archive/manifest.json', {})).status, 401);
});

test('manifest shape', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const body = await (await call(fetchFn, '/api/v1/token/tok-valid-123/archive/manifest.json')).json();
  assert.equal(body.allowDownloads, true);
  assert.equal(body.checkValidLossless, false);
  assert.deepEqual(body.resources, ['search', 'stream']);
  assert.equal(body.settings[0].type, 'select');
  assert.deepEqual(body.settings[0].options.map(o => o.value), ['lossless', 'flac', 'hires']);
});

test('search validation: quality, empty q, overlong q', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  assert.equal((await call(fetchFn, '/api/v1/token/tok-valid-123/archive/search?q=x&quality=320')).status, 400);
  assert.deepEqual(await (await call(fetchFn, '/api/v1/token/tok-valid-123/archive/search?q=')).json(), { tracks: [] });
  assert.equal((await call(fetchFn, `/api/v1/token/tok-valid-123/archive/search?q=${'a'.repeat(201)}`)).status, 400);
});

test('archive search + stream round-trip, measured metadata', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const id = await streamFrom(fetchFn, 'archive');
  const res = await call(fetchFn, `/api/v1/token/tok-valid-123/archive/stream/${id}?quality=best`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.url, 'https://archive.org/download/item1/01%20Song.flac');
  assert.equal(body.codec, 'flac');
  assert.equal(body.sampleRate, 44100); assert.equal(body.bitDepth, 16); assert.equal(body.channels, 2);
  assert.equal(body.durationMs, 200000); assert.equal(body.encrypted, false);
  assert.equal(body.quality, 'Lossless · 16-bit / 44.1 kHz');
});

test('monochrome search + stream round-trip', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const search = await (await call(fetchFn, '/api/v1/token/tok-valid-123/monochrome/search?q=x')).json();
  assert.equal(search.tracks[0].duration, 200);
  const body = await (await call(fetchFn, `/api/v1/token/tok-valid-123/monochrome/stream/${search.tracks[0].id}`)).json();
  assert.equal(body.url, 'https://tracks.monochrome.st/track/mono1');
  assert.equal(body.codec, 'flac');
});

test('musopen search scopes to the collection item', async () => {
  const fetcher = mockFetcher();
  const fetchFn = createWorker({ fetcher });
  const body = await (await call(fetchFn, '/api/v1/token/tok-valid-123/musopen/search?q=chopin')).json();
  assert.equal(body.tracks.length, 1);
  assert.equal(body.tracks[0].artist, 'Musopen'); // collection credit preserved
});

test('stream rejects lossy/error media with 502, accepts unchecked', async () => {
  for (const media of [flacBytes({ bitDepth: 8 }), enc.encode('<html>err'), mp4Bytes('mp4a')]) {
    const fetchFn = createWorker({ fetcher: mockFetcher({ media }) });
    const id = await streamFrom(fetchFn, 'archive');
    assert.equal((await call(fetchFn, `/api/v1/token/tok-valid-123/archive/stream/${id}`)).status, 502);
  }
  const fetchFn = createWorker({ fetcher: mockFetcher({ media: oggFlacBytes() }) });
  const id = await streamFrom(fetchFn, 'archive');
  const body = await (await call(fetchFn, `/api/v1/token/tok-valid-123/archive/stream/${id}?quality=flac`)).json();
  assert.equal(body.sampleRate, undefined); // no measured metadata claimed
  assert.equal(body.quality, undefined);
  assert.equal(body.durationMs, 200000); // catalogue duration still derivable
});

test('quality tiers: lossless rejects unchecked, flac accepts, hires gates bit depth and filters search', async () => {
  const oggFetch = createWorker({ fetcher: mockFetcher({ media: oggFlacBytes() }) });
  const oggId = await streamFrom(oggFetch, 'archive');
  assert.equal((await call(oggFetch, `/api/v1/token/tok-valid-123/archive/stream/${oggId}?quality=lossless`)).status, 502);
  assert.equal((await call(oggFetch, `/api/v1/token/tok-valid-123/archive/stream/${oggId}?quality=flac`)).status, 200);

  const fetchFn = createWorker({ fetcher: mockFetcher() }); // 16-bit fixture media
  const id = await streamFrom(fetchFn, 'archive');
  assert.equal((await call(fetchFn, `/api/v1/token/tok-valid-123/archive/stream/${id}?quality=hires`)).status, 502);
  assert.equal((await call(fetchFn, `/api/v1/token/tok-valid-123/archive/stream/${id}?quality=lossless`)).status, 200);

  const hiFetch = createWorker({ fetcher: mockFetcher({ media: flacBytes({ bitDepth: 24 }) }) });
  const hiId = await streamFrom(hiFetch, 'archive');
  assert.equal((await call(hiFetch, `/api/v1/token/tok-valid-123/archive/stream/${hiId}?quality=hires`)).status, 200);

  const hiresSearch = await (await call(fetchFn, '/api/v1/token/tok-valid-123/archive/search?q=song&quality=hires')).json();
  assert.equal(hiresSearch.tracks.length, 0); // fixture format is plain Flac, not 24bit
  assert.equal((await call(fetchFn, '/api/v1/token/tok-valid-123/archive/search?q=song&quality=320')).status, 400);
});

test('duration mismatch vs catalogue -> 502', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher({ catalogueLength: '90' }) });
  const id = await streamFrom(fetchFn, 'archive');
  assert.equal((await call(fetchFn, `/api/v1/token/tok-valid-123/archive/stream/${id}`)).status, 502);
});

test('opaque ids: tamper and SSRF rejected', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const bad = [
    'not-base64!!',
    opaqueId(['monochrome', 'x']), // wrong source prefix
    opaqueId(['archive', 'https://evil.example/x', 'f.flac']),
    opaqueId(['archive', 'item1', '../../etc/passwd']),
    opaqueId(['archive', 'item1', 'https://evil.example/x.flac']),
    opaqueId(['archive', '..', 'f.flac']),
    opaqueId({ url: 'https://evil.example/x.flac' }),
  ];
  for (const id of bad)
    assert.equal((await call(fetchFn, `/api/v1/token/tok-valid-123/archive/stream/${id}`)).status, 400, id);
  // well-formed but file not in catalogue -> 404 so clients fall through
  const ghost = opaqueId(['archive', 'item1', 'ghost.flac']);
  assert.equal((await call(fetchFn, `/api/v1/token/tok-valid-123/archive/stream/${ghost}`)).status, 404);
});

test('upstream 429 propagates with Retry-After', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher({ mediaStatus: 429 }) });
  const id = await (await (await call(fetchFn, '/api/v1/token/tok-valid-123/monochrome/search?q=x')).json()).tracks[0].id;
  const res = await call(fetchFn, `/api/v1/token/tok-valid-123/monochrome/stream/${id}`);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('Retry-After'), '30');
});

test('rate limiter binding -> 429; absent binding is a no-op', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const limited = { ...makeEnv(), REQUEST_LIMITER: { limit: async () => ({ success: false }) } };
  const res = await call(fetchFn, '/api/v1/token/tok-valid-123/archive/manifest.json', limited);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('Retry-After'), '60');
});

test('PAUSED=true: search/stream 503, manifest still responds', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const paused = { ...makeEnv(), PAUSED: 'true' };
  const search = await call(fetchFn, '/api/v1/token/tok-valid-123/archive/search?q=x', paused);
  assert.equal(search.status, 503);
  assert.equal(search.headers.get('Retry-After'), '21600');
  assert.equal((await call(fetchFn, '/api/v1/token/tok-valid-123/archive/manifest.json', paused)).status, 200);
});

class MockKV {
  constructor() { this.map = new Map(); }
  async get(k) { return this.map.get(k) ?? null; }
  async put(k, v) { this.map.set(k, v); }
  async delete(k) { this.map.delete(k); }
  async list() { return { keys: [...this.map.keys()].map(name => ({ name })), list_complete: true }; }
}
const adminEnv = kv => ({ ADMIN_PASSWORD: 'correct horse', ...(kv ? { TOKENS_KV: kv } : {}) });
async function login(fetchFn, e, password = 'correct horse') {
  const res = await fetchFn(new Request('https://w.test/api/v1/admin/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) }), e);
  return res;
}
test('admin: /me reports configuration, API requires session, bad password 401', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const kv = new MockKV();
  const me = async e => (await fetchFn(new Request('https://w.test/api/v1/admin/api/me'), e)).json();
  assert.deepEqual(await me({}), { configured: false, authed: false });
  assert.deepEqual(await me(adminEnv(kv)), { configured: true, authed: false });
  assert.equal((await fetchFn(new Request('https://w.test/api/v1/admin/api/tokens'), adminEnv(kv))).status, 401);
  assert.equal((await login(fetchFn, adminEnv(kv), 'wrong')).status, 401);
  assert.equal((await login(fetchFn, {})).status, 503); // ADMIN_PASSWORD unset: fail closed
});

test('admin CORS: allowlisted origin gets credentials, others do not; preflight', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const e = { ...adminEnv(new MockKV()), ADMIN_ORIGINS: 'https://static.example' };
  const loginReq = origin => fetchFn(new Request('https://w.test/api/v1/admin/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ password: 'correct horse' }) }), e);
  const ok = await loginReq('https://static.example');
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://static.example');
  assert.equal(ok.headers.get('Access-Control-Allow-Credentials'), 'true');
  assert.match(ok.headers.get('Set-Cookie'), /SameSite=None/);
  const evil = await loginReq('https://evil.example');
  assert.notEqual(evil.headers.get('Access-Control-Allow-Origin'), 'https://evil.example');
  assert.notEqual(evil.headers.get('Access-Control-Allow-Credentials'), 'true');
  const pre = await fetchFn(new Request('https://w.test/api/v1/admin/api/tokens', {
    method: 'OPTIONS', headers: { Origin: 'https://static.example', 'Access-Control-Request-Method': 'DELETE' } }), e);
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('Access-Control-Allow-Methods'), /DELETE/);
});

test('web/ is pure static: parses, references assets, contains no secrets', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.match(html, /app\.css/); assert.match(html, /config\.js/); assert.match(html, /app\.js/);
  for (const f of ['app.js', 'config.js', 'app.css']) {
    const src = await readFile(new URL(`../web/${f}`, import.meta.url), 'utf8');
    assert.ok(!/ADMIN_PASSWORD|TOKENS_JSON|SESSION_SECRET/.test(src), f);
  }
  const js = await readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.doesNotThrow(() => new Function(js)); // parse-only; needs DOM to run
});

test('admin: login -> mint -> minted token authenticates -> list masked -> revoke', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const kv = new MockKV();
  const e = adminEnv(kv);
  const res = await login(fetchFn, e);
  assert.equal(res.status, 200);
  const cookie = res.headers.get('Set-Cookie').split(';')[0];
  assert.match(res.headers.get('Set-Cookie'), /HttpOnly/);
  const authed = (path, init = {}) => fetchFn(new Request(`https://w.test${path}`, { ...init, headers: { Cookie: cookie } }), e);
  assert.deepEqual(await (await authed('/api/v1/admin/api/me')).json(), { configured: true, authed: true });

  const blank = await authed('/api/v1/admin/api/tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: '   ' }) });
  assert.equal(blank.status, 400);
  assert.equal((await blank.json()).error, 'Username is required');

  const mint = await authed('/api/v1/admin/api/tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'bob' }) });
  assert.equal(mint.status, 200);
  const { token } = await mint.json();
  assert.equal((await call(fetchFn, `/api/v1/token/${token}/archive/manifest.json`, e)).status, 200);

  const listText = await (await authed('/api/v1/admin/api/tokens')).text();
  assert.ok(!listText.includes(token), 'list must not leak full tokens');
  const rows = JSON.parse(listText);
  assert.equal(rows.find(r => r.source === 'kv').username, 'bob');
  assert.ok(rows.every(r => r.source === 'kv')); // no secret-store rows anymore

  const kvRow = rows.find(r => r.source === 'kv');
  const revoke = await authed('/api/v1/admin/api/tokens', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: kvRow.id }) });
  assert.equal(revoke.status, 200);
  assert.equal((await call(fetchFn, `/api/v1/token/${token}/archive/manifest.json`, e)).status, 401);
  // unknown token id -> 404
  const { createHash } = await import('node:crypto');
  const unknownId = createHash('sha256').update('no-such-token').digest('hex');
  const bad = await authed('/api/v1/admin/api/tokens', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: unknownId }) });
  assert.equal(bad.status, 404);
});

test('admin Bearer session: login returns session token, header authenticates without cookie', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const e = adminEnv(new MockKV());
  const { session } = await (await login(fetchFn, e)).json();
  assert.ok(session.includes('.'));
  const authed = await fetchFn(new Request('https://w.test/api/v1/admin/api/tokens', { headers: { Authorization: `Bearer ${session}` } }), e);
  assert.equal(authed.status, 200);
  const bad = await fetchFn(new Request('https://w.test/api/v1/admin/api/tokens', { headers: { Authorization: 'Bearer 9999999999.deadbeef' } }), e);
  assert.equal(bad.status, 401);
});

test('combined single link: manifest, aggregated search, stream resolves by id source', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const man = await (await call(fetchFn, '/api/v1/token/tok-valid-123/manifest.json')).json();
  assert.equal(man.id, 'com.grayguava.losslessaddon');
  assert.equal(man.name, "Alice's private addon"); // seeded username, capitalized
  assert.deepEqual(man.resources, ['search', 'stream']);
  // legacy records with a `label` field still personalize the name
  const legacyKv = new MockKV();
  legacyKv.map.set('legacy-tok', JSON.stringify({ label: 'legacy' }));
  const legacyMan = await (await fetchFn(new Request('https://w.test/api/v1/token/legacy-tok/manifest.json'), { TOKENS_KV: legacyKv })).json();
  assert.equal(legacyMan.name, "Legacy's private addon");
  const search = await (await call(fetchFn, '/api/v1/token/tok-valid-123/search?q=song')).json();
  assert.equal(search.tracks.length, 12); // all fixtures except musopen (no "song" match) and unconfigured echo
  const arcId = opaqueId(['archive', 'item1', '01 Song.flac']);
  const stream = await call(fetchFn, `/api/v1/token/tok-valid-123/stream/${arcId}`);
  assert.equal(stream.status, 200);
  assert.equal((await stream.json()).codec, 'flac');
  const monoId = opaqueId(['monochrome', 'mono1']);
  assert.equal((await call(fetchFn, `/api/v1/token/tok-valid-123/stream/${monoId}`)).status, 200);
  assert.equal((await call(fetchFn, `/api/v1/token/tok-valid-123/stream/${opaqueId(['bogus', 'x'])}`)).status, 400);
});

test('expiring link: pending token activates on first use; expired pending rejected; activated never expires', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const kv = new MockKV();
  const e = adminEnv(kv);
  const cookie = (await login(fetchFn, e)).headers.get('Set-Cookie').split(';')[0];
  const mint = async username => {
    const r = await fetchFn(new Request('https://w.test/api/v1/admin/api/tokens', {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ username }) }), e);
    return r.json();
  };
  const first = await mint('exp-a');
  const expiresInMs = Date.parse(first.expiresAt) - Date.now();
  assert.ok(expiresInMs > 14 * 60 * 1000 && expiresInMs <= 15 * 60 * 1000, `expiresAt ~15min (${expiresInMs}ms)`);
  assert.equal(JSON.parse(await kv.get(first.token)).activatedAt, null);
  assert.equal((await call(fetchFn, `/api/v1/token/${first.token}/archive/manifest.json`, e)).status, 200);
  assert.ok(JSON.parse(await kv.get(first.token)).activatedAt, 'activated on first use');
  // unactivated + past expiry -> 401
  const second = await mint('exp-b');
  const rec2 = JSON.parse(await kv.get(second.token));
  await kv.put(second.token, JSON.stringify({ ...rec2, expiresAt: new Date(Date.now() - 1000).toISOString() }));
  assert.equal((await call(fetchFn, `/api/v1/token/${second.token}/archive/manifest.json`, e)).status, 401);
  // activated + past expiry -> still valid
  const rec1 = JSON.parse(await kv.get(first.token));
  await kv.put(first.token, JSON.stringify({ ...rec1, expiresAt: new Date(Date.now() - 1000).toISOString() }));
  assert.equal((await call(fetchFn, `/api/v1/token/${first.token}/archive/manifest.json`, e)).status, 200);
});

test('expired pending tokens are deleted 10 minutes after expiry', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const kv = new MockKV();
  const e = adminEnv(kv);
  const cookie = (await login(fetchFn, e)).headers.get('Set-Cookie').split(';')[0];
  const mint = async username => {
    const r = await fetchFn(new Request('https://w.test/api/v1/admin/api/tokens', {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ username }) }), e);
    return r.json();
  };
  const list = async () => (await (await fetchFn(new Request('https://w.test/api/v1/admin/api/tokens', { headers: { Cookie: cookie } }), e)).json());
  const setExpiry = async (token, offsetMs) => {
    const rec = JSON.parse(await kv.get(token));
    await kv.put(token, JSON.stringify({ ...rec, expiresAt: new Date(Date.now() + offsetMs).toISOString() }));
  };

  const grace = await mint('grace'); // expired 5 min ago: still listed, still stored
  await setExpiry(grace.token, -5 * 60 * 1000);
  let rows = await list();
  assert.equal(rows.find(r => r.username === 'grace')?.status, 'expired');
  assert.ok(await kv.get(grace.token));

  const stale = await mint('stale'); // expired 11 min ago: swept by the list call
  await setExpiry(stale.token, -11 * 60 * 1000);
  rows = await list();
  assert.equal(rows.find(r => r.username === 'stale'), undefined);
  assert.equal(await kv.get(stale.token), null);

  const authSweep = await mint('auth-sweep'); // swept by an auth attempt too
  await setExpiry(authSweep.token, -11 * 60 * 1000);
  assert.equal((await call(fetchFn, `/api/v1/token/${authSweep.token}/archive/manifest.json`, e)).status, 401);
  assert.equal(await kv.get(authSweep.token), null);
});

test('revoke falls back to hash scan when the id index key is missing', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const kv = new MockKV();
  const e = adminEnv(kv);
  const cookie = (await login(fetchFn, e)).headers.get('Set-Cookie').split(';')[0];
  const mintRes = await fetchFn(new Request('https://w.test/api/v1/admin/api/tokens', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'orphan' }) }), e);
  const { token } = await mintRes.json();
  const { createHash } = await import('node:crypto');
  const id = createHash('sha256').update(token).digest('hex');
  kv.map.delete(`id:${id}`); // simulate a lost index write
  const del = await fetchFn(new Request('https://w.test/api/v1/admin/api/tokens', {
    method: 'DELETE', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }), e);
  assert.equal(del.status, 200);
  assert.equal((await call(fetchFn, `/api/v1/token/${token}/archive/manifest.json`, e)).status, 401);
});

test('admin: mint without KV -> 503; tampered session cookie -> 401', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const e = adminEnv(null);
  const cookie = (await login(fetchFn, e)).headers.get('Set-Cookie').split(';')[0];
  const mint = await fetchFn(new Request('https://w.test/api/v1/admin/api/tokens', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{"username":"x"}' }), e);
  assert.equal(mint.status, 503);
  const tamperedValue = cookie.split('.');
  tamperedValue[1] = (tamperedValue[1][0] === '0' ? '1' : '0') + tamperedValue[1].slice(1);
  const tampered = await fetchFn(new Request('https://w.test/api/v1/admin/api/tokens', {
    headers: { Cookie: tamperedValue.join('.') } }), e);
  assert.equal(tampered.status, 401);
});

test('KV fallback rate limit: 11th login attempt in a minute -> 429 (no bindings)', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const e = adminEnv(new MockKV());
  for (let i = 0; i < 10; i++) assert.equal((await login(fetchFn, e, 'wrong')).status, 401);
  assert.equal((await login(fetchFn, e, 'wrong')).status, 429);
});

test('v1 canonical paths: /api/v1/token/... and /api/v1/admin/...', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const man = await (await call(fetchFn, '/api/v1/token/tok-valid-123/manifest.json')).json();
  assert.equal(man.id, 'com.grayguava.losslessaddon');
  assert.equal(man.name, "Alice's private addon");
  assert.equal(man.version, '1.0.0');
  assert.equal((await call(fetchFn, '/api/v1/token/tok-valid-123/archive/manifest.json')).status, 200);
  assert.equal((await call(fetchFn, '/api/v1/token/nope/archive/manifest.json')).status, 401);
  assert.equal((await call(fetchFn, '/api/v1/token/tok-valid-123/search?q=song')).status, 200);
  assert.deepEqual(await (await call(fetchFn, '/api/v1/admin/api/me', adminEnv(new MockKV()))).json(),
    { configured: true, authed: false });
  assert.equal((await call(fetchFn, '/api/v1/health')).status, 200);
});

test('netease search + stream via Meting redirect, evil redirect host rejected', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const search = await (await call(fetchFn, '/api/v1/token/tok-valid-123/netease/search?q=ne')).json();
  assert.equal(search.tracks.length, 1);
  assert.equal(search.tracks[0].duration, 200);
  assert.equal(search.tracks[0].artworkURL, 'https://p1.music.126.net/art.jpg');
  const stream = await (await call(fetchFn, `/api/v1/token/tok-valid-123/netease/stream/${search.tracks[0].id}`)).json();
  assert.equal(stream.url, 'https://p1.music.126.net/song.flac');
  assert.equal(stream.codec, 'flac');
  const man = await (await call(fetchFn, '/api/v1/token/tok-valid-123/netease/manifest.json')).json();
  assert.equal(man.id, 'com.grayguava.losslessaddon.netease');

  const evilFetch = createWorker({ fetcher: mockFetcher({ metingLocation: 'https://evil.example/x.flac' }) });
  const evilSearch = await (await call(evilFetch, '/api/v1/token/tok-valid-123/netease/search?q=ne')).json();
  assert.equal((await call(evilFetch, `/api/v1/token/tok-valid-123/netease/stream/${evilSearch.tracks[0].id}`)).status, 502);
});

test('wikimedia search + stream, cirrus-busy falls back to prefixsearch', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const search = await (await call(fetchFn, '/api/v1/token/tok-valid-123/wikimedia/search?q=folk')).json();
  assert.equal(search.tracks.length, 1);
  assert.equal(search.tracks[0].artist, 'Wiki Artist');
  const stream = await (await call(fetchFn, `/api/v1/token/tok-valid-123/wikimedia/stream/${search.tracks[0].id}`)).json();
  assert.equal(stream.url, 'https://upload.wikimedia.org/folk.flac');
  assert.equal(stream.codec, 'flac');

  const busyFetch = createWorker({ fetcher: mockFetcher({ commonsBusy: true }) });
  const busySearch = await (await call(busyFetch, '/api/v1/token/tok-valid-123/wikimedia/search?q=folk')).json();
  assert.equal(busySearch.tracks.length, 1);
});

test('qobuzdl, deezer, eljohnzc, instable, lastbabe round-trips', async () => {
  const cases = [
    ['qobuzdl', 'https://cdn.qobuz.example/qb.flac'],
    ['deezer', 'https://cdn.deezer.example/dz.flac'],
    ['eljohnzc', 'https://cdn.eljohnzc.example/el.flac'],
    ['instable', 'https://cdn.instable.example/in.flac'],
    ['lastbabe', 'https://cdn.lastbabe.example/lb.flac'],
  ];
  for (const [src, expectedUrl] of cases) {
    const fetchFn = createWorker({ fetcher: mockFetcher() });
    const search = await (await call(fetchFn, `/api/v1/token/tok-valid-123/${src}/search?q=kind`)).json();
    assert.equal(search.tracks.length, 1, src);
    const stream = await (await call(fetchFn, `/api/v1/token/tok-valid-123/${src}/stream/${search.tracks[0].id}`)).json();
    assert.equal(stream.url, expectedUrl, src);
    assert.equal(stream.codec, 'flac', src);
  }
});

test('echo source: disabled without ECHO_BASE_URL, round-trips when configured', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const off = await (await call(fetchFn, '/api/v1/token/tok-valid-123/echo/search?q=kind')).json();
  assert.deepEqual(off, { tracks: [] });
  const env = { ...makeEnv(), ECHO_BASE_URL: 'https://echo.example' };
  const configuredFetch = createWorker({ fetcher: mockFetcher() }); // fresh isolate: env is per-deployment
  const search = await (await call(configuredFetch, '/api/v1/token/tok-valid-123/echo/search?q=kind', env)).json();
  assert.equal(search.tracks.length, 1);
  const stream = await (await call(configuredFetch, `/api/v1/token/tok-valid-123/echo/stream/${search.tracks[0].id}`, env)).json();
  assert.equal(stream.url, 'https://echo.example/f.flac');
  assert.equal(stream.codec, 'flac');
});

test('kuwo, kugou, joox round-trips', async () => {
  const cases = [
    ['kuwo', 'https://sycdn.kuwo.cn/kw.flac'],
    ['kugou', 'https://cdn.kugou.example/kg.flac'],
    ['joox', 'https://cdn.joox.com/jx.flac'],
  ];
  for (const [src, expectedUrl] of cases) {
    const fetchFn = createWorker({ fetcher: mockFetcher() });
    const search = await (await call(fetchFn, `/api/v1/token/tok-valid-123/${src}/search?q=kind`)).json();
    assert.equal(search.tracks.length, 1, src);
    const stream = await (await call(fetchFn, `/api/v1/token/tok-valid-123/${src}/stream/${search.tracks[0].id}`)).json();
    assert.equal(stream.url, expectedUrl, src);
    assert.equal(stream.codec, 'flac', src);
  }
});

test('responses carry JSON content type and no-store', async () => {
  const fetchFn = createWorker({ fetcher: mockFetcher() });
  const res = await call(fetchFn, '/api/v1/token/tok-valid-123/archive/manifest.json');
  assert.match(res.headers.get('Content-Type'), /application\/json/);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
});
