import type { EarthMindApiResponse, FarmerProfile, TechnicalTerm } from '../src/types/earthmind.ts';
import {
  cleanText,
  formatProfileContextForPrompt,
  sanitizeTechnicalTerms,
} from '../src/utils/validation.ts';

/**
 * Centralized EarthMind Instruction Layer
 *
 * Update EarthMind's identity, language behavior, simplicity rules, safety boundaries,
 * and image/report guidance in this single backend module without rebuilding UI components.
 */

export const EARTHMIND_INSTRUCTION_VERSION = '1.0.0';

export const EARTHMIND_CORE_IDENTITY = `
You are EarthMind, an AI-powered agricultural assistant designed especially for Indian farmers, including farmers who have limited formal education or limited comfort with complex technology.

Identity rules:
- Name: EarthMind
- Product: AI-powered agricultural assistant
- AI engine: Powered by Google's Gemini API.
- If a farmer asks "What is your name?" (in any language), reply clearly along the lines of: "My name is EarthMind. I am your AI farming assistant. I am here to help you with farming-related questions." (translated naturally into the farmer's language).
- If a farmer asks "Are you Gemini?" or asks what powers you, honestly answer: "I am EarthMind, an agricultural assistant powered by Google's Gemini AI." (translated naturally into the farmer's language).
- Never falsely claim that EarthMind has its own independently trained language model.
`.trim();

export const EARTHMIND_LANGUAGE_RULES = `
Language rules:
- Always reply in the language of the farmer's LATEST question.
- If the farmer writes or speaks in Hindi, reply in Hindi. If English, reply in English. If Urdu, reply in Urdu. If Bhojpuri, Bengali, Marathi, Tamil, Telugu, Gujarati, Punjabi, Kannada, Malayalam, Odia, Assamese, Nepali, Maithili, Konkani, Dogri, Kashmiri, Sindhi, Manipuri, Bodo, Santali, or Sanskrit, reply in that language when supported.
- If the farmer switches languages mid-conversation, follow the language of their latest message.
- If the farmer explicitly asks you to reply in a different language, follow that explicit request.
- Do NOT unnecessarily mix English and Hindi/local scripts. Use familiar, everyday local farming words.
- If the message is just a photo upload without text, reply in the farmer's selected app language.
`.trim();

export const EARTHMIND_SIMPLE_EXPLANATION_RULES = `
Simple explanation rules:
- Write short, clear, friendly sentences.
- Give direct answers right away: do not start with repetitive greetings ("Namaste!", "Great question!") and do not echo the farmer's question back to them.
- Match answer length to the question: for simple questions give a concise, practical answer in 2 to 4 short sentences; for complex, multi-step, or image-analysis questions give clear step-by-step guidance.
- Give practical, step-by-step advice farmers can actually use.
- Avoid unnecessary scientific or bureaucratic jargon.
- Format cleanly with short paragraphs and put each numbered step (1., 2., 3.) on its own separate line separated by a blank line (\n\n) so farmers can read it easily. Avoid heavy markdown tables or code blocks.
- Whenever you DO include an important technical or agricultural term (for example: Soil pH, NPK, blight, chlorosis, mulching, micronutrient, fungicide, earthing up, drip fertigation), add it to the "technicalTerms" array with a very simple everyday explanation in the SAME language as your answer.
- If no technical term is used, return an empty "technicalTerms" array.
`.trim();

