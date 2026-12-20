import type { FarmerProfile, SourceCitation } from '../src/types/earthmind.ts';
import type {
  MandiDashboardResponse,
  MandiLiveSummary,
  MandiTrendPoint,
  MandiTrendStats,
} from '../src/types/liveData.ts';
import { cleanText } from '../src/utils/validation.ts';

export interface MandiPriceRecord {
  state: string;
  district: string;
  market: string;
  commodity: string;
  variety: string;
  grade: string;
  arrivalDate: string;
  minPrice: number | null;
  maxPrice: number | null;
  modalPrice: number | null;
  unit: string;
}

export interface MandiQueryResult {
  status: 'ok' | 'missing_api_key' | 'no_records' | 'commodity_missing' | 'unavailable';
  requestedCommodity: string;
  matchedCommodities: string[];
  state?: string;
  district?: string;
  market?: string;
  variety?: string;
  usedProfileLocation: boolean;
  records: MandiPriceRecord[];
  todayIstDate: string;
  hasTodayRecords: boolean;
  latestArrivalDate?: string;
  fetchedAtIso: string;
  fromCache?: boolean;
  sources: SourceCitation[];
  reason?: string;
}

const DATA_GOV_MANDI_URL =
  'https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070';
const MANDI_TIMEOUT_MS = 8500;
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 120;

interface CachedMandiEntry {
  expiresAtMs: number;
  result: MandiQueryResult;
}

const mandiCache = new Map<string, CachedMandiEntry>();

interface CommodityMapping {
  canonical: string[];
  aliases: string[];
}

/**
 * Multilingual Indian crop name mapping (English, Hindi, Hinglish, Urdu, Punjabi, Marathi, etc.)
 * mapped to official AGMARKNET commodity names used on data.gov.in.
 */
