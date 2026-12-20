/**
 * Shared usage-limit types for EarthMind.
 * All authoritative counts are computed and enforced on the backend.
 */

export type UsagePeriod = 'daily' | 'weekly' | 'monthly';
export type UsageAccountType = 'guest' | 'standard' | 'extended';
export type UsageRequestType = 'text' | 'voice' | 'image';

export interface UsageSummary {
  userId: string;
  accountType: UsageAccountType;
  isAuthenticated: boolean;
  persistence: 'firestore' | 'session';
  totalLimit: number;
  used: number;
  remaining: number;
  period: UsagePeriod;
  lastResetAtMs: number;
  nextResetAtMs: number;
  isLimitReached: boolean;
  isDevDefaultConfig: boolean;
}
