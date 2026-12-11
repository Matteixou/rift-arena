// Génère la première version de shared/maps/arena.json (format JSON de Tiled) et le
// jeu de tuiles collision.png. Ensuite, la carte s'édite directement dans Tiled :
// ce script ne sert qu'à repartir d'une base propre.
//
// Usage : node scripts/gen-map.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const SIZE = 50; // tuiles
const TILE = 48; // unités par tuile
const EMPTY = 0;
const WALL = 1; // gid 1 : bloque déplacement et tirs
const CRATE = 2; // gid 2 : bloque seulement le déplacement

const grid = new Array(SIZE * SIZE).fill(EMPTY);
const last = SIZE - 1;

/** Pose une tuile et ses 7 symétriques : la carte est équitable pour les 8 apparitions. */
function put(x, y, tile) {
  const points = [
    [x, y],
    [last - x, y],
    [x, last - y],
    [last - x, last - y],
  ];
  for (const [a, b] of points) {
    grid[b * SIZE + a] = tile;
    grid[a * SIZE + b] = tile;
  }
}

function hline(x0, x1, y, tile) {
  for (let x = x0; x <= x1; x++) put(x, y, tile);
}

function vline(x, y0, y1, tile) {
  for (let y = y0; y <= y1; y++) put(x, y, tile);
}

// Bordure.
for (let i = 0; i < SIZE; i++) put(i, 0, WALL);

// Murs : bunkers d'angle, couverts de bord, anneau intérieur, piliers du centre.
hline(7, 11, 7, WALL);
vline(7, 7, 11, WALL);
hline(18, 21, 6, WALL);
hline(14, 16, 14, WALL);
vline(14, 14, 16, WALL);
vline(11, 17, 20, WALL);
hline(21, 22, 21, WALL);
hline(21, 22, 22, WALL);

// Caisses : couvert bas qui laisse passer les tirs.
hline(3, 4, 12, CRATE);
put(10, 15, CRATE);
put(10, 16, CRATE);
put(13, 9, CRATE);
put(19, 18, CRATE);
put(24, 16, CRATE);
put(24, 11, CRATE);
put(4, 24, CRATE);

// 8 points d'apparition sur les bords (coordonnées en unités, au centre d'une tuile
// ou à la jonction de deux tuiles).
const mid = (SIZE * TILE) / 2;
const near = 2 * TILE + TILE / 2;
const far = SIZE * TILE - near;
const spawns = [
  [near, near],
  [mid, near],
  [far, near],
  [far, mid],
  [far, far],
  [mid, far],
  [near, far],
  [near, mid],
];

// Contrôles : apparitions libres et carte d'un seul tenant.
const tileAt = (x, y) => grid[y * SIZE + x];
for (const [sx, sy] of spawns) {
  for (const [dx, dy] of [
    [-14, -14],
    [13, -14],
    [-14, 13],
    [13, 13],
  ]) {
    const tx = Math.floor((sx + dx) / TILE);
    const ty = Math.floor((sy + dy) / TILE);
    if (tileAt(tx, ty) !== EMPTY) throw new Error(`apparition bloquée en ${sx},${sy}`);
  }
}
const seen = new Set();
const start = [Math.floor(near / TILE), Math.floor(near / TILE)];
const stack = [start];
while (stack.length > 0) {
  const [x, y] = stack.pop();
  const key = y * SIZE + x;
  if (seen.has(key) || tileAt(x, y) !== EMPTY) continue;
  seen.add(key);
  stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
}
const walkable = grid.filter((t) => t === EMPTY).length;
if (seen.size !== walkable) {
  throw new Error(`zones isolées : ${walkable - seen.size} tuiles inaccessibles`);
}

// Aperçu ASCII pour relire la carte dans le terminal.
for (let y = 0; y < SIZE; y++) {
  let row = '';
  for (let x = 0; x < SIZE; x++) {
    const t = tileAt(x, y);
    row += t === WALL ? '#' : t === CRATE ? '+' : '.';
  }
  console.log(row);
}

// JSON Tiled, avec une ligne par rangée de tuiles pour des diffs lisibles.
const rows = [];
for (let y = 0; y < SIZE; y++) rows.push('        ' + grid.slice(y * SIZE, (y + 1) * SIZE).join(','));
const objects = spawns.map(([x, y], i) => ({
  id: i + 1,
  name: `spawn-${i + 1}`,
  type: 'spawn',
  x,
  y,
  width: 0,
  height: 0,
  rotation: 0,
  point: true,
  visible: true,
}));

const head = {
  type: 'map',
  version: '1.10',
  tiledversion: '1.11.2',
  orientation: 'orthogonal',
  renderorder: 'right-down',
  width: SIZE,
  height: SIZE,
  tilewidth: TILE,
  tileheight: TILE,
  infinite: false,
  nextlayerid: 3,
  nextobjectid: spawns.length + 1,
  properties: [
    { name: 'id', type: 'string', value: 'arena' },
    { name: 'name', type: 'string', value: 'Arène' },
  ],
  tilesets: [
    {
      firstgid: 1,
      name: 'collision',
      image: 'collision.png',
      imagewidth: 2 * TILE,
      imageheight: TILE,
      tilewidth: TILE,
      tileheight: TILE,
      tilecount: 2,
      columns: 2,
      margin: 0,
      spacing: 0,
      tiles: [
        { id: 0, type: 'wall' },
        { id: 1, type: 'crate' },
      ],
    },
  ],
};

const tileLayer = {
  id: 1,
  name: 'collision',
  type: 'tilelayer',
  x: 0,
  y: 0,
  width: SIZE,
  height: SIZE,
  opacity: 1,
  visible: true,
};
const spawnLayer = {
  id: 2,
  name: 'spawns',
  type: 'objectgroup',
  draworder: 'topdown',
  x: 0,
  y: 0,
  opacity: 1,
  visible: true,
  objects,
};

const indent = (value, spaces) =>
  JSON.stringify(value, null, 2).replace(/\n/g, '\n' + ' '.repeat(spaces));
const tileLayerJson = indent(tileLayer, 4).replace(/\n {4}\}$/, '');
const json =
  JSON.stringify(head, null, 2).replace(/\n\}$/, '') +
  ',\n  "layers": [\n    ' +
  tileLayerJson +
  ',\n      "data": [\n' +
  rows.join(',\n') +
  '\n      ]\n    },\n    ' +
  indent(spawnLayer, 4) +
  '\n  ]\n}\n';
JSON.parse(json); // garde-fou : le fichier produit doit rester du JSON valide

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'maps');
writeFileSync(join(outDir, 'arena.json'), json);
writeFileSync(join(outDir, 'collision.png'), png(2 * TILE, TILE, (x) =>
  x < TILE ? [59, 66, 82] : [160, 114, 60],
));
console.log(`\narena.json écrit : ${walkable} tuiles libres, ${spawns.length} apparitions.`);

/** Encodeur PNG minimal (RVB 8 bits, sans filtre) pour le jeu de tuiles de Tiled. */
function png(width, height, colorAt) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      const edge = x % TILE === 0 || y === 0 || x % TILE === TILE - 1 || y === height - 1;
      const [r, g, b] = colorAt(x).map((c) => (edge ? Math.max(0, c - 30) : c));
      raw.set([r, g, b], row + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
