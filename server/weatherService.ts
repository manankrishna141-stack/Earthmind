import type { FarmerProfile, SourceCitation } from '../src/types/earthmind.ts';
import { cleanText } from '../src/utils/validation.ts';

export interface GeocodedLocation {
  name: string;
  admin1?: string; // State
  admin2?: string; // District
  country?: string;
  latitude: number;
  longitude: number;
  provider: 'open-meteo' | 'nominatim';
}

export interface DailyForecastItem {
  date: string;
  weatherCode: number;
  condition: string;
  tempMinC: number | null;
  tempMaxC: number | null;
  precipitationMm: number | null;
  precipitationProbabilityMaxPct: number | null;
  windMaxKmh: number | null;
}

export interface WeatherResult {
  status: 'ok' | 'location_missing' | 'not_found' | 'unavailable';
  locationLabel: string;
  usedProfileLocation: boolean;
  observationTime?: string;
  timezone?: string;
  fetchedAtIso: string;
  fromCache?: boolean;
  current?: {
    temperatureC: number | null;
    feelsLikeC: number | null;
    humidityPct: number | null;
    precipitationMm: number | null;
    rainMm: number | null;
    windSpeedKmh: number | null;
    windGustsKmh: number | null;
    weatherCode: number;
    condition: string;
  };
  daily?: DailyForecastItem[];
  warnings?: string[];
  sources: SourceCitation[];
  reason?: string;
}

const WEATHER_TIMEOUT_MS = 7000;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CACHE_ENTRIES = 100;

interface CachedWeatherEntry {
  expiresAtMs: number;
  result: WeatherResult;
}

const weatherCache = new Map<string, CachedWeatherEntry>();

const WMO_WEATHER_LABELS: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  56: 'Light freezing drizzle',
  57: 'Dense freezing drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  66: 'Light freezing rain',
  67: 'Heavy freezing rain',
  71: 'Slight snowfall',
  73: 'Moderate snowfall',
  75: 'Heavy snowfall',
  77: 'Snow grains',
  80: 'Slight rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  85: 'Slight snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with slight hail',
  99: 'Thunderstorm with heavy hail',
};

export function describeWeatherCode(code: number): string {
  return WMO_WEATHER_LABELS[code] ?? 'Variable weather';
}

function getCache(key: string): WeatherResult | null {
  const entry = weatherCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAtMs) {
    weatherCache.delete(key);
    return null;
  }
  return { ...entry.result, fromCache: true };
}

function setCache(key: string, result: WeatherResult): void {
  if (weatherCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = weatherCache.keys().next().value;
    if (oldestKey) weatherCache.delete(oldestKey);
  }
  weatherCache.set(key, {
    expiresAtMs: Date.now() + CACHE_TTL_MS,
    result,
  });
}

async function fetchJsonWithTimeout<T>(url: string, headers?: Record<string, string>): Promise<T> {
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      ...(headers ?? {}),
    },
    signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

async function geocodeWithOpenMeteo(query: string): Promise<GeocodedLocation | null> {
  const cleaned = cleanText(query, 120);
  if (!cleaned) return null;
  const params = new URLSearchParams({
    name: cleaned,
    count: '5',
    language: 'en',
    format: 'json',
  });
  const url = `https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`;
  const data = await fetchJsonWithTimeout<{
    results?: Array<{
      name?: string;
      admin1?: string;
      admin2?: string;
      country?: string;
      country_code?: string;
      latitude?: number;
      longitude?: number;
    }>;
  }>(url);

  const results = Array.isArray(data.results) ? data.results : [];
  if (results.length === 0) return null;

  // Prefer Indian results first for Indian farmers, otherwise top match
  const indian = results.find((r) => r.country_code === 'IN') ?? results[0];
  if (typeof indian.latitude !== 'number' || typeof indian.longitude !== 'number') {
    return null;
  }

  return {
    name: indian.name || cleaned,
    admin1: indian.admin1,
    admin2: indian.admin2,
    country: indian.country,
    latitude: indian.latitude,
    longitude: indian.longitude,
    provider: 'open-meteo',
  };
}

