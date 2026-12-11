import { blocksShot, type GameMap } from './map';
import { FIXED_SCALE } from './rules';

/**
 * Distance, en unités, entre (ox, oy) et le premier mur dans la direction
 * unitaire (dx, dy), plafonnée à maxDist. Les caisses laissent passer les tirs.
 * Port de Map.RaycastWalls (Go) : sert au client pour dessiner les traînées.
 */
export function raycastWalls(
  map: GameMap,
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  maxDist: number,
): number {
  const ts = map.tileSize / FIXED_SCALE;
  let tx = Math.floor(ox / ts);
  let ty = Math.floor(oy / ts);
  if (blocksShot(map, tx, ty)) return 0;
  const ax = ddaAxis(ox, dx, tx, ts);
  const ay = ddaAxis(oy, dy, ty, ts);
  for (;;) {
    let t: number;
    if (ax.tMax < ay.tMax) {
      t = ax.tMax;
      ax.tMax += ax.tDelta;
      tx += ax.step;
    } else {
      t = ay.tMax;
      ay.tMax += ay.tDelta;
      ty += ay.step;
    }
    if (t >= maxDist) return maxDist;
    if (blocksShot(map, tx, ty)) return t;
  }
}

function ddaAxis(origin: number, dir: number, cell: number, ts: number) {
  if (dir > 0) return { step: 1, tMax: ((cell + 1) * ts - origin) / dir, tDelta: ts / dir };
  if (dir < 0) return { step: -1, tMax: (cell * ts - origin) / dir, tDelta: -ts / dir };
  return { step: 0, tMax: Infinity, tDelta: Infinity };
}
