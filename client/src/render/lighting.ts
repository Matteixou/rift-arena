import { type GameMap, mapSizeUnits, Tile, tileAt } from '../game/map';
import { FIXED_SCALE } from '../game/rules';

/**
 * Éclairage de la carte. La carte ne bouge pas : sa lumière est calculée une
 * fois au chargement, à basse résolution, puis posée sur le décor en mode
 * multiplication. Les murs portent des ombres ; les caisses, basses, non.
 * Les joueurs, les tirs et les textes restent au-dessus, jamais assombris :
 * leurs couleurs gardent toute leur lisibilité.
 */

export interface Light {
  /** Position, en unités. */
  x: number;
  y: number;
  /** Portée, en unités : la lumière s'éteint en douceur jusque-là. */
  radius: number;
  color: number;
  /** 1 : la couleur pleine au centre. */
  intensity: number;
}

/** Ce que garde le décor hors de toute lampe (multiplié à sa couleur). */
export const AMBIENT = 0x6c7691;
/** Lampes du plafond : blanc chaud. */
const CEILING = { color: 0xffdcb0, radius: 400, intensity: 1.05 };
/** Points d'apparition : bleu froid. */
const SPAWN = { color: 0x86c9ff, radius: 210, intensity: 0.75 };
/** La faille au centre : ambre. */
export const RIFT_COLOR = 0xffa646;
const RIFT = { radius: 360, intensity: 1.05 };
/** Grille des lampes du plafond, en fractions de la carte (symétrique). */
const CEILING_GRID = [0.14, 0.38, 0.62, 0.86] as const;

/** Centre de la faille, en unités : le milieu de la carte. */
export function riftCenter(map: GameMap): { x: number; y: number } {
  const { width, height } = mapSizeUnits(map);
  return { x: width / 2, y: height / 2 };
}

/**
 * Tracé de la faille au centre de la carte, en unités : une ligne brisée
 * principale puis deux branches, chacune en x, y, x, y, …
 */
export function riftPath(map: GameMap): number[][] {
  const c = riftCenter(map);
  const lines = [
    [-118, 22, -84, 8, -56, 18, -22, -6, 6, 4, 34, -14, 62, -4, 90, -22, 120, -10],
    [-22, -6, -10, -28, 2, -46],
    [34, -14, 46, 8, 62, 24],
  ];
  return lines.map((l) => l.map((v, i) => v + (i % 2 === 0 ? c.x : c.y)));
}

/**
 * Lumières de la carte : une grille de lampes au plafond, posées sur la tuile
 * libre la plus proche, une lumière froide par point d'apparition et la
 * faille au centre. Toujours les mêmes pour une même carte.
 */
export function mapLights(map: GameMap): Light[] {
  const { width, height } = mapSizeUnits(map);
  const ts = map.tileSize / FIXED_SCALE;
  const lights: Light[] = [];
  for (const fy of CEILING_GRID) {
    for (const fx of CEILING_GRID) {
      const spot = nearestFloor(map, Math.floor((fx * width) / ts), Math.floor((fy * height) / ts));
      if (!spot) continue;
      lights.push({ x: (spot.tx + 0.5) * ts, y: (spot.ty + 0.5) * ts, ...CEILING });
    }
  }
  for (const s of map.spawns) {
    lights.push({ x: s.x / FIXED_SCALE, y: s.y / FIXED_SCALE, ...SPAWN });
  }
  const rift = riftCenter(map);
  lights.push({ ...rift, color: RIFT_COLOR, ...RIFT });
  return lights;
}

function nearestFloor(map: GameMap, tx: number, ty: number): { tx: number; ty: number } | null {
  for (let r = 0; r <= 3; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (tileAt(map, tx + dx, ty + dy) === Tile.Empty) return { tx: tx + dx, ty: ty + dy };
      }
    }
  }
  return null;
}

/**
 * Un mur se trouve-t-il entre la lampe et le point, tous deux en tuiles ?
 * Parcours des tuiles traversées par le segment (Amanatides et Woo). La tuile
 * du point lui-même ne compte pas : la face d'un mur tournée vers la lampe
 * reçoit sa lumière.
 */
