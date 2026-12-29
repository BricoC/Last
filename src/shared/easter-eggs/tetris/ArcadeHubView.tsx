import React from "react";
import { Play, Trophy, Zap, Clock, Grid2X2 } from "lucide-react";
import { SnesIcon } from "./SnesIcon";

export type ArcadeGameId = "classic" | "modern" | "snake" | "2048";

interface ArcadeHubViewProps {
  onSelectGame: (game: ArcadeGameId) => void;
}

const NesClassicCoverArt: React.FC = () => (
  <svg viewBox="0 0 320 200" className="w-full h-full object-cover" aria-hidden="true">
    <defs>
      <linearGradient id="nesBg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#04081a" />
        <stop offset="100%" stopColor="#0b1f54" />
      </linearGradient>
    </defs>
    <rect width="320" height="200" fill="url(#nesBg)" />
    {/* Subtle CRT scanlines */}
    {Array.from({ length: 25 }, (_, i) => (
      <rect key={i} x="0" y={i * 8} width="320" height="1" fill="#ffffff" opacity="0.04" />
    ))}
    {/* Classic stacked NES blocks at bottom */}
    {[
      [20, 168, "#0058F8", false], [52, 168, "#0058F8", false], [84, 168, "#3CBCFC", false],
      [116, 168, "#FFFFFF", true], [148, 168, "#FFFFFF", true], [180, 168, "#3CBCFC", false],
      [212, 168, "#0058F8", false], [244, 168, "#FFFFFF", true], [276, 168, "#3CBCFC", false],
      [52, 136, "#3CBCFC", false], [84, 136, "#FFFFFF", true], [116, 136, "#0058F8", false],
      [212, 136, "#FFFFFF", true], [244, 136, "#3CBCFC", false], [276, 136, "#0058F8", false],
      [244, 104, "#0058F8", false],
    ].map(([x, y, color, hollow], idx) => (
      <g key={idx} transform={`translate(${x}, ${y})`}>
        {hollow ? (
          <>
            <rect width="30" height="30" fill="#0058F8" />
            <rect x="4" y="4" width="22" height="22" fill="#FFFFFF" />
            <rect width="4" height="4" fill="#FFFFFF" />
          </>
        ) : (
          <>
            <rect width="30" height="30" fill={String(color)} />
            <rect x="4" y="4" width="8" height="4" fill="#FFFFFF" opacity="0.85" />
            <rect x="4" y="4" width="4" height="8" fill="#FFFFFF" opacity="0.85" />
            <rect width="4" height="4" fill="#FFFFFF" opacity="0.85" />
          </>
        )}
      </g>
    ))}
    {/* Falling T-piece */}
    <g transform="translate(116, 36)">
      {[[0, 0], [32, 0], [64, 0], [32, 32]].map(([dx, dy], i) => (
        <g key={i} transform={`translate(${dx}, ${dy})`}>
          <rect width="30" height="30" fill="#0058F8" />
          <rect x="4" y="4" width="22" height="22" fill="#FFFFFF" />
          <rect width="4" height="4" fill="#FFFFFF" />
        </g>
      ))}
    </g>
    {/* Badge corner */}
    <rect x="14" y="14" width="82" height="22" rx="4" fill="#000000" opacity="0.7" stroke="#3CBCFC" strokeWidth="1.2" />
    <text x="55" y="29" textAnchor="middle" fill="#3CBCFC" fontSize="10" fontWeight="900" fontFamily="monospace" letterSpacing="1.5">
      NES 1989
    </text>
  </svg>
);

