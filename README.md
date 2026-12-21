# lossless-addon

Invite-only Cloudflare Pages project serving verified lossless audio (FLAC) to
Legato via the BitChord add-on protocol (sourcegato `:addons`). Audio is
never proxied or transcoded: the Worker resolves a recording, probes the
first ≤64 KiB to verify it really is lossless, and returns the upstream
media URL plus measured metadata. Playback goes provider → device directly.

Protocol: https://bitchord.kushagrasingh.in/docs

## Routes

| Route | Notes |
| --- | --- |
| `GET /k/<token>/archive/manifest.json` | also `musopen`, `monochrome` |
| `GET /k/<token>/<source>/search?q=...&quality=best` | `quality` other than `best` → 400; empty `q` → `{"tracks":[]}`; `q` > 200 chars → 400 |
| `GET /k/<token>/<source>/stream/<opaque-id>?quality=best` | 404 = "not in this source" (clients fall through) |
| `GET /` | admin login page → token manager (password-gated) |
| `GET /health` | public health JSON |

Sources: `archive` (Internet Archive FLAC), `musopen` (curated classical
collection on the Archive), `monochrome` (Monochrome Track Streamer).
Note: as of writing, Monochrome's track endpoint requires a session
(`SESSION_REQUIRED`), so monochrome stream resolution surfaces upstream
502s while search still works. Availability depends on the upstream.

Stream verification: native FLAC (optional ID3v2 prefix) is parsed from
STREAMINFO: sub-16-bit or voice-rate sample rates are rejected (502).
MP4 with `dfLa`/`alac` sample descriptions is accepted, `mp4a`/Opus/AC-3
rejected, unknown sample descriptions accepted unchecked. Ogg FLAC, WAV,
AIFF, and Matroska are accepted unchecked (no measured metadata claimed);
MP3/AAC frames and HTML/JSON error pages are rejected. Archive-track
durations must match the catalogue within a few seconds.

## Auth

Per-person invite tokens (≥128 bits). Each person gets a link like:

```
https://<worker>/k/<token>/archive/manifest.json
```

Tokens live in two stores. The Worker checks the `TOKENS_JSON` Worker
secret first (`{"<token>":"label-a","<token2>":"label-b"}`, compared in
constant time), then KV (`TOKENS_KV`), where the admin UI mints and
revokes tokens. Unknown/missing token → 401. Per-IP rate limiting
(240 req / 60 s, KV-counter based) → 429 with `Retry-After`. No hardware
attestation in v1; `withTokenAuth` in `functions/lib.mjs` is the insertion
point (`functions/_middleware.js` only routes requests to it).

Mint a token:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

## Layout: two parts

- `web/` holds the static admin UI: pure HTML/CSS/JS in the portfolio's
  Geist Mono skin (dark default, cream light theme), no build step, no
  secrets (it ships to browsers).
- `functions/` holds the machinery: `_middleware.js` routes API requests
  to `lib.mjs` (add-on search/stream/probing plus the admin API) and
  passes everything else to the static files. Tests live beside `lib.mjs`;
  `scripts/` holds the deploy TUI and the probe script.
  `wrangler.toml.example` at the root copies to the gitignored
  `wrangler.toml` for local dev/deploy; real secrets go via
  `wrangler pages secret bulk`.

One Pages project serves both parts from a single origin, so the admin UI
calls the API same-origin (no CORS setup; `web/config.js` keeps an empty
API base). Secrets always live server-side only.

## Admin UI

Password-gated page to mint, list (masked), and revoke invite tokens.
Login uses the `ADMIN_PASSWORD` secret (constant-time check, 10/min login
limiter, 12 h HMAC session cookie). The admin API stores minted tokens in
KV (`TOKENS_KV`) and shows each one once, with copyable per-source links.
`TOKENS_JSON` secret tokens still work and are listed as
`secret`-managed (revoke those by editing the secret). With no
`ADMIN_PASSWORD` set, login answers 503. Fail closed.

Local test: set `ADMIN_PASSWORD` in `.dev.vars` (gitignored), run
`npm run dev`, open http://127.0.0.1:8787. KV is simulated locally, so
mint/revoke work end-to-end with no Cloudflare account.

## Develop & deploy

```sh
npm install
cp wrangler.toml.example wrangler.toml   # gitignored prod/local config
cp .dev.vars.example .dev.vars           # local dev only; dummy values
npm run dev                              # wrangler pages dev (web/ + functions/)
npm test                                 # node --test, offline (fetch is mocked)
```

One-shot alternative: from the repo root run `deploy.bat`. It calls the
interactive TUI in `scripts/deploy.mjs`, which checks login, creates KV,
prompts for password/Pages name/first token, sets secrets, deploys the
Pages project, and smoke-tests. Anyone with a wrangler login can fork the
repo and run it as-is. `deploy.bat --dry-run` rehearses it without
changing anything.

Deploy (everything testable locally first; secrets never live in files:
`wrangler.toml`, `.dev.vars`, and `.env*` are gitignored; only the
`.example` templates are committed):

```sh
npx wrangler kv namespace create TOKENS_KV   # put the returned id in your wrangler.toml copy
npx wrangler pages secret put ADMIN_PASSWORD --project-name legato-addon   # admin UI login (prompted, not committed)
npx wrangler pages secret put TOKENS_JSON --project-name legato-addon       # optional legacy/secret tokens: {"<token>":"alice"}
npm run deploy
```

Revoke a person: remove their entry from `TOKENS_JSON`, re-run
`wrangler pages secret put TOKENS_JSON --project-name legato-addon`,
redeploy (KV-minted tokens: revoke in the admin
UI). Pause without undeploying: set `PAUSED=true` (var in your
`wrangler.toml` copy) and deploy. Search/stream answer 503 with
`Retry-After: 21600` while manifests still respond.

Live probe (opt-in; redacts token URLs):

```sh
LOSSLESS_BASE=https://<pages-origin> LOSSLESS_TOKEN=<token> npm run probe -- archive beethoven
```

## Licensing

GPL-3.0 (see `LICENSE`, `NOTICE`). Adapter shapes adapted from OpenTune's
`services/lossless-addon` (GPL-3.0). Internet Archive / Musopen recordings
carry each item's own license (public domain / CC per item). Monochrome is
a third-party public interface; availability and terms can change. This
service is not official or affiliated with any upstream.
