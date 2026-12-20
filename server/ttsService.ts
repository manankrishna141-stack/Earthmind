import type { GoogleGenAI } from '@google/genai';
import { getLanguageByCode } from '../src/data/languages.ts';
import { cleanTextForSpeech } from '../src/utils/speechUtils.ts';
import { cleanText, isValidLanguageCode } from '../src/utils/validation.ts';

export const PRIMARY_TTS_MODEL = 'gemini-3.8-flash-tts';
export const FALLBACK_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const TTS_MODEL_ORDER = [PRIMARY_TTS_MODEL, FALLBACK_TTS_MODEL] as const;

export const EARTHMIND_PRIMARY_VOICE = 'Sulafat';
export const EARTHMIND_FALLBACK_VOICE = 'Kore';
export const TTS_SAMPLE_RATE = 24000;
export const TTS_NUM_CHANNELS = 1;
export const TTS_BITS_PER_SAMPLE = 16;
export const MAX_TTS_CHARS = 4000;
const MAX_TTS_CACHE_ENTRIES = 60;

// Devanagari-script Indian languages without dedicated TTS BCP-47 tags route cleanly via hi-IN
// while preserving native language guidance inside speech_metadata.style.
const DEVANAGARI_FALLBACK_LANGS = new Set(['bho', 'mai', 'doi', 'kok', 'sa']);
const PERSO_ARABIC_FALLBACK_LANGS = new Set(['ks', 'sd']);

export interface TtsStyleProfile {
  languageCode: string;
  languageName: string;
  bcp47: string;
  hasMixedEnglish: boolean;
  style: string;
}

export interface TtsAudioResult {
  mimeType: string;
  audioBase64: string;
  model: string;
  voice: string;
  cached: boolean;
  latencyMs: number;
  bcp47: string;
  tokenUsage?: {
    inputTokens: number;
    outputAudioTokens: number;
    totalTokens: number;
  };
}

export interface TtsFallbackResult {
  fallback: true;
  reason: 'rate_limit' | 'unavailable' | 'empty_audio' | 'not_configured';
  retryAfterSeconds?: number;
}

export interface TtsInternalMetricsSnapshot {
  totalRequests: number;
  cacheHits: number;
  coalescedHits: number;
  upstreamCalls: number;
  streamingCalls: number;
  unaryCalls: number;
  fallbackCount: number;
  totalCharacters: number;
  totalInputTokens: number;
  totalOutputAudioTokens: number;
  totalAudioBytes: number;
  avgFirstByteLatencyMs: number;
  avgTotalLatencyMs: number;
  byModel: Record<
    string,
    {
      calls: number;
      successes: number;
      failures: number;
      rateLimits: number;
      inputTokens: number;
      outputAudioTokens: number;
    }
  >;
  byLanguage: Record<string, { requests: number; characters: number }>;
  activeModelCooldowns: Record<string, number>;
}

const modelCooldownUntilMs = new Map<string, number>();
const modelCooldownLogged = new Map<string, boolean>();
const ttsAudioCache = new Map<
  string,
  { mimeType: string; audioBase64: string; model: string; voice: string; bcp47: string }
>();
const inFlightUnaryRequests = new Map<string, Promise<TtsAudioResult | TtsFallbackResult>>();

// Separate internal TTS usage accounting (never touches farmer question limits).
const ttsMetrics = {
  totalRequests: 0,
  cacheHits: 0,
  coalescedHits: 0,
  upstreamCalls: 0,
  streamingCalls: 0,
  unaryCalls: 0,
  fallbackCount: 0,
  totalCharacters: 0,
  totalInputTokens: 0,
  totalOutputAudioTokens: 0,
  totalAudioBytes: 0,
  firstByteLatencySumMs: 0,
  firstByteSamples: 0,
  totalLatencySumMs: 0,
  totalLatencySamples: 0,
  byModel: new Map<
    string,
    {
      calls: number;
      successes: number;
      failures: number;
      rateLimits: number;
      inputTokens: number;
      outputAudioTokens: number;
    }
  >(),
  byLanguage: new Map<string, { requests: number; characters: number }>(),
  perCaller: new Map<string, { requests: number; characters: number; audioBytes: number; lastRequestAtMs: number }>(),
};

