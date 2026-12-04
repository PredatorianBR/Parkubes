import { isFullscreenActive } from './fullscreen';

export type ViewportLayoutMode =
  | 'compact-landscape'
  | 'compact-portrait'
  | 'mobile'
  | 'tablet'
  | 'desktop'
  | 'wide';

export interface ViewportMetrics {
  width: number;
  height: number;
  aspect: number;
  minDim: number;
  dpr: number;
  isLandscape: boolean;
  isPortrait: boolean;
  isNarrow: boolean;
  isCompactHeight: boolean;
  isVeryShortHeight: boolean;
  isCompactLandscape: boolean;
  isCoarsePointer: boolean;
  isFullscreen: boolean;
  layoutMode: ViewportLayoutMode;
  uiScale: number;
}

export interface ViewportInput {
  width: number;
  height: number;
  dpr?: number;
  isFullscreen?: boolean;
  isCoarsePointer?: boolean;
}

export function computeViewportMetrics(input: ViewportInput): ViewportMetrics {
  const width = Math.max(1, Math.round(Number.isFinite(input.width) ? input.width : 1280));
  const height = Math.max(1, Math.round(Number.isFinite(input.height) ? input.height : 720));
  const rawDpr = input.dpr ?? 1;
  const dpr = Math.min(Math.max(Number.isFinite(rawDpr) ? rawDpr : 1, 1), 3);

  const aspect = width / height;
  const minDim = Math.min(width, height);
  const isLandscape = width > height;
  const isPortrait = height >= width;
  const isNarrow = width < 420;
  const isCompactHeight = height < 540;
  const isVeryShortHeight = height < 430;
  const isCompactLandscape = isLandscape && isCompactHeight && width >= 520;
  const isCoarsePointer = Boolean(input.isCoarsePointer);
  const isFullscreen = Boolean(input.isFullscreen);

  let layoutMode: ViewportLayoutMode;
  if (isCompactLandscape) {
    layoutMode = 'compact-landscape';
  } else if (width < 400 || height < 600) {
    layoutMode = 'compact-portrait';
  } else if (minDim < 600) {
    layoutMode = 'mobile';
  } else if (width < 1100) {
    layoutMode = 'tablet';
  } else if (width < 1680) {
    layoutMode = 'desktop';
  } else {
    layoutMode = 'wide';
  }

  const uiScale = Math.max(0.8, Math.min(1.15, minDim / 720));

  return {
    width,
    height,
    aspect,
    minDim,
    dpr,
    isLandscape,
    isPortrait,
    isNarrow,
    isCompactHeight,
    isVeryShortHeight,
    isCompactLandscape,
    isCoarsePointer,
    isFullscreen,
    layoutMode,
    uiScale,
  };
}

export function readWindowViewport(): {
  width: number;
  height: number;
  dpr: number;
  isFullscreen: boolean;
  isCoarsePointer: boolean;
} {
  if (typeof window === 'undefined') {
    return {
      width: 1280,
      height: 720,
      dpr: 1,
      isFullscreen: false,
      isCoarsePointer: false,
    };
  }

  const vv = window.visualViewport;
  const useVisualViewport =
    vv !== null &&
    vv !== undefined &&
    vv.width > 0 &&
    vv.height > 0 &&
    Math.abs((vv.scale ?? 1) - 1) < 0.05;

  const width = useVisualViewport ? vv.width : window.innerWidth || 1280;
  const height = useVisualViewport ? vv.height : window.innerHeight || 720;
  const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 3);
  const isFullscreen = isFullscreenActive();
  const isCoarsePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;

  return { width, height, dpr, isFullscreen, isCoarsePointer };
}

export function applyViewportCssVars(metrics: ViewportMetrics): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const root = document.documentElement;
  root.style.setProperty('--app-w', `${metrics.width}px`);
  root.style.setProperty('--app-h', `${metrics.height}px`);
  root.style.setProperty('--ui-scale', metrics.uiScale.toFixed(3));
  root.dataset.layoutMode = metrics.layoutMode;
  root.dataset.compactHeight = String(metrics.isCompactHeight);
  root.dataset.compactWidth = String(metrics.isNarrow);
  root.dataset.fullscreen = String(metrics.isFullscreen);
  root.dataset.coarsePointer = String(metrics.isCoarsePointer);
}

export function computeResponsiveGameplayZoom(
  baseZoom: number,
  width: number,
  height: number,
): number {
  const safeWidth = Math.max(1, Number.isFinite(width) ? width : 1280);
  const safeHeight = Math.max(1, Number.isFinite(height) ? height : 720);
  const minDim = Math.max(1, Math.min(safeWidth, safeHeight));
  const scale = Math.max(0.72, Math.min(1.55, Math.pow(minDim / 720, 0.78)));
  return Math.round(baseZoom * scale * 100) / 100;
}

export function computeJoystickMetrics(
  width: number,
  height: number,
): { diameter: number; knobSize: number; marginX: number; marginY: number } {
  const safeWidth = Math.max(1, Number.isFinite(width) ? width : 1280);
  const safeHeight = Math.max(1, Number.isFinite(height) ? height : 720);
  const minDim = Math.max(1, Math.min(safeWidth, safeHeight));
  const diameter = Math.round(Math.max(96, Math.min(144, minDim * 0.24)));
  const knobSize = Math.round(diameter * 0.42);
  const marginX = safeWidth < 480 || safeHeight < 500 ? 14 : 32;
  const marginY = safeHeight < 500 ? 14 : safeWidth < 480 ? 18 : 32;
  return { diameter, knobSize, marginX, marginY };
}

export function clampDevToolsWidth(requestedWidth: number, viewportWidth: number): number {
  const safeViewportWidth = Math.max(1, Number.isFinite(viewportWidth) ? viewportWidth : 1280);
  return Math.max(240, Math.min(requestedWidth, Math.max(240, safeViewportWidth - 16)));
}

export function computeTopRightReservedWidth(buttonCount: number, isCompact: boolean): number {
  const count = Math.max(0, Math.round(buttonCount));
  return Math.round(
    count * (isCompact ? 36 : 42) +
      Math.max(0, count - 1) * 6 +
      (isCompact ? 16 : 22),
  );
}
