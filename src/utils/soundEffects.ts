import { getCarAlarmHonkSchedule } from './interactiveProps';
import { PowerupType } from '../types';

export type SurfaceKind = 'grass' | 'water' | 'asphalt' | 'concrete';

export function resolveSurfaceKind(surfaceCode: number, posY: number): SurfaceKind {
  if (posY < -0.25 || (surfaceCode === 1 && posY < 0.5)) return 'water';
  if (posY > 0.6) return 'concrete'; // Rooftops, fences, bridges, ledges
  if (surfaceCode === 2) return 'asphalt';
  if (surfaceCode === 3) return 'concrete';
  return 'grass';
}

export interface MovementAudioTracker {
  walkPhase: number;
  lastStepSlot: number;
  timeSinceLastStep: number;
  stepIndex: number;
  ladderPhase: number;
  lastLadderSlot: number;
  ladderStepIndex: number;
  wasGrounded: boolean;
  wasMoving: boolean;
  wasWallClimbing: boolean;
}

export function createMovementAudioTracker(): MovementAudioTracker {
  return {
    walkPhase: Math.PI * 0.65,
    lastStepSlot: 0,
    timeSinceLastStep: 1.0,
    stepIndex: 0,
    ladderPhase: 0,
    lastLadderSlot: 0,
    ladderStepIndex: 0,
    wasGrounded: true,
    wasMoving: false,
    wasWallClimbing: false,
  };
}

export interface MovementAudioSnapshot {
  dt: number;
  moveSpeed: number;
  velY: number;
  isGrounded: boolean;
  isMoving: boolean;
  isRunning: boolean;
  isRolling: boolean;
  isStunned: boolean;
  isClimbing: boolean;
  isLadderSliding?: boolean;
  isWallClimbing?: boolean;
  justLanded: boolean;
  fallDistance: number;
  surface: SurfaceKind;
}

export interface MovementAudioEvents {
  footstep: boolean;
  jump: boolean;
  land: boolean;
  ladderStep: boolean;
  ladderSliding: boolean;
  wallClimb: boolean;
  stepIndex: number;
  ladderStepIndex: number;
  speedRatio: number;
  fallDistance: number;
}

export const SILENT_WALK_SPEED_THRESHOLD = 3.6;

/**
 * Pure, deterministic step/jump/landing/climb event detector synchronized with Character.tsx's
 * visual bounce cadence (`freq = inWater ? 9 : isRunning ? 16 : 10`, scaled by `moveSpeed`).
 */
export function advanceMovementAudioTracker(
  tracker: MovementAudioTracker,
  snap: MovementAudioSnapshot,
): MovementAudioEvents {
  const {
    dt,
    moveSpeed,
    velY,
    isGrounded,
    isMoving,
    isRunning,
    isRolling,
    isStunned,
    isClimbing,
    isLadderSliding = false,
    isWallClimbing = false,
    justLanded,
    fallDistance,
    surface,
  } = snap;

  tracker.timeSinceLastStep += dt;

  const speedRatio = Math.max(0, Math.min(1, moveSpeed / 12.75));
  let footstep = false;
  let jump = false;
  let ladderStep = false;
  const land = justLanded && !isClimbing;
  const wallClimb = isWallClimbing && !tracker.wasWallClimbing;

  // Detect authentic jump takeoff (grounded -> airborne with upward launch velocity)
  if (tracker.wasGrounded && !isGrounded && velY > 2.5 && !isClimbing && !isStunned) {
    jump = true;
  }

  // Ladder rung cadence synchronized with vertical climb/slide speed
  if ((isClimbing || isLadderSliding) && !isWallClimbing && Math.abs(velY) > 0.6) {
    tracker.ladderPhase += dt * Math.abs(velY) * (isLadderSliding ? 1.8 : 2.6);
    const slot = Math.floor(tracker.ladderPhase);
    if (slot > tracker.lastLadderSlot) {
      tracker.lastLadderSlot = slot;
      tracker.ladderStepIndex++;
      ladderStep = true;
    }
  } else {
    tracker.ladderPhase = 0;
    tracker.lastLadderSlot = 0;
  }

  // Synchronized footstep cadence matching Character.tsx's bounce phase
  // Walking slowly (<= 5.5 m/s) is completely silent for stealth play
  const activelyStepping =
    isGrounded &&
    !isStunned &&
    !isRolling &&
    !isClimbing &&
    (isMoving || moveSpeed > 0.35) &&
    moveSpeed > SILENT_WALK_SPEED_THRESHOLD;

  if (activelyStepping) {
    if (!tracker.wasMoving) {
      // Prime phase near the next foot strike so the very first step sounds promptly (~90ms)
      tracker.walkPhase = Math.PI * 0.72;
      tracker.lastStepSlot = 0;
    }

    const speedFact = Math.min(moveSpeed / 6.0, 1.5);
    const freq = surface === 'water' ? 9.0 : isRunning ? 16.0 : 10.0;
    tracker.walkPhase += dt * freq * speedFact;

    const currentSlot = Math.floor(tracker.walkPhase / Math.PI);
    const minStepGap = surface === 'water' ? 0.22 : isRunning ? 0.135 : 0.175;
    if (currentSlot > tracker.lastStepSlot && tracker.timeSinceLastStep >= minStepGap) {
      tracker.lastStepSlot = currentSlot;
      tracker.timeSinceLastStep = 0;
      tracker.stepIndex++;
      footstep = true;
    }
  } else {
    // Keep phase primed so resuming motion starts briskly without stale drift
    tracker.walkPhase = Math.PI * 0.65;
    tracker.lastStepSlot = 0;
  }

  // Reset step gap cleanly right after landing so next stride doesn't collide with the landing thud
  if (land) {
    tracker.timeSinceLastStep = 0;
    tracker.walkPhase = Math.PI * 0.35;
    tracker.lastStepSlot = 0;
  }

  tracker.wasGrounded = isGrounded;
  tracker.wasMoving = activelyStepping;
  tracker.wasWallClimbing = isWallClimbing;

  return {
    footstep,
    jump,
    land,
    ladderStep,
    ladderSliding: isLadderSliding,
    wallClimb,
    stepIndex: tracker.stepIndex,
    ladderStepIndex: tracker.ladderStepIndex,
    speedRatio,
    fallDistance,
  };
}

// ============================================================================
// Procedural Web Audio Synthesizer (zero external audio assets, mobile-safe)
// ============================================================================

const STORAGE_MUTE_KEY = 'parkubes_sound_muted';
const STORAGE_VOLUMES_KEY = 'parkubes_sound_volumes';

export interface SoundVolumes {
  master: number;
  ui: number;
  footsteps: number;
  opponent: number;
  effects: number;
}

export type UiSoundKind =
  | 'click'
  | 'select'
  | 'confirm'
  | 'back'
  | 'tab'
  | 'dice'
  | 'pause'
  | 'resume'
  | 'slider'
  | 'toggle';

const DEFAULT_VOLUMES: SoundVolumes = {
  master: 0.75,
  ui: 0.75,
  footsteps: 0.45,
  opponent: 0.85,
  effects: 0.85,
};

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5;
}

class SoundEffectsEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private volumes: SoundVolumes = { ...DEFAULT_VOLUMES };
  private unlockBound = false;
  private activeCarAlarms = new Set<() => void>();

  public stopCarAlarms(): void {
    for (const stop of Array.from(this.activeCarAlarms)) {
      stop();
    }
    this.activeCarAlarms.clear();
  }

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        this.muted = window.localStorage.getItem(STORAGE_MUTE_KEY) === '1';
        const rawVol = window.localStorage.getItem(STORAGE_VOLUMES_KEY);
        if (rawVol) {
          const parsed = JSON.parse(rawVol) as Partial<SoundVolumes>;
          this.volumes = {
            master: parsed.master !== undefined ? clamp01(parsed.master) : DEFAULT_VOLUMES.master,
            ui: parsed.ui !== undefined ? clamp01(parsed.ui) : DEFAULT_VOLUMES.ui,
            footsteps:
              parsed.footsteps !== undefined
                ? clamp01(parsed.footsteps)
                : DEFAULT_VOLUMES.footsteps,
            opponent:
              parsed.opponent !== undefined ? clamp01(parsed.opponent) : DEFAULT_VOLUMES.opponent,
            effects:
              parsed.effects !== undefined ? clamp01(parsed.effects) : DEFAULT_VOLUMES.effects,
          };
        }
      } catch {
        this.muted = false;
        this.volumes = { ...DEFAULT_VOLUMES };
      }
      this.bindUnlockListeners();
    }
  }

  private bindUnlockListeners(): void {
    if (this.unlockBound || typeof window === 'undefined') return;
    this.unlockBound = true;
    const cleanup = () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('touchstart', unlock);
      window.removeEventListener('keydown', unlock);
    };
    const unlock = () => {
      this.ensureContext();
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx
          .resume()
          .then(() => {
            if (this.ctx && this.ctx.state === 'running') {
              cleanup();
            }
          })
          .catch(() => {});
      } else if (this.ctx && this.ctx.state === 'running') {
        cleanup();
      }
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return null;
      try {
        const ctx = new AudioCtor();
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -14;
        compressor.knee.value = 18;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.12;

        const master = ctx.createGain();
        master.gain.value = this.muted ? 0 : 0.75 * this.volumes.master;
        master.connect(compressor);
        compressor.connect(ctx.destination);

        // Pre-generate 2.5s of soft white noise once (zero buffer allocation per sound)
        const sampleRate = ctx.sampleRate;
        const length = Math.floor(sampleRate * 2.5);
        const buffer = ctx.createBuffer(1, length, sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < length; i++) {
          data[i] = Math.random() * 2 - 1;
        }

        this.ctx = ctx;
        this.masterGain = master;
        this.noiseBuffer = buffer;
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolumes(): SoundVolumes {
    return { ...this.volumes };
  }

  public setVolume(channel: keyof SoundVolumes, value: number): SoundVolumes {
    this.volumes = { ...this.volumes, [channel]: clamp01(value) };
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_VOLUMES_KEY, JSON.stringify(this.volumes));
      } catch {
        // Ignore storage errors in sandboxed iframes
      }
    }
    if (channel === 'master' && this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.75 * this.volumes.master, now, 0.02);
    }
    return { ...this.volumes };
  }

  private lastPreviewAt = 0;
  private previewStepIdx = 0;
  private lastUiSliderAt = 0;
  private lastUiClickAt = 0;

  /**
   * Plays a short, representative sample sound when adjusting a volume slider
   * (throttled to ~140ms so dragging smoothly never spams audio).
   */
  public playVolumePreview(channel: keyof SoundVolumes): void {
    if (this.muted) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this.lastPreviewAt < 140) return;
    this.lastPreviewAt = nowMs;

    if (channel === 'footsteps') {
      this.previewStepIdx++;
      this.playFootstep({
        surface: 'asphalt',
        speedRatio: 0.72,
        isRunning: false,
        stepIndex: this.previewStepIdx,
      });
    } else if (channel === 'opponent') {
      this.previewStepIdx++;
      this.playFootstep({
        surface: 'asphalt',
        speedRatio: 0.85,
        isRunning: true,
        stepIndex: this.previewStepIdx,
        distance: 4.5,
        pan: 0.45,
        isOpponent: true,
      });
    } else if (channel === 'effects') {
      this.playFlagCollect({ collectedCount: 1, totalRequired: 3 });
    } else if (channel === 'ui') {
      this.playUi('select');
    } else {
      this.playCountdownTick({ secondsLeft: 3, ignoreEffectsVolume: true });
    }
  }

  /**
   * Plays tactile procedural Web Audio sounds for UI interactions,
   * scaled independently by the persistent `ui` volume channel (and `master`).
   */
  public playUi(kind: UiSoundKind, options?: { pitch?: number }): void {
    if (this.muted || this.volumes.ui <= 0.001) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (kind === 'slider') {
      if (nowMs - this.lastUiSliderAt < 75) return;
      this.lastUiSliderAt = nowMs;
    } else {
      if (nowMs - this.lastUiClickAt < 25) return;
      this.lastUiClickAt = nowMs;
    }

    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const out = this.createDestination(ctx, 0, this.volumes.ui);
    const now = ctx.currentTime;

    const playTone = (
      offsetSec: number,
      type: OscillatorType,
      freqStart: number,
      freqEnd: number,
      durSec: number,
      peakGain: number,
    ) => {
      const t0 = now + offsetSec;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(60, freqStart), t0);
      if (Math.abs(freqEnd - freqStart) > 0.5) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(60, freqEnd), t0 + durSec);
      }
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(peakGain, t0 + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + durSec);
      osc.connect(g);
      g.connect(out);
      osc.start(t0);
      osc.stop(t0 + durSec + 0.015);
    };

    switch (kind) {
      case 'click': {
        playTone(0, 'triangle', 520, 680, 0.045, 0.2);
        playTone(0.004, 'sine', 1040, 1040, 0.032, 0.08);
        break;
      }
      case 'select': {
        playTone(0, 'triangle', 523.25, 523.25, 0.055, 0.18);
        playTone(0.038, 'triangle', 659.25, 659.25, 0.075, 0.22);
        break;
      }
      case 'confirm': {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        for (let i = 0; i < notes.length; i++) {
          playTone(i * 0.042, 'triangle', notes[i], notes[i], i === 3 ? 0.14 : 0.075, 0.2);
        }
        break;
      }
      case 'back': {
        playTone(0, 'triangle', 540, 500, 0.055, 0.18);
        playTone(0.04, 'triangle', 370, 330, 0.085, 0.18);
        break;
      }
      case 'tab': {
        if (this.noiseBuffer) {
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2400, now);
          bp.Q.setValueAtTime(2.5, now);
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.0001, now);
          ng.gain.linearRampToValueAtTime(0.11, now + 0.003);
          ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);
          src.connect(bp);
          bp.connect(ng);
          ng.connect(out);
          src.start(now);
          src.stop(now + 0.03);
        }
        playTone(0.006, 'triangle', 740, 820, 0.04, 0.15);
        break;
      }
      case 'dice': {
        const rattle = [440, 620, 520, 780];
        const offsets = [0, 0.032, 0.062, 0.095];
        for (let i = 0; i < rattle.length; i++) {
          playTone(offsets[i], 'triangle', rattle[i], rattle[i] * 1.06, 0.045, 0.17);
        }
        break;
      }
      case 'pause': {
        playTone(0, 'triangle', 660, 660, 0.07, 0.2);
        playTone(0.055, 'triangle', 493.88, 460, 0.12, 0.2);
        break;
      }
      case 'resume': {
        playTone(0, 'triangle', 493.88, 493.88, 0.06, 0.18);
        playTone(0.045, 'triangle', 659.25, 659.25, 0.065, 0.2);
        playTone(0.09, 'triangle', 783.99, 783.99, 0.11, 0.22);
        break;
      }
      case 'slider': {
        const pitch = clamp01(options?.pitch ?? 0.5);
        const freq = 460 + pitch * 460;
        playTone(0, 'sine', freq, freq * 1.05, 0.025, 0.12);
        break;
      }
      case 'toggle': {
        playTone(0, 'triangle', 440, 720, 0.055, 0.2);
        break;
      }
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_MUTE_KEY, muted ? '1' : '0');
      } catch {
        // Ignore storage errors in sandboxed iframes
      }
    }
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.75 * this.volumes.master, now, 0.02);
    }
  }

  public toggleMuted(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.ensureContext();
    }
    return this.muted;
  }

  private createDestination(ctx: AudioContext, pan: number, gainScale = 1): AudioNode {
    const baseTarget = this.masterGain ?? ctx.destination;
    let target: AudioNode = baseTarget;
    if (gainScale !== 1) {
      const g = ctx.createGain();
      g.gain.value = Math.max(0, gainScale);
      g.connect(target);
      target = g;
    }
    if (Math.abs(pan) > 0.03 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.85, Math.min(0.85, pan));
      panner.connect(target);
      return panner;
    }
    return target;
  }

  private computeSpatialGain(distance: number, maxDist: number): number {
    if (distance <= 0.1) return 1.0;
    if (distance >= maxDist) return 0;
    const falloff = 1 / (1 + (distance / 5.5) * (distance / 5.5));
    const edgeFade = Math.max(0, 1 - distance / maxDist);
    return falloff * Math.min(1, edgeFade * 3.0);
  }

  /**
   * Plays a crisp, surface-aware footstep whose volume, brightness, and length
   * respond dynamically to movement speed and left/right stride alternation.
   */
  public playFootstep(opts: {
    surface: SurfaceKind;
    speedRatio: number;
    isRunning: boolean;
    isInWheat?: boolean;
    stepIndex?: number;
    distance?: number;
    pan?: number;
    isOpponent?: boolean;
  }): void {
    if (this.muted) return;
    const distance = opts.distance ?? 0;
    const spatial = this.computeSpatialGain(distance, 18.0);
    if (spatial < 0.02) return;

    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, opts.pan ?? 0);
    const speedClamped = Math.max(0.15, Math.min(1, opts.speedRatio));
    const footAlt = (opts.stepIndex ?? 0) % 2 === 0 ? 1.05 : 0.95;
    const jitter = 0.9 + Math.random() * 0.2;
    const pitchMult = footAlt * jitter * (0.92 + speedClamped * 0.16);
    const channelVol = opts.isOpponent ? this.volumes.opponent : this.volumes.footsteps;
    const ownScale = opts.isOpponent ? 0.9 : 0.42;
    const vol =
      (0.2 + speedClamped * 0.36 + (opts.isRunning ? 0.1 : 0)) * spatial * ownScale * channelVol;
    if (vol < 0.005) return;

    if (opts.surface === 'water') {
      // Liquid splashy wading step with realistic settling tail
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.6;
      filter.frequency.setValueAtTime(520 * pitchMult, now);
      filter.frequency.exponentialRampToValueAtTime(1450 * pitchMult, now + 0.08);
      filter.frequency.exponentialRampToValueAtTime(620 * pitchMult, now + 0.22);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(vol * 0.5, now + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.23);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      src.start(now, Math.random() * 0.45, 0.25);

      // Soft bubble pop
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(240 * pitchMult, now);
      osc.frequency.exponentialRampToValueAtTime(520 * pitchMult, now + 0.085);
      const oscGain = ctx.createGain();
      oscGain.gain.setValueAtTime(0.001, now);
      oscGain.gain.linearRampToValueAtTime(vol * 0.16, now + 0.012);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      osc.connect(oscGain);
      oscGain.connect(dest);
      osc.start(now);
      osc.stop(now + 0.105);
      return;
    }

    // Surface acoustic tuning
    const isHard = opts.surface === 'asphalt' || opts.surface === 'concrete';
    const baseFilterFreq =
      opts.surface === 'concrete' ? 2150 : opts.surface === 'asphalt' ? 1650 : 780;
    const baseThumpFreq =
      opts.surface === 'concrete' ? 195 : opts.surface === 'asphalt' ? 155 : 112;
    const dur = opts.isRunning ? 0.048 : 0.065;

    // 1. Textured shoe-surface scuff / tap
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = isHard ? 1.5 : 0.9;
    filter.frequency.setValueAtTime(baseFilterFreq * pitchMult * (0.85 + speedClamped * 0.3), now);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.001, now);
    noiseGain.gain.linearRampToValueAtTime(vol * (isHard ? 0.34 : 0.28), now + 0.005);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(dest);
    noise.start(now, Math.random() * 0.6, dur + 0.02);

    // 2. Warm low-end sole impact thump
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseThumpFreq * pitchMult, now);
    osc.frequency.exponentialRampToValueAtTime(48 * pitchMult, now + 0.042);

    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(vol * (isHard ? 0.36 : 0.26), now + 0.004);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.046);

    osc.connect(thumpGain);
    thumpGain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.052);

    // 3. Optional delicate dry-straw rustle when stepping inside a wheat field
    if (opts.isInWheat) {
      const rustle = ctx.createBufferSource();
      rustle.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2400 * jitter, now);
      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.001, now);
      rGain.gain.linearRampToValueAtTime(vol * 0.16, now + 0.012);
      rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      rustle.connect(hp);
      hp.connect(rGain);
      rGain.connect(dest);
      rustle.start(now, Math.random() * 0.5, 0.095);
    }
  }

  /**
   * Plays an athletic, responsive jump takeoff whoosh + subtle upward spring impulse.
   */
  public playJump(opts: {
    surface: SurfaceKind;
    isRunning: boolean;
    distance?: number;
    pan?: number;
    isOpponent?: boolean;
  }): void {
    if (this.muted) return;
    const distance = opts.distance ?? 0;
    const spatial = this.computeSpatialGain(distance, 18.0);
    if (spatial < 0.02) return;

    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, opts.pan ?? 0);
    const jitter = 0.91 + Math.random() * 0.18;
    const channelVol = opts.isOpponent ? this.volumes.opponent : this.volumes.effects;
    const vol = (opts.isRunning ? 0.44 : 0.36) * spatial * channelVol;
    if (vol < 0.005) return;

    // 1. Upward air whoosh
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = opts.surface === 'water' ? 1.8 : 1.2;
    bp.frequency.setValueAtTime((opts.surface === 'water' ? 420 : 340) * jitter, now);
    bp.frequency.exponentialRampToValueAtTime(
      (opts.surface === 'water' ? 1650 : 1450) * jitter,
      now + 0.11,
    );

    const wGain = ctx.createGain();
    wGain.gain.setValueAtTime(0.001, now);
    wGain.gain.linearRampToValueAtTime(vol * 0.42, now + 0.018);
    wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    whoosh.connect(bp);
    bp.connect(wGain);
    wGain.connect(dest);
    whoosh.start(now, Math.random() * 0.5, 0.14);

    // 2. Subtle elastic upward push tone (gentle, never harsh)
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime((opts.isRunning ? 175 : 155) * jitter, now);
    osc.frequency.exponentialRampToValueAtTime((opts.isRunning ? 360 : 310) * jitter, now + 0.095);

    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.001, now);
    oGain.gain.linearRampToValueAtTime(vol * 0.28, now + 0.012);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.105);

    osc.connect(oGain);
    oGain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.115);
  }

  /**
   * Plays a weight-scaled landing sound adapting to fall height, surface material,
   * parkour rolls, and hard fall impacts.
   */
  public playLand(opts: {
    surface: SurfaceKind;
    fallDistance: number;
    isRolling?: boolean;
    isHardImpact?: boolean;
    distance?: number;
    pan?: number;
    isOpponent?: boolean;
  }): void {
    if (this.muted) return;
    const distance = opts.distance ?? 0;
    const maxDist = opts.isHardImpact || opts.fallDistance > 3.5 ? 24.0 : 19.0;
    const spatial = this.computeSpatialGain(distance, maxDist);
    if (spatial < 0.02) return;

    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, opts.pan ?? 0);
    const impact = Math.max(0.25, Math.min(1.0, (opts.fallDistance || 0.8) / 4.2));
    const heavy = Boolean(opts.isHardImpact) || opts.fallDistance >= 4.0;
    const jitter = 0.91 + Math.random() * 0.18;
    const channelVol = opts.isOpponent ? this.volumes.opponent : this.volumes.effects;
    const vol = (0.36 + impact * 0.44 + (heavy ? 0.16 : 0)) * spatial * channelVol;
    if (vol < 0.005) return;

    if (opts.surface === 'water') {
      // 1. Main splash plunge & outward wave (smooth attack, ~1.55s body)
      const splash = ctx.createBufferSource();
      splash.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 0.75;
      bp.frequency.setValueAtTime(1350 * jitter, now);
      bp.frequency.exponentialRampToValueAtTime(520 * jitter, now + 0.45);
      bp.frequency.exponentialRampToValueAtTime(260 * jitter, now + 1.55);

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.001, now);
      sGain.gain.linearRampToValueAtTime(vol * 0.16, now + 0.045);
      sGain.gain.exponentialRampToValueAtTime(vol * 0.07, now + 0.42);
      sGain.gain.exponentialRampToValueAtTime(0.001, now + 1.6);

      splash.connect(bp);
      bp.connect(sGain);
      sGain.connect(dest);
      splash.start(now, Math.random() * 0.3, 1.65);

      // 2. Long settling spray & water ripple tail (~2.0s total duration)
      const spray = ctx.createBufferSource();
      spray.buffer = this.noiseBuffer;
      const spFilter = ctx.createBiquadFilter();
      spFilter.type = 'bandpass';
      spFilter.Q.value = 1.25;
      spFilter.frequency.setValueAtTime(1950 * jitter, now + 0.14);
      spFilter.frequency.exponentialRampToValueAtTime(620 * jitter, now + 1.95);

      const spGain = ctx.createGain();
      spGain.gain.setValueAtTime(0.001, now + 0.14);
      spGain.gain.linearRampToValueAtTime(vol * 0.075, now + 0.36);
      spGain.gain.exponentialRampToValueAtTime(vol * 0.025, now + 1.15);
      spGain.gain.exponentialRampToValueAtTime(0.001, now + 2.02);

      spray.connect(spFilter);
      spFilter.connect(spGain);
      spGain.connect(dest);
      spray.start(now + 0.14, Math.random() * 0.3, 1.92);

      // 3. Warm deep water plunge thump
      const plunge = ctx.createOscillator();
      plunge.type = 'sine';
      plunge.frequency.setValueAtTime(155 * jitter, now);
      plunge.frequency.exponentialRampToValueAtTime(42 * jitter, now + 0.32);
      const pGain = ctx.createGain();
      pGain.gain.setValueAtTime(0.001, now);
      pGain.gain.linearRampToValueAtTime(vol * 0.11, now + 0.024);
      pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      plunge.connect(pGain);
      pGain.connect(dest);
      plunge.start(now);
      plunge.stop(now + 0.36);
      return;
    }

    const isHard = opts.surface === 'asphalt' || opts.surface === 'concrete';

    // 1. Grounded weight thud (deeper & longer for higher falls)
    const thud = ctx.createOscillator();
    thud.type = heavy ? 'triangle' : 'sine';
    const startHz = (heavy ? 105 : isHard ? 145 : 120) * jitter;
    const endHz = (heavy ? 28 : 42) * jitter;
    const thudDur = heavy ? 0.18 : 0.095 + impact * 0.04;
    thud.frequency.setValueAtTime(startHz, now);
    thud.frequency.exponentialRampToValueAtTime(endHz, now + thudDur);

    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.001, now);
    tGain.gain.linearRampToValueAtTime(vol * 0.56, now + 0.006);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + thudDur);

    thud.connect(tGain);
    tGain.connect(dest);
    thud.start(now);
    thud.stop(now + thudDur + 0.01);

    // 2. Surface grit/scuff on touchdown
    const scuff = ctx.createBufferSource();
    scuff.buffer = this.noiseBuffer;
    const sf = ctx.createBiquadFilter();
    sf.type = 'bandpass';
    sf.Q.value = isHard ? 1.1 : 0.85;
    sf.frequency.setValueAtTime(
      (opts.surface === 'concrete' ? 1650 : opts.surface === 'asphalt' ? 1300 : 720) * jitter,
      now,
    );
    const scuffDur = heavy ? 0.16 : 0.085;
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(vol * (isHard ? 0.36 : 0.3), now + 0.008);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + scuffDur);

    scuff.connect(sf);
    sf.connect(sGain);
    sGain.connect(dest);
    scuff.start(now, Math.random() * 0.5, scuffDur + 0.02);

    // 3. Parkour roll cloth tumble whoosh if rolling out of the landing
    if (opts.isRolling) {
      const rollNoise = ctx.createBufferSource();
      rollNoise.buffer = this.noiseBuffer;
      const rf = ctx.createBiquadFilter();
      rf.type = 'bandpass';
      rf.Q.value = 1.4;
      rf.frequency.setValueAtTime(880 * jitter, now + 0.02);
      rf.frequency.exponentialRampToValueAtTime(280 * jitter, now + 0.2);

      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.001, now + 0.02);
      rGain.gain.linearRampToValueAtTime(vol * 0.34, now + 0.06);
      rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      rollNoise.connect(rf);
      rf.connect(rGain);
      rGain.connect(dest);
      rollNoise.start(now + 0.02, Math.random() * 0.5, 0.22);
    }
  }

  /**
   * Plays a crisp wooden/metallic door latch + swing sound when entering or exiting a building.
   */
  public playDoorToggle(opening: boolean): void {
    if (this.muted || this.volumes.effects < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, 0, this.volumes.effects);

    // 1. Latch click
    const click = ctx.createOscillator();
    click.type = 'triangle';
    click.frequency.setValueAtTime(opening ? 480 : 340, now);
    click.frequency.exponentialRampToValueAtTime(opening ? 190 : 120, now + 0.055);
    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(0.001, now);
    cGain.gain.linearRampToValueAtTime(0.26, now + 0.005);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    click.connect(cGain);
    cGain.connect(dest);
    click.start(now);
    click.stop(now + 0.065);

    // 2. Soft wood/creak sweep
    const creak = ctx.createOscillator();
    creak.type = 'sawtooth';
    const cf = ctx.createBiquadFilter();
    cf.type = 'bandpass';
    cf.Q.value = 3.0;
    cf.frequency.setValueAtTime(opening ? 320 : 420, now + 0.03);
    cf.frequency.exponentialRampToValueAtTime(opening ? 520 : 210, now + 0.22);
    creak.frequency.setValueAtTime(opening ? 150 : 190, now + 0.03);
    creak.frequency.exponentialRampToValueAtTime(opening ? 230 : 115, now + 0.22);
    const crGain = ctx.createGain();
    crGain.gain.setValueAtTime(0.001, now + 0.03);
    crGain.gain.linearRampToValueAtTime(0.11, now + 0.08);
    crGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    creak.connect(cf);
    cf.connect(crGain);
    crGain.connect(dest);
    creak.start(now + 0.03);
    creak.stop(now + 0.25);
  }

  /**
   * Plays a classic NES Mario Bros.-inspired 3-chug descending pipe warp sound
   * when entering a building through its rooftop chimney.
   */
  public playChimneyPipeDescent(opts?: {
    distance?: number;
    pan?: number;
    isOpponent?: boolean;
  }): void {
    if (this.muted) return;
    const distance = opts?.distance ?? 0;
    const spatial = this.computeSpatialGain(distance, 22.0);
    if (spatial < 0.02) return;

    const channelVol = opts?.isOpponent ? this.volumes.opponent : this.volumes.effects;
    const vol = 0.34 * spatial * channelVol;
    if (vol < 0.005) return;

    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, opts?.pan ?? 0);

    // Classic 3-burst stepped square sweep ("chug-chug-chug") paired with resonant triangle octave body
    const burstOffsets = [0.0, 0.2, 0.4];
    const stepFreqs = [587, 466, 370, 293, 220, 165, 123];
    const stepDur = 0.019;
    const burstDur = stepFreqs.length * stepDur + 0.02;

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.Q.value = 1.2;
    lpf.frequency.setValueAtTime(2200, now);
    lpf.connect(dest);

    for (let b = 0; b < burstOffsets.length; b++) {
      const start = now + burstOffsets[b];

      const sq = ctx.createOscillator();
      sq.type = 'square';
      const tri = ctx.createOscillator();
      tri.type = 'triangle';

      for (let s = 0; s < stepFreqs.length; s++) {
        const tStep = start + s * stepDur;
        const f = stepFreqs[s];
        sq.frequency.setValueAtTime(f, tStep);
        tri.frequency.setValueAtTime(f * 0.5, tStep);
      }

      const sqGain = ctx.createGain();
      sqGain.gain.setValueAtTime(0.001, start);
      sqGain.gain.linearRampToValueAtTime(vol * 0.32, start + 0.006);
      sqGain.gain.setValueAtTime(vol * 0.28, start + burstDur - 0.035);
      sqGain.gain.exponentialRampToValueAtTime(0.001, start + burstDur);

      const triGain = ctx.createGain();
      triGain.gain.setValueAtTime(0.001, start);
      triGain.gain.linearRampToValueAtTime(vol * 0.18, start + 0.006);
      triGain.gain.setValueAtTime(vol * 0.15, start + burstDur - 0.035);
      triGain.gain.exponentialRampToValueAtTime(0.001, start + burstDur);

      sq.connect(sqGain);
      sqGain.connect(lpf);
      tri.connect(triGain);
      triGain.connect(dest);

      sq.start(start);
      sq.stop(start + burstDur + 0.015);
      tri.start(start);
      tri.stop(start + burstDur + 0.015);
    }

    // Subtle descending brick/air shaft whisper to ground the retro effect in the voxel world
    if (this.noiseBuffer) {
      const slide = ctx.createBufferSource();
      slide.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.6;
      bp.frequency.setValueAtTime(560, now);
      bp.frequency.exponentialRampToValueAtTime(220, now + 0.58);

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.001, now);
      sGain.gain.linearRampToValueAtTime(vol * 0.08, now + 0.04);
      sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

      slide.connect(bp);
      bp.connect(sGain);
      sGain.connect(dest);
      slide.start(now, Math.random() * 0.3, 0.62);
    }
  }

  /**
   * Plays a ~5-second sequential dual-tone car horn alarm when a character triggers a parked car.
   */
  public playCarAlarm(opts?: { distance?: number; pan?: number }): void {
    if (this.muted) return;
    const distance = opts?.distance ?? 0;
    const spatial = this.computeSpatialGain(distance, 36.0);
    if (spatial < 0.02) return;

    const vol = 0.3 * spatial * this.volumes.effects;
    if (vol < 0.005) return;

    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const schedule = getCarAlarmHonkSchedule();
    if (schedule.length === 0) return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, opts?.pan ?? 0);

    const pitchScale = 0.97 + Math.random() * 0.06;
    const f1 = 415 * pitchScale;
    const f2 = 520 * pitchScale;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(f1, now);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(f2, now);

    const g1 = ctx.createGain();
    g1.gain.value = 0.58;
    const g2 = ctx.createGain();
    g2.gain.value = 0.42;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(300, now);

    const peaking = ctx.createBiquadFilter();
    peaking.type = 'peaking';
    peaking.frequency.setValueAtTime(1180, now);
    peaking.Q.value = 1.8;
    peaking.gain.value = 7;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2500, now);
    lp.Q.value = 1.0;

    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0.0001, now);

    osc1.connect(g1);
    osc2.connect(g2);
    g1.connect(hp);
    g2.connect(hp);
    hp.connect(peaking);
    peaking.connect(lp);
    lp.connect(envGain);
    envGain.connect(dest);

    for (let i = 0; i < schedule.length; i++) {
      const { start: offset, duration } = schedule[i];
      const start = now + offset;
      const attackEnd = start + 0.014;
      const releaseStart = Math.max(attackEnd + 0.01, start + duration - 0.022);
      const end = start + duration;

      osc1.frequency.setValueAtTime(f1 * 0.985, start);
      osc1.frequency.linearRampToValueAtTime(f1, attackEnd);
      osc2.frequency.setValueAtTime(f2 * 0.985, start);
      osc2.frequency.linearRampToValueAtTime(f2, attackEnd);

      envGain.gain.setValueAtTime(0.0001, start);
      envGain.gain.linearRampToValueAtTime(vol * 0.44, attackEnd);
      envGain.gain.linearRampToValueAtTime(vol * 0.38, releaseStart);
      envGain.gain.exponentialRampToValueAtTime(0.0001, end);
      envGain.gain.setValueAtTime(0.0001, end + 0.004);
    }

    const last = schedule[schedule.length - 1];
    const stopAt = now + last.start + last.duration + 0.04;

    let stopped = false;
    const stopAlarm = () => {
      if (stopped) return;
      stopped = true;
      this.activeCarAlarms.delete(stopAlarm);
      try {
        const t = ctx.currentTime;
        envGain.gain.cancelScheduledValues(t);
        envGain.gain.setValueAtTime(Math.max(0.0001, envGain.gain.value), t);
        envGain.gain.linearRampToValueAtTime(0.0001, t + 0.02);
        osc1.stop(t + 0.03);
        osc2.stop(t + 0.03);
      } catch {
        // Oscillators may already be stopped
      }
    };

    this.activeCarAlarms.add(stopAlarm);
    osc1.onended = () => {
      stopped = true;
      this.activeCarAlarms.delete(stopAlarm);
      try {
        envGain.disconnect();
      } catch {
        // Ignore disconnect errors on already torn down audio graph
      }
    };

    osc1.start(now);
    osc2.start(now);
    osc1.stop(stopAt);
    osc2.stop(stopAt);
  }

  /**
   * Plays either a bouncy fabric canopy "bwoing" (awning) or a muffled thump (dumpster)
   * when cushioning a fall.
   */
  public playCushionBounce(opts?: {
    isFabric?: boolean;
    distance?: number;
    pan?: number;
    isOpponent?: boolean;
  }): void {
    if (this.muted) return;
    const distance = opts?.distance ?? 0;
    const spatial = this.computeSpatialGain(distance, 20.0);
    if (spatial < 0.02) return;

    const channelVol = opts?.isOpponent ? this.volumes.opponent : this.volumes.effects;
    const vol = 0.42 * spatial * channelVol;
    if (vol < 0.005) return;

    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, opts?.pan ?? 0);
    const jitter = 0.94 + Math.random() * 0.12;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    if (opts?.isFabric !== false) {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(125 * jitter, now);
      osc.frequency.linearRampToValueAtTime(255 * jitter, now + 0.09);
      osc.frequency.exponentialRampToValueAtTime(165 * jitter, now + 0.24);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(vol * 0.45, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.28);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(115 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(48 * jitter, now + 0.16);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(vol * 0.48, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.2);
    }

    if (this.noiseBuffer) {
      const rustle = ctx.createBufferSource();
      rustle.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.2;
      bp.frequency.setValueAtTime(opts?.isFabric !== false ? 900 : 520, now);
      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.001, now);
      rGain.gain.linearRampToValueAtTime(vol * 0.22, now + 0.012);
      rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      rustle.connect(bp);
      bp.connect(rGain);
      rGain.connect(dest);
      rustle.start(now, Math.random() * 0.4, 0.16);
    }
  }

  /**
   * Plays a hollow metallic lid clack (bin) or wooden thud (crate) when slipping inside or hopping out.
   */
  public playHidePropToggle(entering: boolean, kind: 'bin' | 'crate'): void {
    if (this.muted || this.volumes.effects < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, 0, this.volumes.effects);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    if (kind === 'bin') {
      osc.frequency.setValueAtTime(entering ? 340 : 280, now);
      osc.frequency.exponentialRampToValueAtTime(entering ? 190 : 380, now + 0.11);
    } else {
      osc.frequency.setValueAtTime(entering ? 195 : 165, now);
      osc.frequency.exponentialRampToValueAtTime(entering ? 95 : 225, now + 0.1);
    }

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.14);

    if (this.noiseBuffer) {
      const scuff = ctx.createBufferSource();
      scuff.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = kind === 'bin' ? 2.8 : 1.1;
      bp.frequency.setValueAtTime(kind === 'bin' ? 1450 : 620, now);
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.001, now);
      sGain.gain.linearRampToValueAtTime(0.16, now + 0.008);
      sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      scuff.connect(bp);
      bp.connect(sGain);
      sGain.connect(dest);
      scuff.start(now, Math.random() * 0.4, 0.1);
    }

    if (kind === 'bin') {
      const closeAt = now + (entering ? 0.36 : 0.32);
      const shutOsc = ctx.createOscillator();
      shutOsc.type = 'triangle';
      shutOsc.frequency.setValueAtTime(360, closeAt);
      shutOsc.frequency.exponentialRampToValueAtTime(180, closeAt + 0.085);

      const shutGain = ctx.createGain();
      shutGain.gain.setValueAtTime(0.001, closeAt);
      shutGain.gain.linearRampToValueAtTime(0.18, closeAt + 0.005);
      shutGain.gain.exponentialRampToValueAtTime(0.001, closeAt + 0.095);

      shutOsc.connect(shutGain);
      shutGain.connect(dest);
      shutOsc.start(closeAt);
      shutOsc.stop(closeAt + 0.1);
    }
  }

  /**
   * Synthesizes a cartoon-style angry human voice grumbling/yelling using dual vocal formant filters.
   * `anger` (0..1) progressively increases volume, pitch intensity, syllable count, speed, and range.
   */
  public playHomeownerGrumble(
    opts: { distance?: number; pan?: number; anger?: number } = {},
  ): void {
    if (this.muted || this.volumes.effects < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const anger = Math.max(0, Math.min(1, opts.anger ?? 0.5));
    const dist = opts.distance ?? 0;
    const maxRange = 18 + anger * 18; // 18m when mild -> 36m when furious
    if (dist > maxRange) return;
    const atten = Math.pow(1 - dist / maxRange, 1.3);
    const vol = this.volumes.effects * atten * (0.22 + anger * 0.5);
    if (vol < 0.008) return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, opts.pan ?? 0, vol);

    // Formant vowel pairs (F1, F2) for expressive angry syllables
    const vowels: [number, number][] = [
      [730, 1150], // "ah"
      [530, 1840], // "eh"
      [570, 900], // "oh"
      [440, 1020], // "uh"
      [660, 1720], // "ae"
    ];

    const basePitch = 125 + anger * 55 + Math.random() * 45;
    const syllableCount = Math.round(2 + anger * 4) + Math.floor(Math.random() * 2); // 2-3 -> 6-7
    let t = now;

    for (let i = 0; i < syllableCount; i++) {
      const dur = 0.095 - anger * 0.03 + Math.random() * 0.04;
      const [f1Freq, f2Freq] = vowels[Math.floor(Math.random() * vowels.length)];
      const pitchStart = basePitch * (0.9 + Math.random() * (0.25 + anger * 0.25));
      const pitchEnd =
        pitchStart * (i === syllableCount - 1 ? 1.18 + anger * 0.25 : 0.85 + Math.random() * 0.25);

      const glottal = ctx.createOscillator();
      glottal.type = 'sawtooth';
      glottal.frequency.setValueAtTime(pitchStart, t);
      glottal.frequency.exponentialRampToValueAtTime(pitchEnd, t + dur);

      // Formant 1
      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.setValueAtTime(f1Freq * (1 + anger * 0.12), t);
      f1.Q.value = 4.8 + anger * 1.6;

      // Formant 2
      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.frequency.setValueAtTime(f2Freq * (1 + anger * 0.1), t);
      f2.Q.value = 6.0 + anger * 1.5;

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.001, t);
      sGain.gain.linearRampToValueAtTime(0.85 + anger * 0.15, t + 0.012);
      sGain.gain.exponentialRampToValueAtTime(0.001, t + dur);

      glottal.connect(f1);
      glottal.connect(f2);
      f1.connect(sGain);
      f2.connect(sGain);
      sGain.connect(dest);

      glottal.start(t);
      glottal.stop(t + dur + 0.01);

      t += dur + (0.03 - anger * 0.014) + Math.random() * 0.015;
    }
  }

  /**
   * Plays a punchy tag impact + celebratory chime (when catching) or dramatic sting (when caught).
   */
  public playCatch(opts: { playerWon: boolean }): void {
    if (this.muted || this.volumes.effects < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, 0, this.volumes.effects);

    // 1. Punchy tag impact thump
    const thump = ctx.createOscillator();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(160, now);
    thump.frequency.exponentialRampToValueAtTime(38, now + 0.14);
    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.001, now);
    tGain.gain.linearRampToValueAtTime(0.62, now + 0.006);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    thump.connect(tGain);
    tGain.connect(dest);
    thump.start(now);
    thump.stop(now + 0.17);

    // 2. Crisp tag slap noise burst
    const slap = ctx.createBufferSource();
    slap.buffer = this.noiseBuffer;
    const sf = ctx.createBiquadFilter();
    sf.type = 'bandpass';
    sf.Q.value = 1.2;
    sf.frequency.setValueAtTime(1900, now);
    sf.frequency.exponentialRampToValueAtTime(520, now + 0.09);
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(0.45, now + 0.005);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    slap.connect(sf);
    sf.connect(sGain);
    sGain.connect(dest);
    slap.start(now, Math.random() * 0.4, 0.12);

    // 3. Emotional musical cue (rising triumphant chime vs descending caught sting)
    if (opts.playerWon) {
      const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
      notes.forEach((freq, i) => {
        const start = now + 0.03 + i * 0.055;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, start);
        g.gain.linearRampToValueAtTime(0.28, start + 0.012);
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
        osc.connect(g);
        g.connect(dest);
        osc.start(start);
        osc.stop(start + 0.24);
      });
    } else {
      const notes = [329.63, 277.18, 220.0]; // E4 -> C#4 -> A3
      notes.forEach((freq, i) => {
        const start = now + 0.03 + i * 0.085;
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, start);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.94, start + 0.16);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1100, start);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, start);
        g.gain.linearRampToValueAtTime(0.22, start + 0.012);
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.19);
        osc.connect(lp);
        lp.connect(g);
        g.connect(dest);
        osc.start(start);
        osc.stop(start + 0.21);
      });
    }
  }

  /**
   * Plays a sparkling upward chime when collecting a flag, escalating with progress
   * and finishing with a celebratory fanfare on the final required flag.
   */
  public playFlagCollect(opts: { collectedCount: number; totalRequired: number }): void {
    if (this.muted || this.volumes.effects < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, 0, this.volumes.effects);
    const isFinal = opts.collectedCount >= opts.totalRequired;

    // Pitch escalates with each flag collected
    const stepShift = Math.pow(1.12246, Math.max(0, opts.collectedCount - 1)); // +2 semitones/flag
    const notes = isFinal
      ? [587.33, 739.99, 880.0, 1174.66] // D5 F#5 A5 D6 fanfare
      : [523.25 * stepShift, 783.99 * stepShift]; // Rising fifth chime

    notes.forEach((freq, i) => {
      const start = now + i * 0.06;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      const harmonic = ctx.createOscillator();
      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(freq * 2, start);

      const g = ctx.createGain();
      const dur = isFinal && i === notes.length - 1 ? 0.34 : 0.2;
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.32, start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, start + dur);

      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.001, start);
      hg.gain.linearRampToValueAtTime(0.1, start + 0.01);
      hg.gain.exponentialRampToValueAtTime(0.001, start + dur * 0.75);

      osc.connect(g);
      g.connect(dest);
      harmonic.connect(hg);
      hg.connect(dest);

      osc.start(start);
      osc.stop(start + dur + 0.02);
      harmonic.start(start);
      harmonic.stop(start + dur + 0.02);
    });

    // Subtle bright sparkle burst matching the voxel particles
    const sparkle = ctx.createBufferSource();
    sparkle.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3200, now);
    const spGain = ctx.createGain();
    spGain.gain.setValueAtTime(0.001, now);
    spGain.gain.linearRampToValueAtTime(0.14, now + 0.012);
    spGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    sparkle.connect(hp);
    hp.connect(spGain);
    spGain.connect(dest);
    sparkle.start(now, Math.random() * 0.4, 0.13);
  }

  /**
   * Plays a metallic/wooden ladder rung clack or soft slide friction with organic pitch variation.
   */
  public playLadderStep(opts: {
    isSliding?: boolean;
    stepIndex?: number;
    distance?: number;
    pan?: number;
    isOpponent?: boolean;
  }): void {
    if (this.muted) return;
    const distance = opts.distance ?? 0;
    const spatial = this.computeSpatialGain(distance, 18.0);
    if (spatial < 0.02) return;

    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, opts.pan ?? 0);
    const alt = (opts.stepIndex ?? 0) % 2 === 0 ? 1.06 : 0.94;
    const jitter = 0.92 + Math.random() * 0.16; // Natural ±8% pitch variation
    const pitch = alt * jitter;
    const channelVol = opts.isOpponent ? this.volumes.opponent : this.volumes.effects;
    const vol = (opts.isSliding ? 0.24 : 0.34) * spatial * channelVol;
    if (vol < 0.005) return;

    if (opts.isSliding) {
      const slide = ctx.createBufferSource();
      slide.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 2.0;
      bp.frequency.setValueAtTime(1150 * pitch, now);
      bp.frequency.exponentialRampToValueAtTime(750 * pitch, now + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(vol * 0.45, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      slide.connect(bp);
      bp.connect(g);
      g.connect(dest);
      slide.start(now, Math.random() * 0.5, 0.11);
      return;
    }

    // Metallic rung tap + grip scuff
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(195 * pitch, now + 0.045);
    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.001, now);
    oGain.gain.linearRampToValueAtTime(vol * 0.42, now + 0.004);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
    osc.connect(oGain);
    oGain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.06);

    const scuff = ctx.createBufferSource();
    scuff.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.2;
    bp.frequency.setValueAtTime(2200 * pitch, now);
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(vol * 0.25, now + 0.004);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    scuff.connect(bp);
    bp.connect(sGain);
    sGain.connect(dest);
    scuff.start(now, Math.random() * 0.5, 0.05);
  }

  /**
   * Plays a tactile wall-grip & vault heave sound with slight pitch variation.
   */
  public playWallClimb(opts?: { distance?: number; pan?: number; isOpponent?: boolean }): void {
    if (this.muted) return;
    const distance = opts?.distance ?? 0;
    const spatial = this.computeSpatialGain(distance, 18.0);
    if (spatial < 0.02) return;

    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, opts?.pan ?? 0);
    const jitter = 0.91 + Math.random() * 0.18;
    const channelVol = opts?.isOpponent ? this.volumes.opponent : this.volumes.effects;
    const vol = 0.38 * spatial * channelVol;
    if (vol < 0.005) return;

    const scrape = ctx.createBufferSource();
    scrape.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(680 * jitter, now);
    bp.frequency.exponentialRampToValueAtTime(1650 * jitter, now + 0.11);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(vol * 0.48, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    scrape.connect(bp);
    bp.connect(g);
    g.connect(dest);
    scrape.start(now, Math.random() * 0.5, 0.14);

    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(135 * jitter, now);
    thump.frequency.exponentialRampToValueAtTime(240 * jitter, now + 0.08);
    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.001, now);
    tGain.gain.linearRampToValueAtTime(vol * 0.3, now + 0.01);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    thump.connect(tGain);
    tGain.connect(dest);
    thump.start(now);
    thump.stop(now + 0.1);
  }

  /**
   * Plays a crisp countdown tick (PREP 5..1, VAI!, or final 5s urgency tick).
   */
  public playCountdownTick(opts: {
    isGo?: boolean;
    isUrgent?: boolean;
    secondsLeft?: number;
    ignoreEffectsVolume?: boolean;
  }): void {
    const fxScale = opts.ignoreEffectsVolume ? 1 : this.volumes.effects;
    if (this.muted || fxScale < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, 0, fxScale);

    if (opts.isGo) {
      [523.25, 783.99, 1046.5].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + i * 0.025);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now + i * 0.025);
        g.gain.linearRampToValueAtTime(0.28, now + i * 0.025 + 0.01);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.025 + 0.28);
        osc.connect(g);
        g.connect(dest);
        osc.start(now + i * 0.025);
        osc.stop(now + i * 0.025 + 0.3);
      });
      return;
    }

    const sec = opts.secondsLeft ?? 3;
    const jitter = 0.98 + Math.random() * 0.04;
    const baseFreq = opts.isUrgent
      ? (620 + (5 - Math.min(5, sec)) * 65) * jitter
      : (480 + (5 - Math.min(5, sec)) * 35) * jitter;

    const osc = ctx.createOscillator();
    osc.type = opts.isUrgent ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.88, now + 0.075);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(opts.isUrgent ? 0.24 : 0.2, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  /**
   * Plays a classic tape-rewind zip whoosh when the 3-second catch replay rewinds.
   */
  public playReplayRewind(): void {
    if (this.muted || this.volumes.effects < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, 0, this.volumes.effects);

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.24);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.48);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 3.0;
    bp.frequency.setValueAtTime(600, now);
    bp.frequency.exponentialRampToValueAtTime(1800, now + 0.28);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

    osc.connect(bp);
    bp.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.52);
  }

  /**
   * Plays a celebratory fanfare + confetti popper crackles on the FinalScoreboard.
   */
  public playVictoryFanfare(opts: { winner: 'player' | 'ai' | 'tie' }): void {
    if (this.muted || this.volumes.effects < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, 0, this.volumes.effects);

    const melody =
      opts.winner === 'player'
        ? [523.25, 659.25, 783.99, 1046.5, 1318.51] // Bright major arpeggio
        : opts.winner === 'tie'
          ? [440.0, 554.37, 659.25, 880.0]
          : [392.0, 349.23, 311.13, 261.63]; // Dramatic minor descent

    melody.forEach((freq, i) => {
      const start = now + i * 0.085;
      const isLast = i === melody.length - 1;
      const dur = isLast ? 0.55 : 0.22;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.28, start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(g);
      g.connect(dest);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    });

    // Twin confetti popper snaps
    [0.02, 0.16].forEach((delay, idx) => {
      const pop = ctx.createBufferSource();
      pop.buffer = this.noiseBuffer!;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.Q.value = 1.6;
      hp.frequency.setValueAtTime(idx === 0 ? 1800 : 2300, now + delay);
      const pGain = ctx.createGain();
      pGain.gain.setValueAtTime(0.001, now + delay);
      pGain.gain.linearRampToValueAtTime(0.32, now + delay + 0.006);
      pGain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.09);
      pop.connect(hp);
      hp.connect(pGain);
      pGain.connect(this.createDestination(ctx, idx === 0 ? -0.55 : 0.55, this.volumes.effects));
      pop.start(now + delay, Math.random() * 0.4, 0.11);
    });
  }

  /**
   * Plays a crisp synthesized pickup chime tailored to each powerup type.
   */
  public playPowerupCollect(
    type: PowerupType,
    opts?: { distance?: number; pan?: number; isOpponent?: boolean },
  ): void {
    const channelVol = opts?.isOpponent ? this.volumes.opponent : this.volumes.effects;
    if (this.muted || channelVol < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const distance = opts?.distance ?? 0;
    const maxDist = opts?.isOpponent ? 26 : 36;
    if (distance >= maxDist) return;
    const atten = opts?.isOpponent ? Math.pow(Math.max(0, 1 - distance / maxDist), 1.3) * 0.55 : 1;
    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, opts?.pan ?? 0, channelVol * atten);

    const patterns: Record<PowerupType, { notes: number[]; wave: OscillatorType; step: number }> = {
      speed: { notes: [523.25, 659.25, 783.99, 1046.5], wave: 'sawtooth', step: 0.045 },
      jump: { notes: [392.0, 523.25, 783.99, 1174.66], wave: 'triangle', step: 0.055 },
      invisibility: { notes: [659.25, 783.99, 987.77, 1318.51], wave: 'sine', step: 0.065 },
      radar: { notes: [880.0, 1174.66, 1567.98], wave: 'sine', step: 0.06 },
      shield: { notes: [329.63, 493.88, 659.25, 987.77], wave: 'triangle', step: 0.05 },
    };

    const pat = patterns[type];
    pat.notes.forEach((freq, idx) => {
      const start = now + idx * pat.step;
      const osc = ctx.createOscillator();
      osc.type = pat.wave;
      osc.frequency.setValueAtTime(freq, start);
      if (type === 'speed') {
        osc.frequency.exponentialRampToValueAtTime(freq * 1.15, start + 0.11);
      } else if (type === 'jump') {
        osc.frequency.exponentialRampToValueAtTime(freq * 1.25, start + 0.13);
      }
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(pat.wave === 'sawtooth' ? 0.11 : 0.2, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = pat.wave === 'sawtooth' ? 1900 : 4200;
      osc.connect(filter);
      filter.connect(g);
      g.connect(dest);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  }

  /**
   * Plays a crystalline shield shatter + soft thump when a shield blocks a catch.
   */
  public playShieldBreak(opts?: { distance?: number; pan?: number }): void {
    if (this.muted || this.volumes.effects < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const distance = opts?.distance ?? 0;
    if (distance >= 32) return;
    const atten = Math.pow(Math.max(0, 1 - distance / 32), 1.15);
    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, opts?.pan ?? 0, this.volumes.effects * atten);

    // Impact bass punch
    const bass = ctx.createOscillator();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(220, now);
    bass.frequency.exponentialRampToValueAtTime(58, now + 0.22);
    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.001, now);
    bGain.gain.linearRampToValueAtTime(0.32, now + 0.01);
    bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    bass.connect(bGain);
    bGain.connect(dest);
    bass.start(now);
    bass.stop(now + 0.28);

    // Shimmering glass-like shatter pings
    [1480, 1975, 2489, 1760].forEach((freq, idx) => {
      const start = now + idx * 0.028;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.65, start + 0.16);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.14, start + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
      osc.connect(g);
      g.connect(dest);
      osc.start(start);
      osc.stop(start + 0.2);
    });
  }

  /**
   * Soft radar sonar ping emitted while the Radar powerup is active.
   */
  public playSonarPulse(): void {
    if (this.muted || this.volumes.effects < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, 0, this.volumes.effects * 0.35);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1046.5, now);
    osc.frequency.exponentialRampToValueAtTime(1030, now + 0.45);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.5);
  }

  /**
   * Punchy tag chime when catching a non-final AI Hider in multi-AI mode.
   */
  public playPartialCatch(): void {
    if (this.muted || this.volumes.effects < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, 0, this.volumes.effects);
    [523.25, 659.25, 1046.5].forEach((freq, idx) => {
      const start = now + idx * 0.05;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.24, start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
      osc.connect(g);
      g.connect(dest);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  }

  /**
   * Plays a Zelda-chest-style ascending fanfare when winning a round,
   * or a classic comedic sad trombone ("wah-wah-wah-waaaah") when losing a round.
   */
  public playRoundOutcome(opts: { playerWon: boolean }): void {
    if (this.muted || this.volumes.effects < 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dest = this.createDestination(ctx, 0);
    const fxVol = this.volumes.effects;

    if (opts.playerWon) {
      // Classic treasure-chest-style 4-note ascending fanfare: G5 -> A5 -> B5 -> C6 (big chord)
      const pickups = [
        { freq: 783.99, offset: 0.0, dur: 0.11 }, // G5
        { freq: 880.0, offset: 0.11, dur: 0.11 }, // A5
        { freq: 987.77, offset: 0.22, dur: 0.11 }, // B5
      ];
      pickups.forEach(({ freq, offset, dur }) => {
        const start = now + offset;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, start);
        g.gain.linearRampToValueAtTime(0.32 * fxVol, start + 0.012);
        g.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.connect(g);
        g.connect(dest);
        osc.start(start);
        osc.stop(start + dur + 0.02);
      });

      // Triumphant final sustained chord (C6 + E6 + G6 + warm C5 bass)
      const chordStart = now + 0.34;
      const chordNotes = [
        { freq: 523.25, gain: 0.2, type: 'triangle' as OscillatorType },
        { freq: 1046.5, gain: 0.3, type: 'triangle' as OscillatorType },
        { freq: 1318.51, gain: 0.22, type: 'sine' as OscillatorType },
        { freq: 1567.98, gain: 0.18, type: 'sine' as OscillatorType },
      ];
      chordNotes.forEach(({ freq, gain, type }) => {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, chordStart);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, chordStart);
        g.gain.linearRampToValueAtTime(gain * fxVol, chordStart + 0.02);
        g.gain.setValueAtTime(gain * fxVol * 0.85, chordStart + 0.38);
        g.gain.exponentialRampToValueAtTime(0.001, chordStart + 0.78);
        osc.connect(g);
        g.connect(dest);
        osc.start(chordStart);
        osc.stop(chordStart + 0.82);
      });
      return;
    }

    // Classic comedic sad trombone: "wah - wah - wah - waaaaaah" (D4 -> C#4 -> C4 -> B3 droop)
    const tromboneNotes = [
      { freq: 293.66, offset: 0.0, dur: 0.24, bendTo: 288.0, vibrato: false },
      { freq: 277.18, offset: 0.26, dur: 0.24, bendTo: 272.0, vibrato: false },
      { freq: 261.63, offset: 0.52, dur: 0.24, bendTo: 256.0, vibrato: false },
      { freq: 246.94, offset: 0.78, dur: 0.66, bendTo: 224.0, vibrato: true },
    ];

    tromboneNotes.forEach(({ freq, offset, dur, bendTo, vibrato }) => {
      const start = now + offset;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, start);
      osc.frequency.exponentialRampToValueAtTime(bendTo, start + dur);

      if (vibrato) {
        const lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.setValueAtTime(5.5, start);
        const lfoGain = ctx.createGain();
        lfoGain.gain.setValueAtTime(4.5, start);
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);
        lfo.start(start + 0.08);
        lfo.stop(start + dur + 0.02);
      }

      // Warm brass lowpass filter with slight "wah" formant sweep
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 2.4;
      filter.frequency.setValueAtTime(520, start);
      filter.frequency.linearRampToValueAtTime(1350, start + 0.06);
      filter.frequency.exponentialRampToValueAtTime(460, start + dur);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.28 * fxVol, start + 0.025);
      g.gain.setValueAtTime(0.24 * fxVol, start + dur * 0.65);
      g.gain.exponentialRampToValueAtTime(0.001, start + dur);

      osc.connect(filter);
      filter.connect(g);
      g.connect(dest);
      osc.start(start);
      osc.stop(start + dur + 0.03);
    });
  }

  private riverGain: GainNode | null = null;
  private riverPanner: StereoPannerNode | null = null;
  private riverFilter: BiquadFilterNode | null = null;
  private riverStarted = false;

  private ensureRiverNodes(ctx: AudioContext): boolean {
    if (this.riverStarted) return true;
    if (!this.noiseBuffer || !this.masterGain) return false;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.85;
    filter.frequency.value = 390;

    // Gentle LFO breathing on filter frequency for soft flowing water texture
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.24;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 55;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const gain = ctx.createGain();
    gain.gain.value = 0;

    let outNode: AudioNode = this.masterGain;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = 0;
      panner.connect(this.masterGain);
      this.riverPanner = panner;
      outNode = panner;
    }

    src.connect(filter);
    filter.connect(gain);
    gain.connect(outNode);

    src.start();
    lfo.start();

    this.riverFilter = filter;
    this.riverGain = gain;
    this.riverStarted = true;
    return true;
  }

  /**
   * Smoothly updates the continuous spatial running-water river sound based on
   * distance to the nearest river cell, river flow speed, and stereo pan.
   */
  public updateRiverAmbience(opts: {
    active: boolean;
    distance: number;
    flow: number;
    pan: number;
  }): void {
    if (!opts.active || this.muted || this.volumes.effects < 0.01) {
      if (this.ctx && this.riverGain) {
        this.riverGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.14);
      }
      return;
    }

    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (!this.ensureRiverNodes(ctx) || !this.riverGain) return;

    const maxDist = 26.0;
    const d = Math.max(0, opts.distance);
    const spatial = d >= maxDist ? 0 : Math.pow(Math.max(0, 1 - d / maxDist), 1.5);
    const flowFactor = 0.8 + Math.min(1.5, Math.max(0, opts.flow)) * 0.2;
    const targetGain = spatial * 0.045 * flowFactor * this.volumes.effects;

    const now = ctx.currentTime;
    this.riverGain.gain.setTargetAtTime(targetGain, now, 0.15);
    if (this.riverFilter) {
      const targetFreq = 350 + Math.min(1.5, Math.max(0, opts.flow)) * 85 + spatial * 70;
      this.riverFilter.frequency.setTargetAtTime(targetFreq, now, 0.2);
    }
    if (this.riverPanner) {
      const clampedPan = Math.max(-0.75, Math.min(0.75, opts.pan));
      this.riverPanner.pan.setTargetAtTime(clampedPan, now, 0.12);
    }
  }
}

export const soundEffects = new SoundEffectsEngine();
