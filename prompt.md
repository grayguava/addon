# Build an invite-only lossless addon server

You are building a small Cloudflare Worker that serves lossless audio
through the BitChord add-on HTTP protocol, behind per-person token
links. This file is the complete spec; work from it alone.

## Context

- The client is **Legato** (Android music app), consuming the protocol
  through **sourcegato** `:addons` (`AddonClient` / `AddonCatalog`).
  sourcegato already implements manifest fetch/parse, quality-tier
  negotiation, search/stream calls with caching, and ordered
  multi-source lookup. Legato will point it at this server's manifest
  URLs. You do **not** need to touch sourcegato or Legato in this repo.
- Protocol reference (authoritative): https://bitchord.kushagrasingh.in/docs
- Working reference implementation to adapt (GPL-3.0; see Licensing):
  `justshivv/Opentune` → `services/lossless-addon/` (`worker.mjs`,
  `wrangler.toml`, tests). Its adapters, header probing and caching are
  the proven shape. Do not copy its device-attestation layer.

## Goal

A deployable Cloudflare Worker exposing FLAC sources over HTTPS:

- `GET /k/<token>/<source>/manifest.json`
- `GET /k/<token>/<source>/search?q=...&quality=best`
- `GET /k/<token>/<source>/stream/<opaque-id>?quality=best`

`<token>` is an invite link (see Auth). `<source>` is one of
`archive`, `musopen`, `monochrome` (see Sources). No public root
manifest is required; `/` may answer a plain health/help JSON.

The server never proxies or transcodes audio. It resolves a recording,
probes the first ≤64 KiB to verify it really is the claimed FLAC, and
returns the upstream media URL plus measured metadata. Playback goes
provider → device directly.

## Auth (invite-only, v1)

- Each invited person gets an independent random token (≥128 bits,
  base64url). Links look like AerTune's:
  `https://<worker>/k/<token>/archive/manifest.json`
- Store tokens in a Worker secret: `TOKENS_JSON` =
  `{"<token>":"label-a","<token2>":"label-b"}` set via
  `wrangler secret put TOKENS_JSON`. Never commit real tokens.
- Compare with constant-time equality. Unknown/missing token → `401`
  JSON `{ "error": "..." }`. Revoking a person = removing their entry
  and redeploying the secret.
- Rate limit per IP with the Cloudflare ratelimits binding (start with
  the reference config: 240 requests / 60s). Excess → `429` with
  `Retry-After`. A leaked token must not be abusable beyond this.
- Never log token URLs (redact in any live-probe scripts/reports).

No hardware attestation in v1. That may be added later on the Legato
(client) side; keep handlers structured so an auth middleware step can
be inserted without touching adapters.

## Sources

Implement adapters behind one internal interface
(`search(query)`, `resolve(id)`), each returning candidate rows /
resolved streams in the protocol shapes below.

1. **Internet Archive** (`archive`)
   - Search: `https://archive.org/advancedsearch.php` with
     `q=<query> AND mediatype:audio`, `output=json`, fields
     identifier/title/creator (+ duration when available).
   - Files: `https://archive.org/metadata/<identifier>`; keep entries
     whose format is FLAC (`Flac` / `24bit Flac`).
   - Media URL: `https://archive.org/download/<identifier>/<file>`
     (each path segment encoded).
   - Catalogue mixes live recordings and independent releases; that is
     expected, not a bug.
2. **Musopen** (`musopen`)
   - The curated classical FLAC collection on the Archive (item
     `musopen-dvd-in-lossless-flac-format` in the reference worker).
   - Reuse the Archive adapter mechanics scoped to that item;
     preserve collection credits as artist when a file has no performer.
3. **Monochrome** (`monochrome`)
   - Adapter for Monochrome's public Track Streamer interface at
     `https://tracks.monochrome.st` (see `searchMono`/`resolveMono` in
     the reference `worker.mjs`). No account credentials.
   - Availability/quotas depend on that service; surface its failures
     as 502s, never fake results.

Opaque IDs: encode the upstream reference as base64url(JSON) (source,
upstream id, file name). On `/stream`, validate strictly and rebuild
URLs only from fixed upstream hosts — never accept user-supplied media
URLs (SSRF guard). Reject malformed ids with 400.

## Stream resolution and verification

For `/stream/<id>`:

1. Resolve the upstream file URL.
2. Range-probe the first bytes (≤64 KiB) with a short timeout
   (`AbortSignal.timeout(6000)` upstream calls is the reference value).
3. Classify the header:
   - `fLaC` (after an optional ID3v2 tag): parse STREAMINFO → sample
     rate, channels, bit depth, total samples. Below music quality
     (under 16-bit or voice-rate sample rate) is not lossless → 502.
   - MP4 (`ftyp`): look for `dfLa`/`alac` sample descriptions;
     `mp4a`/Opus/AC-3 → reject. If the sample description is not in the
     probed bytes, treat as unchecked rather than guessing.
   - HTML/JSON/text error pages and MPEG audio frames (MP3/AAC) → 502.
   - Ogg FLAC / WAV / AIFF / Matroska → accept as unchecked (the player
     verifies once decoding); do not claim measured metadata for them.
