/**
 * Agricultural vocabulary support and conservative context-aware correction layer
 * for EarthMind Speech-to-Text.
 *
 * Rules:
 * - Never remove crop names or unfamiliar regional words.
 * - Never invent words that were never spoken.
 * - Only apply high-confidence, meaning-preserving corrections (e.g., EarthMind brand variants).
 */

export const EARTHMIND_BRAND = 'EarthMind';

export const AGRI_VOCABULARY_BY_LANG: Record<string, readonly string[]> = {
  hi: [
    'EarthMind',
    'गेहूं',
    'गेहूँ',
    'धान',
    'चावल',
    'मक्का',
    'आलू',
    'टमाटर',
    'सरसों',
    'गन्ना',
    'दलहन',
    'तिलहन',
    'सिंचाई',
    'उर्वरक',
    'खाद',
    'कीटनाशक',
    'मिट्टी',
    'जल निकासी',
    'फसल',
    'पौधे',
    'पत्तियां',
    'रोग',
    'कीट',
    'उपज',
    'बुवाई',
    'कटाई',
    'अंकुरण',
    'नमी',
    'जैविक खेती',
    'पीली',
    'जांच',
    'खेत',
  ],
  en: [
    'EarthMind',
    'wheat',
    'paddy',
    'rice',
    'maize',
    'potato',
    'tomato',
    'mustard',
    'sugarcane',
    'pulses',
    'oilseed',
    'irrigation',
    'fertilizer',
    'manure',
    'pesticide',
    'soil',
    'drainage',
    'crop',
    'plants',
    'leaves',
    'yellow spots',
    'disease',
    'pest',
    'yield',
    'sowing',
    'harvest',
    'germination',
    'moisture',
    'organic farming',
    'soil report',
    'KVK',
  ],
  ur: [
    'EarthMind',
    'گندم',
    'دھان',
    'چاول',
    'مکئی',
    'آلو',
    'ٹماٹر',
    'سرسوں',
    'گنا',
    'دالیں',
    'آبپاشی',
    'کھاد',
    'کیڑے مار دوا',
    'مٹی',
    'فصل',
    'پودے',
    'پتے',
    'بیماری',
    'کیڑے',
    'پیداوار',
    'بوائی',
    'کٹائی',
    'نمی',
  ],
  bn: ['EarthMind', 'গম', 'ধান', 'চাল', 'ভুট্টা', 'আলু', 'টমেটো', 'সরিষা', 'আখ', 'সেচ', 'সার', 'কীটনাশক', 'মাটি', 'ফসল', 'পাতা', 'রোগ', 'পোকা', 'ফলন'],
  gu: ['EarthMind', 'ઘઉં', 'ડાંગર', 'ચોખા', 'મકાઈ', 'બટાકા', 'ટામેટા', 'રાઈ', 'શેરડી', 'સિંચાઈ', 'ખાતર', 'જંતુનાશક', 'માટી', 'પાક', 'પાંદડા', 'રોગ', 'જીવાત'],
  mr: ['EarthMind', 'गहू', 'भात', 'तांदूळ', 'मका', 'बटाटा', 'टोमॅटो', 'मोहरी', 'ऊस', 'सिंचन', 'खत', 'कीटकनाशक', 'माती', 'पीक', 'पाने', 'रोग', 'कीड'],
  pa: ['EarthMind', 'ਕਣਕ', 'ਝੋਨਾ', 'ਚਾਵਲ', 'ਮੱਕੀ', 'ਆਲੂ', 'ਟਮਾਟਰ', 'ਸਰ੍ਹੋਂ', 'ਗੰਨਾ', 'ਸਿੰਚਾਈ', 'ਖਾਦ', 'ਕੀਟਨਾਸ਼ਕ', 'ਮਿੱਟੀ', 'ਫਸਲ', 'ਪੱਤੇ', 'ਰੋਗ', 'ਕੀੜੇ'],
  ta: ['EarthMind', 'கோதுமை', 'நெல்', 'அரிசி', 'மக்காச்சோளம்', 'உருளைக்கிழங்கு', 'தக்காளி', 'கடுகு', 'கரும்பு', 'பாசனம்', 'உரம்', 'பூச்சிக்கொல்லி', 'மண்', 'பயிர்', 'இலைகள்', 'நோய்'],
  te: ['EarthMind', 'గోధుమ', 'వరి', 'బియ్యం', 'మొక్కజొన్న', 'బంగాళాదుంప', 'టమాటా', 'ఆవాలు', 'చెరుకు', 'నీటిపారుదల', 'ఎరువు', 'పురుగుమందు', 'నేల', 'పంట', 'ఆకులు', 'తెగులు'],
  kn: ['EarthMind', 'ಗೋಧಿ', 'ಭತ್ತ', 'ಅಕ್ಕಿ', 'ಮೆಕ್ಕೆಜೋಳ', 'ಆಲೂಗಡ್ಡೆ', 'ಟೊಮೆಟೊ', 'ಸಾಸಿವೆ', 'ಕಬ್ಬು', 'ನೀರಾವರಿ', 'ಗೊಬ್ಬರ', 'ಕೀಟನಾಶಕ', 'ಮಣ್ಣು', 'ಬೆಳೆ', 'ಎಲೆಗಳು', 'ರೋಗ'],
  ml: ['EarthMind', 'ഗോതമ്പ്', 'നെല്ല്', 'അരി', 'ചോളം', 'ഉരുളക്കിഴങ്ങ്', 'തക്കാളി', 'കടുക്', 'കരിമ്പ്', 'ജലസേചനം', 'വളം', 'കീടനാശിനി', 'മണ്ണ്', 'വിള', 'ഇലകൾ', 'രോഗം'],
  or: ['EarthMind', 'ଗହମ', 'ଧାନ', 'ଚାଉଳ', 'ମକା', 'ଆଳୁ', 'ଟମାଟୋ', 'ସୋରିଷ', 'ଆଖୁ', 'ଜଳସେଚନ', 'ସାର', 'କୀଟନାଶକ', 'ମାଟି', 'ଫସଲ', 'ପତ୍ର', 'ରୋଗ'],
  as: ['EarthMind', 'ঘেঁহু', 'ধান', 'চাউল', 'মাকৈ', 'আলু', 'বিলাহী', 'সৰিয়হ', 'কুঁহিয়াৰ', 'জলসিঞ্চন', 'সাৰ', 'কীটনাশক', 'মাটি', 'শস্য', 'পাত', 'ৰোগ'],
  ne: ['EarthMind', 'गहुँ', 'धान', 'चामल', 'मकै', 'आलु', 'गोलभेडा', 'तोरी', 'उखु', 'सिंचाइ', 'मल', 'विषादी', 'माटो', 'बाली', 'पात', 'रोग', 'कीरा'],
};

