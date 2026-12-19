import React from 'react';
import {
  ActivePowerupHudItem,
  GameStatus,
  GameState,
  GameSettings,
  GameMode,
} from '../../types';
import { MapPreset } from '../../utils/mapPresets';
import { useViewport } from '../../hooks/useViewport';
import { clampAiCount } from '../../utils/aiSquad';
import { MainMenu } from './MainMenu';
import { HUD } from './HUD';

export interface GameInterfaceProps {
  gameState: GameState;
  matchTimer: number;
  prepPhase?: 'intro' | 'countdown';
  flagsCollected?: number;
  flagsRequired?: number;
  activePowerups?: ActivePowerupHudItem[];
  powerupToast?: string | null;
  aiCatchProgress?: { caught: number; total: number } | null;
  dangerPulse?: number;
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
    activePowerups,
    powerupToast,
    aiCatchProgress,
    dangerPulse,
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
    const aiCount = clampAiCount(gameState.settings.aiCount ?? 1);

    return (
      <>
        {godMode && gameState.status === GameStatus.PLAYING && (
          <div
            className="absolute pointer-events-none z-20"
            style={{
              top: `calc(var(--safe-top, 0px) + ${isCompact ? 42 : 52}px)`,
              right: `calc(var(--safe-right, 0px) + ${Math.max(10, Math.min(200, (topRightReservedPx ?? 0) > 160 ? 12 : 10))}px)`,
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
          activePowerups={activePowerups}
          powerupToast={powerupToast}
          aiCatchProgress={aiCatchProgress}
          dangerPulse={dangerPulse}
          aiCount={aiCount}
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
