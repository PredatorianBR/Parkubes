import { GameMode, GameStatus, MatchState } from '../types';

export const BASE_MAX_ROUNDS = 4;
export const OVERTIME_ROUNDS_STEP = 2;

export type MatchWinner = 'player' | 'ai' | 'tie';

export function determineMatchWinner(
  scorePlayer: number,
  scoreAI: number,
  mode: GameMode,
): MatchWinner {
  if (mode === GameMode.FREE) return 'player';
  if (scorePlayer > scoreAI) return 'player';
  if (scoreAI > scorePlayer) return 'ai';
  return 'tie';
}

/**
 * Returns true when one side holds an insurmountable lead in a Hide & Seek match
 * (the trailing side cannot even tie with the remaining scheduled rounds).
 * Example: in a 4-round match, 3-0 after round 3 leaves 1 round remaining (lead 3 > 1),
 * so the leader is already the champion; 2-0 after round 2 leaves 2 rounds (lead 2 <= 2),
 * so round 3 still plays because a 2-2 tiebreak remains possible.
 */
export function hasClinchedMatch(
  scorePlayer: number,
  scoreAI: number,
  currentRound: number,
  maxRounds: number,
  mode: GameMode,
): boolean {
  if (mode !== GameMode.HIDE_AND_SEEK) return false;
  const remainingRounds = Math.max(0, maxRounds - currentRound);
  return Math.abs(scorePlayer - scoreAI) > remainingRounds;
}

export interface RoundResolution {
  nextStatus: GameStatus.ROUND_OVER | GameStatus.GAME_OVER;
  scorePlayer: number;
  scoreAI: number;
  maxRounds: number;
  roundWinners: ('player' | 'ai')[];
  enteredOvertime: boolean;
  isOvertime: boolean;
  clinchedEarly: boolean;
}

/**
 * Resolves a completed round, ending the match early if one side clinches
 * an insurmountable lead or extending by +2 overtime rounds whenever a
 * Hide & Seek match finishes its scheduled rounds in a tie.
 */
export function resolveRoundOutcome(
  match: MatchState,
  mode: GameMode,
  playerWon: boolean,
): RoundResolution {
  const scorePlayer = playerWon ? match.scorePlayer + 1 : match.scorePlayer;
  const scoreAI = !playerWon ? match.scoreAI + 1 : match.scoreAI;
  const roundWinners: ('player' | 'ai')[] = [
    ...(match.roundWinners ?? []),
    playerWon ? 'player' : 'ai',
  ];

  const reachedScheduledEnd = match.currentRound >= match.maxRounds;
  const shouldExtendForTie =
    mode === GameMode.HIDE_AND_SEEK && reachedScheduledEnd && scorePlayer === scoreAI;
  const clinchedEarly =
    !reachedScheduledEnd &&
    hasClinchedMatch(scorePlayer, scoreAI, match.currentRound, match.maxRounds, mode);

  const maxRounds = shouldExtendForTie ? match.maxRounds + OVERTIME_ROUNDS_STEP : match.maxRounds;

  const nextStatus =
    (reachedScheduledEnd && !shouldExtendForTie) || clinchedEarly
      ? GameStatus.GAME_OVER
      : GameStatus.ROUND_OVER;

  return {
    nextStatus,
    scorePlayer,
    scoreAI,
    maxRounds,
    roundWinners,
    enteredOvertime: shouldExtendForTie,
    isOvertime: maxRounds > BASE_MAX_ROUNDS,
    clinchedEarly,
  };
}

export interface NextRoundTransition {
  nextStatus: GameStatus.PREP | GameStatus.GAME_OVER;
  currentRound: number;
  maxRounds: number;
}

/**
 * Computes the next round transition, honoring both early-clinch termination
 * and the +2 tiebreak rule when advancing past a tied final scheduled round.
 */
export function advanceToNextRound(match: MatchState, mode: GameMode): NextRoundTransition {
  if (
    hasClinchedMatch(match.scorePlayer, match.scoreAI, match.currentRound, match.maxRounds, mode)
  ) {
    return {
      nextStatus: GameStatus.GAME_OVER,
      currentRound: match.currentRound,
      maxRounds: match.maxRounds,
    };
  }
  const nextRoundNum = match.currentRound + 1;
  if (nextRoundNum > match.maxRounds) {
    if (mode === GameMode.HIDE_AND_SEEK && match.scorePlayer === match.scoreAI) {
      return {
        nextStatus: GameStatus.PREP,
        currentRound: nextRoundNum,
        maxRounds: match.maxRounds + OVERTIME_ROUNDS_STEP,
      };
    }
    return {
      nextStatus: GameStatus.GAME_OVER,
      currentRound: match.currentRound,
      maxRounds: match.maxRounds,
    };
  }
  return {
    nextStatus: GameStatus.PREP,
    currentRound: nextRoundNum,
    maxRounds: match.maxRounds,
  };
}

/**
 * Returns true on the ROUND_OVER screen right after a tied final scheduled round
 * triggered a +2 overtime extension.
 */
export function isOvertimeJustTriggered(match: MatchState, mode: GameMode): boolean {
  return (
    mode === GameMode.HIDE_AND_SEEK &&
    match.maxRounds > BASE_MAX_ROUNDS &&
    match.currentRound === match.maxRounds - OVERTIME_ROUNDS_STEP &&
    match.scorePlayer === match.scoreAI
  );
}

/**
 * Computes the hidden 0..1 AI relief factor for the next round after a completed round.
 * Ramps up quickly on losses (0.55 -> 0.85 -> 1.0) and steps down gradually on wins.
 */
export function computeNextAdaptiveAssist(
  currentAssist: number,
  playerWonRound: boolean,
  scorePlayer: number,
  scoreAI: number,
): number {
  const cur = Math.max(0, Math.min(1, Number.isFinite(currentAssist) ? currentAssist : 0));
  if (!playerWonRound) {
    return Math.min(1, Math.max(0.55, cur + 0.3));
  }
  if (scorePlayer > scoreAI) {
    return Math.max(0, cur - 0.45);
  }
  if (scorePlayer === scoreAI) {
    return Math.max(0, cur - 0.3);
  }
  return Math.max(0, cur - 0.2);
}

/**
 * Carries over difficulty relief into Round 1 of a rematch if the player lost the previous match,
 * resets to 0 after a match win, and decays softly after a tie/reset.
 */
export function decayAssistForNewMatch(
  currentAssist: number,
  lastMatchWinner: MatchWinner | null,
): number {
  const cur = Math.max(0, Math.min(1, Number.isFinite(currentAssist) ? currentAssist : 0));
  if (lastMatchWinner === 'ai') {
    return Math.min(1, Math.max(0.5, cur * 0.85));
  }
  if (lastMatchWinner === 'player') {
    return 0;
  }
  return Math.max(0, cur * 0.5);
}
