import React, { useEffect, useState } from 'react';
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

const VoxelCrestLogo: React.FC = () => (
  <svg
    viewBox="0 0 120 76"
    className="w-20 h-14 sm:w-24 sm:h-16 drop-shadow-[0_6px_10px_rgba(0,0,0,0.55)]"
    aria-hidden="true"
  >
    {/* Left Green Meadow Cube */}
    <g transform="translate(8, 22)">
      <polygon points="20,0 38,9 20,18 2,9" fill="#4ade80" stroke="#0a1222" strokeWidth="2.5" strokeLinejoin="round" />
      <polygon points="2,9 20,18 20,38 2,29" fill="#16a34a" stroke="#0a1222" strokeWidth="2.5" strokeLinejoin="round" />
      <polygon points="20,18 38,9 38,29 20,38" fill="#15803d" stroke="#0a1222" strokeWidth="2.5" strokeLinejoin="round" />
    </g>
    {/* Right Sky Cube */}
    <g transform="translate(72, 22)">
      <polygon points="20,0 38,9 20,18 2,9" fill="#56ccf2" stroke="#0a1222" strokeWidth="2.5" strokeLinejoin="round" />
      <polygon points="2,9 20,18 20,38 2,29" fill="#0284c7" stroke="#0a1222" strokeWidth="2.5" strokeLinejoin="round" />
      <polygon points="20,18 38,9 38,29 20,38" fill="#0369a1" stroke="#0a1222" strokeWidth="2.5" strokeLinejoin="round" />
    </g>
    {/* Center Hero Gold Voxel Character Cube */}
    <g transform="translate(36, 4)">
      <polygon points="24,0 46,11 24,22 2,11" fill="#ffe566" stroke="#0a1222" strokeWidth="2.5" strokeLinejoin="round" />
      <polygon points="2,11 24,22 24,48 2,37" fill="#f59e0b" stroke="#0a1222" strokeWidth="2.5" strokeLinejoin="round" />
      <polygon points="24,22 46,11 46,37 24,48" fill="#d97706" stroke="#0a1222" strokeWidth="2.5" strokeLinejoin="round" />
      {/* Tiny Voxel Eyes on right face */}
      <rect x="28" y="25" width="4.5" height="5" rx="1" fill="#ffffff" stroke="#0a1222" strokeWidth="1.2" transform="skewY(-24)" />
      <rect x="37" y="25" width="4.5" height="5" rx="1" fill="#ffffff" stroke="#0a1222" strokeWidth="1.2" transform="skewY(-24)" />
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
    const [showSettingsModal, setShowSettingsModal] = useState(false);
    const [showTutorialModal, setShowTutorialModal] = useState(false);

    useEffect(() => {
      if (gameState.status !== GameStatus.IDLE) {
        setShowSettingsModal(false);
        setShowTutorialModal(false);
      }
    }, [gameState.status]);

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

    const activePresetId = MAP_PRESETS.find(
      (p) =>
        p.riverWidth === gameState.settings.riverWidth &&
        p.ratios.farm === gameState.settings.ratios.farm &&
        p.ratios.house === gameState.settings.ratios.house &&
        p.ratios.highrise === gameState.settings.ratios.highrise &&
        p.ratios.factory === gameState.settings.ratios.factory &&
        p.ratios.ruins === gameState.settings.ratios.ruins,
    )?.id;

    const overtimeJustTriggered = isOvertimeJustTriggered(gameState.match, gameState.mode);
    const inOvertime =
      gameState.mode === GameMode.HIDE_AND_SEEK &&
      gameState.match.currentRound > BASE_MAX_ROUNDS;

    const didPlayerWinRound =
      gameState.lastRoundResult === 'Você pegou!' || gameState.lastRoundResult === 'Você escapou!';

    return (
      <div
        className="absolute inset-0 bg-gradient-to-b from-[#081224]/65 via-transparent to-[#081224]/88 flex flex-col items-center text-white z-50 p-3 pt-11 pb-4 sm:p-6 text-center overflow-y-auto game-scroll"
        onMouseEnter={() => setIsEditing(true)}
        onMouseLeave={() => setIsEditing(false)}
      >
        {gameState.status === GameStatus.IDLE && (
          <>
            <div className="max-w-md w-full flex flex-col items-center justify-between min-h-[min(100%,640px)] my-auto gap-4 py-1 sm:py-3">
              {/* HERO TITLE CREST — Live 3D City shines below/around */}
              <div className="flex flex-col items-center select-none pt-1 sm:pt-2 game-float">
                <VoxelCrestLogo />
                <h1 className="pixel-font text-5xl sm:text-6xl leading-none tracking-wide game-title-3d -mt-1">
                  PARKUBES
                </h1>
                <div className="mt-2 px-3 py-0.5 rounded-full bg-[#0a1222]/80 border-2 border-[#0a1222] shadow-[0_3px_0_#0a1222] game-ui text-[11px] sm:text-xs font-semibold tracking-wider text-[#b7c8e6]">
                  PARKOUR 3D &amp; ESCONDE-ESCONDE
                </div>
              </div>

              {/* TACTILE GAME LOBBY DOCK */}
              <div className="game-panel w-full p-3 sm:p-4 flex flex-col gap-3">
                {/* 2 Mode Selector Cards */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundEffects.playUi('select');
                      setGameMode(GameMode.HIDE_AND_SEEK);
                    }}
                    className={`game-btn p-2.5 sm:p-3 flex flex-col items-center text-center gap-0.5 ${
                      gameState.mode === GameMode.HIDE_AND_SEEK ? 'game-btn-gold' : 'game-btn-slate'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-base sm:text-lg leading-none">🚩</span>
                      <span className="pixel-font text-xs sm:text-sm tracking-wide">
                        ESCONDE-ESCONDE
                      </span>
                    </div>
                    <span
                      className={`game-ui text-[10px] sm:text-[11px] font-medium leading-tight ${
                        gameState.mode === GameMode.HIDE_AND_SEEK
                          ? 'text-[#3b2504]'
                          : 'text-[#b7c8e6]'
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
                    className={`game-btn p-2.5 sm:p-3 flex flex-col items-center text-center gap-0.5 ${
                      gameState.mode === GameMode.FREE ? 'game-btn-sky' : 'game-btn-slate'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-base sm:text-lg leading-none">🏃</span>
                      <span className="pixel-font text-xs sm:text-sm tracking-wide">
                        MODO LIVRE
                      </span>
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

                {/* Quick Live Scenario Switcher */}
                <div className="game-subpanel p-2">
                  <div className="flex items-center justify-between mb-1.5 px-1">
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
                          className={`game-btn px-1.5 py-1.5 flex flex-col items-center justify-center gap-0.5 rounded-xl ${
                            isSelected ? 'game-btn-amber' : 'game-btn-slate'
                          }`}
                        >
                          <span className="text-sm sm:text-base leading-none">{preset.emoji}</span>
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
                    className="flex-1 game-btn game-btn-gold game-btn-sheen py-3 sm:py-3.5 px-4 flex items-center justify-center gap-2"
                  >
                    <span className="pixel-font text-lg sm:text-2xl tracking-wider leading-none">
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
                    className="game-btn game-btn-slate px-3.5 sm:px-4 py-3 flex items-center justify-center gap-1.5"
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
                  className="w-full game-btn game-btn-slate py-2 px-3 flex items-center justify-between gap-2 rounded-xl"
                >
                  <span className="pixel-font text-xs sm:text-sm text-[#56ccf2] flex items-center gap-1.5">
                    <span>📖</span>
                    <span>COMO JOGAR</span>
                  </span>
                  <span
                    className="text-xs sm:text-sm tracking-widest opacity-90"
                    aria-hidden="true"
                  >
                    🏃 🦘 🪜 🚪 🌾 🚩
                  </span>
                </button>
              </div>
            </div>

            {/* TUTORIAL MODAL */}
            <TutorialModal
              isOpen={showTutorialModal}
              onClose={() => setShowTutorialModal(false)}
            />

            {/* MAP & AUDIO WORKSHOP MODAL */}
            {showSettingsModal && (
              <div
                className="fixed inset-0 z-[60] bg-[#070f1e]/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
                onClick={() => {
                  soundEffects.playUi('back');
                  setShowSettingsModal(false);
                }}
              >
                <div
                  className="game-panel game-pop-in w-full max-w-lg max-h-[86dvh] flex flex-col p-3.5 sm:p-5 gap-3"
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
                    className="w-full game-btn game-btn-green py-2.5 pixel-font text-sm sm:text-base shrink-0"
                  >
                    ✓ PRONTO
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {gameState.status === GameStatus.ROUND_OVER && (
          <div className="game-panel game-pop-in p-4 sm:p-6 flex flex-col items-center max-w-md w-full my-auto gap-3">
            {inOvertime && !overtimeJustTriggered && (
              <div className="game-ribbon bg-[#f59e0b] px-3 py-0.5 pixel-font text-[10px] sm:text-xs text-[#1f1404]">
                ⚡ PRORROGAÇÃO
              </div>
            )}

            {gameState.lastRoundResult && (
              <div
                className={`pixel-font text-3xl sm:text-4xl uppercase tracking-wider game-title-stroke ${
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

            {gameState.mode === GameMode.HIDE_AND_SEEK && (
              <div className="game-subpanel w-full max-w-xs px-4 py-2.5 flex items-center justify-between gap-3">
                <div className="flex-1 flex flex-col items-center">
                  <span className="pixel-font text-[11px] sm:text-xs text-[#56ccf2]">VOCÊ</span>
                  <span className="pixel-font text-2xl sm:text-3xl text-white leading-none">
                    {gameState.match.scorePlayer}
                  </span>
                </div>
                <span className="pixel-font text-lg text-[#ffd84d]">×</span>
                <div className="flex-1 flex flex-col items-center">
                  <span className="pixel-font text-[11px] sm:text-xs text-[#fb7185]">IA</span>
                  <span className="pixel-font text-2xl sm:text-3xl text-white leading-none">
                    {gameState.match.scoreAI}
                  </span>
                </div>
              </div>
            )}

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
                className={`w-full game-btn py-3 sm:py-3.5 px-6 pixel-font text-sm sm:text-lg ${
                  overtimeJustTriggered ? 'game-btn-amber game-btn-sheen' : 'game-btn-sky game-btn-sheen'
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
          </div>
        )}
      </div>
    );
  },
);

