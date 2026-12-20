export type LandUnit =
  | 'acre'
  | 'hectare'
  | 'bigha'
  | 'guntha'
  | 'kanal'
  | 'katha'
  | 'other'
  | 'unknown';

export type IrrigationMethod =
  | 'rainfed'
  | 'canal'
  | 'borewell'
  | 'well'
  | 'drip'
  | 'other'
  | 'unknown';

export type SoilType =
  | 'sandy'
  | 'clay'
  | 'loamy'
  | 'black'
  | 'alluvial'
  | 'unknown';

export type MessageRole = 'user' | 'assistant';

export interface TechnicalTerm {
  term: string;
  simpleMeaning: string;
}

export interface SourceCitation {
  title: string;
  url: string;
}

export interface FarmerProfile {
  uid?: string;
  name: string;
  preferredLanguage: string;
  state: string;
  district: string;
  village: string;
  mainCrops: string;
  otherCrops: string;
  landArea: string;
  landUnit: LandUnit;
  irrigationMethod: IrrigationMethod;
  soilType: SoilType;
  experience: string;
  seasonStage: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatMessage {
  id: string;
  ownerId?: string;
  role: MessageRole;
  text: string;
  language: string;
  hasImage: boolean;
  imageLabel?: string;
  imagePreviewUrl?: string; // Client-only ephemeral preview (never stored in Firestore)
  technicalTerms: TechnicalTerm[];
  sources?: SourceCitation[]; // Verified reference URLs (client-side + local cache)
  createdAtMs: number;
}

export interface Conversation {
  id: string;
  ownerId?: string;
  title: string;
  language: string;
  messageCount: number;
  updatedAtMs: number;
  createdAtMs: number;
  messages?: ChatMessage[];
}

export type AppScreen = 'language' | 'profile' | 'chat';

export const BLUEPRINT_LIMITS = {
  idMax: 128,
  nameMax: 100,
  langMax: 32,
  stateMax: 80,
  districtMax: 80,
  villageMax: 100,
  mainCropsMax: 300,
  otherCropsMax: 200,
  landAreaMax: 32,
  experienceMax: 60,
  seasonStageMax: 80,
  titleMax: 120,
  messageTextMax: 8000,
  imageLabelMax: 160,
  termMax: 100,
  simpleMeaningMax: 600,
  maxTechnicalTerms: 8,
  maxImageBytes: 4 * 1024 * 1024, // 4 MB
} as const;

export const ALLOWED_LAND_UNITS: readonly LandUnit[] = [
  'acre',
  'hectare',
  'bigha',
  'guntha',
  'kanal',
  'katha',
  'other',
  'unknown',
];

export const ALLOWED_IRRIGATION_METHODS: readonly IrrigationMethod[] = [
  'rainfed',
  'canal',
  'borewell',
  'well',
  'drip',
  'other',
  'unknown',
];

export const ALLOWED_SOIL_TYPES: readonly SoilType[] = [
  'sandy',
  'clay',
  'loamy',
  'black',
  'alluvial',
  'unknown',
];

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AllowedImageMime = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export interface EarthMindApiResponse {
  answer: string;
  technicalTerms: TechnicalTerm[];
  suggestedTitle?: string;
  sources?: SourceCitation[];
}

export interface ChatRequestPayload {
  message: string;
  language: string;
  farmerProfile: Partial<FarmerProfile>;
  history: Array<{ role: MessageRole; text: string }>;
  image?: {
    data: string; // raw base64 without data: prefix
    mimeType: AllowedImageMime;
    fileName?: string;
  };
}
