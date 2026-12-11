import arena from '@shared/maps/arena.json';
import { describe, expect, it } from 'vitest';
import { blocksMove, blocksShot, mapSizeUnits, parseTiledMap, Tile, tileAt } from './map';

function fixture(): Record<string, unknown> & { layers: Record<string, unknown>[] } {
  return {
    width: 3,
    height: 3,
    tilewidth: 48,
    tileheight: 48,
    orientation: 'orthogonal',
    infinite: false,
    properties: [{ name: 'id', value: 'mini' }],
    tilesets: [
      {
        firstgid: 1,
        tiles: [
          { id: 0, type: 'wall' },
          { id: 1, class: 'crate' },
        ],
      },
    ],
    layers: [
      {
        name: 'collision',
        type: 'tilelayer',
        width: 3,
        height: 3,
        data: [1, 1, 1, 1, 0, 2 + 0x80000000, 1, 1, 1],
      },
      { name: 'spawns', type: 'objectgroup', objects: [{ x: 72, y: 72 }] },
    ],
  };
}

describe('parseTiledMap', () => {
  it('lit la carte partagée comme le serveur', () => {
    const map = parseTiledMap(arena);
    expect(map.id).toBe('arena');
    expect(map.name).toBe('Arène');
    expect([map.width, map.height, map.tileSize, map.spawns.length]).toEqual([50, 50, 480, 8]);
    expect(mapSizeUnits(map)).toEqual({ width: 2400, height: 2400 });
    expect(tileAt(map, 0, 0)).toBe(Tile.Wall);
    expect(tileAt(map, -1, 10)).toBe(Tile.Wall);
    expect(map.tiles.includes(Tile.Crate)).toBe(true);
  });

  it('lit les types déclarés par « class » et ignore les bits de retournement', () => {
    const map = parseTiledMap(fixture());
    expect(map.id).toBe('mini');
    expect(tileAt(map, 2, 1)).toBe(Tile.Crate);
    expect(blocksMove(map, 2, 1)).toBe(true);
    expect(blocksShot(map, 2, 1)).toBe(false);
    expect(blocksShot(map, 0, 1)).toBe(true);
    expect(map.spawns).toEqual([{ x: 720, y: 720 }]);
  });

  const broken: Record<string, (m: ReturnType<typeof fixture>) => void> = {
    isométrique: (m) => (m['orientation'] = 'isometric'),
    'tuiles non carrées': (m) => (m['tileheight'] = 32),
    'largeur manquante': (m) => delete m['width'],
    'jeu externe': (m) => (m['tilesets'] = [{ firstgid: 1, source: 'tiles.tsj' }]),
    'type inconnu': (m) => (m['tilesets'] = [{ firstgid: 1, tiles: [{ id: 0, type: 'lave' }] }]),
    'sans collision': (m) => (m.layers[0] = { ...m.layers[0], name: 'sol' }),
    'sans apparitions': (m) => (m.layers[1] = { ...m.layers[1], name: 'objets' }),
    'apparitions vides': (m) => (m.layers[1] = { ...m.layers[1], objects: [] }),
    'apparition dans un mur': (m) => (m.layers[1] = { ...m.layers[1], objects: [{ x: 5, y: 5 }] }),
    'données en base64': (m) => (m.layers[0] = { ...m.layers[0], data: 'AAAA' }),
    'gid sans type': (m) => (m.layers[0] = { ...m.layers[0], data: [1, 1, 1, 1, 7, 1, 1, 1, 1] }),
    'gid non numérique': (m) =>
      (m.layers[0] = { ...m.layers[0], data: [1, 1, 1, 1, 'x', 1, 1, 1, 1] }),
    'liste invalide': (m) => (m['tilesets'] = 'aucun'),
  };
  for (const [name, mutate] of Object.entries(broken)) {
    it(`refuse une carte invalide : ${name}`, () => {
      const m = fixture();
      mutate(m);
      expect(() => parseTiledMap(m)).toThrow(/carte/);
    });
  }

  it('refuse ce qui n’est pas un objet', () => {
    expect(() => parseTiledMap([])).toThrow(/carte/);
  });
});
