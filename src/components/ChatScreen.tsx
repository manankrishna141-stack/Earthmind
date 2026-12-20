import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Loader2,
  Menu,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  User,
  X,
} from 'lucide-react';
import { getStrings } from '../data/i18n';
import { isRtlLanguage } from '../data/languages';
import { useSpeech } from '../hooks/useSpeech';
import type {
  AllowedImageMime,
  ChatMessage,
  Conversation,
  FarmerProfile,
} from '../types/earthmind';
import type { UsageSummary } from '../types/usage';
import { validateImageUpload } from '../utils/validation';
import { ChatHistoryDrawer, ChatSidebarContent } from './ChatHistoryDrawer';
import { ChatMessageBubble } from './ChatMessageBubble';
import { EarthMindLogo } from './EarthMindLogo';
import { MandiPanel } from './MandiPanel';
import { ProfileModal } from './ProfileModal';
import { formatUsageResetTime, UsageIndicator, UsageModal } from './UsageIndicator';
import { WeatherWidget } from './WeatherWidget';

export interface PendingImage {
  data: string; // base64 without prefix
  mimeType: AllowedImageMime;
  fileName: string;
  previewUrl: string;
}

interface ChatScreenProps {
  language: string;
  profile: FarmerProfile;
  conversations: Conversation[];
  activeConversationId: string | null;
  messages: ChatMessage[];
  isLoading: boolean;
  errorMsg: string | null;
  limitReached: boolean;
  usage: UsageSummary | null;
  canRetry: boolean;
  userEmail: string | null;
  authError: string | null;
  isSigningIn: boolean;
  onSendMessage: (
    text: string,
    image: PendingImage | null,
    inputSource: 'text' | 'voice'
  ) => Promise<void>;
  onRetryLast: () => Promise<void>;
  onRefreshUsage: () => void;
  onNewChat: () => void;
  onSelectConversation: (conversationId: string) => void;
  onDeleteConversation: (conversationId: string) => void;
  onSaveProfile: (updated: FarmerProfile) => Promise<void>;
  onChangeLanguageScreen: () => void;
  onGoogleSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const ChatScreen: React.FC<ChatScreenProps> = ({
  language,
  profile,
  conversations,
  activeConversationId,
  messages,
  isLoading,
  errorMsg,
  limitReached,
  usage,
  canRetry,
  userEmail,
  authError,
  isSigningIn,
  onSendMessage,
  onRetryLast,
  onRefreshUsage,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  onSaveProfile,
  onChangeLanguageScreen,
  onGoogleSignIn,
  onSignOut,
}) => {
  const t = getStrings(language);
  const rtl = isRtlLanguage(language);

  const [inputText, setInputText] = useState('');
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastInputSourceRef = useRef<'text' | 'voice'>('text');

  const {
    isListening,
    isTranscribing,
    recordingState,
    interimText,
    voiceError,
    setVoiceError,
    ttsError,
    speakingMessageId,
    loadingAudioMessageId,
    startListening,
    stopListening,
    speakMessage,
    stopSpeaking,
  } = useSpeech(language);

  useEffect(() => {
    const syncHeight = () => {
      const el = textareaRef.current;
      if (!el) return;
      if (!inputText) {
        el.style.height = '';
        return;
      }
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
    };
    syncHeight();
    window.addEventListener('resize', syncHeight);
    return () => window.removeEventListener('resize', syncHeight);
  }, [inputText]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isLoading]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const check = validateImageUpload({ size: file.size, type: file.type });
    if (!check.ok) {
      setUploadError(check.reason === 'size' ? t.imageSizeError : t.imageTypeError);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] ?? '' : result;
      if (!base64) {
        setUploadError(t.imageTypeError);
        return;
      }
      setPendingImage({
        data: base64,
        mimeType: file.type as AllowedImageMime,
        fileName: file.name,
        previewUrl: result,
      });
    };
    reader.onerror = () => {
      setUploadError(t.imageTypeError);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = inputText.trim();
    if ((!trimmed && !pendingImage) || isLoading || limitReached) return;
    if (isListening) stopListening();
    setVoiceError(null);
    setUploadError(null);

    const imgToSend = pendingImage;
    const sourceToSend = lastInputSourceRef.current;
    lastInputSourceRef.current = 'text';
    setInputText('');
    setPendingImage(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = '';
    }
    await onSendMessage(trimmed, imgToSend, sourceToSend);
  };

