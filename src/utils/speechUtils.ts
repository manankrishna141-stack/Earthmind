/**
 * Pure speech processing utilities for EarthMind.
 * Handles continuous transcript merging/deduplication across restarts,
 * natural sentence chunking, text cleanup, browser voice ranking,
 * and controlled auto-restart scheduling.
 */

export interface BrowserVoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

export type FatalSpeechError =
  | 'not-allowed'
  | 'service-not-allowed'
  | 'language-not-supported'
  | 'audio-capture';

export const FATAL_SPEECH_ERRORS: readonly string[] = [
  'not-allowed',
  'service-not-allowed',
  'language-not-supported',
  'audio-capture',
];

function cleanSpaces(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeToken(token: string): string {
  return token
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]{}।॥،۔؟]+/g, '')
    .trim();
}

/**
 * Appends newly finalized speech to the existing finalized transcript buffer.
 * Guards against duplicate phrases or overlapping trailing words that browsers
 * (especially Android Chrome) often re-emit after an automatic session restart.
 */
export function mergeFinalTranscript(existing: string, incoming: string): string {
  const prev = cleanSpaces(existing);
  const next = cleanSpaces(incoming);

  if (!next) return prev;
  if (!prev) return next;

  const prevNorm = normalizeToken(prev);
  const nextNorm = normalizeToken(next);

  // If the new segment is already contained verbatim at the end of existing text, skip it.
  if (!nextNorm) return prev;
  if (prevNorm === nextNorm || prevNorm.endsWith(` ${nextNorm}`)) {
    return prev;
  }

  // If the browser re-emitted the entire existing transcript plus new words, keep the fuller version.
  if (nextNorm.startsWith(`${prevNorm} `) || (next.length > prev.length && nextNorm.startsWith(prevNorm))) {
    return next;
  }

  // Check word-level suffix/prefix overlap (up to 15 words) to avoid double words across restarts.
  const prevWords = prev.split(' ');
  const nextWords = next.split(' ');
  const maxOverlap = Math.min(15, prevWords.length, nextWords.length);

  for (let overlap = maxOverlap; overlap >= 1; overlap--) {
    const suffix = prevWords.slice(prevWords.length - overlap).map(normalizeToken);
    const prefix = nextWords.slice(0, overlap).map(normalizeToken);
    const matches = suffix.every((word, idx) => word.length > 0 && word === prefix[idx]);
    if (matches) {
      const remaining = nextWords.slice(overlap).join(' ').trim();
      return remaining ? `${prev} ${remaining}` : prev;
    }
  }

  return `${prev} ${next}`;
}

/**
 * Combines pre-existing typed input, all finalized session segments, and
 * optional live interim speech without discarding previously finalized text.
 */
export function composeTranscript(
  baseText: string,
  finalizedSessionText: string,
  interimText = ''
): string {
  const withFinal = mergeFinalTranscript(baseText, finalizedSessionText);
  const cleanInterim = cleanSpaces(interimText);
  if (!cleanInterim) return withFinal;
  return mergeFinalTranscript(withFinal, cleanInterim);
}

/**
 * Cleans visual markdown formatting while preserving all spoken meaning,
 * numbers, agricultural terms, and safety warnings verbatim.
 */
export function cleanTextForSpeech(text: string): string {
  if (!text) return '';
  return text
    .replace(/\r\n/g, '\n')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/[^\s।॥!?]+(?<![.,;)])/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-•*]\s+/gm, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s*\(\s*KVK\s*\)/gi, ' (KVK)')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Splits longer responses into natural sentence chunks so browser speech
 * synthesis stays smooth without excessive tiny pauses or OS length cutoffs.
 * Groups adjacent short sentences together up to `maxChunkChars` while keeping
 * sentence order, avoiding mid-word splits, and preserving decimal numbers.
 */