function ensureModelStats(model: string) {
  let entry = ttsMetrics.byModel.get(model);
  if (!entry) {
    entry = {
      calls: 0,
      successes: 0,
      failures: 0,
      rateLimits: 0,
      inputTokens: 0,
      outputAudioTokens: 0,
    };
    ttsMetrics.byModel.set(model, entry);
  }
  return entry;
}

export function recordTtsCallerRequest(callerKey: string, languageCode: string, charCount: number): void {
  ttsMetrics.totalRequests += 1;
  ttsMetrics.totalCharacters += charCount;

  const langEntry = ttsMetrics.byLanguage.get(languageCode) ?? { requests: 0, characters: 0 };
  langEntry.requests += 1;
  langEntry.characters += charCount;
  ttsMetrics.byLanguage.set(languageCode, langEntry);

  const callerEntry = ttsMetrics.perCaller.get(callerKey) ?? {
    requests: 0,
    characters: 0,
    audioBytes: 0,
    lastRequestAtMs: 0,
  };
  callerEntry.requests += 1;
  callerEntry.characters += charCount;
  callerEntry.lastRequestAtMs = Date.now();
  // Cap per-caller in-memory map size cleanly
  if (!ttsMetrics.perCaller.has(callerKey) && ttsMetrics.perCaller.size >= 1000) {
    const oldest = ttsMetrics.perCaller.keys().next().value;
    if (oldest) ttsMetrics.perCaller.delete(oldest);
  }
  ttsMetrics.perCaller.set(callerKey, callerEntry);
}

function recordCallerAudioBytes(callerKey: string, bytes: number): void {
  const callerEntry = ttsMetrics.perCaller.get(callerKey);
  if (callerEntry) {
    callerEntry.audioBytes += bytes;
  }
}

export function getTtsInternalMetrics(): TtsInternalMetricsSnapshot {
  const now = Date.now();
  const byModel: TtsInternalMetricsSnapshot['byModel'] = {};
  for (const [model, stats] of ttsMetrics.byModel.entries()) {
    byModel[model] = { ...stats };
  }

  const byLanguage: TtsInternalMetricsSnapshot['byLanguage'] = {};
  for (const [lang, stats] of ttsMetrics.byLanguage.entries()) {
    byLanguage[lang] = { ...stats };
  }

  const activeModelCooldowns: Record<string, number> = {};
  for (const [model, until] of modelCooldownUntilMs.entries()) {
    if (until > now) {
      activeModelCooldowns[model] = Math.ceil((until - now) / 1000);
    }
  }

  return {
    totalRequests: ttsMetrics.totalRequests,
    cacheHits: ttsMetrics.cacheHits,
    coalescedHits: ttsMetrics.coalescedHits,
    upstreamCalls: ttsMetrics.upstreamCalls,
    streamingCalls: ttsMetrics.streamingCalls,
    unaryCalls: ttsMetrics.unaryCalls,
    fallbackCount: ttsMetrics.fallbackCount,
    totalCharacters: ttsMetrics.totalCharacters,
    totalInputTokens: ttsMetrics.totalInputTokens,
    totalOutputAudioTokens: ttsMetrics.totalOutputAudioTokens,
    totalAudioBytes: ttsMetrics.totalAudioBytes,
    avgFirstByteLatencyMs:
      ttsMetrics.firstByteSamples > 0
        ? Math.round(ttsMetrics.firstByteLatencySumMs / ttsMetrics.firstByteSamples)
        : 0,
    avgTotalLatencyMs:
      ttsMetrics.totalLatencySamples > 0
        ? Math.round(ttsMetrics.totalLatencySumMs / ttsMetrics.totalLatencySamples)
        : 0,
    byModel,
    byLanguage,
    activeModelCooldowns,
  };
}

