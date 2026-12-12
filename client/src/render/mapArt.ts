import { Container, Graphics, Text } from 'pixi.js';
import { type GameMap, mapSizeUnits, Tile, tileAt } from '../game/map';
import { FIXED_SCALE } from '../game/rules';
import { PALETTE } from './colors';
import { RIFT_COLOR, riftCenter, riftPath } from './lighting';
import { shade } from './fx';

/** Hasard fixe par tuile : la carte a toujours le même aspect. */
function hash(x: number, y: number, salt: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(salt, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Hauteur visible de la face avant d'un mur, en unités. */
const WALL_FRONT = 11;
/** Décalage de l'ombre des murs (lumière venant du haut à gauche). */
const SHADOW_X = 7;
const SHADOW_Y = 9;

/**
 * Décor de la carte, dessiné une fois : sol en dalles usées, ombres portées,
 * murs avec une face avant pour donner du relief, caisses en bois et points
 * d'apparition. Tout est procédural : aucune image à charger.
 */
export function drawMap(map: GameMap): Container {
  const root = new Container();
  const ts = map.tileSize / FIXED_SCALE;
  const isWall = (tx: number, ty: number): boolean => tileAt(map, tx, ty) === Tile.Wall;
  const isCrate = (tx: number, ty: number): boolean => tileAt(map, tx, ty) === Tile.Crate;

  const floor = new Graphics();
  const { width, height } = mapSizeUnits(map);
  floor.rect(0, 0, width, height).fill(PALETTE.floor);
  for (let ty = 0; ty < map.height; ty++) {
    for (let tx = 0; tx < map.width; tx++) {
      if (isWall(tx, ty)) continue;
      const x = tx * ts;
      const y = ty * ts;
      const n = hash(tx, ty, 1);
      // Dalles de teintes voisines, puis un bord plus clair en haut à gauche.
      floor
        .rect(x, y, ts, ts)
        .fill(n < 0.33 ? PALETTE.floorAlt : n < 0.66 ? PALETTE.floor : PALETTE.floorDark);
      floor.rect(x, y, ts, 1).fill({ color: 0xffffff, alpha: 0.025 });
      floor.rect(x, y, 1, ts).fill({ color: 0xffffff, alpha: 0.02 });
      floor.rect(x, y + ts - 1, ts, 1).fill({ color: 0x000000, alpha: 0.18 });
      floor.rect(x + ts - 1, y, 1, ts).fill({ color: 0x000000, alpha: 0.14 });
      // Taches et éclats, pour casser la grille.
      const specks = Math.floor(hash(tx, ty, 2) * 4);
      for (let i = 0; i < specks; i++) {
        const sx = x + 4 + hash(tx, ty, 10 + i) * (ts - 8);
        const sy = y + 4 + hash(tx, ty, 20 + i) * (ts - 8);
        const light = hash(tx, ty, 30 + i) < 0.4;
        floor
          .rect(sx, sy, 2, 2)
          .fill({ color: light ? 0xffffff : 0x000000, alpha: light ? 0.05 : 0.22 });
      }
      if (hash(tx, ty, 3) < 0.06) {
        const cx = x + ts * (0.2 + 0.6 * hash(tx, ty, 4));
        const cy = y + ts * (0.2 + 0.6 * hash(tx, ty, 5));
        floor
          .moveTo(cx - 9, cy - 4)
          .lineTo(cx - 2, cy)
          .lineTo(cx + 3, cy - 2)
          .lineTo(cx + 10, cy + 5)
          .stroke({ width: 1, color: 0x000000, alpha: 0.35 });
      }
      // Plaques de 4 × 4 dalles : joints un peu plus marqués.
      if (tx % 4 === 0) floor.rect(x, y, 2, ts).fill({ color: 0x000000, alpha: 0.18 });
      if (ty % 4 === 0) floor.rect(x, y, ts, 2).fill({ color: 0x000000, alpha: 0.18 });
    }
  }

  // Points d'apparition : un anneau au sol, discret.
  const pads = new Graphics();
  for (const s of map.spawns) {
    const x = s.x / FIXED_SCALE;
    const y = s.y / FIXED_SCALE;
    pads.circle(x, y, 26).fill({ color: PALETTE.spawn, alpha: 0.05 });
    pads.circle(x, y, 26).stroke({ width: 2, color: PALETTE.spawn, alpha: 0.28 });
    pads.circle(x, y, 18).stroke({ width: 1, color: PALETTE.spawn, alpha: 0.16 });
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      pads
        .moveTo(x + Math.cos(a) * 29, y + Math.sin(a) * 29)
        .lineTo(x + Math.cos(a) * 35, y + Math.sin(a) * 35)
        .stroke({ width: 2, color: PALETTE.spawn, alpha: 0.3 });
    }
  }

  // Ombres portées, découpées tuile par tuile pour ne jamais se superposer.
  const shadows = new Graphics();
  const crates = new Graphics();
  for (let ty = 0; ty < map.height; ty++) {
    for (let tx = 0; tx < map.width; tx++) {
      if (isWall(tx, ty)) continue;
      const x = tx * ts;
      const y = ty * ts;
      const n = isWall(tx, ty - 1);
      const w = isWall(tx - 1, ty);
      const nw = isWall(tx - 1, ty - 1);
      if (n) shadows.rect(x + SHADOW_X, y, ts - SHADOW_X, SHADOW_Y);
      if (nw || (n && w)) shadows.rect(x, y, SHADOW_X, SHADOW_Y);
      if (w) shadows.rect(x, y + SHADOW_Y, SHADOW_X, ts - SHADOW_Y);
      if (isCrate(tx, ty)) drawCrate(crates, x, y, ts, tx, ty);
    }
  }
  shadows.fill({ color: 0x000000, alpha: 0.32 });

  const walls = new Graphics();
  for (let ty = 0; ty < map.height; ty++) {
    for (let tx = 0; tx < map.width; tx++) {
      if (isWall(tx, ty)) drawWall(walls, tx, ty, ts, isWall);
    }
  }

  const marks = new Graphics();
  drawMarkings(marks, map, ts, isWall, isCrate);
  const rift = new Graphics();
  drawRift(rift, riftPath(map));

  root.addChild(floor, ...zoneLetters(map), marks, rift, pads, shadows, crates, walls);
  return root;
}

/** Peinture jaune usée des marquages. */
const PAINT = 0xd9a31f;

/**
 * Marquages au sol, comme dans un vrai entrepôt : ruban de danger autour des
 * points d'apparition, chevrons vers le centre, plateau métallique autour de
 * la faille et grilles d'évacuation.
 */
function drawMarkings(
  g: Graphics,
  map: GameMap,
  ts: number,
  isWall: (tx: number, ty: number) => boolean,
  isCrate: (tx: number, ty: number) => boolean,
): void {
  const c = riftCenter(map);

  // Plateau autour de la faille : un disque de tôle, bordé d'un anneau peint.
  g.circle(c.x, c.y, 128).fill({ color: 0x0c0e12, alpha: 0.45 });
  for (let r = 40; r < 128; r += 22) {
    g.circle(c.x, c.y, r).stroke({ width: 1, color: 0xffffff, alpha: 0.05 });
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    g.circle(c.x + Math.cos(a) * 116, c.y + Math.sin(a) * 116, 1.6).fill({
      color: 0xffffff,
      alpha: 0.18,
    });
  }
  const dashes = 36;
  for (let i = 0; i < dashes; i++) {
    const a0 = (i / dashes) * Math.PI * 2;
    const a1 = a0 + (Math.PI * 2) / dashes / 2;
    g.moveTo(c.x + Math.cos(a0) * 126, c.y + Math.sin(a0) * 126).arc(c.x, c.y, 126, a0, a1);
  }
  g.stroke({ width: 4, color: PAINT, alpha: 0.5 });

  for (const s of map.spawns) {
    const x = s.x / FIXED_SCALE;
    const y = s.y / FIXED_SCALE;
    hazardFrame(g, x, y, 54);
    // Chevrons vers le centre de la carte.
    const a = Math.atan2(c.y - y, c.x - x);
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    for (let i = 0; i < 3; i++) {
      const d = 84 + i * 22;
      const px = x + ux * d;
      const py = y + uy * d;
      if (isWall(Math.floor(px / ts), Math.floor(py / ts))) continue;
      g.moveTo(px - ux * 7 - uy * 10, py - uy * 7 + ux * 10)
        .lineTo(px + ux * 5, py + uy * 5)
        .lineTo(px - ux * 7 + uy * 10, py - uy * 7 - ux * 10);
    }
  }
  g.stroke({ width: 4, color: PAINT, alpha: 0.32, cap: 'round', join: 'round' });

  // Grilles d'évacuation, loin des murs, des caisses, du centre et des départs.
  const near = (px: number, py: number, d: number): boolean =>
    Math.hypot(px - c.x, py - c.y) < 200 ||
    map.spawns.some((s) => Math.hypot(px - s.x / FIXED_SCALE, py - s.y / FIXED_SCALE) < d);
  for (let ty = 1; ty < map.height - 1; ty++) {
    for (let tx = 1; tx < map.width - 1; tx++) {
      if (hash(tx, ty, 40) > 0.035) continue;
      let clear = true;
      for (let dy = -1; dy <= 1 && clear; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (isWall(tx + dx, ty + dy) || isCrate(tx + dx, ty + dy)) clear = false;
        }
      }
      const x = tx * ts;
      const y = ty * ts;
      if (!clear || near(x + ts / 2, y + ts / 2, 110)) continue;
      g.rect(x + 7, y + 7, ts - 14, ts - 14)
        .fill({ color: 0x07080a, alpha: 0.85 })
        .stroke({ width: 2, color: 0x4b5466, alpha: 0.9 });
      for (let i = 0; i < 6; i++) {
        g.rect(x + 10, y + 10 + i * 5, ts - 20, 2).fill({ color: 0x3a4250, alpha: 0.9 });
      }
    }
  }
}

