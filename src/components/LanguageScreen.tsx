import React, { useState } from 'react';
import { ArrowRight, Check, ChevronDown, Globe, LogIn } from 'lucide-react';
import {
  FEATURED_LANGUAGE_CODES,
  getLanguageByCode,
  isRtlLanguage,
  SUPPORTED_LANGUAGES,
} from '../data/languages';
import { getStrings } from '../data/i18n';
import { EarthMindLogo } from './EarthMindLogo';

interface LanguageScreenProps {
  selectedLanguage: string;
  onSelectLanguage: (code: string) => void;
  onContinue: () => void;
  userEmail?: string | null;
  onGoogleSignIn?: () => Promise<void>;
  authError?: string | null;
  isSigningIn?: boolean;
}

export const LanguageScreen: React.FC<LanguageScreenProps> = ({
  selectedLanguage,
  onSelectLanguage,
  onContinue,
  userEmail,
  onGoogleSignIn,
  authError,
  isSigningIn,
}) => {
  const [imageError, setImageError] = useState(false);
  const t = getStrings(selectedLanguage);
  const rtl = isRtlLanguage(selectedLanguage);
  const international = SUPPORTED_LANGUAGES.filter((l) => l.group === 'international');
  const indian = SUPPORTED_LANGUAGES.filter((l) => l.group === 'indian');
  const activeLang = getLanguageByCode(selectedLanguage);

  return (
    <div
      dir={rtl ? 'rtl' : 'ltr'}
      className="min-h-screen bg-[#F6FAF5] text-[#1A241B] flex flex-col lg:grid lg:grid-cols-12"
    >
      {/* Primary interactive onboarding panel */}
      <main className="flex-1 lg:col-span-7 flex flex-col justify-center px-5 py-8 sm:px-10 lg:px-16 xl:px-24">
        <div className="em-fade-in w-full max-w-xl mx-auto">
          <div className="mb-8">
            <div className="flex flex-wrap items-center gap-2.5">
              <EarthMindLogo size="lg" />
              <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-[#CBE0C8] bg-[#E8F3E6] text-[11px] font-semibold tracking-wide text-[#185730] whitespace-nowrap shrink-0">
                In Development
              </span>
            </div>
            <p className="mt-3 text-base sm:text-lg text-[#4A5A4C] leading-relaxed">
              {t.welcomeTagline}
            </p>
          </div>

          {/* Three prominent quick-select languages */}
          <div className="mb-7">
            <div className="grid grid-cols-3 gap-3" role="group" aria-label={t.selectYourLanguage}>
              {FEATURED_LANGUAGE_CODES.map((code) => {
                const lang = getLanguageByCode(code);
                const isSelected = selectedLanguage === code;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => onSelectLanguage(code)}
                    aria-pressed={isSelected}
                    className={`min-h-[60px] px-3 py-3 rounded-xl border text-center font-semibold text-base sm:text-lg transition-colors cursor-pointer flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F6E3E] ${
                      isSelected
                        ? 'bg-[#1F6E3E] text-white border-[#1F6E3E]'
                        : 'bg-white text-[#1A241B] border-[#DCE6DA] hover:border-[#1F6E3E] hover:bg-[#E8F3E6]'
                    }`}
                  >
                    <span dir={lang.dir}>{lang.nativeName}</span>
                    {isSelected && <Check size={18} strokeWidth={2.5} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* All 24 languages dropdown */}
          <div className="bg-white border border-[#DCE6DA] rounded-2xl p-5 sm:p-6 mb-6 shadow-[0_1px_3px_rgba(16,38,23,0.04)]">
            <label
              htmlFor="earthmind-language-select"
              className="flex items-center gap-2 text-base font-semibold text-[#1A241B] mb-3"
            >
              <Globe size={19} className="text-[#1F6E3E] shrink-0" aria-hidden="true" />
              <span>{t.selectYourLanguage}</span>
            </label>

            <div className="relative">
              <select
                id="earthmind-language-select"
                value={selectedLanguage}
                onChange={(e) => onSelectLanguage(e.target.value)}
                className="w-full min-h-[54px] appearance-none rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-4 pe-11 text-base font-medium text-[#1A241B] focus:border-[#1F6E3E] focus:outline-none focus:ring-2 focus:ring-[#1F6E3E]/20 cursor-pointer"
              >
                <optgroup label={t.internationalLanguage}>
                  {international.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.nativeName}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={t.indianLanguages}>
                  {indian.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.nativeName} — {lang.englishName}
                    </option>
                  ))}
                </optgroup>
              </select>
              <ChevronDown
                size={20}
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 end-3.5 text-[#4A5A4C]"
                aria-hidden="true"
              />
            </div>

            <p className="mt-2.5 text-sm text-[#4A5A4C]">
              {t.chooseFromList} · <span className="font-medium text-[#1A241B]">{activeLang.nativeName}</span>
            </p>
          </div>

          {/* Primary Continue action */}
          <button
            type="button"
            onClick={onContinue}
            className="em-press w-full min-h-[56px] px-6 py-3.5 rounded-xl bg-[#1F6E3E] text-white text-lg font-semibold hover:bg-[#185730] transition-colors flex items-center justify-center gap-2.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F6E3E]"
          >
            <span>{t.continueBtn}</span>
            <ArrowRight
              size={20}
              className={rtl ? 'rotate-180' : ''}
              aria-hidden="true"
            />
          </button>

          {/* Optional returning farmer Google Sign-In */}
          {onGoogleSignIn && !userEmail && (
            <div className="mt-6 pt-5 border-t border-[#DCE6DA] text-center">
              <p className="text-sm text-[#4A5A4C] mb-3">{t.saveSecurelyNote}</p>
              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void onGoogleSignIn()}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl border border-[#CBD8C9] bg-white text-sm font-medium text-[#1A241B] hover:bg-[#E8F3E6] hover:border-[#1F6E3E] transition-colors cursor-pointer disabled:opacity-60"
              >
                <LogIn size={16} aria-hidden="true" />
                <span>{t.signInWithGoogle}</span>
              </button>
              {authError && (
                <p className="mt-2 text-sm text-[#9B2C2C]" role="alert">
                  {authError}
                </p>
              )}
            </div>
          )}

          {userEmail && (
            <p className="mt-5 text-center text-sm text-[#4A5A4C]">
              {t.signedInAs}: <span className="font-medium text-[#1A241B]">{userEmail}</span>
            </p>
          )}
        </div>
      </main>

      {/* Calm agricultural photograph panel on desktop */}
      <aside className="hidden lg:block lg:col-span-5 relative min-h-screen overflow-hidden bg-[#E8F3E6]">
        {!imageError ? (
          <img
            src="/src/assets/images/welcome_field_hero_1797690754050.jpg"
            alt="Green Indian agricultural fields at morning sunrise"
            referrerPolicy="no-referrer"
            onError={() => setImageError(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-[#D9EAD6] via-[#E8F3E6] to-[#C2DEC0]" />
        )}
        <div
          className="absolute inset-0 bg-gradient-to-t from-[#102617]/20 via-transparent to-transparent"
          aria-hidden="true"
        />
      </aside>
    </div>
  );
};
