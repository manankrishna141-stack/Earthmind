import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import {
  buildEarthMindSystemInstruction,
  EARTHMIND_INSTRUCTION_VERSION,
  EARTHMIND_RESPONSE_SCHEMA,
  extractStreamableAnswer,
  parseEarthMindResponse,
  selectThinkingLevel,
} from './server/earthmindInstructions.ts';
import {
  classifyQueryRoute,
  deduplicateSources,
  extractCitationsFromInteractionOutputs,
} from './server/liveRouter.ts';
import {
  formatMandiContextForPrompt,
  getLiveMandiPrices,
  getMandiDashboardData,
} from './server/mandiService.ts';
import { REPORT_ANALYSIS_ENABLED } from './server/reportAnalysis.ts';
import { formatWeatherContextForPrompt, getLiveWeather } from './server/weatherService.ts';
import { getLanguageByCode } from './src/data/languages.ts';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  BLUEPRINT_LIMITS,
  type AllowedImageMime,
  type ChatRequestPayload,
  type SourceCitation,
} from './src/types/earthmind.ts';
import { cleanText, isValidLanguageCode, sanitizeFarmerProfile } from './src/utils/validation.ts';
import {
  applyConservativeAgriCorrection,
  getTranscriptionPrompt,
  normalizeAudioMimeType,
} from './src/utils/agriSpeechVocab.ts';
import {
  getOrCreateGuestId,
  getCallerUsage,
  reserveUsageSlot,
  type UsageReservation,
} from './server/usageService.ts';
import {
  getTtsInternalMetrics,
  prepareTtsText,
  PRIMARY_TTS_MODEL,
  streamSpeechFrames,
  synthesizeSpeechUnary,
} from './server/ttsService.ts';
import type { UsageRequestType } from './src/types/usage.ts';
import {
  classifyGeminiError,
  isTransientRetryableError,
} from './src/utils/chatErrors.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const MODEL_NAME = 'gemini-helium';
const FALLBACK_MODEL_NAME = 'gemini-3.5-flash-lite';
const CHAT_MODEL_ORDER = [MODEL_NAME, FALLBACK_MODEL_NAME] as const;
const TTS_MODEL_NAME = PRIMARY_TTS_MODEL;
const STT_MODEL_NAME = 'gemini-3.5-transcribe';
const MAX_HISTORY_TURNS = 8;
const MAX_HISTORY_TURN_CHARS = 1500;
const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB max decoded audio segment

// Audio TTS requires v1beta (SDK 3.0+ defaults to v1).
const audioAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

let cachedGeminiClient: GoogleGenAI | null = null;
let cachedGeminiApiKey: string | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('MISSING_GEMINI_API_KEY');
  }
  if (!cachedGeminiClient || cachedGeminiApiKey !== apiKey) {
    cachedGeminiApiKey = apiKey;
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedGeminiClient;
}

