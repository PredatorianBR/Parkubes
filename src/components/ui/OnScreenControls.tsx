import React, { useEffect, useState, useRef, useCallback } from 'react';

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
        const radius = rect && rect.width > 0 ? rect.width / 2 : 56;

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

        const screenMidX = window.innerWidth / 2;
        if (e.clientX < screenMidX) {
          // Floating joystick on left half: align center right where the finger lands
          if (joystickPointerIdRef.current === null) {
            joystickPointerIdRef.current = e.pointerId;
            const origin = { x: e.clientX, y: e.clientY };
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
        {/* Subtle tap-to-jump ripple visual feedback */}
        {tapRipple && (
          <div
            key={tapRipple.id}
            className="fixed w-12 h-12 -ml-6 -mt-6 rounded-full border-2 border-cyan-300/70 bg-cyan-400/15 pointer-events-none animate-ping"
            style={{ left: tapRipple.x, top: tapRipple.y, animationDuration: '260ms' }}
          />
        )}

        {/* Dynamic Floating Analog Joystick (centers wherever finger touches on left half) */}
        <div
          ref={joystickRef}
          className={`${
            isActive
              ? 'fixed -translate-x-1/2 -translate-y-1/2 border-blue-400/55 opacity-85'
              : 'absolute bottom-4 left-4 sm:bottom-10 sm:left-10 border-white/15 opacity-35'
          } w-28 h-28 sm:w-40 sm:h-40 bg-white/5 border-2 sm:border-4 rounded-full pointer-events-none backdrop-blur-sm flex items-center justify-center transition-opacity touch-none`}
          style={isActive ? { left: joystickOrigin.x, top: joystickOrigin.y } : undefined}
        >
          <div
            className="w-11 h-11 sm:w-16 sm:h-16 bg-white/25 border-2 sm:border-4 border-white/30 rounded-full shadow-xl absolute pointer-events-none"
            style={{ transform: `translate(${knobPos.x}px, ${knobPos.y}px)` }}
          ></div>
        </div>
      </div>
    );
  },
);
