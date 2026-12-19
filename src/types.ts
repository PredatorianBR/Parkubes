import * as THREE from 'three';

export interface LadderState {
  isClimbing: boolean;
  isLadderSliding: boolean;
  isLadderHanging: boolean;
  isLadderMounting: boolean;
  ladderMountTimer: number;
  isWallClimbing: boolean;
  wallClimbProgress: number;
  wallClimbDir: THREE.Vector2;
}

export type Position = [number, number, number];

export interface FlagObjective {
  id: string;
  x: number;
  y: number;
  z: number;
  collected: boolean;
}

export interface FullReplayController {
  active: boolean;
  playing: boolean;
  speed: number;
  time: number;
  duration: number;
  seekTo: number | null;
  roundNumber?: number | null;
}

export enum GameStatus {
  IDLE = 'IDLE',
  PREP = 'PREP',
  PLAYING = 'PLAYING',
  PAUSED = 'PAUSED',
  ROUND_OVER = 'ROUND_OVER',
  GAME_OVER = 'GAME_OVER',
}

export enum GameMode {
  FREE = 'FREE',
  HIDE_AND_SEEK = 'HIDE_AND_SEEK',
}

export interface PhysicsState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  lastDir: THREE.Vector2; // X, Z
  stamina: number;
  isGrounded: boolean;
  isRolling: boolean;
  stumbleVel: THREE.Vector3;
  noiseLevel: number;
  didStepUp?: boolean;
  isClimbing?: boolean;
  ladderFaceAngle?: number;
  isLadderSliding?: boolean;
  isNearLadder?: boolean;
  isLadderHanging?: boolean;
  isLadderMounting?: boolean;
  isInWater?: boolean;
  didMoveHorizontally?: boolean;
  didSprintHorizontally?: boolean;
  landedOnCushion?: boolean;
}

export type PowerupType = 'speed' | 'jump' | 'invisibility' | 'radar' | 'shield';
export type PowerupDensity = 'low' | 'normal' | 'high';

export interface PowerupPickup {
  id: string;
  type: PowerupType;
  x: number;
  y: number;
  z: number;
  active: boolean;
  respawnTimer: number;
  /** When set, the powerup is inside this building and collected by entering its door. */
  buildingId?: string;
}

export interface ActivePowerupHudItem {
  type: PowerupType;
  remaining: number;
  duration: number;
}

export interface GameSettings {
  worldSize: number;
  playerSpeed: number;
  staminaDuration: number;
  ratios: {
    farm: number;
    ruins: number;
    bushes: number;
    house: number;
    shop: number;
    highrise: number;
    factory: number;
    foliage: number;
  };

  riverWidth: number;
  riverFlow: number;
  cameraZoom: number;
  cameraFollow: boolean;
  aiCount?: number;
  powerupsEnabled?: boolean;
  powerupDensity?: PowerupDensity;
  enabledPowerups?: PowerupType[];
}

export interface VoxelObject {
  id: string;
  position: Position;
  type:
    | 'box'
    | 'shop'
    | 'wheat'
    | 'fence'
    | 'chimney'
    | 'chimney-house'
    | 'ruin'
    | 'bush'
    | 'factory'
    | 'highrise'
    | 'roof-ac'
    | 'wall-ac'
    | 'industrial-ac'
    | 'residential-ac'
    | 'foliage'
    | 'car'
    | 'tractor'
    | 'dumpster'
    | 'bin'
    | 'crate'
    | 'streetlamp';
  color: string;
  accentColor?: string;
  hasAlarm?: boolean;
  scale: [number, number, number];
  rotation?: number;

  // Style properties
  variant?: number; // 0-3 for facade variations

  // Connections for fences/pipes
  neighbors?: {
    n: boolean;
    s: boolean;
    e: boolean;
    w: boolean;
  };
  isPost?: boolean;

