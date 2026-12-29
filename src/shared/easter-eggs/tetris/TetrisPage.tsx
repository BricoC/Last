import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Pause, Play, RefreshCw, Trophy, Volume2, VolumeX, X, Cloud, HardDrive } from "lucide-react";
import { useWindowStore } from "@/shared/stores/useWindowStore";
import { useEasterEggStore } from "@/shared/easter-eggs/useEasterEggStore";
import {
  type ArcadeScoreEntry,
  fetchArcadeLeaderboard,
  sanitizeArcadePlayerName,
  submitArcadeScore,
} from "@/shared/easter-eggs/arcadeLeaderboardService";
import {
  type ActivePiece,
  BOARD_COLS,
  BOARD_ROWS,
  DAS_INITIAL_FRAMES,
  DAS_REPEAT_FRAMES,
  ID_TO_PIECE,
  LINE_CLEAR_FRAMES,
  NTSC_FPS,
  PIECE_ORDER,
  PIECE_SHAPES,
  PIECE_STYLE,
  type PieceStats,
  type PieceType,
  SOFT_DROP_FRAMES,
  clearRowsFromBoard,
  computeLevelFromLines,
  computeLineClearScore,
  createEmptyBoard,
  createEmptyStats,
  findFullRows,
  formatLevel2,
  formatLines3,
  formatScore6,
  getGravityFrames,
  getLevelPalette,
  getPieceCells,
  isValidPosition,
  lockPieceToBoard,
  rollNextNesPiece,
  spawnPiece,
} from "./tetrisEngine";
import { tetrisAudio } from "./tetrisAudio";
import { SnesIcon } from "./SnesIcon";
import { ModernTetrisView } from "./ModernTetrisView";
import { SnakeView } from "./SnakeView";
import { Game2048View } from "./Game2048View";
import { ArcadeHubView, type ArcadeGameId } from "./ArcadeHubView";
import { BlackScreenParticles } from "./BlackScreenParticles";

const GAME_ID = "tetris_nes";
const FRAME_MS = 1000 / NTSC_FPS;
const TILE_SIZE = 40;
const CANVAS_W = BOARD_COLS * TILE_SIZE;
const CANVAS_H = BOARD_ROWS * TILE_SIZE;
const MAX_PLAYER_NAME = 10;

type GamePhase = "menu" | "playing" | "paused" | "gameover";

interface TetrisEngineState {
  board: number[][];
  active: ActivePiece | null;
  next: PieceType;
  lastPiece: PieceType | null;
  score: number;
  lines: number;
  level: number;
  startLevel: number;
  stats: PieceStats;
  gravityCounter: number;
  clearingRows: number[];
  clearAnimFrame: number;
  dasDir: -1 | 0 | 1;
  dasCounter: number;
  softDropCounter: number;
  softDropActive: boolean;
  keysDown: Set<string>;
}

function createInitialEngineState(startLevel: number): TetrisEngineState {
  const first = rollNextNesPiece(null);
  const next = rollNextNesPiece(first);
  const stats = createEmptyStats();
  stats[first] = 1;
  return {
    board: createEmptyBoard(),
    active: spawnPiece(first),
    next,
    lastPiece: first,
    score: 0,
    lines: 0,
    level: startLevel,
    startLevel,
    stats,
    gravityCounter: 0,
    clearingRows: [],
    clearAnimFrame: 0,
    dasDir: 0,
    dasCounter: 0,
    softDropCounter: 0,
    softDropActive: false,
    keysDown: new Set(),
  };
}

function drawNesTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  pieceType: PieceType,
  level: number
): void {
  const palette = getLevelPalette(level);
  const style = PIECE_STYLE[pieceType];
  const u = Math.max(1, Math.floor(size / 8));

  ctx.fillStyle = "#000000";
  ctx.fillRect(x, y, size, size);

  const innerSize = size - 1;
  if (style === 3) {
    // Blocco classico bianco con cornice color1 (T, O, I)
    ctx.fillStyle = palette.primary;
    ctx.fillRect(x, y, innerSize, innerSize);
    ctx.fillStyle = palette.highlight;
    ctx.fillRect(x + u, y + u, innerSize - u * 2, innerSize - u * 2);
    // Riflesso angolare bianco in alto a sinistra
    ctx.fillRect(x, y, u, u);
  } else {
    // Blocco solido color1 o color2 con riflesso NES in alto a sinistra
    const fill = style === 1 ? palette.primary : palette.secondary;
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, innerSize, innerSize);
    ctx.fillStyle = palette.highlight;
    ctx.fillRect(x, y, u, u);
    ctx.fillRect(x + u, y + u, u * 2, u);
    ctx.fillRect(x + u, y + u, u, u * 2);
  }
}

function drawMiniPiece(
  canvas: HTMLCanvasElement | null,
  piece: PieceType,
  level: number,
  tileSize = 12
): void {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const shape = PIECE_SHAPES[piece][0];
  let minX = 99;
  let maxX = -99;
  let minY = 99;
  let maxY = -99;
  for (const [cx, cy] of shape) {
    if (cx < minX) minX = cx;
    if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;
  }

  const pieceW = (maxX - minX + 1) * tileSize;
  const pieceH = (maxY - minY + 1) * tileSize;
  const offsetX = Math.floor((canvas.width - pieceW) / 2);
  const offsetY = Math.floor((canvas.height - pieceH) / 2);

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const [cx, cy] of shape) {
    drawNesTile(
      ctx,
      offsetX + (cx - minX) * tileSize,
      offsetY + (cy - minY) * tileSize,
      tileSize,
      piece,
      level
    );
  }
}

const MiniPieceCanvas: React.FC<{ piece: PieceType; level: number; tileSize?: number; width?: number; height?: number }> = ({
  piece,
  level,
  tileSize = 10,
  width = 48,
  height = 28,
}) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    drawMiniPiece(ref.current, piece, level, tileSize);
  }, [piece, level, tileSize]);
  return <canvas ref={ref} width={width} height={height} className="block shrink-0" />;
};

