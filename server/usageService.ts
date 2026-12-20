import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import type { UsageAccountType, UsageRequestType, UsageSummary } from '../src/types/usage.ts';
import {
  evaluateUsageState,
  getUsageConfig,
  isValidRequestId,
  type StoredUsageState,
} from './usageConfig.ts';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
    if (parsed.projectId && parsed.apiKey && parsed.firestoreDatabaseId) {
      return {
        projectId: parsed.projectId,
        apiKey: parsed.apiKey,
        firestoreDatabaseId: parsed.firestoreDatabaseId,
      };
    }
    return null;
  } catch {
    return null;
  }
}

const fbConfig = loadFirebaseConfig();
const GUEST_COOKIE_NAME = 'em_guest_id';

export interface VerifiedIdentity {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

/**
 * Verifies a Firebase Auth ID token via Identity Toolkit REST API (no Admin IAM needed).
 * Rejects invalid, expired, or forged tokens strictly.
 */
export async function verifyBearerToken(req: Request): Promise<VerifiedIdentity | null> {
  if (!fbConfig) return null;
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length < 20) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fbConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || !/^[a-zA-Z0-9_-]{1,128}$/.test(user.localId)) {
      return null;
    }
    return {
      uid: user.localId,
      email: user.email ?? '',
      emailVerified: Boolean(user.emailVerified),
      idToken,
    };
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

export function getOrCreateGuestId(req: Request, res: Response): string {
  const cookies = parseCookies(req.headers.cookie);
  const existing = cookies[GUEST_COOKIE_NAME];
  if (existing && /^guest_[a-f0-9]{24}$/.test(existing)) {
    return existing;
  }
  const fresh = `guest_${crypto.randomBytes(12).toString('hex')}`;
  res.cookie(GUEST_COOKIE_NAME, fresh, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/',
  });
  return fresh;
}

// Per-user mutex + in-flight reservation count prevents concurrent requests from exceeding the limit.
const userLocks = new Map<string, Promise<void>>();
const inFlightReservations = new Map<string, number>();

async function withUserLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = userLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  userLocks.set(key, previous.then(() => gate));
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (userLocks.get(key) === gate) {
      userLocks.delete(key);
    }
  }
}

// In-memory store for unsigned guest sessions (authenticated farmers ALWAYS persist in Firestore).
const guestUsageStore = new Map<string, StoredUsageState>();
const guestReceipts = new Set<string>();

