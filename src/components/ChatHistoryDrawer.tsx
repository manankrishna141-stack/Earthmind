import React from 'react';
import { Globe, MessageSquare, Plus, Trash2, X } from 'lucide-react';
import type { UIStrings } from '../data/i18n';
import { isRtlLanguage } from '../data/languages';
import type { Conversation, FarmerProfile } from '../types/earthmind';
import type { UsageSummary } from '../types/usage';
import { EarthMindLogo } from './EarthMindLogo';
import { MandiPanel } from './MandiPanel';
import { UsageIndicator } from './UsageIndicator';

interface ChatSidebarContentProps {
  strings: UIStrings;
  profile: FarmerProfile;
  conversations: Conversation[];
  activeConversationId: string | null;
  usage: UsageSummary | null;
  onOpenUsage: () => void;
  onNewChat: () => void;
  onSelectConversation: (conversationId: string) => void;
  onDeleteConversation: (conversationId: string) => void;
  onChangeLanguage: () => void;
  onAskMandiAdvice?: (promptText: string) => void;
  onClose?: () => void;
}

export const ChatSidebarContent: React.FC<ChatSidebarContentProps> = ({
  strings,
  profile,
  conversations,
  activeConversationId,
  usage,
  onOpenUsage,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  onChangeLanguage,
  onAskMandiAdvice,
  onClose,
}) => {
  return (
    <>
      <div className="px-4 py-3.5 border-b border-[#DCE6DA] flex items-center justify-between gap-2">
        <EarthMindLogo size="sm" />
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={strings.closeMenu}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#4A5A4C] hover:bg-[#F6FAF5] hover:text-[#1A241B] cursor-pointer"
          >
            <X size={20} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="p-3 border-b border-[#EDF3EC]">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onClose?.();
          }}
          className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-[#1F6E3E] text-white font-semibold hover:bg-[#185730] transition-colors flex items-center justify-center gap-2 cursor-pointer"
        >
          <Plus size={19} aria-hidden="true" />
          <span>{strings.newChat}</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        <div>
          <h2 className="px-2 mb-2 text-xs font-semibold text-[#4A5A4C]">
            {strings.chatHistory}
          </h2>

          {conversations.length === 0 ? (
            <p className="px-2 py-4 text-sm text-[#4A5A4C] text-center">
              {strings.noHistoryYet}
            </p>
          ) : (
            <ul className="space-y-1">
              {conversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                return (
                  <li key={conv.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(conv.id);
                        onClose?.();
                      }}
                      className={`flex-1 min-w-0 min-h-[44px] px-3 py-2 rounded-xl text-start flex items-center gap-2.5 transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#E8F3E6] text-[#185730] font-semibold'
                          : 'text-[#1A241B] hover:bg-[#F6FAF5]'
                      }`}
                    >
                      <MessageSquare
                        size={16}
                        className={isActive ? 'text-[#1F6E3E] shrink-0' : 'text-[#4A5A4C] shrink-0'}
                        aria-hidden="true"
                      />
                      <span className="truncate text-sm">{conv.title}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteConversation(conv.id)}
                      aria-label={`${strings.deleteBtn} ${conv.title}`}
                      className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#6B7A6D] hover:bg-[#FEECEC] hover:text-[#9B2C2C] transition-colors shrink-0 cursor-pointer"
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <MandiPanel
          strings={strings}
          profile={profile}
          variant="sidebar"
          onAskMandiAdvice={onAskMandiAdvice}
          onSelectActionComplete={onClose}
        />
      </div>

      <div className="p-3 border-t border-[#DCE6DA] space-y-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <UsageIndicator
          usage={usage}
          strings={strings}
          variant="drawer"
          onClick={() => {
            onClose?.();
            onOpenUsage();
          }}
        />
        <button
          type="button"
          onClick={() => {
            onClose?.();
            onChangeLanguage();
          }}
          className="em-press w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-[#DCE6DA] bg-[#F6FAF5] text-sm font-medium text-[#1A241B] hover:bg-[#E8F3E6] transition-colors flex items-center justify-center gap-2 cursor-pointer"
        >
          <Globe size={17} className="text-[#1F6E3E]" aria-hidden="true" />
          <span>{strings.changeLanguage}</span>
        </button>
      </div>
    </>
  );
};

interface ChatHistoryDrawerProps {
  open: boolean;
  language: string;
  strings: UIStrings;
  profile: FarmerProfile;
  conversations: Conversation[];
  activeConversationId: string | null;
  usage: UsageSummary | null;
  onOpenUsage: () => void;
  onClose: () => void;
  onNewChat: () => void;
  onSelectConversation: (conversationId: string) => void;
  onDeleteConversation: (conversationId: string) => void;
  onChangeLanguage: () => void;
  onAskMandiAdvice?: (promptText: string) => void;
}

export const ChatHistoryDrawer: React.FC<ChatHistoryDrawerProps> = ({
  open,
  language,
  strings,
  profile,
  conversations,
  activeConversationId,
  usage,
  onOpenUsage,
  onClose,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  onChangeLanguage,
  onAskMandiAdvice,
}) => {
  const rtl = isRtlLanguage(language);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex lg:hidden" dir={rtl ? 'rtl' : 'ltr'}>
      <div
        className="em-fade-in fixed inset-0 bg-[#102617]/35"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        aria-label={strings.chatHistory}
        className="em-drawer-in relative z-10 w-[85vw] max-w-xs h-full bg-white border-e border-[#DCE6DA] flex flex-col shadow-[0_8px_28px_rgba(16,38,23,0.12)]"
      >
        <ChatSidebarContent
          strings={strings}
          profile={profile}
          conversations={conversations}
          activeConversationId={activeConversationId}
          usage={usage}
          onOpenUsage={onOpenUsage}
          onNewChat={onNewChat}
          onSelectConversation={onSelectConversation}
          onDeleteConversation={onDeleteConversation}
          onChangeLanguage={onChangeLanguage}
          onAskMandiAdvice={onAskMandiAdvice}
          onClose={onClose}
        />
      </aside>
    </div>
  );
};
