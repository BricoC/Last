import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, Trophy, Play, RotateCcw } from "lucide-react";
import {
  type ArcadeScoreEntry,
  fetchArcadeLeaderboard,
  formatArcadeScoreDate,
  sanitizeArcadePlayerName,
  submitArcadeScore,
} from "@/shared/easter-eggs/arcadeLeaderboardService";
import { tetrisAudio } from "./tetrisAudio";

type GamePhase = "menu" | "playing" | "paused" | "gameover";

type SnakeMode = "classic" | "wrap";
type Dir = "up" | "down" | "left" | "right";
type Point = { x: number; y: number };

interface BonusFood {
  pos: Point;
  expiresAt: number;
  points: number;
}

interface SnakeViewProps {
  isWindowFocused: boolean;
  onPhaseChange: (phase: GamePhase) => void;
  onRegisterControls: (controls: { pause: () => void; resume: () => void }) => void;
}

const GRID = 20;
const CELL = 24;
const BOARD_PX = GRID * CELL;
const BONUS_TTL_MS = 6500;

const OPPOSITE: Record<Dir, Dir> = {
  up: "down",
  down: "up",
  left: "right",
  right: "left",
};

const DELTA: Record<Dir, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

function randomFreeCell(occupied: Point[], extra?: Point | null): Point {
  const used = new Set(occupied.map((p) => `${p.x},${p.y}`));
  if (extra) used.add(`${extra.x},${extra.y}`);
  const free: Point[] = [];
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      if (!used.has(`${x},${y}`)) free.push({ x, y });
    }
  }
  if (free.length === 0) return { x: 0, y: 0 };
  return free[Math.floor(Math.random() * free.length)];
}

function getStepIntervalMs(eaten: number): number {
  return Math.max(58, 138 - Math.floor(eaten / 4) * 9);
}

function getInitialSnake(): Point[] {
  return [
    { x: 10, y: 10 },
    { x: 9, y: 10 },
    { x: 8, y: 10 },
  ];
}

