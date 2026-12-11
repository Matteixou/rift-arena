import { FIXED_SCALE } from './rules';

export const Tile = { Empty: 0, Wall: 1, Crate: 2 } as const;
export type Tile = (typeof Tile)[keyof typeof Tile];

export interface Point {
  /** En dixièmes d'unité. */
  x: number;
  y: number;
}

/** Carte en tuiles carrées, lue depuis le JSON de Tiled. Immuable. */
export interface GameMap {
  id: string;
  name: string;
  /** En tuiles. */
  width: number;
  height: number;
  /** Côté d'une tuile, en dixièmes d'unité. */
  tileSize: number;
  tiles: Uint8Array;
  spawns: Point[];
}

/** Tuile (tx, ty) ; hors de la carte, tout est mur. */
export function tileAt(map: GameMap, tx: number, ty: number): Tile {
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return Tile.Wall;
  return (map.tiles[ty * map.width + tx] ?? Tile.Wall) as Tile;
}

export function blocksMove(map: GameMap, tx: number, ty: number): boolean {
  return tileAt(map, tx, ty) !== Tile.Empty;
}

export function blocksShot(map: GameMap, tx: number, ty: number): boolean {
  return tileAt(map, tx, ty) === Tile.Wall;
}

/** Taille de la carte en unités. */
export function mapSizeUnits(map: GameMap): { width: number; height: number } {
  const ts = map.tileSize / FIXED_SCALE;
  return { width: map.width * ts, height: map.height * ts };
}

const GID_MASK = 0x1fffffff;

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function num(o: Json, key: string): number {
  const v = o[key];
  if (typeof v !== 'number') throw new Error(`carte : champ ${key} manquant ou invalide`);
  return v;
}

function list(o: Json, key: string): Json[] {
  const v = o[key];
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every(isObject))
    throw new Error(`carte : ${key} doit être une liste`);
  return v;
}

/**
 * Lit une carte exportée par Tiled. Même format et mêmes règles que
 * ParseMap côté Go : calque de tuiles « collision », calque d'objets « spawns »,
 * tuiles typées « wall » ou « crate ».
 */
export function parseTiledMap(raw: unknown): GameMap {
  if (!isObject(raw)) throw new Error('carte : objet JSON attendu');
  const width = num(raw, 'width');
  const height = num(raw, 'height');
  const tw = num(raw, 'tilewidth');
  if (raw['orientation'] !== 'orthogonal' || raw['infinite'] === true) {
    throw new Error('carte : seules les cartes orthogonales de taille fixe sont gérées');
  }
  if (tw <= 0 || tw !== num(raw, 'tileheight')) throw new Error('carte : tuiles carrées attendues');
  if (width <= 0 || height <= 0) throw new Error('carte : dimensions invalides');

  const kinds = new Map<number, Tile>();
  for (const ts of list(raw, 'tilesets')) {
    if (typeof ts['source'] === 'string') {
      throw new Error('carte : jeux de tuiles externes non gérés');
    }
    const first = num(ts, 'firstgid');
    for (const t of list(ts, 'tiles')) {
      const kind = t['type'] ?? t['class'];
      if (kind !== 'wall' && kind !== 'crate') {
        throw new Error(`carte : type de tuile ${String(kind)} inconnu`);
      }
      kinds.set(first + num(t, 'id'), kind === 'wall' ? Tile.Wall : Tile.Crate);
    }
  }

  const map: GameMap = {
    id: 'map',
    name: '',
    width,
    height,
    tileSize: tw * FIXED_SCALE,
    tiles: new Uint8Array(width * height),
    spawns: [],
  };
  for (const p of list(raw, 'properties')) {
    if (p['name'] === 'id' && typeof p['value'] === 'string') map.id = p['value'];
    if (p['name'] === 'name' && typeof p['value'] === 'string') map.name = p['value'];
  }

  const layers = list(raw, 'layers');
  const collision = layers.find((l) => l['name'] === 'collision' && l['type'] === 'tilelayer');
  const spawns = layers.find((l) => l['name'] === 'spawns' && l['type'] === 'objectgroup');
  if (!collision) throw new Error('carte : calque de tuiles « collision » introuvable');
  if (!spawns) throw new Error('carte : calque « spawns » introuvable');

  const data = collision['data'];
  if (!Array.isArray(data) || data.length !== width * height) {
    throw new Error('carte : données du calque de collision invalides (exporter en CSV)');
  }
  data.forEach((raw: unknown, i) => {
    if (typeof raw !== 'number') throw new Error('carte : gid non numérique');
    const gid = (raw & GID_MASK) >>> 0;
    if (gid === 0) return;
    const kind = kinds.get(gid);
    if (kind === undefined) throw new Error(`carte : tuile ${gid} sans type`);
    map.tiles[i] = kind;
  });

  for (const o of list(spawns, 'objects')) {
    map.spawns.push({
      x: Math.round(num(o, 'x') * FIXED_SCALE),
      y: Math.round(num(o, 'y') * FIXED_SCALE),
    });
  }
  if (map.spawns.length === 0) throw new Error('carte : aucun point d’apparition');
  for (const s of map.spawns) {
    if (blocksMove(map, Math.floor(s.x / map.tileSize), Math.floor(s.y / map.tileSize))) {
      throw new Error('carte : point d’apparition dans un obstacle');
    }
  }
  return map;
}
