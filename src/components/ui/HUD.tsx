import React, { useEffect, useRef, useState } from 'react';
import { ActivePowerupHudItem, GameStatus, GameMode, MatchState } from '../../types';
import { BASE_MAX_ROUNDS } from '../../utils/matchResult';
import { POWERUP_META } from '../../utils/powerups';
import {
  AI_PALETTE,
  clampAiCount,
  getParticipantLabel,
  getSeekerForRound,
  rankParticipantsByScore,
} from '../../utils/aiSquad';
import { soundEffects, SoundVolumes } from '../../utils/soundEffects';
import { useViewport } from '../../hooks/useViewport';
import { DEFAULT_CAMERA_ZOOM, MIN_CAMERA_ZOOM, MAX_PAUSE_CAMERA_ZOOM } from '../../store/gameStore';

interface HUDProps {
  status: GameStatus;
  mode: GameMode;
  match: MatchState;
  timer: number;
  prepPhase?: 'intro' | 'countdown';
  flagsCollected?: number;
  flagsRequired?: number;
  activePowerups?: ActivePowerupHudItem[];
  powerupToast?: string | null;
  aiCatchProgress?: { caught: number; total: number } | null;
  dangerPulse?: number;
  aiCount?: number;
  topRightReservedPx?: number;
  showMission: boolean;
  freezeTimer?: boolean;
  cameraZoom?: number;
  onCameraZoomChange?: (zoom: number) => void;
  togglePause?: () => void;
  restartRound?: () => void;
  resetToMenu?: () => void;
}

