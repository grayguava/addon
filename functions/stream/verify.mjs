import { SourceError } from '../core/errors.mjs';

function asciiAt(bytes, offset, s) {
  if (bytes.length < offset + s.length) return false;
  for (let i = 0; i < s.length; i++) if (bytes[offset + i] !== s.charCodeAt(i)) return false;
  return true;
}
function findAscii(bytes, s) {
  outer: for (let i = 0; i + s.length <= bytes.length; i++) {
    for (let j = 0; j < s.length; j++) if (bytes[i + j] !== s.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}
/** Offset of the fLaC marker: 0, or after an optional ID3v2 tag; -1 if absent. */
export function flacOffset(bytes) {
  if (asciiAt(bytes, 0, 'fLaC')) return 0;
  if (bytes.length >= 10 && asciiAt(bytes, 0, 'ID3')) {
    const size = (bytes[6] & 127) * 2 ** 21 + (bytes[7] & 127) * 2 ** 14 + (bytes[8] & 127) * 2 ** 7 + (bytes[9] & 127);
    const offset = 10 + size + (bytes[5] & 16 ? 10 : 0);
    if (asciiAt(bytes, offset, 'fLaC')) return offset;
  }
  return -1;
}
function parseStreaminfo(bytes, offset) {
  if (bytes.length < offset + 42 || (bytes[offset + 4] & 127) !== 0 ||
      bytes[offset + 5] !== 0 || bytes[offset + 6] !== 0 || bytes[offset + 7] !== 34) return null;
  const b = bytes.subarray(offset + 8, offset + 42);
  const sampleRate = b[10] * 4096 + b[11] * 16 + (b[12] >> 4);
  const channels = ((b[12] >> 1) & 7) + 1;
  const bitDepth = ((b[12] & 1) << 4 | b[13] >> 4) + 1;
  const samples = (b[13] & 15) * 2 ** 32 + b[14] * 2 ** 24 + b[15] * 2 ** 16 + b[16] * 256 + b[17];
  if (sampleRate < 8000 || sampleRate > 768000 || bitDepth < 8 || bitDepth > 32 || samples <= 0) return null;
  return { sampleRate, bitDepth, channels, duration: samples / sampleRate };
}
/** Never infer precision from names or sizes; STREAMINFO only. */
export function flacInfo(bytes) {
  const offset = flacOffset(bytes);
  const info = offset >= 0 ? parseStreaminfo(bytes, offset) : null;
  if (!info) throw new SourceError('The source did not return a native FLAC file');
  if (info.bitDepth < 16 || info.sampleRate < 16000) throw new SourceError('The source file is below lossless music quality');
  return info;
}
/**
 * Returns {kind:'flac',...info} (measured),
 * {kind:'unchecked',codec} (container accepted, player verifies on decode), or throws 502.
 */
export function classifyHeader(bytes) {
  if (!bytes.length) throw new SourceError('The source returned an empty audio response');
  const offset = flacOffset(bytes);
  if (offset >= 0) return { kind: 'flac', ...flacInfo(bytes) };
  if (asciiAt(bytes, 0, 'ID3')) throw new SourceError('The source did not return a native FLAC file');
  if (asciiAt(bytes, 4, 'ftyp')) {
    if (findAscii(bytes, 'dfLa') >= 0) return { kind: 'unchecked', codec: 'flac', container: 'mp4' };
    if (findAscii(bytes, 'alac') >= 0) return { kind: 'unchecked', codec: 'alac', container: 'mp4' };
    if (findAscii(bytes, 'mp4a') >= 0 || findAscii(bytes, 'Opus') >= 0 ||
        findAscii(bytes, 'ac-3') >= 0 || findAscii(bytes, 'ec-3') >= 0) {
      throw new SourceError('The source file is not lossless (lossy codec in MP4 container)');
    }
    return { kind: 'unchecked', codec: 'unknown', container: 'mp4' };
  }
  if (asciiAt(bytes, 0, 'OggS')) {
    if (findAscii(bytes, 'OpusHead') >= 0) throw new SourceError('The source file is not lossless (Ogg Opus)');
    if (findAscii(bytes, 'fLaC') >= 0) return { kind: 'unchecked', codec: 'flac', container: 'ogg' };
    throw new SourceError('The source did not return a lossless audio file');
  }
  if (asciiAt(bytes, 0, 'RIFF') && asciiAt(bytes, 8, 'WAVE')) return { kind: 'unchecked', codec: 'wav', container: 'wav' };
  if (asciiAt(bytes, 0, 'FORM') && (asciiAt(bytes, 8, 'AIFF') || asciiAt(bytes, 8, 'AIFC'))) {
    return { kind: 'unchecked', codec: 'aiff', container: 'aiff' };
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { kind: 'unchecked', codec: 'matroska', container: 'matroska' };
  }
  throw new SourceError('The source did not return a verified lossless audio file');
}