async function geocodeWithNominatim(query: string): Promise<GeocodedLocation | null> {
  const cleaned = cleanText(query, 140);
  if (!cleaned) return null;
  const params = new URLSearchParams({
    q: cleaned,
    format: 'json',
    addressdetails: '1',
    countrycodes: 'in',
    limit: '2',
  });
  const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
  const data = await fetchJsonWithTimeout<
    Array<{
      lat?: string;
      lon?: string;
      display_name?: string;
      name?: string;
      address?: {
        village?: string;
        town?: string;
        city?: string;
        county?: string;
        state_district?: string;
        state?: string;
        country?: string;
      };
    }>
  >(url, {
    'User-Agent': 'EarthMind-AgriAssistant/1.0 (https://earthmind.app)',
  });

  if (!Array.isArray(data) || data.length === 0) return null;
  const top = data[0];
  const lat = Number(top.lat);
  const lon = Number(top.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const addr = top.address ?? {};
  const name =
    addr.village ||
    addr.town ||
    addr.city ||
    top.name ||
    cleaned.split(',')[0]?.trim() ||
    cleaned;

  return {
    name,
    admin2: addr.state_district || addr.county,
    admin1: addr.state,
    country: addr.country || 'India',
    latitude: lat,
    longitude: lon,
    provider: 'nominatim',
  };
}

export function buildWeatherLocationCandidates(
  explicitLocation: string | undefined,
  farmerProfile: Partial<FarmerProfile>
): { candidates: string[]; usedProfileLocation: boolean; displayFallback: string } {
  const explicit = cleanText(explicitLocation, 120);
  if (explicit) {
    const withState =
      farmerProfile.state && !explicit.toLowerCase().includes(farmerProfile.state.toLowerCase())
        ? `${explicit}, ${cleanText(farmerProfile.state, 60)}`
        : '';
    return {
      candidates: [explicit, withState].filter(Boolean),
      usedProfileLocation: false,
      displayFallback: explicit,
    };
  }

  const village = cleanText(farmerProfile.village, 80);
  const district = cleanText(farmerProfile.district, 80);
  const state = cleanText(farmerProfile.state, 80);

  const rawCandidates = [
    [village, district, state].filter(Boolean).join(', '),
    [district, state].filter(Boolean).join(', '),
    [village, state].filter(Boolean).join(', '),
    district,
    village,
    state,
  ].filter(Boolean);

  const deduped = [...new Set(rawCandidates)];
  const displayFallback = [village, district, state].filter(Boolean).join(', ');
  return {
    candidates: deduped,
    usedProfileLocation: deduped.length > 0,
    displayFallback,
  };
}

export function deriveWeatherWarnings(
  current: NonNullable<WeatherResult['current']>,
  daily: DailyForecastItem[]
): string[] {
  const warnings: string[] = [];

  if (current.weatherCode >= 95 || daily.some((d, idx) => idx <= 1 && d.weatherCode >= 95)) {
    warnings.push('Thunderstorm or hail activity forecast nearby; avoid open-field work during storms and delay spraying.');
  }

  const heavyRainTodayOrTomorrow = daily
    .slice(0, 2)
    .some((d) => (d.precipitationMm ?? 0) >= 35);
  if ((current.rainMm ?? 0) >= 15 || heavyRainTodayOrTomorrow) {
    warnings.push('Heavy rainfall likely in the next 48 hours; ensure field drainage and postpone fertilizer/pesticide spraying.');
  }

  const maxTempSoon = Math.max(
    current.temperatureC ?? -99,
    ...daily.slice(0, 3).map((d) => d.tempMaxC ?? -99)
  );
  if (maxTempSoon >= 40) {
    warnings.push(`High heat stress risk (${Math.round(maxTempSoon)}°C); irrigate during early morning or evening and mulch where possible.`);
  }

  const minTempSoon = Math.min(
    current.temperatureC ?? 99,
    ...daily.slice(0, 3).map((d) => d.tempMinC ?? 99)
  );
  if (minTempSoon <= 4) {
    warnings.push(`Cold/frost risk (${Math.round(minTempSoon)}°C overnight); protect sensitive vegetable and young seedlings.`);
  }

  const maxWindSoon = Math.max(
    current.windSpeedKmh ?? 0,
    current.windGustsKmh ?? 0,
    ...daily.slice(0, 2).map((d) => d.windMaxKmh ?? 0)
  );
  if (maxWindSoon >= 40) {
    warnings.push(`Strong winds forecast (up to ${Math.round(maxWindSoon)} km/h); avoid spraying to prevent drift and support tall crops.`);
  }

  return warnings;
}

export async function getLiveWeather(options: {
  explicitLocation?: string;
  farmerProfile: Partial<FarmerProfile>;
}): Promise<WeatherResult> {
  const fetchedAtIso = new Date().toISOString();
  const { candidates, usedProfileLocation, displayFallback } = buildWeatherLocationCandidates(
    options.explicitLocation,
    options.farmerProfile
  );

  if (candidates.length === 0) {
    return {
      status: 'location_missing',
      locationLabel: '',
      usedProfileLocation: false,
      fetchedAtIso,
      sources: [],
      reason: 'No village, district, city, or state was provided in the question or saved farmer profile.',
    };
  }

  const cacheKey = candidates.join('|').toLowerCase();
  const cached = getCache(cacheKey);
  if (cached) {
    return cached;
  }

  let resolved: GeocodedLocation | null = null;
  for (const candidate of candidates) {
    try {
      // Open-Meteo works best with clean single/district names; Nominatim excels at "village, district, state"
      if (!candidate.includes(',')) {
        resolved = await geocodeWithOpenMeteo(candidate);
      }
      if (!resolved) {
        resolved = await geocodeWithNominatim(`${candidate}, India`);
      }
      if (!resolved && candidate.includes(',')) {
        const primaryPart = candidate.split(',')[0]?.trim() ?? '';
        if (primaryPart) {
          resolved = await geocodeWithOpenMeteo(primaryPart);
        }
      }
      if (resolved) break;
    } catch {
      // Try next candidate
    }
  }

  if (!resolved) {
    return {
      status: 'not_found',
      locationLabel: displayFallback,
      usedProfileLocation,
      fetchedAtIso,
      sources: [],
      reason: `Could not locate coordinates for "${displayFallback}". Ask the farmer to share the nearest district or city name.`,
    };
  }

  try {
    const forecastParams = new URLSearchParams({
      latitude: String(resolved.latitude),
      longitude: String(resolved.longitude),
      current:
        'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m',
      daily:
        'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max',
      timezone: 'Asia/Kolkata',
      forecast_days: '5',
    });
    const forecastUrl = `https://api.open-meteo.com/v1/forecast?${forecastParams.toString()}`;
    const data = await fetchJsonWithTimeout<{
      timezone?: string;
      timezone_abbreviation?: string;
      current?: {
        time?: string;
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        precipitation?: number;
        rain?: number;
        weather_code?: number;
        wind_speed_10m?: number;
        wind_gusts_10m?: number;
      };
      daily?: {
        time?: string[];
        weather_code?: number[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_sum?: number[];
        precipitation_probability_max?: number[];
        wind_speed_10m_max?: number[];
      };
    }>(forecastUrl);

    if (!data.current) {
      return {
        status: 'unavailable',
        locationLabel: displayFallback || resolved.name,
        usedProfileLocation,
        fetchedAtIso,
        sources: [],
        reason: 'Weather service returned an empty current observation.',
      };
    }

    const locationParts = [resolved.name, resolved.admin2, resolved.admin1]
      .map((part) => (part ? part.trim() : ''))
      .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx);
    const locationLabel = locationParts.join(', ') || displayFallback;

    const currentCode = Number(data.current.weather_code ?? 0);
    const currentWeather: NonNullable<WeatherResult['current']> = {
      temperatureC:
        typeof data.current.temperature_2m === 'number' ? data.current.temperature_2m : null,
      feelsLikeC:
        typeof data.current.apparent_temperature === 'number'
          ? data.current.apparent_temperature
          : null,
      humidityPct:
        typeof data.current.relative_humidity_2m === 'number'
          ? data.current.relative_humidity_2m
          : null,
      precipitationMm:
        typeof data.current.precipitation === 'number' ? data.current.precipitation : null,
      rainMm: typeof data.current.rain === 'number' ? data.current.rain : null,
      windSpeedKmh:
        typeof data.current.wind_speed_10m === 'number' ? data.current.wind_speed_10m : null,
      windGustsKmh:
        typeof data.current.wind_gusts_10m === 'number' ? data.current.wind_gusts_10m : null,
      weatherCode: currentCode,
      condition: describeWeatherCode(currentCode),
    };

    const dailyDates = data.daily?.time ?? [];
    const dailyList: DailyForecastItem[] = dailyDates.slice(0, 5).map((dateStr, idx) => {
      const code = Number(data.daily?.weather_code?.[idx] ?? 0);
      return {
        date: dateStr,
        weatherCode: code,
        condition: describeWeatherCode(code),
        tempMinC:
          typeof data.daily?.temperature_2m_min?.[idx] === 'number'
            ? data.daily.temperature_2m_min[idx]
            : null,
        tempMaxC:
          typeof data.daily?.temperature_2m_max?.[idx] === 'number'
            ? data.daily.temperature_2m_max[idx]
            : null,
        precipitationMm:
          typeof data.daily?.precipitation_sum?.[idx] === 'number'
            ? data.daily.precipitation_sum[idx]
            : null,
        precipitationProbabilityMaxPct:
          typeof data.daily?.precipitation_probability_max?.[idx] === 'number'
            ? data.daily.precipitation_probability_max[idx]
            : null,
        windMaxKmh:
          typeof data.daily?.wind_speed_10m_max?.[idx] === 'number'
            ? data.daily.wind_speed_10m_max[idx]
            : null,
      };
    });

    const warnings = deriveWeatherWarnings(currentWeather, dailyList);

    const result: WeatherResult = {
      status: 'ok',
      locationLabel,
      usedProfileLocation,
      observationTime: data.current.time,
      timezone: data.timezone_abbreviation || data.timezone || 'IST',
      fetchedAtIso,
      fromCache: false,
      current: currentWeather,
      daily: dailyList,
      warnings,
      sources: [
        {
          title: 'Open-Meteo Live Weather Forecast',
          url: 'https://open-meteo.com/en/docs',
        },
      ],
    };

    setCache(cacheKey, result);
    return result;
  } catch (err) {
    return {
      status: 'unavailable',
      locationLabel: displayFallback || resolved.name,
      usedProfileLocation,
      fetchedAtIso,
      sources: [],
      reason: err instanceof Error ? err.message : 'Weather service request failed.',
    };
  }
}

export function formatWeatherContextForPrompt(weather: WeatherResult): string {
  if (weather.status === 'location_missing') {
    return [
      'LIVE WEATHER TOOL STATUS: LOCATION_MISSING',
      'No village, district, or city is available in the question or saved farmer profile.',
      'Instruction: Politely ask the farmer for their village, district, or city name in their language so you can check the live weather.',
    ].join('\n');
  }

  if (weather.status === 'not_found') {
    return [
      'LIVE WEATHER TOOL STATUS: LOCATION_NOT_FOUND',
      `Attempted Location: ${weather.locationLabel}`,
      'Instruction: Tell the farmer honestly that you could not find weather coordinates for that location, and ask for the nearest district or city name. Never invent weather numbers.',
    ].join('\n');
  }

  if (weather.status === 'unavailable' || !weather.current) {
    return [
      'LIVE WEATHER TOOL STATUS: UNAVAILABLE',
      `Location: ${weather.locationLabel}`,
      `Reason: ${weather.reason || 'Weather feed did not respond.'}`,
      'Instruction: Clearly tell the farmer that live weather data could not be retrieved right now and ask them to try again shortly. Never invent weather numbers.',
    ].join('\n');
  }

  const c = weather.current;
  const forecastLines = (weather.daily ?? []).map(
    (d) =>
      `- ${d.date}: ${d.condition}, min ${d.tempMinC ?? 'N/A'}°C / max ${d.tempMaxC ?? 'N/A'}°C, rain ${d.precipitationMm ?? 0} mm (${d.precipitationProbabilityMaxPct ?? 'N/A'}% chance), max wind ${d.windMaxKmh ?? 'N/A'} km/h`
  );

  const lines = [
    'LIVE WEATHER DATA (Verified Open-Meteo feed):',
    `Location: ${weather.locationLabel} (${weather.usedProfileLocation ? 'from farmer profile' : 'from question'})`,
    `Observation / Update Time: ${weather.observationTime || weather.fetchedAtIso} (${weather.timezone || 'IST'})`,
    `Current Conditions: ${c.condition}`,
    `Temperature: ${c.temperatureC ?? 'N/A'}°C (Feels like ${c.feelsLikeC ?? 'N/A'}°C)`,
    `Humidity: ${c.humidityPct ?? 'N/A'}%`,
    `Current Rain / Precipitation: ${c.rainMm ?? 0} mm rain (${c.precipitationMm ?? 0} mm total precip)`,
    `Wind Speed: ${c.windSpeedKmh ?? 'N/A'} km/h (Gusts: ${c.windGustsKmh ?? 'N/A'} km/h)`,
    '5-Day Forecast:',
    ...forecastLines,
  ];

  if (weather.warnings && weather.warnings.length > 0) {
    lines.push('Active Threshold-Based Farm Warnings:', ...weather.warnings.map((w) => `- ${w}`));
  }

  lines.push(
    'Instruction: Present this weather clearly in simple farmer-friendly language (in the farmer language), ALWAYS mention the location and the actual observation/update time, give practical farming relevance (irrigation, spraying, harvesting), and never claim data beyond what is shown above.'
  );

  return lines.join('\n');
}
