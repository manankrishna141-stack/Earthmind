import type { IrrigationMethod, LandUnit, SoilType } from '../types/earthmind';

export const INDIAN_STATES = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Jammu & Kashmir',
  'Ladakh',
  'Puducherry',
  'Delhi',
] as const;

export const COMMON_CROPS = [
  'wheat',
  'rice',
  'cotton',
  'sugarcane',
  'maize',
  'mustard',
  'soybean',
  'groundnut',
  'pulses',
  'potato',
  'onion',
  'tomato',
  'chilli',
  'millet',
  'vegetables',
  'fruits',
] as const;

export const LAND_UNIT_OPTIONS: readonly LandUnit[] = [
  'acre',
  'hectare',
  'bigha',
  'guntha',
  'kanal',
  'katha',
  'other',
  'unknown',
];

export const IRRIGATION_OPTIONS: readonly IrrigationMethod[] = [
  'rainfed',
  'canal',
  'borewell',
  'well',
  'drip',
  'other',
  'unknown',
];

export const SOIL_OPTIONS: readonly SoilType[] = [
  'sandy',
  'clay',
  'loamy',
  'black',
  'alluvial',
  'unknown',
];

export const EXPERIENCE_OPTIONS = [
  'new',
  '1_5',
  '5_15',
  '15_plus',
  'unknown',
] as const;

export const SEASON_OPTIONS = [
  'kharif',
  'rabi',
  'zaid',
  'sowing',
  'growing',
  'flowering',
  'harvest',
  'unknown',
] as const;
