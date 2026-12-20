import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatProfileContextForPrompt,
  formatReadableAnswer,
  generateConversationTitle,
  isValidFirestoreId,
  isValidLanguageCode,
  sanitizeFarmerProfile,
  sanitizeTechnicalTerms,
  validateImageUpload,
} from './validation';
import {
  buildEarthMindSystemInstruction,
  extractPartialAnswerFromJson,
  parseEarthMindResponse,
  selectThinkingLevel,
} from '../../server/earthmindInstructions';
import { getLanguageByCode, isRtlLanguage, SUPPORTED_LANGUAGES } from '../data/languages';

test('supports all 24 required languages with unique codes and native scripts', () => {
  assert.equal(SUPPORTED_LANGUAGES.length, 24);
  const codes = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));
  assert.equal(codes.size, 24);
  for (const lang of SUPPORTED_LANGUAGES) {
    assert.equal(isValidLanguageCode(lang.code), true, `Invalid code: ${lang.code}`);
    assert.ok(lang.nativeName.trim().length > 0);
  }
  assert.equal(isRtlLanguage('ur'), true);
  assert.equal(isRtlLanguage('hi'), false);
  assert.equal(getLanguageByCode('bho').englishName, 'Bhojpuri');
});

test('validates Firestore IDs strictly and blocks path injection', () => {
  assert.equal(isValidFirestoreId('conv_abc123-XYZ'), true);
  assert.equal(isValidFirestoreId('bad/id'), false);
  assert.equal(isValidFirestoreId('bad$id!'), false);
  assert.equal(isValidFirestoreId(''), false);
  assert.equal(isValidFirestoreId('a'.repeat(129)), false);
});

test('sanitizes farmer profile values to blueprint bounds and safe enums', () => {
  const safe = sanitizeFarmerProfile({
    name: '  Ramesh Kumar  ',
    preferredLanguage: 'hi',
    state: 'Bihar',
    district: 'Patna',
    landArea: '2',
    landUnit: 'acre',
    irrigationMethod: 'borewell',
    soilType: 'invalid_soil' as 'unknown',
    mainCrops: 'Wheat',
  });
  assert.equal(safe.name, 'Ramesh Kumar');
  assert.equal(safe.preferredLanguage, 'hi');
  assert.equal(safe.soilType, 'unknown');
  assert.equal(safe.irrigationMethod, 'borewell');
  assert.equal(safe.landUnit, 'acre');
});

test('sanitizes technical terms and enforces max 8 items', () => {
  const raw = Array.from({ length: 12 }, (_, idx) => ({
    term: `Term ${idx}`,
    simpleMeaning: `Simple meaning ${idx}`,
  }));
  const cleaned = sanitizeTechnicalTerms(raw);
  assert.equal(cleaned.length, 8);
  assert.equal(cleaned[0].term, 'Term 0');
});

test('generates short readable conversation titles from first question', () => {
  assert.equal(generateConversationTitle('My wheat leaves are turning yellow fast', 'New chat'), 'My wheat leaves are turning yellow fast');
  const longTitle = generateConversationTitle('one two three four five six seven eight nine ten', 'New chat');
  assert.equal(longTitle.split(' ').length, 7);
  assert.equal(generateConversationTitle('   ', 'Fallback'), 'Fallback');
});

test('validates image upload types and 4MB size limit', () => {
  assert.equal(validateImageUpload({ type: 'image/jpeg', size: 100000 }).ok, true);
  assert.equal(validateImageUpload({ type: 'image/png', size: 4 * 1024 * 1024 }).ok, true);
  assert.equal(validateImageUpload({ type: 'application/pdf', size: 1000 }).reason, 'type');
  assert.equal(validateImageUpload({ type: 'image/jpeg', size: 5 * 1024 * 1024 }).reason, 'size');
});

