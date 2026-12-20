import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyConservativeAgriCorrection,
  chooseBestRecognitionAlternative,
  getAgriVocabularyHints,
  getTranscriptionPrompt,
  normalizeAudioMimeType,
  normalizeEarthMindBrand,
} from './agriSpeechVocab';
import { getLanguageByCode, SUPPORTED_LANGUAGES } from '../data/languages';

test('normalizes unmistakable EarthMind misrecognitions without altering farming words', () => {
  assert.equal(
    normalizeEarthMindBrand('Hairmind मुझे खेती में मदद कर सकता है?'),
    'EarthMind मुझे खेती में मदद कर सकता है?'
  );
  assert.equal(
    normalizeEarthMindBrand('Earthmine मुझे खेती में मदद कर सकता है?'),
    'EarthMind मुझे खेती में मदद कर सकता है?'
  );
  assert.equal(
    normalizeEarthMindBrand('AirMind, मेरी फसल के बारे में बताओ।'),
    'EarthMind, मेरी फसल के बारे में बताओ।'
  );
  assert.equal(
    normalizeEarthMindBrand('अर्थमाइंड मुझे खेती में मदद कर सकता है?'),
    'EarthMind मुझे खेती में मदद कर सकता है?'
  );
  assert.equal(
    normalizeEarthMindBrand('ایرتھ مائنڈ میری فصل کے بارے میں بتائیں۔'),
    'EarthMind میری فصل کے بارے میں بتائیں۔'
  );
  // Leaves unrelated crop sentences untouched
  assert.equal(
    applyConservativeAgriCorrection('मैं गेहूं की फसल उगा रहा हूँ।', 'hi'),
    'मैं गेहूं की फसल उगा रहा हूँ।'
  );
});

test('keeps full Hindi, English, and mixed sentences intact without dropping crop names', () => {
  const sentences = [
    ['hi', 'मैं गेहूं की फसल उगा रहा हूँ।'],
    ['hi', 'मेरे खेत में धान की फसल लगी हुई है।'],
    ['hi', 'मेरी फसल की पत्तियां पीली हो रही हैं।'],
    ['hi', 'मुझे अपनी मिट्टी की जांच करवानी है।'],
    ['hi', 'EarthMind मुझे खेती में मदद कर सकता है?'],
    ['en', 'I am growing wheat in my field.'],
    ['en', 'My tomato plants have yellow leaves.'],
    ['en', 'I need help understanding my soil report.'],
    ['hi', 'मेरे गेहूं के crop में yellow spots दिखाई दे रहे हैं।'],
    ['hi', 'EarthMind, मेरी फसल के बारे में बताओ।'],
  ] as const;

  for (const [lang, expected] of sentences) {
    assert.equal(applyConservativeAgriCorrection(expected, lang), expected);
  }

  // Does not collapse intentional Hindi reduplication
  assert.equal(
    applyConservativeAgriCorrection('पत्तों पर छोटे छोटे पीले धब्बे हैं ।', 'hi'),
    'पत्तों पर छोटे छोटे पीले धब्बे हैं।'
  );
});

test('chooses fuller agriculture-aware alternative in browser STT fallback', () => {
  const chosenHindi = chooseBestRecognitionAlternative(
    [
      { transcript: 'मैं फसल उगा रहा हूँ', confidence: 0.72 },
      { transcript: 'मैं गेहूं की फसल उगा रहा हूँ', confidence: 0.68 },
    ],
    'hi'
  );
  assert.equal(chosenHindi, 'मैं गेहूं की फसल उगा रहा हूँ');

  const chosenBrand = chooseBestRecognitionAlternative(
    [
      { transcript: 'Hairmind मुझे खेती में मदद कर सकता है', confidence: 0.65 },
      { transcript: 'EarthMind मुझे खेती में मदद कर सकता है', confidence: 0.63 },
    ],
    'hi'
  );
  assert.equal(chosenBrand, 'EarthMind मुझे खेती में मदद कर सकता है');
});

test('configures exact sttLocale for all 24 languages without defaulting Indian languages to English or Hindi', () => {
  const expectedLocales: Record<string, string> = {
    hi: 'hi-IN',
    en: 'en-IN',
    ur: 'ur-IN',
    bn: 'bn-IN',
    gu: 'gu-IN',
    mr: 'mr-IN',
    pa: 'pa-IN',
    ta: 'ta-IN',
    te: 'te-IN',
    kn: 'kn-IN',
    ml: 'ml-IN',
    or: 'or-IN',
    as: 'as-IN',
    ne: 'ne-NP',
  };

  for (const [code, locale] of Object.entries(expectedLocales)) {
    const lang = getLanguageByCode(code);
    assert.equal(lang.sttLocale, locale);
    assert.equal(lang.speechCode, locale);
  }

  for (const lang of SUPPORTED_LANGUAGES) {
    assert.ok(lang.sttLocale.length >= 5, `Missing sttLocale for ${lang.code}`);
  }

  const ta = getLanguageByCode('ta');
  const tamilPrompt = getTranscriptionPrompt({
    languageCode: ta.code,
    englishName: ta.englishName,
    nativeName: ta.nativeName,
    sttLocale: ta.sttLocale,
  });
  assert.ok(tamilPrompt.includes('Tamil'));
  assert.ok(tamilPrompt.includes('ta-IN'));
  assert.ok(tamilPrompt.includes('Do not translate into Hindi or English'));
  assert.ok(getAgriVocabularyHints('hi').includes('गेहूं'));
  assert.ok(getAgriVocabularyHints('hi').includes('EarthMind'));
});

test('validates and normalizes recorded audio MIME types strictly', () => {
  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMimeType('audio/mp4; codecs=mp4a.40.2'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/x-m4a'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/wav'), 'audio/wav');
  assert.equal(normalizeAudioMimeType('audio/ogg;codecs=opus'), 'audio/ogg');
  assert.equal(normalizeAudioMimeType('video/mp4'), null);
  assert.equal(normalizeAudioMimeType('text/plain'), null);
});