  shape?: {
    active: boolean; // Keep for consistency or just check if shape exists
    points: [number, number][]; // 2D contour vertices for THREE.Shape
    mask: boolean[][]; // 2D occupancy grid
  };
  chimney?: {
    position: Position;
    scale: Position;
    color: string;
  };
  // Integrated chimneys for houses (smoke enabled on select houses, transparent with house)
  attachedChimneys?: {
    pos: Position;
    scale: Position;
    color: string;
    smoke?: boolean; // Added support for smoke in attached chimneys
    rotation?: number;
  }[];
  // Integrated ACs
  acs?: {
    pos: Position;
    scale: Position;
    color: string;
    rotation: number;
    type: 'wall' | 'roof';
  }[];
  // Integrated awnings (fade with building and cushion falls)
  awnings?: {
    pos: Position;
    rot: [number, number, number];
    width: number;
    depth: number;
    color: string;
    stripeColor: string;
  }[];
  // Pre-calculated decorations to avoid overlap
  windows?: {
    pos: Position; // Local position relative to building center
    rot: [number, number, number];
    flowerBox?: { color: string; accentColor: string };
  }[];
  doors?: {
    pos: Position;
    rot: [number, number, number];
    type?: 'standard' | 'industrial' | 'shop';
  }[];
  storefronts?: {
    pos: Position;
    rot: [number, number, number];
    width: number;
    height: number;
    accentColor: string;
    displayColors: [string, string, string];
    signPos?: Position;
    signWidth?: number;
  }[];
  ladders?: {
    pos: Position;
    rot: [number, number, number];
    height: number; // Total height of the ladder in world units
  }[];
}

export interface MatchPlayerStats {
  chimneyDescents: number;
  homeownerEvictions: number;
  houseEnters: number;
  hidePropUses: number;
  carAlarmsTriggered: number;
  cushionedFalls: number;
  streetlampsClimbed: number;
  rooftopTime: number;
  waterTime: number;
  wheatTime: number;
  sprintTime: number;
  jumpCount: number;
  hardFalls: number;
  flagsCollected: number;
  quietTime: number;
  totalPlayTime: number;
  powerupsCollected?: number;
  aiCatches?: number;
}

export interface MatchState {
  currentRound: number;
  maxRounds: number;
  scorePlayer: number;
  scoreAI: number;
  roundWinners?: ('player' | 'ai')[];
  timer: number;
  playerStats?: MatchPlayerStats;
  /** Independent cumulative scores in multi-AI free-for-all mode. */
  participantScores?: Record<string, number>;
  /** Points earned by each participant in the most recently completed round. */
  roundScoreDeltas?: Record<string, number>;
  /** Active seeker participant ID for the current round ('player' | 'ai-0' | ...). */
  seekerId?: string;
}

export interface GameState {
  status: GameStatus;
  mode: GameMode;
  match: MatchState;
  taunt: string;
  hint: string;
  settings: GameSettings;
  mapId: number; // Force map regeneration
  lastRoundResult?: string;
  lastRoundPlayerWon?: boolean;
}

export interface VisualState {
  isRunning: boolean;
  isMoving: boolean;
  isGrounded: boolean;
  currentSurface: number;
  landingFactor: number;
  stunned: boolean;
  fallDistance: number;
  justLanded: boolean;
  isRolling: boolean;
  moveSpeed: number;
  isCharging?: boolean;
  isStumbling?: boolean;
  isHiding?: boolean;
  isInHideProp?: boolean;
  hidePropCrouch?: number;
  hidePropTiltX?: number;
  isClimbing?: boolean;
  isLadderSliding?: boolean;
  isNearLadder?: boolean;
  isLadderHanging?: boolean;
  isLadderMounting?: boolean;
  ladderFaceAngle?: number;
  isWallClimbing?: boolean;
  wallClimbProgress?: number;
  isInWheat?: boolean;
  isEnteringChimney?: boolean;
  roundOutcome?: 'celebrate' | 'cry' | null;
  activePowerups?: Partial<Record<PowerupType, number>>;
  velY?: number;
  isCushionBouncing?: boolean;
  isCaught?: boolean;
  ghostAlpha?: number;
}