export function splitIntoSpeechChunks(text: string, maxChunkChars = 175): string[] {
  const cleaned = cleanTextForSpeech(text);
  if (!cleaned) return [];

  const paragraphs = cleaned
    .split(/\n{1,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];

  for (const para of paragraphs) {
    // Split on English, Hindi (Devanagari danda), and Urdu sentence terminators,
    // without breaking decimal numbers (e.g. 2.5) or numbered list prefixes (e.g. 1. ).
    const rawSentences = para
      .split(/(?<=[.!?।॥؟۔])\s+(?!\d)/)
      .map((s) => s.trim())
      .filter(Boolean);

    const units: string[] = [];
    for (const sentence of rawSentences) {
      if (sentence.length <= maxChunkChars) {
        units.push(sentence);
        continue;
      }

      // Break very long sentences gently along commas/semicolons so pauses feel natural.
      const clauses = sentence
        .split(/(?<=[,;،؛:])\s+/)
        .map((c) => c.trim())
        .filter(Boolean);

      let clauseBuffer = '';
      for (const clause of clauses) {
        if (!clauseBuffer) {
          clauseBuffer = clause;
        } else if (`${clauseBuffer} ${clause}`.length <= maxChunkChars) {
          clauseBuffer = `${clauseBuffer} ${clause}`;
        } else {
          units.push(clauseBuffer);
          clauseBuffer = clause;
        }
      }
      if (clauseBuffer) {
        // Guard against a single huge unpunctuated clause exceeding maxChunkChars
        if (clauseBuffer.length <= maxChunkChars) {
          units.push(clauseBuffer);
        } else {
          const words = clauseBuffer.split(/\s+/);
          let wordBuf = '';
          for (const word of words) {
            if (!wordBuf) {
              wordBuf = word;
            } else if (`${wordBuf} ${word}`.length <= maxChunkChars) {
              wordBuf = `${wordBuf} ${word}`;
            } else {
              units.push(wordBuf);
              wordBuf = word;
            }
          }
          if (wordBuf) units.push(wordBuf);
        }
      }
    }

    // Merge consecutive short sentences inside the same paragraph so speech flows naturally
    // without choppy start-stop pauses after every tiny sentence.
    let groupBuffer = '';
    for (const unit of units) {
      if (!groupBuffer) {
        groupBuffer = unit;
      } else if (`${groupBuffer} ${unit}`.length <= maxChunkChars) {
        groupBuffer = `${groupBuffer} ${unit}`;
      } else {
        chunks.push(groupBuffer);
        groupBuffer = unit;
      }
    }
    if (groupBuffer) {
      chunks.push(groupBuffer);
    }
  }

  return chunks;
}

/**
 * Calculates controlled exponential backoff delay before restarting speech recognition.
 */
export function computeRestartDelayMs(
  attempt: number,
  baseDelayMs = 250,
  maxDelayMs = 2000
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(maxDelayMs, Math.round(baseDelayMs * Math.pow(1.6, safeAttempt)));
}

/**
 * Determines whether speech recognition should automatically restart after `onend`.
 */
export function shouldAutoRestartRecognition(params: {
  userWantsRecording: boolean;
  fatalErrorOccurred: boolean;
  consecutiveRestarts: number;
  maxConsecutiveRestarts: number;
}): boolean {
  if (!params.userWantsRecording) return false;
  if (params.fatalErrorOccurred) return false;
  return params.consecutiveRestarts < params.maxConsecutiveRestarts;
}

/**
 * Scores a browser SpeechSynthesisVoice for naturalness and language match.
 * Higher score means better choice for the farmer's response language.
 */
export function scoreBrowserVoice(
  voice: BrowserVoiceLike,
  targetLangTag: string
): number {
  const target = targetLangTag.toLowerCase().replace('_', '-');
  const targetBase = target.split('-')[0] || '';
  const vLang = (voice.lang || '').toLowerCase().replace('_', '-');
  const vBase = vLang.split('-')[0] || '';
  const name = (voice.name || '').toLowerCase();

  let score = 0;

  if (vLang === target) {
    score += 100;
  } else if (vBase && vBase === targetBase) {
    score += 70;
    // Prefer Indian regional accent when target is Indian English/Hindi/Urdu/etc.
    if (target.endsWith('-in') && vLang.endsWith('-in')) {
      score += 20;
    }
  } else {
    return 0;
  }

  // Prefer neural / natural / enhanced voices over legacy robotic engines.
  if (
    name.includes('neural') ||
    name.includes('natural') ||
    name.includes('wavenet') ||
    name.includes('studio') ||
    name.includes('journey')
  ) {
    score += 50;
  }
  if (name.includes('online') || name.includes('hd')) score += 22;
  if (name.includes('google')) score += 30;
  if (name.includes('microsoft')) score += 24;
  if (name.includes('enhanced') || name.includes('premium') || name.includes('siri')) score += 22;

  // Strongly prefer natural-sounding female voices for a warm, human EarthMind persona.
  const isKnownFemaleVoice =
    name.includes('swara') ||
    name.includes('neerja') ||
    name.includes('lekha') ||
    name.includes('aditi') ||
    name.includes('raveena') ||
    name.includes('ananya') ||
    name.includes('shruti') ||
    name.includes('heera') ||
    name.includes('kalpana') ||
    name.includes('veena') ||
    name.includes('kajal') ||
    name.includes('priya') ||
    name.includes('kavya') ||
    name.includes('sangeeta') ||
    name.includes('neha') ||
    name.includes('pallavi') ||
    name.includes('tanvi') ||
    name.includes('vani') ||
    name.includes('sapna') ||
    name.includes('saira') ||
    name.includes('zoya') ||
    name.includes('aishwarya') ||
    name.includes('meera') ||
    name.includes('divya') ||
    name.includes('tara') ||
    name.includes('aria') ||
    name.includes('jenny') ||
    name.includes('sonia') ||
    name.includes('libby') ||
    name.includes('samantha') ||
    name.includes('karen') ||
    name.includes('zira') ||
    name.includes('victoria') ||
    name.includes('female') ||
    name.includes('woman') ||
    name.includes('google हिन्दी') ||
    name.includes('google hindi') ||
    name.includes('google বাংলা') ||
    name.includes('google தமிழ்') ||
    name.includes('google తెలుగు') ||
    name.includes('google मराठी') ||
    name.includes('google ગુજરાતી') ||
    name.includes('google ಕನ್ನಡ') ||
    name.includes('google മലയാളം') ||
    name.includes('google ਪੰਜਾਬੀ') ||
    name.includes('google اردو');

  const isKnownMaleVoice =
    !isKnownFemaleVoice &&
    (name.includes('madhur') ||
      name.includes('prabhat') ||
      name.includes('rishi') ||
      name.includes('hemant') ||
      name.includes('ravi') ||
      name.includes('neel') ||
      name.includes('arjun') ||
      name.includes('aarav') ||
      name.includes('kabir') ||
      name.includes('rohan') ||
      name.includes('david') ||
      name.includes('mark') ||
      name.includes('george') ||
      name.includes('daniel') ||
      name.includes('ryan') ||
      name.includes('guy') ||
      /\bmale\b/.test(name));

  if (isKnownFemaleVoice) {
    score += 38;
  } else if (isKnownMaleVoice) {
    score -= 18;
  }

  if (
    name.includes('espeak') ||
    name.includes('compact') ||
    name.includes('flite') ||
    name.includes('festival') ||
    name.includes('pico')
  ) {
    score -= 40;
  }
  if (voice.localService) score += 4;
  if (voice.default) score += 2;

  return score;
}

/**
 * Returns a comfortable, natural speaking rate tailored for the response language.
 * Indic scripts benefit from a slightly unhurried pace so syllables and farm terms stay crisp.
 */
export function getNaturalSpeechRate(langTag: string): number {
  const base = (langTag || '').toLowerCase().split(/[-_]/)[0];
  if (base === 'en') return 1.0;
  return 0.96;
}

/**
 * Selects the best matching browser voice for the given BCP-47 tag, or null if none match.
 */
export function selectBestBrowserVoice<T extends BrowserVoiceLike>(
  voices: readonly T[],
  targetLangTag: string
): T | null {
  let best: T | null = null;
  let bestScore = 0;

  for (const voice of voices) {
    const score = scoreBrowserVoice(voice, targetLangTag);
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }

  return best;
}

const DEVANAGARI_BROWSER_TAGS = new Set(['bho', 'mai', 'doi', 'kok', 'sa', 'ne', 'mr']);
const PERSO_ARABIC_BROWSER_TAGS = new Set(['ks', 'sd', 'ur']);

/**
 * Finds the closest installed regional browser voice when the exact target language
 * has no voice pack installed on the device.
 */
export function selectFallbackIndicVoice<T extends BrowserVoiceLike>(
  voices: readonly T[],
  targetLangTag: string
): T | null {
  const exact = selectBestBrowserVoice(voices, targetLangTag);
  if (exact) return exact;

  const base = (targetLangTag || '').toLowerCase().split(/[-_]/)[0];
  if (DEVANAGARI_BROWSER_TAGS.has(base)) {
    return selectBestBrowserVoice(voices, 'hi-IN') ?? selectBestBrowserVoice(voices, 'en-IN');
  }
  if (PERSO_ARABIC_BROWSER_TAGS.has(base)) {
    return (
      selectBestBrowserVoice(voices, 'ur-IN') ??
      selectBestBrowserVoice(voices, 'ur-PK') ??
      selectBestBrowserVoice(voices, 'hi-IN') ??
      selectBestBrowserVoice(voices, 'en-IN')
    );
  }
  return selectBestBrowserVoice(voices, 'hi-IN') ?? selectBestBrowserVoice(voices, 'en-IN');
}

/**
 * Returns true if the speech recognition error cannot be recovered via auto-restart.
 */
export function isFatalSpeechError(errorCode: string): boolean {
  return FATAL_SPEECH_ERRORS.includes(errorCode);
}
