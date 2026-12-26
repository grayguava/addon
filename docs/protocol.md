# BitChord protocol compliance

Authority: https://bitchord.kushagrasingh.in/docs (fetched and checked
2026-12-22). This server implements that protocol generically for any
compatible client. Legato, through its sourcegato addons module, is a
known client; where its wire shape adds fields beyond the upstream
guide (channels, durationMs), they are additive extensions, and
unknown fields are ignored by BitChord parsers.

Schema version: **v1** (`/api/v1/...`, manifest `version: "1.0.0"`).
There are no legacy aliases. Breaking changes would ship as `/api/v2`.

## Manifest

`GET /api/v1/token/<token>/manifest.json` (combined) and
`GET /api/v1/token/<token>/<source>/manifest.json` (per source).

| Field | Value | Notes |
| --- | --- | --- |
| `id` | `com.grayguava.losslessaddon` (combined), `com.grayguava.losslessaddon.<source>` per source | Stable and unique, as required. The id never varies per token. |
| `name` | "<Username>'s private addon" (combined, from the token's username; default "Invite-based lossless server" when unset), "<Source> (invite)" per source | Human-readable source name. Only the combined name is personalized. |
| `version` | `"1.0.0"` | Schema version. |
| `resources` | `["search", "stream"]` | Search included; stream resolves by opaque id. |
| `settings` | one `quality` select, `type: "select"`, default `"lossless"`, three options: Verified FLAC (`lossless`, first/default), Any FLAC (`flac`), Hi-Res FLAC (`hires`) | The picker needs at least two options; one option hides it. Clients send the picked value (or the first) as `quality=`; unknown values get 400. Legacy `best` from pre-picker clients is accepted as `flac`. |
| `allowDownloads` | `true` | Deliberate: media URLs are upstream files served directly, downloads allowed by design. |
| `checkValidLossless` | `false` | Deliberate: this server verifies the FLAC header itself before answering, so the client-side output gate is not needed. |
| `description` | per-source text | Extra metadata, ignored by clients. |

Known gap, deliberate for v1: `bitchordAuth` is not set. Declaring it
requires verifying official-app hardware proofs, which is out of scope
for v1 (see `prompt.md`: no attestation layer). Without it the add-on
still works in BitChord, with an "Outdated addon" note in Sources.
`withTokenAuth` in `functions/auth/token.mjs` is the insertion point when
attestation lands.

## Search

`GET /api/v1/token/<token>/search?q=...&quality=lossless` aggregates all
sources; per-source routes exist under `/<source>/search`.

- Response: `{"tracks": [...]}`. Rows carry `id` (opaque, required),
  `title` (required), `artist`, `album`, `duration` (seconds, decimal),
  `artworkURL` (absolute), `format: "flac"`, and
  `audioQuality: "LOSSLESS"`.
- Empty `q` returns `{"tracks": []}`. `q` over 200 chars → 400.
  `quality` must be `lossless`, `flac`, or `hires` (default `lossless`);
  other values → 400. `hires` filters search to catalogue-known 24-bit
  formats where the source exposes bit depth (Archive, Musopen);
  Monochrome passes search and is gated at stream time.
- Ordering: results are returned grouped in registry order (see
  `functions/sources/index.mjs`) and are not re-ranked, per the guide's
  note that clients keep server order while evaluating matches.
  Combined responses cap at 60 rows.

## Stream

`GET /api/v1/token/<token>/stream/<opaque-id>?quality=lossless`, and the
per-source equivalent. The opaque id encodes the source, so the
combined route resolves any source transparently.

- Success (header-verified FLAC): `url` (absolute upstream file),
  `codec: "flac"`, `container: "flac"`, `format: "flac"`,
  `manifest: "none"`, `encrypted: false`, `quality` label such as
  `"Lossless · 16-bit / 44.1 kHz"`, plus measured `sampleRate` and
  `bitDepth`. `channels` and `durationMs` are additive extensions that
  some clients read and others ignore.
- Tier gates: `lossless` rejects unchecked containers (502); `hires`
  additionally requires measured bit depth of at least 24 (502
  otherwise); `flac` accepts both measured and unchecked.
- Success (unchecked containers: MP4 without a probed sample
  description, Ogg FLAC, WAV, AIFF, Matroska): `url`, `codec`,
  `container`, `format`, `manifest: "none"`, `encrypted: false`, and
  `durationMs` when the catalogue states one. No measured fields are
  claimed; the client verifies on decode.
- `404` means "not in this source" and moves resolution to the next
  source (unknown file, upstream 404).
- `400` for malformed or tampered ids. `502` for upstream failures,
  non-lossless or unverifiable media, and duration mismatches against
  the catalogue. `429` propagates upstream rate limits with
  `Retry-After`.

## Headers and errors

- Every response: `Content-Type: application/json`,
  `Cache-Control: no-store`, CORS `Access-Control-Allow-Origin: *`.
- Errors are JSON `{ "error": "..." }` with the status codes above.
  Auth failures are `401` and never echo the token.
- Media URLs and artwork URLs are absolute. The server never proxies
  or transcodes audio.

## Test coverage

`tests/addon.test.mjs` covers manifest/search/stream shapes against
fixture upstreams (mocked `fetch`, no live network), header
classification (bare FLAC, ID3-prefixed FLAC, sub-16-bit FLAC rejected,
MP3 and HTML errors rejected, MP4 `dfLa` accepted / `mp4a` rejected,
Ogg FLAC accepted unchecked), opaque-id round-trip and tamper
rejection, token auth, expiry/activation, rate limiting, and the guard
test that `web/` contains no secret names.
