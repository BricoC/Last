import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Trophy, RotateCcw, Undo2 } from "lucide-react";
import {
  type ArcadeScoreEntry,
  fetchArcadeLeaderboard,
  formatArcadeScoreDate,
  sanitizeArcadePlayerName,
  submitArcadeScore,
} from "@/shared/easter-eggs/arcadeLeaderboardService";
import { tetrisAudio } from "./tetrisAudio";

type GamePhase = "menu" | "playing" | "paused" | "gameover";

interface Game2048ViewProps {
  isWindowFocused: boolean;
  onPhaseChange: (phase: GamePhase) => void;
}

type Board = number[][];
type MoveDir = "up" | "down" | "left" | "right";

const GAME_ID = "game_2048";

function emptyBoard(): Board {
  return Array.from({ length: 4 }, () => [0, 0, 0, 0]);
}

function cloneBoard(b: Board): Board {
  return b.map((row) => [...row]);
}

function addRandomTile(board: Board): Board {
  const next = cloneBoard(board);
  const empty: Array<{ r: number; c: number }> = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (next[r][c] === 0) empty.push({ r, c });
    }
  }
  if (empty.length === 0) return next;
  const { r, c } = empty[Math.floor(Math.random() * empty.length)];
  next[r][c] = Math.random() < 0.9 ? 2 : 4;
  return next;
}

function createInitialBoard(): Board {
  return addRandomTile(addRandomTile(emptyBoard()));
}

function slideLine(line: number[]): { line: number[]; gained: number; moved: boolean } {
  const nonZero = line.filter((v) => v !== 0);
  const merged: number[] = [];
  let gained = 0;
  for (let i = 0; i < nonZero.length; i++) {
    if (i + 1 < nonZero.length && nonZero[i] === nonZero[i + 1]) {
      const val = nonZero[i] * 2;
      merged.push(val);
      gained += val;
      i++;
    } else {
      merged.push(nonZero[i]);
    }
  }
  while (merged.length < 4) merged.push(0);
  const moved = merged.some((v, idx) => v !== line[idx]);
  return { line: merged, gained, moved };
}

function applyMove(board: Board, dir: MoveDir): { board: Board; gained: number; moved: boolean } {
  const next = emptyBoard();
  let gained = 0;
  let moved = false;

  for (let i = 0; i < 4; i++) {
    let line: number[];
    if (dir === "left") line = [...board[i]];
    else if (dir === "right") line = [...board[i]].reverse();
    else if (dir === "up") line = [board[0][i], board[1][i], board[2][i], board[3][i]];
    else line = [board[3][i], board[2][i], board[1][i], board[0][i]];

    const res = slideLine(line);
    gained += res.gained;
    if (res.moved) moved = true;

    const out = dir === "right" || dir === "down" ? [...res.line].reverse() : res.line;
    if (dir === "left" || dir === "right") {
      next[i] = out;
    } else {
      for (let r = 0; r < 4; r++) next[r][i] = out[r];
    }
  }

  return { board: next, gained, moved };
}

function hasValidMove(board: Board): boolean {
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const v = board[r][c];
      if (v === 0) return true;
      if (c < 3 && board[r][c + 1] === v) return true;
      if (r < 3 && board[r + 1][c] === v) return true;
    }
  }
  return false;
}

function getMaxTile(board: Board): number {
  let max = 0;
  for (const row of board) {
    for (const v of row) {
      if (v > max) max = v;
    }
  }
  return max;
}

function getTileStyle(val: number): string {
  switch (val) {
    case 0:
      return "bg-slate-800/50 text-transparent";
    case 2:
      return "bg-slate-200 text-slate-900";
    case 4:
      return "bg-amber-100 text-slate-900";
    case 8:
      return "bg-orange-400 text-white";
    case 16:
      return "bg-orange-500 text-white";
    case 32:
      return "bg-rose-500 text-white";
    case 64:
      return "bg-red-600 text-white";
    case 128:
      return "bg-amber-400 text-slate-950";
    case 256:
      return "bg-amber-500 text-slate-950";
    case 512:
      return "bg-yellow-400 text-slate-950";
    case 1024:
      return "bg-emerald-400 text-slate-950";
    case 2048:
      return "bg-cyan-400 text-slate-950 ring-2 ring-cyan-200";
    default:
      return "bg-purple-500 text-white ring-2 ring-purple-300";
  }
}

