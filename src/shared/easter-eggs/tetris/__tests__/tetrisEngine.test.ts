import { describe, expect, it } from "vitest";
import {
  BOARD_COLS,
  BOARD_ROWS,
  clearRowsFromBoard,
  computeLevelFromLines,
  computeLineClearScore,
  createEmptyBoard,
  findFullRows,
  getGravityFrames,
  isValidPosition,
  lockPieceToBoard,
  spawnPiece,
} from "../tetrisEngine";
import { sanitizeArcadePlayerName } from "../../arcadeLeaderboardService";

describe("NES Tetris Engine", () => {
  it("crea una griglia vuota 10x20", () => {
    const board = createEmptyBoard();
    expect(board.length).toBe(BOARD_ROWS);
    expect(board[0].length).toBe(BOARD_COLS);
    expect(board.every((row) => row.every((cell) => cell === 0))).toBe(true);
  });

  it("calcola correttamente il punteggio A-Type per 1, 2, 3 e 4 righe (Tetris)", () => {
    expect(computeLineClearScore(1, 0)).toBe(40);
    expect(computeLineClearScore(2, 0)).toBe(100);
    expect(computeLineClearScore(3, 0)).toBe(300);
    expect(computeLineClearScore(4, 0)).toBe(1200);
    expect(computeLineClearScore(4, 9)).toBe(12000);
  });

  it("rileva e rimuove correttamente le righe piene", () => {
    const board = createEmptyBoard();
    board[19].fill(1);
    board[18][0] = 2;
    const full = findFullRows(board);
    expect(full).toEqual([19]);
    const cleared = clearRowsFromBoard(board, full);
    expect(cleared.length).toBe(BOARD_ROWS);
    expect(cleared[19][0]).toBe(2);
    expect(cleared[0].every((c) => c === 0)).toBe(true);
  });

  it("gestisce collisioni ai bordi e blocco dei pezzi", () => {
    const board = createEmptyBoard();
    const piece = { ...spawnPiece("T"), y: 17 };
    expect(isValidPosition(board, piece)).toBe(true);
    expect(isValidPosition(board, { ...piece, x: -2 })).toBe(false);
    expect(isValidPosition(board, { ...piece, x: 9 })).toBe(false);
    const locked = lockPieceToBoard(board, piece);
    expect(locked[19][4]).toBeGreaterThan(0);
  });

  it("rispetta la curva di gravità e il level-up NES", () => {
    expect(getGravityFrames(0)).toBe(48);
    expect(getGravityFrames(9)).toBe(6);
    expect(getGravityFrames(19)).toBe(2);
    expect(getGravityFrames(29)).toBe(1);
    expect(computeLevelFromLines(0, 9)).toBe(0);
    expect(computeLevelFromLines(0, 10)).toBe(1);
    expect(computeLevelFromLines(0, 20)).toBe(2);
  });

  it("tronca correttamente il nome giocatore a 10 caratteri", () => {
    expect(sanitizeArcadePlayerName("  SamueleBricoClass  ")).toBe("SamueleBri");
    expect(sanitizeArcadePlayerName("MARIO")).toBe("MARIO");
  });
});
