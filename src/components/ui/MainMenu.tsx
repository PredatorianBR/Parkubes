import React from 'react';
import { GameStatus, GameState, GameSettings, GameMode } from '../../types';
import { MapPreset } from '../../utils/mapPresets';
import {
  BASE_MAX_ROUNDS,
  OVERTIME_ROUNDS_STEP,
  isOvertimeJustTriggered,
} from '../../utils/matchResult';
import { MapSettingsPanel } from './MapSettingsPanel';
import { FinalScoreboard } from './FinalScoreboard';

interface MainMenuProps {
  gameState: GameState;
  startGame: () => void;
  playAgain: () => void;
  nextRound: () => void;
  resetToMenu: () => void;
  updateSetting: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
  updateRatio: (key: keyof GameSettings['ratios'], value: number) => void;

  resetRatios: () => void;
  applyMapPreset?: (preset: MapPreset) => void;
  setIsEditing: (val: boolean) => void;
  setGameMode: (mode: GameMode) => void;
  onOpenFullReplay?: (roundNumber?: number) => void;
  isFullReplayOpen?: boolean;
}

export const MainMenu: React.FC<MainMenuProps> = React.memo(
  ({
    gameState,
    startGame,
    playAgain,
    nextRound,
    resetToMenu,
    updateSetting,
    updateRatio,
    resetRatios,
    applyMapPreset,
    setIsEditing,
    setGameMode,
    onOpenFullReplay,
    isFullReplayOpen = false,
  }) => {
    if (
      isFullReplayOpen ||
      (gameState.status !== GameStatus.IDLE &&
        gameState.status !== GameStatus.GAME_OVER &&
        gameState.status !== GameStatus.ROUND_OVER)
    ) {
      return null;
    }

    if (gameState.status === GameStatus.GAME_OVER) {
      return (
        <div
          onMouseEnter={() => setIsEditing(true)}
          onMouseLeave={() => setIsEditing(false)}
        >
          <FinalScoreboard
            mode={gameState.mode}
            match={gameState.match}
            lastRoundResult={gameState.lastRoundResult}
            playAgain={playAgain}
            resetToMenu={resetToMenu}
            onOpenFullReplay={onOpenFullReplay}
          />
        </div>
      );
    }

    const overtimeJustTriggered = isOvertimeJustTriggered(gameState.match, gameState.mode);
    const inOvertime =
      gameState.mode === GameMode.HIDE_AND_SEEK &&
      gameState.match.currentRound > BASE_MAX_ROUNDS;

    return (
      <div
        className="absolute inset-0 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center text-white z-50 p-3 pt-12 sm:p-6 text-center overflow-y-auto"
        onMouseEnter={() => setIsEditing(true)}
        onMouseLeave={() => setIsEditing(false)}
      >
        {gameState.status === GameStatus.IDLE && (
          <div className="max-w-xl w-full flex flex-col items-center">
            <h2 className="pixel-font text-2xl sm:text-4xl mb-3 sm:mb-6 text-yellow-400 animate-pulse">
              PARKUBES
            </h2>

            <MapSettingsPanel
              settings={gameState.settings}
              updateSetting={updateSetting}
              updateRatio={updateRatio}
              resetRatios={resetRatios}
              applyMapPreset={applyMapPreset}
            />

            <div className="flex gap-2 sm:gap-4 mb-4 sm:mb-6 mt-2 sm:mt-4">
              <button
                onClick={() => setGameMode(GameMode.FREE)}
                className={`pixel-font text-[10px] sm:text-xs px-3 py-2 sm:px-4 border-b-4 transition-all ${
                  gameState.mode === GameMode.FREE
                    ? 'bg-cyan-600 border-cyan-800 text-white'
                    : 'bg-gray-800 border-gray-900 text-gray-400'
                }`}
              >
                MODO LIVRE
              </button>
              <button
                onClick={() => setGameMode(GameMode.HIDE_AND_SEEK)}
                className={`pixel-font text-[10px] sm:text-xs px-3 py-2 sm:px-4 border-b-4 transition-all ${
                  gameState.mode === GameMode.HIDE_AND_SEEK
                    ? 'bg-yellow-600 border-yellow-800 text-white'
                    : 'bg-gray-800 border-gray-900 text-gray-400'
                }`}
              >
                ESCONDE-ESCONDE
              </button>
            </div>

            <button
              onClick={startGame}
              className="pixel-font text-xs sm:text-base bg-yellow-500 hover:bg-yellow-400 text-black px-7 py-3.5 sm:px-10 sm:py-5 transform hover:scale-105 transition-all shadow-xl shadow-yellow-500/20"
            >
              INICIAR PARTIDA
            </button>
          </div>
        )}

        {gameState.status === GameStatus.ROUND_OVER && (
          <div className="flex flex-col items-center max-w-md w-full">
            {inOvertime && !overtimeJustTriggered && (
              <div className="mb-2 pixel-font text-[10px] sm:text-xs px-3 py-1 rounded-full bg-amber-500/25 border border-amber-400/60 text-amber-300 tracking-wider">
                ⚡ PRORROGAÇÃO
              </div>
            )}
            {gameState.lastRoundResult && (
              <div
                className={`pixel-font text-xl sm:text-3xl mb-3 sm:mb-4 uppercase tracking-wider ${
                  gameState.lastRoundResult === 'Você pegou!' ||
                  gameState.lastRoundResult === 'Você escapou!'
                    ? 'text-green-400'
                    : 'text-red-500'
                }`}
              >
                {gameState.lastRoundResult}
              </div>
            )}
            <h2 className="pixel-font text-lg sm:text-2xl mb-3 text-gray-400">
              FIM DA RODADA {gameState.match.currentRound}/
              {overtimeJustTriggered ? gameState.match.currentRound : gameState.match.maxRounds}
            </h2>
            {gameState.mode === GameMode.HIDE_AND_SEEK && (
              <div className="flex items-center gap-3 bg-black/50 border border-white/15 rounded-xl px-4 py-2 mb-4 shadow-lg">
                <span className="pixel-font text-xs sm:text-sm text-blue-400">
                  VOCÊ{' '}
                  <strong className="text-white text-base sm:text-lg ml-1">
                    {gameState.match.scorePlayer}
                  </strong>
                </span>
                <span className="pixel-font text-gray-500 text-xs">×</span>
                <span className="pixel-font text-xs sm:text-sm text-red-400">
                  <strong className="text-white text-base sm:text-lg mr-1">
                    {gameState.match.scoreAI}
                  </strong>{' '}
                  IA
                </span>
              </div>
            )}
            {overtimeJustTriggered && (
              <div className="mb-5 px-4 py-2.5 rounded-xl bg-amber-500/20 border border-amber-400/60 shadow-lg">
                <div className="pixel-font text-xs sm:text-sm text-amber-300 tracking-wide mb-1">
                  ⚡ {inOvertime ? 'SEGUE EMPATADO!' : 'EMPATE!'} PRORROGAÇÃO
                </div>
                <div className="font-mono text-[11px] sm:text-xs text-amber-100/90">
                  +{OVERTIME_ROUNDS_STEP} rodadas até desempatar (Rodadas{' '}
                  {gameState.match.currentRound + 1} e {gameState.match.maxRounds})
                </div>
              </div>
            )}
            <div className="flex flex-col gap-3">
              <button
                onClick={nextRound}
                className={`pixel-font text-xs sm:text-base px-7 py-3.5 sm:px-10 sm:py-5 transform hover:scale-105 transition-all ${
                  overtimeJustTriggered
                    ? 'bg-amber-500 hover:bg-amber-400 text-black shadow-xl shadow-amber-500/25'
                    : 'bg-blue-500 hover:bg-blue-400 text-white'
                }`}
              >
                {overtimeJustTriggered
                  ? `INICIAR DESEMPATE (+${OVERTIME_ROUNDS_STEP})`
                  : 'PRÓXIMA RODADA'}
              </button>
              {onOpenFullReplay && gameState.mode === GameMode.HIDE_AND_SEEK && (
                <button
                  onClick={() => onOpenFullReplay()}
                  className="pixel-font text-xs sm:text-sm bg-cyan-600/90 hover:bg-cyan-500 text-white px-6 py-2.5 sm:px-8 sm:py-3.5 rounded border border-cyan-300/40 transition-all"
                >
                  🎬 REPLAY DA RODADA
                </button>
              )}
              <button
                onClick={resetToMenu}
                className="pixel-font text-[10px] text-gray-500 hover:text-white transition-colors"
              >
                VOLTAR AO MENU
              </button>
            </div>
          </div>
        )}
      </div>
    );
  },
);
