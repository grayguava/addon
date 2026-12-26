# Sources

Fourteen registry entries live in `functions/sources/`. Every source
implements the same contract (`search(q, quality, env)` and
`resolveTarget(id, env)` in `functions/sources/index.mjs`), and the
header probe in `functions/stream/verify.mjs` gates whatever it
returns: only verified lossless audio ever reaches the client, so a
source that serves lossy renditions simply yields 502s at stream time.

Live status was checked 2026-12-26 from the maintainer's network.
Public resolver instances come and go; base URLs below are the
built-in defaults and most are overridable via wrangler vars (see
`wrangler.toml.example`), so a dead instance is a config change, not a
code change.

## Official and archive sources

### archive

- Manifest: `com.grayguava.losslessaddon.archive`, "Archive (invite)"
- Search: Internet Archive advancedsearch, `mediatype:audio` plus
  `format:Flac` (includes 24bit Flac), user terms quoted as literals.
- Resolve: item metadata lists real FLAC files; media URL rebuilt on
  `archive.org` only. Duration cross-checked against catalogue length.
- Auth: none. Status: working.

### musopen

- Manifest: `com.grayguava.losslessaddon.musopen`, "Musopen (invite)"
- Search: file listing of the Musopen lossless DVD item on the Archive,
  matched against descriptive filenames. Collection credits are used
  as artist when a file has no performer.
- Resolve: same Archive mechanics, locked to that one item.
- Auth: none. Status: working.

### wikimedia

- Manifest: `com.grayguava.losslessaddon.wikimedia`, "Wikimedia (invite)"
- Search: Commons API generator search (`filetype:audio`), filtered to
  `audio/flac` and WAV mimes. When Cirrus search reports
  `cirrussearch-too-busy-error`, falls back to title prefixsearch.
- Resolve: pageid lookup, URL stripped of tracking parameters.
  Commons audio often has no duration field; rows then carry 0 and skip
  the duration cross-check. Most Commons audio is WAV (unchecked tier)
  or Ogg (filtered out); FLAC exists but is rarer.
- Auth: none. Status: working (search backend is intermittently busy;
  the fallback covers it).

## Commercial catalogues via public resolvers (gray)

These resolve commercial catalogues through unofficial public
instances. They need no credentials from you, can stop working without
notice, and terms of service are the operator's problem to weigh. The
header probe is what keeps lossy renditions out regardless.

### netease

- Manifest: `com.grayguava.losslessaddon.netease`, "NetEase (invite)"
- Search: NetEase cloudsearch API (official web endpoint).
- Resolve: public Meting instance redirects to a `music.126.net` file;
  every redirect hop is host-validated. Meting is slow (measured ~7 s),
  so redirect resolution has its own 15 s budget.
- Auth: none. Status: working (verified live: a 24-bit/48 kHz FLAC).

### kuwo

- Manifest: `com.grayguava.losslessaddon.kuwo`, "Kuwo (invite)"
- Search: official `search.kuwo.cn` (lenient JSON parsed); only rows
  advertising a FLAC format are kept.
- Resolve: races three public resolvers (kxwa LX API, HaitangW,
  nxinxz); URLs must be https on Kuwo hosts (or the kxwa play path)
  and must not end in a lossy extension.
- Auth: none. Status: working (verified live, 24-bit FLAC).

### kugou

- Manifest: `com.grayguava.losslessaddon.kugou`, "Kugou (invite)"
- Search: mobile Kugou search API; the sqhash (actual FLAC resource
  hash) is preserved in the opaque id.
- Resolve: races seven attempts (kxwa at two qualities, HaitangW x2
  bases x2 levels, coco, chksz, baka Meting redirect), first with the
  catalog hash, then sqhash. HTTP CDN URLs are upgraded to HTTPS only
  on Kugou-owned hosts.
- Auth: none. Status: working (verified live, real FLAC stream).

### joox

- Manifest: `com.grayguava.losslessaddon.joox`, "JOOX (invite)"
- Search: GDStudio public music API (`music-api.gdstudio.xyz`),
  `source=joox`. Rows carry no duration; that is accepted.
- Resolve: same API at `br=999`, falling back to `740`; returned URL
  must be an https `*.joox.com` host.
- Auth: none (env override: `GDSTUDIO_BASE_URL`). Status: working.

### qobuzdl

- Manifest: `com.grayguava.losslessaddon.qobuzdl`, "Qobuz-DL (invite)"
- Search: Qobuz-DL compatible API `/api/get-music`.
- Resolve: `/api/download-music` at quality 27 (FLAC).
- Auth: none (env override: `QOBUZDL_BASE_URL`). Status: public
  instance currently answering 401; adapter is ready when it recovers
  or you point the var at your own instance.

### deezer

- Manifest: `com.grayguava.losslessaddon.deezer`, "Deezer (invite)"
- Search/resolve: generic remote add-on proxy (see `remote.mjs`)
  against a public Deezer add-on instance.
- Auth: none (env override: `DEEZER_BASE_URL`). Status: instance
  currently answering "Not found".

### eljohnzc

- Manifest: `com.grayguava.losslessaddon.eljohnzc`, "Eljohnzc (invite)"
- Search/resolve: generic remote add-on proxy. The default base URL
  contains an access-token path segment from the public config; treat
  it as rotatable (env override: `ELJOHNZC_BASE_URL`).
- Auth: none. Status: instance currently serving an HTML landing
  instead of JSON.

### instable

- Manifest: `com.grayguava.losslessaddon.instable`, "Instable (invite)"
- Search/resolve: custom JSON API (`/api/search`,
  `/api/player/stream/<id>`) with browser-like headers and a 15 s
  budget; stream requests ask for quality 27 (FLAC).
- Auth: none from the client (env override: `INSTABLE_BASE_URL`).
  Status: instance currently answering "Authentication required".

### lastbabe

- Manifest: `com.grayguava.losslessaddon.lastbabe`, "LastBabe (invite)"
- Search/resolve: BitChord-shaped backend, but its base URL is minted
  per session: `GET /challenge`, solve a sha256 proof-of-work nonce at
  the stated difficulty, `POST /mint` returns a signed session path
  that replaces the landing host. Minted bases are cached in the
  isolate until expiry.
- Auth: none (env override: `LASTBABE_BASE_URL`). Status: landing host
  currently serving HTML instead of the challenge JSON.

### monochrome

- Manifest: `com.grayguava.losslessaddon.monochrome`, "Monochrome (invite)"
- Search: Track Streamer public search (`tracks.monochrome.st`).
- Resolve: `/track/<id>` redirect to the file.
- Auth: none. Status: search works; the track endpoint now requires a
  session (`SESSION_REQUIRED`), so streams surface upstream 502s.

## Nested aggregator

### echo

- Manifest: `com.grayguava.losslessaddon.echo`, "Echo (invite)"
- A nested Echo Music lossless-extension instance, reached through the
  same generic remote add-on proxy. That instance brings its own
  provider racing and stream relay (including parallel-range relaying
  for throttled hosts like Monochrome).
- Auth: none. Disabled by default: produces no results until
  `ECHO_BASE_URL` points at a deployed instance.

## Deliberately not sources

- **Muzo** (from the UNIVERSAL-VLAD fork): its CDN links require the
  account API key presented on every playback request, so it only works
  behind a proxy. Deferred until proxying exists.
- **Audius**: tried live 2026-12-22; its stream endpoint serves MP3
  transcodes for every track probed, so nothing survives the header
  probe. Removed before shipping.
- Torrent/P2P catalogues: the protocol needs a direct HTTP(S) file URL,
  which they cannot provide.