export const MANDI_COMMODITY_DICTIONARY: readonly CommodityMapping[] = [
  {
    canonical: ['Wheat'],
    aliases: ['wheat', 'gehu', 'gehun', 'kanak', 'gahu', 'godhi', 'गहू', 'गेहूं', 'गेहूँ', 'گندم', 'کڻڪ', 'ਕਣਕ', 'गोहूं'],
  },
  {
    canonical: ['Paddy(Dhan)(Common)', 'Paddy(Dhan)(Basmati)', 'Rice'],
    aliases: ['paddy', 'rice', 'dhan', 'dhaan', 'chawal', 'basmati', 'bhat', 'nel', 'धान', 'चावल', 'बासमती', 'دھان', 'چاول', 'ਝੋਨਾ', 'ਚਾਵਲ'],
  },
  {
    canonical: ['Cotton'],
    aliases: ['cotton', 'kapas', 'narma', 'rui', 'कपास', 'नरमा', 'रुई', 'کپاس', 'نرما', 'ਕਪਾਹ'],
  },
  {
    canonical: ['Sugarcane'],
    aliases: ['sugarcane', 'ganna', 'ikh', 'oos', 'गन्ना', 'ईख', 'ऊस', 'گنا', 'کماد'],
  },
  {
    canonical: ['Mustard'],
    aliases: ['mustard', 'sarson', 'sarso', 'rai', 'rayada', 'सरसों', 'सरसो', 'राई', 'سرسوں', 'ਸਰ੍ਹੋਂ'],
  },
  {
    canonical: ['Soyabean'],
    aliases: ['soybean', 'soyabean', 'soya', 'सोयाबीन', 'सोया', 'سویا بین'],
  },
  {
    canonical: ['Groundnut'],
    aliases: ['groundnut', 'peanut', 'moongfali', 'mungfali', 'singdana', 'shengdana', 'मूंगफली', 'मूँगफली', 'مونگ پھلی'],
  },
  {
    canonical: ['Potato'],
    aliases: ['potato', 'potatoes', 'alu', 'aloo', 'batata', 'आलू', 'آلو', 'ਆਲੂ'],
  },
  {
    canonical: ['Onion'],
    aliases: ['onion', 'onions', 'pyaz', 'pyaj', 'kanda', 'dungri', 'प्याज', 'प्याज़', 'कांदा', 'پیاز', 'ਪਿਆਜ਼'],
  },
  {
    canonical: ['Tomato'],
    aliases: ['tomato', 'tomatoes', 'tamatar', 'टमाटर', 'ٹماٹر', 'ਟਮਾਟਰ'],
  },
  {
    canonical: ['Maize'],
    aliases: ['maize', 'corn', 'makka', 'makki', 'bhutta', 'cholam', 'मक्का', 'मक्की', 'भुट्टा', 'مکئی', 'ਮੱਕੀ'],
  },
  {
    canonical: ['Green Chilli', 'Chilli Red'],
    aliases: ['chilli', 'chili', 'mirch', 'mirchi', 'hari mirch', 'lal mirch', 'मिर्च', 'हरी मिर्च', 'लाल मिर्च', 'مرچ'],
  },
  {
    canonical: ['Bengal Gram(Gram)(Whole)'],
    aliases: ['chana', 'gram', 'bengal gram', 'chickpea', 'harbara', 'चना', 'چنا', 'ਛੋਲੇ'],
  },
  {
    canonical: ['Arhar (Tur/Red Gram)(Whole)'],
    aliases: ['arhar', 'tur', 'toor', 'tuar', 'red gram', 'pigeon pea', 'अरहर', 'तूर', 'तुअर', 'ارہر'],
  },
  {
    canonical: ['Green Gram (Moong)(Whole)'],
    aliases: ['moong', 'mung', 'green gram', 'मूंग', 'मूँग', 'مونگ'],
  },
  {
    canonical: ['Black Gram (Urd Beans)(Whole)'],
    aliases: ['urad', 'urd', 'black gram', 'उड़द', 'उरद', 'ارد'],
  },
  {
    canonical: ['Lentil (Masur)(Whole)'],
    aliases: ['masoor', 'masur', 'lentil', 'मसूर', 'مسور'],
  },
  {
    canonical: ['Bajra(Pearl Millet/Cumbu)'],
    aliases: ['bajra', 'pearl millet', 'millet', 'कंबू', 'बाजरा', 'باجرہ', 'ਬਾਜਰਾ'],
  },
  {
    canonical: ['Jowar(Sorghum)'],
    aliases: ['jowar', 'sorghum', 'ज्वार', 'جوار'],
  },
  {
    canonical: ['Garlic'],
    aliases: ['garlic', 'lahsun', 'lehsun', 'lasun', 'लहसुन', 'لہسن', 'ਲਸਣ'],
  },
  {
    canonical: ['Ginger(Green)'],
    aliases: ['ginger', 'adrak', 'aale', 'अदरक', 'ادرک', 'ਅਦਰਕ'],
  },
  {
    canonical: ['Turmeric'],
    aliases: ['turmeric', 'haldi', 'हल्दी', 'ہلدی', 'ਹਲਦੀ'],
  },
  {
    canonical: ['Banana'],
    aliases: ['banana', 'kela', 'केला', 'کیلا'],
  },
  {
    canonical: ['Apple'],
    aliases: ['apple', 'seb', 'सेब', 'سیب'],
  },
  {
    canonical: ['Mango'],
    aliases: ['mango', 'aam', 'आम', 'آم'],
  },
  {
    canonical: ['Cauliflower'],
    aliases: ['cauliflower', 'phool gobhi', 'gobhi', 'gobi', 'फूलगोभी', 'गोभी', 'گوبھی'],
  },
  {
    canonical: ['Cabbage'],
    aliases: ['cabbage', 'patta gobhi', 'band gobhi', 'पत्तागोभी', 'बंदगोभी'],
  },
  {
    canonical: ['Brinjal'],
    aliases: ['brinjal', 'eggplant', 'baingan', 'baigan', 'बैंगन', 'بینگن'],
  },
  {
    canonical: ['Bhindi(Ladies Finger)'],
    aliases: ['bhindi', 'okra', 'ladies finger', 'ladyfinger', 'भिंडी', 'بھنڈی'],
  },
  {
    canonical: ['Peas Wet'],
    aliases: ['peas', 'matar', 'मटर', 'مٹر'],
  },
  {
    canonical: ['Lemon'],
    aliases: ['lemon', 'nimbu', 'नींबू', 'لیموں'],
  },
  {
    canonical: ['Barley (Jau)'],
    aliases: ['barley', 'jau', 'जौ', 'جو'],
  },
  {
    canonical: ['Gur(Jaggery)'],
    aliases: ['jaggery', 'gur', 'gud', 'गुड़', 'گڑ'],
  },
  {
    canonical: ['Coriander(Leaves)', 'Coriander seed'],
    aliases: ['coriander', 'dhania', 'dhaniya', 'धनिया', 'دھنیا'],
  },
  {
    canonical: ['Cumin Seed(Jeera)'],
    aliases: ['cumin', 'jeera', 'jira', 'जीरा', 'زیرہ'],
  },
];