const ModernSrsCoverArt: React.FC = () => (
  <svg viewBox="0 0 320 200" className="w-full h-full object-cover" aria-hidden="true">
    <defs>
      <linearGradient id="modBg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#050914" />
        <stop offset="60%" stopColor="#0f172a" />
        <stop offset="100%" stopColor="#1e1b4b" />
      </linearGradient>
      <linearGradient id="dropTrail" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#06b6d4" stopOpacity="0" />
        <stop offset="100%" stopColor="#67e8f9" stopOpacity="0.45" />
      </linearGradient>
    </defs>
    <rect width="320" height="200" fill="url(#modBg)" />
    {/* Subtle checkerboard */}
    {Array.from({ length: 10 }, (_, r) =>
      Array.from({ length: 16 }, (_, c) =>
        (r + c) % 2 === 0 ? (
          <rect key={`${r}-${c}`} x={c * 20} y={r * 20} width="20" height="20" fill="#ffffff" opacity="0.03" />
        ) : null
      )
    )}
    {/* Vertical hard-drop trail */}
    <rect x="148" y="0" width="28" height="145" fill="url(#dropTrail)" />
    {/* Ghost piece outline */}
    <g transform="translate(120, 128)" opacity="0.75">
      {[[0, 0], [28, 0], [56, 0], [84, 0]].map(([dx, dy], i) => (
        <rect key={i} x={dx + 2} y={dy + 2} width="24" height="24" rx="4" fill="#06b6d4" fillOpacity="0.18" stroke="#67e8f9" strokeWidth="2" />
      ))}
    </g>
    {/* Modern vibrant falling pieces */}
    {/* I-piece Cyan */}
    <g transform="translate(120, 32)">
      {[[0, 0], [28, 0], [56, 0], [84, 0]].map(([dx, dy], i) => (
        <g key={i} transform={`translate(${dx}, ${dy})`}>
          <rect x="1" y="1" width="26" height="26" rx="4" fill="#0e7490" />
          <rect x="3" y="3" width="22" height="22" rx="3" fill="#06b6d4" />
          <rect x="5" y="4" width="18" height="4" rx="1" fill="#a5f3fc" opacity="0.65" />
        </g>
      ))}
    </g>
    {/* S-piece Green */}
    <g transform="translate(26, 112)">
      {[[28, 0], [56, 0], [0, 28], [28, 28]].map(([dx, dy], i) => (
        <g key={i} transform={`translate(${dx}, ${dy})`}>
          <rect x="1" y="1" width="26" height="26" rx="4" fill="#15803d" />
          <rect x="3" y="3" width="22" height="22" rx="3" fill="#22c55e" />
          <rect x="5" y="4" width="18" height="4" rx="1" fill="#bbf7d0" opacity="0.65" />
        </g>
      ))}
    </g>
    {/* T-piece Purple */}
    <g transform="translate(218, 112)">
      {[[28, 0], [0, 28], [28, 28], [56, 28]].map(([dx, dy], i) => (
        <g key={i} transform={`translate(${dx}, ${dy})`}>
          <rect x="1" y="1" width="26" height="26" rx="4" fill="#7e22ce" />
          <rect x="3" y="3" width="22" height="22" rx="3" fill="#a855f7" />
          <rect x="5" y="4" width="18" height="4" rx="1" fill="#f3e8ff" opacity="0.65" />
        </g>
      ))}
    </g>
    {/* Badge corner */}
    <rect x="14" y="14" width="96" height="22" rx="4" fill="#000000" opacity="0.7" stroke="#22d3ee" strokeWidth="1.2" />
    <text x="62" y="29" textAnchor="middle" fill="#67e8f9" fontSize="10" fontWeight="900" fontFamily="monospace" letterSpacing="1.2">
      SRS · MODERN
    </text>
  </svg>
);

const SnakeCoverArt: React.FC = () => (
  <svg viewBox="0 0 320 200" className="w-full h-full object-cover" aria-hidden="true">
    <defs>
      <linearGradient id="snakeBg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#04110c" />
        <stop offset="100%" stopColor="#091f17" />
      </linearGradient>
    </defs>
    <rect width="320" height="200" fill="url(#snakeBg)" />
    {Array.from({ length: 10 }, (_, r) =>
      Array.from({ length: 16 }, (_, c) =>
        (r + c) % 2 === 0 ? (
          <rect key={`${r}-${c}`} x={c * 20} y={r * 20} width="20" height="20" fill="#ffffff" opacity="0.03" />
        ) : null
      )
    )}
    {/* Snake body */}
    {[
      [60, 120, "#059669"], [80, 120, "#059669"], [100, 120, "#10b981"],
      [120, 120, "#10b981"], [120, 100, "#10b981"], [120, 80, "#22c55e"],
      [140, 80, "#22c55e"], [160, 80, "#34d399"], [180, 80, "#34d399"],
    ].map(([x, y, c], i) => (
      <rect key={i} x={Number(x) + 2} y={Number(y) + 2} width="16" height="16" rx="4" fill={String(c)} />
    ))}
    {/* Snake head */}
    <rect x="201" y="81" width="18" height="18" rx="5" fill="#6ee7b7" />
    <circle cx="213" cy="86" r="2" fill="#052e16" />
    <circle cx="213" cy="94" r="2" fill="#052e16" />
    {/* Apple */}
    <circle cx="250" cy="90" r="13" fill="#f43f5e" opacity="0.22" />
    <circle cx="250" cy="90" r="8" fill="#f43f5e" />
    <circle cx="247" cy="87" r="2.2" fill="#fda4af" />
    {/* Golden bonus apple */}
    <circle cx="210" cy="140" r="10" fill="#fbbf24" opacity="0.22" />
    <circle cx="210" cy="140" r="6" fill="#fbbf24" />
    {/* Badge */}
    <rect x="14" y="14" width="94" height="22" rx="4" fill="#000000" opacity="0.7" stroke="#34d399" strokeWidth="1.2" />
    <text x="61" y="29" textAnchor="middle" fill="#6ee7b7" fontSize="10" fontWeight="900" fontFamily="monospace" letterSpacing="1.2">
      CLASSIC · WRAP
    </text>
  </svg>
);

