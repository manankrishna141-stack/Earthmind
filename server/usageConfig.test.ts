import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeUsageWindow,
  evaluateUsageState,
  getUsageConfig,
  isValidRequestId,
} from './usageConfig';

test('computes daily, weekly, and monthly reset windows deterministically', () => {
  const sample = Date.UTC(2026, 11, 19, 10, 30, 0); // Sat Dec 19 2026 10:30 UTC

  const daily = computeUsageWindow(sample, 'daily', 0);
  assert.equal(daily.lastResetAtMs, Date.UTC(2026, 11, 19, 0, 0, 0));
  assert.equal(daily.nextResetAtMs, Date.UTC(2026, 11, 20, 0, 0, 0));

  const weekly = computeUsageWindow(sample, 'weekly', 0);
  assert.equal(weekly.lastResetAtMs, Date.UTC(2026, 11, 14, 0, 0, 0)); // Monday
  assert.equal(weekly.nextResetAtMs, Date.UTC(2026, 11, 21, 0, 0, 0));

  const monthly = computeUsageWindow(sample, 'monthly', 0);
  assert.equal(monthly.lastResetAtMs, Date.UTC(2026, 11, 1, 0, 0, 0));
  assert.equal(monthly.nextResetAtMs, Date.UTC(2027, 0, 1, 0, 0, 0));
});

test('rolls over expired periods automatically and clamps remaining usage safely', () => {
  const cfg = getUsageConfig({ USAGE_LIMIT_STANDARD: '25', USAGE_PERIOD: 'daily' });
  assert.equal(cfg.isDevDefaultConfig, false);
  assert.equal(cfg.tiers.standard.totalLimit, 25);

  const now = Date.UTC(2026, 11, 19, 10, 0, 0);
  const expired = evaluateUsageState({
    userId: 'farmer_1',
    isAuthenticated: true,
    persistence: 'firestore',
    accountType: 'standard',
    stored: {
      used: 25,
      lastResetAtMs: Date.UTC(2026, 11, 18, 0, 0, 0),
      nextResetAtMs: Date.UTC(2026, 11, 19, 0, 0, 0),
    },
    nowMs: now,
    config: cfg,
  });

  assert.equal(expired.needsReset, true);
  assert.equal(expired.summary.used, 0);
  assert.equal(expired.summary.remaining, 25);
  assert.equal(expired.summary.isLimitReached, false);

  const activeFull = evaluateUsageState({
    userId: 'farmer_1',
    isAuthenticated: true,
    persistence: 'firestore',
    accountType: 'standard',
    stored: {
      used: 25,
      lastResetAtMs: Date.UTC(2026, 11, 19, 0, 0, 0),
      nextResetAtMs: Date.UTC(2026, 11, 20, 0, 0, 0),
    },
    nowMs: now,
    config: cfg,
  });

  assert.equal(activeFull.needsReset, false);
  assert.equal(activeFull.summary.used, 25);
  assert.equal(activeFull.summary.remaining, 0);
  assert.equal(activeFull.summary.isLimitReached, true);
});

test('validates idempotency request IDs strictly', () => {
  assert.equal(isValidRequestId('req_1766160000_abcd1234'), true);
  assert.equal(isValidRequestId('short'), false);
  assert.equal(isValidRequestId('../escape/path'), false);
  assert.equal(isValidRequestId(''), false);
  assert.equal(isValidRequestId(null), false);
});
