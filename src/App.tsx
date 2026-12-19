import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { OrthographicCamera, Stars, Sky, ContactShadows, OrbitControls } from '@react-three/drei';
import { Perf } from 'r3f-perf';
import { Leva, useControls as useLevaControls, folder, button } from 'leva';
import { useGameStore, DEFAULT_DEV_SETTINGS, MIN_CAMERA_ZOOM } from './store/gameStore';
import { VoxelSeek } from './components/VoxelSeek';
import { GameInterface, GameInterfaceProps } from './components/ui/GameInterface';
import { OnScreenControls } from './components/ui/OnScreenControls';
import { ReplayPlayerBar } from './components/ui/ReplayPlayerBar';
import {
  ActivePowerupHudItem,
  GameStatus,
  GameState,
  GameSettings,
  GameMode,
  FullReplayController,
  MatchState,
  MatchPlayerStats,
} from './types';

import { MatchContext } from './MatchContext';
import { DEFAULT_MAP_PRESET, generateBalancedRandomMapConfig, MapPreset } from './utils/mapPresets';
import { soundEffects } from './utils/soundEffects';
import {
  exitFullscreenSafe,
  hasUserExitedFullscreen,
  isFullscreenActive,
  isFullscreenSupported,
  requestFullscreenSafe,
  setUserExitedFullscreen,
} from './utils/fullscreen';
import { clampDevToolsWidth, computeTopRightReservedWidth } from './utils/viewport';
import { useViewport } from './hooks/useViewport';
import { BASE_MAX_ROUNDS, advanceToNextRound, resolveRoundOutcome } from './utils/matchResult';
import { ALL_POWERUP_TYPES } from './utils/powerups';
import {
  clampAiCount,
  computeHiderSurvivalPoints,
  computeMultiAiMaxRounds,
  computeRoundDurationSeconds,
  createInitialParticipantScores,
  getParticipantIds,
  getParticipantLabel,
  getSeekerForRound,
} from './utils/aiSquad';

function isPlayerSeekerForRound(currentRound: number, aiCount: number, mode: GameMode): boolean {
  if (mode !== GameMode.HIDE_AND_SEEK) return false;
  if (clampAiCount(aiCount) > 1) {
    return getSeekerForRound(currentRound, aiCount) === 'player';
  }
  return currentRound % 2 === 0;
}
import { createEmptyMatchPlayerStats } from './utils/medals';

const getRandomSettings = generateBalancedRandomMapConfig;

const DEFAULT_CAMERA_POS: [number, number, number] = [100, 100, 100];
const SHADOW_MAP_SIZE: [number, number] = [2048, 2048];
const CONTACT_SHADOW_POS: [number, number, number] = [0, -0.01, 0];
const CANVAS_GL_CONFIG = { antialias: true };
const LEVA_TITLE_BAR = { title: 'Parkubes DevTools', drag: true };
const ORBIT_MOUSE_BUTTONS_NORMAL = {
  LEFT: THREE.MOUSE.ROTATE,
  MIDDLE: THREE.MOUSE.PAN,
  RIGHT: THREE.MOUSE.ROTATE,
};
const ORBIT_MOUSE_BUTTONS_ADD_DEST = {
  LEFT: undefined,
  MIDDLE: THREE.MOUSE.PAN,
  RIGHT: THREE.MOUSE.ROTATE,
};

const MatchTimerLayer: React.FC<{
  status: GameStatus;
  mode: GameMode;
  currentRound: number;
  aiCount?: number;
  roundSessionId: number;
  freezeTimer: boolean;
  godMode: boolean;
  prepIntroRef: React.MutableRefObject<boolean>;
  handleRoundEnd: (playerWon: boolean) => void;
  handlePrepComplete: () => void;
  gameInterfaceProps: Omit<
    GameInterfaceProps,
    'matchTimer' | 'godMode' | 'freezeTimer' | 'prepPhase'
  >;
  children: React.ReactNode;
}> = React.memo(
  ({
    status,
    mode,
    currentRound,
    aiCount = 1,
    roundSessionId,
    freezeTimer,
    godMode,
    prepIntroRef,
    handleRoundEnd,
    handlePrepComplete,
    gameInterfaceProps,
    children,
  }) => {
    const [matchTimer, setMatchTimer] = useState(0);
    const matchTimerRef = useRef(0);
    const [prepPhase, setPrepPhase] = useState<'intro' | 'countdown'>('intro');
    const prepIntroRemainingRef = useRef(0);
    const lastInitSessionRef = useRef(-1);

    const handleRoundEndRef = useRef(handleRoundEnd);
    handleRoundEndRef.current = handleRoundEnd;
    const handlePrepCompleteRef = useRef(handlePrepComplete);
    handlePrepCompleteRef.current = handlePrepComplete;

    // Initialize 3s PREP briefing + 5s countdown ONLY once per round session (pause-safe)
    useEffect(() => {
      if (status === GameStatus.PREP && mode === GameMode.HIDE_AND_SEEK) {
        if (lastInitSessionRef.current !== roundSessionId) {
          lastInitSessionRef.current = roundSessionId;
          prepIntroRemainingRef.current = 3000;
          prepIntroRef.current = true;
          setPrepPhase('intro');
          matchTimerRef.current = 5;
          setMatchTimer(5);
        }
      } else if (status === GameStatus.IDLE || mode !== GameMode.HIDE_AND_SEEK) {
        prepIntroRef.current = false;
        prepIntroRemainingRef.current = 0;
        setPrepPhase('countdown');
        if (status === GameStatus.IDLE) {
          lastInitSessionRef.current = -1;
          matchTimerRef.current = 0;
          setMatchTimer(0);
        }
      }
    }, [status, mode, roundSessionId, prepIntroRef]);

    // Hold centered round instructions for 3 seconds (pause-safe), then shrink & start countdown
    useEffect(() => {
      if (mode !== GameMode.HIDE_AND_SEEK) return;
      if (status !== GameStatus.PREP || prepPhase !== 'intro') return;

      let lastTick = performance.now();
      const introInterval = setInterval(() => {
        const now = performance.now();
        const elapsed = Math.min(250, now - lastTick);
        lastTick = now;
        prepIntroRemainingRef.current = Math.max(0, prepIntroRemainingRef.current - elapsed);
        if (prepIntroRemainingRef.current <= 0) {
          clearInterval(introInterval);
          prepIntroRef.current = false;
          setPrepPhase('countdown');
          soundEffects.playCountdownTick({ secondsLeft: matchTimerRef.current });
        }
      }, 80);

      return () => clearInterval(introInterval);
    }, [status, mode, prepPhase, prepIntroRef]);

    // Timer decrement: no side-effects inside state updater (StrictMode-safe)
    useEffect(() => {
      if (mode !== GameMode.HIDE_AND_SEEK) return;
      if (status !== GameStatus.PLAYING && status !== GameStatus.PREP) return;
      if (status === GameStatus.PREP && prepPhase !== 'countdown') return;

      const interval = setInterval(() => {
        if (status === GameStatus.PREP) {
          if (matchTimerRef.current <= 1) {
            const roundDuration = computeRoundDurationSeconds(mode, currentRound, aiCount);
            matchTimerRef.current = roundDuration;
            setMatchTimer(roundDuration);
            soundEffects.playCountdownTick({ isGo: true });
            handlePrepCompleteRef.current();
          } else {
            matchTimerRef.current -= 1;
            setMatchTimer(matchTimerRef.current);
            soundEffects.playCountdownTick({ secondsLeft: matchTimerRef.current });
          }
        } else {
          // PLAYING
          if (freezeTimer) return;
          if (matchTimerRef.current <= 1) {
            matchTimerRef.current = 0;
            setMatchTimer(0);
            const isPlayerHider = !isPlayerSeekerForRound(currentRound, aiCount, mode);
            handleRoundEndRef.current(isPlayerHider);
          } else {
            matchTimerRef.current -= 1;
            setMatchTimer(matchTimerRef.current);
            if (matchTimerRef.current <= 5) {
              soundEffects.playCountdownTick({
                isUrgent: true,
                secondsLeft: matchTimerRef.current,
              });
            }
          }
        }
      }, 1000);

      return () => clearInterval(interval);
    }, [status, mode, currentRound, aiCount, freezeTimer, prepPhase]);

    const matchContextValue = useMemo(() => ({ timer: matchTimer }), [matchTimer]);

    return (
      <>
        <MatchContext.Provider value={matchContextValue}>{children}</MatchContext.Provider>
        <GameInterface
          {...gameInterfaceProps}
          matchTimer={matchTimer}
          prepPhase={status === GameStatus.PREP ? prepPhase : 'countdown'}
          godMode={godMode}
          freezeTimer={freezeTimer}
        />
      </>
    );
  },
);

