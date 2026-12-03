import React, { useEffect, useRef, useState } from 'react';
import { GameStatus, GameMode, MatchState } from '../../types';
import { BASE_MAX_ROUNDS } from '../../utils/matchResult';
import { soundEffects, SoundVolumes } from '../../utils/soundEffects';

interface HUDProps {
  status: GameStatus;
  mode: GameMode;
  match: MatchState;
  timer: number;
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
    flagsCollected = 0,
    flagsRequired = 3,
    showMission,
    freezeTimer,
    togglePause,
    restartRound,
    resetToMenu,
  }) => {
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
        {/* HUD MINIMALISTA DURANTE A PARTIDA (PLAYING) */}
        {status === GameStatus.PLAYING && (
          <>
            <div className="absolute top-2 left-2 sm:top-4 sm:left-4 flex items-center gap-1.5 pointer-events-none z-20">
              {mode === GameMode.HIDE_AND_SEEK && (
                <div
                  data-no-tap-jump="true"
                  className="bg-black/60 backdrop-blur-md px-2.5 py-1 rounded-md border border-white/10 text-white shadow-lg flex items-center gap-2 font-mono text-xs sm:text-sm pointer-events-auto"
                >
                  <span
                    className={`font-bold ${timer <= 5 && !freezeTimer ? 'text-red-500 animate-pulse' : 'text-green-400'}`}
                  >
                    {freezeTimer ? '∞' : `${timer}s`}
                  </span>
                  {isOvertimeRound && (
                    <span className="text-amber-400 font-bold text-[10px] sm:text-xs border-l border-white/15 pl-2">
                      ⚡ {match.currentRound}/{match.maxRounds}
                    </span>
                  )}
                </div>
              )}
              {togglePause && (
                <button
                  onClick={(e) => {
                    e.currentTarget.blur();
                    togglePause();
                  }}
                  title="Pausar"
                  className="pointer-events-auto bg-black/60 hover:bg-black/80 active:scale-95 text-[11px] sm:text-xs px-2 py-1 rounded-md transition-all flex items-center justify-center border border-white/15 backdrop-blur-md text-white shadow-lg"
                >
                  ⏸️
                </button>
              )}
            </div>

            {/* TOP-CENTER FLAG TRACKER (ALWAYS VISIBLE FOR BOTH SEEKER & HIDER) */}
            {mode === GameMode.HIDE_AND_SEEK && (
              <div
                data-no-tap-jump="true"
                className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5 pointer-events-none select-none"
              >
                <div
                  className={`flex items-center gap-2 px-3 py-1 sm:px-4 sm:py-1.5 rounded-full border backdrop-blur-md transition-all duration-200 ${
                    isLastFlagUrgent
                      ? isPlayerSeeker
                        ? 'bg-red-950/85 border-red-400 shadow-[0_0_24px_rgba(239,68,68,0.75)]'
                        : 'bg-amber-950/80 border-amber-400 shadow-[0_0_20px_rgba(251,191,36,0.6)]'
                      : justCollectedPop
                        ? 'bg-cyan-950/85 border-cyan-300 shadow-[0_0_20px_rgba(34,211,238,0.7)] scale-110'
                        : 'bg-black/65 border-white/15 shadow-lg'
                  }`}
                >
                  <div className="flex items-center gap-1">
                    {Array.from({ length: flagsRequired }, (_, idx) => {
                      const isCollected = idx < flagsCollected;
                      return (
                        <span
                          key={idx}
                          className={`inline-flex items-center justify-center w-5 h-5 sm:w-6 sm:h-6 rounded-md text-xs sm:text-sm border transition-all duration-200 ${
                            isCollected
                              ? isLastFlagUrgent && isPlayerSeeker
                                ? 'bg-red-500/35 border-red-400 scale-105 shadow-[0_0_10px_rgba(239,68,68,0.7)]'
                                : 'bg-cyan-500/35 border-cyan-300 scale-105 shadow-[0_0_10px_rgba(34,211,238,0.65)]'
                              : isLastFlagUrgent
                                ? 'bg-red-500/15 border-red-400/70 animate-pulse opacity-90'
                                : 'bg-white/5 border-white/15 opacity-35'
                          }`}
                        >
                          🚩
                        </span>
                      );
                    })}
                  </div>
                  <span
                    className={`pixel-font text-[10px] sm:text-xs font-bold ${
                      isLastFlagUrgent
                        ? isPlayerSeeker
                          ? 'text-red-300'
                          : 'text-amber-300'
                        : 'text-cyan-300'
                    }`}
                  >
                    {flagsCollected}/{flagsRequired}
                  </span>
                </div>

                {/* URGENT LAST-FLAG WARNING */}
                {isLastFlagUrgent && (
                  <div
                    className={`pixel-font text-[9px] sm:text-[11px] px-2.5 py-0.5 rounded-full border tracking-wider animate-pulse whitespace-nowrap shadow-lg ${
                      isPlayerSeeker
                        ? 'bg-red-600/90 border-red-300 text-white shadow-[0_0_18px_rgba(239,68,68,0.8)]'
                        : 'bg-amber-500/90 border-yellow-200 text-black'
                    }`}
                  >
                    {isPlayerSeeker ? '⚠️ FALTA 1 BANDEIRA! CORRA!' : '🔥 FALTA SÓ 1 BANDEIRA!'}
                  </div>
                )}

                {/* FLAG COLLECTED POPUP TOAST */}
                {flagToast && (
                  <div
                    key={flagToast.id}
                    className={`pixel-font text-[10px] sm:text-xs px-3.5 py-1 rounded-xl border-2 backdrop-blur-md shadow-2xl whitespace-nowrap animate-bounce ${
                      flagToast.remaining === 1 && isPlayerSeeker
                        ? 'bg-red-900/90 border-red-400 text-white'
                        : isPlayerSeeker
                          ? 'bg-amber-900/90 border-amber-400 text-amber-100'
                          : 'bg-cyan-900/90 border-cyan-300 text-cyan-100'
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

        {/* HUD COMPLETO APENAS NA PAUSA (PAUSED) */}
        {status === GameStatus.PAUSED && (
          <div className="absolute top-0 left-0 w-full p-2 sm:p-4 flex justify-between items-start pointer-events-none z-20">
            <div className="bg-black/60 backdrop-blur-md p-2 sm:p-3 rounded-lg border border-white/10 text-white min-w-[144px] max-w-[58vw] sm:max-w-none sm:min-w-[200px] shadow-2xl pointer-events-auto">
              <div className="flex justify-between items-center gap-2 mb-1">
                <span
                  className={`pixel-font text-[9px] sm:text-[10px] ${
                    isOvertimeRound ? 'text-amber-300' : 'text-yellow-400'
                  }`}
                >
                  {mode === GameMode.HIDE_AND_SEEK
                    ? isOvertimeRound
                      ? `⚡ DESEMPATE ${match.currentRound}/${match.maxRounds}`
                      : `RODADA ${match.currentRound}/${match.maxRounds}`
                    : 'TREINO'}
                </span>
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <span className="pixel-font text-[8px] sm:text-[10px] text-blue-400 hidden sm:inline">
                    {mode === GameMode.HIDE_AND_SEEK ? 'ESCONDE-ESCONDE' : 'MODO LIVRE'}
                  </span>
                  {togglePause && (
                    <button
                      onClick={(e) => {
                        e.currentTarget.blur();
                        togglePause();
                      }}
                      title={status === GameStatus.PAUSED ? 'Continuar' : 'Pausar'}
                      className="bg-white/10 hover:bg-white/20 active:scale-95 text-[10px] sm:text-xs p-0.5 px-1.5 rounded transition-all flex items-center justify-center border border-white/10"
                    >
                      {status === GameStatus.PAUSED ? '▶️' : '⏸️'}
                    </button>
                  )}
                </div>
              </div>

              {mode === GameMode.HIDE_AND_SEEK && (
                <div className="flex justify-between items-center mt-1 border-t border-white/5 pt-1 mb-1 sm:mb-2">
                  <span className="pixel-font text-[8px] sm:text-[10px] text-gray-400">PAPEL:</span>
                  <span
                    className={`pixel-font text-[9px] sm:text-[10px] font-bold ${match.currentRound % 2 === 0 ? 'text-red-400' : 'text-blue-400'}`}
                  >
                    {match.currentRound % 2 === 0 ? 'PEGADOR' : 'FUGITIVO'}
                  </span>
                </div>
              )}

              <div className="text-[10px] sm:text-xs font-mono flex justify-between items-center mb-0.5 sm:mb-1">
                <span>{mode === GameMode.HIDE_AND_SEEK ? 'PLACAR:' : 'PONTOS:'}</span>
                {mode === GameMode.HIDE_AND_SEEK ? (
                  <span className="font-bold">
                    <span className="text-blue-400">{match.scorePlayer}</span>
                    <span className="text-gray-400 mx-1">×</span>
                    <span className="text-red-400">{match.scoreAI}</span>
                  </span>
                ) : (
                  <span className="text-yellow-400 font-bold">{match.scorePlayer}</span>
                )}
              </div>

              {mode === GameMode.HIDE_AND_SEEK && (
                <div className="text-[10px] sm:text-xs font-mono flex justify-between items-center border-t border-white/5 pt-1 mb-0.5 sm:mb-1">
                  <span>🚩 BANDEIRAS:</span>
                  <span className="text-cyan-400 font-bold">
                    {flagsCollected}/{flagsRequired}
                  </span>
                </div>
              )}

              {mode === GameMode.HIDE_AND_SEEK && (
                <div className="text-[10px] sm:text-xs font-mono flex justify-between items-center border-t border-white/5 pt-1">
                  <span>TEMPO:</span>
                  <span className="font-bold text-green-400">
                    {freezeTimer && status === GameStatus.PAUSED ? '∞ (DEBUG)' : `${timer}s`}
                  </span>
                </div>
              )}

              {status === GameStatus.PAUSED && (
                <div className="mt-2 sm:mt-3 pt-2 border-t border-white/10 flex flex-col gap-1.5 sm:gap-2">
                  <div className="text-center text-yellow-400 pixel-font text-[9px] sm:text-[10px] py-0.5">
                    JOGO PAUSADO
                  </div>

                  {/* Controles de Volume na Pausa */}
                  <div className="bg-black/35 border border-white/10 rounded-md p-2 space-y-1.5">
                    <div className="pixel-font text-[8px] sm:text-[9px] text-emerald-300">
                      🔊 VOLUMES
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <label className="font-mono text-[9px] sm:text-[10px] text-gray-300 flex justify-between">
                        <span>Geral</span>
                        <span className="text-white">{Math.round(volumes.master * 100)}%</span>
                      </label>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="5"
                        value={Math.round(volumes.master * 100)}
                        onChange={(e) => handleVolumeChange('master', parseInt(e.target.value))}
                        className="w-full accent-emerald-400 h-1.5"
                      />
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <label className="font-mono text-[9px] sm:text-[10px] text-gray-300 flex justify-between">
                        <span>Passos</span>
                        <span className="text-white">{Math.round(volumes.footsteps * 100)}%</span>
                      </label>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="5"
                        value={Math.round(volumes.footsteps * 100)}
                        onChange={(e) => handleVolumeChange('footsteps', parseInt(e.target.value))}
                        className="w-full accent-cyan-400 h-1.5"
                      />
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <label className="font-mono text-[9px] sm:text-[10px] text-gray-300 flex justify-between">
                        <span>Adversário</span>
                        <span className="text-white">{Math.round(volumes.opponent * 100)}%</span>
                      </label>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="5"
                        value={Math.round(volumes.opponent * 100)}
                        onChange={(e) => handleVolumeChange('opponent', parseInt(e.target.value))}
                        className="w-full accent-red-400 h-1.5"
                      />
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <label className="font-mono text-[9px] sm:text-[10px] text-gray-300 flex justify-between">
                        <span>Efeitos</span>
                        <span className="text-white">{Math.round(volumes.effects * 100)}%</span>
                      </label>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="5"
                        value={Math.round(volumes.effects * 100)}
                        onChange={(e) => handleVolumeChange('effects', parseInt(e.target.value))}
                        className="w-full accent-yellow-400 h-1.5"
                      />
                    </div>
                  </div>

                  <button
                    onClick={(e) => {
                      e.currentTarget.blur();
                      togglePause?.();
                    }}
                    className="pixel-font bg-blue-600 hover:bg-blue-500 text-white text-[8px] py-1.5 rounded transition-colors"
                  >
                    CONTINUAR
                  </button>
                  <button
                    onClick={(e) => {
                      e.currentTarget.blur();
                      restartRound?.();
                    }}
                    className="pixel-font bg-gray-700/50 hover:bg-gray-600 text-white text-[8px] py-1.5 rounded transition-colors"
                  >
                    RESPAWN
                  </button>
                  <button
                    onClick={(e) => {
                      e.currentTarget.blur();
                      resetToMenu?.();
                    }}
                    className="pixel-font bg-red-900/40 hover:bg-red-800 text-white text-[8px] py-1.5 rounded transition-colors border border-red-500/30"
                  >
                    SAIR PARA O MENU
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* HIDE & SEEK COUNTDOWN OVERLAY (UNIFIED) */}
        {status === GameStatus.PREP && mode === GameMode.HIDE_AND_SEEK && (
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none z-30 bg-black/45 backdrop-blur-[2px] px-4 text-center">
            <div
              className={`mb-2 sm:mb-3 pixel-font text-[10px] sm:text-xs bg-black/65 px-3 py-1 sm:px-4 sm:py-1.5 rounded-full border shadow-lg tracking-wider ${
                isOvertimeRound
                  ? 'text-amber-300 border-amber-400/60'
                  : 'text-white border-white/10'
              }`}
            >
              {isOvertimeRound
                ? `⚡ DESEMPATE • RODADA ${match.currentRound} DE ${match.maxRounds}`
                : `RODADA ${match.currentRound} DE ${match.maxRounds}`}
            </div>

            <div
              className={`text-4xl sm:text-6xl md:text-7xl pixel-font font-black tracking-tighter drop-shadow-[0_0_15px_rgba(0,0,0,0.9)] mb-1 uppercase ${
                match.currentRound % 2 === 0 ? 'text-red-500' : 'text-cyan-400'
              }`}
            >
              {match.currentRound % 2 === 0 ? 'PEGAR!' : 'ESCONDA-SE!'}
            </div>

            <div className="text-white/90 font-mono text-[11px] sm:text-sm bg-black/65 px-3 py-1 rounded border border-white/10 mb-2">
              {match.currentRound % 2 === 0
                ? `Impeça o fugitivo de pegar ${flagsRequired} bandeiras!`
                : `🚩 Pegue ${flagsRequired} bandeiras pelo mapa para vencer!`}
            </div>

            <div className="text-white pixel-font text-6xl sm:text-8xl font-black drop-shadow-[0_0_20px_rgba(0,0,0,0.9)] my-2 sm:my-4 animate-pulse">
              {timer > 0 ? timer : 'VAI!'}
            </div>
          </div>
        )}

        {/* MISSION OVERLAY (FREE MODE ONLY) */}
        {(status === GameStatus.PREP || status === GameStatus.PLAYING) &&
          showMission &&
          mode !== GameMode.HIDE_AND_SEEK && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none z-45 animate-out fade-out duration-1000 fill-mode-forwards px-4 text-center"
              style={{ animationDelay: '2.5s' }}
            >
              <div className="mb-3 sm:mb-4 text-white pixel-font text-xs sm:text-lg bg-black/60 px-3 py-1 sm:px-4 sm:py-1.5 rounded-full border border-white/10 backdrop-blur-md">
                MODO LIVRE
              </div>

              <div className="text-5xl sm:text-8xl pixel-font font-black tracking-tighter drop-shadow-[0_0_15px_rgba(0,0,0,0.8)] mb-4 sm:mb-8 transform scale-100 text-blue-500 uppercase">
                CORRER!
              </div>
              <div className="text-white/90 font-mono text-xs sm:text-sm bg-black/75 px-4 py-2 sm:px-6 sm:py-3 rounded border border-white/5 shadow-2xl backdrop-blur-md">
                Explore o mapa sem limites de tempo.
              </div>
            </div>
          )}

        <div className="hidden sm:block absolute bottom-4 left-4 text-[10px] text-white/30 pixel-font space-y-1 pointer-events-none z-20">
          <div>WASD - MOVER | ESPAÇO - PULAR/ESCALAR</div>
          <div>SHIFT - CORRER</div>
        </div>
      </>
    );
  },
);
