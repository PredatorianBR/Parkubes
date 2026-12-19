import React, { useEffect, useState } from 'react';
import { GameSettings, PowerupDensity, PowerupType } from '../../types';
import {
  computeNormalizedBiomeShares,
  MAP_PRESETS,
  MapPreset,
  StructuralBiomeKey,
} from '../../utils/mapPresets';
import { soundEffects, SoundVolumes } from '../../utils/soundEffects';
import { ALL_POWERUP_TYPES, POWERUP_DENSITY_COUNTS, POWERUP_META } from '../../utils/powerups';
import { AI_PALETTE, MAX_AI_COUNT, MIN_AI_COUNT, clampAiCount } from '../../utils/aiSquad';
import { useViewport } from '../../hooks/useViewport';

interface MapSettingsPanelProps {
  settings: GameSettings;
  updateSetting: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
  updateRatio: (key: keyof GameSettings['ratios'], value: number) => void;
  resetRatios: () => void;
  applyMapPreset?: (preset: MapPreset) => void;
}

type WorkshopTab = 'scenario' | 'terrain' | 'match' | 'audio';

const DENSITY_OPTIONS: readonly { id: PowerupDensity; label: string }[] = [
  { id: 'low', label: 'BAIXA' },
  { id: 'normal', label: 'NORMAL' },
  { id: 'high', label: 'ALTA' },
];

const BIOME_META: readonly {
  key: StructuralBiomeKey;
  label: string;
  color: string;
}[] = [
  { key: 'farm', label: 'PLANTAÇÕES', color: '#eab308' },
  { key: 'house', label: 'CASAS', color: '#38bdf8' },
  { key: 'shop', label: 'COMÉRCIOS', color: '#ec4899' },
  { key: 'highrise', label: 'PRÉDIOS', color: '#94a3b8' },
  { key: 'factory', label: 'FÁBRICAS', color: '#f97316' },
  { key: 'ruins', label: 'RUÍNAS', color: '#b45309' },
  { key: 'bushes', label: 'ARBUSTOS', color: '#16a34a' },
];

const sliderPct = (value: number, min: number, max: number): number => {
  if (max <= min) return 0;
  return Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
};

