import React, { useEffect, useState } from 'react';
import { FullReplayController } from '../../types';

interface ReplayPlayerBarProps {
  ctrlRef: React.MutableRefObject<FullReplayController>;
  onClose: () => void;
}

const SPEEDS = [0.25, 0.5, 1, 2] as const;

export const ReplayPlayerBar: React.FC<ReplayPlayerBarProps> = ({ ctrlRef, onClose }) => {
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const sync = () => {
      const c = ctrlRef.current;
      setTime(c.time);
      setDuration(c.duration);
      setPlaying(c.playing);
      setSpeed(c.speed);
    };
    sync();
    const id = setInterval(sync, 80);
    return () => clearInterval(id);
  }, [ctrlRef]);

  const handleTogglePlay = () => {
    const c = ctrlRef.current;
    if (!c.playing && c.duration > 0 && c.time >= c.duration - 0.05) {
      c.seekTo = 0;
      c.time = 0;
    }
    c.playing = !c.playing;
    setPlaying(c.playing);
  };

  const handleSkip = (delta: number) => {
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
  };

  const handleSpeed = (s: number) => {
    ctrlRef.current.speed = s;
    setSpeed(s);
  };

  if (hidden) {
    return (
      <div className="fixed bottom-3 right-3 z-[1002] flex items-center gap-1.5 pointer-events-auto select-none">
        <button
          type="button"
          onClick={() => setHidden(false)}
          className="px-3 py-1.5 rounded-full bg-black/70 hover:bg-black/85 active:scale-95 border border-white/20 backdrop-blur-md text-white text-xs font-bold shadow-lg transition-all"
        >
          🎬 Controles
        </button>
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1.5 rounded-full bg-red-500/80 hover:bg-red-500 active:scale-95 text-white text-xs font-bold shadow-lg transition-all"
          title="Fechar Replay"
        >
          ✖️
        </button>
      </div>
    );
  }

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[1002] w-[94vw] max-w-lg bg-black/80 backdrop-blur-md border border-white/15 rounded-2xl px-3.5 py-2.5 sm:px-5 sm:py-3 shadow-2xl pointer-events-auto select-none">
      {/* Timeline scrubber */}
      <div className="flex items-center gap-2.5 mb-2">
        <span className="font-mono text-[11px] sm:text-xs text-cyan-300 min-w-[38px]">
          {time.toFixed(1)}s
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(0.1, duration)}
          step={0.05}
          value={Math.min(time, Math.max(0.1, duration))}
          onChange={handleScrub}
          className="flex-1 accent-cyan-400 h-1.5 bg-white/20 rounded-lg cursor-pointer"
        />
        <span className="font-mono text-[11px] sm:text-xs text-gray-400 min-w-[38px] text-right">
          {duration.toFixed(1)}s
        </span>
      </div>

      {/* Transport & Speed controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleSkip(-3)}
            className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-white text-xs font-bold transition-all"
            title="Retroceder 3s"
          >
            ⏪ -3s
          </button>
          <button
            type="button"
            onClick={handleTogglePlay}
            className="px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 active:scale-95 text-black text-xs font-black transition-all min-w-[44px]"
            title={playing ? 'Pausar' : 'Reproduzir'}
          >
            {playing ? '⏸️' : '▶️'}
          </button>
          <button
            type="button"
            onClick={() => handleSkip(3)}
            className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-white text-xs font-bold transition-all"
            title="Avançar 3s"
          >
            +3s ⏩
          </button>
        </div>

        <div className="flex items-center gap-1">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => handleSpeed(s)}
              className={`px-2 py-1 rounded-md text-[11px] font-mono font-bold transition-all ${
                speed === s
                  ? 'bg-yellow-400 text-black'
                  : 'bg-white/10 text-gray-300 hover:bg-white/20'
              }`}
            >
              {s}x
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setHidden(true)}
            className="px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-gray-200 text-xs font-bold transition-all"
            title="Ocultar controles"
          >
            👁️
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1.5 rounded-lg bg-red-500/80 hover:bg-red-500 active:scale-95 text-white text-xs font-bold transition-all"
          >
            ✖️ Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