export const HUD: React.FC<HUDProps> = React.memo(
  ({
    status,
    mode,
    match,
    timer,
    prepPhase = 'countdown',
    flagsCollected = 0,
    flagsRequired = 3,
    activePowerups = [],
    powerupToast = null,
    aiCatchProgress = null,
    dangerPulse = 0,
    aiCount = 1,
    topRightReservedPx = 136,
    showMission,
    freezeTimer,
    cameraZoom = DEFAULT_CAMERA_ZOOM,
    onCameraZoomChange,
    togglePause,
    restartRound,
    resetToMenu,
  }) => {
    const viewport = useViewport();
    const isCompact = viewport.isCompactHeight || viewport.isNarrow;
    const isCompactLandscape = viewport.isCompactLandscape;
    const isShortPause = viewport.height < 640 && !isCompactLandscape;
    const canCenterFlags = viewport.width >= 680;
    const showDesktopHints =
      !viewport.isCoarsePointer &&
      viewport.width >= 768 &&
      viewport.height >= 460 &&
      (status === GameStatus.PLAYING || status === GameStatus.PREP);

    const safeAiCount = clampAiCount(aiCount);
    const isPrepIntro = prepPhase === 'intro';
    const isOvertimeRound =
      mode === GameMode.HIDE_AND_SEEK &&
      !match.participantScores &&
      match.currentRound > BASE_MAX_ROUNDS;
    const roundSeekerId =
      mode === GameMode.HIDE_AND_SEEK && safeAiCount > 1
        ? (match.seekerId ?? getSeekerForRound(match.currentRound, safeAiCount))
        : match.currentRound % 2 === 0
          ? 'player'
          : 'ai-0';
    const isPlayerSeeker = mode === GameMode.HIDE_AND_SEEK && roundSeekerId === 'player';
    const seekerLabel =
      roundSeekerId === 'player' ? 'Você' : getParticipantLabel(roundSeekerId as `ai-${number}`);
    const multiAiRanking =
      mode === GameMode.HIDE_AND_SEEK && match.participantScores
        ? rankParticipantsByScore(match.participantScores, safeAiCount)
        : null;
    const flagsRemaining = Math.max(0, flagsRequired - flagsCollected);
    const isLastFlagUrgent =
      mode === GameMode.HIDE_AND_SEEK && flagsCollected > 0 && flagsRemaining === 1;

    const prevFlagsRef = useRef(flagsCollected);
    const [flagToast, setFlagToast] = useState<{
      id: number;
      collected: number;
      remaining: number;
    } | null>(null);
    const [justCollectedPop, setJustCollectedPop] = useState(false);
    const [volumes, setVolumes] = useState<SoundVolumes>(() => soundEffects.getVolumes());

    useEffect(() => {
      if (status === GameStatus.PAUSED) {
        setVolumes(soundEffects.getVolumes());
      }
    }, [status]);

    const handleVolumeChange = (channel: keyof SoundVolumes, pct: number) => {
      setVolumes(soundEffects.setVolume(channel, pct / 100));
      soundEffects.playVolumePreview(channel);
    };

    useEffect(() => {
      if (status !== GameStatus.PLAYING || mode !== GameMode.HIDE_AND_SEEK) {
        prevFlagsRef.current = flagsCollected;
        setFlagToast(null);
        setJustCollectedPop(false);
        return;
      }

      if (flagsCollected > prevFlagsRef.current) {
        const remaining = Math.max(0, flagsRequired - flagsCollected);
        setFlagToast({ id: Date.now(), collected: flagsCollected, remaining });
        setJustCollectedPop(true);
        const popTimer = setTimeout(() => setJustCollectedPop(false), 650);
        const toastTimer = setTimeout(() => setFlagToast(null), 2300);
        prevFlagsRef.current = flagsCollected;
        return () => {
          clearTimeout(popTimer);
          clearTimeout(toastTimer);
        };
      }

      prevFlagsRef.current = flagsCollected;
      return undefined;
    }, [flagsCollected, flagsRequired, status, mode]);

    const pauseStatsStrip = (
      <div
        className={`game-subpanel ${
          isCompactLandscape || isShortPause ? 'p-2 space-y-1' : 'p-2.5 space-y-1.5'
        } game-ui text-xs`}
      >
        {mode === GameMode.HIDE_AND_SEEK && (
          <div className="flex justify-between items-center">
            <span className="text-[#b7c8e6] font-semibold">Papel</span>
            <span
              className={`pixel-font text-xs px-2 py-0.5 rounded-md border border-[#0a1222] ${
                isPlayerSeeker
                  ? 'bg-[#e11d48]/30 text-[#fb7185]'
                  : 'bg-[#0284c7]/30 text-[#56ccf2]'
              }`}
            >
              {isPlayerSeeker ? 'PEGADOR' : 'FUGITIVO'}
            </span>
          </div>
        )}

        {multiAiRanking ? (
          <div className="border-t border-white/10 pt-1 space-y-0.5">
            <div className="text-[10px] text-[#b7c8e6] font-semibold uppercase tracking-wide">
              Ranking (pts)
            </div>
            {multiAiRanking.map((entry, idx) => {
              const delta = match.roundScoreDeltas?.[entry.id];
              const isSeeker = entry.id === roundSeekerId;
              return (
                <div
                  key={entry.id}
                  className={`flex justify-between items-center text-[11px] px-1.5 py-0.5 rounded ${
                    entry.id === 'player' ? 'bg-[#0284c7]/25 text-white font-bold' : 'text-[#dbe7fa]'
                  }`}
                >
                  <span className="truncate">
                    #{idx + 1} {entry.label}
                    {isSeeker ? ' 🎯' : ''}
                  </span>
                  <span className="font-bold text-[#ffd84d] shrink-0">
                    {entry.score}
                    {typeof delta === 'number' && delta > 0 ? (
                      <span className="text-[#4ade80] text-[10px] ml-1">+{delta}</span>
                    ) : null}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex justify-between items-center">
            <span className="text-[#b7c8e6] font-semibold">
              {mode === GameMode.HIDE_AND_SEEK ? 'Placar' : 'Pontos'}
            </span>
            {mode === GameMode.HIDE_AND_SEEK ? (
              <span className="font-bold text-sm">
                <span className="text-[#56ccf2]">{match.scorePlayer}</span>
                <span className="text-[#ffd84d] mx-1.5">×</span>
                <span className="text-[#fb7185]">{match.scoreAI}</span>
              </span>
            ) : (
              <span className="text-[#ffd84d] font-bold text-sm">{match.scorePlayer}</span>
            )}
          </div>
        )}

        {mode === GameMode.HIDE_AND_SEEK && (
          <div className="flex justify-between items-center border-t border-white/10 pt-1">
            <span className="text-[#b7c8e6] font-semibold">🚩 Bandeiras</span>
            <span className="text-[#56ccf2] font-bold">
              {flagsCollected}/{flagsRequired}
            </span>
          </div>
        )}

        {mode === GameMode.HIDE_AND_SEEK && (
          <div className="flex justify-between items-center border-t border-white/10 pt-1">
            <span className="text-[#b7c8e6] font-semibold">⏱️ Tempo</span>
            <span className="font-bold text-[#4ade80]">
              {freezeTimer ? '∞ (DEBUG)' : `${timer}s`}
            </span>
          </div>
        )}
      </div>
    );

    const clampedSliderZoom = Math.max(
      MIN_CAMERA_ZOOM,
      Math.min(MAX_PAUSE_CAMERA_ZOOM, cameraZoom),
    );
    const zoomSliderPct = Math.max(
      0,
      Math.min(
        100,
        ((clampedSliderZoom - MIN_CAMERA_ZOOM) / (MAX_PAUSE_CAMERA_ZOOM - MIN_CAMERA_ZOOM)) * 100,
      ),
    );

    const handleZoomSliderChange = (nextZoom: number) => {
      const pct = Math.max(
        0,
        Math.min(1, (nextZoom - MIN_CAMERA_ZOOM) / (MAX_PAUSE_CAMERA_ZOOM - MIN_CAMERA_ZOOM)),
      );
      soundEffects.playUi('slider', { pitch: pct });
      onCameraZoomChange?.(nextZoom);
    };

    const pauseCameraSettings = onCameraZoomChange ? (
      <div
        className={`game-subpanel ${
          isCompactLandscape || isShortPause ? 'p-2 space-y-1' : 'p-2.5 space-y-1.5'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="pixel-font text-[11px] text-[#56ccf2] tracking-wide">🎥 CÂMERA</div>
          {cameraZoom !== DEFAULT_CAMERA_ZOOM && (
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                soundEffects.playUi('select');
                onCameraZoomChange(DEFAULT_CAMERA_ZOOM);
              }}
              className="game-ui text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#1f3358] hover:bg-[#2a4575] border border-[#0a1222] text-[#b7c8e6] hover:text-white transition-colors cursor-pointer"
              title={`Restaurar zoom padrão (${DEFAULT_CAMERA_ZOOM})`}
            >
              ↺ {DEFAULT_CAMERA_ZOOM}
            </button>
          )}
        </div>
        <div className="flex flex-col gap-0.5">
          <label
            htmlFor="pause-camera-zoom"
            className="game-ui text-[11px] font-semibold text-[#e2ecf8] flex justify-between"
          >
            <span>Zoom</span>
            <span className="font-bold text-[#56ccf2]">{cameraZoom}</span>
          </label>
          <input
            id="pause-camera-zoom"
            type="range"
            min={MIN_CAMERA_ZOOM}
            max={MAX_PAUSE_CAMERA_ZOOM}
            step={1}
            value={clampedSliderZoom}
            onChange={(e) => handleZoomSliderChange(parseInt(e.target.value, 10))}
            className="game-slider"
            style={
              {
                '--pct': `${zoomSliderPct}%`,
                '--slider-color': '#56ccf2',
              } as React.CSSProperties
            }
          />
        </div>
      </div>
    ) : null;

    const pauseAudioMixer = (
      <div
        className={`game-subpanel ${
          isCompactLandscape || isShortPause ? 'p-2 space-y-1.5' : 'p-2.5 space-y-2'
        }`}
      >
        <div className="pixel-font text-[11px] text-[#4ade80] tracking-wide">🔊 VOLUMES</div>
        <div
          className={`grid grid-cols-2 ${
            isCompactLandscape || isShortPause ? 'gap-x-2.5 gap-y-1.5' : 'gap-x-3 gap-y-2'
          }`}
        >
          {[
            { key: 'master' as const, label: 'Geral', color: '#4ade80', spanFull: true },
            { key: 'ui' as const, label: 'Interface', color: '#2dd4bf', spanFull: false },
            { key: 'footsteps' as const, label: 'Passos', color: '#38bdf8', spanFull: false },
            { key: 'opponent' as const, label: 'Adversário', color: '#fb7185', spanFull: false },
            { key: 'effects' as const, label: 'Efeitos', color: '#ffd84d', spanFull: false },
          ].map((item) => {
            const pct = Math.round(volumes[item.key] * 100);
            return (
              <div
                key={item.key}
                className={`flex flex-col gap-0.5 ${item.spanFull ? 'col-span-2' : ''}`}
              >
                <label className="game-ui text-[11px] font-semibold text-[#e2ecf8] flex justify-between">
                  <span>{item.label}</span>
                  <span className="font-bold" style={{ color: item.color }}>
                    {pct}%
                  </span>
                </label>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  value={pct}
                  onChange={(e) => handleVolumeChange(item.key, parseInt(e.target.value, 10))}
                  className="game-slider"
                  style={
                    {
                      '--pct': `${pct}%`,
                      '--slider-color': item.color,
                    } as React.CSSProperties
                  }
                />
              </div>
            );
          })}
        </div>
      </div>
    );

    const pauseActionButtons = (
      <div className={`flex flex-col ${isCompactLandscape || isShortPause ? 'gap-1.5' : 'gap-2'}`}>
        <button
          type="button"
          onClick={(e) => {
            e.currentTarget.blur();
            togglePause?.();
          }}
          className={`game-btn game-btn-green ${
            isCompactLandscape ? 'py-2 text-xs sm:text-sm' : 'py-2.5 text-sm sm:text-base'
          } pixel-font`}
        >
          ▶ CONTINUAR
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              soundEffects.playUi('confirm');
              restartRound?.();
            }}
            className="game-btn game-btn-sky py-2 pixel-font text-xs"
          >
            ↻ RESPAWN
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              soundEffects.playUi('back');
              resetToMenu?.();
            }}
            className="game-btn game-btn-red py-2 pixel-font text-xs"
          >
            🏠 MENU
          </button>
        </div>
      </div>
    );

    return (
      <>
        {/* HUD ARCADIZADO DURANTE A PARTIDA (PLAYING) */}
        {status === GameStatus.PLAYING && (
          <>
            {/* Red edge danger vignette when Seeker IA is close */}
            {dangerPulse > 0.05 && (
              <div
                aria-hidden="true"
                className="fixed inset-0 pointer-events-none z-10 game-danger-pulse transition-opacity duration-150"
                style={{
                  opacity: Math.min(0.85, dangerPulse),
                  boxShadow: 'inset 0 0 85px 18px rgba(225, 29, 72, 0.58)',
                }}
              />
            )}

            <div
              className="absolute flex items-center gap-1.5 sm:gap-2 pointer-events-none z-20"
              style={{
                top: `calc(var(--safe-top, 0px) + ${isCompact ? 6 : 12}px)`,
                left: `calc(var(--safe-left, 0px) + ${isCompact ? 8 : 14}px)`,
                right: `calc(var(--safe-right, 0px) + ${topRightReservedPx}px)`,
              }}
            >
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {togglePause && (
                  <button
                    type="button"
                    data-no-tap-jump="true"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      togglePause();
                    }}
                    title="Pausar"
                    className={`pointer-events-auto game-icon-btn bg-[#1f3358]/95 hover:bg-[#2a4575] ${
                      isCompact ? 'text-xs px-2 py-1' : 'text-sm px-2.5 py-1.5'
                    } flex items-center justify-center text-white`}
                  >
                    ⏸️
                  </button>
                )}
                {mode === GameMode.HIDE_AND_SEEK && (
                  <div
                    data-no-tap-jump="true"
                    className={`pointer-events-auto game-hud-pill ${
                      isCompact
                        ? 'px-2 py-1 gap-1 text-xs'
                        : 'px-3 py-1 gap-1.5 sm:gap-2 text-sm sm:text-base'
                    } flex items-center game-ui font-bold ${
                      timer <= 5 && !freezeTimer ? 'game-urgent-shake border-[#fb7185]' : ''
                    }`}
                  >
                    <span
                      className={`${isCompact ? 'text-xs' : 'text-sm sm:text-base'} leading-none`}
                    >
                      ⏱️
                    </span>
                    <span
                      className={`leading-none ${
                        timer <= 5 && !freezeTimer ? 'text-[#fb7185]' : 'text-[#4ade80]'
                      }`}
                    >
                      {freezeTimer ? '∞' : `${timer}s`}
                    </span>
                    {isOvertimeRound && (
                      <span className="pixel-font text-[#ffd84d] text-[10px] sm:text-xs border-l-2 border-[#0a1222] pl-1.5 sm:pl-2">
                        ⚡ {match.currentRound}/{match.maxRounds}
                      </span>
                    )}
                  </div>
                )}

                {/* Multi-AI Squad Pips (when Player is Seeker against >1 AI) */}
                {mode === GameMode.HIDE_AND_SEEK &&
                  aiCatchProgress &&
                  aiCatchProgress.total > 1 && (
                    <div
                      data-no-tap-jump="true"
                      aria-label={`IAs capturadas: ${aiCatchProgress.caught} de ${aiCatchProgress.total}`}
                      className={`game-hud-pill ${
                        isCompact ? 'px-2 py-1 gap-1' : 'px-2.5 py-1 gap-1.5'
                      } flex items-center shrink-0`}
                    >
                      {Array.from({ length: aiCatchProgress.total }, (_, idx) => {
                        const isCaught = idx < aiCatchProgress.caught;
                        const dotColor = AI_PALETTE[idx] ?? '#ef4444';
                        return (
                          <span
                            key={idx}
                            className={`${
                              isCompact ? 'w-3 h-3 text-[8px]' : 'w-3.5 h-3.5 text-[9px]'
                            } rounded-sm border border-[#0a1222] inline-flex items-center justify-center font-bold transition-all duration-200 ${
                              isCaught ? 'opacity-35 grayscale scale-90' : 'shadow-sm'
                            }`}
                            style={{ backgroundColor: dotColor }}
                            title={isCaught ? 'Capturada' : 'Em fuga'}
                          >
                            {isCaught ? '✓' : ''}
                          </span>
                        );
                      })}
                      <span className="pixel-font text-[10px] text-white leading-none ml-0.5">
                        {aiCatchProgress.caught}/{aiCatchProgress.total}
                      </span>
                    </div>
                  )}
              </div>

              {/* TOP FLAG TRACKER (ONLY FLAG ICONS, ZERO OVERLAP WITH TIMER) */}
              {mode === GameMode.HIDE_AND_SEEK && (
                <div
                  data-no-tap-jump="true"
                  aria-label={`Bandeiras: ${flagsCollected} de ${flagsRequired}`}
                  style={
                    canCenterFlags
                      ? { top: `calc(var(--safe-top, 0px) + ${isCompact ? 6 : 12}px)` }
                      : undefined
                  }
                  className={`${
                    canCenterFlags ? 'fixed left-1/2 -translate-x-1/2' : 'ml-auto mr-auto shrink-0'
                  } game-hud-pill flex items-center ${
                    isCompact ? 'gap-1 px-2 py-1' : 'gap-1.5 px-3 py-1.5'
                  } select-none transition-all duration-200 ${
                    isLastFlagUrgent
                      ? isPlayerSeeker
                        ? 'border-[#fb7185] shadow-[0_4px_0_#881337,0_0_22px_rgba(251,113,133,0.75)]'
                        : 'border-[#ffd84d] shadow-[0_4px_0_#92400e,0_0_20px_rgba(255,216,77,0.6)]'
                      : justCollectedPop
                        ? 'border-[#56ccf2] scale-110 shadow-[0_4px_0_#075985,0_0_20px_rgba(86,204,242,0.7)]'
                        : ''
                  }`}
                >
                  {Array.from({ length: flagsRequired }, (_, idx) => {
                    const isCollected = idx < flagsCollected;
                    return (
                      <span
                        key={idx}
                        className={`inline-flex items-center justify-center ${
                          isCompact
                            ? 'w-5 h-5 rounded-md text-[11px]'
                            : 'w-6 h-6 sm:w-7 sm:h-7 rounded-lg text-xs sm:text-sm'
                        } border-2 border-[#0a1222] transition-all duration-200 ${
                          isCollected
                            ? isLastFlagUrgent && isPlayerSeeker
                              ? 'bg-[#e11d48] shadow-[0_2px_0_#881337] scale-105'
                              : 'bg-[#0284c7] shadow-[0_2px_0_#075985] scale-105'
                            : isLastFlagUrgent
                              ? 'bg-[#e11d48]/30 animate-pulse'
                              : 'bg-[#0a1222]/60 opacity-45'
                        }`}
                      >
                        🚩
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {/* LIVE SEPARATE SCORES STRIP (MULTI-AI MODE) */}
            {multiAiRanking && (
              <div
                data-no-tap-jump="true"
                className="fixed z-20 flex flex-wrap items-center gap-1 pointer-events-none select-none"
                style={{
                  top: `calc(var(--safe-top, 0px) + ${isCompact ? 38 : 50}px)`,
                  left: `calc(var(--safe-left, 0px) + ${isCompact ? 8 : 14}px)`,
                  maxWidth: `calc(100vw - ${isCompact ? 16 : 28}px - ${topRightReservedPx}px)`,
                }}
              >
                {multiAiRanking.map((entry) => {
                  const isPlayer = entry.id === 'player';
                  const aiIdx = isPlayer ? -1 : Number(entry.id.slice(3));
                  const swatch = isPlayer ? '#3b82f6' : (AI_PALETTE[aiIdx] ?? '#ef4444');
                  const isSeeker = entry.id === roundSeekerId;
                  return (
                    <div
                      key={entry.id}
                      className={`game-hud-pill flex items-center gap-1 ${
                        isCompact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px] sm:text-xs'
                      } ${isPlayer ? 'border-[#56ccf2]' : isSeeker ? 'border-[#fb7185]' : ''}`}
                    >
                      <span
                        className="w-2 h-2 rounded-sm border border-[#0a1222] shrink-0"
                        style={{ backgroundColor: swatch }}
                      />
                      <span className="pixel-font text-white leading-none">
                        {entry.label}
                        {isSeeker ? '🎯' : ''}
                      </span>
                      <span className="game-ui font-bold text-[#ffd84d] leading-none">
                        {entry.score}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* ACTIVE POWERUPS STRIP (TOP-LEFT BELOW TIMER/PAUSE) */}
            {activePowerups.length > 0 && (
              <div
                className="fixed z-20 flex flex-col gap-1 pointer-events-none select-none"
                style={{
                  top: `calc(var(--safe-top, 0px) + ${
                    multiAiRanking ? (isCompact ? 66 : 82) : isCompact ? 42 : 56
                  }px)`,
                  left: `calc(var(--safe-left, 0px) + ${isCompact ? 8 : 14}px)`,
                }}
              >
                {activePowerups.map((item) => {
                  const meta = POWERUP_META[item.type];
                  const pct =
                    item.duration > 0
                      ? Math.max(0, Math.min(100, (item.remaining / item.duration) * 100))
                      : 100;
                  return (
                    <div
                      key={item.type}
                      className={`game-hud-pill game-powerup-glow flex items-center gap-1.5 ${
                        isCompact ? 'px-2 py-0.5' : 'px-2.5 py-1'
                      }`}
                      style={{ borderColor: meta.color }}
                    >
                      <span className="text-xs leading-none">{meta.emoji}</span>
                      <div className="flex flex-col gap-0.5 min-w-[54px]">
                        <div className="flex items-center justify-between gap-1.5">
                          <span
                            className="pixel-font text-[9px] leading-none"
                            style={{ color: meta.color }}
                          >
                            {meta.label}
                          </span>
                          <span className="game-ui text-[9px] font-bold text-white leading-none">
                            {Math.ceil(item.remaining)}s
                          </span>
                        </div>
                        <div className="w-full h-1 rounded-full bg-[#0a1222] overflow-hidden">
                          <div
                            className="h-full transition-all duration-100"
                            style={{ width: `${pct}%`, backgroundColor: meta.color }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* FLAG WARNINGS & PICKUP / POWERUP TOASTS BELOW TOP HUD */}
            {((mode === GameMode.HIDE_AND_SEEK && (isLastFlagUrgent || flagToast)) ||
              powerupToast) && (
              <div
                className="absolute left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1 pointer-events-none select-none"
                style={{
                  top: `calc(var(--safe-top, 0px) + ${isCompact ? 42 : 56}px)`,
                  maxWidth: 'calc(100% - 24px)',
                }}
              >
                {mode === GameMode.HIDE_AND_SEEK && isLastFlagUrgent && (
                  <div
                    className={`game-ribbon px-3 py-0.5 pixel-font text-[10px] sm:text-xs tracking-wider truncate max-w-full animate-pulse ${
                      isPlayerSeeker ? 'bg-[#e11d48] text-white' : 'bg-[#ffd84d] text-[#1f1404]'
                    }`}
                  >
                    {isPlayerSeeker ? '⚠️ FALTA 1 BANDEIRA! CORRA!' : '🔥 FALTA SÓ 1 BANDEIRA!'}
                  </div>
                )}

                {mode === GameMode.HIDE_AND_SEEK && flagToast && (
                  <div
                    key={flagToast.id}
                    className={`game-ribbon game-pop-in px-3.5 py-1 pixel-font text-[10px] sm:text-xs truncate max-w-full ${
                      flagToast.remaining === 1 && isPlayerSeeker
                        ? 'bg-[#e11d48] text-white'
                        : isPlayerSeeker
                          ? 'bg-[#f59e0b] text-[#1f1404]'
                          : 'bg-[#0284c7] text-white'
                    }`}
                  >
                    {isPlayerSeeker
                      ? flagToast.remaining === 1
                        ? `🚨 FUGITIVO PEGOU BANDEIRA! (${flagToast.collected}/${flagsRequired}) FALTA SÓ 1!`
                        : `🚩 FUGITIVO PEGOU BANDEIRA! (${flagToast.collected}/${flagsRequired})`
                      : flagToast.remaining === 1
                        ? `🚩 BANDEIRA PEGA! (${flagToast.collected}/${flagsRequired}) FALTA SÓ 1!`
                        : `🚩 BANDEIRA PEGA! (${flagToast.collected}/${flagsRequired})`}
                  </div>
                )}

                {powerupToast && (
                  <div
                    key={powerupToast}
                    className="game-ribbon game-pop-in px-3.5 py-1 pixel-font text-[10px] sm:text-xs truncate max-w-full bg-[#ffd84d] text-[#1f1404]"
                  >
                    {powerupToast}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* MODAL DE PAUSA CENTRALIZADO (PAUSED) */}
        {status === GameStatus.PAUSED && (
          <div
            data-no-tap-jump="true"
            className="fixed inset-0 bg-[#070f1e]/68 backdrop-blur-sm z-40 flex items-center justify-center overflow-y-auto game-scroll pointer-events-auto"
            style={{
              paddingTop: `calc(var(--safe-top, 0px) + ${isCompact ? 10 : 20}px)`,
              paddingBottom: `calc(var(--safe-bottom, 0px) + ${isCompact ? 10 : 20}px)`,
              paddingLeft: `calc(var(--safe-left, 0px) + 12px)`,
              paddingRight: `calc(var(--safe-right, 0px) + 12px)`,
            }}
          >
            <div
              className={`game-panel game-pop-in w-full my-auto flex flex-col text-white overflow-y-auto game-scroll ${
                isCompactLandscape
                  ? 'max-w-xl p-3 gap-2'
                  : isShortPause
                    ? 'max-w-sm p-3.5 gap-2.5'
                    : 'max-w-sm p-4 sm:p-5 gap-3'
              }`}
              style={{
                maxHeight:
                  'calc(var(--app-h, 100dvh) - var(--safe-top, 0px) - var(--safe-bottom, 0px) - 24px)',
              }}
            >
              {/* Header */}
              <div className="flex items-center justify-between gap-2 shrink-0">
                <h2
                  className={`pixel-font ${
                    isCompactLandscape || isShortPause
                      ? 'text-xl sm:text-2xl'
                      : 'text-2xl sm:text-3xl'
                  } text-[#ffd84d] game-title-stroke leading-none`}
                >
                  ⏸️ PAUSADO
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full border-2 border-[#0a1222] pixel-font text-[10px] sm:text-xs ${
                    isOvertimeRound ? 'bg-[#f59e0b] text-[#1f1404]' : 'bg-[#1f3358] text-[#b7c8e6]'
                  }`}
                >
                  {mode === GameMode.HIDE_AND_SEEK
                    ? isOvertimeRound
                      ? `⚡ DESEMPATE ${match.currentRound}/${match.maxRounds}`
                      : `RODADA ${match.currentRound}/${match.maxRounds}`
                    : 'MODO LIVRE'}
                </span>
              </div>

              {isCompactLandscape ? (
                <div className="grid grid-cols-[0.9fr_1.1fr] gap-2.5 items-stretch">
                  <div className="flex flex-col justify-between gap-2">
                    {pauseStatsStrip}
                    {pauseActionButtons}
                  </div>
                  <div className="flex flex-col gap-2">
                    {pauseCameraSettings}
                    {pauseAudioMixer}
                  </div>
                </div>
              ) : (
                <>
                  {pauseStatsStrip}
                  {pauseCameraSettings}
                  {pauseAudioMixer}
                  {pauseActionButtons}
                </>
              )}
            </div>
          </div>
        )}

        {/* HIDE & SEEK PREP: 3s BRIEFING CENTRO -> ENCOLHE PARA O CANTO NA CONTAGEM */}
        {status === GameStatus.PREP && mode === GameMode.HIDE_AND_SEEK && (
          <>
            {/* Dimming backdrop visible ONLY during the 3s briefing */}
            <div
              className={`fixed inset-0 pointer-events-none z-20 bg-[#070f1e]/50 backdrop-blur-[2px] transition-opacity duration-500 ${
                isPrepIntro ? 'opacity-100' : 'opacity-0'
              }`}
            />

            {/* Single animated container transitioning from center (3s) to top-left corner (countdown) */}
            <div
              className={`fixed z-30 pointer-events-none transition-all duration-500 ease-out ${
                isPrepIntro
                  ? 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[90vw] max-w-md flex flex-col items-center text-center'
                  : 'translate-x-0 translate-y-0 flex items-center gap-1.5 sm:gap-2'
              }`}
              style={
                !isPrepIntro
                  ? {
                      top: `calc(var(--safe-top, 0px) + ${isCompact ? 6 : 12}px)`,
                      left: `calc(var(--safe-left, 0px) + ${isCompact ? 8 : 14}px)`,
                      maxWidth: `calc(var(--app-w, 100vw) - var(--safe-left, 0px) - var(--safe-right, 0px) - ${
                        topRightReservedPx + 14
                      }px)`,
                    }
                  : undefined
              }
            >
              {isPrepIntro ? (
                <>
                  <div
                    className={`game-ribbon ${
                      isCompact
                        ? 'mb-1.5 px-3 py-0.5 text-[10px]'
                        : 'mb-3 px-4 py-1 text-xs sm:text-sm'
                    } pixel-font tracking-wider ${
                      isOvertimeRound
                        ? 'bg-[#f59e0b] text-[#1f1404]'
                        : 'bg-[#1f3358] text-[#fffdf5]'
                    }`}
                  >
                    {isOvertimeRound
                      ? `⚡ DESEMPATE • RODADA ${match.currentRound} DE ${match.maxRounds}`
                      : `RODADA ${match.currentRound} DE ${match.maxRounds}`}
                  </div>

                  <div
                    className={`${
                      isCompact
                        ? 'text-4xl mb-1.5'
                        : viewport.height < 680
                          ? 'text-5xl sm:text-6xl mb-2'
                          : 'text-5xl sm:text-7xl md:text-8xl mb-2.5'
                    } pixel-font tracking-wide game-title-stroke uppercase ${
                      isPlayerSeeker ? 'text-[#fb7185]' : 'text-[#56ccf2]'
                    }`}
                  >
                    {isPlayerSeeker ? 'PEGAR!' : 'ESCONDA-SE!'}
                  </div>

                  <div
                    className={`game-hud-pill ${
                      isCompact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm sm:text-base'
                    } text-[#fffdf5] game-ui font-semibold`}
                  >
                    {isPlayerSeeker
                      ? safeAiCount > 1
                        ? `🚫 Pegue todas as ${safeAiCount} IAs o mais rápido possível!`
                        : `🚫 Impeça o fugitivo de pegar ${flagsRequired} bandeiras!`
                      : safeAiCount > 1
                        ? `🏃 Fuja de ${seekerLabel}! Quanto mais tempo fugir, mais pontos!`
                        : `🚩 Pegue ${flagsRequired} bandeiras ou fuja até o fim do tempo!`}
                  </div>
                </>
              ) : (
                <>
                  {togglePause && (
                    <button
                      type="button"
                      data-no-tap-jump="true"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        togglePause();
                      }}
                      title="Pausar"
                      className={`pointer-events-auto game-icon-btn bg-[#1f3358]/95 hover:bg-[#2a4575] ${
                        isCompact ? 'text-xs px-2 py-1' : 'text-sm px-2.5 py-1.5'
                      } flex items-center justify-center text-white shrink-0`}
                    >
                      ⏸️
                    </button>
                  )}

                  <div
                    data-no-tap-jump="true"
                    className={`game-hud-pill game-pop-in ${
                      isCompact ? 'px-2.5 py-1 gap-2' : 'px-3.5 py-1.5 gap-2.5'
                    } flex items-center min-w-0`}
                  >
                    <span
                      key={timer}
                      className={`game-countdown-slam px-2 py-0.5 rounded-lg bg-[#0a1222] border border-white/10 text-[#ffd84d] pixel-font ${
                        isCompact ? 'text-base' : 'text-lg sm:text-xl'
                      } leading-none shrink-0`}
                    >
                      {timer > 0 ? timer : 'VAI!'}
                    </span>
                    <div className="flex flex-col text-left leading-tight min-w-0">
                      <span
                        className={`pixel-font text-[10px] sm:text-xs tracking-wide ${
                          isPlayerSeeker ? 'text-[#fb7185]' : 'text-[#56ccf2]'
                        }`}
                      >
                        {isPlayerSeeker ? 'PEGAR!' : 'ESCONDA-SE!'}
                      </span>
                      <span className="game-ui text-[10px] sm:text-xs font-semibold text-[#dbe7fa] truncate">
                        {isPlayerSeeker
                          ? safeAiCount > 1
                            ? `Pegue as ${safeAiCount} IAs rápido!`
                            : `Impeça ${flagsRequired} bandeiras`
                          : safeAiCount > 1
                            ? `Fuja de ${seekerLabel}!`
                            : `🚩 Pegue ${flagsRequired} bandeiras ou fuja até o fim do tempo`}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </>
        )}

        {/* MISSION OVERLAY (FREE MODE ONLY) */}
        {(status === GameStatus.PREP || status === GameStatus.PLAYING) &&
          showMission &&
          mode !== GameMode.HIDE_AND_SEEK && (
            <div className="fixed top-1/2 left-1/2 -translate-y-1/2 w-[90vw] max-w-md flex flex-col items-center justify-center pointer-events-none z-[45] game-mission-fade px-4 text-center">
              <div className="game-ribbon mb-2.5 sm:mb-4 bg-[#0284c7] text-white pixel-font text-xs sm:text-base px-4 py-1">
                MODO LIVRE
              </div>

              <div
                className={`${
                  isCompact ? 'text-4xl mb-2' : 'text-5xl sm:text-7xl md:text-8xl mb-4 sm:mb-6'
                } pixel-font tracking-wide game-title-stroke text-[#56ccf2] uppercase`}
              >
                CORRER!
              </div>
              <div className="game-hud-pill text-[#fffdf5] game-ui text-xs sm:text-sm font-semibold px-4 sm:px-5 py-2 sm:py-2.5">
                Explore o mapa e faça parkour sem limites de tempo!
              </div>
            </div>
          )}

        {/* DESKTOP KEYCAP CONTROLS HINT */}
        {showDesktopHints && (
          <div
            className="flex items-center gap-3 absolute text-[11px] pointer-events-none z-20 opacity-85"
            style={{
              bottom: 'calc(var(--safe-bottom, 0px) + 12px)',
              left: 'calc(var(--safe-left, 0px) + 14px)',
            }}
          >
            <div className="flex items-center gap-1.5 game-hud-pill px-2.5 py-1">
              <span className="game-keycap pixel-font text-[10px]">WASD</span>
              <span className="game-ui text-[11px] font-semibold text-[#b7c8e6]">Mover</span>
              <span className="text-white/20 mx-0.5">|</span>
              <span className="game-keycap pixel-font text-[10px]">ESPAÇO</span>
              <span className="game-ui text-[11px] font-semibold text-[#b7c8e6]">
                Pular / Escalar
              </span>
              <span className="text-white/20 mx-0.5">|</span>
              <span className="game-keycap pixel-font text-[10px]">SHIFT</span>
              <span className="game-ui text-[11px] font-semibold text-[#b7c8e6]">Correr</span>
            </div>
          </div>
        )}
      </>
    );
  },
);
