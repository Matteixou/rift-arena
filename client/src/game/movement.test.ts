import arena from '@shared/maps/arena.json';
import golden from '@shared/testdata/movement.golden.json';
import { describe, expect, it } from 'vitest';
import { parseTiledMap } from './map';
import { Button, move } from './movement';
import { moveParams, RULES } from './rules';
import { asciiMap } from './testMap';

const params = { step: 40, diag: 28, half: 140 };

describe('move', () => {
  const room = asciiMap('#####', '#...#', '#.+.#', '#...#', '#####');

  it('avance d’un pas par input, en diagonale aussi', () => {
    const open = asciiMap('##########', '#........#', '#........#', '#........#', '##########');
    expect(move(open, params, 2400, 1200, Button.Right)).toEqual({ x: 2440, y: 1200 });
    expect(move(open, params, 2400, 1200, Button.Up | Button.Left)).toEqual({ x: 2372, y: 1172 });
    expect(move(open, params, 2400, 1200, Button.Up | Button.Down)).toEqual({ x: 2400, y: 1200 });
    expect(move(open, params, 2400, 1200, Button.Fire | Button.Reload)).toEqual({
      x: 2400,
      y: 1200,
    });
  });

  it('s’arrête contre les murs et les caisses, et glisse le long', () => {
    const walk = (x: number, y: number, b: number, n: number) => {
      let p = { x, y };
      for (let i = 0; i < n; i++) p = move(room, params, p.x, p.y, b);
      return p;
    };
    expect(walk(720, 720, Button.Left, 50).x).toBe(480 + 140);
    expect(walk(720, 1200, Button.Right, 50).x).toBe(960 - 140);
    expect(walk(1680, 1200, Button.Left, 50).x).toBe(1440 + 140);
    expect(walk(1200, 1680, Button.Up, 50).y).toBe(1440 + 140);
    expect(walk(720, 620, Button.Up | Button.Right, 5)).toEqual({ x: 720 + 5 * 28, y: 620 });
  });
});

describe('fichier de référence partagé avec Go', () => {
  it('donne exactement les mêmes positions que la simulation Go sur 1 000 inputs', () => {
    const map = parseTiledMap(arena);
    const p = moveParams(RULES);
    expect(golden.map).toBe(map.id);
    expect(p).toEqual(golden.params);
    expect(golden.steps).toHaveLength(1000);

    let [x = 0, y = 0] = golden.start;
    golden.steps.forEach(([buttons = 0, wx, wy], i) => {
      ({ x, y } = move(map, p, x, y, buttons));
      if (x !== wx || y !== wy) {
        throw new Error(`input ${i} (touches ${buttons}) : (${x}, ${y}) au lieu de (${wx}, ${wy})`);
      }
    });
  });
});
