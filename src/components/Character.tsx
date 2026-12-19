import React, { useRef, useContext, useMemo } from 'react';
import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { MatchContext } from '../MatchContext';
import { VisualState } from '../types';
import { ParticleEffects } from './ParticleEffects';
import { SILENT_WALK_SPEED_THRESHOLD } from '../utils/soundEffects';
import {
  HIDE_PROP_CROUCH_BODY_LOCAL_Y,
  HIDE_PROP_CROUCH_BODY_SCALE_Y,
  HIDE_PROP_CROUCH_HEAD_LOCAL_Y,
  HIDE_PROP_CROUCH_HEAD_SCALE_Y,
  HIDE_PROP_CROUCH_TUCK_XZ,
} from '../utils/interactiveProps';

interface CharacterProps {
  groupRef: React.RefObject<THREE.Group>;
  staminaFillRef?: React.RefObject<HTMLDivElement>;
  staminaGroupRef?: React.RefObject<HTMLDivElement>;
  overlayContent?: React.ReactNode;
  visualStateRef?: React.MutableRefObject<Partial<VisualState> | null | undefined>;
  stunned?: boolean;
  isCharging?: boolean;
  isRolling?: boolean;
  isStumbling?: boolean;
  isRunning?: boolean;
  isMoving?: boolean;
  moveSpeed?: number;
  isGrounded?: boolean;
  landingFactor?: number;
  stunTimerRef?: React.MutableRefObject<number>;
  rollTimerRef?: React.MutableRefObject<number>;
  isHiding?: boolean;
  roundOutcome?: 'celebrate' | 'cry' | null;
  staminaRef?: React.MutableRefObject<number>;
  currentSurface?: number;
  fallDistance?: number;
  justLanded?: boolean;
  isClimbing?: boolean;
  isLadderSliding?: boolean;
  isNearLadder?: boolean;
  isLadderHanging?: boolean;
  isLadderMounting?: boolean;
  waterExitTimerRef?: React.MutableRefObject<number>;
  ladderFaceAngle?: number;
  isWallClimbing?: boolean;
  wallClimbProgress?: number;
  lookAtPosRef?: React.MutableRefObject<THREE.Vector3 | null>;
  color?: string; // Optional coloring
  visible?: boolean; // Control character visibility (e.g. AI hidden when out of sight)
  showOverlays?: boolean; // Hide floating HTML overlays (emoji, stun, stamina) on menus/end screens
  showXRay?: boolean; // Whether to render through-wall x-ray silhouette
  xrayActiveRef?: React.MutableRefObject<boolean>; // Live gate so silhouette renders only when mostly obstructed
  maxParticles?: number;
}

export const MatchTimerOverlay: React.FC = () => {
  const { timer } = useContext(MatchContext);
  return <>{timer}</>;
};

const STUN_HEAD_COLOR = new THREE.Color('#9ca3af');
const STUN_BODY_COLOR = new THREE.Color('#4b5563');

