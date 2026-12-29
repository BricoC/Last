import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Cloud, HardDrive, Pause, RefreshCw, Timer, Trophy, Zap } from "lucide-react";
import {
  type ArcadeScoreEntry,
  fetchArcadeLeaderboard,
  formatArcadeScoreDate,
  sanitizeArcadePlayerName,
  submitArcadeScore,
} from "@/shared/easter-eggs/arcadeLeaderboardService";
import { formatLevel2, formatLines3, formatScore6 } from "./tetrisEngine";
import { tetrisAudio } from "./tetrisAudio";
import {
  LOCK_DELAY_MS,
  MAX_LOCK_RESETS,
  MODERN_ARR_MS,
  MODERN_COLORS,
  MODERN_COLS,
  MODERN_DAS_MS,
  MODERN_ID_TO_PIECE,
  MODERN_ROWS,
  MODERN_SHAPES,
  MODERN_SOFT_DROP_MS,
  type ModernActivePiece,
  type ModernPieceType,
  clearModernRows,
  computeModernClearScore,
  createModernEmptyBoard,
  findModernFullRows,
  generateSevenBag,
  getGhostY,
  getModernGravityMs,
  getModernPieceCells,
  isTSpin,
  isValidModernPosition,
  lockModernPiece,
  spawnModernPiece,
  trySrsRotate,
} from "./tetrisModernEngine";

export const MODERN_GAME_ID = "tetris_modern";
export const SPRINT40_GAME_ID = "tetris_sprint40";
const SPRINT_TARGET_LINES = 40;
const TILE = 40;
const CW = MODERN_COLS * TILE;
const CH = MODERN_ROWS * TILE;
const MAX_PLAYER_NAME = 10;

type ModernSubMode = "marathon" | "sprint40";
type ModernPhase = "menu" | "playing" | "paused" | "gameover" | "finished";

interface DropTrail {
  cells: Array<{ x: number; startY: number; endY: number }>;
  color: string;
  alpha: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

interface RowFlash {
  rows: number[];
  alpha: number;
}

interface ModernState {
  board: number[][];
  active: ModernActivePiece | null;
  queue: ModernPieceType[];
  hold: ModernPieceType | null;
  holdUsed: boolean;
  score: number;
  lines: number;
  level: number;
  piecesPlaced: number;
  elapsedMs: number;
  combo: number;
  maxCombo: number;
  backToBack: boolean;
  tetrises: number;
  tspins: number;
  gravityAccMs: number;
  lockAccMs: number;
  lockResets: number;
  grounded: boolean;
  lastActionRotate: boolean;
  dasDir: -1 | 0 | 1;
  dasElapsedMs: number;
  arrElapsedMs: number;
  softDropActive: boolean;
  softDropElapsedMs: number;
  keysDown: Set<string>;
  // Juice visual effects
  trails: DropTrail[];
  particles: Particle[];
  rowFlashes: RowFlash[];
  bounceY: number;
  shakeX: number;
  shakeIntensity: number;
}

function formatTimerMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const minutes = Math.floor(safe / 60000);
  const seconds = Math.floor((safe % 60000) / 1000);
  const millis = safe % 1000;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

function fillQueue(existing: ModernPieceType[]): ModernPieceType[] {
  const next = [...existing];
  while (next.length < 7) {
    next.push(...generateSevenBag());
  }
  return next;
}

function createInitialModernState(): ModernState {
  const queue = fillQueue([]);
  const first = queue.shift()!;
  return {
    board: createModernEmptyBoard(),
    active: spawnModernPiece(first),
    queue: fillQueue(queue),
    hold: null,
    holdUsed: false,
    score: 0,
    lines: 0,
    level: 1,
    piecesPlaced: 0,
    elapsedMs: 0,
    combo: -1,
    maxCombo: 0,
    backToBack: false,
    tetrises: 0,
    tspins: 0,
    gravityAccMs: 0,
    lockAccMs: 0,
    lockResets: 0,
    grounded: false,
    lastActionRotate: false,
    dasDir: 0,
    dasElapsedMs: 0,
    arrElapsedMs: 0,
    softDropActive: false,
    softDropElapsedMs: 0,
    keysDown: new Set(),
    trails: [],
    particles: [],
    rowFlashes: [],
    bounceY: 0,
    shakeX: 0,
    shakeIntensity: 0,
  };
}

function drawModernTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  pieceType: ModernPieceType,
  alpha = 1
): void {
  const c = MODERN_COLORS[pieceType];
  ctx.save();
  ctx.globalAlpha = alpha;
  const pad = 1;
  const w = size - pad * 2;
  const r = Math.max(2, Math.floor(size * 0.14));

  ctx.fillStyle = c.dark;
  ctx.beginPath();
  ctx.roundRect(x + pad, y + pad, w, w, r);
  ctx.fill();

  ctx.fillStyle = c.base;
  ctx.beginPath();
  ctx.roundRect(x + pad + 2, y + pad + 2, w - 4, w - 4, Math.max(1, r - 1));
  ctx.fill();

  ctx.fillStyle = c.light;
  ctx.globalAlpha = alpha * 0.55;
  ctx.fillRect(x + pad + 4, y + pad + 3, w - 8, Math.max(2, Math.floor(size * 0.14)));

  ctx.restore();
}

function drawGhostTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  pieceType: ModernPieceType
): void {
  const c = MODERN_COLORS[pieceType];
  ctx.save();
  ctx.fillStyle = c.base;
  ctx.globalAlpha = 0.16;
  ctx.fillRect(x + 2, y + 2, size - 4, size - 4);
  ctx.globalAlpha = 0.72;
  ctx.strokeStyle = c.light;
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 2.5, y + 2.5, size - 5, size - 5);
  ctx.restore();
}

