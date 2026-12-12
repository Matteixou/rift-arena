import arena from '@shared/maps/arena.json';
import { describe, expect, it } from 'vitest';
import { type GameMap, mapSizeUnits, parseTiledMap, Tile, tileAt } from '../game/map';
import { FIXED_SCALE } from '../game/rules';
import { AMBIENT, bakeLight, blocked, lightAt, mapLights, riftCenter } from './lighting';

const map = parseTiledMap(arena);
const ts = map.tileSize / FIXED_SCALE;
const ambient = ((AMBIENT >> 16) & 0xff) / 255;

/** Petite carte : un mur vertical au milieu d'une salle de 9 × 5 tuiles. */
function room(): GameMap {
  const width = 9;
  const height = 5;
  const tiles = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) tiles[y * width + 4] = Tile.Wall;
  return { id: 't', name: 't', width, height, tileSize: map.tileSize, tiles, spawns: [] };
}

describe('mapLights', () => {
  const lights = mapLights(map);

  it('pose 16 lampes, une par point d’apparition et la faille', () => {
    expect(lights).toHaveLength(16 + map.spawns.length + 1);
  });

  it('ne pose aucune lampe dans un mur ni hors de la carte', () => {
    const { width, height } = mapSizeUnits(map);
    for (const l of lights) {
      expect(l.x).toBeGreaterThan(0);
      expect(l.y).toBeGreaterThan(0);
      expect(l.x).toBeLessThan(width);
      expect(l.y).toBeLessThan(height);
      expect(tileAt(map, Math.floor(l.x / ts), Math.floor(l.y / ts))).not.toBe(Tile.Wall);
    }
  });

  it('met la faille au centre', () => {
    const c = riftCenter(map);
    expect(lights.at(-1)).toMatchObject({ x: c.x, y: c.y });
  });

  it('donne toujours les mêmes lampes', () => {
    expect(mapLights(map)).toEqual(lights);
  });
});

describe('blocked', () => {
  const r = room();
  const walls = new Uint8Array(r.tiles.map((t) => (t === Tile.Wall ? 1 : 0)));

  it('laisse passer la lumière dans une salle vide', () => {
    expect(blocked(walls, r.width, 0.5, 0.5, 3.5, 4.5)).toBe(false);
  });

  it('arrête la lumière derrière un mur', () => {
    expect(blocked(walls, r.width, 1.5, 2.5, 7.5, 2.5)).toBe(true);
  });

  it('éclaire la face du mur tournée vers la lampe', () => {
    expect(blocked(walls, r.width, 1.5, 2.5, 4.2, 2.5)).toBe(false);
  });
});

describe('bakeLight', () => {
  it('éclaire sous la lampe, et laisse l’ombre derrière un mur', () => {
    const r = room();
    const lamp = { x: 2 * ts, y: 2.5 * ts, radius: 6 * ts, color: 0xffffff, intensity: 1 };
    const light = bakeLight(r, [lamp], 4);
    const [near] = lightAt(light, lamp.x + ts, lamp.y);
    const [behind] = lightAt(light, 7 * ts, lamp.y);
    const [open] = lightAt(light, lamp.x - 1.5 * ts, lamp.y + 2 * ts);
    expect(near).toBeGreaterThan(ambient + 0.4);
    expect(behind).toBeCloseTo(ambient, 2);
    expect(open).toBeGreaterThan(ambient + 0.1);
  });

  it('garde la lumière ambiante loin des lampes', () => {
    const light = bakeLight(room(), [], 8);
    for (const v of light.data) expect(v).toBeGreaterThan(0);
    expect(lightAt(light, 10, 10)[0]).toBeCloseTo(ambient, 5);
  });
});
