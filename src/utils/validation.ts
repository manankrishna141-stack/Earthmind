import {
  ALLOWED_IRRIGATION_METHODS,
  ALLOWED_LAND_UNITS,
  ALLOWED_SOIL_TYPES,
  BLUEPRINT_LIMITS,
  type FarmerProfile,
  type IrrigationMethod,
  type LandUnit,
  type SoilType,
  type TechnicalTerm,
} from '../types/earthmind.ts';

const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const LANG_REGEX = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

export function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

export function isValidFirestoreId(value: string): boolean {
  return value.length >= 1 && value.length <= BLUEPRINT_LIMITS.idMax && ID_REGEX.test(value);
}

export function isValidLanguageCode(value: string): boolean {
  return value.length >= 2 && value.length <= BLUEPRINT_LIMITS.langMax && LANG_REGEX.test(value);
}

export function sanitizeLandUnit(value: unknown): LandUnit {
  if (typeof value === 'string' && ALLOWED_LAND_UNITS.includes(value as LandUnit)) {
    return value as LandUnit;
  }
  return 'unknown';
}

export function sanitizeIrrigationMethod(value: unknown): IrrigationMethod {
  if (
    typeof value === 'string' &&
    ALLOWED_IRRIGATION_METHODS.includes(value as IrrigationMethod)
  ) {
    return value as IrrigationMethod;
  }
  return 'unknown';
}

export function sanitizeSoilType(value: unknown): SoilType {
  if (typeof value === 'string' && ALLOWED_SOIL_TYPES.includes(value as SoilType)) {
    return value as SoilType;
  }
  return 'unknown';
}

export function sanitizeFarmerProfile(input: Partial<FarmerProfile>): FarmerProfile {
  const preferredLanguage = isValidLanguageCode(input.preferredLanguage ?? '')
    ? String(input.preferredLanguage)
    : 'en';

  return {
    ...(input.uid && isValidFirestoreId(input.uid) ? { uid: input.uid } : {}),
    name: cleanText(input.name, BLUEPRINT_LIMITS.nameMax) || 'Farmer',
    preferredLanguage,
    state: cleanText(input.state, BLUEPRINT_LIMITS.stateMax),
    district: cleanText(input.district, BLUEPRINT_LIMITS.districtMax),
    village: cleanText(input.village, BLUEPRINT_LIMITS.villageMax),
    mainCrops: cleanText(input.mainCrops, BLUEPRINT_LIMITS.mainCropsMax),
    otherCrops: cleanText(input.otherCrops, BLUEPRINT_LIMITS.otherCropsMax),
    landArea: cleanText(input.landArea, BLUEPRINT_LIMITS.landAreaMax),
    landUnit: sanitizeLandUnit(input.landUnit),
    irrigationMethod: sanitizeIrrigationMethod(input.irrigationMethod),
    soilType: sanitizeSoilType(input.soilType),
    experience: cleanText(input.experience, BLUEPRINT_LIMITS.experienceMax),
    seasonStage: cleanText(input.seasonStage, BLUEPRINT_LIMITS.seasonStageMax),
  };
}

export function sanitizeTechnicalTerms(input: unknown): TechnicalTerm[] {
  if (!Array.isArray(input)) return [];
  const results: TechnicalTerm[] = [];
  for (const item of input) {
    if (results.length >= BLUEPRINT_LIMITS.maxTechnicalTerms) break;
    if (!item || typeof item !== 'object') continue;
    const term = cleanText((item as Record<string, unknown>).term, BLUEPRINT_LIMITS.termMax);
    const simpleMeaning = cleanText(
      (item as Record<string, unknown>).simpleMeaning,
      BLUEPRINT_LIMITS.simpleMeaningMax
    );
    if (term && simpleMeaning) {
      results.push({ term, simpleMeaning });
    }
  }
  return results;
}

export function generateConversationTitle(firstText: string, fallback: string): string {
  const cleaned = firstText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback.slice(0, BLUEPRINT_LIMITS.titleMax);
  const words = cleaned.split(' ').slice(0, 7).join(' ');
  return words.length > 56 ? `${words.slice(0, 53).trim()}...` : words;
}

export function createSafeId(prefix = 'id'): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'id';
  const rand =
    typeof globalThis.crypto !== 'undefined' && 'randomUUID' in globalThis.crypto
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${safePrefix}_${rand}`;
}

export function formatProfileContextForPrompt(profile: Partial<FarmerProfile>): string {
  const lines: string[] = [];
  if (profile.name && profile.name !== 'Farmer') {
    lines.push(`Farmer Name: ${cleanText(profile.name, 80)}`);
  }
  const locationParts = [profile.village, profile.district, profile.state]
    .map((p) => cleanText(p, 80))
    .filter(Boolean);
  if (locationParts.length > 0) {
    lines.push(`Location: ${locationParts.join(', ')}`);
  }
  if (profile.mainCrops) {
    lines.push(`Main Crops: ${cleanText(profile.mainCrops, 200)}`);
  }
  if (profile.otherCrops) {
    lines.push(`Other Crops: ${cleanText(profile.otherCrops, 150)}`);
  }
  if (profile.landArea && profile.landUnit && profile.landUnit !== 'unknown') {
    lines.push(`Land Area: ${cleanText(profile.landArea, 30)} ${profile.landUnit}`);
  } else if (profile.landArea) {
    lines.push(`Land Area: ${cleanText(profile.landArea, 30)}`);
  }
  if (profile.irrigationMethod && profile.irrigationMethod !== 'unknown') {
    lines.push(`Irrigation Method: ${profile.irrigationMethod}`);
  }
  if (profile.soilType && profile.soilType !== 'unknown') {
    lines.push(`Soil Type: ${profile.soilType}`);
  }
  if (profile.experience) {
    lines.push(`Farming Experience: ${cleanText(profile.experience, 60)}`);
  }
  if (profile.seasonStage) {
    lines.push(`Current Season / Crop Stage: ${cleanText(profile.seasonStage, 80)}`);
  }
  return lines.length > 0
    ? lines.join('\n')
    : 'No detailed farm profile provided yet. Ask simple follow-up questions if crop, location, or irrigation details are needed.';
}

export function validateImageUpload(file: { size: number; type: string }): {
  ok: boolean;
  reason?: 'type' | 'size';
} {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    return { ok: false, reason: 'type' };
  }
  if (file.size <= 0 || file.size > BLUEPRINT_LIMITS.maxImageBytes) {
    return { ok: false, reason: 'size' };
  }
  return { ok: true };
}

/**
 * Ensures numbered agricultural steps (1. / 2. / 3.) render as clearly separated
 * readable paragraphs for farmers, even if the AI returns them on one line.
 */
export function formatReadableAnswer(text: string): string {
  if (!text) return '';
  return text
    .replace(/\r\n/g, '\n')
    .replace(/([^\n])\s+(?=[1-9]\.\s+)/g, '$1\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

