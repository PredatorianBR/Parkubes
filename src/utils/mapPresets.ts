import { GameSettings } from '../types';

export type StructuralBiomeKey = 'farm' | 'house' | 'highrise' | 'factory' | 'ruins' | 'bushes';

export const STRUCTURAL_BIOME_KEYS: readonly StructuralBiomeKey[] = [
  'farm',
  'house',
  'highrise',
  'factory',
  'ruins',
  'bushes',
];

export interface MapPreset {
  id: string;
  label: string;
  emoji: string;
  description: string;
  ratios: GameSettings['ratios'];
  riverWidth: number;
  riverFlow: number;
}

export const MAP_PRESETS: readonly MapPreset[] = [
  {
    id: 'mixed',
    label: 'Cidade Mista',
    emoji: '🌆',
    description: 'Equilíbrio entre casas, prédios, fábricas, plantações, ruínas, arbustos e rio',
    ratios: {
      farm: 20,
      house: 30,
      highrise: 18,
      factory: 14,
      ruins: 8,
      bushes: 10,
      foliage: 35,
    },
    riverWidth: 3,
    riverFlow: 2,
  },
  {
    id: 'metropolis',
    label: 'Metrópole',
    emoji: '🏙️',
    description: 'Parkour vertical denso com prédios altos, avenidas e fábricas',
    ratios: {
      farm: 4,
      house: 26,
      highrise: 40,
      factory: 20,
      ruins: 6,
      bushes: 6,
      foliage: 15,
    },
    riverWidth: 2,
    riverFlow: 2,
  },
  {
    id: 'rural',
    label: 'Vale Rural',
    emoji: '🌾',
    description: 'Grandes plantações de trigo furtivas, casas, ruínas e rio largo',
    ratios: {
      farm: 42,
      house: 26,
      highrise: 0,
      factory: 6,
      ruins: 14,
      bushes: 16,
      foliage: 55,
    },
    riverWidth: 4,
    riverFlow: 3,
  },
  {
    id: 'industrial',
    label: 'Industrial',
    emoji: '🏭',
    description: 'Fábricas com chaminés, torres, pátios de concreto e ruínas',
    ratios: {
      farm: 0,
      house: 12,
      highrise: 22,
      factory: 42,
      ruins: 16,
      bushes: 4,
      foliage: 10,
    },
    riverWidth: 2,
    riverFlow: 4,
  },
];

export const DEFAULT_MAP_PRESET = MAP_PRESETS[0];

/**
 * Computes the effective normalized percentage share (0-100) for each structural biome
 * and the effective map buildable density (capped realistically at 64% because streets/riverbanks occupy ~36%).
 */
export function computeNormalizedBiomeShares(ratios: GameSettings['ratios']): {
  shares: Record<StructuralBiomeKey, number>;
  rawSum: number;
  effectiveCoveragePct: number;
} {
  let rawSum = 0;
  for (let i = 0; i < STRUCTURAL_BIOME_KEYS.length; i++) {
    rawSum += Math.max(0, ratios[STRUCTURAL_BIOME_KEYS[i]] ?? 0);
  }

  const shares: Record<StructuralBiomeKey, number> = {
    farm: 0,
    house: 0,
    highrise: 0,
    factory: 0,
    ruins: 0,
    bushes: 0,
  };

  if (rawSum > 0) {
    for (let i = 0; i < STRUCTURAL_BIOME_KEYS.length; i++) {
      const k = STRUCTURAL_BIOME_KEYS[i];
      shares[k] = (Math.max(0, ratios[k] ?? 0) / rawSum) * 100;
    }
  }

  // Max realistic structural footprint coverage on a city grid with 3-4m streets is ~64%
  const effectiveCoveragePct = Math.min(64, rawSum);
  return { shares, rawSum, effectiveCoveragePct };
}

/**
 * Generates a varied, genuinely playable random map configuration
 * (pick a random theme bias, jitter weights cleanly, and pick a natural river width/flow).
 */
export function generateBalancedRandomMapConfig(): {
  ratios: GameSettings['ratios'];
  riverWidth: number;
  riverFlow: number;
} {
  const base = MAP_PRESETS[Math.floor(Math.random() * MAP_PRESETS.length)];
  const jitter = (val: number, spread: number, min = 0, max = 55) => {
    const raw = val + Math.round((Math.random() * 2 - 1) * spread);
    return Math.max(min, Math.min(max, raw));
  };

  const farm = jitter(base.ratios.farm, 12, 0, 50);
  const house = jitter(base.ratios.house, 12, 8, 45);
  const highrise = jitter(base.ratios.highrise, 12, 0, 45);
  const factory = jitter(base.ratios.factory, 10, 0, 45);
  const ruins = jitter(base.ratios.ruins, 8, 4, 24);
  const bushes = jitter(base.ratios.bushes, 10, 4, 30);
  const foliage = jitter(base.ratios.foliage, 18, 10, 70);

  // 80% chance of a river (width 2-4), 20% chance of dry city (0)
  const riverWidth = Math.random() < 0.2 ? 0 : 2 + Math.floor(Math.random() * 3);
  const riverFlow = 1 + Math.floor(Math.random() * 4);

  return {
    ratios: { farm, house, highrise, factory, ruins, bushes, foliage },
    riverWidth,
    riverFlow,
  };
}
