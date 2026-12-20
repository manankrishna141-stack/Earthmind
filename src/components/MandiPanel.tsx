import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Info,
  MapPin,
  Minus,
  RefreshCw,
  Send,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { UIStrings } from '../data/i18n';
import type { FarmerProfile } from '../types/earthmind';
import type { MandiDashboardResponse, MandiTrendPoint } from '../types/liveData';

interface MandiPanelProps {
  strings: UIStrings;
  profile: FarmerProfile;
  variant: 'dashboard' | 'sidebar';
  onAskMandiAdvice?: (promptText: string) => void;
  onSelectActionComplete?: () => void;
}

const CROP_OPTIONS: ReadonlyArray<{ key: string; commodity: string; fallbackLabel: string }> = [
  { key: 'wheat', commodity: 'Wheat', fallbackLabel: 'Wheat' },
  { key: 'rice', commodity: 'Paddy(Dhan)(Common)', fallbackLabel: 'Paddy / Rice' },
  { key: 'mustard', commodity: 'Mustard', fallbackLabel: 'Mustard' },
  { key: 'cotton', commodity: 'Cotton', fallbackLabel: 'Cotton' },
  { key: 'soybean', commodity: 'Soyabean', fallbackLabel: 'Soybean' },
  { key: 'onion', commodity: 'Onion', fallbackLabel: 'Onion' },
  { key: 'potato', commodity: 'Potato', fallbackLabel: 'Potato' },
  { key: 'tomato', commodity: 'Tomato', fallbackLabel: 'Tomato' },
  { key: 'maize', commodity: 'Maize', fallbackLabel: 'Maize' },
  { key: 'pulses', commodity: 'Bengal Gram(Gram)(Whole)', fallbackLabel: 'Chana / Pulses' },
];

function inferInitialCropKey(mainCrops: string): string {
  const first = (mainCrops || '').toLowerCase().split(',')[0]?.trim() ?? '';
  if (!first) return 'wheat';
  for (const opt of CROP_OPTIONS) {
    if (first.includes(opt.key) || first.includes(opt.fallbackLabel.toLowerCase())) {
      return opt.key;
    }
  }
  if (first.includes('paddy') || first.includes('dhan')) return 'rice';
  if (first.includes('gram') || first.includes('chana') || first.includes('dal')) return 'pulses';
  return 'wheat';
}

function formatInr(val: number | null | undefined): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '--';
  return `₹${val.toLocaleString('en-IN')}`;
}

