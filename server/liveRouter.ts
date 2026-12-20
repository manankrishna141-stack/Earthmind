import type { FarmerProfile, SourceCitation } from '../src/types/earthmind.ts';
import { cleanText } from '../src/utils/validation.ts';

export interface RouteDecision {
  needsWeather: boolean;
  needsMandi: boolean;
  needsWebSearch: boolean;
  weatherLocationHint?: string;
}

const WEATHER_KEYWORDS_RX =
  /\b(weather|temperature|temp|rain|rainfall|rainy|forecast|humidity|wind|storm|thunderstorm|hail|hailstorm|heatwave|frost|fog|climate|monsoon)\b|मौसम|बारिश|बरसात|वर्षा|तापमान|गर्मी|सर्दी|पाला|कोहरा|हवा|आंधी|तूफान|ओले|नमी|موسم|بارش|درجہ حرارت|ہوا|آندھی|طوفان|نمی/i;

const MANDI_KEYWORDS_RX =
  /\b(mandi|mandis|bhav|bhaav|apmc|agmarknet|enam|e-nam|quintal|msp|market price|market rate|crop price|crop rate|selling price|price today|rate today)\b|मंडी|भाव|दाम|रेट|कीमत|क्विंटल|बाज़ार भाव|बाजार भाव|منڈی|بھاؤ|قیمت|نرخ|کوئنٹل/i;

const PRICE_ASK_WITH_CROP_RX =
  /\b(price|rate|cost)\b.*\b(wheat|rice|paddy|cotton|onion|potato|tomato|mustard|soybean|maize|chana|gram|arhar|tur|moong|urad|garlic|ginger|groundnut|sugarcane|bajra|jowar|chilli)\b|\b(wheat|rice|paddy|cotton|onion|potato|tomato|mustard|soybean|maize|chana|gram|arhar|tur|moong|urad|garlic|ginger|groundnut|sugarcane|bajra|jowar|chilli)\b.*\b(price|rate|bhav|mandi)\b/i;

const EXPLICIT_SEARCH_RX =
  /\b(search online|google search|check online|look up online|web search|latest news|recent news|2025|2026|new scheme|govt scheme|government scheme|subsidy|pm-kisan|pmfby|fasal bima|kcc|banned pesticide|official guideline|icar advisory|icmr|kvk)\b|ऑनलाइन खोज|वेब पर|सर्च करें|ताज़ा|नवीनतम|नई योजना|सरकारी योजना|सब्सिडी|पीएम किसान|फसल बीमा|آن لائن|تلاش|تازہ ترین|نئی اسکیم|سبسڈی/i;

const CURRENT_VERIFICATION_RX =
  /\b(latest|current|updated|recent|this year|new variety|new varieties|released variety|active ingredient|ban|banned)\b/i;

const SIMPLE_IDENTITY_OR_GREETING_RX =
  /^(hi|hello|hey|namaste|namaskar|salaam|salam|good morning|good afternoon|good evening|thanks|thank you|ok|okay|who are you|what is your name|are you gemini|तुम कौन हो|आपका नाम क्या है|नमस्ते|धन्यवाद)[!?. ]*$/i;

export function extractWeatherLocationFromMessage(message: string): string | undefined {
  const cleaned = cleanText(message, 400);
  if (!cleaned) return undefined;

  // Pattern: "weather in Karnal", "forecast for Pune, Maharashtra", "rain at Nilokheri"
  const patterns = [
    /\b(?:weather|forecast|temperature|rain|rainfall|humidity|wind)\s+(?:in|at|for|of|near|around)\s+([A-Za-z][A-Za-z\s,.-]{2,50}?)(?:\s+(?:today|tomorrow|this week|now|please)\b|[?.!]|$)/i,
    /\b(?:in|at|for|near)\s+([A-Za-z][A-Za-z\s,.-]{2,45}?)\s+(?:weather|forecast|temperature|rain|rainfall)\b/i,
    /(?:में|के लिए)\s*(?:मौसम|बारिश|तापमान)/i,
  ];

  for (let i = 0; i < 2; i++) {
    const match = cleaned.match(patterns[i]);
    if (match?.[1]) {
      const candidate = match[1]
        .replace(/\b(today|tomorrow|now|this week|please|my village|my farm|my area)\b/gi, '')
        .replace(/[,\s]+$/g, '')
        .trim();
      if (candidate.length >= 2) {
        return candidate;
      }
    }
  }

  // Hindi/Urdu pattern: "<Place> में मौसम" / "<Place> में आज मौसम" / "<Place> का तापमान"
  const hiMatch = cleaned.match(
    /([^\s,?!।]+)\s+(?:में|का|की)\s+(?:(?:आज|कल|अभी|इस\s+हफ्ते)\s+)*(?:मौसम|बारिश|बरसात|तापमान)/i
  );
  if (hiMatch?.[1]) {
    const loc = hiMatch[1].replace(/^(मेरे|मेरा|आज|कल|यहाँ|वहाँ)\s*/i, '').trim();
    if (loc.length >= 2 && !['मेरे', 'मेरा', 'आज', 'कल', 'गाँव', 'जिला', 'यहाँ'].includes(loc)) {
      return loc;
    }
  }

  return undefined;
}

