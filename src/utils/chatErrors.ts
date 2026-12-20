export type ChatErrorCode =
  | 'USAGE_LIMIT_REACHED'
  | 'USAGE_UNAVAILABLE'
  | 'AI_RATE_LIMIT'
  | 'AI_QUOTA_EXCEEDED'
  | 'AI_TIMEOUT'
  | 'AI_UNAVAILABLE'
  | 'AI_AUTH_ERROR'
  | 'AI_NOT_CONFIGURED'
  | 'EMPTY_AI_RESPONSE'
  | 'AI_REQUEST_FAILED'
  | 'NETWORK_ERROR'
  | 'INVALID_IMAGE_TYPE'
  | 'IMAGE_TOO_LARGE'
  | 'EMPTY_MESSAGE';

export interface ClassifiedGeminiError {
  code: ChatErrorCode;
  status: number;
  retryable: boolean;
  /** Safe user-facing English fallback (UI always prefers localized strings by `code`). */
  message: string;
}

/**
 * Checks whether an upstream Gemini error indicates exhausted daily/account quota
 * (as opposed to a short-lived per-minute rate limit).
 */
export function isUpstreamQuotaExhausted(rawMessage: string): boolean {
  const lower = (rawMessage || '').toLowerCase();
  return (
    lower.includes('per day') ||
    lower.includes('daily quota') ||
    lower.includes('requests per day') ||
    lower.includes('quota exceeded') ||
    (lower.includes('free tier') && lower.includes('limit'))
  );
}

/**
 * Classifies an upstream Gemini error into a structured, farmer-safe error code
 * without leaking API keys, credentials, or raw internal payloads.
 */
export function classifyGeminiError(error: unknown): ClassifiedGeminiError {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();

  if (raw === 'MISSING_GEMINI_API_KEY') {
    return {
      code: 'AI_NOT_CONFIGURED',
      status: 503,
      retryable: false,
      message: 'The AI service is not configured yet. Please contact the app administrator.',
    };
  }

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthenticated') ||
    /\b401\b/.test(lower) ||
    /\b403\b/.test(lower)
  ) {
    return {
      code: 'AI_AUTH_ERROR',
      status: 502,
      retryable: false,
      message: 'Could not authenticate with the AI service. Please verify the API key configuration.',
    };
  }

  if (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('deadline_exceeded')
  ) {
    return {
      code: 'AI_TIMEOUT',
      status: 504,
      retryable: true,
      message: 'The request took too long to respond. Please try again.',
    };
  }

  if (isUpstreamQuotaExhausted(raw)) {
    return {
      code: 'AI_QUOTA_EXCEEDED',
      status: 429,
      retryable: false,
      message: 'The AI service daily quota has been reached. Please try again later.',
    };
  }

  if (
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    /\b429\b/.test(lower)
  ) {
    return {
      code: 'AI_RATE_LIMIT',
      status: 429,
      retryable: true,
      message: 'The AI service is receiving too many requests right now. Please wait a moment and try again.',
    };
  }

  if (
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    /\b502\b/.test(lower) ||
    /\b503\b/.test(lower)
  ) {
    return {
      code: 'AI_UNAVAILABLE',
      status: 503,
      retryable: true,
      message: 'The AI service is temporarily unavailable. Please try again shortly.',
    };
  }

  if (lower.includes('fetch failed') || lower.includes('enotfound') || lower.includes('econnreset')) {
    return {
      code: 'NETWORK_ERROR',
      status: 502,
      retryable: true,
      message: 'Could not reach the AI service right now. Please check your connection and try again.',
    };
  }

  return {
    code: 'AI_REQUEST_FAILED',
    status: 500,
    retryable: true,
    message: 'A server error occurred while getting an answer. Please try again.',
  };
}

export interface ChatErrorStringsLike {
  networkError: string;
  usageLimitReachedMsg: string;
  usageUnavailable: string;
  imageTypeError: string;
  imageSizeError: string;
  errorAiRateLimit: string;
  errorAiQuotaExceeded: string;
  errorAiUnavailable: string;
  errorAiTimeout: string;
  errorAiAuth: string;
  errorAiNotConfigured: string;
  errorAiInvalidResponse: string;
  errorServer: string;
}

export function resolveChatErrorMessage(params: {
  code: string | undefined;
  resetTimeLabel?: string;
  strings: ChatErrorStringsLike;
}): {
  message: string;
  retryable: boolean;
  isLimitReached: boolean;
} {
  const { code, resetTimeLabel = '', strings } = params;

  switch (code) {
    case 'USAGE_LIMIT_REACHED':
      return {
        message: strings.usageLimitReachedMsg.replace('{resetTime}', resetTimeLabel),
        retryable: false,
        isLimitReached: true,
      };
    case 'USAGE_UNAVAILABLE':
      return {
        message: strings.usageUnavailable,
        retryable: true,
        isLimitReached: false,
      };
    case 'AI_RATE_LIMIT':
      return {
        message: strings.errorAiRateLimit,
        retryable: true,
        isLimitReached: false,
      };
    case 'AI_QUOTA_EXCEEDED':
      return {
        message: strings.errorAiQuotaExceeded,
        retryable: false,
        isLimitReached: false,
      };
    case 'AI_UNAVAILABLE':
      return {
        message: strings.errorAiUnavailable,
        retryable: true,
        isLimitReached: false,
      };
    case 'AI_TIMEOUT':
      return {
        message: strings.errorAiTimeout,
        retryable: true,
        isLimitReached: false,
      };
    case 'AI_AUTH_ERROR':
      return {
        message: strings.errorAiAuth,
        retryable: false,
        isLimitReached: false,
      };
    case 'AI_NOT_CONFIGURED':
      return {
        message: strings.errorAiNotConfigured,
        retryable: false,
        isLimitReached: false,
      };
    case 'EMPTY_AI_RESPONSE':
      return {
        message: strings.errorAiInvalidResponse,
        retryable: true,
        isLimitReached: false,
      };
    case 'INVALID_IMAGE_TYPE':
      return {
        message: strings.imageTypeError,
        retryable: false,
        isLimitReached: false,
      };
    case 'IMAGE_TOO_LARGE':
      return {
        message: strings.imageSizeError,
        retryable: false,
        isLimitReached: false,
      };
    case 'NETWORK_ERROR':
      return {
        message: strings.networkError,
        retryable: true,
        isLimitReached: false,
      };
    case 'AI_REQUEST_FAILED':
      return {
        message: strings.errorServer,
        retryable: true,
        isLimitReached: false,
      };
    default:
      return {
        message: strings.errorServer,
        retryable: true,
        isLimitReached: false,
      };
  }
}

/**
 * Returns true only for transient server errors that are safe to auto-retry once.
 * Never auto-retries rate limits (429), quota exhaustion, auth failures, or timeouts.
 */
export function isTransientRetryableError(error: unknown): boolean {
  const classified = classifyGeminiError(error);
  return classified.code === 'AI_UNAVAILABLE';
}