/**
 * Prepares response text for TTS while preserving the original response text verbatim
 * (only stripping visual markdown syntax like bold markers or headings).
 */
export function prepareTtsText(rawText: string): string {
  return cleanText(cleanTextForSpeech(rawText), MAX_TTS_CHARS);
}

/**
 * Resolves the cleanest BCP-47 speech locale supported by Gemini TTS for any EarthMind language.
 */
export function resolveTtsBcp47(languageCode: string): string {
  const info = getLanguageByCode(languageCode);
  if (info.ttsCode) return info.ttsCode;
  if (info.speechCode) return info.speechCode;
  if (DEVANAGARI_FALLBACK_LANGS.has(info.code)) return 'hi-IN';
  if (PERSO_ARABIC_FALLBACK_LANGS.has(info.code)) return 'ur-IN';
  return 'en-IN';
}

/**
 * Detects whether non-English text contains mixed English/Latin words, acronyms (NPK, DAP, KVK),
 * or Latin units (kg, ml, pH) so Hinglish and multilingual code-switching sound natural.
 */
export function detectMixedLatinAndIndic(text: string): { hasIndicOrRtl: boolean; hasLatin: boolean } {
  const hasIndicOrRtl = /[\u0900-\u0D7F\u0600-\u06FF\u1C50-\u1C7F\uABC0-\uABFF]/.test(text);
  const hasLatin = /[A-Za-z]{2,}/.test(text);
  return { hasIndicOrRtl, hasLatin };
}

/**
 * Builds the consistent EarthMind Voice Identity and structured speech style metadata
 * tailored to the target language, agricultural domain, numbers/units, and code-switching.
 */
export function buildEarthMindSpeechDirective(text: string, rawLanguageCode: string): TtsStyleProfile {
  const languageCode = isValidLanguageCode(rawLanguageCode) ? rawLanguageCode : 'en';
  const languageInfo = getLanguageByCode(languageCode);
  const bcp47 = resolveTtsBcp47(languageCode);
  const { hasIndicOrRtl, hasLatin } = detectMixedLatinAndIndic(text);
  const hasMixedEnglish = hasIndicOrRtl && hasLatin;

  const baseIdentity =
    'Speak as EarthMind, a warm, kind, knowledgeable Indian woman agricultural advisor having a friendly, natural one-on-one conversation with a farmer. ' +
    'Use an authentic, reassuring human female voice with gentle warmth, natural conversational pacing, smooth breathing pauses between thoughts, subtle expressive rise on questions, and a calm downward cadence at sentence endings. ' +
    'Sound completely human and approachable—never like a robot, newsreader, or automated announcement. ' +
    'Pronounce crop names, dosages, dates, decimals, and measurements clearly inside natural speech flow.';

  let languageGuidance = '';
  if (hasMixedEnglish) {
    languageGuidance =
      ` Speak naturally in warm, everyday conversational ${languageInfo.englishName} (${languageInfo.nativeName}) as spoken by an Indian woman, ` +
      'blending familiar English farming terms and units (such as NPK, DAP, EarthMind, ml, kg, acre, pH) seamlessly in a soft Indian English accent.';
  } else if (languageCode === 'en') {
    languageGuidance =
      ' Speak in warm, natural, empathetic Indian English as a friendly female agricultural guide speaking to rural listeners.';
  } else {
    languageGuidance =
      ` Speak naturally, warmly, and idiomatically in ${languageInfo.englishName} (${languageInfo.nativeName}) like a friendly village agricultural advisor.`;
  }

  return {
    languageCode,
    languageName: languageInfo.englishName,
    bcp47,
    hasMixedEnglish,
    style: `${baseIdentity}${languageGuidance}`,
  };
}

/**
 * Wraps headerless 24kHz mono 16-bit little-endian PCM bytes in a standard 44-byte RIFF/WAVE header.
 */
