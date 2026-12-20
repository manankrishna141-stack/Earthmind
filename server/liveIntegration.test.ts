import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEarthMindSystemInstruction,
  extractStreamableAnswer,
  parseEarthMindResponse,
} from './earthmindInstructions.ts';
import {
  classifyQueryRoute,
  deduplicateSources,
  extractCitationsFromInteractionOutputs,
  extractWeatherLocationFromMessage,
  sanitizeSourceUrl,
} from './liveRouter.ts';
import {
  computeTrendStats,
  extractStateAndDistrictFromText,
  formatMandiContextForPrompt,
  getLiveMandiPrices,
  getMandiDashboardData,
  matchCommoditiesFromText,
} from './mandiService.ts';
import {
  buildWeatherLocationCandidates,
  deriveWeatherWarnings,
  formatWeatherContextForPrompt,
  getLiveWeather,
} from './weatherService.ts';

test('liveRouter routes weather, mandi, web search, and simple chat cleanly', () => {
  assert.deepEqual(
    classifyQueryRoute({
      message: 'Namaste',
      hasImage: false,
      farmerProfile: {},
    }),
    { needsWeather: false, needsMandi: false, needsWebSearch: false }
  );

  assert.deepEqual(
    classifyQueryRoute({
      message: 'Why do tomato leaves turn yellow?',
      hasImage: false,
      farmerProfile: {},
    }),
    { needsWeather: false, needsMandi: false, needsWebSearch: false }
  );

  const weatherRoute = classifyQueryRoute({
    message: 'What is the weather forecast in Karnal tomorrow?',
    hasImage: false,
    farmerProfile: {},
  });
  assert.equal(weatherRoute.needsWeather, true);
  assert.equal(weatherRoute.needsMandi, false);
  assert.equal(weatherRoute.weatherLocationHint, 'Karnal');

  const hindiWeatherRoute = classifyQueryRoute({
    message: 'लखनऊ में आज मौसम कैसा रहेगा?',
    hasImage: false,
    farmerProfile: {},
  });
  assert.equal(hindiWeatherRoute.needsWeather, true);
  assert.equal(extractWeatherLocationFromMessage('लखनऊ में आज मौसम कैसा रहेगा?'), 'लखनऊ');

  const mandiRoute = classifyQueryRoute({
    message: 'आज गेहूँ का मंडी भाव क्या है?',
    hasImage: false,
    farmerProfile: { state: 'Punjab', district: 'Ludhiana' },
  });
  assert.equal(mandiRoute.needsMandi, true);

  const searchRoute = classifyQueryRoute({
    message: 'Check online for latest PM-KISAN scheme guidelines 2026',
    hasImage: false,
    farmerProfile: {},
  });
  assert.equal(searchRoute.needsWebSearch, true);
});

test('liveRouter sanitizes URLs and extracts grounded citations safely', () => {
  assert.equal(sanitizeSourceUrl('https://icar.org.in/advisory'), 'https://icar.org.in/advisory');
  assert.equal(sanitizeSourceUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeSourceUrl('data:text/html,<script>'), null);

  const citations = extractCitationsFromInteractionOutputs([
    {
      type: 'google_search_result',
      result: [
        { title: 'ICAR Wheat Advisory', url: 'https://icar.org.in/wheat' },
        { title: 'Bad JS URL', url: 'javascript:void(0)' },
      ],
    },
    {
      type: 'text',
      text: 'Verified advisory text.',
      annotations: [
        { type: 'url_citation', title: 'ICAR Wheat Advisory', url: 'https://icar.org.in/wheat' },
        { type: 'url_citation', title: 'Agmarknet', url: 'https://agmarknet.gov.in/' },
      ],
    },
  ]);

  assert.equal(citations.length, 2);
  assert.equal(citations[0].url, 'https://icar.org.in/wheat');
  assert.equal(citations[1].url, 'https://agmarknet.gov.in/');

  const deduped = deduplicateSources([
    { title: 'One', url: 'https://icar.org.in/' },
    { title: 'One Dup', url: 'https://icar.org.in/' },
  ]);
  assert.equal(deduped.length, 1);
});

test('mandiService matches Hindi, Urdu, Hinglish, and English crops & locations', () => {
  assert.deepEqual(matchCommoditiesFromText('आज सरसों का भाव क्या है?', {}).canonicals, ['Mustard']);
  assert.deepEqual(matchCommoditiesFromText('گندم کا منڈی ریٹ بتائیں', {}).canonicals, ['Wheat']);
  assert.deepEqual(matchCommoditiesFromText('aloo price in UP', {}).canonicals, ['Potato']);

  const loc = extractStateAndDistrictFromText('Wheat price in Karnal, Haryana', {});
  assert.equal(loc.state, 'Haryana');
  assert.equal(loc.district, 'Karnal');
  assert.equal(loc.usedProfileLocation, false);

  const profileFallback = extractStateAndDistrictFromText('nearby mandi rate for wheat', {
    state: 'Punjab',
    district: 'Patiala',
  });
  assert.equal(profileFallback.state, 'Punjab');
  assert.equal(profileFallback.district, 'Patiala');
  assert.equal(profileFallback.usedProfileLocation, true);
});

test('mandiService reports missing API key honestly and never fabricates prices', async () => {
  const prevKey = process.env.DATA_GOV_IN_API_KEY;
  delete process.env.DATA_GOV_IN_API_KEY;
  try {
    const result = await getLiveMandiPrices({
      message: 'Wheat mandi price in Karnal, Haryana',
      farmerProfile: {},
    });
    assert.equal(result.status, 'missing_api_key');
    assert.equal(result.records.length, 0);
    const ctx = formatMandiContextForPrompt(result);
    assert.match(ctx, /NEVER invent/i);
  } finally {
    if (prevKey !== undefined) process.env.DATA_GOV_IN_API_KEY = prevKey;
  }
});

