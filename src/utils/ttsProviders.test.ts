import test from 'node:test';
import assert from 'node:assert/strict';
import { createEarthMindTtsController } from './ttsProviders.ts';
import { pcm16ChunksToWavBytes } from './ttsUtils.ts';

function makeFakePcmChunk(sampleCount: number, amplitude = 1000): string {
  const bytes = new Uint8Array(sampleCount * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < sampleCount; i++) {
    view.setInt16(i * 2, amplitude, true);
  }
  return Buffer.from(bytes).toString('base64');
}

function setupBrowserEnvMock(options?: {
  rejectHtmlAudioPlay?: boolean;
  initialAudioCtxState?: 'running' | 'suspended';
  voices?: Array<{ name: string; lang: string; localService?: boolean }>;
}) {
  const scheduledBuffers: Array<{ length: number; startAt: number; duration: number }> = [];
  const stoppedNodes: number[] = [];
  const spokenUtterances: Array<{ text: string; lang: string; voice?: string; rate: number }> = [];
  let cancelCount = 0;
  let resumeCount = 0;
  let ctxCurrentTime = 1.0;
  let ctxState: 'running' | 'suspended' | 'closed' = options?.initialAudioCtxState ?? 'running';

  class FakeAudioBuffer {
    numberOfChannels = 1;
    length: number;
    sampleRate: number;
    duration: number;
    data: Float32Array;
    constructor(len: number, sampleRate: number) {
      this.length = len;
      this.sampleRate = sampleRate;
      this.duration = len / sampleRate;
      this.data = new Float32Array(len);
    }
    copyToChannel(src: Float32Array) {
      this.data.set(src);
    }
  }

  class FakeBufferSource {
    buffer: FakeAudioBuffer | null = null;
    onended: (() => void) | null = null;
    private idx = scheduledBuffers.length;
    connect() {}
    disconnect() {}
    start(when = 0) {
      const dur = this.buffer?.duration ?? 0.1;
      scheduledBuffers.push({
        length: this.buffer?.length ?? 0,
        startAt: when,
        duration: dur,
      });
      setTimeout(() => {
        this.onended?.();
      }, 15);
    }
    stop() {
      stoppedNodes.push(this.idx);
    }
  }

  class FakeAudioContext {
    get state() {
      return ctxState;
    }
    get currentTime() {
      return ctxCurrentTime;
    }
    destination = {};
    async resume() {
      resumeCount += 1;
      ctxState = 'running';
    }
    async close() {
      ctxState = 'closed';
    }
    createBuffer(_ch: number, len: number, sr: number) {
      return new FakeAudioBuffer(len, sr);
    }
    createBufferSource() {
      return new FakeBufferSource();
    }
    async decodeAudioData(buf: ArrayBuffer) {
      return new FakeAudioBuffer(Math.max(1, Math.floor((buf.byteLength - 44) / 2)), 24000);
    }
  }

  class FakeAudioElement {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    currentTime = 0;
    paused = false;
    constructor(public src: string) {}
    pause() {
      this.paused = true;
    }
    play() {
      if (options?.rejectHtmlAudioPlay) {
        return Promise.reject(new DOMException('NotAllowedError', 'NotAllowedError'));
      }
      setTimeout(() => {
        if (!this.paused) this.onended?.();
      }, 15);
      return Promise.resolve();
    }
  }

  class FakeUtterance {
    lang = '';
    voice: unknown = null;
    rate = 1;
    pitch = 1;
    onend: (() => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    constructor(public text: string) {}
  }

  const fakeSpeechSynthesis = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => options?.voices ?? [{ name: 'Google हिन्दी', lang: 'hi-IN', localService: false }],
    addEventListener: () => {},
    removeEventListener: () => {},
    resume: () => {},
    cancel: () => {
      cancelCount += 1;
      fakeSpeechSynthesis.speaking = false;
    },
    speak: (u: FakeUtterance) => {
      fakeSpeechSynthesis.speaking = true;
      spokenUtterances.push({
        text: u.text,
        lang: u.lang,
        voice: (u.voice as { name?: string } | null)?.name,
        rate: u.rate,
      });
      setTimeout(() => {
        fakeSpeechSynthesis.speaking = false;
        u.onend?.();
      }, 10);
    },
  };

  let urlSeq = 0;
  const createdUrls = new Set<string>();

  const g = globalThis as unknown as Record<string, unknown>;
  const prev = {
    window: g.window,
    AudioContext: g.AudioContext,
    Audio: g.Audio,
    SpeechSynthesisUtterance: g.SpeechSynthesisUtterance,
    URL_create: URL.createObjectURL,
    URL_revoke: URL.revokeObjectURL,
    fetch: g.fetch,
  };

  g.AudioContext = FakeAudioContext;
  g.Audio = FakeAudioElement;
  g.SpeechSynthesisUtterance = FakeUtterance;
  g.window = {
    AudioContext: FakeAudioContext,
    speechSynthesis: fakeSpeechSynthesis,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  URL.createObjectURL = () => {
    urlSeq += 1;
    const u = `blob:mock/${urlSeq}`;
    createdUrls.add(u);
    return u;
  };
  URL.revokeObjectURL = (u: string) => {
    createdUrls.delete(u);
  };

  return {
    scheduledBuffers,
    stoppedNodes,
    spokenUtterances,
    getCancelCount: () => cancelCount,
    getResumeCount: () => resumeCount,
    getOpenBlobUrls: () => createdUrls.size,
    advanceTime: (sec: number) => {
      ctxCurrentTime += sec;
    },
    restore: () => {
      g.window = prev.window;
      g.AudioContext = prev.AudioContext;
      g.Audio = prev.Audio;
      g.SpeechSynthesisUtterance = prev.SpeechSynthesisUtterance;
      URL.createObjectURL = prev.URL_create;
      URL.revokeObjectURL = prev.URL_revoke;
      g.fetch = prev.fetch;
    },
  };
}

function makeNdjsonResponse(frames: unknown[]): Response {
  const payload = frames.map((f) => `${JSON.stringify(f)}\n`).join('');
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' },
  });
}

