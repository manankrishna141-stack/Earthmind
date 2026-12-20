import {
  getNaturalSpeechRate,
  selectFallbackIndicVoice,
  splitIntoSpeechChunks,
} from './speechUtils';
import {
  base64ToUint8Array,
  decodePcm16ChunkToFloat32,
  parseTtsStreamFrame,
  pcm16ChunksToWavBytes,
  type TtsProviderId,
} from './ttsUtils';

const SENTENCE_PAUSE_MS = 35;
const VOICE_LOAD_WAIT_MS = 160;
const POST_CANCEL_SETTLE_MS = 55;
const CHROME_KEEPALIVE_MS = 3_500;
const BROWSER_START_WATCHDOG_MS = 2_600;
const AUDIO_RESUME_TIMEOUT_MS = 350;
const MAX_CLIENT_GEMINI_COOLDOWN_MS = 30_000;
const DEFAULT_SAMPLE_RATE = 24000;
// 250ms initial pre-roll prevents mid-sentence network jitter cutoffs while keeping startup fast
const STREAM_PREROLL_SAMPLES = 6000;
// Flush buffered PCM roughly every ~265ms during streaming for smooth contiguous playback
const STREAM_BATCH_SAMPLES = 6400;
const MAX_CLIENT_AUDIO_CACHE = 25;

export interface TtsPlaybackRequest {
  messageId: string;
  text: string;
  languageCode: string;
  targetLangTag: string;
  provider?: TtsProviderId;
}

export interface TtsPlaybackCallbacks {
  isActive: () => boolean;
  onLoading: () => void;
  onStart: () => void;
  onComplete: () => void;
  onError: (code: 'unsupported' | 'unavailable') => void;
}

