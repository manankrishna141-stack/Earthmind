import type { SourceCitation } from './earthmind.ts';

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

export interface WeatherDashboardResponse {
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

export interface MandiTrendPoint {
  label: string;
  minPrice: number;
  maxPrice: number;
  modalPrice: number;
}

export interface MandiTrendStats {
  latestModal: number;
  previousModal: number | null;
  changePct: number | null;
  direction: 'up' | 'down' | 'flat';
  periodMin: number;
  periodMax: number;
}

export interface MandiLiveSummary {
  avgModalPrice: number;
  minPrice: number;
  maxPrice: number;
  marketCount: number;
}

export interface MandiDashboardResponse {
  liveStatus: 'ok' | 'missing_api_key' | 'no_records' | 'unavailable';
  commodity: string;
  state: string;
  district: string;
  todayIstDate: string;
  latestArrivalDate?: string;
  hasTodayRecords: boolean;
  records: MandiPriceRecord[];
  liveSummary?: MandiLiveSummary;
  trendSeries: MandiTrendPoint[];
  trendSource: 'live_agmarknet' | 'ceda_agmarknet_archive' | 'none';
  trendPeriodLabel?: string;
  trendStats?: MandiTrendStats;
  popularCrops: Array<{ key: string; commodity: string }>;
  fetchedAtIso: string;
  sources: SourceCitation[];
  reason?: string;
}
