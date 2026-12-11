/** Angles du protocole : 65 536 directions, 0 vers la droite, sens horaire (y vers le bas). */

const TURN = 2 * Math.PI;

export function angleToRadians(a: number): number {
  return a * (TURN / 65536);
}

export function radiansToAngle(r: number): number {
  return Math.round((r * 65536) / TURN) & 0xffff;
}