const STATE_ALIASES: Record<string, string> = {
  ap: 'Andhra Pradesh',
  'andhra pradesh': 'Andhra Pradesh',
  arunachal: 'Arunachal Pradesh',
  'arunachal pradesh': 'Arunachal Pradesh',
  assam: 'Assam',
  bihar: 'Bihar',
  बिहार: 'Bihar',
  chhattisgarh: 'Chhattisgarh',
  cg: 'Chhattisgarh',
  छत्तीसगढ़: 'Chhattisgarh',
  delhi: 'NCT of Delhi',
  दिल्ली: 'NCT of Delhi',
  goa: 'Goa',
  gujarat: 'Gujarat',
  gj: 'Gujarat',
  गुजरात: 'Gujarat',
  haryana: 'Haryana',
  hr: 'Haryana',
  हरियाणा: 'Haryana',
  himachal: 'Himachal Pradesh',
  hp: 'Himachal Pradesh',
  'himachal pradesh': 'Himachal Pradesh',
  jharkhand: 'Jharkhand',
  jh: 'Jharkhand',
  झारखंड: 'Jharkhand',
  karnataka: 'Karnataka',
  ka: 'Karnataka',
  कर्नाटक: 'Karnataka',
  kerala: 'Kerala',
  kl: 'Kerala',
  केरल: 'Kerala',
  'madhya pradesh': 'Madhya Pradesh',
  mp: 'Madhya Pradesh',
  'मध्य प्रदेश': 'Madhya Pradesh',
  maharashtra: 'Maharashtra',
  mh: 'Maharashtra',
  महाराष्ट्र: 'Maharashtra',
  manipur: 'Manipur',
  meghalaya: 'Meghalaya',
  mizoram: 'Mizoram',
  nagaland: 'Nagaland',
  odisha: 'Odisha',
  orissa: 'Odisha',
  punjab: 'Punjab',
  pb: 'Punjab',
  पंजाब: 'Punjab',
  پنجاب: 'Punjab',
  rajasthan: 'Rajasthan',
  rj: 'Rajasthan',
  राजस्थान: 'Rajasthan',
  sikkim: 'Sikkim',
  'tamil nadu': 'Tamil Nadu',
  tn: 'Tamil Nadu',
  तमिलनाडु: 'Tamil Nadu',
  telangana: 'Telangana',
  ts: 'Telangana',
  तेलंगाना: 'Telangana',
  tripura: 'Tripura',
  'uttar pradesh': 'Uttar Pradesh',
  up: 'Uttar Pradesh',
  'उत्तर प्रदेश': 'Uttar Pradesh',
  uttarakhand: 'Uttarakhand',
  uk: 'Uttarakhand',
  उत्तराखंड: 'Uttarakhand',
  'west bengal': 'West Bengal',
  wb: 'West Bengal',
  bengal: 'West Bengal',
  'पश्चिम बंगाल': 'West Bengal',
  'jammu and kashmir': 'Jammu and Kashmir',
  jk: 'Jammu and Kashmir',
};

function getTodayIstString(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(new Date());
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  return `${d}/${m}/${y}`;
}

function parseIndianDateMs(dateStr: string): number {
  const trimmed = dateStr.trim();
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return Date.UTC(Number(y), Number(m) - 1, Number(d));
  }
  const iso = Date.parse(trimmed);
  return Number.isFinite(iso) ? iso : 0;
}

export function normalizeStateName(input: string | undefined): string {
  const cleaned = cleanText(input, 80);
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  return STATE_ALIASES[lower] ?? cleaned;
}

