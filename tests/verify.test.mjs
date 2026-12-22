import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyHeader, flacInfo } from '../functions/stream/verify.mjs';

const enc = new TextEncoder();
function flacBytes({ sampleRate = 44100, channels = 2, bitDepth = 16, seconds = 200, id3 = false } = {}) {
  const totalSamples = sampleRate * seconds;
  const block = new Uint8Array(34);
  block[8] = 0x10; block[9] = 0x10; // min/max blocksize 4096
  block[10] = sampleRate >> 12; block[11] = (sampleRate >> 4) & 0xff;
  block[12] = ((sampleRate & 0xf) << 4) | ((channels - 1) << 1) | ((bitDepth - 1) >> 4);
  block[13] = (((bitDepth - 1) & 0xf) << 4) | Math.floor(totalSamples / 2 ** 32);
  block[14] = Math.floor(totalSamples / 2 ** 24) & 0xff;
  block[15] = Math.floor(totalSamples / 2 ** 16) & 0xff;
  block[16] = Math.floor(totalSamples / 2 ** 8) & 0xff;
  block[17] = totalSamples & 0xff;
  const body = new Uint8Array(42); body.set(enc.encode('fLaC'), 0); body[7] = 34; body.set(block, 8);
  if (!id3) return body;
  const tag = new Uint8Array(10); tag.set(enc.encode('ID3'), 0); tag[3] = 4; // v2.4, size 20
  tag[6] = 0; tag[7] = 0; tag[8] = 0; tag[9] = 20;
  const out = new Uint8Array(30 + body.length); out.set(tag, 0); out.set(body, 30); return out;
}
function mp4Bytes(marker) {
  const b = new Uint8Array(64);
  b.set([0, 0, 0, 24], 0); b.set(enc.encode('ftyp'), 4); b.set(enc.encode('isom'), 8);
  if (marker) b.set(enc.encode(marker), 32);
  return b;
}
function oggFlacBytes() {
  const b = new Uint8Array(64); b.set(enc.encode('OggS'), 0); b.set(enc.encode('fLaC'), 40); return b;
}

test('header classification', async () => {
  assert.equal(flacInfo(flacBytes()).sampleRate, 44100);
  assert.equal(flacInfo(flacBytes({ id3: true })).bitDepth, 16);
  assert.throws(() => flacInfo(flacBytes({ bitDepth: 8 })));
  assert.throws(() => flacInfo(flacBytes({ sampleRate: 8000 })));
  assert.equal(classifyHeader(flacBytes()).kind, 'flac');
  assert.equal(classifyHeader(flacBytes({ id3: true })).kind, 'flac');
  assert.throws(() => classifyHeader(flacBytes({ bitDepth: 8 })), /below lossless/);
  assert.throws(() => classifyHeader(new Uint8Array([0xff, 0xfb, 0x90, 0]))); // MP3 frame
  assert.throws(() => classifyHeader(enc.encode('<!DOCTYPE html><html>nope'))); // HTML error page
  assert.throws(() => classifyHeader(enc.encode('{"error":"nope"}'))); // JSON error page
  assert.equal(classifyHeader(mp4Bytes('dfLa')).codec, 'flac');
  assert.equal(classifyHeader(mp4Bytes('alac')).codec, 'alac');
  assert.throws(() => classifyHeader(mp4Bytes('mp4a')));
  assert.equal(classifyHeader(mp4Bytes(null)).kind, 'unchecked'); // sample desc not probed
  const ogg = classifyHeader(oggFlacBytes());
  assert.equal(ogg.kind, 'unchecked'); assert.equal(ogg.codec, 'flac');
  const wav = new Uint8Array(44); wav.set(enc.encode('RIFF'), 0); wav.set(enc.encode('WAVE'), 8);
  assert.equal(classifyHeader(wav).codec, 'wav');
});
