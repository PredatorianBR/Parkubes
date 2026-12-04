import React, { useEffect, useRef, useState } from 'react';
import { GameStatus, GameMode, MatchState } from '../../types';
import { BASE_MAX_ROUNDS } from '../../utils/matchResult';
import { soundEffects, SoundVolumes } from '../../utils/soundEffects';

interface HUDProps {
  status: GameStatus;
  mode: GameMode;
  match: MatchState;
  timer: number;
  prepPhase?: 'intro' | 'countdown';
  flagsCollected?: number;
  flagsRequired?: number;
  showMission: boolean;
  freezeTimer?: boolean;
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
    showMission,
    freezeTimer,
    togglePause,
    restartRound,
    resetToMenu,
  }) => {
    const isPrepIntro = prepPhase === 'intro';
    const isOvertimeRound =
      mode === GameMode.HIDE_AND_SEEK && match.currentRound > BASE_MAX_ROUNDS;
    const isPlayerSeeker = mode === GameMode.HIDE_AND_SEEK && match.currentRound % 2 === 0;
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

    return (
      <>
        {/* HUD ARCADIZADO DURANTE A PARTIDA (PLAYING) */}
        {status === GameStatus.PLAYING && (
          <>
            <div className="absolute top-2 left-2 right-[132px] sm:top-3.5 sm:left-3.5 sm:right-36 flex items-center gap-1.5 sm:gap-2 pointer-events-none z-20">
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
                    className="pointer-events-auto game-icon-btn bg-[#1f3358]/95 hover:bg-[#2a4575] text-xs sm:text-sm px-2 py-1 sm:px-2.5 sm:py-1.5 flex items-center justify-center text-white"
                  >
                    ⏸️
                  </button>
                )}
                {mode === GameMode.HIDE_AND_SEEK && (
                  <div
                    data-no-tap-jump="true"
                    className={`pointer-events-auto game-hud-pill px-2 py-1 sm:px-3 flex items-center gap-1 sm:gap-2 game-ui text-xs sm:text-base font-bold ${
                      timer <= 5 && !freezeTimer ? 'game-urgent-shake border-[#fb7185]' : ''
                    }`}
                  >
                    <span className="text-xs sm:text-base leading-none">⏱️</span>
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
              </div>

              {/* TOP FLAG TRACKER (ONLY FLAG ICONS, ZERO OVERLAP WITH TIMER) */}
              {mode === GameMode.HIDE_AND_SEEK && (
                <div
                  data-no-tap-jump="true"
                  aria-label={`Bandeiras: ${flagsCollected} de ${flagsRequired}`}
                  className={`ml-auto mr-auto sm:ml-0 sm:mr-0 sm:fixed sm:top-3 sm:left-1/2 sm:-translate-x-1/2 game-hud-pill flex items-center gap-1 sm:gap-1.5 px-2 py-1 sm:px-3 sm:py-1.5 select-none transition-all duration-200 ${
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
                        className={`inline-flex items-center justify-center w-5 h-5 sm:w-7 sm:h-7 rounded-md sm:rounded-lg text-[11px] sm:text-sm border-2 border-[#0a1222] transition-all duration-200 ${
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

            {/* FLAG WARNINGS & PICKUP TOASTS BELOW TOP HUD */}
            {mode === GameMode.HIDE_AND_SEEK && (isLastFlagUrgent || flagToast) && (
              <div className="absolute top-12 sm:top-14 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5 pointer-events-none select-none">
                {isLastFlagUrgent && (
                  <div
                    className={`game-ribbon px-3 py-0.5 pixel-font text-[10px] sm:text-xs tracking-wider whitespace-nowrap animate-pulse ${
                      isPlayerSeeker
                        ? 'bg-[#e11d48] text-white'
                        : 'bg-[#ffd84d] text-[#1f1404]'
                    }`}
                  >
                    {isPlayerSeeker ? '⚠️ FALTA 1 BANDEIRA! CORRA!' : '🔥 FALTA SÓ 1 BANDEIRA!'}
                  </div>
                )}

                {flagToast && (
                  <div
                    key={flagToast.id}
                    className={`game-ribbon game-pop-in px-3.5 py-1 pixel-font text-[11px] sm:text-xs whitespace-nowrap ${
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
              </div>
            )}
          </>
        )}

        {/* MODAL DE PAUSA CENTRALIZADO (PAUSED) */}
        {status === GameStatus.PAUSED && (
          <div
            data-no-tap-jump="true"
            className="fixed inset-0 bg-[#070f1e]/68 backdrop-blur-sm z-40 flex items-center justify-center p-3 pt-12 pb-5 sm:p-6 overflow-y-auto game-scroll pointer-events-auto"
          >
            <div className="game-panel game-pop-in w-full max-w-sm my-auto p-4 sm:p-5 flex flex-col gap-3 text-white">
              {/* Header */}
              <div className="flex items-center justify-between gap-2">
                <h2 className="pixel-font text-2xl sm:text-3xl text-[#ffd84d] game-title-stroke leading-none">
                  ⏸️ PAUSADO
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full border-2 border-[#0a1222] pixel-font text-[10px] sm:text-xs ${
                    isOvertimeRound
                      ? 'bg-[#f59e0b] text-[#1f1404]'
                      : 'bg-[#1f3358] text-[#b7c8e6]'
                  }`}
                >
                  {mode === GameMode.HIDE_AND_SEEK
                    ? isOvertimeRound
                      ? `⚡ DESEMPATE ${match.currentRound}/${match.maxRounds}`
                      : `RODADA ${match.currentRound}/${match.maxRounds}`
                    : 'MODO LIVRE'}
                </span>
              </div>

              {/* Compact Stats Strip */}
              <div className="game-subpanel p-2.5 space-y-1.5 game-ui text-xs">
                {mode === GameMode.HIDE_AND_SEEK && (
                  <div className="flex justify-between items-center">
                    <span className="text-[#b7c8e6] font-semibold">Papel</span>
                    <span
                      className={`pixel-font text-xs px-2 py-0.5 rounded-md border border-[#0a1222] ${
                        match.currentRound % 2 === 0
                          ? 'bg-[#e11d48]/30 text-[#fb7185]'
                          : 'bg-[#0284c7]/30 text-[#56ccf2]'
                      }`}
                    >
                      {match.currentRound % 2 === 0 ? 'PEGADOR' : 'FUGITIVO'}
                    </span>
                  </div>
                )}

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

                {mode === GameMode.HIDE_AND_SEEK && (
                  <div className="flex justify-between items-center border-t border-white/10 pt-1.5">
                    <span className="text-[#b7c8e6] font-semibold">🚩 Bandeiras</span>
                    <span className="text-[#56ccf2] font-bold">
                      {flagsCollected}/{flagsRequired}
                    </span>
                  </div>
                )}

                {mode === GameMode.HIDE_AND_SEEK && (
                  <div className="flex justify-between items-center border-t border-white/10 pt-1.5">
                    <span className="text-[#b7c8e6] font-semibold">⏱️ Tempo</span>
                    <span className="font-bold text-[#4ade80]">
                      {freezeTimer ? '∞ (DEBUG)' : `${timer}s`}
                    </span>
                  </div>
                )}
              </div>

              {/* Audio Mixer */}
              <div className="game-subpanel p-2.5 space-y-2">
                <div className="pixel-font text-[11px] text-[#4ade80] tracking-wide">
                  🔊 VOLUMES
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                  {[
                    { key: 'master' as const, label: 'Geral', color: '#4ade80', spanFull: true },
                    { key: 'ui' as const, label: 'Interface', color: '#2dd4bf', spanFull: false },
                    { key: 'footsteps' as const, label: 'Passos', color: '#38bdf8', spanFull: false },
                    {
                      key: 'opponent' as const,
                      label: 'Adversário',
                      color: '#fb7185',
                      spanFull: false,
                    },
                    { key: 'effects' as const, label: 'Efeitos', color: '#ffd84d', spanFull: false },
                  ].map((item) => {
                    const pct = Math.round(volumes[item.key] * 100);
                    return (
                      <div
                        key={item.key}
                        className={`flex flex-col gap-1 ${item.spanFull ? 'col-span-2' : ''}`}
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
                          onChange={(e) => handleVolumeChange(item.key, parseInt(e.target.value))}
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

              {/* Action Buttons */}
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    togglePause?.();
                  }}
                  className="game-btn game-btn-green py-2.5 pixel-font text-sm sm:text-base"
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
                  : 'top-2 left-2 sm:top-3.5 sm:left-3.5 translate-x-0 translate-y-0 max-w-[calc(100vw-140px)] flex items-center gap-1.5 sm:gap-2'
              }`}
            >
              {isPrepIntro ? (
                <>
                  <div
                    className={`game-ribbon mb-3 px-4 py-1 pixel-font text-xs sm:text-sm tracking-wider ${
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
                    className={`text-5xl sm:text-7xl md:text-8xl pixel-font tracking-wide game-title-stroke mb-2.5 uppercase ${
                      match.currentRound % 2 === 0 ? 'text-[#fb7185]' : 'text-[#56ccf2]'
                    }`}
                  >
                    {match.currentRound % 2 === 0 ? 'PEGAR!' : 'ESCONDA-SE!'}
                  </div>

                  <div className="game-hud-pill px-4 py-2 text-[#fffdf5] game-ui text-sm sm:text-base font-semibold">
                    {match.currentRound % 2 === 0
                      ? `🚫 Impeça o fugitivo de pegar ${flagsRequired} bandeiras!`
                      : `🚩 Pegue ${flagsRequired} bandeiras pelo mapa para vencer!`}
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
                      className="pointer-events-auto game-icon-btn bg-[#1f3358]/95 hover:bg-[#2a4575] text-xs sm:text-sm px-2 py-1 sm:px-2.5 sm:py-1.5 flex items-center justify-center text-white shrink-0"
                    >
                      ⏸️
                    </button>
                  )}

                  <div
                    data-no-tap-jump="true"
                    className="game-hud-pill game-pop-in px-2.5 py-1 sm:px-3.5 sm:py-1.5 flex items-center gap-2 sm:gap-2.5"
                  >
                    <span
                      key={timer}
                      className="game-pop-in px-2 py-0.5 rounded-lg bg-[#0a1222] border border-white/10 text-[#ffd84d] pixel-font text-base sm:text-xl leading-none"
                    >
                      {timer > 0 ? timer : 'VAI!'}
                    </span>
                    <div className="flex flex-col text-left leading-tight">
                      <span
                        className={`pixel-font text-[10px] sm:text-xs tracking-wide ${
                          match.currentRound % 2 === 0 ? 'text-[#fb7185]' : 'text-[#56ccf2]'
                        }`}
                      >
                        {match.currentRound % 2 === 0 ? 'PEGAR!' : 'ESCONDA-SE!'}
                      </span>
                      <span className="game-ui text-[10px] sm:text-xs font-semibold text-[#dbe7fa] truncate">
                        {match.currentRound % 2 === 0
                          ? `Impeça ${flagsRequired} bandeiras`
                          : `🚩 Pegue ${flagsRequired} bandeiras`}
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
            <div
              className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none z-45 animate-out fade-out duration-1000 fill-mode-forwards px-4 text-center"
              style={{ animationDelay: '2.5s' }}
            >
              <div className="game-ribbon mb-3 sm:mb-4 bg-[#0284c7] text-white pixel-font text-xs sm:text-base px-4 py-1">
                MODO LIVRE
              </div>

              <div className="text-5xl sm:text-8xl pixel-font tracking-wide game-title-stroke mb-4 sm:mb-6 text-[#56ccf2] uppercase">
                CORRER!
              </div>
              <div className="game-hud-pill text-[#fffdf5] game-ui text-xs sm:text-sm font-semibold px-5 py-2.5">
                Explore o mapa e faça parkour sem limites de tempo!
              </div>
            </div>
          )}

        {/* DESKTOP KEYCAP CONTROLS HINT */}
        <div className="hidden sm:flex items-center gap-3 absolute bottom-3 left-3.5 text-[11px] pointer-events-none z-20 opacity-85">
          <div className="flex items-center gap-1.5 game-hud-pill px-2.5 py-1">
            <span className="game-keycap pixel-font text-[10px]">WASD</span>
            <span className="game-ui text-[11px] font-semibold text-[#b7c8e6]">Mover</span>
            <span className="text-white/20 mx-0.5">|</span>
            <span className="game-keycap pixel-font text-[10px]">ESPAÇO</span>
            <span className="game-ui text-[11px] font-semibold text-[#b7c8e6]">Pular / Escalar</span>
            <span className="text-white/20 mx-0.5">|</span>
            <span className="game-keycap pixel-font text-[10px]">SHIFT</span>
            <span className="game-ui text-[11px] font-semibold text-[#b7c8e6]">Correr</span>
          </div>
        </div>
      </>
    );
  },
);
