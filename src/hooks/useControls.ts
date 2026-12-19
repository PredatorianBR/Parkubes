import { useEffect, useRef } from 'react';

const PREVENT_DEFAULT_KEYS = new Set([
  ' ',
  'arrowup',
  'arrowdown',
  'arrowleft',
  'arrowright',
]);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return type !== 'button' && type !== 'submit' && type !== 'reset';
  }
  return false;
}

export const useControls = () => {
  const keys = useRef<{
    [key: string]: boolean | { x: number; y: number } | undefined;
    analog?: { x: number; y: number };
  }>({});

  useEffect(() => {
    const codeToKey = new Map<string, string>();
    const resetAllControls = () => {
      codeToKey.clear();
      const state = keys.current;
      for (const k of Object.keys(state)) {
        if (k === 'analog') {
          state.analog = { x: 0, y: 0 };
        } else {
          state[k] = false;
        }
      }
    };

    const down = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      const key = e.key.toLowerCase();
      if (PREVENT_DEFAULT_KEYS.has(key)) {
        e.preventDefault();
      }
      if (e.code) {
        codeToKey.set(e.code, key);
      }
      keys.current[key] = true;
    };
    const up = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      keys.current[key] = false;
      if (e.code) {
        const mapped = codeToKey.get(e.code);
        if (mapped !== undefined) {
          keys.current[mapped] = false;
          codeToKey.delete(e.code);
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) resetAllControls();
    };

    // Custom events for touch/click controls
    const virtualDown = (e: Event) => {
      const customEvent = e as CustomEvent<{ key: string }>;
      if (customEvent.detail?.key) keys.current[customEvent.detail.key.toLowerCase()] = true;
    };
    const virtualUp = (e: Event) => {
      const customEvent = e as CustomEvent<{ key: string }>;
      if (customEvent.detail?.key) keys.current[customEvent.detail.key.toLowerCase()] = false;
    };

    // Analog Joystick Events
    const joystickMove = (e: Event) => {
      const customEvent = e as CustomEvent<{ x: number; y: number }>;
      if (customEvent.detail)
        keys.current.analog = { x: customEvent.detail.x, y: customEvent.detail.y };
    };
    const joystickEnd = () => {
      keys.current.analog = { x: 0, y: 0 };
    };

    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', resetAllControls);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('game-control-down', virtualDown);
    window.addEventListener('game-control-up', virtualUp);
    window.addEventListener('game-joystick-move', joystickMove);
    window.addEventListener('game-joystick-end', joystickEnd);

    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', resetAllControls);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('game-control-down', virtualDown);
      window.removeEventListener('game-control-up', virtualUp);
      window.removeEventListener('game-joystick-move', joystickMove);
      window.removeEventListener('game-joystick-end', joystickEnd);
    };
  }, []);

  return keys;
};