  const handleStarterPrompt = async (prompt: string) => {
    if (isLoading || limitReached) return;
    await onSendMessage(prompt, null, 'text');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handleMicClick = () => {
    setUploadError(null);
    startListening(inputText, (transcript) => {
      if (transcript.trim()) {
        lastInputSourceRef.current = 'voice';
      }
      setInputText(transcript);
      textareaRef.current?.focus();
    });
  };

  const handleToggleSpeak = (msg: ChatMessage) => {
    if (speakingMessageId === msg.id || loadingAudioMessageId === msg.id) {
      stopSpeaking();
    } else {
      speakMessage(msg.id, msg.text, msg.language);
    }
  };

  const profileSummaryParts = [
    profile.name && profile.name !== 'Farmer' ? profile.name : '',
    [profile.district, profile.state].filter(Boolean).join(', '),
    profile.mainCrops ? profile.mainCrops.split(',').slice(0, 2).join(', ').trim() : '',
  ].filter(Boolean);

  return (
    <div dir={rtl ? 'rtl' : 'ltr'} className="h-[100dvh] bg-[#F6FAF5] flex overflow-hidden">
      {/* Persistent desktop chat & mandi sidebar */}
      <aside
        aria-label={t.chatHistory}
        className="hidden lg:flex w-80 shrink-0 bg-white border-e border-[#DCE6DA] flex-col"
      >
        <ChatSidebarContent
          strings={t}
          profile={profile}
          conversations={conversations}
          activeConversationId={activeConversationId}
          usage={usage}
          onOpenUsage={() => {
            onRefreshUsage();
            setUsageOpen(true);
          }}
          onNewChat={onNewChat}
          onSelectConversation={onSelectConversation}
          onDeleteConversation={onDeleteConversation}
          onChangeLanguage={onChangeLanguageScreen}
          onAskMandiAdvice={(prompt) => void handleStarterPrompt(prompt)}
        />
      </aside>

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Minimal header */}
        <header className="shrink-0 bg-white border-b border-[#DCE6DA] px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4 shadow-[0_1px_2px_rgba(16,38,23,0.03)]">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label={t.menuBtn}
              className="em-press lg:hidden min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#1A241B] hover:bg-[#E8F3E6] transition-colors cursor-pointer shrink-0"
            >
              <Menu size={22} aria-hidden="true" />
            </button>
            <div className="lg:hidden">
              <EarthMindLogo size="sm" />
            </div>
            <span className="hidden lg:inline text-sm font-semibold text-[#1A241B] truncate">
              {profileSummaryParts.length > 0 ? profileSummaryParts.join(' · ') : t.appName}
            </span>
            <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-[#CBE0C8] bg-[#E8F3E6] text-[10px] sm:text-[11px] font-semibold tracking-wide text-[#185730] whitespace-nowrap shrink-0">
              In Development
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <UsageIndicator
              usage={usage}
              strings={t}
              variant="header"
              onClick={() => {
                onRefreshUsage();
                setUsageOpen(true);
              }}
            />
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              aria-label={t.profileBtn}
              className="em-press min-h-[42px] min-w-[42px] sm:min-w-0 px-2.5 sm:px-3 py-1.5 rounded-xl border border-[#DCE6DA] bg-[#F6FAF5] hover:bg-[#E8F3E6] hover:border-[#1F6E3E] transition-colors inline-flex items-center justify-center gap-2 text-sm font-medium text-[#1A241B] cursor-pointer shrink-0"
            >
              <User size={18} className="text-[#1F6E3E]" aria-hidden="true" />
              <span className="hidden sm:inline truncate max-w-[130px]">
                {profile.name && profile.name !== 'Farmer' ? profile.name : t.profileBtn}
              </span>
            </button>
          </div>
        </header>

        {/* Main chat & dashboard area */}
        <main className="flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          <div className="max-w-4xl mx-auto flex flex-col min-h-full space-y-4">
            {/* Top live weather widget with animated icons & 5-day forecast preview */}
            <WeatherWidget
              language={language}
              strings={t}
              profile={profile}
              isChatActive={messages.length > 0}
              onAskWeatherAdvice={(prompt) => void handleStarterPrompt(prompt)}
            />

            {messages.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-start text-center py-3 sm:py-5 space-y-6">
                <div className="flex flex-col items-center">
                  <div className="mb-3">
                    <EarthMindLogo size="md" showWordmark={false} />
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-bold text-[#1A241B] tracking-tight max-w-lg text-balance">
                    {t.chatWelcome}
                  </h1>
                  <p className="mt-2 text-sm sm:text-base text-[#4A5A4C] max-w-md leading-relaxed">
                    {t.chatWelcomeSub}
                  </p>
                </div>

                <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-4 items-start text-start">
                  <div className="lg:col-span-5 grid grid-cols-1 gap-2.5">
                    {[t.prompt1, t.prompt2, t.prompt3].map((prompt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={isLoading || limitReached}
                        onClick={() => void handleStarterPrompt(prompt)}
                        className="em-press w-full min-h-[52px] px-4 py-3 rounded-xl bg-white border border-[#DCE6DA] text-sm font-medium text-[#1A241B] hover:bg-[#E8F3E6] hover:border-[#1F6E3E] disabled:opacity-50 disabled:hover:bg-white disabled:hover:border-[#DCE6DA] transition-colors text-start cursor-pointer shadow-[0_1px_2px_rgba(16,38,23,0.03)]"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>

                  <div className="lg:col-span-7">
                    <MandiPanel
                      strings={t}
                      profile={profile}
                      variant="dashboard"
                      onAskMandiAdvice={(prompt) => void handleStarterPrompt(prompt)}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4 pb-4">
              {messages.map((msg) => (
                <ChatMessageBubble
                  key={msg.id}
                  message={msg}
                  strings={t}
                  isSpeaking={speakingMessageId === msg.id}
                  isLoadingAudio={loadingAudioMessageId === msg.id}
                  onToggleSpeak={handleToggleSpeak}
                />
              ))}

              {isLoading && (
                <div className="em-msg-in flex justify-start" role="status" aria-live="polite">
                  <div className="inline-flex items-center gap-3 rounded-2xl rounded-bl-md bg-white border border-[#DCE6DA] px-4 py-3.5 text-sm text-[#4A5A4C] shadow-[0_1px_2px_rgba(16,38,23,0.04)]">
                    <span className="inline-flex items-center gap-1" aria-hidden="true">
                      <span className="em-dot w-2 h-2 rounded-full bg-[#1F6E3E]" />
                      <span className="em-dot w-2 h-2 rounded-full bg-[#1F6E3E]" />
                      <span className="em-dot w-2 h-2 rounded-full bg-[#1F6E3E]" />
                    </span>
                    <span>{t.thinking}</span>
                  </div>
                </div>
              )}

              {errorMsg && !(limitReached && usage) && (
                <div
                  role="alert"
                  className="em-fade-in rounded-xl bg-[#FDF2F2] border border-[#F5C6C6] p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 text-sm text-[#9B2C2C] leading-relaxed">
                    <AlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{errorMsg}</span>
                  </div>
                  {canRetry && (
                    <button
                      type="button"
                      onClick={() => void onRetryLast()}
                      className="em-press min-h-[40px] px-3.5 py-2 rounded-lg bg-white border border-[#E5B4B4] text-sm font-medium text-[#9B2C2C] hover:bg-[#FEECEC] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw size={15} aria-hidden="true" />
                      <span>{t.retryBtn}</span>
                    </button>
                  )}
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </div>
      </main>

      {/* Bottom message input area */}
      <footer className="shrink-0 bg-white border-t border-[#DCE6DA] px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-3.5 sm:pb-[max(0.875rem,env(safe-area-inset-bottom))]">
        <div className="max-w-3xl mx-auto">
          {/* Friendly persistent limit-reached notice */}
          {limitReached && usage && (
            <div
              role="alert"
              className="em-fade-in mb-2.5 px-3.5 py-2.5 rounded-xl bg-[#FDF2F2] border border-[#F5C6C6] flex flex-wrap items-center justify-between gap-2 text-sm text-[#9B2C2C]"
            >
              <span className="leading-snug">
                {t.usageLimitReachedMsg.replace(
                  '{resetTime}',
                  formatUsageResetTime(usage.nextResetAtMs, language)
                )}
              </span>
              <button
                type="button"
                onClick={() => setUsageOpen(true)}
                className="underline font-semibold cursor-pointer shrink-0"
              >
                {t.usageViewDetails}
              </button>
            </div>
          )}

          {/* Voice status / honest unsupported explanation */}
          {(isListening || isTranscribing) && (
            <div
              role="status"
              aria-live="polite"
              className="em-fade-in mb-2.5 px-3.5 py-2 rounded-xl bg-[#E8F3E6] border border-[#CBE0C8] text-sm text-[#185730]"
            >
              <div className="flex items-center justify-between gap-2 font-medium">
                <span className="inline-flex items-center gap-2">
                  {isTranscribing && (
                    <Loader2 size={15} className="animate-spin text-[#1F6E3E]" aria-hidden="true" />
                  )}
                  <span>
                    {isTranscribing
                      ? t.transcribingVoice
                      : recordingState === 'reconnecting'
                        ? t.reconnectingVoice
                        : t.listeningNow}
                  </span>
                </span>
                {isListening && (
                  <button
                    type="button"
                    onClick={stopListening}
                    className="underline cursor-pointer shrink-0"
                  >
                    {t.stopListening}
                  </button>
                )}
              </div>
              {interimText && !isTranscribing && (
                <p className="mt-1 text-xs text-[#2B5A3A] leading-relaxed">
                  {interimText}
                </p>
              )}
            </div>
          )}

          {voiceError === 'unsupported' && (
            <div
              role="status"
              className="mb-2.5 px-3.5 py-2.5 rounded-xl bg-[#FEF9EC] border border-[#EBD6A7] flex items-start justify-between gap-3 text-sm text-[#6B4E16]"
            >
              <div>
                <p className="font-semibold">{t.voiceNotSupportedTitle}</p>
                <p className="text-xs mt-0.5">{t.voiceNotSupportedDesc}</p>
              </div>
              <button
                type="button"
                onClick={() => setVoiceError(null)}
                aria-label={t.closeMenu}
                className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-black/5 cursor-pointer"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          )}

          {(voiceError === 'permission' ||
            voiceError === 'network' ||
            voiceError === 'mic-unavailable') && (
            <div
              role="alert"
              className="mb-2.5 px-3.5 py-2 rounded-xl bg-[#FDF2F2] border border-[#F5C6C6] text-sm text-[#9B2C2C] flex items-center justify-between gap-2"
            >
              <span>
                {voiceError === 'permission'
                  ? t.voicePermissionDenied
                  : voiceError === 'mic-unavailable'
                    ? t.voiceMicUnavailable
                    : t.voiceNetworkError}
              </span>
              <button
                type="button"
                onClick={() => setVoiceError(null)}
                aria-label={t.closeMenu}
                className="cursor-pointer shrink-0"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          )}

          {ttsError && (
            <p className="mb-2 text-xs text-[#6B4E16]" role="status">
              {t.ttsNotSupported}
            </p>
          )}

          {uploadError && (
            <div
              role="alert"
              className="mb-2.5 px-3.5 py-2 rounded-xl bg-[#FDF2F2] border border-[#F5C6C6] text-sm text-[#9B2C2C] flex items-center justify-between gap-2"
            >
              <span>{uploadError}</span>
              <button
                type="button"
                onClick={() => setUploadError(null)}
                aria-label={t.closeMenu}
                className="cursor-pointer"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Pending attached photo preview */}
          {pendingImage && (
            <div className="mb-2.5 p-2 rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] inline-flex items-center gap-3">
              <img
                src={pendingImage.previewUrl}
                alt={pendingImage.fileName}
                className="w-14 h-14 rounded-lg object-cover border border-[#CBD8C9]"
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#1A241B] truncate max-w-[180px]">
                  {pendingImage.fileName}
                </p>
                <p className="text-xs text-[#4A5A4C]">{t.photoTip}</p>
              </div>
              <button
                type="button"
                onClick={() => setPendingImage(null)}
                aria-label={t.removePhoto}
                className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-[#4A5A4C] hover:bg-[#FEECEC] hover:text-[#9B2C2C] cursor-pointer"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Input bar: Text + Photo + Voice + Send */}
          <form onSubmit={(e) => void handleSubmit(e)} className="flex items-end gap-1.5 sm:gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="hidden"
              aria-hidden="true"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={limitReached}
              aria-label={t.uploadPhoto}
              title={t.uploadPhoto}
              className="em-press h-[46px] w-[46px] sm:h-[48px] sm:w-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] text-[#1F6E3E] hover:bg-[#E8F3E6] hover:border-[#1F6E3E] disabled:opacity-45 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              <Camera size={21} aria-hidden="true" />
            </button>

            <div className="flex-1 min-w-0">
              <label htmlFor="chat-question-input" className="sr-only">
                {t.inputPlaceholder}
              </label>
              <textarea
                id="chat-question-input"
                ref={textareaRef}
                rows={1}
                value={inputText}
                maxLength={8000}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={t.inputPlaceholder}
                className="block w-full min-h-[46px] sm:min-h-[48px] max-h-32 resize-none rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3 sm:px-4 py-2.5 text-[15px] sm:text-base leading-6 text-[#1A241B] placeholder:text-[#6B7A6D] placeholder:truncate focus:border-[#1F6E3E] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1F6E3E]/20 overflow-y-auto transition-colors"
              />
            </div>

            <button
              type="button"
              onClick={handleMicClick}
              disabled={isTranscribing}
              aria-label={isListening ? t.stopListening : isTranscribing ? t.transcribingVoice : t.voiceInput}
              aria-pressed={isListening}
              title={isListening ? t.stopListening : isTranscribing ? t.transcribingVoice : t.voiceInput}
              className={`em-press h-[46px] w-[46px] sm:h-[48px] sm:w-[48px] rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-60 ${
                isListening
                  ? 'em-mic-active bg-[#9B2C2C] text-white border-[#9B2C2C]'
                  : 'border-[#CBD8C9] bg-[#F6FAF5] text-[#1F6E3E] hover:bg-[#E8F3E6] hover:border-[#1F6E3E]'
              }`}
            >
              {isTranscribing ? (
                <Loader2 size={20} className="animate-spin" aria-hidden="true" />
              ) : isListening ? (
                <MicOff size={20} aria-hidden="true" />
              ) : (
                <Mic size={21} aria-hidden="true" />
              )}
            </button>

            <button
              type="submit"
              disabled={isLoading || limitReached || (!inputText.trim() && !pendingImage)}
              aria-label={t.sendBtn}
              title={t.sendBtn}
              className="em-press h-[46px] w-[46px] sm:h-[48px] sm:w-auto sm:px-4 rounded-xl bg-[#1F6E3E] text-white hover:bg-[#185730] disabled:opacity-45 disabled:hover:bg-[#1F6E3E] flex items-center justify-center gap-2 shrink-0 transition-colors cursor-pointer"
            >
              <Send size={19} className={rtl ? 'rotate-180' : ''} aria-hidden="true" />
              <span className="hidden sm:inline font-semibold text-sm">{t.sendBtn}</span>
            </button>
          </form>

          <p className="mt-2 text-center text-[11px] sm:text-xs text-[#6B7A6D] leading-snug">
            {t.safetyNote}
          </p>
        </div>
      </footer>

      <ChatHistoryDrawer
        open={drawerOpen}
        language={language}
        strings={t}
        profile={profile}
        conversations={conversations}
        activeConversationId={activeConversationId}
        usage={usage}
        onOpenUsage={() => {
          onRefreshUsage();
          setUsageOpen(true);
        }}
        onClose={() => setDrawerOpen(false)}
        onNewChat={onNewChat}
        onSelectConversation={onSelectConversation}
        onDeleteConversation={onDeleteConversation}
        onChangeLanguage={onChangeLanguageScreen}
        onAskMandiAdvice={(prompt) => void handleStarterPrompt(prompt)}
      />

      <UsageModal
        open={usageOpen}
        usage={usage}
        language={language}
        strings={t}
        isSigningIn={isSigningIn}
        onClose={() => setUsageOpen(false)}
        onGoogleSignIn={onGoogleSignIn}
      />

      <ProfileModal
        open={profileOpen}
        profile={profile}
        userEmail={userEmail}
        authError={authError}
        isSigningIn={isSigningIn}
        onClose={() => setProfileOpen(false)}
        onSaveProfile={onSaveProfile}
        onGoogleSignIn={onGoogleSignIn}
        onSignOut={onSignOut}
      />
      </div>
    </div>
  );
};
