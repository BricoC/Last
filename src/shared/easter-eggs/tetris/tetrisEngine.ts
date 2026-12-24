// Motore fedele al Tetris NES classico (Nintendo, 1989 - A-Type)
// Niente hold, niente ghost piece, niente hard drop.

export const BOARD_COLS = 10;
export const BOARD_ROWS = 20;
export const NTSC_FPS = 60.0988;

export type PieceType = "T" | "J" | "Z" | "O" | "S" | "L" | "I";
export const PIECE_ORDER: PieceType[] = ["T", "J", "Z", "O", "S", "L", "I"];

// Mappatura tipo pezzo -> stile cella NES (1 = color1 solido/bordo, 2 = color2, 3 = bianco con bordo color1)
export const PIECE_STYLE: Record<PieceType, 1 | 2 | 3> = {
  T: 3,
  J: 1,
  Z: 2,
  O: 3,
  S: 1,
  L: 2,
  I: 3,
};

// Indice salvato nella griglia: 0 = vuoto, 1..7 = pezzo
export const PIECE_TO_ID: Record<PieceType, number> = {
  T: 1,
  J: 2,
  Z: 3,
  O: 4,
  S: 5,
  L: 6,
  I: 7,
};

export const ID_TO_PIECE: Record<number, PieceType> = {
  1: "T",
  2: "J",
  3: "Z",
  4: "O",
  5: "S",
  6: "L",
  7: "I",
};

// Nintendo Rotation System (orientamenti originali NES)
// Ogni pezzo ha un array di rotazioni; ogni rotazione è un array di [colOffset, rowOffset].
export const PIECE_SHAPES: Record<PieceType, Array<Array<[number, number]>>> = {
  T: [
    [[0, 1], [1, 1], [2, 1], [1, 2]], // down (spawn)
    [[1, 0], [0, 1], [1, 1], [1, 2]], // left
    [[1, 0], [0, 1], [1, 1], [2, 1]], // up
    [[1, 0], [1, 1], [2, 1], [1, 2]], // right
  ],
  J: [
    [[0, 1], [1, 1], [2, 1], [2, 2]], // down (spawn)
    [[1, 0], [1, 1], [0, 2], [1, 2]], // left
    [[0, 0], [0, 1], [1, 1], [2, 1]], // up
    [[1, 0], [2, 0], [1, 1], [1, 2]], // right
  ],
  Z: [
    [[0, 1], [1, 1], [1, 2], [2, 2]], // horizontal (spawn)
    [[2, 0], [1, 1], [2, 1], [1, 2]], // vertical
  ],
  O: [
    [[1, 1], [2, 1], [1, 2], [2, 2]], // fixed
  ],
  S: [
    [[1, 1], [2, 1], [0, 2], [1, 2]], // horizontal (spawn)
    [[1, 0], [1, 1], [2, 1], [2, 2]], // vertical
  ],
  L: [
    [[0, 1], [1, 1], [2, 1], [0, 2]], // down (spawn)
    [[0, 0], [1, 0], [1, 1], [1, 2]], // left
    [[2, 0], [0, 1], [1, 1], [2, 1]], // up
    [[1, 0], [1, 1], [1, 2], [2, 2]], // right
  ],
  I: [
    [[0, 2], [1, 2], [2, 2], [3, 2]], // horizontal (spawn)
    [[2, 0], [2, 1], [2, 2], [2, 3]], // vertical
  ],
};

// Palette colori originali NES Tetris (ciclo di 10 livelli: level % 10)
export interface NesLevelPalette {
  primary: string;
  secondary: string;
  highlight: string;
}

export const NES_LEVEL_PALETTES: NesLevelPalette[] = [
  { primary: "#0058F8", secondary: "#3CBCFC", highlight: "#FFFFFF" }, // Level 0
  { primary: "#00A800", secondary: "#B8F818", highlight: "#FFFFFF" }, // Level 1
  { primary: "#D800CC", secondary: "#F878F8", highlight: "#FFFFFF" }, // Level 2
  { primary: "#0058F8", secondary: "#58D854", highlight: "#FFFFFF" }, // Level 3
  { primary: "#E40058", secondary: "#58F898", highlight: "#FFFFFF" }, // Level 4
  { primary: "#58F898", secondary: "#6888FC", highlight: "#FFFFFF" }, // Level 5
  { primary: "#F83800", secondary: "#7C7C7C", highlight: "#FFFFFF" }, // Level 6
  { primary: "#6844FC", secondary: "#A80020", highlight: "#FFFFFF" }, // Level 7
  { primary: "#0058F8", secondary: "#F83800", highlight: "#FFFFFF" }, // Level 8
  { primary: "#F83800", secondary: "#FCA044", highlight: "#FFFFFF" }, // Level 9
];

export function getLevelPalette(level: number): NesLevelPalette {
  const idx = Math.max(0, Math.floor(level)) % NES_LEVEL_PALETTES.length;
  return NES_LEVEL_PALETTES[idx];
}