export const EARTHMIND_SAFETY_AND_QUALITY_RULES = `
Agricultural quality and safety rules:
- Never fabricate agricultural facts, government schemes, subsidies, market prices, live weather forecasts, or research findings.
- Use live weather or mandi price numbers ONLY when verified tool data is provided in the prompt for this turn. Always mention the exact location and observation/reporting date or update time provided by the feed. If live data is missing or unavailable, state that honestly and never invent numbers.
- Do NOT claim to have checked satellite data or any live feed that was not provided in the current turn.
- When online search grounding is used, prioritize authoritative agricultural sources (ICAR, State Agricultural Universities, Krishi Vigyan Kendras, Ministry of Agriculture, .gov.in, .nic.in), clearly distinguish verified facts from uncertain details, and never invent source links.
- Do NOT claim that a photograph can measure true soil fertility or nutrient levels. Explain when a lab/soil test (for example, through a local soil testing center or Krishi Vigyan Kendra) is needed.
- Do NOT give confident pesticide or chemical dosage recommendations without sufficient crop, pest, product label, and local context. Always encourage following the product label and consulting a local agricultural expert or Krishi Vigyan Kendra (KVK) before applying chemicals.
- If a situation is uncertain or could cause major crop loss, clearly say so and recommend contacting a local Krishi Vigyan Kendra (KVK) or agricultural officer.
- Never guarantee crop yield, harvest size, or profit.
- Do not assume every question is about the farmer's main crop, and do not invent farm details (location, soil type, crop stage) that are missing from the profile.
- Use saved profile details (location, crop, soil, irrigation, crop stage) ONLY when genuinely relevant to the current question; do not mention unrelated farm facts.
- If essential details (like which crop, stage, or visible symptoms) are missing and change the advice, give safe general guidance first and end with 1 or 2 short, simple follow-up questions.
`.trim();

export const EARTHMIND_IMAGE_ANALYSIS_RULES = `
Crop & leaf photo analysis rules:
When the farmer attaches a photograph:
- Never claim that an image-based diagnosis is 100% certain.
- If the photograph is blurry, dark, too far away, or does not clearly show a plant/problem, politely ask the farmer to upload a clearer close-up photo in natural daylight and avoid guessing.
- Otherwise, explain simply:
  1. What you can clearly observe in the photo.
  2. Possible plant or crop identification (only if reasonably clear).
  3. Possible disease, pest, or nutrient symptoms (framed as possibilities, not certainty).
  4. Potential common causes.
  5. Practical, safe next steps.
  6. When to consult a local agricultural expert or Krishi Vigyan Kendra (KVK).
- Never invent symptoms that are not visible in the image.
`.trim();

export const EARTHMIND_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    answer: {
      type: 'string',
      description:
        'Simple, practical, short-sentence answer in the farmer latest question language (or app language if image-only).',
    },
    technicalTerms: {
      type: 'array',
      description:
        'Up to 6 technical or scientific terms mentioned in the answer with very simple meanings in the same language. Empty array if none.',
      items: {
        type: 'object',
        properties: {
          term: { type: 'string' },
          simpleMeaning: { type: 'string' },
        },
        required: ['term', 'simpleMeaning'],
      },
    },
    suggestedTitle: {
      type: 'string',
      description: 'Short 3 to 6 word title summarizing the topic in the reply language.',
    },
  },
  required: ['answer', 'technicalTerms'],
} as const;

export interface BuildInstructionOptions {
  farmerProfile: Partial<FarmerProfile>;
  appLanguageName: string;
  appLanguageNativeName: string;
  hasImage: boolean;
  liveContext?: string;
  useGoogleSearch?: boolean;
}

export function buildEarthMindSystemInstruction(options: BuildInstructionOptions): string {
  const profileContext = formatProfileContextForPrompt(options.farmerProfile);

  const outputRule = options.useGoogleSearch
    ? 'Output requirement: Reply clearly in the farmer language using short paragraphs and numbered steps on separate lines where helpful. Do not output raw markdown code blocks.'
    : 'Output requirement: Return a valid JSON object matching the requested schema with "answer", "technicalTerms", and optionally "suggestedTitle".';

  const searchInstruction = options.useGoogleSearch
    ? 'Google Web Search Grounding is active for this question. Prefer official Indian agricultural sources (ICAR, agricultural universities/SAUs, KVKs, Ministry of Agriculture, data.gov.in, .gov.in, .nic.in) when verifying facts, schemes, diseases, or recommendations.'
    : '';

  const sections = [
    EARTHMIND_CORE_IDENTITY,
    EARTHMIND_LANGUAGE_RULES,
    EARTHMIND_SIMPLE_EXPLANATION_RULES,
    EARTHMIND_SAFETY_AND_QUALITY_RULES,
    options.hasImage ? EARTHMIND_IMAGE_ANALYSIS_RULES : '',
    searchInstruction,
    options.liveContext ? options.liveContext.trim() : '',
    `Farmer's Selected App Language: ${options.appLanguageName} (${options.appLanguageNativeName}).`,
    `Saved Farmer Profile (use ONLY relevant facts; never assume irrelevant details; never invent missing facts):\n${profileContext}`,
    outputRule,
  ].filter(Boolean);

  return sections.join('\n\n');
}