export function wrapPcm16AsWav(
  pcmData: Buffer,
  sampleRate = TTS_SAMPLE_RATE,
  channels = TTS_NUM_CHANNELS,
  bitsPerSample = TTS_BITS_PER_SAMPLE
): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8, 4, 'ascii');
  header.write('fmt ', 12, 4, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM format = 1
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 4, 'ascii');
  header.writeUInt32LE(pcmData.length, 40);

  return Buffer.concat([header, pcmData]);
}

function parseRetryDelayMs(message: string, fallbackMs: number): number {
  const match = message.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i);
  if (!match) return fallbackMs;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  const totalMs = (hours * 3600 + minutes * 60 + seconds) * 1000;
  if (!Number.isFinite(totalMs) || totalMs <= 0) return fallbackMs;
  return Math.min(totalMs, 24 * 60 * 60 * 1000);
}

function isQuotaOrRateLimitError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('per day') ||
    msg.includes('per minute')
  );
}

function getVoiceForModel(model: string): string {
  return model === PRIMARY_TTS_MODEL ? EARTHMIND_PRIMARY_VOICE : EARTHMIND_FALLBACK_VOICE;
}

export function getCandidateTtsModels(): string[] {
  const now = Date.now();
  return TTS_MODEL_ORDER.filter((model) => (modelCooldownUntilMs.get(model) ?? 0) <= now);
}

function getSoonestRetryAfterSeconds(): number {
  const now = Date.now();
  let minRemainingMs = Infinity;
  for (const model of TTS_MODEL_ORDER) {
    const until = modelCooldownUntilMs.get(model) ?? 0;
    if (until > now) {
      minRemainingMs = Math.min(minRemainingMs, until - now);
    }
  }
  if (!Number.isFinite(minRemainingMs)) return 60;
  return Math.max(1, Math.ceil(minRemainingMs / 1000));
}

const MAX_TTS_COOLDOWN_MS = 2 * 60 * 1000;

function markTtsModelRateLimit(model: string, error: unknown): number {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const parsedMs = parseRetryDelayMs(msg, 60_000);
  const cooldownMs = Math.min(parsedMs, MAX_TTS_COOLDOWN_MS);
  modelCooldownUntilMs.set(model, Date.now() + cooldownMs);

  const stats = ensureModelStats(model);
  stats.rateLimits += 1;

  if (!modelCooldownLogged.get(model)) {
    modelCooldownLogged.set(model, true);
    console.warn(
      `EarthMind TTS model ${model} rate-limited; cooling down for ${Math.ceil(cooldownMs / 1000)}s.`
    );
  }
  return Math.max(1, Math.ceil(cooldownMs / 1000));
}

export function getCachedTtsEntry(key: string) {
  const hit = ttsAudioCache.get(key);
  if (!hit) return null;
  ttsAudioCache.delete(key);
  ttsAudioCache.set(key, hit);
  return hit;
}

function setCachedTtsEntry(
  key: string,
  value: { mimeType: string; audioBase64: string; model: string; voice: string; bcp47: string }
): void {
  if (ttsAudioCache.has(key)) {
    ttsAudioCache.delete(key);
  } else if (ttsAudioCache.size >= MAX_TTS_CACHE_ENTRIES) {
    const oldestKey = ttsAudioCache.keys().next().value;
    if (oldestKey) ttsAudioCache.delete(oldestKey);
  }
  ttsAudioCache.set(key, value);
}

export function clearTtsCachesForTest(): void {
  ttsAudioCache.clear();
  modelCooldownUntilMs.clear();
  modelCooldownLogged.clear();
}

function extractUsageTokens(interactionLike: unknown): {
  inputTokens: number;
  outputAudioTokens: number;
  totalTokens: number;
} | undefined {
  if (!interactionLike || typeof interactionLike !== 'object') return undefined;
  const usage = (interactionLike as { usage?: Record<string, unknown> }).usage;
  if (!usage || typeof usage !== 'object') return undefined;
  const inputTokens = Number(usage.total_input_tokens ?? 0) || 0;
  const outputAudioTokens = Number(usage.total_output_tokens ?? 0) || 0;
  const totalTokens = Number(usage.total_tokens ?? inputTokens + outputAudioTokens) || 0;
  return { inputTokens, outputAudioTokens, totalTokens };
}