4. Verify duration: file duration (if derivable) must be consistent
   with the catalogue row within a few seconds.
5. Answer with the original media URL and **measured** metadata:
   codec, sampleRate, bitDepth, channels, durationMs, `encrypted:false`.

Useful parser reference if adapting code (GPL — see Licensing):
OpenTune `data/lossless/LosslessHeader.kt` + `LosslessSource.flacInfo`
(STREAMINFO is 42 bytes in: `fLaC` + 4-byte block header + 34-byte block).

## Wire shapes

Manifest (`allowDownloads: true`, `checkValidLossless: false`):

```json
{
  "id": "org.example.archive",
  "name": "Archive (invite)",
  "version": "0.1.0",
  "resources": ["search", "stream"],
  "settings": [
    { "key": "quality", "default": "best", "options": [
      { "label": "Best available (verified FLAC)", "value": "best" }
    ] }
  ]
}
```

Search — `quality` other than `best` → 400. Empty `q` → `{"tracks":[]}`.
`q` over 200 chars → 400.

```json
{ "tracks": [
  { "id": "<opaque>", "title": "...", "artist": "...", "album": "...",
    "duration": 242.5, "artworkURL": "https://..." }
] }
```

Stream — 404 means "not in this source" so clients fall through.

```json
{ "url": "https://archive.org/download/.../file.flac",
  "codec": "flac", "sampleRate": 44100, "bitDepth": 16,
  "channels": 2, "durationMs": 242500, "encrypted": false }
```

All responses: `Content-Type: application/json`, `Cache-Control: no-store`,
CORS `Access-Control-Allow-Origin: *` (app clients do not need CORS, but
web previews and `curl` debugging do).

## Caching and failure behaviour

- Memoize upstream searches ~60s and stream resolutions ~30s per isolate;
  coalesce concurrent identical lookups; never cache failures.
- Upstream timeout/5xx → `502` with `{ "error": "..." }`; upstream 429 →
  propagate `429` + `Retry-After` without retry storms or identity rotation.
- Cap inbound/outbound body sizes (reference: 2 MiB JSON, 64 KiB header
  probe). Bound every upstream fetch with a timeout.

## Deploy

- `wrangler dev` for local iteration; `node --test` for the test suite.
- `wrangler deploy` to publish on your Cloudflare account (workers.dev
  subdomain is fine for v1; custom domain optional).
- Set `TOKENS_JSON` via `wrangler secret put`. Keep a `.dev.vars.example`
  documenting the shape, with dummy values only.
- Optional pause switch like the reference (`PAUSED=true` → search/stream
  answer 503 with `Retry-After: 21600`, manifests still respond).

## Tests required

- Token auth: missing/unknown token → 401 on every source route;
  valid token passes; tokens are not echoed in error bodies.
- Manifest/search/stream shapes against fixture upstream payloads
  (mock `fetch`; no live network in unit tests).
- Header classification: bare FLAC, ID3-prefixed FLAC, sub-16-bit FLAC
  rejected, MP3/AAC frame rejected, HTML error page rejected, MP4 with
  `dfLa` accepted / `mp4a` rejected, Ogg FLAC accepted-unchecked.
- Opaque ID round-trip and tamper rejection; no arbitrary-URL SSRF.
- One opt-in live probe script (like the reference `probe*.mjs`) that
  redacts token URLs from its report.

## Licensing and terms

- License this repo **GPL-3.0**. If you adapt code from OpenTune's
  `services/lossless-addon` (GPL-3.0), keep its copyright/license
  attribution in `NOTICE` and do not strip headers.
- Internet Archive/Musopen recordings are public-domain/CC per item —
  still surface each item's own license where the catalogue states it.
- Monochrome/NetEase-class upstreams are third-party public interfaces:
  availability and terms can change; do not present the service as
  official or affiliated.

## Future (explicitly out of scope for v1)

- Hardware/device attestation (BitChord-style proof headers), verified
  client-side in Legato; server would add a verification middleware.
- Admin dashboard / remote source list (the reference VPS version has
  one; skip until the Worker proves itself with real listeners).
- Additional sources (NetEase via Meting exists in the reference
  worker if wanted later).

## Acceptance checklist

- [ ] `wrangler dev` serves manifest/search/stream for a valid token
      and 401s without one.
- [ ] A known Archive FLAC recording resolves end-to-end live:
      header-verified metadata matches an independent probe (e.g.
      `ffprobe` on the returned URL).
- [ ] Unit tests pass offline; no real tokens anywhere in the repo.
- [ ] README with deploy steps, token minting/revocation, and the
      licensing/attribution notes above.