export const Character: React.FC<CharacterProps> = React.memo(
  ({
    groupRef,
    staminaFillRef,
    staminaGroupRef,
    overlayContent,
    visualStateRef,
    stunned: _stunned = false,
    isCharging: _isCharging = false,
    isRolling: _isRolling = false,
    isStumbling: _isStumbling = false,
    isRunning: _isRunning = false,
    isMoving: _isMoving = false,
    moveSpeed: _moveSpeed = 0,
    isGrounded: _isGrounded = true,
    landingFactor: _landingFactor = 0,
    stunTimerRef,
    rollTimerRef,
    isHiding: _isHiding = false,
    staminaRef,
    currentSurface: _currentSurface = 0,
    fallDistance: _fallDistance = 0,
    justLanded: _justLanded = false,
    isClimbing: _isClimbing = false,
    isLadderSliding: _isLadderSliding = false,
    isNearLadder: _isNearLadder = false,
    isLadderHanging: _isLadderHanging = false,
    isLadderMounting: _isLadderMounting = false,
    ladderFaceAngle: _ladderFaceAngle = 0,
    isWallClimbing: _isWallClimbing = false,
    wallClimbProgress: _wallClimbProgress = 0,
    waterExitTimerRef,
    lookAtPosRef,
    color = '#1f91db', // Default character color (blue)
    visible = true,
    showOverlays = true,
    showXRay = true,
    xrayActiveRef,
    maxParticles,
  }) => {
    const initialXRayVisible = xrayActiveRef ? xrayActiveRef.current : true;
    const stunIndicatorRef = useRef<HTMLDivElement>(null!);
    const overlayWrapperRef = useRef<HTMLDivElement>(null!);
    const headColorObj = useMemo(() => new THREE.Color(color), [color]);
    const bodyColorObj = useMemo(() => new THREE.Color(color).multiplyScalar(0.8), [color]);
    const bodyColorNormal = useMemo(() => bodyColorObj.getStyle(), [bodyColorObj]);
    const headColor = color;
    const bodyColor = bodyColorNormal;

    const lastStunColorState = useRef<boolean | null>(null);

    // Reset color cache whenever base color prop changes
    const prevBaseColorRef = useRef(color);
    if (prevBaseColorRef.current !== color) {
      prevBaseColorRef.current = color;
      lastStunColorState.current = null;
    }

    // Internal refs for animation parts
    const modelGroup = useRef<THREE.Group>(null!);
    const headMesh = useRef<THREE.Mesh>(null!);
    const bodyMesh = useRef<THREE.Mesh>(null!);
    const eyesMesh = useRef<THREE.Group>(null!);
    const tearLeftRef = useRef<THREE.Mesh>(null!);
    const tearRightRef = useRef<THREE.Mesh>(null!);
    const xrayHeadRef = useRef<THREE.Mesh>(null!);
    const xrayBodyRef = useRef<THREE.Mesh>(null!);
    const xrayRightEyeRef = useRef<THREE.Mesh>(null!);
    const xrayLeftEyeRef = useRef<THREE.Mesh>(null!);

    // Animation State Refs
    const idleTimer = useRef(0);
    const walkPhase = useRef(0);
    const baseYRef = useRef(0);
    const baseRotX = useRef(0);
    const prevWorldYRef = useRef<number | null>(null);
    const vaultAnimTimerRef = useRef(0);
    const vaultStartOffsetRef = useRef(0);
    const baseRotZ = useRef(0);
    const baseRotYModel = useRef(0);
    const idleState = useRef(0);
    const idleTargetRotY = useRef(0);
    const idleShiftDir = useRef(1);

    // Roll Recovery Animation
    const wasRolling = useRef(false);
    const rollRecoveryTimer = useRef(0);
    const ROLL_RECOVERY_DURATION = 0.35;

    // Tired Breath State
    const tiredBreathCount = useRef(0);
    const isTiredBreathing = useRef(false);
    const lastBreathCycle = useRef(0);

    // Water Exit Animation State
    const wasInWaterAnim = useRef(false);
    const waterExitTimer = useRef(0);

    // Eye Blink State
    const blinkTimer = useRef(0);
    const nextBlinkTime = useRef(2 + Math.random() * 4);
    const blinkPhase = useRef(0); // 0 = open, 1 = closing, 2 = opening

    // Stun bounce
    const stunLandBounce = useRef(0);
    const wasStunned = useRef(false);

    // Charge anticipation
    const chargeTimer = useRef(0);
    const wasCharging = useRef(false);

    // Head independent animation
    const headRotX = useRef(0);
    const headScaleY = useRef(1);

    // Wall Climb Animation State
    const wallClimbPhase = useRef(0);
    const wallClimbAnimTime = useRef(0);
    const wasWallClimbing = useRef(false);
    const wallClimbRecoveryTimer = useRef(0);

    // Smooth Hiding / Crouch Transition & Alert Look-around
    const propHideProgress = useRef(0);
    const hidingProgress = useRef(0);
    const hidingLookTimer = useRef(0);
    const hidingLookState = useRef(0); // 0 = forward, 1 = turning, 2 = holding glance, 3 = returning
    const hidingNextLookTime = useRef(1.5 + Math.random() * 2.0);
    const hidingLookTargetYaw = useRef(0);
    const hidingLookTargetPitch = useRef(0);

    // Extra animations & powerup visual aura refs
    const prevGroupRotYRef = useRef<number | null>(null);
    const turnBankRef = useRef(0);
    const caughtAnimRef = useRef(0);
    const cushionBounceTimerRef = useRef(0);
    const speedAuraRef = useRef<THREE.Group>(null);
    const jumpAuraRef = useRef<THREE.Group>(null);
    const radarAuraRef = useRef<THREE.Mesh>(null);
    const shieldOrbitRef = useRef<THREE.Group>(null);
    const originalMatStatesRef = useRef<
      Map<THREE.Material, { transparent: boolean; opacity: number; depthWrite: boolean }>
    >(new Map());
    const lastGhostKeyRef = useRef<string>('');

    useFrame((state, rawDelta) => {
      try {
        const delta = Math.min(rawDelta, 0.05);
        const vs = visualStateRef?.current || {};
        const stunned = vs.stunned ?? _stunned;
        const isCharging = vs.isCharging ?? _isCharging;
        const isRolling = vs.isRolling ?? _isRolling;
        const isStumbling = vs.isStumbling ?? _isStumbling;
        const isRunning = vs.isRunning ?? _isRunning;
        const isMoving = vs.isMoving ?? _isMoving;
        const moveSpeed = vs.moveSpeed ?? _moveSpeed;
        const isGrounded = vs.isGrounded ?? _isGrounded;
        const landingFactor = vs.landingFactor ?? _landingFactor;
        const isHiding = vs.isHiding ?? _isHiding;
        const currentSurface = vs.currentSurface ?? _currentSurface;
        const fallDistance = vs.fallDistance ?? _fallDistance;
        const isClimbing = vs.isClimbing ?? _isClimbing;
        const isLadderSliding = vs.isLadderSliding ?? _isLadderSliding;
        const isNearLadder = vs.isNearLadder ?? _isNearLadder;
        const isLadderHanging = vs.isLadderHanging ?? _isLadderHanging;
        const isLadderMounting = vs.isLadderMounting ?? _isLadderMounting;
        const ladderFaceAngle = vs.ladderFaceAngle ?? _ladderFaceAngle;
        const isWallClimbing = vs.isWallClimbing ?? _isWallClimbing;
        const wallClimbProgress = vs.wallClimbProgress ?? _wallClimbProgress;
        const isEnteringChimney = Boolean(vs.isEnteringChimney);
        const isInHideProp = Boolean(vs.isInHideProp);
        const velY = vs.velY ?? 0;
        const isCushionBouncing = Boolean(vs.isCushionBouncing);
        const isCaught = Boolean(vs.isCaught);
        const activePowerups = vs.activePowerups;
        const ghostAlpha = vs.ghostAlpha;
        const rawHidePropCrouch = vs.hidePropCrouch ?? (isInHideProp ? 1 : 0);
        const hidePropTiltX = vs.hidePropTiltX ?? 0;
        propHideProgress.current = THREE.MathUtils.lerp(
          propHideProgress.current,
          rawHidePropCrouch,
          Math.min(1, delta * 22),
        );
        if (propHideProgress.current < 0.002 && rawHidePropCrouch === 0) {
          propHideProgress.current = 0;
        } else if (propHideProgress.current > 0.998 && rawHidePropCrouch === 1) {
          propHideProgress.current = 1;
        }
        const propCrouch = propHideProgress.current;

        const stunTimeLeft = stunTimerRef?.current || 0;
        const time = state.clock.elapsedTime;

        // ANIMATION PHASES
        const GET_UP_DURATION = 0.7;
        const isGettingUp =
          stunned && !isStumbling && stunTimeLeft <= GET_UP_DURATION && stunTimeLeft > 0;
        const isLyingDownAnim = stunned && !isStumbling && stunTimeLeft > GET_UP_DURATION;

        // --- EYE BLINK LOGIC ---
        let eyeBlinkScale = 1.0;
        blinkTimer.current += delta;
        if (blinkPhase.current === 0) {
          // Waiting to blink
          if (blinkTimer.current >= nextBlinkTime.current) {
            blinkPhase.current = 1;
            blinkTimer.current = 0;
          }
        } else if (blinkPhase.current === 1) {
          // Closing (0.06s)
          const p = Math.min(blinkTimer.current / 0.06, 1);
          eyeBlinkScale = 1.0 - p * 0.9; // close to 0.1
          if (p >= 1) {
            blinkPhase.current = 2;
            blinkTimer.current = 0;
          }
        } else if (blinkPhase.current === 2) {
          // Opening (0.08s)
          const p = Math.min(blinkTimer.current / 0.08, 1);
          eyeBlinkScale = 0.1 + p * 0.9;
          if (p >= 1) {
            blinkPhase.current = 0;
            blinkTimer.current = 0;
            nextBlinkTime.current = 2 + Math.random() * 5; // 2-7s between blinks
          }
        }

        // --- HIDING / CROUCH SMOOTH TRANSITION & ALERT GLANCES ---
        const isActivelyHiding =
          isHiding &&
          !isMoving &&
          !isRunning &&
          !isRolling &&
          !isStumbling &&
          !stunned &&
          isGrounded &&
          !isClimbing &&
          !isLadderSliding &&
          !isWallClimbing &&
          !isCharging &&
          !isEnteringChimney &&
          !isInHideProp;

        const targetHiding = isActivelyHiding ? 1.0 : 0.0;
        if (hidingProgress.current < targetHiding) {
          hidingProgress.current = Math.min(targetHiding, hidingProgress.current + delta * 6.0);
        } else if (hidingProgress.current > targetHiding) {
          hidingProgress.current = Math.max(targetHiding, hidingProgress.current - delta * 12.0);
        }
        const hideP = hidingProgress.current;
        const hideEased = hideP * hideP * (3 - 2 * hideP); // smoothstep blend
        const hideBreath = Math.sin(time * 2.2) * 0.012 * hideEased;
        const hideTremble = (Math.sin(time * 16) * 0.005 + Math.sin(time * 22) * 0.003) * hideEased;
        const hideSquash = 0.28 * hideEased + hideBreath + hideTremble;

        // Sporadic alert glances while crouched/hiding
        let hidingHeadYaw = 0;
        let hidingHeadPitch = 0;

        if (hideP > 0.4 && isActivelyHiding) {
          hidingLookTimer.current += delta;
          if (hidingLookState.current === 0) {
            // Forward tense posture, waiting for next glance
            if (hidingLookTimer.current >= hidingNextLookTime.current) {
              hidingLookState.current = 1;
              hidingLookTimer.current = 0;
              // Random glance: 30° to 65° left or right, with subtle surveying pitch
              hidingLookTargetYaw.current =
                (Math.random() > 0.5 ? 1 : -1) * (0.55 + Math.random() * 0.55);
              hidingLookTargetPitch.current = -0.05 + (Math.random() - 0.5) * 0.15;
            }
          } else if (hidingLookState.current === 1) {
            // Turning head smoothly and attentively (~0.25s)
            const p = Math.min(hidingLookTimer.current / 0.25, 1);
            const glanceEased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
            hidingHeadYaw = hidingLookTargetYaw.current * glanceEased;
            hidingHeadPitch = hidingLookTargetPitch.current * glanceEased;
            if (p >= 1) {
              hidingLookState.current = 2;
              hidingLookTimer.current = 0;
            }
          } else if (hidingLookState.current === 2) {
            // Holding attentive glance (~0.8s)
            hidingHeadYaw = hidingLookTargetYaw.current;
            hidingHeadPitch = hidingLookTargetPitch.current;
            if (hidingLookTimer.current >= 0.8) {
              hidingLookState.current = 3;
              hidingLookTimer.current = 0;
            }
          } else if (hidingLookState.current === 3) {
            // Returning head to forward position (~0.3s)
            const p = Math.min(hidingLookTimer.current / 0.3, 1);
            const returnEased = 1 - (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
            hidingHeadYaw = hidingLookTargetYaw.current * returnEased;
            hidingHeadPitch = hidingLookTargetPitch.current * returnEased;
            if (p >= 1) {
              hidingLookState.current = 0;
              hidingLookTimer.current = 0;
              hidingNextLookTime.current = 1.8 + Math.random() * 2.5; // Next look in 1.8 - 4.3s
            }
          }
        } else {
          hidingLookState.current = 0;
          hidingLookTimer.current = 0;
        }

        // --- IDLE ANIMATION LOGIC ---
        let headRotYTarget = hidingHeadYaw * hideEased;
        let bodyRotZ = 0;
        let breathingScale = 1.0;
        let heavyBreathingRotX = 0;
        let targetHeadRotX = (0.12 + hidingHeadPitch) * hideEased;
        let idleBobY = -0.18 * hideEased;

        if (
          isGrounded &&
          !isMoving &&
          !isRunning &&
          !stunned &&
          !isRolling &&
          !isStumbling &&
          !isCharging &&
          hideP < 0.3 &&
          !isClimbing &&
          !isLadderSliding &&
          !isNearLadder &&
          !isInHideProp &&
          propCrouch < 0.05
        ) {
          idleTimer.current += delta;

          const currentStamina = staminaRef?.current ?? 100;
          const isLowStamina = currentStamina < 30;

          // Tired Breath State Logic
          if (isLowStamina && !isTiredBreathing.current) {
            isTiredBreathing.current = true;
            tiredBreathCount.current = 0;
          }

          if (isTiredBreathing.current) {
            const breathCycle = Math.sin(time * 8.0);
            if (breathCycle > 0.8 && lastBreathCycle.current <= 0.8) {
              tiredBreathCount.current++;
            }
            lastBreathCycle.current = breathCycle;

            if (!isLowStamina && tiredBreathCount.current >= 3) {
              isTiredBreathing.current = false;
            }
          } else {
            lastBreathCycle.current = 0;
          }

          // Breathing Animation
          const breathSpeed = isTiredBreathing.current ? 8.0 : 2.5;
          const breathAmp = isTiredBreathing.current ? 0.06 : 0.02;

          breathingScale = 1.0 + Math.sin(time * breathSpeed) * breathAmp;

          if (isTiredBreathing.current) {
            heavyBreathingRotX = Math.sin(time * breathSpeed) * 0.15 + 0.1;
          }

          // Micro-bounce: subtle alive-feeling vertical rhythm
          idleBobY = Math.sin(time * 2.2) * 0.025 + Math.sin(time * 3.7) * 0.012;

          // Subtle body sway (organic drift)
          bodyRotZ = Math.sin(time * 0.8) * 0.008 + Math.sin(time * 1.3 + 2.0) * 0.005;

          // State Machine with more variety
          if (idleState.current === 0) {
            // Breathing/Resting
            if (idleTimer.current > 0.5 + Math.random() * 1.5) {
              if (!isTiredBreathing.current) {
                const roll = Math.random();
                if (roll < 0.35)
                  idleState.current = 1; // Look around
                else if (roll < 0.65) {
                  idleState.current = 2; // Shift weight
                  idleShiftDir.current = Math.random() > 0.5 ? 1 : -1;
                } else idleState.current = 3; // Stretch
                idleTimer.current = 0;
                if (idleState.current === 1) idleTargetRotY.current = (Math.random() - 0.5) * 1.2;
              }
            }
          } else if (idleState.current === 1) {
            // Look Around
            // Smooth easeInOut for head turn
            const tp = Math.min(idleTimer.current / 0.6, 1);
            const eased = tp < 0.5 ? 2 * tp * tp : 1 - Math.pow(-2 * tp + 2, 2) / 2;
            const returnPhase = Math.max(0, (idleTimer.current - 0.8) / 0.5);
            const returnEased = returnPhase < 1 ? returnPhase * returnPhase : 1;
            const lookAmount = eased * (1 - returnEased);
            headRotYTarget = idleTargetRotY.current * lookAmount;
            // Subtle head tilt matching the look direction
            targetHeadRotX = Math.sin(lookAmount * Math.PI * 0.5) * 0.05;
            if (idleTimer.current > 1.6) {
              idleState.current = 0;
              idleTimer.current = 0;
            }
          } else if (idleState.current === 2) {
            // Shift Weight
            const tp = Math.min(idleTimer.current / 0.5, 1);
            const eased = Math.sin(tp * Math.PI);
            bodyRotZ += eased * 0.06 * idleShiftDir.current;
            if (idleTimer.current > 1.2) {
              idleState.current = 0;
              idleTimer.current = 0;
            }
          } else if (idleState.current === 3) {
            // Stretch (new!)
            const tp = Math.min(idleTimer.current / 0.4, 1);
            const stretchUp = Math.sin(tp * Math.PI);
            idleBobY += stretchUp * 0.12;
            // Lean back slightly during stretch
            targetHeadRotX = -stretchUp * 0.08;
            bodyRotZ += Math.sin(tp * Math.PI * 2) * 0.02;
            if (idleTimer.current > 1.0) {
              idleState.current = 0;
              idleTimer.current = 0;
            }
          }
        } else {
          idleTimer.current = 0;
          idleState.current = 0;
        }

        // --- WATER EXIT ANIMATION ---
        const inWaterNow = currentSurface === 1 && isGrounded;
        if (wasInWaterAnim.current && !inWaterNow) {
          waterExitTimer.current = 3.0; // Consistência com o efeito visual de 3s
          if (waterExitTimerRef) waterExitTimerRef.current = 3.0;
        }
        wasInWaterAnim.current = inWaterNow;

        if (waterExitTimer.current > 0) {
          waterExitTimer.current -= delta;
          if (waterExitTimerRef) waterExitTimerRef.current = waterExitTimer.current;
        }

        // --- SQUASH / CROUCH LOGIC ---
        // Charging: progressive squash with anticipation
        let chargeCrouch = 0;
        if (isCharging) {
          chargeTimer.current += delta;
          wasCharging.current = true;
          // Progressive squash (ramps up over 0.15s)
          const ramp = Math.min(chargeTimer.current / 0.15, 1);
          const eased = ramp * ramp; // quadratic ease in
          chargeCrouch = 0.35 * eased + 0.1; // 0.1 → 0.45 progressively
          // Anticipation vibration (increases with charge time)
          const vibAmp = 0.012 * Math.min(chargeTimer.current / 0.1, 1);
          chargeCrouch += Math.sin(time * 45) * vibAmp;
        } else {
          if (wasCharging.current) {
            chargeTimer.current = 0;
            wasCharging.current = false;
          }
        }
        const baseCrouch = chargeCrouch;
        let moveSquash = 0;

        // Improved Landing: damped multi-bounce oscillation
        const heavyLanding = fallDistance > 2.0;
        const landingIntensity = heavyLanding ? 0.7 : 0.3;
        let landingSquash = 0;
        if (landingFactor > 0) {
          // Damped bounce: multiple oscillations that decay
          const bounceFreq = 3.0; // number of bounces
          // Wait, landingFactor goes from 1 at land to 0. So invert for decay.
          const elapsed = 1 - landingFactor; // 0 at land → 1 at end
          const dampedBounce =
            Math.abs(Math.sin(elapsed * Math.PI * bounceFreq)) * Math.exp(-elapsed * 4);
          landingSquash = dampedBounce * landingIntensity;
        }

        // Initialize animation targets
        let targetRotY = 0;
        let bobY = idleBobY;
        let targetRotX = heavyBreathingRotX;
        let targetRotZ = bodyRotZ;
        let targetZOffset = 0;
        let targetPivotY = 0;
        let rotLerpSpeed = delta * 15;
        let headBobLag = 0; // head independent vertical lag

        // --- MOVEMENT ANIMATION ---
        if (isMoving && isGrounded && !stunned && !isRolling) {
          const speedFact = Math.min(moveSpeed / 6, 1.5);
          const inWater = currentSurface === 1;

          if (inWater) {
            // --- SWIMMING ANIMATION (Enhanced) ---
            const swimFreq = 9;
            walkPhase.current += delta * swimFreq * speedFact;
            const t = walkPhase.current;

            // Body tilts forward more expressively
            targetRotX = 0.55 * speedFact;

            // Enhanced stroke rhythm: asymmetric wave (fast pull, slow glide)
            const strokeCycle = Math.sin(t) + 0.3 * Math.sin(t * 2);
            targetRotZ = strokeCycle * 0.08;

            // Subtle undulating vertical bob (wave-like)
            bobY += Math.sin(t * 0.5) * 0.06 + Math.sin(t * 1.1) * 0.03;

            // More pronounced yaw wiggle with asymmetry
            targetRotY = Math.sin(t) * 0.05 + Math.sin(t * 2.2) * 0.015;
            headRotYTarget = -targetRotY * 1.3;

            // Head counter-tilt (rolls opposite to body)
            targetHeadRotX = -0.15 * speedFact;
          } else if (!isRunning && moveSpeed <= SILENT_WALK_SPEED_THRESHOLD) {
            // --- SNEAKING / TIP-TOE ANIMATION (Silent stealth walk) ---
            const sneakFreq = 6.2;
            const sneakSpeedFact = Math.max(
              0.35,
              Math.min(1.0, moveSpeed / SILENT_WALK_SPEED_THRESHOLD),
            );
            walkPhase.current += delta * sneakFreq * sneakSpeedFact;
            const t = walkPhase.current;

            // 1. Low crouched stealth posture with subtle careful tip-toe lift (no bouncy hop)
            const tiptoeLift = Math.pow(Math.abs(Math.sin(t)), 1.6);
            bobY = tiptoeLift * 0.1 - 0.14;

            // 2. Noticeable crouched squash while sneaking
            moveSquash = 0.17 + (1 - tiptoeLift) * 0.04;

            // 3. Deliberate, exaggerated slow tip-toe side sway
            targetRotZ = Math.sin(t) * 0.18;

            // 4. Careful weight transfer side-to-side
            const sideShift = Math.sin(t) * 0.12;
            if (modelGroup.current) {
              modelGroup.current.position.x = THREE.MathUtils.lerp(
                modelGroup.current.position.x,
                sideShift,
                delta * 12,
              );
            }

            // 5. Sneaky forward hunch while keeping gaze mostly forward with subtle alert sweep
            const alertScanYaw = Math.sin(time * 1.15) * 0.14;
            const alertScanPitch = Math.cos(time * 1.4) * 0.04;
            targetRotX = 0.28;
            targetHeadRotX = -0.22 + alertScanPitch;

            // 6. Sneaky shoulder twist with forward-focused head
            targetRotY = Math.sin(t) * 0.14;
            headRotYTarget = -targetRotY * 0.85 + alertScanYaw;

            // 7. Minimal head bob (steady stealth gaze)
            headBobLag = bobY * 0.1;
          } else {
            // --- GROUND WALK/RUN ANIMATION (Enhanced) ---
            const freq = isRunning ? 16 : 10;
            walkPhase.current += delta * freq * speedFact;
            const t = walkPhase.current;

            // 1. Vertical hop with anticipation dip
            const rawDip = Math.pow(Math.abs(Math.cos(t)), 3);
            const anticipationDip = Math.pow(Math.abs(Math.sin(t)), 5) * (isRunning ? 0.08 : 0.04);
            bobY = (1 - rawDip) * (isRunning ? 0.45 : 0.35) - anticipationDip;

            // 2. Landing squash (more pronounced when running)
            moveSquash = rawDip * (isRunning ? 0.07 : 0.04);

            // 3. Waddle sway (more exaggerated when running)
            targetRotZ = Math.sin(t) * (isRunning ? 0.16 : 0.12);

            // 4. Side shift for weight transfer (wider for run)
            const sideShift = Math.sin(t) * (isRunning ? 0.16 : 0.1);
            if (modelGroup.current) {
              modelGroup.current.position.x = THREE.MathUtils.lerp(
                modelGroup.current.position.x,
                sideShift,
                delta * 18,
              );
            }

            // 5. Forward lean (running leans more)
            targetRotX = (isRunning ? 0.18 : 0.05) * speedFact;

            // 6. Horizontal wiggle
            targetRotY = Math.sin(t) * (isRunning ? 0.1 : 0.07);

            // 7. Head counter-sway (more independent)
            headRotYTarget = -targetRotY * 1.4;

            // 8. Head vertical lag (head bounces less than body)
            headBobLag = bobY * 0.2; // head absorbs 20% of the bob

            // 9. Body Z-stretch when running (elongated in movement direction)
            if (isRunning) {
              targetZOffset = 0.08 * speedFact; // subtle forward shift
            }
          }

          rotLerpSpeed = delta * 22;
        } else if (
          isGrounded &&
          isNearLadder &&
          !isMoving &&
          !isClimbing &&
          !isLadderSliding &&
          !isLadderHanging &&
          !isLadderMounting
        ) {
          // --- NEAR LADDER: STAND STILL AND LOOK AT LADDER ---
          const time = state.clock.getElapsedTime();
          idleTimer.current += delta;

          // Breathing while looking up
          idleBobY = Math.sin(time * 2) * 0.05;

          // Look at the ladder (conditional: look down if on roof, slightly up if on ground)
          const isOnRoof = groupRef.current && groupRef.current.position.y > 3.0;
          if (isOnRoof) {
            targetHeadRotX = 0.45; // Looking down
          } else {
            targetHeadRotX = -0.18; // Slightly upward towards top
          }

          // Calculate relative angle to look at the ladder
          if (groupRef.current) {
            const currentBodyRotY = groupRef.current.rotation.y % (Math.PI * 2);

            // On roof, we need to look in the opposite direction of faceAngle (faceAngle points INTO the wall)
            let targetAngle = ladderFaceAngle;
            if (isOnRoof) {
              targetAngle += Math.PI;
            }

            // Calculate relative angle to look at the ladder (Target - Current)
            const diff = Math.atan2(
              Math.sin(targetAngle - currentBodyRotY),
              Math.cos(targetAngle - currentBodyRotY),
            );

            // Permitir rotação mais ampla para olhar para a escada
            headRotYTarget = THREE.MathUtils.clamp(diff, -1.8, 1.8);
          }

          rotLerpSpeed = delta * 12;
        } else if (isLadderSliding) {
          // --- LADDER SLIDE DOWN ANIMATION ---
          // Straight rigid slide, facing the wall, subtle vibration from friction
          const slideTime = state.clock.getElapsedTime();

          // Corpo fica reto na descida
          targetRotX = 0;

          // Subtle vibration from friction against ladder rails
          const vibFreq = 25;
          const vibAmp = 0.015;
          targetRotZ = Math.sin(slideTime * vibFreq) * vibAmp;
          targetRotY = Math.sin(slideTime * vibFreq * 0.7) * vibAmp * 0.5;

          // Sem encolher (esticado)
          moveSquash = -0.02;

          // Afastar um pouco da parede para não fundir a cabeça
          targetZOffset = -0.25;

          // Head looks down during descent (increased for better visibility)
          targetHeadRotX = 0.5;

          // No bob — straight slide
          bobY = 0;

          rotLerpSpeed = delta * 20;
        } else if (isClimbing && !isGrounded) {
          // --- CLIMBING ANIMATION (Upward/Hanging) ---
          const freq = 14;
          // Only advance the climb animation if actually moving (not just hanging)
          if (!isLadderHanging) {
            walkPhase.current += delta * freq;
          }
          const t = walkPhase.current;

          // Asymmetric pull-up: sharp up, smooth settle
          const pullCycle = Math.sin(t);
          const sharpPull = pullCycle > 0 ? Math.pow(pullCycle, 0.6) : -Math.pow(-pullCycle, 2);

          // Wiggle with asymmetric weight shift
          targetRotZ = sharpPull * 0.18;

          // Body straight, not leaning back
          targetRotX = 0;

          // Stretched and elongated, less squash on pull
          moveSquash = -0.05;

          // Pull away from wall for head room
          targetZOffset = -0.3;

          // Vertical bob with sharp pull up
          const pullBob = pullCycle > 0 ? pullCycle * 0.15 : pullCycle * 0.05;
          bobY = pullBob;

          if (isLadderMounting) {
            // MOUNTING TRANSITION — Enhanced with multi-phase animation
            const mountTime = state.clock.getElapsedTime();

            // Phase 1: Lean and reach over the edge
            targetRotX = -0.55; // Deep forward lean over the ledge
            targetHeadRotX = 0.6; // Look down at the ladder

            // Progressive committed weight shift
            moveSquash = 0.25;
            targetRotZ = Math.sin(mountTime * 12) * 0.04; // Effort wobble

            // Move body over the edge
            targetZOffset = 0.3;

            // Dip down as weight transfers
            bobY = -0.25;

            // Urgency twitch
            headRotYTarget = Math.sin(mountTime * 15) * 0.03;
          } else if (isLadderHanging) {
            idleTimer.current += delta;
            const time = state.clock.getElapsedTime();

            // Randomly trigger looking around
            if (idleTimer.current > 1.5 + Math.random() * 2.0) {
              const roll = Math.random();
              if (roll < 0.5)
                idleState.current = 1; // Look around
              else idleState.current = 0; // Just hang and look up
              idleTimer.current = 0;
              if (idleState.current === 1) idleTargetRotY.current = (Math.random() - 0.5) * 1.8;
            }

            if (idleState.current === 1) {
              // Eased look around animation
              const tp = Math.min(idleTimer.current / 0.8, 1);
              const eased = tp < 0.5 ? 2 * tp * tp : 1 - Math.pow(-2 * tp + 2, 2) / 2;
              const returnPhase = Math.max(0, (idleTimer.current - 1.5) / 0.8);
              const returnEased = returnPhase < 1 ? returnPhase * returnPhase : 1;
              const lookAmount = eased * (1 - returnEased);

              headRotYTarget = idleTargetRotY.current * lookAmount;
              // Lower head while looking around
              targetHeadRotX = -0.5 + lookAmount * 0.6;
            } else {
              targetHeadRotX = -0.5; // Look up intensely
              headRotYTarget = 0;
            }

            // Subtle breathing and sway while hanging
            bobY += Math.sin(time * 2.5) * 0.02;
            targetRotZ += Math.sin(time * 0.5) * 0.01;
          } else {
            // Moving on ladder: look up intensely
            targetHeadRotX = -0.5;
            headRotYTarget = 0;
          }

          rotLerpSpeed = delta * 20;
        } else if (isWallClimbing && !isGrounded) {
          // --- WALL CLIMB / MANTLE ANIMATION ---
          // Multi-phase: reach up → pull / scramble → heave over
          wallClimbAnimTime.current += delta;
          wasWallClimbing.current = true;
          const t = wallClimbAnimTime.current;
          const progress = wallClimbProgress;

          // Phase 1: REACH (0-30%) — arms up, lean into wall, stretched tall
          if (progress < 0.3) {
            const phaseP = progress / 0.3;
            const eased = Math.sin(phaseP * Math.PI * 0.5); // ease-out

            // Lean into the wall aggressively
            targetRotX = 0.35 * eased;
            // Arms reaching up — indicated by stretching tall
            moveSquash = -0.15 * eased; // negative = stretch
            // Head looks up at the ledge
            targetHeadRotX = -0.4 * eased;
            // Slight urgency wobble
            targetRotZ = Math.sin(t * 18) * 0.03 * eased;
            // Bob up as reaching
            bobY = 0.1 * eased;
          }
          // Phase 2: PULL (30-70%) — heaving body up, scrambling against wall
          else if (progress < 0.7) {
            const phaseP = (progress - 0.3) / 0.4;
            const pullEased = Math.sin(phaseP * Math.PI); // bell curve

            // Sharp alternating pull motions
            const scrambCycle = Math.sin(t * 22);
            targetRotZ = scrambCycle * 0.22 * (1 - phaseP * 0.5);

            // Body tilts forward as pulling over edge
            targetRotX = 0.35 - phaseP * 0.55;

            // Squash/stretch with each pull
            moveSquash = -0.1 + pullEased * 0.2;

            // Violent effort bob
            bobY = 0.15 + Math.sin(t * 16) * 0.08 * (1 - phaseP);

            // Head alternates looking up and at wall
            targetHeadRotX = -0.3 + scrambCycle * 0.15;

            // Slight forward surge
            targetZOffset = 0.15 * pullEased;
          }
          // Phase 3: HEAVE OVER (70-100%) — body crests the ledge
          else {
            const phaseP = (progress - 0.7) / 0.3;
            const eased = 1 - Math.pow(1 - phaseP, 2); // ease-out

            // Body pivots over the ledge
            targetRotX = -0.2 + eased * 0.3;
            targetPivotY = 0.3 * (1 - eased);

            // Final stretch
            moveSquash = 0.1 * (1 - eased);

            // Head looks forward/down as cresting
            targetHeadRotX = 0.15 * eased;

            // Settle wobble
            targetRotZ = Math.sin(t * 8) * 0.04 * (1 - eased);

            bobY = 0.1 * (1 - eased);
            targetZOffset = 0.15 * (1 - eased);
          }

          rotLerpSpeed = delta * 25;
        } else {
          // Reset wall climbing animation when not climbing
          if (wasWallClimbing.current) {
            wasWallClimbing.current = false;
            wallClimbRecoveryTimer.current = 0.25;
            wallClimbAnimTime.current = 0;
            wallClimbPhase.current = 0;
          }
          if (modelGroup.current) {
            modelGroup.current.position.x = THREE.MathUtils.lerp(
              modelGroup.current.position.x,
              0,
              delta * 12,
            );
          }
          walkPhase.current = THREE.MathUtils.lerp(walkPhase.current, 0, delta * 6);
        }

        // --- WATER EXIT SHAKE-OFF OVERLAY (Enhanced) ---
        if (waterExitTimer.current > 0 && !stunned && !isRolling) {
          const WATER_EXIT_DURATION = 3.0;
          const progress = 1.0 - waterExitTimer.current / WATER_EXIT_DURATION;

          // Phase 1: Rapid dog-shake (0-60%)
          if (progress < 0.6) {
            const shakeP = progress / 0.6;
            const shakeDecay = Math.pow(1.0 - shakeP, 1.5);
            const shakeFreq = 22; // faster shake
            const shakeAmp = 0.18 * shakeDecay;

            targetRotZ += Math.sin(shakeP * shakeFreq) * shakeAmp;
            targetRotY += Math.sin(shakeP * shakeFreq * 1.3) * shakeAmp * 0.4;

            // Head shakes faster and wider than body
            headRotYTarget += Math.sin(shakeP * shakeFreq * 1.6) * shakeAmp * 0.8;

            // Squash/stretch during shake
            moveSquash += Math.abs(Math.sin(shakeP * shakeFreq)) * 0.04 * shakeDecay;
          }

          // Phase 2: Settle with body rise (60-100%)
          if (progress >= 0.5 && progress < 0.85) {
            const riseP = (progress - 0.5) / 0.35;
            bobY += Math.sin(riseP * Math.PI) * 0.2;
          }

          // Phase 3: Final gentle wobble
          if (progress >= 0.7) {
            const settleP = (progress - 0.7) / 0.3;
            const settleDecay = 1 - settleP;
            targetRotZ += Math.sin(settleP * 8) * 0.03 * settleDecay;
          }
        }

        // Combine Squash components
        let totalSquash = baseCrouch + landingSquash + moveSquash + hideSquash;

        if (isStumbling) {
          totalSquash = 0.4;
        } else if (isLyingDownAnim) {
          // Bounce on impact when first lying down
          if (!wasStunned.current) {
            stunLandBounce.current = 1.0;
            wasStunned.current = true;
          }
          if (stunLandBounce.current > 0) {
            stunLandBounce.current = Math.max(0, stunLandBounce.current - delta * 3);
            const bounceP = stunLandBounce.current;
            totalSquash = 0.4 + Math.abs(Math.sin(bounceP * Math.PI * 2.5)) * 0.15 * bounceP;
          } else {
            totalSquash = 0.4;
          }
        } else if (isGettingUp) {
          // Effortful get-up with overshoot
          const progress = 1 - stunTimeLeft / GET_UP_DURATION;
          // Overshoot curve: goes past target then settles
          const overshoot = Math.sin(progress * Math.PI) + Math.sin(progress * Math.PI * 2) * 0.15;
          totalSquash = overshoot * 0.45;
        } else if (isRolling) {
          const timer = rollTimerRef?.current || 0;
          const duration = 0.6;
          const p = THREE.MathUtils.clamp(1 - timer / duration, 0, 1);
          const bellCurve = Math.sin(p * Math.PI);
          totalSquash = 0.15 + bellCurve * 0.35;
        } else if (isClimbing) {
          totalSquash = 0.25 + moveSquash;
        } else if (isLadderSliding) {
          totalSquash = 0.12 + moveSquash;
        } else if (isWallClimbing) {
          // Wall climbing uses moveSquash set by the wall climb animation phases
          totalSquash = moveSquash;
        }

        // Reset stun tracking
        if (!stunned) {
          wasStunned.current = false;
          stunLandBounce.current = 0;
        }

        const BODY_HEIGHT = 2.4;
        const HEAD_SIZE = 1.6;

        let targetScaleY = (1.0 - totalSquash) * breathingScale;
        let targetScaleXZ = 1.0 + totalSquash * 0.5;

        let standardBodyY = BODY_HEIGHT / 2 - totalSquash * 0.5;
        let standardHeadY = BODY_HEIGHT + HEAD_SIZE / 2 - totalSquash * 1.5;

        if (propCrouch > 0.001) {
          const propBreath = Math.sin(time * 2.4) * 0.014 * propCrouch;
          targetScaleY = THREE.MathUtils.lerp(
            targetScaleY,
            HIDE_PROP_CROUCH_BODY_SCALE_Y + propBreath,
            propCrouch,
          );
          targetScaleXZ = THREE.MathUtils.lerp(targetScaleXZ, 1.0, propCrouch);
          standardBodyY = THREE.MathUtils.lerp(
            standardBodyY,
            HIDE_PROP_CROUCH_BODY_LOCAL_Y,
            propCrouch,
          );
          standardHeadY = THREE.MathUtils.lerp(
            standardHeadY,
            HIDE_PROP_CROUCH_HEAD_LOCAL_Y + propBreath * 1.1,
            propCrouch,
          );
        }

        // --- ROTATION & PIVOT LOGIC ---
        let applyRoll = false;

        // Roll Recovery (elastic bounce after roll ends)
        if (wasRolling.current && !isRolling) {
          rollRecoveryTimer.current = ROLL_RECOVERY_DURATION;
          wasRolling.current = false;
        }
        if (isRolling) {
          wasRolling.current = true;
        }
        if (rollRecoveryTimer.current > 0) {
          rollRecoveryTimer.current -= delta;
          if (rollRecoveryTimer.current < 0) rollRecoveryTimer.current = 0;
        }

        if (stunned) {
          if (isStumbling) {
            targetRotX = Math.PI / 4;
            // Side-to-side stumble sway
            targetRotZ += Math.sin(time * 12) * 0.15;
            targetPivotY = 0;
            rotLerpSpeed = delta * 15;
          } else if (isLyingDownAnim) {
            targetRotX = Math.PI / 2;
            targetPivotY = 0.1;
            targetZOffset = -0.6; // Pull back to avoid clipping into walls
            // Subtle breathing while lying down
            targetRotZ += Math.sin(time * 2) * 0.02;
            rotLerpSpeed = delta * 10;
            // Head droops forward
            targetHeadRotX = 0.2;
          } else if (isGettingUp) {
            // Effortful get-up: slight overshoot past vertical
            const progress = 1 - stunTimeLeft / GET_UP_DURATION;
            const eased = 1 - Math.pow(1 - progress, 3); // easeOutCubic
            // Overshoot: go slightly past 0 then come back
            const overshootAngle =
              eased > 0.8 ? Math.sin(((eased - 0.8) / 0.2) * Math.PI) * -0.08 : 0;
            targetRotX = THREE.MathUtils.lerp(Math.PI / 2, 0, eased) + overshootAngle;
            targetPivotY = THREE.MathUtils.lerp(0.1, 0, eased);
            // Wobble during get-up
            targetRotZ += Math.sin(time * 8) * 0.04 * (1 - eased);
            rotLerpSpeed = delta * 5;
          }
        } else if (isRolling) {
          applyRoll = true;
          const timer = rollTimerRef?.current || 0;
          const duration = 0.6;
          const progress = THREE.MathUtils.clamp(1 - timer / duration, 0, 1);

          const eased =
            progress < 0.5
              ? 4 * progress * progress * progress
              : 1 - Math.pow(-2 * progress + 2, 3) / 2;

          targetRotX = eased * Math.PI * 2;

          const arcHeight = Math.sin(progress * Math.PI);
          targetPivotY = 0.4 + arcHeight * 0.6;

          targetRotZ += Math.sin(progress * Math.PI * 3) * 0.08;
        } else if (rollRecoveryTimer.current > 0 && !stunned) {
          const rp = 1 - rollRecoveryTimer.current / ROLL_RECOVERY_DURATION;
          const springFreq = 12;
          const damping = Math.exp(-rp * 4);
          const oscillation = Math.sin(rp * springFreq) * damping;
          targetRotX = oscillation * 0.25;
          targetRotZ += oscillation * 0.06;
          bobY += Math.abs(oscillation) * 0.15;
          rotLerpSpeed = delta * 30;
        } else if (wallClimbRecoveryTimer.current > 0 && !stunned && !isWallClimbing) {
          // Wall climb recovery: staggered landing after mantling a ledge
          wallClimbRecoveryTimer.current -= delta;
          if (wallClimbRecoveryTimer.current < 0) wallClimbRecoveryTimer.current = 0;
          const rp = 1 - wallClimbRecoveryTimer.current / 0.25;
          const springFreq = 10;
          const damping = Math.exp(-rp * 5);
          const oscillation = Math.sin(rp * springFreq) * damping;
          // Forward tilt then spring back
          targetRotX = oscillation * 0.18;
          targetRotZ += Math.sin(rp * springFreq * 1.3) * 0.04 * damping;
          bobY += Math.abs(oscillation) * 0.1;
          // Head snaps forward then settles
          targetHeadRotX = oscillation * 0.1;
          rotLerpSpeed = delta * 25;
        } else if (isCharging) {
          // Head looks up in anticipation of jump
          targetHeadRotX = -0.12;
        }

        if (isInHideProp || propCrouch > 0.001) {
          targetRotX = THREE.MathUtils.lerp(
            targetRotX,
            hidePropTiltX,
            isInHideProp ? 1 : propCrouch,
          );
          bobY = THREE.MathUtils.lerp(bobY, 0, propCrouch);
          targetHeadRotX = THREE.MathUtils.lerp(targetHeadRotX, 0.14, propCrouch);
          if (propCrouch > 0.85 && isInHideProp) {
            headRotYTarget += Math.sin(time * 1.15) * 0.14;
          }
        }

        // Apply Lerps (clamped to <= 1 so frame spikes never overshoot)
        const clampedRotLerp = Math.min(1, rotLerpSpeed);
        const squashLerpSpeed = Math.min(1, delta * 20);

        // Floating Animation (Water) - dual-frequency for organic feel
        let floatingY = 0;
        let floatingRotX = 0;
        let floatingRotZ = 0;
        if (currentSurface === 1 && isGrounded && !isMoving && !isRolling && !stunned) {
          // Primary wave + secondary harmonic for natural ocean feel
          floatingY = Math.sin(time * 1.8) * 0.09 + Math.sin(time * 2.9 + 1.5) * 0.04;
          floatingRotZ = Math.sin(time * 1.2) * 0.018 + Math.sin(time * 2.1 + 0.7) * 0.008;
          floatingRotX = Math.sin(time * 1.5 + 1.0) * 0.012 + Math.sin(time * 2.4 + 2.0) * 0.006;
          // Gentle head independent sway while floating
          headRotYTarget += Math.sin(time * 0.7) * 0.04;
        }

        // Automatic low-obstacle vault / step-up animation (fences, curbs, low ruins)
        let vaultYOffset = 0;
        let vaultRotX = 0;
        let vaultRotZ = 0;
        let vaultScaleY = 1.0;
        if (groupRef.current) {
          const curWorldY = groupRef.current.position.y;
          if (prevWorldYRef.current !== null) {
            const dyStep = curWorldY - prevWorldYRef.current;
            if (
              dyStep > 0.35 &&
              dyStep <= 2.1 &&
              isGrounded &&
              !isClimbing &&
              !isWallClimbing &&
              !isLadderMounting &&
              !isRolling &&
              !stunned &&
              !isInHideProp &&
              propCrouch <= 0.01
            ) {
              vaultAnimTimerRef.current = 0.28;
              vaultStartOffsetRef.current = -Math.min(dyStep, 1.85);
            }
          }
          prevWorldYRef.current = curWorldY;

          if (vaultAnimTimerRef.current > 0) {
            vaultAnimTimerRef.current = Math.max(0, vaultAnimTimerRef.current - delta);
            const p = 1 - vaultAnimTimerRef.current / 0.28;
            const arc = Math.sin(p * Math.PI);
            vaultYOffset = vaultStartOffsetRef.current * (1 - p) * (1 - p) + arc * 0.42;
            vaultRotX = arc * 0.42;
            vaultRotZ = arc * 0.18;
            vaultScaleY = 1.0 + arc * 0.16;
          }
        }

        // Apply Container Rotation and Position
        if (modelGroup.current) {
          if (applyRoll) {
            modelGroup.current.rotation.x = targetRotX;
            baseRotX.current = targetRotX;
            baseYRef.current = THREE.MathUtils.lerp(
              baseYRef.current,
              targetPivotY,
              squashLerpSpeed,
            );
          } else {
            if (baseRotX.current > Math.PI) baseRotX.current -= Math.PI * 2;
            baseRotX.current = THREE.MathUtils.lerp(baseRotX.current, targetRotX, clampedRotLerp);
            baseRotZ.current = THREE.MathUtils.lerp(baseRotZ.current, targetRotZ, clampedRotLerp);
            baseRotYModel.current = THREE.MathUtils.lerp(
              baseRotYModel.current,
              targetRotY,
              clampedRotLerp,
            );
            modelGroup.current.rotation.x = baseRotX.current + floatingRotX + vaultRotX;
            modelGroup.current.rotation.z = baseRotZ.current + floatingRotZ + vaultRotZ;
            modelGroup.current.rotation.y = baseRotYModel.current;
            baseYRef.current = THREE.MathUtils.lerp(baseYRef.current, targetPivotY, clampedRotLerp);
          }

          modelGroup.current.position.y = baseYRef.current + bobY + floatingY + vaultYOffset;
          const propTuckXZ = THREE.MathUtils.lerp(1.0, HIDE_PROP_CROUCH_TUCK_XZ, propCrouch);
          modelGroup.current.scale.set(
            (1.0 / Math.sqrt(vaultScaleY)) * propTuckXZ,
            vaultScaleY,
            (1.0 / Math.sqrt(vaultScaleY)) * propTuckXZ,
          );
          modelGroup.current.position.z = THREE.MathUtils.lerp(
            modelGroup.current.position.z,
            targetZOffset,
            Math.min(1, delta * 15),
          );
        }

        // 2. Update Internal Parts
        const targetHeadLocalY = standardHeadY - targetPivotY;
        const targetBodyLocalY = standardBodyY - targetPivotY;

        if (bodyMesh.current) {
          bodyMesh.current.scale.y = THREE.MathUtils.lerp(
            bodyMesh.current.scale.y,
            targetScaleY,
            squashLerpSpeed,
          );
          bodyMesh.current.scale.x = THREE.MathUtils.lerp(
            bodyMesh.current.scale.x,
            targetScaleXZ,
            squashLerpSpeed,
          );
          bodyMesh.current.scale.z = THREE.MathUtils.lerp(
            bodyMesh.current.scale.z,
            targetScaleXZ,
            squashLerpSpeed,
          );
          bodyMesh.current.position.y = THREE.MathUtils.lerp(
            bodyMesh.current.position.y,
            targetBodyLocalY,
            squashLerpSpeed,
          );
        }

        // Look-At Target override (when spotting the other character in close proximity)
        if (lookAtPosRef?.current && groupRef.current) {
          const charWorldPos = groupRef.current.position;
          const toTargetX = lookAtPosRef.current.x - charWorldPos.x;
          const toTargetZ = lookAtPosRef.current.z - charWorldPos.z;
          const toTargetY = lookAtPosRef.current.y - charWorldPos.y;
          const distToTarget = Math.hypot(toTargetX, toTargetZ);

          // Only look directly at the other character when within close proximity (<= 14.0m)
          if (distToTarget <= 14.0 && distToTarget > 0.01) {
            const bodyYaw = groupRef.current.rotation.y;
            const worldAngle = Math.atan2(toTargetX, toTargetZ);
            const targetHeadYaw = Math.atan2(
              Math.sin(worldAngle - bodyYaw),
              Math.cos(worldAngle - bodyYaw),
            );

            const MAX_HEAD_YAW = Math.PI / 3; // 60 degrees
            const MAX_HEAD_PITCH = Math.PI / 6; // 30 degrees
            if (distToTarget <= 0.35 && toTargetY < -0.4) {
              // Target is directly below (e.g. falling straight down): look down immediately
              targetHeadRotX = MAX_HEAD_PITCH;
            } else if (Math.abs(targetHeadYaw) < Math.PI / 2) {
              headRotYTarget = THREE.MathUtils.clamp(targetHeadYaw, -MAX_HEAD_YAW, MAX_HEAD_YAW);

              if (distToTarget > 0.05) {
                const targetHeadPitch = -Math.atan2(toTargetY, distToTarget);
                targetHeadRotX = THREE.MathUtils.clamp(
                  targetHeadPitch,
                  -MAX_HEAD_PITCH,
                  MAX_HEAD_PITCH,
                );
              }
            }
          }
        }

        const headYawLerp = Math.min(1, delta * 5.2);
        if (headMesh.current) {
          // Head position with vertical lag compensation
          const headTargetY = targetHeadLocalY - headBobLag;
          headMesh.current.position.y = THREE.MathUtils.lerp(
            headMesh.current.position.y,
            headTargetY,
            squashLerpSpeed,
          );
          // Head independent rotation (Y = look direction, X = tilt)
          headMesh.current.rotation.y = THREE.MathUtils.lerp(
            headMesh.current.rotation.y,
            headRotYTarget,
            headYawLerp,
          );
          headRotX.current = THREE.MathUtils.lerp(
            headRotX.current,
            targetHeadRotX,
            Math.min(1, delta * 5.5),
          );
          headMesh.current.rotation.x = headRotX.current;
          // Head squash compensation (stays rounder when body squishes)
          const headSquashComp = THREE.MathUtils.lerp(
            1.0 + totalSquash * 0.12,
            HIDE_PROP_CROUCH_HEAD_SCALE_Y,
            propCrouch,
          );
          headScaleY.current = THREE.MathUtils.lerp(
            headScaleY.current,
            headSquashComp,
            Math.min(1, delta * 15),
          );
          headMesh.current.scale.y = headScaleY.current;
        }
        if (eyesMesh.current) {
          const eyeTargetY =
            targetHeadLocalY + THREE.MathUtils.lerp(0.1, 0.06, propCrouch) - headBobLag;
          eyesMesh.current.position.y = THREE.MathUtils.lerp(
            eyesMesh.current.position.y,
            eyeTargetY,
            squashLerpSpeed,
          );
          // Sync Eyes Rotation with Head
          eyesMesh.current.rotation.y = THREE.MathUtils.lerp(
            eyesMesh.current.rotation.y,
            headRotYTarget,
            headYawLerp,
          );
          eyesMesh.current.rotation.x = headRotX.current;
          // Eye blink: scale Y of the eyes group
          eyesMesh.current.scale.y = THREE.MathUtils.lerp(
            eyesMesh.current.scale.y,
            eyeBlinkScale,
            Math.min(1, delta * 40),
          );
        }

        // Round Outcome Emotes: Winner celebrates (joyful hops), Loser cries (slumped sobbing + teardrops)
        const outcome = vs.roundOutcome ?? null;
        const tEmote = state.clock.elapsedTime;
        if (outcome === 'celebrate' && modelGroup.current) {
          const hopPhase = tEmote * 8.0;
          const hop = Math.abs(Math.sin(hopPhase));
          modelGroup.current.position.y += hop * 0.55;
          modelGroup.current.rotation.z = Math.sin(hopPhase * 0.5) * 0.2;
          modelGroup.current.rotation.x = -0.08 * hop;
          const stretch = 1.0 + (hop - 0.35) * 0.22;
          const squashXZ = 1.0 / Math.sqrt(Math.max(0.6, stretch));
          modelGroup.current.scale.set(squashXZ, stretch, squashXZ);
          if (headMesh.current) {
            headMesh.current.rotation.x = -0.22;
            headMesh.current.rotation.y = Math.sin(tEmote * 5.0) * 0.22;
          }
          if (eyesMesh.current) {
            eyesMesh.current.rotation.x = -0.22;
            eyesMesh.current.rotation.y = Math.sin(tEmote * 5.0) * 0.22;
          }
        } else if (outcome === 'cry' && modelGroup.current) {
          const sob = Math.sin(tEmote * 11.0);
          modelGroup.current.position.y -= 0.14;
          modelGroup.current.rotation.x = 0.22 + sob * 0.05;
          modelGroup.current.rotation.z = Math.sin(tEmote * 4.5) * 0.08;
          modelGroup.current.scale.set(1.06, 0.88 + sob * 0.035, 1.06);
          const headShake = Math.sin(tEmote * 5.2) * 0.26;
          if (headMesh.current) {
            headMesh.current.rotation.x = 0.42;
            headMesh.current.rotation.y = headShake;
          }
          if (eyesMesh.current) {
            eyesMesh.current.rotation.x = 0.42;
            eyesMesh.current.rotation.y = headShake;
            eyesMesh.current.scale.y = 0.45;
          }
        }

        // Animated cyan teardrops streaming down from the eyes when crying
        if (tearLeftRef.current && tearRightRef.current) {
          const isCrying = outcome === 'cry';
          tearLeftRef.current.visible = isCrying;
          tearRightRef.current.visible = isCrying;
          if (isCrying) {
            const dropL = (tEmote * 2.2) % 1;
            const dropR = (tEmote * 2.2 + 0.5) % 1;
            tearLeftRef.current.position.set(-0.36, -0.16 - dropL * 0.48, 0.76);
            tearRightRef.current.position.set(0.36, -0.16 - dropR * 0.48, 0.76);
            const sL = 1.0 - dropL * 0.45;
            const sR = 1.0 - dropR * 0.45;
            tearLeftRef.current.scale.set(sL, sL * 1.4, sL);
            tearRightRef.current.scale.set(sR, sR * 1.4, sR);
          }
        }

        if (lastStunColorState.current !== stunned) {
          lastStunColorState.current = stunned;
          if (headMesh.current) {
            const hMat = headMesh.current.material as THREE.MeshStandardMaterial;
            if (hMat) hMat.color.copy(stunned ? STUN_HEAD_COLOR : headColorObj);
          }
          if (bodyMesh.current) {
            const bMat = bodyMesh.current.material as THREE.MeshStandardMaterial;
            if (bMat) bMat.color.copy(stunned ? STUN_BODY_COLOR : bodyColorObj);
          }
        }

        // --- Airborne stretch/fall flail, running turn banking, cushion bounce, caught ---
        if (modelGroup.current && !outcome) {
          // Running turn banking
          if (groupRef.current) {
            const curYaw = groupRef.current.rotation.y;
            if (prevGroupRotYRef.current !== null && delta > 0.0001) {
              const dyaw = Math.atan2(
                Math.sin(curYaw - prevGroupRotYRef.current),
                Math.cos(curYaw - prevGroupRotYRef.current),
              );
              const targetBank =
                isGrounded && isMoving && moveSpeed > 3 && !isRolling && !stunned
                  ? THREE.MathUtils.clamp(-dyaw * 2.2, -0.22, 0.22)
                  : 0;
              turnBankRef.current = THREE.MathUtils.lerp(
                turnBankRef.current,
                targetBank,
                Math.min(1, delta * 12),
              );
            }
            prevGroupRotYRef.current = curYaw;
          }
          if (!applyRoll) {
            modelGroup.current.rotation.z += turnBankRef.current;
          }

          // Airborne stretch on jump up / fall flail on long fall
          if (!isGrounded && !isClimbing && !isWallClimbing && !isRolling && !stunned && !isLadderSliding && !isLadderHanging) {
            if (velY > 1.5) {
              const stretch = 1.0 + Math.min(0.14, (velY - 1.5) * 0.015);
              const inv = 1.0 / Math.sqrt(stretch);
              modelGroup.current.scale.x *= inv;
              modelGroup.current.scale.y *= stretch;
              modelGroup.current.scale.z *= inv;
            } else if (velY < -4.0 || fallDistance > 2.0) {
              const flailAmp = Math.min(0.24, Math.max(0.08, Math.abs(velY) * 0.016));
              modelGroup.current.rotation.z += Math.sin(time * 22.0) * flailAmp;
              modelGroup.current.rotation.x += Math.cos(time * 18.0) * (flailAmp * 0.5);
              if (headMesh.current) headMesh.current.rotation.x = Math.max(headMesh.current.rotation.x, 0.35);
            }
          }

          // Cushion bounce spring
          if (isCushionBouncing) {
            cushionBounceTimerRef.current = 0.38;
          }
          if (cushionBounceTimerRef.current > 0) {
            cushionBounceTimerRef.current = Math.max(0, cushionBounceTimerRef.current - delta);
            const p = 1.0 - cushionBounceTimerRef.current / 0.38;
            const spring = Math.sin(p * Math.PI * 3.0) * Math.exp(-p * 3.5) * 0.28;
            const cy = Math.max(0.65, 1.0 + spring);
            const cxz = 1.0 / Math.sqrt(cy);
            modelGroup.current.scale.x *= cxz;
            modelGroup.current.scale.y *= cy;
            modelGroup.current.scale.z *= cxz;
          }

          // Caught squash-spin-shrink animation
          if (isCaught) {
            caughtAnimRef.current = Math.min(1.0, caughtAnimRef.current + delta / 0.45);
            const cp = caughtAnimRef.current;
            const s = Math.max(0.001, 1.0 - cp * cp);
            modelGroup.current.rotation.y += cp * Math.PI * 6.0;
            modelGroup.current.scale.set(s * (1 + Math.sin(cp * Math.PI) * 0.25), s * 0.85, s * (1 + Math.sin(cp * Math.PI) * 0.25));
          } else if (caughtAnimRef.current > 0) {
            caughtAnimRef.current = 0;
          }
        }

        // --- Powerup Visual Auras ---
        const hasSpeed = (activePowerups?.speed ?? 0) > 0.01;
        const hasJump = (activePowerups?.jump ?? 0) > 0.01;
        const hasInvis = (activePowerups?.invisibility ?? 0) > 0.01;
        const hasRadar = (activePowerups?.radar ?? 0) > 0.01;
        const hasShield = (activePowerups?.shield ?? 0) > 0.01;

        if (speedAuraRef.current) {
          speedAuraRef.current.visible = hasSpeed;
          if (hasSpeed) {
            speedAuraRef.current.rotation.y = time * 9.0;
            const sp = 0.95 + Math.sin(time * 16.0) * 0.1;
            speedAuraRef.current.scale.set(sp, 1, sp);
          }
        }
        if (jumpAuraRef.current) {
          jumpAuraRef.current.visible = hasJump;
          if (hasJump) {
            const jp = (time * 2.2) % 1;
            jumpAuraRef.current.position.y = 0.15 + jp * 0.9;
            const js = 0.85 + jp * 0.45;
            jumpAuraRef.current.scale.set(js, 1, js);
          }
        }
        if (radarAuraRef.current) {
          radarAuraRef.current.visible = hasRadar;
          if (hasRadar) {
            const rp = (time * 0.85) % 1;
            const rs = 0.8 + rp * 4.5;
            radarAuraRef.current.scale.set(rs, 1, rs);
            const rMat = radarAuraRef.current.material as THREE.MeshBasicMaterial;
            if (rMat) rMat.opacity = Math.max(0, (1.0 - rp) * 0.65);
          }
        }
        if (shieldOrbitRef.current) {
          shieldOrbitRef.current.visible = hasShield;
          if (hasShield) {
            shieldOrbitRef.current.rotation.y = time * 2.8;
            shieldOrbitRef.current.position.y = 1.65 + Math.sin(time * 4.0) * 0.15;
          }
        }

        // Invisibility ghost transparency with clean restore
        const nextGhostKey = hasInvis ? `on:${(ghostAlpha ?? 0.28).toFixed(2)}` : 'off';
        if (nextGhostKey !== lastGhostKeyRef.current && modelGroup.current) {
          lastGhostKeyRef.current = nextGhostKey;
          const saved = originalMatStatesRef.current;
          const targetAlpha = ghostAlpha ?? 0.28;
          modelGroup.current.traverse((obj) => {
            if (
              obj === xrayHeadRef.current ||
              obj === xrayBodyRef.current ||
              obj === xrayRightEyeRef.current ||
              obj === xrayLeftEyeRef.current
            ) {
              return;
            }
            const mesh = obj as THREE.Mesh;
            if (!mesh.isMesh || !mesh.material) return;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (let mi = 0; mi < mats.length; mi++) {
              const mat = mats[mi];
              if (hasInvis) {
                if (!saved.has(mat)) {
                  saved.set(mat, {
                    transparent: mat.transparent,
                    opacity: mat.opacity,
                    depthWrite: mat.depthWrite,
                  });
                }
                mat.transparent = true;
                mat.opacity = targetAlpha;
                mat.depthWrite = false;
                mat.needsUpdate = true;
              } else {
                const orig = saved.get(mat);
                if (orig) {
                  mat.transparent = orig.transparent;
                  mat.opacity = orig.opacity;
                  mat.depthWrite = orig.depthWrite;
                  mat.needsUpdate = true;
                  saved.delete(mat);
                }
              }
            }
          });
        }

        const isCharacterVisible = groupRef.current ? groupRef.current.visible !== false : visible;
        const xrayAllowed = xrayActiveRef ? xrayActiveRef.current : true;
        const showXRayMeshes =
          !isEnteringChimney && !isInHideProp && propCrouch <= 0.05 && xrayAllowed && !hasInvis;
        if (xrayHeadRef.current && xrayHeadRef.current.visible !== showXRayMeshes) {
          xrayHeadRef.current.visible = showXRayMeshes;
        }
        if (xrayBodyRef.current && xrayBodyRef.current.visible !== showXRayMeshes) {
          xrayBodyRef.current.visible = showXRayMeshes;
        }
        if (xrayRightEyeRef.current && xrayRightEyeRef.current.visible !== showXRayMeshes) {
          xrayRightEyeRef.current.visible = showXRayMeshes;
        }
        if (xrayLeftEyeRef.current && xrayLeftEyeRef.current.visible !== showXRayMeshes) {
          xrayLeftEyeRef.current.visible = showXRayMeshes;
        }
        if (overlayWrapperRef.current) {
          const nextDisplay = isCharacterVisible ? 'block' : 'none';
          if (overlayWrapperRef.current.style.display !== nextDisplay) {
            overlayWrapperRef.current.style.display = nextDisplay;
          }
        }
        if (stunIndicatorRef.current) {
          const nextDisplay = isCharacterVisible && stunned ? 'block' : 'none';
          if (stunIndicatorRef.current.style.display !== nextDisplay) {
            stunIndicatorRef.current.style.display = nextDisplay;
          }
        }
        if (
          staminaGroupRef?.current &&
          !isCharacterVisible &&
          staminaGroupRef.current.style.display !== 'none'
        ) {
          staminaGroupRef.current.style.display = 'none';
        }
      } catch (err) {
        console.error('Error in Character useFrame:', err);
      }
    });

    return (
      <>
        <ParticleEffects
          visible={visible}
          visualStateRef={visualStateRef}
          isRunning={_isRunning}
          isMoving={_isMoving}
          isGrounded={_isGrounded}
          currentSurface={_currentSurface}
          staminaRef={staminaRef}
          playerGroup={groupRef}
          stunned={_stunned}
          fallDistance={_fallDistance}
          justLanded={_justLanded}
          isTiredBreathingRef={isTiredBreathing}
          isRolling={_isRolling}
          moveSpeed={_moveSpeed}
          maxParticles={maxParticles}
        />
        <group ref={groupRef} visible={visible}>
          {/* Powerup Visual Auras */}
          <group ref={speedAuraRef} visible={false} position={[0, 0.25, 0]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[1.05, 1.32, 20]} />
              <meshBasicMaterial
                color="#fbbf24"
                transparent
                opacity={0.75}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>
            <mesh position={[1.15, 0.5, 0]}>
              <boxGeometry args={[0.14, 0.7, 0.14]} />
              <meshBasicMaterial color="#fde047" transparent opacity={0.8} />
            </mesh>
            <mesh position={[-1.15, 0.75, 0]}>
              <boxGeometry args={[0.14, 0.7, 0.14]} />
              <meshBasicMaterial color="#fde047" transparent opacity={0.8} />
            </mesh>
          </group>
          <group ref={jumpAuraRef} visible={false} position={[0, 0.2, 0]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.92, 1.2, 20]} />
              <meshBasicMaterial
                color="#22d3ee"
                transparent
                opacity={0.8}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>
          </group>
          <mesh
            ref={radarAuraRef}
            visible={false}
            position={[0, 0.12, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <ringGeometry args={[0.9, 1.12, 28]} />
            <meshBasicMaterial
              color="#a855f7"
              transparent
              opacity={0.65}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
          <group ref={shieldOrbitRef} visible={false} position={[0, 1.65, 0]}>
            <mesh position={[1.38, 0, 0]}>
              <boxGeometry args={[0.38, 0.52, 0.16]} />
              <meshBasicMaterial color="#10b981" transparent opacity={0.85} />
            </mesh>
            <mesh position={[-0.69, 0, 1.19]} rotation={[0, (Math.PI * 2) / 3, 0]}>
              <boxGeometry args={[0.38, 0.52, 0.16]} />
              <meshBasicMaterial color="#10b981" transparent opacity={0.85} />
            </mesh>
            <mesh position={[-0.69, 0, -1.19]} rotation={[0, (-Math.PI * 2) / 3, 0]}>
              <boxGeometry args={[0.38, 0.52, 0.16]} />
              <meshBasicMaterial color="#10b981" transparent opacity={0.85} />
            </mesh>
          </group>
          {/* UI Elements */}
          {showOverlays && overlayContent && (
            <Html
              position={[0, 5.7, 0]}
              center
              style={{ pointerEvents: 'none', whiteSpace: 'nowrap', zIndex: 101 }}
            >
              <div
                ref={overlayWrapperRef}
                style={{
                  display: groupRef.current?.visible === false || !visible ? 'none' : 'block',
                }}
              >
                {overlayContent}
              </div>
            </Html>
          )}

          {/* Stun Indicator - Show during the entire stun sequence */}
          {showOverlays && visible && (
            <Html position={[0, 5.0, 0]} center style={{ pointerEvents: 'none', zIndex: 100 }}>
              <div
                ref={stunIndicatorRef}
                style={{ display: 'none' }}
                className="text-xl animate-spin"
              >
                💫
              </div>
            </Html>
          )}

          {/* Stamina Bar */}
          {showOverlays && visible && staminaGroupRef && staminaFillRef && (
            <Html position={[0, 4.4, 0]} center style={{ pointerEvents: 'none', zIndex: 90 }}>
              <div
                ref={staminaGroupRef}
                style={{
                  width: '60px',
                  height: '8px',
                  background: '#1f2937',
                  border: '1px solid rgba(0,0,0,0.5)',
                  borderRadius: '4px',
                  overflow: 'hidden',
                  display: 'none',
                }}
              >
                <div
                  ref={staminaFillRef}
                  style={{
                    width: '100%',
                    height: '100%',
                    background: _stunned ? '#9ca3af' : '#fbbf24',
                    transition: 'width 0.1s linear, background-color 0.2s',
                  }}
                />
              </div>
            </Html>
          )}

          <group ref={modelGroup}>
            {/* Head - Slightly smaller width/depth */}
            <mesh ref={headMesh} position={[0, 3.2, 0]} castShadow receiveShadow renderOrder={2}>
              <boxGeometry args={[1.4, 1.6, 1.4]} />
              <meshStandardMaterial color={headColor} />

              {/* X-Ray Silhouette */}
              {showXRay && (
                <mesh ref={xrayHeadRef} visible={initialXRayVisible} renderOrder={1}>
                  <boxGeometry args={[1.4, 1.6, 1.4]} />
                  <meshBasicMaterial
                    color="#00e5ff"
                    depthTest={false}
                    depthWrite={false}
                    transparent={false}
                  />
                </mesh>
              )}
            </mesh>
            {/* Body - Slightly smaller width/depth */}
            <mesh ref={bodyMesh} position={[0, 1.2, 0]} castShadow receiveShadow renderOrder={2}>
              <boxGeometry args={[1.4, 2.4, 1.4]} />
              <meshStandardMaterial color={bodyColor} />

              {/* Front Chest Plate / Vest Detail */}
              <mesh position={[0, 0.48, 0.71]} castShadow receiveShadow renderOrder={2.1}>
                <boxGeometry args={[0.85, 0.9, 0.06]} />
                <meshStandardMaterial color={color} roughness={0.4} metalness={0.1} />
              </mesh>

              {/* Front Forward Chevron / Directional Badge */}
              <mesh position={[0, 0.58, 0.75]} rotation={[0, 0, Math.PI / 4]} renderOrder={2.2}>
                <boxGeometry args={[0.3, 0.3, 0.05]} />
                <meshStandardMaterial color="#ffffff" roughness={0.2} metalness={0.4} />
              </mesh>

              {/* Full Perimeter Waist Belt - Raised to natural waist */}
              <mesh position={[0, -0.15, 0]} castShadow receiveShadow renderOrder={2.1}>
                <boxGeometry args={[1.44, 0.3, 1.44]} />
                <meshStandardMaterial color="#1e293b" roughness={0.5} />
              </mesh>

              {/* Front Belt Buckle Plate */}
              <mesh position={[0, -0.15, 0.73]} castShadow receiveShadow renderOrder={2.2}>
                <boxGeometry args={[0.48, 0.36, 0.05]} />
                <meshStandardMaterial color="#f59e0b" roughness={0.25} metalness={0.7} />
              </mesh>

              {/* Front Belt Buckle Core */}
              <mesh position={[0, -0.15, 0.76]} renderOrder={2.3}>
                <boxGeometry args={[0.22, 0.18, 0.04]} />
                <meshStandardMaterial color="#0f172a" />
              </mesh>

              {/* X-Ray Silhouette */}
              {showXRay && (
                <mesh ref={xrayBodyRef} visible={initialXRayVisible} renderOrder={1}>
                  <boxGeometry args={[1.4, 2.4, 1.4]} />
                  <meshBasicMaterial
                    color="#00e5ff"
                    depthTest={false}
                    depthWrite={false}
                    transparent={false}
                  />
                </mesh>
              )}
            </mesh>
            {/* Eyes & Pupils */}
            <group ref={eyesMesh} position={[0, 3.2, 0]}>
              {/* Right Eye */}
              <mesh
                position={[0.36, 0, 0.72]}
                castShadow={false}
                receiveShadow={false}
                renderOrder={2.1}
              >
                <boxGeometry args={[0.3, 0.3, 0.06]} />
                <meshStandardMaterial
                  color="white"
                  emissive="black"
                  emissiveIntensity={0}
                  roughness={0.2}
                />

                {/* Right Pupil */}
                <mesh
                  position={[0, 0, 0.04]}
                  castShadow={false}
                  receiveShadow={false}
                  renderOrder={2.2}
                >
                  <boxGeometry args={[0.14, 0.14, 0.02]} />
                  <meshStandardMaterial color="#090d16" roughness={0.2} />
                </mesh>

                {/* X-Ray Eye */}
                {showXRay && (
                  <mesh
                    ref={xrayRightEyeRef}
                    visible={initialXRayVisible}
                    renderOrder={1.1}
                    castShadow={false}
                    receiveShadow={false}
                  >
                    <boxGeometry args={[0.3, 0.3, 0.06]} />
                    <meshBasicMaterial
                      color="#ffffff"
                      depthTest={false}
                      depthWrite={false}
                      transparent={false}
                    />
                  </mesh>
                )}
              </mesh>

              {/* Left Eye */}
              <mesh
                position={[-0.36, 0, 0.72]}
                castShadow={false}
                receiveShadow={false}
                renderOrder={2.1}
              >
                <boxGeometry args={[0.3, 0.3, 0.06]} />
                <meshStandardMaterial
                  color="white"
                  emissive="black"
                  emissiveIntensity={0}
                  roughness={0.2}
                />

                {/* Left Pupil */}
                <mesh
                  position={[0, 0, 0.04]}
                  castShadow={false}
                  receiveShadow={false}
                  renderOrder={2.2}
                >
                  <boxGeometry args={[0.14, 0.14, 0.02]} />
                  <meshStandardMaterial color="#090d16" roughness={0.2} />
                </mesh>

                {/* X-Ray Eye */}
                {showXRay && (
                  <mesh
                    ref={xrayLeftEyeRef}
                    visible={initialXRayVisible}
                    renderOrder={1.1}
                    castShadow={false}
                    receiveShadow={false}
                  >
                    <boxGeometry args={[0.3, 0.3, 0.06]} />
                    <meshBasicMaterial
                      color="#ffffff"
                      depthTest={false}
                      depthWrite={false}
                      transparent={false}
                    />
                  </mesh>
                )}
              </mesh>

              {/* Left & Right Teardrops (shown during 'cry' roundOutcome) */}
              <mesh
                ref={tearLeftRef}
                position={[-0.36, -0.2, 0.78]}
                visible={false}
                castShadow={false}
                receiveShadow={false}
                renderOrder={2.3}
              >
                <boxGeometry args={[0.09, 0.14, 0.06]} />
                <meshStandardMaterial
                  color="#38bdf8"
                  emissive="#0ea5e9"
                  emissiveIntensity={0.4}
                  roughness={0.1}
                />
              </mesh>
              <mesh
                ref={tearRightRef}
                position={[0.36, -0.2, 0.78]}
                visible={false}
                castShadow={false}
                receiveShadow={false}
                renderOrder={2.3}
              >
                <boxGeometry args={[0.09, 0.14, 0.06]} />
                <meshStandardMaterial
                  color="#38bdf8"
                  emissive="#0ea5e9"
                  emissiveIntensity={0.4}
                  roughness={0.1}
                />
              </mesh>
            </group>
          </group>
        </group>
      </>
    );
  },
);