/** Ruban de danger (bandes jaunes et noires) en carré autour de (x, y). */
function hazardFrame(g: Graphics, x: number, y: number, half: number): void {
  const step = 12;
  const w = 6;
  let i = 0;
  for (let d = -half; d < half; d += step) {
    const len = Math.min(step, half - d);
    const color = i++ % 2 === 0 ? PAINT : 0x111317;
    const alpha = color === PAINT ? 0.6 : 0.7;
    g.rect(x + d, y - half - w, len, w).fill({ color, alpha });
    g.rect(x + d, y + half, len, w).fill({ color, alpha });
    g.rect(x - half - w, y + d, w, len).fill({ color, alpha });
    g.rect(x + half, y + d, w, len).fill({ color, alpha });
  }
}

/** Grandes lettres peintes au sol, une par quart de la carte. */
function zoneLetters(map: GameMap): Text[] {
  const { width, height } = mapSizeUnits(map);
  return ['A', 'B', 'C', 'D'].map((letter, i) => {
    const t = new Text({
      text: letter,
      style: {
        fontFamily: 'system-ui, sans-serif',
        fontSize: 180,
        fontWeight: '900',
        fill: 0xffffff,
      },
    });
    t.anchor.set(0.5);
    t.alpha = 0.06;
    t.position.set(width * (i % 2 === 0 ? 0.3 : 0.7), height * (i < 2 ? 0.3 : 0.7));
    return t;
  });
}

