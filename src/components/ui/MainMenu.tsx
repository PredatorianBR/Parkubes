import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GameStatus, GameState, GameSettings, GameMode } from '../../types';
import { MAP_PRESETS, MapPreset } from '../../utils/mapPresets';
import {
  BASE_MAX_ROUNDS,
  OVERTIME_ROUNDS_STEP,
  isOvertimeJustTriggered,
} from '../../utils/matchResult';
import { MapSettingsPanel } from './MapSettingsPanel';
import { FinalScoreboard } from './FinalScoreboard';
import { TutorialModal } from './TutorialModal';
import { soundEffects } from '../../utils/soundEffects';
import {
  AI_PALETTE,
  MAX_AI_COUNT,
  MIN_AI_COUNT,
  clampAiCount,
  rankParticipantsByScore,
} from '../../utils/aiSquad';
import { useViewport } from '../../hooks/useViewport';
import { useGameStore } from '../../store/gameStore';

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

const VoxelCrestLogo: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <svg
    viewBox="0 0 120 76"
    className={`${
      compact ? 'w-16 h-11' : 'w-20 h-14 sm:w-24 sm:h-16'
    } drop-shadow-[0_6px_10px_rgba(0,0,0,0.55)]`}
    aria-hidden="true"
  >
    {/* Left Green Meadow Cube */}
    <g transform="translate(8, 22)">
      <polygon
        points="20,0 38,9 20,18 2,9"
        fill="#4ade80"
        stroke="#0a1222"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <polygon
        points="2,9 20,18 20,38 2,29"
        fill="#16a34a"
        stroke="#0a1222"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <polygon
        points="20,18 38,9 38,29 20,38"
        fill="#15803d"
        stroke="#0a1222"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
    </g>
    {/* Right Sky Cube */}
    <g transform="translate(72, 22)">
      <polygon
        points="20,0 38,9 20,18 2,9"
        fill="#56ccf2"
        stroke="#0a1222"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <polygon
        points="2,9 20,18 20,38 2,29"
        fill="#0284c7"
        stroke="#0a1222"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <polygon
        points="20,18 38,9 38,29 20,38"
        fill="#0369a1"
        stroke="#0a1222"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
    </g>
    {/* Center Hero Gold Voxel Character Cube */}
    <g transform="translate(36, 4)">
      <polygon
        points="24,0 46,11 24,22 2,11"
        fill="#ffe566"
        stroke="#0a1222"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <polygon
        points="2,11 24,22 24,48 2,37"
        fill="#f59e0b"
        stroke="#0a1222"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <polygon
        points="24,22 46,11 46,37 24,48"
        fill="#d97706"
        stroke="#0a1222"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      {/* Tiny Voxel Eyes on right face */}
      <rect
        x="28"
        y="25"
        width="4.5"
        height="5"
        rx="1"
        fill="#ffffff"
        stroke="#0a1222"
        strokeWidth="1.2"
        transform="skewY(-24)"
      />
      <rect
        x="37"
        y="25"
        width="4.5"
        height="5"
        rx="1"
        fill="#ffffff"
        stroke="#0a1222"
        strokeWidth="1.2"
        transform="skewY(-24)"
      />
    </g>
  </svg>
);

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
    const viewport = useViewport();
    const isCompactLandscape = viewport.isCompactLandscape;
    const isShortPortrait = !isCompactLandscape && viewport.height < 640;
    const isCompactUi = isCompactLandscape || isShortPortrait || viewport.isNarrow;

    const [showSettingsModal, setShowSettingsModal] = useState(false);
    const [showTutorialModal, setShowTutorialModal] = useState(false);
    const heroCrestRef = useRef<HTMLDivElement | null>(null);
    const lobbyDockRef = useRef<HTMLDivElement | null>(null);
    const setMenuMapFrame = useGameStore((state) => state.setMenuMapFrame);

    useEffect(() => {
      if (gameState.status !== GameStatus.IDLE) {
        setShowSettingsModal(false);
        setShowTutorialModal(false);
      }
      if (
        gameState.status !== GameStatus.IDLE &&
        gameState.status !== GameStatus.ROUND_OVER &&
        gameState.status !== GameStatus.GAME_OVER
      ) {
        setIsEditing(false);
      }
    }, [gameState.status, setIsEditing]);

    useEffect(() => {
      return () => {
        setIsEditing(false);
      };
    }, [setIsEditing]);

    useEffect(() => {
      if (!showSettingsModal) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          soundEffects.playUi('back');
          setShowSettingsModal(false);
        }
      };
      window.addEventListener('keydown', onKeyDown, true);
      return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [showSettingsModal]);

    useLayoutEffect(() => {
      if (gameState.status !== GameStatus.IDLE || isFullReplayOpen) {
        setMenuMapFrame(null);
        return;
      }

      if (isCompactLandscape) {
        setMenuMapFrame({ topPx: 0, bottomPx: viewport.height, isStacked: false });
        return;
      }

      const measure = () => {
        const heroEl = heroCrestRef.current;
        const dockEl = lobbyDockRef.current;
        if (!heroEl || !dockEl) return;
        const heroRect = heroEl.getBoundingClientRect();
        const dockRect = dockEl.getBoundingClientRect();
        if (heroRect.height <= 0 || dockRect.height <= 0) return;
        setMenuMapFrame({
          topPx: heroRect.bottom,
          bottomPx: dockRect.top,
          isStacked: true,
        });
      };

      measure();
      const rafId = window.requestAnimationFrame(measure);
      window.addEventListener('resize', measure);

      let observer: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(measure);
        if (heroCrestRef.current) observer.observe(heroCrestRef.current);
        if (lobbyDockRef.current) observer.observe(lobbyDockRef.current);
      }

      return () => {
        window.cancelAnimationFrame(rafId);
        window.removeEventListener('resize', measure);
        observer?.disconnect();
      };
    }, [
      gameState.status,
      isFullReplayOpen,
      isCompactLandscape,
      isShortPortrait,
      viewport.width,
      viewport.height,
      setMenuMapFrame,
    ]);

    if (
      isFullReplayOpen ||
      (gameState.status !== GameStatus.IDLE &&
        gameState.status !== GameStatus.GAME_OVER &&
        gameState.status !== GameStatus.ROUND_OVER)
    ) {
      return null;
    }

    const aiCount = clampAiCount(gameState.settings.aiCount ?? 1);
    const powerupsEnabled = gameState.settings.powerupsEnabled ?? true;
    const aiLabel = aiCount > 1 ? `IAs (×${aiCount})` : 'IA';
    const multiAiRanking =
      gameState.mode === GameMode.HIDE_AND_SEEK && gameState.match.participantScores
        ? rankParticipantsByScore(gameState.match.participantScores, aiCount)
        : null;
    const renderMultiAiRoundOverScores = (compact: boolean) =>
      multiAiRanking ? (
        <div className={`game-subpanel w-full max-w-xs ${compact ? 'px-2.5 py-1.5 space-y-1' : 'px-3.5 py-2 space-y-1.5'}`}>
          {multiAiRanking.map((entry, idx) => {
            const isPlayer = entry.id === 'player';
            const aiIdx = isPlayer ? -1 : Number(entry.id.slice(3));
            const swatch = isPlayer ? '#3b82f6' : (AI_PALETTE[aiIdx] ?? '#ef4444');
            const delta = gameState.match.roundScoreDeltas?.[entry.id];
            return (
              <div
                key={entry.id}
                className={`flex items-center justify-between gap-2 px-1.5 py-0.5 rounded ${
                  isPlayer ? 'bg-[#0284c7]/25 text-white font-bold' : 'text-[#dbe7fa]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="pixel-font text-[10px] text-[#ffd84d] w-5 text-left">
                    #{idx + 1}
                  </span>
                  <span
                    className="w-2.5 h-2.5 rounded-sm border border-[#0a1222] shrink-0"
                    style={{ backgroundColor: swatch }}
                  />
                  <span
                    className={`pixel-font ${compact ? 'text-[10px]' : 'text-[11px] sm:text-xs'} truncate ${
                      isPlayer ? 'text-[#56ccf2]' : 'text-[#dbe7fa]'
                    }`}
                  >
                    {entry.label.toUpperCase()}
                  </span>
                </div>
                <span className={`pixel-font ${compact ? 'text-xs' : 'text-sm'} text-white shrink-0`}>
                  {entry.score}
                  {typeof delta === 'number' && delta > 0 ? (
                    <span className="text-[#4ade80] text-[10px] ml-1">+{delta}</span>
                  ) : null}
                </span>
              </div>
            );
          })}
        </div>
      ) : null;

    if (gameState.status === GameStatus.GAME_OVER) {
      return (
        <div onMouseEnter={() => setIsEditing(true)} onMouseLeave={() => setIsEditing(false)}>
          <FinalScoreboard
            mode={gameState.mode}
            match={gameState.match}
            aiCount={aiCount}
            aiColors={AI_PALETTE.slice(0, aiCount)}
            playAgain={playAgain}
            resetToMenu={resetToMenu}
            onOpenFullReplay={onOpenFullReplay}
          />
        </div>
      );
    }

    const activePresetId = MAP_PRESETS.find(
      (p) =>
        p.riverWidth === gameState.settings.riverWidth &&
        p.ratios.farm === gameState.settings.ratios.farm &&
        p.ratios.house === gameState.settings.ratios.house &&
        p.ratios.shop === gameState.settings.ratios.shop &&
        p.ratios.highrise === gameState.settings.ratios.highrise &&
        p.ratios.factory === gameState.settings.ratios.factory &&
        p.ratios.ruins === gameState.settings.ratios.ruins &&
        p.ratios.bushes === gameState.settings.ratios.bushes,
    )?.id;

    const overtimeJustTriggered = isOvertimeJustTriggered(gameState.match, gameState.mode);
    const inOvertime =
      gameState.mode === GameMode.HIDE_AND_SEEK && gameState.match.currentRound > BASE_MAX_ROUNDS;

    const didPlayerWinRound =
      gameState.lastRoundPlayerWon ??
      (gameState.lastRoundResult === 'Você pegou!' ||
        gameState.lastRoundResult === 'Você escapou!' ||
        gameState.lastRoundResult === 'Você pegou todos!' ||
        gameState.lastRoundResult === 'Você escapou das IAs!');

    const heroCrest = (
      <div
        ref={heroCrestRef}
        className={`flex flex-col items-center select-none ${
          isCompactUi ? 'pt-0' : 'pt-1 sm:pt-2'
        }`}
      >
        <div className="flex flex-col items-center game-float">
          <VoxelCrestLogo compact={isCompactUi} />
          <h1
            className={`pixel-font ${
              isCompactLandscape || isShortPortrait ? 'text-4xl' : 'text-5xl sm:text-6xl'
            } leading-none tracking-wide game-title-3d -mt-1`}
          >
            PARKUBES
          </h1>
          <div
            className={`${isCompactUi ? 'mt-1.5 text-[10px]' : 'mt-2 text-[11px] sm:text-xs'} px-3 py-0.5 rounded-full bg-[#0a1222]/80 border-2 border-[#0a1222] shadow-[0_3px_0_#0a1222] game-ui font-semibold tracking-wider text-[#b7c8e6]`}
          >
            PARKOUR E ESCONDE-ESCONDE
          </div>
        </div>
      </div>
    );

    const lobbyDockPanel = (
      <div
        ref={lobbyDockRef}
        className={`game-panel w-full ${
          isCompactLandscape || isShortPortrait ? 'p-2.5 gap-2' : 'p-3 sm:p-4 gap-3'
        } flex flex-col`}
      >
        {/* 2 Mode Selector Cards */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              soundEffects.playUi('select');
              setGameMode(GameMode.HIDE_AND_SEEK);
            }}
            className={`game-btn ${
              isCompactUi ? 'p-2' : 'p-2.5 sm:p-3'
            } flex flex-col items-center text-center gap-0.5 ${
              gameState.mode === GameMode.HIDE_AND_SEEK ? 'game-btn-gold' : 'game-btn-slate'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <span className={`${isCompactUi ? 'text-sm' : 'text-base sm:text-lg'} leading-none`}>
                🚩
              </span>
              <span className="pixel-font text-xs sm:text-sm tracking-wide">ESCONDE-ESCONDE</span>
            </div>
            <span
              className={`game-ui text-[10px] sm:text-[11px] font-medium leading-tight ${
                gameState.mode === GameMode.HIDE_AND_SEEK ? 'text-[#3b2504]' : 'text-[#b7c8e6]'
              }`}
            >
              3 bandeiras ou pega-pega
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              soundEffects.playUi('select');
              setGameMode(GameMode.FREE);
            }}
            className={`game-btn ${
              isCompactUi ? 'p-2' : 'p-2.5 sm:p-3'
            } flex flex-col items-center text-center gap-0.5 ${
              gameState.mode === GameMode.FREE ? 'game-btn-sky' : 'game-btn-slate'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <span className={`${isCompactUi ? 'text-sm' : 'text-base sm:text-lg'} leading-none`}>
                🏃
              </span>
              <span className="pixel-font text-xs sm:text-sm tracking-wide">MODO LIVRE</span>
            </div>
            <span
              className={`game-ui text-[10px] sm:text-[11px] font-medium leading-tight ${
                gameState.mode === GameMode.FREE ? 'text-white/90' : 'text-[#b7c8e6]'
              }`}
            >
              Parkour livre pelo mapa
            </span>
          </button>
        </div>

        {/* Compact Match Setup Row: AI Count (Hide & Seek) + Powerups Toggle */}
        <div
          className={`game-subpanel ${isCompactUi ? 'px-2 py-1.5' : 'px-2.5 py-2'} flex items-center justify-between gap-2`}
        >
          {gameState.mode === GameMode.HIDE_AND_SEEK ? (
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="pixel-font text-[10px] text-[#fb7185] tracking-wider shrink-0">
                🤖 IAS
              </span>
              <div className="flex items-center gap-1">
                {Array.from(
                  { length: MAX_AI_COUNT - MIN_AI_COUNT + 1 },
                  (_, idx) => MIN_AI_COUNT + idx,
                ).map((n) => {
                  const selected = aiCount === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        soundEffects.playUi('select');
                        updateSetting('aiCount', n);
                      }}
                      title={`${n} ${n === 1 ? 'IA adversária' : 'IAs adversárias'}`}
                      aria-pressed={selected}
                      className={`game-btn px-2 py-0.5 rounded-lg flex items-center gap-1 ${
                        selected ? 'game-btn-gold' : 'game-btn-slate'
                      }`}
                    >
                      <span className="pixel-font text-[11px] leading-none">{n}</span>
                      <span
                        className="w-1.5 h-1.5 rounded-full border border-[#0a1222]"
                        style={{ backgroundColor: AI_PALETTE[Math.min(n - 1, AI_PALETTE.length - 1)] }}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <span className="pixel-font text-[10px] text-[#56ccf2] tracking-wider truncate">
              🏃 TREINO LIVRE
            </span>
          )}

          <button
            type="button"
            onClick={() => {
              soundEffects.playUi('toggle');
              updateSetting('powerupsEnabled', !powerupsEnabled);
            }}
            aria-pressed={powerupsEnabled}
            title="Ativar ou desativar powerups no mapa"
            className={`game-btn px-2.5 py-0.5 rounded-lg pixel-font text-[10px] flex items-center gap-1 shrink-0 ${
              powerupsEnabled ? 'game-btn-green' : 'game-btn-slate'
            }`}
          >
            <span>⚡</span>
            <span>{powerupsEnabled ? 'POWERUPS ON' : 'POWERUPS OFF'}</span>
          </button>
        </div>

        {/* Quick Live Scenario Switcher */}
        <div className={`game-subpanel ${isCompactUi ? 'p-1.5' : 'p-2'}`}>
          <div
            className={`flex items-center justify-between ${isCompactUi ? 'mb-1' : 'mb-1.5'} px-1`}
          >
            <span className="pixel-font text-[10px] text-[#ffd84d] tracking-wider">
              🗺️ CENÁRIO RÁPIDO
            </span>
            <button
              type="button"
              onClick={() => {
                soundEffects.playUi('dice');
                resetRatios();
              }}
              title="Gerar mapa aleatório"
              className="game-btn game-btn-sky px-2 py-0.5 pixel-font text-[10px] rounded-lg"
            >
              🎲 ALEATÓRIO
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {MAP_PRESETS.map((preset) => {
              const isSelected = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    soundEffects.playUi('select');
                    applyMapPreset?.(preset);
                  }}
                  title={preset.description}
                  className={`game-btn px-1.5 ${
                    isCompactUi ? 'py-1' : 'py-1.5'
                  } flex flex-col items-center justify-center gap-0.5 rounded-xl ${
                    isSelected ? 'game-btn-amber' : 'game-btn-slate'
                  }`}
                >
                  <span
                    className={`${isCompactUi ? 'text-xs' : 'text-sm sm:text-base'} leading-none`}
                  >
                    {preset.emoji}
                  </span>
                  <span className="game-ui text-[9px] sm:text-[10px] font-bold truncate w-full text-center">
                    {preset.label.split(' ')[0]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Primary Hero CTA Row */}
        <div className="flex items-stretch gap-2">
          <button
            type="button"
            onClick={() => {
              soundEffects.playUi('confirm');
              startGame();
            }}
            className={`flex-1 game-btn game-btn-gold game-btn-sheen ${
              isCompactUi ? 'py-2.5' : 'py-3 sm:py-3.5'
            } px-4 flex items-center justify-center gap-2`}
          >
            <span
              className={`pixel-font ${
                isCompactUi ? 'text-base sm:text-lg' : 'text-lg sm:text-2xl'
              } tracking-wider leading-none`}
            >
              ▶ JOGAR
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              soundEffects.playUi('toggle');
              setShowSettingsModal(true);
            }}
            title="Configurar mapa e áudio"
            className={`game-btn game-btn-slate px-3.5 sm:px-4 ${
              isCompactUi ? 'py-2.5' : 'py-3'
            } flex items-center justify-center gap-1.5`}
          >
            <span className="text-base sm:text-lg leading-none">⚙️</span>
            <span className="pixel-font text-xs sm:text-sm tracking-wide">MAPA</span>
          </button>
        </div>

        {/* Quick How-to-Play Tutorial Button */}
        <button
          type="button"
          onClick={() => {
            soundEffects.playUi('toggle');
            setShowTutorialModal(true);
          }}
          className={`w-full game-btn game-btn-slate ${
            isCompactUi ? 'py-1.5' : 'py-2'
          } px-3 flex items-center justify-between gap-2 rounded-xl`}
        >
          <span className="pixel-font text-xs sm:text-sm text-[#56ccf2] flex items-center gap-1.5">
            <span>📖</span>
            <span>COMO JOGAR</span>
          </span>
          <span className="text-xs sm:text-sm tracking-widest opacity-90" aria-hidden="true">
            🏃 🦘 🪜 🚪 🌾 🚩
          </span>
        </button>
      </div>
    );

    return (
      <div
        className={`absolute inset-0 bg-gradient-to-b ${
          gameState.status === GameStatus.ROUND_OVER ? 'from-transparent' : 'from-[#081224]/65'
        } via-transparent to-[#081224]/88 flex flex-col items-center text-white z-50 text-center overflow-y-auto game-scroll`}
        style={{
          paddingTop: `calc(var(--safe-top, 0px) + ${viewport.isCompactHeight ? 38 : 44}px)`,
          paddingBottom: `calc(var(--safe-bottom, 0px) + ${viewport.isCompactHeight ? 10 : 16}px)`,
          paddingLeft: `calc(var(--safe-left, 0px) + ${viewport.isNarrow ? 10 : 16}px)`,
          paddingRight: `calc(var(--safe-right, 0px) + ${viewport.isNarrow ? 10 : 16}px)`,
        }}
        onMouseEnter={() => setIsEditing(true)}
        onMouseLeave={() => setIsEditing(false)}
      >
        {gameState.status === GameStatus.IDLE && (
          <>
            {isCompactLandscape ? (
              <div className="max-w-3xl w-full grid grid-cols-[minmax(170px,0.82fr)_minmax(280px,1.18fr)] items-center gap-3 sm:gap-5 my-auto">
                {heroCrest}
                {lobbyDockPanel}
              </div>
            ) : (
              <div
                className={`max-w-md w-full flex flex-col items-center my-auto ${
                  isShortPortrait
                    ? 'gap-2.5 py-0.5'
                    : 'justify-between min-h-full gap-4 py-1 sm:py-2'
                }`}
              >
                {heroCrest}
                {lobbyDockPanel}
              </div>
            )}

            {/* TUTORIAL MODAL */}
            <TutorialModal isOpen={showTutorialModal} onClose={() => setShowTutorialModal(false)} />

            {/* MAP & AUDIO WORKSHOP MODAL */}
            {showSettingsModal && (
              <div
                className="fixed inset-0 z-[60] bg-[#070f1e]/75 backdrop-blur-sm flex items-center justify-center"
                style={{
                  paddingTop: `calc(var(--safe-top, 0px) + ${viewport.isCompactHeight ? 8 : 16}px)`,
                  paddingBottom: `calc(var(--safe-bottom, 0px) + ${viewport.isCompactHeight ? 8 : 16}px)`,
                  paddingLeft: `calc(var(--safe-left, 0px) + 12px)`,
                  paddingRight: `calc(var(--safe-right, 0px) + 12px)`,
                }}
                onClick={() => {
                  soundEffects.playUi('back');
                  setShowSettingsModal(false);
                }}
              >
                <div
                  className={`game-panel game-pop-in w-full ${
                    isCompactLandscape
                      ? 'max-w-2xl p-3 gap-2'
                      : isCompactUi
                        ? 'max-w-lg p-3 gap-2.5'
                        : 'max-w-lg p-3.5 sm:p-5 gap-3'
                  } flex flex-col`}
                  style={{
                    maxHeight:
                      'calc(var(--app-h, 100dvh) - var(--safe-top, 0px) - var(--safe-bottom, 0px) - 20px)',
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between gap-2 shrink-0">
                    <h2 className="pixel-font text-base sm:text-xl text-[#ffd84d] game-title-stroke">
                      🛠️ OFICINA DO MAPA
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        soundEffects.playUi('back');
                        setShowSettingsModal(false);
                      }}
                      className="game-icon-btn bg-[#1f3358] hover:bg-[#2a4575] text-white px-2.5 py-1 text-xs font-bold"
                      aria-label="Fechar oficina"
                    >
                      ✖
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto game-scroll pr-0.5">
                    <MapSettingsPanel
                      settings={gameState.settings}
                      updateSetting={updateSetting}
                      updateRatio={updateRatio}
                      resetRatios={resetRatios}
                      applyMapPreset={applyMapPreset}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      soundEffects.playUi('confirm');
                      setShowSettingsModal(false);
                    }}
                    className={`w-full game-btn game-btn-green ${
                      isCompactUi ? 'py-2 text-sm' : 'py-2.5 text-sm sm:text-base'
                    } pixel-font shrink-0`}
                  >
                    ✓ PRONTO
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {gameState.status === GameStatus.ROUND_OVER && (
          <div
            className={`game-panel game-pop-in w-full mt-auto ${
              isCompactLandscape
                ? 'max-w-xl p-3.5 grid grid-cols-2 items-center gap-3'
                : isCompactUi
                  ? 'max-w-md p-3.5 flex flex-col items-center gap-2.5'
                  : 'max-w-md p-4 sm:p-6 flex flex-col items-center gap-3'
            }`}
          >
            {isCompactLandscape ? (
              <>
                <div className="flex flex-col items-center gap-2">
                  {inOvertime && !overtimeJustTriggered && (
                    <div className="game-ribbon bg-[#f59e0b] px-3 py-0.5 pixel-font text-[10px] text-[#1f1404]">
                      ⚡ PRORROGAÇÃO
                    </div>
                  )}

                  {gameState.lastRoundResult && (
                    <div
                      className={`pixel-font text-2xl sm:text-3xl uppercase tracking-wider game-title-stroke ${
                        didPlayerWinRound ? 'text-[#4ade80]' : 'text-[#fb7185]'
                      }`}
                    >
                      {gameState.lastRoundResult}
                    </div>
                  )}

                  <div className="px-3 py-0.5 rounded-full bg-[#0a1222]/80 border-2 border-[#0a1222] game-ui text-xs font-bold text-[#b7c8e6]">
                    RODADA {gameState.match.currentRound} DE{' '}
                    {overtimeJustTriggered
                      ? gameState.match.currentRound
                      : gameState.match.maxRounds}
                  </div>

                  {gameState.mode === GameMode.HIDE_AND_SEEK &&
                    (multiAiRanking ? (
                      renderMultiAiRoundOverScores(true)
                    ) : (
                      <div className="game-subpanel w-full max-w-xs px-3 py-2 flex items-center justify-between gap-3">
                        <div className="flex-1 flex flex-col items-center">
                          <span className="pixel-font text-[11px] text-[#56ccf2]">VOCÊ</span>
                          <span className="pixel-font text-2xl text-white leading-none">
                            {gameState.match.scorePlayer}
                          </span>
                        </div>
                        <span className="pixel-font text-base text-[#ffd84d]">×</span>
                        <div className="flex-1 flex flex-col items-center">
                          <span className="pixel-font text-[11px] text-[#fb7185]">{aiLabel}</span>
                          <span className="pixel-font text-2xl text-white leading-none">
                            {gameState.match.scoreAI}
                          </span>
                        </div>
                      </div>
                    ))}
                </div>

                <div className="flex flex-col gap-2 w-full">
                  {overtimeJustTriggered && (
                    <div className="game-subpanel w-full px-2.5 py-1.5 border-[#f59e0b]">
                      <div className="pixel-font text-[11px] text-[#ffd84d] mb-0.5">
                        ⚡ {inOvertime ? 'SEGUE EMPATADO!' : 'EMPATE!'} PRORROGAÇÃO
                      </div>
                      <div className="game-ui text-[10px] text-[#ffe566]/90">
                        +{OVERTIME_ROUNDS_STEP} rodadas até desempatar (Rodadas{' '}
                        {gameState.match.currentRound + 1} e {gameState.match.maxRounds})
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      soundEffects.playUi('confirm');
                      nextRound();
                    }}
                    className={`w-full game-btn py-2.5 px-4 pixel-font text-sm ${
                      overtimeJustTriggered
                        ? 'game-btn-amber game-btn-sheen'
                        : 'game-btn-sky game-btn-sheen'
                    }`}
                  >
                    {overtimeJustTriggered
                      ? `⚡ INICIAR DESEMPATE (+${OVERTIME_ROUNDS_STEP})`
                      : 'PRÓXIMA RODADA ▶'}
                  </button>

                  {onOpenFullReplay && gameState.mode === GameMode.HIDE_AND_SEEK && (
                    <button
                      type="button"
                      onClick={() => {
                        soundEffects.playUi('select');
                        onOpenFullReplay();
                      }}
                      className="w-full game-btn game-btn-slate py-2 px-4 pixel-font text-xs"
                    >
                      🎬 REPLAY DA RODADA
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      soundEffects.playUi('back');
                      resetToMenu();
                    }}
                    className="game-ui text-xs font-bold text-[#8ba2c7] hover:text-white transition-colors py-1"
                  >
                    VOLTAR AO MENU
                  </button>
                </div>
              </>
            ) : (
              <>
                {inOvertime && !overtimeJustTriggered && (
                  <div className="game-ribbon bg-[#f59e0b] px-3 py-0.5 pixel-font text-[10px] sm:text-xs text-[#1f1404]">
                    ⚡ PRORROGAÇÃO
                  </div>
                )}

                {gameState.lastRoundResult && (
                  <div
                    className={`pixel-font ${
                      isCompactUi ? 'text-2xl sm:text-3xl' : 'text-3xl sm:text-4xl'
                    } uppercase tracking-wider game-title-stroke ${
                      didPlayerWinRound ? 'text-[#4ade80]' : 'text-[#fb7185]'
                    }`}
                  >
                    {gameState.lastRoundResult}
                  </div>
                )}

                <div className="px-3 py-0.5 rounded-full bg-[#0a1222]/80 border-2 border-[#0a1222] game-ui text-xs sm:text-sm font-bold text-[#b7c8e6]">
                  RODADA {gameState.match.currentRound} DE{' '}
                  {overtimeJustTriggered ? gameState.match.currentRound : gameState.match.maxRounds}
                </div>

                {gameState.mode === GameMode.HIDE_AND_SEEK &&
                  (multiAiRanking ? (
                    renderMultiAiRoundOverScores(false)
                  ) : (
                    <div className="game-subpanel w-full max-w-xs px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="flex-1 flex flex-col items-center">
                        <span className="pixel-font text-[11px] sm:text-xs text-[#56ccf2]">VOCÊ</span>
                        <span className="pixel-font text-2xl sm:text-3xl text-white leading-none">
                          {gameState.match.scorePlayer}
                        </span>
                      </div>
                      <span className="pixel-font text-lg text-[#ffd84d]">×</span>
                      <div className="flex-1 flex flex-col items-center">
                        <span className="pixel-font text-[11px] sm:text-xs text-[#fb7185]">
                          {aiLabel}
                        </span>
                        <span className="pixel-font text-2xl sm:text-3xl text-white leading-none">
                          {gameState.match.scoreAI}
                        </span>
                      </div>
                    </div>
                  ))}

                {overtimeJustTriggered && (
                  <div className="game-subpanel w-full px-3 py-2 border-[#f59e0b]">
                    <div className="pixel-font text-xs sm:text-sm text-[#ffd84d] mb-0.5">
                      ⚡ {inOvertime ? 'SEGUE EMPATADO!' : 'EMPATE!'} PRORROGAÇÃO
                    </div>
                    <div className="game-ui text-[11px] sm:text-xs text-[#ffe566]/90">
                      +{OVERTIME_ROUNDS_STEP} rodadas até desempatar (Rodadas{' '}
                      {gameState.match.currentRound + 1} e {gameState.match.maxRounds})
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-2.5 w-full mt-1">
                  <button
                    type="button"
                    onClick={() => {
                      soundEffects.playUi('confirm');
                      nextRound();
                    }}
                    className={`w-full game-btn ${
                      isCompactUi ? 'py-2.5 text-sm' : 'py-3 sm:py-3.5 text-sm sm:text-lg'
                    } px-6 pixel-font ${
                      overtimeJustTriggered
                        ? 'game-btn-amber game-btn-sheen'
                        : 'game-btn-sky game-btn-sheen'
                    }`}
                  >
                    {overtimeJustTriggered
                      ? `⚡ INICIAR DESEMPATE (+${OVERTIME_ROUNDS_STEP})`
                      : 'PRÓXIMA RODADA ▶'}
                  </button>

                  {onOpenFullReplay && gameState.mode === GameMode.HIDE_AND_SEEK && (
                    <button
                      type="button"
                      onClick={() => {
                        soundEffects.playUi('select');
                        onOpenFullReplay();
                      }}
                      className="w-full game-btn game-btn-slate py-2.5 px-5 pixel-font text-xs sm:text-sm"
                    >
                      🎬 REPLAY DA RODADA
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      soundEffects.playUi('back');
                      resetToMenu();
                    }}
                    className="game-ui text-xs font-bold text-[#8ba2c7] hover:text-white transition-colors py-1"
                  >
                    VOLTAR AO MENU
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    );
  },
);