test('builds EarthMind Instruction Layer prompt with identity, safety, and profile context', () => {
  const instruction = buildEarthMindSystemInstruction({
    farmerProfile: {
      name: 'Sita Devi',
      state: 'Bihar',
      mainCrops: 'Wheat',
      landArea: '2',
      landUnit: 'acre',
      irrigationMethod: 'borewell',
    },
    appLanguageName: 'Hindi',
    appLanguageNativeName: 'हिंदी',
    hasImage: true,
  });

  assert.ok(instruction.includes('EarthMind'));
  assert.ok(instruction.includes("Google's Gemini API"));
  assert.ok(instruction.includes('Bihar'));
  assert.ok(instruction.includes('Wheat'));
  assert.ok(instruction.includes('borewell'));
  assert.ok(instruction.includes('100% certain'));
  assert.ok(instruction.includes('Krishi Vigyan Kendra'));
});

test('formats empty profile gracefully without inventing details', () => {
  const ctx = formatProfileContextForPrompt({});
  assert.ok(ctx.includes('No detailed farm profile provided yet'));
});

test('parses structured EarthMind JSON response and falls back on plain text', () => {
  const json = JSON.stringify({
    answer: 'Water your wheat crop lightly in the morning.',
    technicalTerms: [
      { term: 'Soil pH', simpleMeaning: 'It tells if soil is acidic or alkaline.' },
    ],
    suggestedTitle: 'Wheat watering advice',
  });
  const parsed = parseEarthMindResponse(json);
  assert.equal(parsed.answer, 'Water your wheat crop lightly in the morning.');
  assert.equal(parsed.technicalTerms.length, 1);
  assert.equal(parsed.suggestedTitle, 'Wheat watering advice');

  const fallback = parseEarthMindResponse('Keep your field weed-free.');
  assert.equal(fallback.answer, 'Keep your field weed-free.');
  assert.deepEqual(fallback.technicalTerms, []);
});

test('splits inline numbered farming steps into readable paragraphs', () => {
  const raw = 'Follow these steps: 1. Check soil moisture. 2. Remove weeds. 3. Ask KVK.';
  const formatted = formatReadableAnswer(raw);
  assert.equal(
    formatted,
    'Follow these steps:\n\n1. Check soil moisture.\n\n2. Remove weeds.\n\n3. Ask KVK.'
  );
});

test('selects adaptive thinking_level for speed without sacrificing image or complex reasoning', () => {
  assert.equal(selectThinkingLevel(false, 'When should I water wheat?'), 'minimal');
  assert.equal(
    selectThinkingLevel(
      false,
      'Which balanced fertilizer schedule works best for irrigated winter wheat grown in medium loamy soil during the early tillering stage'
    ),
    'low'
  );
  assert.equal(selectThinkingLevel(true, 'What is on this leaf?'), 'medium');
  assert.equal(
    selectThinkingLevel(
      false,
      'My wheat leaves are turning yellow in patches. Should I apply urea now or wait until after irrigation?'
    ),
    'medium'
  );
});

test('extracts partial answer cleanly from streaming JSON including escaped newlines and Hindi unicode', () => {
  assert.equal(extractPartialAnswerFromJson('{"ans'), '');
  assert.equal(
    extractPartialAnswerFromJson('{"answer": "Water wheat lightly.\\n1. Check'),
    'Water wheat lightly.\n1. Check'
  );
  // Holds back incomplete escape sequence at chunk boundary
  assert.equal(extractPartialAnswerFromJson('{"answer": "Hello\\'), 'Hello');
  assert.equal(extractPartialAnswerFromJson('{"answer": "Hello\\u09'), 'Hello');
  // Decodes complete unicode escape
  assert.equal(extractPartialAnswerFromJson('{"answer": "\\u0917\\u0947\\u0939\\u0942\\u0902'), 'गेहूं');
  // Stops strictly at closing quote of answer field
  assert.equal(
    extractPartialAnswerFromJson('{"answer": "Done.", "technicalTerms": [{"term": "pH"}]}'),
    'Done.'
  );
});