export const Game2048View: React.FC<Game2048ViewProps> = ({
  isWindowFocused,
  onPhaseChange,
}) => {
  const [board, setBoard] = useState<Board>(() => createInitialBoard());
  const [score, setScore] = useState(0);
  const [moves, setMoves] = useState(0);
  const [prevState, setPrevState] = useState<{ board: Board; score: number; moves: number } | null>(null);
  const [wonShown, setWonShown] = useState(false);
  const [wonDismissed, setWonDismissed] = useState(false);
  const [isGameOver, setIsGameOver] = useState(false);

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

  useEffect(() => {
    onPhaseChange(isGameOver ? "gameover" : "playing");
  }, [isGameOver, onPhaseChange]);

  const loadLeaderboard = useCallback(async () => {
    setIsLoadingBoard(true);
    try {
      const res = await fetchArcadeLeaderboard(GAME_ID, 10);
      setLeaderboard(res.entries);
      setLeaderboardSource(res.source);
      setLeaderboardWarning(res.warning ?? null);
    } finally {
      setIsLoadingBoard(false);
    }
  }, []);

  useEffect(() => {
    void loadLeaderboard();
  }, [loadLeaderboard]);

  const maxTile = useMemo(() => getMaxTile(board), [board]);
  const bestScore = useMemo(() => {
    const top = leaderboard.length > 0 ? leaderboard[0].score : 0;
    return Math.max(top, score);
  }, [leaderboard, score]);

  const restartGame = useCallback(() => {
    setBoard(createInitialBoard());
    setScore(0);
    setMoves(0);
    setPrevState(null);
    setWonShown(false);
    setWonDismissed(false);
    setIsGameOver(false);
    setSaveMessage(null);
  }, []);

  const handleUndo = useCallback(() => {
    if (!prevState || isGameOver) return;
    setBoard(prevState.board);
    setScore(prevState.score);
    setMoves(prevState.moves);
    setPrevState(null);
  }, [prevState, isGameOver]);

  const makeMove = useCallback(
    (dir: MoveDir) => {
      if (isGameOver || (wonShown && !wonDismissed)) return;
      const res = applyMove(board, dir);
      if (!res.moved) return;

      setPrevState({ board: cloneBoard(board), score, moves });
      const withTile = addRandomTile(res.board);
      const nextScore = score + res.gained;
      setBoard(withTile);
      setScore(nextScore);
      setMoves((m) => m + 1);

      if (res.gained > 0) tetrisAudio.sfxLineClear(res.gained >= 128 ? 2 : 1);

      const nextMax = getMaxTile(withTile);
      if (nextMax >= 2048 && !wonShown) {
        setWonShown(true);
        tetrisAudio.sfxLineClear(4);
      }

      if (!hasValidMove(withTile)) {
        setIsGameOver(true);
        tetrisAudio.sfxGameOver();
      }
    },
    [board, score, moves, isGameOver, wonShown, wonDismissed]
  );

  useEffect(() => {
    if (!isWindowFocused) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

      const key = e.key.toLowerCase();
      if (key === "r") {
        e.preventDefault();
        restartGame();
        return;
      }
      if (key === "z" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        handleUndo();
        return;
      }
      const dirMap: Record<string, MoveDir> = {
        arrowup: "up",
        w: "up",
        arrowdown: "down",
        s: "down",
        arrowleft: "left",
        a: "left",
        arrowright: "right",
        d: "right",
      };
      const dir = dirMap[key];
      if (!dir) return;
      e.preventDefault();
      makeMove(dir);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isWindowFocused, makeMove, restartGame, handleUndo]);

  const handleSaveScore = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizeArcadePlayerName(playerName);
    if (!clean || score <= 0 || isSubmitting) return;
    setIsSubmitting(true);
    setSaveMessage(null);
    try {
      localStorage.setItem("last_arcade_player_name", clean);
      const res = await submitArcadeScore({
        gameId: GAME_ID,
        playerName: clean,
        score,
        metadata: {
          max_tile: maxTile,
          moves,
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

  return (
    <div className="h-full w-full max-w-[1440px] flex items-center justify-center gap-5 xl:gap-7">
      {/* Colonna Sinistra: Score, Controlli */}
      <div className="w-[220px] xl:w-[245px] shrink-0 flex flex-col gap-3">
        <div className="rounded-xl border border-slate-700 bg-[#0d121d] p-4 space-y-2.5 text-xs">
          <div className="flex justify-between items-center">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Punteggio</span>
            <span className="font-mono font-black text-lg text-white">{score}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Best</span>
            <span className="font-mono font-bold text-amber-300">{bestScore}</span>
          </div>
          <div className="h-px bg-slate-800" />
          <div className="flex justify-between items-center">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Max Tessera</span>
            <span className="font-mono font-bold text-cyan-300">{maxTile}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Mosse</span>
            <span className="font-mono font-bold text-slate-200">{moves}</span>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={!prevState || isGameOver}
            onClick={handleUndo}
            className="flex-1 py-2 rounded-lg border border-slate-700 bg-[#0d121d] hover:bg-slate-800 disabled:opacity-35 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Annulla</span>
          </button>
          <button
            type="button"
            onClick={restartGame}
            className="flex-1 py-2 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Nuova (R)</span>
          </button>
        </div>

        <div className="rounded-xl border border-slate-700 bg-[#0d121d] p-3.5 text-[11px] space-y-1.5">
          <div className="text-[10px] font-bold tracking-widest text-slate-400 uppercase mb-1.5">Comandi</div>
          <div className="flex justify-between text-slate-300"><span>Sposta</span><span className="font-mono text-slate-100">Frecce / WASD</span></div>
          <div className="flex justify-between text-slate-300"><span>Annulla</span><span className="font-mono text-slate-100">Ctrl + Z</span></div>
          <div className="flex justify-between text-slate-300"><span>Nuova partita</span><span className="font-mono text-amber-300">R</span></div>
        </div>
      </div>

      {/* Centro: Griglia 4x4 */}
      <div className="relative rounded-2xl border-2 border-amber-500/40 bg-[#0d121d] p-3.5 shadow-2xl shrink-0">
        <div className="grid grid-cols-4 gap-2.5 w-[396px] h-[396px]">
          {board.flatMap((row, r) =>
            row.map((val, c) => (
              <div
                key={`${r}-${c}`}
                className={`rounded-xl flex items-center justify-center font-black font-mono select-none transition-colors duration-100 ${getTileStyle(val)} ${
                  val >= 1024 ? "text-2xl" : val >= 128 ? "text-3xl" : "text-4xl"
                }`}
              >
                {val > 0 ? val : ""}
              </div>
            ))
          )}
        </div>

        {wonShown && !wonDismissed && !isGameOver && (
          <div className="absolute inset-0 rounded-2xl bg-black/80 flex flex-col items-center justify-center gap-3 text-center p-6">
            <div className="text-4xl font-black tracking-wider text-cyan-300">2048!</div>
            <p className="text-xs text-slate-300">Hai raggiunto 2048! Vuoi continuare per alzare il record?</p>
            <div className="flex gap-2 mt-1">
              <button
                type="button"
                onClick={() => setWonDismissed(true)}
                className="px-4 py-2 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-black text-xs font-black tracking-wider cursor-pointer"
              >
                CONTINUA
              </button>
              <button
                type="button"
                onClick={restartGame}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-xs font-bold cursor-pointer"
              >
                NUOVA PARTITA
              </button>
            </div>
          </div>
        )}

        {isGameOver && (
          <div className="absolute inset-0 rounded-2xl bg-black/85 flex flex-col items-center justify-center gap-3 text-center p-6">
            <div className="text-2xl font-black tracking-[0.2em] text-rose-400">GAME OVER</div>
            <div className="font-mono text-4xl font-black text-white">{score}</div>
            <div className="text-[11px] text-slate-400">
              Max tessera: <span className="font-bold text-amber-300">{maxTile}</span> · {moves} mosse
            </div>

            {score > 0 && !saveMessage && (
              <form onSubmit={(e) => void handleSaveScore(e)} className="flex items-center gap-2 mt-1">
                <input
                  type="text"
                  maxLength={10}
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  placeholder="Tuo nome"
                  className="w-28 px-2.5 py-1.5 rounded bg-slate-900 border border-slate-600 text-xs text-white text-center outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  disabled={isSubmitting || !playerName.trim()}
                  className="px-3 py-1.5 rounded bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-black text-xs font-black cursor-pointer"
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
              onClick={restartGame}
              className="mt-1 px-5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-xs font-black tracking-widest flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>RIGIOCA (R)</span>
            </button>
          </div>
        )}
      </div>

      {/* Colonna Destra: Classifica TOP 10 */}
      <div className="w-[260px] xl:w-[295px] max-h-[428px] shrink-0 rounded-xl border border-slate-700 bg-[#0d121d] p-4 flex flex-col">
        <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-800">
          <span className="text-xs font-black tracking-[0.14em] text-white flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5 text-amber-400" />
            TOP 10 · 2048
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
              const entryMax = meta.max_tile !== undefined ? Number(meta.max_tile) : null;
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
                      {entryMax !== null ? `Max ${entryMax}` : "2048"}
                      {dateLabel && <span className="text-slate-500"> · {dateLabel}</span>}
                    </div>
                  </div>
                  <span className="font-mono font-black text-amber-300">{entry.score}</span>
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
