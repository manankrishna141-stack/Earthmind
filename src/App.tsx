import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { ChatScreen, type PendingImage } from './components/ChatScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LanguageScreen } from './components/LanguageScreen';
import { ProfileSetupScreen } from './components/ProfileSetupScreen';
import { getStrings } from './data/i18n';
import { getLanguageByCode } from './data/languages';
import { auth, googleProvider } from './firebase/config';
import {
  createConversationRecord,
  deleteConversationRecord,
  listFarmerConversations,
  loadConversationMessages,
  loadFarmerProfile,
  saveFarmerProfile,
  saveMessageRecord,
  updateConversationMeta,
} from './firebase/firestoreService';
import type {
  AppScreen,
  ChatMessage,
  Conversation,
  EarthMindApiResponse,
  FarmerProfile,
  SourceCitation,
} from './types/earthmind';
import type { UsageSummary } from './types/usage';
import { formatUsageResetTime } from './components/UsageIndicator';
import { resolveChatErrorMessage } from './utils/chatErrors';
import { createSafeId, generateConversationTitle, sanitizeFarmerProfile } from './utils/validation';

const DEFAULT_PROFILE: FarmerProfile = {
  name: 'Farmer',
  preferredLanguage: 'en',
  state: '',
  district: '',
  village: '',
  mainCrops: '',
  otherCrops: '',
  landArea: '',
  landUnit: 'acre',
  irrigationMethod: 'unknown',
  soilType: 'unknown',
  experience: '',
  seasonStage: '',
};

const LOCAL_PREF_KEY = 'earthmind_ui_pref_v1';

function readLocalOnboardingState(): {
  language: string;
  profile: FarmerProfile;
  completed: boolean;
} {
  try {
    const raw = window.localStorage.getItem(LOCAL_PREF_KEY);
    if (!raw) return { language: 'en', profile: DEFAULT_PROFILE, completed: false };
    const parsed = JSON.parse(raw) as {
      language?: string;
      profile?: Partial<FarmerProfile>;
      completed?: boolean;
    };
    const safeProfile = sanitizeFarmerProfile(parsed.profile ?? DEFAULT_PROFILE);
    return {
      language: parsed.language || safeProfile.preferredLanguage || 'en',
      profile: safeProfile,
      completed: Boolean(parsed.completed),
    };
  } catch {
    return { language: 'en', profile: DEFAULT_PROFILE, completed: false };
  }
}

function writeLocalOnboardingState(language: string, profile: FarmerProfile, completed: boolean) {
  try {
    window.localStorage.setItem(
      LOCAL_PREF_KEY,
      JSON.stringify({ language, profile, completed })
    );
  } catch {
    // Ignore storage quota errors
  }
}

const LOCAL_SOURCES_KEY = 'earthmind_msg_sources_v1';