test('streams progressive PCM chunks in exact order, unlocks Android Chrome AudioContext, and caches WAV for instant replay', async () => {
  const env = setupBrowserEnvMock({ initialAudioCtxState: 'suspended' });
  let fetchCalls = 0;

  (globalThis as unknown as Record<string, unknown>).fetch = async () => {
    fetchCalls += 1;
    return makeNdjsonResponse([
      {
        type: 'meta',
        mimeType: 'audio/l16',
        sampleRate: 24000,
        channels: 1,
        model: 'gemini-3.8-flash-tts',
        voice: 'Sulafat',
        bcp47: 'hi-IN',
      },
      { type: 'audio', data: makeFakePcmChunk(2400) },
      { type: 'audio', data: makeFakePcmChunk(4000) },
      { type: 'audio', data: makeFakePcmChunk(1200) },
      { type: 'done', latencyMs: 900, firstByteLatencyMs: 350, bytes: 15200 },
    ]);
  };

  try {
    const ctrl = createEarthMindTtsController();
    ctrl.unlockAudioForGesture();
    assert.equal(env.getResumeCount(), 1);

    const events: string[] = [];
    await new Promise<void>((resolve) => {
      ctrl.play(
        {
          messageId: 'msg-hindi-long',
          text: 'गेहूं की फसल में 2.5 ml/L नीम तेल का छिड़काव करें। NPK खाद संतुलित मात्रा में डालें।',
          languageCode: 'hi',
          targetLangTag: 'hi-IN',
        },
        {
          isActive: () => true,
          onLoading: () => events.push('loading'),
          onStart: () => events.push('start'),
          onComplete: () => {
            events.push('complete');
            resolve();
          },
          onError: (e) => events.push(`error:${e}`),
        }
      );
    });

    assert.deepEqual(events, ['loading', 'start', 'complete']);
    assert.equal(fetchCalls, 1);
    assert.ok(env.scheduledBuffers.length >= 2);
    // Monotonic non-overlapping audio buffer timestamps
    for (let i = 1; i < env.scheduledBuffers.length; i++) {
      assert.ok(env.scheduledBuffers[i].startAt >= env.scheduledBuffers[i - 1].startAt);
    }

    // Second play of same message must hit local WAV cache with zero network requests
    const replayEvents: string[] = [];
    await new Promise<void>((resolve) => {
      ctrl.play(
        {
          messageId: 'msg-hindi-long',
          text: 'गेहूं की फसल में 2.5 ml/L नीम तेल का छिड़काव करें।',
          languageCode: 'hi',
          targetLangTag: 'hi-IN',
        },
        {
          isActive: () => true,
          onLoading: () => replayEvents.push('loading'),
          onStart: () => replayEvents.push('start'),
          onComplete: () => {
            replayEvents.push('complete');
            resolve();
          },
          onError: (e) => replayEvents.push(`error:${e}`),
        }
      );
    });

    assert.equal(fetchCalls, 1);
    assert.deepEqual(replayEvents, ['start', 'complete']);

    ctrl.dispose();
    assert.equal(env.getOpenBlobUrls(), 0);
  } finally {
    env.restore();
  }
});