test('weatherService returns location_missing when no location exists anywhere', async () => {
  const res = await getLiveWeather({
    farmerProfile: {},
  });
  assert.equal(res.status, 'location_missing');
  const ctx = formatWeatherContextForPrompt(res);
  assert.match(ctx, /LOCATION_MISSING/);
});

test('weatherService builds hierarchical candidates and threshold warnings accurately', () => {
  const candidates = buildWeatherLocationCandidates(undefined, {
    village: 'Nilokheri',
    district: 'Karnal',
    state: 'Haryana',
  });
  assert.equal(candidates.usedProfileLocation, true);
  assert.equal(candidates.candidates[0], 'Nilokheri, Karnal, Haryana');

  const warnings = deriveWeatherWarnings(
    {
      temperatureC: 42,
      feelsLikeC: 44,
      humidityPct: 25,
      precipitationMm: 0,
      rainMm: 0,
      windSpeedKmh: 45,
      windGustsKmh: 55,
      weatherCode: 0,
      condition: 'Clear sky',
    },
    []
  );
  assert.ok(warnings.some((w) => w.includes('heat stress')));
  assert.ok(warnings.some((w) => w.includes('Strong winds')));
});

test('weatherService fetches live weather from Open-Meteo for Karnal', async () => {
  const res = await getLiveWeather({
    explicitLocation: 'Karnal',
    farmerProfile: { state: 'Haryana' },
  });
  assert.equal(res.status, 'ok');
  assert.ok(typeof res.current?.temperatureC === 'number');
  assert.ok(Boolean(res.observationTime));
  assert.ok(Array.isArray(res.daily) && res.daily.length >= 3);
  assert.equal(res.sources[0]?.url, 'https://open-meteo.com/en/docs');

  // Second call should hit 10-min cache cleanly with same observationTime
  const cached = await getLiveWeather({
    explicitLocation: 'Karnal',
    farmerProfile: { state: 'Haryana' },
  });
  assert.equal(cached.status, 'ok');
  assert.equal(cached.fromCache, true);
  assert.equal(cached.observationTime, res.observationTime);
});

test('instructions and streaming helpers handle JSON and plain-text grounded outputs', () => {
  const jsonPartial = '{"answer": "Hello farmer\\n1. Check rain';
  assert.equal(extractStreamableAnswer(jsonPartial), 'Hello farmer\n1. Check rain');

  const plainPartial = '1. Visit the KVK portal for ICAR wheat rust advisories.';
  assert.equal(extractStreamableAnswer(plainPartial), plainPartial);
  assert.equal(parseEarthMindResponse(plainPartial).answer, plainPartial);

  const instruction = buildEarthMindSystemInstruction({
    farmerProfile: { district: 'Karnal', state: 'Haryana' },
    appLanguageName: 'Hindi',
    appLanguageNativeName: 'हिन्दी',
    hasImage: false,
    liveContext: 'LIVE WEATHER DATA: 24C',
    useGoogleSearch: true,
  });
  assert.match(instruction, /Google Web Search Grounding is active/);
  assert.match(instruction, /LIVE WEATHER DATA: 24C/);
});

test('computeTrendStats calculates direction, change percentage, and period bounds accurately', () => {
  assert.equal(computeTrendStats([]), undefined);

  const upStats = computeTrendStats([
    { label: '2025-07', minPrice: 2200, maxPrice: 2450, modalPrice: 2350 },
    { label: '2025-08', minPrice: 2300, maxPrice: 2620, modalPrice: 2500 },
  ]);
  assert.ok(upStats);
  assert.equal(upStats.latestModal, 2500);
  assert.equal(upStats.previousModal, 2350);
  assert.equal(upStats.direction, 'up');
  assert.equal(upStats.changePct, 6.4);
  assert.equal(upStats.periodMin, 2200);
  assert.equal(upStats.periodMax, 2620);

  const downStats = computeTrendStats([
    { label: '2025-07', minPrice: 2400, maxPrice: 2600, modalPrice: 2500 },
    { label: '2025-08', minPrice: 2200, maxPrice: 2400, modalPrice: 2300 },
  ]);
  assert.ok(downStats);
  assert.equal(downStats.direction, 'down');
  assert.equal(downStats.changePct, -8);
});

test('getMandiDashboardData returns popular crops, CEDA trend series, and honest live status when key is unset', async () => {
  const prevKey = process.env.DATA_GOV_IN_API_KEY;
  delete process.env.DATA_GOV_IN_API_KEY;
  try {
    const dashboard = await getMandiDashboardData({
      commodity: 'Wheat',
      state: 'Haryana',
      district: 'Karnal',
    });
    assert.equal(dashboard.liveStatus, 'missing_api_key');
    assert.equal(dashboard.commodity, 'Wheat');
    assert.equal(dashboard.state, 'Haryana');
    assert.equal(dashboard.district, 'Karnal');
    assert.equal(dashboard.records.length, 0);
    assert.ok(Array.isArray(dashboard.popularCrops) && dashboard.popularCrops.length >= 8);
    if (dashboard.trendSeries.length > 0) {
      assert.equal(dashboard.trendSource, 'ceda_agmarknet_archive');
      assert.ok(Boolean(dashboard.trendPeriodLabel));
      assert.ok(dashboard.trendStats && dashboard.trendStats.latestModal > 0);
      assert.ok(dashboard.sources.some((s) => s.url.includes('agmarknet.ceda.ashoka.edu.in')));
    }
  } finally {
    if (prevKey !== undefined) process.env.DATA_GOV_IN_API_KEY = prevKey;
  }
});

