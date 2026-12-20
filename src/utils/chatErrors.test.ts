import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyGeminiError,
  isTransientRetryableError,
  isUpstreamQuotaExhausted,
  resolveChatErrorMessage,
} from './chatErrors';
import { getStrings } from '../data/i18n';

test('classifies missing and invalid API key errors as non-retryable config/auth errors', () => {
  const missing = classifyGeminiError(new Error('MISSING_GEMINI_API_KEY'));
  assert.equal(missing.code, 'AI_NOT_CONFIGURED');
  assert.equal(missing.status, 503);
  assert.equal(missing.retryable, false);

  const invalid = classifyGeminiError(new Error('400 API_KEY_INVALID: API key not valid'));
  assert.equal(invalid.code, 'AI_AUTH_ERROR');
  assert.equal(invalid.status, 502);
  assert.equal(invalid.retryable, false);

  const forbidden = classifyGeminiError(new Error('403 PERMISSION_DENIED'));
  assert.equal(forbidden.code, 'AI_AUTH_ERROR');
  assert.equal(forbidden.retryable, false);
});

test('distinguishes daily AI quota exhaustion from temporary per-minute rate limits', () => {
  const daily = classifyGeminiError(
    new Error('429 Rate limit exceeded (limit: 10 requests per day on Free Tier)')
  );
  assert.equal(isUpstreamQuotaExhausted('limit: 10 requests per day on Free Tier'), true);
  assert.equal(daily.code, 'AI_QUOTA_EXCEEDED');
  assert.equal(daily.status, 429);
  assert.equal(daily.retryable, false);

  const burst = classifyGeminiError(
    new Error('429 RESOURCE_EXHAUSTED: rate limit exceeded, retry in 15s')
  );
  assert.equal(isUpstreamQuotaExhausted('429 RESOURCE_EXHAUSTED: retry in 15s'), false);
  assert.equal(burst.code, 'AI_RATE_LIMIT');
  assert.equal(burst.status, 429);
  assert.equal(burst.retryable, true);
});

test('classifies timeouts, service unavailability, network failures, and unknown errors separately', () => {
  const abortErr = new Error('The operation was aborted');
  abortErr.name = 'AbortError';
  const timeout = classifyGeminiError(abortErr);
  assert.equal(timeout.code, 'AI_TIMEOUT');
  assert.equal(timeout.status, 504);
  assert.equal(timeout.retryable, true);

  const deadline = classifyGeminiError(new Error('DEADLINE_EXCEEDED while calling model'));
  assert.equal(deadline.code, 'AI_TIMEOUT');

  const unavail = classifyGeminiError(new Error('503 Service UNAVAILABLE overloaded'));
  assert.equal(unavail.code, 'AI_UNAVAILABLE');
  assert.equal(unavail.status, 503);
  assert.equal(unavail.retryable, true);

  const net = classifyGeminiError(new TypeError('fetch failed'));
  assert.equal(net.code, 'NETWORK_ERROR');
  assert.equal(net.status, 502);
  assert.equal(net.retryable, true);

  const unknown = classifyGeminiError(new Error('Unexpected internal error'));
  assert.equal(unknown.code, 'AI_REQUEST_FAILED');
  assert.equal(unknown.status, 500);
  assert.equal(unknown.retryable, true);
});

test('auto-retry helper only retries transient AI_UNAVAILABLE errors', () => {
  assert.equal(isTransientRetryableError(new Error('503 UNAVAILABLE')), true);
  assert.equal(isTransientRetryableError(new Error('429 RESOURCE_EXHAUSTED')), false);
  assert.equal(isTransientRetryableError(new Error('requests per day on Free Tier')), false);
  assert.equal(isTransientRetryableError(new Error('API_KEY_INVALID')), false);
  assert.equal(isTransientRetryableError(new Error('Request timed out')), false);
  assert.equal(isTransientRetryableError(new Error('MISSING_GEMINI_API_KEY')), false);
});

test('resolves localized messages and retryability for English and Hindi error codes', () => {
  const en = getStrings('en');
  const hi = getStrings('hi');

  const enLimit = resolveChatErrorMessage({
    code: 'USAGE_LIMIT_REACHED',
    resetTimeLabel: '1 Jan, 5:30 AM',
    strings: en,
  });
  assert.equal(enLimit.isLimitReached, true);
  assert.equal(enLimit.retryable, false);
  assert.ok(enLimit.message.includes('1 Jan, 5:30 AM'));

  const hiLimit = resolveChatErrorMessage({
    code: 'USAGE_LIMIT_REACHED',
    resetTimeLabel: '1 जनवरी',
    strings: hi,
  });
  assert.equal(hiLimit.isLimitReached, true);
  assert.equal(hiLimit.retryable, false);
  assert.ok(hiLimit.message.includes('1 जनवरी'));
  assert.notEqual(hiLimit.message, enLimit.message);

  const hiRateLimit = resolveChatErrorMessage({
    code: 'AI_RATE_LIMIT',
    strings: hi,
  });
  assert.equal(hiRateLimit.isLimitReached, false);
  assert.equal(hiRateLimit.retryable, true);
  assert.notEqual(hiRateLimit.message, hiLimit.message);

  const hiAuth = resolveChatErrorMessage({
    code: 'AI_AUTH_ERROR',
    strings: hi,
  });
  assert.equal(hiAuth.retryable, false);
  assert.equal(hiAuth.isLimitReached, false);

  const hiNetwork = resolveChatErrorMessage({
    code: 'NETWORK_ERROR',
    strings: hi,
  });
  assert.equal(hiNetwork.retryable, true);
  assert.notEqual(hiNetwork.message, hiRateLimit.message);
});
