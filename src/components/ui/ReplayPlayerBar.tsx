import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FullReplayController } from '../../types';
import { soundEffects } from '../../utils/soundEffects';
import { useViewport } from '../../hooks/useViewport';

interface ReplayPlayerBarProps {
  ctrlRef: React.MutableRefObject<FullReplayController>;
  onClose: () => void;
}

const SPEEDS = [0.25, 0.5, 1, 2] as const;

export const ReplayPlayerBar: React.FC<ReplayPlayerBarProps> = ({ ctrlRef, onClose }) => {
  const viewport = useViewport();
  const isCompact = viewport.isCompactHeight || viewport.isNarrow;

  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [hidden, setHidden] = useState(false);
  const isScrubbingRef = useRef(false);

  const handleTogglePlay = useCallback(() => {
    soundEffects.playUi('click');
    const c = ctrlRef.current;
    if (!c.playing && c.duration > 0 && c.time >= c.duration - 0.05) {
      c.seekTo = 0;
      c.time = 0;
    }
    c.playing = !c.playing;
    setPlaying(c.playing);
  }, [ctrlRef]);

  useEffect(() => {
    const sync = () => {
      const c = ctrlRef.current;
      if (!isScrubbingRef.current) {
        setTime(c.time);
      }
      setDuration(c.duration);
      setPlaying(c.playing);
      setSpeed(c.speed);
    };
    sync();
    const id = setInterval(sync, 80);
    return () => clearInterval(id);
  }, [ctrlRef]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        soundEffects.playUi('back');
        onClose();
      } else if (e.key === ' ' || e.code === 'Space') {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'BUTTON')) return;
        e.preventDefault();
        handleTogglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, handleTogglePlay]);

  const handleSkip = (delta: number) => {
    soundEffects.playUi('click');
    const c = ctrlRef.current;
    const next = Math.max(0, Math.min(c.duration, c.time + delta));
    c.seekTo = next;
    c.time = next;
    setTime(next);
  };

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    const c = ctrlRef.current;
    c.seekTo = val;
    c.time = val;
    setTime(val);
    soundEffects.playUi('slider', {
      pitch: c.duration > 0.01 ? val / c.duration : 0.5,
    });
  };

  const handleSpeed = (s: number) => {
    soundEffects.playUi('select');
    ctrlRef.current.speed = s;
    setSpeed(s);
  };

  const scrubPct = duration > 0.01 ? Math.max(0, Math.min(100, (time / duration) * 100)) : 0;

  if (hidden) {
    return (
      <div
        data-no-tap-jump="true"
        className="fixed z-[1002] flex items-center gap-2 pointer-events-auto select-none"
        style={{
          bottom: `calc(var(--safe-bottom, 0px) + ${isCompact ? 8 : 12}px)`,
          right: `calc(var(--safe-right, 0px) + ${isCompact ? 8 : 12}px)`,
        }}
      >
        <button
          type="button"
          onClick={() => {
            soundEffects.playUi('toggle');
            setHidden(false);
          }}
          className="game-icon-btn bg-[#1f3358] hover:bg-[#2a4575] px-3 py-1.5 text-white pixel-font text-xs"
        >
          🎬 Controles
        </button>
        <button
          type="button"
          onClick={() => {
            soundEffects.playUi('back');
            onClose();
          }}
          className="game-icon-btn bg-[#e11d48] hover:bg-[#f43f5e] px-2.5 py-1.5 text-white text-xs font-bold"
          title="Fechar Replay"
        >
          ✖
        </button>
      </div>
    );
  }

  return (
    <div
      data-no-tap-jump="true"
      className={`fixed left-1/2 -translate-x-1/2 z-[1002] w-[94vw] max-w-lg game-panel ${
        isCompact ? 'px-2.5 py-2' : 'px-3.5 py-2.5 sm:px-5 sm:py-3'
      } pointer-events-auto select-none`}
      style={{
        bottom: `calc(var(--safe-bottom, 0px) + ${isCompact ? 8 : 12}px)`,
        maxWidth:
          'calc(var(--app-w, 100vw) - var(--safe-left, 0px) - var(--safe-right, 0px) - 16px)',
      }}
    >
      {/* Timeline scrubber */}
      <div className={`flex items-center gap-2.5 ${isCompact ? 'mb-1.5' : 'mb-2.5'}`}>
        <span className="game-ui text-xs font-bold text-[#56ccf2] min-w-[40px]">
          {time.toFixed(1)}s
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(0.1, duration)}
          step={0.05}
          value={Math.min(time, Math.max(0.1, duration))}
          onPointerDown={() => {
            isScrubbingRef.current = true;
          }}
          onPointerUp={() => {
            isScrubbingRef.current = false;
          }}
          onPointerCancel={() => {
            isScrubbingRef.current = false;
          }}
          onBlur={() => {
            isScrubbingRef.current = false;
          }}
          onChange={handleScrub}
          className="game-slider flex-1"
          style={
            {
              '--pct': `${scrubPct}%`,
              '--slider-color': '#56ccf2',
            } as React.CSSProperties
          }
        />
        <span className="game-ui text-xs font-semibold text-[#8ba2c7] min-w-[40px] text-right">
          {duration.toFixed(1)}s
        </span>
      </div>

      {/* Transport & Speed controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleSkip(-3)}
            className="game-btn game-btn-slate px-2.5 py-1.5 pixel-font text-[11px] rounded-xl"
            title="Retroceder 3s"
          >
            ⏪ -3s
          </button>
          <button
            type="button"
            onClick={handleTogglePlay}
            className="game-btn game-btn-sky px-3.5 py-1.5 pixel-font text-xs min-w-[44px] rounded-xl"
            title={playing ? 'Pausar' : 'Reproduzir'}
          >
            {playing ? '⏸️' : '▶️'}
          </button>
          <button
            type="button"
            onClick={() => handleSkip(3)}
            className="game-btn game-btn-slate px-2.5 py-1.5 pixel-font text-[11px] rounded-xl"
            title="Avançar 3s"
          >
            +3s ⏩
          </button>
        </div>

        <div className="flex items-center gap-1 game-subpanel p-1 rounded-xl">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => handleSpeed(s)}
              className={`px-2 py-0.5 rounded-lg game-ui text-[11px] font-bold transition-all ${
                speed === s
                  ? 'bg-[#ffd84d] text-[#1f1404] border border-[#0a1222]'
                  : 'text-[#b7c8e6] hover:text-white'
              }`}
            >
              {s}x
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              soundEffects.playUi('toggle');
              setHidden(true);
            }}
            className="game-icon-btn bg-[#1f3358] hover:bg-[#2a4575] px-2.5 py-1.5 text-white text-xs"
            title="Ocultar controles"
          >
            👁️
          </button>
          <button
            type="button"
            onClick={() => {
              soundEffects.playUi('back');
              onClose();
            }}
            className="game-btn game-btn-red px-2.5 py-1.5 pixel-font text-[11px] rounded-xl"
          >
            ✖ Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
