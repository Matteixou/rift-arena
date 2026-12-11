import { describe, expect, it } from 'vitest';
import { raycastWalls } from './raycast';
import { asciiMap } from './testMap';

// Mêmes cas que TestRaycastWalls côté Go.
describe('raycastWalls', () => {
  const map = asciiMap('##########', '#....+..##', '#........#', '##########');
  const s = Math.SQRT1_2;
  const cases: [string, number, number, number, number, number, number][] = [
    ['traverse la caisse', 72, 72, 1, 0, 1000, 384 - 72],
    ['vers la gauche', 200, 72, -1, 0, 1000, 200 - 48],
    ['vers le haut', 100, 120, 0, -1, 1000, 120 - 48],
    ['plafonné à la portée', 72, 72, 1, 0, 100, 100],
    ['origine dans un mur', 10, 10, 1, 0, 1000, 0],
    ['diagonale', 72, 72, s, s, 1000, (144 - 72) * Math.SQRT2],
  ];
  for (const [name, ox, oy, dx, dy, max, want] of cases) {
    it(name, () => {
      expect(raycastWalls(map, ox, oy, dx, dy, max)).toBeCloseTo(want, 9);
    });
  }
});