function applyModelUsageToMetrics(
  model: string,
  usage: { inputTokens: number; outputAudioTokens: number; totalTokens: number } | undefined
): void {
  if (!usage) return;
  const stats = ensureModelStats(model);
  stats.inputTokens += usage.inputTokens;
  stats.outputAudioTokens += usage.outputAudioTokens;
  ttsMetrics.totalInputTokens += usage.inputTokens;
  ttsMetrics.totalOutputAudioTokens += usage.outputAudioTokens;
}

/**
 * Generates complete WAV speech via Gemini native TTS (unary) with cache + coalescing + fallback.
 */
export async function synthesizeSpeechUnary(params: {
  audioAi: GoogleGenAI | null;
  text: string;
  languageCode: string;
  callerKey: string;
}): Promise<TtsAudioResult | TtsFallbackResult> {
  const cleaned = prepareTtsText(params.text);
  const directive = buildEarthMindSpeechDirective(cleaned, params.languageCode);
  recordTtsCallerRequest(params.callerKey, directive.languageCode, cleaned.length);

  const cacheKey = `${directive.languageCode}::${cleaned}`;
  const cached = getCachedTtsEntry(cacheKey);
  if (cached) {
    ttsMetrics.cacheHits += 1;
    return {
      mimeType: cached.mimeType,
      audioBase64: cached.audioBase64,
      model: cached.model,
      voice: cached.voice,
      cached: true,
      latencyMs: 0,
      bcp47: cached.bcp47,
    };
  }

  if (!params.audioAi) {
    ttsMetrics.fallbackCount += 1;
    return { fallback: true, reason: 'not_configured' };
  }

  const existingPromise = inFlightUnaryRequests.get(cacheKey);
  if (existingPromise) {
    ttsMetrics.coalescedHits += 1;
    return existingPromise;
  }

  const runPromise = (async (): Promise<TtsAudioResult | TtsFallbackResult> => {
    const candidates = getCandidateTtsModels();
    if (candidates.length === 0) {
      ttsMetrics.fallbackCount += 1;
      return {
        fallback: true,
        reason: 'rate_limit',
        retryAfterSeconds: getSoonestRetryAfterSeconds(),
      };
    }

    let lastWasRateLimit = false;
    let lastRetryAfter = 60;

    for (const model of candidates) {
      const voice = getVoiceForModel(model);
      const stats = ensureModelStats(model);
      stats.calls += 1;
      ttsMetrics.upstreamCalls += 1;
      ttsMetrics.unaryCalls += 1;

      const t0 = Date.now();
      try {
        const interaction = await params.audioAi!.interactions.create(
          {
            model,
            input: [
              {
                type: 'text',
                text: cleaned,
                annotations: [
                  {
                    type: 'speech_metadata',
                    style: directive.style,
                  },
                ],
              },
            ],
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [
                {
                  language: directive.bcp47,
                  voice,
                },
              ],
            },
            store: false,
          },
          {
            retries: { strategy: 'none' },
            timeout_ms: 40000,
          }
        );

        const latencyMs = Date.now() - t0;
        const audio = interaction.output_audio;
        if (!audio?.data) {
          stats.failures += 1;
          continue;
        }

        modelCooldownUntilMs.delete(model);
        modelCooldownLogged.set(model, false);
        stats.successes += 1;

        const tokenUsage = extractUsageTokens(interaction);
        applyModelUsageToMetrics(model, tokenUsage);

        const byteLen = Buffer.from(audio.data, 'base64').length;
        ttsMetrics.totalAudioBytes += byteLen;
        ttsMetrics.totalLatencySumMs += latencyMs;
        ttsMetrics.totalLatencySamples += 1;
        recordCallerAudioBytes(params.callerKey, byteLen);

        const mimeType = audio.mime_type || 'audio/wav';
        setCachedTtsEntry(cacheKey, {
          mimeType,
          audioBase64: audio.data,
          model,
          voice,
          bcp47: directive.bcp47,
        });

        return {
          mimeType,
          audioBase64: audio.data,
          model,
          voice,
          cached: false,
          latencyMs,
          bcp47: directive.bcp47,
          ...(tokenUsage ? { tokenUsage } : {}),
        };
      } catch (error) {
        stats.failures += 1;
        if (isQuotaOrRateLimitError(error)) {
          lastWasRateLimit = true;
          lastRetryAfter = markTtsModelRateLimit(model, error);
          continue;
        }
        const msg = error instanceof Error ? error.message : String(error);
        console.error(`EarthMind TTS unary error (${model}):`, msg.slice(0, 240));
      }
    }

    ttsMetrics.fallbackCount += 1;
    if (lastWasRateLimit) {
      return {
        fallback: true,
        reason: 'rate_limit',
        retryAfterSeconds: lastRetryAfter,
      };
    }
    return { fallback: true, reason: 'unavailable' };
  })();

  inFlightUnaryRequests.set(cacheKey, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightUnaryRequests.delete(cacheKey);
  }
}

