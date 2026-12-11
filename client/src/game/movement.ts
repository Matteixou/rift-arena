import { blocksMove, type GameMap } from './map';
import type { MoveParams } from './rules';

/** Bits de l'octet « touches » d'un input (même ordre que game.Buttons en Go). */
export const Button = {
  Up: 1 << 0,
  Down: 1 << 1,
  Left: 1 << 2,
  Right: 1 << 3,
  Fire: 1 << 4,
  Reload: 1 << 5,
} as const;

export interface Position {
  /** En dixièmes d'unité. */
  x: number;
  y: number;
}

/**
 * Applique le déplacement d'un input à la boîte centrée en (x, y).
 *
 * Port exact de Move (server/internal/game/movement.go), opération par
 * opération. Tout le calcul est entier : le client prédit au dixième près la
 * position que le serveur calculera. Le fichier de référence
 * shared/testdata/movement.golden.json vérifie que les deux versions concordent.
 */
export function move(map: GameMap, p: MoveParams, x: number, y: number, buttons: number): Position {
  const dx = axis((buttons & Button.Right) !== 0, (buttons & Button.Left) !== 0);
  const dy = axis((buttons & Button.Down) !== 0, (buttons & Button.Up) !== 0);
  if (dx === 0 && dy === 0) return { x, y };
  const step = dx !== 0 && dy !== 0 ? p.diag : p.step;
  // Un axe après l'autre : le joueur glisse le long des murs.
  const nx = moveX(map, p.half, x, y, dx * step);
  const ny = moveY(map, p.half, nx, y, dy * step);
  return { x: nx, y: ny };
}

function axis(positive: boolean, negative: boolean): number {
  if (positive && !negative) return 1;
  if (negative && !positive) return -1;
  return 0;
}

/**
 * Division entière arrondie vers -∞. Exacte ici : les opérandes restent très
 * en dessous de 2^53, donc a / b ne peut pas être arrondi jusqu'à l'entier suivant.
 */
function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

function moveX(map: GameMap, half: number, x: number, y: number, d: number): number {
  if (d === 0) return x;
  const ts = map.tileSize;
  const nx = x + d;
  const top = floorDiv(y - half, ts);
  const bottom = floorDiv(y + half - 1, ts);
  if (d > 0) {
    const col = floorDiv(nx + half - 1, ts);
    for (let row = top; row <= bottom; row++) {
      if (blocksMove(map, col, row)) return col * ts - half;
    }
    return nx;
  }
  const col = floorDiv(nx - half, ts);
  for (let row = top; row <= bottom; row++) {
    if (blocksMove(map, col, row)) return (col + 1) * ts + half;
  }
  return nx;
}

function moveY(map: GameMap, half: number, x: number, y: number, d: number): number {
  if (d === 0) return y;
  const ts = map.tileSize;
  const ny = y + d;
  const left = floorDiv(x - half, ts);
  const right = floorDiv(x + half - 1, ts);
  if (d > 0) {
    const row = floorDiv(ny + half - 1, ts);
    for (let col = left; col <= right; col++) {
      if (blocksMove(map, col, row)) return row * ts - half;
    }
    return ny;
  }
  const row = floorDiv(ny - half, ts);
  for (let col = left; col <= right; col++) {
    if (blocksMove(map, col, row)) return (row + 1) * ts + half;
  }
  return ny;
}