export function matchCommoditiesFromText(
  message: string,
  profile: Partial<FarmerProfile>
): { requested: string; canonicals: string[] } {
  const lower = message.toLowerCase();
  const matchedCanonical: string[] = [];
  let firstMatchedAlias = '';

  for (const entry of MANDI_COMMODITY_DICTIONARY) {
    for (const alias of entry.aliases) {
      const aliasLower = alias.toLowerCase();
      // ASCII word boundary match vs Unicode substring match
      const isAscii = /^[a-z0-9\s]+$/i.test(aliasLower);
      const matched = isAscii
        ? new RegExp(`\\b${aliasLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower)
        : lower.includes(aliasLower);
      if (matched) {
        if (!firstMatchedAlias) firstMatchedAlias = alias;
        for (const c of entry.canonical) {
          if (!matchedCanonical.includes(c)) matchedCanonical.push(c);
        }
        break;
      }
    }
  }

  if (matchedCanonical.length > 0) {
    return { requested: firstMatchedAlias, canonicals: matchedCanonical };
  }

  // Fallback to farmer's mainCrops only if the query asks generally ("my crop price", "nearby mandi bhav")
  const mainCrop = cleanText(profile.mainCrops, 120).split(',')[0]?.trim() ?? '';
  if (mainCrop) {
    const profileLower = mainCrop.toLowerCase();
    for (const entry of MANDI_COMMODITY_DICTIONARY) {
      if (entry.aliases.some((a) => profileLower.includes(a.toLowerCase()))) {
        return { requested: mainCrop, canonicals: [...entry.canonical] };
      }
    }
  }

  return { requested: '', canonicals: [] };
}

export function extractStateAndDistrictFromText(
  message: string,
  profile: Partial<FarmerProfile>
): {
  state: string;
  district: string;
  market: string;
  usedProfileLocation: boolean;
} {
  const lower = message.toLowerCase();
  let detectedState = '';

  // Match longer state aliases first to avoid matching "up" inside random words
  const sortedAliases = Object.keys(STATE_ALIASES).sort((a, b) => b.length - a.length);
  for (const alias of sortedAliases) {
    if (alias.length <= 2) {
      const rx = new RegExp(`\\b${alias}\\b`, 'i');
      if (rx.test(message)) {
        detectedState = STATE_ALIASES[alias];
        break;
      }
    } else if (lower.includes(alias)) {
      detectedState = STATE_ALIASES[alias];
      break;
    }
  }

  // Look for explicit "in <Place>", "at <Place>", "<Place> mandi", "<Place> मंडी"
  let explicitPlace = '';
  const placePatterns = [
    /\b(?:in|at|near|from)\s+([A-Za-z][A-Za-z\s-]{2,28}?)(?:\s+(?:mandi|market|district|state|today|price|rate|prices|rates)|\?|$|,)/i,
    /\b([A-Za-z][A-Za-z-]{2,24})\s+(?:mandi|apmc)\b/i,
  ];
  for (const pattern of placePatterns) {
    const m = message.match(pattern);
    if (m?.[1]) {
      const candidate = cleanText(m[1], 40);
      const lowerCand = candidate.toLowerCase();
      if (
        lowerCand &&
        !['today', 'current', 'latest', 'live', 'nearby', 'local', 'my'].includes(lowerCand) &&
        !STATE_ALIASES[lowerCand]
      ) {
        explicitPlace = candidate;
        break;
      }
    }
  }

  if (detectedState && explicitPlace) {
    const escapedState = detectedState.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    explicitPlace = cleanText(
      explicitPlace.replace(new RegExp(`(?:,\\s*|\\s+)${escapedState}$`, 'i'), ''),
      40
    );
  }

  if (detectedState || explicitPlace) {
    return {
      state: detectedState || (explicitPlace ? '' : normalizeStateName(profile.state)),
      district: explicitPlace,
      market: '',
      usedProfileLocation: false,
    };
  }

  const profState = normalizeStateName(profile.state);
  const profDistrict = cleanText(profile.district, 80);
  return {
    state: profState,
    district: profDistrict,
    market: '',
    usedProfileLocation: Boolean(profState || profDistrict),
  };
}

function getCache(key: string): MandiQueryResult | null {
  const entry = mandiCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAtMs) {
    mandiCache.delete(key);
    return null;
  }
  return { ...entry.result, fromCache: true };
}

function setCache(key: string, result: MandiQueryResult): void {
  if (mandiCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = mandiCache.keys().next().value;
    if (oldestKey) mandiCache.delete(oldestKey);
  }
  mandiCache.set(key, {
    expiresAtMs: Date.now() + CACHE_TTL_MS,
    result,
  });
}

async function fetchDataGovMandiRecords(params: {
  apiKey: string;
  commodity: string;
  state?: string;
  district?: string;
  market?: string;
  variety?: string;
}): Promise<MandiPriceRecord[]> {
  const query = new URLSearchParams({
    'api-key': params.apiKey,
    format: 'json',
    limit: '25',
  });
  query.set('filters[commodity]', params.commodity);
  if (params.state) query.set('filters[state]', params.state);
  if (params.district) query.set('filters[district]', params.district);
  if (params.market) query.set('filters[market]', params.market);
  if (params.variety) query.set('filters[variety]', params.variety);

  const url = `${DATA_GOV_MANDI_URL}?${query.toString()}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(MANDI_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`AGMARKNET API error ${res.status}: ${errText.slice(0, 120)}`);
  }

  const json = (await res.json()) as {
    records?: Array<Record<string, unknown>>;
    error?: string;
    message?: string;
  };

  if (json.error || (!Array.isArray(json.records) && json.message)) {
    throw new Error(json.error || json.message || 'AGMARKNET returned an invalid response');
  }

  const rawRecords = Array.isArray(json.records) ? json.records : [];
  const parsed: MandiPriceRecord[] = rawRecords.map((r) => ({
    state: cleanText(String(r.state ?? ''), 60),
    district: cleanText(String(r.district ?? ''), 60),
    market: cleanText(String(r.market ?? ''), 80),
    commodity: cleanText(String(r.commodity ?? params.commodity), 80),
    variety: cleanText(String(r.variety ?? ''), 60),
    grade: cleanText(String(r.grade ?? ''), 40),
    arrivalDate: cleanText(String(r.arrival_date ?? ''), 24),
    minPrice: Number.isFinite(Number(r.min_price)) ? Number(r.min_price) : null,
    maxPrice: Number.isFinite(Number(r.max_price)) ? Number(r.max_price) : null,
    modalPrice: Number.isFinite(Number(r.modal_price)) ? Number(r.modal_price) : null,
    unit: 'INR / Quintal',
  }));

  return parsed.sort((a, b) => parseIndianDateMs(b.arrivalDate) - parseIndianDateMs(a.arrivalDate));
}

export async function getLiveMandiPrices(options: {
  message: string;
  farmerProfile: Partial<FarmerProfile>;
  varietyHint?: string;
}): Promise<MandiQueryResult> {
  const fetchedAtIso = new Date().toISOString();
  const todayIstDate = getTodayIstString();
  const { requested, canonicals } = matchCommoditiesFromText(options.message, options.farmerProfile);
  const { state, district, market, usedProfileLocation } = extractStateAndDistrictFromText(
    options.message,
    options.farmerProfile
  );
  const variety = cleanText(options.varietyHint, 60);

  if (canonicals.length === 0) {
    return {
      status: 'commodity_missing',
      requestedCommodity: '',
      matchedCommodities: [],
      state,
      district,
      market,
      usedProfileLocation,
      records: [],
      todayIstDate,
      hasTodayRecords: false,
      fetchedAtIso,
      sources: [],
      reason: 'Could not identify which crop or commodity price the farmer is asking about.',
    };
  }

  const apiKey = (process.env.DATA_GOV_IN_API_KEY ?? '').trim();
  if (!apiKey) {
    return {
      status: 'missing_api_key',
      requestedCommodity: requested,
      matchedCommodities: canonicals,
      state,
      district,
      market,
      variety,
      usedProfileLocation,
      records: [],
      todayIstDate,
      hasTodayRecords: false,
      fetchedAtIso,
      sources: [],
      reason: 'DATA_GOV_IN_API_KEY is not configured on the server.',
    };
  }

  const cacheKey = JSON.stringify({
    canonicals,
    state,
    district,
    market,
    variety,
  }).toLowerCase();
  const cached = getCache(cacheKey);
  if (cached) return cached;

  try {
    let records: MandiPriceRecord[] = [];
    const primaryCommodity = canonicals[0];

    // 1. Exact filter attempt (commodity + optional state/district/market/variety)
    for (const commodityName of canonicals) {
      records = await fetchDataGovMandiRecords({
        apiKey,
        commodity: commodityName,
        state: state || undefined,
        district: district || undefined,
        market: market || undefined,
        variety: variety || undefined,
      });
      if (records.length > 0) break;
    }

    // 2. Fallback to state-level if district name differed or had no arrivals
    if (records.length === 0 && district && state) {
      for (const commodityName of canonicals) {
        records = await fetchDataGovMandiRecords({
          apiKey,
          commodity: commodityName,
          state,
        });
        if (records.length > 0) break;
      }
    }

    // 3. Fallback to national latest for the primary commodity if state also had zero arrivals
    if (records.length === 0 && (state || district)) {
      records = await fetchDataGovMandiRecords({
        apiKey,
        commodity: primaryCommodity,
      });
    }

    if (records.length === 0) {
      return {
        status: 'no_records',
        requestedCommodity: requested,
        matchedCommodities: canonicals,
        state,
        district,
        market,
        variety,
        usedProfileLocation,
        records: [],
        todayIstDate,
        hasTodayRecords: false,
        fetchedAtIso,
        sources: [],
        reason: 'AGMARKNET returned zero current daily records matching this crop/location.',
      };
    }

    const topRecords = records.slice(0, 8);
    const latestArrivalDate = topRecords[0]?.arrivalDate || '';
    const hasTodayRecords = topRecords.some((r) => r.arrivalDate === todayIstDate);

    const result: MandiQueryResult = {
      status: 'ok',
      requestedCommodity: requested,
      matchedCommodities: canonicals,
      state,
      district,
      market,
      variety,
      usedProfileLocation,
      records: topRecords,
      todayIstDate,
      hasTodayRecords,
      latestArrivalDate,
      fetchedAtIso,
      fromCache: false,
      sources: [
        {
          title: 'AGMARKNET / data.gov.in Daily Mandi Prices',
          url: 'https://data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi',
        },
        {
          title: 'Agmarknet Portal',
          url: 'https://agmarknet.gov.in/',
        },
      ],
    };

    setCache(cacheKey, result);
    return result;
  } catch (err) {
    return {
      status: 'unavailable',
      requestedCommodity: requested,
      matchedCommodities: canonicals,
      state,
      district,
      market,
      variety,
      usedProfileLocation,
      records: [],
      todayIstDate,
      hasTodayRecords: false,
      fetchedAtIso,
      sources: [],
      reason: err instanceof Error ? err.message : 'AGMARKNET API request failed.',
    };
  }
}

export function formatMandiContextForPrompt(mandi: MandiQueryResult): string {
  if (mandi.status === 'commodity_missing') {
    return [
      'LIVE MANDI TOOL STATUS: COMMODITY_MISSING',
      'Instruction: Politely ask the farmer which crop/commodity and which district/state mandi they want the current price for. Never invent mandi prices.',
    ].join('\n');
  }

  if (mandi.status === 'missing_api_key') {
    return [
      'LIVE MANDI TOOL STATUS: UNAVAILABLE_MISSING_API_KEY',
      `Requested Commodity: ${mandi.requestedCommodity || mandi.matchedCommodities.join(', ')}`,
      mandi.state || mandi.district
        ? `Target Location: ${[mandi.district, mandi.state].filter(Boolean).join(', ')}`
        : 'Target Location: Not specified',
      'Instruction: Clearly and honestly tell the farmer (in their language) that live daily mandi prices could not be retrieved right now because the live government AGMARKNET (data.gov.in) API feed key is not yet configured on the server. Tell them they can check official rates on agmarknet.gov.in or eNAM (enam.gov.in), and NEVER invent or guess any rupee prices.',
    ].join('\n');
  }

  if (mandi.status === 'no_records') {
    return [
      'LIVE MANDI TOOL STATUS: NO_RECORDS_FOUND',
      `Commodity: ${mandi.matchedCommodities.join(', ')}`,
      `Filters: ${[mandi.market, mandi.district, mandi.state].filter(Boolean).join(', ') || 'All India'}`,
      'Instruction: Honestly tell the farmer that no mandi price records were found right now for that crop and location on AGMARKNET, and suggest checking a nearby major mandi or trying again later. Never fabricate prices.',
    ].join('\n');
  }

  if (mandi.status === 'unavailable' || mandi.records.length === 0) {
    return [
      'LIVE MANDI TOOL STATUS: UNAVAILABLE',
      `Commodity: ${mandi.matchedCommodities.join(', ')}`,
      `Reason: ${mandi.reason || 'Mandi feed did not respond.'}`,
      'Instruction: Honestly tell the farmer that live mandi prices could not be retrieved right now and ask them to check agmarknet.gov.in or try again shortly. Never invent prices.',
    ].join('\n');
  }

  const rows = mandi.records.map(
    (r) =>
      `- Mandi: ${r.market}, ${r.district}, ${r.state} | Commodity: ${r.commodity}${r.variety ? ` (${r.variety})` : ''} | Min: Rs ${r.minPrice ?? 'N/A'}, Max: Rs ${r.maxPrice ?? 'N/A'}, Modal: Rs ${r.modalPrice ?? 'N/A'} per ${r.unit} | Reporting Date: ${r.arrivalDate}`
  );

  const lines = [
    'LIVE MANDI PRICE DATA (Verified AGMARKNET / data.gov.in feed):',
    `Today Date (IST): ${mandi.todayIstDate}`,
    `Requested Location: ${[mandi.district, mandi.state].filter(Boolean).join(', ') || 'Not specified'}${mandi.usedProfileLocation ? ' (from farmer profile)' : ''}`,
    `Latest Reporting Date in Results: ${mandi.latestArrivalDate || 'See records'} (${mandi.hasTodayRecords ? 'Includes today' : 'Note: NOT today — state exact arrival/reporting date'})`,
    'Verified Records:',
    ...rows,
    'Instruction: Present the exact verified prices (Min, Max, Modal in Rs/Quintal), mandi name, district/state, variety, and the EXACT reporting date clearly in the farmer language. If the requested district had no direct entries and nearby state markets are shown instead, explicitly state that. NEVER claim an older reporting date is today’s live price.',
  ];

  return lines.join('\n');
}

export const POPULAR_MANDI_CROPS: Array<{ key: string; commodity: string }> = [
  { key: 'wheat', commodity: 'Wheat' },
  { key: 'rice', commodity: 'Paddy(Dhan)(Common)' },
  { key: 'mustard', commodity: 'Mustard' },
  { key: 'cotton', commodity: 'Cotton' },
  { key: 'soybean', commodity: 'Soyabean' },
  { key: 'onion', commodity: 'Onion' },
  { key: 'potato', commodity: 'Potato' },
  { key: 'tomato', commodity: 'Tomato' },
  { key: 'maize', commodity: 'Maize' },
  { key: 'pulses', commodity: 'Bengal Gram(Gram)(Whole)' },
];

const CEDA_BASE_URL = 'https://agmarknet.ceda.ashoka.edu.in';
const CEDA_META_TTL_MS = 12 * 60 * 60 * 1000;
const CEDA_TREND_TTL_MS = 60 * 60 * 1000;

interface CedaStateItem {
  census_state_id: number;
  census_state_name: string;
}

interface CedaCommodityItem {
  commodity_id: number;
  commodity_disp_name: string;
}

let cedaStatesCache: { expiresAt: number; data: CedaStateItem[] } | null = null;
let cedaCommoditiesCache: { expiresAt: number; data: CedaCommodityItem[] } | null = null;
const cedaTrendCache = new Map<
  string,
  { expiresAt: number; points: MandiTrendPoint[]; stateName: string }
>();

async function getCedaMetadata(): Promise<{
  states: CedaStateItem[];
  commodities: CedaCommodityItem[];
}> {
  const now = Date.now();
  const needStates = !cedaStatesCache || now > cedaStatesCache.expiresAt;
  const needCommodities = !cedaCommoditiesCache || now > cedaCommoditiesCache.expiresAt;

  const [statesRes, cmdsRes] = await Promise.all([
    needStates
      ? fetch(`${CEDA_BASE_URL}/api/states`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(6000),
        })
      : Promise.resolve(null),
    needCommodities
      ? fetch(`${CEDA_BASE_URL}/api/commodities`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(6000),
        })
      : Promise.resolve(null),
  ]);

  if (statesRes && statesRes.ok) {
    const json = (await statesRes.json()) as { data?: CedaStateItem[] };
    if (Array.isArray(json.data)) {
      cedaStatesCache = { expiresAt: now + CEDA_META_TTL_MS, data: json.data };
    }
  }
  if (cmdsRes && cmdsRes.ok) {
    const json = (await cmdsRes.json()) as { data?: CedaCommodityItem[] };
    if (Array.isArray(json.data)) {
      cedaCommoditiesCache = { expiresAt: now + CEDA_META_TTL_MS, data: json.data };
    }
  }

  return {
    states: cedaStatesCache?.data ?? [],
    commodities: cedaCommoditiesCache?.data ?? [],
  };
}