const Game2048CoverArt: React.FC = () => (
  <svg viewBox="0 0 320 200" className="w-full h-full object-cover" aria-hidden="true">
    <defs>
      <linearGradient id="g2048Bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#17120a" />
        <stop offset="100%" stopColor="#0f172a" />
      </linearGradient>
    </defs>
    <rect width="320" height="200" fill="url(#g2048Bg)" />
    {/* Mini 4x3 decorative tiles */}
    {[
      [68, 42, "#334155", "", "#fff"],
      [114, 42, "#e2e8f0", "2", "#0f172a"],
      [160, 42, "#f97316", "16", "#fff"],
      [206, 42, "#f43f5e", "32", "#fff"],
      [68, 88, "#fbbf24", "128", "#0f172a"],
      [114, 88, "#facc15", "512", "#0f172a"],
      [160, 88, "#22d3ee", "2048", "#0f172a"],
      [206, 88, "#34d399", "1024", "#0f172a"],
      [68, 134, "#fef3c7", "4", "#0f172a"],
      [114, 134, "#fb923c", "8", "#fff"],
      [160, 134, "#334155", "", "#fff"],
      [206, 134, "#dc2626", "64", "#fff"],
    ].map(([x, y, bg, label, fg], i) => (
      <g key={i} transform={`translate(${x}, ${y})`}>
        <rect width="40" height="40" rx="7" fill={String(bg)} />
        {label && (
          <text
            x="20"
            y="25"
            textAnchor="middle"
            fill={String(fg)}
            fontSize={String(label).length >= 4 ? "11" : String(label).length === 3 ? "13" : "15"}
            fontWeight="900"
            fontFamily="monospace"
          >
            {label}
          </text>
        )}
      </g>
    ))}
    {/* Badge */}
    <rect x="14" y="14" width="66" height="22" rx="4" fill="#000000" opacity="0.7" stroke="#fbbf24" strokeWidth="1.2" />
    <text x="47" y="29" textAnchor="middle" fill="#fde68a" fontSize="10" fontWeight="900" fontFamily="monospace" letterSpacing="1.2">
      4×4
    </text>
  </svg>
);

