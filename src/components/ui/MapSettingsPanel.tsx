import React, { useState } from 'react';
import { GameSettings } from '../../types';
import {
  computeNormalizedBiomeShares,
  MAP_PRESETS,
  MapPreset,
  StructuralBiomeKey,
} from '../../utils/mapPresets';
import { soundEffects, SoundVolumes } from '../../utils/soundEffects';

interface MapSettingsPanelProps {
  settings: GameSettings;
  updateSetting: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
  updateRatio: (key: keyof GameSettings['ratios'], value: number) => void;
  resetRatios: () => void;
  applyMapPreset?: (preset: MapPreset) => void;
}

const BIOME_META: readonly {
  key: StructuralBiomeKey;
  label: string;
  accentClass: string;
  barClass: string;
}[] = [
  { key: 'farm', label: 'PLANTAÇÕES', accentClass: 'accent-green-500', barClass: 'bg-green-500' },
  { key: 'house', label: 'CASAS', accentClass: 'accent-sky-400', barClass: 'bg-sky-400' },
  { key: 'highrise', label: 'PRÉDIOS', accentClass: 'accent-purple-400', barClass: 'bg-purple-400' },
  { key: 'factory', label: 'FÁBRICAS', accentClass: 'accent-slate-400', barClass: 'bg-slate-400' },
  { key: 'ruins', label: 'RUÍNAS', accentClass: 'accent-amber-600', barClass: 'bg-amber-600' },
];

