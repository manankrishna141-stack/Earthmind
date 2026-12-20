/**
 * Pure audio & stream decoding helpers for EarthMind's Text-to-Speech providers.
 * Pure TypeScript so all framing, PCM-to-Float32 decoding, and WAV assembly logic
 * can be unit-tested deterministically.
 */

export type TtsProviderId = 'gemini' | 'browser';

export type ClientTtsStreamFrame =
  | {
      type: 'meta';
      mimeType: string;
      sampleRate: number;
      channels: number;
      model: string;
      voice: string;
      bcp47: string;
    }
  | {
      type: 'wav';
      mimeType: string;
      audioBase64: string;
      model: string;
      voice: string;
      cached: boolean;
      bcp47: string;
    }
  | { type: 'audio'; data: string }
  | { type: 'done'; latencyMs: number; firstByteLatencyMs: number; bytes: number }
  | {
      type: 'fallback';
      reason: 'rate_limit' | 'unavailable' | 'empty_audio' | 'not_configured';
      retryAfterSeconds?: number;
    };

export function base64ToUint8Array(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Converts little-endian 16-bit signed PCM bytes into normalized [-1, 1] Float32 samples.
 * Preserves any trailing odd byte in `leftover` so consecutive chunks never misalign.
 */
export function decodePcm16ChunkToFloat32(
  chunk: Uint8Array,
  carryByte: Uint8Array | null = null
): { samples: Float32Array; leftover: Uint8Array | null } {
  let bytes = chunk;
  if (carryByte && carryByte.length > 0) {
    bytes = new Uint8Array(carryByte.length + chunk.length);
    bytes.set(carryByte, 0);
    bytes.set(chunk, carryByte.length);
  }

  const usableBytes = bytes.length - (bytes.length % 2);
  const sampleCount = usableBytes / 2;
  const samples = new Float32Array(sampleCount);

  for (let i = 0; i < sampleCount; i++) {
    const lo = bytes[i * 2];
    const hi = bytes[i * 2 + 1];
    let int16 = (hi << 8) | lo;
    if (int16 >= 0x8000) int16 -= 0x10000;
    samples[i] = int16 / 32768;
  }

  const leftover = bytes.length % 2 === 1 ? bytes.slice(usableBytes) : null;
  return { samples, leftover };
}

/**
 * Assembles one or more raw PCM16 mono chunks into a standard 44-byte RIFF/WAVE byte array.
 */
export function pcm16ChunksToWavBytes(
  chunks: readonly Uint8Array[],
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16
): Uint8Array {
  let totalPcmBytes = 0;
  for (const chunk of chunks) {
    totalPcmBytes += chunk.length;
  }

  // Ensure even byte length for 16-bit PCM frames
  const alignedPcmBytes = totalPcmBytes - (totalPcmBytes % 2);
  const out = new Uint8Array(44 + alignedPcmBytes);
  const view = new DataView(out.buffer);

  // RIFF header
  out[0] = 0x52; // R
  out[1] = 0x49; // I
  out[2] = 0x46; // F
  out[3] = 0x46; // F
  view.setUint32(4, 36 + alignedPcmBytes, true);
  out[8] = 0x57; // W
  out[9] = 0x41; // A
  out[10] = 0x56; // V
  out[11] = 0x45; // E

  // fmt subchunk
  out[12] = 0x66; // f
  out[13] = 0x6d; // m
  out[14] = 0x74; // t
  out[15] = 0x20; // space
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM = 1
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  // data subchunk
  out[36] = 0x64; // d
  out[37] = 0x61; // a
  out[38] = 0x74; // t
  out[39] = 0x61; // a
  view.setUint32(40, alignedPcmBytes, true);

  let offset = 44;
  for (const chunk of chunks) {
    const remaining = 44 + alignedPcmBytes - offset;
    if (remaining <= 0) break;
    const slice = chunk.length <= remaining ? chunk : chunk.subarray(0, remaining);
    out.set(slice, offset);
    offset += slice.length;
  }

  return out;
}

export function parseTtsStreamFrame(rawLine: string): ClientTtsStreamFrame | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    // Handle direct non-streaming fallback JSON (`{ fallback: true, ... }`)
    if (parsed.fallback === true) {
      return {
        type: 'fallback',
        reason:
          parsed.reason === 'rate_limit' ||
          parsed.reason === 'empty_audio' ||
          parsed.reason === 'not_configured'
            ? parsed.reason
            : 'unavailable',
        ...(typeof parsed.retryAfterSeconds === 'number'
          ? { retryAfterSeconds: parsed.retryAfterSeconds }
          : {}),
      };
    }
    const frameType = parsed.type;
    if (
      frameType === 'meta' ||
      frameType === 'wav' ||
      frameType === 'audio' ||
      frameType === 'done' ||
      frameType === 'fallback'
    ) {
      return parsed as unknown as ClientTtsStreamFrame;
    }
    return null;
  } catch {
    return null;
  }
}