function getFirestoreDocUrl(relativePath: string): string {
  if (!fbConfig) throw new Error('FIREBASE_NOT_CONFIGURED');
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fbConfig.projectId)}/databases/${encodeURIComponent(fbConfig.firestoreDatabaseId)}/documents/${relativePath}`;
}

function getFirestoreDocName(relativePath: string): string {
  if (!fbConfig) throw new Error('FIREBASE_NOT_CONFIGURED');
  return `projects/${fbConfig.projectId}/databases/${fbConfig.firestoreDatabaseId}/documents/${relativePath}`;
}

function parseFirestoreTimestamp(field: { timestampValue?: string } | undefined): number {
  if (!field?.timestampValue) return 0;
  const parsed = Date.parse(field.timestampValue);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseFirestoreInt(field: { integerValue?: string } | undefined): number {
  if (!field?.integerValue) return 0;
  const parsed = Number.parseInt(field.integerValue, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

interface FirestoreUsageDoc {
  stored: StoredUsageState;
  updateTime: string;
  accountType: UsageAccountType;
}

async function readFirestoreUsage(
  uid: string,
  idToken: string
): Promise<FirestoreUsageDoc | null> {
  const url = getFirestoreDocUrl(`farmers/${uid}/usage/current`);
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`FIRESTORE_READ_USAGE_${res.status}:${txt.slice(0, 160)}`);
  }

  const doc = (await res.json()) as {
    updateTime?: string;
    fields?: {
      used?: { integerValue?: string };
      totalLimit?: { integerValue?: string };
      period?: { stringValue?: string };
      lastResetAt?: { timestampValue?: string };
      nextResetAt?: { timestampValue?: string };
      accountType?: { stringValue?: string };
    };
  };

  const rawTier = doc.fields?.accountType?.stringValue;
  const accountType: UsageAccountType = rawTier === 'extended' ? 'extended' : 'standard';

  return {
    updateTime: doc.updateTime ?? '',
    accountType,
    stored: {
      used: parseFirestoreInt(doc.fields?.used),
      lastResetAtMs: parseFirestoreTimestamp(doc.fields?.lastResetAt),
      nextResetAtMs: parseFirestoreTimestamp(doc.fields?.nextResetAt),
      accountType,
    },
  };
}

async function hasFirestoreUsageEvent(
  uid: string,
  requestId: string,
  idToken: string
): Promise<boolean> {
  if (!isValidRequestId(requestId)) return false;
  const url = getFirestoreDocUrl(`farmers/${uid}/usageEvents/${requestId}`);
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  return res.status === 200;
}

/**
 * Atomically writes the usage counter update AND the immutable idempotency receipt
 * in one Firestore REST `documents:commit` call using `currentDocument.updateTime` precondition.
 */
async function commitFirestoreUsageIncrement(params: {
  identity: VerifiedIdentity;
  requestId: string;
  requestType: UsageRequestType;
  accountType: UsageAccountType;
}): Promise<UsageSummary> {
  const config = getUsageConfig();
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fbConfig!.projectId)}/databases/${encodeURIComponent(fbConfig!.firestoreDatabaseId)}/documents:commit`;
  const usagePath = `farmers/${params.identity.uid}/usage/current`;
  const eventPath = `farmers/${params.identity.uid}/usageEvents/${params.requestId}`;

  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await readFirestoreUsage(params.identity.uid, params.identity.idToken);
    const nowMs = Date.now();
    const effectiveTier: UsageAccountType = existing?.accountType ?? params.accountType;
    const { summary } = evaluateUsageState({
      userId: params.identity.uid,
      isAuthenticated: true,
      persistence: 'firestore',
      accountType: effectiveTier,
      stored: existing?.stored ?? null,
      nowMs,
      config,
    });

    // If receipt already exists, return current usage cleanly without double-counting.
    if (await hasFirestoreUsageEvent(params.identity.uid, params.requestId, params.identity.idToken)) {
      return summary;
    }

    const nextUsed = Math.min(summary.totalLimit, summary.used + 1);
    const nextRemaining = Math.max(0, summary.totalLimit - nextUsed);

    const isRollover = existing !== null && nowMs >= existing.stored.nextResetAtMs;
    const isCreate = existing === null;

    const usageDocWrite: Record<string, unknown> = {
      update: {
        name: getFirestoreDocName(usagePath),
        fields: {
          uid: { stringValue: params.identity.uid },
          accountType: { stringValue: effectiveTier },
          totalLimit: { integerValue: String(summary.totalLimit) },
          used: { integerValue: String(nextUsed) },
          remaining: { integerValue: String(nextRemaining) },
          period: { stringValue: summary.period },
          lastResetAt: { timestampValue: new Date(summary.lastResetAtMs).toISOString() },
          nextResetAt: { timestampValue: new Date(summary.nextResetAtMs).toISOString() },
        },
      },
      updateTransforms: [
        {
          fieldPath: 'updatedAt',
          setToServerValue: 'REQUEST_TIME',
        },
      ],
      ...(isCreate
        ? { currentDocument: { exists: false } }
        : { currentDocument: { updateTime: existing.updateTime } }),
    };

    // Match Firestore rules diff().affectedKeys().hasOnly(...) explicitly on update
    if (!isCreate) {
      usageDocWrite.updateMask = {
        fieldPaths: isRollover
          ? ['used', 'remaining', 'lastResetAt', 'nextResetAt']
          : ['used', 'remaining'],
      };
    }

    const eventDocWrite: Record<string, unknown> = {
      update: {
        name: getFirestoreDocName(eventPath),
        fields: {
          id: { stringValue: params.requestId },
          uid: { stringValue: params.identity.uid },
          requestType: { stringValue: params.requestType },
          periodStartAt: { timestampValue: new Date(summary.lastResetAtMs).toISOString() },
        },
      },
      updateTransforms: [
        {
          fieldPath: 'createdAt',
          setToServerValue: 'REQUEST_TIME',
        },
      ],
      currentDocument: { exists: false },
    };

    const commitRes = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.identity.idToken}`,
      },
      body: JSON.stringify({ writes: [usageDocWrite, eventDocWrite] }),
    });

    if (commitRes.ok) {
      return {
        ...summary,
        used: nextUsed,
        remaining: nextRemaining,
        isLimitReached: nextRemaining <= 0,
      };
    }

    // Retry on concurrent write conflict (409 / FAILED_PRECONDITION)
    if ((commitRes.status === 409 || commitRes.status === 400) && attempt < 2) {
      continue;
    }

    const txt = await commitRes.text().catch(() => '');
    // If receipt already existed, avoid throwing and return current state.
    if (await hasFirestoreUsageEvent(params.identity.uid, params.requestId, params.identity.idToken)) {
      return summary;
    }
    throw new Error(`FIRESTORE_COMMIT_USAGE_${commitRes.status}:${txt.slice(0, 180)}`);
  }

  // Fallback read after retry exhaustion
  const finalDoc = await readFirestoreUsage(params.identity.uid, params.identity.idToken);
  return evaluateUsageState({
    userId: params.identity.uid,
    isAuthenticated: true,
    persistence: 'firestore',
    accountType: finalDoc?.accountType ?? params.accountType,
    stored: finalDoc?.stored ?? null,
    nowMs: Date.now(),
    config,
  }).summary;
}

export async function getCallerUsage(req: Request, res: Response): Promise<UsageSummary> {
  const config = getUsageConfig();
  const identity = await verifyBearerToken(req);
  const nowMs = Date.now();

  if (identity && fbConfig) {
    try {
      const existing = await readFirestoreUsage(identity.uid, identity.idToken);
      const { summary } = evaluateUsageState({
        userId: identity.uid,
        isAuthenticated: true,
        persistence: 'firestore',
        accountType: existing?.accountType ?? 'standard',
        stored: existing?.stored ?? null,
        nowMs,
        config,
      });
      return summary;
    } catch (error) {
      console.error(
        'EarthMind getCallerUsage Firestore error:',
        error instanceof Error ? error.message : String(error)
      );
      throw new Error('USAGE_STORE_UNAVAILABLE');
    }
  }

  const guestId = getOrCreateGuestId(req, res);
  const stored = guestUsageStore.get(guestId) ?? null;
  const { summary, needsReset } = evaluateUsageState({
    userId: guestId,
    isAuthenticated: false,
    persistence: 'session',
    accountType: 'guest',
    stored,
    nowMs,
    config,
  });
  if (needsReset) {
    guestUsageStore.set(guestId, {
      used: summary.used,
      lastResetAtMs: summary.lastResetAtMs,
      nextResetAtMs: summary.nextResetAtMs,
      accountType: 'guest',
    });
  }
  return summary;
}

export interface UsageReservation {
  allowed: boolean;
  alreadyCharged: boolean;
  summary: UsageSummary;
  commit: (requestType: UsageRequestType) => Promise<UsageSummary>;
  release: () => void;
}

/**
 * Checks the caller's usage limit atomically BEFORE invoking Gemini.
 * Reserves a temporary in-flight slot so parallel requests cannot exceed the allowance.
 * Call `commit()` ONLY after Gemini succeeds with a valid non-empty response.
 * Always call `release()` in a `finally` block.
 */
export async function reserveUsageSlot(
  req: Request,
  res: Response,
  rawRequestId: unknown
): Promise<UsageReservation> {
  const requestId = isValidRequestId(rawRequestId)
    ? rawRequestId
    : `req_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

  const identity = await verifyBearerToken(req);
  const lockKey = identity ? `uid:${identity.uid}` : `guest:${getOrCreateGuestId(req, res)}`;
  const config = getUsageConfig();

  return withUserLock(lockKey, async () => {
    const nowMs = Date.now();
    const pendingCount = inFlightReservations.get(lockKey) ?? 0;

    if (identity && fbConfig) {
      const existing = await readFirestoreUsage(identity.uid, identity.idToken);
      const { summary } = evaluateUsageState({
        userId: identity.uid,
        isAuthenticated: true,
        persistence: 'firestore',
        accountType: existing?.accountType ?? 'standard',
        stored: existing?.stored ?? null,
        nowMs,
        config,
      });

      const alreadyCharged = await hasFirestoreUsageEvent(
        identity.uid,
        requestId,
        identity.idToken
      );

      if (alreadyCharged) {
        return {
          allowed: true,
          alreadyCharged: true,
          summary,
          commit: async () => summary,
          release: () => {},
        };
      }

      if (summary.remaining - pendingCount <= 0) {
        return {
          allowed: false,
          alreadyCharged: false,
          summary,
          commit: async () => summary,
          release: () => {},
        };
      }

      inFlightReservations.set(lockKey, pendingCount + 1);
      let released = false;

      return {
        allowed: true,
        alreadyCharged: false,
        summary,
        commit: async (requestType: UsageRequestType) => {
          return withUserLock(lockKey, async () => {
            return commitFirestoreUsageIncrement({
              identity,
              requestId,
              requestType,
              accountType: summary.accountType,
            });
          });
        },
        release: () => {
          if (released) return;
          released = true;
          const current = inFlightReservations.get(lockKey) ?? 0;
          if (current <= 1) {
            inFlightReservations.delete(lockKey);
          } else {
            inFlightReservations.set(lockKey, current - 1);
          }
        },
      };
    }

    // Unsigned guest session tracking
    const guestId = getOrCreateGuestId(req, res);
    const stored = guestUsageStore.get(guestId) ?? null;
    const { summary, needsReset } = evaluateUsageState({
      userId: guestId,
      isAuthenticated: false,
      persistence: 'session',
      accountType: 'guest',
      stored,
      nowMs,
      config,
    });
    if (needsReset) {
      guestUsageStore.set(guestId, {
        used: summary.used,
        lastResetAtMs: summary.lastResetAtMs,
        nextResetAtMs: summary.nextResetAtMs,
        accountType: 'guest',
      });
    }

    const receiptKey = `${guestId}:${requestId}`;
    if (guestReceipts.has(receiptKey)) {
      return {
        allowed: true,
        alreadyCharged: true,
        summary,
        commit: async () => summary,
        release: () => {},
      };
    }

    if (summary.remaining - pendingCount <= 0) {
      return {
        allowed: false,
        alreadyCharged: false,
        summary,
        commit: async () => summary,
        release: () => {},
      };
    }

    inFlightReservations.set(lockKey, pendingCount + 1);
    let released = false;

    return {
      allowed: true,
      alreadyCharged: false,
      summary,
      commit: async () => {
        return withUserLock(lockKey, async () => {
          if (guestReceipts.has(receiptKey)) {
            return evaluateUsageState({
              userId: guestId,
              isAuthenticated: false,
              persistence: 'session',
              accountType: 'guest',
              stored: guestUsageStore.get(guestId) ?? null,
              nowMs: Date.now(),
              config,
            }).summary;
          }
          const latest = evaluateUsageState({
            userId: guestId,
            isAuthenticated: false,
            persistence: 'session',
            accountType: 'guest',
            stored: guestUsageStore.get(guestId) ?? null,
            nowMs: Date.now(),
            config,
          }).summary;
          const nextUsed = Math.min(latest.totalLimit, latest.used + 1);
          guestUsageStore.set(guestId, {
            used: nextUsed,
            lastResetAtMs: latest.lastResetAtMs,
            nextResetAtMs: latest.nextResetAtMs,
            accountType: 'guest',
          });
          guestReceipts.add(receiptKey);
          const nextRemaining = Math.max(0, latest.totalLimit - nextUsed);
          return {
            ...latest,
            used: nextUsed,
            remaining: nextRemaining,
            isLimitReached: nextRemaining <= 0,
          };
        });
      },
      release: () => {
        if (released) return;
        released = true;
        const current = inFlightReservations.get(lockKey) ?? 0;
        if (current <= 1) {
          inFlightReservations.delete(lockKey);
        } else {
          inFlightReservations.set(lockKey, current - 1);
        }
      },
    };
  });
}
