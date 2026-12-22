# Lossless add-on

Invite-only Cloudflare Pages project serving verified lossless audio
(FLAC) to Legato via the BitChord add-on protocol. One link per person:
connect it within 15 minutes and it stays valid until revoked. Audio is
never proxied or transcoded; the server probes the first 64 KiB of each
file and returns the upstream URL with measured metadata.

## Quick start

```bat
deploy.bat        :: interactive deploy (Worker-free, single Pages project)
npm run dev       :: local dev on http://127.0.0.1:8787
npm test          :: offline test suite
```

## Documentation

- [Overview, routes, auth](docs/README.md)
- [BitChord protocol compliance](docs/protocol.md)
- [Deployment](docs/deployment.md)
- [Development](docs/development.md)

## Licensing

GPL-3.0 (see LICENSE and NOTICE). Not affiliated with Internet Archive,
Musopen, Monochrome, BitChord, or Legato.