export const ArcadeHubView: React.FC<ArcadeHubViewProps> = ({ onSelectGame }) => {
  return (
    <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-6 overflow-auto bg-[radial-gradient(ellipse_at_top,#131b2e_0%,#090b10_65%)]">
      <div className="w-full max-w-6xl flex flex-col items-center">
        <div className="flex items-center gap-3 mb-2">
          <SnesIcon className="w-8 h-8" />
          <h1 className="text-3xl font-black tracking-[0.2em] text-white">ARCADE</h1>
        </div>
        <p className="text-xs tracking-[0.18em] text-slate-400 uppercase mb-7">
          Scegli un gioco per iniziare · Classifica condivisa su Cloud
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 w-full">
          {/* Card 1: NES Classic Tetris */}
          <button
            type="button"
            onClick={() => onSelectGame("classic")}
            className="group text-left rounded-2xl border-2 border-slate-700 hover:border-amber-400 bg-[#0d121d] overflow-hidden shadow-2xl transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_12px_40px_rgba(251,191,36,0.22)] cursor-pointer flex flex-col"
          >
            <div className="relative h-52 w-full overflow-hidden border-b border-slate-800">
              <NesClassicCoverArt />
              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                <div className="opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition-all px-5 py-2.5 rounded-full bg-amber-400 text-black text-xs font-black tracking-[0.2em] flex items-center gap-2 shadow-xl">
                  <Play className="w-4 h-4 fill-current" />
                  <span>GIOCA</span>
                </div>
              </div>
            </div>
            <div className="p-5 space-y-2.5 flex-1 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-black tracking-[0.14em] text-white group-hover:text-amber-300 transition-colors">
                  TETRIS CLASSIC
                </h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35">
                  A-TYPE
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed flex-1">
                L&apos;originale del 1989 in stile CTWC. Gravità NTSC 60fps, DAS autentico, livelli 0–19 e nessun aiuto moderno.
              </p>
              <div className="flex items-center gap-3 pt-2 border-t border-slate-800 text-[10px] font-bold text-slate-300">
                <span className="flex items-center gap-1"><Trophy className="w-3.5 h-3.5 text-amber-400" /> Top 10 Cloud</span>
                <span className="text-slate-600">•</span>
                <span>Spazio = Pausa</span>
              </div>
            </div>
          </button>

          {/* Card 2: Modern SRS Tetris */}
          <button
            type="button"
            onClick={() => onSelectGame("modern")}
            className="group text-left rounded-2xl border-2 border-slate-700 hover:border-cyan-400 bg-[#0d121d] overflow-hidden shadow-2xl transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_12px_40px_rgba(34,211,238,0.22)] cursor-pointer flex flex-col"
          >
            <div className="relative h-52 w-full overflow-hidden border-b border-slate-800">
              <ModernSrsCoverArt />
              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                <div className="opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition-all px-5 py-2.5 rounded-full bg-cyan-400 text-black text-xs font-black tracking-[0.2em] flex items-center gap-2 shadow-xl">
                  <Play className="w-4 h-4 fill-current" />
                  <span>GIOCA</span>
                </div>
              </div>
            </div>
            <div className="p-5 space-y-2.5 flex-1 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-black tracking-[0.14em] text-white group-hover:text-cyan-300 transition-colors">
                  TETRIS MODERN
                </h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/35">
                  SRS · TETR.IO
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed flex-1">
                7-Bag, Hold, Ghost piece, Hard drop, Wall-Kick SRS, T-Spin, Combo e Back-to-Back. Include 40L Sprint e Marathon.
              </p>
              <div className="flex items-center gap-3 pt-2 border-t border-slate-800 text-[10px] font-bold text-slate-300">
                <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5 text-amber-400" /> 40L Sprint</span>
                <span className="flex items-center gap-1"><Zap className="w-3.5 h-3.5 text-cyan-400" /> Marathon</span>
              </div>
            </div>
          </button>

          {/* Card 3: Snake */}
          <button
            type="button"
            onClick={() => onSelectGame("snake")}
            className="group text-left rounded-2xl border-2 border-slate-700 hover:border-emerald-400 bg-[#0d121d] overflow-hidden shadow-2xl transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_12px_40px_rgba(52,211,153,0.22)] cursor-pointer flex flex-col"
          >
            <div className="relative h-44 w-full overflow-hidden border-b border-slate-800">
              <SnakeCoverArt />
              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                <div className="opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition-all px-5 py-2.5 rounded-full bg-emerald-400 text-black text-xs font-black tracking-[0.2em] flex items-center gap-2 shadow-xl">
                  <Play className="w-4 h-4 fill-current" />
                  <span>GIOCA</span>
                </div>
              </div>
            </div>
            <div className="p-4 space-y-2 flex-1 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-black tracking-[0.14em] text-white group-hover:text-emerald-300 transition-colors">
                  SNAKE
                </h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                  ARCADE
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed flex-1">
                Modalità Classica o Wrap (attraversa i bordi), mela d&apos;oro bonus a tempo e velocità progressiva.
              </p>
              <div className="flex items-center gap-3 pt-2 border-t border-slate-800 text-[10px] font-bold text-slate-300">
                <span className="flex items-center gap-1"><Trophy className="w-3.5 h-3.5 text-emerald-400" /> Top 10 Cloud</span>
                <span className="text-slate-600">•</span>
                <span>P = Pausa</span>
              </div>
            </div>
          </button>

          {/* Card 4: 2048 */}
          <button
            type="button"
            onClick={() => onSelectGame("2048")}
            className="group text-left rounded-2xl border-2 border-slate-700 hover:border-amber-400 bg-[#0d121d] overflow-hidden shadow-2xl transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_12px_40px_rgba(251,191,36,0.22)] cursor-pointer flex flex-col"
          >
            <div className="relative h-44 w-full overflow-hidden border-b border-slate-800">
              <Game2048CoverArt />
              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                <div className="opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition-all px-5 py-2.5 rounded-full bg-amber-400 text-black text-xs font-black tracking-[0.2em] flex items-center gap-2 shadow-xl">
                  <Play className="w-4 h-4 fill-current" />
                  <span>GIOCA</span>
                </div>
              </div>
            </div>
            <div className="p-4 space-y-2 flex-1 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-black tracking-[0.14em] text-white group-hover:text-amber-300 transition-colors">
                  2048
                </h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35">
                  PUZZLE
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed flex-1">
                Unisci le tessere fino a 2048 e oltre! Include Annulla (Ctrl+Z) e classifica dei migliori punteggi.
              </p>
              <div className="flex items-center gap-3 pt-2 border-t border-slate-800 text-[10px] font-bold text-slate-300">
                <span className="flex items-center gap-1"><Grid2X2 className="w-3.5 h-3.5 text-amber-400" /> 4×4</span>
                <span className="text-slate-600">•</span>
                <span>R = Nuova</span>
              </div>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
};
