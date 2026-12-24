# Lossless add-on

Invite-only Cloudflare Pages project serving verified lossless audio
(FLAC) over the BitChord add-on protocol, for any compatible client.
Legato, through its sourcegato addons module, is one such client; the
routes and fields here are the generic protocol, not a Legato fork.
Audio is never proxied or transcoded: the server resolves a recording,
probes the first 64 KiB to verify it really is lossless, and returns the
upstream media URL plus measured metadata. Playback goes provider to
device directly.

Protocol reference: https://bitchord.kushagrasingh.in/docs
Compliance mapping: [protocol.md](./protocol.md)

## Routes

All API routes live under /api/v1. There are no legacy aliases.

| Route | Notes |
| --- | --- |
| `GET /api/v1/token/<token>/manifest.json` | combined single link: all sources, search aggregates |
| `GET /api/v1/token/<token>/<source>/manifest.json` | also musopen, monochrome |
| `GET /api/v1/token/<token>/<source>/search?q=...&quality=lossless` | quality is lossless, flac, or hires (default lossless), other values → 400; empty q → {"tracks":[]}; q over 200 chars → 400 |
| `GET /api/v1/token/<token>/<source>/stream/<opaque-id>?quality=best` | 404 = "not in this source" (clients fall through) |
| `GET /api/v1/token/<token>/search` / `stream/<id>` | combined routes on the single link |
| `GET /` | admin login page, token manager (password-gated) |
| `GET /api/v1/health` | public health JSON |

Sources: archive (Internet Archive FLAC), musopen (curated classical
collection on the Archive), monochrome (Monochrome Track Streamer),
netease (NetEase catalogue via public Meting resolution; availability
and original resolution vary by recording, header check still applies),
wikimedia (Wikimedia Commons lossless audio files), qobuzdl (Qobuz
catalogue via the public Qobuz-DL resolver), deezer and eljohnzc (remote
add-ons), instable (Instable resolver), lastbabe (LastBabe resolver,
session URL minted per isolate), kuwo and kugou (official Chinese
catalogue search with public resolvers), joox (JOOX via the public
GDStudio API), and echo (a nested Echo Music lossless extension
instance, only active when ECHO_BASE_URL is set). The gray resolver sources depend on
public instances that can go offline without notice; base URLs are
overridable via wrangler vars, and combined search skips sources that
keep failing.
Note: as of writing, Monochrome's track endpoint requires a session
(SESSION_REQUIRED), so monochrome stream resolution surfaces upstream
502s while search still works. Availability depends on the upstream.

Stream verification: native FLAC (optional ID3v2 prefix) is parsed from
STREAMINFO: sub-16-bit or voice-rate sample rates are rejected (502).
MP4 with dfLa/alac sample descriptions is accepted, mp4a/Opus/AC-3
rejected, unknown sample descriptions accepted unchecked. Ogg FLAC, WAV,
AIFF, and Matroska are accepted unchecked (no measured metadata claimed);
MP3/AAC frames and HTML/JSON error pages are rejected. Archive-track
durations must match the catalogue within a few seconds.

## Auth

Per-person invite tokens (at least 128 bits). Each person gets one link:

```
https://<pages-origin>/api/v1/token/<token>/manifest.json
```

Tokens minted in the admin UI expire 15 minutes after minting unless
connected (first authenticated request) before then. Connecting activates
the token permanently; revoke in the UI to cut it off. The combined
manifest names itself after the token's username (for example, "Daniel's
private addon" for user daniel) while the manifest id stays constant. Tokens that expire
unconnected are deleted 10 minutes after they expire.

Tokens live in KV (TOKENS_KV). The admin UI mints and revokes them;
every token in Manage is deletable there. Unknown or missing token →
401. Per-IP rate
limiting (240 req / 60 s, KV-counter based) → 429 with Retry-After.
No hardware attestation in v1; withTokenAuth in functions/auth/token.mjs is
the insertion point for it later.

## Admin UI

Password-gated root page with a top bar and a Generate/Manage sidebar.
Generate mints a token and shows its single link once. Manage lists
tokens (masked) with username, created date, source, and status
(pending / active / expired), plus revoke. Login uses the
ADMIN_PASSWORD secret (constant-time check, 10/min login limiter,
12 h HMAC session). With no ADMIN_PASSWORD set, login answers 503.
Fail closed.

## License

[![GNU GPLv3 Image](https://www.gnu.org/graphics/gplv3-127x51.png)](https://www.gnu.org/licenses/gpl-3.0.en.html)

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, version 3. 
See [LICENSE](LICENSE) for the full text and [NOTICE](NOTICE) for third-party attribution.

Adapter shapes adapted from OpenTune's lossless-addon service (GPL-3.0).
Internet Archive / Musopen recordings carry each item's own license (public domain / CC per item). Monochrome is a third-party public interface; availability and terms can change. This service is not official or affiliated with any upstream.
