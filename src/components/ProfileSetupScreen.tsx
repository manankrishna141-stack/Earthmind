import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CloudRain,
  Droplets,
  HelpCircle,
  Layers,
  MapPin,
  Sprout,
  User,
} from 'lucide-react';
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
import { isRtlLanguage } from '../data/languages';
import type { FarmerProfile, IrrigationMethod, LandUnit, SoilType } from '../types/earthmind';
import { sanitizeFarmerProfile } from '../utils/validation';
import { EarthMindLogo } from './EarthMindLogo';

interface ProfileSetupScreenProps {
  language: string;
  initialProfile: Partial<FarmerProfile>;
  onComplete: (profile: FarmerProfile) => Promise<void>;
  onBackToLanguage: () => void;
  isSaving?: boolean;
}

const TOTAL_STEPS = 5;

export const ProfileSetupScreen: React.FC<ProfileSetupScreenProps> = ({
  language,
  initialProfile,
  onComplete,
  onBackToLanguage,
  isSaving = false,
}) => {
  const t = getStrings(language);
  const rtl = isRtlLanguage(language);

  const [step, setStep] = useState(1);
  const [name, setName] = useState(initialProfile.name === 'Farmer' ? '' : initialProfile.name ?? '');
  const [stateVal, setStateVal] = useState(initialProfile.state ?? '');
  const [district, setDistrict] = useState(initialProfile.district ?? '');
  const [village, setVillage] = useState(initialProfile.village ?? '');
  const [selectedCrops, setSelectedCrops] = useState<string[]>(() =>
    initialProfile.mainCrops
      ? initialProfile.mainCrops
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : []
  );
  const [otherCrops, setOtherCrops] = useState(initialProfile.otherCrops ?? '');
  const [landArea, setLandArea] = useState(initialProfile.landArea ?? '');
  const [landUnit, setLandUnit] = useState<LandUnit>(initialProfile.landUnit ?? 'acre');
  const [irrigationMethod, setIrrigationMethod] = useState<IrrigationMethod>(
    initialProfile.irrigationMethod ?? 'unknown'
  );
  const [soilType, setSoilType] = useState<SoilType>(initialProfile.soilType ?? 'unknown');
  const [experience, setExperience] = useState(initialProfile.experience ?? '');
  const [seasonStage, setSeasonStage] = useState(initialProfile.seasonStage ?? '');

  const toggleCrop = (cropKey: string) => {
    setSelectedCrops((prev) =>
      prev.includes(cropKey) ? prev.filter((c) => c !== cropKey) : [...prev, cropKey]
    );
  };

  const buildProfile = (): FarmerProfile =>
    sanitizeFarmerProfile({
      ...initialProfile,
      name: name.trim() || 'Farmer',
      preferredLanguage: language,
      state: stateVal,
      district,
      village,
      mainCrops: selectedCrops.join(', '),
      otherCrops,
      landArea,
      landUnit,
      irrigationMethod,
      soilType,
      experience,
      seasonStage,
    });

  const handleNext = async () => {
    if (step < TOTAL_STEPS) {
      setStep((s) => s + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      await onComplete(buildProfile());
    }
  };

  const handleSkip = async () => {
    if (step < TOTAL_STEPS) {
      setStep((s) => s + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      await onComplete(buildProfile());
    }
  };

  const handleBack = () => {
    if (step === 1) {
      onBackToLanguage();
    } else {
      setStep((s) => s - 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const progressPct = Math.round((step / TOTAL_STEPS) * 100);
  const stepLabel = t.stepOf
    .replace('{current}', String(step))
    .replace('{total}', String(TOTAL_STEPS));

  return (
    <div dir={rtl ? 'rtl' : 'ltr'} className="min-h-screen bg-[#F6FAF5] flex flex-col">
      {/* Compact top bar */}
      <header className="bg-white border-b border-[#DCE6DA] px-4 py-3 sm:px-8">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <EarthMindLogo size="sm" />
            <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-[#CBE0C8] bg-[#E8F3E6] text-[10px] sm:text-[11px] font-semibold tracking-wide text-[#185730] whitespace-nowrap shrink-0">
              In Development
            </span>
          </div>
          <span className="text-sm font-medium text-[#4A5A4C] tabular-nums whitespace-nowrap">
            {stepLabel}
          </span>
        </div>
        <div className="max-w-2xl mx-auto mt-3 h-2 w-full rounded-full bg-[#E8F3E6] overflow-hidden">
          <div
            className="h-full rounded-full bg-[#1F6E3E] transition-all duration-200"
            style={{ width: `${progressPct}%` }}
            role="progressbar"
            aria-valuenow={step}
            aria-valuemin={1}
            aria-valuemax={TOTAL_STEPS}
          />
        </div>
      </header>

      {/* Main question card */}
      <main className="flex-1 px-4 py-6 sm:px-8 sm:py-10">
        <div className="max-w-2xl mx-auto">
          <div className="mb-6">
            <h1 className="text-2xl sm:text-3xl font-bold text-[#1A241B] tracking-tight">
              {t.profileTitle}
            </h1>
            <p className="mt-1.5 text-base text-[#4A5A4C]">{t.profileSubtitle}</p>
          </div>

          <section
            key={step}
            className="em-fade-in bg-white border border-[#DCE6DA] rounded-2xl p-5 sm:p-8 shadow-[0_1px_3px_rgba(16,38,23,0.04)]"
          >
            {step === 1 && (
              <div>
                <div className="flex items-center gap-2.5 mb-4 text-[#1F6E3E]">
                  <User size={22} aria-hidden="true" />
                  <h2 className="text-xl font-semibold text-[#1A241B]">{t.qName}</h2>
                </div>
                <label htmlFor="farmer-name" className="sr-only">
                  {t.qName}
                </label>
                <input
                  id="farmer-name"
                  type="text"
                  value={name}
                  maxLength={100}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t.qNamePlaceholder}
                  autoComplete="name"
                  className="w-full min-h-[54px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-4 text-lg text-[#1A241B] placeholder:text-[#6B7A6D] focus:border-[#1F6E3E] focus:outline-none focus:ring-2 focus:ring-[#1F6E3E]/20"
                />
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <div className="flex items-center gap-2.5 mb-2 text-[#1F6E3E]">
                  <MapPin size={22} aria-hidden="true" />
                  <h2 className="text-xl font-semibold text-[#1A241B]">{t.qLocation}</h2>
                </div>

                <div>
                  <label htmlFor="farmer-state" className="block text-sm font-medium text-[#4A5A4C] mb-1.5">
                    {t.qState}
                  </label>
                  <select
                    id="farmer-state"
                    value={stateVal}
                    onChange={(e) => setStateVal(e.target.value)}
                    className="w-full min-h-[52px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-4 text-base text-[#1A241B] focus:border-[#1F6E3E] focus:outline-none focus:ring-2 focus:ring-[#1F6E3E]/20"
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
                  <label htmlFor="farmer-district" className="block text-sm font-medium text-[#4A5A4C] mb-1.5">
                    {t.qDistrict}
                  </label>
                  <input
                    id="farmer-district"
                    type="text"
                    value={district}
                    maxLength={80}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder={t.qDistrictPlaceholder}
                    className="w-full min-h-[52px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-4 text-base text-[#1A241B] placeholder:text-[#6B7A6D] focus:border-[#1F6E3E] focus:outline-none focus:ring-2 focus:ring-[#1F6E3E]/20"
                  />
                </div>

                <div>
                  <label htmlFor="farmer-village" className="block text-sm font-medium text-[#4A5A4C] mb-1.5">
                    {t.qVillage}
                  </label>
                  <input
                    id="farmer-village"
                    type="text"
                    value={village}
                    maxLength={100}
                    onChange={(e) => setVillage(e.target.value)}
                    placeholder={t.qVillagePlaceholder}
                    className="w-full min-h-[52px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-4 text-base text-[#1A241B] placeholder:text-[#6B7A6D] focus:border-[#1F6E3E] focus:outline-none focus:ring-2 focus:ring-[#1F6E3E]/20"
                  />
                </div>
              </div>
            )}

            {step === 3 && (
              <div>
                <div className="flex items-center gap-2.5 mb-1.5 text-[#1F6E3E]">
                  <Sprout size={22} aria-hidden="true" />
                  <h2 className="text-xl font-semibold text-[#1A241B]">{t.qMainCrops}</h2>
                </div>
                <p className="text-sm text-[#4A5A4C] mb-4">{t.qMainCropsHint}</p>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mb-5">
                  {COMMON_CROPS.map((cropKey) => {
                    const label = t.crops[cropKey] ?? cropKey;
                    const active = selectedCrops.includes(label);
                    return (
                      <button
                        key={cropKey}
                        type="button"
                        onClick={() => toggleCrop(label)}
                        aria-pressed={active}
                        className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-sm sm:text-base font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                          active
                            ? 'bg-[#1F6E3E] text-white border-[#1F6E3E]'
                            : 'bg-[#F6FAF5] text-[#1A241B] border-[#DCE6DA] hover:border-[#1F6E3E] hover:bg-[#E8F3E6]'
                        }`}
                      >
                        {active && <Check size={16} strokeWidth={2.5} aria-hidden="true" />}
                        <span className="truncate">{label}</span>
                      </button>
                    );
                  })}
                </div>

                <div>
                  <label htmlFor="other-crops" className="block text-sm font-medium text-[#4A5A4C] mb-1.5">
                    {t.qOtherCrops}
                  </label>
                  <input
                    id="other-crops"
                    type="text"
                    value={otherCrops}
                    maxLength={200}
                    onChange={(e) => setOtherCrops(e.target.value)}
                    placeholder={t.qOtherCropsPlaceholder}
                    className="w-full min-h-[50px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-4 text-base text-[#1A241B] placeholder:text-[#6B7A6D] focus:border-[#1F6E3E] focus:outline-none focus:ring-2 focus:ring-[#1F6E3E]/20"
                  />
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-6">
                <div>
                  <div className="flex items-center gap-2.5 mb-3 text-[#1F6E3E]">
                    <Layers size={22} aria-hidden="true" />
                    <h2 className="text-xl font-semibold text-[#1A241B]">{t.qLand}</h2>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="land-area" className="block text-sm font-medium text-[#4A5A4C] mb-1.5">
                        {t.qLandArea}
                      </label>
                      <input
                        id="land-area"
                        type="text"
                        inputMode="decimal"
                        value={landArea}
                        maxLength={32}
                        onChange={(e) => setLandArea(e.target.value)}
                        placeholder={t.qLandAreaPlaceholder}
                        className="w-full min-h-[52px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-4 text-base text-[#1A241B] placeholder:text-[#6B7A6D] focus:border-[#1F6E3E] focus:outline-none focus:ring-2 focus:ring-[#1F6E3E]/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="land-unit" className="block text-sm font-medium text-[#4A5A4C] mb-1.5">
                        {t.qLandUnit}
                      </label>
                      <select
                        id="land-unit"
                        value={landUnit}
                        onChange={(e) => setLandUnit(e.target.value as LandUnit)}
                        className="w-full min-h-[52px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-4 text-base text-[#1A241B] focus:border-[#1F6E3E] focus:outline-none focus:ring-2 focus:ring-[#1F6E3E]/20"
                      >
                        {LAND_UNIT_OPTIONS.map((u) => (
                          <option key={u} value={u}>
                            {t.landUnits[u] ?? u}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center gap-2.5 mb-3 text-[#1F6E3E]">
                    <Droplets size={22} aria-hidden="true" />
                    <h2 className="text-xl font-semibold text-[#1A241B]">{t.qIrrigation}</h2>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {IRRIGATION_OPTIONS.map((method) => {
                      const active = irrigationMethod === method;
                      return (
                        <button
                          key={method}
                          type="button"
                          onClick={() => setIrrigationMethod(method)}
                          aria-pressed={active}
                          className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-sm sm:text-base font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                            active
                              ? 'bg-[#1F6E3E] text-white border-[#1F6E3E]'
                              : 'bg-[#F6FAF5] text-[#1A241B] border-[#DCE6DA] hover:border-[#1F6E3E] hover:bg-[#E8F3E6]'
                          }`}
                        >
                          {method === 'rainfed' && !active && (
                            <CloudRain size={16} className="text-[#4A5A4C]" aria-hidden="true" />
                          )}
                          {method === 'unknown' && !active && (
                            <HelpCircle size={16} className="text-[#4A5A4C]" aria-hidden="true" />
                          )}
                          {active && <Check size={16} aria-hidden="true" />}
                          <span>{t.irrigation[method] ?? method}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {step === 5 && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-semibold text-[#1A241B] mb-3">{t.qSoil}</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {SOIL_OPTIONS.map((soil) => {
                      const active = soilType === soil;
                      return (
                        <button
                          key={soil}
                          type="button"
                          onClick={() => setSoilType(soil)}
                          aria-pressed={active}
                          className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-sm sm:text-base font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                            active
                              ? 'bg-[#1F6E3E] text-white border-[#1F6E3E]'
                              : 'bg-[#F6FAF5] text-[#1A241B] border-[#DCE6DA] hover:border-[#1F6E3E] hover:bg-[#E8F3E6]'
                          }`}
                        >
                          {active && <Check size={16} aria-hidden="true" />}
                          <span>{t.soil[soil] ?? soil}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="experience" className="block text-sm font-medium text-[#4A5A4C] mb-1.5">
                      {t.qExperience}
                    </label>
                    <select
                      id="experience"
                      value={experience}
                      onChange={(e) => setExperience(e.target.value)}
                      className="w-full min-h-[50px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-4 text-base text-[#1A241B] focus:border-[#1F6E3E] focus:outline-none focus:ring-2 focus:ring-[#1F6E3E]/20"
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
                    <label htmlFor="season" className="block text-sm font-medium text-[#4A5A4C] mb-1.5">
                      {t.qSeason}
                    </label>
                    <select
                      id="season"
                      value={seasonStage}
                      onChange={(e) => setSeasonStage(e.target.value)}
                      className="w-full min-h-[50px] rounded-xl border border-[#CBD8C9] bg-[#F6FAF5] px-4 text-base text-[#1A241B] focus:border-[#1F6E3E] focus:outline-none focus:ring-2 focus:ring-[#1F6E3E]/20"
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
            )}

            {/* Navigation buttons */}
            <div className="mt-8 pt-5 border-t border-[#DCE6DA] flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleBack}
                className="min-h-[48px] px-4 py-2.5 rounded-xl border border-[#CBD8C9] bg-white text-[#1A241B] font-medium hover:bg-[#F6FAF5] transition-colors inline-flex items-center gap-2 cursor-pointer"
              >
                <ArrowLeft size={18} className={rtl ? 'rotate-180' : ''} aria-hidden="true" />
                <span>{t.backBtn}</span>
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleSkip()}
                  disabled={isSaving}
                  className="min-h-[48px] px-4 py-2.5 rounded-xl text-[#4A5A4C] font-medium hover:bg-[#E8F3E6] hover:text-[#1A241B] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {t.skipBtn}
                </button>
                <button
                  type="button"
                  onClick={() => void handleNext()}
                  disabled={isSaving}
                  className="min-h-[48px] px-6 py-2.5 rounded-xl bg-[#1F6E3E] text-white font-semibold hover:bg-[#185730] transition-colors inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <span>{step === TOTAL_STEPS ? t.finishSetup : t.continueBtn}</span>
                  <ArrowRight size={18} className={rtl ? 'rotate-180' : ''} aria-hidden="true" />
                </button>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