function readCachedMessageSources(): Record<string, SourceCitation[]> {
  try {
    const raw = window.localStorage.getItem(LOCAL_SOURCES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SourceCitation[]>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveCachedMessageSources(messageId: string, sources?: SourceCitation[]) {
  if (!sources || sources.length === 0) return;
  try {
    const existing = readCachedMessageSources();
    const keys = Object.keys(existing);
    if (keys.length >= 120) {
      delete existing[keys[0]];
    }
    existing[messageId] = sources;
    window.localStorage.setItem(LOCAL_SOURCES_KEY, JSON.stringify(existing));
  } catch {
    // Ignore storage errors
  }
}

function attachCachedSources(messages: ChatMessage[]): ChatMessage[] {
  const cached = readCachedMessageSources();
  return messages.map((m) =>
    !m.sources && cached[m.id] ? { ...m, sources: cached[m.id] } : m
  );
}

function EarthMindApp() {
  const initialLocal = useRef(readLocalOnboardingState());

  const [screen, setScreen] = useState<AppScreen>(() =>
    initialLocal.current.completed ? 'chat' : 'language'
  );
  const [language, setLanguage] = useState<string>(initialLocal.current.language);
  const [profile, setProfile] = useState<FarmerProfile>(initialLocal.current.profile);
  const [hasCloudProfile, setHasCloudProfile] = useState(false);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messagesByConv, setMessagesByConv] = useState<Record<string, ChatMessage[]>>({});

  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [errorRetryable, setErrorRetryable] = useState(false);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [limitReachedError, setLimitReachedError] = useState(false);
  const isSubmittingRef = useRef(false);
  const lastFailedRequestRef = useRef<{
    text: string;
    image: PendingImage | null;
    requestId: string;
    inputSource: 'text' | 'voice';
  } | null>(null);

  const t = getStrings(language);

  const buildAuthHeaders = useCallback(async (targetUser: User | null): Promise<Record<string, string>> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (targetUser) {
      try {
        const token = await targetUser.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch {
        // Proceed without token if refresh fails transiently
      }
    }
    return headers;
  }, []);

  const refreshUsage = useCallback(
    async (targetUser: User | null) => {
      try {
        const headers = await buildAuthHeaders(targetUser);
        const res = await fetch('/api/usage', { method: 'GET', headers });
        if (!res.ok) return;
        const data = (await res.json()) as { usage?: UsageSummary };
        if (data.usage) {
          setUsage(data.usage);
          setLimitReachedError(Boolean(data.usage.isLimitReached));
        }
      } catch {
        // Leave existing usage untouched on transient fetch issues
      }
    },
    [buildAuthHeaders]
  );

  // Sync HTML lang and dir attributes whenever language changes
  useEffect(() => {
    const langInfo = getLanguageByCode(language);
    document.documentElement.lang = langInfo.code;
    document.documentElement.dir = langInfo.dir;
  }, [language]);

  // Listen to Firebase Auth readiness and hydrate cloud profile + history when signed in
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);

      if (!currentUser) {
        setHasCloudProfile(false);
        void refreshUsage(null);
        return;
      }

      void refreshUsage(currentUser);

      void (async () => {
        try {
          const remoteProfile = await loadFarmerProfile(currentUser.uid);
          if (remoteProfile) {
            setProfile(remoteProfile);
            setLanguage(remoteProfile.preferredLanguage);
            setHasCloudProfile(true);
            writeLocalOnboardingState(remoteProfile.preferredLanguage, remoteProfile, true);
            setScreen('chat');
          }
          const remoteConvs = await listFarmerConversations(currentUser.uid);
          setConversations(remoteConvs);
          if (remoteConvs.length > 0 && !activeConversationId) {
            const firstId = remoteConvs[0].id;
            setActiveConversationId(firstId);
            const firstMsgs = await loadConversationMessages(currentUser.uid, firstId);
            setMessagesByConv((prev) => ({ ...prev, [firstId]: attachCachedSources(firstMsgs) }));
          }
        } catch (err) {
          console.error('Failed to load farmer data from Firestore:', err);
        }
      })();
    });
    return unsubscribe;
  }, [refreshUsage]);

  const handleSelectLanguage = (code: string) => {
    setLanguage(code);
    setProfile((prev) => ({ ...prev, preferredLanguage: code }));
  };

  const handleContinueFromLanguage = () => {
    writeLocalOnboardingState(language, { ...profile, preferredLanguage: language }, false);
    if (screen === 'language' && initialLocal.current.completed && profile.name) {
      setScreen('chat');
    } else {
      setScreen('profile');
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch {
      setAuthError(t.authError);
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOut(auth);
      setHasCloudProfile(false);
      setConversations([]);
      setMessagesByConv({});
      setActiveConversationId(null);
      setChatError(null);
      setErrorRetryable(false);
      setLimitReachedError(false);
      lastFailedRequestRef.current = null;
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  const persistProfile = async (nextProfile: FarmerProfile) => {
    const safe = sanitizeFarmerProfile({ ...nextProfile, preferredLanguage: nextProfile.preferredLanguage });
    setProfile(safe);
    setLanguage(safe.preferredLanguage);
    writeLocalOnboardingState(safe.preferredLanguage, safe, true);
    initialLocal.current.completed = true;

    if (user && authReady) {
      setIsSavingProfile(true);
      try {
        await saveFarmerProfile(user.uid, safe, !hasCloudProfile);
        setHasCloudProfile(true);
      } catch (err) {
        console.error('Could not save profile to cloud:', err);
      } finally {
        setIsSavingProfile(false);
      }
    }
  };

  const handleCompleteProfileSetup = async (completedProfile: FarmerProfile) => {
    await persistProfile(completedProfile);
    setScreen('chat');
  };

  const handleUpdateProfileFromChat = async (updated: FarmerProfile) => {
    await persistProfile(updated);
  };

  const handleNewChat = useCallback(() => {
    setActiveConversationId(null);
    setChatError(null);
    setErrorRetryable(false);
    lastFailedRequestRef.current = null;
  }, []);

  const handleSelectConversation = useCallback(
    async (convId: string) => {
      setActiveConversationId(convId);
      setChatError(null);
      setErrorRetryable(false);
      if (user && !messagesByConv[convId]) {
        try {
          const loaded = await loadConversationMessages(user.uid, convId);
          setMessagesByConv((prev) => ({ ...prev, [convId]: attachCachedSources(loaded) }));
        } catch (err) {
          console.error('Failed to load messages:', err);
        }
      }
    },
    [messagesByConv, user]
  );

  const handleDeleteConversation = useCallback(
    async (convId: string) => {
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      setMessagesByConv((prev) => {
        const copy = { ...prev };
        delete copy[convId];
        return copy;
      });
      if (activeConversationId === convId) {
        setActiveConversationId(null);
      }
      if (user) {
        try {
          await deleteConversationRecord(user.uid, convId);
        } catch (err) {
          console.error('Failed to delete conversation:', err);
        }
      }
    },
    [activeConversationId, user]
  );

  const activeMessages = activeConversationId ? messagesByConv[activeConversationId] ?? [] : [];

  const sendMessage = useCallback(
    async (
      text: string,
      image: PendingImage | null,
      isRetry = false,
      inputSource: 'text' | 'voice' = 'text',
      existingRequestId?: string
    ) => {
      const displayQuestion = text || (image ? t.attachedPhoto : '');
      if (!displayQuestion && !image) return;
      if (isSubmittingRef.current) return;

      if (usage?.isLimitReached) {
        setLimitReachedError(true);
        setErrorRetryable(false);
        const resetLabel = formatUsageResetTime(usage.nextResetAtMs, language);
        const resolved = resolveChatErrorMessage({
          code: 'USAGE_LIMIT_REACHED',
          resetTimeLabel: resetLabel,
          strings: t,
        });
        setChatError(resolved.message);
        lastFailedRequestRef.current = null;
        return;
      }

      const requestId = existingRequestId || createSafeId('req');
      isSubmittingRef.current = true;
      setChatError(null);
      setErrorRetryable(false);
      setLimitReachedError(false);
      setIsChatLoading(true);
      lastFailedRequestRef.current = { text, image, requestId, inputSource };

      let convId = activeConversationId;
      let isBrandNewConv = false;
      const now = Date.now();

      if (!convId) {
        convId = createSafeId('conv');
        isBrandNewConv = true;
        const initialTitle = generateConversationTitle(displayQuestion, t.newChat);
        const newConv: Conversation = {
          id: convId,
          title: initialTitle,
          language,
          messageCount: 0,
          createdAtMs: now,
          updatedAtMs: now,
        };
        setConversations((prev) => [newConv, ...prev]);
        setActiveConversationId(convId);

        const newConvPromise =
          user && hasCloudProfile
            ? createConversationRecord(user.uid, {
                id: convId,
                title: initialTitle,
                language,
              }).catch((err) => {
                console.error('Could not create conversation in cloud:', err);
              })
            : Promise.resolve();
        // Do not block Gemini startup on Firestore conversation creation.
        void newConvPromise;
      }

      const existingMsgs = messagesByConv[convId] ?? [];
      // On retry, the failed user question is already the last entry in existingMsgs.
      // Exclude it from history so Gemini never receives the same question twice.
      const historySource =
        isRetry && existingMsgs[existingMsgs.length - 1]?.role === 'user'
          ? existingMsgs.slice(0, -1)
          : existingMsgs;
      const historyForApi = historySource.slice(-8).map((m) => ({
        role: m.role,
        text: m.text.slice(0, 1500),
      }));

      let updatedWithUser = existingMsgs;
      if (!isRetry) {
        const userMessage: ChatMessage = {
          id: createSafeId('msg'),
          role: 'user',
          text: displayQuestion,
          language,
          hasImage: Boolean(image),
          ...(image?.fileName ? { imageLabel: image.fileName } : {}),
          ...(image?.previewUrl ? { imagePreviewUrl: image.previewUrl } : {}),
          technicalTerms: [],
          createdAtMs: now,
        };
        updatedWithUser = [...existingMsgs, userMessage];
        setMessagesByConv((prev) => ({ ...prev, [convId!]: updatedWithUser }));

        if (user && hasCloudProfile) {
          void saveMessageRecord(user.uid, convId, userMessage).catch((err) => {
            console.error('Could not save user message:', err);
          });
        }
      }

      const streamingMsgId = createSafeId('msg');
      let hasInsertedStreamBubble = false;

      const upsertAssistantBubble = (
        textValue: string,
        terms: ChatMessage['technicalTerms'] = [],
        sources?: SourceCitation[]
      ) => {
        hasInsertedStreamBubble = true;
        const bubble: ChatMessage = {
          id: streamingMsgId,
          role: 'assistant',
          text: textValue,
          language,
          hasImage: false,
          technicalTerms: terms,
          ...(sources && sources.length > 0 ? { sources } : {}),
          createdAtMs: Date.now(),
        };
        setMessagesByConv((prev) => ({ ...prev, [convId!]: [...updatedWithUser, bubble] }));
        return bubble;
      };

      const removeIncompleteStreamBubble = () => {
        if (!hasInsertedStreamBubble) return;
        hasInsertedStreamBubble = false;
        setMessagesByConv((prev) => ({ ...prev, [convId!]: updatedWithUser }));
      };

      const requestController = new AbortController();
      let didTimeout = false;
      const clientTimeoutMs = image ? 42000 : 32000;
      const timeoutId = window.setTimeout(() => {
        didTimeout = true;
        requestController.abort();
      }, clientTimeoutMs);

      try {
        const headers = await buildAuthHeaders(user);
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { ...headers, Accept: 'text/event-stream, application/json' },
          signal: requestController.signal,
          body: JSON.stringify({
            requestId,
            inputSource,
            stream: true,
            message: text,
            language,
            farmerProfile: profile,
            history: historyForApi,
            ...(image
              ? {
                  image: {
                    data: image.data,
                    mimeType: image.mimeType,
                    fileName: image.fileName,
                  },
                }
              : {}),
          }),
        });

        const contentType = res.headers.get('content-type') || '';
        let payload: Partial<EarthMindApiResponse> & {
          error?: string;
          message?: string;
          retryable?: boolean;
          usage?: UsageSummary;
        } = {};
        let streamErrorCode: string | null = null;
        let streamErrorRetryable: boolean | undefined;

        if (res.ok && contentType.includes('text/event-stream') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            const events = buffer.split('\n\n');
            buffer = events.pop() ?? '';

            for (const block of events) {
              const lines = block.split('\n');
              let eventName = 'message';
              let dataStr = '';
              for (const line of lines) {
                if (line.startsWith('event:')) {
                  eventName = line.slice(6).trim();
                } else if (line.startsWith('data:')) {
                  dataStr += line.slice(5).trim();
                }
              }
              if (!dataStr) continue;
              let eventData: Record<string, unknown> = {};
              try {
                eventData = JSON.parse(dataStr) as Record<string, unknown>;
              } catch {
                continue;
              }

              if (eventName === 'delta' && typeof eventData.answer === 'string' && eventData.answer) {
                setIsChatLoading(false);
                upsertAssistantBubble(eventData.answer, []);
              } else if (eventName === 'done') {
                payload = eventData as typeof payload;
              } else if (eventName === 'error') {
                streamErrorCode =
                  typeof eventData.error === 'string' && eventData.error
                    ? eventData.error
                    : 'AI_REQUEST_FAILED';
                if (typeof eventData.retryable === 'boolean') {
                  streamErrorRetryable = eventData.retryable;
                }
                if (eventData.usage && typeof eventData.usage === 'object') {
                  payload = { ...payload, usage: eventData.usage as UsageSummary };
                }
              }
            }
          }
        } else {
          payload = (await res.json().catch(() => ({}))) as typeof payload;
        }

        if (payload.usage) {
          setUsage(payload.usage);
          setLimitReachedError(Boolean(payload.usage.isLimitReached));
        }

        const effectiveResetUsage = payload.usage ?? usage;
        const resetLabel = effectiveResetUsage
          ? formatUsageResetTime(effectiveResetUsage.nextResetAtMs, language)
          : '';

        if (res.status === 429 && payload.error === 'USAGE_LIMIT_REACHED') {
          removeIncompleteStreamBubble();
          const resolved = resolveChatErrorMessage({
            code: 'USAGE_LIMIT_REACHED',
            resetTimeLabel: resetLabel,
            strings: t,
          });
          setLimitReachedError(true);
          setErrorRetryable(false);
          setChatError(resolved.message);
          lastFailedRequestRef.current = null;
          if (!payload.usage) {
            void refreshUsage(user);
          }
          setIsChatLoading(false);
          return;
        }

        if (streamErrorCode && !payload.answer) {
          removeIncompleteStreamBubble();
          const resolved = resolveChatErrorMessage({
            code: streamErrorCode,
            resetTimeLabel: resetLabel,
            strings: t,
          });
          const canRetryThis =
            streamErrorRetryable !== undefined ? streamErrorRetryable : resolved.retryable;
          setLimitReachedError(resolved.isLimitReached);
          setErrorRetryable(canRetryThis && !resolved.isLimitReached);
          setChatError(resolved.message);
          if (!canRetryThis || resolved.isLimitReached) {
            lastFailedRequestRef.current = null;
          }
          if (resolved.isLimitReached) {
            void refreshUsage(user);
          }
          setIsChatLoading(false);
          return;
        }

        if (!res.ok || !payload.answer) {
          removeIncompleteStreamBubble();
          const errorCode = payload.error || (res.ok ? 'EMPTY_AI_RESPONSE' : 'AI_REQUEST_FAILED');
          const resolved = resolveChatErrorMessage({
            code: errorCode,
            resetTimeLabel: resetLabel,
            strings: t,
          });
          const canRetryThis =
            typeof payload.retryable === 'boolean' ? payload.retryable : resolved.retryable;
          setLimitReachedError(resolved.isLimitReached);
          setErrorRetryable(canRetryThis && !resolved.isLimitReached);
          setChatError(resolved.message);
          if (!canRetryThis || resolved.isLimitReached) {
            lastFailedRequestRef.current = null;
          }
          if (resolved.isLimitReached) {
            void refreshUsage(user);
          }
          setIsChatLoading(false);
          return;
        }

        const finalTerms = Array.isArray(payload.technicalTerms) ? payload.technicalTerms : [];
        const finalSources = Array.isArray(payload.sources) ? payload.sources : undefined;
        const assistantMessage = upsertAssistantBubble(payload.answer, finalTerms, finalSources);
        saveCachedMessageSources(assistantMessage.id, finalSources);
        const finalMessages = [...updatedWithUser, assistantMessage];
        lastFailedRequestRef.current = null;
        setErrorRetryable(false);

        const nextTitle =
          isBrandNewConv && payload.suggestedTitle
            ? payload.suggestedTitle
            : conversations.find((c) => c.id === convId)?.title ||
              generateConversationTitle(displayQuestion, t.newChat);

        setConversations((prev) =>
          prev
            .map((c) =>
              c.id === convId
                ? {
                    ...c,
                    title: nextTitle,
                    language,
                    messageCount: finalMessages.length,
                    updatedAtMs: Date.now(),
                  }
                : c
            )
            .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
        );

        if (user && hasCloudProfile) {
          void saveMessageRecord(user.uid, convId, assistantMessage)
            .then(() =>
              updateConversationMeta(user.uid, convId, {
                title: nextTitle,
                language,
                messageCount: finalMessages.length,
              })
            )
            .catch((err) => {
              console.error('Could not save EarthMind reply:', err);
            });
        }
      } catch {
        removeIncompleteStreamBubble();
        const resolved = resolveChatErrorMessage({
          code: didTimeout ? 'AI_TIMEOUT' : 'NETWORK_ERROR',
          strings: t,
        });
        setLimitReachedError(false);
        setErrorRetryable(resolved.retryable);
        setChatError(resolved.message);
      } finally {
        window.clearTimeout(timeoutId);
        isSubmittingRef.current = false;
        setIsChatLoading(false);
      }
    },
    [
      activeConversationId,
      buildAuthHeaders,
      conversations,
      hasCloudProfile,
      language,
      messagesByConv,
      profile,
      refreshUsage,
      t,
      usage,
      user,
    ]
  );

  const handleRetryLast = async () => {
    const last = lastFailedRequestRef.current;
    if (!last || !errorRetryable || limitReachedError || usage?.isLimitReached || isSubmittingRef.current) {
      return;
    }
    await sendMessage(last.text, last.image, true, last.inputSource, last.requestId);
  };

  if (screen === 'language') {
    return (
      <LanguageScreen
        selectedLanguage={language}
        onSelectLanguage={handleSelectLanguage}
        onContinue={handleContinueFromLanguage}
        userEmail={user?.email ?? null}
        onGoogleSignIn={handleGoogleSignIn}
        authError={authError}
        isSigningIn={isSigningIn}
      />
    );
  }

  if (screen === 'profile') {
    return (
      <ProfileSetupScreen
        language={language}
        initialProfile={profile}
        onComplete={handleCompleteProfileSetup}
        onBackToLanguage={() => setScreen('language')}
        isSaving={isSavingProfile}
      />
    );
  }

  return (
    <ChatScreen
      language={language}
      profile={profile}
      conversations={conversations}
      activeConversationId={activeConversationId}
      messages={activeMessages}
      isLoading={isChatLoading}
      errorMsg={chatError}
      limitReached={limitReachedError || Boolean(usage?.isLimitReached)}
      usage={usage}
      canRetry={errorRetryable && Boolean(lastFailedRequestRef.current) && !limitReachedError && !usage?.isLimitReached}
      userEmail={user?.email ?? null}
      authError={authError}
      isSigningIn={isSigningIn}
      onSendMessage={(text, img, source) => sendMessage(text, img, false, source)}
      onRetryLast={handleRetryLast}
      onRefreshUsage={() => void refreshUsage(user)}
      onNewChat={handleNewChat}
      onSelectConversation={(id) => void handleSelectConversation(id)}
      onDeleteConversation={(id) => void handleDeleteConversation(id)}
      onSaveProfile={handleUpdateProfileFromChat}
      onChangeLanguageScreen={() => setScreen('language')}
      onGoogleSignIn={handleGoogleSignIn}
      onSignOut={handleSignOut}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <EarthMindApp />
    </ErrorBoundary>
  );
}
