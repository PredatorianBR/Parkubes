import { create } from 'zustand';

const DEV_SETTINGS_STORAGE_KEY = 'parkubes_devtools_settings';
const ZOOM_DEFAULT_VERSION = 3;

export const DEFAULT_CAMERA_ZOOM = 22;
export const MIN_CAMERA_ZOOM = 10;
export const MAX_PAUSE_CAMERA_ZOOM = 60;

export interface MenuMapFrame {
  topPx: number;
  bottomPx: number;
  isStacked: boolean;
}

export interface DevSettings {
  showDevTools: boolean;
  showPerf: boolean;
  perfPosition: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  ambientIntensity: number;
  sunIntensity: number;
  sunAzimuth: number;
  sunElevation: number;
  shadowsEnabled: boolean;
  fogDensity: number;
  showPerfMonitor: boolean;
  cameraZoom: number;
  cameraFollow: boolean;
  freeCamera: boolean;
  showGrid: boolean;
  showCollision: boolean;
  showOcclusion: boolean;
  showAIPath: boolean;
  alwaysShowAI: boolean;
  showWireframe: boolean;
  addDestinationMode: boolean;
  godMode: boolean;
  freezeTimer: boolean;
  devToolsWidth: number;
  devToolsOpacity: number;
}

export const DEFAULT_DEV_SETTINGS: DevSettings = {
  showDevTools: false,
  showPerf: false,
  perfPosition: 'bottom-left',
  ambientIntensity: 0.4,
  sunIntensity: 2.0,
  sunAzimuth: 345,
  sunElevation: 55,
  shadowsEnabled: true,
  fogDensity: 0.005,
  showPerfMonitor: false,
  cameraZoom: DEFAULT_CAMERA_ZOOM,
  cameraFollow: true,
  freeCamera: false,
  showGrid: false,
  showCollision: false,
  showOcclusion: false,
  showAIPath: false,
  alwaysShowAI: false,
  showWireframe: true,
  addDestinationMode: false,
  godMode: false,
  freezeTimer: false,
  devToolsWidth: 380,
  devToolsOpacity: 1.0,
};

function getInitialDefaultDevSettings(): DevSettings {
  return { ...DEFAULT_DEV_SETTINGS };
}

function loadDevSettings(): DevSettings {
  const defaults = getInitialDefaultDevSettings();
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return defaults;
    }
    const raw = window.localStorage.getItem(DEV_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return defaults;
    }

    const record = parsed as Record<string, unknown>;
    const merged: DevSettings = { ...defaults };
    for (const key of Object.keys(DEFAULT_DEV_SETTINGS) as (keyof DevSettings)[]) {
      const value = record[key];
      const defaultValue = DEFAULT_DEV_SETTINGS[key];
      if (
        typeof value === typeof defaultValue &&
        (typeof value !== 'number' || Number.isFinite(value))
      ) {
        (merged as unknown as Record<string, unknown>)[key] = value;
      }
    }
    const zoomDefaultVersion =
      typeof record._zoomDefaultVersion === 'number' ? record._zoomDefaultVersion : 1;
    if (
      zoomDefaultVersion < ZOOM_DEFAULT_VERSION &&
      (merged.cameraZoom === 24 || merged.cameraZoom === 25)
    ) {
      merged.cameraZoom = DEFAULT_CAMERA_ZOOM;
    }
    return merged;
  } catch {
    return defaults;
  }
}

function saveDevSettings(settings: DevSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      DEV_SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...settings, _zoomDefaultVersion: ZOOM_DEFAULT_VERSION }),
    );
  } catch {
    // Ignore storage quota or private-mode errors safely
  }
}

interface GameStoreState {
  // Dev & Perf settings
  devSettings: DevSettings;
  setDevSettings: (settings: Partial<DevSettings>) => void;
  togglePerf: () => void;
  toggleDevTools: () => void;

  // Sound / Audio settings
  soundEnabled: boolean;
  musicVolume: number;
  sfxVolume: number;
  setSoundEnabled: (enabled: boolean) => void;
  setVolume: (type: 'music' | 'sfx', volume: number) => void;

  // Main menu layout band for centering the background map between title and bottom dock
  menuMapFrame: MenuMapFrame | null;
  setMenuMapFrame: (frame: MenuMapFrame | null) => void;
}

export const useGameStore = create<GameStoreState>((set) => ({
  devSettings: loadDevSettings(),
  setDevSettings: (newSettings) =>
    set((state) => {
      let hasChange = false;
      for (const key of Object.keys(newSettings) as (keyof DevSettings)[]) {
        if (newSettings[key] !== state.devSettings[key]) {
          hasChange = true;
          break;
        }
      }
      if (!hasChange) return state;

      const nextDevSettings = { ...state.devSettings, ...newSettings };
      saveDevSettings(nextDevSettings);
      return { devSettings: nextDevSettings };
    }),
  togglePerf: () =>
    set((state) => {
      const nextDevSettings = {
        ...state.devSettings,
        showPerf: !state.devSettings.showPerf,
      };
      saveDevSettings(nextDevSettings);
      return { devSettings: nextDevSettings };
    }),
  toggleDevTools: () =>
    set((state) => {
      const nextDevSettings = {
        ...state.devSettings,
        showDevTools: !state.devSettings.showDevTools,
      };
      saveDevSettings(nextDevSettings);
      return { devSettings: nextDevSettings };
    }),

  soundEnabled: true,
  musicVolume: 0.7,
  sfxVolume: 0.8,
  setSoundEnabled: (enabled) => set({ soundEnabled: enabled }),
  setVolume: (type, volume) => set({ [type === 'music' ? 'musicVolume' : 'sfxVolume']: volume }),

  menuMapFrame: null,
  setMenuMapFrame: (frame) =>
    set((state) => {
      const prev = state.menuMapFrame;
      if (prev === frame) return state;
      if (
        prev &&
        frame &&
        prev.isStacked === frame.isStacked &&
        Math.abs(prev.topPx - frame.topPx) < 1 &&
        Math.abs(prev.bottomPx - frame.bottomPx) < 1
      ) {
        return state;
      }
      return { menuMapFrame: frame };
    }),
}));
