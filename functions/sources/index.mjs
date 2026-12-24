import { createArchiveSource } from './archive.mjs';
import { createInstableSource } from './instable.mjs';
import { createJooxSource } from './joox.mjs';
import { createKugouSource } from './kugou.mjs';
import { createKuwoSource } from './kuwo.mjs';
import { createLastBabeSource } from './lastbabe.mjs';
import { createMusopenSource } from './musopen.mjs';
import { createMonochromeSource } from './monochrome.mjs';
import { createNeteaseSource } from './netease.mjs';
import { createQobuzDlSource } from './qobuzdl.mjs';
import { createRemoteAddonSource } from './remote.mjs';
import { createWikimediaSource } from './wikimedia.mjs';

export const SOURCE_NAMES = ['archive', 'musopen', 'monochrome', 'netease', 'wikimedia', 'qobuzdl', 'deezer', 'eljohnzc', 'instable', 'lastbabe', 'kuwo', 'kugou', 'joox', 'echo'];
export const COMBINED_MANIFEST = {
  id: 'com.grayguava.losslessaddon', name: 'Invite-based lossless server',
  description: 'All sources in one add-on: Internet Archive, Musopen, Monochrome, NetEase, Wikimedia Commons, Qobuz-DL, Deezer, Eljohnzc, Instable, LastBabe, Kuwo, Kugou, JOOX, and Echo (when configured). Search aggregates every source; streams resolve from the recording ID.',
};

/**
 * Registry: add a source by creating one module in this folder and one
 * line here. Combined routes iterate SOURCE_NAMES automatically.
 */
export function createSources(ctx) {
  return {
    archive: createArchiveSource(ctx),
    musopen: createMusopenSource(ctx),
    monochrome: createMonochromeSource(ctx),
    netease: createNeteaseSource(ctx),
    wikimedia: createWikimediaSource(ctx),
    qobuzdl: createQobuzDlSource(ctx),
    deezer: createRemoteAddonSource(ctx, {
      sourceName: 'deezer',
      manifest: { id: 'com.grayguava.losslessaddon.deezer', name: 'Deezer (invite)',
        description: 'Deezer catalogue via a public remote add-on. Header verification still applies; availability depends on that service.' },
      defaultBase: 'https://dzr.tabs-vs-spaces.wtf', envKey: 'DEEZER_BASE_URL',
    }),
    eljohnzc: createRemoteAddonSource(ctx, {
      sourceName: 'eljohnzc',
      manifest: { id: 'com.grayguava.losslessaddon.eljohnzc', name: 'Eljohnzc (invite)',
        description: 'Catalogue via the public Eljohnzc remote add-on. Header verification still applies; availability depends on that service.' },
      defaultBase: 'https://eljohnzc-addon.de.deplexo.com/4433c7caff7fd070309e', envKey: 'ELJOHNZC_BASE_URL',
    }),
    instable: createInstableSource(ctx),
    lastbabe: createLastBabeSource(ctx),
    kuwo: createKuwoSource(ctx),
    kugou: createKugouSource(ctx),
    joox: createJooxSource(ctx),
    // Nested Echo Music lossless-extension instance. Disabled (empty
    // results) until ECHO_BASE_URL points at a deployed instance; that
    // instance brings its own provider racing and stream relay.
    echo: createRemoteAddonSource(ctx, {
      sourceName: 'echo',
      manifest: { id: 'com.grayguava.losslessaddon.echo', name: 'Echo (invite)',
        description: 'An Echo Music lossless extension instance configured via ECHO_BASE_URL. Header verification still applies here.' },
      defaultBase: '', envKey: 'ECHO_BASE_URL',
    }),
  };
}

/**
 * Canonical: /api/v1/token/<token>/... Source is null for the combined
 * single-link routes. Null for public paths. No legacy aliases: v1 is
 * the only schema (no userbase yet, clean start).
 */
export function parseRoute(pathname) {
  const parts = pathname.split('/').filter(Boolean);
  if (!(parts[0] === 'api' && parts[1] === 'v1' && parts[2] === 'token' && parts.length >= 4)) return null;
  if (SOURCE_NAMES.includes(parts[4])) return { token: parts[3], source: parts[4], rest: parts.slice(5) };
  return { token: parts[3], source: null, rest: parts.slice(4) };
}
export function isPublic(pathname) { return pathname === '/' || pathname === '/api/v1/health'; }