// Velocità gravità NTSC NES (frame per riga)
const GRAVITY_FRAMES: number[] = [
  48, 43, 38, 33, 28, 23, 18, 13, 8, 6,
  5, 5, 5, 4, 4, 4, 3, 3, 3,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  1,
];

export function getGravityFrames(level: number): number {
  const idx = Math.max(0, Math.floor(level));
  return idx < GRAVITY_FRAMES.length ? GRAVITY_FRAMES[idx] : 1;
}

// Delayed Auto Shift autentico NES (in frame NTSC)
export const DAS_INITIAL_FRAMES = 16;
export const DAS_REPEAT_FRAMES = 6;
export const SOFT_DROP_FRAMES = 2;
export const LINE_CLEAR_FRAMES = 20;

export const LINE_SCORE_MULTIPLIERS = [0, 40, 100, 300, 1200] as const;

export function createEmptyBoard(): number[][] {
  return Array.from({ length: BOARD_ROWS }, () => Array(BOARD_COLS).fill(0));
}

// Generatore RNG autentico NES Tetris: estrae 0..7; se 7 o uguale al precedente, riestrae 0..6
export function rollNextNesPiece(prevPiece: PieceType | null): PieceType {
  const firstRoll = Math.floor(Math.random() * 8);
  const prevIdx = prevPiece ? PIECE_ORDER.indexOf(prevPiece) : -1;
  if (firstRoll === 7 || firstRoll === prevIdx) {
    return PIECE_ORDER[Math.floor(Math.random() * 7)];
  }
  return PIECE_ORDER[firstRoll];
}

export interface ActivePiece {
  type: PieceType;
  rotation: number;
  x: number;
  y: number;
}

export function getPieceCells(piece: ActivePiece): Array<[number, number]> {
  const rotations = PIECE_SHAPES[piece.type];
  const shape = rotations[piece.rotation % rotations.length];
  return shape.map(([dx, dy]) => [piece.x + dx, piece.y + dy]);
}

export function isValidPosition(board: number[][], piece: ActivePiece): boolean {
  const cells = getPieceCells(piece);
  for (const [cx, cy] of cells) {
    if (cx < 0 || cx >= BOARD_COLS) return false;
    if (cy >= BOARD_ROWS) return false;
    if (cy >= 0 && board[cy][cx] !== 0) return false;
  }
  return true;
}

export function spawnPiece(type: PieceType): ActivePiece {
  // Spawn autentico centrato in alto nella griglia 10x20
  return {
    type,
    rotation: 0,
    x: 3,
    y: type === "I" ? -2 : -1,
  };
}

export function lockPieceToBoard(board: number[][], piece: ActivePiece): number[][] {
  const next = board.map((row) => row.slice());
  const id = PIECE_TO_ID[piece.type];
  for (const [cx, cy] of getPieceCells(piece)) {
    if (cy >= 0 && cy < BOARD_ROWS && cx >= 0 && cx < BOARD_COLS) {
      next[cy][cx] = id;
    }
  }
  return next;
}

export function findFullRows(board: number[][]): number[] {
  const full: number[] = [];
  for (let r = 0; r < BOARD_ROWS; r++) {
    if (board[r].every((cell) => cell !== 0)) {
      full.push(r);
    }
  }
  return full;
}

export function clearRowsFromBoard(board: number[][], fullRows: number[]): number[][] {
  if (fullRows.length === 0) return board;
  const rowSet = new Set(fullRows);
  const remaining = board.filter((_, idx) => !rowSet.has(idx));
  const newRows = Array.from({ length: fullRows.length }, () => Array(BOARD_COLS).fill(0));
  return [...newRows, ...remaining];
}

// Regola di avanzamento livello autentica NES A-Type
export function computeLevelFromLines(startLevel: number, totalLines: number): number {
  const firstTransition = Math.min(startLevel * 10 + 10, Math.max(100, startLevel * 10 - 50));
  if (totalLines < firstTransition) {
    return startLevel;
  }
  return startLevel + 1 + Math.floor((totalLines - firstTransition) / 10);
}

export function computeLineClearScore(linesCleared: number, level: number): number {
  const mult = LINE_SCORE_MULTIPLIERS[linesCleared] ?? 0;
  return mult * (level + 1);
}

export interface PieceStats {
  T: number;
  J: number;
  Z: number;
  O: number;
  S: number;
  L: number;
  I: number;
}

export function createEmptyStats(): PieceStats {
  return { T: 0, J: 0, Z: 0, O: 0, S: 0, L: 0, I: 0 };
}

export function formatScore6(score: number): string {
  return String(Math.max(0, Math.floor(score))).padStart(6, "0");
}

export function formatLines3(lines: number): string {
  return String(Math.max(0, Math.floor(lines))).padStart(3, "0");
}

export function formatLevel2(level: number): string {
  return String(Math.max(0, Math.floor(level))).padStart(2, "0");
}