/** La faille : un sol fendu et brûlé, avec un cœur incandescent. */
function drawRift(g: Graphics, lines: readonly number[][]): void {
  for (const line of lines) {
    g.poly([...line], false).stroke({
      width: 22,
      color: 0x050608,
      alpha: 0.45,
      cap: 'round',
      join: 'round',
    });
  }
  for (const line of lines) {
    g.poly([...line], false).stroke({ width: 9, color: 0x0b0a09, cap: 'round', join: 'round' });
  }
  for (const line of lines) {
    g.poly([...line], false).stroke({ width: 4, color: RIFT_COLOR, cap: 'round', join: 'round' });
  }
  const main = lines[0] ?? [];
  g.poly([...main], false).stroke({ width: 1.5, color: 0xfff1cf, cap: 'round', join: 'round' });
}

function drawWall(
  g: Graphics,
  tx: number,
  ty: number,
  ts: number,
  isWall: (tx: number, ty: number) => boolean,
): void {
  const x = tx * ts;
  const y = ty * ts;
  const south = !isWall(tx, ty + 1);
  const top = PALETTE.wallTop;
  const front = south ? WALL_FRONT : 0;
  g.rect(x, y, ts, ts - front).fill(hash(tx, ty, 7) < 0.5 ? top : shade(top, 0.04));
  // Panneaux sur le dessus, rivets aux coins.
  g.rect(x + 6, y + 6, ts - 12, ts - 12 - front).stroke({ width: 1, color: 0x000000, alpha: 0.18 });
  if (hash(tx, ty, 8) < 0.5) {
    for (const [rx, ry] of [
      [x + 9, y + 9],
      [x + ts - 9, y + 9],
    ] as const) {
      g.circle(rx, ry, 1.4).fill({ color: 0xffffff, alpha: 0.12 });
    }
  }
  if (south) {
    // Face avant : plus sombre, avec une arête claire et une base presque noire.
    g.rect(x, y + ts - front, ts, front).fill(PALETTE.wallFront);
    g.rect(x, y + ts - front, ts, 2).fill(PALETTE.wallLight);
    g.rect(x, y + ts - 2, ts, 2).fill({ color: 0x000000, alpha: 0.35 });
    if (hash(tx, ty, 9) < 0.35) {
      g.rect(x + 8 + hash(tx, ty, 11) * (ts - 20), y + ts - front + 4, 6, 3).fill({
        color: 0x000000,
        alpha: 0.25,
      });
    }
  }
  if (!isWall(tx, ty - 1)) g.rect(x, y, ts, 2).fill(PALETTE.wallLight);
  if (!isWall(tx - 1, ty))
    g.rect(x, y, 2, ts - front).fill({ color: PALETTE.wallLight, alpha: 0.6 });
  if (!isWall(tx + 1, ty)) g.rect(x + ts - 2, y, 2, ts).fill({ color: 0x000000, alpha: 0.3 });
}

