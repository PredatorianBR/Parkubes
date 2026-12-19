import React, { useRef, useEffect, useState, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import {
  ActivePowerupHudItem,
  FlagObjective,
  FullReplayController,
  GameStatus,
  VoxelObject,
  GameSettings,
  GameMode,
  MatchState,
  MatchPlayerStats,
  LadderState,
  PowerupPickup,
  PowerupType,
  VisualState,
} from '../types';
import { Character } from './Character';
import { useControls } from '../hooks/useControls';
import { useGameStore } from '../store/gameStore';
import { generateCityLevel, findSpawnPos, getSpawnQuadrant } from '../utils/levelGen';
import {
  BuildingChimneyInfo,
  BuildingDoorInfo,
  CHIMNEY_ENTER_DURATION,
  HOMEOWNER_EVICT_STUN_DURATION,
  HomeownerBuildingState,
  createHomeownerBuildingState,
  extractBuildingChimneys,
  extractBuildingDoors,
  findAdjacentDoorForEntry,
  findChimneyForEntry,
  isDownwardChimneyInput,
  onBuildingEntered,
  pickFarthestExitDoor,
  pickRandomDoor,
  selectExitDoor,
  shouldResetHomeownerAngerForRound,
  stepHomeownerAnger,
} from '../utils/doors';
import {
  ActiveBinLidState,
  BIN_SPOT_EYE_HEIGHT,
  CAR_ALARM_COOLDOWN,
  CAR_ALARM_DURATION,
  CAR_ALARM_NOISE,
  HIDE_PROP_ENTER_DURATION,
  HIDE_PROP_EXIT_DURATION,
  HIDE_PROP_INSIDE_Y,
  HIDE_PROP_PEEK_HEAD_Y,
  HIDE_PROP_SPOT_RANGE,
  HidePropInfo,
  canAiSpotPlayerInHideProp,
  computeHidePropEnterPose,
  computeHidePropExitPos,
  computeHidePropExitPose,
  extractCarProps,
  extractHideProps,
  findHidePropForEntry,
  findTriggeredCar,
} from '../utils/interactiveProps';
import { createEmptyMatchPlayerStats } from '../utils/medals';
import { ActiveDoorAnimation, DoorInteractionVisuals } from './buildings/DoorInteractionVisuals';
import { resetPlayerPhysicsTracking, updatePlayerPhysics } from '../utils/player';
import {
  worldToIndex,
  SpatialHashGrid,
  CollisionBox,
  segmentIntersectsAABB3D,
  CLIMB_THRESHOLD,
  MAP_BOUND_MARGIN,
  PLAYER_HEIGHT,
  STAMINA_MAX,
  STAMINA_RECOVERY_IDLE,
  STAMINA_RECOVERY_WALK,
} from '../utils/physics';
import { NavigationGraph, LadderZone } from '../utils/navigation';
import {
  AIContext,
  AIWaypoint,
  WhiskerHit,
  buildWaypointsFromNavPath,
  getRandomWaypoint,
  isOpponentPerceptibleToPlayer,
  resetAIStateForRound,
  syncAIVisualsAndGaze,
  syncCharacterStaminaBar,
  updateAIDecisionAndInput,
} from '../utils/aiController';
import {
  AISlot,
  MAX_AI_COUNT,
  ParticipantId,
  clampAiCount,
  computeHiderSurvivalPoints,
  computeRoundDurationSeconds,
  computeSeekerCatchPoints,
  createAISlot,
  createEmptyAIDoorState,
  getSeekerForRound,
  selectDistinctAiQuadrants,
} from '../utils/aiSquad';
import {
  ALL_POWERUP_TYPES,
  POWERUP_DENSITY_COUNTS,
  POWERUP_META,
  POWERUP_PICKUP_RADIUS,
  POWERUP_RESPAWN_DURATION,
  applyPowerup,
  consumeShield,
  createEmptyPowerupState,
  generatePowerupSpawns,
  getPowerupSpotKey,
  getActivePowerupHudItems,
  getPowerupModifiers,
  hasPowerup,
  resetPowerupState,
  stepPowerupState,
  writeActivePowerupsToVisual,
} from '../utils/powerups';
import { generateDistributedFlags, REQUIRED_FLAGS, TOTAL_FLAGS } from '../utils/flags';
import {
  MatchWinner,
  computeNextAdaptiveAssist,
  decayAssistForNewMatch,
  determineMatchWinner,
} from '../utils/matchResult';
import {
  BuildingOcclusionEntry,
  buildCharacterOcclusionGrid,
  collectStandingBuildingIds,
  computeCharacterOcclusionFraction,
  computeOccludedBuildingIds,
  isCharacterMostlyOccluded,
} from '../utils/occlusion';
import { VoxelGround } from './environment/VoxelGround';
import { VoxelWater } from './environment/VoxelWater';
import { WheatField } from './environment/WheatField';
import {
  VoxelRuins,
  VoxelBushes,
  VoxelFences,
  VoxelFoliage,
} from './environment/VoxelInstancedProps';
import {
  VoxelCars,
  VoxelDumpsters,
  VoxelHideProps,
  VoxelStreetlamps,
  VoxelTractors,
} from './environment/InteractiveProps';
import { CollectibleFlags } from './environment/CollectibleFlags';
import { PowerupBurstEvent, PowerupPickups } from './environment/PowerupPickups';
import {
  CATCH_IMPACT_POOL_SIZE,
  CatchImpactEffect,
  CatchImpactState,
} from './environment/CatchImpactEffect';
import { Building } from './buildings/Building';
import { sharedWindowTimeUniform } from '../utils/geometryBatch';
import { CollisionDebug, VisionPointsDebug, AIDebugVisualizer } from './debug/SceneDebuggers';
import { SoundDirectionIndicator } from './SoundDirectionIndicator';
import {
  MovementAudioTracker,
  advanceMovementAudioTracker,
  createMovementAudioTracker,
  resolveSurfaceKind,
  soundEffects,
} from '../utils/soundEffects';
import { computeResponsiveGameplayZoom } from '../utils/viewport';

interface GeneratedMapData {
  objects: VoxelObject[];
  collisionGrid: SpatialHashGrid;
  bGrid: number[][];
  wGrid: number[][];
  sGrid: number[][];
  tGrid: number[][];
  spawnPos: THREE.Vector3;
  ladderZones: LadderZone[];
  riverOrientation: number;
  riverFlow: number;
  worldSize: number;
}

declare global {
  interface Window {
    __PARKUBES_MAP_DATA?: GeneratedMapData;
    __PARKUBES_PLAYER_POS?: React.MutableRefObject<THREE.Vector3>;
    __PARKUBES_AI_POS?: React.MutableRefObject<THREE.Vector3>;
    __PARKUBES_AI_PATH?: React.MutableRefObject<AIWaypoint[]>;
    __PARKUBES_AI_PATH_INDEX?: React.MutableRefObject<number>;
    __PARKUBES_AI_LAST_KNOWN?: React.MutableRefObject<THREE.Vector3>;
    __PARKUBES_AI_HAS_LAST_KNOWN?: React.MutableRefObject<boolean>;
    __PARKUBES_AI_HIDING_SPOT?: React.MutableRefObject<THREE.Vector3>;
    __PARKUBES_NAV_GRAPH?: NavigationGraph;
  }
}

interface VoxelSeekProps {
  status: GameStatus;
  mode: GameMode;
  match: MatchState;
  settings: GameSettings;
  onRoundEnd: (
    playerWon: boolean,
    playerStats?: MatchPlayerStats,
    roundScoreDeltas?: Record<string, number>,
  ) => void;
  onPrepComplete: () => void;
  prepIntroRef?: React.MutableRefObject<boolean>;
  onFlagsChange?: (collected: number, required: number) => void;
  onReplayActiveChange?: (state: {
    phase: 'none' | 'freeze' | 'rewind' | 'replay';
    playerWon: boolean;
  }) => void;
  fullReplayCtrlRef?: React.MutableRefObject<FullReplayController>;
  debugMode?: boolean;
  godMode?: boolean;
  freeCamera?: boolean;
  showGrid?: boolean;
  showCollision?: boolean;
  showWireframe?: boolean;
  showOcclusion?: boolean;
  showAIPath?: boolean;
  alwaysShowAI?: boolean;
  addDestinationMode?: boolean;
  isEditing?: boolean;
  mapId: number;
  roundSessionId?: number;
  externalMatchStatsRef?: React.MutableRefObject<MatchPlayerStats>;
  onActivePowerupsChange?: (items: ActivePowerupHudItem[]) => void;
  onPowerupToast?: (message: string | null) => void;
  onAiCatchProgress?: (progress: { caught: number; total: number } | null) => void;
  onDangerPulseChange?: (pulse: number) => void;
}

function triggerImpactPoolBurst(
  pool: CatchImpactState[],
  x: number,
  y: number,
  z: number,
  isPlayerCatcher: boolean,
  color?: string,
): void {
  let slot = pool.find((s) => !s.active);
  if (!slot) {
    slot = pool[0];
    for (let i = 1; i < pool.length; i++) {
      if (pool[i].elapsed > slot.elapsed) slot = pool[i];
    }
  }
  slot.active = true;
  slot.elapsed = 0;
  slot.x = x;
  slot.y = y;
  slot.z = z;
  slot.isPlayerCatcher = isPlayerCatcher;
  slot.color = color;
}

// Reusable scratch vectors for camera and occlusion ray checks
const IDLE_CAM_TARGET = new THREE.Vector3(0, 0, 0);
const IDLE_CAM_POS = new THREE.Vector3(100, 100, 100);
const scratchOverviewCam = new THREE.OrthographicCamera();
scratchOverviewCam.position.copy(IDLE_CAM_POS);
scratchOverviewCam.lookAt(IDLE_CAM_TARGET);
scratchOverviewCam.updateMatrixWorld(true);
const IDLE_CAM_UP = new THREE.Vector3()
  .setFromMatrixColumn(scratchOverviewCam.matrixWorld, 1)
  .normalize();
const scratchOverviewCorner = new THREE.Vector3();
const scratchFollowTarget = new THREE.Vector3();
const scratchOccHead = new THREE.Vector3();
const scratchOccToPlayer = new THREE.Vector3();
const scratchOccPerp = new THREE.Vector3();
const scratchOccVelProj = new THREE.Vector3();
const scratchOccTargets = Array.from({ length: 24 }, () => new THREE.Vector3());
const scratchXRayCamFwd = new THREE.Vector3();
const STREET_VISION_DIRS: readonly [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const STREET_VISION_DISTS: readonly number[] = [4.5, 9.0, 13.5, 18.0];
const dummyKeysRef = { current: {} };

const doorScratchVec = new THREE.Vector3();

const oppositeQuadrant = (q: number): 1 | 2 | 3 | 4 => {
  switch (q) {
    case 1:
      return 3;
    case 2:
      return 4;
    case 3:
      return 1;
    case 4:
      return 2;
    default:
      return 3;
  }
};

export const VoxelSeek: React.FC<VoxelSeekProps> = React.memo(
  (props) => {
    const {
      status,
      settings,
      onPrepComplete,
      prepIntroRef,
      onFlagsChange,
      onReplayActiveChange,
      fullReplayCtrlRef,
      externalMatchStatsRef,
      onActivePowerupsChange,
      onPowerupToast,
      onAiCatchProgress,
      onDangerPulseChange,
      freeCamera = false,
      showGrid,
      showCollision,
      showWireframe,
      showOcclusion,
      showAIPath,
      alwaysShowAI = false,
      addDestinationMode = false,
      mapId,
      roundSessionId = 0,
    } = props;
    const activeAiCount =
      props.mode === GameMode.HIDE_AND_SEEK ? clampAiCount(settings.aiCount) : 1;
    const { camera, controls, size, gl } = useThree();
    const viewportSizeRef = useRef({ width: size.width, height: size.height });
    viewportSizeRef.current.width = size.width;
    viewportSizeRef.current.height = size.height;
    const keys = useControls();

    const settingsRef = useRef(settings);
    settingsRef.current = settings;

    const [aiEmoji, setAiEmoji] = useState('');
    const aiEmojiRef = useRef('');
    const [flags, setFlags] = useState<FlagObjective[]>([]);
    const flagsRef = useRef<FlagObjective[]>([]);

    // Player Physics Refs
    const playerPos = useRef(new THREE.Vector3(0, 0, 0));
    const playerVel = useRef(new THREE.Vector3(0, 0, 0));
    const playerLastDir = useRef(new THREE.Vector2(0, 1));
    const isGrounded = useRef(false);
    const isCharging = useRef(false);
    const isRolling = useRef(false);
    const stamina = useRef(100);
    const stunTimer = useRef(0);
    const jumpDelayTimer = useRef(0);
    const airTimeHighPoint = useRef(0);
    const jumpPressedPrev = useRef(false);
    const rollTimer = useRef(0);
    const jumpBufferTimer = useRef(0);
    const stumbleTimer = useRef(0);
    const stumbleVelocity = useRef(new THREE.Vector3(0, 0, 0));
    const landingAnimTimer = useRef(0);
    const lastFallDist = useRef(0);
    const prevPlayerPos = useRef(new THREE.Vector3(0, 0, 0));
    const smoothedMoveSpeed = useRef(0);
    const playerLadderState = useRef<LadderState>({
      isClimbing: false,
      isLadderSliding: false,
      isLadderHanging: false,
      isLadderMounting: false,
      ladderMountTimer: 0,
      isWallClimbing: false,
      wallClimbProgress: 0,
      wallClimbDir: new THREE.Vector2(0, 0),
    });

    const roundEndedRef = useRef(false);
    interface ReplayFrame {
      t: number;
      px: number;
      py: number;
      pz: number;
      pRotY: number;
      pVisual: Partial<VisualState>;
      pStamina: number;
      pStunTimer: number;
      pRollTimer: number;
      ax: number;
      ay: number;
      az: number;
      aRotY: number;
      aVisual: Partial<VisualState>;
      aStamina: number;
      aStunTimer: number;
      aRollTimer: number;
      collectedFlagsMask: number;
      litBuildingId?: string | null;
      homeownerAnger?: number;
      playerInside?: boolean;
      aiInside?: boolean;
      aiEmoji?: string;
      ais?: Array<{
        x: number;
        y: number;
        z: number;
        rotY: number;
        caught: boolean;
        inside: boolean;
        emoji: string;
        stamina: number;
        stunTimer: number;
        rollTimer: number;
        visual: Partial<VisualState>;
      }>;
    }
    const [isFullReplayUI, setIsFullReplayUI] = useState(false);
    const prevFullReplayUIRef = useRef(false);
    const replayBufferRef = useRef<ReplayFrame[]>([]);
    const roundReplaysRef = useRef<
      Map<
        number,
        {
          frames: ReplayFrame[];
          flags: FlagObjective[];
          isPlayerCatcher: boolean;
          playerWon: boolean;
        }
      >
    >(new Map());
    const lastRoundPlayerWonRef = useRef<boolean | null>(null);
    const lastProcessedAssistRoundKeyRef = useRef('');
    const lastMatchWinnerRef = useRef<MatchWinner | null>(null);
    const aiAssistRef = useRef(0);
    const [replayDisplayFlags, setReplayDisplayFlags] = useState<FlagObjective[] | null>(null);
    const activeReplayFlagsRoundRef = useRef<number | null>(null);
    const replaySampleAccRef = useRef(0);
    const replayClockRef = useRef(0);
    const catchSeqRef = useRef<{
      active: boolean;
      phase: 'freeze' | 'rewind' | 'replay';
      elapsed: number;
      replayTime: number;
      holdElapsed: number;
      playerWon: boolean;
      catchMidX: number;
      catchMidY: number;
      catchMidZ: number;
      startZoom: number;
      frames: ReplayFrame[];
    }>({
      active: false,
      phase: 'freeze',
      elapsed: 0,
      replayTime: 0,
      holdElapsed: 0,
      playerWon: false,
      catchMidX: 0,
      catchMidY: 0,
      catchMidZ: 0,
      startZoom: 18,
      frames: [],
    });
    const catchImpactRef = useRef<CatchImpactState>({
      active: false,
      elapsed: 0,
      x: 0,
      y: 0,
      z: 0,
      isPlayerCatcher: false,
    });
    const replayZoomBiasRef = useRef(1.0);
    const lastAutoReplayZoomRef = useRef<number | null>(null);
    const isReplayActiveRef = useRef(false);
    const replayFlagsMaskRef = useRef<number | null>(null);
    const prevReplayFlagsMaskRef = useRef<number | null>(null);
    const lastSpawnedKeyRef = useRef('');
    const prevCameraZoomRef = useRef(settings.cameraZoom);
    const overviewZoomRef = useRef(10);
    const idleZoomRef = useRef(10);
    const idleCamTargetRef = useRef(IDLE_CAM_TARGET.clone());
    const idleCamPosRef = useRef(IDLE_CAM_POS.clone());
    const menuMapFrame = useGameStore((state) => state.menuMapFrame);
    const menuMapFrameRef = useRef(menuMapFrame);
    menuMapFrameRef.current = menuMapFrame;
    const prepZoomAnimRef = useRef({
      active: false,
      elapsed: 0,
      delay: 2.0,
      duration: 2.8,
      startZoom: 10,
    });

    // AI Physics & Navigation Refs
    const aiPos = useRef(new THREE.Vector3(0, 0, 0));
    const aiVel = useRef(new THREE.Vector3(0, 0, 0));
    const aiLastDir = useRef(new THREE.Vector2(0, 1));
    const aiIsGrounded = useRef(false);
    const aiIsCharging = useRef(false);
    const aiIsRolling = useRef(false);
    const aiStamina = useRef(100);
    const aiIsExhausted = useRef(false);
    const aiStunTimer = useRef(0);
    const aiJumpDelayTimer = useRef(0);
    const aiAirTimeHighPoint = useRef(0);
    const aiJumpPressedPrev = useRef(false);
    const aiRollTimer = useRef(0);
    const aiJumpBufferTimer = useRef(0);
    const aiStumbleTimer = useRef(0);
    const aiStumbleVelocity = useRef(new THREE.Vector3(0, 0, 0));
    const aiLandingAnimTimer = useRef(0);
    const aiLastFallDist = useRef(0);
    const aiPrevPos = useRef(new THREE.Vector3(0, 0, 0));
    const aiSmoothedMoveSpeed = useRef(0);
    const aiStuckTimer = useRef(0);
    const aiWaypointTimer = useRef(0);
    const aiLateralDetourDir = useRef(new THREE.Vector3(0, 0, 0));
    const aiLateralDetourTimer = useRef(0);
    const aiLongStuckTimer = useRef(0);
    const aiLongStuckPos = useRef(new THREE.Vector3(0, 0, 0));
    const aiLastProgressPos = useRef(new THREE.Vector3(0, 0, 0));
    const aiLastRouteSig = useRef<string>('');
    const aiRouteRepeatCount = useRef<number>(0);
    const aiAvoidNodeIds = useRef<Set<string>>(new Set());
    const aiSearchLookTimer = useRef(0);
    const aiWhiskerCenterHit = useRef<WhiskerHit | null>(null);
    const aiWhiskerLeftHit = useRef<WhiskerHit | null>(null);
    const aiWhiskerRightHit = useRef<WhiskerHit | null>(null);
    const aiWhiskerCenterDir = useRef(new THREE.Vector3(0, 0, 1));
    const aiWhiskerLeftDir = useRef(new THREE.Vector3(0, 0, 1));
    const aiWhiskerRightDir = useRef(new THREE.Vector3(0, 0, 1));
    const aiWhiskerCenterLen = useRef(2.5);
    const aiWhiskerSideLen = useRef(1.5);

    const aiLadderState = useRef<LadderState>({
      isClimbing: false,
      isLadderSliding: false,
      isLadderHanging: false,
      isLadderMounting: false,
      ladderMountTimer: 0,
      isWallClimbing: false,
      wallClimbProgress: 0,
      wallClimbDir: new THREE.Vector2(0, 0),
    });
    const aiLadderStuckTimer = useRef(0);
    const aiPrevLadderY = useRef(0);

    const aiCharacterGroup = useRef<THREE.Group>(null!);
    const aiStaminaGroup = useRef<HTMLDivElement>(null!);
    const aiStaminaFill = useRef<HTMLDivElement>(null!);

    const aiHidingSpot = useRef(new THREE.Vector3(0, 0, 0));
    const aiTargetPosRef = useRef(new THREE.Vector3(0, 0, 0));
    const aiLastKnownPlayerPos = useRef(new THREE.Vector3(0, 0, 0));
    const aiPlayerLastVel = useRef(new THREE.Vector3(0, 0, 0));
    const aiLastKnownPlayerDir = useRef(new THREE.Vector3(0, 0, 0));
    const aiHasLastKnownPlayerPos = useRef(false);
    const aiHeardEmojiTimer = useRef(0);
    const aiLocalSearchCount = useRef(0);
    const aiSearchedSpotIds = useRef<Set<string>>(new Set());
    const aiWanderTarget = useRef(new THREE.Vector3(0, 0, 0));
    const aiFleeTimer = useRef(0);
    const aiWanderTargetTimer = useRef(0);
    const aiVisitedQuadrants = useRef<Set<number>>(new Set());
    const aiSearchTimer = useRef(0);
    const aiWasPursuingPlayer = useRef(false);
    const playerLookAtTarget = useRef<THREE.Vector3 | null>(null);
    const playerStreetGlanceRef = useRef<{
      active: boolean;
      timer: number;
      target: THREE.Vector3;
      lastSide: -1 | 0 | 1;
      lastSwitchTime: number;
      prevFwdX: number;
      prevFwdZ: number;
    }>({
      active: false,
      timer: 0,
      target: new THREE.Vector3(),
      lastSide: -1,
      lastSwitchTime: -99,
      prevFwdX: 0,
      prevFwdZ: 1,
    });
    const playerCheckedStreetsRef = useRef<Map<string, number>>(new Map());
    const streetGlanceClockRef = useRef(0);
    const aiLookAtTarget = useRef<THREE.Vector3 | null>(null);
    const aiNoiseLevelRef = useRef(0);
    const playerSeesAiRef = useRef(false);
    const playerStillTimer = useRef(0);
    const aiStillTimer = useRef(0);
    const isCustomDestination = useRef(false);

    const aiPath = useRef<AIWaypoint[]>([]);
    const aiPathIndex = useRef<number>(0);
    const aiPathRecalcTimer = useRef<number>(0);
    const aiLastPathTarget = useRef<THREE.Vector3>(new THREE.Vector3(Infinity, Infinity, Infinity));

    const aiVisualStateRef = useRef<Partial<VisualState>>({
      isCharging: false,
      isRolling: false,
      isGrounded: true,
      isRunning: false,
      isMoving: false,
      moveSpeed: 0,
      isStumbling: false,
      stunned: false,
      landingFactor: 0,
      currentSurface: 0,
      fallDistance: 0,
      justLanded: false,
      isHiding: false,
      isClimbing: false,
      isLadderSliding: false,
      isNearLadder: false,
      isLadderHanging: false,
      isLadderMounting: false,
      ladderFaceAngle: 0,
      isWallClimbing: false,
      wallClimbProgress: 0,
    });

    const aiContext = useMemo<AIContext>(
      () => ({
        pos: aiPos,
        vel: aiVel,
        lastDir: aiLastDir,
        isGrounded: aiIsGrounded,
        isCharging: aiIsCharging,
        isRolling: aiIsRolling,
        stamina: aiStamina,
        isExhausted: aiIsExhausted,
        stunTimer: aiStunTimer,
        jumpDelayTimer: aiJumpDelayTimer,
        airTimeHighPoint: aiAirTimeHighPoint,
        jumpPressedPrev: aiJumpPressedPrev,
        rollTimer: aiRollTimer,
        jumpBufferTimer: aiJumpBufferTimer,
        stumbleTimer: aiStumbleTimer,
        stumbleVelocity: aiStumbleVelocity,
        landingAnimTimer: aiLandingAnimTimer,
        lastFallDist: aiLastFallDist,
        prevPos: aiPrevPos,
        smoothedMoveSpeed: aiSmoothedMoveSpeed,
        ladderState: aiLadderState,
        noiseLevelRef: aiNoiseLevelRef,
        path: aiPath,
        pathIndex: aiPathIndex,
        pathRecalcTimer: aiPathRecalcTimer,
        lastPathTarget: aiLastPathTarget,
        hidingSpot: aiHidingSpot,
        targetPosRef: aiTargetPosRef,
        lastKnownPlayerPos: aiLastKnownPlayerPos,
        playerLastVel: aiPlayerLastVel,
        lastKnownPlayerDir: aiLastKnownPlayerDir,
        hasLastKnownPlayerPos: aiHasLastKnownPlayerPos,
        heardEmojiTimer: aiHeardEmojiTimer,
        localSearchCount: aiLocalSearchCount,
        searchedSpotIds: aiSearchedSpotIds,
        wanderTarget: aiWanderTarget,
        wanderTargetTimer: aiWanderTargetTimer,
        visitedQuadrants: aiVisitedQuadrants,
        searchTimer: aiSearchTimer,
        fleeTimer: aiFleeTimer,
        wasPursuingPlayer: aiWasPursuingPlayer,
        isCustomDestination,
        stillTimer: aiStillTimer,
        searchLookTimer: aiSearchLookTimer,
        stuckTimer: aiStuckTimer,
        waypointTimer: aiWaypointTimer,
        lateralDetourDir: aiLateralDetourDir,
        lateralDetourTimer: aiLateralDetourTimer,
        longStuckTimer: aiLongStuckTimer,
        longStuckPos: aiLongStuckPos,
        lastProgressPos: aiLastProgressPos,
        lastRouteSig: aiLastRouteSig,
        routeRepeatCount: aiRouteRepeatCount,
        avoidNodeIds: aiAvoidNodeIds,
        ladderStuckTimer: aiLadderStuckTimer,
        prevLadderY: aiPrevLadderY,
        whiskerCenterHit: aiWhiskerCenterHit,
        whiskerLeftHit: aiWhiskerLeftHit,
        whiskerRightHit: aiWhiskerRightHit,
        whiskerCenterDir: aiWhiskerCenterDir,
        whiskerLeftDir: aiWhiskerLeftDir,
        whiskerRightDir: aiWhiskerRightDir,
        whiskerCenterLen: aiWhiskerCenterLen,
        whiskerSideLen: aiWhiskerSideLen,
        visualStateRef: aiVisualStateRef,
        lookAtTarget: aiLookAtTarget,
        emojiRef: aiEmojiRef,
      }),
      [],
    );

    const occludedBuildingIdsRef = useRef<Set<string>>(new Set());
    const prevOccludedBuildingIdsRef = useRef<Set<string>>(new Set());
    const standingBuildingIdsRef = useRef<Set<string>>(new Set());
    const buildingsGroupRef = useRef<THREE.Group>(null);
    const characterGroup = useRef<THREE.Group>(null!);
    const staminaGroup = useRef<HTMLDivElement>(null!);
    const staminaFill = useRef<HTMLDivElement>(null!);

    const [mapData, setMapData] = useState<GeneratedMapData | null>(null);

    const visualStateRef = useRef<Partial<VisualState>>({
      isCharging: false,
      isRolling: false,
      isGrounded: true,
      isRunning: false,
      isMoving: false,
      moveSpeed: 0,
      isStumbling: false,
      stunned: false,
      landingFactor: 0,
      currentSurface: 0,
      fallDistance: 0,
      justLanded: false,
      isHiding: false,
      isClimbing: false,
      isLadderSliding: false,
      isNearLadder: false,
      isLadderHanging: false,
      isLadderMounting: false,
      ladderFaceAngle: 0,
      isWallClimbing: false,
      wallClimbProgress: 0,
    });

    const playerAudioTrackerRef = useRef<MovementAudioTracker>(createMovementAudioTracker());
    const aiAudioTrackerRef = useRef<MovementAudioTracker>(createMovementAudioTracker());
    const audioCamRightRef = useRef(new THREE.Vector3(1, 0, 0));

    // Precompute flat [x, z] pairs for water cells so river ambience distance is zero-GC
    const riverPoints = useMemo(() => {
      if (!mapData) return new Float32Array(0);
      const coords: number[] = [];
      const wGrid = mapData.wGrid;
      const size = settings.worldSize;
      const half = size / 2;
      for (let gx = 0; gx < size; gx++) {
        const row = wGrid[gx];
        if (!row) continue;
        for (let gz = 0; gz < size; gz++) {
          if (row[gz] === 1) {
            coords.push(gx - half + 0.5, gz - half + 0.5);
          }
        }
      }
      return new Float32Array(coords);
    }, [mapData, settings.worldSize]);

    useEffect(() => {
      return () => {
        soundEffects.updateRiverAmbience({ active: false, distance: 999, flow: 0, pan: 0 });
        soundEffects.stopCarAlarms();
      };
    }, []);

    const litBuildingIdRef = useRef<string | null>(null);
    const prevReplayLitBuildingIdRef = useRef<string | null>(null);
    const syncLitBuildingId = React.useCallback((id: string | null) => {
      litBuildingIdRef.current = id;
    }, []);
    const playerDoorStateRef = useRef<{
      phase:
        | 'outside'
        | 'entering'
        | 'chimney-entering'
        | 'prop-entering'
        | 'prop-hiding'
        | 'prop-exiting'
        | 'inside'
        | 'exiting'
        | 'evicting';
      buildingId: string | null;
      door: BuildingDoorInfo | null;
      chimney: BuildingChimneyInfo | null;
      hideProp: HidePropInfo | null;
      chimneyStartX: number;
      chimneyStartZ: number;
      chimneyMidPuffSent: boolean;
      propStartX: number;
      propStartY: number;
      propStartZ: number;
      propExitX: number;
      propExitZ: number;
      propExitDirX: number;
      propExitDirZ: number;
      propLidYaw: number;
      propExitStartLidYaw: number;
      propExitTargetLidYaw: number;
      binSpottedByAi: boolean;
      timer: number;
      enteredDoorIndex: number;
    }>({
      phase: 'outside',
      buildingId: null,
      door: null,
      chimney: null,
      hideProp: null,
      chimneyStartX: 0,
      chimneyStartZ: 0,
      chimneyMidPuffSent: false,
      propStartX: 0,
      propStartY: 0,
      propStartZ: 0,
      propExitX: 0,
      propExitZ: 0,
      propExitDirX: 0,
      propExitDirZ: 0,
      propLidYaw: 0,
      propExitStartLidYaw: 0,
      propExitTargetLidYaw: 0,
      binSpottedByAi: false,
      timer: 0,
      enteredDoorIndex: 0,
    });
    const aiDoorStateRef = useRef<{
      phase: 'outside' | 'entering' | 'inside' | 'exiting';
      buildingId: string | null;
      door: BuildingDoorInfo | null;
      exitDoor: BuildingDoorInfo | null;
      timer: number;
      holdDuration: number;
      cooldown: number;
      evicted: boolean;
    }>({
      phase: 'outside',
      buildingId: null,
      door: null,
      exitDoor: null,
      timer: 0,
      holdDuration: 0.25,
      cooldown: 0,
      evicted: false,
    });
    const activeDoorAnimRef = useRef<ActiveDoorAnimation | null>(null);
    const activeBinLidRef = useRef<ActiveBinLidState | null>(null);
    const selectedExitDoorRef = useRef<BuildingDoorInfo | null>(null);
    const doorJumpLockRef = useRef(false);
    const lastPlayerHouseExitRef = useRef<{
      buildingId: string;
      door: BuildingDoorInfo;
      clock: number;
    } | null>(null);
    const homeownerGrumbleTimerRef = useRef(0);
    const homeownerStateByBuildingRef = useRef<Map<string, HomeownerBuildingState>>(new Map());
    const homeownerAngerRef = useRef(0);
    const homeownerPulseRef = useRef({ seq: 0, anger: 0, doorIndex: 0 });
    const chimneyPuffPulseRef = useRef({ seq: 0, x: 0, y: 0, z: 0 });
    const activeCarAlarmsRef = useRef<Map<string, number>>(new Map());
    const carAlarmCooldownRef = useRef<Map<string, number>>(new Map());
    const internalMatchStatsRef = useRef<MatchPlayerStats>(createEmptyMatchPlayerStats());
    const matchStatsRef = externalMatchStatsRef ?? internalMatchStatsRef;
    const wasClimbingPoleRef = useRef(false);
    const aiPerceivedPosScratchRef = useRef(new THREE.Vector3());
    const activeLadderPosRef = useRef<{ x: number; z: number } | null>(null);
    const playerXRayActiveRef = useRef(false);
    const aiXRayActiveRef = useRef(false);

    // Multi-AI pre-allocated squad pool (Slot 0 wraps legacy primary refs; zero dynamic hooks)
    const [extraAiEmojis, setExtraAiEmojis] = useState<[string, string, string]>(['', '', '']);
    const extraAiEmojisRef = useRef<[string, string, string]>(['', '', '']);
    const primaryPowerupsRef = useRef(createEmptyPowerupState());
    const primaryCaughtRef = useRef(false);
    const primaryCaughtAnimRef = useRef(0);
    const primaryBinSpottedRef = useRef(false);
    const slot0 = useMemo<AISlot>(
      () => ({
        index: 0,
        color: '#ef4444',
        label: 'IA 1',
        context: aiContext,
        doorState: aiDoorStateRef.current,
        audioTracker: aiAudioTrackerRef.current,
        powerups: primaryPowerupsRef.current,
        characterGroupRef: aiCharacterGroup,
        staminaGroupRef: aiStaminaGroup,
        staminaFillRef: aiStaminaFill,
        xrayActiveRef: aiXRayActiveRef,
        playerSeesRef: playerSeesAiRef,
        caught: false,
        caughtAnimTimer: 0,
        binSpottedPlayer: false,
        fallLookTarget: new THREE.Vector3(),
        outDir: new THREE.Vector3(0, 0, 1),
        radarPulseTimer: 0,
      }),
      [aiContext],
    );
    const extraAiSlots = useMemo<AISlot[]>(
      () => [createAISlot(1), createAISlot(2), createAISlot(3)],
      [],
    );
    const aiSlots = useMemo<AISlot[]>(() => [slot0, ...extraAiSlots], [slot0, extraAiSlots]);
    const aiSlotsRef = useRef<AISlot[]>(aiSlots);
    aiSlotsRef.current = aiSlots;

    // Powerups state & refs
    const playerPowerupsRef = useRef(createEmptyPowerupState());
    const powerupsRef = useRef<PowerupPickup[]>([]);
    const usedPowerupSpotsRef = useRef<Set<string>>(new Set());
    const roundScoringRef = useRef<{
      elapsedSec: number;
      roundDuration: number;
      playerCaughtAt: number | null;
      aiCaughtAt: (number | null)[];
      seekerCatchPoints: number;
      aiFlagSets: Set<string>[];
      aiSavedCount: number;
      pendingDeltas?: Record<string, number>;
    }>({
      elapsedSec: 0,
      roundDuration: 30,
      playerCaughtAt: null,
      aiCaughtAt: [null, null, null, null],
      seekerCatchPoints: 0,
      aiFlagSets: [new Set(), new Set(), new Set(), new Set()],
      aiSavedCount: 0,
      pendingDeltas: undefined,
    });
    const aiTargetScratchRef = useRef(new THREE.Vector3());
    const buildMultiAiRoundDeltas = (
      seekerId: ParticipantId,
      activeCount: number,
    ): Record<string, number> => {
      const rs = roundScoringRef.current;
      const deltas: Record<string, number> = {};
      deltas.player =
        seekerId === 'player'
          ? rs.seekerCatchPoints
          : computeHiderSurvivalPoints(rs.playerCaughtAt ?? rs.elapsedSec);
      for (let i = 0; i < activeCount; i++) {
        const id: ParticipantId = `ai-${i}`;
        deltas[id] =
          seekerId === id
            ? rs.seekerCatchPoints
            : computeHiderSurvivalPoints(rs.aiCaughtAt[i] ?? rs.elapsedSec);
      }
      return deltas;
    };
    const [powerupList, setPowerupList] = useState<PowerupPickup[]>([]);
    const powerupBurstEventRef = useRef<PowerupBurstEvent>({
      seq: 0,
      x: 0,
      y: 0,
      z: 0,
      color: '#facc15',
    });
    const playerRadarPulseTimerRef = useRef(0);
    const powerupHudSyncTimerRef = useRef(0);
    const lastPowerupHudSigRef = useRef('');
    const dangerPulseSyncTimerRef = useRef(0);
    const lastDangerPulseRef = useRef(0);

    // Multi-AI environment & VFX pools
    const wheatAiPositionsRef = useRef<THREE.Vector4[]>([
      new THREE.Vector4(9999, 0, 9999, 0),
      new THREE.Vector4(9999, 0, 9999, 0),
      new THREE.Vector4(9999, 0, 9999, 0),
      new THREE.Vector4(9999, 0, 9999, 0),
    ]);
    const litBuildingIdsRef = useRef<Set<string>>(new Set());
    const activeDoorAnimsRef = useRef<ActiveDoorAnimation[]>([]);
    const catchImpactPoolRef = useRef<CatchImpactState[]>(
      Array.from({ length: CATCH_IMPACT_POOL_SIZE }, () => ({
        active: false,
        elapsed: 0,
        x: 0,
        y: 0,
        z: 0,
        isPlayerCatcher: false,
      })),
    );
    const alliedPositionsScratchRef = useRef<THREE.Vector3[]>([]);
    const nearbyPowerupsScratchRef = useRef<
      Array<{ x: number; y: number; z: number; type: PowerupType }>
    >([]);
    const catchMidAiPosRef = useRef(new THREE.Vector3());

    const buildingDoorsIndex = useMemo(() => {
      if (!mapData) {
        return {
          allDoors: [] as BuildingDoorInfo[],
          doorsByBuilding: new Map<string, BuildingDoorInfo[]>(),
        };
      }
      return extractBuildingDoors(mapData.objects);
    }, [mapData]);

    const buildingChimneys = useMemo(() => {
      if (!mapData) return [] as BuildingChimneyInfo[];
      return extractBuildingChimneys(mapData.objects);
    }, [mapData]);

    const buildingCars = useMemo(
      () => (mapData ? extractCarProps(mapData.objects) : []),
      [mapData],
    );

    const buildingHideProps = useMemo(
      () => (mapData ? extractHideProps(mapData.objects) : []),
      [mapData],
    );

    const resetPlayerState = React.useCallback(
      (spawn: THREE.Vector3, aiInitialVisible = true, clearHomeownerAnger = true) => {
        playerPos.current.copy(spawn);
        prevPlayerPos.current.copy(spawn);
        playerVel.current.set(0, 0, 0);
        isGrounded.current = true;
        isCharging.current = false;
        isRolling.current = false;
        airTimeHighPoint.current = spawn.y;
        stamina.current = 100;
        stunTimer.current = 0;
        jumpDelayTimer.current = 0;
        jumpPressedPrev.current = false;
        rollTimer.current = 0;
        jumpBufferTimer.current = 0;
        stumbleTimer.current = 0;
        stumbleVelocity.current.set(0, 0, 0);
        landingAnimTimer.current = 0;
        lastFallDist.current = 0;
        smoothedMoveSpeed.current = 0;
        playerStillTimer.current = 0;
        playerLookAtTarget.current = null;
        playerStreetGlanceRef.current.active = false;
        playerStreetGlanceRef.current.timer = 0;
        playerCheckedStreetsRef.current.clear();
        playerAudioTrackerRef.current = createMovementAudioTracker();
        aiAudioTrackerRef.current = createMovementAudioTracker();
        visualStateRef.current.roundOutcome = null;
        visualStateRef.current.isEnteringChimney = false;
        visualStateRef.current.isInHideProp = false;
        visualStateRef.current.hidePropCrouch = 0;
        visualStateRef.current.hidePropTiltX = 0;
        aiVisualStateRef.current.roundOutcome = null;
        if (characterGroup.current) {
          characterGroup.current.scale.set(1, 1, 1);
        }

        playerDoorStateRef.current = {
          phase: 'outside',
          buildingId: null,
          door: null,
          chimney: null,
          hideProp: null,
          chimneyStartX: 0,
          chimneyStartZ: 0,
          chimneyMidPuffSent: false,
          propStartX: 0,
          propStartY: 0,
          propStartZ: 0,
          propExitX: 0,
          propExitZ: 0,
          propExitDirX: 0,
          propExitDirZ: 0,
          propLidYaw: 0,
          propExitStartLidYaw: 0,
          propExitTargetLidYaw: 0,
          binSpottedByAi: false,
          timer: 0,
          enteredDoorIndex: 0,
        };
        aiDoorStateRef.current = {
          phase: 'outside',
          buildingId: null,
          door: null,
          exitDoor: null,
          timer: 0,
          holdDuration: 0.25,
          cooldown: 0,
          evicted: false,
        };
        activeDoorAnimRef.current = null;
        activeBinLidRef.current = null;
        selectedExitDoorRef.current = null;
        doorJumpLockRef.current = false;
        lastPlayerHouseExitRef.current = null;
        activeCarAlarmsRef.current.clear();
        carAlarmCooldownRef.current.clear();
        soundEffects.stopCarAlarms();
        playerXRayActiveRef.current = false;
        aiXRayActiveRef.current = false;
        wasClimbingPoleRef.current = false;
        if (clearHomeownerAnger) {
          homeownerStateByBuildingRef.current.clear();
          matchStatsRef.current = createEmptyMatchPlayerStats();
        }
        homeownerAngerRef.current = 0;
        homeownerGrumbleTimerRef.current = 0;
        syncLitBuildingId(null);
        if (characterGroup.current) {
          characterGroup.current.visible = true;
        }
        if (aiCharacterGroup.current) {
          aiCharacterGroup.current.visible = aiInitialVisible;
        }

        playerLadderState.current.isClimbing = false;
        playerLadderState.current.isLadderSliding = false;
        playerLadderState.current.isLadderHanging = false;
        playerLadderState.current.isLadderMounting = false;
        playerLadderState.current.ladderMountTimer = 0;
        playerLadderState.current.isWallClimbing = false;
        playerLadderState.current.wallClimbProgress = 0;
        playerLadderState.current.wallClimbDir.set(0, 0);

        resetPlayerPhysicsTracking(spawn);
        resetPowerupState(playerPowerupsRef.current);
        writeActivePowerupsToVisual(
          playerPowerupsRef.current,
          (visualStateRef.current.activePowerups ??= {}),
        );
        visualStateRef.current.ghostAlpha = 1.0;
        visualStateRef.current.isCaught = false;
        visualStateRef.current.isCushionBouncing = false;
        visualStateRef.current.velY = 0;
        playerRadarPulseTimerRef.current = 0;
        powerupHudSyncTimerRef.current = 0;
        lastPowerupHudSigRef.current = '';
        dangerPulseSyncTimerRef.current = 0;
        lastDangerPulseRef.current = 0;
        onActivePowerupsChange?.([]);
        onDangerPulseChange?.(0);
        onPowerupToast?.(null);

        primaryCaughtRef.current = false;
        primaryCaughtAnimRef.current = 0;
        primaryBinSpottedRef.current = false;
        litBuildingIdsRef.current.clear();
        activeDoorAnimsRef.current = [];
        for (let si = 0; si < MAX_AI_COUNT; si++) {
          const sl = aiSlotsRef.current[si];
          if (!sl) continue;
          resetPowerupState(sl.powerups);
          sl.caught = false;
          sl.caughtAnimTimer = 0;
          sl.binSpottedPlayer = false;
          sl.radarPulseTimer = 0;
          sl.audioTracker = createMovementAudioTracker();
          sl.doorState = createEmptyAIDoorState();
          sl.context.visualStateRef.current.roundOutcome = null;
          sl.context.visualStateRef.current.isCaught = false;
          sl.context.visualStateRef.current.ghostAlpha = 1.0;
          sl.context.visualStateRef.current.velY = 0;
          writeActivePowerupsToVisual(
            sl.powerups,
            (sl.context.visualStateRef.current.activePowerups ??= {}),
          );
          if (sl.characterGroupRef.current) {
            sl.characterGroupRef.current.scale.set(1, 1, 1);
            if (si > 0) sl.characterGroupRef.current.visible = false;
          }
          wheatAiPositionsRef.current[si].set(9999, 0, 9999, 0);
        }
        extraAiEmojisRef.current = ['', '', ''];
        setExtraAiEmojis(['', '', '']);
      },
      [syncLitBuildingId, onActivePowerupsChange, onDangerPulseChange, onPowerupToast, matchStatsRef],
    );

    // Initialization & Map Regeneration (ONLY when map-generation settings or mapId change)
    useEffect(() => {
      const timeout = setTimeout(() => {
        const spawn = new THREE.Vector2(0, 0);
        const data = generateCityLevel(spawn, settingsRef.current, mapId);
        setMapData(data);

        window.__PARKUBES_MAP_DATA = data;
        window.__PARKUBES_PLAYER_POS = playerPos;
        window.__PARKUBES_AI_POS = aiPos;
        window.__PARKUBES_AI_PATH = aiPath;
        window.__PARKUBES_AI_PATH_INDEX = aiPathIndex;
        window.__PARKUBES_AI_LAST_KNOWN = aiLastKnownPlayerPos;
        window.__PARKUBES_AI_HAS_LAST_KNOWN = aiHasLastKnownPlayerPos;
        window.__PARKUBES_AI_HIDING_SPOT = aiHidingSpot;

        resetPlayerState(data.spawnPos);
        const initHalf = Math.floor(data.worldSize / 2);
        const initPQuad = getSpawnQuadrant(data.spawnPos.x, data.spawnPos.z);
        const initAiQuad = oppositeQuadrant(initPQuad);
        const initAiSpawn = findSpawnPos(
          data.worldSize,
          initHalf,
          data.tGrid,
          data.collisionGrid,
          data.wGrid,
          (lx, lz) => {
            const ix = worldToIndex(lx, initHalf, data.worldSize);
            const iz = worldToIndex(lz, initHalf, data.worldSize);
            return data.wGrid[ix]?.[iz] === 1;
          },
          initAiQuad,
        );
        aiPos.current.copy(initAiSpawn);
      }, 150);

      return () => clearTimeout(timeout);
    }, [mapId, settings.worldSize, settings.riverWidth, settings.ratios, resetPlayerState]);

    const navGraph = useMemo(() => {
      if (!mapData) return null;
      const g = new NavigationGraph(mapData);
      window.__PARKUBES_NAV_GRAPH = g;
      return g;
    }, [mapData]);

    // Precompute per-building outer AABB + inner boxes for fast zero-allocation occlusion checks
    // O(1) lookup set of wheat tile indices for stealth visibility checks
    const wheatCells = useMemo(() => {
      const set = new Set<number>();
      if (!mapData) return set;
      const ws = mapData.worldSize;
      const hs = Math.floor(ws / 2);
      for (let i = 0; i < mapData.objects.length; i++) {
        const obj = mapData.objects[i];
        if (obj.type !== 'wheat') continue;
        const ix = worldToIndex(obj.position[0], hs, ws);
        const iz = worldToIndex(obj.position[2], hs, ws);
        set.add(ix * ws + iz);
      }
      return set;
    }, [mapData]);

    const buildingOcclusionEntries = useMemo<BuildingOcclusionEntry[]>(() => {
      if (!mapData) return [];
      const entries: BuildingOcclusionEntry[] = [];
      for (const obj of mapData.objects) {
        if (
          obj.type !== 'box' &&
          obj.type !== 'shop' &&
          obj.type !== 'factory' &&
          obj.type !== 'highrise'
        ) {
          continue;
        }
        const [w, h, d] = obj.scale;
        const [posX, posY, posZ] = obj.position;
        const botY = posY - h / 2;
        const topY = posY + h / 2 + 0.3;
        const outerBox: CollisionBox = {
          minX: posX - w / 2,
          minY: botY,
          minZ: posZ - d / 2,
          maxX: posX + w / 2,
          maxY: topY,
          maxZ: posZ + d / 2,
        };

        if (obj.shape?.active && obj.shape.mask) {
          const { mask } = obj.shape;
          const mWidth = mask.length;
          const mDepth = mask[0].length;
          const startX = posX - w / 2;
          const startZ = posZ - d / 2;
          const boxes: CollisionBox[] = [];

          for (let i = 0; i < mWidth; i++) {
            let j = 0;
            while (j < mDepth) {
              if (mask[i][j]) {
                let runLength = 1;
                while (j + runLength < mDepth && mask[i][j + runLength]) {
                  runLength++;
                }
                boxes.push({
                  minX: startX + i,
                  minY: botY,
                  minZ: startZ + j,
                  maxX: startX + i + 1,
                  maxY: topY,
                  maxZ: startZ + j + runLength,
                });
                j += runLength;
              } else {
                j++;
              }
            }
          }
          if (boxes.length > 0) {
            entries.push({ id: obj.id, outerBox, boxes });
          }
        } else {
          entries.push({ id: obj.id, outerBox, boxes: [outerBox] });
        }
      }
      return entries;
    }, [mapData]);

    const characterOcclusionGrid = useMemo(
      () => (mapData ? buildCharacterOcclusionGrid(mapData.objects, settings.worldSize) : null),
      [mapData, settings.worldSize],
    );

    const updateCharacterXRay = React.useCallback(
      (
        px: number,
        py: number,
        pz: number,
        playerHeightScale: number,
        ax: number,
        ay: number,
        az: number,
        aiHeightScale: number,
      ) => {
        if (!characterOcclusionGrid) {
          playerXRayActiveRef.current = false;
          aiXRayActiveRef.current = false;
          return;
        }
        camera.getWorldDirection(scratchXRayCamFwd);
        const isOrtho = camera instanceof THREE.OrthographicCamera;

        if (characterGroup.current && !characterGroup.current.visible) {
          playerXRayActiveRef.current = false;
        } else {
          const playerFrac = computeCharacterOcclusionFraction(
            { x: px, y: py, z: pz },
            camera.position,
            scratchXRayCamFwd,
            isOrtho,
            characterOcclusionGrid,
            occludedBuildingIdsRef.current,
            { characterHeightScale: playerHeightScale },
          );
          playerXRayActiveRef.current = isCharacterMostlyOccluded(
            playerFrac,
            playerXRayActiveRef.current,
          );
        }

        if (!alwaysShowAI || (aiCharacterGroup.current && !aiCharacterGroup.current.visible)) {
          aiXRayActiveRef.current = false;
        } else {
          const aiFrac = computeCharacterOcclusionFraction(
            { x: ax, y: ay, z: az },
            camera.position,
            scratchXRayCamFwd,
            isOrtho,
            characterOcclusionGrid,
            occludedBuildingIdsRef.current,
            { characterHeightScale: aiHeightScale },
          );
          aiXRayActiveRef.current = isCharacterMostlyOccluded(aiFrac, aiXRayActiveRef.current);
        }
      },
      [alwaysShowAI, camera, characterOcclusionGrid],
    );

    const computeOverviewZoom = React.useCallback(
      (targetWidth: number, targetHeight: number): number | null => {
        const halfSize = settings.worldSize / 2;
        const maxH = 20;
        const visualH = 10;
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let visMinY = Infinity;
        let visMaxY = -Infinity;
        const viewMatrix = scratchOverviewCam.matrixWorldInverse;

        for (let sx = -1; sx <= 1; sx += 2) {
          for (let sy = 0; sy <= 1; sy++) {
            for (let sz = -1; sz <= 1; sz += 2) {
              scratchOverviewCorner
                .set(sx * halfSize, sy * maxH, sz * halfSize)
                .applyMatrix4(viewMatrix);
              if (scratchOverviewCorner.x < minX) minX = scratchOverviewCorner.x;
              if (scratchOverviewCorner.x > maxX) maxX = scratchOverviewCorner.x;
              if (scratchOverviewCorner.y < minY) minY = scratchOverviewCorner.y;
              if (scratchOverviewCorner.y > maxY) maxY = scratchOverviewCorner.y;

              scratchOverviewCorner
                .set(sx * halfSize, sy * visualH, sz * halfSize)
                .applyMatrix4(viewMatrix);
              if (scratchOverviewCorner.y < visMinY) visMinY = scratchOverviewCorner.y;
              if (scratchOverviewCorner.y > visMaxY) visMaxY = scratchOverviewCorner.y;
            }
          }
        }

        const mapWidth3D = maxX - minX;
        const mapHeight3D = maxY - minY;
        const visualMapHeight3D = visMaxY - visMinY;
        const mapCenterViewY = (visMinY + visMaxY) / 2;

        if (targetWidth > 0 && targetHeight > 0 && mapWidth3D > 0 && mapHeight3D > 0) {
          const zoomX = targetWidth / mapWidth3D;
          const zoomY = targetHeight / mapHeight3D;
          const fitZoom = Math.min(zoomX, zoomY) * 0.9;
          overviewZoomRef.current = fitZoom;

          const frame = menuMapFrameRef.current;
          if (
            frame &&
            frame.isStacked &&
            frame.bottomPx > frame.topPx + 40 &&
            visualMapHeight3D > 0
          ) {
            const gapPx = frame.bottomPx - frame.topPx;
            const desiredScreenY = THREE.MathUtils.clamp(
              (frame.topPx + frame.bottomPx) / 2,
              targetHeight * 0.2,
              targetHeight * 0.8,
            );
            const effectiveGapHeight = Math.max(gapPx * 1.04, targetHeight * 0.56);
            const idleZoomY = (effectiveGapHeight / visualMapHeight3D) * 0.92;
            const idleZoom = Math.min(zoomX * 0.9, idleZoomY, fitZoom);
            const targetShiftViewY =
              mapCenterViewY - (targetHeight / 2 - desiredScreenY) / idleZoom;

            idleZoomRef.current = idleZoom;
            idleCamTargetRef.current
              .copy(IDLE_CAM_TARGET)
              .addScaledVector(IDLE_CAM_UP, targetShiftViewY);
            idleCamPosRef.current.copy(IDLE_CAM_POS).addScaledVector(IDLE_CAM_UP, targetShiftViewY);
          } else {
            idleZoomRef.current = fitZoom;
            idleCamTargetRef.current
              .copy(IDLE_CAM_TARGET)
              .addScaledVector(IDLE_CAM_UP, mapCenterViewY);
            idleCamPosRef.current.copy(IDLE_CAM_POS).addScaledVector(IDLE_CAM_UP, mapCenterViewY);
          }

          return fitZoom;
        }
        return null;
      },
      [settings.worldSize],
    );

    const fitCameraToMap = React.useCallback(
      (forIdleMenu = false) => {
        if (!camera || !(camera instanceof THREE.OrthographicCamera)) return;

        const w = viewportSizeRef.current.width || camera.right - camera.left;
        const h = viewportSizeRef.current.height || camera.top - camera.bottom;
        const fitZoom = computeOverviewZoom(w, h);

        const targetPos = forIdleMenu ? idleCamPosRef.current : IDLE_CAM_POS;
        const targetLook = forIdleMenu ? idleCamTargetRef.current : IDLE_CAM_TARGET;

        if (controls) {
          const ctrl = controls as unknown as {
            target: THREE.Vector3;
            update: () => void;
            reset?: () => void;
          };
          if (ctrl.reset) ctrl.reset();
          camera.position.copy(targetPos);
          if (ctrl.target) ctrl.target.copy(targetLook);
          camera.lookAt(targetLook);
          if (ctrl.update) ctrl.update();
        } else {
          camera.position.copy(targetPos);
          camera.lookAt(targetLook);
        }
        camera.updateMatrixWorld(true);

        const targetZoom = forIdleMenu ? idleZoomRef.current : fitZoom;
        if (targetZoom !== null) {
          camera.zoom = targetZoom;
          camera.updateProjectionMatrix();
        }
      },
      [camera, controls, computeOverviewZoom],
    );

    // Apply DevTools cameraZoom slider whenever user adjusts it
    useEffect(() => {
      if (prevCameraZoomRef.current !== settings.cameraZoom) {
        prevCameraZoomRef.current = settings.cameraZoom;
        prepZoomAnimRef.current.active = false;
        if (camera instanceof THREE.OrthographicCamera && status !== GameStatus.IDLE) {
          const w = viewportSizeRef.current.width || window.innerWidth;
          const h = viewportSizeRef.current.height || window.innerHeight;
          camera.zoom = computeResponsiveGameplayZoom(settings.cameraZoom, w, h);
          camera.updateProjectionMatrix();
        }
      }
    }, [camera, settings.cameraZoom, status]);

    // Cancel any active countdown zoom animation when returning to the main menu
    useEffect(() => {
      if (status === GameStatus.IDLE) {
        prepZoomAnimRef.current.active = false;
        activeCarAlarmsRef.current.clear();
        carAlarmCooldownRef.current.clear();
        soundEffects.stopCarAlarms();
      } else if (status === GameStatus.PAUSED) {
        soundEffects.stopCarAlarms();
      }
    }, [status]);

    // Reset roundEndedRef whenever a playable round is active
    useEffect(() => {
      if (status === GameStatus.PREP || status === GameStatus.PLAYING) {
        roundEndedRef.current = false;
      }
      if (status === GameStatus.ROUND_OVER || status === GameStatus.GAME_OVER) {
        activeCarAlarmsRef.current.clear();
        soundEffects.stopCarAlarms();
        const recordedWinner =
          props.match.roundWinners.length > 0
            ? props.match.roundWinners[props.match.roundWinners.length - 1]
            : null;
        const pWon = recordedWinner
          ? recordedWinner === 'player'
          : (lastRoundPlayerWonRef.current ?? props.match.currentRound % 2 !== 0);
        const assistRoundKey = `${roundSessionId}-${props.match.currentRound}-${props.match.roundWinners.length}`;
        if (
          props.mode === GameMode.HIDE_AND_SEEK &&
          lastProcessedAssistRoundKeyRef.current !== assistRoundKey
        ) {
          lastProcessedAssistRoundKeyRef.current = assistRoundKey;
          aiAssistRef.current = computeNextAdaptiveAssist(
            aiAssistRef.current,
            pWon,
            props.match.scorePlayer,
            props.match.scoreAI,
          );
        }
        if (status === GameStatus.GAME_OVER) {
          lastMatchWinnerRef.current = determineMatchWinner(
            props.match.scorePlayer,
            props.match.scoreAI,
            props.mode,
          );
        }
        if (replayBufferRef.current.length >= 2) {
          roundReplaysRef.current.set(props.match.currentRound, {
            frames: replayBufferRef.current.slice(),
            flags: flagsRef.current.map((f) => ({ ...f })),
            isPlayerCatcher:
              activeAiCount > 1
                ? getSeekerForRound(props.match.currentRound, activeAiCount) === 'player'
                : props.match.currentRound % 2 === 0,
            playerWon: pWon,
          });
        }
        visualStateRef.current.isMoving = false;
        visualStateRef.current.moveSpeed = 0;
        aiVisualStateRef.current.isMoving = false;
        aiVisualStateRef.current.moveSpeed = 0;
        visualStateRef.current.roundOutcome = pWon ? 'celebrate' : 'cry';
        aiVisualStateRef.current.roundOutcome = pWon ? 'cry' : 'celebrate';
        for (let si = 1; si < activeAiCount; si++) {
          const sl = aiSlots[si];
          sl.context.visualStateRef.current.isMoving = false;
          sl.context.visualStateRef.current.moveSpeed = 0;
          sl.context.visualStateRef.current.isCaught = false;
          sl.context.visualStateRef.current.roundOutcome = pWon ? 'cry' : 'celebrate';
          if (sl.characterGroupRef.current) {
            sl.characterGroupRef.current.visible = true;
            sl.characterGroupRef.current.scale.set(1, 1, 1);
          }
        }
      }
      if (status === GameStatus.PREP || status === GameStatus.IDLE) {
        if (
          status === GameStatus.IDLE ||
          (status === GameStatus.PREP && props.match.currentRound === 1)
        ) {
          roundReplaysRef.current.clear();
        }
        if (status === GameStatus.IDLE) {
          homeownerStateByBuildingRef.current.clear();
        }
        lastRoundPlayerWonRef.current = null;
        visualStateRef.current.roundOutcome = null;
        aiVisualStateRef.current.roundOutcome = null;
        for (let si = 1; si < MAX_AI_COUNT; si++) {
          aiSlots[si].context.visualStateRef.current.roundOutcome = null;
        }
        replayBufferRef.current = [];
        replaySampleAccRef.current = 0;
        replayClockRef.current = 0;
        activeReplayFlagsRoundRef.current = null;
        setReplayDisplayFlags(null);
        if (catchSeqRef.current.active) {
          catchSeqRef.current.active = false;
        }
        replayZoomBiasRef.current = 1.0;
        lastAutoReplayZoomRef.current = null;
        onReplayActiveChange?.({ phase: 'none', playerWon: false });
      }
    }, [
      status,
      roundSessionId,
      props.match.currentRound,
      props.match.roundWinners,
      props.match.scorePlayer,
      props.match.scoreAI,
      props.mode,
      onReplayActiveChange,
      activeAiCount,
      aiSlots,
    ]);

    // Handle Match Start or Respawn (PREP status — guarded by roundSessionId so pause/resume in PREP doesn't respawn)
    useEffect(() => {
      if (status === GameStatus.PREP && mapData) {
        const spawnKey = `${roundSessionId}-${mapId}-${props.match.currentRound}`;
        if (lastSpawnedKeyRef.current === spawnKey) return;
        lastSpawnedKeyRef.current = spawnKey;
        roundEndedRef.current = false;

        if (props.mode !== GameMode.HIDE_AND_SEEK) {
          aiAssistRef.current = 0;
        } else if (props.match.currentRound === 1) {
          aiAssistRef.current = decayAssistForNewMatch(
            aiAssistRef.current,
            lastMatchWinnerRef.current,
          );
          lastMatchWinnerRef.current = null;
        }

        if (props.mode === GameMode.HIDE_AND_SEEK) {
          const pQuad = (Math.floor(Math.random() * 4) + 1) as 1 | 2 | 3 | 4;
          const aiQuads = selectDistinctAiQuadrants(pQuad, activeAiCount);
          const worldSize = mapData.worldSize;
          const halfSize = Math.floor(worldSize / 2);

          const isWaterLogic = (lx: number, lz: number) => {
            const startX = worldToIndex(lx, halfSize, worldSize);
            const startZ = worldToIndex(lz, halfSize, worldSize);
            return mapData.wGrid[startX]?.[startZ] === 1;
          };

          const pSpawn = findSpawnPos(
            worldSize,
            halfSize,
            mapData.tGrid,
            mapData.collisionGrid,
            mapData.wGrid,
            isWaterLogic,
            pQuad,
          );
          const placedAiSpawns: THREE.Vector3[] = [];
          for (let si = 0; si < activeAiCount; si++) {
            let chosen = findSpawnPos(
              worldSize,
              halfSize,
              mapData.tGrid,
              mapData.collisionGrid,
              mapData.wGrid,
              isWaterLogic,
              aiQuads[si],
            );
            for (let attempt = 0; attempt < 8; attempt++) {
              const tooClosePlayer = chosen.distanceTo(pSpawn) < 6.0;
              const tooCloseAlly = placedAiSpawns.some((o) => o.distanceTo(chosen) < 4.5);
              if (!tooClosePlayer && !tooCloseAlly) break;
              chosen = findSpawnPos(
                worldSize,
                halfSize,
                mapData.tGrid,
                mapData.collisionGrid,
                mapData.wGrid,
                isWaterLogic,
                ((aiQuads[si] + attempt) % 4 + 1) as 1 | 2 | 3 | 4,
              );
            }
            placedAiSpawns.push(chosen);
          }

          resetPlayerState(
            pSpawn,
            false,
            shouldResetHomeownerAngerForRound(props.mode, props.match.currentRound),
          );
          slot0.doorState = aiDoorStateRef.current;
          slot0.audioTracker = aiAudioTrackerRef.current;
          for (let si = 0; si < MAX_AI_COUNT; si++) {
            const sl = aiSlots[si];
            if (si < activeAiCount) {
              resetAIStateForRound(sl.context, placedAiSpawns[si], navGraph);
              resetPlayerPhysicsTracking(placedAiSpawns[si]);
            } else {
              sl.context.pos.current.set(0, -100, 0);
              sl.caught = true;
            }
          }
          const roundSeekerIdInit: ParticipantId =
            activeAiCount > 1
              ? getSeekerForRound(props.match.currentRound, activeAiCount)
              : props.match.currentRound % 2 === 0
                ? 'player'
                : 'ai-0';
          roundScoringRef.current = {
            elapsedSec: 0,
            roundDuration: computeRoundDurationSeconds(
              props.mode,
              props.match.currentRound,
              activeAiCount,
            ),
            playerCaughtAt: null,
            aiCaughtAt: [null, null, null, null],
            seekerCatchPoints: 0,
            aiFlagSets: [new Set(), new Set(), new Set(), new Set()],
            aiSavedCount: 0,
            pendingDeltas: undefined,
          };
          onAiCatchProgress?.(
            roundSeekerIdInit === 'player' && activeAiCount > 1
              ? { caught: 0, total: activeAiCount }
              : null,
          );

          if (navGraph) {
            const isPlayerHider = roundSeekerIdInit !== 'player';
            const seekerIdxInit =
              roundSeekerIdInit === 'player' ? -1 : Number(roundSeekerIdInit.slice(3));
            const hiderSpawn = isPlayerHider ? pSpawn : placedAiSpawns[0];
            const seekerSpawn = isPlayerHider
              ? (placedAiSpawns[seekerIdxInit] ?? placedAiSpawns[0])
              : pSpawn;
            const generatedFlags = generateDistributedFlags(
              navGraph,
              hiderSpawn,
              seekerSpawn,
              TOTAL_FLAGS,
            );
            flagsRef.current = generatedFlags;
            setFlags(generatedFlags);
            onFlagsChange?.(0, REQUIRED_FLAGS);

            const enabledTypes =
              settingsRef.current.enabledPowerups && settingsRef.current.enabledPowerups.length > 0
                ? settingsRef.current.enabledPowerups
                : [...ALL_POWERUP_TYPES];
            if (settingsRef.current.powerupsEnabled !== false && enabledTypes.length > 0) {
              const density = settingsRef.current.powerupDensity ?? 'normal';
              const count = POWERUP_DENSITY_COUNTS[density] ?? POWERUP_DENSITY_COUNTS.normal;
              const generatedPowerups = generatePowerupSpawns(
                navGraph,
                [pSpawn, ...placedAiSpawns],
                enabledTypes,
                count,
                buildingDoorsIndex.allDoors,
              );
              powerupsRef.current = generatedPowerups;
              usedPowerupSpotsRef.current.clear();
              for (const gp of generatedPowerups) {
                usedPowerupSpotsRef.current.add(getPowerupSpotKey(gp.x, gp.y, gp.z, gp.buildingId));
              }
              setPowerupList(generatedPowerups);
            } else {
              powerupsRef.current = [];
              usedPowerupSpotsRef.current.clear();
              setPowerupList([]);
            }
          }
        } else {
          resetPlayerState(mapData.spawnPos);
          flagsRef.current = [];
          setFlags([]);
          onFlagsChange?.(0, REQUIRED_FLAGS);
          onAiCatchProgress?.(null);

          const worldSize = mapData.worldSize;
          const halfSize = Math.floor(worldSize / 2);
          const pQuad = getSpawnQuadrant(mapData.spawnPos.x, mapData.spawnPos.z);
          const aiQuad = oppositeQuadrant(pQuad);
          const aiSpawn = findSpawnPos(
            worldSize,
            halfSize,
            mapData.tGrid,
            mapData.collisionGrid,
            mapData.wGrid,
            (lx, lz) => {
              const startX = worldToIndex(lx, halfSize, worldSize);
              const startZ = worldToIndex(lz, halfSize, worldSize);
              return mapData.wGrid[startX]?.[startZ] === 1;
            },
            aiQuad,
          );
          resetAIStateForRound(aiContext, aiSpawn, navGraph);
          resetPlayerPhysicsTracking(aiSpawn);
          for (let si = 1; si < MAX_AI_COUNT; si++) {
            aiSlots[si].caught = true;
            aiSlots[si].context.pos.current.set(0, -100, 0);
          }

          if (navGraph) {
            const enabledTypes =
              settingsRef.current.enabledPowerups && settingsRef.current.enabledPowerups.length > 0
                ? settingsRef.current.enabledPowerups
                : [...ALL_POWERUP_TYPES];
            if (settingsRef.current.powerupsEnabled !== false && enabledTypes.length > 0) {
              const density = settingsRef.current.powerupDensity ?? 'normal';
              const count = POWERUP_DENSITY_COUNTS[density] ?? POWERUP_DENSITY_COUNTS.normal;
              const generatedPowerups = generatePowerupSpawns(
                navGraph,
                [mapData.spawnPos, aiSpawn],
                enabledTypes,
                count,
                buildingDoorsIndex.allDoors,
              );
              powerupsRef.current = generatedPowerups;
              usedPowerupSpotsRef.current.clear();
              for (const gp of generatedPowerups) {
                usedPowerupSpotsRef.current.add(getPowerupSpotKey(gp.x, gp.y, gp.z, gp.buildingId));
              }
              setPowerupList(generatedPowerups);
            } else {
              powerupsRef.current = [];
              usedPowerupSpotsRef.current.clear();
              setPowerupList([]);
            }
          }
        }

        fitCameraToMap();

        if (settingsRef.current.cameraFollow && camera instanceof THREE.OrthographicCamera) {
          prepZoomAnimRef.current = {
            active: true,
            elapsed: 0,
            delay: props.mode === GameMode.HIDE_AND_SEEK ? 2.0 : 0,
            duration: props.mode === GameMode.HIDE_AND_SEEK ? 2.8 : 1.6,
            startZoom: overviewZoomRef.current,
          };
        }

        if (props.mode === GameMode.FREE) {
          onPrepComplete();
        }
      }
    }, [
      status,
      mapData,
      mapId,
      roundSessionId,
      props.mode,
      props.match.currentRound,
      activeAiCount,
      onPrepComplete,
      onFlagsChange,
      onAiCatchProgress,
      fitCameraToMap,
      navGraph,
      aiContext,
      aiSlots,
      slot0,
      resetPlayerState,
      camera,
    ]);

    React.useLayoutEffect(() => {
      if (!isOpponentPerceptibleToPlayer(status, props.mode)) {
        if (aiCharacterGroup.current && !alwaysShowAI) {
          aiCharacterGroup.current.visible = false;
        }
        playerSeesAiRef.current = false;
        aiNoiseLevelRef.current = 0;
        playerLookAtTarget.current = null;
        aiLookAtTarget.current = null;
      }
    }, [status, props.mode, alwaysShowAI, roundSessionId, props.match.currentRound]);

    // Handle Camera Fitting & Responsive Zoom on R3F Viewport Resize, Fullscreen, or Mode Change
    useEffect(() => {
      if (!mapData || size.width <= 0 || size.height <= 0) return;

      gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      computeOverviewZoom(size.width, size.height);

      if (status === GameStatus.IDLE || (!settings.cameraFollow && status === GameStatus.PREP)) {
        fitCameraToMap(status === GameStatus.IDLE);
      } else if (prepZoomAnimRef.current.active) {
        prepZoomAnimRef.current.startZoom = overviewZoomRef.current;
      } else if (
        camera instanceof THREE.OrthographicCamera &&
        settings.cameraFollow &&
        !freeCamera &&
        !isReplayActiveRef.current &&
        status !== GameStatus.ROUND_OVER &&
        status !== GameStatus.GAME_OVER
      ) {
        camera.zoom = computeResponsiveGameplayZoom(settings.cameraZoom, size.width, size.height);
        camera.updateProjectionMatrix();
      }
    }, [
      size.width,
      size.height,
      settings.worldSize,
      settings.cameraZoom,
      settings.cameraFollow,
      freeCamera,
      status,
      mapData,
      menuMapFrame,
      fitCameraToMap,
      computeOverviewZoom,
      camera,
      gl,
    ]);

    // Listen to DevTools AI Waypath actions
    useEffect(() => {
      const handleClearPath = () => {
        if (navGraph && mapData) {
          const newRandomTarget = getRandomWaypoint(aiPos.current, navGraph, 10.0);
          if (newRandomTarget.lengthSq() > 0.1) {
            aiHidingSpot.current.copy(newRandomTarget);
            aiTargetPosRef.current.copy(newRandomTarget);
            const computedPath = navGraph.findPath(aiPos.current, newRandomTarget);
            if (computedPath && computedPath.length > 0) {
              const smoothed = navGraph.smoothPath(computedPath, mapData.collisionGrid);
              aiPath.current = buildWaypointsFromNavPath(smoothed, navGraph);
              aiPathIndex.current = 0;
              aiLastPathTarget.current.copy(newRandomTarget);
            } else {
              aiPath.current = [];
              aiPathIndex.current = 0;
              aiLastPathTarget.current.set(-9999, -9999, -9999);
            }
          }
        } else {
          aiPath.current = [];
          aiPathIndex.current = 0;
          aiLastPathTarget.current.set(-9999, -9999, -9999);
        }
        aiPathRecalcTimer.current = 0;
        aiWaypointTimer.current = 0;
        aiStuckTimer.current = 0;
      };

      const handleRemoveNextNode = () => {
        if (aiPath.current.length > 0) {
          if (aiPathIndex.current < aiPath.current.length - 1) {
            aiPathIndex.current++;
          } else {
            aiPath.current = [];
            aiPathIndex.current = 0;
          }
          aiWaypointTimer.current = 0;
          aiStuckTimer.current = 0;
        }
      };

      window.addEventListener('ai-clear-path', handleClearPath);
      window.addEventListener('ai-remove-next-node', handleRemoveNextNode);

      return () => {
        window.removeEventListener('ai-clear-path', handleClearPath);
        window.removeEventListener('ai-remove-next-node', handleRemoveNextNode);
      };
    }, [navGraph, mapData]);

    useFrame((state, delta) => {
      if (!mapData) return;
      if (status === GameStatus.PAUSED) return;
      const dt = Math.min(delta, 0.1);
      sharedWindowTimeUniform.value = state.clock.elapsedTime;

      // On the main menu (IDLE), glide the overview camera centered between title and bottom dock
      if (status === GameStatus.IDLE) {
        playerXRayActiveRef.current = false;
        aiXRayActiveRef.current = false;
        if (occludedBuildingIdsRef.current.size > 0) {
          occludedBuildingIdsRef.current.clear();
        }
        if (standingBuildingIdsRef.current.size > 0) {
          standingBuildingIdsRef.current.clear();
        }
        camera.position.lerp(idleCamPosRef.current, Math.min(1, dt * 3.5));
        if (camera instanceof THREE.OrthographicCamera) {
          const targetZoom = idleZoomRef.current;
          if (Math.abs(camera.zoom - targetZoom) > 0.01) {
            camera.zoom = THREE.MathUtils.lerp(camera.zoom, targetZoom, Math.min(1, dt * 4));
            camera.updateProjectionMatrix();
          }
        }
        if (controls) {
          const ctrl = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
          if (ctrl) {
            ctrl.target.lerp(idleCamTargetRef.current, Math.min(1, dt * 5));
            ctrl.update();
          }
        }
        return;
      }

      const isFullReplayNow = Boolean(fullReplayCtrlRef?.current.active);
      if (prevFullReplayUIRef.current !== isFullReplayNow) {
        prevFullReplayUIRef.current = isFullReplayNow;
        setIsFullReplayUI(isFullReplayNow);
      }
      isReplayActiveRef.current = catchSeqRef.current.active || isFullReplayNow;
      if (!isReplayActiveRef.current) {
        replayFlagsMaskRef.current = null;
        prevReplayFlagsMaskRef.current = null;
      }

      // Continuous spatial running-water river ambience
      if (
        riverPoints.length > 0 &&
        (status === GameStatus.PLAYING || status === GameStatus.PREP || isReplayActiveRef.current)
      ) {
        const lx = isReplayActiveRef.current
          ? (playerPos.current.x + aiPos.current.x) * 0.5
          : playerPos.current.x;
        const lz = isReplayActiveRef.current
          ? (playerPos.current.z + aiPos.current.z) * 0.5
          : playerPos.current.z;
        let minDistSq = Infinity;
        let nearestDx = 0;
        let nearestDz = 0;
        for (let i = 0; i < riverPoints.length; i += 2) {
          const dx = riverPoints[i] - lx;
          const dz = riverPoints[i + 1] - lz;
          const dSq = dx * dx + dz * dz;
          if (dSq < minDistSq) {
            minDistSq = dSq;
            nearestDx = dx;
            nearestDz = dz;
          }
        }
        const riverDist = Math.sqrt(minDistSq);
        audioCamRightRef.current.set(1, 0, 0).applyQuaternion(camera.quaternion);
        audioCamRightRef.current.y = 0;
        const rightLen = Math.hypot(audioCamRightRef.current.x, audioCamRightRef.current.z);
        const invDist = riverDist > 0.1 ? 1 / riverDist : 0;
        const riverPan =
          rightLen > 0.01
            ? (nearestDx * invDist * (audioCamRightRef.current.x / rightLen) +
                nearestDz * invDist * (audioCamRightRef.current.z / rightLen)) *
              0.75
            : 0;
        soundEffects.updateRiverAmbience({
          active: true,
          distance: riverDist,
          flow: settings.riverFlow,
          pan: riverPan,
        });
      } else {
        soundEffects.updateRiverAmbience({ active: false, distance: 999, flow: 0, pan: 0 });
      }

      // Cinematic Catch Freeze (1.05s zoom on both characters) + 3-second Replay
      if (catchSeqRef.current.active) {
        const seq = catchSeqRef.current;
        seq.elapsed += dt;

        // Ensure both characters are visible during freeze and replay
        if (aiCharacterGroup.current && !aiCharacterGroup.current.visible) {
          aiCharacterGroup.current.visible = true;
        }

        const ctrl = controls as unknown as { target: THREE.Vector3; update: () => void } | null;

        if (seq.phase === 'freeze') {
          // Freeze movement at the exact touch pose + play 0.35s tag lunge & recoil reaction
          visualStateRef.current.isMoving = false;
          visualStateRef.current.moveSpeed = 0;
          aiVisualStateRef.current.isMoving = false;
          aiVisualStateRef.current.moveSpeed = 0;
          visualStateRef.current.roundOutcome = seq.playerWon ? 'celebrate' : 'cry';
          aiVisualStateRef.current.roundOutcome = seq.playerWon ? 'cry' : 'celebrate';

          const reactP = Math.min(1, seq.elapsed / 0.35);
          const pulse = Math.sin(reactP * Math.PI);
          const catcherGroup = seq.playerWon ? characterGroup.current : aiCharacterGroup.current;
          const hiderGroup = seq.playerWon ? aiCharacterGroup.current : characterGroup.current;
          if (catcherGroup) {
            const s = 1.0 + pulse * 0.2;
            catcherGroup.scale.set(s, 1.0 + pulse * 0.12, s);
          }
          if (hiderGroup) {
            hiderGroup.scale.set(1.0 + pulse * 0.18, 1.0 - pulse * 0.22, 1.0 + pulse * 0.18);
          }

          // Smoothly zoom in on both characters
          if (camera instanceof THREE.OrthographicCamera) {
            const targetZoom = Math.max(seq.startZoom * 1.85, 32);
            camera.zoom = THREE.MathUtils.lerp(camera.zoom, targetZoom, Math.min(1, dt * 5.5));
            camera.updateProjectionMatrix();
          }
          if (ctrl) {
            scratchFollowTarget.set(seq.catchMidX, seq.catchMidY + 0.8, seq.catchMidZ);
            ctrl.target.lerp(scratchFollowTarget, Math.min(1, dt * 7.0));
            ctrl.update();
          }

          if (seq.elapsed >= 1.05) {
            if (characterGroup.current) characterGroup.current.scale.set(1, 1, 1);
            if (aiCharacterGroup.current) aiCharacterGroup.current.scale.set(1, 1, 1);
            if (seq.frames.length >= 2) {
              const frames = seq.frames;
              const totalDuration = Math.max(0.1, frames[frames.length - 1].t - frames[0].t);
              seq.phase = 'rewind';
              seq.elapsed = 0;
              seq.replayTime = totalDuration;
              seq.holdElapsed = 0;
              soundEffects.playReplayRewind();
              onReplayActiveChange?.({ phase: 'rewind', playerWon: seq.playerWon });
            } else {
              seq.active = false;
              onReplayActiveChange?.({ phase: 'none', playerWon: seq.playerWon });
              props.onRoundEnd(seq.playerWon, { ...matchStatsRef.current }, roundScoringRef.current.pendingDeltas);
            }
          }
          return;
        }

        // Phase: 'rewind' or 'replay'
        const frames = seq.frames;
        const startT = frames[0].t;
        const endT = frames[frames.length - 1].t;
        const totalDuration = Math.max(0.1, endT - startT);
        let playbackRate = 1.0;

        if (seq.phase === 'rewind') {
          // Fast-rewind (~4.5x reverse speed) from the touch back to 3s earlier
          const rewindSpeed = Math.max(3.5, totalDuration / 0.65);
          seq.replayTime = Math.max(0, seq.replayTime - dt * rewindSpeed);
          playbackRate = 2.0;
          if (seq.replayTime <= 0) {
            seq.phase = 'replay';
            seq.elapsed = 0;
            seq.replayTime = 0;
            seq.holdElapsed = 0;
            playerAudioTrackerRef.current = createMovementAudioTracker();
            aiAudioTrackerRef.current = createMovementAudioTracker();
            onReplayActiveChange?.({ phase: 'replay', playerWon: seq.playerWon });
          }
        } else {
          const remaining = totalDuration - seq.replayTime;
          playbackRate = remaining <= 1.0 ? 0.5 : 1.0;
          if (seq.replayTime < totalDuration) {
            seq.replayTime = Math.min(totalDuration, seq.replayTime + dt * playbackRate);
            if (seq.replayTime >= totalDuration) {
              // Trigger impact burst again right at the touch moment in the replay
              catchImpactRef.current = {
                active: true,
                elapsed: 0,
                x: seq.catchMidX,
                y: seq.catchMidY,
                z: seq.catchMidZ,
                isPlayerCatcher: seq.playerWon,
              };
              soundEffects.playCatch({ playerWon: seq.playerWon });
            }
          } else {
            seq.holdElapsed += dt;
          }
        }
        const targetT = startT + seq.replayTime;

        // Find surrounding keyframes
        let idx = 0;
        while (idx < frames.length - 2 && frames[idx + 1].t < targetT) {
          idx++;
        }
        const f0 = frames[idx];
        const f1 = frames[Math.min(frames.length - 1, idx + 1)];
        const segDur = Math.max(1e-5, f1.t - f0.t);
        const alpha = Math.min(1, Math.max(0, (targetT - f0.t) / segDur));

        // Interpolate Player
        const px = THREE.MathUtils.lerp(f0.px, f1.px, alpha);
        const py = THREE.MathUtils.lerp(f0.py, f1.py, alpha);
        const pz = THREE.MathUtils.lerp(f0.pz, f1.pz, alpha);
        playerPos.current.set(px, py, pz);
        if (characterGroup.current) {
          characterGroup.current.position.set(px, py, pz);
          const dRotP = Math.atan2(Math.sin(f1.pRotY - f0.pRotY), Math.cos(f1.pRotY - f0.pRotY));
          characterGroup.current.rotation.y = f0.pRotY + dRotP * alpha;
        }
        Object.assign(visualStateRef.current, f1.pVisual);
        visualStateRef.current.moveSpeed = (f1.pVisual.moveSpeed ?? 0) * playbackRate;
        stamina.current = THREE.MathUtils.lerp(f0.pStamina, f1.pStamina, alpha);
        stunTimer.current = THREE.MathUtils.lerp(f0.pStunTimer, f1.pStunTimer, alpha);
        rollTimer.current = THREE.MathUtils.lerp(f0.pRollTimer, f1.pRollTimer, alpha);

        // Interpolate AI
        const ax = THREE.MathUtils.lerp(f0.ax, f1.ax, alpha);
        const ay = THREE.MathUtils.lerp(f0.ay, f1.ay, alpha);
        const az = THREE.MathUtils.lerp(f0.az, f1.az, alpha);
        aiPos.current.set(ax, ay, az);
        if (aiCharacterGroup.current) {
          aiCharacterGroup.current.position.set(ax, ay, az);
          const dRotA = Math.atan2(Math.sin(f1.aRotY - f0.aRotY), Math.cos(f1.aRotY - f0.aRotY));
          aiCharacterGroup.current.rotation.y = f0.aRotY + dRotA * alpha;
        }
        Object.assign(aiVisualStateRef.current, f1.aVisual);
        aiVisualStateRef.current.moveSpeed = (f1.aVisual.moveSpeed ?? 0) * playbackRate;
        const isCatchReplayEnd = seq.phase === 'replay' && seq.replayTime >= totalDuration;
        if (isCatchReplayEnd) {
          visualStateRef.current.isMoving = false;
          visualStateRef.current.moveSpeed = 0;
          aiVisualStateRef.current.isMoving = false;
          aiVisualStateRef.current.moveSpeed = 0;
          visualStateRef.current.roundOutcome = seq.playerWon ? 'celebrate' : 'cry';
          aiVisualStateRef.current.roundOutcome = seq.playerWon ? 'cry' : 'celebrate';
        } else {
          visualStateRef.current.roundOutcome = null;
          aiVisualStateRef.current.roundOutcome = null;
        }
        aiStamina.current = THREE.MathUtils.lerp(f0.aStamina, f1.aStamina, alpha);
        aiStunTimer.current = THREE.MathUtils.lerp(f0.aStunTimer, f1.aStunTimer, alpha);
        aiRollTimer.current = THREE.MathUtils.lerp(f0.aRollTimer, f1.aRollTimer, alpha);
        if (f1.ais) {
          for (let si = 1; si < f1.ais.length && si < MAX_AI_COUNT; si++) {
            const sl = aiSlots[si];
            const s1 = f1.ais[si];
            const s0 = f0.ais?.[si] ?? s1;
            const sx = THREE.MathUtils.lerp(s0.x, s1.x, alpha);
            const sy = THREE.MathUtils.lerp(s0.y, s1.y, alpha);
            const sz = THREE.MathUtils.lerp(s0.z, s1.z, alpha);
            sl.context.pos.current.set(sx, sy, sz);
            if (sl.characterGroupRef.current) {
              sl.characterGroupRef.current.visible = !s1.inside && !s1.caught;
              sl.characterGroupRef.current.position.set(sx, sy, sz);
              const dRotS = Math.atan2(Math.sin(s1.rotY - s0.rotY), Math.cos(s1.rotY - s0.rotY));
              sl.characterGroupRef.current.rotation.y = s0.rotY + dRotS * alpha;
            }
            Object.assign(sl.context.visualStateRef.current, s1.visual);
            sl.context.visualStateRef.current.moveSpeed = (s1.visual.moveSpeed ?? 0) * playbackRate;
            sl.context.visualStateRef.current.roundOutcome = isCatchReplayEnd
              ? seq.playerWon
                ? 'cry'
                : 'celebrate'
              : null;
          }
        }
        syncCharacterStaminaBar(
          staminaFill.current,
          staminaGroup.current,
          stamina.current,
          true,
          stunTimer.current > 0,
        );
        syncCharacterStaminaBar(
          aiStaminaFill.current,
          aiStaminaGroup.current,
          aiStamina.current,
          true,
          aiStunTimer.current > 0,
        );
        replayFlagsMaskRef.current = f1.collectedFlagsMask;
        if (seq.phase === 'replay') {
          const prevMask = prevReplayFlagsMaskRef.current;
          if (prevMask !== null && (f1.collectedFlagsMask & ~prevMask) !== 0) {
            let count = 0;
            for (let b = f1.collectedFlagsMask; b !== 0; b &= b - 1) count++;
            soundEffects.playFlagCollect({ collectedCount: count, totalRequired: REQUIRED_FLAGS });
          }
          prevReplayFlagsMaskRef.current = f1.collectedFlagsMask;
        } else {
          prevReplayFlagsMaskRef.current = null;
        }
        const repLitId = f1.litBuildingId ?? null;
        if (prevReplayLitBuildingIdRef.current !== repLitId) {
          if (repLitId !== null || prevReplayLitBuildingIdRef.current !== null) {
            soundEffects.playDoorToggle(repLitId !== null);
          }
          prevReplayLitBuildingIdRef.current = repLitId;
        }
        syncLitBuildingId(repLitId);
        const repAnger = f1.homeownerAnger ?? 0;
        homeownerAngerRef.current = repAnger;
        const repEmoji = f1.aiEmoji ?? '';
        if (repEmoji !== aiEmojiRef.current) {
          aiEmojiRef.current = repEmoji;
          setAiEmoji(repEmoji);
        }
        if (characterGroup.current) characterGroup.current.visible = true;
        if (aiCharacterGroup.current) aiCharacterGroup.current.visible = true;
        if (repLitId && repAnger > 0.01) {
          homeownerGrumbleTimerRef.current -= dt;
          if (homeownerGrumbleTimerRef.current <= 0) {
            homeownerGrumbleTimerRef.current = 1.55 - repAnger * 1.1 + Math.random() * 0.25;
            soundEffects.playHomeownerGrumble({ distance: 0, pan: 0, anger: repAnger });
            homeownerPulseRef.current.seq += 1;
            homeownerPulseRef.current.anger = repAnger;
          }
        } else {
          homeownerGrumbleTimerRef.current = 0;
        }

        // Play synchronized footsteps, jumps, and landings during catch replay playback
        if (seq.phase === 'replay' && seq.replayTime < totalDuration) {
          const replayDt = dt * playbackRate;
          const midX = (px + ax) * 0.5;
          const midZ = (pz + az) * 0.5;
          const sep = Math.hypot(px - ax, py - ay, pz - az);
          const replayDist = Math.min(10.0, sep * 0.3);
          audioCamRightRef.current.set(1, 0, 0).applyQuaternion(camera.quaternion);
          audioCamRightRef.current.y = 0;
          const rightLen = Math.hypot(audioCamRightRef.current.x, audioCamRightRef.current.z);
          const rxNorm = rightLen > 0.01 ? audioCamRightRef.current.x / rightLen : 1;
          const rzNorm = rightLen > 0.01 ? audioCamRightRef.current.z / rightLen : 0;
          const halfSep = Math.max(0.5, sep * 0.5);
          const playerPan = THREE.MathUtils.clamp(
            (((px - midX) * rxNorm + (pz - midZ) * rzNorm) / halfSep) * 0.65,
            -0.75,
            0.75,
          );
          const aiPan = -playerPan;

          const replayHalfSize = settings.worldSize / 2;
          const pSurfaceKind = resolveSurfaceKind(f1.pVisual.currentSurface ?? 0, py);
          const pGx = worldToIndex(px, replayHalfSize, settings.worldSize);
          const pGz = worldToIndex(pz, replayHalfSize, settings.worldSize);
          const pInWheat = py < 0.6 && wheatCells.has(pGx * settings.worldSize + pGz);
          visualStateRef.current.isInWheat = pInWheat;
          const pEvents = advanceMovementAudioTracker(playerAudioTrackerRef.current, {
            dt: replayDt,
            moveSpeed: f1.pVisual.moveSpeed ?? 0,
            velY: (f1.py - f0.py) / segDur,
            isGrounded: !!f1.pVisual.isGrounded,
            isMoving: !!f1.pVisual.isMoving,
            isRunning: !!f1.pVisual.isRunning,
            isRolling: !!f1.pVisual.isRolling,
            isStunned: !!f1.pVisual.stunned,
            isClimbing: !!(
              f1.pVisual.isClimbing ||
              f1.pVisual.isLadderSliding ||
              f1.pVisual.isWallClimbing
            ),
            justLanded: !!f1.pVisual.justLanded,
            fallDistance: f1.pVisual.fallDistance ?? 0,
            surface: pSurfaceKind,
          });
          if (pEvents.jump) {
            soundEffects.playJump({
              surface: pSurfaceKind,
              isRunning: !!f1.pVisual.isRunning,
              distance: replayDist,
              pan: playerPan,
            });
          }
          if (pEvents.land) {
            soundEffects.playLand({
              surface: pSurfaceKind,
              fallDistance: pEvents.fallDistance,
              isRolling: !!f1.pVisual.isRolling,
              isHardImpact: !!f1.pVisual.stunned,
              distance: replayDist,
              pan: playerPan,
            });
          }
          if (pEvents.footstep) {
            soundEffects.playFootstep({
              surface: pSurfaceKind,
              speedRatio: pEvents.speedRatio,
              isRunning: !!f1.pVisual.isRunning,
              isInWheat: pInWheat,
              stepIndex: pEvents.stepIndex,
              distance: replayDist,
              pan: playerPan,
            });
          }

          const aSurfaceKind = resolveSurfaceKind(f1.aVisual.currentSurface ?? 0, ay);
          const aGx = worldToIndex(ax, replayHalfSize, settings.worldSize);
          const aGz = worldToIndex(az, replayHalfSize, settings.worldSize);
          const aInWheat = ay < 0.6 && wheatCells.has(aGx * settings.worldSize + aGz);
          aiVisualStateRef.current.isInWheat = aInWheat;
          const aEvents = advanceMovementAudioTracker(aiAudioTrackerRef.current, {
            dt: replayDt,
            moveSpeed: f1.aVisual.moveSpeed ?? 0,
            velY: (f1.ay - f0.ay) / segDur,
            isGrounded: !!f1.aVisual.isGrounded,
            isMoving: !!f1.aVisual.isMoving,
            isRunning: !!f1.aVisual.isRunning,
            isRolling: !!f1.aVisual.isRolling,
            isStunned: !!f1.aVisual.stunned,
            isClimbing: !!(
              f1.aVisual.isClimbing ||
              f1.aVisual.isLadderSliding ||
              f1.aVisual.isWallClimbing
            ),
            justLanded: !!f1.aVisual.justLanded,
            fallDistance: f1.aVisual.fallDistance ?? 0,
            surface: aSurfaceKind,
          });
          if (aEvents.jump) {
            soundEffects.playJump({
              surface: aSurfaceKind,
              isRunning: !!f1.aVisual.isRunning,
              distance: replayDist,
              pan: aiPan,
            });
          }
          if (aEvents.land) {
            soundEffects.playLand({
              surface: aSurfaceKind,
              fallDistance: aEvents.fallDistance,
              isRolling: !!f1.aVisual.isRolling,
              isHardImpact: !!f1.aVisual.stunned,
              distance: replayDist,
              pan: aiPan,
            });
          }
          if (aEvents.footstep) {
            soundEffects.playFootstep({
              surface: aSurfaceKind,
              speedRatio: aEvents.speedRatio,
              isRunning: !!f1.aVisual.isRunning,
              isInWheat: aInWheat,
              stepIndex: aEvents.stepIndex,
              distance: replayDist,
              pan: aiPan,
            });
          }
        }

        // Track midpoint of both characters with a dynamic zoom adapted to any manual user zoom
        if (camera instanceof THREE.OrthographicCamera) {
          if (
            lastAutoReplayZoomRef.current !== null &&
            Math.abs(camera.zoom - lastAutoReplayZoomRef.current) > 0.05
          ) {
            replayZoomBiasRef.current = THREE.MathUtils.clamp(
              replayZoomBiasRef.current * (camera.zoom / lastAutoReplayZoomRef.current),
              0.35,
              3.0,
            );
          }
          const viewMin = Math.min(
            Math.abs(camera.right - camera.left),
            Math.abs(camera.top - camera.bottom),
          );
          const sep = Math.hypot(px - ax, py - ay, pz - az);
          const neededSpan = Math.max(8.0, sep + 5.5);
          const baseZoom = THREE.MathUtils.clamp(
            (viewMin * 0.88) / neededSpan,
            Math.max(5.5, overviewZoomRef.current),
            40,
          );
          const dynamicZoom = THREE.MathUtils.clamp(baseZoom * replayZoomBiasRef.current, 3.0, 70);
          camera.zoom = THREE.MathUtils.lerp(camera.zoom, dynamicZoom, Math.min(1, dt * 4.5));
          camera.updateProjectionMatrix();
          lastAutoReplayZoomRef.current = camera.zoom;
        }
        if (ctrl) {
          scratchFollowTarget.set((px + ax) * 0.5, (py + ay) * 0.5 + 0.8, (pz + az) * 0.5);
          ctrl.target.lerp(scratchFollowTarget, Math.min(1, dt * 8.0));
          ctrl.update();
        }

        // Update building occlusion dynamically for both characters during freeze/replay
        {
          if (standingBuildingIdsRef.current.size > 0) {
            standingBuildingIdsRef.current.clear();
          }
          const occludedSet = occludedBuildingIdsRef.current;
          occludedSet.clear();
          const rx = camera.position.x;
          const ry = camera.position.y;
          const rz = camera.position.z;
          scratchOccTargets[0].set(
            playerPos.current.x,
            playerPos.current.y + 1.0,
            playerPos.current.z,
          );
          scratchOccTargets[1].set(aiPos.current.x, aiPos.current.y + 1.0, aiPos.current.z);
          for (let t = 0; t < 2; t++) {
            if (t === 0 && characterGroup.current && !characterGroup.current.visible) continue;
            if (t === 1 && aiCharacterGroup.current && !aiCharacterGroup.current.visible) continue;
            const tgt = scratchOccTargets[t];
            const dxRay = tgt.x - rx;
            const dyRay = tgt.y - ry;
            const dzRay = tgt.z - rz;
            const rayLen = Math.hypot(dxRay, dyRay, dzRay);
            if (rayLen <= 0.25) continue;
            const scale = (rayLen - 0.2) / rayLen;
            const ex = rx + dxRay * scale;
            const ey = ry + dyRay * scale;
            const ez = rz + dzRay * scale;
            for (let b = 0; b < buildingOcclusionEntries.length; b++) {
              const entry = buildingOcclusionEntries[b];
              if (occludedSet.has(entry.id)) continue;
              if (!segmentIntersectsAABB3D(rx, ry, rz, ex, ey, ez, entry.outerBox, 0)) continue;
              if (entry.boxes.length === 1) {
                occludedSet.add(entry.id);
              } else {
                for (let k = 0; k < entry.boxes.length; k++) {
                  if (segmentIntersectsAABB3D(rx, ry, rz, ex, ey, ez, entry.boxes[k], 0)) {
                    occludedSet.add(entry.id);
                    break;
                  }
                }
              }
            }
          }
          updateCharacterXRay(
            playerPos.current.x,
            playerPos.current.y,
            playerPos.current.z,
            1.0,
            aiPos.current.x,
            aiPos.current.y,
            aiPos.current.z,
            1.0,
          );
        }

        // Hold briefly on the final touch frame to showcase celebration & crying before round-over screen
        if (seq.phase === 'replay' && seq.holdElapsed >= 1.1) {
          seq.active = false;
          onReplayActiveChange?.({ phase: 'none', playerWon: seq.playerWon });
          props.onRoundEnd(seq.playerWon, { ...matchStatsRef.current }, roundScoringRef.current.pendingDeltas);
        }
        return;
      }

      // Interactive Full-Round Replay Player (with speed, seek, rewind, forward controls)
      if (fullReplayCtrlRef?.current.active) {
        activeBinLidRef.current = null;
        const rCtrl = fullReplayCtrlRef.current;
        const selectedRound = rCtrl.roundNumber ?? null;
        const archived =
          selectedRound !== null ? roundReplaysRef.current.get(selectedRound) : undefined;
        const frames = archived?.frames ?? replayBufferRef.current;
        const replayIsPlayerCatcher =
          archived?.isPlayerCatcher ??
          (activeAiCount > 1
            ? getSeekerForRound(props.match.currentRound, activeAiCount) === 'player'
            : props.match.currentRound % 2 === 0);
        const replayPlayerWon =
          archived?.playerWon ?? lastRoundPlayerWonRef.current ?? !replayIsPlayerCatcher;

        if (activeReplayFlagsRoundRef.current !== selectedRound) {
          activeReplayFlagsRoundRef.current = selectedRound;
          setReplayDisplayFlags(archived ? archived.flags : null);
        }

        if (frames.length >= 2) {
          const startT = frames[0].t;
          const endT = frames[frames.length - 1].t;
          const totalDuration = Math.max(0.1, endT - startT);
          rCtrl.duration = totalDuration;

          const prevTime = rCtrl.time;
          if (rCtrl.seekTo !== null) {
            rCtrl.time = Math.max(0, Math.min(totalDuration, rCtrl.seekTo));
            rCtrl.seekTo = null;
            playerAudioTrackerRef.current = createMovementAudioTracker();
            aiAudioTrackerRef.current = createMovementAudioTracker();
            prevReplayFlagsMaskRef.current = null;
          } else if (rCtrl.playing) {
            rCtrl.time = Math.min(totalDuration, rCtrl.time + dt * rCtrl.speed);
            if (rCtrl.time >= totalDuration) {
              rCtrl.playing = false;
            }
          }

          // Trigger catch impact effect when full-round replay reaches the touch moment
          if (prevTime < totalDuration - 0.04 && rCtrl.time >= totalDuration - 0.04) {
            const lastFrame = frames[frames.length - 1];
            const endDist = Math.hypot(
              lastFrame.px - lastFrame.ax,
              lastFrame.py - lastFrame.ay,
              lastFrame.pz - lastFrame.az,
            );
            if (endDist < 2.2) {
              const isPlayerCatcher = replayIsPlayerCatcher;
              catchImpactRef.current = {
                active: true,
                elapsed: 0,
                x: (lastFrame.px + lastFrame.ax) * 0.5,
                y: (lastFrame.py + lastFrame.ay) * 0.5,
                z: (lastFrame.pz + lastFrame.az) * 0.5,
                isPlayerCatcher,
              };
              soundEffects.playCatch({ playerWon: isPlayerCatcher });
            }
          }

          const targetT = startT + rCtrl.time;
          let idx = 0;
          while (idx < frames.length - 2 && frames[idx + 1].t < targetT) {
            idx++;
          }
          const f0 = frames[idx];
          const f1 = frames[Math.min(frames.length - 1, idx + 1)];
          const segDur = Math.max(1e-5, f1.t - f0.t);
          const alpha = Math.min(1, Math.max(0, (targetT - f0.t) / segDur));
          const animRate = rCtrl.playing ? rCtrl.speed : 0;

          const px = THREE.MathUtils.lerp(f0.px, f1.px, alpha);
          const py = THREE.MathUtils.lerp(f0.py, f1.py, alpha);
          const pz = THREE.MathUtils.lerp(f0.pz, f1.pz, alpha);
          playerPos.current.set(px, py, pz);
          if (characterGroup.current) {
            characterGroup.current.position.set(px, py, pz);
            const dRotP = Math.atan2(Math.sin(f1.pRotY - f0.pRotY), Math.cos(f1.pRotY - f0.pRotY));
            characterGroup.current.rotation.y = f0.pRotY + dRotP * alpha;
          }
          Object.assign(visualStateRef.current, f1.pVisual);
          visualStateRef.current.isMoving = rCtrl.playing && !!f1.pVisual.isMoving;
          visualStateRef.current.moveSpeed = (f1.pVisual.moveSpeed ?? 0) * animRate;
          stamina.current = THREE.MathUtils.lerp(f0.pStamina, f1.pStamina, alpha);
          stunTimer.current = THREE.MathUtils.lerp(f0.pStunTimer, f1.pStunTimer, alpha);
          rollTimer.current = THREE.MathUtils.lerp(f0.pRollTimer, f1.pRollTimer, alpha);

          const ax = THREE.MathUtils.lerp(f0.ax, f1.ax, alpha);
          const ay = THREE.MathUtils.lerp(f0.ay, f1.ay, alpha);
          const az = THREE.MathUtils.lerp(f0.az, f1.az, alpha);
          aiPos.current.set(ax, ay, az);
          if (aiCharacterGroup.current) {
            aiCharacterGroup.current.visible = true;
            aiCharacterGroup.current.position.set(ax, ay, az);
            const dRotA = Math.atan2(Math.sin(f1.aRotY - f0.aRotY), Math.cos(f1.aRotY - f0.aRotY));
            aiCharacterGroup.current.rotation.y = f0.aRotY + dRotA * alpha;
          }
          Object.assign(aiVisualStateRef.current, f1.aVisual);
          aiVisualStateRef.current.isMoving = rCtrl.playing && !!f1.aVisual.isMoving;
          aiVisualStateRef.current.moveSpeed = (f1.aVisual.moveSpeed ?? 0) * animRate;
          if (rCtrl.time >= totalDuration - 0.05) {
            visualStateRef.current.isMoving = false;
            visualStateRef.current.moveSpeed = 0;
            aiVisualStateRef.current.isMoving = false;
            aiVisualStateRef.current.moveSpeed = 0;
            visualStateRef.current.roundOutcome = replayPlayerWon ? 'celebrate' : 'cry';
            aiVisualStateRef.current.roundOutcome = replayPlayerWon ? 'cry' : 'celebrate';
          } else {
            visualStateRef.current.roundOutcome = null;
            aiVisualStateRef.current.roundOutcome = null;
          }
          aiStamina.current = THREE.MathUtils.lerp(f0.aStamina, f1.aStamina, alpha);
          aiStunTimer.current = THREE.MathUtils.lerp(f0.aStunTimer, f1.aStunTimer, alpha);
          aiRollTimer.current = THREE.MathUtils.lerp(f0.aRollTimer, f1.aRollTimer, alpha);
          if (f1.ais) {
            const isFullReplayEnd = rCtrl.time >= totalDuration - 0.05;
            for (let si = 1; si < f1.ais.length && si < MAX_AI_COUNT; si++) {
              const sl = aiSlots[si];
              const s1 = f1.ais[si];
              const s0 = f0.ais?.[si] ?? s1;
              const sx = THREE.MathUtils.lerp(s0.x, s1.x, alpha);
              const sy = THREE.MathUtils.lerp(s0.y, s1.y, alpha);
              const sz = THREE.MathUtils.lerp(s0.z, s1.z, alpha);
              sl.context.pos.current.set(sx, sy, sz);
              if (sl.characterGroupRef.current) {
                sl.characterGroupRef.current.visible = !s1.inside && !s1.caught;
                sl.characterGroupRef.current.position.set(sx, sy, sz);
                const dRotS = Math.atan2(Math.sin(s1.rotY - s0.rotY), Math.cos(s1.rotY - s0.rotY));
                sl.characterGroupRef.current.rotation.y = s0.rotY + dRotS * alpha;
              }
              Object.assign(sl.context.visualStateRef.current, s1.visual);
              sl.context.visualStateRef.current.isMoving = rCtrl.playing && !!s1.visual.isMoving;
              sl.context.visualStateRef.current.moveSpeed = (s1.visual.moveSpeed ?? 0) * animRate;
              sl.context.visualStateRef.current.roundOutcome = isFullReplayEnd
                ? replayPlayerWon
                  ? 'cry'
                  : 'celebrate'
                : null;
            }
          }
          syncCharacterStaminaBar(
            staminaFill.current,
            staminaGroup.current,
            stamina.current,
            true,
            stunTimer.current > 0,
          );
          syncCharacterStaminaBar(
            aiStaminaFill.current,
            aiStaminaGroup.current,
            aiStamina.current,
            true,
            aiStunTimer.current > 0,
          );
          replayFlagsMaskRef.current = f1.collectedFlagsMask;
          if (rCtrl.playing) {
            const prevMask = prevReplayFlagsMaskRef.current;
            if (prevMask !== null && (f1.collectedFlagsMask & ~prevMask) !== 0) {
              let count = 0;
              for (let b = f1.collectedFlagsMask; b !== 0; b &= b - 1) count++;
              soundEffects.playFlagCollect({
                collectedCount: count,
                totalRequired: REQUIRED_FLAGS,
              });
            }
            prevReplayFlagsMaskRef.current = f1.collectedFlagsMask;
          }
          const fullRepLitId = f1.litBuildingId ?? null;
          syncLitBuildingId(fullRepLitId);
          const fullRepAnger = f1.homeownerAnger ?? 0;
          homeownerAngerRef.current = fullRepAnger;
          const fullRepEmoji = f1.aiEmoji ?? '';
          if (fullRepEmoji !== aiEmojiRef.current) {
            aiEmojiRef.current = fullRepEmoji;
            setAiEmoji(fullRepEmoji);
          }
          if (characterGroup.current) characterGroup.current.visible = true;
          if (aiCharacterGroup.current) aiCharacterGroup.current.visible = true;
          if (rCtrl.playing && rCtrl.time < totalDuration) {
            if (prevReplayLitBuildingIdRef.current !== fullRepLitId) {
              if (fullRepLitId !== null || prevReplayLitBuildingIdRef.current !== null) {
                soundEffects.playDoorToggle(fullRepLitId !== null);
              }
              prevReplayLitBuildingIdRef.current = fullRepLitId;
            }
            if (fullRepLitId && fullRepAnger > 0.01) {
              homeownerGrumbleTimerRef.current -= dt * rCtrl.speed;
              if (homeownerGrumbleTimerRef.current <= 0) {
                homeownerGrumbleTimerRef.current = 1.55 - fullRepAnger * 1.1 + Math.random() * 0.25;
                soundEffects.playHomeownerGrumble({ distance: 0, pan: 0, anger: fullRepAnger });
                homeownerPulseRef.current.seq += 1;
                homeownerPulseRef.current.anger = fullRepAnger;
              }
            } else {
              homeownerGrumbleTimerRef.current = 0;
            }
          }

          // Play synchronized footsteps, jumps, and landings during full-round replay
          if (rCtrl.playing && rCtrl.time < totalDuration) {
            const replayDt = dt * rCtrl.speed;
            const midX = (px + ax) * 0.5;
            const midZ = (pz + az) * 0.5;
            const sep = Math.hypot(px - ax, py - ay, pz - az);
            const replayDist = Math.min(10.0, sep * 0.3);
            audioCamRightRef.current.set(1, 0, 0).applyQuaternion(camera.quaternion);
            audioCamRightRef.current.y = 0;
            const rightLen = Math.hypot(audioCamRightRef.current.x, audioCamRightRef.current.z);
            const rxNorm = rightLen > 0.01 ? audioCamRightRef.current.x / rightLen : 1;
            const rzNorm = rightLen > 0.01 ? audioCamRightRef.current.z / rightLen : 0;
            const halfSep = Math.max(0.5, sep * 0.5);
            const playerPan = THREE.MathUtils.clamp(
              (((px - midX) * rxNorm + (pz - midZ) * rzNorm) / halfSep) * 0.65,
              -0.75,
              0.75,
            );
            const aiPan = -playerPan;

            const replayHalfSize = settings.worldSize / 2;
            const pSurfaceKind = resolveSurfaceKind(f1.pVisual.currentSurface ?? 0, py);
            const pGx = worldToIndex(px, replayHalfSize, settings.worldSize);
            const pGz = worldToIndex(pz, replayHalfSize, settings.worldSize);
            const pInWheat = py < 0.6 && wheatCells.has(pGx * settings.worldSize + pGz);
            visualStateRef.current.isInWheat = pInWheat;
            const pEvents = advanceMovementAudioTracker(playerAudioTrackerRef.current, {
              dt: replayDt,
              moveSpeed: f1.pVisual.moveSpeed ?? 0,
              velY: (f1.py - f0.py) / segDur,
              isGrounded: !!f1.pVisual.isGrounded,
              isMoving: !!f1.pVisual.isMoving,
              isRunning: !!f1.pVisual.isRunning,
              isRolling: !!f1.pVisual.isRolling,
              isStunned: !!f1.pVisual.stunned,
              isClimbing: !!(
                f1.pVisual.isClimbing ||
                f1.pVisual.isLadderSliding ||
                f1.pVisual.isWallClimbing
              ),
              justLanded: !!f1.pVisual.justLanded,
              fallDistance: f1.pVisual.fallDistance ?? 0,
              surface: pSurfaceKind,
            });
            if (pEvents.jump) {
              soundEffects.playJump({
                surface: pSurfaceKind,
                isRunning: !!f1.pVisual.isRunning,
                distance: replayDist,
                pan: playerPan,
              });
            }
            if (pEvents.land) {
              soundEffects.playLand({
                surface: pSurfaceKind,
                fallDistance: pEvents.fallDistance,
                isRolling: !!f1.pVisual.isRolling,
                isHardImpact: !!f1.pVisual.stunned,
                distance: replayDist,
                pan: playerPan,
              });
            }
            if (pEvents.footstep) {
              soundEffects.playFootstep({
                surface: pSurfaceKind,
                speedRatio: pEvents.speedRatio,
                isRunning: !!f1.pVisual.isRunning,
                isInWheat: pInWheat,
                stepIndex: pEvents.stepIndex,
                distance: replayDist,
                pan: playerPan,
              });
            }

            const aSurfaceKind = resolveSurfaceKind(f1.aVisual.currentSurface ?? 0, ay);
            const aGx = worldToIndex(ax, replayHalfSize, settings.worldSize);
            const aGz = worldToIndex(az, replayHalfSize, settings.worldSize);
            const aInWheat = ay < 0.6 && wheatCells.has(aGx * settings.worldSize + aGz);
            aiVisualStateRef.current.isInWheat = aInWheat;
            const aEvents = advanceMovementAudioTracker(aiAudioTrackerRef.current, {
              dt: replayDt,
              moveSpeed: f1.aVisual.moveSpeed ?? 0,
              velY: (f1.ay - f0.ay) / segDur,
              isGrounded: !!f1.aVisual.isGrounded,
              isMoving: !!f1.aVisual.isMoving,
              isRunning: !!f1.aVisual.isRunning,
              isRolling: !!f1.aVisual.isRolling,
              isStunned: !!f1.aVisual.stunned,
              isClimbing: !!(
                f1.aVisual.isClimbing ||
                f1.aVisual.isLadderSliding ||
                f1.aVisual.isWallClimbing
              ),
              justLanded: !!f1.aVisual.justLanded,
              fallDistance: f1.aVisual.fallDistance ?? 0,
              surface: aSurfaceKind,
            });
            if (aEvents.jump) {
              soundEffects.playJump({
                surface: aSurfaceKind,
                isRunning: !!f1.aVisual.isRunning,
                distance: replayDist,
                pan: aiPan,
              });
            }
            if (aEvents.land) {
              soundEffects.playLand({
                surface: aSurfaceKind,
                fallDistance: aEvents.fallDistance,
                isRolling: !!f1.aVisual.isRolling,
                isHardImpact: !!f1.aVisual.stunned,
                distance: replayDist,
                pan: aiPan,
              });
            }
            if (aEvents.footstep) {
              soundEffects.playFootstep({
                surface: aSurfaceKind,
                speedRatio: aEvents.speedRatio,
                isRunning: !!f1.aVisual.isRunning,
                isInWheat: aInWheat,
                stepIndex: aEvents.stepIndex,
                distance: replayDist,
                pan: aiPan,
              });
            }
          }

          if (camera instanceof THREE.OrthographicCamera) {
            if (
              lastAutoReplayZoomRef.current !== null &&
              Math.abs(camera.zoom - lastAutoReplayZoomRef.current) > 0.05
            ) {
              replayZoomBiasRef.current = THREE.MathUtils.clamp(
                replayZoomBiasRef.current * (camera.zoom / lastAutoReplayZoomRef.current),
                0.35,
                3.0,
              );
            }
            const viewMin = Math.min(
              Math.abs(camera.right - camera.left),
              Math.abs(camera.top - camera.bottom),
            );
            const sep = Math.hypot(px - ax, py - ay, pz - az);
            const neededSpan = Math.max(8.0, sep + 5.5);
            const baseZoom = THREE.MathUtils.clamp(
              (viewMin * 0.88) / neededSpan,
              Math.max(5.5, overviewZoomRef.current),
              40,
            );
            const dynamicZoom = THREE.MathUtils.clamp(
              baseZoom * replayZoomBiasRef.current,
              3.0,
              70,
            );
            camera.zoom = THREE.MathUtils.lerp(camera.zoom, dynamicZoom, Math.min(1, dt * 4.5));
            camera.updateProjectionMatrix();
            lastAutoReplayZoomRef.current = camera.zoom;
          }

          const ctrl = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
          if (ctrl) {
            scratchFollowTarget.set((px + ax) * 0.5, (py + ay) * 0.5 + 0.8, (pz + az) * 0.5);
            ctrl.target.lerp(scratchFollowTarget, Math.min(1, dt * 6.0));
            ctrl.update();
          }

          // Update building occlusion dynamically for both characters during full replay
          if (standingBuildingIdsRef.current.size > 0) {
            standingBuildingIdsRef.current.clear();
          }
          const occludedSet = occludedBuildingIdsRef.current;
          occludedSet.clear();
          const rx = camera.position.x;
          const ry = camera.position.y;
          const rz = camera.position.z;
          scratchOccTargets[0].set(px, py + 1.0, pz);
          scratchOccTargets[1].set(ax, ay + 1.0, az);
          for (let t = 0; t < 2; t++) {
            if (t === 0 && f1.playerInside) continue;
            if (t === 1 && f1.aiInside) continue;
            const tgt = scratchOccTargets[t];
            const dxRay = tgt.x - rx;
            const dyRay = tgt.y - ry;
            const dzRay = tgt.z - rz;
            const rayLen = Math.hypot(dxRay, dyRay, dzRay);
            if (rayLen <= 0.25) continue;
            const scale = (rayLen - 0.2) / rayLen;
            const ex = rx + dxRay * scale;
            const ey = ry + dyRay * scale;
            const ez = rz + dzRay * scale;
            for (let b = 0; b < buildingOcclusionEntries.length; b++) {
              const entry = buildingOcclusionEntries[b];
              if (occludedSet.has(entry.id)) continue;
              if (!segmentIntersectsAABB3D(rx, ry, rz, ex, ey, ez, entry.outerBox, 0)) continue;
              if (entry.boxes.length === 1) {
                occludedSet.add(entry.id);
              } else {
                for (let k = 0; k < entry.boxes.length; k++) {
                  if (segmentIntersectsAABB3D(rx, ry, rz, ex, ey, ez, entry.boxes[k], 0)) {
                    occludedSet.add(entry.id);
                    break;
                  }
                }
              }
            }
          }
          updateCharacterXRay(px, py, pz, 1.0, ax, ay, az, 1.0);
          if (f1.playerInside) playerXRayActiveRef.current = false;
          if (f1.aiInside) aiXRayActiveRef.current = false;
        }
        return;
      }

      const roundSeekerId: ParticipantId =
        activeAiCount > 1
          ? getSeekerForRound(props.match.currentRound, activeAiCount)
          : props.match.currentRound % 2 === 0
            ? 'player'
            : 'ai-0';
      const seekerAiIdx = roundSeekerId === 'player' ? -1 : Number(roundSeekerId.slice(3));
      const isPlayerSeeker =
        props.mode === GameMode.HIDE_AND_SEEK && roundSeekerId === 'player';
      if (
        status === GameStatus.PLAYING &&
        props.mode === GameMode.HIDE_AND_SEEK &&
        activeAiCount > 1 &&
        !roundEndedRef.current
      ) {
        roundScoringRef.current.elapsedSec = Math.min(
          roundScoringRef.current.roundDuration,
          roundScoringRef.current.elapsedSec + dt,
        );
      }
      const isPrepIntro = status === GameStatus.PREP && Boolean(prepIntroRef?.current);
      const playerIsFrozen = status === GameStatus.PREP && (isPlayerSeeker || isPrepIntro);
      const finalPlayerCanMove =
        (status === GameStatus.PLAYING || status === GameStatus.PREP) && !playerIsFrozen;
      const canPerceiveOpponent = isOpponentPerceptibleToPlayer(status, props.mode);

      // Compute camera-relative directional input for door entry / exit selection (matches player.ts)
      const isDoorJumpDown = !!keys.current[' '];
      if (!isDoorJumpDown) {
        doorJumpLockRef.current = false;
      }
      let rawInputX = 0;
      let rawInputZ = 0;
      let doorInputX = 0;
      let doorInputZ = 0;
      if (finalPlayerCanMove) {
        const camFwd = doorScratchVec;
        camera.getWorldDirection(camFwd);
        camFwd.y = 0;
        if (camFwd.lengthSq() < 1e-6) {
          camFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
          camFwd.y = 0;
          if (camFwd.lengthSq() < 1e-6) camFwd.set(0, 0, -1);
        }
        camFwd.normalize();
        const rightX = -camFwd.z;
        const rightZ = camFwd.x;

        const analogInput = keys.current.analog as { x: number; y: number } | undefined;
        let rawX = 0;
        let rawZ = 0;
        if (analogInput && (analogInput.x !== 0 || analogInput.y !== 0)) {
          rawX = analogInput.x;
          rawZ = -analogInput.y;
        } else {
          if (keys.current['w'] || keys.current['arrowup']) rawZ += 1;
          if (keys.current['s'] || keys.current['arrowdown']) rawZ -= 1;
          if (keys.current['d'] || keys.current['arrowright']) rawX += 1;
          if (keys.current['a'] || keys.current['arrowleft']) rawX -= 1;
        }
        rawInputX = rawX;
        rawInputZ = rawZ;
        if (Math.hypot(rawX, rawZ) > 0.15) {
          doorInputX = rightX * rawX + camFwd.x * rawZ;
          doorInputZ = rightZ * rawX + camFwd.z * rawZ;
        }
      }

      const pDoor = playerDoorStateRef.current;
      let doorIntercepted = false;
      let playerJustFinishedEvict = false;
      let playerJustFinishedPropExit = false;
      let activeHidePropCrouch = 0;
      let activeHidePropTiltX = 0;

      if (pDoor.phase === 'outside' && finalPlayerCanMove) {
        if (
          isDoorJumpDown &&
          !doorJumpLockRef.current &&
          stunTimer.current <= 0 &&
          !playerLadderState.current.isClimbing &&
          visualStateRef.current.currentSurface !== 1
        ) {
          const chimneyMatch =
            isDownwardChimneyInput(rawInputX, rawInputZ) &&
            (isGrounded.current || Math.abs(playerVel.current.y) <= 1.5)
              ? findChimneyForEntry(
                  playerPos.current.x,
                  playerPos.current.y,
                  playerPos.current.z,
                  buildingChimneys,
                )
              : null;

          if (chimneyMatch) {
            pDoor.phase = 'chimney-entering';
            pDoor.buildingId = chimneyMatch.buildingId;
            pDoor.door = null;
            pDoor.chimney = chimneyMatch;
            pDoor.hideProp = null;
            pDoor.binSpottedByAi = false;
            activeBinLidRef.current = null;
            pDoor.chimneyStartX = playerPos.current.x;
            pDoor.chimneyStartZ = playerPos.current.z;
            pDoor.chimneyMidPuffSent = false;
            pDoor.timer = 0;
            pDoor.enteredDoorIndex = 0;
            doorJumpLockRef.current = true;
            playerVel.current.set(0, 0, 0);
            jumpBufferTimer.current = 0;
            isGrounded.current = false;
            chimneyPuffPulseRef.current = {
              seq: chimneyPuffPulseRef.current.seq + 1,
              x: chimneyMatch.worldX,
              y: chimneyMatch.topY + 0.15,
              z: chimneyMatch.worldZ,
            };
            soundEffects.playChimneyPipeDescent();
            if (status === GameStatus.PLAYING) {
              matchStatsRef.current.chimneyDescents += 1;
              matchStatsRef.current.houseEnters += 1;
            }
            doorIntercepted = true;
          } else {
            const adjDoor = findAdjacentDoorForEntry(
              playerPos.current.x,
              playerPos.current.y,
              playerPos.current.z,
              doorInputX,
              doorInputZ,
              buildingDoorsIndex.allDoors,
            );
            if (adjDoor) {
              pDoor.phase = 'entering';
              pDoor.buildingId = adjDoor.buildingId;
              pDoor.door = adjDoor;
              pDoor.chimney = null;
              pDoor.hideProp = null;
              pDoor.binSpottedByAi = false;
              activeBinLidRef.current = null;
              pDoor.timer = 0;
              pDoor.enteredDoorIndex = adjDoor.doorIndex;
              doorJumpLockRef.current = true;
              playerVel.current.set(0, 0, 0);
              jumpBufferTimer.current = 0;
              soundEffects.playDoorToggle(true);
              if (status === GameStatus.PLAYING) {
                matchStatsRef.current.houseEnters += 1;
              }
              doorIntercepted = true;
            } else {
              const hidePropMatch = findHidePropForEntry(
                playerPos.current.x,
                playerPos.current.y,
                playerPos.current.z,
                doorInputX,
                doorInputZ,
                rawInputX,
                rawInputZ,
                buildingHideProps,
              );
              if (hidePropMatch) {
                const approachX = playerPos.current.x - hidePropMatch.worldX;
                const approachZ = playerPos.current.z - hidePropMatch.worldZ;
                const lidYaw =
                  Math.hypot(approachX, approachZ) > 0.25
                    ? Math.atan2(approachX, approachZ)
                    : (hidePropMatch.rotation ?? 0);
                pDoor.phase = 'prop-entering';
                pDoor.buildingId = null;
                pDoor.door = null;
                pDoor.chimney = null;
                pDoor.hideProp = hidePropMatch;
                pDoor.binSpottedByAi = false;
                pDoor.propStartX = playerPos.current.x;
                pDoor.propStartY = playerPos.current.y;
                pDoor.propStartZ = playerPos.current.z;
                pDoor.propLidYaw = lidYaw;
                pDoor.timer = 0;
                activeBinLidRef.current =
                  hidePropMatch.kind === 'bin'
                    ? {
                        propId: hidePropMatch.id,
                        phase: 'entering',
                        progress: 0,
                        lidYaw,
                      }
                    : null;
                doorJumpLockRef.current = true;
                playerVel.current.set(0, 0, 0);
                jumpBufferTimer.current = 0;
                isGrounded.current = false;
                airTimeHighPoint.current = Math.max(playerPos.current.y, hidePropMatch.topY);
                soundEffects.playHidePropToggle(true, hidePropMatch.kind);
                if (status === GameStatus.PLAYING) {
                  matchStatsRef.current.hidePropUses += 1;
                }
                doorIntercepted = true;
              }
            }
          }
        }
      }

      if (pDoor.phase === 'entering' && pDoor.door) {
        doorIntercepted = true;
        const ENTER_DUR = 0.42;
        pDoor.timer += dt;
        const t = Math.min(1, pDoor.timer / ENTER_DUR);
        const d = pDoor.door;

        // Smooth door swing open then close behind character
        const openAmount =
          t < 0.35 ? t / 0.35 : t < 0.78 ? 1.0 : Math.max(0, 1 - (t - 0.78) / 0.22);
        activeDoorAnimRef.current = { door: d, openAmount };

        // Walk smoothly from outside threshold through doorway
        const walkT = Math.max(0, Math.min(1, (t - 0.15) / 0.8));
        const startX = d.outsideX;
        const startZ = d.outsideZ;
        playerPos.current.set(
          THREE.MathUtils.lerp(startX, d.insideX, walkT),
          0,
          THREE.MathUtils.lerp(startZ, d.insideZ, walkT),
        );
        playerVel.current.set(0, 0, 0);
        if (characterGroup.current) {
          characterGroup.current.visible = true;
          characterGroup.current.position.copy(playerPos.current);
          characterGroup.current.rotation.y = Math.atan2(-d.normalX, -d.normalZ);
        }

        if (t >= 1) {
          pDoor.phase = 'inside';
          pDoor.timer = 0;
          activeDoorAnimRef.current = null;
          syncLitBuildingId(d.buildingId);
          const existingHomeowner = homeownerStateByBuildingRef.current.get(d.buildingId);
          if (existingHomeowner) {
            onBuildingEntered(existingHomeowner);
            if (
              existingHomeowner.evictedBefore ||
              existingHomeowner.elapsed >= existingHomeowner.delay
            ) {
              homeownerGrumbleTimerRef.current = 0;
            }
          }
          playerPos.current.set(d.buildingCenterX, 0, d.buildingCenterZ);
          if (characterGroup.current) {
            characterGroup.current.visible = false;
          }
        }
      } else if (pDoor.phase === 'chimney-entering' && pDoor.chimney) {
        doorIntercepted = true;
        pDoor.timer += dt;
        const t = Math.min(1, pDoor.timer / CHIMNEY_ENTER_DURATION);
        const ch = pDoor.chimney;

        if (!pDoor.chimneyMidPuffSent && t >= 0.45) {
          pDoor.chimneyMidPuffSent = true;
          chimneyPuffPulseRef.current = {
            seq: chimneyPuffPulseRef.current.seq + 1,
            x: ch.worldX,
            y: ch.topY + 0.15,
            z: ch.worldZ,
          };
        }

        // Quickly center over the chimney shaft and sink straight down like Mario entering a pipe
        const centerT = Math.min(1, t / 0.22);
        const sinkX = THREE.MathUtils.lerp(pDoor.chimneyStartX, ch.worldX, centerT);
        const sinkZ = THREE.MathUtils.lerp(pDoor.chimneyStartZ, ch.worldZ, centerT);
        const sinkY = THREE.MathUtils.lerp(ch.topY, ch.topY - (PLAYER_HEIGHT + 0.4), t);
        playerPos.current.set(sinkX, sinkY, sinkZ);
        playerVel.current.set(0, 0, 0);
        activeDoorAnimRef.current = null;

        if (characterGroup.current) {
          characterGroup.current.visible = t < 0.96;
          characterGroup.current.position.copy(playerPos.current);
          // Slightly tuck XZ so the character fits cleanly inside the 2x2 brick shaft at any rotation
          characterGroup.current.scale.set(0.84, 1, 0.84);
        }

        if (t >= 1) {
          pDoor.phase = 'inside';
          pDoor.timer = 0;
          pDoor.chimney = null;
          syncLitBuildingId(ch.buildingId);
          const existingHomeowner = homeownerStateByBuildingRef.current.get(ch.buildingId);
          if (existingHomeowner) {
            onBuildingEntered(existingHomeowner);
            if (
              existingHomeowner.evictedBefore ||
              existingHomeowner.elapsed >= existingHomeowner.delay
            ) {
              homeownerGrumbleTimerRef.current = 0;
            }
          }
          playerPos.current.set(ch.buildingCenterX, 0, ch.buildingCenterZ);
          playerVel.current.set(0, 0, 0);
          isGrounded.current = true;
          airTimeHighPoint.current = 0;
          if (characterGroup.current) {
            characterGroup.current.scale.set(1, 1, 1);
            characterGroup.current.visible = false;
          }
        }
      } else if (pDoor.phase === 'prop-entering' && pDoor.hideProp) {
        doorIntercepted = true;
        pDoor.timer += dt;
        const t = Math.min(1, pDoor.timer / HIDE_PROP_ENTER_DURATION);
        const pose = computeHidePropEnterPose(
          pDoor.propStartX,
          pDoor.propStartY,
          pDoor.propStartZ,
          pDoor.hideProp,
          t,
        );
        playerPos.current.set(pose.x, pose.y, pose.z);
        playerVel.current.set(0, 0, 0);
        isGrounded.current = false;
        selectedExitDoorRef.current = null;
        activeDoorAnimRef.current = null;
        activeHidePropCrouch = pose.crouch;
        activeHidePropTiltX = pose.tiltX;
        if (pDoor.hideProp.kind === 'bin') {
          activeBinLidRef.current = {
            propId: pDoor.hideProp.id,
            phase: t >= 1 ? 'hiding' : 'entering',
            progress: t >= 1 ? 1 : t,
            lidYaw: pDoor.propLidYaw,
          };
        }

        if (characterGroup.current) {
          characterGroup.current.visible = true;
          characterGroup.current.position.copy(playerPos.current);
          characterGroup.current.scale.set(1, 1, 1);
          if (pose.facingYaw !== null) {
            const curAngle = characterGroup.current.rotation.y;
            const diff = Math.atan2(
              Math.sin(pose.facingYaw - curAngle),
              Math.cos(pose.facingYaw - curAngle),
            );
            characterGroup.current.rotation.y += diff * Math.min(1, dt * 14);
          }
        }

        if (t >= 1) {
          pDoor.phase = 'prop-hiding';
          pDoor.timer = 0;
          isGrounded.current = true;
          airTimeHighPoint.current = HIDE_PROP_INSIDE_Y;
          activeHidePropCrouch = 1.0;
          activeHidePropTiltX = 0.06;
        }
      } else if (pDoor.phase === 'prop-hiding' && pDoor.hideProp) {
        doorIntercepted = true;
        const hp = pDoor.hideProp;
        playerPos.current.set(hp.worldX, HIDE_PROP_INSIDE_Y, hp.worldZ);
        playerVel.current.set(0, 0, 0);
        isGrounded.current = true;
        selectedExitDoorRef.current = null;
        activeDoorAnimRef.current = null;
        activeHidePropCrouch = 1.0;
        activeHidePropTiltX = 0.06;
        if (hp.kind === 'bin') {
          activeBinLidRef.current = {
            propId: hp.id,
            phase: 'hiding',
            progress: 1,
            lidYaw: pDoor.propLidYaw,
          };
        }

        if (characterGroup.current) {
          characterGroup.current.visible = true;
          characterGroup.current.position.copy(playerPos.current);
          characterGroup.current.scale.set(1, 1, 1);
          if (doorInputX !== 0 || doorInputZ !== 0) {
            const lookAngle = Math.atan2(doorInputX, doorInputZ);
            const curAngle = characterGroup.current.rotation.y;
            const diff = Math.atan2(Math.sin(lookAngle - curAngle), Math.cos(lookAngle - curAngle));
            characterGroup.current.rotation.y += diff * Math.min(1, dt * 10);
          }
        }

        if (finalPlayerCanMove && isDoorJumpDown && !doorJumpLockRef.current) {
          const exitPos = computeHidePropExitPos(
            hp,
            doorInputX,
            doorInputZ,
            settings.worldSize,
            mapData.collisionGrid,
          );
          pDoor.phase = 'prop-exiting';
          pDoor.binSpottedByAi = false;
          pDoor.propExitX = exitPos.x;
          pDoor.propExitZ = exitPos.z;
          pDoor.propExitDirX = exitPos.dirX;
          pDoor.propExitDirZ = exitPos.dirZ;
          pDoor.propExitStartLidYaw = pDoor.propLidYaw;
          pDoor.propExitTargetLidYaw = Math.atan2(exitPos.dirX, exitPos.dirZ);
          pDoor.timer = 0;
          if (hp.kind === 'bin') {
            activeBinLidRef.current = {
              propId: hp.id,
              phase: 'exiting',
              progress: 0,
              lidYaw: pDoor.propLidYaw,
            };
          }
          doorJumpLockRef.current = true;
          isGrounded.current = false;
          soundEffects.playHidePropToggle(false, hp.kind);
        }
      } else if (pDoor.phase === 'prop-exiting' && pDoor.hideProp) {
        doorIntercepted = true;
        pDoor.timer += dt;
        const t = Math.min(1, pDoor.timer / HIDE_PROP_EXIT_DURATION);
        const pose = computeHidePropExitPose(pDoor.hideProp, pDoor.propExitX, pDoor.propExitZ, t);
        playerPos.current.set(pose.x, pose.y, pose.z);
        playerVel.current.set(0, 0, 0);
        isGrounded.current = false;
        selectedExitDoorRef.current = null;
        activeDoorAnimRef.current = null;
        activeHidePropCrouch = pose.crouch;
        activeHidePropTiltX = pose.tiltX;
        if (pDoor.hideProp.kind === 'bin') {
          if (t >= 1) {
            activeBinLidRef.current = null;
          } else {
            const blend = Math.min(1, t / 0.22);
            const diff = Math.atan2(
              Math.sin(pDoor.propExitTargetLidYaw - pDoor.propExitStartLidYaw),
              Math.cos(pDoor.propExitTargetLidYaw - pDoor.propExitStartLidYaw),
            );
            const lidYaw = pDoor.propExitStartLidYaw + diff * blend;
            pDoor.propLidYaw = lidYaw;
            activeBinLidRef.current = {
              propId: pDoor.hideProp.id,
              phase: 'exiting',
              progress: t,
              lidYaw,
            };
          }
        }

        if (characterGroup.current) {
          characterGroup.current.visible = true;
          characterGroup.current.position.copy(playerPos.current);
          characterGroup.current.scale.set(1, 1, 1);
          const exitYaw = pose.facingYaw ?? Math.atan2(pDoor.propExitDirX, pDoor.propExitDirZ);
          const curAngle = characterGroup.current.rotation.y;
          const diff = Math.atan2(Math.sin(exitYaw - curAngle), Math.cos(exitYaw - curAngle));
          characterGroup.current.rotation.y += diff * Math.min(1, dt * 14);
        }

        if (t >= 1) {
          playerPos.current.set(pDoor.propExitX, 0, pDoor.propExitZ);
          playerVel.current.set(0, 0, 0);
          isGrounded.current = true;
          airTimeHighPoint.current = 0;
          playerLastDir.current.set(pDoor.propExitDirX, pDoor.propExitDirZ);
          pDoor.phase = 'outside';
          pDoor.hideProp = null;
          pDoor.binSpottedByAi = false;
          pDoor.timer = 0;
          playerJustFinishedPropExit = true;
          activeHidePropCrouch = 0;
          activeHidePropTiltX = 0;
          if (characterGroup.current) {
            characterGroup.current.position.copy(playerPos.current);
            characterGroup.current.scale.set(1, 1, 1);
          }
        }
      } else if (pDoor.phase === 'inside' && pDoor.buildingId) {
        doorIntercepted = true;
        playerVel.current.set(0, 0, 0);
        if (characterGroup.current) {
          characterGroup.current.visible = false;
        }
        const bDoors = buildingDoorsIndex.doorsByBuilding.get(pDoor.buildingId) ?? [];
        const exitDoor = selectExitDoor(bDoors, doorInputX, doorInputZ, pDoor.enteredDoorIndex);
        selectedExitDoorRef.current = exitDoor;

        if (finalPlayerCanMove && isDoorJumpDown && !doorJumpLockRef.current && exitDoor) {
          const exitedBuildingId = pDoor.buildingId;
          const aiDoorNow = aiDoorStateRef.current;
          if (status === GameStatus.PLAYING) {
            lastPlayerHouseExitRef.current = {
              buildingId: exitedBuildingId,
              door: exitDoor,
              clock: state.clock.elapsedTime,
            };

            // If AI is entering or already inside this same house, it sees which door the player exited
            if (aiDoorNow.phase !== 'outside' && aiDoorNow.buildingId === exitedBuildingId) {
              if (!isPlayerSeeker) {
                // AI is Seeker: rush straight out the exact same door to catch the player
                aiDoorNow.exitDoor = exitDoor;
                aiDoorNow.holdDuration = 0.08;
                aiLastKnownPlayerPos.current.set(
                  exitDoor.outsideX + exitDoor.normalX * 2.5,
                  0,
                  exitDoor.outsideZ + exitDoor.normalZ * 2.5,
                );
                aiHasLastKnownPlayerPos.current = true;
                aiPath.current = [];
                aiPathIndex.current = 0;
                setAiEmoji('❗');
              } else {
                // AI is Hider: flee through the door farthest from the Seeker's exit
                const fleeDoor = pickFarthestExitDoor(bDoors, exitDoor);
                aiDoorNow.exitDoor = fleeDoor;
                aiDoorNow.holdDuration = fleeDoor.doorIndex === exitDoor.doorIndex ? 0.55 : 0.12;
                aiLastKnownPlayerPos.current.set(exitDoor.outsideX, 0, exitDoor.outsideZ);
                aiHasLastKnownPlayerPos.current = true;
                aiPath.current = [];
                aiPathIndex.current = 0;
                setAiEmoji('💨');
              }
            }
          }

          pDoor.phase = 'exiting';
          pDoor.door = exitDoor;
          pDoor.timer = 0;
          doorJumpLockRef.current = true;
          selectedExitDoorRef.current = null;
          if (aiDoorNow.buildingId !== exitedBuildingId) {
            syncLitBuildingId(null);
          }
          playerPos.current.set(exitDoor.insideX, 0, exitDoor.insideZ);
          if (characterGroup.current) {
            characterGroup.current.visible = true;
            characterGroup.current.position.copy(playerPos.current);
            characterGroup.current.rotation.y = Math.atan2(exitDoor.normalX, exitDoor.normalZ);
          }
          soundEffects.playDoorToggle(false);
        }
      } else if (pDoor.phase === 'exiting' && pDoor.door) {
        doorIntercepted = true;
        const EXIT_DUR = 0.36;
        pDoor.timer += dt;
        const t = Math.min(1, pDoor.timer / EXIT_DUR);
        const d = pDoor.door;
        const doorHalf = Math.floor(settings.worldSize / 2);
        const doorMin = -doorHalf + MAP_BOUND_MARGIN;
        const doorMax = doorHalf - MAP_BOUND_MARGIN;
        const safeOutX = THREE.MathUtils.clamp(d.outsideX, doorMin, doorMax);
        const safeOutZ = THREE.MathUtils.clamp(d.outsideZ, doorMin, doorMax);

        const openAmount = t < 0.3 ? t / 0.3 : t < 0.72 ? 1.0 : Math.max(0, 1 - (t - 0.72) / 0.28);
        activeDoorAnimRef.current = { door: d, openAmount };

        const walkT = Math.max(0, Math.min(1, (t - 0.1) / 0.85));
        playerPos.current.set(
          THREE.MathUtils.lerp(d.insideX, safeOutX, walkT),
          0,
          THREE.MathUtils.lerp(d.insideZ, safeOutZ, walkT),
        );
        playerVel.current.set(0, 0, 0);
        if (characterGroup.current) {
          characterGroup.current.visible = true;
          characterGroup.current.position.copy(playerPos.current);
          characterGroup.current.rotation.y = Math.atan2(d.normalX, d.normalZ);
        }

        if (t >= 1) {
          pDoor.phase = 'outside';
          pDoor.buildingId = null;
          pDoor.door = null;
          pDoor.timer = 0;
          activeDoorAnimRef.current = null;
          playerPos.current.set(safeOutX, 0, safeOutZ);
          playerLastDir.current.set(d.normalX, d.normalZ).normalize();
        }
      } else if (pDoor.phase === 'evicting' && pDoor.door) {
        doorIntercepted = true;
        const EVICT_DUR = 0.28;
        pDoor.timer += dt;
        const t = Math.min(1, pDoor.timer / EVICT_DUR);
        const d = pDoor.door;
        const doorHalf = Math.floor(settings.worldSize / 2);
        const doorMin = -doorHalf + MAP_BOUND_MARGIN;
        const doorMax = doorHalf - MAP_BOUND_MARGIN;
        const safeOutX = THREE.MathUtils.clamp(d.outsideX, doorMin, doorMax);
        const safeOutZ = THREE.MathUtils.clamp(d.outsideZ, doorMin, doorMax);

        const openAmount = t < 0.2 ? t / 0.2 : t < 0.78 ? 1.0 : Math.max(0, 1 - (t - 0.78) / 0.22);
        activeDoorAnimRef.current = { door: d, openAmount };

        const launchT = Math.max(0, Math.min(1, (t - 0.12) / 0.88));
        const arcY = Math.sin(launchT * Math.PI) * 0.85;
        playerPos.current.set(
          THREE.MathUtils.lerp(d.insideX, safeOutX, launchT),
          arcY,
          THREE.MathUtils.lerp(d.insideZ, safeOutZ, launchT),
        );
        playerVel.current.set(0, 0, 0);
        if (characterGroup.current) {
          characterGroup.current.visible = true;
          characterGroup.current.position.copy(playerPos.current);
          characterGroup.current.rotation.y = Math.atan2(d.normalX, d.normalZ);
        }

        if (t >= 1) {
          const exitedBuildingId = pDoor.buildingId;
          pDoor.phase = 'outside';
          pDoor.buildingId = null;
          pDoor.door = null;
          pDoor.timer = 0;
          activeDoorAnimRef.current = null;
          if (aiDoorStateRef.current.buildingId !== exitedBuildingId) {
            syncLitBuildingId(null);
          }
          playerPos.current.set(safeOutX, 0, safeOutZ);
          playerVel.current.set(0, 0, 0);
          isGrounded.current = true;
          stunTimer.current = HOMEOWNER_EVICT_STUN_DURATION;
          stumbleTimer.current = 0.28;
          stumbleVelocity.current.set(d.normalX * 12.0, 0, d.normalZ * 12.0);
          landingAnimTimer.current = 0.25;
          lastFallDist.current = 3.5;
          playerLastDir.current.set(d.normalX, d.normalZ).normalize();
          soundEffects.playDoorToggle(false);
          playerJustFinishedEvict = true;
        }
      }

      if (
        characterGroup.current &&
        pDoor.phase !== 'chimney-entering' &&
        characterGroup.current.scale.x !== 1
      ) {
        characterGroup.current.scale.set(1, 1, 1);
      }

      if (doorIntercepted) {
        jumpPressedPrev.current = isDoorJumpDown;
      }

      // Variable delay before homeowner starts complaining, then progressive anger escalation & eviction
      // State is persisted per building so returning to a previously angered building evicts after 1 second.
      const occupiedBuildingId =
        pDoor.phase === 'inside' && pDoor.buildingId
          ? pDoor.buildingId
          : aiDoorStateRef.current.phase === 'inside' && aiDoorStateRef.current.buildingId
            ? aiDoorStateRef.current.buildingId
            : null;
      if (occupiedBuildingId && (status === GameStatus.PLAYING || status === GameStatus.PREP)) {
        let bState = homeownerStateByBuildingRef.current.get(occupiedBuildingId);
        if (!bState) {
          bState = createHomeownerBuildingState();
          homeownerStateByBuildingRef.current.set(occupiedBuildingId, bState);
          homeownerGrumbleTimerRef.current = 0;
        }
        const { anger, shouldEvict } = stepHomeownerAnger(bState, dt);
        if (shouldEvict) {
          homeownerAngerRef.current = 1.0;
          const bDoors = buildingDoorsIndex.doorsByBuilding.get(occupiedBuildingId) ?? [];
          const evictDoor = pickRandomDoor(bDoors);
          if (pDoor.phase === 'inside' && pDoor.buildingId === occupiedBuildingId && evictDoor) {
            soundEffects.playHomeownerGrumble({ distance: 0, pan: 0, anger: 1.0 });
            homeownerPulseRef.current.seq += 1;
            homeownerPulseRef.current.anger = 1.0;
            homeownerPulseRef.current.doorIndex = evictDoor.doorIndex;
            soundEffects.playDoorToggle(true);

            const aiDoorNow = aiDoorStateRef.current;
            if (status === GameStatus.PLAYING) {
              lastPlayerHouseExitRef.current = {
                buildingId: occupiedBuildingId,
                door: evictDoor,
                clock: state.clock.elapsedTime,
              };
              if (aiDoorNow.phase !== 'outside' && aiDoorNow.buildingId === occupiedBuildingId) {
                if (!isPlayerSeeker) {
                  aiDoorNow.exitDoor = evictDoor;
                  aiDoorNow.holdDuration = 0.08;
                  aiLastKnownPlayerPos.current.set(
                    evictDoor.outsideX + evictDoor.normalX * 2.5,
                    0,
                    evictDoor.outsideZ + evictDoor.normalZ * 2.5,
                  );
                  aiHasLastKnownPlayerPos.current = true;
                  aiPath.current = [];
                  aiPathIndex.current = 0;
                  setAiEmoji('❗');
                } else {
                  const fleeDoor = pickFarthestExitDoor(bDoors, evictDoor);
                  aiDoorNow.exitDoor = fleeDoor;
                  aiDoorNow.holdDuration = fleeDoor.doorIndex === evictDoor.doorIndex ? 0.55 : 0.12;
                  aiLastKnownPlayerPos.current.set(evictDoor.outsideX, 0, evictDoor.outsideZ);
                  aiHasLastKnownPlayerPos.current = true;
                  aiPath.current = [];
                  aiPathIndex.current = 0;
                  setAiEmoji('💨');
                }
              }
            }

            pDoor.phase = 'evicting';
            pDoor.door = evictDoor;
            pDoor.timer = 0;
            doorJumpLockRef.current = true;
            selectedExitDoorRef.current = null;
            if (status === GameStatus.PLAYING) {
              matchStatsRef.current.homeownerEvictions += 1;
            }
            playerPos.current.set(evictDoor.insideX, 0, evictDoor.insideZ);
            if (characterGroup.current) {
              characterGroup.current.visible = true;
              characterGroup.current.position.copy(playerPos.current);
              characterGroup.current.rotation.y = Math.atan2(evictDoor.normalX, evictDoor.normalZ);
            }
          } else if (
            aiDoorStateRef.current.phase === 'inside' &&
            aiDoorStateRef.current.buildingId === occupiedBuildingId &&
            evictDoor
          ) {
            const aiDoor = aiDoorStateRef.current;
            aiDoor.exitDoor = evictDoor;
            aiDoor.phase = 'exiting';
            aiDoor.timer = 0;
            aiDoor.evicted = true;
            aiPos.current.set(evictDoor.insideX, 0, evictDoor.insideZ);
            aiVel.current.set(0, 0, 0);
            if (aiCharacterGroup.current) {
              aiCharacterGroup.current.visible = true;
              aiCharacterGroup.current.position.copy(aiPos.current);
              aiCharacterGroup.current.rotation.y = Math.atan2(
                evictDoor.normalX,
                evictDoor.normalZ,
              );
            }
            if (canPerceiveOpponent || !isPlayerSeeker) {
              const dist = playerPos.current.distanceTo(aiPos.current);
              soundEffects.playHomeownerGrumble({ distance: dist, pan: 0, anger: 1.0 });
              homeownerPulseRef.current.seq += 1;
              homeownerPulseRef.current.anger = 1.0;
              homeownerPulseRef.current.doorIndex = evictDoor.doorIndex;
              if (dist < 24) {
                soundEffects.playDoorToggle(true);
              }
            }
          }
        } else if (anger > 0) {
          homeownerAngerRef.current = anger;
          homeownerGrumbleTimerRef.current -= dt;
          if (homeownerGrumbleTimerRef.current <= 0) {
            // Starts calm (~1.55s) and accelerates to furious (~0.45s)
            homeownerGrumbleTimerRef.current = 1.55 - anger * 1.1 + Math.random() * 0.25;
            if (canPerceiveOpponent || !isPlayerSeeker || pDoor.phase === 'inside') {
              const dist =
                pDoor.phase === 'inside' ? 0 : playerPos.current.distanceTo(aiPos.current);
              soundEffects.playHomeownerGrumble({ distance: dist, pan: 0, anger });
              homeownerPulseRef.current.seq += 1;
              homeownerPulseRef.current.anger = anger;
              homeownerPulseRef.current.doorIndex =
                pDoor.phase === 'inside'
                  ? pDoor.enteredDoorIndex
                  : (aiDoorStateRef.current.door?.doorIndex ?? 0);
            }
          }
        } else {
          homeownerAngerRef.current = 0;
        }
      } else {
        homeownerAngerRef.current = 0;
        homeownerGrumbleTimerRef.current = 0;
      }

      if (doorIntercepted) {
        const rate =
          pDoor.phase === 'inside' || pDoor.phase === 'prop-hiding'
            ? STAMINA_RECOVERY_IDLE
            : STAMINA_RECOVERY_WALK;
        stamina.current = Math.min(STAMINA_MAX, stamina.current + rate * dt);
      }
      const isPlayerEvicting = pDoor.phase === 'evicting' || playerJustFinishedEvict;
      // --- POWERUPS STEP (Player & Active AIs) ---
      const canTickPowerups =
        status === GameStatus.PLAYING ||
        (props.mode === GameMode.FREE && status === GameStatus.PREP);
      const powerupDt = canTickPowerups ? dt : 0;
      if (powerupDt > 0) {
        stepPowerupState(playerPowerupsRef.current, powerupDt);
        for (let si = 0; si < activeAiCount; si++) {
          const sl = aiSlots[si];
          if (!sl.caught) stepPowerupState(sl.powerups, powerupDt);
        }
        const pList = powerupsRef.current;
        let relocatedAny = false;
        for (let pi = 0; pi < pList.length; pi++) {
          const p = pList[pi];
          if (!p.active && p.respawnTimer > 0) {
            p.respawnTimer -= powerupDt;
            if (p.respawnTimer <= 0) {
              p.respawnTimer = 0;
              const enabledTypes =
                settingsRef.current.enabledPowerups && settingsRef.current.enabledPowerups.length > 0
                  ? settingsRef.current.enabledPowerups
                  : [...ALL_POWERUP_TYPES];
              const avoidPts: THREE.Vector3[] = [playerPos.current];
              for (let si = 0; si < activeAiCount; si++) {
                if (!aiSlots[si].caught) {
                  avoidPts.push(aiSlots[si].context.pos.current);
                }
              }
              for (let oi = 0; oi < pList.length; oi++) {
                if (oi !== pi && pList[oi].active) {
                  avoidPts.push(new THREE.Vector3(pList[oi].x, pList[oi].y, pList[oi].z));
                }
              }
              const nextSpawns = navGraph
                ? generatePowerupSpawns(
                    navGraph,
                    avoidPts,
                    enabledTypes,
                    1,
                    buildingDoorsIndex.allDoors,
                    usedPowerupSpotsRef.current,
                  )
                : [];
              if (nextSpawns.length > 0) {
                const next = nextSpawns[0];
                p.id = next.id;
                p.type = next.type;
                p.x = next.x;
                p.y = next.y;
                p.z = next.z;
                p.buildingId = next.buildingId;
                p.active = true;
                usedPowerupSpotsRef.current.add(
                  getPowerupSpotKey(next.x, next.y, next.z, next.buildingId),
                );
                relocatedAny = true;
              }
            }
          }
        }
        if (relocatedAny) {
          setPowerupList(pList.slice());
        }
      }
      const playerPowerupMods = getPowerupModifiers(playerPowerupsRef.current);
      const playerInvisibleNow = hasPowerup(playerPowerupsRef.current, 'invisibility');
      const playerHasRadarNow = hasPowerup(playerPowerupsRef.current, 'radar');
      writeActivePowerupsToVisual(
        playerPowerupsRef.current,
        (visualStateRef.current.activePowerups ??= {}),
      );
      visualStateRef.current.ghostAlpha = playerInvisibleNow ? 0.28 : 1.0;

      if (playerHasRadarNow && canTickPowerups) {
        playerRadarPulseTimerRef.current -= dt;
        if (playerRadarPulseTimerRef.current <= 0) {
          playerRadarPulseTimerRef.current = 2.2;
          soundEffects.playSonarPulse();
        }
      } else {
        playerRadarPulseTimerRef.current = 0;
      }

      if (onActivePowerupsChange) {
        powerupHudSyncTimerRef.current += dt;
        if (powerupHudSyncTimerRef.current >= 0.09) {
          powerupHudSyncTimerRef.current = 0;
          const items = getActivePowerupHudItems(playerPowerupsRef.current);
          const sig = items.map((it) => `${it.type}:${it.remaining.toFixed(1)}`).join('|');
          if (sig !== lastPowerupHudSigRef.current) {
            lastPowerupHudSigRef.current = sig;
            onActivePowerupsChange(items);
          }
        }
      }

      const physicsOutput = doorIntercepted
        ? {
            isRunning: false,
            isCharging: false,
            isRolling: false,
            pMoving: pDoor.phase === 'entering' || pDoor.phase === 'exiting',
            pDir: doorScratchVec.set(playerLastDir.current.x, 0, playerLastDir.current.y),
            effectiveStunned: isPlayerEvicting,
            isStumbling: isPlayerEvicting,
            isGrounded:
              pDoor.phase === 'prop-entering' || pDoor.phase === 'prop-exiting'
                ? false
                : !isPlayerEvicting || playerJustFinishedEvict,
            isClimbing: false,
            ladderFaceAngle: 0,
            isLadderSliding: false,
            isNearLadder: false,
            isLadderHanging: false,
            isLadderMounting: false,
            noiseLevel: playerJustFinishedEvict
              ? 18.0
              : pDoor.phase === 'inside' && homeownerAngerRef.current > 0
                ? 12.0 + homeownerAngerRef.current * 18.0
                : 0,
            landingFactor: playerJustFinishedEvict ? 1.0 : playerJustFinishedPropExit ? 0.55 : 0,
            fallDistance: playerJustFinishedEvict ? 3.5 : 0,
            justLanded: playerJustFinishedEvict || playerJustFinishedPropExit,
            landedOnCushion: false,
            cushionBounce: false,
            isWallClimbing: false,
            wallClimbProgress: 0,
          }
        : updatePlayerPhysics(
            dt,
            playerPos.current,
            playerVel.current,
            isGrounded,
            isCharging,
            landingAnimTimer,
            jumpDelayTimer,
            airTimeHighPoint,
            stamina,
            stunTimer,
            stunTimer.current > 0,
            keys,
            playerLastDir,
            jumpPressedPrev,
            settings.playerSpeed,
            mapData.collisionGrid,
            mapData.bGrid,
            mapData.wGrid,
            settings.worldSize,
            finalPlayerCanMove,
            rollTimer,
            jumpBufferTimer,
            isRolling,
            stumbleTimer,
            stumbleVelocity,
            camera,
            lastFallDist,
            mapData.riverOrientation ?? -1,
            settings.riverFlow,
            mapData.ladderZones ?? [],
            undefined,
            playerLadderState,
            playerPos.current.y < 0.6 &&
              wheatCells.has(
                worldToIndex(
                  playerPos.current.x,
                  Math.floor(settings.worldSize / 2),
                  settings.worldSize,
                ) *
                  settings.worldSize +
                  worldToIndex(
                    playerPos.current.z,
                    Math.floor(settings.worldSize / 2),
                    settings.worldSize,
                  ),
              ),
            playerPowerupMods,
          );
      visualStateRef.current.velY = playerVel.current.y;
      visualStateRef.current.isCushionBouncing = Boolean(physicsOutput.cushionBounce);

      // --- CAR ALARM TRIGGER & AI LURE (simulation-time countdown) ---
      let nearbyCarAlarmActive = false;
      if (carAlarmCooldownRef.current.size > 0) {
        for (const [carId, remCd] of carAlarmCooldownRef.current.entries()) {
          const nextCd = remCd - dt;
          if (nextCd <= 0) carAlarmCooldownRef.current.delete(carId);
          else carAlarmCooldownRef.current.set(carId, nextCd);
        }
      }
      if (activeCarAlarmsRef.current.size > 0) {
        for (const [carId, remainingSec] of activeCarAlarmsRef.current.entries()) {
          const nextRem = remainingSec - dt;
          if (nextRem <= 0) {
            activeCarAlarmsRef.current.delete(carId);
          } else {
            activeCarAlarmsRef.current.set(carId, nextRem);
            const c = buildingCars.find((item) => item.id === carId);
            if (
              c &&
              Math.hypot(playerPos.current.x - c.worldX, playerPos.current.z - c.worldZ) <= 12
            ) {
              nearbyCarAlarmActive = true;
            }
          }
        }
      }

      if (
        pDoor.phase === 'outside' &&
        (status === GameStatus.PLAYING || status === GameStatus.PREP) &&
        buildingCars.length > 0
      ) {
        const triggeredCar = findTriggeredCar(
          playerPos.current.x,
          playerPos.current.y,
          playerPos.current.z,
          buildingCars,
        );
        if (triggeredCar && (carAlarmCooldownRef.current.get(triggeredCar.id) ?? 0) <= 0) {
          activeCarAlarmsRef.current.set(triggeredCar.id, CAR_ALARM_DURATION);
          carAlarmCooldownRef.current.set(
            triggeredCar.id,
            CAR_ALARM_DURATION + CAR_ALARM_COOLDOWN,
          );
          soundEffects.playCarAlarm({ distance: 0, pan: 0 });
          nearbyCarAlarmActive = true;
          if (status === GameStatus.PLAYING) {
            matchStatsRef.current.carAlarmsTriggered += 1;
          }
          if (
            !isPlayerSeeker &&
            status === GameStatus.PLAYING &&
            props.mode === GameMode.HIDE_AND_SEEK
          ) {
            for (let si = 0; si < activeAiCount; si++) {
              const sl = aiSlots[si];
              if (sl.caught) continue;
              if (
                Math.hypot(
                  sl.context.pos.current.x - triggeredCar.worldX,
                  sl.context.pos.current.z - triggeredCar.worldZ,
                ) <= 42
              ) {
                sl.context.lastKnownPlayerPos.current.set(
                  triggeredCar.worldX,
                  0,
                  triggeredCar.worldZ,
                );
                sl.context.hasLastKnownPlayerPos.current = true;
                sl.context.path.current = [];
                sl.context.pathIndex.current = 0;
                sl.context.heardEmojiTimer.current = 2.4;
                if (si === 0) setAiEmoji('❗');
              }
            }
          }
        }
      }

      // --- POWERUP PICKUP COLLECTION (Player & Active AIs) ---
      const nearbyPwrScratch = nearbyPowerupsScratchRef.current;
      nearbyPwrScratch.length = 0;
      if (powerupsRef.current.length > 0 && canTickPowerups) {
        const pickRadSq = POWERUP_PICKUP_RADIUS * POWERUP_PICKUP_RADIUS;
        for (let pi = 0; pi < powerupsRef.current.length; pi++) {
          const p = powerupsRef.current[pi];
          if (!p.active) continue;

          const isIndoorPickup = Boolean(p.buildingId);
          const pTargetBuildingId = pDoor.buildingId ?? pDoor.door?.buildingId;
          const playerCanCollect = isIndoorPickup
            ? (pDoor.phase === 'entering' || pDoor.phase === 'inside') &&
              pTargetBuildingId === p.buildingId
            : pDoor.phase === 'outside' &&
              (playerPos.current.x - p.x) ** 2 + (playerPos.current.z - p.z) ** 2 <= pickRadSq &&
              Math.abs(playerPos.current.y - p.y) <= 2.2;
          if (playerCanCollect) {
            p.active = false;
            p.respawnTimer = POWERUP_RESPAWN_DURATION;
            applyPowerup(playerPowerupsRef.current, p.type);
            const meta = POWERUP_META[p.type];
            powerupBurstEventRef.current = {
              seq: powerupBurstEventRef.current.seq + 1,
              x: p.x,
              y: p.y,
              z: p.z,
              color: meta.color,
            };
            soundEffects.playPowerupCollect(p.type);
            if (status === GameStatus.PLAYING) {
              matchStatsRef.current.powerupsCollected =
                (matchStatsRef.current.powerupsCollected ?? 0) + 1;
            }
            onPowerupToast?.(`${meta.emoji} ${meta.label}!`);
            continue;
          }

          let aiCollected = false;
          if (status === GameStatus.PLAYING && props.mode === GameMode.HIDE_AND_SEEK) {
            for (let si = 0; si < activeAiCount; si++) {
              const sl = aiSlots[si];
              if (sl.caught) continue;
              const aPos = sl.context.pos.current;
              const aTargetBuildingId = sl.doorState.buildingId ?? sl.doorState.door?.buildingId;
              const aiCanCollect = isIndoorPickup
                ? (sl.doorState.phase === 'entering' || sl.doorState.phase === 'inside') &&
                  aTargetBuildingId === p.buildingId
                : sl.doorState.phase === 'outside' &&
                  (aPos.x - p.x) ** 2 + (aPos.z - p.z) ** 2 <= pickRadSq &&
                  Math.abs(aPos.y - p.y) <= 2.2;
              if (aiCanCollect) {
                p.active = false;
                p.respawnTimer = POWERUP_RESPAWN_DURATION;
                applyPowerup(sl.powerups, p.type);
                const meta = POWERUP_META[p.type];
                powerupBurstEventRef.current = {
                  seq: powerupBurstEventRef.current.seq + 1,
                  x: p.x,
                  y: p.y,
                  z: p.z,
                  color: meta.color,
                };
                const distToP = aPos.distanceTo(playerPos.current);
                if (distToP < 36) {
                  soundEffects.playPowerupCollect(p.type, { distance: distToP });
                }
                aiCollected = true;
                break;
              }
            }
          }
          if (!aiCollected && p.active) {
            nearbyPwrScratch.push({ x: p.x, y: p.y, z: p.z, type: p.type });
          }
        }
      }

      // Update Player Character Transform
      const isPlayerOnAnyLadder =
        physicsOutput.isClimbing ||
        physicsOutput.isLadderSliding ||
        physicsOutput.isLadderHanging ||
        physicsOutput.isLadderMounting;
      activeLadderPosRef.current = isPlayerOnAnyLadder
        ? { x: playerPos.current.x, z: playerPos.current.z }
        : null;

      if (characterGroup.current && !doorIntercepted) {
        characterGroup.current.position.copy(playerPos.current);

        const isOnLadder =
          physicsOutput.isClimbing ||
          physicsOutput.isLadderSliding ||
          physicsOutput.isLadderHanging ||
          physicsOutput.isLadderMounting;
        if (isOnLadder) {
          const targetAngle = physicsOutput.ladderFaceAngle;
          const currentAngle = characterGroup.current.rotation.y;
          const diff = Math.atan2(
            Math.sin(targetAngle - currentAngle),
            Math.cos(targetAngle - currentAngle),
          );
          characterGroup.current.rotation.y += diff * Math.min(1, dt * 12);
        } else if (physicsOutput.pMoving && !physicsOutput.effectiveStunned) {
          const targetAngle = Math.atan2(physicsOutput.pDir.x, physicsOutput.pDir.z);
          const currentAngle = characterGroup.current.rotation.y;
          const diff = Math.atan2(
            Math.sin(targetAngle - currentAngle),
            Math.cos(targetAngle - currentAngle),
          );
          characterGroup.current.rotation.y += diff * Math.min(1, dt * 15);
        }
      }

      const dxPlayer = playerPos.current.x - prevPlayerPos.current.x;
      const dzPlayer = playerPos.current.z - prevPlayerPos.current.z;
      const rawMoveSpeed = dt > 0 ? Math.sqrt(dxPlayer * dxPlayer + dzPlayer * dzPlayer) / dt : 0;
      smoothedMoveSpeed.current = THREE.MathUtils.lerp(
        smoothedMoveSpeed.current,
        rawMoveSpeed,
        Math.min(1, dt * 10),
      );
      prevPlayerPos.current.copy(playerPos.current);

      // --- AI DECISION, PATHING & PHYSICS ---
      // If AI is seeker, not running, and has line of sight to the lit house where the player is hiding,
      // it realizes the player is inside and heads to the nearest door of that house.
      if (
        status === GameStatus.PLAYING &&
        props.mode === GameMode.HIDE_AND_SEEK &&
        !isPlayerSeeker &&
        pDoor.phase === 'inside' &&
        pDoor.buildingId &&
        !aiVisualStateRef.current.isRunning
      ) {
        const bDoors = buildingDoorsIndex.doorsByBuilding.get(pDoor.buildingId) ?? [];
        let spottedHouse = false;
        let nearestDoor: BuildingDoorInfo | null = null;
        let nearestDoorDist = Infinity;
        const aiEyeX = aiPos.current.x;
        const aiEyeY = aiPos.current.y + 1.5;
        const aiEyeZ = aiPos.current.z;

        for (let di = 0; di < bDoors.length; di++) {
          const bd = bDoors[di];
          const d = Math.hypot(bd.outsideX - aiEyeX, bd.outsideZ - aiEyeZ);
          if (d < nearestDoorDist) {
            nearestDoorDist = d;
            nearestDoor = bd;
          }
          if (
            !spottedHouse &&
            d <= 34.0 &&
            mapData.collisionGrid.hasLineOfSight3D(
              aiEyeX,
              aiEyeY,
              aiEyeZ,
              bd.outsideX,
              1.6,
              bd.outsideZ,
            )
          ) {
            spottedHouse = true;
          }
        }

        if (spottedHouse && nearestDoor) {
          aiLastKnownPlayerPos.current.set(nearestDoor.outsideX, 0, nearestDoor.outsideZ);
          aiHasLastKnownPlayerPos.current = true;
          setAiEmoji('💡');
        }
      }

      const playerInHideProp = pDoor.phase === 'prop-hiding' && pDoor.hideProp !== null;
      let aiSpotsPlayerInHideProp = false;
      if (playerInHideProp && pDoor.hideProp) {
        const hp = pDoor.hideProp;
        const distToProp = Math.hypot(aiPos.current.x - hp.worldX, aiPos.current.z - hp.worldZ);
        const freshSpot = canAiSpotPlayerInHideProp(
          hp,
          aiPos.current.x,
          aiPos.current.y,
          aiPos.current.z,
          Boolean(aiVisualStateRef.current.isRunning),
          aiSmoothedMoveSpeed.current,
          aiIsRolling.current,
          mapData.collisionGrid,
        );
        if (hp.kind === 'bin') {
          if (freshSpot) {
            pDoor.binSpottedByAi = true;
          } else if (distToProp > HIDE_PROP_SPOT_RANGE) {
            pDoor.binSpottedByAi = false;
          }
          aiSpotsPlayerInHideProp =
            freshSpot ||
            (pDoor.binSpottedByAi &&
              distToProp <= HIDE_PROP_SPOT_RANGE &&
              mapData.collisionGrid.hasLineOfSight3D(
                aiPos.current.x,
                aiPos.current.y + BIN_SPOT_EYE_HEIGHT,
                aiPos.current.z,
                hp.worldX,
                HIDE_PROP_PEEK_HEAD_Y,
                hp.worldZ,
              ));
        } else {
          aiSpotsPlayerInHideProp = freshSpot;
        }
      }

      const decision = updateAIDecisionAndInput(aiContext, {
        dt,
        status: isPrepIntro ? GameStatus.PAUSED : status,
        mode: props.mode,
        currentRound: props.match.currentRound,
        worldSize: settings.worldSize,
        addDestinationMode,
        playerPos: (() => {
          if (activeAiCount > 1 && props.mode === GameMode.HIDE_AND_SEEK && seekerAiIdx >= 0) {
            if (seekerAiIdx === 0) {
              let bestDistSq = playerPos.current.distanceToSquared(aiPos.current);
              let target: THREE.Vector3 =
                aiSpotsPlayerInHideProp && pDoor.hideProp
                  ? aiPerceivedPosScratchRef.current.set(pDoor.hideProp.worldX, 0, pDoor.hideProp.worldZ)
                  : playerPos.current;
              for (let oi = 1; oi < activeAiCount; oi++) {
                const other = aiSlots[oi];
                if (other.caught || other.doorState.phase !== 'outside') continue;
                const dSq = other.context.pos.current.distanceToSquared(aiPos.current);
                if (dSq < bestDistSq) {
                  bestDistSq = dSq;
                  target = other.context.pos.current;
                }
              }
              return aiTargetScratchRef.current.copy(target);
            }
            return aiTargetScratchRef.current.copy(aiSlots[seekerAiIdx].context.pos.current);
          }
          return aiSpotsPlayerInHideProp && pDoor.hideProp
            ? aiPerceivedPosScratchRef.current.set(pDoor.hideProp.worldX, 0, pDoor.hideProp.worldZ)
            : playerPos.current;
        })(),
        playerVel: playerVel.current,
        playerNoiseLevel:
          !canPerceiveOpponent && !isPlayerSeeker
            ? 0
            : Math.max(physicsOutput.noiseLevel ?? 0, nearbyCarAlarmActive ? CAR_ALARM_NOISE : 0),
        collisionGrid: mapData.collisionGrid,
        bGrid: mapData.bGrid,
        wGrid: mapData.wGrid,
        ladderZones: mapData.ladderZones ?? [],
        navGraph,
        onEmojiChange: setAiEmoji,
        activeFlags:
          status === GameStatus.PLAYING
            ? activeAiCount > 1
              ? flagsRef.current.filter((f) => !roundScoringRef.current.aiFlagSets[0].has(f.id))
              : flagsRef.current
            : undefined,
        playerHiddenInWheat:
          !playerInHideProp &&
          playerPos.current.y < 0.6 &&
          wheatCells.has(
            worldToIndex(
              playerPos.current.x,
              Math.floor(settings.worldSize / 2),
              settings.worldSize,
            ) *
              settings.worldSize +
              worldToIndex(
                playerPos.current.z,
                Math.floor(settings.worldSize / 2),
                settings.worldSize,
              ),
          ) &&
          !!visualStateRef.current.isHiding &&
          !physicsOutput.pMoving,
        playerHidePropVisibility: playerInHideProp
          ? aiSpotsPlayerInHideProp
            ? 'spotted'
            : 'concealed'
          : 'none',
        wheatCells,
        playerSpeed: smoothedMoveSpeed.current,
        playerIsRunning: physicsOutput.isRunning,
        playerIsRolling: physicsOutput.isRolling,
        assist: aiAssistRef.current,
        isSeekerOverride:
          props.mode === GameMode.HIDE_AND_SEEK &&
          (activeAiCount > 1 ? seekerAiIdx === 0 : !isPlayerSeeker),
        playerInvisible: playerInvisibleNow,
        radarRevealPlayer: hasPowerup(slot0.powerups, 'radar'),
        aiIndex: 0,
        aiTotal: activeAiCount,
        alliedAiPositions: (() => {
          const arr = alliedPositionsScratchRef.current;
          arr.length = 0;
          for (let ai = 1; ai < activeAiCount; ai++) {
            const ally = aiSlots[ai];
            if (!ally.caught && ally.doorState.phase === 'outside') {
              arr.push(ally.context.pos.current);
            }
          }
          return arr;
        })(),
        nearbyPowerups: nearbyPwrScratch,
      });

      const slot0PowerupMods = getPowerupModifiers(slot0.powerups);
      const slot0InvisibleNow = hasPowerup(slot0.powerups, 'invisibility');
      writeActivePowerupsToVisual(
        slot0.powerups,
        (aiVisualStateRef.current.activePowerups ??= {}),
      );
      aiVisualStateRef.current.ghostAlpha = slot0InvisibleNow ? 0.12 : 1.0;

      const aiDoorIntercepted = slot0.caught || aiDoorStateRef.current.phase !== 'outside';
      if (aiDoorIntercepted && !slot0.caught) {
        const rate =
          aiDoorStateRef.current.phase === 'inside' ? STAMINA_RECOVERY_IDLE : STAMINA_RECOVERY_WALK;
        aiStamina.current = Math.min(STAMINA_MAX, aiStamina.current + rate * dt);
      }
      const aiPhysicsOutput = aiDoorIntercepted
        ? {
            isRunning: false,
            isCharging: false,
            isRolling: false,
            pMoving:
              aiDoorStateRef.current.phase === 'entering' ||
              aiDoorStateRef.current.phase === 'exiting',
            pDir: doorScratchVec.set(aiLastDir.current.x, 0, aiLastDir.current.y),
            effectiveStunned: false,
            isStumbling: false,
            isGrounded: true,
            isClimbing: false,
            ladderFaceAngle: 0,
            isLadderSliding: false,
            isNearLadder: false,
            isLadderHanging: false,
            isLadderMounting: false,
            noiseLevel: 0,
            landingFactor: 0,
            fallDistance: 0,
            justLanded: false,
            isWallClimbing: false,
            wallClimbProgress: 0,
          }
        : updatePlayerPhysics(
            dt,
            aiPos.current,
            aiVel.current,
            aiIsGrounded,
            aiIsCharging,
            aiLandingAnimTimer,
            aiJumpDelayTimer,
            aiAirTimeHighPoint,
            aiStamina,
            aiStunTimer,
            aiStunTimer.current > 0,
            dummyKeysRef,
            aiLastDir,
            aiJumpPressedPrev,
            settings.playerSpeed,
            mapData.collisionGrid,
            mapData.bGrid,
            mapData.wGrid,
            settings.worldSize,
            decision.aiCanMove,
            aiRollTimer,
            aiJumpBufferTimer,
            aiIsRolling,
            aiStumbleTimer,
            aiStumbleVelocity,
            camera,
            aiLastFallDist,
            mapData.riverOrientation ?? -1,
            settings.riverFlow,
            mapData.ladderZones ?? [],
            decision.aiInput,
            aiLadderState,
            aiPos.current.y < 0.6 &&
              wheatCells.has(
                worldToIndex(
                  aiPos.current.x,
                  Math.floor(settings.worldSize / 2),
                  settings.worldSize,
                ) *
                  settings.worldSize +
                  worldToIndex(
                    aiPos.current.z,
                    Math.floor(settings.worldSize / 2),
                    settings.worldSize,
                  ),
              ),
            slot0PowerupMods,
          );

      aiNoiseLevelRef.current =
        canPerceiveOpponent && !slot0.caught ? (aiPhysicsOutput.noiseLevel ?? 0) : 0;

      // AI Door Shortcuts & Evasion Jukes through multi-door buildings
      const aiDoorState = aiDoorStateRef.current;
      if (aiDoorState.cooldown > 0) {
        aiDoorState.cooldown = Math.max(0, aiDoorState.cooldown - dt);
      }
      const aiIsChasingIndoorsPlayer =
        !isPlayerSeeker && pDoor.phase === 'inside' && pDoor.buildingId !== null;

      const recentExit = lastPlayerHouseExitRef.current;
      const hasFreshRecentExit =
        recentExit !== null && state.clock.elapsedTime - recentExit.clock <= 3.0;

      if (
        status === GameStatus.PLAYING &&
        props.mode === GameMode.HIDE_AND_SEEK &&
        !aiIsChasingIndoorsPlayer &&
        aiDoorState.phase === 'outside' &&
        (aiDoorState.cooldown <= 0 || hasFreshRecentExit) &&
        aiPos.current.y < 1.5 &&
        !aiPhysicsOutput.isClimbing
      ) {
        const allDoors = buildingDoorsIndex.allDoors;
        for (let di = 0; di < allDoors.length; di++) {
          const entryDoor = allDoors[di];
          const dEntry = Math.hypot(
            aiPos.current.x - entryDoor.worldX,
            aiPos.current.z - entryDoor.worldZ,
          );
          if (dEntry > 2.4) continue;

          const bDoors = buildingDoorsIndex.doorsByBuilding.get(entryDoor.buildingId);
          if (!bDoors || bDoors.length === 0) continue;

          let chosenExit: BuildingDoorInfo | null = null;
          let holdDur = 0.22;

          // 0. Player just exited this building: AI sees which door the player exited through!
          if (hasFreshRecentExit && recentExit && recentExit.buildingId === entryDoor.buildingId) {
            if (!isPlayerSeeker) {
              // AI is Seeker: rush straight out the player's exit door to catch them
              chosenExit = recentExit.door;
              holdDur = 0.08;
              aiLastKnownPlayerPos.current.set(
                recentExit.door.outsideX + recentExit.door.normalX * 2.5,
                0,
                recentExit.door.outsideZ + recentExit.door.normalZ * 2.5,
              );
              aiHasLastKnownPlayerPos.current = true;
              setAiEmoji('❗');
            } else {
              // AI is Hider: flee through the door farthest from the Seeker's exit
              chosenExit = pickFarthestExitDoor(bDoors, recentExit.door);
              holdDur = chosenExit.doorIndex === recentExit.door.doorIndex ? 0.55 : 0.14;
              aiLastKnownPlayerPos.current.set(
                recentExit.door.outsideX,
                0,
                recentExit.door.outsideZ,
              );
              aiHasLastKnownPlayerPos.current = true;
              setAiEmoji('💨');
            }
            lastPlayerHouseExitRef.current = null;
          }

          if (!chosenExit && (aiDoorState.cooldown > 0 || bDoors.length < 2)) continue;

          // 1. Evasion / Juke when AI is Hider and player Seeker is close
          if (!chosenExit && isPlayerSeeker) {
            const distToPlayer = Math.hypot(
              playerPos.current.x - aiPos.current.x,
              playerPos.current.z - aiPos.current.z,
            );
            if (distToPlayer < 16.0) {
              const entryDistToPlayer = Math.hypot(
                playerPos.current.x - entryDoor.outsideX,
                playerPos.current.z - entryDoor.outsideZ,
              );
              let bestDist = entryDistToPlayer + 3.0;
              for (let ei = 0; ei < bDoors.length; ei++) {
                const cand = bDoors[ei];
                if (cand.doorIndex === entryDoor.doorIndex) continue;
                const cd = Math.hypot(
                  playerPos.current.x - cand.outsideX,
                  playerPos.current.z - cand.outsideZ,
                );
                if (cd > bestDist) {
                  bestDist = cd;
                  chosenExit = cand;
                  holdDur = 0.42;
                }
              }
            }
          }

          // 2. Shortcut toward current AI target / last known player pos
          if (!chosenExit) {
            const tgt = aiHasLastKnownPlayerPos.current
              ? aiLastKnownPlayerPos.current
              : aiTargetPosRef.current;
            if (tgt && tgt.lengthSq() > 0.01) {
              const curToTgt = Math.hypot(tgt.x - aiPos.current.x, tgt.z - aiPos.current.z);
              let bestTgtDist = curToTgt - 3.5;
              for (let ei = 0; ei < bDoors.length; ei++) {
                const cand = bDoors[ei];
                if (cand.doorIndex === entryDoor.doorIndex) continue;
                const cd = Math.hypot(tgt.x - cand.outsideX, tgt.z - cand.outsideZ);
                if (cd < bestTgtDist) {
                  bestTgtDist = cd;
                  chosenExit = cand;
                  holdDur = 0.22;
                }
              }
            }
          }

          if (chosenExit) {
            holdDur += aiAssistRef.current * 0.45;
            aiDoorState.phase = 'entering';
            aiDoorState.buildingId = entryDoor.buildingId;
            aiDoorState.door = entryDoor;
            aiDoorState.exitDoor = chosenExit;
            aiDoorState.timer = 0;
            aiDoorState.holdDuration = holdDur;
            aiDoorState.evicted = false;
            aiVel.current.set(0, 0, 0);
            if (canPerceiveOpponent && aiPos.current.distanceTo(playerPos.current) < 24) {
              soundEffects.playDoorToggle(true);
            }
            break;
          }
        }
      }

      if (aiDoorState.phase !== 'outside' && aiDoorState.exitDoor && aiDoorState.door) {
        if (aiDoorState.phase === 'entering') {
          const AI_ENTER_DUR = 0.34;
          aiDoorState.timer += dt;
          const t = Math.min(1, aiDoorState.timer / AI_ENTER_DUR);
          const d = aiDoorState.door;
          const openAmt = t < 0.35 ? t / 0.35 : t < 0.78 ? 1.0 : Math.max(0, 1 - (t - 0.78) / 0.22);
          activeDoorAnimRef.current = { door: d, openAmount: openAmt };
          aiPos.current.set(
            THREE.MathUtils.lerp(d.outsideX, d.insideX, t),
            0,
            THREE.MathUtils.lerp(d.outsideZ, d.insideZ, t),
          );
          aiVel.current.set(0, 0, 0);
          if (aiCharacterGroup.current) {
            aiCharacterGroup.current.visible = true;
            aiCharacterGroup.current.position.copy(aiPos.current);
            aiCharacterGroup.current.rotation.y = Math.atan2(-d.normalX, -d.normalZ);
          }
          if (t >= 1) {
            aiDoorState.phase = 'inside';
            aiDoorState.timer = 0;
            activeDoorAnimRef.current = null;
            aiPos.current.set(d.buildingCenterX, 0, d.buildingCenterZ);
            syncLitBuildingId(d.buildingId);
            const existingHomeowner = homeownerStateByBuildingRef.current.get(d.buildingId);
            if (existingHomeowner) {
              onBuildingEntered(existingHomeowner);
            }
            if (aiCharacterGroup.current) aiCharacterGroup.current.visible = false;
          }
        } else if (aiDoorState.phase === 'inside') {
          aiDoorState.timer += dt;
          aiVel.current.set(0, 0, 0);
          if (aiCharacterGroup.current) aiCharacterGroup.current.visible = false;
          if (aiDoorState.timer >= aiDoorState.holdDuration) {
            const ex = aiDoorState.exitDoor;
            aiDoorState.phase = 'exiting';
            aiDoorState.timer = 0;
            aiPos.current.set(ex.insideX, 0, ex.insideZ);
            if (pDoor.buildingId !== aiDoorState.buildingId) {
              syncLitBuildingId(null);
            }
            if (aiCharacterGroup.current) {
              aiCharacterGroup.current.visible = true;
              aiCharacterGroup.current.position.copy(aiPos.current);
              aiCharacterGroup.current.rotation.y = Math.atan2(ex.normalX, ex.normalZ);
            }
            if (canPerceiveOpponent && aiPos.current.distanceTo(playerPos.current) < 24) {
              soundEffects.playDoorToggle(false);
            }
          }
        } else if (aiDoorState.phase === 'exiting') {
          const AI_EXIT_DUR = 0.32;
          aiDoorState.timer += dt;
          const t = Math.min(1, aiDoorState.timer / AI_EXIT_DUR);
          const ex = aiDoorState.exitDoor;
          const doorHalf = Math.floor(settings.worldSize / 2);
          const doorMin = -doorHalf + MAP_BOUND_MARGIN;
          const doorMax = doorHalf - MAP_BOUND_MARGIN;
          const safeOutX = THREE.MathUtils.clamp(ex.outsideX, doorMin, doorMax);
          const safeOutZ = THREE.MathUtils.clamp(ex.outsideZ, doorMin, doorMax);
          const openAmt = t < 0.3 ? t / 0.3 : t < 0.72 ? 1.0 : Math.max(0, 1 - (t - 0.72) / 0.28);
          activeDoorAnimRef.current = { door: ex, openAmount: openAmt };
          aiPos.current.set(
            THREE.MathUtils.lerp(ex.insideX, safeOutX, t),
            0,
            THREE.MathUtils.lerp(ex.insideZ, safeOutZ, t),
          );
          aiVel.current.set(0, 0, 0);
          if (aiCharacterGroup.current) {
            aiCharacterGroup.current.visible = true;
            aiCharacterGroup.current.position.copy(aiPos.current);
            aiCharacterGroup.current.rotation.y = Math.atan2(ex.normalX, ex.normalZ);
          }
          if (t >= 1) {
            const exitedBuildingId = aiDoorState.buildingId;
            const wasEvicted = aiDoorState.evicted;
            aiPos.current.set(safeOutX, 0, safeOutZ);
            aiDoorState.phase = 'outside';
            aiDoorState.buildingId = null;
            aiDoorState.door = null;
            aiDoorState.exitDoor = null;
            aiDoorState.timer = 0;
            aiDoorState.cooldown = 4.5;
            aiDoorState.evicted = false;
            activeDoorAnimRef.current = null;
            if (pDoor.buildingId !== exitedBuildingId) {
              syncLitBuildingId(null);
            }
            if (wasEvicted) {
              aiStunTimer.current = HOMEOWNER_EVICT_STUN_DURATION;
              aiStumbleTimer.current = 0.28;
              aiStumbleVelocity.current.set(ex.normalX * 12.0, 0, ex.normalZ * 12.0);
              aiIsGrounded.current = true;
              aiLandingAnimTimer.current = 0.25;
              aiLastFallDist.current = 3.5;
              if (canPerceiveOpponent && aiPos.current.distanceTo(playerPos.current) < 24) {
                soundEffects.playDoorToggle(false);
              }
            }
            aiPath.current = [];
            aiPathIndex.current = 0;
          }
        }
      }

      if (aiCharacterGroup.current && aiDoorState.phase === 'outside') {
        aiCharacterGroup.current.position.copy(aiPos.current);
        const isOnLadder =
          aiPhysicsOutput.isClimbing ||
          aiPhysicsOutput.isLadderSliding ||
          aiPhysicsOutput.isLadderHanging ||
          aiPhysicsOutput.isLadderMounting;
        if (isOnLadder) {
          const targetAngle = aiPhysicsOutput.ladderFaceAngle;
          const currentAngle = aiCharacterGroup.current.rotation.y;
          const diff = Math.atan2(
            Math.sin(targetAngle - currentAngle),
            Math.cos(targetAngle - currentAngle),
          );
          aiCharacterGroup.current.rotation.y += diff * Math.min(1, dt * 12);
        } else if (
          (aiPhysicsOutput.pMoving || aiSearchLookTimer.current > 0) &&
          !aiPhysicsOutput.effectiveStunned
        ) {
          const targetAngle = Math.atan2(aiPhysicsOutput.pDir.x, aiPhysicsOutput.pDir.z);
          const currentAngle = aiCharacterGroup.current.rotation.y;
          const diff = Math.atan2(
            Math.sin(targetAngle - currentAngle),
            Math.cos(targetAngle - currentAngle),
          );
          aiCharacterGroup.current.rotation.y += diff * Math.min(1, dt * 10);
        }
      }

      slot0.doorState = aiDoorStateRef.current;
      const slot0Gaze = syncAIVisualsAndGaze(
        aiContext,
        aiPhysicsOutput,
        decision.aiInput,
        decision.aiHasVisualContact,
        decision.aiHasHeardNoise,
        decision.isAISeeker,
        {
          dt,
          status,
          mode: props.mode,
          worldSize: settings.worldSize,
          sGrid: mapData.sGrid,
          wheatCells,
          playerPos: playerPos.current,
          playerSpeed: smoothedMoveSpeed.current,
          playerIsRunning: physicsOutput.isRunning,
          playerIsRolling: physicsOutput.isRolling,
          collisionGrid: mapData.collisionGrid,
          alwaysShowAI,
          aiCharacterGroup: aiCharacterGroup.current,
          aiStaminaFill: aiStaminaFill.current,
          aiStaminaGroup: aiStaminaGroup.current,
          playerLookAtTarget,
          playerSeesAiRef,
          onEmojiChange: setAiEmoji,
          aiIsIndoors: aiDoorStateRef.current.phase === 'inside',
          aiIsCaught: slot0.caught,
          aiInvisible: slot0InvisibleNow,
          playerHasRadar: playerHasRadarNow,
          deferPlayerGaze: true,
        },
      );

      // Aggregate multi-AI gaze, wheat parting, indoor lighting, door animations, and danger pulse
      let playerSeesAnyAi = slot0Gaze.playerSeesAi && !slot0.caught;
      let nearestVisibleAiDist = playerSeesAnyAi && slot0Gaze.distBetween <= 16.0 ? slot0Gaze.distBetween : Infinity;
      let nearestVisibleAiPos: THREE.Vector3 | null =
        nearestVisibleAiDist < Infinity ? aiPos.current : null;

      let closestSeekerDist =
        !isPlayerSeeker && !slot0.caught && slot0.doorState.phase === 'outside'
          ? slot0Gaze.distBetween
          : Infinity;

      const litSet = litBuildingIdsRef.current;
      litSet.clear();
      if (pDoor.phase === 'inside' && pDoor.buildingId) litSet.add(pDoor.buildingId);
      if (aiDoorStateRef.current.phase === 'inside' && aiDoorStateRef.current.buildingId) {
        litSet.add(aiDoorStateRef.current.buildingId);
      }

      const wheatArr = wheatAiPositionsRef.current;
      wheatArr[0].set(
        aiPos.current.x,
        aiPos.current.y,
        aiPos.current.z,
        !slot0.caught && aiDoorStateRef.current.phase === 'outside' && (alwaysShowAI || slot0Gaze.playerSeesAi)
          ? 1.0
          : 0.0,
      );

      const extraDoorAnims = activeDoorAnimsRef.current;
      extraDoorAnims.length = 0;

      // Extra AI slots (1..activeAiCount-1)
      let emojisChanged = false;
      const nextExtraEmojis = extraAiEmojisRef.current;
      for (let si = 1; si < MAX_AI_COUNT; si++) {
        const sl = aiSlots[si];
        if (si >= activeAiCount) {
          wheatArr[si].set(9999, 0, 9999, 0);
          if (sl.characterGroupRef.current && sl.characterGroupRef.current.visible) {
            sl.characterGroupRef.current.visible = false;
          }
          continue;
        }
        if (sl.caught) {
          if (sl.caughtAnimTimer > 0) {
            sl.caughtAnimTimer = Math.max(0, sl.caughtAnimTimer - dt);
            if (sl.characterGroupRef.current) {
              sl.characterGroupRef.current.visible = sl.caughtAnimTimer > 0;
            }
          } else if (sl.characterGroupRef.current && sl.characterGroupRef.current.visible) {
            sl.characterGroupRef.current.visible = false;
          }
          sl.context.noiseLevelRef.current = 0;
          sl.playerSeesRef.current = false;
          wheatArr[si].set(9999, 0, 9999, 0);
          continue;
        }

        const slCtx = sl.context;
        const slInvis = hasPowerup(sl.powerups, 'invisibility');
        const slRadar = hasPowerup(sl.powerups, 'radar');
        writeActivePowerupsToVisual(sl.powerups, (slCtx.visualStateRef.current.activePowerups ??= {}));
        slCtx.visualStateRef.current.ghostAlpha = slInvis ? 0.12 : 1.0;

        // Per-slot hide-prop bin spotting
        let slSpotsProp = false;
        if (playerInHideProp && pDoor.hideProp) {
          const hp = pDoor.hideProp;
          const distP = Math.hypot(slCtx.pos.current.x - hp.worldX, slCtx.pos.current.z - hp.worldZ);
          const fresh = canAiSpotPlayerInHideProp(
            hp,
            slCtx.pos.current.x,
            slCtx.pos.current.y,
            slCtx.pos.current.z,
            Boolean(slCtx.visualStateRef.current.isRunning),
            slCtx.smoothedMoveSpeed.current,
            slCtx.isRolling.current,
            mapData.collisionGrid,
          );
          if (hp.kind === 'bin') {
            if (fresh) sl.binSpottedPlayer = true;
            else if (distP > HIDE_PROP_SPOT_RANGE) sl.binSpottedPlayer = false;
            slSpotsProp =
              fresh ||
              (sl.binSpottedPlayer &&
                distP <= HIDE_PROP_SPOT_RANGE &&
                mapData.collisionGrid.hasLineOfSight3D(
                  slCtx.pos.current.x,
                  slCtx.pos.current.y + BIN_SPOT_EYE_HEIGHT,
                  slCtx.pos.current.z,
                  hp.worldX,
                  HIDE_PROP_PEEK_HEAD_Y,
                  hp.worldZ,
                ));
          } else {
            slSpotsProp = fresh;
          }
        }

        const allies = alliedPositionsScratchRef.current;
        allies.length = 0;
        for (let oi = 0; oi < activeAiCount; oi++) {
          if (oi === si) continue;
          const other = aiSlots[oi];
          if (!other.caught && other.doorState.phase === 'outside') {
            allies.push(other.context.pos.current);
          }
        }

        const slDecision = updateAIDecisionAndInput(slCtx, {
          dt,
          status: isPrepIntro ? GameStatus.PAUSED : status,
          mode: props.mode,
          currentRound: props.match.currentRound,
          worldSize: settings.worldSize,
          addDestinationMode: false,
          playerPos: (() => {
            if (activeAiCount > 1 && props.mode === GameMode.HIDE_AND_SEEK && seekerAiIdx >= 0) {
              if (seekerAiIdx === si) {
                let bestDistSq = playerPos.current.distanceToSquared(slCtx.pos.current);
                let target: THREE.Vector3 =
                  slSpotsProp && pDoor.hideProp
                    ? aiPerceivedPosScratchRef.current.set(pDoor.hideProp.worldX, 0, pDoor.hideProp.worldZ)
                    : playerPos.current;
                for (let oi = 0; oi < activeAiCount; oi++) {
                  if (oi === si) continue;
                  const other = aiSlots[oi];
                  if (other.caught || other.doorState.phase !== 'outside') continue;
                  const dSq = other.context.pos.current.distanceToSquared(slCtx.pos.current);
                  if (dSq < bestDistSq) {
                    bestDistSq = dSq;
                    target = other.context.pos.current;
                  }
                }
                return aiTargetScratchRef.current.copy(target);
              }
              return aiTargetScratchRef.current.copy(aiSlots[seekerAiIdx].context.pos.current);
            }
            return slSpotsProp && pDoor.hideProp
              ? aiPerceivedPosScratchRef.current.set(pDoor.hideProp.worldX, 0, pDoor.hideProp.worldZ)
              : playerPos.current;
          })(),
          playerVel: playerVel.current,
          playerNoiseLevel:
            !canPerceiveOpponent && !isPlayerSeeker
              ? 0
              : Math.max(physicsOutput.noiseLevel ?? 0, nearbyCarAlarmActive ? CAR_ALARM_NOISE : 0),
          collisionGrid: mapData.collisionGrid,
          bGrid: mapData.bGrid,
          wGrid: mapData.wGrid,
          ladderZones: mapData.ladderZones ?? [],
          navGraph,
          onEmojiChange: (emoji) => {
            if (nextExtraEmojis[si - 1] !== emoji) {
              nextExtraEmojis[si - 1] = emoji;
              emojisChanged = true;
            }
          },
          activeFlags:
            status === GameStatus.PLAYING
              ? activeAiCount > 1
                ? flagsRef.current.filter((f) => !roundScoringRef.current.aiFlagSets[si].has(f.id))
                : flagsRef.current
              : undefined,
          playerHiddenInWheat:
            !playerInHideProp &&
            playerPos.current.y < 0.6 &&
            wheatCells.has(
              worldToIndex(playerPos.current.x, Math.floor(settings.worldSize / 2), settings.worldSize) *
                settings.worldSize +
                worldToIndex(playerPos.current.z, Math.floor(settings.worldSize / 2), settings.worldSize),
            ) &&
            !!visualStateRef.current.isHiding &&
            !physicsOutput.pMoving,
          playerHidePropVisibility: playerInHideProp
            ? slSpotsProp
              ? 'spotted'
              : 'concealed'
            : 'none',
          wheatCells,
          playerSpeed: smoothedMoveSpeed.current,
          playerIsRunning: physicsOutput.isRunning,
          playerIsRolling: physicsOutput.isRolling,
          assist: aiAssistRef.current,
          isSeekerOverride:
            props.mode === GameMode.HIDE_AND_SEEK &&
            (activeAiCount > 1 ? seekerAiIdx === si : !isPlayerSeeker),
          playerInvisible: playerInvisibleNow,
          radarRevealPlayer: slRadar,
          aiIndex: si,
          aiTotal: activeAiCount,
          alliedAiPositions: allies,
          nearbyPowerups: nearbyPwrScratch,
        });

        const slDoor = sl.doorState;
        if (slDoor.cooldown > 0) slDoor.cooldown = Math.max(0, slDoor.cooldown - dt);
        const slDoorIntercepted = slDoor.phase !== 'outside';
        if (slDoorIntercepted) {
          const rate = slDoor.phase === 'inside' ? STAMINA_RECOVERY_IDLE : STAMINA_RECOVERY_WALK;
          slCtx.stamina.current = Math.min(STAMINA_MAX, slCtx.stamina.current + rate * dt);
        }

        const slPhys = slDoorIntercepted
          ? {
              isRunning: false,
              isCharging: false,
              isRolling: false,
              pMoving: slDoor.phase === 'entering' || slDoor.phase === 'exiting',
              pDir: doorScratchVec.set(slCtx.lastDir.current.x, 0, slCtx.lastDir.current.y),
              effectiveStunned: false,
              isStumbling: false,
              isGrounded: true,
              isClimbing: false,
              ladderFaceAngle: 0,
              isLadderSliding: false,
              isNearLadder: false,
              isLadderHanging: false,
              isLadderMounting: false,
              noiseLevel: 0,
              landingFactor: 0,
              fallDistance: 0,
              justLanded: false,
              isWallClimbing: false,
              wallClimbProgress: 0,
            }
          : updatePlayerPhysics(
              dt,
              slCtx.pos.current,
              slCtx.vel.current,
              slCtx.isGrounded,
              slCtx.isCharging,
              slCtx.landingAnimTimer,
              slCtx.jumpDelayTimer,
              slCtx.airTimeHighPoint,
              slCtx.stamina,
              slCtx.stunTimer,
              slCtx.stunTimer.current > 0,
              dummyKeysRef,
              slCtx.lastDir,
              slCtx.jumpPressedPrev,
              settings.playerSpeed,
              mapData.collisionGrid,
              mapData.bGrid,
              mapData.wGrid,
              settings.worldSize,
              slDecision.aiCanMove,
              slCtx.rollTimer,
              slCtx.jumpBufferTimer,
              slCtx.isRolling,
              slCtx.stumbleTimer,
              slCtx.stumbleVelocity,
              camera,
              slCtx.lastFallDist,
              mapData.riverOrientation ?? -1,
              settings.riverFlow,
              mapData.ladderZones ?? [],
              slDecision.aiInput,
              slCtx.ladderState,
              slCtx.pos.current.y < 0.6 &&
                wheatCells.has(
                  worldToIndex(slCtx.pos.current.x, Math.floor(settings.worldSize / 2), settings.worldSize) *
                    settings.worldSize +
                    worldToIndex(slCtx.pos.current.z, Math.floor(settings.worldSize / 2), settings.worldSize),
                ),
              getPowerupModifiers(sl.powerups),
            );

        slCtx.noiseLevelRef.current = canPerceiveOpponent ? (slPhys.noiseLevel ?? 0) : 0;

        // Per-slot audio tracking & stereo playback
        if (canPerceiveOpponent && slDoor.phase === 'outside') {
          const sIx = worldToIndex(
            slCtx.pos.current.x,
            Math.floor(settings.worldSize / 2),
            settings.worldSize,
          );
          const sIz = worldToIndex(
            slCtx.pos.current.z,
            Math.floor(settings.worldSize / 2),
            settings.worldSize,
          );
          const sSurf = mapData.sGrid[sIx]?.[sIz] ?? 0;
          const sSurfaceKind = resolveSurfaceKind(sSurf, slCtx.pos.current.y);
          const slInWheatNow =
            slCtx.pos.current.y < 0.6 && wheatCells.has(sIx * settings.worldSize + sIz);
          const distP = slCtx.pos.current.distanceTo(playerPos.current);
          if (distP < 36) {
            const slEvents = advanceMovementAudioTracker(sl.audioTracker, {
              dt,
              surface: sSurfaceKind,
              isMoving: slPhys.pMoving,
              isRunning: slPhys.isRunning,
              isGrounded: slPhys.isGrounded,
              isRolling: slPhys.isRolling,
              isStunned: slPhys.effectiveStunned,
              isClimbing: slPhys.isClimbing,
              isLadderSliding: slPhys.isLadderSliding,
              isWallClimbing: slPhys.isWallClimbing,
              justLanded: slPhys.justLanded,
              fallDistance: slPhys.fallDistance,
              velY: slCtx.vel.current.y,
              moveSpeed: slCtx.smoothedMoveSpeed.current,
            });
            if (
              distP < 24.0 &&
              (slEvents.jump ||
                slEvents.land ||
                slEvents.footstep ||
                slEvents.ladderStep ||
                slEvents.wallClimb)
            ) {
              const dxSl = slCtx.pos.current.x - playerPos.current.x;
              const dzSl = slCtx.pos.current.z - playerPos.current.z;
              audioCamRightRef.current.set(1, 0, 0).applyQuaternion(camera.quaternion);
              audioCamRightRef.current.y = 0;
              const rightLen = Math.hypot(audioCamRightRef.current.x, audioCamRightRef.current.z);
              const invDist = distP > 0.01 ? 1 / distP : 0;
              const pan =
                rightLen > 0.01
                  ? (dxSl * invDist * (audioCamRightRef.current.x / rightLen) +
                      dzSl * invDist * (audioCamRightRef.current.z / rightLen)) *
                    0.85
                  : 0;

              if (slEvents.jump) {
                soundEffects.playJump({
                  surface: sSurfaceKind,
                  isRunning: slPhys.isRunning,
                  distance: distP,
                  pan,
                  isOpponent: true,
                });
              }
              if (slEvents.land) {
                soundEffects.playLand({
                  surface: sSurfaceKind,
                  fallDistance: slEvents.fallDistance,
                  isRolling: slPhys.isRolling,
                  isHardImpact: slPhys.effectiveStunned,
                  distance: distP,
                  pan,
                  isOpponent: true,
                });
              }
              if (slEvents.footstep && !hasPowerup(sl.powerups, 'invisibility')) {
                soundEffects.playFootstep({
                  surface: sSurfaceKind,
                  speedRatio: slEvents.speedRatio,
                  isRunning: slPhys.isRunning,
                  isInWheat: slInWheatNow,
                  stepIndex: slEvents.stepIndex,
                  distance: distP,
                  pan,
                  isOpponent: true,
                });
              }
              if (slEvents.ladderStep) {
                soundEffects.playLadderStep({
                  isSliding: slEvents.ladderSliding,
                  stepIndex: slEvents.ladderStepIndex,
                  distance: distP,
                  pan,
                  isOpponent: true,
                });
              }
              if (slEvents.wallClimb) {
                soundEffects.playWallClimb({ distance: distP, pan, isOpponent: true });
              }
            }
          }
        }

        // Update transform
        if (sl.characterGroupRef.current && slDoor.phase === 'outside') {
          sl.characterGroupRef.current.position.copy(slCtx.pos.current);
          const onLad =
            slPhys.isClimbing || slPhys.isLadderSliding || slPhys.isLadderHanging || slPhys.isLadderMounting;
          if (onLad) {
            const diff = Math.atan2(
              Math.sin(slPhys.ladderFaceAngle - sl.characterGroupRef.current.rotation.y),
              Math.cos(slPhys.ladderFaceAngle - sl.characterGroupRef.current.rotation.y),
            );
            sl.characterGroupRef.current.rotation.y += diff * Math.min(1, dt * 12);
          } else if ((slPhys.pMoving || slCtx.searchLookTimer.current > 0) && !slPhys.effectiveStunned) {
            const targetAngle = Math.atan2(slPhys.pDir.x, slPhys.pDir.z);
            const diff = Math.atan2(
              Math.sin(targetAngle - sl.characterGroupRef.current.rotation.y),
              Math.cos(targetAngle - sl.characterGroupRef.current.rotation.y),
            );
            sl.characterGroupRef.current.rotation.y += diff * Math.min(1, dt * 10);
          }
        }

        // Light building if inside
        if (slDoor.phase === 'inside' && slDoor.buildingId) {
          litSet.add(slDoor.buildingId);
        }

        const slGaze = syncAIVisualsAndGaze(
          slCtx,
          slPhys,
          slDecision.aiInput,
          slDecision.aiHasVisualContact,
          slDecision.aiHasHeardNoise,
          slDecision.isAISeeker,
          {
            dt,
            status,
            mode: props.mode,
            worldSize: settings.worldSize,
            sGrid: mapData.sGrid,
            wheatCells,
            playerPos: playerPos.current,
            playerSpeed: smoothedMoveSpeed.current,
            playerIsRunning: physicsOutput.isRunning,
            playerIsRolling: physicsOutput.isRolling,
            collisionGrid: mapData.collisionGrid,
            alwaysShowAI,
            aiCharacterGroup: sl.characterGroupRef.current,
            aiStaminaFill: sl.staminaFillRef.current,
            aiStaminaGroup: sl.staminaGroupRef.current,
            playerLookAtTarget,
            playerSeesAiRef: sl.playerSeesRef,
            onEmojiChange: (emoji) => {
              if (nextExtraEmojis[si - 1] !== emoji) {
                nextExtraEmojis[si - 1] = emoji;
                emojisChanged = true;
              }
            },
            aiIsIndoors: slDoor.phase === 'inside',
            aiIsCaught: sl.caught,
            aiInvisible: slInvis,
            playerHasRadar: playerHasRadarNow,
            deferPlayerGaze: true,
          },
        );
        sl.playerSeesRef.current = slGaze.playerSeesAi;

        if (slGaze.playerSeesAi) {
          playerSeesAnyAi = true;
          if (slGaze.distBetween <= 16.0 && slGaze.distBetween < nearestVisibleAiDist) {
            nearestVisibleAiDist = slGaze.distBetween;
            nearestVisibleAiPos = slCtx.pos.current;
          }
        }
        if (!isPlayerSeeker && slDoor.phase === 'outside' && slGaze.distBetween < closestSeekerDist) {
          closestSeekerDist = slGaze.distBetween;
        }
        wheatArr[si].set(
          slCtx.pos.current.x,
          slCtx.pos.current.y,
          slCtx.pos.current.z,
          slDoor.phase === 'outside' && (alwaysShowAI || slGaze.playerSeesAi) ? 1.0 : 0.0,
        );
      }
      if (emojisChanged) {
        setExtraAiEmojis([nextExtraEmojis[0], nextExtraEmojis[1], nextExtraEmojis[2]]);
      }

      playerSeesAiRef.current = playerSeesAnyAi;
      playerLookAtTarget.current = nearestVisibleAiPos;

      // Danger proximity pulse when player is Hider and Seekers close in (< 14m)
      if (onDangerPulseChange) {
        const nextDanger =
          status === GameStatus.PLAYING &&
          props.mode === GameMode.HIDE_AND_SEEK &&
          !isPlayerSeeker &&
          closestSeekerDist < 14.0
            ? Math.max(0, Math.min(1, 1.0 - closestSeekerDist / 14.0))
            : 0;
        dangerPulseSyncTimerRef.current += dt;
        if (
          dangerPulseSyncTimerRef.current >= 0.1 ||
          (nextDanger === 0 && lastDangerPulseRef.current !== 0)
        ) {
          dangerPulseSyncTimerRef.current = 0;
          if (Math.abs(nextDanger - lastDangerPulseRef.current) > 0.03) {
            lastDangerPulseRef.current = nextDanger;
            onDangerPulseChange(nextDanger);
          }
        }
      }

      // Gaze Priority (highest -> lowest):
      // 1. Falling landing spot  2. Other character  3. Nearby ladder
      // 4. Predicted movement direction  5. Next corner  6. Building ledge (when elevated)
      streetGlanceClockRef.current += dt;
      const sg = playerStreetGlanceRef.current;

      const fwdX = playerLastDir.current.x;
      const fwdZ = playerLastDir.current.y;
      const fwdLen = Math.hypot(fwdX, fwdZ);
      const nx = fwdLen > 0.1 ? fwdX / fwdLen : sg.prevFwdX;
      const nz = fwdLen > 0.1 ? fwdZ / fwdLen : sg.prevFwdZ;
      // Cross product > 0 => steering left (side 0), < 0 => steering right (side 1)
      const turnCross = sg.prevFwdX * nz - sg.prevFwdZ * nx;
      const turningIntoSide: -1 | 0 | 1 = turnCross > 0.03 ? 0 : turnCross < -0.03 ? 1 : -1;
      if (fwdLen > 0.1) {
        sg.prevFwdX = THREE.MathUtils.lerp(sg.prevFwdX, nx, Math.min(1, dt * 6));
        sg.prevFwdZ = THREE.MathUtils.lerp(sg.prevFwdZ, nz, Math.min(1, dt * 6));
      }

      // Priority 1: Falling Look-At-Landing (overrides even other character)
      let hasHigherPriorityGaze = false;
      if (
        status === GameStatus.PLAYING &&
        !physicsOutput.isGrounded &&
        !physicsOutput.isClimbing &&
        !physicsOutput.isWallClimbing &&
        !physicsOutput.isLadderSliding &&
        playerVel.current.y < -0.5
      ) {
        const half = settings.worldSize / 2;
        const mapBound = half - 0.5;
        const px = playerPos.current.x;
        const py = playerPos.current.y;
        const pz = playerPos.current.z;
        const vy = playerVel.current.y;
        const cIx = worldToIndex(px, half, settings.worldSize);
        const cIz = worldToIndex(pz, half, settings.worldSize);
        const groundBelow = mapData.bGrid[cIx]?.[cIz] ?? 0;
        const heightAbove = Math.max(0.2, py - groundBelow);
        const g = 25.0;
        const tLand = Math.min(0.75, (vy + Math.sqrt(vy * vy + 2 * g * heightAbove)) / g);
        const landX = THREE.MathUtils.clamp(px + playerVel.current.x * tLand, -mapBound, mapBound);
        const landZ = THREE.MathUtils.clamp(pz + playerVel.current.z * tLand, -mapBound, mapBound);
        const lIx = worldToIndex(landX, half, settings.worldSize);
        const lIz = worldToIndex(landZ, half, settings.worldSize);
        const landY = mapData.bGrid[lIx]?.[lIz] ?? 0;
        sg.target.set(landX, landY, landZ);
        playerLookAtTarget.current = sg.target;
        hasHigherPriorityGaze = true;
      }

      // Also apply Priority 1 (falling landing spot) to AI gaze
      if (
        status === GameStatus.PLAYING &&
        !aiPhysicsOutput.isGrounded &&
        !aiPhysicsOutput.isClimbing &&
        !aiPhysicsOutput.isWallClimbing &&
        !aiPhysicsOutput.isLadderSliding &&
        aiVel.current.y < -1.5
      ) {
        const half = settings.worldSize / 2;
        const mapBound = half - 0.5;
        const ax = aiPos.current.x;
        const ay = aiPos.current.y;
        const az = aiPos.current.z;
        const vy = aiVel.current.y;
        const cIx = worldToIndex(ax, half, settings.worldSize);
        const cIz = worldToIndex(az, half, settings.worldSize);
        const groundBelow = mapData.bGrid[cIx]?.[cIz] ?? 0;
        const heightAbove = Math.max(0.2, ay - groundBelow);
        const g = 25.0;
        const tLand = Math.min(0.75, (vy + Math.sqrt(vy * vy + 2 * g * heightAbove)) / g);
        const landX = THREE.MathUtils.clamp(ax + aiVel.current.x * tLand, -mapBound, mapBound);
        const landZ = THREE.MathUtils.clamp(az + aiVel.current.z * tLand, -mapBound, mapBound);
        const lIx = worldToIndex(landX, half, settings.worldSize);
        const lIz = worldToIndex(landZ, half, settings.worldSize);
        const landY = mapData.bGrid[lIx]?.[lIz] ?? 0;
        aiLookAtTarget.current = doorScratchVec.set(landX, landY, landZ);
      }

      // Priority 2: Other character (already populated in playerLookAtTarget.current if visible)
      if (!hasHigherPriorityGaze && playerLookAtTarget.current !== null) {
        hasHigherPriorityGaze = true;
      }

      // Priority 3: Nearby ladder
      if (
        !hasHigherPriorityGaze &&
        status === GameStatus.PLAYING &&
        mapData.ladderZones &&
        mapData.ladderZones.length > 0 &&
        !physicsOutput.isClimbing &&
        !physicsOutput.isRolling
      ) {
        const px = playerPos.current.x;
        const py = playerPos.current.y;
        const pz = playerPos.current.z;
        let bestDist = 3.6;
        let bestLadderX = 0;
        let bestLadderY = 0;
        let bestLadderZ = 0;
        let foundLadder = false;
        for (let li = 0; li < mapData.ladderZones.length; li++) {
          const lz = mapData.ladderZones[li];
          if (py < lz.minY - 0.6 || py > lz.maxY + 1.0) continue;
          const d = Math.hypot(lz.railX - px, lz.railZ - pz);
          if (d < bestDist) {
            bestDist = d;
            bestLadderX = lz.railX;
            bestLadderY = Math.min(lz.maxY, py + 1.4);
            bestLadderZ = lz.railZ;
            foundLadder = true;
          }
        }
        if (foundLadder) {
          sg.target.set(bestLadderX, bestLadderY, bestLadderZ);
          playerLookAtTarget.current = sg.target;
          hasHigherPriorityGaze = true;
        }
      }

      // Priority 4: Predicted movement direction (when sprinting or actively moving forward)
      if (
        !hasHigherPriorityGaze &&
        status === GameStatus.PLAYING &&
        physicsOutput.isRunning &&
        fwdLen > 0.1
      ) {
        sg.target.set(
          playerPos.current.x + nx * 6.0,
          playerPos.current.y + 1.4,
          playerPos.current.z + nz * 6.0,
        );
        playerLookAtTarget.current = sg.target;
        hasHigherPriorityGaze = true;
      }

      // Priority 5: Next corner / side street glance
      const canScanStreets =
        status === GameStatus.PLAYING &&
        !hasHigherPriorityGaze &&
        playerLookAtTarget.current === null &&
        physicsOutput.pMoving &&
        physicsOutput.isGrounded &&
        !physicsOutput.isRunning &&
        !physicsOutput.isRolling &&
        !physicsOutput.effectiveStunned &&
        !physicsOutput.isClimbing &&
        visualStateRef.current.currentSurface !== 1;

      if (!canScanStreets) {
        sg.active = false;
        sg.timer = 0;
      } else if (sg.active) {
        // If player is turning into the opposite street, cancel old glance immediately
        if (turningIntoSide !== -1 && sg.lastSide !== -1 && turningIntoSide !== sg.lastSide) {
          sg.active = false;
          sg.timer = 0;
        } else {
          sg.timer -= dt;
          if (sg.timer <= 0) {
            sg.active = false;
            sg.timer = 0;
          } else {
            playerLookAtTarget.current = sg.target;
          }
        }
      } else if (fwdLen > 0.1) {
        const px = playerPos.current.x;
        const py = playerPos.current.y;
        const pz = playerPos.current.z;
        const half = settings.worldSize / 2;
        const nowClock = streetGlanceClockRef.current;
        const checkedMap = playerCheckedStreetsRef.current;

        // Anticipate upcoming side streets 4.2m–6.2m ahead, prioritizing the side being entered
        const mapBound = half - 1.5;
        let foundAnticipatedStreet = false;
        const cooldownOk = turningIntoSide !== -1 || nowClock - sg.lastSwitchTime >= 1.6;
        if (cooldownOk) {
          const firstSide: 0 | 1 = turningIntoSide === 1 ? 1 : 0;
          const secondSide: 0 | 1 = firstSide === 0 ? 1 : 0;
          const sideOrder: readonly (0 | 1)[] = [firstSide, secondSide];

          for (let distIdx = 0; distIdx < 2 && !foundAnticipatedStreet; distIdx++) {
            const lookAhead = distIdx === 0 ? 4.2 : 6.2;
            const aheadX = px + nx * lookAhead;
            const aheadZ = pz + nz * lookAhead;
            if (Math.abs(aheadX) > mapBound || Math.abs(aheadZ) > mapBound) continue;

            for (let sIdx = 0; sIdx < 2; sIdx++) {
              const side = sideOrder[sIdx];
              const isEnteringThisSide = turningIntoSide === side;
              // Prevent flipping to the opposite side in under 2.5s unless actively turning into it
              if (
                !isEnteringThisSide &&
                sg.lastSide !== -1 &&
                sg.lastSide !== side &&
                nowClock - sg.lastSwitchTime < 2.5
              ) {
                continue;
              }

              const sxDir = side === 0 ? -nz : nz;
              const szDir = side === 0 ? nx : -nx;
              const mouthX = aheadX + sxDir * 1.6;
              const mouthZ = aheadZ + szDir * 1.6;
              const nearX = aheadX + sxDir * 3.2;
              const nearZ = aheadZ + szDir * 3.2;
              const farX = aheadX + sxDir * 6.5;
              const farZ = aheadZ + szDir * 6.5;

              // Never glance outside the map perimeter
              if (
                Math.abs(nearX) > mapBound ||
                Math.abs(nearZ) > mapBound ||
                Math.abs(farX) > mapBound ||
                Math.abs(farZ) > mapBound
              ) {
                continue;
              }

              const nIx = worldToIndex(nearX, half, settings.worldSize);
              const nIz = worldToIndex(nearZ, half, settings.worldSize);
              const fIx = worldToIndex(farX, half, settings.worldSize);
              const fIz = worldToIndex(farZ, half, settings.worldSize);

              const nearOpen = mapData.bGrid[nIx]?.[nIz] === 0 && mapData.wGrid[nIx]?.[nIz] !== 1;
              const farOpen = mapData.bGrid[fIx]?.[fIz] === 0 && mapData.wGrid[fIx]?.[fIz] !== 1;

              if (nearOpen && farOpen) {
                const key = `${Math.round(nearX / 4)},${Math.round(nearZ / 4)}`;
                const lastChecked = checkedMap.get(key) ?? -99;
                if (nowClock - lastChecked >= 12.0) {
                  // Only need clear sight to the approaching corner mouth to anticipate the street
                  const canSeeCorner = mapData.collisionGrid.hasLineOfSight3D(
                    px,
                    py + 1.5,
                    pz,
                    mouthX,
                    py + 1.5,
                    mouthZ,
                  );
                  if (canSeeCorner) {
                    checkedMap.set(key, nowClock);
                    if (checkedMap.size > 48) {
                      const firstKey = checkedMap.keys().next().value;
                      if (firstKey !== undefined) checkedMap.delete(firstKey);
                    }
                    sg.target.set(farX, py + 1.5, farZ);
                    sg.active = true;
                    sg.timer = smoothedMoveSpeed.current <= 3.6 ? 0.55 : 0.4;
                    sg.lastSide = side;
                    sg.lastSwitchTime = nowClock;
                    playerLookAtTarget.current = sg.target;
                    foundAnticipatedStreet = true;
                    break;
                  }
                }
              }
            }
          }
        }
      }

      // Priority 6: Building ledge look-down when elevated and approaching a drop right ahead
      if (
        status === GameStatus.PLAYING &&
        playerLookAtTarget.current === null &&
        physicsOutput.isGrounded &&
        !physicsOutput.isRolling &&
        !physicsOutput.effectiveStunned &&
        !physicsOutput.isClimbing &&
        playerPos.current.y > 0.8 &&
        fwdLen > 0.1
      ) {
        const half = settings.worldSize / 2;
        const mapBound = half - 1.0;
        const px = playerPos.current.x;
        const py = playerPos.current.y;
        const pz = playerPos.current.z;
        const probeX = px + nx * 1.05;
        const probeZ = pz + nz * 1.05;
        if (Math.abs(probeX) <= mapBound && Math.abs(probeZ) <= mapBound) {
          const pIx = worldToIndex(probeX, half, settings.worldSize);
          const pIz = worldToIndex(probeZ, half, settings.worldSize);
          const aheadH = mapData.bGrid[pIx]?.[pIz] ?? 0;
          if (py - aheadH >= 1.5) {
            sg.target.set(probeX, aheadH, probeZ);
            playerLookAtTarget.current = sg.target;
          }
        }
      }

      // Flag Collection Check
      // - 1-AI mode: shared flags, hider wins immediately upon collecting 3 of 5.
      // - Multi-AI mode: each runner collects its own flags independently; any AI
      //   reaching 3 flags is saved with full survival points and leaves the round.
      if (
        !roundEndedRef.current &&
        status === GameStatus.PLAYING &&
        props.mode === GameMode.HIDE_AND_SEEK &&
        flagsRef.current.length > 0
      ) {
        const isPlayerHider =
          activeAiCount > 1
            ? getSeekerForRound(props.match.currentRound, activeAiCount) !== 'player'
            : props.match.currentRound % 2 !== 0;

        if (activeAiCount > 1) {
          // 1. Player as hider collects global flags for themselves
          if (isPlayerHider) {
            let playerCollectedCount = 0;
            let playerNewlyCollected = false;
            for (let i = 0; i < flagsRef.current.length; i++) {
              const flag = flagsRef.current[i];
              if (flag.collected) {
                playerCollectedCount++;
                continue;
              }
              const dx = playerPos.current.x - flag.x;
              const dz = playerPos.current.z - flag.z;
              const dy = Math.abs(playerPos.current.y - flag.y);
              if (dx * dx + dz * dz < 2.56 && dy < 2.2) {
                flag.collected = true;
                playerCollectedCount++;
                playerNewlyCollected = true;
                matchStatsRef.current.flagsCollected += 1;
              }
            }
            if (playerNewlyCollected) {
              const updated = flagsRef.current.map((f) => ({ ...f }));
              flagsRef.current = updated;
              setFlags(updated);
              onFlagsChange?.(playerCollectedCount, REQUIRED_FLAGS);
              soundEffects.playFlagCollect({
                collectedCount: playerCollectedCount,
                totalRequired: REQUIRED_FLAGS,
              });
              if (playerCollectedCount >= REQUIRED_FLAGS) {
                roundScoringRef.current.playerCaughtAt = roundScoringRef.current.roundDuration;
                roundEndedRef.current = true;
                lastRoundPlayerWonRef.current = true;
                const flagDeltas = buildMultiAiRoundDeltas(roundSeekerId, activeAiCount);
                roundScoringRef.current.pendingDeltas = flagDeltas;
                props.onRoundEnd(true, { ...matchStatsRef.current }, flagDeltas);
              }
            }
          }

          // 2. Each runner AI collects its own independent set of flags
          if (!roundEndedRef.current) {
            for (let si = 0; si < activeAiCount; si++) {
              if (si === seekerAiIdx) continue;
              const sl = aiSlots[si];
              if (sl.caught || sl.doorState.phase !== 'outside') continue;
              const hp = sl.context.pos.current;
              const aiSet = roundScoringRef.current.aiFlagSets[si];
              for (let i = 0; i < flagsRef.current.length; i++) {
                const flag = flagsRef.current[i];
                if (aiSet.has(flag.id)) continue;
                const dx = hp.x - flag.x;
                const dz = hp.z - flag.z;
                const dy = Math.abs(hp.y - flag.y);
                if (dx * dx + dz * dz < 2.56 && dy < 2.2) {
                  aiSet.add(flag.id);
                  if (aiSet.size >= REQUIRED_FLAGS) {
                    sl.caught = true;
                    sl.caughtAnimTimer = 0.45;
                    roundScoringRef.current.aiCaughtAt[si] = roundScoringRef.current.roundDuration;
                    roundScoringRef.current.aiSavedCount += 1;
                    soundEffects.playFlagCollect({
                      collectedCount: REQUIRED_FLAGS,
                      totalRequired: REQUIRED_FLAGS,
                    });
                    onPowerupToast?.(
                      `🚩 ${sl.label} pegou ${REQUIRED_FLAGS} bandeiras e se salvou!`,
                    );
                    if (isPlayerSeeker) {
                      let outCount = 0;
                      for (let ci = 0; ci < activeAiCount; ci++) {
                        if (aiSlots[ci].caught) outCount++;
                      }
                      onAiCatchProgress?.({ caught: outCount, total: activeAiCount });
                      if (outCount >= activeAiCount) {
                        roundEndedRef.current = true;
                        const playerWon = roundScoringRef.current.aiSavedCount === 0;
                        lastRoundPlayerWonRef.current = playerWon;
                        const flagDeltas = buildMultiAiRoundDeltas(roundSeekerId, activeAiCount);
                        roundScoringRef.current.pendingDeltas = flagDeltas;
                        props.onRoundEnd(playerWon, { ...matchStatsRef.current }, flagDeltas);
                      }
                    }
                    break;
                  }
                }
              }
              if (roundEndedRef.current) break;
            }
          }
        } else {
          let collectedCount = 0;
          let newlyCollected = false;

          for (let i = 0; i < flagsRef.current.length; i++) {
            const flag = flagsRef.current[i];
            if (flag.collected) {
              collectedCount++;
              continue;
            }
            let touched = false;
            if (isPlayerHider) {
              const dx = playerPos.current.x - flag.x;
              const dz = playerPos.current.z - flag.z;
              const dy = Math.abs(playerPos.current.y - flag.y);
              touched = dx * dx + dz * dz < 2.56 && dy < 2.2;
            } else {
              for (let si = 0; si < activeAiCount; si++) {
                const sl = aiSlots[si];
                if (sl.caught) continue;
                const hp = sl.context.pos.current;
                const dx = hp.x - flag.x;
                const dz = hp.z - flag.z;
                const dy = Math.abs(hp.y - flag.y);
                if (dx * dx + dz * dz < 2.56 && dy < 2.2) {
                  touched = true;
                  break;
                }
              }
            }
            if (touched) {
              flag.collected = true;
              collectedCount++;
              newlyCollected = true;
              if (isPlayerHider) {
                matchStatsRef.current.flagsCollected += 1;
              }
            }
          }

          if (newlyCollected) {
            const updated = flagsRef.current.map((f) => ({ ...f }));
            flagsRef.current = updated;
            setFlags(updated);
            onFlagsChange?.(collectedCount, REQUIRED_FLAGS);
            soundEffects.playFlagCollect({
              collectedCount,
              totalRequired: REQUIRED_FLAGS,
            });

            if (collectedCount >= REQUIRED_FLAGS) {
              roundEndedRef.current = true;
              lastRoundPlayerWonRef.current = isPlayerHider;
              props.onRoundEnd(isPlayerHider, { ...matchStatsRef.current });
            }
          }
        }
      }

      // Sample 3-second replay ring buffer (~30 Hz) during active Hide & Seek gameplay
      if (
        !roundEndedRef.current &&
        status === GameStatus.PLAYING &&
        props.mode === GameMode.HIDE_AND_SEEK
      ) {
        replayClockRef.current += dt;
        replaySampleAccRef.current += dt;
        if (replaySampleAccRef.current >= 0.033) {
          replaySampleAccRef.current = 0;
          let collectedFlagsMask = 0;
          for (let fi = 0; fi < flagsRef.current.length; fi++) {
            if (flagsRef.current[fi].collected) collectedFlagsMask |= 1 << fi;
          }
          const buf = replayBufferRef.current;
          const recordedAis =
            activeAiCount > 1
              ? aiSlots.slice(0, activeAiCount).map((sl, si) => ({
                  x: sl.context.pos.current.x,
                  y: sl.context.pos.current.y,
                  z: sl.context.pos.current.z,
                  rotY: sl.characterGroupRef.current?.rotation.y ?? 0,
                  caught: sl.caught,
                  inside: sl.doorState.phase === 'inside',
                  emoji: si === 0 ? aiEmojiRef.current : (extraAiEmojisRef.current[si - 1] ?? ''),
                  stamina: sl.context.stamina.current,
                  stunTimer: sl.context.stunTimer.current,
                  rollTimer: sl.context.rollTimer.current,
                  visual: {
                    ...sl.context.visualStateRef.current,
                    moveSpeed: sl.context.smoothedMoveSpeed.current,
                  },
                }))
              : undefined;
          buf.push({
            t: replayClockRef.current,
            px: playerPos.current.x,
            py: playerPos.current.y,
            pz: playerPos.current.z,
            pRotY: characterGroup.current?.rotation.y ?? 0,
            pVisual: { ...visualStateRef.current, moveSpeed: smoothedMoveSpeed.current },
            pStamina: stamina.current,
            pStunTimer: stunTimer.current,
            pRollTimer: rollTimer.current,
            ax: aiPos.current.x,
            ay: aiPos.current.y,
            az: aiPos.current.z,
            aRotY: aiCharacterGroup.current?.rotation.y ?? 0,
            aVisual: { ...aiVisualStateRef.current, moveSpeed: aiSmoothedMoveSpeed.current },
            aStamina: aiStamina.current,
            aStunTimer: aiStunTimer.current,
            aRollTimer: aiRollTimer.current,
            collectedFlagsMask,
            litBuildingId: litBuildingIdRef.current,
            homeownerAnger: homeownerAngerRef.current,
            playerInside: pDoor.phase === 'inside',
            aiInside: aiDoorStateRef.current.phase === 'inside',
            aiEmoji: aiEmojiRef.current,
            ais: recordedAis,
          });
          if (buf.length > 2000) {
            buf.shift();
          }
          if (fullReplayCtrlRef && buf.length >= 2) {
            fullReplayCtrlRef.current.duration = Math.max(0.1, buf[buf.length - 1].t - buf[0].t);
          }
        }
      }

      // Catch Collision Check (guarded so onRoundEnd fires at most once per round)
      if (
        !roundEndedRef.current &&
        status === GameStatus.PLAYING &&
        props.mode === GameMode.HIDE_AND_SEEK &&
        !props.godMode &&
        !props.debugMode
      ) {
        const isPlayerCatcher =
          activeAiCount > 1
            ? roundSeekerId === 'player'
            : props.match.currentRound % 2 === 0;
        const remainingSecNow = Math.max(
          0,
          roundScoringRef.current.roundDuration - roundScoringRef.current.elapsedSec,
        );

        // Multi-AI timer expiration inside VoxelSeek so exact survival/catch deltas are submitted
        if (
          activeAiCount > 1 &&
          !roundEndedRef.current &&
          roundScoringRef.current.elapsedSec >= roundScoringRef.current.roundDuration
        ) {
          roundEndedRef.current = true;
          const deltas = buildMultiAiRoundDeltas(roundSeekerId, activeAiCount);
          roundScoringRef.current.pendingDeltas = deltas;
          const playerWonByTime = !isPlayerCatcher;
          lastRoundPlayerWonRef.current = playerWonByTime;
          props.onRoundEnd(playerWonByTime, { ...matchStatsRef.current }, deltas);
          return;
        }

        // Multi-AI seeker-AI vs runner-AI catches
        if (activeAiCount > 1 && seekerAiIdx >= 0 && !roundEndedRef.current) {
          const sSlot = aiSlots[seekerAiIdx];
          if (!sSlot.caught && sSlot.doorState.phase === 'outside') {
            const sPos = sSlot.context.pos.current;
            for (let hi = 0; hi < activeAiCount; hi++) {
              if (hi === seekerAiIdx) continue;
              const hSlot = aiSlots[hi];
              if (hSlot.caught || hSlot.doorState.phase !== 'outside') continue;
              const hPos = hSlot.context.pos.current;
              const dxH = sPos.x - hPos.x;
              const dzH = sPos.z - hPos.z;
              const dyH = Math.abs(sPos.y - hPos.y);
              if (dxH * dxH + dzH * dzH <= 1.75 * 1.75 && dyH <= 2.0) {
                if (hSlot.powerups.shieldInvulnTimer > 0) continue;
                if (consumeShield(hSlot.powerups)) {
                  soundEffects.playShieldBreak({ distance: sPos.distanceTo(playerPos.current) });
                  onPowerupToast?.(`🛡️ Escudo de ${hSlot.label} quebrou!`);
                  continue;
                }
                hSlot.caught = true;
                hSlot.caughtAnimTimer = 0.45;
                roundScoringRef.current.aiCaughtAt[hi] = roundScoringRef.current.elapsedSec;
                roundScoringRef.current.seekerCatchPoints +=
                  computeSeekerCatchPoints(remainingSecNow);
                triggerImpactPoolBurst(
                  catchImpactPoolRef.current,
                  hPos.x,
                  hPos.y,
                  hPos.z,
                  false,
                  hSlot.color,
                );
                soundEffects.playPartialCatch();
                onPowerupToast?.(`🎯 ${sSlot.label} pegou ${hSlot.label}!`);
              }
            }
          }
        }
        const playerIndoors = pDoor.phase === 'inside' && pDoor.buildingId !== null;
        const aiDoor = aiDoorStateRef.current;

        // If AI is the seeker and player is hiding inside a building, AI enters the nearest door when adjacent
        if (!isPlayerCatcher && playerIndoors && pDoor.buildingId) {
          if (aiDoor.phase === 'outside' && aiPos.current.y < 1.5) {
            const bDoors = buildingDoorsIndex.doorsByBuilding.get(pDoor.buildingId) ?? [];
            for (let di = 0; di < bDoors.length; di++) {
              const bd = bDoors[di];
              const dToDoor = Math.hypot(aiPos.current.x - bd.worldX, aiPos.current.z - bd.worldZ);
              if (dToDoor < 2.6) {
                aiDoor.phase = 'entering';
                aiDoor.buildingId = pDoor.buildingId;
                aiDoor.door = bd;
                aiDoor.timer = 0;
                soundEffects.playDoorToggle(true);
                break;
              }
            }
          } else if (aiDoor.phase === 'entering' && aiDoor.door) {
            const CATCH_ENTER_DUR = 0.42;
            aiDoor.timer += dt;
            const t = Math.min(1, aiDoor.timer / CATCH_ENTER_DUR);
            const bd = aiDoor.door;
            const openAmt = t < 0.35 ? t / 0.35 : 1.0;
            activeDoorAnimRef.current = { door: bd, openAmount: openAmt };

            // Reveal interior & both characters so the player sees the seeker enter and tag them
            if (pDoor.buildingId) {
              occludedBuildingIdsRef.current.add(pDoor.buildingId);
            }
            if (characterGroup.current) {
              characterGroup.current.visible = true;
              characterGroup.current.position.copy(playerPos.current);
            }
            // Target point ~0.7m in front of the player inside the house
            const dxP = playerPos.current.x - bd.outsideX;
            const dzP = playerPos.current.z - bd.outsideZ;
            const lenP = Math.hypot(dxP, dzP) || 1;
            const stopDist = Math.max(0, lenP - 0.7);
            const touchX = bd.outsideX + (dxP / lenP) * stopDist;
            const touchZ = bd.outsideZ + (dzP / lenP) * stopDist;

            aiPos.current.set(
              THREE.MathUtils.lerp(bd.outsideX, touchX, t),
              0,
              THREE.MathUtils.lerp(bd.outsideZ, touchZ, t),
            );
            aiVel.current.set(0, 0, 0);
            if (aiCharacterGroup.current) {
              aiCharacterGroup.current.visible = true;
              aiCharacterGroup.current.position.copy(aiPos.current);
              aiCharacterGroup.current.rotation.y = Math.atan2(dxP, dzP);
            }

            if (t >= 1) {
              aiDoor.phase = 'inside';
              activeDoorAnimRef.current = null;
            }
          }
        } else if (
          aiDoor.phase !== 'outside' &&
          !aiDoor.exitDoor &&
          (!playerIndoors || aiDoor.buildingId !== pDoor.buildingId)
        ) {
          aiDoor.phase = 'outside';
          aiDoor.buildingId = null;
          aiDoor.door = null;
          aiDoor.timer = 0;
        }

        const catchThreshold =
          pDoor.phase === 'prop-hiding' ||
          pDoor.phase === 'prop-entering' ||
          pDoor.phase === 'prop-exiting'
            ? 2.75
            : 1.8;

        const triggerFinalCatch = (catchingSlot: AISlot) => {
          roundEndedRef.current = true;
          if (activeAiCount > 1) {
            if (!isPlayerCatcher) {
              roundScoringRef.current.playerCaughtAt = roundScoringRef.current.elapsedSec;
            }
            roundScoringRef.current.seekerCatchPoints +=
              computeSeekerCatchPoints(remainingSecNow);
            roundScoringRef.current.pendingDeltas = buildMultiAiRoundDeltas(
              roundSeekerId,
              activeAiCount,
            );
          }
          const midX = (playerPos.current.x + catchingSlot.context.pos.current.x) * 0.5;
          const midY = (playerPos.current.y + catchingSlot.context.pos.current.y) * 0.5;
          const midZ = (playerPos.current.z + catchingSlot.context.pos.current.z) * 0.5;
          catchMidAiPosRef.current.copy(catchingSlot.context.pos.current);
          if (characterGroup.current) characterGroup.current.visible = true;
          if (catchingSlot.characterGroupRef.current) {
            catchingSlot.characterGroupRef.current.visible = true;
          }
          selectedExitDoorRef.current = null;

          const cutoff = replayClockRef.current - 3.0;
          const snapshot = replayBufferRef.current.filter((f) => f.t >= cutoff);
          let catchFlagsMask = 0;
          for (let fi = 0; fi < flagsRef.current.length; fi++) {
            if (flagsRef.current[fi].collected) catchFlagsMask |= 1 << fi;
          }
          snapshot.push({
            t: replayClockRef.current + 0.016,
            px: playerPos.current.x,
            py: playerPos.current.y,
            pz: playerPos.current.z,
            pRotY: characterGroup.current?.rotation.y ?? 0,
            pVisual: { ...visualStateRef.current, isMoving: false, isRunning: false, moveSpeed: 0 },
            pStamina: stamina.current,
            pStunTimer: stunTimer.current,
            pRollTimer: rollTimer.current,
            ax: aiPos.current.x,
            ay: aiPos.current.y,
            az: aiPos.current.z,
            aRotY: aiCharacterGroup.current?.rotation.y ?? 0,
            aVisual: {
              ...aiVisualStateRef.current,
              isMoving: false,
              isRunning: false,
              moveSpeed: 0,
            },
            aStamina: aiStamina.current,
            aStunTimer: aiStunTimer.current,
            aRollTimer: aiRollTimer.current,
            collectedFlagsMask: catchFlagsMask,
            litBuildingId: litBuildingIdRef.current,
            homeownerAnger: homeownerAngerRef.current,
            playerInside: false,
            aiInside: false,
            aiEmoji: aiEmojiRef.current,
            ais:
              activeAiCount > 1
                ? aiSlots.slice(0, activeAiCount).map((sl, si) => ({
                    x: sl.context.pos.current.x,
                    y: sl.context.pos.current.y,
                    z: sl.context.pos.current.z,
                    rotY: sl.characterGroupRef.current?.rotation.y ?? 0,
                    caught: sl.caught,
                    inside: false,
                    emoji: si === 0 ? aiEmojiRef.current : (extraAiEmojisRef.current[si - 1] ?? ''),
                    stamina: sl.context.stamina.current,
                    stunTimer: sl.context.stunTimer.current,
                    rollTimer: sl.context.rollTimer.current,
                    visual: {
                      ...sl.context.visualStateRef.current,
                      isMoving: false,
                      isRunning: false,
                      moveSpeed: 0,
                    },
                  }))
                : undefined,
          });

          lastRoundPlayerWonRef.current = isPlayerCatcher;
          catchSeqRef.current = {
            active: true,
            phase: 'freeze',
            elapsed: 0,
            replayTime: 0,
            holdElapsed: 0,
            playerWon: isPlayerCatcher,
            catchMidX: midX,
            catchMidY: midY,
            catchMidZ: midZ,
            startZoom:
              camera instanceof THREE.OrthographicCamera ? camera.zoom : settings.cameraZoom,
            frames: snapshot,
          };
          catchImpactRef.current = {
            active: true,
            elapsed: 0,
            x: midX,
            y: midY,
            z: midZ,
            isPlayerCatcher,
            color: catchingSlot.color,
          };
          soundEffects.playCatch({ playerWon: isPlayerCatcher });
          onReplayActiveChange?.({ phase: 'freeze', playerWon: isPlayerCatcher });
        };

        for (let si = 0; si < activeAiCount; si++) {
          const sl = aiSlots[si];
          if (sl.caught || roundEndedRef.current) continue;
          if (activeAiCount > 1 && seekerAiIdx >= 0 && si !== seekerAiIdx) continue;
          const slDoor = sl.doorState;
          const caughtInSameBuilding =
            playerIndoors &&
            pDoor.buildingId !== null &&
            slDoor.phase === 'inside' &&
            slDoor.buildingId === pDoor.buildingId;
          const dist = playerPos.current.distanceTo(sl.context.pos.current);
          const playerHiddenInUnspottedBin =
            !isPlayerCatcher &&
            pDoor.phase === 'prop-hiding' &&
            pDoor.hideProp?.kind === 'bin' &&
            !(si === 0 ? pDoor.binSpottedByAi : sl.binSpottedPlayer);
          const caughtOutside =
            !playerIndoors &&
            !playerHiddenInUnspottedBin &&
            slDoor.phase === 'outside' &&
            dist < catchThreshold;

          if (!caughtInSameBuilding && !caughtOutside) continue;

          // Shield break check on Hider
          if (!isPlayerCatcher) {
            if (playerPowerupsRef.current.shieldInvulnTimer > 0) continue;
            if (consumeShield(playerPowerupsRef.current)) {
              const slPos = sl.context.pos.current;
              const kx = slPos.x - playerPos.current.x;
              const kz = slPos.z - playerPos.current.z;
              const kLen = Math.hypot(kx, kz) || 1;
              sl.context.stunTimer.current = 1.1;
              sl.context.stumbleTimer.current = 0.25;
              sl.context.stumbleVelocity.current.set((kx / kLen) * 14, 0, (kz / kLen) * 14);
              soundEffects.playShieldBreak();
              triggerImpactPoolBurst(
                catchImpactPoolRef.current,
                playerPos.current.x,
                playerPos.current.y,
                playerPos.current.z,
                true,
                '#10b981',
              );
              onPowerupToast?.('🛡️ Escudo absorveu a captura!');
              continue;
            }
            triggerFinalCatch(sl);
            break;
          } else {
            if (sl.powerups.shieldInvulnTimer > 0) continue;
            if (consumeShield(sl.powerups)) {
              const slPos = sl.context.pos.current;
              const kx = playerPos.current.x - slPos.x;
              const kz = playerPos.current.z - slPos.z;
              const kLen = Math.hypot(kx, kz) || 1;
              stunTimer.current = 1.1;
              stumbleTimer.current = 0.25;
              stumbleVelocity.current.set((kx / kLen) * 12, 0, (kz / kLen) * 12);
              soundEffects.playShieldBreak({ distance: dist });
              triggerImpactPoolBurst(
                catchImpactPoolRef.current,
                slPos.x,
                slPos.y,
                slPos.z,
                false,
                '#10b981',
              );
              onPowerupToast?.(`🛡️ Escudo de ${sl.label} quebrou!`);
              continue;
            }

            // Player Seeker catches this AI Hider
            sl.caught = true;
            sl.caughtAnimTimer = 0.45;
            if (activeAiCount > 1) {
              roundScoringRef.current.aiCaughtAt[si] = roundScoringRef.current.elapsedSec;
              roundScoringRef.current.seekerCatchPoints +=
                computeSeekerCatchPoints(remainingSecNow);
            }
            matchStatsRef.current.aiCatches = (matchStatsRef.current.aiCatches ?? 0) + 1;
            let caughtCount = 0;
            for (let ci = 0; ci < activeAiCount; ci++) {
              if (aiSlots[ci].caught) caughtCount++;
            }
            onAiCatchProgress?.(
              activeAiCount > 1 ? { caught: caughtCount, total: activeAiCount } : null,
            );
            if (caughtCount < activeAiCount) {
              triggerImpactPoolBurst(
                catchImpactPoolRef.current,
                sl.context.pos.current.x,
                sl.context.pos.current.y,
                sl.context.pos.current.z,
                true,
                sl.color,
              );
              soundEffects.playPartialCatch();
              onPowerupToast?.(`🎯 Pegou ${sl.label}! (${caughtCount}/${activeAiCount})`);
            } else {
              triggerFinalCatch(sl);
              break;
            }
          }
        }
      }

      // Update Player Stamina Bar (only write DOM styles on actual change)
      syncCharacterStaminaBar(
        staminaFill.current,
        staminaGroup.current,
        stamina.current,
        true,
        physicsOutput.effectiveStunned,
      );

      // Determine Player Surface
      let currentSurface = 0;
      const halfSize = Math.floor(settings.worldSize / 2);
      const ix = worldToIndex(playerPos.current.x, halfSize, settings.worldSize);
      const iz = worldToIndex(playerPos.current.z, halfSize, settings.worldSize);
      if (mapData.sGrid[ix]?.[iz] !== undefined) {
        currentSurface = mapData.sGrid[ix][iz];
      }

      const isPlayerHider =
        props.mode === GameMode.HIDE_AND_SEEK &&
        (activeAiCount > 1
          ? getSeekerForRound(props.match.currentRound, activeAiCount) !== 'player'
          : props.match.currentRound % 2 !== 0);
      const isPlayerMoving = physicsOutput.pMoving || rawMoveSpeed > 0.15;
      const isPlayerStandingStill =
        !isPlayerMoving &&
        pDoor.phase !== 'chimney-entering' &&
        pDoor.phase !== 'prop-entering' &&
        pDoor.phase !== 'prop-hiding' &&
        pDoor.phase !== 'prop-exiting' &&
        physicsOutput.isGrounded &&
        !physicsOutput.effectiveStunned &&
        !physicsOutput.isRolling &&
        !physicsOutput.isClimbing &&
        !physicsOutput.isLadderSliding &&
        !physicsOutput.isWallClimbing &&
        !physicsOutput.isCharging;

      const playerInWheatTile =
        playerPos.current.y < 0.6 && wheatCells.has(ix * settings.worldSize + iz);
      const canHideNow = isPlayerHider || (props.mode === GameMode.FREE && playerInWheatTile);

      if (canHideNow && isPlayerStandingStill) {
        playerStillTimer.current += dt;
      } else {
        playerStillTimer.current = 0;
      }
      const isHiding =
        canHideNow &&
        isPlayerStandingStill &&
        (playerInWheatTile || playerStillTimer.current >= 2.0);

      // Sync Player Visual State in-place (zero allocation per frame)
      const vs = visualStateRef.current;
      vs.isCharging = physicsOutput.isCharging;
      vs.isRolling = physicsOutput.isRolling;
      vs.isGrounded = physicsOutput.isGrounded;
      vs.isRunning = physicsOutput.isRunning;
      vs.isStumbling = physicsOutput.isStumbling;
      vs.stunned = physicsOutput.effectiveStunned;
      vs.isMoving = physicsOutput.pMoving;
      vs.moveSpeed = smoothedMoveSpeed.current;
      vs.landingFactor = physicsOutput.landingFactor;
      vs.currentSurface = currentSurface;
      vs.fallDistance = physicsOutput.fallDistance;
      vs.justLanded = physicsOutput.justLanded;
      vs.isInWheat = playerPos.current.y < 0.6 && wheatCells.has(ix * settings.worldSize + iz);
      vs.isHiding = isHiding;
      vs.isClimbing = physicsOutput.isClimbing;
      vs.isLadderSliding = physicsOutput.isLadderSliding;
      vs.isNearLadder = physicsOutput.isNearLadder;
      vs.isLadderHanging = physicsOutput.isLadderHanging;
      vs.isLadderMounting = physicsOutput.isLadderMounting;
      vs.ladderFaceAngle = physicsOutput.ladderFaceAngle;
      vs.isWallClimbing = physicsOutput.isWallClimbing;
      vs.wallClimbProgress = physicsOutput.wallClimbProgress;
      vs.isEnteringChimney = pDoor.phase === 'chimney-entering';
      vs.isInHideProp =
        pDoor.phase === 'prop-hiding' ||
        pDoor.phase === 'prop-entering' ||
        pDoor.phase === 'prop-exiting';
      vs.hidePropCrouch = activeHidePropCrouch;
      vs.hidePropTiltX = activeHidePropTiltX;

      // Speed-synchronized footstep, jump & landing sound effects (Player + spatial nearby AI)
      if (status === GameStatus.PLAYING || status === GameStatus.PREP) {
        const playerSurfaceKind = resolveSurfaceKind(currentSurface, playerPos.current.y);
        const playerInWheatNow =
          playerPos.current.y < 0.6 && wheatCells.has(ix * settings.worldSize + iz);
        const playerEvents = advanceMovementAudioTracker(playerAudioTrackerRef.current, {
          dt,
          moveSpeed: smoothedMoveSpeed.current,
          velY: playerVel.current.y,
          isGrounded: physicsOutput.isGrounded,
          isMoving: physicsOutput.pMoving,
          isRunning: physicsOutput.isRunning,
          isRolling: physicsOutput.isRolling,
          isStunned: physicsOutput.effectiveStunned,
          isClimbing:
            physicsOutput.isClimbing ||
            physicsOutput.isLadderSliding ||
            physicsOutput.isWallClimbing,
          isLadderSliding: physicsOutput.isLadderSliding,
          isWallClimbing: physicsOutput.isWallClimbing,
          justLanded: physicsOutput.justLanded,
          fallDistance: physicsOutput.fallDistance,
          surface: playerSurfaceKind,
        });

        if (playerEvents.jump) {
          soundEffects.playJump({
            surface: playerSurfaceKind,
            isRunning: physicsOutput.isRunning,
          });
          if (status === GameStatus.PLAYING) {
            matchStatsRef.current.jumpCount += 1;
          }
        }
        if (physicsOutput.landedOnCushion) {
          soundEffects.playCushionBounce({ isFabric: Boolean(physicsOutput.cushionBounce) });
          if (status === GameStatus.PLAYING) {
            matchStatsRef.current.cushionedFalls += 1;
          }
        } else if (playerEvents.land) {
          soundEffects.playLand({
            surface: playerSurfaceKind,
            fallDistance: playerEvents.fallDistance,
            isRolling: physicsOutput.isRolling,
            isHardImpact: physicsOutput.effectiveStunned,
          });
          if (status === GameStatus.PLAYING && physicsOutput.effectiveStunned) {
            matchStatsRef.current.hardFalls += 1;
          }
        }
        if (playerEvents.footstep) {
          soundEffects.playFootstep({
            surface: playerSurfaceKind,
            speedRatio: playerEvents.speedRatio,
            isRunning: physicsOutput.isRunning,
            isInWheat: playerInWheatNow,
            stepIndex: playerEvents.stepIndex,
          });
        }
        if (playerEvents.ladderStep) {
          soundEffects.playLadderStep({
            isSliding: playerEvents.ladderSliding,
            stepIndex: playerEvents.ladderStepIndex,
          });
        }
        if (playerEvents.wallClimb) {
          soundEffects.playWallClimb();
        }

        if (status === GameStatus.PLAYING) {
          const stats = matchStatsRef.current;
          stats.totalPlayTime += dt;
          if (playerPos.current.y >= 4.0 && pDoor.phase === 'outside') {
            stats.rooftopTime += dt;
          }
          if (currentSurface === 1) {
            stats.waterTime += dt;
          }
          if (vs.isInWheat) {
            stats.wheatTime += dt;
          }
          if (physicsOutput.isRunning && physicsOutput.pMoving) {
            stats.sprintTime += dt;
          }
          if ((physicsOutput.noiseLevel ?? 0) <= 2.5) {
            stats.quietTime += dt;
          }

          const zones = mapData.ladderZones ?? [];
          let onPoleNow = false;
          if (physicsOutput.isClimbing && playerPos.current.y > 1.8) {
            for (let zi = 0; zi < zones.length; zi++) {
              const z = zones[zi];
              if (
                z.isPole &&
                Math.hypot(playerPos.current.x - z.railX, playerPos.current.z - z.railZ) < 2.2
              ) {
                onPoleNow = true;
                break;
              }
            }
          }
          if (onPoleNow && !wasClimbingPoleRef.current) {
            stats.streetlampsClimbed += 1;
          }
          wasClimbingPoleRef.current = onPoleNow;
        }

        const isAiActiveAudio =
          props.mode === GameMode.HIDE_AND_SEEK ||
          addDestinationMode ||
          showAIPath ||
          isCustomDestination.current;
        if (isAiActiveAudio && decision.aiCanMove) {
          const aiSurfaceCode = aiVisualStateRef.current.currentSurface ?? 0;
          const aiSurfaceKind = resolveSurfaceKind(aiSurfaceCode, aiPos.current.y);
          const aiGx = worldToIndex(aiPos.current.x, halfSize, settings.worldSize);
          const aiGz = worldToIndex(aiPos.current.z, halfSize, settings.worldSize);
          const aiInWheatNow =
            aiPos.current.y < 0.6 && wheatCells.has(aiGx * settings.worldSize + aiGz);
          aiVisualStateRef.current.isInWheat = aiInWheatNow;

          const aiEvents = advanceMovementAudioTracker(aiAudioTrackerRef.current, {
            dt,
            moveSpeed: aiSmoothedMoveSpeed.current,
            velY: aiVel.current.y,
            isGrounded: aiPhysicsOutput.isGrounded,
            isMoving: aiPhysicsOutput.pMoving,
            isRunning: aiPhysicsOutput.isRunning,
            isRolling: aiPhysicsOutput.isRolling,
            isStunned: aiPhysicsOutput.effectiveStunned,
            isClimbing:
              aiPhysicsOutput.isClimbing ||
              aiPhysicsOutput.isLadderSliding ||
              aiPhysicsOutput.isWallClimbing,
            isLadderSliding: aiPhysicsOutput.isLadderSliding,
            isWallClimbing: aiPhysicsOutput.isWallClimbing,
            justLanded: aiPhysicsOutput.justLanded,
            fallDistance: aiPhysicsOutput.fallDistance,
            surface: aiSurfaceKind,
          });

          if (
            canPerceiveOpponent &&
            (aiEvents.jump ||
              aiEvents.land ||
              aiEvents.footstep ||
              aiEvents.ladderStep ||
              aiEvents.wallClimb)
          ) {
            const dxAi = aiPos.current.x - playerPos.current.x;
            const dyAi = aiPos.current.y - playerPos.current.y;
            const dzAi = aiPos.current.z - playerPos.current.z;
            const aiDist = Math.sqrt(dxAi * dxAi + dyAi * dyAi + dzAi * dzAi);
            if (aiDist < 24.0) {
              audioCamRightRef.current.set(1, 0, 0).applyQuaternion(camera.quaternion);
              audioCamRightRef.current.y = 0;
              const rightLen = Math.hypot(audioCamRightRef.current.x, audioCamRightRef.current.z);
              const invDist = aiDist > 0.01 ? 1 / aiDist : 0;
              const pan =
                rightLen > 0.01
                  ? (dxAi * invDist * (audioCamRightRef.current.x / rightLen) +
                      dzAi * invDist * (audioCamRightRef.current.z / rightLen)) *
                    0.85
                  : 0;

              if (aiEvents.jump) {
                soundEffects.playJump({
                  surface: aiSurfaceKind,
                  isRunning: aiPhysicsOutput.isRunning,
                  distance: aiDist,
                  pan,
                  isOpponent: true,
                });
              }
              if (aiEvents.land) {
                soundEffects.playLand({
                  surface: aiSurfaceKind,
                  fallDistance: aiEvents.fallDistance,
                  isRolling: aiPhysicsOutput.isRolling,
                  isHardImpact: aiPhysicsOutput.effectiveStunned,
                  distance: aiDist,
                  pan,
                  isOpponent: true,
                });
              }
              if (aiEvents.footstep && !hasPowerup(aiSlots[0].powerups, 'invisibility')) {
                soundEffects.playFootstep({
                  surface: aiSurfaceKind,
                  speedRatio: aiEvents.speedRatio,
                  isRunning: aiPhysicsOutput.isRunning,
                  isInWheat: aiInWheatNow,
                  stepIndex: aiEvents.stepIndex,
                  distance: aiDist,
                  pan,
                  isOpponent: true,
                });
              }
              if (aiEvents.ladderStep) {
                soundEffects.playLadderStep({
                  isSliding: aiEvents.ladderSliding,
                  stepIndex: aiEvents.ladderStepIndex,
                  distance: aiDist,
                  pan,
                  isOpponent: true,
                });
              }
              if (aiEvents.wallClimb) {
                soundEffects.playWallClimb({ distance: aiDist, pan, isOpponent: true });
              }
            }
          }
        }
      }

      // Camera Follow Handling (zero allocation)
      if (settings.cameraFollow) {
        let isHoldingOverview = false;
        if (prepZoomAnimRef.current.active && camera instanceof THREE.OrthographicCamera) {
          const anim = prepZoomAnimRef.current;
          anim.elapsed += dt;
          if (anim.elapsed < anim.delay) {
            isHoldingOverview = true;
            if (Math.abs(camera.zoom - anim.startZoom) > 0.001) {
              camera.zoom = anim.startZoom;
              camera.updateProjectionMatrix();
            }
          } else {
            const t = Math.min(1, (anim.elapsed - anim.delay) / anim.duration);
            const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
            const targetGameplayZoom = computeResponsiveGameplayZoom(
              settings.cameraZoom,
              viewportSizeRef.current.width || window.innerWidth,
              viewportSizeRef.current.height || window.innerHeight,
            );
            camera.zoom = THREE.MathUtils.lerp(anim.startZoom, targetGameplayZoom, eased);
            camera.updateProjectionMatrix();
            if (t >= 1) {
              anim.active = false;
            }
          }
        }

        const ctrl = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
        if (ctrl) {
          if (isHoldingOverview) {
            ctrl.target.set(0, 0, 0);
          } else if (status === GameStatus.ROUND_OVER || status === GameStatus.GAME_OVER) {
            scratchFollowTarget.copy(playerPos.current).add(aiPos.current).multiplyScalar(0.5);
            scratchFollowTarget.y += 0.8;
            ctrl.target.lerp(scratchFollowTarget, Math.min(1, dt * 3.0));
          } else {
            scratchFollowTarget.copy(playerPos.current);
            ctrl.target.lerp(scratchFollowTarget, Math.min(1, dt * 3.0));
          }
          ctrl.update();
        }
      }

      // Safe fall recovery back to spawn without triggering fatal fall stun
      if (finalPlayerCanMove && status === GameStatus.PLAYING && playerPos.current.y < -10) {
        playerPos.current.copy(mapData.spawnPos);
        prevPlayerPos.current.copy(mapData.spawnPos);
        playerVel.current.set(0, 0, 0);
        airTimeHighPoint.current = mapData.spawnPos.y;
        isGrounded.current = true;
      }

      // Fast Zero-Allocation Building Occlusion with per-building outer AABB pre-culling
      const camPos = camera.position;
      scratchOccHead.copy(playerPos.current);
      scratchOccHead.y += 1.0;

      scratchOccToPlayer.subVectors(scratchOccHead, camPos);
      scratchOccToPlayer.y = 0;
      if (scratchOccToPlayer.lengthSq() > 1e-6) {
        scratchOccToPlayer.normalize();
      }
      scratchOccPerp.set(-scratchOccToPlayer.z, 0, scratchOccToPlayer.x);

      const sideBuffer = 0.6;
      scratchOccTargets[0].copy(scratchOccHead);
      scratchOccTargets[1].copy(scratchOccHead).addScaledVector(scratchOccPerp, sideBuffer);
      scratchOccTargets[2].copy(scratchOccHead).addScaledVector(scratchOccPerp, -sideBuffer);

      let targetCount = 3;
      if (playerVel.current.lengthSq() > 0.01) {
        scratchOccVelProj.copy(playerVel.current).multiplyScalar(0.3);
        if (scratchOccVelProj.y < 0) scratchOccVelProj.y = 0;
        if (scratchOccVelProj.lengthSq() > 3.24) {
          scratchOccVelProj.normalize().multiplyScalar(1.8);
        }
        scratchOccTargets[3].copy(scratchOccHead).add(scratchOccVelProj);
        targetCount = 4;
      }

      // Probe streets that the player's character has direct 3D line of sight to,
      // so foreground buildings blocking the camera's view of visible streets fade out
      const eyeX = playerPos.current.x;
      const eyeY = playerPos.current.y + 1.2;
      const eyeZ = playerPos.current.z;
      const occGrid = mapData.collisionGrid;

      for (let d = 0; d < STREET_VISION_DIRS.length; d++) {
        const dirX = STREET_VISION_DIRS[d][0];
        const dirZ = STREET_VISION_DIRS[d][1];
        for (let s = 0; s < STREET_VISION_DISTS.length; s++) {
          if (targetCount >= scratchOccTargets.length) break;
          const dist = STREET_VISION_DISTS[s];
          const tx = eyeX + dirX * dist;
          const tz = eyeZ + dirZ * dist;
          if (!occGrid.hasLineOfSight3D(eyeX, eyeY, eyeZ, tx, eyeY, tz)) {
            break;
          }
          scratchOccTargets[targetCount++].set(tx, eyeY, tz);
        }
      }

      // Also probe forward along the character's facing direction (covers diagonal streets)
      const faceLen = playerLastDir.current.length();
      if (faceLen > 0.1 && targetCount < scratchOccTargets.length) {
        const fx = playerLastDir.current.x / faceLen;
        const fz = playerLastDir.current.y / faceLen;
        for (let s = 0; s < STREET_VISION_DISTS.length; s++) {
          if (targetCount >= scratchOccTargets.length) break;
          const dist = STREET_VISION_DISTS[s];
          const tx = eyeX + fx * dist;
          const tz = eyeZ + fz * dist;
          if (!occGrid.hasLineOfSight3D(eyeX, eyeY, eyeZ, tx, eyeY, tz)) {
            break;
          }
          scratchOccTargets[targetCount++].set(tx, eyeY, tz);
        }
      }

      // When player is inside a building, only raycast to its exit doors:
      // if all exits are visible from the camera, the building itself stays solid;
      // if an exit is behind the building or a neighbor, only obstructing buildings turn transparent.
      if (pDoor.phase === 'inside' && pDoor.buildingId) {
        targetCount = 0;
        const bDoors = buildingDoorsIndex.doorsByBuilding.get(pDoor.buildingId);
        if (bDoors) {
          for (let di = 0; di < bDoors.length; di++) {
            if (targetCount >= scratchOccTargets.length) break;
            const bd = bDoors[di];
            scratchOccTargets[targetCount++].set(bd.outsideX, 1.0, bd.outsideZ);
          }
        }
      }

      const occludedSet = occludedBuildingIdsRef.current;
      const prevOccludedSet = prevOccludedBuildingIdsRef.current;
      prevOccludedSet.clear();
      occludedSet.forEach((oid) => prevOccludedSet.add(oid));

      const standingSet = standingBuildingIdsRef.current;
      if (pDoor.phase === 'inside') {
        standingSet.clear();
      } else {
        collectStandingBuildingIds(playerPos.current, buildingOcclusionEntries, standingSet);
        if (pDoor.phase === 'chimney-entering' && pDoor.buildingId) {
          standingSet.add(pDoor.buildingId);
        }
      }

      computeOccludedBuildingIds(
        camPos,
        scratchOccTargets,
        targetCount,
        buildingOcclusionEntries,
        prevOccludedSet,
        occludedSet,
        standingSet,
      );

      updateCharacterXRay(
        playerPos.current.x,
        playerPos.current.y,
        playerPos.current.z,
        isRolling.current ? 0.65 : 1.0,
        aiPos.current.x,
        aiPos.current.y,
        aiPos.current.z,
        aiRollTimer.current > 0 ? 0.65 : 1.0,
      );
    });

    // Memoize Map Rendering (decoupled from status/debugMode so pause & round transitions don't reconcile the city)
    const mapElements = useMemo(() => {
      if (!mapData) return null;

      const ruins: VoxelObject[] = [];
      const bushes: VoxelObject[] = [];
      const fences: VoxelObject[] = [];
      const wheat: VoxelObject[] = [];
      const foliage: VoxelObject[] = [];
      const cars: VoxelObject[] = [];
      const tractors: VoxelObject[] = [];
      const dumpsters: VoxelObject[] = [];
      const hideProps: VoxelObject[] = [];
      const streetlamps: VoxelObject[] = [];
      const buildings: VoxelObject[] = [];
      for (let i = 0; i < mapData.objects.length; i++) {
        const o = mapData.objects[i];
        if (o.type === 'ruin') ruins.push(o);
        else if (o.type === 'bush') bushes.push(o);
        else if (o.type === 'fence') fences.push(o);
        else if (o.type === 'wheat') wheat.push(o);
        else if (o.type === 'foliage') foliage.push(o);
        else if (o.type === 'car') cars.push(o);
        else if (o.type === 'tractor') tractors.push(o);
        else if (o.type === 'dumpster') dumpsters.push(o);
        else if (o.type === 'bin' || o.type === 'crate') hideProps.push(o);
        else if (o.type === 'streetlamp') streetlamps.push(o);
        else buildings.push(o);
      }

      return (
        <>
          <VoxelGround
            size={mapData.worldSize}
            waterGrid={mapData.wGrid}
            sGrid={mapData.sGrid}
            showGrid={showGrid}
          />
          <VoxelWater
            size={mapData.worldSize}
            waterGrid={mapData.wGrid}
            riverOrientation={mapData.riverOrientation}
            riverFlow={settings.riverFlow}
          />
          <VoxelRuins ruins={ruins} showGrid={showGrid} />
          <VoxelBushes bushes={bushes} />
          <VoxelFences fences={fences} />
          <VoxelFoliage objects={foliage} />
          <VoxelCars cars={cars} activeCarAlarmsRef={activeCarAlarmsRef} />
          <VoxelTractors tractors={tractors} />
          <VoxelDumpsters dumpsters={dumpsters} />
          <VoxelHideProps hideProps={hideProps} activeBinLidRef={activeBinLidRef} />
          <VoxelStreetlamps streetlamps={streetlamps} />
          <WheatField
            wheatObjects={wheat}
            playerPos={playerPos}
            aiPos={aiPos}
            aiVisibleRef={playerSeesAiRef}
            aiPositionsRef={wheatAiPositionsRef}
            playerSpeedRef={smoothedMoveSpeed}
          />
          <group ref={buildingsGroupRef}>
            {buildings.map((obj) => (
              <Building
                key={obj.id}
                id={obj.id}
                occludedBuildingIdsRef={occludedBuildingIdsRef}
                standingBuildingIdsRef={standingBuildingIdsRef}
                position={obj.position}
                scale={obj.scale}
                color={obj.color}
                type={obj.type as 'box' | 'shop' | 'factory' | 'highrise'}
                chimney={obj.chimney}
                attachedChimneys={obj.attachedChimneys}
                acs={obj.acs}
                awnings={obj.awnings}
                storefronts={obj.storefronts}
                shape={obj.shape}
                windows={obj.windows}
                doors={obj.doors}
                ladders={obj.ladders}
                variant={obj.variant}
                litBuildingIdRef={litBuildingIdRef}
                litBuildingIdsRef={litBuildingIdsRef}
                activeLadderPosRef={activeLadderPosRef}
                showWireframe={showWireframe}
                showGrid={showGrid}
              />
            ))}
          </group>
          <DoorInteractionVisuals
            activeDoorAnimRef={activeDoorAnimRef}
            activeDoorAnimsRef={activeDoorAnimsRef}
            selectedExitDoorRef={selectedExitDoorRef}
            litBuildingIdRef={litBuildingIdRef}
            buildings={buildings}
            homeownerPulseRef={homeownerPulseRef}
            chimneyPuffPulseRef={chimneyPuffPulseRef}
          />
        </>
      );
    }, [mapData, showGrid, showWireframe, settings.riverFlow]);

    if (!mapData) return null;

    return (
      <group
        onPointerDown={(e) => {
          if (addDestinationMode && e.button === 0 && navGraph && e.point) {
            e.stopPropagation();
            const clickedPoint = e.point.clone();
            aiHidingSpot.current.copy(clickedPoint);
            aiTargetPosRef.current.copy(clickedPoint);
            isCustomDestination.current = true;

            if (
              Math.abs(aiPos.current.y - clickedPoint.y) <= CLIMB_THRESHOLD &&
              navGraph.isDirectWalkable(aiPos.current, clickedPoint, mapData.collisionGrid)
            ) {
              aiPath.current = [
                {
                  id: 'direct_dest',
                  x: clickedPoint.x,
                  y: clickedPoint.y,
                  z: clickedPoint.z,
                  edgeType: 'walk',
                },
              ];
              aiPathIndex.current = 0;
              aiLastPathTarget.current.copy(clickedPoint);
            } else {
              const computedPath = navGraph.findPath(aiPos.current, clickedPoint);
              if (computedPath && computedPath.length > 0) {
                const smoothed = navGraph.smoothPath(computedPath, mapData.collisionGrid);
                const pathNodes: AIWaypoint[] = buildWaypointsFromNavPath(smoothed, navGraph);

                const lastNode = pathNodes[pathNodes.length - 1];
                if (
                  lastNode &&
                  Math.hypot(lastNode.x - clickedPoint.x, lastNode.z - clickedPoint.z) > 0.5 &&
                  navGraph.isDirectWalkable(lastNode, clickedPoint, mapData.collisionGrid)
                ) {
                  pathNodes.push({
                    id: 'clicked_target',
                    x: clickedPoint.x,
                    y: clickedPoint.y,
                    z: clickedPoint.z,
                    edgeType: 'walk',
                  });
                }

                aiPath.current = pathNodes;
                aiPathIndex.current = 0;
                aiLastPathTarget.current.copy(clickedPoint);
              } else {
                aiPath.current = [];
                aiPathIndex.current = 0;
                aiLastPathTarget.current.set(-9999, -9999, -9999);
              }
            }
            aiPathRecalcTimer.current = 0;
            aiWaypointTimer.current = 0;
            aiStuckTimer.current = 0;
          }
        }}
      >
        {mapElements}
        {mapData && showCollision && (
          <CollisionDebug
            collisionGrid={mapData.collisionGrid}
            bGrid={mapData.bGrid}
            size={mapData.worldSize}
            visible={true}
          />
        )}
        {mapData && showOcclusion && (
          <VisionPointsDebug playerPos={playerPos} playerLastDir={playerLastDir} visible={true} />
        )}
        {mapData && showAIPath && (
          <AIDebugVisualizer
            visible={true}
            aiPos={aiPos}
            aiPath={aiPath}
            aiPathIndex={aiPathIndex}
            aiTargetPos={aiTargetPosRef}
            aiLastKnownPlayerPos={aiLastKnownPlayerPos}
            aiLastKnownPlayerDir={aiLastKnownPlayerDir}
            aiHasLastKnownPlayerPos={aiHasLastKnownPlayerPos}
            aiWhiskerCenterHit={aiWhiskerCenterHit}
            aiWhiskerLeftHit={aiWhiskerLeftHit}
            aiWhiskerRightHit={aiWhiskerRightHit}
            aiWhiskerCenterDir={aiWhiskerCenterDir}
            aiWhiskerLeftDir={aiWhiskerLeftDir}
            aiWhiskerRightDir={aiWhiskerRightDir}
            aiWhiskerCenterLen={aiWhiskerCenterLen}
            aiWhiskerSideLen={aiWhiskerSideLen}
          />
        )}
        {status !== GameStatus.IDLE && (
          <Character
            groupRef={characterGroup}
            staminaFillRef={staminaFill}
            staminaGroupRef={staminaGroup}
            visualStateRef={visualStateRef}
            stunTimerRef={stunTimer}
            rollTimerRef={rollTimer}
            staminaRef={stamina}
            lookAtPosRef={playerLookAtTarget}
            color="#3b82f6"
            xrayActiveRef={playerXRayActiveRef}
            showOverlays={
              status === GameStatus.PLAYING || status === GameStatus.PAUSED || isFullReplayUI
            }
            overlayContent={null}
          />
        )}
        {props.mode === GameMode.HIDE_AND_SEEK &&
          status !== GameStatus.IDLE &&
          status !== GameStatus.PREP &&
          (replayDisplayFlags ?? flags).length > 0 && (
            <CollectibleFlags
              flags={replayDisplayFlags ?? flags}
              playerPos={playerPos}
              collisionGrid={mapData.collisionGrid}
              alwaysVisible={alwaysShowAI}
              showAllRef={isReplayActiveRef}
              replayFlagsMaskRef={replayFlagsMaskRef}
              buildingOcclusionEntries={buildingOcclusionEntries}
              mapObjects={mapData.objects}
              occludedBuildingIdsRef={occludedBuildingIdsRef}
              standingBuildingIdsRef={standingBuildingIdsRef}
            />
          )}
        {status !== GameStatus.IDLE && powerupList.length > 0 && (
          <PowerupPickups
            pickups={powerupList}
            buildingOcclusionEntries={buildingOcclusionEntries}
            mapObjects={mapData.objects}
            occludedBuildingIdsRef={occludedBuildingIdsRef}
            standingBuildingIdsRef={standingBuildingIdsRef}
            burstEventRef={powerupBurstEventRef}
            characterOcclusionGrid={characterOcclusionGrid}
            activeDoorAnimsRef={activeDoorAnimsRef}
          />
        )}
        <CatchImpactEffect impactRef={catchImpactRef} impactPoolRef={catchImpactPoolRef} />
        {status !== GameStatus.IDLE && (
          <SoundDirectionIndicator
            playerPos={playerPos}
            aiPos={aiPos}
            aiNoiseLevelRef={aiNoiseLevelRef}
            hasVisualContactRef={playerSeesAiRef}
            muted={
              props.mode === GameMode.HIDE_AND_SEEK &&
              (status === GameStatus.PREP ||
                status === GameStatus.ROUND_OVER ||
                status === GameStatus.GAME_OVER ||
                isFullReplayUI)
            }
          />
        )}
        {(props.mode === GameMode.HIDE_AND_SEEK ||
          addDestinationMode ||
          showAIPath ||
          isCustomDestination.current) &&
          status !== GameStatus.IDLE && (
            <Character
              groupRef={aiCharacterGroup}
              staminaFillRef={aiStaminaFill}
              staminaGroupRef={aiStaminaGroup}
              visualStateRef={aiVisualStateRef}
              stunTimerRef={aiStunTimer}
              rollTimerRef={aiRollTimer}
              staminaRef={aiStamina}
              lookAtPosRef={aiLookAtTarget}
              color="#ef4444"
              showXRay={alwaysShowAI}
              xrayActiveRef={aiXRayActiveRef}
              maxParticles={activeAiCount > 1 ? 110 : 260}
              showOverlays={
                status === GameStatus.PLAYING || status === GameStatus.PAUSED || isFullReplayUI
              }
              overlayContent={
                aiEmoji &&
                (status === GameStatus.PLAYING ||
                  props.mode === GameMode.FREE ||
                  isFullReplayUI) ? (
                  <div className="flex flex-col items-center gap-1">
                    <div
                      className="text-2xl animate-bounce"
                      style={{ textShadow: '0 2px 4px rgba(0,0,0,0.5)' }}
                    >
                      {aiEmoji}
                    </div>
                  </div>
                ) : null
              }
            />
          )}
        {props.mode === GameMode.HIDE_AND_SEEK &&
          status !== GameStatus.IDLE &&
          extraAiSlots.map((sl, eIdx) => {
            if (sl.index >= activeAiCount) return null;
            const emoji = extraAiEmojis[eIdx];
            return (
              <React.Fragment key={`extra-ai-${sl.index}`}>
                <Character
                  groupRef={sl.characterGroupRef}
                  staminaFillRef={sl.staminaFillRef}
                  staminaGroupRef={sl.staminaGroupRef}
                  visualStateRef={sl.context.visualStateRef}
                  stunTimerRef={sl.context.stunTimer}
                  rollTimerRef={sl.context.rollTimer}
                  staminaRef={sl.context.stamina}
                  lookAtPosRef={sl.context.lookAtTarget}
                  color={sl.color}
                  showXRay={alwaysShowAI}
                  xrayActiveRef={sl.xrayActiveRef}
                  maxParticles={110}
                  visible={false}
                  showOverlays={
                    status === GameStatus.PLAYING || status === GameStatus.PAUSED || isFullReplayUI
                  }
                  overlayContent={
                    emoji && (status === GameStatus.PLAYING || isFullReplayUI) ? (
                      <div className="flex flex-col items-center gap-1">
                        <div
                          className="text-2xl animate-bounce"
                          style={{ textShadow: '0 2px 4px rgba(0,0,0,0.5)' }}
                        >
                          {emoji}
                        </div>
                      </div>
                    ) : null
                  }
                />
                <SoundDirectionIndicator
                  playerPos={playerPos}
                  aiPos={sl.context.pos}
                  aiNoiseLevelRef={sl.context.noiseLevelRef}
                  hasVisualContactRef={sl.playerSeesRef}
                  tintColor={sl.color}
                  muted={
                    status === GameStatus.PREP ||
                    status === GameStatus.ROUND_OVER ||
                    status === GameStatus.GAME_OVER ||
                    isFullReplayUI
                  }
                />
                {showAIPath && (
                  <AIDebugVisualizer
                    visible={true}
                    aiPos={sl.context.pos}
                    aiPath={sl.context.path}
                    aiPathIndex={sl.context.pathIndex}
                    aiTargetPos={sl.context.targetPosRef}
                    aiLastKnownPlayerPos={sl.context.lastKnownPlayerPos}
                    aiLastKnownPlayerDir={sl.context.lastKnownPlayerDir}
                    aiHasLastKnownPlayerPos={sl.context.hasLastKnownPlayerPos}
                    aiWhiskerCenterHit={sl.context.whiskerCenterHit}
                    aiWhiskerLeftHit={sl.context.whiskerLeftHit}
                    aiWhiskerRightHit={sl.context.whiskerRightHit}
                    aiWhiskerCenterDir={sl.context.whiskerCenterDir}
                    aiWhiskerLeftDir={sl.context.whiskerLeftDir}
                    aiWhiskerRightDir={sl.context.whiskerRightDir}
                    aiWhiskerCenterLen={sl.context.whiskerCenterLen}
                    aiWhiskerSideLen={sl.context.whiskerSideLen}
                    pathColor={sl.color}
                  />
                )}
              </React.Fragment>
            );
          })}
      </group>
    );
  },
  (prev, next) => {
    return (
      prev.status === next.status &&
      prev.mode === next.mode &&
      prev.match === next.match &&
      prev.settings === next.settings &&
      prev.mapId === next.mapId &&
      prev.roundSessionId === next.roundSessionId &&
      prev.onRoundEnd === next.onRoundEnd &&
      prev.onPrepComplete === next.onPrepComplete &&
      prev.prepIntroRef === next.prepIntroRef &&
      prev.externalMatchStatsRef === next.externalMatchStatsRef &&
      prev.onActivePowerupsChange === next.onActivePowerupsChange &&
      prev.onPowerupToast === next.onPowerupToast &&
      prev.onAiCatchProgress === next.onAiCatchProgress &&
      prev.onDangerPulseChange === next.onDangerPulseChange &&
      prev.godMode === next.godMode &&
      prev.debugMode === next.debugMode &&
      prev.showGrid === next.showGrid &&
      prev.showCollision === next.showCollision &&
      prev.showWireframe === next.showWireframe &&
      prev.showOcclusion === next.showOcclusion &&
      prev.showAIPath === next.showAIPath &&
      prev.alwaysShowAI === next.alwaysShowAI &&
      prev.addDestinationMode === next.addDestinationMode &&
      prev.isEditing === next.isEditing &&
      prev.freeCamera === next.freeCamera
    );
  },
);
