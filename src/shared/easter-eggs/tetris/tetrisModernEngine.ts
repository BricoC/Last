// Motore Tetris Moderno (Standard Tetris Guideline / SRS)
// Include: 7-bag, Hold, Ghost piece, Hard drop, 5 Next pieces,
// Lock delay (0.5s con reset max 15), SRS wall-kick, T-Spin, Combo e Back-to-Back.

export const MODERN_COLS = 10;
export const MODERN_ROWS = 20;
export const LOCK_DELAY_MS = 500;
export const MAX_LOCK_RESETS = 15;
// Tuning reattivo stile TETR.IO
export const MODERN_DAS_MS = 130;
export const MODERN_ARR_MS = 18;
export const MODERN_SOFT_DROP_MS = 16;

export type ModernPieceType = "I" | "O" | "T" | "S" | "Z" | "J" | "L";
export const MODERN_PIECE_ORDER: ModernPieceType[] = ["I", "O", "T", "S", "Z", "J", "L"];

export const MODERN_PIECE_TO_ID: Record<ModernPieceType, number> = {
  I: 1,
  O: 2,
  T: 3,
  S: 4,
  Z: 5,
  J: 6,
  L: 7,
};

export const MODERN_ID_TO_PIECE: Record<number, ModernPieceType> = {
  1: "I",
  2: "O",
  3: "T",
  4: "S",
  5: "Z",
  6: "J",
  7: "L",
};

// Colori vivaci ufficiali Guideline
export const MODERN_COLORS: Record<ModernPieceType, { base: string; light: string; dark: string; glow: string }> = {
  I: { base: "#06b6d4", light: "#67e8f9", dark: "#0e7490", glow: "rgba(6,182,212,0.5)" },
  O: { base: "#eab308", light: "#fef08a", dark: "#a16207", glow: "rgba(234,179,8,0.5)" },
  T: { base: "#a855f7", light: "#e9d5ff", dark: "#7e22ce", glow: "rgba(168,85,247,0.55)" },
  S: { base: "#22c55e", light: "#86efac", dark: "#15803d", glow: "rgba(34,197,94,0.5)" },
  Z: { base: "#ef4444", light: "#fca5a5", dark: "#b91c1c", glow: "rgba(239,68,68,0.5)" },
  J: { base: "#3b82f6", light: "#93c5fd", dark: "#1d4ed8", glow: "rgba(59,130,246,0.5)" },
  L: { base: "#f97316", light: "#fdba74", dark: "#c2410c", glow: "rgba(249,115,22,0.5)" },
};

