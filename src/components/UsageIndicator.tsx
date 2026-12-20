import React from 'react';
import { BarChart2, Clock, LogIn, X } from 'lucide-react';
import type { UIStrings } from '../data/i18n';
import { getLanguageByCode, isRtlLanguage } from '../data/languages';
import type { UsageSummary } from '../types/usage';

export function formatUsageResetTime(timestampMs: number, languageCode: string): string {
  const lang = getLanguageByCode(languageCode);
  const locale = lang.code === 'en' ? 'en-IN' : `${lang.code}-IN`;
  try {
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(timestampMs));
  } catch {
    return new Date(timestampMs).toLocaleString();
  }
}

export function getUsageBarTone(used: number, totalLimit: number): {
  barClass: string;
  textClass: string;
  bgClass: string;
  borderClass: string;
} {
  const ratio = totalLimit > 0 ? used / totalLimit : 0;
  if (ratio >= 1) {
    return {
      barClass: 'bg-[#B42318]',
      textClass: 'text-[#9B2C2C]',
      bgClass: 'bg-[#FDF2F2]',
      borderClass: 'border-[#F5C6C6]',
    };
  }
  if (ratio >= 0.8) {
    return {
      barClass: 'bg-[#B45309]',
      textClass: 'text-[#92400E]',
      bgClass: 'bg-[#FEF9EC]',
      borderClass: 'border-[#EBD6A7]',
    };
  }
  return {
    barClass: 'bg-[#1F6E3E]',
    textClass: 'text-[#185730]',
    bgClass: 'bg-[#E8F3E6]',
    borderClass: 'border-[#CBE0C8]',
  };
}

interface UsageIndicatorProps {
  usage: UsageSummary | null;
  strings: UIStrings;
  variant: 'header' | 'drawer';
  onClick: () => void;
}