export const MapSettingsPanel: React.FC<MapSettingsPanelProps> = React.memo(
  ({ settings, updateSetting, updateRatio, resetRatios, applyMapPreset }) => {
    const viewport = useViewport();
    const isCompactLandscape = viewport.isCompactLandscape;

    const [activeTab, setActiveTab] = useState<WorkshopTab>('scenario');
    const [volumes, setVolumes] = useState<SoundVolumes>(() => soundEffects.getVolumes());

    useEffect(() => {
      if (activeTab === 'audio') {
        setVolumes(soundEffects.getVolumes());
      }
    }, [activeTab]);

    const handleVolumeChange = (channel: keyof SoundVolumes, pct: number) => {
      setVolumes(soundEffects.setVolume(channel, pct / 100));
      soundEffects.playVolumePreview(channel);
    };

    const { shares, effectiveCoveragePct } = computeNormalizedBiomeShares(settings.ratios);

    const aiCount = clampAiCount(settings.aiCount ?? 1);
    const powerupsEnabled = settings.powerupsEnabled ?? true;
    const powerupDensity: PowerupDensity = settings.powerupDensity ?? 'normal';
    const enabledPowerups: PowerupType[] =
      settings.enabledPowerups && settings.enabledPowerups.length > 0
        ? settings.enabledPowerups
        : [...ALL_POWERUP_TYPES];

    const togglePowerupType = (type: PowerupType) => {
      const hasType = enabledPowerups.includes(type);
      if (hasType && enabledPowerups.length <= 1) {
        soundEffects.playUi('back');
        return;
      }
      soundEffects.playUi('toggle');
      const next = hasType
        ? enabledPowerups.filter((t) => t !== type)
        : [...enabledPowerups, type];
      updateSetting('enabledPowerups', next);
    };

    const activePresetId = MAP_PRESETS.find(
      (p) =>
        p.riverWidth === settings.riverWidth &&
        p.ratios.farm === settings.ratios.farm &&
        p.ratios.house === settings.ratios.house &&
        p.ratios.shop === settings.ratios.shop &&
        p.ratios.highrise === settings.ratios.highrise &&
        p.ratios.factory === settings.ratios.factory &&
        p.ratios.ruins === settings.ratios.ruins &&
        p.ratios.bushes === settings.ratios.bushes,
    )?.id;

    return (
      <div className={`w-full text-left flex flex-col ${isCompactLandscape ? 'gap-2' : 'gap-3'}`}>
        {/* TACTILE TAB BAR */}
        <div className="grid grid-cols-4 gap-1 game-subpanel p-1.5">
          {(
            [
              { id: 'scenario', label: '🗺️ CENÁRIO' },
              { id: 'terrain', label: '🏗️ TERRENO' },
              { id: 'match', label: '⚡ PARTIDA' },
              { id: 'audio', label: '🔊 ÁUDIO' },
            ] as const
          ).map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  if (activeTab !== tab.id) soundEffects.playUi('tab');
                  setActiveTab(tab.id);
                }}
                className={`pixel-font text-[9px] sm:text-[11px] ${
                  isCompactLandscape ? 'py-1.5' : 'py-2'
                } px-1 rounded-lg transition-all whitespace-nowrap ${
                  isActive
                    ? 'game-btn game-btn-gold'
                    : 'text-[#b7c8e6] hover:text-white hover:bg-white/5 border-2 border-transparent'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: CENÁRIO & MAPA/RIO */}
        {activeTab === 'scenario' && (
          <div
            className={isCompactLandscape ? 'grid grid-cols-2 gap-2.5 items-start' : 'space-y-3'}
          >
            <div className={`game-subpanel ${isCompactLandscape ? 'p-2.5' : 'p-3'}`}>
              <div className="flex justify-between items-center mb-2">
                <h3 className="pixel-font text-xs sm:text-sm text-[#ffd84d] tracking-wide">
                  CENÁRIOS PRONTOS
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    soundEffects.playUi('dice');
                    resetRatios();
                  }}
                  className="game-btn game-btn-sky pixel-font text-[10px] px-2.5 py-1"
                >
                  🎲 ALEATÓRIO
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {MAP_PRESETS.map((preset) => {
                  const isSelected = activePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        soundEffects.playUi('select');
                        applyMapPreset?.(preset);
                      }}
                      title={preset.description}
                      className={`game-btn px-2 py-2 text-xs font-bold flex items-center justify-center gap-1.5 ${
                        isSelected ? 'game-btn-gold' : 'game-btn-slate'
                      }`}
                    >
                      <span className="text-base leading-none">{preset.emoji}</span>
                      <span className="truncate game-ui">{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className={`game-subpanel ${isCompactLandscape ? 'p-2.5 space-y-2' : 'p-3 space-y-3'}`}
            >
              <h3 className="pixel-font text-xs sm:text-sm text-[#56ccf2] tracking-wide">
                🌊 TAMANHO & RIO
              </h3>
              <div className={isCompactLandscape ? 'space-y-2' : 'space-y-2.5'}>
                <div className="flex flex-col gap-1">
                  <label className="game-ui text-xs font-semibold text-[#b7c8e6] flex justify-between">
                    <span>Tamanho do Mapa</span>
                    <span className="text-[#ffd84d] font-bold">{settings.worldSize}</span>
                  </label>
                  <input
                    type="range"
                    min="20"
                    max="80"
                    step="10"
                    value={settings.worldSize}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      soundEffects.playUi('slider', { pitch: sliderPct(val, 20, 80) / 100 });
                      updateSetting('worldSize', val);
                    }}
                    className="game-slider"
                    style={
                      {
                        '--pct': `${sliderPct(settings.worldSize, 20, 80)}%`,
                        '--slider-color': '#ffd84d',
                      } as React.CSSProperties
                    }
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="game-ui text-xs font-semibold text-[#b7c8e6] flex justify-between">
                    <span>Largura do Rio</span>
                    <span className="text-[#56ccf2] font-bold">
                      {settings.riverWidth === 0 ? 'OFF' : settings.riverWidth}
                    </span>
                  </label>
                  <input
                    type="range"
                    min="0"
                    max="5"
                    step="1"
                    value={settings.riverWidth}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      soundEffects.playUi('slider', { pitch: sliderPct(val, 0, 5) / 100 });
                      updateSetting('riverWidth', val);
                    }}
                    className="game-slider"
                    style={
                      {
                        '--pct': `${sliderPct(settings.riverWidth, 0, 5)}%`,
                        '--slider-color': '#38bdf8',
                      } as React.CSSProperties
                    }
                  />
                </div>

                <div
                  className={`flex flex-col gap-1 ${settings.riverWidth === 0 ? 'opacity-45' : ''}`}
                >
                  <label className="game-ui text-xs font-semibold text-[#b7c8e6] flex justify-between">
                    <span>Correnteza</span>
                    <span className="text-[#38bdf8] font-bold">
                      {settings.riverWidth === 0 ? '-' : Math.floor(settings.riverFlow)}
                    </span>
                  </label>
                  <input
                    type="range"
                    min="1"
                    max="5"
                    step="1"
                    value={Math.floor(settings.riverFlow)}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      soundEffects.playUi('slider', { pitch: sliderPct(val, 1, 5) / 100 });
                      updateSetting('riverFlow', val);
                    }}
                    className="game-slider"
                    disabled={settings.riverWidth === 0}
                    style={
                      {
                        '--pct': `${sliderPct(Math.floor(settings.riverFlow), 1, 5)}%`,
                        '--slider-color': '#22d3ee',
                      } as React.CSSProperties
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: TERRENO & CONSTRUÇÕES */}
        {activeTab === 'terrain' && (
          <div
            className={`game-subpanel ${isCompactLandscape ? 'p-2.5 space-y-2' : 'p-3 space-y-3'}`}
          >
            <div className="flex justify-between items-center">
              <h3 className="pixel-font text-xs sm:text-sm text-[#56ccf2] tracking-wide">
                PROPORÇÃO DE CONSTRUÇÕES
              </h3>
              <span className="game-ui text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#16a34a]/25 border border-[#4ade80]/50 text-[#4ade80]">
                Densidade {Math.round(effectiveCoveragePct)}%
              </span>
            </div>

            {/* Beveled stacked biome composition gauge */}
            <div className="w-full h-3.5 rounded-full overflow-hidden bg-[#0a1222] border-2 border-[#0a1222] shadow-inner flex">
              {BIOME_META.map((b) => {
                const pct = shares[b.key];
                if (pct <= 0.5) return null;
                return (
                  <div
                    key={b.key}
                    style={{ width: `${pct}%`, backgroundColor: b.color }}
                    className="h-full transition-all duration-150 border-r border-[#0a1222]/60 last:border-r-0"
                    title={`${b.label}: ${Math.round(pct)}%`}
                  />
                );
              })}
            </div>

            <div
              className={`grid ${
                isCompactLandscape
                  ? 'grid-cols-2 gap-x-3 gap-y-2'
                  : 'grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5'
              }`}
            >
              {BIOME_META.map((b) => {
                const rawVal = settings.ratios[b.key];
                const clampedVal = Math.min(60, rawVal);
                const realShare = Math.round(shares[b.key]);
                return (
                  <div key={b.key} className="flex flex-col gap-1">
                    <div className="flex justify-between items-center">
                      <label className="game-ui text-xs font-semibold text-[#e2ecf8] flex items-center gap-1.5">
                        <span
                          className="inline-block w-2.5 h-2.5 rounded-sm border border-[#0a1222]"
                          style={{ backgroundColor: b.color }}
                        />
                        {b.label}
                      </label>
                      <span className="game-ui text-xs font-bold text-white">
                        {rawVal}
                        <span className="text-[#8ba2c7] ml-1">({realShare}%)</span>
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="60"
                      step="2"
                      value={clampedVal}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        soundEffects.playUi('slider', { pitch: sliderPct(val, 0, 60) / 100 });
                        updateRatio(b.key, val);
                      }}
                      className="game-slider"
                      style={
                        {
                          '--pct': `${sliderPct(clampedVal, 0, 60)}%`,
                          '--slider-color': b.color,
                        } as React.CSSProperties
                      }
                    />
                  </div>
                );
              })}

              {/* Flores / Gramado */}
              <div
                className={`flex flex-col gap-1 ${
                  isCompactLandscape ? 'col-span-2' : 'sm:col-span-2'
                }`}
              >
                <div className="flex justify-between items-center">
                  <label className="game-ui text-xs font-semibold text-[#e2ecf8] flex items-center gap-1.5">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm border border-[#0a1222] bg-[#4ade80]" />
                    FLORES / GRAMADO
                  </label>
                  <span className="game-ui text-xs font-bold text-[#4ade80]">
                    {settings.ratios.foliage}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  value={settings.ratios.foliage}
                  onChange={(e) => {
                    const val = parseInt(e.target.value, 10);
                    soundEffects.playUi('slider', { pitch: sliderPct(val, 0, 100) / 100 });
                    updateRatio('foliage', val);
                  }}
                  className="game-slider"
                  style={
                    {
                      '--pct': `${sliderPct(settings.ratios.foliage, 0, 100)}%`,
                      '--slider-color': '#4ade80',
                    } as React.CSSProperties
                  }
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: PARTIDA (IAS & POWERUPS) */}
        {activeTab === 'match' && (
          <div className={isCompactLandscape ? 'grid grid-cols-2 gap-2.5 items-start' : 'space-y-3'}>
            {/* AI Count */}
            <div
              className={`game-subpanel ${isCompactLandscape ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="pixel-font text-xs sm:text-sm text-[#fb7185] tracking-wide">
                  🤖 ADVERSÁRIOS (IAS)
                </h3>
                <span className="game-ui text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#e11d48]/25 border border-[#fb7185]/50 text-[#fda4af]">
                  {aiCount} {aiCount === 1 ? 'IA' : 'IAs'}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {Array.from(
                  { length: MAX_AI_COUNT - MIN_AI_COUNT + 1 },
                  (_, i) => MIN_AI_COUNT + i,
                ).map((n) => {
                  const selected = aiCount === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        soundEffects.playUi('select');
                        updateSetting('aiCount', n);
                      }}
                      className={`game-btn py-2 px-1 flex flex-col items-center justify-center gap-1 rounded-xl ${
                        selected ? 'game-btn-gold' : 'game-btn-slate'
                      }`}
                    >
                      <span className="pixel-font text-sm leading-none">{n}</span>
                      <div className="flex items-center justify-center gap-0.5">
                        {Array.from({ length: n }, (__, idx) => (
                          <span
                            key={idx}
                            className="w-2 h-2 rounded-sm border border-[#0a1222]"
                            style={{ backgroundColor: AI_PALETTE[idx] }}
                          />
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="game-ui text-[11px] text-[#b7c8e6] leading-snug">
                No Esconde-Esconde, cada IA extra patrulha uma área diferente e adiciona{' '}
                <strong className="text-[#ffd84d]">+10s</strong> quando você é o Pegador.
              </p>
            </div>

            {/* Powerups Controls */}
            <div
              className={`game-subpanel ${isCompactLandscape ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="pixel-font text-xs sm:text-sm text-[#ffd84d] tracking-wide">
                  ⚡ POWERUPS
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    soundEffects.playUi('toggle');
                    updateSetting('powerupsEnabled', !powerupsEnabled);
                  }}
                  aria-pressed={powerupsEnabled}
                  className={`game-btn px-3 py-1 pixel-font text-[10px] rounded-lg ${
                    powerupsEnabled ? 'game-btn-green' : 'game-btn-slate'
                  }`}
                >
                  {powerupsEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className={powerupsEnabled ? 'space-y-2.5' : 'space-y-2.5 opacity-45 pointer-events-none'}>
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <span className="game-ui text-[11px] font-semibold text-[#e2ecf8]">
                      Densidade no Mapa
                    </span>
                    <span className="game-ui text-[11px] font-bold text-[#ffd84d]">
                      {POWERUP_DENSITY_COUNTS[powerupDensity]} itens
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {DENSITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          soundEffects.playUi('select');
                          updateSetting('powerupDensity', opt.id);
                        }}
                        className={`game-btn py-1.5 px-2 pixel-font text-[10px] rounded-lg ${
                          powerupDensity === opt.id ? 'game-btn-amber' : 'game-btn-slate'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="game-ui text-[11px] font-semibold text-[#e2ecf8] block mb-1.5">
                    Tipos Ativos ({enabledPowerups.length}/{ALL_POWERUP_TYPES.length})
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {ALL_POWERUP_TYPES.map((type) => {
                      const meta = POWERUP_META[type];
                      const active = enabledPowerups.includes(type);
                      return (
                        <button
                          key={type}
                          type="button"
                          onClick={() => togglePowerupType(type)}
                          aria-pressed={active}
                          className={`game-btn px-2 py-1.5 rounded-lg flex items-center gap-1.5 text-left transition-all ${
                            active ? 'bg-[#1f3358] text-white' : 'bg-[#0a1222]/60 text-[#64748b]'
                          }`}
                          style={{
                            borderColor: active ? meta.color : '#0a1222',
                          }}
                        >
                          <span className="text-sm leading-none">{meta.emoji}</span>
                          <span className="game-ui text-[10px] font-bold truncate">
                            {meta.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: ÁUDIO & VOLUMES */}
        {activeTab === 'audio' && (
          <div
            className={`game-subpanel ${isCompactLandscape ? 'p-2.5 space-y-2' : 'p-3 space-y-3'}`}
          >
            <h3 className="pixel-font text-xs sm:text-sm text-[#4ade80] tracking-wide">
              🔊 MIXER DE ÁUDIO
            </h3>
            <div
              className={`grid ${
                isCompactLandscape
                  ? 'grid-cols-2 gap-x-3 gap-y-2'
                  : 'grid-cols-1 sm:grid-cols-2 gap-3'
              }`}
            >
              {[
                {
                  key: 'master' as const,
                  label: 'Volume Geral',
                  color: '#4ade80',
                  spanFull: true,
                },
                { key: 'ui' as const, label: 'Interface (UI)', color: '#2dd4bf', spanFull: false },
                {
                  key: 'footsteps' as const,
                  label: 'Seus Passos',
                  color: '#38bdf8',
                  spanFull: false,
                },
                {
                  key: 'opponent' as const,
                  label: 'Adversário',
                  color: '#fb7185',
                  spanFull: false,
                },
                {
                  key: 'effects' as const,
                  label: 'Efeitos & Portas',
                  color: '#ffd84d',
                  spanFull: false,
                },
              ].map((item) => {
                const pct = Math.round(volumes[item.key] * 100);
                return (
                  <div
                    key={item.key}
                    className={`flex flex-col gap-1 ${
                      item.spanFull ? (isCompactLandscape ? 'col-span-2' : 'sm:col-span-2') : ''
                    }`}
                  >
                    <label className="game-ui text-xs font-semibold text-[#e2ecf8] flex justify-between">
                      <span>{item.label}</span>
                      <span className="font-bold" style={{ color: item.color }}>
                        {pct}%
                      </span>
                    </label>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="5"
                      value={pct}
                      onChange={(e) => handleVolumeChange(item.key, parseInt(e.target.value, 10))}
                      className="game-slider"
                      style={
                        {
                          '--pct': `${pct}%`,
                          '--slider-color': item.color,
                        } as React.CSSProperties
                      }
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  },
);