interface TetrisPageProps {
  windowId: string;
}

export const TetrisPage: React.FC<TetrisPageProps> = ({ windowId }) => {
  const activeWindowId = useWindowStore((s) => s.activeWindowId);
  const currentWin = useWindowStore((s) => s.windows.find((w) => w.id === windowId));
  const openWindow = useWindowStore((s) => s.openWindow);
  const closeWindow = useWindowStore((s) => s.closeWindow);
  const updateWindowTitle = useWindowStore((s) => s.updateWindowTitle);
  const closeTetrisSession = useEasterEggStore((s) => s.closeTetrisSession);
  const setTetrisPausedStore = useEasterEggStore((s) => s.setTetrisPaused);
  const isArcadeUnlocked = useEasterEggStore((s) => s.isArcadeUnlocked);
  const isArcadeLockedOut = useEasterEggStore((s) => s.isArcadeLockedOut);
  const unlockArcade = useEasterEggStore((s) => s.unlockArcade);
  const lockArcade = useEasterEggStore((s) => s.lockArcade);
  const lockoutArcade = useEasterEggStore((s) => s.lockoutArcade);

  const isWindowFocused = activeWindowId === windowId && !currentWin?.isMinimized;

  // Secret gate state (7× Invio -> bare textbox -> "play", max 5 errori)
  const enterCountRef = useRef(0);
  const [isPromptVisible, setIsPromptVisible] = useState(false);
  const [secretInput, setSecretInput] = useState("");
  const wrongAttemptsRef = useRef(0);
  const secretInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedGame, setSelectedGame] = useState<ArcadeGameId | null>(null);

  // Nasconde qualsiasi indizio nella barra del titolo finché lo schermo nero non viene sbloccato
  useEffect(() => {
    if (!isArcadeUnlocked) {
      updateWindowTitle(windowId, "\u00A0");
    } else if (selectedGame === null) {
      updateWindowTitle(windowId, "Arcade");
    } else if (selectedGame === "classic") {
      updateWindowTitle(windowId, "Tetris Classic");
    } else if (selectedGame === "snake") {
      updateWindowTitle(windowId, "Snake");
    } else if (selectedGame === "2048") {
      updateWindowTitle(windowId, "2048");
    } else {
      updateWindowTitle(windowId, "Tetris Modern");
    }
  }, [isArcadeUnlocked, selectedGame, updateWindowTitle, windowId]);
  const mode: ArcadeGameId = selectedGame ?? "classic";
  const [modernPhase, setModernPhase] = useState<GamePhase>("menu");
  const modernControlsRef = useRef<{ pause: () => void; resume: () => void } | null>(null);
  const [snakePhase, setSnakePhase] = useState<GamePhase>("menu");
  const snakeControlsRef = useRef<{ pause: () => void; resume: () => void } | null>(null);
  const [game2048Phase, setGame2048Phase] = useState<GamePhase>("playing");

  const [phase, setPhase] = useState<GamePhase>("menu");
  const [pausedBySwitch, setPausedBySwitch] = useState(false);
  const [startLevel, setStartLevel] = useState(0);
  const [isMuted, setIsMuted] = useState(tetrisAudio.isMuted());

  // Snapshot reattivo per HUD React
  const [hud, setHud] = useState({
    score: 0,
    lines: 0,
    level: 0,
    next: "T" as PieceType,
    stats: createEmptyStats(),
  });

  // Leaderboard state
  const [leaderboard, setLeaderboard] = useState<ArcadeScoreEntry[]>([]);
  const [leaderboardSource, setLeaderboardSource] = useState<"supabase" | "local">("local");
  const [leaderboardWarning, setLeaderboardWarning] = useState<string | null>(null);
  const [isLoadingBoard, setIsLoadingBoard] = useState(false);

  // Salvataggio punteggio Game Over
  const [playerName, setPlayerName] = useState(() => {
    try {
      return localStorage.getItem("last_arcade_player_name") || "";
    } catch {
      return "";
    }
  });
  const [isSubmittingScore, setIsSubmittingScore] = useState(false);
  const [scoreSavedMsg, setScoreSavedMsg] = useState<string | null>(null);
  const [hasSavedCurrentRun, setHasSavedCurrentRun] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<TetrisEngineState>(createInitialEngineState(0));
  const phaseRef = useRef<GamePhase>("menu");
  phaseRef.current = phase;

  const topScore = useMemo(() => {
    const bestRemote = leaderboard.length > 0 ? leaderboard[0].score : 0;
    return Math.max(bestRemote, hud.score);
  }, [leaderboard, hud.score]);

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

  const syncHudFromState = useCallback(() => {
    const s = stateRef.current;
    setHud({
      score: s.score,
      lines: s.lines,
      level: s.level,
      next: s.next,
      stats: { ...s.stats },
    });
  }, []);

  const drawBoard = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const s = stateRef.current;
    const isTetrisFlash =
      s.clearingRows.length === 4 && Math.floor(s.clearAnimFrame / 3) % 2 === 0;

    // Sfondo nero puro (o flash bianco sul Tetris da 4 righe!)
    ctx.fillStyle = isTetrisFlash ? "#1e293b" : "#000000";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Sottilissima griglia di riferimento
    ctx.strokeStyle = isTetrisFlash ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.04)";
    ctx.lineWidth = 1;
    for (let c = 1; c < BOARD_COLS; c++) {
      ctx.beginPath();
      ctx.moveTo(c * TILE_SIZE + 0.5, 0);
      ctx.lineTo(c * TILE_SIZE + 0.5, CANVAS_H);
      ctx.stroke();
    }
    for (let r = 1; r < BOARD_ROWS; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * TILE_SIZE + 0.5);
      ctx.lineTo(CANVAS_W, r * TILE_SIZE + 0.5);
      ctx.stroke();
    }

    const clearingSet = new Set(s.clearingRows);
    const wipeStep = Math.floor((s.clearAnimFrame / LINE_CLEAR_FRAMES) * 5);

    // Celle bloccate
    for (let r = 0; r < BOARD_ROWS; r++) {
      for (let c = 0; c < BOARD_COLS; c++) {
        const cellId = s.board[r][c];
        if (!cellId) continue;
        if (clearingSet.has(r)) {
          // Wipe autentico NES dal centro (colonne 4,5) verso l'esterno (0,9)
          const distFromCenter = c < 5 ? 4 - c : c - 5;
          if (distFromCenter < wipeStep) continue;
        }
        const pieceType = ID_TO_PIECE[cellId];
        if (pieceType) {
          drawNesTile(ctx, c * TILE_SIZE, r * TILE_SIZE, TILE_SIZE, pieceType, s.level);
        }
      }
    }

    // Pezzo attivo (NIENTE ghost piece - 100% puro NES!)
    if (s.active && phaseRef.current !== "menu" && s.clearingRows.length === 0) {
      for (const [cx, cy] of getPieceCells(s.active)) {
        if (cy >= 0 && cy < BOARD_ROWS && cx >= 0 && cx < BOARD_COLS) {
          drawNesTile(ctx, cx * TILE_SIZE, cy * TILE_SIZE, TILE_SIZE, s.active.type, s.level);
        }
      }
    }
  }, []);

  // Cleanup audio alla dismissione reale (quando l'utente chiude la sessione)
  useEffect(() => {
    return () => {
      tetrisAudio.stopMusic();
      setTetrisPausedStore(false);
    };
  }, [setTetrisPausedStore]);

  // Ascolta 7 pressioni di Invio sullo schermo nero per far apparire la textbox segreta
  useEffect(() => {
    if (isArcadeUnlocked || isArcadeLockedOut || isPromptVisible || !isWindowFocused) return;
    const handleGateKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        enterCountRef.current += 1;
        if (enterCountRef.current >= 7) {
          enterCountRef.current = 0;
          setIsPromptVisible(true);
        }
      }
    };
    window.addEventListener("keydown", handleGateKey, true);
    return () => window.removeEventListener("keydown", handleGateKey, true);
  }, [isArcadeUnlocked, isArcadeLockedOut, isPromptVisible, isWindowFocused]);

  useEffect(() => {
    if (isPromptVisible && secretInputRef.current) {
      secretInputRef.current.focus();
    }
  }, [isPromptVisible]);

  const handleSecretSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (isArcadeLockedOut) return;
      const attempt = secretInput.trim().toLowerCase();
      if (attempt === "play") {
        setSecretInput("");
        setIsPromptVisible(false);
        unlockArcade();
        return;
      }
      wrongAttemptsRef.current += 1;
      setSecretInput("");
      if (wrongAttemptsRef.current >= 5) {
        setIsPromptVisible(false);
        lockoutArcade();
      }
    },
    [isArcadeLockedOut, lockoutArcade, secretInput, unlockArcade]
  );

  // Sincronizza stato pausa verso la topbar (icona SNES pulsa quando è in pausa)
  const displayPhase = !isArcadeUnlocked || selectedGame === null
    ? "menu"
    : mode === "modern"
    ? modernPhase
    : mode === "snake"
    ? snakePhase
    : mode === "2048"
    ? game2048Phase
    : phase;
  useEffect(() => {
    setTetrisPausedStore(displayPhase === "paused");
  }, [displayPhase, setTetrisPausedStore]);

  // Pausa automatica quando si cambia pagina o si minimizza la finestra!
  useEffect(() => {
    if (selectedGame === "classic" && isArcadeUnlocked && !isWindowFocused && phaseRef.current === "playing") {
      stateRef.current.keysDown.clear();
      stateRef.current.dasDir = 0;
      stateRef.current.dasCounter = 0;
      stateRef.current.softDropActive = false;
      tetrisAudio.pauseMusic();
      setPausedBySwitch(true);
      setPhase("paused");
    }
  }, [selectedGame, isArcadeUnlocked, isWindowFocused]);

  const handleSelectGame = useCallback((nextGame: ArcadeGameId | null) => {
    tetrisAudio.stopMusic();
    stateRef.current.keysDown.clear();
    stateRef.current.dasDir = 0;
    stateRef.current.softDropActive = false;
    setPausedBySwitch(false);
    setPhase("menu");
    setModernPhase("menu");
    setSnakePhase("menu");
    setGame2048Phase("playing");
    setSelectedGame(nextGame);
  }, []);

  const startGame = useCallback(
    (levelOverride?: number) => {
      const chosenLevel = levelOverride !== undefined ? levelOverride : startLevel;
      stateRef.current = createInitialEngineState(chosenLevel);
      setPausedBySwitch(false);
      setScoreSavedMsg(null);
      setHasSavedCurrentRun(false);
      setPhase("playing");
      syncHudFromState();
      drawBoard();
      tetrisAudio.stopMusic();
      tetrisAudio.setTempoFactor(1 + Math.min(0.45, chosenLevel * 0.02));
      tetrisAudio.startMusic();
    },
    [startLevel, syncHudFromState, drawBoard]
  );

  const pauseGame = useCallback((bySwitch = false) => {
    if (phaseRef.current !== "playing") return;
    stateRef.current.keysDown.clear();
    stateRef.current.dasDir = 0;
    stateRef.current.dasCounter = 0;
    stateRef.current.softDropActive = false;
    tetrisAudio.pauseMusic();
    if (!bySwitch) tetrisAudio.sfxPause();
    setPausedBySwitch(bySwitch);
    setPhase("paused");
  }, []);

  const resumeGame = useCallback(() => {
    if (phaseRef.current !== "paused") return;
    setPausedBySwitch(false);
    setPhase("playing");
    tetrisAudio.sfxPause();
    tetrisAudio.startMusic();
  }, []);

  const toggleMute = useCallback(() => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    tetrisAudio.setMuted(nextMuted);
    if (!nextMuted && displayPhase === "playing") {
      tetrisAudio.startMusic();
    }
  }, [isMuted, displayPhase]);

  const handleCloseSession = useCallback(() => {
    tetrisAudio.stopMusic();
    lockArcade();
    closeTetrisSession();
    closeWindow(windowId);
  }, [lockArcade, closeTetrisSession, closeWindow, windowId]);

  const triggerGameOver = useCallback(() => {
    tetrisAudio.sfxGameOver();
    stateRef.current.keysDown.clear();
    setPhase("gameover");
    syncHudFromState();
    drawBoard();
  }, [syncHudFromState, drawBoard]);

  const tryMoveHorizontal = useCallback((dir: -1 | 1): boolean => {
    const s = stateRef.current;
    if (!s.active || s.clearingRows.length > 0) return false;
    const moved: ActivePiece = { ...s.active, x: s.active.x + dir };
    if (isValidPosition(s.board, moved)) {
      s.active = moved;
      tetrisAudio.sfxMove();
      return true;
    }
    return false;
  }, []);

  const tryRotate = useCallback((dir: 1 | -1): boolean => {
    const s = stateRef.current;
    if (!s.active || s.clearingRows.length > 0) return false;
    const totalRots = PIECE_SHAPES[s.active.type].length;
    if (totalRots <= 1) return false;
    const nextRot = (s.active.rotation + dir + totalRots) % totalRots;
    const rotated: ActivePiece = { ...s.active, rotation: nextRot };
    // Pure Nintendo Rotation System: nessun wall-kick moderno
    if (isValidPosition(s.board, rotated)) {
      s.active = rotated;
      tetrisAudio.sfxRotate();
      return true;
    }
    return false;
  }, []);

  const lockAndAdvance = useCallback(() => {
    const s = stateRef.current;
    if (!s.active) return;

    s.board = lockPieceToBoard(s.board, s.active);
    s.active = null;
    s.gravityCounter = 0;

    const fullRows = findFullRows(s.board);
    if (fullRows.length > 0) {
      s.clearingRows = fullRows;
      s.clearAnimFrame = 0;
      tetrisAudio.sfxLineClear(fullRows.length);
      return;
    }

    tetrisAudio.sfxLock();

    const nextType = s.next;
    const spawned = spawnPiece(nextType);
    const upcoming = rollNextNesPiece(nextType);
    s.lastPiece = nextType;
    s.next = upcoming;
    s.stats[nextType] += 1;

    if (!isValidPosition(s.board, spawned)) {
      s.active = spawned;
      triggerGameOver();
      return;
    }

    s.active = spawned;
    syncHudFromState();
  }, [syncHudFromState, triggerGameOver]);

  const stepFrame = useCallback(() => {
    const s = stateRef.current;
    if (phaseRef.current !== "playing") return;

    // 1. Animazione line clear NES
    if (s.clearingRows.length > 0) {
      s.clearAnimFrame += 1;
      if (s.clearAnimFrame >= LINE_CLEAR_FRAMES) {
        const clearedCount = s.clearingRows.length;
        const oldLevel = s.level;
        s.board = clearRowsFromBoard(s.board, s.clearingRows);
        s.clearingRows = [];
        s.clearAnimFrame = 0;

        s.score += computeLineClearScore(clearedCount, oldLevel);
        s.lines += clearedCount;
        const newLevel = computeLevelFromLines(s.startLevel, s.lines);
        if (newLevel > oldLevel) {
          s.level = newLevel;
          tetrisAudio.sfxLevelUp();
          tetrisAudio.setTempoFactor(1 + Math.min(0.45, newLevel * 0.02));
        }

        const nextType = s.next;
        const spawned = spawnPiece(nextType);
        s.lastPiece = nextType;
        s.next = rollNextNesPiece(nextType);
        s.stats[nextType] += 1;

        if (!isValidPosition(s.board, spawned)) {
          s.active = spawned;
          triggerGameOver();
          return;
        }
        s.active = spawned;
        syncHudFromState();
      }
      return;
    }

    // 2. DAS orizzontale autentico NES
    if (s.dasDir !== 0) {
      s.dasCounter += 1;
      if (s.dasCounter >= DAS_INITIAL_FRAMES) {
        if ((s.dasCounter - DAS_INITIAL_FRAMES) % DAS_REPEAT_FRAMES === 0) {
          const moved = tryMoveHorizontal(s.dasDir);
          if (!moved) {
            // Mantiene il DAS "caricato" contro il muro come nel vero NES
            s.dasCounter = DAS_INITIAL_FRAMES;
          }
        }
      }
    }

    if (!s.active) return;

    // 3. Soft drop o gravità naturale NTSC
    if (s.softDropActive) {
      s.softDropCounter += 1;
      if (s.softDropCounter >= SOFT_DROP_FRAMES) {
        s.softDropCounter = 0;
        const down: ActivePiece = { ...s.active, y: s.active.y + 1 };
        if (isValidPosition(s.board, down)) {
          s.active = down;
          s.score += 1;
          s.gravityCounter = 0;
          syncHudFromState();
        } else {
          lockAndAdvance();
        }
      }
    } else {
      const threshold = getGravityFrames(s.level);
      s.gravityCounter += 1;
      if (s.gravityCounter >= threshold) {
        s.gravityCounter = 0;
        const down: ActivePiece = { ...s.active, y: s.active.y + 1 };
        if (isValidPosition(s.board, down)) {
          s.active = down;
        } else {
          lockAndAdvance();
        }
      }
    }
  }, [lockAndAdvance, syncHudFromState, triggerGameOver, tryMoveHorizontal]);

  // Game loop a passo fisso NTSC 60.0988 Hz
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;

    const loop = (now: number) => {
      const dt = Math.min(100, now - lastTime);
      lastTime = now;

      if (phaseRef.current === "playing") {
        accumulator += dt;
        while (accumulator >= FRAME_MS) {
          stepFrame();
          accumulator -= FRAME_MS;
        }
      } else {
        accumulator = 0;
      }

      drawBoard();
      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [stepFrame, drawBoard]);

  // Gestione tastiera (attiva solo quando l'Arcade è sbloccato e Tetris Classic è attivo e in primo piano)
  useEffect(() => {
    if (!isArcadeUnlocked || selectedGame !== "classic" || !isWindowFocused) return;

    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === "input" || tag === "textarea" || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;

      const key = e.key;
      const lower = key.toLowerCase();

      // Spazio: avvia dal menu o mette in pausa / riprende (100% NES puro, niente hard drop)
      if (key === " ") {
        if (phaseRef.current === "playing") {
          e.preventDefault();
          pauseGame(false);
          return;
        }
        if (phaseRef.current === "paused") {
          e.preventDefault();
          resumeGame();
          return;
        }
        if (phaseRef.current === "menu") {
          e.preventDefault();
          startGame();
          return;
        }
      }

      if (phaseRef.current === "menu") {
        if (key === "ArrowLeft") {
          e.preventDefault();
          setStartLevel((l) => Math.max(0, l - 1));
        } else if (key === "ArrowRight") {
          e.preventDefault();
          setStartLevel((l) => Math.min(19, l + 1));
        } else if (key === "ArrowUp") {
          e.preventDefault();
          setStartLevel((l) => Math.max(0, l - 5));
        } else if (key === "ArrowDown") {
          e.preventDefault();
          setStartLevel((l) => Math.min(19, l + 5));
        } else if (key === "Enter") {
          e.preventDefault();
          startGame();
        }
        return;
      }

      if (phaseRef.current !== "playing") return;

      const s = stateRef.current;
      if (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowDown" || key === "ArrowUp") {
        e.preventDefault();
      }

      if (e.repeat) return;

      s.keysDown.add(key);

      if (key === "ArrowLeft") {
        s.dasDir = -1;
        s.dasCounter = 0;
        tryMoveHorizontal(-1);
      } else if (key === "ArrowRight") {
        s.dasDir = 1;
        s.dasCounter = 0;
        tryMoveHorizontal(1);
      } else if (key === "ArrowDown") {
        s.softDropActive = true;
        s.softDropCounter = 0;
      } else if (key === "ArrowUp" || lower === "x") {
        tryRotate(1);
      } else if (lower === "z") {
        tryRotate(-1);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const s = stateRef.current;
      s.keysDown.delete(e.key);

      if (e.key === "ArrowLeft") {
        if (s.keysDown.has("ArrowRight")) {
          s.dasDir = 1;
          s.dasCounter = 0;
        } else {
          s.dasDir = 0;
          s.dasCounter = 0;
        }
      } else if (e.key === "ArrowRight") {
        if (s.keysDown.has("ArrowLeft")) {
          s.dasDir = -1;
          s.dasCounter = 0;
        } else {
          s.dasDir = 0;
          s.dasCounter = 0;
        }
      } else if (e.key === "ArrowDown") {
        s.softDropActive = false;
        s.softDropCounter = 0;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [isArcadeUnlocked, selectedGame, isWindowFocused, pauseGame, resumeGame, startGame, tryMoveHorizontal, tryRotate]);

  // Boss key: Esc mette in pausa il gioco e porta subito la vista su DDT Studio
  useEffect(() => {
    if (!isArcadeUnlocked || !isWindowFocused) return;
    const handleEscapeSwitch = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (selectedGame === "modern") {
        modernControlsRef.current?.pause();
      } else if (selectedGame === "snake") {
        snakeControlsRef.current?.pause();
      } else if (selectedGame === "classic") {
        pauseGame(false);
      } else {
        tetrisAudio.pauseMusic();
      }
      openWindow({
        id: "ddt-studio",
        title: "DDT Studio",
        componentId: "ddt-studio",
        iconName: "FileText",
        isMaximized: true,
      });
    };
    window.addEventListener("keydown", handleEscapeSwitch);
    return () => window.removeEventListener("keydown", handleEscapeSwitch);
  }, [isArcadeUnlocked, isWindowFocused, selectedGame, pauseGame, openWindow]);

  const handleSaveScore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hasSavedCurrentRun || isSubmittingScore) return;
    const cleanName = sanitizeArcadePlayerName(playerName);
    if (!cleanName) {
      setScoreSavedMsg("Inserisci un nome (max 10 caratteri).");
      return;
    }

    setIsSubmittingScore(true);
    try {
      localStorage.setItem("last_arcade_player_name", cleanName);
    } catch {
      // ignore
    }

    try {
      const res = await submitArcadeScore({
        gameId: GAME_ID,
        playerName: cleanName,
        score: hud.score,
        metadata: {
          level: hud.level,
          lines: hud.lines,
          start_level: stateRef.current.startLevel,
        },
      });
      setHasSavedCurrentRun(true);
      setScoreSavedMsg(
        res.savedTo === "supabase"
          ? "Record salvato su Supabase!"
          : res.warning || "Record salvato in locale."
      );
      await loadLeaderboard();
    } finally {
      setIsSubmittingScore(false);
    }
  };

  const palette = getLevelPalette(phase === "menu" ? startLevel : hud.level);

  // Schermo nero segreto prima dello sblocco (nessun testo, nessun header, nessun pulsante)
  if (!isArcadeUnlocked) {
    return (
      <div
        className="relative w-full h-full bg-black flex items-center justify-center select-none overflow-hidden"
        onMouseDown={() => {
          if (isPromptVisible && secretInputRef.current) {
            secretInputRef.current.focus();
          }
        }}
      >
        <BlackScreenParticles />
        {isPromptVisible && !isArcadeLockedOut && (
          <form onSubmit={handleSecretSubmit} className="relative z-10">
            <input
              ref={secretInputRef}
              type="text"
              value={secretInput}
              onChange={(e) => setSecretInput(e.target.value)}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              className="w-56 h-9 px-3 bg-black border border-neutral-800 text-neutral-200 text-sm font-mono text-center focus:outline-none focus:border-neutral-600"
            />
          </form>
        )}
      </div>
    );
  }

  return (
    <div className="w-full h-full flex flex-col bg-[#090b10] text-slate-100 select-none overflow-hidden font-mono">
      {/* Header interno della pagina Arcade / Tetris */}
      <div className="h-11 shrink-0 px-4 border-b border-slate-800 bg-[#0f131b] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {selectedGame !== null && (
            <button
              type="button"
              onClick={() => handleSelectGame(null)}
              className="h-7 px-2.5 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors"
              title="Torna alla selezione giochi"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Giochi</span>
            </button>
          )}

          <SnesIcon className="w-5 h-5 shrink-0" />
          <span className="text-sm font-black tracking-[0.18em] text-white">
            {selectedGame === null
              ? "ARCADE"
              : selectedGame === "classic"
              ? "TETRIS CLASSIC"
              : selectedGame === "snake"
              ? "SNAKE"
              : selectedGame === "2048"
              ? "2048"
              : "TETRIS MODERN"}
          </span>

          {selectedGame !== null && (
            <span
              className="text-[10px] font-bold px-2 py-0.5 rounded border tracking-wider"
              style={{
                borderColor:
                  displayPhase === "playing"
                    ? "#10b981"
                    : displayPhase === "paused"
                    ? "#f59e0b"
                    : displayPhase === "gameover"
                    ? "#ef4444"
                    : "#38bdf8",
                color:
                  displayPhase === "playing"
                    ? "#6ee7b7"
                    : displayPhase === "paused"
                    ? "#fde68a"
                    : displayPhase === "gameover"
                    ? "#fca5a5"
                    : "#7dd3fc",
                backgroundColor: "rgba(15, 23, 42, 0.8)",
              }}
            >
              {displayPhase === "playing"
                ? "IN GIOCO"
                : displayPhase === "paused"
                ? "IN PAUSA"
                : displayPhase === "gameover"
                ? "GAME OVER"
                : "PRONTO"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {selectedGame !== null && (
            <>
              <button
                type="button"
                onClick={toggleMute}
                className="h-7 px-2.5 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
                title={isMuted ? "Attiva audio" : "Disattiva audio"}
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-400" />}
                <span>{isMuted ? "Muto" : "Audio"}</span>
              </button>

              {mode !== "2048" && (displayPhase === "playing" || displayPhase === "paused") && (
                <button
                  type="button"
                  onClick={() => {
                    if (mode === "modern") {
                      if (modernPhase === "playing") modernControlsRef.current?.pause();
                      else modernControlsRef.current?.resume();
                    } else if (mode === "snake") {
                      if (snakePhase === "playing") snakeControlsRef.current?.pause();
                      else snakeControlsRef.current?.resume();
                    } else {
                      if (phase === "playing") pauseGame(false);
                      else resumeGame();
                    }
                  }}
                  className="h-7 px-2.5 rounded border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
                  title={mode === "modern" || mode === "snake" ? "Metti in pausa / riprendi (P)" : "Metti in pausa / riprendi (Spazio)"}
                >
                  {displayPhase === "playing" ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>
                    {displayPhase === "playing"
                      ? mode === "modern" || mode === "snake" ? "Pausa (P)" : "Pausa (Spazio)"
                      : mode === "modern" || mode === "snake" ? "Riprendi (P)" : "Riprendi (Spazio)"}
                  </span>
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={handleCloseSession}
            className="h-7 px-2.5 rounded border border-rose-500/40 bg-rose-500/15 hover:bg-rose-600 text-rose-200 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
            title="Chiude la finestra Arcade"
          >
            <X className="w-3.5 h-3.5" />
            <span>Chiudi</span>
          </button>
        </div>
      </div>

      {/* Selezione gioco con copertine oppure gioco attivo */}
      {selectedGame === null ? (
        <ArcadeHubView onSelectGame={(g) => handleSelectGame(g)} />
      ) : (
      <div className="flex-1 min-h-0 flex items-center justify-center px-5 py-3 overflow-hidden">
        {selectedGame === "modern" ? (
          <ModernTetrisView
            isWindowFocused={isWindowFocused}
            onPhaseChange={setModernPhase}
            onRegisterControls={(ctrl) => {
              modernControlsRef.current = ctrl;
            }}
          />
        ) : selectedGame === "snake" ? (
          <SnakeView
            isWindowFocused={isWindowFocused}
            onPhaseChange={setSnakePhase}
            onRegisterControls={(ctrl) => {
              snakeControlsRef.current = ctrl;
            }}
          />
        ) : selectedGame === "2048" ? (
          <Game2048View
            isWindowFocused={isWindowFocused}
            onPhaseChange={setGame2048Phase}
          />
        ) : (
        <div className="h-full w-full max-w-[1680px] flex items-center justify-center gap-5 xl:gap-7">
          {/* Colonna Sinistra: STATISTICS (7 pezzi NES) */}
          <div className="w-[210px] xl:w-[245px] max-h-full shrink-0 rounded-xl border-2 border-slate-600 bg-black/90 p-4 shadow-xl flex flex-col justify-between">
            <div>
              <div className="text-center text-sm font-black tracking-[0.22em] text-slate-200 mb-3.5 border-b border-slate-800 pb-2">
                STATISTICS
              </div>
              <div className="space-y-2.5 xl:space-y-3">
                {PIECE_ORDER.map((piece) => (
                  <div key={piece} className="flex items-center justify-between gap-2">
                    <MiniPieceCanvas
                      piece={piece}
                      level={phase === "menu" ? startLevel : hud.level}
                      tileSize={13}
                      width={60}
                      height={30}
                    />
                    <span className="text-lg xl:text-xl font-black tracking-widest text-rose-500 tabular-nums">
                      {formatLines3(hud.stats[piece])}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 pt-3.5 border-t border-slate-800 text-[11px] xl:text-xs leading-relaxed text-slate-400 space-y-1.5">
              <div className="font-bold text-slate-200 tracking-wider mb-1.5">COMANDI</div>
              <div className="flex justify-between"><span>Muovi</span><kbd className="text-slate-100 font-bold">← →</kbd></div>
              <div className="flex justify-between"><span>Soft drop</span><kbd className="text-slate-100 font-bold">↓</kbd></div>
              <div className="flex justify-between"><span>Ruota OR</span><kbd className="text-slate-100 font-bold">↑ / X</kbd></div>
              <div className="flex justify-between"><span>Ruota ANT</span><kbd className="text-slate-100 font-bold">Z</kbd></div>
              <div className="flex justify-between"><span>Pausa / Via</span><kbd className="text-amber-300 font-bold">Spazio</kbd></div>
            </div>
          </div>

          {/* Colonna Centrale: Campo 10×20 scalato a quasi tutta l'altezza disponibile */}
          <div
            className="relative h-full max-h-[96%] aspect-[1/2] rounded-lg p-1.5 bg-black shadow-2xl shrink-0"
            style={{
              border: `4px solid ${palette.primary}`,
              boxShadow: `0 0 36px ${palette.primary}38`,
            }}
          >
            <canvas
              ref={canvasRef}
              width={CANVAS_W}
              height={CANVAS_H}
              className="block w-full h-full rounded-[2px]"
              style={{ imageRendering: "pixelated" }}
            />

            {/* Overlay leggero effetto scanlines CRT */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-1.5 opacity-[0.07]"
              style={{
                backgroundImage:
                  "repeating-linear-gradient(0deg, #ffffff 0px, #ffffff 1px, transparent 1px, transparent 3px)",
              }}
            />

            {/* Overlay: Menu selezione livello */}
            {phase === "menu" && (
              <div className="absolute inset-1.5 bg-black/88 backdrop-blur-[2px] flex flex-col items-center justify-center p-5 text-center">
                <SnesIcon className="w-12 h-12 mb-2.5" />
                <h2
                  className="text-3xl font-black tracking-[0.22em] mb-1"
                  style={{ color: palette.secondary }}
                >
                  TETRIS
                </h2>
                <div className="text-xs tracking-[0.18em] text-slate-400 mb-5">
                  A-TYPE · 100% NES PURO
                </div>

                <div className="text-sm font-bold tracking-[0.2em] text-slate-200 mb-2.5">
                  LEVEL {formatLevel2(startLevel)}
                </div>
                <div className="grid grid-cols-5 gap-2 mb-6">
                  {Array.from({ length: 20 }, (_, lvl) => {
                    const selected = lvl === startLevel;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setStartLevel(lvl)}
                        className={`w-11 h-9 rounded text-sm font-black border cursor-pointer transition-colors ${
                          selected
                            ? "bg-amber-400 text-black border-amber-200"
                            : "bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500"
                        }`}
                      >
                        {lvl}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => startGame(startLevel)}
                  className="px-8 py-2.5 rounded bg-emerald-500 hover:bg-emerald-400 text-black text-base font-black tracking-[0.2em] cursor-pointer shadow-lg transition-colors"
                >
                  PLAY
                </button>
                <div className="mt-3 text-xs text-slate-400">
                  Premi <kbd className="text-slate-200">Spazio</kbd> o <kbd className="text-slate-200">Invio</kbd> per iniziare
                </div>
              </div>
            )}

            {/* Overlay: Pausa */}
            {phase === "paused" && (
              <div className="absolute inset-1.5 bg-black/82 backdrop-blur-[2px] flex flex-col items-center justify-center p-5 text-center">
                <Pause className="w-14 h-14 text-amber-400 mb-3" />
                <div className="text-3xl font-black tracking-[0.25em] text-amber-300 mb-2">
                  PAUSED
                </div>
                <div className="text-sm text-slate-300 mb-5 max-w-[240px]">
                  {pausedBySwitch
                    ? "Partita messa in pausa automaticamente al cambio pagina."
                    : "Partita in pausa."}
                </div>
                <button
                  type="button"
                  onClick={resumeGame}
                  className="px-7 py-2.5 rounded bg-amber-400 hover:bg-amber-300 text-black text-sm font-black tracking-[0.18em] cursor-pointer transition-colors"
                >
                  RIPRENDI
                </button>
                <div className="mt-3 text-xs text-slate-400">
                  Premi <kbd className="text-emerald-300">Spazio</kbd> per ripartire
                </div>
              </div>
            )}

            {/* Overlay: Game Over */}
            {phase === "gameover" && (
              <div className="absolute inset-1.5 bg-black/90 backdrop-blur-[2px] flex flex-col items-center justify-center p-5 text-center">
                <div className="text-2xl font-black tracking-[0.2em] text-rose-500 mb-1.5">
                  GAME OVER
                </div>
                <div className="text-4xl font-black text-white tabular-nums mb-1">
                  {formatScore6(hud.score)}
                </div>
                <div className="text-xs text-slate-400 mb-5">
                  LVL {formatLevel2(hud.level)} · {formatLines3(hud.lines)} LINES
                </div>

                {!hasSavedCurrentRun ? (
                  <form onSubmit={(e) => void handleSaveScore(e)} className="w-full max-w-[250px] space-y-2.5 mb-4">
                    <label className="block text-[11px] uppercase tracking-wider text-slate-300">
                      Nome classifica (max 10)
                    </label>
                    <input
                      type="text"
                      maxLength={MAX_PLAYER_NAME}
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value.slice(0, MAX_PLAYER_NAME))}
                      placeholder="Es. MARIO"
                      autoFocus
                      className="w-full h-10 px-3 rounded border border-slate-600 bg-slate-950 text-center text-base font-bold tracking-widest text-white uppercase focus:outline-none focus:border-amber-400"
                    />
                    <button
                      type="submit"
                      disabled={isSubmittingScore}
                      className="w-full h-9 rounded bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-black text-xs font-black tracking-wider cursor-pointer transition-colors"
                    >
                      {isSubmittingScore ? "SALVATAGGIO..." : "SALVA RECORD"}
                    </button>
                  </form>
                ) : null}

                {scoreSavedMsg && (
                  <div className="text-xs text-emerald-300 mb-4 max-w-[250px]">
                    {scoreSavedMsg}
                  </div>
                )}

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => startGame(startLevel)}
                    className="px-5 py-2 rounded bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black tracking-wider cursor-pointer transition-colors"
                  >
                    RIGIOCA
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPhase("menu");
                      setScoreSavedMsg(null);
                    }}
                    className="px-4 py-2 rounded border border-slate-600 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-bold cursor-pointer transition-colors"
                  >
                    LIVELLI
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Colonna Destra: TOP / SCORE / NEXT / LEVEL / LINES */}
          <div className="w-[210px] xl:w-[245px] max-h-full shrink-0 space-y-4">
            <div className="rounded-xl border-2 border-slate-600 bg-black/90 p-4 shadow-xl space-y-3">
              <div>
                <div className="text-xs font-bold tracking-[0.2em] text-slate-400">TOP</div>
                <div className="text-2xl xl:text-3xl font-black tracking-widest text-amber-300 tabular-nums">
                  {formatScore6(topScore)}
                </div>
              </div>
              <div className="border-t border-slate-800 pt-3">
                <div className="text-xs font-bold tracking-[0.2em] text-slate-400">SCORE</div>
                <div className="text-2xl xl:text-3xl font-black tracking-widest text-white tabular-nums">
                  {formatScore6(hud.score)}
                </div>
              </div>
            </div>

            <div className="rounded-xl border-2 border-slate-600 bg-black/90 p-4 shadow-xl flex flex-col items-center">
              <div className="text-xs font-bold tracking-[0.2em] text-slate-400 mb-3">NEXT</div>
              <MiniPieceCanvas
                piece={hud.next}
                level={phase === "menu" ? startLevel : hud.level}
                tileSize={24}
                width={126}
                height={72}
              />
            </div>

            <div className="rounded-xl border-2 border-slate-600 bg-black/90 p-4 shadow-xl grid grid-cols-2 gap-3 text-center">
              <div>
                <div className="text-xs font-bold tracking-[0.15em] text-slate-400">LEVEL</div>
                <div className="text-2xl xl:text-3xl font-black text-sky-300 tabular-nums">
                  {formatLevel2(phase === "menu" ? startLevel : hud.level)}
                </div>
              </div>
              <div>
                <div className="text-xs font-bold tracking-[0.15em] text-slate-400">LINES</div>
                <div className="text-2xl xl:text-3xl font-black text-emerald-300 tabular-nums">
                  {formatLines3(hud.lines)}
                </div>
              </div>
            </div>
          </div>

          {/* Quarta Colonna: Leaderboard Top 10 Arcade (Supabase multi-gioco) */}
          <div className="w-[270px] xl:w-[320px] max-h-[96%] shrink-0 rounded-xl border-2 border-slate-700 bg-[#0d111a] p-4 shadow-xl flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-400" />
                <span className="text-sm font-black tracking-[0.16em] text-white">TOP 10</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded border"
                  style={{
                    borderColor: leaderboardSource === "supabase" ? "#10b98166" : "#f59e0b66",
                    color: leaderboardSource === "supabase" ? "#6ee7b7" : "#fde68a",
                    backgroundColor:
                      leaderboardSource === "supabase" ? "rgba(16,185,129,0.1)" : "rgba(245,158,11,0.1)",
                  }}
                  title={leaderboardWarning ?? "Sincronizzata su Supabase"}
                >
                  {leaderboardSource === "supabase" ? (
                    <Cloud className="w-3 h-3" />
                  ) : (
                    <HardDrive className="w-3 h-3" />
                  )}
                  {leaderboardSource === "supabase" ? "Cloud" : "Locale"}
                </span>
                <button
                  type="button"
                  onClick={() => void loadLeaderboard()}
                  className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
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
                  const lvl = meta.level !== undefined ? Number(meta.level) : null;
                  const lns = meta.lines !== undefined ? Number(meta.lines) : null;
                  return (
                    <div
                      key={entry.id || `${idx}-${entry.player_name}`}
                      className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs ${
                        idx === 0
                          ? "bg-amber-500/15 border border-amber-500/35"
                          : idx === 1
                          ? "bg-slate-400/10 border border-slate-500/30"
                          : idx === 2
                          ? "bg-orange-700/15 border border-orange-600/30"
                          : "bg-slate-900/60 border border-slate-800/80"
                      }`}
                    >
                      <span
                        className={`w-4 text-xs font-black tabular-nums ${
                          idx === 0
                            ? "text-amber-300"
                            : idx === 1
                            ? "text-slate-200"
                            : idx === 2
                            ? "text-orange-300"
                            : "text-slate-500"
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-slate-100 truncate tracking-wider text-xs">
                          {entry.player_name}
                        </div>
                        {(lvl !== null || lns !== null) && (
                          <div className="text-[10px] text-slate-400">
                            {lvl !== null ? `L${formatLevel2(lvl)}` : ""}
                            {lvl !== null && lns !== null ? " · " : ""}
                            {lns !== null ? `${lns} righe` : ""}
                          </div>
                        )}
                      </div>
                      <span className="text-xs font-black text-emerald-300 tabular-nums">
                        {formatScore6(entry.score)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {leaderboardWarning && (
              <div className="mt-2.5 pt-2 border-t border-slate-800 text-[10px] text-amber-300/80 leading-snug shrink-0">
                {leaderboardWarning}
              </div>
            )}
          </div>
        </div>
        )}
      </div>
      )}
    </div>
  );
};