export function classifyQueryRoute(options: {
  message: string;
  hasImage: boolean;
  farmerProfile: Partial<FarmerProfile>;
}): RouteDecision {
  const msg = cleanText(options.message, 1500);
  if (!msg || SIMPLE_IDENTITY_OR_GREETING_RX.test(msg)) {
    return {
      needsWeather: false,
      needsMandi: false,
      needsWebSearch: false,
    };
  }

  const needsWeather = WEATHER_KEYWORDS_RX.test(msg);
  const needsMandi = MANDI_KEYWORDS_RX.test(msg) || PRICE_ASK_WITH_CROP_RX.test(msg);

  // Trigger Google Search grounding only when genuinely needed:
  // explicit web search request, recent schemes/subsidies/regulations, current-year outbreaks/varieties,
  // or fallback if mandi/weather aren't covering an explicit current-info request.
  const hasExplicitSearchNeed =
    EXPLICIT_SEARCH_RX.test(msg) || CURRENT_VERIFICATION_RX.test(msg);

  // Avoid unnecessary search grounding on photo diagnosis unless user explicitly asks for online/latest scheme verification
  const needsWebSearch =
    hasExplicitSearchNeed && (!options.hasImage || EXPLICIT_SEARCH_RX.test(msg));

  const weatherLocationHint = needsWeather ? extractWeatherLocationFromMessage(msg) : undefined;

  return {
    needsWeather,
    needsMandi,
    needsWebSearch,
    ...(weatherLocationHint ? { weatherLocationHint } : {}),
  };
}

export function sanitizeSourceUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function deduplicateSources(items: SourceCitation[], maxCount = 6): SourceCitation[] {
  const seen = new Set<string>();
  const out: SourceCitation[] = [];
  for (const item of items) {
    if (out.length >= maxCount) break;
    const safeUrl = sanitizeSourceUrl(item?.url);
    if (!safeUrl || seen.has(safeUrl)) continue;
    seen.add(safeUrl);
    let safeTitle = cleanText(item?.title, 120);
    if (!safeTitle) {
      try {
        safeTitle = new URL(safeUrl).hostname.replace(/^www\./, '');
      } catch {
        safeTitle = safeUrl;
      }
    }
    out.push({ title: safeTitle, url: safeUrl });
  }
  return out;
}

/**
 * Extracts verified URL citations from Gemini Interactions API `outputs` array.
 */
export function extractCitationsFromInteractionOutputs(outputs: unknown): SourceCitation[] {
  if (!Array.isArray(outputs)) return [];
  const collected: SourceCitation[] = [];

  for (const step of outputs) {
    if (!step || typeof step !== 'object') continue;
    const obj = step as Record<string, unknown>;

    // Text blocks with url_citation annotations
    if (Array.isArray(obj.annotations)) {
      for (const ann of obj.annotations) {
        if (!ann || typeof ann !== 'object') continue;
        const a = ann as Record<string, unknown>;
        if (typeof a.url === 'string') {
          collected.push({
            title: typeof a.title === 'string' ? a.title : '',
            url: a.url,
          });
        }
      }
    }

    // google_search_result items (Interactions API search results step)
    if (obj.type === 'google_search_result' && Array.isArray(obj.result)) {
      for (const entry of obj.result) {
        if (!entry || typeof entry !== 'object') continue;
        const e = entry as Record<string, unknown>;
        if (typeof e.url === 'string') {
          collected.push({
            title: typeof e.title === 'string' ? e.title : '',
            url: e.url,
          });
        }
      }
    }
  }

  return deduplicateSources(collected);
}
