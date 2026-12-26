# Lossless add-on

Invite-only Cloudflare Pages project serving verified lossless audio
(FLAC) over the BitChord add-on protocol, for any compatible client.
One link per person:
connect it within 15 minutes and it stays valid until revoked. Audio is
never proxied or transcoded; the server probes the first 64 KiB of each
file and returns the upstream URL with measured metadata.

## Quick start

```sh
git clone https://github.com/grayguava/lossless-addon.git
cd lossless-addon
node scripts/deploy.mjs   # interactive deploy to your own Cloudflare account
npm run dev               # local dev on http://127.0.0.1:8787
npm test                  # offline test suite
```

## Documentation

- [Overview, routes, auth](docs/README.md)
- [Sources](docs/sources.md)
- [BitChord protocol compliance](docs/protocol.md)
- [Deployment](docs/deployment.md)
- [Development](docs/development.md)

## License

[![GNU GPLv3 Image](https://www.gnu.org/graphics/gplv3-127x51.png)](https://www.gnu.org/licenses/gpl-3.0.en.html)

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, version 3. 
See [LICENSE](LICENSE) for the full text and [NOTICE](NOTICE) for third-party attribution.

Adapter shapes adapted from OpenTune's lossless-addon service (GPL-3.0).
Internet Archive / Musopen recordings carry each item's own license (public domain / CC per item). Monochrome is a third-party public interface; availability and terms can change. This service is not official or affiliated with any upstream.