function isAllowedImageMime(value: unknown): value is AllowedImageMime {
  return (
    typeof value === 'string' &&
    (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(value)
  );
}

function estimateBase64Bytes(base64: string): number {
  const cleaned = base64.replace(/\s+/g, '');
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryDelayMs(message: string, fallbackMs: number): number {
  const match = message.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i);
  if (!match) return fallbackMs;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  const totalMs = (hours * 3600 + minutes * 60 + seconds) * 1000;
  if (!Number.isFinite(totalMs) || totalMs <= 0) return fallbackMs;
  // Cap cooldown at 24 hours to avoid unbounded stale state
  return Math.min(totalMs, 24 * 60 * 60 * 1000);
}

const chatModelCooldownUntil = new Map<string, number>();

function getCandidateChatModels(): string[] {
  const now = Date.now();
  const available = CHAT_MODEL_ORDER.filter(
    (model) => (chatModelCooldownUntil.get(model) ?? 0) <= now
  );
  // If every model is currently in cooldown, still allow trying the one expiring soonest.
  if (available.length > 0) return available;
  return [...CHAT_MODEL_ORDER].sort(
    (a, b) => (chatModelCooldownUntil.get(a) ?? 0) - (chatModelCooldownUntil.get(b) ?? 0)
  ).slice(0, 1);
}

function shouldFallbackModel(error: unknown): boolean {
  const code = classifyGeminiError(error).code;
  return code === 'AI_QUOTA_EXCEEDED' || code === 'AI_RATE_LIMIT' || code === 'AI_UNAVAILABLE';
}

function markModelCooldown(model: string, error: unknown): void {
  const classified = classifyGeminiError(error);
  const rawMsg = error instanceof Error ? error.message : String(error ?? '');
  if (classified.code === 'AI_QUOTA_EXCEEDED') {
    const cooldownMs = parseRetryDelayMs(rawMsg, 30 * 60 * 1000);
    chatModelCooldownUntil.set(model, Date.now() + cooldownMs);
    console.warn(
      `EarthMind chat model ${model} quota exhausted; falling back for ${Math.round(cooldownMs / 60000)}m.`
    );
  } else if (classified.code === 'AI_RATE_LIMIT') {
    const cooldownMs = parseRetryDelayMs(rawMsg, 60 * 1000);
    chatModelCooldownUntil.set(model, Date.now() + Math.min(cooldownMs, 5 * 60 * 1000));
    console.warn(`EarthMind chat model ${model} rate-limited; falling back temporarily.`);
  } else if (classified.code === 'AI_UNAVAILABLE') {
    chatModelCooldownUntil.set(model, Date.now() + 15 * 1000);
    console.warn(`EarthMind chat model ${model} temporarily unavailable; trying fallback model.`);
  }
}

async function callGeminiWithRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      // Retry ONLY transient service unavailability (503). Never auto-retry 429, quota, auth, or timeout.
      if (!isTransientRetryableError(error) || attempt === maxRetries) {
        throw error;
      }
      await delay(300 * (attempt + 1));
    }
  }
  throw lastError;
}

async function callGeminiWithModelFallback<T>(
  runForModel: (model: string) => Promise<T>
): Promise<T> {
  const candidates = getCandidateChatModels();
  let lastError: unknown;
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const hasNext = i < candidates.length - 1;
    try {
      return await callGeminiWithRetry(() => runForModel(model), hasNext ? 0 : 1);
    } catch (error) {
      lastError = error;
      if (shouldFallbackModel(error)) {
        markModelCooldown(model, error);
        if (hasNext) continue;
      }
      throw error;
    }
  }
  throw lastError;
}