// Rotazioni SRS (0=spawn, 1=R, 2=2, 3=L)
export const MODERN_SHAPES: Record<ModernPieceType, Array<Array<[number, number]>>> = {
  I: [
    [[0, 1], [1, 1], [2, 1], [3, 1]],
    [[2, 0], [2, 1], [2, 2], [2, 3]],
    [[0, 2], [1, 2], [2, 2], [3, 2]],
    [[1, 0], [1, 1], [1, 2], [1, 3]],
  ],
  O: [
    [[1, 0], [2, 0], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [2, 1]],
  ],
  T: [
    [[1, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [2, 1], [1, 2]],
    [[0, 1], [1, 1], [2, 1], [1, 2]],
    [[1, 0], [0, 1], [1, 1], [1, 2]],
  ],
  S: [
    [[1, 0], [2, 0], [0, 1], [1, 1]],
    [[1, 0], [1, 1], [2, 1], [2, 2]],
    [[1, 1], [2, 1], [0, 2], [1, 2]],
    [[0, 0], [0, 1], [1, 1], [1, 2]],
  ],
  Z: [
    [[0, 0], [1, 0], [1, 1], [2, 1]],
    [[2, 0], [1, 1], [2, 1], [1, 2]],
    [[0, 1], [1, 1], [1, 2], [2, 2]],
    [[1, 0], [0, 1], [1, 1], [0, 2]],
  ],
  J: [
    [[0, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [1, 2]],
    [[0, 1], [1, 1], [2, 1], [2, 2]],
    [[1, 0], [1, 1], [0, 2], [1, 2]],
  ],
  L: [
    [[2, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [1, 2], [2, 2]],
    [[0, 1], [1, 1], [2, 1], [0, 2]],
    [[0, 0], [1, 0], [1, 1], [1, 2]],
  ],
};

// Tabelle ufficiali SRS Wall Kick (dy positivo = verso il basso)
const JLSTZ_KICKS: Record<string, Array<[number, number]>> = {
  "0>1": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "1>0": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "1>2": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "2>1": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "2>3": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  "3>2": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "3>0": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "0>3": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
};

const I_KICKS: Record<string, Array<[number, number]>> = {
  "0>1": [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  "1>0": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "1>2": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  "2>1": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "2>3": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "3>2": [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  "3>0": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "0>3": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
};

export interface ModernActivePiece {
  type: ModernPieceType;
  rotation: number; // 0..3
  x: number;
  y: number;
}

export function createModernEmptyBoard(): number[][] {
  return Array.from({ length: MODERN_ROWS }, () => Array(MODERN_COLS).fill(0));
}

// Generatore 7-bag autentico (Fisher-Yates)
export function generateSevenBag(): ModernPieceType[] {
  const bag = [...MODERN_PIECE_ORDER];
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return bag;
}

export function getModernPieceCells(piece: ModernActivePiece): Array<[number, number]> {
  const shape = MODERN_SHAPES[piece.type][piece.rotation % 4];
  return shape.map(([dx, dy]) => [piece.x + dx, piece.y + dy]);
}

export function isValidModernPosition(board: number[][], piece: ModernActivePiece): boolean {
  for (const [cx, cy] of getModernPieceCells(piece)) {
    if (cx < 0 || cx >= MODERN_COLS) return false;
    if (cy >= MODERN_ROWS) return false;
    if (cy >= 0 && board[cy][cx] !== 0) return false;
  }
  return true;
}

export function spawnModernPiece(type: ModernPieceType): ModernActivePiece {
  return {
    type,
    rotation: 0,
    x: 3,
    y: type === "I" ? -1 : 0,
  };
}

// Rotazione SRS con wall kick
export function trySrsRotate(
  board: number[][],
  piece: ModernActivePiece,
  dir: 1 | -1
): { rotated: ModernActivePiece; kickIndex: number } | null {
  if (piece.type === "O") return null;
  const from = piece.rotation % 4;
  const to = (from + dir + 4) % 4;
  const key = `${from}>${to}`;
  const table = piece.type === "I" ? I_KICKS : JLSTZ_KICKS;
  const kicks = table[key] ?? [[0, 0]];

  for (let i = 0; i < kicks.length; i++) {
    const [kx, ky] = kicks[i];
    const candidate: ModernActivePiece = {
      ...piece,
      rotation: to,
      x: piece.x + kx,
      y: piece.y + ky,
    };
    if (isValidModernPosition(board, candidate)) {
      return { rotated: candidate, kickIndex: i };
    }
  }
  return null;
}

export function getGhostY(board: number[][], piece: ModernActivePiece): number {
  let y = piece.y;
  while (isValidModernPosition(board, { ...piece, y: y + 1 })) {
    y += 1;
  }
  return y;
}

export function lockModernPiece(board: number[][], piece: ModernActivePiece): number[][] {
  const next = board.map((row) => row.slice());
  const id = MODERN_PIECE_TO_ID[piece.type];
  for (const [cx, cy] of getModernPieceCells(piece)) {
    if (cy >= 0 && cy < MODERN_ROWS && cx >= 0 && cx < MODERN_COLS) {
      next[cy][cx] = id;
    }
  }
  return next;
}

export function findModernFullRows(board: number[][]): number[] {
  const full: number[] = [];
  for (let r = 0; r < MODERN_ROWS; r++) {
    if (board[r].every((c) => c !== 0)) full.push(r);
  }
  return full;
}

export function clearModernRows(board: number[][], fullRows: number[]): number[][] {
  if (fullRows.length === 0) return board;
  const set = new Set(fullRows);
  const rest = board.filter((_, idx) => !set.has(idx));
  const empty = Array.from({ length: fullRows.length }, () => Array(MODERN_COLS).fill(0));
  return [...empty, ...rest];
}

// Regola dei 3 angoli per rilevare T-Spin
export function isTSpin(
  board: number[][],
  piece: ModernActivePiece,
  lastActionWasRotate: boolean
): boolean {
  if (piece.type !== "T" || !lastActionWasRotate) return false;
  const corners: Array<[number, number]> = [
    [piece.x, piece.y],
    [piece.x + 2, piece.y],
    [piece.x, piece.y + 2],
    [piece.x + 2, piece.y + 2],
  ];
  let occupied = 0;
  for (const [cx, cy] of corners) {
    if (cx < 0 || cx >= MODERN_COLS || cy >= MODERN_ROWS) {
      occupied += 1;
    } else if (cy >= 0 && board[cy][cx] !== 0) {
      occupied += 1;
    }
  }
  return occupied >= 3;
}

// Velocità gravità Marathon moderna (ms per riga)
export function getModernGravityMs(level: number): number {
  const lvl = Math.max(1, Math.min(20, level));
  // Formula ufficiale Tetris Guideline
  const seconds = Math.pow(0.8 - (lvl - 1) * 0.007, lvl - 1);
  return Math.max(16, seconds * 1000);
}

export interface ClearScoreResult {
  points: number;
  label: string | null;
  isDifficult: boolean;
}

export function computeModernClearScore(params: {
  linesCleared: number;
  level: number;
  tSpin: boolean;
  backToBack: boolean;
  combo: number;
}): ClearScoreResult {
  const { linesCleared, level, tSpin, backToBack, combo } = params;
  if (linesCleared === 0 && !tSpin) {
    return { points: 0, label: null, isDifficult: false };
  }

  let base = 0;
  let label: string | null = null;
  let isDifficult = false;

  if (tSpin) {
    isDifficult = linesCleared > 0;
    if (linesCleared === 0) {
      base = 400;
      label = "T-SPIN!";
    } else if (linesCleared === 1) {
      base = 800;
      label = "T-SPIN SINGLE!";
    } else if (linesCleared === 2) {
      base = 1200;
      label = "T-SPIN DOUBLE!";
    } else {
      base = 1600;
      label = "T-SPIN TRIPLE!";
    }
  } else {
    if (linesCleared === 1) {
      base = 100;
      label = null;
    } else if (linesCleared === 2) {
      base = 300;
      label = "DOUBLE";
    } else if (linesCleared === 3) {
      base = 500;
      label = "TRIPLE";
    } else if (linesCleared >= 4) {
      base = 800;
      label = "TETRIS!";
      isDifficult = true;
    }
  }

  let total = base * level;
  if (isDifficult && backToBack) {
    total = Math.floor(total * 1.5);
    if (label) label = `B2B ${label}`;
  }
  if (combo > 0 && linesCleared > 0) {
    total += 50 * combo * level;
  }

  return { points: total, label, isDifficult };
}