export const UsageIndicator: React.FC<UsageIndicatorProps> = ({
  usage,
  strings,
  variant,
  onClick,
}) => {
  if (!usage) return null;

  const pct = usage.totalLimit > 0
    ? Math.min(100, Math.round((usage.used / usage.totalLimit) * 100))
    : 0;
  const tone = getUsageBarTone(usage.used, usage.totalLimit);
  const leftText = strings.usageLeftSummary.replace('{remaining}', String(usage.remaining));

  if (variant === 'header') {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={`${strings.usageTitle}: ${leftText}`}
        title={strings.usageViewDetails}
        className={`em-press min-h-[42px] px-2.5 sm:px-3 py-1.5 rounded-xl border ${tone.borderClass} ${tone.bgClass} ${tone.textClass} hover:brightness-[0.97] transition-all inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold tabular-nums cursor-pointer shrink-0`}
      >
        <BarChart2 size={15} aria-hidden="true" className="shrink-0" />
        <span>{leftText}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={strings.usageViewDetails}
      className="em-press w-full text-start rounded-xl border border-[#DCE6DA] bg-[#F6FAF5] hover:bg-[#E8F3E6] hover:border-[#1F6E3E]/40 p-3 transition-colors cursor-pointer"
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1A241B]">
          <BarChart2 size={14} className="text-[#1F6E3E] shrink-0" aria-hidden="true" />
          <span>{strings.usageTitle}</span>
        </span>
        <span className={`text-xs font-bold tabular-nums ${tone.textClass}`}>
          {leftText}
        </span>
      </div>
      <div className="h-2 w-full rounded-full bg-[#DCE6DA]/70 overflow-hidden">
        <div
          className={`h-full rounded-full transition-[width] duration-500 ease-out ${tone.barClass}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#4A5A4C] tabular-nums">
        <span>
          {strings.usageUsed}: {usage.used}
        </span>
        <span>
          {strings.usageTotalLimit}: {usage.totalLimit}
        </span>
      </div>
    </button>
  );
};

interface UsageModalProps {
  open: boolean;
  usage: UsageSummary | null;
  language: string;
  strings: UIStrings;
  isSigningIn: boolean;
  onClose: () => void;
  onGoogleSignIn: () => Promise<void>;
}

export const UsageModal: React.FC<UsageModalProps> = ({
  open,
  usage,
  language,
  strings,
  isSigningIn,
  onClose,
  onGoogleSignIn,
}) => {
  if (!open) return null;

  const rtl = isRtlLanguage(language);
  const pct = usage && usage.totalLimit > 0
    ? Math.min(100, Math.round((usage.used / usage.totalLimit) * 100))
    : 0;
  const tone = usage
    ? getUsageBarTone(usage.used, usage.totalLimit)
    : getUsageBarTone(0, 1);

  const periodLabel = usage
    ? usage.period === 'monthly'
      ? strings.usagePeriodMonthly
      : usage.period === 'weekly'
        ? strings.usagePeriodWeekly
        : strings.usagePeriodDaily
    : '';

  const resetFormatted = usage ? formatUsageResetTime(usage.nextResetAtMs, language) : '';

  return (
    <div
      className="em-fade-in fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#102617]/40"
      dir={rtl ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="usage-modal-title"
      onClick={onClose}
    >
      <div
        className="em-modal-in w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl border border-[#DCE6DA] overflow-hidden shadow-[0_12px_32px_rgba(16,38,23,0.12)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#DCE6DA] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#E8F3E6] text-[#1F6E3E] flex items-center justify-center shrink-0">
              <BarChart2 size={19} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id="usage-modal-title" className="text-lg font-bold text-[#1A241B] truncate">
                {strings.usageTitle}
              </h2>
              {periodLabel && (
                <p className="text-xs text-[#4A5A4C]">{periodLabel}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={strings.usageCloseBtn}
            className="em-press min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#4A5A4C] hover:bg-[#F6FAF5] cursor-pointer"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {!usage ? (
            <p className="text-sm text-[#4A5A4C] text-center py-6">{strings.usageUnavailable}</p>
          ) : (
            <>
              {/* Visual progress bar */}
              <div>
                <div className="flex items-baseline justify-between mb-2">
                  <span className="text-sm font-semibold text-[#1A241B]">
                    {strings.usageRemaining}
                  </span>
                  <span className={`text-2xl font-bold tabular-nums ${tone.textClass}`}>
                    {usage.remaining}{' '}
                    <span className="text-sm font-medium text-[#4A5A4C]">
                      {strings.usageQuestionsUnit}
                    </span>
                  </span>
                </div>
                <div
                  className="h-3 w-full rounded-full bg-[#E8F3E6] overflow-hidden"
                  role="progressbar"
                  aria-valuenow={usage.used}
                  aria-valuemin={0}
                  aria-valuemax={usage.totalLimit}
                  aria-label={strings.usageUsed}
                >
                  <div
                    className={`h-full rounded-full transition-[width] duration-500 ease-out ${tone.barClass}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>

              {/* Simple metric grid */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] p-3 text-center">
                  <p className="text-[11px] font-medium text-[#4A5A4C] leading-snug">
                    {strings.usageTotalLimit}
                  </p>
                  <p className="mt-1 text-lg font-bold text-[#1A241B] tabular-nums">
                    {usage.totalLimit}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] p-3 text-center">
                  <p className="text-[11px] font-medium text-[#4A5A4C] leading-snug">
                    {strings.usageUsed}
                  </p>
                  <p className="mt-1 text-lg font-bold text-[#1A241B] tabular-nums">
                    {usage.used}
                  </p>
                </div>
                <div className={`rounded-xl border p-3 text-center ${tone.bgClass} ${tone.borderClass}`}>
                  <p className={`text-[11px] font-medium leading-snug ${tone.textClass}`}>
                    {strings.usageRemaining}
                  </p>
                  <p className={`mt-1 text-lg font-bold tabular-nums ${tone.textClass}`}>
                    {usage.remaining}
                  </p>
                </div>
              </div>

              {/* Reset schedule */}
              <div className="rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] px-4 py-3 flex items-center gap-3">
                <Clock size={18} className="text-[#1F6E3E] shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#4A5A4C]">{strings.usageResetsOn}</p>
                  <p className="text-sm font-semibold text-[#1A241B]">{resetFormatted}</p>
                </div>
              </div>

              {/* Friendly limit-reached banner inside panel */}
              {usage.isLimitReached && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#FDF2F2] border border-[#F5C6C6] px-4 py-3 text-sm text-[#9B2C2C] leading-relaxed"
                >
                  {strings.usageLimitReachedMsg.replace('{resetTime}', resetFormatted)}
                </div>
              )}

              {/* Gentle sign-in nudge for unsigned guest users */}
              {!usage.isAuthenticated && (
                <div className="pt-3 border-t border-[#EDF3EC] flex flex-col gap-2.5">
                  <p className="text-xs text-[#4A5A4C] leading-relaxed">
                    {strings.usageGuestNote}
                  </p>
                  <button
                    type="button"
                    disabled={isSigningIn}
                    onClick={() => void onGoogleSignIn()}
                    className="em-press min-h-[44px] px-4 py-2 rounded-xl border border-[#CBD8C9] bg-white text-sm font-semibold text-[#1A241B] hover:bg-[#E8F3E6] hover:border-[#1F6E3E] inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <LogIn size={16} aria-hidden="true" />
                    <span>{strings.signInWithGoogle}</span>
                  </button>
                </div>
              )}
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            className="em-press w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-[#1F6E3E] text-white font-semibold hover:bg-[#185730] transition-colors cursor-pointer"
          >
            {strings.usageCloseBtn}
          </button>
        </div>
      </div>
    </div>
  );
};