// TTS caching, per-model cooldowns, and internal TTS usage metrics live in server/ttsService.ts.

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'EarthMind',
      instructionVersion: EARTHMIND_INSTRUCTION_VERSION,
      imageAnalysisEnabled: true,
      reportAnalysisEnabled: REPORT_ANALYSIS_ENABLED,
      liveWeatherEnabled: true,
      liveMandiConfigured: Boolean(process.env.DATA_GOV_IN_API_KEY?.trim()),
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
      cloudSttEnabled: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.get('/api/instructions/meta', (_req, res) => {
    res.json({
      assistantName: 'EarthMind',
      instructionVersion: EARTHMIND_INSTRUCTION_VERSION,
      reportAnalysisEnabled: REPORT_ANALYSIS_ENABLED,
    });
  });

  app.get('/api/usage', async (req, res) => {
    try {
      const usage = await getCallerUsage(req, res);
      return res.json({ usage });
    } catch (error) {
      console.error('EarthMind /api/usage error:', error instanceof Error ? error.message : String(error));
      return res.status(503).json({
        error: 'USAGE_UNAVAILABLE',
        message: 'Could not load usage details right now. Please try again.',
      });
    }
  });

  app.get('/api/weather', async (req, res) => {
    try {
      const location = cleanText(
        typeof req.query.location === 'string' ? req.query.location : '',
        120
      );
      const village = cleanText(
        typeof req.query.village === 'string' ? req.query.village : '',
        80
      );
      const district = cleanText(
        typeof req.query.district === 'string' ? req.query.district : '',
        80
      );
      const state = cleanText(
        typeof req.query.state === 'string' ? req.query.state : '',
        80
      );

      const weather = await getLiveWeather({
        explicitLocation: location || undefined,
        farmerProfile: { village, district, state },
      });
      return res.json(weather);
    } catch (error) {
      console.error(
        'EarthMind /api/weather error:',
        error instanceof Error ? error.message : String(error)
      );
      return res.status(503).json({
        status: 'unavailable',
        locationLabel: '',
        usedProfileLocation: false,
        fetchedAtIso: new Date().toISOString(),
        sources: [],
        reason: 'Could not load live weather right now.',
      });
    }
  });

  app.get('/api/mandi', async (req, res) => {
    try {
      const commodity = cleanText(
        typeof req.query.commodity === 'string' ? req.query.commodity : '',
        80
      );
      const state = cleanText(
        typeof req.query.state === 'string' ? req.query.state : '',
        80
      );
      const district = cleanText(
        typeof req.query.district === 'string' ? req.query.district : '',
        80
      );
      const market = cleanText(
        typeof req.query.market === 'string' ? req.query.market : '',
        80
      );

      const dashboard = await getMandiDashboardData({
        commodity: commodity || undefined,
        state: state || undefined,
        district: district || undefined,
        market: market || undefined,
      });
      return res.json(dashboard);
    } catch (error) {
      console.error(
        'EarthMind /api/mandi error:',
        error instanceof Error ? error.message : String(error)
      );
      return res.status(503).json({
        liveStatus: 'unavailable',
        commodity: 'Wheat',
        state: '',
        district: '',
        todayIstDate: '',
        hasTodayRecords: false,
        records: [],
        trendSeries: [],
        trendSource: 'none',
        popularCrops: [],
        fetchedAtIso: new Date().toISOString(),
        sources: [],
        reason: 'Could not load mandi prices right now.',
      });
    }
  });

  app.post('/api/chat', async (req, res) => {
    let reservation: UsageReservation | null = null;
    let clientAborted = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientAborted = true;
      }
    });

    try {
      const body = (req.body ?? {}) as Partial<ChatRequestPayload> & {
        requestId?: unknown;
        inputSource?: unknown;
        stream?: unknown;
      };
      const wantsStream =
        body.stream === true ||
        (typeof req.headers.accept === 'string' &&
          req.headers.accept.includes('text/event-stream'));
      const rawMessage = typeof body.message === 'string' ? body.message : '';
      const message = cleanText(rawMessage, BLUEPRINT_LIMITS.messageTextMax);
      const languageCode = isValidLanguageCode(body.language ?? '') ? String(body.language) : 'en';
      const languageInfo = getLanguageByCode(languageCode);
      const safeProfile = sanitizeFarmerProfile(body.farmerProfile ?? {});

      // Validate optional image upload
      let imagePart: { type: 'image'; mime_type: AllowedImageMime; data: string } | null = null;
      if (body.image !== undefined && body.image !== null) {
        if (typeof body.image !== 'object') {
          return res.status(400).json({ error: 'INVALID_IMAGE_PAYLOAD' });
        }
        const { data, mimeType } = body.image;
        if (!isAllowedImageMime(mimeType)) {
          return res.status(400).json({
            error: 'INVALID_IMAGE_TYPE',
            message: 'Please upload a JPEG, PNG, or WebP photograph.',
          });
        }
        if (typeof data !== 'string' || !data.trim()) {
          return res.status(400).json({
            error: 'EMPTY_IMAGE_DATA',
            message: 'The uploaded image could not be read.',
          });
        }
        const cleanedBase64 = data.includes(',') ? data.split(',')[1] ?? '' : data;
        if (!/^[A-Za-z0-9+/=\s]+$/.test(cleanedBase64)) {
          return res.status(400).json({
            error: 'INVALID_IMAGE_ENCODING',
            message: 'The uploaded image format is invalid.',
          });
        }
        if (estimateBase64Bytes(cleanedBase64) > BLUEPRINT_LIMITS.maxImageBytes) {
          return res.status(413).json({
            error: 'IMAGE_TOO_LARGE',
            message: 'Please choose an image smaller than 4 MB.',
          });
        }
        imagePart = {
          type: 'image',
          mime_type: mimeType,
          data: cleanedBase64.replace(/\s+/g, ''),
        };
      }

      if (!message && !imagePart) {
        return res.status(400).json({
          error: 'EMPTY_MESSAGE',
          message: 'Please enter a question or attach a crop photograph.',
        });
      }

      // Enforce per-user usage limit atomically BEFORE calling Gemini.
      // Empty messages are rejected above and never consume usage.
      try {
        reservation = await reserveUsageSlot(req, res, body.requestId);
      } catch (usageErr) {
        console.error(
          'EarthMind usage check error:',
          usageErr instanceof Error ? usageErr.message : String(usageErr)
        );
        return res.status(503).json({
          error: 'USAGE_UNAVAILABLE',
          retryable: true,
          message: 'Could not verify your usage limit right now. Please try again.',
        });
      }

      if (!reservation.allowed) {
        return res.status(429).json({
          error: 'USAGE_LIMIT_REACHED',
          retryable: false,
          message: 'You have reached your EarthMind usage limit for this period.',
          usage: reservation.summary,
        });
      }

      const requestType: UsageRequestType = imagePart
        ? 'image'
        : body.inputSource === 'voice'
          ? 'voice'
          : 'text';

      // Build sanitized multi-turn conversation input using stateless replay
      const rawHistory = Array.isArray(body.history) ? body.history : [];
      const boundedHistory = rawHistory
        .slice(-MAX_HISTORY_TURNS)
        .filter(
          (item): item is { role: 'user' | 'assistant'; text: string } =>
            Boolean(item) &&
            (item.role === 'user' || item.role === 'assistant') &&
            typeof item.text === 'string' &&
            item.text.trim().length > 0
        )
        .map((item) => ({
          role: item.role,
          text: cleanText(item.text, MAX_HISTORY_TURN_CHARS),
        }));

      const conversationHistoryBlock = boundedHistory.map((turn) =>
        turn.role === 'user'
          ? {
              type: 'user_input' as const,
              content: [{ type: 'text' as const, text: turn.text }],
            }
          : {
              type: 'model_output' as const,
              content: [{ type: 'text' as const, text: turn.text }],
            }
      );

      const currentTurnContent: Array<
        | { type: 'image'; mime_type: AllowedImageMime; data: string }
        | { type: 'text'; text: string }
      > = [];

      if (imagePart) {
        currentTurnContent.push(imagePart);
      }

      currentTurnContent.push({
        type: 'text',
        text:
          message ||
          `Please examine this crop or plant photograph and help me understand what it shows. Reply in ${languageInfo.englishName} (${languageInfo.nativeName}).`,
      });

      // Route question intelligently: Live Weather, Live Mandi Prices, Google Search Grounding, or General Q&A
      const route = classifyQueryRoute({
        message,
        hasImage: Boolean(imagePart),
        farmerProfile: safeProfile,
      });

      const [weatherResult, mandiResult] = await Promise.all([
        route.needsWeather
          ? getLiveWeather({
              explicitLocation: route.weatherLocationHint,
              farmerProfile: safeProfile,
            }).catch((err) => ({
              status: 'unavailable' as const,
              locationLabel: route.weatherLocationHint || safeProfile.district || '',
              usedProfileLocation: !route.weatherLocationHint,
              fetchedAtIso: new Date().toISOString(),
              sources: [],
              reason: err instanceof Error ? err.message : 'Weather lookup failed.',
            }))
          : Promise.resolve(null),
        route.needsMandi
          ? getLiveMandiPrices({
              message,
              farmerProfile: safeProfile,
            }).catch((err) => ({
              status: 'unavailable' as const,
              requestedCommodity: '',
              matchedCommodities: [],
              usedProfileLocation: false,
              records: [],
              todayIstDate: '',
              hasTodayRecords: false,
              fetchedAtIso: new Date().toISOString(),
              sources: [],
              reason: err instanceof Error ? err.message : 'Mandi lookup failed.',
            }))
          : Promise.resolve(null),
      ]);

      const liveContextBlocks: string[] = [];
      const liveDataSources: SourceCitation[] = [];

      if (weatherResult) {
        liveContextBlocks.push(formatWeatherContextForPrompt(weatherResult));
        liveDataSources.push(...weatherResult.sources);
      }
      if (mandiResult) {
        liveContextBlocks.push(formatMandiContextForPrompt(mandiResult));
        liveDataSources.push(...mandiResult.sources);
      }

      const ai = getGeminiClient();
      const thinkingLevel = selectThinkingLevel(Boolean(imagePart), message);
      const requestTimeoutMs = imagePart || route.needsWebSearch ? 35000 : 25000;
      const sdkOptions = {
        retries: { strategy: 'none' as const },
        timeout_ms: requestTimeoutMs,
      };
      const interactionInput = [
        ...conversationHistoryBlock,
        {
          type: 'user_input' as const,
          content: currentTurnContent,
        },
      ];

      const buildInstructionForTurn = (useGoogleSearch: boolean, extraContext?: string) =>
        buildEarthMindSystemInstruction({
          farmerProfile: safeProfile,
          appLanguageName: languageInfo.englishName,
          appLanguageNativeName: languageInfo.nativeName,
          hasImage: Boolean(imagePart),
          liveContext: [
            ...liveContextBlocks,
            ...(extraContext ? [extraContext] : []),
          ].join('\n\n'),
          useGoogleSearch,
        });

      const shouldFallbackFromSearchError = (err: unknown): boolean => {
        const classified = classifyGeminiError(err);
        if (
          classified.code === 'AI_QUOTA_EXCEEDED' ||
          classified.code === 'AI_RATE_LIMIT' ||
          classified.code === 'AI_UNAVAILABLE'
        ) {
          return true;
        }
        const msg = err instanceof Error ? err.message.toLowerCase() : String(err ?? '').toLowerCase();
        return msg.includes('google_search') || msg.includes('tool') || msg.includes('400');
      };

      const searchUnavailableNote =
        'LIVE WEB SEARCH STATUS: UNAVAILABLE right now (search quota/billing limit or service restriction). Answer carefully using verified general agricultural knowledge, honestly inform the farmer that live online search could not run right now, recommend checking official ICAR/KVK portals for latest announcements, and NEVER fabricate URLs or recent updates.';

      if (wantsStream) {
        let activeGoogleSearch = route.needsWebSearch;
        const openStream = (useSearch: boolean, extraCtx?: string) =>
          callGeminiWithModelFallback((model) =>
            ai.interactions.create(
              {
                model,
                input: interactionInput,
                system_instruction: buildInstructionForTurn(useSearch, extraCtx),
                generation_config: { thinking_level: thinkingLevel },
                ...(useSearch
                  ? { tools: [{ type: 'google_search' as const }] }
                  : {
                      response_format: {
                        type: 'text' as const,
                        mime_type: 'application/json' as const,
                        schema: EARTHMIND_RESPONSE_SCHEMA,
                      },
                    }),
                stream: true,
                store: false,
              },
              sdkOptions
            ) as unknown as Promise<AsyncIterable<Record<string, unknown>>>
          );

        let headersStarted = false;
        const ensureSseHeaders = () => {
          if (headersStarted || clientAborted || res.writableEnded) return;
          headersStarted = true;
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.setHeader('Connection', 'keep-alive');
          res.setHeader('X-Accel-Buffering', 'no');
          res.flushHeaders?.();
        };

        const sendSse = (event: string, data: Record<string, unknown>) => {
          if (clientAborted || res.writableEnded) return;
          ensureSseHeaders();
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };

        let fullRawText = '';
        let emittedAnswer = '';
        const collectedCitations: SourceCitation[] = [...liveDataSources];

        const consumeStream = async (streamObj: AsyncIterable<Record<string, unknown>>) => {
          for await (const event of streamObj) {
            if (clientAborted) break;
            const eventType = event.event_type;
            const delta = event.delta as Record<string, unknown> | undefined;

            if (eventType === 'step.delta' && delta?.type === 'text' && typeof delta.text === 'string') {
              fullRawText += delta.text;
              const partialAnswer = extractStreamableAnswer(fullRawText);
              if (partialAnswer.length > emittedAnswer.length) {
                const deltaText = partialAnswer.slice(emittedAnswer.length);
                emittedAnswer = partialAnswer;
                sendSse('delta', { text: deltaText, answer: emittedAnswer });
              }
            }

            if (eventType === 'step.delta' && Array.isArray(delta?.annotations)) {
              for (const ann of delta.annotations) {
                if (ann && typeof ann === 'object' && typeof (ann as Record<string, unknown>).url === 'string') {
                  const a = ann as Record<string, unknown>;
                  collectedCitations.push({
                    title: typeof a.title === 'string' ? a.title : '',
                    url: String(a.url),
                  });
                }
              }
            }

            if (eventType === 'interaction.complete' && event.interaction && typeof event.interaction === 'object') {
              const outputs = (event.interaction as Record<string, unknown>).outputs;
              collectedCitations.push(...extractCitationsFromInteractionOutputs(outputs));
            }

            if (event.step && typeof event.step === 'object') {
              collectedCitations.push(...extractCitationsFromInteractionOutputs([event.step]));
            }
          }
        };

        try {
          const stream = await openStream(activeGoogleSearch);
          if (clientAborted) return;
          await consumeStream(stream);
        } catch (searchErr) {
          if (activeGoogleSearch && !headersStarted && shouldFallbackFromSearchError(searchErr)) {
            console.warn(
              'EarthMind Google Search grounding unavailable; falling back to standard chat:',
              searchErr instanceof Error ? searchErr.message.slice(0, 180) : String(searchErr)
            );
            activeGoogleSearch = false;
            fullRawText = '';
            emittedAnswer = '';
            const fallbackStream = await openStream(false, searchUnavailableNote);
            if (clientAborted) return;
            await consumeStream(fallbackStream);
          } else {
            throw searchErr;
          }
        }

        if (clientAborted) {
          return;
        }

        const parsed = parseEarthMindResponse(fullRawText);
        if (!parsed.answer) {
          sendSse('error', {
            error: 'EMPTY_AI_RESPONSE',
            retryable: true,
            message: 'EarthMind received an incomplete response. Please try again.',
          });
          res.end();
          return;
        }

        let updatedUsage = reservation.summary;
        if (!reservation.alreadyCharged) {
          try {
            updatedUsage = await reservation.commit(requestType);
          } catch (commitErr) {
            console.error(
              'EarthMind usage commit warning:',
              commitErr instanceof Error ? commitErr.message : String(commitErr)
            );
          }
        }

        const finalSources = deduplicateSources(collectedCitations);
        sendSse('done', {
          ...parsed,
          ...(finalSources.length > 0 ? { sources: finalSources } : {}),
          usage: updatedUsage,
        });
        res.end();
        return;
      }

      let activeGoogleSearch = route.needsWebSearch;
      const runUnary = (useSearch: boolean, extraCtx?: string) =>
        callGeminiWithModelFallback((model) =>
          ai.interactions.create(
            {
              model,
              input: interactionInput,
              system_instruction: buildInstructionForTurn(useSearch, extraCtx),
              generation_config: { thinking_level: thinkingLevel },
              ...(useSearch
                ? { tools: [{ type: 'google_search' as const }] }
                : {
                    response_format: {
                      type: 'text' as const,
                      mime_type: 'application/json' as const,
                      schema: EARTHMIND_RESPONSE_SCHEMA,
                    },
                  }),
              store: false,
            },
            sdkOptions
          )
        );

      let interaction;
      try {
        interaction = await runUnary(activeGoogleSearch);
      } catch (searchErr) {
        if (activeGoogleSearch && shouldFallbackFromSearchError(searchErr)) {
          console.warn(
            'EarthMind Google Search grounding unavailable; falling back to standard chat:',
            searchErr instanceof Error ? searchErr.message.slice(0, 180) : String(searchErr)
          );
          activeGoogleSearch = false;
          interaction = await runUnary(false, searchUnavailableNote);
        } else {
          throw searchErr;
        }
      }

      const parsed = parseEarthMindResponse(interaction.output_text);
      if (!parsed.answer) {
        return res.status(502).json({
          error: 'EMPTY_AI_RESPONSE',
          retryable: true,
          message: 'EarthMind could not form a reply right now. Please try again.',
        });
      }

      // Do not charge if the caller cancelled/disconnected before completion.
      if (clientAborted) {
        return;
      }

      // Commit usage increment atomically ONLY after a valid AI response succeeds.
      let updatedUsage = reservation.summary;
      if (!reservation.alreadyCharged) {
        try {
          updatedUsage = await reservation.commit(requestType);
        } catch (commitErr) {
          console.error(
            'EarthMind usage commit warning:',
            commitErr instanceof Error ? commitErr.message : String(commitErr)
          );
        }
      }

      const searchCitations = extractCitationsFromInteractionOutputs(
        (interaction as unknown as Record<string, unknown>).outputs
      );
      const finalSources = deduplicateSources([...liveDataSources, ...searchCitations]);

      return res.json({
        ...parsed,
        ...(finalSources.length > 0 ? { sources: finalSources } : {}),
        usage: updatedUsage,
      });
    } catch (error) {
      const classified = classifyGeminiError(error);
      // Log safe technical summary server-side (never expose API keys or send raw stack to clients).
      const rawMsg = error instanceof Error ? error.message : String(error ?? '');
      const redactedMsg = rawMsg.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]');
      if (classified.code === 'AI_QUOTA_EXCEEDED' || classified.code === 'AI_RATE_LIMIT') {
        console.warn(`EarthMind /api/chat [${classified.code}]:`, redactedMsg.slice(0, 240));
      } else {
        console.error(`EarthMind /api/chat error [${classified.code}]:`, redactedMsg.slice(0, 320));
      }

      const errPayload = {
        error: classified.code,
        retryable: classified.retryable,
        message: classified.message,
      };

      if (res.headersSent) {
        if (!res.writableEnded && !clientAborted) {
          res.write(`event: error\ndata: ${JSON.stringify(errPayload)}\n\n`);
          res.end();
        }
        return;
      }
      return res.status(classified.status).json(errPayload);
    } finally {
      reservation?.release();
    }
  });

  app.get('/api/tts/metrics', (_req, res) => {
    return res.json({
      primaryModel: TTS_MODEL_NAME,
      metrics: getTtsInternalMetrics(),
    });
  });

  app.post('/api/tts', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { text?: unknown; language?: unknown };
      const rawText = typeof body.text === 'string' ? body.text : '';
      const cleaned = prepareTtsText(rawText);
      if (!cleaned) {
        return res.status(400).json({
          error: 'EMPTY_TTS_TEXT',
          message: 'No text provided for speech playback.',
        });
      }

      if (!audioAi) {
        return res.status(503).json({
          error: 'TTS_NOT_CONFIGURED',
          message: 'Neural speech service is not configured.',
        });
      }

      const languageCode = isValidLanguageCode(typeof body.language === 'string' ? body.language : '')
        ? String(body.language)
        : 'en';
      const callerKey = getOrCreateGuestId(req, res);

      const result = await synthesizeSpeechUnary({
        audioAi,
        text: rawText,
        languageCode,
        callerKey,
      });

      return res.json(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('EarthMind /api/tts error:', msg);
      return res.json({
        fallback: true,
        reason: 'unavailable',
      });
    }
  });

  app.post('/api/tts/stream', async (req, res) => {
    const abortController = new AbortController();
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        abortController.abort();
      }
    });

    try {
      const body = (req.body ?? {}) as { text?: unknown; language?: unknown };
      const rawText = typeof body.text === 'string' ? body.text : '';
      const cleaned = prepareTtsText(rawText);
      if (!cleaned) {
        return res.status(400).json({
          error: 'EMPTY_TTS_TEXT',
          message: 'No text provided for speech playback.',
        });
      }

      if (!audioAi) {
        return res.json({
          fallback: true,
          reason: 'not_configured',
        });
      }

      const languageCode = isValidLanguageCode(typeof body.language === 'string' ? body.language : '')
        ? String(body.language)
        : 'en';
      const callerKey = getOrCreateGuestId(req, res);

      let headersStarted = false;
      const ensureStreamHeaders = () => {
        if (headersStarted || clientClosed || res.writableEnded) return;
        headersStarted = true;
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
      };

      await streamSpeechFrames({
        audioAi,
        text: rawText,
        languageCode,
        callerKey,
        signal: abortController.signal,
        onFrame: (frame) => {
          if (clientClosed || res.writableEnded) return;
          // If fallback occurs before streaming any audio, respond with a clean JSON payload.
          if (frame.type === 'fallback' && !headersStarted) {
            res.json({
              fallback: true,
              reason: frame.reason,
              ...(frame.retryAfterSeconds ? { retryAfterSeconds: frame.retryAfterSeconds } : {}),
            });
            return;
          }
          ensureStreamHeaders();
          res.write(`${JSON.stringify(frame)}\n`);
        },
      });

      if (!clientClosed && !res.writableEnded) {
        res.end();
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('EarthMind /api/tts/stream error:', msg);
      if (!res.headersSent) {
        return res.json({ fallback: true, reason: 'unavailable' });
      }
      if (!clientClosed && !res.writableEnded) {
        res.write(`${JSON.stringify({ type: 'fallback', reason: 'unavailable' })}\n`);
        res.end();
      }
    }
  });

  app.post('/api/transcribe', async (req, res) => {
    try {
      if (!audioAi) {
        return res.status(503).json({
          error: 'STT_NOT_CONFIGURED',
          message: 'Cloud speech transcription is not configured.',
        });
      }

      const body = (req.body ?? {}) as {
        audioBase64?: unknown;
        mimeType?: unknown;
        language?: unknown;
      };

      const rawMime = typeof body.mimeType === 'string' ? body.mimeType : '';
      const normalizedMime = normalizeAudioMimeType(rawMime);
      if (!normalizedMime) {
        return res.status(400).json({
          error: 'INVALID_AUDIO_TYPE',
          message: 'Unsupported audio recording format.',
        });
      }

      const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64 : '';
      const cleanedBase64 = (rawAudio.includes(',') ? rawAudio.split(',')[1] ?? '' : rawAudio).replace(/\s+/g, '');
      if (!cleanedBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanedBase64)) {
        return res.status(400).json({
          error: 'INVALID_AUDIO_DATA',
          message: 'Recorded audio could not be read.',
        });
      }

      if (estimateBase64Bytes(cleanedBase64) > MAX_AUDIO_BYTES) {
        return res.status(413).json({
          error: 'AUDIO_TOO_LARGE',
          message: 'Recording segment is too long. Please speak in shorter parts.',
        });
      }

      const languageCode = isValidLanguageCode(typeof body.language === 'string' ? body.language : '')
        ? String(body.language)
        : 'hi';
      const languageInfo = getLanguageByCode(languageCode);

      const prompt = getTranscriptionPrompt({
        languageCode: languageInfo.code,
        englishName: languageInfo.englishName,
        nativeName: languageInfo.nativeName,
        sttLocale: languageInfo.sttLocale,
      });

      const interaction = await callGeminiWithRetry(
        () =>
          audioAi.interactions.create({
            model: STT_MODEL_NAME,
            input: [
              {
                type: 'audio',
                data: cleanedBase64,
                mime_type: normalizedMime,
              },
              {
                type: 'text',
                text: prompt,
              },
            ],
            store: false,
          }),
        1
      );

      const rawTranscript = (interaction.output_text ?? '').trim();
      const transcript = applyConservativeAgriCorrection(rawTranscript, languageInfo.code);

      return res.json({
        transcript,
        rawTranscript,
        locale: languageInfo.sttLocale,
        engine: STT_MODEL_NAME,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('EarthMind /api/transcribe error:', msg);
      return res.status(502).json({
        error: 'STT_UNAVAILABLE',
        message: 'Could not transcribe audio right now.',
      });
    }
  });

  // Mount Vite middleware in dev or serve static build in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EarthMind server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start EarthMind server:', err);
  process.exit(1);
});
