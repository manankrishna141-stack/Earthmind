export interface UIStrings {
  appName: string;
  welcomeTagline: string;
  selectYourLanguage: string;
  internationalLanguage: string;
  indianLanguages: string;
  chooseFromList: string;
  continueBtn: string;
  backBtn: string;
  skipBtn: string;
  iDontKnow: string;
  saveBtn: string;
  cancelBtn: string;
  editBtn: string;
  deleteBtn: string;
  doneBtn: string;
  stepOf: string; // e.g., "Step {current} of {total}"

  // Auth / Cloud sync
  signInWithGoogle: string;
  signOut: string;
  saveSecurelyNote: string;
  signedInAs: string;
  guestSyncHint: string;
  authError: string;

  // Profile setup questions
  profileTitle: string;
  profileSubtitle: string;
  qName: string;
  qNamePlaceholder: string;
  qLocation: string;
  qState: string;
  selectState: string;
  qDistrict: string;
  qDistrictPlaceholder: string;
  qVillage: string;
  qVillagePlaceholder: string;
  qMainCrops: string;
  qMainCropsHint: string;
  qOtherCrops: string;
  qOtherCropsPlaceholder: string;
  qLand: string;
  qLandArea: string;
  qLandAreaPlaceholder: string;
  qLandUnit: string;
  qIrrigation: string;
  qSoil: string;
  qExperience: string;
  qSeason: string;
  finishSetup: string;

  // Option labels
  crops: Record<string, string>;
  landUnits: Record<string, string>;
  irrigation: Record<string, string>;
  soil: Record<string, string>;
  experience: Record<string, string>;
  season: Record<string, string>;

  // Chat screen
  chatWelcome: string;
  chatWelcomeSub: string;
  inputPlaceholder: string;
  sendBtn: string;
  uploadPhoto: string;
  voiceInput: string;
  stopListening: string;
  listeningNow: string;
  listenAnswer: string;
  stopSpeaking: string;
  thinking: string;
  removePhoto: string;
  attachedPhoto: string;
  understandSimpleMeaning: string;
  hideSimpleMeaning: string;
  technicalTermLabel: string;
  sourcesLabel: string;
  menuBtn: string;
  profileBtn: string;
  newChat: string;
  chatHistory: string;
  noHistoryYet: string;
  closeMenu: string;
  changeLanguage: string;

  // Sample starter prompts
  prompt1: string;
  prompt2: string;
  prompt3: string;

  // Notices & errors
  voiceNotSupportedTitle: string;
  voiceNotSupportedDesc: string;
  voicePermissionDenied: string;
  voiceNetworkError: string;
  voiceMicUnavailable: string;
  reconnectingVoice: string;
  transcribingVoice: string;
  preparingAudio: string;
  ttsNotSupported: string;
  imageTypeError: string;
  imageSizeError: string;
  networkError: string;
  errorAiRateLimit: string;
  errorAiQuotaExceeded: string;
  errorAiUnavailable: string;
  errorAiTimeout: string;
  errorAiAuth: string;
  errorAiNotConfigured: string;
  errorAiInvalidResponse: string;
  errorServer: string;
  retryBtn: string;
  safetyNote: string;
  photoTip: string;

  // Profile screen
  myProfile: string;
  basicInfo: string;
  farmingInfo: string;
  additionalInfo: string;
  notProvided: string;
  profileSaved: string;
  preferredLanguageLabel: string;

  // Usage limit & tracking
  usageTitle: string;
  usageShortLabel: string;
  usageTotalLimit: string;
  usageUsed: string;
  usageRemaining: string;
  usageResetsOn: string;
  usageQuestionsUnit: string;
  usageLeftSummary: string;
  usageLimitReachedMsg: string;
  usageGuestNote: string;
  usagePeriodDaily: string;
  usagePeriodWeekly: string;
  usagePeriodMonthly: string;
  usageCloseBtn: string;
  usageViewDetails: string;
  usageUnavailable: string;

  // Live weather widget & 5-day forecast
  weatherTitle: string;
  weatherUpdatedAt: string;
  weatherFeelsLike: string;
  weatherHumidity: string;
  weatherWind: string;
  weatherRain: string;
  weatherForecast5Day: string;
  weatherShowForecast: string;
  weatherHideForecast: string;
  weatherRefresh: string;
  weatherLocationPlaceholder: string;
  weatherCheckBtn: string;
  weatherLocationPrompt: string;
  weatherUnavailable: string;
  weatherAskAdvice: string;
  weatherTodayLabel: string;

  // Live mandi prices & trends
  mandiTitle: string;
  mandiSubtitle: string;
  mandiLiveRates: string;
  mandiTrendTitle: string;
  mandiModalPrice: string;
  mandiMinPrice: string;
  mandiMaxPrice: string;
  mandiPerQuintal: string;
  mandiMarketsLabel: string;
  mandiNoLiveKeyNote: string;
  mandiNoRecords: string;
  mandiUnavailable: string;
  mandiRefresh: string;
  mandiAllIndia: string;
  mandiHistoricalNote: string;
  mandiLiveBadge: string;
  mandiAskPriceAdvice: string;
  mandiTrendUp: string;
  mandiTrendDown: string;
  mandiTrendFlat: string;
  mandiCollapse: string;
  mandiExpand: string;
}
