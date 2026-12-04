import { useSyncExternalStore } from 'react';
import {
  applyViewportCssVars,
  computeViewportMetrics,
  readWindowViewport,
  ViewportMetrics,
} from '../utils/viewport';

let currentMetrics: ViewportMetrics = computeViewportMetrics(readWindowViewport());
applyViewportCssVars(currentMetrics);

const listeners = new Set<() => void>();
let cleanupExternalListeners: (() => void) | null = null;
let settleRafId: number | null = null;
let settleTimerIds: ReturnType<typeof setTimeout>[] = [];

function cancelPendingSettlePasses(): void {
  if (settleRafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(settleRafId);
  }
  settleRafId = null;
  for (const timerId of settleTimerIds) {
    clearTimeout(timerId);
  }
  settleTimerIds = [];
}

function updateMetricsFromWindow(): boolean {
  const raw = readWindowViewport();
  const next = computeViewportMetrics(raw);

  if (
    next.width === currentMetrics.width &&
    next.height === currentMetrics.height &&
    next.dpr === currentMetrics.dpr &&
    next.isFullscreen === currentMetrics.isFullscreen &&
    next.isCoarsePointer === currentMetrics.isCoarsePointer
  ) {
    return false;
  }

  currentMetrics = next;
  applyViewportCssVars(currentMetrics);
  return true;
}

export function syncViewportNow(): ViewportMetrics {
  if (updateMetricsFromWindow()) {
    for (const listener of listeners) {
      listener();
    }
  }
  return currentMetrics;
}

function scheduleSettledSyncPasses(): void {
  cancelPendingSettlePasses();
  syncViewportNow();

  if (typeof window === 'undefined') return;

  if (window.scrollX !== 0 || window.scrollY !== 0) {
    try {
      window.scrollTo(0, 0);
    } catch {
      // Ignore environments without scrollTo support
    }
  }

  if (typeof requestAnimationFrame === 'function') {
    settleRafId = requestAnimationFrame(() => {
      settleRafId = null;
      syncViewportNow();
    });
  }

  settleTimerIds = [
    setTimeout(() => {
      syncViewportNow();
    }, 120),
    setTimeout(() => {
      settleTimerIds = [];
      syncViewportNow();
    }, 320),
  ];
}

function attachExternalListeners(): void {
  if (typeof window === 'undefined' || cleanupExternalListeners) return;

  const handleImmediateSync = () => {
    syncViewportNow();
  };

  const handleSettledSync = () => {
    scheduleSettledSyncPasses();
  };

  window.addEventListener('resize', handleImmediateSync);
  window.addEventListener('orientationchange', handleSettledSync);
  window.addEventListener('pageshow', handleImmediateSync);

  if (typeof document !== 'undefined') {
    document.addEventListener('fullscreenchange', handleSettledSync);
    document.addEventListener('webkitfullscreenchange', handleSettledSync);
  }

  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener('resize', handleImmediateSync);
    vv.addEventListener('scroll', handleImmediateSync);
  }

  const mql =
    typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;
  if (mql && typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', handleImmediateSync);
  }

  cleanupExternalListeners = () => {
    cancelPendingSettlePasses();
    window.removeEventListener('resize', handleImmediateSync);
    window.removeEventListener('orientationchange', handleSettledSync);
    window.removeEventListener('pageshow', handleImmediateSync);

    if (typeof document !== 'undefined') {
      document.removeEventListener('fullscreenchange', handleSettledSync);
      document.removeEventListener('webkitfullscreenchange', handleSettledSync);
    }

    if (vv) {
      vv.removeEventListener('resize', handleImmediateSync);
      vv.removeEventListener('scroll', handleImmediateSync);
    }

    if (mql && typeof mql.removeEventListener === 'function') {
      mql.removeEventListener('change', handleImmediateSync);
    }

    cleanupExternalListeners = null;
  };
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    updateMetricsFromWindow();
    attachExternalListeners();
  }
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && cleanupExternalListeners) {
      cleanupExternalListeners();
    }
  };
}

function getViewportSnapshot(): ViewportMetrics {
  return currentMetrics;
}

export function useViewport(): ViewportMetrics {
  return useSyncExternalStore(subscribe, getViewportSnapshot, getViewportSnapshot);
}
