import React, { useEffect, useState } from 'react';
import { soundEffects } from '../../utils/soundEffects';
import { useViewport } from '../../hooks/useViewport';

interface TutorialModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface TutorialTipCard {
  icon: string;
  title: string;
  accentColor: string;
  badges?: { label: string; tone?: 'key' | 'sky' | 'gold' }[];
  body: React.ReactNode;
}

interface TutorialPage {
  id: string;
  tabLabel: string;
  cards: [TutorialTipCard, TutorialTipCard];
}

const TUTORIAL_PAGES: readonly TutorialPage[] = [
  {
    id: 'basic',
    tabLabel: '🎮 BÁSICO',
    cards: [
      {
        icon: '🏃',
        title: 'ANDAR, CORRER & SOM',
        accentColor: '#56ccf2',
        badges: [
          { label: '📱 Joystick (esq.)', tone: 'sky' },
          { label: 'WASD + SHIFT', tone: 'key' },
        ],
        body: (
          <>
            Empurre até a borda ou segure <strong className="text-[#ffd84d]">SHIFT</strong> para{' '}
            <strong className="text-white">correr</strong> (gasta energia). Andar devagar é{' '}
            <strong className="text-[#4ade80]">silencioso</strong>; correr faz barulho que o rival
            ouve de longe!
          </>
        ),
      },
      {
        icon: '🦘',
        title: 'PULAR & ROLAR NA QUEDA',
        accentColor: '#ffd84d',
        badges: [
          { label: '📱 Toque (dir.)', tone: 'gold' },
          { label: 'ESPAÇO', tone: 'key' },
        ],
        body: (
          <>
            Toque na metade direita (ou <strong className="text-[#ffd84d]">ESPAÇO</strong>) para
            pular. Ao cair de lugares altos,{' '}
            <strong className="text-[#ffd84d]">aperte Pular logo antes de tocar o chão</strong> para{' '}
            <strong className="text-white">rolar</strong> e evitar tontura de queda!
          </>
        ),
      },
    ],
  },
  {
    id: 'parkour',
    tabLabel: '🪜 PARKOUR',
    cards: [
      {
        icon: '🪜',
        title: 'ESCADAS & ESCALAR',
        accentColor: '#4ade80',
        badges: [{ label: 'Segure Pular / ESPAÇO', tone: 'gold' }],
        body: (
          <>
            Nas <strong className="text-white">escadas</strong>, segure Pular para agarrar e subir
            (puxe para baixo para deslizar; solte para largar). Em{' '}
            <strong className="text-[#4ade80]">muros e beiradas</strong>, pule segurando Pular para{' '}
            <strong className="text-white">escalar</strong> até o topo!
          </>
        ),
      },
      {
        icon: '🚪',
        title: 'PORTAS & ATALHOS',
        accentColor: '#f97316',
        badges: [{ label: 'Empurre na porta + Pular', tone: 'sky' }],
        body: (
          <>
            Entre em casas ou fábricas e aponte para a{' '}
            <strong className="text-[#ffd84d]">seta amarela</strong> de qualquer saída para escapar
            por outro lado. Cuidado: ficar muito tempo lá dentro{' '}
            <strong className="text-[#fb7185]">
              irrita o morador, que te joga para fora atordoado
            </strong>
            !
          </>
        ),
      },
    ],
  },
  {
    id: 'tips',
    tabLabel: '🚩 DICAS',
    cards: [
      {
        icon: '🌾',
        title: 'PLANTAÇÃO DE TRIGO',
        accentColor: '#eab308',
        badges: [
          { label: 'Furtivo', tone: 'gold' },
          { label: 'Sem corrida', tone: 'sky' },
        ],
        body: (
          <>
            Entre no trigo para se <strong className="text-[#ffd84d]">esconder</strong> agachado
            (não é possível correr lá dentro). Pular ou sair rápido faz pedaços voarem! Para achar
            quem está escondido, <strong className="text-white">ande devagar</strong> por perto.
          </>
        ),
      },
      {
        icon: '🚩',
        title: 'BANDEIRAS & RIO',
        accentColor: '#fb7185',
        badges: [
          { label: '🚩 3 Bandeiras = Vitória', tone: 'gold' },
          { label: '🌊 Correnteza', tone: 'sky' },
        ],
        body: (
          <>
            No Esconde-Esconde, o <strong className="text-[#56ccf2]">Fugitivo</strong> vence se
            pegar <strong className="text-[#ffd84d]">3 bandeiras</strong> ou{' '}
            <strong className="text-white">fugir até o fim do tempo</strong>. Evite cair no{' '}
            <strong className="text-[#38bdf8]">rio</strong> — a correnteza arrasta e reduz sua
            velocidade!
          </>
        ),
      },
    ],
  },
  {
    id: 'extras',
    tabLabel: '⚡ EXTRAS',
    cards: [
      {
        icon: '⚡',
        title: 'POWERUPS DO MAPA',
        accentColor: '#fbbf24',
        badges: [
          { label: '⚡ Vel.', tone: 'gold' },
          { label: '🦘 Pulo', tone: 'gold' },
          { label: '👻 Invis.', tone: 'sky' },
          { label: '📡 Radar', tone: 'sky' },
          { label: '🛡️ Escudo', tone: 'gold' },
        ],
        body: (
          <>
            Pegue cubos brilhantes pela cidade: <strong className="text-[#38bdf8]">Velocidade</strong>{' '}
            (corre sem gastar stamina), <strong className="text-[#4ade80]">Super Pulo</strong>,{' '}
            <strong className="text-[#c084fc]">Invisibilidade</strong>,{' '}
            <strong className="text-[#facc15]">Radar</strong> (revela rivais) e{' '}
            <strong className="text-[#fb923c]">Escudo</strong> (bloqueia 1 captura). Configure tudo
            em <strong className="text-white">OFICINA → PARTIDA</strong>!
          </>
        ),
      },
      {
        icon: '🤖',
        title: 'MÚLTIPLAS IAS (1 A 4)',
        accentColor: '#f43f5e',
        badges: [
          { label: 'Esquadrão', tone: 'sky' },
          { label: '+10s por IA extra', tone: 'gold' },
        ],
        body: (
          <>
            Escolha de <strong className="text-[#ffd84d]">1 a 4 IAs</strong> no menu inicial ou na
            Oficina. Cada IA tem cor própria e patrulha áreas diferentes. Como{' '}
            <strong className="text-[#f43f5e]">Pegador</strong>, você ganha tempo extra e precisa
            capturar todo o esquadrão!
          </>
        ),
      },
    ],
  },
];