export function blocked(
  walls: Uint8Array,
  cols: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  let tx = Math.floor(x0);
  let ty = Math.floor(y0);
  const ex = Math.floor(x1);
  const ey = Math.floor(y1);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const stepX = dx > 0 ? 1 : -1;
  const stepY = dy > 0 ? 1 : -1;
  const deltaX = dx === 0 ? Infinity : Math.abs(1 / dx);
  const deltaY = dy === 0 ? Infinity : Math.abs(1 / dy);
  let maxX = dx === 0 ? Infinity : (dx > 0 ? tx + 1 - x0 : x0 - tx) * deltaX;
  let maxY = dy === 0 ? Infinity : (dy > 0 ? ty + 1 - y0 : y0 - ty) * deltaY;
  for (let guard = 0; guard < 512; guard++) {
    if (tx === ex && ty === ey) return false;
    if (maxX < maxY) {
      tx += stepX;
      maxX += deltaX;
    } else {
      ty += stepY;
      maxY += deltaY;
    }
    if (tx === ex && ty === ey) return false;
    if (walls[ty * cols + tx] === 1) return true;
  }
  return false;
}

/** Lumière de la carte, en RVB de 0 à 1, une valeur par cellule de cell unités. */
export interface LightMap {
  cols: number;
  rows: number;
  /** Côté d'une cellule, en unités. */
  cell: number;
  /** rgb, rgb, … ligne par ligne. */
  data: Float32Array;
}

/**
 * Calcule la lumière de la carte, une cellule de cell unités à la fois : la
 * lumière ambiante, plus chaque lampe qui voit la cellule, atténuée avec la
 * distance. Puis un léger flou adoucit le bord des ombres.
 */
export function bakeLight(map: GameMap, lights: readonly Light[], cell = 4): LightMap {
  const { width, height } = mapSizeUnits(map);
  const ts = map.tileSize / FIXED_SCALE;
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const walls = new Uint8Array(map.width * map.height);
  for (let ty = 0; ty < map.height; ty++) {
    for (let tx = 0; tx < map.width; tx++) {
      walls[ty * map.width + tx] = tileAt(map, tx, ty) === Tile.Wall ? 1 : 0;
    }
  }
  const data = new Float32Array(cols * rows * 3);
  const [ar, ag, ab] = rgb(AMBIENT);
  for (let i = 0; i < cols * rows; i++) {
    data[i * 3] = ar;
    data[i * 3 + 1] = ag;
    data[i * 3 + 2] = ab;
  }
  for (const l of lights) {
    const [lr, lg, lb] = rgb(l.color);
    const c0 = Math.max(0, Math.floor((l.x - l.radius) / cell));
    const c1 = Math.min(cols - 1, Math.ceil((l.x + l.radius) / cell));
    const r0 = Math.max(0, Math.floor((l.y - l.radius) / cell));
    const r1 = Math.min(rows - 1, Math.ceil((l.y + l.radius) / cell));
    const lx = l.x / ts;
    const ly = l.y / ts;
    for (let r = r0; r <= r1; r++) {
      const py = (r + 0.5) * cell;
      for (let c = c0; c <= c1; c++) {
        const px = (c + 0.5) * cell;
        const d = Math.hypot(px - l.x, py - l.y) / l.radius;
        if (d >= 1) continue;
        // Le dessus d'un mur est haut : il prend la lumière de toutes les
        // lampes proches, sans ombre, pour un éclairage uni.
        const onWall = walls[Math.floor(py / ts) * map.width + Math.floor(px / ts)] === 1;
        if (!onWall && blocked(walls, map.width, lx, ly, px / ts, py / ts)) continue;
        const f = (1 - d * d) * (1 - d * d) * l.intensity;
        const i = (r * cols + c) * 3;
        data[i] = (data[i] ?? 0) + lr * f;
        data[i + 1] = (data[i + 1] ?? 0) + lg * f;
        data[i + 2] = (data[i + 2] ?? 0) + lb * f;
      }
    }
  }
  blur(data, cols, rows);
  blur(data, cols, rows);
  return { cols, rows, cell, data };
}

/** Lumière à (x, y) unités, d'après une carte de lumière calculée. */
export function lightAt(light: LightMap, x: number, y: number): [number, number, number] {
  const c = Math.min(light.cols - 1, Math.max(0, Math.floor(x / light.cell)));
  const r = Math.min(light.rows - 1, Math.max(0, Math.floor(y / light.cell)));
  const i = (r * light.cols + c) * 3;
  return [light.data[i] ?? 0, light.data[i + 1] ?? 0, light.data[i + 2] ?? 0];
}

function rgb(color: number): [number, number, number] {
  return [((color >> 16) & 0xff) / 255, ((color >> 8) & 0xff) / 255, (color & 0xff) / 255];
}

/** Flou 3 × 3, en place. */
function blur(data: Float32Array, cols: number, rows: number): void {
  const src = data.slice();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const rr = r + dy;
          if (rr < 0 || rr >= rows) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const cc = c + dx;
            if (cc < 0 || cc >= cols) continue;
            sum += src[(rr * cols + cc) * 3 + k] ?? 0;
            n++;
          }
        }
        data[(r * cols + c) * 3 + k] = sum / n;
      }
    }
  }
}