test('recovers on Android Chrome when HTMLAudioElement.play() rejects by decoding WAV into unlocked AudioContext', async () => {
  const env = setupBrowserEnvMock({
    rejectHtmlAudioPlay: true,
    initialAudioCtxState: 'suspended',
  });
  const sampleWav = pcm16ChunksToWavBytes([new Uint8Array(4800)], 24000, 1, 16);
  const wavB64 = Buffer.from(sampleWav).toString('base64');

  (globalThis as unknown as Record<string, unknown>).fetch = async () =>
    makeNdjsonResponse([
      {
        type: 'wav',
        mimeType: 'audio/wav',
        audioBase64: wavB64,
        model: 'gemini-3.8-flash-tts',
        voice: 'Sulafat',
        cached: true,
        bcp47: 'en-IN',
      },
    ]);

  try {
    const ctrl = createEarthMindTtsController();
    ctrl.unlockAudioForGesture();

    const events: string[] = [];
    await new Promise<void>((resolve) => {
      ctrl.play(
        {
          messageId: 'msg-android-wav',
          text: 'Apply 20 kg urea per acre after first irrigation on 15 January.',
          languageCode: 'en',
          targetLangTag: 'en-IN',
        },
        {
          isActive: () => true,
          onLoading: () => events.push('loading'),
          onStart: () => events.push('start'),
          onComplete: () => {
            events.push('complete');
            resolve();
          },
          onError: (e) => events.push(`error:${e}`),
        }
      );
    });

    // Should have decoded via AudioContext without falling back to robotic browser voice!
    assert.equal(env.spokenUtterances.length, 0);
    assert.equal(env.scheduledBuffers.length, 1);
    assert.ok(events.includes('complete'));
    ctrl.dispose();
  } finally {
    env.restore();
  }
});

test('prevents overlapping audio across consecutive responses and falls back cleanly when Gemini TTS is rate-limited', async () => {
  const env = setupBrowserEnvMock();

  (globalThis as unknown as Record<string, unknown>).fetch = async () =>
    new Response(JSON.stringify({ fallback: true, reason: 'rate_limit', retryAfterSeconds: 45 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  try {
    const ctrl = createEarthMindTtsController();
    let token = 1;

    // First message starts in browser fallback
    ctrl.play(
      {
        messageId: 'msg-1',
        text: 'पहला उत्तर। दूसरा वाक्य।',
        languageCode: 'hi',
        targetLangTag: 'hi-IN',
      },
      {
        isActive: () => token === 1,
        onLoading: () => {},
        onStart: () => {},
        onComplete: () => {},
        onError: () => {},
      }
    );

    await new Promise((r) => setTimeout(r, 5));

    // Interrupt immediately with consecutive response #2
    token = 2;
    ctrl.stop();
    await new Promise<void>((resolve) => {
      ctrl.play(
        {
          messageId: 'msg-2',
          text: 'दूसरा उत्तर शुरू हुआ।',
          languageCode: 'hi',
          targetLangTag: 'hi-IN',
        },
        {
          isActive: () => token === 2,
          onLoading: () => {},
          onStart: () => {},
          onComplete: () => resolve(),
          onError: () => resolve(),
        }
      );
    });

    assert.ok(env.getCancelCount() >= 1);
    assert.equal(env.spokenUtterances.at(-1)?.text, 'दूसरा उत्तर शुरू हुआ।');
    ctrl.dispose();
  } finally {
    env.restore();
  }
});

test('ignores delayed stale utterance events after stop so new speech plays through uninterrupted', async () => {
  const env = setupBrowserEnvMock();
  const capturedUtterances: Array<{
    text: string;
    onend: (() => void) | null;
    onerror: ((e: { error: string }) => void) | null;
  }> = [];

  const w = (globalThis as unknown as {
    window: {
      speechSynthesis: {
        speaking: boolean;
        speak: (u: {
          text: string;
          onend: (() => void) | null;
          onerror: ((e: { error: string }) => void) | null;
        }) => void;
      };
    };
  }).window;

  w.speechSynthesis.speak = (u) => {
    w.speechSynthesis.speaking = true;
    capturedUtterances.push(u);
  };

  try {
    const ctrl = createEarthMindTtsController();
    let token = 1;
    let msg2Completed = false;

    ctrl.play(
      {
        messageId: 'old-msg',
        text: 'पहला पुराना संदेश।',
        languageCode: 'hi',
        targetLangTag: 'hi-IN',
        provider: 'browser',
      },
      {
        isActive: () => token === 1,
        onLoading: () => {},
        onStart: () => {},
        onComplete: () => {},
        onError: () => {},
      }
    );

    await new Promise((r) => setTimeout(r, 10));
    const oldUtterance = capturedUtterances[0];
    assert.ok(oldUtterance);

    // Switch immediately to message 2
    token = 2;
    ctrl.stop();
    ctrl.play(
      {
        messageId: 'new-msg',
        text: 'नया संदेश पूरा बोलना चाहिए।',
        languageCode: 'hi',
        targetLangTag: 'hi-IN',
        provider: 'browser',
      },
      {
        isActive: () => token === 2,
        onLoading: () => {},
        onStart: () => {},
        onComplete: () => {
          msg2Completed = true;
        },
        onError: () => {},
      }
    );

    await new Promise((r) => setTimeout(r, 80));
    const newUtterance = capturedUtterances[1];
    assert.ok(newUtterance);

    // Simulate a late stale onerror('canceled') firing for oldUtterance
    oldUtterance.onerror?.({ error: 'canceled' });
    assert.equal(msg2Completed, false);

    // Only newUtterance completing should finish msg 2
    newUtterance.onend?.();
    assert.equal(msg2Completed, true);
    ctrl.dispose();
  } finally {
    env.restore();
  }
});