export const SnakeView: React.FC<SnakeViewProps> = ({
  isWindowFocused,
  onPhaseChange,
  onRegisterControls,
}) => {
  const [subMode, setSubMode] = useState<SnakeMode>("classic");
  const activeGameId = subMode === "classic" ? "snake_classic" : "snake_wrap";

  const [phase, setPhase] = useState<GamePhase>("menu");
  const [score, setScore] = useState(0);
  const [length, setLength] = useState(3);
  const [eaten, setEaten] = useState(0);

  // Leaderboard
  const [leaderboard, setLeaderboard] = useState<ArcadeScoreEntry[]>([]);
  const [leaderboardSource, setLeaderboardSource] = useState<"supabase" | "local">("local");
  const [leaderboardWarning, setLeaderboardWarning] = useState<string | null>(null);
  const [isLoadingBoard, setIsLoadingBoard] = useState(false);

  // Save score
  const [playerName, setPlayerName] = useState(() => {
    try {
      return localStorage.getItem("last_arcade_player_name") || "";
    } catch {
      return "";
    }
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<GamePhase>("menu");
  const subModeRef = useRef<SnakeMode>(subMode);
  const snakeRef = useRef<Point[]>(getInitialSnake());
  const dirRef = useRef<Dir>("right");
  const dirQueueRef = useRef<Dir[]>([]);
  const foodRef = useRef<Point>({ x: 14, y: 10 });
  const bonusRef = useRef<BonusFood | null>(null);
  const scoreRef = useRef(0);
  const eatenRef = useRef(0);
  const lastStepRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  phaseRef.current = phase;
  subModeRef.current = subMode;

  useEffect(() => {
    onPhaseChange(phase);
  }, [phase, onPhaseChange]);

  const loadLeaderboard = useCallback(async () => {
    setIsLoadingBoard(true);
    try {
      const res = await fetchArcadeLeaderboard(activeGameId, 10);
      setLeaderboard(res.entries);
      setLeaderboardSource(res.source);
      setLeaderboardWarning(res.warning ?? null);
    } finally {
      setIsLoadingBoard(false);
    }
  }, [activeGameId]);

  useEffect(() => {
    void loadLeaderboard();
  }, [loadLeaderboard]);

  const bestScore = useMemo(() => {
    const top = leaderboard.length > 0 ? leaderboard[0].score : 0;
    return Math.max(top, score);
  }, [leaderboard, score]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Background grid
    ctx.fillStyle = "#060b14";
    ctx.fillRect(0, 0, BOARD_PX, BOARD_PX);
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        if ((x + y) % 2 === 0) {
          ctx.fillStyle = "rgba(255,255,255,0.025)";
          ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
        }
      }
    }

    // Wrap border hint
    if (subModeRef.current === "wrap") {
      ctx.strokeStyle = "rgba(34,211,238,0.35)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.strokeRect(1, 1, BOARD_PX - 2, BOARD_PX - 2);
      ctx.setLineDash([]);
    }

    // Normal food (apple)
    const f = foodRef.current;
    const fx = f.x * CELL + CELL / 2;
    const fy = f.y * CELL + CELL / 2;
    ctx.fillStyle = "rgba(244,63,94,0.22)";
    ctx.beginPath();
    ctx.arc(fx, fy, CELL * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f43f5e";
    ctx.beginPath();
    ctx.arc(fx, fy, CELL * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fda4af";
    ctx.beginPath();
    ctx.arc(fx - 2.5, fy - 2.5, CELL * 0.1, 0, Math.PI * 2);
    ctx.fill();

    // Bonus golden apple with countdown arc
    const bonus = bonusRef.current;
    if (bonus) {
      const remaining = Math.max(0, (bonus.expiresAt - performance.now()) / BONUS_TTL_MS);
      const bx = bonus.pos.x * CELL + CELL / 2;
      const by = bonus.pos.y * CELL + CELL / 2;
      ctx.strokeStyle = "rgba(251,191,36,0.9)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(bx, by, CELL * 0.44, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remaining);
      ctx.stroke();

      ctx.fillStyle = "#fbbf24";
      ctx.beginPath();
      ctx.arc(bx, by, CELL * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fef3c7";
      ctx.beginPath();
      ctx.arc(bx - 2, fy === by ? by - 2 : by - 2.5, CELL * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Snake body
    const snake = snakeRef.current;
    for (let i = snake.length - 1; i >= 0; i--) {
      const seg = snake[i];
      const isHead = i === 0;
      const pad = isHead ? 1.5 : 2.5;
      const rx = seg.x * CELL + pad;
      const ry = seg.y * CELL + pad;
      const size = CELL - pad * 2;
      const t = i / Math.max(1, snake.length - 1);

      if (isHead) {
        ctx.fillStyle = subModeRef.current === "wrap" ? "#22d3ee" : "#34d399";
      } else {
        const g = Math.round(200 - t * 90);
        ctx.fillStyle =
          subModeRef.current === "wrap"
            ? `rgb(14, ${Math.round(180 - t * 65)}, ${Math.round(220 - t * 60)})`
            : `rgb(16, ${g}, ${Math.round(129 - t * 45)})`;
      }

      ctx.beginPath();
      ctx.roundRect(rx, ry, size, size, isHead ? 6 : 4);
      ctx.fill();

      // Eyes on head
      if (isHead) {
        ctx.fillStyle = "#062016";
        const dir = dirRef.current;
        const cx = seg.x * CELL + CELL / 2;
        const cy = seg.y * CELL + CELL / 2;
        const ex1 = dir === "left" ? cx - 4 : dir === "right" ? cx + 4 : cx - 4;
        const ey1 = dir === "up" ? cy - 4 : dir === "down" ? cy + 4 : cy - 4;
        const ex2 = dir === "left" ? cx - 4 : dir === "right" ? cx + 4 : cx + 4;
        const ey2 = dir === "up" ? cy - 4 : dir === "down" ? cy + 4 : cy + 4;
        ctx.beginPath();
        ctx.arc(ex1, ey1, 2.2, 0, Math.PI * 2);
        ctx.arc(ex2, ey2, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, []);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const pauseGame = useCallback(() => {
    if (phaseRef.current === "playing") {
      setPhase("paused");
    }
  }, []);

  const resumeGame = useCallback(() => {
    if (phaseRef.current === "paused") {
      lastStepRef.current = performance.now();
      setPhase("playing");
    }
  }, []);

  useEffect(() => {
    onRegisterControls({ pause: pauseGame, resume: resumeGame });
  }, [onRegisterControls, pauseGame, resumeGame]);

  const startGame = useCallback(() => {
    const startSnake = getInitialSnake();
    snakeRef.current = startSnake;
    dirRef.current = "right";
    dirQueueRef.current = [];
    foodRef.current = randomFreeCell(startSnake);
    bonusRef.current = null;
    scoreRef.current = 0;
    eatenRef.current = 0;
    setScore(0);
    setLength(startSnake.length);
    setEaten(0);
    setSaveMessage(null);
    lastStepRef.current = performance.now();
    setPhase("playing");
    draw();
  }, [draw]);

  const step = useCallback(
    (now: number) => {
      if (bonusRef.current && now >= bonusRef.current.expiresAt) {
        bonusRef.current = null;
      }

      const queued = dirQueueRef.current.shift();
      if (queued && queued !== OPPOSITE[dirRef.current]) {
        dirRef.current = queued;
      }

      const head = snakeRef.current[0];
      const delta = DELTA[dirRef.current];
      let nx = head.x + delta.x;
      let ny = head.y + delta.y;

      if (subModeRef.current === "wrap") {
        nx = (nx + GRID) % GRID;
        ny = (ny + GRID) % GRID;
      } else if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID) {
        tetrisAudio.sfxGameOver();
        setPhase("gameover");
        return;
      }

      const nextHead = { x: nx, y: ny };
      const ateFood = nx === foodRef.current.x && ny === foodRef.current.y;
      const bonus = bonusRef.current;
      const ateBonus = bonus ? nx === bonus.pos.x && ny === bonus.pos.y : false;

      const bodyToCheck = ateFood || ateBonus ? snakeRef.current : snakeRef.current.slice(0, -1);
      if (bodyToCheck.some((p) => p.x === nx && p.y === ny)) {
        tetrisAudio.sfxGameOver();
        setPhase("gameover");
        return;
      }

      const nextSnake = [nextHead, ...snakeRef.current];
      if (!ateFood && !ateBonus) {
        nextSnake.pop();
      }
      snakeRef.current = nextSnake;

      if (ateFood) {
        eatenRef.current += 1;
        const speedBonus = Math.floor(eatenRef.current / 5) * 5;
        scoreRef.current += 10 + speedBonus;
        setScore(scoreRef.current);
        setEaten(eatenRef.current);
        setLength(nextSnake.length);
        foodRef.current = randomFreeCell(nextSnake, bonusRef.current?.pos);
        tetrisAudio.sfxLineClear(1);

        if (!bonusRef.current && eatenRef.current % 6 === 0) {
          bonusRef.current = {
            pos: randomFreeCell(nextSnake, foodRef.current),
            expiresAt: now + BONUS_TTL_MS,
            points: 50 + speedBonus,
          };
        }
      } else if (ateBonus && bonus) {
        scoreRef.current += bonus.points;
        setScore(scoreRef.current);
        setLength(nextSnake.length);
        bonusRef.current = null;
        tetrisAudio.sfxLineClear(4);
      }
    },
    []
  );

  // Main animation loop
  useEffect(() => {
    if (phase !== "playing") {
      draw();
      stopLoop();
      return;
    }

    const tick = (now: number) => {
      if (phaseRef.current !== "playing") return;
      const interval = getStepIntervalMs(eatenRef.current);
      if (now - lastStepRef.current >= interval) {
        lastStepRef.current = now;
        step(now);
      }
      draw();
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return stopLoop;
  }, [phase, draw, step, stopLoop]);

  // Auto-pause on window blur
  useEffect(() => {
    if (!isWindowFocused && phaseRef.current === "playing") {
      setPhase("paused");
    }
  }, [isWindowFocused]);

  // Keyboard controls
  useEffect(() => {
    if (!isWindowFocused) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

      const key = e.key.toLowerCase();
      if (key === "p") {
        e.preventDefault();
        if (phaseRef.current === "playing") pauseGame();
        else if (phaseRef.current === "paused") resumeGame();
        return;
      }
      if (key === "r" && (phaseRef.current === "gameover" || phaseRef.current === "paused")) {
        e.preventDefault();
        startGame();
        return;
      }
      if (key === " " && (phaseRef.current === "menu" || phaseRef.current === "gameover")) {
        e.preventDefault();
        startGame();
        return;
      }

      const map: Record<string, Dir> = {
        arrowup: "up",
        w: "up",
        arrowdown: "down",
        s: "down",
        arrowleft: "left",
        a: "left",
        arrowright: "right",
        d: "right",
      };
      const nextDir = map[key];
      if (!nextDir) return;
      e.preventDefault();

      if (phaseRef.current === "menu") {
        startGame();
        dirQueueRef.current = [nextDir];
        return;
      }
      if (phaseRef.current !== "playing") return;

      const lastPlanned = dirQueueRef.current.length > 0
        ? dirQueueRef.current[dirQueueRef.current.length - 1]
        : dirRef.current;
      if (nextDir !== lastPlanned && nextDir !== OPPOSITE[lastPlanned] && dirQueueRef.current.length < 2) {
        dirQueueRef.current.push(nextDir);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isWindowFocused, pauseGame, resumeGame, startGame]);

  const handleSaveScore = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizeArcadePlayerName(playerName);
    if (!clean || score <= 0 || isSubmitting) return;
    setIsSubmitting(true);
    setSaveMessage(null);
    try {
      localStorage.setItem("last_arcade_player_name", clean);
      const res = await submitArcadeScore({
        gameId: activeGameId,
        playerName: clean,
        score,
        metadata: {
          length,
          eaten,
          mode: subMode,
        },
      });
      setSaveMessage(
        res.savedTo === "supabase"
          ? "Record salvato su Supabase!"
          : `Salvato in locale${res.warning ? ` (${res.warning})` : ""}`
      );
      await loadLeaderboard();
    } finally {
      setIsSubmitting(false);
    }
  };

  const accentText = subMode === "wrap" ? "text-cyan-400" : "text-emerald-400";
  const accentBorder = subMode === "wrap" ? "border-cyan-500/60" : "border-emerald-500/60";

  return (
    <div className="h-full w-full max-w-[1440px] flex items-center justify-center gap-5 xl:gap-7">
      {/* Colonna Sinistra: Modalità, Stats, Comandi */}
      <div className="w-[220px] xl:w-[245px] shrink-0 flex flex-col gap-3">
        <div className="rounded-xl border border-slate-700 bg-[#0d121d] p-2 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (subMode !== "classic") {
                setSubMode("classic");
                setPhase("menu");
                setSaveMessage(null);
              }
            }}
            className={`px-2 py-1.5 rounded-lg text-[10px] font-black tracking-wider cursor-pointer transition-colors ${
              subMode === "classic"
                ? "bg-emerald-500 text-black"
                : "text-slate-400 hover:text-white hover:bg-slate-800"
            }`}
          >
            CLASSICO
          </button>
          <button
            type="button"
            onClick={() => {
              if (subMode !== "wrap") {
                setSubMode("wrap");
                setPhase("menu");
                setSaveMessage(null);
              }
            }}
            className={`px-2 py-1.5 rounded-lg text-[10px] font-black tracking-wider cursor-pointer transition-colors ${
              subMode === "wrap"
                ? "bg-cyan-400 text-black"
                : "text-slate-400 hover:text-white hover:bg-slate-800"
            }`}
          >
            WRAP
          </button>
        </div>

        <div className="rounded-xl border border-slate-700 bg-[#0d121d] p-4 space-y-2.5 text-xs">
          <div className="flex justify-between items-center">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Punteggio</span>
            <span className="font-mono font-black text-lg text-white">{score}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Best</span>
            <span className={`font-mono font-bold ${accentText}`}>{bestScore}</span>
          </div>
          <div className="h-px bg-slate-800" />
          <div className="flex justify-between items-center">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Lunghezza</span>
            <span className="font-mono font-bold text-slate-200">{length}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Mele</span>
            <span className="font-mono font-bold text-rose-400">{eaten}</span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-700 bg-[#0d121d] p-3.5 text-[11px] space-y-1.5">
          <div className="text-[10px] font-bold tracking-widest text-slate-400 uppercase mb-1.5">Comandi</div>
          <div className="flex justify-between text-slate-300"><span>Muovi</span><span className="font-mono text-slate-100">Frecce / WASD</span></div>
          <div className="flex justify-between text-slate-300"><span>Avvia</span><span className="font-mono text-slate-100">Spazio</span></div>
          <div className="flex justify-between text-slate-300"><span>Pausa / Retry</span><span className="font-mono text-amber-300">P / R</span></div>
        </div>
      </div>

      {/* Centro: Canvas Snake */}
      <div className={`relative rounded-2xl border-2 ${accentBorder} bg-[#060b14] p-2 shadow-2xl shrink-0`}>
        <canvas
          ref={canvasRef}
          width={BOARD_PX}
          height={BOARD_PX}
          className="block rounded-lg"
        />

        {phase === "menu" && (
          <div className="absolute inset-0 rounded-2xl bg-black/70 flex flex-col items-center justify-center gap-4 text-center p-6">
            <div className={`text-3xl font-black tracking-[0.22em] ${accentText}`}>SNAKE</div>
            <p className="text-xs text-slate-300 max-w-[260px] leading-relaxed">
              {subMode === "wrap"
                ? "Puoi attraversare i bordi! Occhio a non morderti la coda."
                : "Classico: evita muri e coda. Ogni 6 mele compare una mela d'oro bonus!"}
            </p>
            <button
              type="button"
              onClick={startGame}
              className="px-6 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black tracking-[0.2em] flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>INIZIA</span>
            </button>
          </div>
        )}

        {phase === "paused" && (
          <div className="absolute inset-0 rounded-2xl bg-black/75 flex flex-col items-center justify-center gap-3">
            <div className="text-2xl font-black tracking-[0.25em] text-amber-300">PAUSA</div>
            <button
              type="button"
              onClick={resumeGame}
              className="px-5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-xs font-black tracking-widest cursor-pointer"
            >
              RIPRENDI (P)
            </button>
          </div>
        )}

        {phase === "gameover" && (
          <div className="absolute inset-0 rounded-2xl bg-black/82 flex flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="text-2xl font-black tracking-[0.2em] text-rose-400">GAME OVER</div>
            <div className="font-mono text-4xl font-black text-white">{score}</div>
            <div className="text-[11px] text-slate-400">
              Lunghezza {length} · {eaten} mele
            </div>

            {score > 0 && !saveMessage && (
              <form onSubmit={(e) => void handleSaveScore(e)} className="flex items-center gap-2 mt-1">
                <input
                  type="text"
                  maxLength={10}
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  placeholder="Tuo nome"
                  className="w-28 px-2.5 py-1.5 rounded bg-slate-900 border border-slate-600 text-xs text-white text-center outline-none focus:border-emerald-400"
                />
                <button
                  type="submit"
                  disabled={isSubmitting || !playerName.trim()}
                  className="px-3 py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-black text-xs font-black cursor-pointer"
                >
                  {isSubmitting ? "..." : "SALVA"}
                </button>
              </form>
            )}

            {saveMessage && (
              <div className="text-xs font-semibold text-emerald-300">{saveMessage}</div>
            )}

            <button
              type="button"
              onClick={startGame}
              className="mt-1 px-5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-xs font-black tracking-widest flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>RIGIOCA (R)</span>
            </button>
          </div>
        )}
      </div>

      {/* Colonna Destra: Classifica TOP 10 */}
      <div className="w-[260px] xl:w-[295px] max-h-[500px] shrink-0 rounded-xl border border-slate-700 bg-[#0d121d] p-4 flex flex-col">
        <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-800">
          <span className="text-xs font-black tracking-[0.14em] text-white flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5 text-amber-400" />
            TOP 10 · {subMode === "wrap" ? "WRAP" : "CLASSIC"}
          </span>
          <div className="flex items-center gap-1.5">
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-bold">
              {leaderboardSource === "supabase" ? "Cloud" : "Locale"}
            </span>
            <button
              type="button"
              onClick={() => void loadLeaderboard()}
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              title="Aggiorna classifica"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBoard ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {leaderboard.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Nessun record ancora.<br />Gioca e inaugura la classifica!
          </div>
        ) : (
          <div className="space-y-1.5 overflow-y-auto pr-0.5">
            {leaderboard.map((entry, idx) => {
              const meta = entry.metadata ?? {};
              const len = meta.length !== undefined ? Number(meta.length) : null;
              const dateLabel = formatArcadeScoreDate(entry.created_at);
              return (
                <div
                  key={entry.id || `${idx}-${entry.player_name}`}
                  className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs ${
                    idx === 0
                      ? "bg-amber-500/10 border border-amber-500/35"
                      : idx === 1
                      ? "bg-slate-800/70 border border-slate-700"
                      : "bg-slate-900/60 border border-slate-800/80"
                  }`}
                >
                  <span className={`font-mono font-black w-4 text-center ${idx === 0 ? "text-amber-300" : "text-slate-400"}`}>
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-100 truncate tracking-wider text-xs">
                      {entry.player_name}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {len !== null ? `L${len}` : "Snake"}
                      {dateLabel && <span className="text-slate-500"> · {dateLabel}</span>}
                    </div>
                  </div>
                  <span className="font-mono font-black text-emerald-300">{entry.score}</span>
                </div>
              );
            })}
          </div>
        )}

        {leaderboardWarning && (
          <div className="mt-2.5 pt-2 border-t border-slate-800 text-[10px] text-amber-300/80 leading-snug">
            {leaderboardWarning}
          </div>
        )}
      </div>
    </div>
  );
};