export interface TtsPlaybackController {
  unlockAudioForGesture: () => void;
  play: (req: TtsPlaybackRequest, callbacks: TtsPlaybackCallbacks) => void;
  stop: () => void;
  dispose: () => void;
  isSupported: () => boolean;
  getCachedUrlCount: () => number;
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function createBlobUrlFromBytes(bytes: Uint8Array, mimeType: string): string {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  return URL.createObjectURL(blob);
}

async function resumeAudioContextBounded(ctx: AudioContext): Promise<boolean> {
  if (ctx.state === 'running') return true;
  if (ctx.state === 'closed') return false;
  try {
    await Promise.race([
      ctx.resume(),
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, AUDIO_RESUME_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // Ignore resume failure
  }
  return (ctx.state as string) === 'running';
}

/**
 * Coordinates Gemini native TTS (streaming PCM + cached WAV) and preserves
 * a reliable, low-latency browser SpeechSynthesis fallback queue.
 */
export function createEarthMindTtsController(): TtsPlaybackController {
  // --- Browser fallback state ---
  let browserVoices: SpeechSynthesisVoice[] = [];
  let speechSeqTimer: number | null = null;
  let speechKeepAliveTimer: number | null = null;
  let chunkWatchdogTimer: number | null = null;
  let startWatchdogTimer: number | null = null;
  let activeUtterance: SpeechSynthesisUtterance | null = null;
  let lastBrowserCancelAt = 0;

  // --- Gemini native audio state ---
  let sharedAudioCtx: AudioContext | null = null;
  let activeAbortController: AbortController | null = null;
  let activeAudioEl: HTMLAudioElement | null = null;
  const activeSourceNodes = new Set<AudioBufferSourceNode>();
  let geminiCooldownUntil = 0;
  // LRU cache of complete WAV Blob URLs & raw bytes keyed by `${messageId}::${languageCode}`
  const audioUrlCache = new Map<string, { url: string; bytes: Uint8Array; mimeType: string }>();

  const hasBrowserSpeech =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  const refreshBrowserVoices = () => {
    if (!hasBrowserSpeech) return;
    try {
      const list = window.speechSynthesis.getVoices() || [];
      if (list.length > 0) {
        browserVoices = list;
      }
    } catch {
      // Ignore getVoices failure on restricted contexts
    }
  };

  // Pre-warm voices immediately on initialization so first fallback tap has zero voice-load delay
  if (hasBrowserSpeech) {
    refreshBrowserVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', refreshBrowserVoices);
  }

  const ensureSharedAudioContext = (): AudioContext | null => {
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      try {
        sharedAudioCtx = new AudioCtx({ sampleRate: DEFAULT_SAMPLE_RATE });
      } catch {
        sharedAudioCtx = new AudioCtx();
      }
    }
    return sharedAudioCtx;
  };

  /**
   * Must be invoked synchronously inside the user's tap/click gesture so Android Chrome
   * unlocks Web Audio playback even after an async network fetch begins streaming.
   */
  const unlockAudioForGesture = () => {
    refreshBrowserVoices();
    const ctx = ensureSharedAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Ignore resume failure if browser disallows audio before media interaction
      });
    }
  };

  const cacheWavEntry = (key: string, bytes: Uint8Array, mimeType: string): string => {
    const existing = audioUrlCache.get(key);
    if (existing) {
      audioUrlCache.delete(key);
      audioUrlCache.set(key, existing);
      return existing.url;
    }
    if (audioUrlCache.size >= MAX_CLIENT_AUDIO_CACHE) {
      const oldestKey = audioUrlCache.keys().next().value;
      if (oldestKey) {
        const evicted = audioUrlCache.get(oldestKey);
        if (evicted) URL.revokeObjectURL(evicted.url);
        audioUrlCache.delete(oldestKey);
      }
    }
    const url = createBlobUrlFromBytes(bytes, mimeType);
    audioUrlCache.set(key, { url, bytes, mimeType });
    return url;
  };

  const clearSpeechWatchdogs = () => {
    if (chunkWatchdogTimer !== null) {
      window.clearTimeout(chunkWatchdogTimer);
      chunkWatchdogTimer = null;
    }
    if (startWatchdogTimer !== null) {
      window.clearTimeout(startWatchdogTimer);
      startWatchdogTimer = null;
    }
  };

  const clearTimersAndNodes = () => {
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    if (speechSeqTimer !== null) {
      window.clearTimeout(speechSeqTimer);
      speechSeqTimer = null;
    }
    if (speechKeepAliveTimer !== null) {
      window.clearInterval(speechKeepAliveTimer);
      speechKeepAliveTimer = null;
    }
    clearSpeechWatchdogs();
    if (activeUtterance) {
      activeUtterance.onstart = null;
      activeUtterance.onend = null;
      activeUtterance.onerror = null;
      activeUtterance = null;
    }
    for (const node of activeSourceNodes) {
      node.onended = null;
      try {
        node.stop();
      } catch {
        // Ignore already stopped source node
      }
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    activeSourceNodes.clear();

    if (activeAudioEl) {
      activeAudioEl.onended = null;
      activeAudioEl.onerror = null;
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
      activeAudioEl = null;
    }
  };

  const stop = () => {
    const hadUtterance = activeUtterance !== null;
    clearTimersAndNodes();
    if (hasBrowserSpeech) {
      const synth = window.speechSynthesis;
      if (synth.speaking || synth.pending || hadUtterance) {
        try {
          synth.cancel();
        } catch {
          // Ignore cancel errors
        }
        lastBrowserCancelAt = Date.now();
      }
    }
  };

  const dispose = () => {
    stop();
    if (hasBrowserSpeech) {
      window.speechSynthesis.removeEventListener?.('voiceschanged', refreshBrowserVoices);
    }
    for (const entry of audioUrlCache.values()) {
      URL.revokeObjectURL(entry.url);
    }
    audioUrlCache.clear();
    if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') {
      void sharedAudioCtx.close().catch(() => {});
      sharedAudioCtx = null;
    }
  };

  const ensureBrowserVoicesLoaded = async (): Promise<SpeechSynthesisVoice[]> => {
    if (!hasBrowserSpeech) return [];
    refreshBrowserVoices();
    if (browserVoices.length > 0) return browserVoices;

    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        window.speechSynthesis.removeEventListener?.('voiceschanged', onVoicesChanged);
        refreshBrowserVoices();
        resolve(browserVoices);
      };
      const onVoicesChanged = () => {
        refreshBrowserVoices();
        if (browserVoices.length > 0) finish();
      };
      const timer = window.setTimeout(finish, VOICE_LOAD_WAIT_MS);
      window.speechSynthesis.addEventListener?.('voiceschanged', onVoicesChanged);
    });
  };

  const playWithBrowserFallback = (
    req: TtsPlaybackRequest,
    callbacks: TtsPlaybackCallbacks
  ) => {
    if (!hasBrowserSpeech) {
      callbacks.onError('unsupported');
      return;
    }

    const chunks = splitIntoSpeechChunks(req.text);
    if (chunks.length === 0) {
      callbacks.onComplete();
      return;
    }

    const beginQueue = (voices: SpeechSynthesisVoice[]) => {
      if (!callbacks.isActive()) return;

      let selectedVoice = selectFallbackIndicVoice(voices, req.targetLangTag);
      let index = 0;
      let consecutiveErrors = 0;
      let hasStartedPlaying = false;
      let hadAnySuccess = false;
      let retriedWithoutVoice = false;

      const notifyStarted = () => {
        if (!hasStartedPlaying && callbacks.isActive()) {
          hasStartedPlaying = true;
          callbacks.onStart();
        }
      };

      if (speechKeepAliveTimer !== null) {
        window.clearInterval(speechKeepAliveTimer);
        speechKeepAliveTimer = null;
      }

      // Gentle Chromium/Android Chrome workaround for silent pauses during longer playback.
      speechKeepAliveTimer = window.setInterval(() => {
        if (!callbacks.isActive()) {
          if (speechKeepAliveTimer !== null) {
            window.clearInterval(speechKeepAliveTimer);
            speechKeepAliveTimer = null;
          }
          return;
        }
        const synth = window.speechSynthesis;
        if (synth.speaking && synth.paused) {
          synth.resume();
        }
      }, CHROME_KEEPALIVE_MS);

      const finishQueue = () => {
        clearSpeechWatchdogs();
        if (speechKeepAliveTimer !== null) {
          window.clearInterval(speechKeepAliveTimer);
          speechKeepAliveTimer = null;
        }
        activeUtterance = null;
        if (callbacks.isActive()) {
          callbacks.onComplete();
        }
      };

      const failQueue = () => {
        clearSpeechWatchdogs();
        if (speechKeepAliveTimer !== null) {
          window.clearInterval(speechKeepAliveTimer);
          speechKeepAliveTimer = null;
        }
        activeUtterance = null;
        if (callbacks.isActive()) {
          callbacks.onError('unsupported');
        }
      };

      const advanceQueue = () => {
        clearSpeechWatchdogs();
        if (!callbacks.isActive()) return;
        if (index < chunks.length) {
          speechSeqTimer = window.setTimeout(() => {
            speechSeqTimer = null;
            speakNext();
          }, SENTENCE_PAUSE_MS);
        } else {
          finishQueue();
        }
      };

      const speakNext = () => {
        clearSpeechWatchdogs();
        if (!callbacks.isActive()) return;
        if (index >= chunks.length) {
          finishQueue();
          return;
        }

        const chunk = chunks[index];
        index += 1;

        // If Chrome's queue was left paused, clear pause state before speaking
        const synth = window.speechSynthesis;
        if (synth.paused) {
          try {
            synth.resume();
          } catch {
            // Ignore
          }
        }

        const utterance = new SpeechSynthesisUtterance(chunk);
        const effectiveLang = selectedVoice?.lang || req.targetLangTag;
        utterance.lang = effectiveLang;
        if (selectedVoice) {
          utterance.voice = selectedVoice;
        }
        utterance.rate = getNaturalSpeechRate(effectiveLang);
        const lowerVoiceName = (selectedVoice?.name || '').toLowerCase();
        const isNeuralVoice =
          lowerVoiceName.includes('natural') ||
          lowerVoiceName.includes('neural') ||
          lowerVoiceName.includes('google') ||
          lowerVoiceName.includes('wavenet');
        utterance.pitch = isNeuralVoice ? 1.02 : 1.06;

        activeUtterance = utterance;
        notifyStarted();

        // Watchdog 1: If the browser speech engine silently drops the utterance without firing
        // onstart/onend/onerror (common on blocked iframes or missing OS speech daemons), recover cleanly.
        let chunkStarted = false;
        startWatchdogTimer = window.setTimeout(() => {
          startWatchdogTimer = null;
          if (!callbacks.isActive() || activeUtterance !== utterance || chunkStarted) return;
          if (synth.speaking || synth.pending) return;

          if (!hadAnySuccess && selectedVoice && !retriedWithoutVoice) {
            retriedWithoutVoice = true;
            selectedVoice = null;
            index = Math.max(0, index - 1);
            speakNext();
            return;
          }
          if (!hadAnySuccess) {
            failQueue();
          } else {
            advanceQueue();
          }
        }, BROWSER_START_WATCHDOG_MS);

        // Watchdog 2: Guard against Chrome's silent hang where onend never fires mid-response
        const maxChunkMs = Math.max(14_000, chunk.length * 240);
        chunkWatchdogTimer = window.setTimeout(() => {
          chunkWatchdogTimer = null;
          if (!callbacks.isActive() || activeUtterance !== utterance) return;
          try {
            synth.cancel();
            lastBrowserCancelAt = Date.now();
          } catch {
            // Ignore
          }
          activeUtterance = null;
          advanceQueue();
        }, maxChunkMs);

        utterance.onstart = () => {
          if (!callbacks.isActive() || activeUtterance !== utterance) return;
          chunkStarted = true;
          if (startWatchdogTimer !== null) {
            window.clearTimeout(startWatchdogTimer);
            startWatchdogTimer = null;
          }
          notifyStarted();
        };

        utterance.onend = () => {
          if (!callbacks.isActive() || activeUtterance !== utterance) return;
          clearSpeechWatchdogs();
          hadAnySuccess = true;
          consecutiveErrors = 0;
          activeUtterance = null;
          advanceQueue();
        };

        utterance.onerror = (event) => {
          if (!callbacks.isActive() || activeUtterance !== utterance) return;
          clearSpeechWatchdogs();
          activeUtterance = null;
          const errCode = event.error || '';
          if (errCode === 'not-allowed') {
            failQueue();
            return;
          }
          if (errCode === 'canceled' || errCode === 'interrupted') {
            finishQueue();
            return;
          }
          // If the chosen regional voice pack isn't actually playable, retry once using OS default
          if (
            !hadAnySuccess &&
            selectedVoice &&
            !retriedWithoutVoice &&
            (errCode === 'language-unavailable' ||
              errCode === 'voice-unavailable' ||
              errCode === 'synthesis-failed')
          ) {
            retriedWithoutVoice = true;
            selectedVoice = null;
            index = Math.max(0, index - 1);
            speakNext();
            return;
          }
          consecutiveErrors += 1;
          if (!hadAnySuccess && consecutiveErrors >= 2) {
            failQueue();
            return;
          }
          if (consecutiveErrors >= 3) {
            finishQueue();
            return;
          }
          advanceQueue();
        };

        try {
          synth.speak(utterance);
        } catch {
          clearSpeechWatchdogs();
          activeUtterance = null;
          if (!hadAnySuccess) {
            failQueue();
          } else {
            advanceQueue();
          }
        }
      };

      const sinceCancel = Date.now() - lastBrowserCancelAt;
      if (sinceCancel < POST_CANCEL_SETTLE_MS) {
        speechSeqTimer = window.setTimeout(() => {
          speechSeqTimer = null;
          speakNext();
        }, POST_CANCEL_SETTLE_MS - sinceCancel);
      } else {
        speakNext();
      }
    };

    // Fast path when voices are already pre-warmed (no async delay before speaking)
    refreshBrowserVoices();
    if (browserVoices.length > 0) {
      beginQueue(browserVoices);
      return;
    }

    void ensureBrowserVoicesLoaded().then(beginQueue);
  };

  const playWavBytesViaAudioContext = async (
    bytes: Uint8Array,
    callbacks: TtsPlaybackCallbacks
  ): Promise<boolean> => {
    const ctx = ensureSharedAudioContext();
    if (!ctx) return false;
    try {
      const running = await resumeAudioContextBounded(ctx);
      if (!running || !callbacks.isActive()) return false;

      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const decoded = await ctx.decodeAudioData(copy.buffer);
      if (!callbacks.isActive()) return true;

      const source = ctx.createBufferSource();
      source.buffer = decoded;
      source.connect(ctx.destination);
      activeSourceNodes.add(source);

      source.onended = () => {
        activeSourceNodes.delete(source);
        if (callbacks.isActive()) {
          callbacks.onComplete();
        }
      };

      callbacks.onStart();
      source.start(0);
      return true;
    } catch {
      return false;
    }
  };

  const playCachedWav = (
    url: string,
    bytes: Uint8Array,
    req: TtsPlaybackRequest,
    callbacks: TtsPlaybackCallbacks
  ) => {
    if (!callbacks.isActive()) return;
    const audio = new Audio(url);
    activeAudioEl = audio;
    audio.onended = () => {
      if (!callbacks.isActive() || activeAudioEl !== audio) return;
      activeAudioEl = null;
      callbacks.onComplete();
    };
    audio.onerror = () => {
      if (!callbacks.isActive() || activeAudioEl !== audio) return;
      activeAudioEl = null;
      void playWavBytesViaAudioContext(bytes, callbacks).then((ok) => {
        if (!ok && callbacks.isActive()) {
          playWithBrowserFallback(req, callbacks);
        }
      });
    };
    callbacks.onStart();
    void audio.play().catch(() => {
      if (!callbacks.isActive() || activeAudioEl !== audio) return;
      activeAudioEl = null;
      // Android Chrome fallback when HTMLAudioElement rejects post-async play(): use unlocked AudioContext
      void playWavBytesViaAudioContext(bytes, callbacks).then((ok) => {
        if (!ok && callbacks.isActive()) {
          playWithBrowserFallback(req, callbacks);
        }
      });
    });
  };

  const playWithGemini = async (
    req: TtsPlaybackRequest,
    callbacks: TtsPlaybackCallbacks
  ) => {
    const cacheKey = `${req.messageId}::${req.languageCode}`;
    const cached = audioUrlCache.get(cacheKey);
    if (cached) {
      playCachedWav(cached.url, cached.bytes, req, callbacks);
      return;
    }

    if (Date.now() < geminiCooldownUntil) {
      playWithBrowserFallback(req, callbacks);
      return;
    }

    callbacks.onLoading();
    const controller = new AbortController();
    activeAbortController = controller;

    try {
      const response = await fetch('/api/tts/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: req.text,
          language: req.languageCode,
        }),
        signal: controller.signal,
      });

      if (!callbacks.isActive()) return;
      if (!response.ok) {
        throw new Error(`TTS_HTTP_${response.status}`);
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();

      // Non-streaming JSON response (e.g. fallback notice)
      if (!contentType.includes('application/x-ndjson') || !response.body) {
        const json = (await response.json().catch(() => ({}))) as {
          fallback?: boolean;
          reason?: string;
          retryAfterSeconds?: number;
          audioBase64?: string;
          mimeType?: string;
        };
        if (!callbacks.isActive()) return;
        activeAbortController = null;

        if (json.fallback || !json.audioBase64) {
          if (
            json.reason === 'rate_limit' &&
            typeof json.retryAfterSeconds === 'number' &&
            json.retryAfterSeconds > 0
          ) {
            geminiCooldownUntil =
              Date.now() + Math.min(json.retryAfterSeconds * 1000, MAX_CLIENT_GEMINI_COOLDOWN_MS);
          }
          playWithBrowserFallback(req, callbacks);
          return;
        }

        geminiCooldownUntil = 0;
        const wavBytes = base64ToUint8Array(json.audioBase64);
        const url = cacheWavEntry(cacheKey, wavBytes, json.mimeType || 'audio/wav');
        playCachedWav(url, wavBytes, req, callbacks);
        return;
      }

      // Streaming NDJSON frames (cached WAV or progressive 24kHz PCM16 chunks)
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let lineBuffer = '';
      let sampleRate = DEFAULT_SAMPLE_RATE;
      let startedPlayback = false;
      let streamCompleted = false;
      let carryByte: Uint8Array | null = null;
      const rawPcmChunks: Uint8Array[] = [];
      let pendingSampleQueue: Float32Array[] = [];
      let pendingSampleCount = 0;
      let nextStartTime = 0;
      let audioContextBlocked = false;

      const ctx = ensureSharedAudioContext();

      const flushSamplesToAudioContext = async () => {
        if (!ctx || audioContextBlocked || pendingSampleCount === 0 || !callbacks.isActive()) {
          return;
        }

        if (ctx.state === 'suspended') {
          const ok = await resumeAudioContextBounded(ctx);
          if (!ok || !callbacks.isActive()) {
            // Defer cleanly to full WAV fallback once stream finishes instead of scheduling dead buffers
            audioContextBlocked = true;
            return;
          }
        }

        if (pendingSampleCount === 0 || !callbacks.isActive()) return;

        const merged = new Float32Array(pendingSampleCount);
        let offset = 0;
        for (const arr of pendingSampleQueue) {
          merged.set(arr, offset);
          offset += arr.length;
        }
        pendingSampleQueue = [];
        pendingSampleCount = 0;

        const audioBuffer = ctx.createBuffer(1, merged.length, sampleRate);
        audioBuffer.copyToChannel(merged, 0);

        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(ctx.destination);
        activeSourceNodes.add(source);

        if (!startedPlayback) {
          startedPlayback = true;
          callbacks.onStart();
        }

        // Contiguous scheduling without artificial gaps between chunks
        const startAt =
          nextStartTime > ctx.currentTime + 0.005 ? nextStartTime : ctx.currentTime + 0.015;
        nextStartTime = startAt + audioBuffer.duration;

        source.onended = () => {
          activeSourceNodes.delete(source);
          if (!callbacks.isActive()) return;
          if (streamCompleted && activeSourceNodes.size === 0 && pendingSampleCount === 0) {
            callbacks.onComplete();
          }
        };

        source.start(startAt);
      };

      while (true) {
        const { value, done } = await reader.read();
        if (!callbacks.isActive()) {
          await reader.cancel().catch(() => {});
          return;
        }
        if (done) break;

        lineBuffer += decoder.decode(value, { stream: true });
        const lines = lineBuffer.split('\n');
        lineBuffer = lines.pop() ?? '';

        for (const line of lines) {
          const frame = parseTtsStreamFrame(line);
          if (!frame || !callbacks.isActive()) continue;

          if (frame.type === 'wav') {
            geminiCooldownUntil = 0;
            activeAbortController = null;
            const wavBytes = base64ToUint8Array(frame.audioBase64);
            const url = cacheWavEntry(cacheKey, wavBytes, frame.mimeType || 'audio/wav');
            playCachedWav(url, wavBytes, req, callbacks);
            return;
          }

          if (frame.type === 'meta') {
            geminiCooldownUntil = 0;
            sampleRate = frame.sampleRate || DEFAULT_SAMPLE_RATE;
            continue;
          }

          if (frame.type === 'audio') {
            const pcmBytes = base64ToUint8Array(frame.data);
            if (pcmBytes.length === 0) continue;
            rawPcmChunks.push(pcmBytes);

            if (ctx && !audioContextBlocked) {
              const decoded = decodePcm16ChunkToFloat32(pcmBytes, carryByte);
              carryByte = decoded.leftover;
              if (decoded.samples.length > 0) {
                pendingSampleQueue.push(decoded.samples);
                pendingSampleCount += decoded.samples.length;

                const threshold = startedPlayback ? STREAM_BATCH_SAMPLES : STREAM_PREROLL_SAMPLES;
                if (pendingSampleCount >= threshold) {
                  await flushSamplesToAudioContext();
                }
              }
            }
            continue;
          }

          if (frame.type === 'fallback') {
            if (
              frame.reason === 'rate_limit' &&
              typeof frame.retryAfterSeconds === 'number' &&
              frame.retryAfterSeconds > 0
            ) {
              geminiCooldownUntil =
                Date.now() +
                Math.min(frame.retryAfterSeconds * 1000, MAX_CLIENT_GEMINI_COOLDOWN_MS);
            }
            if (!startedPlayback) {
              activeAbortController = null;
              playWithBrowserFallback(req, callbacks);
              return;
            }
            // If playback already started and stream truncated, flush whatever arrived cleanly
            streamCompleted = true;
            await flushSamplesToAudioContext();
            if (activeSourceNodes.size === 0 && callbacks.isActive()) {
              callbacks.onComplete();
            }
            return;
          }

          if (frame.type === 'done') {
            streamCompleted = true;
            break;
          }
        }
      }

      if (!callbacks.isActive()) return;
      activeAbortController = null;
      streamCompleted = true;

      if (rawPcmChunks.length === 0) {
        playWithBrowserFallback(req, callbacks);
        return;
      }

      // Build and cache complete WAV locally so replay is instant and zero-cost
      const fullWavBytes = pcm16ChunksToWavBytes(rawPcmChunks, sampleRate, 1, 16);
      const cachedUrl = cacheWavEntry(cacheKey, fullWavBytes, 'audio/wav');

      if (ctx && !audioContextBlocked) {
        await flushSamplesToAudioContext();
        if (activeSourceNodes.size === 0 && callbacks.isActive()) {
          if (startedPlayback) {
            callbacks.onComplete();
          } else {
            playCachedWav(cachedUrl, fullWavBytes, req, callbacks);
          }
        }
      } else {
        // Fallback for environments without active Web Audio API: play assembled WAV Blob via <audio>
        playCachedWav(cachedUrl, fullWavBytes, req, callbacks);
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (!callbacks.isActive()) return;
      activeAbortController = null;
      playWithBrowserFallback(req, callbacks);
    }
  };

  return {
    unlockAudioForGesture,
    play: (req, callbacks) => {
      if (req.provider === 'browser') {
        playWithBrowserFallback(req, callbacks);
        return;
      }
      void playWithGemini(req, callbacks);
    },
    stop,
    dispose,
    isSupported: () =>
      hasBrowserSpeech ||
      Boolean(getAudioContextConstructor()) ||
      typeof Audio !== 'undefined',
    getCachedUrlCount: () => audioUrlCache.size,
  };
}