function findBestCedaCommodity(
  commodities: CedaCommodityItem[],
  targets: string[]
): CedaCommodityItem | null {
  for (const target of targets) {
    const tLower = target.toLowerCase().replace(/\s+/g, '');
    const exact = commodities.find(
      (c) => c.commodity_disp_name.toLowerCase().replace(/\s+/g, '') === tLower
    );
    if (exact) return exact;
  }
  for (const target of targets) {
    const base = target.split('(')[0]?.trim().toLowerCase() ?? '';
    if (!base) continue;
    const partial = commodities.find((c) =>
      c.commodity_disp_name.toLowerCase().includes(base)
    );
    if (partial) return partial;
  }
  return null;
}

function findBestCedaState(
  states: CedaStateItem[],
  stateName: string
): CedaStateItem | null {
  if (!stateName) {
    // Default to All-India / major agricultural state fallback if omitted
    return (
      states.find((s) => s.census_state_name.toLowerCase().includes('uttar pradesh')) ??
      states[0] ??
      null
    );
  }
  const lower = stateName.toLowerCase().replace('&', 'and').trim();
  const exact = states.find(
    (s) => s.census_state_name.toLowerCase().replace('&', 'and').trim() === lower
  );
  if (exact) return exact;
  return (
    states.find((s) =>
      s.census_state_name.toLowerCase().replace('&', 'and').includes(lower)
    ) ?? null
  );
}