const TrendSparkline: React.FC<{
  points: MandiTrendPoint[];
  compact?: boolean;
}> = ({ points, compact = false }) => {
  const gradId = useId();
  if (points.length < 2) return null;

  const width = 280;
  const height = compact ? 58 : 76;
  const padX = 8;
  const padY = 8;

  const values = points.map((p) => p.modalPrice);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const range = Math.max(1, maxVal - minVal);

  const coords = points.map((p, idx) => {
    const x = padX + (idx / (points.length - 1)) * (width - padX * 2);
    const y =
      padY + (1 - (p.modalPrice - minVal) / range) * (height - padY * 2);
    return { x, y, point: p };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(
    height - padY
  ).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`;

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        style={{ height: `${height}px` }}
        role="img"
        aria-label="AGMARKNET modal price trend chart"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1F6E3E" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#1F6E3E" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path
          d={linePath}
          fill="none"
          stroke="#1F6E3E"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {coords.map((c, idx) => (
          <circle
            key={`${c.point.label}-${idx}`}
            cx={c.x}
            cy={c.y}
            r={idx === coords.length - 1 ? 3.5 : 2.2}
            fill={idx === coords.length - 1 ? '#185730' : '#FFFFFF'}
            stroke="#1F6E3E"
            strokeWidth="1.6"
          >
            <title>
              {c.point.label}: {formatInr(c.point.modalPrice)}
            </title>
          </circle>
        ))}
      </svg>
      <div className="mt-1 flex items-center justify-between text-[10px] text-[#6B7A6D] tabular-nums">
        <span>{points[0].label}</span>
        <span>{points[points.length - 1].label}</span>
      </div>
    </div>
  );
};

export const MandiPanel: React.FC<MandiPanelProps> = ({
  strings,
  profile,
  variant,
  onAskMandiAdvice,
  onSelectActionComplete,
}) => {
  const [selectedCropKey, setSelectedCropKey] = useState<string>(() =>
    inferInitialCropKey(profile.mainCrops)
  );
  const [useProfileState, setUseProfileState] = useState<boolean>(() =>
    Boolean(profile.state)
  );
  const [data, setData] = useState<MandiDashboardResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(`earthmind_mandi_collapsed_${variant}_v1`) === '1';
    } catch {
      return false;
    }
  });

  const toggleCollapsed = useCallback(
    (next: boolean) => {
      setIsCollapsed(next);
      try {
        window.localStorage.setItem(
          `earthmind_mandi_collapsed_${variant}_v1`,
          next ? '1' : '0'
        );
      } catch {
        // Ignore storage errors
      }
    },
    [variant]
  );

  // Sync default state toggle if profile state changes later
  useEffect(() => {
    if (profile.state) {
      setUseProfileState(true);
    }
  }, [profile.state]);

  const activeCrop =
    CROP_OPTIONS.find((c) => c.key === selectedCropKey) ?? CROP_OPTIONS[0];
  const activeCropLabel = strings.crops[activeCrop.key] || activeCrop.fallbackLabel;

  const fetchMandiData = useCallback(async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('commodity', activeCrop.commodity);
      if (useProfileState && profile.state) {
        params.set('state', profile.state);
        if (profile.district) {
          params.set('district', profile.district);
        }
      }
      const res = await fetch(`/api/mandi?${params.toString()}`);
      if (!res.ok) throw new Error('Mandi fetch failed');
      const json = (await res.json()) as MandiDashboardResponse;
      setData(json);
    } catch {
      setData({
        liveStatus: 'unavailable',
        commodity: activeCrop.commodity,
        state: useProfileState ? profile.state : '',
        district: useProfileState ? profile.district : '',
        todayIstDate: '',
        hasTodayRecords: false,
        records: [],
        trendSeries: [],
        trendSource: 'none',
        popularCrops: [],
        fetchedAtIso: new Date().toISOString(),
        sources: [],
        reason: strings.mandiUnavailable,
      });
    } finally {
      setIsLoading(false);
    }
  }, [
    activeCrop.commodity,
    profile.district,
    profile.state,
    strings.mandiUnavailable,
    useProfileState,
  ]);

  useEffect(() => {
    void fetchMandiData();
  }, [fetchMandiData]);

  const handleAsk = () => {
    if (!onAskMandiAdvice) return;
    const locPart =
      useProfileState && profile.state
        ? ` in ${[profile.district, profile.state].filter(Boolean).join(', ')}`
        : '';
    onAskMandiAdvice(
      `What are the mandi price trends and selling advice for ${activeCropLabel}${locPart}?`
    );
    onSelectActionComplete?.();
  };

  const trendStats = data?.trendStats;
  const trendDir = trendStats?.direction ?? 'flat';
  const trendColor =
    trendDir === 'up'
      ? 'text-[#185730]'
      : trendDir === 'down'
        ? 'text-[#9B2C2C]'
        : 'text-[#4A5A4C]';

  const visibleCropOptions =
    variant === 'sidebar' ? CROP_OPTIONS.slice(0, 6) : CROP_OPTIONS;

  const compactPrice =
    data?.liveStatus === 'ok' && data.liveSummary
      ? data.liveSummary.avgModalPrice
      : trendStats?.latestModal ?? null;

  if (isCollapsed) {
    return (
      <section aria-label={strings.mandiTitle}>
        <button
          type="button"
          onClick={() => toggleCollapsed(false)}
          aria-expanded={false}
          aria-label={strings.mandiExpand}
          title={strings.mandiExpand}
          className={
            variant === 'dashboard'
              ? 'em-press w-full rounded-2xl bg-white border border-[#DCE6DA] px-4 py-3 sm:px-5 shadow-[0_1px_2px_rgba(16,38,23,0.04)] hover:border-[#1F6E3E]/40 hover:bg-[#F6FAF5] transition-colors flex items-center justify-between gap-3 text-start cursor-pointer'
              : 'em-press w-full rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] px-3 py-2.5 hover:border-[#1F6E3E]/40 hover:bg-[#E8F3E6]/70 transition-colors flex items-center justify-between gap-2 text-start cursor-pointer'
          }
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#E8F3E6] border border-[#CBE0C8] text-[#1F6E3E] flex items-center justify-center shrink-0">
              {trendDir === 'down' ? (
                <TrendingDown size={16} aria-hidden="true" />
              ) : (
                <TrendingUp size={16} aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0">
              <p
                className={
                  variant === 'dashboard'
                    ? 'text-xs sm:text-sm font-bold text-[#1A241B] truncate'
                    : 'text-xs font-bold text-[#1A241B] truncate'
                }
              >
                {strings.mandiTitle}
              </p>
              <p className="text-[11px] text-[#4A5A4C] truncate">
                {activeCropLabel}
                {' · '}
                {useProfileState && profile.state
                  ? [profile.district, profile.state].filter(Boolean).join(', ')
                  : strings.mandiAllIndia}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {compactPrice !== null && (
              <div className="text-end tabular-nums">
                <p className="text-xs sm:text-sm font-bold text-[#185730]">
                  {formatInr(compactPrice)}{' '}
                  <span className="text-[10px] font-normal text-[#6B7A6D]">
                    {strings.mandiPerQuintal}
                  </span>
                </p>
                {trendStats && trendStats.changePct !== null && (
                  <p className={`text-[10px] font-semibold ${trendColor}`}>
                    {trendStats.changePct > 0 ? '+' : ''}
                    {trendStats.changePct}%
                  </p>
                )}
              </div>
            )}
            <span className="w-7 h-7 rounded-lg border border-[#CBE0C8] bg-[#E8F3E6] text-[#185730] flex items-center justify-center shrink-0">
              <ChevronUp size={15} aria-hidden="true" />
            </span>
          </div>
        </button>
      </section>
    );
  }

  return (
    <section
      aria-label={strings.mandiTitle}
      className={
        variant === 'dashboard'
          ? 'em-fade-in rounded-2xl bg-white border border-[#DCE6DA] shadow-[0_1px_2px_rgba(16,38,23,0.04)] overflow-hidden'
          : 'em-fade-in rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] p-3 space-y-2.5'
      }
    >
      {/* Header */}
      <div
        className={
          variant === 'dashboard'
            ? 'px-4 py-3 sm:px-5 sm:py-3.5 border-b border-[#EDF3EC] flex items-center justify-between gap-2'
            : 'flex items-center justify-between gap-2'
        }
      >
        <div className="min-w-0">
          <h2
            className={
              variant === 'dashboard'
                ? 'text-sm sm:text-base font-bold text-[#1A241B] truncate'
                : 'text-xs font-bold text-[#1A241B] truncate'
            }
          >
            {strings.mandiTitle}
          </h2>
          <p className="text-[11px] text-[#4A5A4C] truncate">
            {useProfileState && profile.state
              ? [profile.district, profile.state].filter(Boolean).join(', ')
              : strings.mandiAllIndia}
            {' · '}
            {data?.liveStatus === 'ok'
              ? `${strings.mandiLiveBadge} (${data.latestArrivalDate || data.todayIstDate})`
              : data?.trendSource === 'ceda_agmarknet_archive' && data.trendPeriodLabel
                ? `${strings.mandiHistoricalNote}: ${data.trendPeriodLabel}`
                : strings.mandiSubtitle}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {profile.state && (
            <button
              type="button"
              onClick={() => setUseProfileState((v) => !v)}
              className="em-press min-h-[34px] px-2.5 py-1 rounded-lg border border-[#DCE6DA] bg-white text-[11px] font-medium text-[#185730] hover:bg-[#E8F3E6] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              title={useProfileState ? strings.mandiAllIndia : profile.state}
            >
              <MapPin size={11} aria-hidden="true" />
              <span>{useProfileState ? profile.state : strings.mandiAllIndia}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void fetchMandiData()}
            disabled={isLoading}
            aria-label={strings.mandiRefresh}
            title={strings.mandiRefresh}
            className="em-press min-h-[34px] min-w-[34px] rounded-lg border border-[#DCE6DA] bg-white text-[#4A5A4C] hover:bg-[#E8F3E6] hover:text-[#185730] disabled:opacity-50 flex items-center justify-center cursor-pointer"
          >
            <RefreshCw
              size={14}
              className={isLoading ? 'animate-spin text-[#1F6E3E]' : ''}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            onClick={() => toggleCollapsed(true)}
            aria-expanded={true}
            aria-label={strings.mandiCollapse}
            title={strings.mandiCollapse}
            className="em-press min-h-[34px] min-w-[34px] rounded-lg border border-[#CBE0C8] bg-[#E8F3E6] text-[#185730] hover:bg-[#D9EAD6] flex items-center justify-center cursor-pointer"
          >
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Crop selector */}
      <div className={variant === 'dashboard' ? 'px-4 pt-3 sm:px-5 space-y-3' : 'space-y-2.5'}>
        {variant === 'sidebar' ? (
          <div className="flex items-center gap-2">
            <label htmlFor="sidebar-mandi-crop" className="sr-only">
              {strings.mandiTitle}
            </label>
            <select
              id="sidebar-mandi-crop"
              value={selectedCropKey}
              onChange={(e) => setSelectedCropKey(e.target.value)}
              className="w-full min-h-[38px] rounded-lg border border-[#CBD8C9] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1A241B] focus:border-[#1F6E3E] focus:outline-none cursor-pointer"
            >
              {CROP_OPTIONS.map((c) => (
                <option key={c.key} value={c.key}>
                  {strings.crops[c.key] || c.fallbackLabel}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {visibleCropOptions.map((c) => {
              const active = c.key === selectedCropKey;
              return (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setSelectedCropKey(c.key)}
                  className={`em-press min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1F6E3E] text-white'
                      : 'bg-[#F6FAF5] border border-[#DCE6DA] text-[#1A241B] hover:bg-[#E8F3E6]'
                  }`}
                >
                  {strings.crops[c.key] || c.fallbackLabel}
                </button>
              );
            })}
          </div>
        )}

        {/* Loading skeleton */}
        {isLoading && !data ? (
          <div className="py-4 space-y-2 animate-pulse">
            <div className="h-12 rounded-xl bg-[#E8F3E6]/70" />
            <div className="h-16 rounded-xl bg-[#F0F5EF]" />
          </div>
        ) : (
          <>
            {/* Live daily AGMARKNET rates OR honest configuration/empty notice */}
            {data?.liveStatus === 'ok' && data.liveSummary ? (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] p-2 text-center">
                    <p className="text-[10px] text-[#4A5A4C]">{strings.mandiModalPrice}</p>
                    <p className="text-sm font-bold text-[#185730] tabular-nums">
                      {formatInr(data.liveSummary.avgModalPrice)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] p-2 text-center">
                    <p className="text-[10px] text-[#4A5A4C]">{strings.mandiMinPrice}</p>
                    <p className="text-sm font-semibold text-[#1A241B] tabular-nums">
                      {formatInr(data.liveSummary.minPrice)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] p-2 text-center">
                    <p className="text-[10px] text-[#4A5A4C]">{strings.mandiMaxPrice}</p>
                    <p className="text-sm font-semibold text-[#1A241B] tabular-nums">
                      {formatInr(data.liveSummary.maxPrice)}
                    </p>
                  </div>
                </div>

                {/* Top live market rows */}
                <div className="divide-y divide-[#EDF3EC] border border-[#DCE6DA] rounded-xl bg-white overflow-hidden">
                  {data.records
                    .slice(0, variant === 'sidebar' ? 3 : 4)
                    .map((rec, idx) => (
                      <div
                        key={`${rec.market}-${rec.arrivalDate}-${idx}`}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#1A241B] truncate">
                            {[rec.market, rec.district, rec.state].filter(Boolean).join(', ')}
                          </p>
                          <p className="text-[11px] text-[#6B7A6D] truncate">
                            {rec.variety || rec.commodity} · {rec.arrivalDate}
                          </p>
                        </div>
                        <div className="text-end shrink-0 tabular-nums">
                          <p className="font-bold text-[#185730]">
                            {formatInr(rec.modalPrice)}{' '}
                            <span className="text-[10px] font-normal text-[#6B7A6D]">
                              {strings.mandiPerQuintal}
                            </span>
                          </p>
                          <p className="text-[10px] text-[#6B7A6D]">
                            {formatInr(rec.minPrice)}–{formatInr(rec.maxPrice)}
                          </p>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-white border border-[#DCE6DA] px-3 py-2 text-[11px] text-[#4A5A4C] flex items-start gap-2 leading-relaxed">
                <Info size={14} className="shrink-0 mt-0.5 text-[#1F6E3E]" aria-hidden="true" />
                <span>
                  {data?.liveStatus === 'missing_api_key'
                    ? strings.mandiNoLiveKeyNote
                    : data?.liveStatus === 'no_records'
                      ? strings.mandiNoRecords
                      : data?.reason || strings.mandiUnavailable}
                </span>
              </div>
            )}

            {/* Market Trend Sparkline (Live multi-day OR verified CEDA AGMARKNET historical archive) */}
            {data && data.trendSeries.length >= 2 && trendStats && (
              <div className="rounded-xl bg-white border border-[#DCE6DA] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-[#4A5A4C] truncate">
                      {strings.mandiTrendTitle}
                    </p>
                    <p className="text-sm font-bold text-[#1A241B] tabular-nums">
                      {formatInr(trendStats.latestModal)}{' '}
                      <span className="text-[11px] font-normal text-[#6B7A6D]">
                        {strings.mandiPerQuintal}
                      </span>
                    </p>
                  </div>
                  <div
                    className={`inline-flex items-center gap-1 text-xs font-bold tabular-nums shrink-0 ${trendColor}`}
                  >
                    {trendDir === 'up' ? (
                      <TrendingUp size={15} aria-hidden="true" />
                    ) : trendDir === 'down' ? (
                      <TrendingDown size={15} aria-hidden="true" />
                    ) : (
                      <Minus size={15} aria-hidden="true" />
                    )}
                    <span>
                      {trendStats.changePct !== null
                        ? `${trendStats.changePct > 0 ? '+' : ''}${trendStats.changePct}%`
                        : strings.mandiTrendFlat}
                    </span>
                  </div>
                </div>

                <TrendSparkline
                  points={data.trendSeries}
                  compact={variant === 'sidebar'}
                />

                <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-[#6B7A6D] tabular-nums pt-1 border-t border-[#EDF3EC]">
                  <span>
                    {strings.mandiMinPrice}: {formatInr(trendStats.periodMin)} ·{' '}
                    {strings.mandiMaxPrice}: {formatInr(trendStats.periodMax)}
                  </span>
                  <span>
                    {data.trendSource === 'live_agmarknet'
                      ? strings.mandiLiveBadge
                      : strings.mandiHistoricalNote}
                  </span>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Quick ask CTA */}
      {onAskMandiAdvice && (
        <div
          className={
            variant === 'dashboard'
              ? 'px-4 pb-3.5 pt-2 sm:px-5'
              : 'pt-0.5'
          }
        >
          <button
            type="button"
            onClick={handleAsk}
            className="em-press w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#CBE0C8] bg-[#E8F3E6] text-xs font-semibold text-[#185730] hover:bg-[#D9EAD6] transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Send size={13} aria-hidden="true" />
            <span className="truncate">{strings.mandiAskPriceAdvice}</span>
          </button>
        </div>
      )}
    </section>
  );
};
