// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import {
  applyViewportCssVars,
  clampDevToolsWidth,
  computeJoystickMetrics,
  computeResponsiveGameplayZoom,
  computeTopRightReservedWidth,
  computeViewportMetrics,
} from './viewport';
import { syncViewportNow, useViewport } from '../hooks/useViewport';

afterEach(() => {
  cleanup();
});

describe('viewport layout metrics & scaling helpers', () => {
  it('classifies canonical mobile, tablet, desktop, wide, and compact landscape viewports', () => {
    const narrowMobile = computeViewportMetrics({
      width: 360,
      height: 640,
      isCoarsePointer: true,
    });
    expect(narrowMobile.layoutMode).toBe('compact-portrait');
    expect(narrowMobile.isPortrait).toBe(true);
    expect(narrowMobile.isNarrow).toBe(true);
    expect(narrowMobile.isCompactLandscape).toBe(false);

    const landscapePhone = computeViewportMetrics({
      width: 844,
      height: 390,
      isFullscreen: true,
      isCoarsePointer: true,
    });
    expect(landscapePhone.layoutMode).toBe('compact-landscape');
    expect(landscapePhone.isLandscape).toBe(true);
    expect(landscapePhone.isCompactHeight).toBe(true);
    expect(landscapePhone.isVeryShortHeight).toBe(true);
    expect(landscapePhone.isCompactLandscape).toBe(true);
    expect(landscapePhone.isFullscreen).toBe(true);

    const smallDesktop = computeViewportMetrics({ width: 640, height: 480 });
    expect(smallDesktop.layoutMode).toBe('compact-landscape');
    expect(smallDesktop.isCompactHeight).toBe(true);

    const tablet = computeViewportMetrics({ width: 768, height: 1024 });
    expect(tablet.layoutMode).toBe('tablet');
    expect(tablet.isPortrait).toBe(true);

    const hdDesktop = computeViewportMetrics({ width: 1280, height: 720 });
    expect(hdDesktop.layoutMode).toBe('desktop');
    expect(hdDesktop.isLandscape).toBe(true);
    expect(hdDesktop.isCompactHeight).toBe(false);
    expect(hdDesktop.uiScale).toBeCloseTo(1, 5);

    const fullHdWide = computeViewportMetrics({ width: 1920, height: 1080 });
    expect(fullHdWide.layoutMode).toBe('wide');
    expect(fullHdWide.uiScale).toBe(1.15);
  });

  it('scales gameplay orthographic camera zoom proportionally and clamps extremes', () => {
    expect(computeResponsiveGameplayZoom(15, 1280, 720)).toBe(15);

    const fhdZoom = computeResponsiveGameplayZoom(15, 1920, 1080);
    expect(fhdZoom).toBeCloseTo(20.58, 2);
    expect(fhdZoom).toBeGreaterThan(15);

    const phonePortraitZoom = computeResponsiveGameplayZoom(15, 360, 640);
    const phoneLandscapeZoom = computeResponsiveGameplayZoom(15, 844, 390);
    expect(phonePortraitZoom).toBe(10.8);
    expect(phoneLandscapeZoom).toBe(10.8);

    const ultra4kZoom = computeResponsiveGameplayZoom(15, 3840, 2160);
    expect(ultra4kZoom).toBe(23.25);

    const tinyZoom = computeResponsiveGameplayZoom(15, 120, 120);
    expect(tinyZoom).toBe(10.8);
  });

  it('sizes touch joystick compactly for landscape phones and caps at 144px for large screens', () => {
    const landscapeJoy = computeJoystickMetrics(844, 390);
    expect(landscapeJoy.diameter).toBe(96);
    expect(landscapeJoy.knobSize).toBe(Math.round(96 * 0.42));
    expect(landscapeJoy.marginX).toBe(14);
    expect(landscapeJoy.marginY).toBe(14);

    const desktopJoy = computeJoystickMetrics(1920, 1080);
    expect(desktopJoy.diameter).toBe(144);
    expect(desktopJoy.knobSize).toBe(Math.round(144 * 0.42));
    expect(desktopJoy.marginX).toBe(32);
    expect(desktopJoy.marginY).toBe(32);
  });

  it('clamps DevTools panel width and reserves top-right HUD clearance dynamically', () => {
    expect(clampDevToolsWidth(380, 360)).toBe(344);
    expect(clampDevToolsWidth(380, 200)).toBe(240);
    expect(clampDevToolsWidth(380, 1280)).toBe(380);

    expect(computeTopRightReservedWidth(3, true)).toBe(3 * 36 + 2 * 6 + 16);
    expect(computeTopRightReservedWidth(4, false)).toBe(4 * 42 + 3 * 6 + 22);
    expect(computeTopRightReservedWidth(0, false)).toBe(22);
  });

  it('writes live CSS custom properties and data attributes onto documentElement', () => {
    const metrics = computeViewportMetrics({
      width: 844,
      height: 390,
      isFullscreen: true,
      isCoarsePointer: true,
    });
    applyViewportCssVars(metrics);

    const root = document.documentElement;
    expect(root.style.getPropertyValue('--app-w')).toBe('844px');
    expect(root.style.getPropertyValue('--app-h')).toBe('390px');
    expect(root.style.getPropertyValue('--ui-scale')).toBe(metrics.uiScale.toFixed(3));
    expect(root.dataset.layoutMode).toBe('compact-landscape');
    expect(root.dataset.compactHeight).toBe('true');
    expect(root.dataset.fullscreen).toBe('true');
    expect(root.dataset.coarsePointer).toBe('true');
  });
});

describe('useViewport reactive hook', () => {
  it('updates subscribed components and root CSS variables on resize and fullscreenchange', () => {
    const origWidth = window.innerWidth;
    const origHeight = window.innerHeight;
    let fakeFullscreen = false;

    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => (fakeFullscreen ? document.documentElement : null),
    });

    const ViewportProbe: React.FC = () => {
      const vp = useViewport();
      return React.createElement('div', {
        'data-testid': 'vp-probe',
        'data-width': String(vp.width),
        'data-height': String(vp.height),
        'data-mode': vp.layoutMode,
        'data-fullscreen': String(vp.isFullscreen),
      });
    };

    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
      syncViewportNow();

      const { getByTestId } = render(React.createElement(ViewportProbe));
      expect(getByTestId('vp-probe').getAttribute('data-mode')).toBe('desktop');
      expect(document.documentElement.style.getPropertyValue('--app-w')).toBe('1280px');

      act(() => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 844 });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 390 });
        window.dispatchEvent(new Event('resize'));
      });

      expect(getByTestId('vp-probe').getAttribute('data-width')).toBe('844');
      expect(getByTestId('vp-probe').getAttribute('data-height')).toBe('390');
      expect(getByTestId('vp-probe').getAttribute('data-mode')).toBe('compact-landscape');
      expect(document.documentElement.style.getPropertyValue('--app-w')).toBe('844px');
      expect(document.documentElement.style.getPropertyValue('--app-h')).toBe('390px');

      act(() => {
        fakeFullscreen = true;
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1080 });
        document.dispatchEvent(new Event('fullscreenchange'));
      });

      expect(getByTestId('vp-probe').getAttribute('data-fullscreen')).toBe('true');
      expect(getByTestId('vp-probe').getAttribute('data-mode')).toBe('wide');
      expect(document.documentElement.style.getPropertyValue('--app-w')).toBe('1920px');
      expect(document.documentElement.style.getPropertyValue('--app-h')).toBe('1080px');
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origHeight });
      delete (document as unknown as { fullscreenElement?: unknown }).fullscreenElement;
      syncViewportNow();
    }
  });
});