function drawCrate(g: Graphics, x: number, y: number, ts: number, tx: number, ty: number): void {
  const m = 5;
  const s = ts - 2 * m;
  const base = shade(PALETTE.crate, (hash(tx, ty, 12) - 0.5) * 0.16);
  const dark = PALETTE.crateDark;
  // Ombre courte : une caisse est basse.
  g.roundRect(x + m + 4, y + m + 5, s, s, 3).fill({ color: 0x000000, alpha: 0.35 });
  g.roundRect(x + m, y + m, s, s, 3)
    .fill(base)
    .stroke({ width: 2, color: dark });
  // Planches.
  for (let i = 1; i < 3; i++) {
    g.rect(x + m + 3, y + m + (s * i) / 3, s - 6, 1.5).fill({ color: dark, alpha: 0.55 });
  }
  // Cadre et entretoise en diagonale.
  g.rect(x + m + 3, y + m + 3, s - 6, s - 6).stroke({ width: 3, color: shade(base, -0.25) });
  const flip = hash(tx, ty, 13) < 0.5;
  g.moveTo(x + m + 4, flip ? y + m + 4 : y + m + s - 4)
    .lineTo(x + m + s - 4, flip ? y + m + s - 4 : y + m + 4)
    .stroke({ width: 4, color: shade(base, -0.2) });
  // Lumière sur les arêtes du haut et de gauche.
  g.rect(x + m + 1, y + m + 1, s - 2, 2).fill({ color: PALETTE.crateLight, alpha: 0.7 });
  g.rect(x + m + 1, y + m + 1, 2, s - 2).fill({ color: PALETTE.crateLight, alpha: 0.45 });
  for (const [cx, cy] of [
    [x + m + 5, y + m + 5],
    [x + m + s - 5, y + m + 5],
    [x + m + 5, y + m + s - 5],
    [x + m + s - 5, y + m + s - 5],
  ] as const) {
    g.circle(cx, cy, 1.3).fill({ color: 0x1a120a, alpha: 0.7 });
  }
}
