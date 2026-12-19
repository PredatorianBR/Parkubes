import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useViewport } from '../../hooks/useViewport';
import { computeJoystickMetrics } from '../../utils/viewport';

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [role="slider"], [contenteditable="true"], [data-no-tap-jump], [class*="leva-"], [class*="leva__"], #leva__root';

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(INTERACTIVE_SELECTOR));
}

export interface OnScreenControlsProps {
  visible: boolean;
  disableTapJump?: boolean;
}

export const OnScreenControls: React.FC<OnScreenControlsProps> = React.memo(
  ({ visible, disableTapJump = false }) => {
    const viewport = useViewport();
    const joy = computeJoystickMetrics(viewport.width, viewport.height);
    const viewportWidthRef = useRef(viewport.width);
    viewportWidthRef.current = viewport.width;
    const viewportHeightRef = useRef(viewport.height);
    viewportHeightRef.current = viewport.height;
    const joyRadiusRef = useRef(joy.diameter / 2);
    joyRadiusRef.current = joy.diameter / 2;
    const lastViewportRef = useRef({
      width: viewport.width,
      height: viewport.height,
      isFullscreen: viewport.isFullscreen,
    });

    const joystickRef = useRef<HTMLDivElement>(null);
    const joystickPointerIdRef = useRef<number | null>(null);
    const joystickOriginRef = useRef<{ x: number; y: number } | null>(null);
    const jumpPointerIdsRef = useRef<Set<number>>(new Set());
    const [joystickOrigin, setJoystickOrigin] = useState<{ x: number; y: number } | null>(null);
    const [knobPos, setKnobPos] = useState({ x: 0, y: 0 });
    const [tapRipple, setTapRipple] = useState<{ id: number; x: number; y: number } | null>(null);
    const rippleSeqRef = useRef(0);

    const dispatchKey = useCallback((key: string, down: boolean) => {
      const eventName = down ? 'game-control-down' : 'game-control-up';
      window.dispatchEvent(new CustomEvent(eventName, { detail: { key } }));
    }, []);

    const dispatchAnalog = useCallback((x: number, y: number) => {
      window.dispatchEvent(new CustomEvent('game-joystick-move', { detail: { x, y } }));
    }, []);

    const dispatchAnalogEnd = useCallback(() => {
      window.dispatchEvent(new CustomEvent('game-joystick-end'));
    }, []);

    const clearJoystick = useCallback(() => {
      joystickPointerIdRef.current = null;
      joystickOriginRef.current = null;
      setJoystickOrigin(null);
      setKnobPos({ x: 0, y: 0 });
      dispatchAnalogEnd();
    }, [dispatchAnalogEnd]);

    const releaseAllJumps = useCallback(() => {
      if (jumpPointerIdsRef.current.size > 0) {
        jumpPointerIdsRef.current.clear();
        dispatchKey(' ', false);
      }
    }, [dispatchKey]);

    // Clear any active touch/virtual state whenever controls hide or unmount
    useEffect(() => {
      const jumpPointers = jumpPointerIdsRef.current;
      if (!visible) {
        joystickPointerIdRef.current = null;
        joystickOriginRef.current = null;
        setJoystickOrigin(null);
        setKnobPos({ x: 0, y: 0 });
        dispatchAnalogEnd();
        jumpPointers.clear();
        dispatchKey(' ', false);
        setTapRipple(null);
      }
      return () => {
        joystickPointerIdRef.current = null;
        joystickOriginRef.current = null;
        dispatchAnalogEnd();
        jumpPointers.clear();
        dispatchKey(' ', false);
      };
    }, [visible, dispatchAnalogEnd, dispatchKey]);

    // Reset active touch/joystick pointers only on significant viewport changes (ignore mobile URL bar height jitter)
    useEffect(() => {
      const prev = lastViewportRef.current;
      const widthChanged = Math.abs(prev.width - viewport.width) > 1;
      const majorHeightChanged = Math.abs(prev.height - viewport.height) > 120;
      const fullscreenChanged = prev.isFullscreen !== viewport.isFullscreen;
      lastViewportRef.current = {
        width: viewport.width,
        height: viewport.height,
        isFullscreen: viewport.isFullscreen,
      };
      if (widthChanged || majorHeightChanged || fullscreenChanged) {
        clearJoystick();
        releaseAllJumps();
        setTapRipple(null);
      }
    }, [viewport.width, viewport.height, viewport.isFullscreen, clearJoystick, releaseAllJumps]);

    // Release jump if tap-to-jump becomes temporarily disabled (e.g. DevTools free camera / replay)
    useEffect(() => {
      if (disableTapJump) {
        releaseAllJumps();
      }
    }, [disableTapJump, releaseAllJumps]);

    // Auto-clear tap ripple feedback
    useEffect(() => {
      if (!tapRipple) return;
      const timer = setTimeout(() => setTapRipple(null), 260);
      return () => clearTimeout(timer);
    }, [tapRipple]);

    const updateJoystickFromClientPoint = useCallback(
      (clientX: number, clientY: number) => {
        const origin = joystickOriginRef.current;
        if (!origin) return;
        const rect = joystickRef.current?.getBoundingClientRect();
        const radius = rect && rect.width > 0 ? rect.width / 2 : joyRadiusRef.current;

        const dx = clientX - origin.x;
        const dy = clientY - origin.y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        let nx = dx;
        let ny = dy;
        if (dist > radius) {
          const ratio = radius / dist;
          nx = dx * ratio;
          ny = dy * ratio;
        }

        setKnobPos({ x: nx, y: ny });
        dispatchAnalog(nx / radius, ny / radius);
      },
      [dispatchAnalog],
    );

    // Unified pointer handler:
    // - Left half of screen: dynamic floating joystick centered wherever the finger lands
    // - Right half of screen: tap/hold to jump (multi-touch safe via pointerId)
    useEffect(() => {
      if (!visible) return;

      const handlePointerDown = (e: PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (isInteractiveTarget(e.target)) return;

        const screenMidX = viewportWidthRef.current / 2;
        if (e.clientX < screenMidX) {
          // Floating joystick on left half: align center right where the finger lands, clamped to viewport
          if (joystickPointerIdRef.current === null) {
            joystickPointerIdRef.current = e.pointerId;
            const pad = joyRadiusRef.current + 8;
            const clampedX = Math.max(
              pad,
              Math.min(Math.max(pad, viewportWidthRef.current - pad), e.clientX),
            );
            const clampedY = Math.max(
              pad,
              Math.min(Math.max(pad, viewportHeightRef.current - pad), e.clientY),
            );
            const origin = { x: clampedX, y: clampedY };
            joystickOriginRef.current = origin;
            setJoystickOrigin(origin);
            setKnobPos({ x: 0, y: 0 });
            dispatchAnalog(0, 0);
          }
          return;
        }

        // Right half: tap-to-jump
        if (disableTapJump) return;
        if (e.pointerId === joystickPointerIdRef.current) return;

        const wasEmpty = jumpPointerIdsRef.current.size === 0;
        jumpPointerIdsRef.current.add(e.pointerId);
        if (wasEmpty) {
          dispatchKey(' ', true);
        }
        rippleSeqRef.current += 1;
        setTapRipple({ id: rippleSeqRef.current, x: e.clientX, y: e.clientY });
      };

      const handlePointerMove = (e: PointerEvent) => {
        if (e.pointerId === joystickPointerIdRef.current) {
          updateJoystickFromClientPoint(e.clientX, e.clientY);
        }
      };

      const handlePointerRelease = (e: PointerEvent) => {
        if (e.pointerId === joystickPointerIdRef.current) {
          clearJoystick();
          return;
        }
        if (!jumpPointerIdsRef.current.has(e.pointerId)) return;
        jumpPointerIdsRef.current.delete(e.pointerId);
        if (jumpPointerIdsRef.current.size === 0) {
          dispatchKey(' ', false);
        }
      };

      const handleWindowBlur = () => {
        releaseAllJumps();
        clearJoystick();
      };

      const handleVisibilityChange = () => {
        if (document.hidden) {
          releaseAllJumps();
          clearJoystick();
        }
      };

      window.addEventListener('pointerdown', handlePointerDown);
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerRelease);
      window.addEventListener('pointercancel', handlePointerRelease);
      window.addEventListener('blur', handleWindowBlur);
      document.addEventListener('visibilitychange', handleVisibilityChange);

      return () => {
        window.removeEventListener('pointerdown', handlePointerDown);
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerRelease);
        window.removeEventListener('pointercancel', handlePointerRelease);
        window.removeEventListener('blur', handleWindowBlur);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      };
    }, [
      visible,
      disableTapJump,
      dispatchKey,
      dispatchAnalog,
      releaseAllJumps,
      clearJoystick,
      updateJoystickFromClientPoint,
    ]);

    if (!visible) return null;

    const isActive = joystickOrigin !== null;

    return (
      <div className="absolute inset-0 pointer-events-none z-[45] select-none">
        {/* Crisp arcade tap-to-jump ripple feedback */}
        {tapRipple && (
          <div
            key={tapRipple.id}
            className="fixed w-14 h-14 -ml-7 -mt-7 rounded-full border-[3px] border-[#ffd84d]/85 bg-[#ffd84d]/20 pointer-events-none animate-ping"
            style={{ left: tapRipple.x, top: tapRipple.y, animationDuration: '260ms' }}
          />
        )}

        {/* Dynamic Floating Analog Joystick (centers wherever finger touches on left half) */}
        <div
          ref={joystickRef}
          className={`${
            isActive
              ? 'fixed -translate-x-1/2 -translate-y-1/2 border-[#56ccf2]/80 bg-[#0d1930]/60 opacity-95 shadow-[0_6px_20px_rgba(0,0,0,0.45),inset_0_2px_6px_rgba(0,0,0,0.45)]'
              : 'absolute border-white/25 bg-[#0d1930]/35 opacity-45'
          } border-[3px] sm:border-4 rounded-full pointer-events-none backdrop-blur-sm flex items-center justify-center transition-opacity touch-none`}
          style={{
            width: joy.diameter,
            height: joy.diameter,
            ...(isActive
              ? { left: joystickOrigin.x, top: joystickOrigin.y }
              : {
                  left: `calc(var(--safe-left, 0px) + ${joy.marginX}px)`,
                  bottom: `calc(var(--safe-bottom, 0px) + ${joy.marginY}px)`,
                }),
          }}
        >
          {/* Subtle cardinal directional ticks */}
          <span className="absolute top-1.5 w-1.5 h-1.5 rounded-full bg-white/30" />
          <span className="absolute bottom-1.5 w-1.5 h-1.5 rounded-full bg-white/30" />
          <span className="absolute left-1.5 w-1.5 h-1.5 rounded-full bg-white/30" />
          <span className="absolute right-1.5 w-1.5 h-1.5 rounded-full bg-white/30" />

          {/* Beveled Analog Puck */}
          <div
            className={`rounded-full border-[3px] border-[#0a1222] absolute pointer-events-none shadow-[0_4px_0_#0a1222,inset_0_3px_0_rgba(255,255,255,0.55)] ${
              isActive
                ? 'bg-gradient-to-b from-[#56ccf2] to-[#0284c7]'
                : 'bg-gradient-to-b from-white/55 to-white/25'
            }`}
            style={{
              width: joy.knobSize,
              height: joy.knobSize,
              transform: `translate(${knobPos.x}px, ${knobPos.y}px)`,
            }}
          />
        </div>
      </div>
    );
  },
);