const ModernMiniPiece: React.FC<{
  piece: ModernPieceType | null;
  tileSize?: number;
  width?: number;
  height?: number;
  dimmed?: boolean;
}> = ({ piece, tileSize = 16, width = 92, height = 52, dimmed = false }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!piece) return;

    const shape = MODERN_SHAPES[piece][0];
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
    const pw = (maxX - minX + 1) * tileSize;
    const ph = (maxY - minY + 1) * tileSize;
    const ox = Math.floor((canvas.width - pw) / 2);
    const oy = Math.floor((canvas.height - ph) / 2);

    for (const [cx, cy] of shape) {
      drawModernTile(
        ctx,
        ox + (cx - minX) * tileSize,
        oy + (cy - minY) * tileSize,
        tileSize,
        piece,
        dimmed ? 0.35 : 1
      );
    }
  }, [piece, tileSize, dimmed]);

  return <canvas ref={ref} width={width} height={height} className="block shrink-0" />;
};

interface ModernTetrisViewProps {
  isWindowFocused: boolean;
  onPhaseChange: (phase: "menu" | "playing" | "paused" | "gameover") => void;
  onRegisterControls: (controls: { pause: () => void; resume: () => void }) => void;
}

export const ModernTetrisView: React.FC<ModernTetrisViewProps> = ({
  isWindowFocused,
  onPhaseChange,
  onRegisterControls,
}) => {
  const [subMode, setSubMode] = useState<ModernSubMode>("sprint40");
  const [phase, setPhase] = useState<ModernPhase>("menu");
  const [pausedBySwitch, setPausedBySwitch] = useState(false);
  const [callout, setCallout] = useState<{ text: string; sub?: string; id: number } | null>(null);
  const [hud, setHud] = useState({
    score: 0,
    lines: 0,
    level: 1,
    piecesPlaced: 0,
    elapsedMs: 0,
    hold: null as ModernPieceType | null,
    holdUsed: false,
    next5: [] as ModernPieceType[],
    combo: 0,
    b2b: false,
    tetrises: 0,
    tspins: 0,
  });

  const activeGameId = subMode === "sprint40" ? SPRINT40_GAME_ID : MODERN_GAME_ID;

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
  const [isSubmittingScore, setIsSubmittingScore] = useState(false);
  const [scoreSavedMsg, setScoreSavedMsg] = useState<string | null>(null);
  const [hasSavedCurrentRun, setHasSavedCurrentRun] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boardWrapRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<ModernState>(createInitialModernState());
  const phaseRef = useRef<ModernPhase>("menu");
  const subModeRef = useRef<ModernSubMode>(subMode);
  const calloutTimerRef = useRef<number | null>(null);
  const lastHudTimerPushRef = useRef<number>(0);

  phaseRef.current = phase;
  subModeRef.current = subMode;

  useEffect(() => {
    onPhaseChange(phase === "finished" ? "gameover" : phase);
  }, [phase, onPhaseChange]);

  const showCallout = useCallback((text: string, sub?: string) => {
    if (calloutTimerRef.current) window.clearTimeout(calloutTimerRef.current);
    setCallout({ text, sub, id: Date.now() });
    calloutTimerRef.current = window.setTimeout(() => setCallout(null), 1300);
  }, []);

  useEffect(() => {
    return () => {
      if (calloutTimerRef.current) window.clearTimeout(calloutTimerRef.current);
    };
  }, []);

  const topScore = useMemo(() => {
    const best = leaderboard.length > 0 ? leaderboard[0].score : 0;
    return Math.max(best, hud.score);
  }, [leaderboard, hud.score]);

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

  const syncHud = useCallback(() => {
    const s = stateRef.current;
    setHud({
      score: s.score,
      lines: s.lines,
      level: s.level,
      piecesPlaced: s.piecesPlaced,
      elapsedMs: s.elapsedMs,
      hold: s.hold,
      holdUsed: s.holdUsed,
      next5: s.queue.slice(0, 5),
      combo: Math.max(0, s.combo),
      b2b: s.backToBack,
      tetrises: s.tetrises,
      tspins: s.tspins,
    });
  }, []);

  const spawnClearParticles = useCallback((rows: number[], board: number[][]) => {
    const s = stateRef.current;
    for (const r of rows) {
      for (let c = 0; c < MODERN_COLS; c++) {
        const id = board[r][c];
        const piece = MODERN_ID_TO_PIECE[id];
        const color = piece ? MODERN_COLORS[piece].light : "#67e8f9";
        for (let i = 0; i < 3; i++) {
          const angle = (Math.random() - 0.5) * Math.PI * 1.4;
          const speed = 70 + Math.random() * 190;
          s.particles.push({
            x: (c + 0.5) * TILE,
            y: (r + 0.5) * TILE,
            vx: Math.cos(angle) * speed * (Math.random() < 0.5 ? -1 : 1),
            vy: -Math.abs(Math.sin(angle) * speed) - 35,
            size: 3 + Math.random() * 5,
            color,
            life: 0,
            maxLife: 320 + Math.random() * 240,
          });
        }
      }
    }
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const s = stateRef.current;

    // Sfondo a scacchiera stile TETR.IO (molto più leggibile delle linee grigie)
    for (let r = 0; r < MODERN_ROWS; r++) {
      for (let c = 0; c < MODERN_COLS; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? "#090d16" : "#0e1422";
        ctx.fillRect(c * TILE, r * TILE, TILE, TILE);
      }
    }

    // Hard drop glowing trails
    for (const trail of s.trails) {
      for (const cell of trail.cells) {
        const topY = Math.max(0, cell.startY * TILE);
        const botY = (cell.endY + 1) * TILE;
        const grad = ctx.createLinearGradient(0, topY, 0, botY);
        grad.addColorStop(0, "rgba(255,255,255,0)");
        grad.addColorStop(1, trail.color);
        ctx.save();
        ctx.globalAlpha = trail.alpha * 0.42;
        ctx.fillStyle = grad;
        ctx.fillRect(cell.x * TILE + 2, topY, TILE - 4, Math.max(0, botY - topY));
        ctx.restore();
      }
    }

    // Celle fissate
    for (let r = 0; r < MODERN_ROWS; r++) {
      for (let c = 0; c < MODERN_COLS; c++) {
        const id = s.board[r][c];
        if (!id) continue;
        const type = MODERN_ID_TO_PIECE[id];
        if (type) drawModernTile(ctx, c * TILE, r * TILE, TILE, type);
      }
    }

    // Flash bianco righe eliminate
    for (const flash of s.rowFlashes) {
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.globalAlpha = flash.alpha * 0.85;
      for (const r of flash.rows) {
        ctx.fillRect(0, r * TILE, CW, TILE);
      }
      ctx.restore();
    }

    if (s.active && phaseRef.current !== "menu") {
      // Ghost piece
      const ghostY = getGhostY(s.board, s.active);
      if (ghostY !== s.active.y) {
        const ghostPiece: ModernActivePiece = { ...s.active, y: ghostY };
        for (const [cx, cy] of getModernPieceCells(ghostPiece)) {
          if (cy >= 0 && cy < MODERN_ROWS && cx >= 0 && cx < MODERN_COLS) {
            drawGhostTile(ctx, cx * TILE, cy * TILE, TILE, s.active.type);
          }
        }
      }
      // Pezzo attivo
      for (const [cx, cy] of getModernPieceCells(s.active)) {
        if (cy >= 0 && cy < MODERN_ROWS && cx >= 0 && cx < MODERN_COLS) {
          drawModernTile(ctx, cx * TILE, cy * TILE, TILE, s.active.type);
        }
      }
    }

    // Particelle line clear
    for (const p of s.particles) {
      const a = Math.max(0, 1 - p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      ctx.restore();
    }

    // Applica micro-bounce e shake al contenitore del campo
    if (boardWrapRef.current) {
      const ty = s.bounceY;
      const tx = s.shakeX;
      boardWrapRef.current.style.transform =
        Math.abs(ty) > 0.1 || Math.abs(tx) > 0.1
          ? `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`
          : "";
    }
  }, []);

  const triggerEnd = useCallback(
    (kind: "gameover" | "finished") => {
      if (kind === "finished") {
        tetrisAudio.sfxModernFinish();
      } else {
        tetrisAudio.sfxGameOver();
      }
      stateRef.current.keysDown.clear();
      setPhase(kind);
      syncHud();
      draw();
    },
    [syncHud, draw]
  );

  const pauseGame = useCallback((bySwitch = false) => {
    if (phaseRef.current !== "playing") return;
    const s = stateRef.current;
    s.keysDown.clear();
    s.dasDir = 0;
    s.dasElapsedMs = 0;
    s.arrElapsedMs = 0;
    s.softDropActive = false;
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

  useEffect(() => {
    onRegisterControls({
      pause: () => pauseGame(false),
      resume: () => resumeGame(),
    });
  }, [onRegisterControls, pauseGame, resumeGame]);

  // Auto-pause al cambio pagina
  useEffect(() => {
    if (!isWindowFocused && phaseRef.current === "playing") {
      pauseGame(true);
    }
  }, [isWindowFocused, pauseGame]);

  const startGame = useCallback(() => {
    stateRef.current = createInitialModernState();
    setPausedBySwitch(false);
    setScoreSavedMsg(null);
    setHasSavedCurrentRun(false);
    setCallout(null);
    setPhase("playing");
    syncHud();
    draw();
    tetrisAudio.stopMusic();
    tetrisAudio.setTempoFactor(subModeRef.current === "sprint40" ? 1.1 : 1.0);
    tetrisAudio.startMusic();
  }, [syncHud, draw]);

  const handleSwitchSubMode = useCallback((next: ModernSubMode) => {
    if (next === subModeRef.current) return;
    tetrisAudio.stopMusic();
    setSubMode(next);
    setPhase("menu");
    setScoreSavedMsg(null);
    setHasSavedCurrentRun(false);
    setCallout(null);
  }, []);

  const lockAndSpawn = useCallback(
    (fromHardDrop = false) => {
      const s = stateRef.current;
      if (!s.active) return;

      const tSpin = isTSpin(s.board, s.active, s.lastActionRotate);
      const prevBoard = s.board;
      s.board = lockModernPiece(s.board, s.active);
      s.piecesPlaced += 1;
      s.active = null;
      s.grounded = false;
      s.lockAccMs = 0;
      s.lockResets = 0;
      s.gravityAccMs = 0;

      const fullRows = findModernFullRows(s.board);
      const cleared = fullRows.length;

      if (cleared > 0) {
        spawnClearParticles(fullRows, prevBoard.map((r, ri) => (fullRows.includes(ri) ? s.board[ri] : r)));
        s.rowFlashes.push({ rows: fullRows, alpha: 1 });
        s.board = clearModernRows(s.board, fullRows);
        s.combo += 1;
        if (s.combo > s.maxCombo) s.maxCombo = s.combo;
        if (cleared >= 4) s.tetrises += 1;
        if (tSpin) s.tspins += 1;

        if (cleared >= 4 || tSpin) {
          s.shakeIntensity = 7;
        } else if (cleared >= 2) {
          s.shakeIntensity = 3;
        }

        const result = computeModernClearScore({
          linesCleared: cleared,
          level: s.level,
          tSpin,
          backToBack: s.backToBack,
          combo: s.combo,
        });

        s.score += result.points;
        s.lines += cleared;
        s.backToBack = result.isDifficult;

        if (result.label) {
          showCallout(
            result.label,
            s.combo > 0 ? `COMBO ×${s.combo} · +${result.points}` : `+${result.points}`
          );
        } else if (s.combo > 0) {
          showCallout(`COMBO ×${s.combo}`, `+${result.points}`);
        }

        tetrisAudio.sfxModernClear(cleared, s.combo, tSpin);

        if (subModeRef.current === "sprint40" && s.lines >= SPRINT_TARGET_LINES) {
          // Sprint completato!
          syncHud();
          triggerEnd("finished");
          return;
        }

        if (subModeRef.current === "marathon") {
          const newLevel = 1 + Math.floor(s.lines / 10);
          if (newLevel > s.level) {
            s.level = newLevel;
            tetrisAudio.sfxLevelUp();
            tetrisAudio.setTempoFactor(1 + Math.min(0.5, (newLevel - 1) * 0.03));
          }
        }
      } else {
        if (tSpin) {
          s.tspins += 1;
          const res = computeModernClearScore({
            linesCleared: 0,
            level: s.level,
            tSpin: true,
            backToBack: s.backToBack,
            combo: 0,
          });
          s.score += res.points;
          if (res.label) showCallout(res.label, `+${res.points}`);
        }
        s.combo = -1;
        if (!fromHardDrop) tetrisAudio.sfxLock();
      }

      s.queue = fillQueue(s.queue);
      const nextType = s.queue.shift()!;
      const spawned = spawnModernPiece(nextType);
      s.holdUsed = false;
      s.lastActionRotate = false;

      if (!isValidModernPosition(s.board, spawned)) {
        s.active = spawned;
        triggerEnd("gameover");
        return;
      }

      s.active = spawned;
      syncHud();
    },
    [showCallout, spawnClearParticles, syncHud, triggerEnd]
  );

  const tryMove = useCallback((dx: number): boolean => {
    const s = stateRef.current;
    if (!s.active) return false;
    const candidate: ModernActivePiece = { ...s.active, x: s.active.x + dx };
    if (isValidModernPosition(s.board, candidate)) {
      s.active = candidate;
      s.lastActionRotate = false;
      if (s.grounded && s.lockResets < MAX_LOCK_RESETS) {
        s.lockAccMs = 0;
        s.lockResets += 1;
      }
      tetrisAudio.sfxModernMove();
      return true;
    }
    return false;
  }, []);

  const tryRotate = useCallback((dir: 1 | -1): boolean => {
    const s = stateRef.current;
    if (!s.active) return false;
    const res = trySrsRotate(s.board, s.active, dir);
    if (!res) return false;
    s.active = res.rotated;
    s.lastActionRotate = true;
    if (s.grounded && s.lockResets < MAX_LOCK_RESETS) {
      s.lockAccMs = 0;
      s.lockResets += 1;
    }
    tetrisAudio.sfxModernRotate();
    return true;
  }, []);

  const hardDrop = useCallback(() => {
    const s = stateRef.current;
    if (!s.active) return;
    const startY = s.active.y;
    const ghostY = getGhostY(s.board, s.active);
    const distance = ghostY - startY;

    if (distance > 0) {
      const startCells = getModernPieceCells(s.active);
      s.trails.push({
        cells: startCells.map(([cx, cy]) => ({
          x: cx,
          startY: cy,
          endY: cy + distance,
        })),
        color: MODERN_COLORS[s.active.type].light,
        alpha: 1,
      });
      s.score += distance * 2;
      s.active = { ...s.active, y: ghostY };
      s.lastActionRotate = false;
    }

    s.bounceY = Math.min(8, 3 + distance * 0.35);
    tetrisAudio.sfxModernHardDrop();
    lockAndSpawn(true);
  }, [lockAndSpawn]);

  const doHold = useCallback(() => {
    const s = stateRef.current;
    if (!s.active || s.holdUsed) return;
    const currentType = s.active.type;
    if (s.hold === null) {
      s.hold = currentType;
      s.queue = fillQueue(s.queue);
      const nextType = s.queue.shift()!;
      s.active = spawnModernPiece(nextType);
    } else {
      const swap = s.hold;
      s.hold = currentType;
      s.active = spawnModernPiece(swap);
    }
    s.holdUsed = true;
    s.grounded = false;
    s.lockAccMs = 0;
    s.lockResets = 0;
    s.gravityAccMs = 0;
    s.lastActionRotate = false;
    tetrisAudio.sfxModernHold();
    if (!isValidModernPosition(s.board, s.active)) {
      triggerEnd("gameover");
      return;
    }
    syncHud();
  }, [syncHud, triggerEnd]);

  // Game loop fluido con delta time reale + animazioni juice
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(60, now - lastTime);
      lastTime = now;
      const s = stateRef.current;

      // Aggiorna effetti visivi sempre (anche subito dopo game over/finish)
      s.bounceY *= Math.pow(0.002, dt / 1000);
      if (Math.abs(s.bounceY) < 0.08) s.bounceY = 0;

      if (s.shakeIntensity > 0.1) {
        s.shakeX = (Math.random() - 0.5) * 2 * s.shakeIntensity;
        s.shakeIntensity *= Math.pow(0.001, dt / 1000);
      } else {
        s.shakeX = 0;
        s.shakeIntensity = 0;
      }

      if (s.trails.length > 0) {
        for (const t of s.trails) t.alpha -= dt / 180;
        s.trails = s.trails.filter((t) => t.alpha > 0);
      }

      if (s.rowFlashes.length > 0) {
        for (const f of s.rowFlashes) f.alpha -= dt / 140;
        s.rowFlashes = s.rowFlashes.filter((f) => f.alpha > 0);
      }

      if (s.particles.length > 0) {
        for (const p of s.particles) {
          p.life += dt;
          p.x += (p.vx * dt) / 1000;
          p.y += (p.vy * dt) / 1000;
          p.vy += (480 * dt) / 1000;
        }
        s.particles = s.particles.filter((p) => p.life < p.maxLife);
      }

      if (phaseRef.current === "playing") {
        s.elapsedMs += dt;
        if (now - lastHudTimerPushRef.current > 50) {
          lastHudTimerPushRef.current = now;
          setHud((prev) => ({
            ...prev,
            elapsedMs: s.elapsedMs,
            piecesPlaced: s.piecesPlaced,
          }));
        }

        // DAS + ARR reattivo stile TETR.IO
        if (s.dasDir !== 0) {
          s.dasElapsedMs += dt;
          if (s.dasElapsedMs >= MODERN_DAS_MS) {
            s.arrElapsedMs += dt;
            while (s.arrElapsedMs >= MODERN_ARR_MS) {
              s.arrElapsedMs -= MODERN_ARR_MS;
              if (!tryMove(s.dasDir)) break;
            }
          }
        }

        if (s.active) {
          const isTouchingFloor = !isValidModernPosition(s.board, { ...s.active, y: s.active.y + 1 });
          s.grounded = isTouchingFloor;

          if (!isTouchingFloor) {
            s.lockAccMs = 0;
            if (s.softDropActive) {
              s.softDropElapsedMs += dt;
              while (s.softDropElapsedMs >= MODERN_SOFT_DROP_MS) {
                s.softDropElapsedMs -= MODERN_SOFT_DROP_MS;
                if (!s.active) break;
                const down: ModernActivePiece = { ...s.active, y: s.active.y + 1 };
                if (isValidModernPosition(s.board, down)) {
                  s.active = down;
                  s.score += 1;
                  s.lastActionRotate = false;
                  syncHud();
                } else {
                  break;
                }
              }
            } else {
              const gravityMs =
                subModeRef.current === "sprint40" ? 800 : getModernGravityMs(s.level);
              s.gravityAccMs += dt;
              while (s.gravityAccMs >= gravityMs) {
                s.gravityAccMs -= gravityMs;
                if (!s.active) break;
                const down: ModernActivePiece = { ...s.active, y: s.active.y + 1 };
                if (isValidModernPosition(s.board, down)) {
                  s.active = down;
                  s.lastActionRotate = false;
                } else {
                  s.grounded = true;
                  break;
                }
              }
            }
          } else {
            s.lockAccMs += dt;
            if (s.lockAccMs >= LOCK_DELAY_MS) {
              lockAndSpawn(false);
            }
          }
        }
      }

      draw();
      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [draw, lockAndSpawn, syncHud, tryMove]);

  // Tastiera
  useEffect(() => {
    if (!isWindowFocused) return;
    const isEditable = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === "input" || tag === "textarea" || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditable(e.target)) return;
      const key = e.key;
      const lower = key.toLowerCase();

      // Quick restart con 'R' (tipico di TETR.IO!)
      if (lower === "r" && (phaseRef.current === "playing" || phaseRef.current === "paused" || phaseRef.current === "gameover" || phaseRef.current === "finished")) {
        e.preventDefault();
        startGame();
        return;
      }

      if (lower === "p") {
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
      }

      if (phaseRef.current === "menu" && (key === " " || key === "Enter")) {
        e.preventDefault();
        startGame();
        return;
      }

      if (phaseRef.current === "paused" && key === " ") {
        e.preventDefault();
        resumeGame();
        return;
      }

      if (phaseRef.current !== "playing") return;

      if (["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", " "].includes(key)) {
        e.preventDefault();
      }
      if (e.repeat) return;

      const s = stateRef.current;
      s.keysDown.add(key);

      if (key === "ArrowLeft") {
        s.dasDir = -1;
        s.dasElapsedMs = 0;
        s.arrElapsedMs = 0;
        tryMove(-1);
      } else if (key === "ArrowRight") {
        s.dasDir = 1;
        s.dasElapsedMs = 0;
        s.arrElapsedMs = 0;
        tryMove(1);
      } else if (key === "ArrowDown") {
        s.softDropActive = true;
        s.softDropElapsedMs = 0;
      } else if (key === " ") {
        hardDrop();
      } else if (key === "ArrowUp" || lower === "x") {
        tryRotate(1);
      } else if (lower === "z") {
        tryRotate(-1);
      } else if (lower === "c" || key === "Shift") {
        doHold();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const s = stateRef.current;
      s.keysDown.delete(e.key);
      if (e.key === "ArrowLeft") {
        if (s.keysDown.has("ArrowRight")) {
          s.dasDir = 1;
          s.dasElapsedMs = 0;
          s.arrElapsedMs = 0;
        } else {
          s.dasDir = 0;
        }
      } else if (e.key === "ArrowRight") {
        if (s.keysDown.has("ArrowLeft")) {
          s.dasDir = -1;
          s.dasElapsedMs = 0;
          s.arrElapsedMs = 0;
        } else {
          s.dasDir = 0;
        }
      } else if (e.key === "ArrowDown") {
        s.softDropActive = false;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [isWindowFocused, doHold, hardDrop, pauseGame, resumeGame, startGame, tryMove, tryRotate]);

  const pps = hud.elapsedMs > 250 ? hud.piecesPlaced / (hud.elapsedMs / 1000) : 0;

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
      // Per 40L Sprint usiamo score inverso (3.600.000 - time_ms) così il tempo minore è #1!
      const scoreToSave =
        subMode === "sprint40"
          ? Math.max(1, 3_600_000 - Math.floor(hud.elapsedMs))
          : hud.score;

      const res = await submitArcadeScore({
        gameId: activeGameId,
        playerName: cleanName,
        score: scoreToSave,
        metadata:
          subMode === "sprint40"
            ? {
                time_ms: Math.floor(hud.elapsedMs),
                pieces: hud.piecesPlaced,
                pps: Number(pps.toFixed(2)),
                lines: hud.lines,
              }
            : {
                level: hud.level,
                lines: hud.lines,
                tetrises: stateRef.current.tetrises,
                tspins: stateRef.current.tspins,
                max_combo: stateRef.current.maxCombo,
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

  return (
    <div className="h-full w-full max-w-[1680px] flex items-center justify-center gap-5 xl:gap-7">
      {/* Colonna Sinistra: HOLD + Sub-Mode + Live Stats (PPS/Time/Pieces) + Comandi */}
      <div className="w-[220px] xl:w-[255px] max-h-[96%] shrink-0 flex flex-col gap-3">
        <div className="rounded-xl border-2 border-cyan-500/45 bg-black/90 p-3.5 shadow-xl flex flex-col items-center">
          <div className="text-xs font-black tracking-[0.22em] text-cyan-300 mb-1.5">
            HOLD <span className="text-slate-500 font-normal">(C / Shift)</span>
          </div>
          <ModernMiniPiece piece={hud.hold} tileSize={22} width={116} height={60} dimmed={hud.holdUsed} />
        </div>

        {/* Sub-mode switcher: 40L SPRINT / MARATHON */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-slate-700 bg-slate-950/90 text-[10px] font-black tracking-wider">
          <button
            type="button"
            onClick={() => handleSwitchSubMode("sprint40")}
            className={`py-1.5 rounded flex items-center justify-center gap-1 cursor-pointer transition-colors ${
              subMode === "sprint40"
                ? "bg-amber-400 text-black"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Timer className="w-3 h-3" />
            <span>40L SPRINT</span>
          </button>
          <button
            type="button"
            onClick={() => handleSwitchSubMode("marathon")}
            className={`py-1.5 rounded flex items-center justify-center gap-1 cursor-pointer transition-colors ${
              subMode === "marathon"
                ? "bg-cyan-400 text-black"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Zap className="w-3 h-3" />
            <span>MARATHON</span>
          </button>
        </div>

        {/* Statistiche live in stile TETR.IO */}
        <div className="rounded-xl border-2 border-slate-700 bg-black/90 p-3.5 shadow-xl space-y-2 text-xs">
          <div className="flex items-baseline justify-between">
            <span className="text-[10px] tracking-widest text-slate-400 font-bold">TIME</span>
            <span className="text-base font-black text-white tabular-nums tracking-wider">
              {formatTimerMs(hud.elapsedMs)}
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-[10px] tracking-widest text-slate-400 font-bold">PIECES</span>
            <span className="text-sm font-black text-slate-100 tabular-nums">
              {hud.piecesPlaced}{" "}
              <span className="text-[11px] font-bold text-cyan-300">{pps.toFixed(2)}/s</span>
            </span>
          </div>
          <div className="border-t border-slate-800 pt-2 space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-400">Tetrises</span>
              <span className="font-black text-cyan-300 tabular-nums">{hud.tetrises}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">T-Spins</span>
              <span className="font-black text-purple-300 tabular-nums">{hud.tspins}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Combo</span>
              <span className="font-black text-amber-300 tabular-nums">{hud.combo > 0 ? `×${hud.combo}` : "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">B2B</span>
              <span className={`font-black ${hud.b2b ? "text-emerald-400" : "text-slate-600"}`}>
                {hud.b2b ? "ATTIVO" : "—"}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border-2 border-slate-700 bg-black/90 p-3 shadow-xl text-[11px] leading-relaxed text-slate-400 space-y-1">
          <div className="font-bold text-slate-200 tracking-wider mb-0.5 text-[10px]">COMANDI</div>
          <div className="flex justify-between"><span>Muovi</span><kbd className="text-slate-100 font-bold">← →</kbd></div>
          <div className="flex justify-between"><span>Soft / Hard</span><kbd className="text-cyan-300 font-bold">↓ / Spazio</kbd></div>
          <div className="flex justify-between"><span>Ruota</span><kbd className="text-slate-100 font-bold">↑ X / Z</kbd></div>
          <div className="flex justify-between"><span>Hold</span><kbd className="text-purple-300 font-bold">C / Shift</kbd></div>
          <div className="flex justify-between"><span>Pausa / Retry</span><kbd className="text-amber-300 font-bold">P / R</kbd></div>
        </div>
      </div>

      {/* Colonna Centrale: Campo 10×20 con bounce, shake, trail e particelle */}
      <div
        ref={boardWrapRef}
        className="relative h-full max-h-[96%] aspect-[1/2] rounded-lg p-1.5 bg-[#060911] shadow-2xl shrink-0 will-change-transform"
        style={{
          border: subMode === "sprint40" ? "4px solid #f59e0b" : "4px solid #06b6d4",
          boxShadow:
            subMode === "sprint40"
              ? "0 0 40px rgba(245,158,11,0.28)"
              : "0 0 40px rgba(6,182,212,0.28)",
        }}
      >
        <canvas ref={canvasRef} width={CW} height={CH} className="block w-full h-full rounded-[2px]" />

        {/* Banner callout */}
        {callout && phase === "playing" && (
          <div
            key={callout.id}
            className="pointer-events-none absolute inset-x-2 top-1/3 flex flex-col items-center text-center animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="px-3.5 py-1 rounded-lg bg-black/82 border border-cyan-400/60 shadow-[0_0_24px_rgba(6,182,212,0.5)]">
              <div className="text-lg xl:text-xl font-black tracking-[0.14em] text-cyan-300">
                {callout.text}
              </div>
              {callout.sub && <div className="text-xs font-bold text-amber-300">{callout.sub}</div>}
            </div>
          </div>
        )}

        {/* Menu */}
        {phase === "menu" && (
          <div className="absolute inset-1.5 bg-black/86 backdrop-blur-[2px] flex flex-col items-center justify-center p-5 text-center">
            <div
              className="text-xs font-bold tracking-[0.26em] mb-1"
              style={{ color: subMode === "sprint40" ? "#fbbf24" : "#22d3ee" }}
            >
              {subMode === "sprint40" ? "TETR.IO STYLE · SPRINT" : "GUIDELINE · SRS"}
            </div>
            <h2 className="text-3xl font-black tracking-[0.16em] text-white mb-2">
              {subMode === "sprint40" ? "40 LINES" : "MARATHON"}
            </h2>
            <div className="text-[11px] text-slate-400 leading-relaxed mb-6 max-w-[260px]">
              {subMode === "sprint40"
                ? "Completa 40 righe nel minor tempo possibile! Premi R in qualsiasi momento per ricominciare."
                : "7-Bag · Hold · Ghost · Hard Drop · Wall-Kick SRS · T-Spin · Combo · B2B"}
            </div>
            <button
              type="button"
              onClick={startGame}
              className={`px-8 py-2.5 rounded-lg text-black text-base font-black tracking-[0.2em] cursor-pointer shadow-lg transition-colors ${
                subMode === "sprint40"
                  ? "bg-amber-400 hover:bg-amber-300"
                  : "bg-cyan-400 hover:bg-cyan-300"
              }`}
            >
              PLAY
            </button>
            <div className="mt-3 text-xs text-slate-400">
              Premi <kbd className="text-cyan-300">Spazio</kbd> o <kbd className="text-slate-200">Invio</kbd> per iniziare
            </div>
          </div>
        )}

        {/* Pausa */}
        {phase === "paused" && (
          <div className="absolute inset-1.5 bg-black/82 backdrop-blur-[2px] flex flex-col items-center justify-center p-5 text-center">
            <Pause className="w-14 h-14 text-amber-400 mb-3" />
            <div className="text-3xl font-black tracking-[0.25em] text-amber-300 mb-2">PAUSED</div>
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
              Premi <kbd className="text-amber-300">P</kbd> o <kbd className="text-cyan-300">Spazio</kbd> per ripartire
            </div>
          </div>
        )}

        {/* Game Over / Sprint Finish */}
        {(phase === "gameover" || phase === "finished") && (
          <div className="absolute inset-1.5 bg-black/90 backdrop-blur-[2px] flex flex-col items-center justify-center p-5 text-center">
            <div
              className={`text-2xl font-black tracking-[0.2em] mb-1.5 ${
                phase === "finished" ? "text-emerald-400" : "text-rose-500"
              }`}
            >
              {phase === "finished" ? "40L FINISH!" : "GAME OVER"}
            </div>
            <div className="text-4xl font-black text-white tabular-nums mb-1">
              {phase === "finished" ? formatTimerMs(hud.elapsedMs) : formatScore6(hud.score)}
            </div>
            <div className="text-xs text-slate-400 mb-5">
              {phase === "finished"
                ? `${hud.piecesPlaced} pezzi · ${pps.toFixed(2)} PPS · ${hud.tetrises} TETRIS`
                : `LVL ${formatLevel2(hud.level)} · ${formatLines3(hud.lines)} LINES · ${pps.toFixed(2)} PPS`}
            </div>

            {phase === "gameover" && subMode === "sprint40" && (
              <div className="text-xs text-amber-300/90 mb-4 max-w-[260px] leading-relaxed">
                Completa tutte e {SPRINT_TARGET_LINES} le righe per registrare il tuo tempo nella Top 10!
              </div>
            )}

            {(phase === "finished" || subMode === "marathon") && !hasSavedCurrentRun && (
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
                  className="w-full h-10 px-3 rounded border border-slate-600 bg-slate-950 text-center text-base font-bold tracking-widest text-white uppercase focus:outline-none focus:border-cyan-400"
                />
                <button
                  type="submit"
                  disabled={isSubmittingScore}
                  className="w-full h-9 rounded bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-black text-xs font-black tracking-wider cursor-pointer transition-colors"
                >
                  {isSubmittingScore ? "SALVATAGGIO..." : "SALVA RECORD"}
                </button>
              </form>
            )}

            {scoreSavedMsg && (
              <div className="text-xs text-emerald-300 mb-4 max-w-[250px]">{scoreSavedMsg}</div>
            )}

            <button
              type="button"
              onClick={startGame}
              className="px-6 py-2 rounded bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black tracking-wider cursor-pointer transition-colors"
            >
              RIGIOCA (R)
            </button>
          </div>
        )}
      </div>

      {/* Colonna Destra: SCORE/TARGET + LEVEL/LINES + 5 NEXT */}
      <div className="w-[210px] xl:w-[245px] max-h-[96%] shrink-0 flex flex-col gap-3.5">
        <div className="rounded-xl border-2 border-slate-600 bg-black/90 p-3.5 shadow-xl space-y-2.5">
          {subMode === "sprint40" ? (
            <>
              <div>
                <div className="text-[11px] font-bold tracking-[0.2em] text-amber-300">LINES</div>
                <div className="text-3xl font-black tracking-widest text-white tabular-nums">
                  {Math.min(SPRINT_TARGET_LINES, hud.lines)}
                  <span className="text-lg text-slate-500">/{SPRINT_TARGET_LINES}</span>
                </div>
              </div>
              <div className="border-t border-slate-800 pt-2">
                <div className="text-[11px] font-bold tracking-[0.2em] text-slate-400">BEST TIME</div>
                <div className="text-xl font-black tracking-wider text-emerald-300 tabular-nums">
                  {leaderboard[0]?.metadata?.time_ms
                    ? formatTimerMs(Number(leaderboard[0].metadata.time_ms))
                    : "--:--.---"}
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <div className="text-[11px] font-bold tracking-[0.2em] text-slate-400">TOP</div>
                <div className="text-2xl xl:text-3xl font-black tracking-widest text-amber-300 tabular-nums">
                  {formatScore6(topScore)}
                </div>
              </div>
              <div className="border-t border-slate-800 pt-2">
                <div className="text-[11px] font-bold tracking-[0.2em] text-slate-400">SCORE</div>
                <div className="text-2xl xl:text-3xl font-black tracking-widest text-white tabular-nums">
                  {formatScore6(hud.score)}
                </div>
              </div>
            </>
          )}
        </div>

        {subMode === "marathon" && (
          <div className="rounded-xl border-2 border-slate-600 bg-black/90 p-3 shadow-xl grid grid-cols-2 gap-2 text-center">
            <div>
              <div className="text-[10px] font-bold tracking-[0.15em] text-slate-400">LEVEL</div>
              <div className="text-2xl font-black text-cyan-300 tabular-nums">
                {formatLevel2(hud.level)}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold tracking-[0.15em] text-slate-400">LINES</div>
              <div className="text-2xl font-black text-emerald-300 tabular-nums">
                {formatLines3(hud.lines)}
              </div>
            </div>
          </div>
        )}

        <div className="rounded-xl border-2 border-slate-600 bg-black/90 p-3 shadow-xl flex flex-col items-center gap-1.5 overflow-hidden">
          <div className="text-[11px] font-bold tracking-[0.22em] text-slate-400 mb-0.5">NEXT</div>
          {hud.next5.map((p, idx) => (
            <ModernMiniPiece
              key={`${idx}-${p}`}
              piece={p}
              tileSize={idx === 0 ? 19 : 15}
              width={108}
              height={idx === 0 ? 48 : 38}
              dimmed={idx >= 3}
            />
          ))}
        </div>
      </div>

      {/* Quarta Colonna: Leaderboard TOP 10 */}
      <div className="w-[270px] xl:w-[320px] max-h-[96%] shrink-0 rounded-xl border-2 border-slate-700 bg-[#0d111a] p-4 shadow-xl flex flex-col">
        <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2">
            <Trophy className={`w-4 h-4 ${subMode === "sprint40" ? "text-amber-400" : "text-cyan-400"}`} />
            <span className="text-sm font-black tracking-[0.14em] text-white">
              {subMode === "sprint40" ? "TOP 10 · 40L" : "TOP 10"}
            </span>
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
              const timeMs = meta.time_ms !== undefined ? Number(meta.time_ms) : null;
              const entryPps = meta.pps !== undefined ? Number(meta.pps) : null;
              const lvl = meta.level !== undefined ? Number(meta.level) : null;
              const lns = meta.lines !== undefined ? Number(meta.lines) : null;
              const dateLabel = formatArcadeScoreDate(entry.created_at);
              return (
                <div
                  key={entry.id || `${idx}-${entry.player_name}`}
                  className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs ${
                    idx === 0
                      ? subMode === "sprint40"
                        ? "bg-amber-500/15 border border-amber-500/35"
                        : "bg-cyan-500/15 border border-cyan-500/35"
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
                        ? subMode === "sprint40" ? "text-amber-300" : "text-cyan-300"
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
                    <div className="text-[10px] text-slate-400">
                      {subMode === "sprint40"
                        ? entryPps !== null ? `${entryPps.toFixed(2)} PPS` : "40 righe"
                        : `${lvl !== null ? `L${formatLevel2(lvl)}` : ""}${
                            lvl !== null && lns !== null ? " · " : ""
                          }${lns !== null ? `${lns} righe` : ""}`}
                      {dateLabel && (
                        <span className="text-slate-500"> · {dateLabel}</span>
                      )}
                    </div>
                  </div>
                  <span className="text-xs font-black text-emerald-300 tabular-nums">
                    {subMode === "sprint40" && timeMs !== null
                      ? formatTimerMs(timeMs)
                      : formatScore6(entry.score)}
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
  );
};