export const MapSettingsPanel: React.FC<MapSettingsPanelProps> = React.memo(
  ({ settings, updateSetting, updateRatio, resetRatios, applyMapPreset }) => {
    const [volumes, setVolumes] = useState<SoundVolumes>(() => soundEffects.getVolumes());
    const handleVolumeChange = (channel: keyof SoundVolumes, pct: number) => {
      setVolumes(soundEffects.setVolume(channel, pct / 100));
      soundEffects.playVolumePreview(channel);
    };

    const { shares, effectiveCoveragePct } = computeNormalizedBiomeShares(settings.ratios);

    const activePresetId = MAP_PRESETS.find(
      (p) =>
        p.riverWidth === settings.riverWidth &&
        p.ratios.farm === settings.ratios.farm &&
        p.ratios.house === settings.ratios.house &&
        p.ratios.highrise === settings.ratios.highrise &&
        p.ratios.factory === settings.ratios.factory &&
        p.ratios.ruins === settings.ratios.ruins,
    )?.id;

    return (
      <div className="w-full bg-white/5 p-3 sm:p-5 rounded-xl border border-white/10 mb-3 sm:mb-6 space-y-2.5 sm:space-y-3.5 text-left max-h-[52vh] sm:max-h-[60vh] overflow-y-auto">
        {/* CENÁRIOS PRONTOS */}
        <div>
          <div className="flex justify-between items-center border-b border-white/10 pb-1.5 mb-2">
            <h3 className="pixel-font text-[10px] sm:text-xs text-yellow-300">CENÁRIOS</h3>
            <button
              type="button"
              onClick={resetRatios}
              className="pixel-font text-[9px] text-cyan-300 hover:text-white border border-cyan-400/40 px-2 py-0.5 rounded bg-cyan-900/30 hover:bg-cyan-700/40 transition-colors"
            >
              🎲 ALEATÓRIO
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {MAP_PRESETS.map((preset) => {
              const isSelected = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyMapPreset?.(preset)}
                  title={preset.description}
                  className={`px-2 py-1.5 rounded-lg border text-[10px] font-bold transition-all flex items-center justify-center gap-1 ${
                    isSelected
                      ? 'bg-yellow-500/25 border-yellow-400 text-yellow-200 shadow-sm'
                      : 'bg-black/35 border-white/10 text-gray-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span>{preset.emoji}</span>
                  <span className="truncate">{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* GERAL: TAMANHO & RIO */}
        <div>
          <h3 className="pixel-font text-[10px] sm:text-xs text-blue-300 border-b border-white/10 pb-1 mb-2">
            MAPA & RIO
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
            <div className="flex flex-col gap-1">
              <label className="pixel-font text-[9px] sm:text-[10px] text-gray-400 flex justify-between">
                TAMANHO <span className="text-white">{settings.worldSize}</span>
              </label>
              <input
                type="range"
                min="20"
                max="80"
                step="10"
                value={settings.worldSize}
                onChange={(e) => updateSetting('worldSize', parseInt(e.target.value))}
                className="w-full accent-yellow-400"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="pixel-font text-[9px] sm:text-[10px] text-gray-400 flex justify-between">
                LARG. RIO{' '}
                <span className="text-white">
                  {settings.riverWidth === 0 ? 'OFF' : settings.riverWidth}
                </span>
              </label>
              <input
                type="range"
                min="0"
                max="5"
                step="1"
                value={settings.riverWidth}
                onChange={(e) => updateSetting('riverWidth', parseInt(e.target.value))}
                className="w-full accent-blue-500"
              />
            </div>

            <div className={`flex flex-col gap-1 ${settings.riverWidth === 0 ? 'opacity-40' : ''}`}>
              <label className="pixel-font text-[9px] sm:text-[10px] text-gray-400 flex justify-between">
                CORRENTEZA{' '}
                <span className="text-white">
                  {settings.riverWidth === 0 ? '-' : Math.floor(settings.riverFlow)}
                </span>
              </label>
              <input
                type="range"
                min="1"
                max="5"
                step="1"
                value={Math.floor(settings.riverFlow)}
                onChange={(e) => updateSetting('riverFlow', parseInt(e.target.value))}
                className={`w-full accent-cyan-400 ${settings.riverWidth === 0 ? 'cursor-not-allowed' : ''}`}
                disabled={settings.riverWidth === 0}
              />
            </div>
          </div>
        </div>

        {/* COMPOSIÇÃO PROPORCIONAL DE CONSTRUÇÕES */}
        <div>
          <div className="flex justify-between items-center border-b border-white/10 pb-1 mb-2">
            <h3 className="pixel-font text-[10px] sm:text-xs text-blue-300">
              CONSTRUÇÕES (PROPORÇÃO)
            </h3>
            <span className="font-mono text-[10px] text-emerald-300">
              Densidade: {Math.round(effectiveCoveragePct)}%
            </span>
          </div>

          {/* Barra empilhada da distribuição real normalizada */}
          <div className="w-full h-2.5 rounded-full overflow-hidden bg-black/50 border border-white/10 flex mb-2.5">
            {BIOME_META.map((b) => {
              const pct = shares[b.key];
              if (pct <= 0.5) return null;
              return (
                <div
                  key={b.key}
                  style={{ width: `${pct}%` }}
                  className={`${b.barClass} h-full transition-all duration-150`}
                  title={`${b.label}: ${Math.round(pct)}%`}
                />
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
            {BIOME_META.map((b) => {
              const rawVal = settings.ratios[b.key];
              const realShare = Math.round(shares[b.key]);
              return (
                <div key={b.key} className="flex flex-col gap-0.5">
                  <div className="flex justify-between items-center">
                    <label className="pixel-font text-[9px] sm:text-[10px] text-gray-300 flex items-center gap-1.5">
                      <span className={`inline-block w-2 h-2 rounded-full ${b.barClass}`} />
                      {b.label}
                    </label>
                    <span className="font-mono text-[10px] text-white">
                      {rawVal}
                      <span className="text-gray-400 ml-1">({realShare}%)</span>
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="60"
                    step="2"
                    value={Math.min(60, rawVal)}
                    onChange={(e) => updateRatio(b.key, parseInt(e.target.value))}
                    className={`w-full ${b.accentClass}`}
                  />
                </div>
              );
            })}

            {/* Decoração Natural independente (não reduz construções) */}
            <div className="flex flex-col gap-0.5">
              <div className="flex justify-between items-center">
                <label className="pixel-font text-[9px] sm:text-[10px] text-gray-300 flex items-center gap-1.5">
                  <span className="inline-block w-2 h-2 rounded-full bg-pink-500" />
                  FLORES / GRAMADO
                </label>
                <span className="font-mono text-[10px] text-white">{settings.ratios.foliage}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={settings.ratios.foliage}
                onChange={(e) => updateRatio('foliage', parseInt(e.target.value))}
                className="w-full accent-pink-500"
              />
            </div>
          </div>
        </div>

        {/* ÁUDIO & VOLUMES */}
        <div>
          <h3 className="pixel-font text-[10px] sm:text-xs text-emerald-300 border-b border-white/10 pb-1 mb-2">
            🔊 ÁUDIO & VOLUMES
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
            <div className="flex flex-col gap-1">
              <label className="pixel-font text-[9px] sm:text-[10px] text-gray-300 flex justify-between">
                GERAL <span className="text-white">{Math.round(volumes.master * 100)}%</span>
              </label>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={Math.round(volumes.master * 100)}
                onChange={(e) => handleVolumeChange('master', parseInt(e.target.value))}
                className="w-full accent-emerald-400"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="pixel-font text-[9px] sm:text-[10px] text-gray-300 flex justify-between">
                PASSOS <span className="text-white">{Math.round(volumes.footsteps * 100)}%</span>
              </label>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={Math.round(volumes.footsteps * 100)}
                onChange={(e) => handleVolumeChange('footsteps', parseInt(e.target.value))}
                className="w-full accent-cyan-400"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="pixel-font text-[9px] sm:text-[10px] text-gray-300 flex justify-between">
                ADVERSÁRIO <span className="text-white">{Math.round(volumes.opponent * 100)}%</span>
              </label>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={Math.round(volumes.opponent * 100)}
                onChange={(e) => handleVolumeChange('opponent', parseInt(e.target.value))}
                className="w-full accent-red-400"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="pixel-font text-[9px] sm:text-[10px] text-gray-300 flex justify-between">
                EFEITOS <span className="text-white">{Math.round(volumes.effects * 100)}%</span>
              </label>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={Math.round(volumes.effects * 100)}
                onChange={(e) => handleVolumeChange('effects', parseInt(e.target.value))}
                className="w-full accent-yellow-400"
              />
            </div>
          </div>
        </div>
      </div>
    );
  },
);
