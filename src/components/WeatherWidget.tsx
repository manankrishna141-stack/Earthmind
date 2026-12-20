import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Droplets,
  MapPin,
  RefreshCw,
  Send,
  Wind,
} from 'lucide-react';
import type { UIStrings } from '../data/i18n';
import { getLanguageByCode } from '../data/languages';
import type { FarmerProfile } from '../types/earthmind';
import type { WeatherDashboardResponse } from '../types/liveData';
import { AnimatedWeatherIcon } from './AnimatedWeatherIcon';

interface WeatherWidgetProps {
  language: string;
  strings: UIStrings;
  profile: FarmerProfile;
  isChatActive: boolean;
  onAskWeatherAdvice?: (promptText: string) => void;
}

const CUSTOM_WEATHER_LOC_KEY = 'earthmind_weather_loc_v1';

function readSavedWeatherLocation(): string {
  try {
    return window.localStorage.getItem(CUSTOM_WEATHER_LOC_KEY) || '';
  } catch {
    return '';
  }
}

function saveCustomWeatherLocation(loc: string) {
  try {
    if (loc.trim()) {
      window.localStorage.setItem(CUSTOM_WEATHER_LOC_KEY, loc.trim());
    } else {
      window.localStorage.removeItem(CUSTOM_WEATHER_LOC_KEY);
    }
  } catch {
    // Ignore storage issues
  }
}

