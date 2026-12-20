import { CORE_TRANSLATIONS } from './i18nCore';
import { INDIAN_TRANSLATIONS } from './i18nIndian';
import type { UIStrings } from './i18nTypes';

export type { UIStrings } from './i18nTypes';

export function getStrings(languageCode: string): UIStrings {
  if (languageCode === 'en' || languageCode === 'hi' || languageCode === 'ur') {
    return CORE_TRANSLATIONS[languageCode];
  }
  const overrides = INDIAN_TRANSLATIONS[languageCode];
  if (!overrides) {
    return CORE_TRANSLATIONS.en;
  }
  return {
    ...CORE_TRANSLATIONS.en,
    ...overrides,
  };
}
