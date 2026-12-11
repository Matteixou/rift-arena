import { type GameMap, Tile } from './map';

/**
 * Carte de test à tuiles de 48 unités, comme asciiMap côté Go :
 * '#' mur, '+' caisse, 'S' point d'apparition au centre de la tuile.
 */
export function asciiMap(...rows: string[]): GameMap {
  const ts = 480;
  const width = rows[0]?.length ?? 0;
  const map: GameMap = {
    id: 'test',
    name: 'test',
    width,
    height: rows.length,
    tileSize: ts,
    tiles: new Uint8Array(width * rows.length),
    spawns: [],
  };
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = row.charAt(x);
      if (c === '#') map.tiles[y * width + x] = Tile.Wall;
      if (c === '+') map.tiles[y * width + x] = Tile.Crate;
      if (c === 'S') map.spawns.push({ x: x * ts + ts / 2, y: y * ts + ts / 2 });
    }
  });
  return map;
}
