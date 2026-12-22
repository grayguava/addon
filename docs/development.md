# Development

## Layout

```
web/            static admin UI (index.html, app.css, app.js, config.js, logo.png)
functions/      Pages Functions: _middleware.js entrypoint, lib.mjs (all logic), lib.test.mjs
scripts/        deploy.mjs (interactive deploy TUI), probe.mjs (live probe)
wrangler.toml.example   committed template; copy to gitignored wrangler.toml
.dev.vars.example       committed template; copy to gitignored .dev.vars
docs/           this documentation
```

`functions/_middleware.js` routes `/api/v1/*` requests to the handler in
`functions/lib.mjs` and passes everything else to the static files.
The handler chain is pause switch → rate limiter → token auth → admin
API → add-on handler. Adapters (Internet Archive, Musopen, Monochrome)
sit behind one internal interface in `lib.mjs`; add device attestation
inside `withTokenAuth` later without touching adapters.

## Local dev

```sh
npm install
cp wrangler.toml.example wrangler.toml
cp .dev.vars.example .dev.vars   # dummy password: dummy-local-password
npm run dev                      # wrangler pages dev web, http://127.0.0.1:8787
```

Pages dev simulates KV and ratelimits locally from `wrangler.toml`, so
mint/revoke work end-to-end with no Cloudflare account. The UI, login,
and API run same-origin on one port.

## Tests

```sh
npm test   # node --test, offline; upstream fetch is mocked
```

Coverage: token auth (401s, no token echo), manifest/search/stream
shapes, header classification (FLAC variants, MP4, Ogg, rejects),
duration mismatch, opaque-id tamper and SSRF rejection, upstream 429
propagation, KV-fallback rate limiting, pause switch, and the guard
that `web/` contains no secret names.

## Live probe

Opt-in check against a deployed origin (redacts token URLs in output):

```sh
LOSSLESS_BASE=https://<pages-origin> LOSSLESS_TOKEN=<token> npm run probe -- archive beethoven
```

## Notes for editors

- Opaque stream ids are base64url JSON `[source, upstreamId, file]`.
  Stream resolution rebuilds URLs only from fixed upstream hosts and
  re-validates the file against upstream metadata. Never accept a
  user-supplied media URL.
- Search results are memoized 60 s, stream resolutions 30 s, metadata
  120 s, per isolate, with request coalescing. Failures are not cached.
- Every upstream fetch is time-bounded; JSON bodies cap at 2 MiB and
  header probes at 64 KiB.
