import { describe, expect, it } from "vitest";
import {
  MODERN_PIECE_ORDER,
  computeModernClearScore,
  createModernEmptyBoard,
  generateSevenBag,
  getGhostY,
  isTSpin,
  spawnModernPiece,
  trySrsRotate,
} from "../tetrisModernEngine";

describe("Modern SRS Tetris Engine", () => {
  it("genera un 7-bag contenente tutti e 7 i pezzi esattamente una volta", () => {
    const bag = generateSevenBag();
    expect(bag.length).toBe(7);
    expect([...bag].sort()).toEqual([...MODERN_PIECE_ORDER].sort());
  });

  it("calcola correttamente la posizione della ghost piece", () => {
    const board = createModernEmptyBoard();
    const piece = spawnModernPiece("T");
    expect(getGhostY(board, piece)).toBe(18);
  });

  it("applica i wall-kick SRS quando il pezzo è contro il muro", () => {
    const board = createModernEmptyBoard();
    // Pezzo T ruotato verticalmente contro il muro sinistro (x = -1)
    const againstLeftWall = { type: "T" as const, rotation: 1, x: -1, y: 5 };
    const result = trySrsRotate(board, againstLeftWall, -1);
    expect(result).not.toBeNull();
    expect(result!.rotated.x).toBeGreaterThanOrEqual(0);
  });

  it("rileva correttamente un T-Spin con la regola dei 3 angoli", () => {
    const board = createModernEmptyBoard();
    // Angoli bloccati intorno al pezzo T a (x=3, y=10)
    board[10][3] = 1;
    board[10][5] = 1;
    board[12][3] = 1;
    const tPiece = { type: "T" as const, rotation: 2, x: 3, y: 10 };
    expect(isTSpin(board, tPiece, true)).toBe(true);
    expect(isTSpin(board, tPiece, false)).toBe(false);
  });

  it("calcola bonus Back-to-Back e Combo per Tetris e T-Spin", () => {
    const tetris = computeModernClearScore({
      linesCleared: 4,
      level: 2,
      tSpin: false,
      backToBack: false,
      combo: 0,
    });
    expect(tetris.points).toBe(1600);
    expect(tetris.isDifficult).toBe(true);

    const b2bTetris = computeModernClearScore({
      linesCleared: 4,
      level: 2,
      tSpin: false,
      backToBack: true,
      combo: 1,
    });
    // 800 * 2 * 1.5 + 50 * 1 * 2 = 2400 + 100 = 2500
    expect(b2bTetris.points).toBe(2500);
    expect(b2bTetris.label).toBe("B2B TETRIS!");

    const tSpinDouble = computeModernClearScore({
      linesCleared: 2,
      level: 1,
      tSpin: true,
      backToBack: false,
      combo: 0,
    });
    expect(tSpinDouble.points).toBe(1200);
    expect(tSpinDouble.label).toBe("T-SPIN DOUBLE!");
  });
});