const GameLayout: React.FC<{
  status: GameStatus;
  mode: GameMode;
  match: MatchState;
  settings: GameSettings;
  isEditing: boolean;
  mapId: number;
  roundSessionId: number;
  handleRoundEnd: (
    playerWon: boolean,
    playerStats?: MatchPlayerStats,
    roundScoreDeltas?: Record<string, number>,
  ) => void;
  handlePrepComplete: () => void;
  onFlagsChange: (collected: number, required: number) => void;
  restartRound: () => void;
  nextRound: () => void;
  matchStatsRef: React.MutableRefObject<MatchPlayerStats>;
  onActivePowerupsChange: (items: ActivePowerupHudItem[]) => void;
  onPowerupToast: (message: string | null) => void;
  onAiCatchProgress: (progress: { caught: number; total: number } | null) => void;
  onDangerPulseChange: (pulse: number) => void;
  gameInterfaceProps: Omit<
    GameInterfaceProps,
    'matchTimer' | 'godMode' | 'freezeTimer' | 'prepPhase'
  >;
}> = React.memo(
  ({
    status,
    mode,
    match,
    settings,
    isEditing,
    mapId,
    roundSessionId,
    handleRoundEnd,
    handlePrepComplete,
    onFlagsChange,
    restartRound,
    nextRound,
    matchStatsRef,
    onActivePowerupsChange,
    onPowerupToast,
    onAiCatchProgress,
    onDangerPulseChange,
    gameInterfaceProps,
  }) => {
    const setDevSettings = useGameStore((state) => state.setDevSettings);
    const showDevTools = useGameStore((state) => state.devSettings.showDevTools);
    const toggleDevTools = useGameStore((state) => state.toggleDevTools);
    const initialDevSettingsRef = useRef(useGameStore.getState().devSettings);
    const initialDevSettings = initialDevSettingsRef.current;

    const handleRoundEndRef = useRef(handleRoundEnd);
    handleRoundEndRef.current = handleRoundEnd;
    const restartRoundRef = useRef(restartRound);
    restartRoundRef.current = restartRound;
    const nextRoundRef = useRef(nextRound);
    nextRoundRef.current = nextRound;

    const webglCleanupRef = useRef<(() => void) | null>(null);
    useEffect(() => {
      return () => {
        webglCleanupRef.current?.();
        webglCleanupRef.current = null;
      };
    }, []);

    const prepIntroRef = useRef(false);
    const setLevaValuesRef = useRef<((values: Record<string, unknown>) => void) | null>(null);

    // Centralized DevTools controls via Leva
    const [
      {
        ambientIntensity,
        sunIntensity,
        sunAzimuth,
        sunElevation,
        showPerfMonitor,
        showGrid,
        showCollision,
        showOcclusion,
        showAIPath,
        alwaysShowAI,
        showWireframe,
        addDestinationMode,
        godMode,
        freezeTimer,
        cameraZoom,
        cameraFollow,
        freeCamera,
        devToolsWidth,
        devToolsOpacity,
      },
      setLevaValues,
    ] = useLevaControls(() => ({
      Presets: folder(
        {
          '🎮 Jogo Normal (Limpo)': button(() => {
            setLevaValuesRef.current?.({
              showPerfMonitor: false,
              showGrid: false,
              showCollision: false,
              showOcclusion: false,
              showAIPath: false,
              alwaysShowAI: false,
              showWireframe: true,
              addDestinationMode: false,
              godMode: false,
              freezeTimer: false,
              cameraFollow: true,
              freeCamera: false,
              cameraZoom: DEFAULT_DEV_SETTINGS.cameraZoom,
            });
          }),
          '🤖 Debug IA': button(() => {
            setLevaValuesRef.current?.({
              showPerfMonitor: false,
              showGrid: true,
              showCollision: false,
              showOcclusion: false,
              showAIPath: true,
              alwaysShowAI: true,
              showWireframe: true,
              addDestinationMode: true,
              godMode: true,
              freezeTimer: true,
            });
          }),
          '🧱 Debug Física/Colisão': button(() => {
            setLevaValuesRef.current?.({
              showPerfMonitor: true,
              showGrid: true,
              showCollision: true,
              showOcclusion: true,
              showAIPath: false,
              alwaysShowAI: false,
              showWireframe: true,
              addDestinationMode: false,
              godMode: true,
              freezeTimer: true,
            });
          }),
          '↺ Padrão Dev': button(() => {
            setLevaValuesRef.current?.({
              ambientIntensity: DEFAULT_DEV_SETTINGS.ambientIntensity,
              sunIntensity: DEFAULT_DEV_SETTINGS.sunIntensity,
              sunAzimuth: DEFAULT_DEV_SETTINGS.sunAzimuth,
              sunElevation: DEFAULT_DEV_SETTINGS.sunElevation,
              showPerfMonitor: DEFAULT_DEV_SETTINGS.showPerfMonitor,
              cameraZoom: DEFAULT_DEV_SETTINGS.cameraZoom,
              cameraFollow: DEFAULT_DEV_SETTINGS.cameraFollow,
              showGrid: DEFAULT_DEV_SETTINGS.showGrid,
              showCollision: DEFAULT_DEV_SETTINGS.showCollision,
              showOcclusion: DEFAULT_DEV_SETTINGS.showOcclusion,
              showAIPath: DEFAULT_DEV_SETTINGS.showAIPath,
              alwaysShowAI: DEFAULT_DEV_SETTINGS.alwaysShowAI,
              showWireframe: DEFAULT_DEV_SETTINGS.showWireframe,
              addDestinationMode: DEFAULT_DEV_SETTINGS.addDestinationMode,
              godMode: DEFAULT_DEV_SETTINGS.godMode,
              freezeTimer: DEFAULT_DEV_SETTINGS.freezeTimer,
            });
          }),
        },
        { collapsed: false },
      ),
      'Ambiente & Performance': folder(
        {
          ambientIntensity: {
            value: initialDevSettings.ambientIntensity,
            min: 0,
            max: 2,
            step: 0.05,
            label: 'Luz Ambiente',
          },
          sunIntensity: {
            value: initialDevSettings.sunIntensity,
            min: 0,
            max: 5,
            step: 0.1,
            label: 'Luz Solar',
          },
          sunAzimuth: {
            value: initialDevSettings.sunAzimuth,
            min: 0,
            max: 360,
            step: 1,
            label: 'Direção do Sol (°)',
          },
          sunElevation: {
            value: initialDevSettings.sunElevation,
            min: 5,
            max: 90,
            step: 1,
            label: 'Elevação do Sol (°)',
          },
          showPerfMonitor: {
            value: initialDevSettings.showPerfMonitor,
            label: 'Monitor FPS/GPU',
          },
        },
        { collapsed: false },
      ),
      Câmera: folder(
        {
          cameraZoom: {
            value: initialDevSettings.cameraZoom,
            min: MIN_CAMERA_ZOOM,
            max: 100,
            step: 1,
            label: 'Zoom da Câmera',
          },
          cameraFollow: {
            value: initialDevSettings.cameraFollow,
            label: 'Seguir Jogador',
          },
          freeCamera: {
            value: initialDevSettings.freeCamera,
            label: 'Câmera Livre (Rotacionar)',
          },
        },
        { collapsed: false },
      ),
      'Depuração Visual': folder(
        {
          showGrid: {
            value: initialDevSettings.showGrid,
            label: 'Grade do Mapa',
          },
          showCollision: {
            value: initialDevSettings.showCollision,
            label: 'Caixas de Colisão',
          },
          showOcclusion: {
            value: initialDevSettings.showOcclusion,
            label: 'Pontos de Visão (Rua)',
          },
          showAIPath: {
            value: initialDevSettings.showAIPath,
            label: 'Rota e Alvo da IA',
          },
          alwaysShowAI: {
            value: initialDevSettings.alwaysShowAI,
            label: 'Visão Permanente da IA',
          },
          showWireframe: {
            value: initialDevSettings.showWireframe,
            label: 'Wireframe ao Ocultar',
          },
        },
        { collapsed: false },
      ),
      'Waypath da IA': folder(
        {
          addDestinationMode: {
            value: initialDevSettings.addDestinationMode,
            label: 'Adicionar Destino',
          },
          'Limpar Caminho': button(() => {
            window.dispatchEvent(new CustomEvent('ai-clear-path'));
          }),
          'Remover Próximo Nó': button(() => {
            window.dispatchEvent(new CustomEvent('ai-remove-next-node'));
          }),
        },
        { collapsed: false },
      ),
      'Legenda Navegação IA': folder(
        {
          _rota: { value: 'Ciano (🔵)', editable: false, label: 'Rota / Waypoints' },
          _alvo: { value: 'Magenta (🟣)', editable: false, label: 'Alvo Atual' },
          _pos: { value: 'Amarelo (🟡)', editable: false, label: 'Última Posição' },
          _vetor: { value: 'Laranja (🟠)', editable: false, label: 'Vetor Movimento' },
          _sensores: { value: 'Verde (🟢)', editable: false, label: 'Sensores Whiskers' },
        },
        { collapsed: true },
      ),
      'Jogabilidade & Trapaças': folder(
        {
          godMode: {
            value: initialDevSettings.godMode,
            label: 'Modo Deus (Invencível)',
          },
          freezeTimer: {
            value: initialDevSettings.freezeTimer,
            label: 'Congelar Tempo',
          },
        },
        { collapsed: false },
      ),
      'Interface DevTools': folder(
        {
          devToolsWidth: {
            value: initialDevSettings.devToolsWidth,
            min: 280,
            max: 600,
            step: 10,
            label: 'Largura Painel (px)',
          },
          devToolsOpacity: {
            value: initialDevSettings.devToolsOpacity,
            min: 0.15,
            max: 1.0,
            step: 0.05,
            label: 'Opacidade / Transp.',
          },
        },
        { collapsed: false },
      ),
      'Controles de Partida': folder(
        {
          'Forçar Vitória': button(() => handleRoundEndRef.current(true)),
          'Forçar Derrota': button(() => handleRoundEndRef.current(false)),
          'Reiniciar / Respawn': button(() => restartRoundRef.current()),
          'Próxima Rodada': button(() => nextRoundRef.current()),
        },
        { collapsed: false },
      ),
    }));
    setLevaValuesRef.current = setLevaValues as (values: Record<string, unknown>) => void;

    useEffect(() => {
      setDevSettings({
        ambientIntensity,
        sunIntensity,
        sunAzimuth,
        sunElevation,
        showPerfMonitor,
        cameraZoom,
        cameraFollow,
        showGrid,
        showCollision,
        showOcclusion,
        showAIPath,
        alwaysShowAI,
        showWireframe,
        addDestinationMode,
        godMode,
        freezeTimer,
        devToolsWidth,
        devToolsOpacity,
      });
    }, [
      ambientIntensity,
      sunIntensity,
      sunAzimuth,
      sunElevation,
      showPerfMonitor,
      cameraZoom,
      cameraFollow,
      showGrid,
      showCollision,
      showOcclusion,
      showAIPath,
      alwaysShowAI,
      showWireframe,
      addDestinationMode,
      godMode,
      freezeTimer,
      devToolsWidth,
      devToolsOpacity,
      setDevSettings,
    ]);

    const shadowSize = settings.worldSize * 1.5;

    const effectiveSettings = useMemo(
      () => ({
        ...settings,
        cameraZoom,
        cameraFollow,
      }),
      [settings, cameraZoom, cameraFollow],
    );

    const sunPosition = useMemo<[number, number, number]>(() => {
      const radAzimuth = (sunAzimuth * Math.PI) / 180;
      const radElevation = (sunElevation * Math.PI) / 180;
      const sunDistance = 140;
      return [
        Math.cos(radAzimuth) * Math.cos(radElevation) * sunDistance,
        Math.sin(radElevation) * sunDistance,
        Math.sin(radAzimuth) * Math.cos(radElevation) * sunDistance,
      ];
    }, [sunAzimuth, sunElevation]);

    const viewport = useViewport();
    const isCompactUi = viewport.isCompactHeight || viewport.isNarrow;
    const clampedDevToolsWidth = clampDevToolsWidth(devToolsWidth, viewport.width);

    const levaTheme = useMemo(
      () => ({
        sizes: {
          rootWidth: `${clampedDevToolsWidth}px`,
          controlWidth: viewport.isNarrow ? '96px' : '110px',
          numberInputMinWidth: '40px',
          scrubberWidth: '12px',
          rowHeight: isCompactUi ? '24px' : '26px',
        },
        space: {
          rowGap: '4px',
          colGap: '8px',
        },
        fontSizes: {
          root: '11px',
        },
        colors: {
          elevation1: `rgba(18, 18, 22, ${devToolsOpacity})`,
          elevation2: `rgba(30, 30, 36, ${devToolsOpacity})`,
          elevation3: `rgba(10, 10, 14, ${devToolsOpacity})`,
          toolTipBackground: `rgba(10, 10, 14, ${devToolsOpacity})`,
        },
      }),
      [clampedDevToolsWidth, devToolsOpacity, viewport.isNarrow, isCompactUi],
    );

    const handleCanvasContextMenu = useCallback((e: React.MouseEvent) => {
      e.preventDefault();
    }, []);

    const handleCanvasCreated = useCallback(({ gl }: { gl: THREE.WebGLRenderer }) => {
      webglCleanupRef.current?.();
      const canvas = gl.domElement;
      const onContextLost = (e: Event) => {
        e.preventDefault();
        console.warn('WebGL context lost. Attempting recovery...');
      };
      const onContextRestored = () => {
        console.log('WebGL context restored.');
      };
      canvas.addEventListener('webglcontextlost', onContextLost);
      canvas.addEventListener('webglcontextrestored', onContextRestored);
      webglCleanupRef.current = () => {
        canvas.removeEventListener('webglcontextlost', onContextLost);
        canvas.removeEventListener('webglcontextrestored', onContextRestored);
      };
    }, []);

    const handleTogglePerfMonitor = useCallback(
      (e: React.MouseEvent<HTMLButtonElement>) => {
        e.currentTarget.blur();
        soundEffects.playUi('toggle');
        setLevaValues({ showPerfMonitor: !showPerfMonitor });
      },
      [setLevaValues, showPerfMonitor],
    );

    const handleToggleDevTools = useCallback(
      (e: React.MouseEvent<HTMLButtonElement>) => {
        e.currentTarget.blur();
        soundEffects.playUi('toggle');
        toggleDevTools();
      },
      [toggleDevTools],
    );

    const [isMuted, setIsMuted] = useState<boolean>(() => soundEffects.isMuted());
    const handleToggleSound = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
      e.currentTarget.blur();
      const nextMuted = soundEffects.toggleMuted();
      setIsMuted(nextMuted);
      if (!nextMuted) {
        soundEffects.playUi('toggle');
      }
    }, []);

    const fullscreenSupported = useMemo(() => isFullscreenSupported(), []);
    const isFullscreen = viewport.isFullscreen;

    useEffect(() => {
      if (!fullscreenSupported) return;

      const enterOnFirstGesture = () => {
        window.removeEventListener('pointerdown', enterOnFirstGesture);
        window.removeEventListener('keydown', enterOnFirstGesture);
        if (!hasUserExitedFullscreen() && !isFullscreenActive()) {
          void requestFullscreenSafe();
        }
      };

      // Attempt immediate fullscreen if permitted, otherwise auto-enter on first user gesture
      if (!hasUserExitedFullscreen() && !isFullscreenActive()) {
        void requestFullscreenSafe().then((entered) => {
          if (!entered && !hasUserExitedFullscreen()) {
            window.addEventListener('pointerdown', enterOnFirstGesture, { passive: true });
            window.addEventListener('keydown', enterOnFirstGesture, { passive: true });
          }
        });
      }

      return () => {
        window.removeEventListener('pointerdown', enterOnFirstGesture);
        window.removeEventListener('keydown', enterOnFirstGesture);
      };
    }, [fullscreenSupported]);

    const handleToggleFullscreen = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
      e.currentTarget.blur();
      soundEffects.playUi('toggle');
      if (isFullscreenActive()) {
        setUserExitedFullscreen(true);
        void exitFullscreenSafe();
      } else {
        setUserExitedFullscreen(false);
        void requestFullscreenSafe();
      }
    }, []);

    const [catchBanner, setCatchBanner] = useState<{
      phase: 'none' | 'freeze' | 'rewind' | 'replay';
      playerWon: boolean;
    }>({ phase: 'none', playerWon: false });
    const [isFullReplayOpen, setIsFullReplayOpen] = useState(false);
    const [selectedReplayRound, setSelectedReplayRound] = useState<number | null>(null);
    const fullReplayCtrlRef = useRef<FullReplayController>({
      active: false,
      playing: true,
      speed: 1,
      time: 0,
      duration: 0,
      seekTo: null,
      roundNumber: null,
    });

    const handleOpenFullReplay = useCallback((roundNumber?: number) => {
      const c = fullReplayCtrlRef.current;
      const targetRound = typeof roundNumber === 'number' ? roundNumber : null;
      c.active = true;
      c.playing = true;
      c.speed = 1;
      c.time = 0;
      c.seekTo = 0;
      c.roundNumber = targetRound;
      setSelectedReplayRound(targetRound);
      setIsFullReplayOpen(true);
    }, []);

    const handleCloseFullReplay = useCallback(() => {
      fullReplayCtrlRef.current.active = false;
      fullReplayCtrlRef.current.playing = false;
      fullReplayCtrlRef.current.roundNumber = null;
      setSelectedReplayRound(null);
      setIsFullReplayOpen(false);
    }, []);

    const prevStatusForAudioRef = useRef(status);
    useEffect(() => {
      const prev = prevStatusForAudioRef.current;
      prevStatusForAudioRef.current = status;
      if (
        status === GameStatus.PAUSED &&
        (prev === GameStatus.PLAYING || prev === GameStatus.PREP)
      ) {
        soundEffects.playUi('pause');
      } else if (
        prev === GameStatus.PAUSED &&
        (status === GameStatus.PLAYING || status === GameStatus.PREP)
      ) {
        soundEffects.playUi('resume');
      }
      if (status !== GameStatus.ROUND_OVER && status !== GameStatus.GAME_OVER) {
        fullReplayCtrlRef.current.active = false;
        fullReplayCtrlRef.current.roundNumber = null;
        setSelectedReplayRound(null);
        setIsFullReplayOpen(false);
      }
    }, [status]);

    const topRightButtonCount = 2 + (fullscreenSupported ? 1 : 0) + (showPerfMonitor ? 1 : 0);
    const topRightReservedPx = computeTopRightReservedWidth(topRightButtonCount, isCompactUi);

    const handleCameraZoomChange = useCallback(
      (nextZoom: number) => {
        const clamped = Math.max(MIN_CAMERA_ZOOM, Math.min(100, Math.round(nextZoom)));
        setLevaValues({ cameraZoom: clamped });
        setDevSettings({ cameraZoom: clamped });
      },
      [setLevaValues, setDevSettings],
    );

    const enhancedGameInterfaceProps = useMemo(
      () => ({
        ...gameInterfaceProps,
        cameraZoom,
        onCameraZoomChange: handleCameraZoomChange,
        onOpenFullReplay: handleOpenFullReplay,
        isFullReplayOpen,
        topRightReservedPx,
      }),
      [
        gameInterfaceProps,
        cameraZoom,
        handleCameraZoomChange,
        handleOpenFullReplay,
        isFullReplayOpen,
        topRightReservedPx,
      ],
    );

    // Prevent browser pinch-zoom when using multi-touch on-screen controls (joystick + jump)
    useEffect(() => {
      const preventMultiTouchZoom = (e: TouchEvent) => {
        if (e.touches.length > 1) {
          e.preventDefault();
        }
      };
      const preventGesture = (e: Event) => {
        e.preventDefault();
      };
      document.addEventListener('touchstart', preventMultiTouchZoom, { passive: false });
      document.addEventListener('touchmove', preventMultiTouchZoom, { passive: false });
      document.addEventListener('gesturestart', preventGesture, { passive: false });
      document.addEventListener('gesturechange', preventGesture, { passive: false });
      document.addEventListener('gestureend', preventGesture, { passive: false });
      return () => {
        document.removeEventListener('touchstart', preventMultiTouchZoom);
        document.removeEventListener('touchmove', preventMultiTouchZoom);
        document.removeEventListener('gesturestart', preventGesture);
        document.removeEventListener('gesturechange', preventGesture);
        document.removeEventListener('gestureend', preventGesture);
      };
    }, []);

    const utilBtnPad = isCompactUi ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs';

    return (
      <>
        {catchBanner.phase === 'freeze' && (
          <div
            className="fixed left-1/2 -translate-x-1/2 z-[1001] pointer-events-none select-none"
            style={{
              top: `calc(var(--safe-top, 0px) + ${isCompactUi ? 8 : 14}px)`,
              maxWidth: 'calc(100% - 24px)',
            }}
          >
            <div
              className={`game-ribbon game-pop-in ${isCompactUi ? 'px-4 py-1.5' : 'px-7 py-2.5'} ${
                catchBanner.playerWon ? 'bg-[#16a34a]' : 'bg-[#e11d48]'
              }`}
            >
              <span
                className={`pixel-font ${
                  isCompactUi ? 'text-xl sm:text-3xl' : 'text-3xl sm:text-5xl'
                } tracking-wider uppercase whitespace-nowrap text-white game-title-stroke`}
              >
                {catchBanner.playerWon ? 'VOCÊ PEGOU!' : 'VOCÊ FOI PEGO!'}
              </span>
            </div>
          </div>
        )}
        {(catchBanner.phase === 'rewind' || catchBanner.phase === 'replay' || isFullReplayOpen) && (
          <div
            className={`fixed ${
              viewport.width < 520 ? '' : 'left-1/2 -translate-x-1/2'
            } z-[1001] pointer-events-none select-none game-hud-pill flex items-center ${
              isCompactUi ? 'gap-1.5 px-3 py-1' : 'gap-2.5 px-5 py-1.5'
            } border-[#e11d48]`}
            style={{
              top: `calc(var(--safe-top, 0px) + ${isCompactUi ? 8 : 14}px)`,
              ...(viewport.width < 520
                ? {
                    left: 'calc(var(--safe-left, 0px) + 8px)',
                    maxWidth: `calc(var(--app-w, 100vw) - var(--safe-left, 0px) - var(--safe-right, 0px) - ${
                      topRightReservedPx + 16
                    }px)`,
                  }
                : {
                    maxWidth: `calc(var(--app-w, 100vw) - var(--safe-left, 0px) - var(--safe-right, 0px) - ${
                      topRightReservedPx * 2
                    }px)`,
                  }),
            }}
          >
            {catchBanner.phase === 'rewind' ? (
              <span
                className={`${
                  isCompactUi ? 'text-base sm:text-xl' : 'text-xl sm:text-3xl'
                } text-[#ffd84d] animate-pulse leading-none shrink-0`}
              >
                ⏪
              </span>
            ) : (
              <span className="w-3 h-3 rounded-full bg-[#fb7185] border border-[#0a1222] animate-pulse shadow-[0_0_10px_#fb7185] shrink-0" />
            )}
            <span
              className={`pixel-font ${
                isCompactUi
                  ? 'text-base sm:text-xl tracking-[0.12em]'
                  : 'text-2xl sm:text-4xl tracking-[0.16em]'
              } text-white game-title-stroke truncate`}
            >
              {selectedReplayRound ? `REPLAY • R${selectedReplayRound}` : 'REPLAY'}
            </span>
          </div>
        )}
        {isFullReplayOpen && (
          <ReplayPlayerBar ctrlRef={fullReplayCtrlRef} onClose={handleCloseFullReplay} />
        )}
        <div
          data-no-tap-jump="true"
          className="fixed z-[1002] flex items-center gap-1.5 pointer-events-auto"
          style={{
            top: `calc(var(--safe-top, 0px) + ${isCompactUi ? 6 : 12}px)`,
            right: `calc(var(--safe-right, 0px) + ${isCompactUi ? 8 : 12}px)`,
          }}
        >
          <button
            type="button"
            onClick={handleToggleSound}
            title={isMuted ? 'Ativar sons' : 'Silenciar sons'}
            className={`game-icon-btn ${utilBtnPad} font-bold transition-all ${
              isMuted
                ? 'bg-[#e11d48] text-white'
                : 'bg-[#1f3358]/95 text-[#fffdf5] hover:bg-[#2a4575]'
            }`}
          >
            {isMuted ? '🔇' : '🔊'}
          </button>
          {fullscreenSupported && (
            <button
              type="button"
              onClick={handleToggleFullscreen}
              title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              className={`game-icon-btn ${utilBtnPad} font-bold flex items-center justify-center transition-all ${
                isFullscreen
                  ? 'bg-[#0284c7] text-white hover:bg-[#0ea5e9]'
                  : 'bg-[#1f3358]/95 text-[#fffdf5] hover:bg-[#2a4575]'
              }`}
            >
              {isFullscreen ? (
                <svg
                  className="w-3.5 h-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                  <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                  <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                  <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
                </svg>
              ) : (
                <svg
                  className="w-3.5 h-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 8V5a2 2 0 0 1 2-2h3" />
                  <path d="M16 3h3a2 2 0 0 1 2 2v3" />
                  <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
                  <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
                </svg>
              )}
            </button>
          )}
          {showPerfMonitor && (
            <button
              type="button"
              onClick={handleTogglePerfMonitor}
              title="Ocultar gráficos de performance"
              className={`game-icon-btn ${utilBtnPad} font-bold bg-[#0284c7] text-white hover:bg-[#0ea5e9]`}
            >
              📊
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleDevTools}
            title={showDevTools ? 'Ocultar barra DevTools' : 'Mostrar barra DevTools'}
            className={`game-icon-btn ${utilBtnPad} font-bold transition-all ${
              showDevTools
                ? 'bg-[#ffd84d] text-[#1f1404]'
                : 'bg-[#1f3358]/95 text-[#e2ecf8] hover:bg-[#2a4575]'
            }`}
          >
            🛠️
          </button>
        </div>
        <Leva
          hidden={!showDevTools}
          collapsed={false}
          titleBar={LEVA_TITLE_BAR}
          theme={levaTheme}
        />
        <MatchTimerLayer
          status={status}
          mode={mode}
          currentRound={match.currentRound}
          aiCount={clampAiCount(settings.aiCount ?? 1)}
          roundSessionId={roundSessionId}
          freezeTimer={freezeTimer || catchBanner.phase !== 'none'}
          godMode={godMode}
          prepIntroRef={prepIntroRef}
          handleRoundEnd={handleRoundEnd}
          handlePrepComplete={handlePrepComplete}
          gameInterfaceProps={enhancedGameInterfaceProps}
        >
          <Canvas
            shadows
            dpr={[1, 2]}
            frameloop={status === GameStatus.GAME_OVER && !isFullReplayOpen ? 'demand' : 'always'}
            gl={CANVAS_GL_CONFIG}
            onContextMenu={handleCanvasContextMenu}
            onCreated={handleCanvasCreated}
          >
            {showPerfMonitor && <Perf position="bottom-left" />}
            <OrthographicCamera makeDefault position={DEFAULT_CAMERA_POS} near={0.1} far={5000} />
            <Sky sunPosition={sunPosition} turbidity={0.01} rayleigh={0.1} />
            <Stars radius={150} depth={50} count={3000} factor={4} saturation={0} fade speed={1} />
            <ambientLight intensity={ambientIntensity} />
            <directionalLight
              castShadow
              position={sunPosition}
              intensity={sunIntensity}
              shadow-mapSize={SHADOW_MAP_SIZE}
              shadow-camera-left={-shadowSize}
              shadow-camera-right={shadowSize}
              shadow-camera-top={shadowSize}
              shadow-camera-bottom={-shadowSize}
              shadow-camera-near={0.1}
              shadow-camera-far={500}
              shadow-bias={-0.0005}
            />
            <OrbitControls
              makeDefault
              enabled={freeCamera || isFullReplayOpen || catchBanner.phase !== 'none'}
              enableRotate={freeCamera || isFullReplayOpen || catchBanner.phase !== 'none'}
              enablePan={freeCamera || isFullReplayOpen || catchBanner.phase !== 'none'}
              enableZoom={freeCamera || isFullReplayOpen || catchBanner.phase !== 'none'}
              mouseButtons={
                addDestinationMode ? ORBIT_MOUSE_BUTTONS_ADD_DEST : ORBIT_MOUSE_BUTTONS_NORMAL
              }
            />
            <VoxelSeek
              status={status}
              mode={mode}
              match={match}
              settings={effectiveSettings}
              onRoundEnd={handleRoundEnd}
              onPrepComplete={handlePrepComplete}
              prepIntroRef={prepIntroRef}
              onFlagsChange={onFlagsChange}
              onReplayActiveChange={setCatchBanner}
              fullReplayCtrlRef={fullReplayCtrlRef}
              externalMatchStatsRef={matchStatsRef}
              onActivePowerupsChange={onActivePowerupsChange}
              onPowerupToast={onPowerupToast}
              onAiCatchProgress={onAiCatchProgress}
              onDangerPulseChange={onDangerPulseChange}
              godMode={godMode}
              freeCamera={freeCamera}
              showGrid={showGrid}
              showCollision={showCollision}
              showWireframe={showWireframe}
              showOcclusion={showOcclusion}
              showAIPath={showAIPath}
              alwaysShowAI={alwaysShowAI}
              addDestinationMode={addDestinationMode}
              isEditing={isEditing}
              mapId={mapId}
              roundSessionId={roundSessionId}
            />
            <ContactShadows
              key={mapId}
              frames={1}
              resolution={256}
              position={CONTACT_SHADOW_POS}
              opacity={0.5}
              scale={150}
              blur={2.5}
              far={10}
              color="#000000"
            />
          </Canvas>
        </MatchTimerLayer>
        <OnScreenControls
          visible={status === GameStatus.PLAYING || status === GameStatus.PREP}
          disableTapJump={
            freeCamera || addDestinationMode || catchBanner.phase !== 'none' || isFullReplayOpen
          }
        />
      </>
    );
  },
);

