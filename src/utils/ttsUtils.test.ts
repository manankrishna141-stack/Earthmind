import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base64ToUint8Array,
  decodePcm16ChunkToFloat32,
  parseTtsStreamFrame,
  pcm16ChunksToWavBytes,
} from './ttsUtils.ts';

test('decodes PCM16 little-endian bytes cleanly and preserves odd-byte boundary carry', () => {
  // Sample 1: +16384 (~0.5), Sample 2: -16384 (-0.5)
  const chunkA = new Uint8Array([0x00, 0x40, 0x00]); // 3 bytes (odd trailing byte 0x00)
  const chunkB = new Uint8Array([0xc0]); // completes 0xc000 (-16384)

  const resA = decodePcm16ChunkToFloat32(chunkA, null);
  assert.equal(resA.samples.length, 1);
  assert.ok(Math.abs(resA.samples[0] - 0.5) < 0.001);
  assert.equal(resA.leftover?.length, 1);

  const resB = decodePcm16ChunkToFloat32(chunkB, resA.leftover);
  assert.equal(resB.samples.length, 1);
  assert.ok(Math.abs(resB.samples[0] - -0.5) < 0.001);
  assert.equal(resB.leftover, null);
});

test('assembles valid 44-byte RIFF/WAVE header around streamed PCM16 chunks', () => {
  const c1 = new Uint8Array([0x01, 0x02, 0x03, 0x04]);
  const c2 = new Uint8Array([0x05, 0x06]);
  const wav = pcm16ChunksToWavBytes([c1, c2], 24000, 1, 16);

  assert.equal(wav.length, 44 + 6);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
  assert.equal(String.fromCharCode(wav[12], wav[13], wav[14], wav[15]), 'fmt ');
  assert.equal(String.fromCharCode(wav[36], wav[37], wav[38], wav[39]), 'data');

  const view = new DataView(wav.buffer);
  assert.equal(view.getUint32(4, true), 36 + 6);
  assert.equal(view.getUint32(24, true), 24000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 6);
  assert.deepEqual(Array.from(wav.slice(44)), [1, 2, 3, 4, 5, 6]);
});

test('parses NDJSON TTS stream frames and direct JSON fallback payloads safely', () => {
  const meta = parseTtsStreamFrame(
    JSON.stringify({
      type: 'meta',
      mimeType: 'audio/l16',
      sampleRate: 24000,
      channels: 1,
      model: 'gemini-3.8-flash-tts',
      voice: 'Sulafat',
      bcp47: 'hi-IN',
    })
  );
  assert.equal(meta?.type, 'meta');

  const fallback = parseTtsStreamFrame(
    JSON.stringify({ fallback: true, reason: 'rate_limit', retryAfterSeconds: 30 })
  );
  assert.deepEqual(fallback, {
    type: 'fallback',
    reason: 'rate_limit',
    retryAfterSeconds: 30,
  });

  assert.equal(parseTtsStreamFrame('not-json'), null);
  assert.equal(parseTtsStreamFrame('   '), null);
});

test('roundtrips base64 to Uint8Array', () => {
  const raw = new Uint8Array([10, 20, 30, 40]);
  const b64 = Buffer.from(raw).toString('base64');
  assert.deepEqual(Array.from(base64ToUint8Array(b64)), [10, 20, 30, 40]);
});
