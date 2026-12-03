import React from 'react';
import { GameStatus, GameState, GameSettings, GameMode } from '../../types';
import { MapPreset } from '../../utils/mapPresets';
import { MainMenu } from './MainMenu';
import { HUD } from './HUD';

export interface GameInterfaceProps {
  gameState: GameState;
  matchTimer: number;
  flagsCollected?: number;
  flagsRequired?: number;
  godMode?: boolean;
  freezeTimer?: boolean;
  togglePause: () => void;
  startGame: () => void;
  playAgain: () => void;
  restartRound: () => void;
  nextRound: () => void;
  resetToMenu: () => void;
  updateSetting: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
  updateRatio: (key: keyof GameSettings['ratios'], value: number) => void;

  resetRatios: () => void;
  applyMapPreset?: (preset: MapPreset) => void;
  showMission: boolean;
  setIsEditing: (val: boolean) => void;
  setGameMode: (mode: GameMode) => void;
  handleRoundEnd?: (playerWon: boolean) => void;
  onOpenFullReplay?: (roundNumber?: number) => void;
  isFullReplayOpen?: boolean;
}

export const GameInterface: React.FC<GameInterfaceProps> = React.memo(
  ({
    gameState,
    matchTimer,
    flagsCollected,
    flagsRequired,
    godMode,
    freezeTimer,
    togglePause,
    startGame,
    playAgain,
    restartRound,
    nextRound,
    resetToMenu,
    updateSetting,
    updateRatio,
    resetRatios,
    applyMapPreset,
    showMission,
    setIsEditing,
    setGameMode,
    onOpenFullReplay,
    isFullReplayOpen,
  }) => {
    return (
      <>
        {godMode && gameState.status === GameStatus.PLAYING && (
          <div className="absolute top-11 right-2 sm:top-20 sm:right-56 pointer-events-none z-20">
            <div className="bg-red-900/75 border border-red-500/70 text-red-100 text-[8px] sm:text-[10px] pixel-font px-1.5 py-1 sm:p-2 rounded animate-pulse shadow-lg">
              MODO DEUS
            </div>
          </div>
        )}

        <HUD
          status={gameState.status}
          mode={gameState.mode}
          match={gameState.match}
          timer={matchTimer}
          flagsCollected={flagsCollected}
          flagsRequired={flagsRequired}
          showMission={showMission}
          freezeTimer={freezeTimer}
          togglePause={togglePause}
          restartRound={restartRound}
          resetToMenu={resetToMenu}
        />

        <MainMenu
          gameState={gameState}
          startGame={startGame}
          playAgain={playAgain}
          nextRound={nextRound}
          resetToMenu={resetToMenu}
          updateSetting={updateSetting}
          updateRatio={updateRatio}
          resetRatios={resetRatios}
          applyMapPreset={applyMapPreset}
          setIsEditing={setIsEditing}
          setGameMode={setGameMode}
          onOpenFullReplay={onOpenFullReplay}
          isFullReplayOpen={isFullReplayOpen}
        />
      </>
    );
  },
);