const EARTHMIND_LATIN_VARIANT_RE =
  /\b(?:earth\s*[-]?\s*m(?:i|y|a)n(?:d|e)|ear(?:th)?\s*mine|hair\s*[-]?\s*mind|hearth\s*[-]?\s*mind|air\s*[-]?\s*mind|arth\s*[-]?\s*mind|aarth\s*[-]?\s*mind|art\s*[-]?\s*mind|earn\s*[-]?\s*mind)\b/gi;

// Devanagari and Urdu phonetic renderings of "EarthMind" observed from STT engines.
const EARTHMIND_INDIC_VARIANTS: readonly string[] = [
  'अर्थमाइंड',
  'अर्थ माइंड',
  'अर्थमाइंद',
  'अर्थ माइंद',
  'अर्थमाइन',
  'अर्थ माइन',
  'अर्थमायिंड',
  'अर्थमाईंड',
  'अर्थ माईंड',
  'हियरमाइंड',
  'हियर माइंड',
  'हेयरमाइंड',
  'हेयर माइंड',
  'एयरमाइंड',
  'एयर माइंड',
  'ایرتھ مائنڈ',
  'ارتھ مائنڈ',
  'ایرتھ مائینڈ',
  'ہیرمائنڈ',
  'ہیر مائنڈ',
];

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Returns language-specific agricultural vocabulary hints for multilingual speech-to-text.
 * Includes English mixed terms for Indian languages so code-switched phrases are recognized accurately.
 */
export function getAgriVocabularyHints(languageCode: string): string[] {
  const base = AGRI_VOCABULARY_BY_LANG[languageCode] ?? AGRI_VOCABULARY_BY_LANG.hi;
  if (languageCode === 'en') {
    return [...base];
  }
  const mixedEnglish = [
    'EarthMind',
    'crop',
    'soil',
    'yellow spots',
    'leaf',
    'water',
    'fertilizer',
    'pesticide',
    'KVK',
  ];
  return Array.from(new Set([...base, ...mixedEnglish]));
}

/**
 * Conservatively normalizes unmistakable misrecognitions of the product name "EarthMind".
 * Leaves ordinary farming words and unrelated text completely untouched.
 */
export function normalizeEarthMindBrand(text: string): string {
  if (!text) return '';

  let result = text.replace(EARTHMIND_LATIN_VARIANT_RE, EARTHMIND_BRAND);

  for (const variant of EARTHMIND_INDIC_VARIANTS) {
    if (result.includes(variant)) {
      const re = new RegExp(escapeRegExp(variant), 'g');
      result = result.replace(re, EARTHMIND_BRAND);
    }
  }

  return result;
}

/**
 * Applies lightweight, conservative post-recognition cleanup:
 * - Normalizes whitespace without dropping any words.
 * - Normalizes unmistakable EarthMind misrecognitions (e.g., "Hairmind", "Earthmine", "AirMind").
 * - Tidies stray spaces before sentence punctuation.
 * - Never removes crop names, regional words, or intentional repetition.
 */
