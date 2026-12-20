import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanTextForSpeech,
  composeTranscript,
  computeRestartDelayMs,
  getNaturalSpeechRate,
  isFatalSpeechError,
  mergeFinalTranscript,
  selectBestBrowserVoice,
  selectFallbackIndicVoice,
  shouldAutoRestartRecognition,
  splitIntoSpeechChunks,
} from './speechUtils';

test('merges finalized Hindi speech segments across pauses without losing text', () => {
  const s1 = mergeFinalTranscript('', 'मेरे खेत में गेहूं की फसल है।');
  const s2 = mergeFinalTranscript(s1, 'पिछले कुछ दिनों से पत्तियां पीली हो रही हैं।');
  const s3 = mergeFinalTranscript(s2, 'मुझे क्या करना चाहिए?');

  assert.equal(
    s3,
    'मेरे खेत में गेहूं की फसल है। पिछले कुछ दिनों से पत्तियां पीली हो रही हैं। मुझे क्या करना चाहिए?'
  );
});

test('deduplicates overlapping words and repeated segments after recognition restarts', () => {
  const base = 'मेरे खेत में गेहूं की फसल है';
  // Browser re-emits trailing phrase upon restart
  assert.equal(
    mergeFinalTranscript(base, 'गेहूं की फसल है और पत्तियां पीली हैं'),
    'मेरे खेत में गेहूं की फसल है और पत्तियां पीली हैं'
  );
  // Exact duplicate ignored
  assert.equal(
    mergeFinalTranscript(base, 'मेरे खेत में गेहूं की फसल है'),
    base
  );
  // Fuller re-emission replaces shorter prefix safely
  assert.equal(
    mergeFinalTranscript('My wheat crop', 'My wheat crop has yellow leaves'),
    'My wheat crop has yellow leaves'
  );
});

test('composes base input, finalized buffer, and live interim speech cleanly', () => {
  const result = composeTranscript('Hello', 'my wheat leaves', 'are turning yellow');
  assert.equal(result, 'Hello my wheat leaves are turning yellow');

  // Empty interim preserves finalized buffer
  assert.equal(composeTranscript('Hello', 'my wheat leaves', ''), 'Hello my wheat leaves');
});

test('cleans markdown for speech while keeping agricultural words and warnings', () => {
  const raw = '## Advice\n- **Check soil moisture** before watering.\n- Contact your local KVK.';
  const cleaned = cleanTextForSpeech(raw);
  assert.equal(cleaned, 'Advice\nCheck soil moisture before watering.\nContact your local KVK.');
});

test('splits long Hindi, English, and Urdu answers at natural sentence boundaries', () => {
  const hindi =
    'मिट्टी की नमी जाँचें। खेत में अगर मिट्टी सूखी लगे तभी हल्की सिंचाई करें। दवा डालने से पहले कृषि विज्ञान केंद्र से सलाह लें।';
  const hindiChunks = splitIntoSpeechChunks(hindi, 100);
  assert.ok(hindiChunks.length >= 2);
  assert.ok(hindiChunks.every((c) => c.length > 0));
  assert.ok(hindiChunks.join(' ').includes('कृषि विज्ञान केंद्र'));

  const urdu = 'مٹی کی نمی چیک کریں۔ اگر پتے پیلے ہوں تو ماہر سے مشورہ کریں۔';
  const urduChunks = splitIntoSpeechChunks(urdu, 40);
  assert.equal(urduChunks.length, 2);
});

