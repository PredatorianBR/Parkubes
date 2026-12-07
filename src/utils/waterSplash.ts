import * as THREE from 'three';
import { WATER_SURFACE_Y } from './physics';

export const WATER_ENTRY_THRESHOLD_Y = WATER_SURFACE_Y - 0.05;
export const WATER_SURFACE_CONTACT_Y = WATER_SURFACE_Y + 0.02;
export const WATER_SPLASH_RING_Y = WATER_SURFACE_Y + 0.14;
export const WATER_SPLASH_DROPLET_BASE_Y = WATER_SURFACE_Y + 0.25;
export const WATER_SPLASH_SWIM_Y = WATER_SURFACE_Y + 0.18;
export const WATER_DROPLET_GRAVITY = 11.0;
export const WATER_DROPLET_AIR_DRAG = 0.6;
export const WATER_RING_DRAG = 2.4;
export const WATER_DROPLET_MIN_Y = WATER_SURFACE_Y + 0.02;

export const WATER_SPLASH_DROPLET_COLORS = [
  '#ffffff',
  '#f0f9ff',
  '#e0f2fe',
  '#bae6fd',
  '#e0f2fe',
] as const;

export const WATER_SPLASH_RING_COLORS = ['#ffffff', '#f0f9ff', '#e0f2fe'] as const;

export type WaterSplashParticleKind = 'waterDroplet' | 'waterRing';

export interface WaterParticleStepState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  kind: WaterSplashParticleKind;
}

export function isCharacterInWaterForSplash(currentSurface: number, playerY: number): boolean {
  return (
    playerY < WATER_ENTRY_THRESHOLD_Y || (currentSurface === 1 && playerY < WATER_SURFACE_CONTACT_Y)
  );
}

export function computeWaterSplashImpactFactor(dropHeight: number, downwardSpeed: number): number {
  const heightNorm = Math.max(0, Math.min(1, (dropHeight - 0.2) / 5.5));
  const speedNorm = Math.max(0, Math.min(1, (downwardSpeed - 2.0) / 16.0));
  return Math.max(heightNorm, speedNorm);
}

export function computeWaterRingScale(
  baseScale: number,
  life: number,
  maxLife: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const lifeRatio = maxLife > 0 ? Math.max(0, Math.min(1, life / maxLife)) : 0;
  const grow = 0.75 + (1 - lifeRatio) * 0.65;
  const fade = Math.min(1.0, lifeRatio * 2.2);
  const s = baseScale * grow * fade;
  out.set(s * 1.55, Math.max(0.06, s * 0.32), s * 1.55);
  return out;
}

export function stepWaterSplashParticle(p: WaterParticleStepState, dt: number): boolean {
  p.life -= dt;
  if (p.kind === 'waterRing') {
    const horizDamp = Math.max(0, 1 - WATER_RING_DRAG * dt);
    p.vel.x *= horizDamp;
    p.vel.z *= horizDamp;
    p.vel.y = 0;
    p.pos.x += p.vel.x * dt;
    p.pos.z += p.vel.z * dt;
    p.pos.y = WATER_SPLASH_RING_Y;
    return p.life > 0;
  }

  const airDamp = Math.max(0, 1 - WATER_DROPLET_AIR_DRAG * dt);
  p.vel.x *= airDamp;
  p.vel.z *= airDamp;
  p.vel.y -= WATER_DROPLET_GRAVITY * dt;
  p.pos.addScaledVector(p.vel, dt);
  return p.life > 0 && p.pos.y >= WATER_DROPLET_MIN_Y;
}