export function applyConservativeAgriCorrection(text: string, _languageCode = 'hi'): string {
  const cleaned = normalizeWhitespace(text);
  if (!cleaned) return '';

  let result = normalizeEarthMindBrand(cleaned);
  // Tidy accidental space right before punctuation (e.g. "है ।" -> "है।")
  result = result.replace(/\s+([।॥,.;:!?؟۔])/g, '$1');
  // Preserve single space after sentence-ending punctuation when another word follows
  result = result.replace(/([।॥!?؟])([^\s।॥!?؟"')\]}])/g, '$1 $2');

  return result.trim();
}

export interface RecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

/**
 * Scores Web Speech API alternative hypotheses when fallback browser STT runs.
 * Prefers hypotheses that recognize EarthMind or agricultural terms and avoids
 * dropping words (e.g., choosing "मैं गेहूं की फसल उगा रहा हूँ" over "मैं फसल उगा रहा हूँ").
 */
export function chooseBestRecognitionAlternative(
  alternatives: readonly RecognitionAlternativeLike[],
  languageCode: string
): string {
  const valid = alternatives
    .map((alt) => ({
      transcript: normalizeWhitespace(alt.transcript ?? ''),
      confidence: typeof alt.confidence === 'number' && alt.confidence > 0 ? alt.confidence : 0,
    }))
    .filter((alt) => alt.transcript.length > 0);

  if (valid.length === 0) return '';
  if (valid.length === 1) return valid[0].transcript;

  const vocab = getAgriVocabularyHints(languageCode).map((w) => w.toLowerCase());
  const firstWordCount = valid[0].transcript.split(' ').length;

  let best = valid[0].transcript;
  let bestScore = -Infinity;

  for (let i = 0; i < valid.length; i++) {
    const alt = valid[i];
    const lower = alt.transcript.toLowerCase();
    const wordCount = alt.transcript.split(' ').length;

    let score = alt.confidence * 20;
    // Slight prior for the recognizer's own top-ranked hypothesis when tied
    score += Math.max(0, 3 - i);

    // Reward agricultural vocabulary matches and exact EarthMind recognition
    let vocabHits = 0;
    for (const term of vocab) {
      if (term.length >= 2 && lower.includes(term)) {
        vocabHits += 1;
        score += term === 'earthmind' ? 12 : 4;
      }
    }

    // Penalize hypotheses matching obvious EarthMind misrecognitions when another matches EarthMind
    if (EARTHMIND_LATIN_VARIANT_RE.test(alt.transcript)) {
      score -= 2;
    }
    EARTHMIND_LATIN_VARIANT_RE.lastIndex = 0;

    // Gentle bonus for fuller non-truncated sentences (e.g., preserving "गेहूं")
    if (wordCount > firstWordCount && wordCount <= firstWordCount + 4) {
      score += 3 + (vocabHits > 0 ? 3 : 0);
    }

    if (score > bestScore) {
      bestScore = score;
      best = alt.transcript;
    }
  }

  return best;
}

/**
 * Normalizes audio MIME types (stripping codec parameters like `;codecs=opus`)
 * and checks whether the format is allowed for server transcription.
 */
export const ALLOWED_AUDIO_MIME_TYPES = [
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/aac',
  'audio/flac',
] as const;

export type AllowedAudioMime = (typeof ALLOWED_AUDIO_MIME_TYPES)[number];

export function normalizeAudioMimeType(rawMime: string): AllowedAudioMime | null {
  if (!rawMime || typeof rawMime !== 'string') return null;
  const base = rawMime.split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if ((ALLOWED_AUDIO_MIME_TYPES as readonly string[]).includes(base)) {
    return base as AllowedAudioMime;
  }
  return null;
}

/**
 * Maps an app language code to a clear English script/language instruction hint
 * for multilingual transcription. Never falls back Indian languages to Hindi or English.
 */
export function getTranscriptionPrompt(params: {
  languageCode: string;
  englishName: string;
  nativeName: string;
  sttLocale: string;
}): string {
  const hints = getAgriVocabularyHints(params.languageCode).slice(0, 32).join(', ');
  const isHindiOrMixed = params.languageCode === 'hi' || params.languageCode === 'bho' || params.languageCode === 'mai' || params.languageCode === 'mr' || params.languageCode === 'ne' || params.languageCode === 'doi' || params.languageCode === 'kok' || params.languageCode === 'sa';

  const scriptInstruction =
    params.languageCode === 'en'
      ? 'Write the transcript in clear English (Indian English context).'
      : isHindiOrMixed
        ? `Transcribe strictly in ${params.englishName} (${params.nativeName}, locale ${params.sttLocale}) using Devanagari script. If the speaker clearly says common English words (like crop, yellow spots, report, fertilizer) or the product name "EarthMind", write "EarthMind" in exact Latin spelling and keep short spoken English technical words naturally readable.`
        : `Transcribe strictly in ${params.englishName} (${params.nativeName}, locale ${params.sttLocale}) using its native script. If the speaker says "EarthMind", write "EarthMind" in exact Latin spelling. Do not translate into Hindi or English.`;

  return [
    'Transcribe this farmer\'s spoken agricultural question verbatim. Capture EVERY spoken word including crop names, short words, and complete sentences.',
    scriptInstruction,
    'Do NOT summarize, do NOT answer the question, do NOT invent words that were not spoken, and do NOT omit crop names.',
    `Helpful farming vocabulary (use only if actually spoken): ${hints}.`,
    'Output ONLY the exact transcript text.',
  ].join(' ');
}
