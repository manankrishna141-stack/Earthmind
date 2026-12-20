import React, { useState } from 'react';
import { LogIn, LogOut, Save, X } from 'lucide-react';
import {
  COMMON_CROPS,
  EXPERIENCE_OPTIONS,
  INDIAN_STATES,
  IRRIGATION_OPTIONS,
  LAND_UNIT_OPTIONS,
  SEASON_OPTIONS,
  SOIL_OPTIONS,
} from '../data/farmOptions';
import { getStrings } from '../data/i18n';
import { isRtlLanguage, SUPPORTED_LANGUAGES } from '../data/languages';
import type { FarmerProfile, IrrigationMethod, LandUnit, SoilType } from '../types/earthmind';
import { sanitizeFarmerProfile } from '../utils/validation';

interface ProfileModalProps {
  open: boolean;
  profile: FarmerProfile;
  userEmail: string | null;
  authError: string | null;
  isSigningIn: boolean;
  onClose: () => void;
  onSaveProfile: (updated: FarmerProfile) => Promise<void>;
  onGoogleSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  open,
  profile,
  userEmail,
  authError,
  isSigningIn,
  onClose,
  onSaveProfile,
  onGoogleSignIn,
  onSignOut,
}) => {
  const [draft, setDraft] = useState<FarmerProfile>(profile);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState(false);

  React.useEffect(() => {
    if (open) {
      setDraft(profile);
      setSavedMsg(false);
    }
  }, [open, profile]);

  if (!open) return null;

  const t = getStrings(draft.preferredLanguage);
  const rtl = isRtlLanguage(draft.preferredLanguage);

  const selectedCropList = draft.mainCrops
    ? draft.mainCrops
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean)
    : [];

  const toggleCrop = (label: string) => {
    const next = selectedCropList.includes(label)
      ? selectedCropList.filter((c) => c !== label)
      : [...selectedCropList, label];
    setDraft((prev) => ({ ...prev, mainCrops: next.join(', ') }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveProfile(sanitizeFarmerProfile(draft));
      setSavedMsg(true);
      setTimeout(() => {
        onClose();
      }, 450);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="em-fade-in fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-[#102617]/40"
      dir={rtl ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      onClick={onClose}
    >
      <div
        className="em-modal-in w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-xl bg-white sm:rounded-2xl border border-[#DCE6DA] flex flex-col overflow-hidden shadow-[0_12px_32px_rgba(16,38,23,0.12)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#DCE6DA] flex items-center justify-between">
          <h2 id="profile-modal-title" className="text-xl font-bold text-[#1A241B]">
            {t.myProfile}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.cancelBtn}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#4A5A4C] hover:bg-[#F6FAF5] cursor-pointer"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Cloud Account status */}
          <div className="rounded-xl bg-[#F6FAF5] border border-[#DCE6DA] p-4">
            {userEmail ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#4A5A4C]">{t.signedInAs}</p>
                  <p className="text-sm font-semibold text-[#1A241B] truncate">{userEmail}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg border border-[#CBD8C9] bg-white text-sm font-medium text-[#1A241B] hover:bg-[#FEECEC] hover:text-[#9B2C2C] hover:border-[#F5C6C6] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut size={15} aria-hidden="true" />
                  <span>{t.signOut}</span>
                </button>
              </div>
            ) : (
              <div>
                <p className="text-sm text-[#4A5A4C] mb-3">{t.guestSyncHint}</p>
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() => void onGoogleSignIn()}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-[#CBD8C9] bg-white text-sm font-semibold text-[#1A241B] hover:bg-[#E8F3E6] hover:border-[#1F6E3E] inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <LogIn size={16} aria-hidden="true" />
                  <span>{t.signInWithGoogle}</span>
                </button>
                {authError && (
                  <p className="mt-2 text-xs text-[#9B2C2C]" role="alert">
                    {authError}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Basic Information */}
          <div className="space-y-3">
            <h3 className="text-base font-semibold text-[#185730]">{t.basicInfo}</h3>
            <div>
              <label htmlFor="edit-lang" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                {t.preferredLanguageLabel}
              </label>
              <select
                id="edit-lang"
                value={draft.preferredLanguage}
                onChange={(e) => setDraft((p) => ({ ...p, preferredLanguage: e.target.value }))}
                className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.nativeName} ({lang.englishName})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="edit-name" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                {t.qName}
              </label>
              <input
                id="edit-name"
                type="text"
                maxLength={100}
                value={draft.name === 'Farmer' ? '' : draft.name}
                onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                placeholder={t.qNamePlaceholder}
                className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="edit-state" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                  {t.qState}
                </label>
                <select
                  id="edit-state"
                  value={draft.state}
                  onChange={(e) => setDraft((p) => ({ ...p, state: e.target.value }))}
                  className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
                >
                  <option value="">{t.selectState}</option>
                  {INDIAN_STATES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="edit-district" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                  {t.qDistrict}
                </label>
                <input
                  id="edit-district"
                  type="text"
                  maxLength={80}
                  value={draft.district}
                  onChange={(e) => setDraft((p) => ({ ...p, district: e.target.value }))}
                  className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="edit-village" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                {t.qVillage}
              </label>
              <input
                id="edit-village"
                type="text"
                maxLength={100}
                value={draft.village}
                onChange={(e) => setDraft((p) => ({ ...p, village: e.target.value }))}
                className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
              />
            </div>
          </div>

          {/* Farming Information */}
          <div className="space-y-3 pt-4 border-t border-[#EDF3EC]">
            <h3 className="text-base font-semibold text-[#185730]">{t.farmingInfo}</h3>
            <div>
              <p className="text-sm font-medium text-[#4A5A4C] mb-2">{t.qMainCrops}</p>
              <div className="flex flex-wrap gap-2">
                {COMMON_CROPS.map((cropKey) => {
                  const label = t.crops[cropKey] ?? cropKey;
                  const active = selectedCropList.includes(label);
                  return (
                    <button
                      key={cropKey}
                      type="button"
                      onClick={() => toggleCrop(label)}
                      className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#1F6E3E] text-white border-[#1F6E3E]'
                          : 'bg-[#F6FAF5] text-[#1A241B] border-[#DCE6DA] hover:bg-[#E8F3E6]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="edit-other-crops" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                {t.qOtherCrops}
              </label>
              <input
                id="edit-other-crops"
                type="text"
                maxLength={200}
                value={draft.otherCrops}
                onChange={(e) => setDraft((p) => ({ ...p, otherCrops: e.target.value }))}
                className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="edit-land-area" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                  {t.qLandArea}
                </label>
                <input
                  id="edit-land-area"
                  type="text"
                  maxLength={32}
                  value={draft.landArea}
                  onChange={(e) => setDraft((p) => ({ ...p, landArea: e.target.value }))}
                  className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
                />
              </div>
              <div>
                <label htmlFor="edit-land-unit" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                  {t.qLandUnit}
                </label>
                <select
                  id="edit-land-unit"
                  value={draft.landUnit}
                  onChange={(e) => setDraft((p) => ({ ...p, landUnit: e.target.value as LandUnit }))}
                  className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
                >
                  {LAND_UNIT_OPTIONS.map((u) => (
                    <option key={u} value={u}>
                      {t.landUnits[u] ?? u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="edit-irrigation" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                {t.qIrrigation}
              </label>
              <select
                id="edit-irrigation"
                value={draft.irrigationMethod}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, irrigationMethod: e.target.value as IrrigationMethod }))
                }
                className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
              >
                {IRRIGATION_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {t.irrigation[m] ?? m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Additional Information */}
          <div className="space-y-3 pt-4 border-t border-[#EDF3EC]">
            <h3 className="text-base font-semibold text-[#185730]">{t.additionalInfo}</h3>
            <div>
              <label htmlFor="edit-soil" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                {t.qSoil}
              </label>
              <select
                id="edit-soil"
                value={draft.soilType}
                onChange={(e) => setDraft((p) => ({ ...p, soilType: e.target.value as SoilType }))}
                className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
              >
                {SOIL_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {t.soil[s] ?? s}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="edit-exp" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                  {t.qExperience}
                </label>
                <select
                  id="edit-exp"
                  value={draft.experience}
                  onChange={(e) => setDraft((p) => ({ ...p, experience: e.target.value }))}
                  className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
                >
                  <option value="">{t.iDontKnow}</option>
                  {EXPERIENCE_OPTIONS.map((opt) => (
                    <option key={opt} value={t.experience[opt] ?? opt}>
                      {t.experience[opt] ?? opt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="edit-season" className="block text-sm font-medium text-[#4A5A4C] mb-1">
                  {t.qSeason}
                </label>
                <select
                  id="edit-season"
                  value={draft.seasonStage}
                  onChange={(e) => setDraft((p) => ({ ...p, seasonStage: e.target.value }))}
                  className="w-full min-h-[48px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-3.5 text-base text-[#1A241B]"
                >
                  <option value="">{t.iDontKnow}</option>
                  {SEASON_OPTIONS.map((opt) => (
                    <option key={opt} value={t.season[opt] ?? opt}>
                      {t.season[opt] ?? opt}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {savedMsg && (
            <p className="text-sm font-semibold text-[#185730]" role="status">
              {t.profileSaved}
            </p>
          )}

          <div className="pt-3 border-t border-[#DCE6DA] flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] px-5 py-2.5 rounded-xl border border-[#CBD8C9] text-[#1A241B] font-medium hover:bg-[#F6FAF5] cursor-pointer"
            >
              {t.cancelBtn}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[48px] px-6 py-2.5 rounded-xl bg-[#1F6E3E] text-white font-semibold hover:bg-[#185730] inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <Save size={17} aria-hidden="true" />
              <span>{t.saveBtn}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
