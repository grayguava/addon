import { SourceError } from '../core/errors.mjs';
import { unpack } from '../core/ids.mjs';
import { classifyHeader } from './verify.mjs';

/**
 * Resolve an opaque id through its source adapter, probe the header,
 * verify duration against the catalogue, and shape the stream response.
 * Unchecked containers claim no measured metadata.
 */
export function createResolver(ctx, sources) {
  return async function resolve(sourceName, token, quality = 'lossless', env) {
    const id = unpack(token);
    if (!Array.isArray(id) || id[0] !== sourceName) throw new SourceError('Invalid recording ID', 400);
    const { url, catalogueDuration } = await sources[sourceName].resolveTarget(id, env);
    const probed = classifyHeader(await ctx.request(url, { media: true }));
    if (quality === 'lossless' && probed.kind === 'unchecked') {
      throw new SourceError('The source file is not header-verified FLAC');
    }
    if (quality === 'hires') {
      if (probed.kind === 'unchecked') throw new SourceError('The source file is not header-verified FLAC');
      if (probed.bitDepth < 24) throw new SourceError('The source file is below hi-res (24-bit) quality');
    }
    if (probed.kind === 'unchecked') {
      return { url, codec: probed.codec, container: probed.container, format: probed.codec,
        manifest: 'none', encrypted: false,
        ...(catalogueDuration > 0 ? { durationMs: Math.round(catalogueDuration * 1000) } : {}) };
    }
    if (catalogueDuration > 0 &&
        Math.abs(probed.duration - catalogueDuration) > Math.max(5, probed.duration * 0.02)) {
      throw new SourceError('The source file duration does not match the catalogue');
    }
    const khz = probed.sampleRate >= 1000 ? `${Number((probed.sampleRate / 1000).toFixed(2))}` : `${probed.sampleRate}`;
    return { url, codec: 'flac', container: 'flac', format: 'flac', manifest: 'none', encrypted: false,
      quality: `Lossless · ${probed.bitDepth}-bit / ${khz} kHz`,
      sampleRate: probed.sampleRate, bitDepth: probed.bitDepth, channels: probed.channels,
      durationMs: Math.round(probed.duration * 1000) };
  };
}
