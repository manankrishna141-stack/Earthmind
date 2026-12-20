import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEarthMindSpeechDirective,
  clearTtsCachesForTest,
  EARTHMIND_PRIMARY_VOICE,
  getTtsInternalMetrics,
  prepareTtsText,
  PRIMARY_TTS_MODEL,
  resolveTtsBcp47,
  streamSpeechFrames,
  synthesizeSpeechUnary,
  wrapPcm16AsWav,
} from './ttsService.ts';
import { SUPPORTED_LANGUAGES } from '../src/data/languages.ts';

test('preserves original response text verbatim while removing markdown markers', () => {
  const original =
    '**गेहूं की सिंचाई:**\n- सुबह **6:00 बजे** या शाम को 2.5 ml/L नीम तेल छिड़कें।\n- 15 जनवरी से पहले DAP 50 kg/acre डालें।';
  const prepared = prepareTtsText(original);
  assert.ok(prepared.includes('गेहूं की सिंचाई:'));
  assert.ok(prepared.includes('2.5 ml/L नीम तेल'));
  assert.ok(prepared.includes('15 जनवरी से पहले DAP 50 kg/acre डालें।'));
  assert.ok(!prepared.includes('**'));
});

test('resolves valid BCP-47 speech locales for all 24 supported EarthMind languages', () => {
  for (const lang of SUPPORTED_LANGUAGES) {
    const bcp47 = resolveTtsBcp47(lang.code);
    assert.match(bcp47, /^[a-z]{2,3}-[A-Z]{2}$/);
  }
  assert.equal(resolveTtsBcp47('hi'), 'hi-IN');
  assert.equal(resolveTtsBcp47('en'), 'en-IN');
  assert.equal(resolveTtsBcp47('ur'), 'ur-IN');
  assert.equal(resolveTtsBcp47('bho'), 'hi-IN');
  assert.equal(resolveTtsBcp47('ks'), 'ur-IN');
});

test('detects Hindi-English mixed Hinglish text and applies consistent EarthMind persona', () => {
  const hinglish = 'गेहूं में पीला रतुआ दिखने पर Propiconazole 25% EC की 1 ml/L मात्रा का छिड़काव करें।';
  const directive = buildEarthMindSpeechDirective(hinglish, 'hi');
  assert.equal(directive.bcp47, 'hi-IN');
  assert.equal(directive.hasMixedEnglish, true);
  assert.ok(directive.style.includes('EarthMind'));
  assert.ok(directive.style.includes('Hindi'));
  assert.ok(directive.style.includes('NPK'));
});

test('wraps raw PCM buffer into valid 44-byte WAV container', () => {
  const pcm = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);
  const wav = wrapPcm16AsWav(pcm);
  assert.equal(wav.length, 44 + 8);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 24000);
});

test('coalesces duplicate unary calls, serves cache hits, and tracks internal TTS metrics separately', async () => {
  clearTtsCachesForTest();
  let upstreamCalls = 0;

  const fakeAudio = Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]).toString('base64');
  const fakeAi = {
    interactions: {
      create: async (params: Record<string, unknown>) => {
        upstreamCalls += 1;
        assert.equal(params.model, PRIMARY_TTS_MODEL);
        const gen = params.generation_config as { speech_config: Array<{ voice: string }> };
        assert.equal(gen.speech_config[0].voice, EARTHMIND_PRIMARY_VOICE);
        await new Promise((r) => setTimeout(r, 25));
        return {
          output_audio: { mime_type: 'audio/wav', data: fakeAudio },
          usage: { total_input_tokens: 12, total_output_tokens: 80, total_tokens: 92 },
        };
      },
    },
  } as unknown as Parameters<typeof synthesizeSpeechUnary>[0]['audioAi'];

  const text = 'आज खेत में हल्की सिंचाई करें।';
  const [r1, r2] = await Promise.all([
    synthesizeSpeechUnary({ audioAi: fakeAi, text, languageCode: 'hi', callerKey: 'farmer_test_1' }),
    synthesizeSpeechUnary({ audioAi: fakeAi, text, languageCode: 'hi', callerKey: 'farmer_test_1' }),
  ]);

  assert.equal(upstreamCalls, 1);
  assert.ok('audioBase64' in r1 && r1.audioBase64 === fakeAudio);
  assert.ok('audioBase64' in r2 && r2.audioBase64 === fakeAudio);

  // Subsequent call hits cache with zero upstream call
  const r3 = await synthesizeSpeechUnary({
    audioAi: fakeAi,
    text,
    languageCode: 'hi',
    callerKey: 'farmer_test_1',
  });
  assert.equal(upstreamCalls, 1);
  assert.ok('cached' in r3 && r3.cached === true);

  const metrics = getTtsInternalMetrics();
  assert.ok(metrics.totalRequests >= 3);
  assert.ok(metrics.cacheHits >= 1);
  assert.ok(metrics.coalescedHits >= 1);
});

test('streams ordered PCM chunks and caches assembled WAV for subsequent stream requests', async () => {
  clearTtsCachesForTest();
  let streamUpstreamCalls = 0;

  const chunk1 = Buffer.from([1, 0, 2, 0]).toString('base64');
  const chunk2 = Buffer.from([3, 0, 4, 0]).toString('base64');

  const fakeStreamAi = {
    interactions: {
      create: async () => {
        streamUpstreamCalls += 1;
        return (async function* () {
          yield { event_type: 'step.delta', delta: { type: 'audio', data: chunk1 } };
          yield { event_type: 'step.delta', delta: { type: 'audio', data: chunk2 } };
        })();
      },
    },
  } as unknown as Parameters<typeof streamSpeechFrames>[0]['audioAi'];

  const frames1: string[] = [];
  await streamSpeechFrames({
    audioAi: fakeStreamAi,
    text: 'Check soil moisture before irrigation.',
    languageCode: 'en',
    callerKey: 'farmer_test_2',
    onFrame: (f) => frames1.push(f.type),
  });
  assert.deepEqual(frames1, ['meta', 'audio', 'audio', 'done']);
  assert.equal(streamUpstreamCalls, 1);

  const frames2: string[] = [];
  await streamSpeechFrames({
    audioAi: fakeStreamAi,
    text: 'Check soil moisture before irrigation.',
    languageCode: 'en',
    callerKey: 'farmer_test_2',
    onFrame: (f) => frames2.push(f.type),
  });
  assert.deepEqual(frames2, ['wav']);
  assert.equal(streamUpstreamCalls, 1);
});