function formatDayShort(dateStr: string, index: number, todayLabel: string, languageCode: string): {
  dayLabel: string;
  dateLabel: string;
} {
  const parsed = new Date(`${dateStr}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return { dayLabel: index === 0 ? todayLabel : dateStr, dateLabel: '' };
  }
  const lang = getLanguageByCode(languageCode);
  const locale = lang.code === 'en' ? 'en-IN' : `${lang.code}-IN`;
  try {
    const weekday =
      index === 0
        ? todayLabel
        : new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(parsed);
    const shortDate = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
    }).format(parsed);
    return { dayLabel: weekday, dateLabel: shortDate };
  } catch {
    return { dayLabel: index === 0 ? todayLabel : dateStr.slice(5), dateLabel: '' };
  }
}

function formatObservationTime(obsTime?: string, tz?: string): string {
  if (!obsTime) return '';
  const match = obsTime.match(/T(\d{2}:\d{2})/);
  if (match) {
    return `${match[1]} ${tz || 'IST'}`;
  }
  return obsTime;
}

export const WeatherWidget: React.FC<WeatherWidgetProps> = ({
  language,
  strings,
  profile,
  isChatActive,
  onAskWeatherAdvice,
}) => {
  const [weather, setWeather] = useState<WeatherDashboardResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [forecastOpen, setForecastOpen] = useState(!isChatActive);
  const [editingLocation, setEditingLocation] = useState(false);
  const [locationDraft, setLocationDraft] = useState(() => readSavedWeatherLocation());
  const [customLocation, setCustomLocation] = useState(() => readSavedWeatherLocation());

  // Automatically collapse forecast bar when entering an active conversation to preserve chat space
  useEffect(() => {
    setForecastOpen(!isChatActive);
  }, [isChatActive]);

  const fetchWeather = useCallback(
    async (explicitLoc?: string) => {
      setIsLoading(true);
      try {
        const params = new URLSearchParams();
        const locToUse = (explicitLoc !== undefined ? explicitLoc : customLocation).trim();
        if (locToUse) {
          params.set('location', locToUse);
        } else {
          if (profile.village) params.set('village', profile.village);
          if (profile.district) params.set('district', profile.district);
          if (profile.state) params.set('state', profile.state);
        }

        const res = await fetch(`/api/weather?${params.toString()}`);
        if (!res.ok) {
          throw new Error('Weather request failed');
        }
        const data = (await res.json()) as WeatherDashboardResponse;
        setWeather(data);
      } catch {
        setWeather({
          status: 'unavailable',
          locationLabel: '',
          usedProfileLocation: false,
          fetchedAtIso: new Date().toISOString(),
          sources: [],
          reason: strings.weatherUnavailable,
        });
      } finally {
        setIsLoading(false);
      }
    },
    [customLocation, profile.district, profile.state, profile.village, strings.weatherUnavailable]
  );

  useEffect(() => {
    void fetchWeather();
  }, [fetchWeather]);

  const handleApplyLocation = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = locationDraft.trim();
    setCustomLocation(cleaned);
    saveCustomWeatherLocation(cleaned);
    setEditingLocation(false);
    void fetchWeather(cleaned);
  };

  const hasProfileLoc = Boolean(profile.village || profile.district || profile.state);
  const showLocationForm =
    editingLocation || (weather?.status === 'location_missing' && !isLoading);

  if (isLoading && !weather) {
    return (
      <section
        aria-label={strings.weatherTitle}
        className="rounded-2xl bg-white border border-[#DCE6DA] p-4 shadow-[0_1px_2px_rgba(16,38,23,0.03)] animate-pulse"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#E8F3E6]" />
            <div className="space-y-2">
              <div className="h-4 w-32 rounded bg-[#E8F3E6]" />
              <div className="h-3 w-48 rounded bg-[#F0F5EF]" />
            </div>
          </div>
          <div className="h-8 w-16 rounded-lg bg-[#E8F3E6]" />
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label={strings.weatherTitle}
      className="rounded-2xl bg-white border border-[#DCE6DA] shadow-[0_1px_2px_rgba(16,38,23,0.04)] overflow-hidden"
    >
      {/* Top current weather strip */}
      <div className="px-4 py-3 sm:px-5 sm:py-3.5 flex flex-wrap items-center justify-between gap-3">
        {weather?.status === 'ok' && weather.current ? (
          <>
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-12 h-12 rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] flex items-center justify-center shrink-0">
                <AnimatedWeatherIcon weatherCode={weather.current.weatherCode} size="md" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                  <span className="text-2xl font-bold text-[#1A241B] tabular-nums tracking-tight">
                    {weather.current.temperatureC !== null
                      ? `${Math.round(weather.current.temperatureC)}°C`
                      : '--'}
                  </span>
                  <span className="text-sm font-semibold text-[#185730]">
                    {weather.current.condition}
                  </span>
                  <span className="text-xs text-[#4A5A4C] inline-flex items-center gap-1 truncate max-w-[220px]">
                    <MapPin size={12} className="text-[#1F6E3E] shrink-0" aria-hidden="true" />
                    <span className="truncate">{weather.locationLabel}</span>
                  </span>
                </div>

                {/* Clean unboxed telemetry row */}
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#4A5A4C] tabular-nums">
                  {weather.current.feelsLikeC !== null && (
                    <span>
                      {strings.weatherFeelsLike} {Math.round(weather.current.feelsLikeC)}°C
                    </span>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>
                    {strings.weatherHumidity}{' '}
                    {weather.current.humidityPct !== null
                      ? `${Math.round(weather.current.humidityPct)}%`
                      : '--'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {strings.weatherWind}{' '}
                    {weather.current.windSpeedKmh !== null
                      ? `${Math.round(weather.current.windSpeedKmh)} km/h`
                      : '--'}
                  </span>
                  {weather.current.rainMm !== null && weather.current.rainMm > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#0369A1] font-medium">
                        {strings.weatherRain} {weather.current.rainMm} mm
                      </span>
                    </>
                  )}
                  {weather.observationTime && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {strings.weatherUpdatedAt}{' '}
                        {formatObservationTime(weather.observationTime, weather.timezone)}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setEditingLocation((v) => !v)}
                aria-label={strings.weatherLocationPlaceholder}
                title={strings.weatherLocationPlaceholder}
                className="em-press min-h-[40px] min-w-[40px] rounded-xl border border-[#DCE6DA] bg-[#F6FAF5] text-[#4A5A4C] hover:bg-[#E8F3E6] hover:text-[#185730] flex items-center justify-center transition-colors cursor-pointer"
              >
                <MapPin size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => void fetchWeather()}
                disabled={isLoading}
                aria-label={strings.weatherRefresh}
                title={strings.weatherRefresh}
                className="em-press min-h-[40px] min-w-[40px] rounded-xl border border-[#DCE6DA] bg-[#F6FAF5] text-[#4A5A4C] hover:bg-[#E8F3E6] hover:text-[#185730] disabled:opacity-50 flex items-center justify-center transition-colors cursor-pointer"
              >
                <RefreshCw
                  size={16}
                  className={isLoading ? 'animate-spin text-[#1F6E3E]' : ''}
                  aria-hidden="true"
                />
              </button>
              {weather.daily && weather.daily.length > 0 && (
                <button
                  type="button"
                  onClick={() => setForecastOpen((open) => !open)}
                  aria-expanded={forecastOpen}
                  className="em-press min-h-[40px] px-3 py-1.5 rounded-xl border border-[#CBE0C8] bg-[#E8F3E6] text-xs font-semibold text-[#185730] hover:bg-[#D9EAD6] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <span>
                    {forecastOpen ? strings.weatherHideForecast : strings.weatherShowForecast}
                  </span>
                  {forecastOpen ? (
                    <ChevronUp size={15} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={15} aria-hidden="true" />
                  )}
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-sm text-[#4A5A4C]">
              <AnimatedWeatherIcon weatherCode={2} size="sm" />
              <span>
                {weather?.status === 'location_missing'
                  ? strings.weatherLocationPrompt
                  : weather?.reason || strings.weatherUnavailable}
              </span>
            </div>
            {weather?.status !== 'location_missing' && (
              <button
                type="button"
                onClick={() => void fetchWeather()}
                disabled={isLoading}
                className="em-press min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DCE6DA] bg-[#F6FAF5] text-xs font-semibold text-[#185730] hover:bg-[#E8F3E6] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} aria-hidden="true" />
                <span>{strings.retryBtn}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Inline location switcher (shown when missing or toggled) */}
      {showLocationForm && (
        <form
          onSubmit={handleApplyLocation}
          className="px-4 pb-3 sm:px-5 flex flex-wrap items-center gap-2 border-t border-[#EDF3EC] pt-2.5 bg-[#F6FAF5]/60"
        >
          <input
            type="text"
            value={locationDraft}
            onChange={(e) => setLocationDraft(e.target.value)}
            placeholder={strings.weatherLocationPlaceholder}
            maxLength={100}
            className="flex-1 min-w-[180px] min-h-[40px] rounded-xl border border-[#CBD8C9] bg-white px-3 py-1.5 text-sm text-[#1A241B] placeholder:text-[#6B7A6D] focus:border-[#1F6E3E] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!locationDraft.trim() && !hasProfileLoc}
            className="em-press min-h-[40px] px-4 py-1.5 rounded-xl bg-[#1F6E3E] text-white text-xs font-semibold hover:bg-[#185730] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {strings.weatherCheckBtn}
          </button>
          {customLocation && hasProfileLoc && (
            <button
              type="button"
              onClick={() => {
                setLocationDraft('');
                setCustomLocation('');
                saveCustomWeatherLocation('');
                setEditingLocation(false);
                void fetchWeather('');
              }}
              className="em-press min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DCE6DA] bg-white text-xs font-medium text-[#4A5A4C] hover:bg-[#E8F3E6] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {strings.profileBtn}
            </button>
          )}
        </form>
      )}

      {/* Farm weather advisory banner (threshold-based) */}
      {weather?.status === 'ok' && weather.warnings && weather.warnings.length > 0 && (
        <div className="px-4 py-2.5 sm:px-5 bg-[#FEF9EC] border-t border-[#EBD6A7] flex items-start gap-2.5 text-xs text-[#6B4E16] leading-relaxed">
          <AlertTriangle size={16} className="shrink-0 mt-0.5 text-[#B45309]" aria-hidden="true" />
          <span>{weather.warnings[0]}</span>
        </div>
      )}

      {/* Detailed 5-Day Forecast Preview */}
      {weather?.status === 'ok' && forecastOpen && weather.daily && weather.daily.length > 0 && (
        <div className="em-fade-in px-4 py-3.5 sm:px-5 border-t border-[#EDF3EC] bg-[#F6FAF5]/60">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <h2 className="text-xs font-semibold text-[#4A5A4C]">
              {strings.weatherForecast5Day} · {weather.locationLabel}
            </h2>
            {onAskWeatherAdvice && (
              <button
                type="button"
                onClick={() =>
                  onAskWeatherAdvice(
                    `Based on the 5-day weather forecast for ${weather.locationLabel}, what farming precautions should I take for my crops this week?`
                  )
                }
                className="text-xs font-semibold text-[#1F6E3E] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <span>{strings.weatherAskAdvice}</span>
                <Send size={11} aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {weather.daily.slice(0, 5).map((day, idx) => {
              const { dayLabel, dateLabel } = formatDayShort(
                day.date,
                idx,
                strings.weatherTodayLabel,
                language
              );
              return (
                <div
                  key={day.date}
                  className="rounded-xl bg-white border border-[#DCE6DA] p-2.5 flex flex-col justify-between gap-1.5"
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#1A241B] truncate">{dayLabel}</p>
                      {dateLabel && (
                        <p className="text-[11px] text-[#6B7A6D] truncate">{dateLabel}</p>
                      )}
                    </div>
                    <AnimatedWeatherIcon weatherCode={day.weatherCode} size="sm" />
                  </div>

                  <p className="text-[11px] text-[#4A5A4C] truncate" title={day.condition}>
                    {day.condition}
                  </p>

                  <div className="flex items-baseline justify-between gap-1 text-xs tabular-nums">
                    <span className="font-bold text-[#1A241B]">
                      {day.tempMaxC !== null ? `${Math.round(day.tempMaxC)}°` : '--'}
                    </span>
                    <span className="text-[#6B7A6D]">
                      {day.tempMinC !== null ? `${Math.round(day.tempMinC)}°` : '--'}
                    </span>
                  </div>

                  <div className="pt-1 border-t border-[#EDF3EC] flex items-center justify-between gap-1 text-[11px] text-[#4A5A4C] tabular-nums">
                    <span className="inline-flex items-center gap-0.5 text-[#0369A1]">
                      <Droplets size={11} aria-hidden="true" />
                      <span>
                        {day.precipitationProbabilityMaxPct !== null
                          ? `${Math.round(day.precipitationProbabilityMaxPct)}%`
                          : `${day.precipitationMm ?? 0}mm`}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <Wind size={11} aria-hidden="true" />
                      <span>
                        {day.windMaxKmh !== null ? `${Math.round(day.windMaxKmh)}` : '--'}
                      </span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