export const TutorialModal: React.FC<TutorialModalProps> = React.memo(({ isOpen, onClose }) => {
  const [pageIdx, setPageIdx] = useState(0);
  const viewport = useViewport();

  useEffect(() => {
    if (isOpen) {
      setPageIdx(0);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        soundEffects.playUi('back');
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isCompactLandscape = viewport.isCompactLandscape;
  const isCompactUi = isCompactLandscape || viewport.isCompactHeight || viewport.isNarrow;

  const page = TUTORIAL_PAGES[pageIdx];
  const isFirst = pageIdx === 0;
  const isLast = pageIdx === TUTORIAL_PAGES.length - 1;

  const handleCloseBack = () => {
    soundEffects.playUi('back');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[65] bg-[#070f1e]/78 backdrop-blur-sm flex items-center justify-center"
      style={{
        paddingTop: `calc(var(--safe-top, 0px) + ${isCompactUi ? 8 : 16}px)`,
        paddingBottom: `calc(var(--safe-bottom, 0px) + ${isCompactUi ? 8 : 16}px)`,
        paddingLeft: `calc(var(--safe-left, 0px) + 12px)`,
        paddingRight: `calc(var(--safe-right, 0px) + 12px)`,
      }}
      onClick={handleCloseBack}
    >
      <div
        className={`game-panel game-pop-in w-full ${
          isCompactLandscape
            ? 'max-w-3xl p-3 gap-2'
            : isCompactUi
              ? 'max-w-lg p-3 gap-2.5'
              : 'max-w-lg p-3.5 sm:p-5 gap-3'
        } flex flex-col text-left`}
        style={{
          maxHeight:
            'calc(var(--app-h, 100dvh) - var(--safe-top, 0px) - var(--safe-bottom, 0px) - 20px)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 shrink-0">
          <h2 className="pixel-font text-base sm:text-xl text-[#ffd84d] game-title-stroke">
            📖 COMO JOGAR
          </h2>
          <button
            type="button"
            onClick={handleCloseBack}
            className="game-icon-btn bg-[#1f3358] hover:bg-[#2a4575] text-white px-2.5 py-1 text-xs font-bold"
            aria-label="Fechar tutorial"
          >
            ✖
          </button>
        </div>

        {/* 4 Quick Topic Tabs */}
        <div className="grid grid-cols-4 gap-1 game-subpanel p-1.5 shrink-0">
          {TUTORIAL_PAGES.map((p, idx) => {
            const active = idx === pageIdx;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  if (idx !== pageIdx) soundEffects.playUi('tab');
                  setPageIdx(idx);
                }}
                className={`pixel-font text-[10px] sm:text-xs py-1.5 px-2 rounded-lg transition-all ${
                  active
                    ? 'game-btn game-btn-gold'
                    : 'text-[#b7c8e6] hover:text-white hover:bg-white/5 border-2 border-transparent'
                }`}
              >
                {p.tabLabel}
              </button>
            );
          })}
        </div>

        {/* Concise Cards for Current Page */}
        <div
          className={`flex-1 overflow-y-auto game-scroll pr-0.5 ${
            isCompactLandscape ? 'grid grid-cols-2 gap-2' : 'space-y-2.5'
          }`}
        >
          {page.cards.map((card) => (
            <div
              key={card.title}
              className={`game-subpanel ${
                isCompactUi ? 'p-2.5 space-y-1' : 'p-3 sm:p-3.5 space-y-1.5'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`${isCompactUi ? 'text-lg' : 'text-xl sm:text-2xl'} leading-none`}
                  >
                    {card.icon}
                  </span>
                  <h3
                    className="pixel-font text-xs sm:text-sm tracking-wide"
                    style={{ color: card.accentColor }}
                  >
                    {card.title}
                  </h3>
                </div>
                {card.badges && (
                  <div className="flex flex-wrap items-center gap-1">
                    {card.badges.map((b) => (
                      <span
                        key={b.label}
                        className={
                          b.tone === 'key'
                            ? 'game-keycap pixel-font text-[9px] sm:text-[10px]'
                            : b.tone === 'gold'
                              ? 'px-2 py-0.5 rounded-md border border-[#0a1222] bg-[#f59e0b]/25 text-[#ffd84d] game-ui text-[10px] font-bold'
                              : 'px-2 py-0.5 rounded-md border border-[#0a1222] bg-[#0284c7]/30 text-[#56ccf2] game-ui text-[10px] font-bold'
                        }
                      >
                        {b.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <p
                className={`game-ui ${
                  isCompactUi
                    ? 'text-[11px] leading-snug'
                    : 'text-xs sm:text-[13px] leading-relaxed'
                } text-[#dbe7fa]`}
              >
                {card.body}
              </p>
            </div>
          ))}
        </div>

        {/* Footer Pager */}
        <div className="flex items-center justify-between gap-2 shrink-0 pt-0.5">
          <button
            type="button"
            disabled={isFirst}
            onClick={() => {
              soundEffects.playUi('select');
              setPageIdx((i) => Math.max(0, i - 1));
            }}
            className={`game-btn game-btn-slate px-3 py-2 pixel-font text-[11px] sm:text-xs ${
              isFirst ? 'opacity-40 cursor-not-allowed pointer-events-none' : ''
            }`}
          >
            ◀ ANTERIOR
          </button>

          <div className="flex items-center gap-1.5" aria-label="Progresso do tutorial">
            {TUTORIAL_PAGES.map((p, idx) => (
              <button
                key={p.id}
                type="button"
                aria-label={`Ir para ${p.tabLabel}`}
                onClick={() => {
                  if (idx !== pageIdx) soundEffects.playUi('tab');
                  setPageIdx(idx);
                }}
                className={`h-2.5 rounded-full border border-[#0a1222] transition-all cursor-pointer ${
                  idx === pageIdx ? 'w-6 bg-[#ffd84d]' : 'w-2.5 bg-[#334c75] hover:bg-[#56ccf2]'
                }`}
              />
            ))}
            <span className="game-ui text-[11px] font-bold text-[#8ba2c7] ml-1">
              {pageIdx + 1}/{TUTORIAL_PAGES.length}
            </span>
          </div>

          {isLast ? (
            <button
              type="button"
              onClick={() => {
                soundEffects.playUi('confirm');
                onClose();
              }}
              className="game-btn game-btn-green px-3.5 py-2 pixel-font text-xs sm:text-sm"
            >
              ✓ ENTENDI!
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                soundEffects.playUi('select');
                setPageIdx((i) => Math.min(TUTORIAL_PAGES.length - 1, i + 1));
              }}
              className="game-btn game-btn-sky px-3.5 py-2 pixel-font text-xs sm:text-sm"
            >
              PRÓXIMO ▶
            </button>
          )}
        </div>
      </div>
    </div>
  );
});
