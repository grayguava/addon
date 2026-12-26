# Development

## Layout

```
web/            static admin UI (index.html, app.css, app.js, config.js, logo.png)
functions/      Pages Functions: _middleware.js entrypoint, index.mjs composition,
                addon.mjs routes, core/ shared plumbing, stream/ header
                verification and resolution, sources/ one module per
                source behind a registry, auth/ token, session, admin,
                and middleware
tests/          addon.test.mjs (routes/auth/admin), verify.test.mjs (header parser)
scripts/        deploy.mjs (interactive deploy TUI), probe.mjs (live probe)
wrangler.toml.example   committed template; copy to gitignored wrangler.toml
.dev.vars.example       committed template; copy to gitignored .dev.vars
docs/           this documentation
```

`functions/_middleware.js` routes `/api/v1/*` requests to the composed
handler (`functions/index.mjs`) and passes everything else to the static
files. The handler chain is pause switch → rate limiter → token auth →
admin API → add-on handler. Sources sit behind one plugin contract in
`functions/sources/` (`search(q, quality, env)` and
`resolveTarget(id, env)` behind the registry in `sources/index.mjs`, with
shared plumbing passed as `ctx` at construction): to add a source, write one module
and add one registry line; to remove one, delete both. Add device
attestation inside `withTokenAuth` later without touching sources.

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