test('ranks natural/neural voices highest for Hindi, English, and Urdu', () => {
  const voices = [
    { name: 'eSpeak Hindi', lang: 'hi-IN', localService: true },
    { name: 'Google हिन्दी', lang: 'hi-IN', localService: false },
    { name: 'Microsoft Swara Online (Natural) - Hindi (India)', lang: 'hi-IN', localService: false },
    { name: 'English US Legacy', lang: 'en-US', localService: true },
    { name: 'Google US English', lang: 'en-US', localService: false },
    { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN', localService: false },
  ];

  const bestHindi = selectBestBrowserVoice(voices, 'hi-IN');
  assert.equal(bestHindi?.name, 'Microsoft Swara Online (Natural) - Hindi (India)');

  const bestEnIn = selectBestBrowserVoice(voices, 'en-IN');
  assert.equal(bestEnIn?.name, 'Microsoft Neerja Online (Natural) - English (India)');

  const missingTamil = selectBestBrowserVoice(voices, 'ta-IN');
  assert.equal(missingTamil, null);
});

test('controls auto-restart scheduling and stops on fatal errors or intentional stop', () => {
  assert.equal(isFatalSpeechError('not-allowed'), true);
  assert.equal(isFatalSpeechError('service-not-allowed'), true);
  assert.equal(isFatalSpeechError('language-not-supported'), true);
  assert.equal(isFatalSpeechError('audio-capture'), true);
  assert.equal(isFatalSpeechError('no-speech'), false);
  assert.equal(isFatalSpeechError('network'), false);

  assert.equal(
    shouldAutoRestartRecognition({
      userWantsRecording: true,
      fatalErrorOccurred: false,
      consecutiveRestarts: 2,
      maxConsecutiveRestarts: 12,
    }),
    true
  );
  assert.equal(
    shouldAutoRestartRecognition({
      userWantsRecording: false,
      fatalErrorOccurred: false,
      consecutiveRestarts: 0,
      maxConsecutiveRestarts: 12,
    }),
    false
  );
  assert.equal(
    shouldAutoRestartRecognition({
      userWantsRecording: true,
      fatalErrorOccurred: true,
      consecutiveRestarts: 0,
      maxConsecutiveRestarts: 12,
    }),
    false
  );
  assert.equal(
    shouldAutoRestartRecognition({
      userWantsRecording: true,
      fatalErrorOccurred: false,
      consecutiveRestarts: 12,
      maxConsecutiveRestarts: 12,
    }),
    false
  );

  assert.equal(computeRestartDelayMs(0), 250);
  assert.ok(computeRestartDelayMs(3) > computeRestartDelayMs(0));
  assert.equal(computeRestartDelayMs(20), 2000);
});

test('groups short consecutive sentences smoothly and preserves decimals without mid-word splits', () => {
  const shortHindi = 'मिट्टी की नमी जांचें। फिर हल्की सिंचाई करें। फसल स्वस्थ रहेगी।';
  const grouped = splitIntoSpeechChunks(shortHindi, 180);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0], shortHindi);

  const decimals = 'Spray 2.5 ml per litre of water. Repeat after 7.5 days only if needed.';
  const decimalChunks = splitIntoSpeechChunks(decimals, 180);
  assert.equal(decimalChunks.length, 1);
  assert.ok(decimalChunks[0].includes('2.5 ml'));
  assert.ok(decimalChunks[0].includes('7.5 days'));

  const longUnpunctuated = Array.from({ length: 40 }, () => 'सिंचाई').join(' ');
  const wordSafeChunks = splitIntoSpeechChunks(longUnpunctuated, 60);
  assert.ok(wordSafeChunks.length > 1);
  assert.ok(wordSafeChunks.every((c) => c.length <= 60 && !c.startsWith(' ') && !c.endsWith(' ')));
  assert.equal(wordSafeChunks.join(' '), longUnpunctuated);
});

test('deliberately avoids robotic engines when a natural voice exists for the same language', () => {
  const voices = [
    { name: 'eSpeak Hindi', lang: 'hi-IN', localService: true },
    { name: 'Flite Hindi Compact', lang: 'hi-IN', localService: true },
    { name: 'Madhur Online - Hindi (India)', lang: 'hi-IN', localService: false },
    { name: 'eSpeak English', lang: 'en-IN', localService: true },
    { name: 'Microsoft Ravi - English (India)', lang: 'en-IN', localService: true },
  ];

  assert.equal(selectBestBrowserVoice(voices, 'hi-IN')?.name, 'Madhur Online - Hindi (India)');
  assert.equal(selectBestBrowserVoice(voices, 'en-IN')?.name, 'Microsoft Ravi - English (India)');
});

test('uses natural language-aware speech rates and prioritizes wavenet/studio voices', () => {
  assert.equal(getNaturalSpeechRate('en-IN'), 1.0);
  assert.equal(getNaturalSpeechRate('hi-IN'), 0.96);
  assert.equal(getNaturalSpeechRate('ur-IN'), 0.96);
  assert.equal(getNaturalSpeechRate('bn-IN'), 0.96);

  const voices = [
    { name: 'Standard Hindi', lang: 'hi-IN', localService: true },
    { name: 'Google Hindi WaveNet HD', lang: 'hi-IN', localService: false },
  ];
  assert.equal(selectBestBrowserVoice(voices, 'hi-IN')?.name, 'Google Hindi WaveNet HD');

  const regional = selectFallbackIndicVoice(
    [
      { name: 'Google हिन्दी', lang: 'hi-IN', localService: false },
      { name: 'Microsoft Neerja', lang: 'en-IN', localService: false },
    ],
    'bho-IN'
  );
  assert.equal(regional?.name, 'Google हिन्दी');
});

test('prefers natural female voices over male voices and strips emojis/URLs before speaking', () => {
  const mixedGenderVoices = [
    { name: 'Microsoft Madhur Online (Natural) - Hindi (India)', lang: 'hi-IN', localService: false },
    { name: 'Microsoft Swara Online (Natural) - Hindi (India)', lang: 'hi-IN', localService: false },
    { name: 'Microsoft Prabhat Online (Natural) - English (India)', lang: 'en-IN', localService: false },
    { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN', localService: false },
  ];
  assert.equal(
    selectBestBrowserVoice(mixedGenderVoices, 'hi-IN')?.name,
    'Microsoft Swara Online (Natural) - Hindi (India)'
  );
  assert.equal(
    selectBestBrowserVoice(mixedGenderVoices, 'en-IN')?.name,
    'Microsoft Neerja Online (Natural) - English (India)'
  );

  const raw = '🌾 [AGMARKNET Portal](https://agmarknet.gov.in) पर भाव देखें https://example.com।';
  const cleaned = cleanTextForSpeech(raw);
  assert.equal(cleaned, 'AGMARKNET Portal पर भाव देखें ।');
});




