import React, { useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, ExternalLink, ImageIcon, Loader2, Square, Volume2 } from 'lucide-react';
import type { UIStrings } from '../data/i18n';
import { isRtlLanguage } from '../data/languages';
import type { ChatMessage, SourceCitation } from '../types/earthmind';
import { formatReadableAnswer } from '../utils/validation';

function sanitizeClientSources(sources?: SourceCitation[]): SourceCitation[] {
  if (!Array.isArray(sources) || sources.length === 0) return [];
  const seen = new Set<string>();
  const valid: SourceCitation[] = [];
  for (const item of sources) {
    if (!item || typeof item.url !== 'string') continue;
    try {
      const parsed = new URL(item.url.trim());
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      const normalized = parsed.toString();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      valid.push({
        title: (item.title || '').trim() || parsed.hostname.replace(/^www\./, ''),
        url: normalized,
      });
    } catch {
      // Ignore malformed URLs
    }
  }
  return valid;
}

interface ChatMessageBubbleProps {
  message: ChatMessage;
  strings: UIStrings;
  isSpeaking: boolean;
  isLoadingAudio?: boolean;
  onToggleSpeak: (message: ChatMessage) => void;
}

export const ChatMessageBubble: React.FC<ChatMessageBubbleProps> = ({
  message,
  strings,
  isSpeaking,
  isLoadingAudio = false,
  onToggleSpeak,
}) => {
  const [termsOpen, setTermsOpen] = useState(false);
  const isUser = message.role === 'user';
  const msgRtl = isRtlLanguage(message.language);

  if (isUser) {
    return (
      <div className="em-msg-in flex justify-end">
        <div
          dir={msgRtl ? 'rtl' : 'ltr'}
          className="max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-br-md bg-[#1F6E3E] text-white px-4 py-3 sm:px-5 sm:py-3.5 shadow-[0_1px_2px_rgba(16,38,23,0.08)]"
        >
          {message.hasImage && (
            <div className="mb-2.5">
              {message.imagePreviewUrl ? (
                <img
                  src={message.imagePreviewUrl}
                  alt={message.imageLabel || strings.attachedPhoto}
                  className="max-h-52 rounded-xl object-cover border border-white/20"
                />
              ) : (
                <div className="inline-flex items-center gap-2 text-xs text-white/90 bg-white/15 rounded-lg px-2.5 py-1.5">
                  <ImageIcon size={14} aria-hidden="true" />
                  <span className="truncate max-w-[200px]">
                    {message.imageLabel || strings.attachedPhoto}
                  </span>
                </div>
              )}
            </div>
          )}
          <p className="text-base leading-relaxed whitespace-pre-wrap break-words">
            {message.text}
          </p>
        </div>
      </div>
    );
  }

  const paragraphs = formatReadableAnswer(message.text)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const safeSources = sanitizeClientSources(message.sources);

  return (
    <div className="em-msg-in flex justify-start">
      <div
        dir={msgRtl ? 'rtl' : 'ltr'}
        className="w-full max-w-[94%] sm:max-w-[84%] rounded-2xl rounded-bl-md bg-white border border-[#DCE6DA] px-4 py-3.5 sm:px-5 sm:py-4 text-[#1A241B] shadow-[0_1px_2px_rgba(16,38,23,0.04)]"
      >
        <div className="space-y-3 text-[15px] sm:text-base leading-[1.68] break-words">
          {paragraphs.map((para, idx) => (
            <p key={idx} className="whitespace-pre-wrap">
              {para}
            </p>
          ))}
        </div>

        {safeSources.length > 0 && (
          <div className="mt-3 pt-2.5 border-t border-[#EDF3EC]">
            <p className="text-xs font-semibold text-[#4A5A4C] mb-1.5">
              {strings.sourcesLabel}:
            </p>
            <div className="flex flex-wrap gap-2">
              {safeSources.map((src) => (
                <a
                  key={src.url}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#DCE6DA] bg-[#F6FAF5] text-xs font-medium text-[#185730] hover:bg-[#E8F3E6] hover:border-[#1F6E3E] transition-colors max-w-full"
                >
                  <ExternalLink size={12} className="shrink-0 text-[#1F6E3E]" aria-hidden="true" />
                  <span className="truncate max-w-[230px]">{src.title}</span>
                </a>
              ))}
            </div>
          </div>
        )}

        {/* Actions row: listen + expandable simple explanation toggle */}
        <div className="mt-3 pt-2.5 border-t border-[#EDF3EC] flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleSpeak(message)}
            aria-label={
              isSpeaking
                ? strings.stopSpeaking
                : isLoadingAudio
                  ? strings.preparingAudio
                  : strings.listenAnswer
            }
            aria-busy={isLoadingAudio}
            className="em-press min-h-[42px] px-3.5 py-1.5 rounded-xl border border-[#DCE6DA] bg-[#F6FAF5] text-sm font-medium text-[#1A241B] hover:bg-[#E8F3E6] hover:border-[#1F6E3E] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            {isLoadingAudio ? (
              <Loader2 size={15} className="animate-spin text-[#1F6E3E]" aria-hidden="true" />
            ) : isSpeaking ? (
              <Square size={14} className="fill-current text-[#1F6E3E]" aria-hidden="true" />
            ) : (
              <Volume2 size={16} className="text-[#1F6E3E]" aria-hidden="true" />
            )}
            <span>
              {isSpeaking
                ? strings.stopSpeaking
                : isLoadingAudio
                  ? strings.preparingAudio
                  : strings.listenAnswer}
            </span>
          </button>

          {message.technicalTerms && message.technicalTerms.length > 0 && (
            <button
              type="button"
              onClick={() => setTermsOpen((open) => !open)}
              aria-expanded={termsOpen}
              className="em-press min-h-[42px] px-3.5 py-1.5 rounded-xl border border-[#CBE0C8] bg-[#E8F3E6] text-sm font-semibold text-[#185730] hover:bg-[#D9EAD6] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
            >
              <BookOpen size={15} aria-hidden="true" />
              <span>
                {termsOpen ? strings.hideSimpleMeaning : strings.understandSimpleMeaning}
              </span>
              {termsOpen ? (
                <ChevronUp size={16} aria-hidden="true" />
              ) : (
                <ChevronDown size={16} aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        {/* Expandable technical term explanation box */}
        {termsOpen && message.technicalTerms && message.technicalTerms.length > 0 && (
          <div className="em-fade-in mt-3 rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] p-3.5 space-y-3">
            {message.technicalTerms.map((item, idx) => (
              <div
                key={`${item.term}-${idx}`}
                className={idx > 0 ? 'pt-3 border-t border-[#DCE6DA]' : ''}
              >
                <p className="text-sm font-semibold text-[#185730]">
                  {strings.technicalTermLabel}: {item.term}
                </p>
                <p className="mt-0.5 text-sm text-[#1A241B] leading-relaxed">
                  {item.simpleMeaning}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
