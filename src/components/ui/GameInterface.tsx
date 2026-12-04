import React from 'react';
import { GameStatus, GameState, GameSettings, GameMode } from '../../types';
import { MapPreset } from '../../utils/mapPresets';
import { useViewport } from '../../hooks/useViewport';
import { MainMenu } from './MainMenu';
import { HUD } from './HUD';

export interface GameInterfaceProps {
  gameState: GameState;
  matchTimer: number;
  prepPhase?: 'intro' | 'countdown';
  flagsCollected?: number;
  flagsRequired?: number;
  topRightReservedPx?: number;
  godMode?: boolean;
  freezeTimer?: boolean;
  cameraZoom?: number;
  onCameraZoomChange?: (zoom: number) => void;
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
    prepPhase,
    flagsCollected,
    flagsRequired,
    topRightReservedPx,
    godMode,
    freezeTimer,
    cameraZoom,
    onCameraZoomChange,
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
    const viewport = useViewport();
    const isCompact = viewport.isCompactHeight || viewport.isNarrow;

    return (
      <>
        {godMode && gameState.status === GameStatus.PLAYING && (
          <div
            className="absolute pointer-events-none z-20"
            style={{
              top: `calc(var(--safe-top, 0px) + ${isCompact ? 40 : 52}px)`,
              right: `calc(var(--safe-right, 0px) + 10px)`,
            }}
          >
            <div className="game-ribbon bg-[#e11d48] text-white text-[10px] sm:text-xs pixel-font px-2.5 py-0.5 animate-pulse">
              ⚡ MODO DEUS
            </div>
          </div>
        )}

        <HUD
          status={gameState.status}
          mode={gameState.mode}
          match={gameState.match}
          timer={matchTimer}
          prepPhase={prepPhase}
          flagsCollected={flagsCollected}
          flagsRequired={flagsRequired}
          topRightReservedPx={topRightReservedPx}
          showMission={showMission}
          freezeTimer={freezeTimer}
          cameraZoom={cameraZoom}
          onCameraZoomChange={onCameraZoomChange}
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
