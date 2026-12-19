import { GameMode, MatchPlayerStats } from '../types';
import { MatchWinner } from './matchResult';

export interface MatchMedal {
  id: string;
  emoji: string;
  title: string;
  subtitle: string;
  accent: string;
}

export function createEmptyMatchPlayerStats(): MatchPlayerStats {
  return {
    chimneyDescents: 0,
    homeownerEvictions: 0,
    houseEnters: 0,
    hidePropUses: 0,
    carAlarmsTriggered: 0,
    cushionedFalls: 0,
    streetlampsClimbed: 0,
    rooftopTime: 0,
    waterTime: 0,
    wheatTime: 0,
    sprintTime: 0,
    jumpCount: 0,
    hardFalls: 0,
    flagsCollected: 0,
    quietTime: 0,
    totalPlayTime: 0,
    powerupsCollected: 0,
    aiCatches: 0,
  };
}

/**
 * Evaluates up to 3 playful end-of-match medals summarizing how the player played.
 * Always returns at least 1 medal so the final scoreboard feels rewarding.
 */
export function computeMatchMedals(
  stats: MatchPlayerStats,
  winner: MatchWinner,
  mode: GameMode,
): MatchMedal[] {
  const candidates: MatchMedal[] = [];

  if (stats.chimneyDescents >= 1) {
    candidates.push({
      id: 'santa',
      emoji: '🎅',
      title: 'Papai Noel',
      subtitle: 'Desceu pela chaminé',
      accent: 'from-red-500/30 to-amber-500/20 border-red-400/60 text-red-100',
    });
  }

  if (stats.carAlarmsTriggered >= 1) {
    candidates.push({
      id: 'alarm-king',
      emoji: '🚨',
      title: 'Rei do Alarme',
      subtitle: 'Disparou alarmes de carro',
      accent: 'from-rose-500/30 to-yellow-500/20 border-rose-400/60 text-rose-100',
    });
  }

  if (stats.homeownerEvictions >= 1) {
    candidates.push({
      id: 'evicted',
      emoji: '🚪',
      title: 'Inquilino Folgado',
      subtitle: 'Expulso pelo dono da casa',
      accent: 'from-orange-500/30 to-amber-500/20 border-orange-400/60 text-orange-100',
    });
  }

  if (stats.hidePropUses >= 1) {
    candidates.push({
      id: 'raccoon',
      emoji: '🦝',
      title: 'Guaxinim Urbano',
      subtitle: 'Escondeu-se em caixas ou lixeiras',
      accent: 'from-slate-500/35 to-emerald-500/20 border-emerald-400/55 text-emerald-100',
    });
  }

  if (stats.cushionedFalls >= 1) {
    candidates.push({
      id: 'acrobat',
      emoji: '🎪',
      title: 'Acrobata de Toldo',
      subtitle: 'Amorteceu quedas com estilo',
      accent: 'from-fuchsia-500/30 to-sky-500/20 border-fuchsia-400/60 text-fuchsia-100',
    });
  }

  if (stats.streetlampsClimbed >= 1) {
    candidates.push({
      id: 'lamppost',
      emoji: '💡',
      title: 'Escalador de Poste',
      subtitle: 'Subiu nos postes de luz',
      accent: 'from-amber-400/30 to-yellow-500/20 border-amber-300/60 text-amber-100',
    });
  }

  if (mode === GameMode.HIDE_AND_SEEK && stats.flagsCollected >= 3) {
    candidates.push({
      id: 'flag-hunter',
      emoji: '🚩',
      title: 'Caçador de Bandeiras',
      subtitle: 'Colecionou objetivos pelo mapa',
      accent: 'from-yellow-500/30 to-orange-500/20 border-yellow-400/60 text-yellow-100',
    });
  }

  if ((stats.powerupsCollected ?? 0) >= 2) {
    candidates.push({
      id: 'powerup-master',
      emoji: '⚡',
      title: 'Turbinado',
      subtitle: 'Dominou os powerups do mapa',
      accent: 'from-yellow-400/35 to-purple-500/25 border-yellow-300/65 text-yellow-100',
    });
  }

  if ((stats.aiCatches ?? 0) >= 3) {
    candidates.push({
      id: 'squad-hunter',
      emoji: '🎯',
      title: 'Caçador de Elite',
      subtitle: 'Pegou vários rivais na mesma partida',
      accent: 'from-rose-500/35 to-orange-500/20 border-rose-300/65 text-rose-100',
    });
  }

  if (stats.rooftopTime >= 10) {
    candidates.push({
      id: 'rooftop-king',
      emoji: '🦅',
      title: 'Dono dos Telhados',
      subtitle: 'Dominou o alto dos prédios',
      accent: 'from-sky-500/30 to-indigo-500/20 border-sky-400/60 text-sky-100',
    });
  }

  if (stats.wheatTime >= 6) {
    candidates.push({
      id: 'scarecrow',
      emoji: '🌾',
      title: 'Espantalho',
      subtitle: 'Furtivo no meio do trigal',
      accent: 'from-yellow-500/30 to-lime-500/20 border-yellow-400/55 text-yellow-100',
    });
  }

  if (stats.waterTime >= 5) {
    candidates.push({
      id: 'swimmer',
      emoji: '🐬',
      title: "Peixe Fora d'Água",
      subtitle: 'Atravessou o rio a nado',
      accent: 'from-cyan-500/30 to-blue-500/20 border-cyan-400/60 text-cyan-100',
    });
  }

  if (stats.totalPlayTime >= 10 && stats.quietTime / stats.totalPlayTime >= 0.75) {
    candidates.push({
      id: 'ghost',
      emoji: '👻',
      title: 'Fantasma',
      subtitle: 'Passos quase sem barulho',
      accent: 'from-indigo-500/30 to-purple-500/20 border-indigo-400/60 text-indigo-100',
    });
  }

  if (stats.hardFalls >= 2) {
    candidates.push({
      id: 'splat',
      emoji: '🤕',
      title: 'Cara no Chão',
      subtitle: 'Testou a gravidade de perto',
      accent: 'from-red-500/25 to-slate-600/30 border-red-400/50 text-red-100',
    });
  }

  if (stats.jumpCount >= 18) {
    candidates.push({
      id: 'bunny',
      emoji: '🐇',
      title: 'Coelho Saltitante',
      subtitle: 'Não parou de pular',
      accent: 'from-emerald-500/30 to-teal-500/20 border-emerald-400/60 text-emerald-100',
    });
  }

  if (stats.sprintTime >= 12) {
    candidates.push({
      id: 'marathon',
      emoji: '🏃',
      title: 'Maratonista',
      subtitle: 'Correu em alta velocidade',
      accent: 'from-blue-500/30 to-cyan-500/20 border-blue-400/60 text-blue-100',
    });
  }

  if (
    candidates.length < 3 &&
    winner === 'player' &&
    stats.hardFalls === 0 &&
    stats.homeownerEvictions === 0 &&
    stats.totalPlayTime >= 15
  ) {
    candidates.push({
      id: 'clean-run',
      emoji: '✨',
      title: 'Vitória Impecável',
      subtitle: 'Zero tombos e zero expulsões',
      accent: 'from-amber-400/30 to-sky-500/20 border-amber-300/60 text-amber-100',
    });
  }

  if (candidates.length === 0) {
    if (stats.totalPlayTime > 0 && stats.totalPlayTime < 25) {
      candidates.push({
        id: 'lightning',
        emoji: '⚡',
        title: 'Relâmpago',
        subtitle: 'Partida decidida num piscar',
        accent: 'from-yellow-400/30 to-amber-500/20 border-yellow-300/60 text-yellow-100',
      });
    } else {
      candidates.push({
        id: 'explorer',
        emoji: '🏅',
        title: 'Explorador',
        subtitle: 'Desbravou a cidade voxel',
        accent: 'from-sky-500/30 to-blue-600/20 border-sky-400/55 text-sky-100',
      });
    }
  }

  return candidates.slice(0, 3);
}