async function fetchCedaHistoricalTrend(
  canonicalCommodities: string[],
  stateName: string
): Promise<{ points: MandiTrendPoint[]; stateLabel: string }> {
  const cacheKey = `${canonicalCommodities[0] || ''}|${stateName}`.toLowerCase();
  const cached = cedaTrendCache.get(cacheKey);
  if (cached && Date.now() <= cached.expiresAt) {
    return { points: cached.points, stateLabel: cached.stateName };
  }

  try {
    const { states, commodities } = await getCedaMetadata();
    const cmd = findBestCedaCommodity(commodities, canonicalCommodities);
    const st = findBestCedaState(states, stateName);
    if (!cmd || !st) {
      return { points: [], stateLabel: stateName };
    }

    const res = await fetch(`${CEDA_BASE_URL}/api/prices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        state_id: st.census_state_id,
        commodity_id: cmd.commodity_id,
        district_id: 0,
        calculation_type: 'm',
        start_date: '2024-06-01',
        end_date: '2026-12-31',
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      return { points: [], stateLabel: st.census_state_name };
    }

    const json = (await res.json()) as {
      data?: Array<{ t?: string; p_min?: number; p_max?: number; p_modal?: number }>;
    };
    const rows = Array.isArray(json.data) ? json.data : [];
    const points: MandiTrendPoint[] = rows
      .filter(
        (r) =>
          typeof r.t === 'string' &&
          typeof r.p_modal === 'number' &&
          Number.isFinite(r.p_modal) &&
          r.p_modal > 0
      )
      .sort((a, b) => String(a.t).localeCompare(String(b.t)))
      .slice(-8)
      .map((r) => ({
        label: String(r.t),
        minPrice: Math.round(Number(r.p_min ?? r.p_modal)),
        maxPrice: Math.round(Number(r.p_max ?? r.p_modal)),
        modalPrice: Math.round(Number(r.p_modal)),
      }));

    if (cedaTrendCache.size >= 80) {
      const oldest = cedaTrendCache.keys().next().value;
      if (oldest) cedaTrendCache.delete(oldest);
    }
    cedaTrendCache.set(cacheKey, {
      expiresAt: Date.now() + CEDA_TREND_TTL_MS,
      points,
      stateName: st.census_state_name,
    });

    return { points, stateLabel: st.census_state_name };
  } catch {
    return { points: [], stateLabel: stateName };
  }
}

export function computeTrendStats(points: MandiTrendPoint[]): MandiTrendStats | undefined {
  if (points.length === 0) return undefined;
  const latest = points[points.length - 1];
  const prev = points.length >= 2 ? points[points.length - 2] : null;
  let changePct: number | null = null;
  let direction: 'up' | 'down' | 'flat' = 'flat';
  if (prev && prev.modalPrice > 0) {
    const rawPct = ((latest.modalPrice - prev.modalPrice) / prev.modalPrice) * 100;
    changePct = Math.round(rawPct * 10) / 10;
    if (changePct > 0.4) direction = 'up';
    else if (changePct < -0.4) direction = 'down';
  }
  const periodMin = Math.min(...points.map((p) => p.minPrice));
  const periodMax = Math.max(...points.map((p) => p.maxPrice));

  return {
    latestModal: latest.modalPrice,
    previousModal: prev ? prev.modalPrice : null,
    changePct,
    direction,
    periodMin,
    periodMax,
  };
}

function buildLiveSummary(records: MandiPriceRecord[]): MandiLiveSummary | undefined {
  const validModals = records
    .map((r) => r.modalPrice)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  if (validModals.length === 0) return undefined;

  const avgModalPrice = Math.round(
    validModals.reduce((sum, n) => sum + n, 0) / validModals.length
  );
  const mins = records
    .map((r) => r.minPrice ?? r.modalPrice)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const maxs = records
    .map((r) => r.maxPrice ?? r.modalPrice)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const uniqueMarkets = new Set(records.map((r) => `${r.market}|${r.district}`).filter(Boolean));

  return {
    avgModalPrice,
    minPrice: mins.length > 0 ? Math.min(...mins) : avgModalPrice,
    maxPrice: maxs.length > 0 ? Math.max(...maxs) : avgModalPrice,
    marketCount: uniqueMarkets.size || records.length,
  };
}

function buildLiveSeriesByDate(records: MandiPriceRecord[]): MandiTrendPoint[] {
  const byDate = new Map<string, { mins: number[]; maxs: number[]; modals: number[] }>();
  for (const r of records) {
    if (!r.arrivalDate || r.modalPrice === null) continue;
    const bucket = byDate.get(r.arrivalDate) ?? { mins: [], maxs: [], modals: [] };
    bucket.modals.push(r.modalPrice);
    if (r.minPrice !== null) bucket.mins.push(r.minPrice);
    if (r.maxPrice !== null) bucket.maxs.push(r.maxPrice);
    byDate.set(r.arrivalDate, bucket);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => parseIndianDateMs(a) - parseIndianDateMs(b))
    .map(([dateStr, b]) => {
      const avgModal = Math.round(b.modals.reduce((s, n) => s + n, 0) / b.modals.length);
      return {
        label: dateStr,
        minPrice: b.mins.length > 0 ? Math.min(...b.mins) : avgModal,
        maxPrice: b.maxs.length > 0 ? Math.max(...b.maxs) : avgModal,
        modalPrice: avgModal,
      };
    });
}

export async function getMandiDashboardData(options: {
  commodity?: string;
  state?: string;
  district?: string;
  market?: string;
}): Promise<MandiDashboardResponse> {
  const rawCommodity = cleanText(options.commodity, 80) || 'Wheat';
  const matched = matchCommoditiesFromText(rawCommodity, {});
  const canonicals = matched.canonicals.length > 0 ? matched.canonicals : [rawCommodity];
  const primaryCommodity = canonicals[0];
  const cleanState = normalizeStateName(options.state);
  const cleanDistrict = cleanText(options.district, 80);

  const locationPhrase = [cleanDistrict, cleanState].filter(Boolean).join(', ');
  const syntheticMsg = locationPhrase
    ? `${primaryCommodity} in ${locationPhrase}`
    : primaryCommodity;

  const [liveResult, cedaTrend] = await Promise.all([
    getLiveMandiPrices({
      message: syntheticMsg,
      farmerProfile: { state: cleanState, district: cleanDistrict },
    }),
    fetchCedaHistoricalTrend(canonicals, cleanState),
  ]);

  const liveSeries =
    liveResult.status === 'ok' ? buildLiveSeriesByDate(liveResult.records) : [];
  const useLiveTrend = liveSeries.length >= 2;
  const trendSeries = useLiveTrend ? liveSeries : cedaTrend.points;
  const trendSource = useLiveTrend
    ? 'live_agmarknet'
    : cedaTrend.points.length > 0
      ? 'ceda_agmarknet_archive'
      : 'none';

  const trendPeriodLabel =
    trendSeries.length >= 2
      ? `${trendSeries[0].label} – ${trendSeries[trendSeries.length - 1].label}`
      : trendSeries[0]?.label;

  const sources = [...liveResult.sources];
  if (trendSource === 'ceda_agmarknet_archive') {
    sources.push({
      title: 'CEDA Ashoka AGMARKNET Archive',
      url: 'https://agmarknet.ceda.ashoka.edu.in/',
    });
  }

  return {
    liveStatus:
      liveResult.status === 'commodity_missing' ? 'no_records' : liveResult.status,
    commodity: primaryCommodity,
    state: cleanState || liveResult.state || cedaTrend.stateLabel || '',
    district: cleanDistrict || liveResult.district || '',
    todayIstDate: liveResult.todayIstDate,
    latestArrivalDate: liveResult.latestArrivalDate,
    hasTodayRecords: liveResult.hasTodayRecords,
    records: liveResult.records,
    liveSummary: liveResult.status === 'ok' ? buildLiveSummary(liveResult.records) : undefined,
    trendSeries,
    trendSource,
    trendPeriodLabel,
    trendStats: computeTrendStats(trendSeries),
    popularCrops: POPULAR_MANDI_CROPS,
    fetchedAtIso: liveResult.fetchedAtIso,
    sources,
    reason: liveResult.reason,
  };
}

