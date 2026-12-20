import type { UsageAccountType, UsagePeriod, UsageSummary } from '../src/types/usage.ts';

/**
 * CENTRAL EARTHMIND USAGE ALLOWANCE CONFIGURATION
 * ------------------------------------------------
 * Initial DEVELOPMENT configuration only — adjust these values directly
 * (or via environment variables) for production without changing any UI code.
 *
 * Environment overrides (optional):
 *   USAGE_PERIOD=daily|weekly|monthly
 *   USAGE_RESET_HOUR_UTC=0..23
 *   USAGE_LIMIT_STANDARD=30
 *   USAGE_LIMIT_EXTENDED=100
 *   USAGE_LIMIT_GUEST=10
 */

export interface TierAllowanceConfig {
  totalLimit: number;
  period: UsagePeriod;
  resetHourUtc: number;
}

export interface UsageConfig {
  isDevDefaultConfig: boolean;
  defaultPeriod: UsagePeriod;
  resetHourUtc: number;
  tiers: Record<UsageAccountType, TierAllowanceConfig>;
}

const VALID_PERIODS: readonly UsagePeriod[] = ['daily', 'weekly', 'monthly'];

function parsePeriod(raw: string | undefined, fallback: UsagePeriod): UsagePeriod {
  if (raw && (VALID_PERIODS as readonly string[]).includes(raw)) {
    return raw as UsagePeriod;
  }
  return fallback;
}

function parsePositiveInt(raw: string | undefined, fallback: number, max = 100000): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > max) return fallback;
  return parsed;
}

function parseHour(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 23) return fallback;
  return parsed;
}

export function getUsageConfig(env: NodeJS.ProcessEnv = process.env): UsageConfig {
  const defaultPeriod = parsePeriod(env.USAGE_PERIOD, 'daily');
  const resetHourUtc = parseHour(env.USAGE_RESET_HOUR_UTC, 0);
  const hasCustomOverride = Boolean(
    env.USAGE_LIMIT_STANDARD ||
      env.USAGE_LIMIT_EXTENDED ||
      env.USAGE_LIMIT_GUEST ||
      env.USAGE_PERIOD ||
      env.USAGE_RESET_HOUR_UTC
  );

  return {
    isDevDefaultConfig: !hasCustomOverride,
    defaultPeriod,
    resetHourUtc,
    tiers: {
      guest: {
        totalLimit: parsePositiveInt(env.USAGE_LIMIT_GUEST, 10),
        period: defaultPeriod,
        resetHourUtc,
      },
      standard: {
        totalLimit: parsePositiveInt(env.USAGE_LIMIT_STANDARD, 30),
        period: defaultPeriod,
        resetHourUtc,
      },
      extended: {
        totalLimit: parsePositiveInt(env.USAGE_LIMIT_EXTENDED, 100),
        period: defaultPeriod,
        resetHourUtc,
      },
    },
  };
}

export const REQUEST_ID_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;

export function isValidRequestId(id: unknown): id is string {
  return typeof id === 'string' && REQUEST_ID_REGEX.test(id);
}

/**
 * Computes the deterministic start and next reset timestamps (UTC epoch ms)
 * for the given period and reset hour.
 */
export function computeUsageWindow(
  nowMs: number,
  period: UsagePeriod,
  resetHourUtc = 0
): { lastResetAtMs: number; nextResetAtMs: number } {
  const now = new Date(nowMs);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();

  if (period === 'daily') {
    let startMs = Date.UTC(year, month, day, resetHourUtc, 0, 0, 0);
    if (nowMs < startMs) {
      startMs -= 24 * 60 * 60 * 1000;
    }
    return {
      lastResetAtMs: startMs,
      nextResetAtMs: startMs + 24 * 60 * 60 * 1000,
    };
  }

  if (period === 'weekly') {
    // Anchor week on Monday at resetHourUtc
    const dow = now.getUTCDay(); // 0 = Sun, 1 = Mon, ...
    const daysSinceMonday = (dow + 6) % 7;
    let startMs = Date.UTC(year, month, day - daysSinceMonday, resetHourUtc, 0, 0, 0);
    if (nowMs < startMs) {
      startMs -= 7 * 24 * 60 * 60 * 1000;
    }
    return {
      lastResetAtMs: startMs,
      nextResetAtMs: startMs + 7 * 24 * 60 * 60 * 1000,
    };
  }

  // Monthly: anchor on 1st of month at resetHourUtc
  let startMs = Date.UTC(year, month, 1, resetHourUtc, 0, 0, 0);
  if (nowMs < startMs) {
    startMs = Date.UTC(year, month - 1, 1, resetHourUtc, 0, 0, 0);
  }
  const startDate = new Date(startMs);
  const nextResetAtMs = Date.UTC(
    startDate.getUTCFullYear(),
    startDate.getUTCMonth() + 1,
    1,
    resetHourUtc,
    0,
    0,
    0
  );
  return {
    lastResetAtMs: startMs,
    nextResetAtMs,
  };
}

export interface StoredUsageState {
  used: number;
  lastResetAtMs: number;
  nextResetAtMs: number;
  accountType?: UsageAccountType;
}

/**
 * Resolves the effective usage summary at `nowMs`, rolling over cleanly
 * when the previous period has elapsed.
 */
export function evaluateUsageState(params: {
  userId: string;
  isAuthenticated: boolean;
  persistence: 'firestore' | 'session';
  accountType: UsageAccountType;
  stored: StoredUsageState | null;
  nowMs: number;
  config: UsageConfig;
}): { summary: UsageSummary; needsReset: boolean } {
  const tier = params.config.tiers[params.accountType] ?? params.config.tiers.standard;
  const freshWindow = computeUsageWindow(params.nowMs, tier.period, tier.resetHourUtc);

  let used = 0;
  let lastResetAtMs = freshWindow.lastResetAtMs;
  let nextResetAtMs = freshWindow.nextResetAtMs;
  let needsReset = false;

  if (!params.stored) {
    needsReset = true;
  } else if (params.nowMs >= params.stored.nextResetAtMs) {
    // Period expired: reset usage cleanly for the new window
    used = 0;
    lastResetAtMs = freshWindow.lastResetAtMs;
    nextResetAtMs = freshWindow.nextResetAtMs;
    needsReset = true;
  } else {
    used = Math.max(0, Math.min(tier.totalLimit, Math.floor(params.stored.used)));
    lastResetAtMs = params.stored.lastResetAtMs;
    nextResetAtMs = params.stored.nextResetAtMs;
  }

  const remaining = Math.max(0, tier.totalLimit - used);

  return {
    needsReset,
    summary: {
      userId: params.userId,
      accountType: params.accountType,
      isAuthenticated: params.isAuthenticated,
      persistence: params.persistence,
      totalLimit: tier.totalLimit,
      used,
      remaining,
      period: tier.period,
      lastResetAtMs,
      nextResetAtMs,
      isLimitReached: remaining <= 0,
      isDevDefaultConfig: params.config.isDevDefaultConfig,
    },
  };
}