const App: React.FC = () => {
  useViewport();
  const [gameState, setGameState] = useState<GameState>(() => {
    const initialDev = useGameStore.getState().devSettings;
    return {
      status: GameStatus.IDLE,
      mode: GameMode.FREE,
      match: {
        currentRound: 1,
        maxRounds: BASE_MAX_ROUNDS,
        scorePlayer: 0,
        scoreAI: 0,
        roundWinners: [],
        timer: 0,
      },
      taunt: 'Pratique seu parkour!',
      hint: 'Use obstáculos para ganhar altura.',
      settings: {
        worldSize: 50,
        playerSpeed: 0.85,
        staminaDuration: 2.0,
        cameraZoom: initialDev.cameraZoom,
        cameraFollow: initialDev.cameraFollow,
        ratios: { ...DEFAULT_MAP_PRESET.ratios },
        riverWidth: DEFAULT_MAP_PRESET.riverWidth,
        riverFlow: DEFAULT_MAP_PRESET.riverFlow,
        aiCount: 1,
        powerupsEnabled: true,
        powerupDensity: 'normal',
        enabledPowerups: [...ALL_POWERUP_TYPES],
      },
      mapId: 0,
      lastRoundResult: '',
      lastRoundPlayerWon: undefined,
    };
  });

  const [showMission, setShowMission] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [roundSessionId, setRoundSessionId] = useState(0);
  const [activePowerups, setActivePowerups] = useState<ActivePowerupHudItem[]>([]);
  const [powerupToast, setPowerupToast] = useState<string | null>(null);
  const [aiCatchProgress, setAiCatchProgress] = useState<{ caught: number; total: number } | null>(
    null,
  );
  const [dangerPulse, setDangerPulse] = useState(0);
  const prePauseStatusRef = useRef<GameStatus>(GameStatus.PLAYING);
  const matchStatsRef = useRef<MatchPlayerStats>(createEmptyMatchPlayerStats());
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTransientHudState = useCallback(() => {
    setActivePowerups([]);
    setPowerupToast(null);
    setAiCatchProgress(null);
    setDangerPulse(0);
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
      toastTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimeoutRef.current) {
        clearTimeout(toastTimeoutRef.current);
      }
    };
  }, []);

  const handleActivePowerupsChange = useCallback((items: ActivePowerupHudItem[]) => {
    setActivePowerups(items);
  }, []);

  const handlePowerupToast = useCallback((message: string | null) => {
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
      toastTimeoutRef.current = null;
    }
    setPowerupToast(message);
    if (message) {
      toastTimeoutRef.current = setTimeout(() => {
        setPowerupToast(null);
        toastTimeoutRef.current = null;
      }, 2200);
    }
  }, []);

  const handleAiCatchProgress = useCallback(
    (progress: { caught: number; total: number } | null) => {
      setAiCatchProgress((prev) => {
        if (!progress && !prev) return prev;
        if (prev && progress && prev.caught === progress.caught && prev.total === progress.total) {
          return prev;
        }
        return progress;
      });
    },
    [],
  );

  const handleDangerPulseChange = useCallback((pulse: number) => {
    const rounded = Math.round(pulse * 20) / 20;
    setDangerPulse((prev) => (prev === rounded ? prev : rounded));
  }, []);

  const startGame = useCallback(() => {
    if (!hasUserExitedFullscreen() && !isFullscreenActive()) {
      void requestFullscreenSafe();
    }
    matchStatsRef.current = createEmptyMatchPlayerStats();
    clearTransientHudState();
    setRoundSessionId((id) => id + 1);
    setGameState((prev) => {
      const aiCount = clampAiCount(prev.settings.aiCount ?? 1);
      const isMultiAi = prev.mode === GameMode.HIDE_AND_SEEK && aiCount > 1;
      return {
        ...prev,
        status: GameStatus.PREP,
        lastRoundResult: '',
        lastRoundPlayerWon: undefined,
        match: {
          ...prev.match,
          currentRound: 1,
          maxRounds: isMultiAi ? computeMultiAiMaxRounds(aiCount) : BASE_MAX_ROUNDS,
          scorePlayer: 0,
          scoreAI: 0,
          roundWinners: [],
          playerStats: undefined,
          participantScores: isMultiAi ? createInitialParticipantScores(aiCount) : undefined,
          roundScoreDeltas: undefined,
          seekerId: isMultiAi ? getSeekerForRound(1, aiCount) : undefined,
          timer: 5,
        },
      };
    });
  }, [clearTransientHudState]);

  const playAgain = useCallback(() => {
    if (!hasUserExitedFullscreen() && !isFullscreenActive()) {
      void requestFullscreenSafe();
    }
    matchStatsRef.current = createEmptyMatchPlayerStats();
    clearTransientHudState();
    setRoundSessionId((id) => id + 1);
    setGameState((prev) => {
      const aiCount = clampAiCount(prev.settings.aiCount ?? 1);
      const isMultiAi = prev.mode === GameMode.HIDE_AND_SEEK && aiCount > 1;
      return {
        ...prev,
        status: GameStatus.PREP,
        lastRoundResult: '',
        lastRoundPlayerWon: undefined,
        match: {
          ...prev.match,
          currentRound: 1,
          maxRounds: isMultiAi ? computeMultiAiMaxRounds(aiCount) : BASE_MAX_ROUNDS,
          scorePlayer: 0,
          scoreAI: 0,
          roundWinners: [],
          playerStats: undefined,
          participantScores: isMultiAi ? createInitialParticipantScores(aiCount) : undefined,
          roundScoreDeltas: undefined,
          seekerId: isMultiAi ? getSeekerForRound(1, aiCount) : undefined,
          timer: 5,
        },
        mapId: prev.mapId + 1,
      };
    });
  }, [clearTransientHudState]);

  const togglePause = useCallback(() => {
    setGameState((prev) => {
      if (prev.status === GameStatus.PLAYING || prev.status === GameStatus.PREP) {
        prePauseStatusRef.current = prev.status;
        return { ...prev, status: GameStatus.PAUSED };
      }
      if (prev.status === GameStatus.PAUSED) {
        return { ...prev, status: prePauseStatusRef.current };
      }
      return prev;
    });
  }, []);

  const restartRound = useCallback(() => {
    clearTransientHudState();
    setRoundSessionId((id) => id + 1);
    setGameState((prev) => ({
      ...prev,
      status: GameStatus.PREP,
      lastRoundResult: '',
      lastRoundPlayerWon: undefined,
      match: {
        ...prev.match,
        timer: 5,
      },
    }));
  }, [clearTransientHudState]);

  const resetToMenu = useCallback(() => {
    matchStatsRef.current = createEmptyMatchPlayerStats();
    clearTransientHudState();
    setGameState((prev) => ({
      ...prev,
      lastRoundResult: '',
      lastRoundPlayerWon: undefined,
      status: GameStatus.IDLE,
      match: {
        ...prev.match,
        currentRound: 1,
        maxRounds: BASE_MAX_ROUNDS,
        scorePlayer: 0,
        scoreAI: 0,
        roundWinners: [],
        playerStats: undefined,
        participantScores: undefined,
        roundScoreDeltas: undefined,
        seekerId: undefined,
      },
    }));
  }, [clearTransientHudState]);

  const updateSetting = useCallback(
    <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => {
      setGameState((prev) => {
        const shouldRegen = key === 'worldSize' || key === 'riverWidth';
        return {
          ...prev,
          settings: { ...prev.settings, [key]: value },
          mapId: shouldRegen ? prev.mapId + 1 : prev.mapId,
        };
      });
    },
    [],
  );

  const resetRatios = useCallback(() => {
    setGameState((prev) => {
      const newRandom = getRandomSettings();
      return {
        ...prev,
        settings: { ...prev.settings, ...newRandom },
        mapId: prev.mapId + 1,
      };
    });
  }, []);

  const applyMapPreset = useCallback((preset: MapPreset) => {
    setGameState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        ratios: { ...preset.ratios },
        riverWidth: preset.riverWidth,
        riverFlow: preset.riverFlow,
      },
      mapId: prev.mapId + 1,
    }));
  }, []);

  const updateRatio = useCallback((changedKey: keyof GameSettings['ratios'], newValue: number) => {
    setGameState((prev) => {
      const ratios = { ...prev.settings.ratios, [changedKey]: newValue };
      return {
        ...prev,
        settings: { ...prev.settings, ratios },
        mapId: prev.mapId + 1,
      };
    });
  }, []);

  const nextRound = useCallback(() => {
    clearTransientHudState();
    setRoundSessionId((id) => id + 1);
    setGameState((prev) => {
      if (prev.status === GameStatus.GAME_OVER) return prev;
      const aiCount = clampAiCount(prev.settings.aiCount ?? 1);
      if (prev.mode === GameMode.HIDE_AND_SEEK && aiCount > 1) {
        const nextRoundNum = prev.match.currentRound + 1;
        if (nextRoundNum > prev.match.maxRounds) {
          return { ...prev, status: GameStatus.GAME_OVER };
        }
        return {
          ...prev,
          status: GameStatus.PREP,
          lastRoundResult: '',
          lastRoundPlayerWon: undefined,
          match: {
            ...prev.match,
            currentRound: nextRoundNum,
            seekerId: getSeekerForRound(nextRoundNum, aiCount),
            roundScoreDeltas: undefined,
            timer: 5,
          },
        };
      }
      const transition = advanceToNextRound(prev.match, prev.mode);
      if (transition.nextStatus === GameStatus.GAME_OVER) {
        return { ...prev, status: GameStatus.GAME_OVER };
      }
      return {
        ...prev,
        status: GameStatus.PREP,
        lastRoundResult: '',
        lastRoundPlayerWon: undefined,
        match: {
          ...prev.match,
          currentRound: transition.currentRound,
          maxRounds: transition.maxRounds,
          timer: 5,
        },
      };
    });
  }, [clearTransientHudState]);

  const handleRoundEnd = useCallback(
    (
      playerWon: boolean,
      playerStats?: MatchPlayerStats,
      roundScoreDeltas?: Record<string, number>,
    ) => {
      clearTransientHudState();
      setGameState((prev) => {
        if (
          prev.status === GameStatus.ROUND_OVER ||
          prev.status === GameStatus.GAME_OVER ||
          prev.status === GameStatus.IDLE
        ) {
          return prev;
        }

        const resolvedStats: MatchPlayerStats = playerStats
          ? { ...playerStats }
          : { ...matchStatsRef.current };
        const aiCount = clampAiCount(prev.settings.aiCount ?? 1);

        if (prev.mode === GameMode.HIDE_AND_SEEK && aiCount > 1) {
          const seekerId = getSeekerForRound(prev.match.currentRound, aiCount);
          const participantIds = getParticipantIds(aiCount);
          const baseScores = {
            ...createInitialParticipantScores(aiCount),
            ...prev.match.participantScores,
          };
          const fallbackDuration = computeRoundDurationSeconds(
            prev.mode,
            prev.match.currentRound,
            aiCount,
          );
          const resolvedDeltas: Record<string, number> = {};
          for (const id of participantIds) {
            if (roundScoreDeltas && typeof roundScoreDeltas[id] === 'number') {
              resolvedDeltas[id] = Math.max(0, Math.round(roundScoreDeltas[id]));
            } else if (id === seekerId) {
              resolvedDeltas[id] = 0;
            } else if (id === 'player' && !playerWon && seekerId !== 'player') {
              resolvedDeltas[id] = 0;
            } else {
              resolvedDeltas[id] = computeHiderSurvivalPoints(fallbackDuration);
            }
          }
          const nextScores: Record<string, number> = {};
          let maxAiScore = 0;
          for (const id of participantIds) {
            const total = (baseScores[id] ?? 0) + (resolvedDeltas[id] ?? 0);
            nextScores[id] = total;
            if (id !== 'player' && total > maxAiScore) {
              maxAiScore = total;
            }
          }
          const scorePlayer = nextScores.player ?? 0;
          const nextStatus =
            prev.match.currentRound >= prev.match.maxRounds
              ? GameStatus.GAME_OVER
              : GameStatus.ROUND_OVER;
          if (nextStatus === GameStatus.ROUND_OVER) {
            soundEffects.playRoundOutcome({ playerWon });
          }

          let lastRoundResult = '';
          if (seekerId === 'player') {
            lastRoundResult = playerWon ? 'Você pegou todos!' : 'Fim da rodada!';
          } else {
            const seekerLabel = getParticipantLabel(seekerId);
            lastRoundResult = playerWon
              ? `Você escapou de ${seekerLabel}!`
              : `${seekerLabel} pegou você!`;
          }

          return {
            ...prev,
            status: nextStatus,
            lastRoundResult,
            lastRoundPlayerWon: playerWon,
            match: {
              ...prev.match,
              scorePlayer,
              scoreAI: maxAiScore,
              roundWinners: [...(prev.match.roundWinners ?? []), playerWon ? 'player' : 'ai'],
              participantScores: nextScores,
              roundScoreDeltas: resolvedDeltas,
              seekerId,
              playerStats: resolvedStats,
            },
          };
        }

        const resolution = resolveRoundOutcome(prev.match, prev.mode, playerWon);
        if (resolution.nextStatus === GameStatus.ROUND_OVER) {
          soundEffects.playRoundOutcome({ playerWon });
        }

        let lastRoundResult = '';
        if (prev.mode === GameMode.HIDE_AND_SEEK) {
          const wasPlayerHider = prev.match.currentRound % 2 !== 0;
          if (wasPlayerHider) {
            if (aiCount > 1) {
              lastRoundResult = playerWon ? 'Você escapou das IAs!' : 'Uma IA pegou você!';
            } else {
              lastRoundResult = playerWon ? 'Você escapou!' : 'Você foi pego';
            }
          } else {
            if (aiCount > 1) {
              lastRoundResult = playerWon ? 'Você pegou todos!' : 'As IAs escaparam!';
            } else {
              lastRoundResult = playerWon ? 'Você pegou!' : 'A IA escapou!';
            }
          }
        }

        return {
          ...prev,
          status: resolution.nextStatus,
          lastRoundResult,
          lastRoundPlayerWon: playerWon,
          match: {
            ...prev.match,
            scorePlayer: resolution.scorePlayer,
            scoreAI: resolution.scoreAI,
            maxRounds: resolution.maxRounds,
            roundWinners: resolution.roundWinners,
            playerStats: resolvedStats,
          },
        };
      });
    },
    [clearTransientHudState],
  );

  const handlePrepComplete = useCallback(() => {
    setGameState((prev) =>
      prev.status === GameStatus.PREP ? { ...prev, status: GameStatus.PLAYING } : prev,
    );
  }, []);

  // Show mission banner for 3s at the start of each new round/session (including Free Mode)
  useEffect(() => {
    if (roundSessionId === 0) return;
    setShowMission(true);
    const timeout = setTimeout(() => {
      setShowMission(false);
    }, 3000);
    return () => clearTimeout(timeout);
  }, [roundSessionId]);

  useEffect(() => {
    if (
      gameState.status === GameStatus.IDLE ||
      gameState.status === GameStatus.ROUND_OVER ||
      gameState.status === GameStatus.GAME_OVER
    ) {
      setShowMission(false);
    }
  }, [gameState.status]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') togglePause();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePause]);

  const setGameMode = useCallback((mode: GameMode) => {
    setGameState((prev) => ({ ...prev, mode }));
  }, []);

  const [flagsProgress, setFlagsProgress] = useState({ collected: 0, required: 3 });

  const handleFlagsChange = useCallback((collected: number, required: number) => {
    setFlagsProgress((prev) =>
      prev.collected === collected && prev.required === required ? prev : { collected, required },
    );
  }, []);

  const gameInterfaceProps = useMemo<
    Omit<GameInterfaceProps, 'matchTimer' | 'godMode' | 'freezeTimer' | 'prepPhase'>
  >(
    () => ({
      gameState,
      flagsCollected: flagsProgress.collected,
      flagsRequired: flagsProgress.required,
      activePowerups,
      powerupToast,
      aiCatchProgress,
      dangerPulse,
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
    }),
    [
      gameState,
      flagsProgress.collected,
      flagsProgress.required,
      activePowerups,
      powerupToast,
      aiCatchProgress,
      dangerPulse,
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
    ],
  );

  return (
    <div
      className="relative w-full h-full bg-gray-950 select-none overflow-hidden"
      style={{ width: 'var(--app-w, 100%)', height: 'var(--app-h, 100dvh)' }}
    >
      <GameLayout
        status={gameState.status}
        mode={gameState.mode}
        match={gameState.match}
        settings={gameState.settings}
        isEditing={isEditing}
        mapId={gameState.mapId}
        roundSessionId={roundSessionId}
        handleRoundEnd={handleRoundEnd}
        handlePrepComplete={handlePrepComplete}
        onFlagsChange={handleFlagsChange}
        restartRound={restartRound}
        nextRound={nextRound}
        matchStatsRef={matchStatsRef}
        onActivePowerupsChange={handleActivePowerupsChange}
        onPowerupToast={handlePowerupToast}
        onAiCatchProgress={handleAiCatchProgress}
        onDangerPulseChange={handleDangerPulseChange}
        gameInterfaceProps={gameInterfaceProps}
      />
    </div>
  );
};

export default App;