export type TtsStreamFrame =
  | { type: 'meta'; mimeType: string; sampleRate: number; channels: number; model: string; voice: string; bcp47: string }
  | { type: 'wav'; mimeType: string; audioBase64: string; model: string; voice: string; cached: boolean; bcp47: string }
  | { type: 'audio'; data: string }
  | { type: 'done'; latencyMs: number; firstByteLatencyMs: number; bytes: number }
  | { type: 'fallback'; reason: TtsFallbackResult['reason']; retryAfterSeconds?: number };

/**
 * Streams raw 24kHz mono 16-bit PCM audio chunks from Gemini TTS so playback can begin
 * in under ~1 second, while caching the complete assembled WAV for instant zero-cost replays.
 */
export async function streamSpeechFrames(params: {
  audioAi: GoogleGenAI | null;
  text: string;
  languageCode: string;
  callerKey: string;
  signal?: AbortSignal;
  onFrame: (frame: TtsStreamFrame) => void;
}): Promise<void> {
  const cleaned = prepareTtsText(params.text);
  const directive = buildEarthMindSpeechDirective(cleaned, params.languageCode);
  recordTtsCallerRequest(params.callerKey, directive.languageCode, cleaned.length);

  const cacheKey = `${directive.languageCode}::${cleaned}`;
  const cached = getCachedTtsEntry(cacheKey);
  if (cached) {
    ttsMetrics.cacheHits += 1;
    params.onFrame({
      type: 'wav',
      mimeType: cached.mimeType,
      audioBase64: cached.audioBase64,
      model: cached.model,
      voice: cached.voice,
      cached: true,
      bcp47: cached.bcp47,
    });
    return;
  }

  if (!params.audioAi) {
    ttsMetrics.fallbackCount += 1;
    params.onFrame({ type: 'fallback', reason: 'not_configured' });
    return;
  }

  const candidates = getCandidateTtsModels();
  if (candidates.length === 0) {
    ttsMetrics.fallbackCount += 1;
    params.onFrame({
      type: 'fallback',
      reason: 'rate_limit',
      retryAfterSeconds: getSoonestRetryAfterSeconds(),
    });
    return;
  }

  let lastWasRateLimit = false;
  let lastRetryAfter = 60;

  for (const model of candidates) {
    if (params.signal?.aborted) return;

    const voice = getVoiceForModel(model);
    const stats = ensureModelStats(model);
    stats.calls += 1;
    ttsMetrics.upstreamCalls += 1;
    ttsMetrics.streamingCalls += 1;

    const t0 = Date.now();
    let firstByteMs = 0;
    let emittedMeta = false;
    const pcmChunks: Buffer[] = [];
    let totalPcmBytes = 0;
    let finalUsage: { inputTokens: number; outputAudioTokens: number; totalTokens: number } | undefined;

    try {
      const stream = await params.audioAi.interactions.create(
        {
          model,
          input: [
            {
              type: 'text',
              text: cleaned,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: directive.style,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: directive.bcp47,
                voice,
              },
            ],
          },
          stream: true,
          store: false,
        },
        {
          retries: { strategy: 'none' },
          timeout_ms: 55000,
        }
      );

      for await (const event of stream) {
        if (params.signal?.aborted) {
          return;
        }
        if (event.event_type === 'step.delta' && event.delta.type === 'audio' && event.delta.data) {
          if (!emittedMeta) {
            emittedMeta = true;
            firstByteMs = Date.now() - t0;
            params.onFrame({
              type: 'meta',
              mimeType: 'audio/l16',
              sampleRate: TTS_SAMPLE_RATE,
              channels: TTS_NUM_CHANNELS,
              model,
              voice,
              bcp47: directive.bcp47,
            });
          }
          const rawBuf = Buffer.from(event.delta.data, 'base64');
          if (rawBuf.length > 0) {
            pcmChunks.push(rawBuf);
            totalPcmBytes += rawBuf.length;
            params.onFrame({ type: 'audio', data: event.delta.data });
          }
        } else if (
          'interaction' in event &&
          event.interaction &&
          typeof event.interaction === 'object'
        ) {
          const maybeUsage = extractUsageTokens(event.interaction);
          if (maybeUsage) finalUsage = maybeUsage;
        }
      }

      if (params.signal?.aborted) return;

      if (totalPcmBytes === 0) {
        stats.failures += 1;
        continue;
      }

      const totalLatencyMs = Date.now() - t0;
      modelCooldownUntilMs.delete(model);
      modelCooldownLogged.set(model, false);
      stats.successes += 1;

      applyModelUsageToMetrics(model, finalUsage);
      ttsMetrics.totalAudioBytes += totalPcmBytes;
      ttsMetrics.firstByteLatencySumMs += firstByteMs;
      ttsMetrics.firstByteSamples += 1;
      ttsMetrics.totalLatencySumMs += totalLatencyMs;
      ttsMetrics.totalLatencySamples += 1;
      recordCallerAudioBytes(params.callerKey, totalPcmBytes);

      // Assemble complete WAV and store in server LRU cache for instant replays
      const combinedPcm = Buffer.concat(pcmChunks);
      const wavBuffer = wrapPcm16AsWav(combinedPcm);
      setCachedTtsEntry(cacheKey, {
        mimeType: 'audio/wav',
        audioBase64: wavBuffer.toString('base64'),
        model,
        voice,
        bcp47: directive.bcp47,
      });

      params.onFrame({
        type: 'done',
        latencyMs: totalLatencyMs,
        firstByteLatencyMs: firstByteMs,
        bytes: totalPcmBytes,
      });
      return;
    } catch (error) {
      stats.failures += 1;
      // If chunks already started streaming to client, signal stream interruption cleanly without retrying mid-utterance
      if (emittedMeta) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error(`EarthMind TTS stream interrupted (${model}):`, msg.slice(0, 240));
        params.onFrame({ type: 'fallback', reason: 'unavailable' });
        return;
      }
      if (isQuotaOrRateLimitError(error)) {
        lastWasRateLimit = true;
        lastRetryAfter = markTtsModelRateLimit(model, error);
        continue;
      }
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`EarthMind TTS stream error (${model}):`, msg.slice(0, 240));
    }
  }

  ttsMetrics.fallbackCount += 1;
  if (lastWasRateLimit) {
    params.onFrame({
      type: 'fallback',
      reason: 'rate_limit',
      retryAfterSeconds: lastRetryAfter,
    });
  } else {
    params.onFrame({ type: 'fallback', reason: 'unavailable' });
  }
}