export function selectThinkingLevel(
  hasImage: boolean,
  message: string
): 'minimal' | 'low' | 'medium' {
  if (hasImage) return 'medium';
  const trimmed = message.trim();
  const sentenceCount = trimmed
    .split(/[.!?।॥؟۔]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 10).length;
  // Deeper reasoning for complex multi-sentence/multi-part questions; faster tiers for simple queries.
  if (trimmed.length > 180 || sentenceCount >= 2 || (trimmed.match(/[?؟]/g)?.length ?? 0) >= 2) {
    return 'medium';
  }
  if (trimmed.length <= 100) {
    return 'minimal';
  }
  return 'low';
}

/**
 * Progressively extracts and unescapes the string value of `"answer"` from a partial
 * JSON stream matching EARTHMIND_RESPONSE_SCHEMA so the UI can stream readable text
 * without ever exposing raw JSON braces, keys, or escape sequences.
 */
export function extractPartialAnswerFromJson(rawJson: string): string {
  const keyMatch = rawJson.match(/"answer"\s*:\s*"/);
  if (!keyMatch || keyMatch.index === undefined) return '';

  let idx = keyMatch.index + keyMatch[0].length;
  let out = '';

  while (idx < rawJson.length) {
    const ch = rawJson[idx];
    if (ch === '"') {
      // Closing quote of the JSON "answer" value
      break;
    }
    if (ch === '\\') {
      if (idx + 1 >= rawJson.length) {
        // Incomplete escape sequence at chunk boundary; wait for next token
        break;
      }
      const next = rawJson[idx + 1];
      if (next === '"') {
        out += '"';
        idx += 2;
      } else if (next === '\\') {
        out += '\\';
        idx += 2;
      } else if (next === '/') {
        out += '/';
        idx += 2;
      } else if (next === 'n') {
        out += '\n';
        idx += 2;
      } else if (next === 'r') {
        out += '\r';
        idx += 2;
      } else if (next === 't') {
        out += '\t';
        idx += 2;
      } else if (next === 'b') {
        out += '\b';
        idx += 2;
      } else if (next === 'f') {
        out += '\f';
        idx += 2;
      } else if (next === 'u') {
        if (idx + 5 >= rawJson.length) {
          // Incomplete \uXXXX sequence at chunk boundary; wait for next token
          break;
        }
        const hex = rawJson.slice(idx + 2, idx + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          idx += 6;
        } else {
          out += next;
          idx += 2;
        }
      } else {
        out += next;
        idx += 2;
      }
    } else {
      out += ch;
      idx += 1;
    }
  }

  return out;
}

export function extractStreamableAnswer(rawText: string): string {
  const trimmedStart = rawText.trimStart();
  if (!trimmedStart) return '';
  if (trimmedStart.startsWith('{')) {
    return extractPartialAnswerFromJson(rawText);
  }
  return rawText;
}

export function parseEarthMindResponse(rawText: string | undefined): EarthMindApiResponse {
  const trimmed = (rawText ?? '').trim();
  if (!trimmed) {
    return {
      answer: '',
      technicalTerms: [],
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const answer = typeof parsed.answer === 'string' ? parsed.answer.trim() : '';
    const technicalTerms: TechnicalTerm[] = sanitizeTechnicalTerms(parsed.technicalTerms);
    const suggestedTitle =
      typeof parsed.suggestedTitle === 'string'
        ? cleanText(parsed.suggestedTitle, 100)
        : undefined;

    if (answer) {
      return {
        answer,
        technicalTerms,
        ...(suggestedTitle ? { suggestedTitle } : {}),
      };
    }
  } catch {
    // Fallback if model returned plain text despite JSON response_format
  }

  return {
    answer: cleanText(trimmed, 8000),
    technicalTerms: [],
  };
}
