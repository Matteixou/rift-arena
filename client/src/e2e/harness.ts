/**
 * Outils des tests de bout en bout : un client de jeu sans rendu (le vrai code
 * du client), une boucle qui fait tourner plusieurs clients, et un pilote qui
 * poursuit une cible et lui tire dessus. Utilisés par le test Vitest
 * (src/e2e/online.test.ts) et par le test Playwright (playwright/), qui y
 * prend un adversaire.
 *
 * Les imports JSON portent « with { type: 'json' } » : Playwright charge ce
 * fichier avec Node, qui l'exige ; Vite l'accepte aussi.
 */
import arena from '@shared/maps/arena.json' with { type: 'json' };
import { radiansToAngle } from '../game/angle';
import { blocksMove, parseTiledMap } from '../game/map';
import { Button } from '../game/movement';
import { raycastWalls } from '../game/raycast';
import { FIXED_SCALE, moveParams, RULES } from '../game/rules';
import { encodeJoin, EventKind, Flag } from '../net/protocol';
import { GameSocket, type LinkConditions } from '../net/socket';
import { OnlineGame } from '../online/onlineGame';

const map = parseTiledMap(arena);
const params = moveParams(RULES);
const RIFLE = 1;

export class Client {
  readonly socket: GameSocket;
  readonly game: OnlineGame;
  closed: number | null = null;
  input = { buttons: 0, angle: 0, weapon: 0 };
  /** Tirs du joueur et impacts qu'il a portés, d'après les snapshots. */
  shots = 0;
  hits = 0;
  /** Rembobinages demandés, en ms, relevés à chaque image. */
  readonly rewinds: number[] = [];
  /** Jeton de reprise : celui donné au départ, puis celui du dernier Welcome. */
  token: Uint8Array | undefined;

  constructor(url: string, name: string, conditions: LinkConditions, token?: Uint8Array) {
    this.token = token;
    this.socket = new GameSocket(url);
    this.socket.conditions = conditions;
    this.game = new OnlineGame(map, RULES, params, (b) => {
      this.socket.send(b);
    });
    this.socket.onOpen = () => {
      this.socket.send(encodeJoin(name, this.token));
    };
    this.socket.onMessage = (m) => {
      if (m.type === 'welcome') this.token = m.token;
      this.game.handle(m);
      if (m.type !== 'snapshot') return;
      for (const e of m.events) {
        if (e.actor !== this.game.selfId) continue;
        if (e.kind === EventKind.Shot) this.shots++;
        if (e.kind === EventKind.Hit) this.hits++;
      }
    };
    this.socket.onClose = (code) => {
      this.closed = code;
    };
  }
}

/** Fait tourner les clients à ~60 images par seconde jusqu'à ce que done() soit vrai. */
export async function play(
  clients: Client[],
  timeoutMs: number,
  frame: () => boolean,
): Promise<void> {
  const start = performance.now();
  let last = start;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 16));
    const now = performance.now();
    for (const c of clients) {
      c.game.update(now - last, () => c.input);
      if (c.closed !== null) throw new Error(`connexion fermée : ${c.closed}`);
      const r = c.game.predictor.rewindTicks;
      if (r !== null) c.rewinds.push((r * 1000) / RULES.tickRate);
    }
    last = now;
    if (frame()) return;
    if (now - start > timeoutMs) throw new Error('délai dépassé');
  }
}

/** Chemin de tuiles (centres, en dixièmes) de a vers b, en largeur d'abord. */
function path(ax: number, ay: number, bx: number, by: number): { x: number; y: number }[] {
  const ts = map.tileSize;
  const key = (x: number, y: number) => y * map.width + x;
  const start = key(Math.floor(ax / ts), Math.floor(ay / ts));
  const goal = key(Math.floor(bx / ts), Math.floor(by / ts));
  const from = new Map<number, number>([[start, start]]);
  const queue = [start];
  while (queue.length > 0) {
    const k = queue.shift() ?? start;
    if (k === goal) break;
    const x = k % map.width;
    const y = Math.floor(k / map.width);
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      const nk = key(nx, ny);
      if (!from.has(nk) && !blocksMove(map, nx, ny)) {
        from.set(nk, k);
        queue.push(nk);
      }
    }
  }
  const out: { x: number; y: number }[] = [];
  for (let k = goal; k !== start; k = from.get(k) ?? start) {
    out.unshift({ x: (k % map.width) * ts + ts / 2, y: Math.floor(k / map.width) * ts + ts / 2 });
  }
  return out;
}

/**
 * Pilote d'un client : va vers la cible par le plus court chemin et, dès qu'il
 * la voit à portée, s'arrête et tire au fusil d'assaut sur sa position
 * affichée (si fire). Rend une fonction à appeler à chaque image ; elle dit si
 * la cible est en vue et à portée.
 */
export function chaser(
  c: Client,
): (targetId: number | null, range: number, fire?: boolean) => boolean {
  let route: { x: number; y: number }[] = [];
  let frames = 0;
  return (targetId, range, fire = true) => {
    const p = c.game.predictor;
    const target = c.game.remotePlayers().find((r) => r.id === targetId);
    c.input = { buttons: 0, angle: c.input.angle, weapon: RIFLE };
    if (!target || (target.flags & Flag.Dead) !== 0) return false;
    const dx = target.x - p.x;
    const dy = target.y - p.y;
    const dist = Math.hypot(dx, dy) / FIXED_SCALE;
    const clear =
      raycastWalls(
        map,
        p.x / FIXED_SCALE,
        p.y / FIXED_SCALE,
        dx / (dist * FIXED_SCALE),
        dy / (dist * FIXED_SCALE),
        dist,
      ) >=
      dist - 1;
    if (clear && dist < range) {
      const angle = radiansToAngle(Math.atan2(dy, dx));
      c.input = { buttons: fire ? Button.Fire : 0, angle, weapon: RIFLE };
      return true;
    }
    if (frames++ % 15 === 0) route = path(p.x, p.y, target.x, target.y);
    const next = route[0];
    if (next && Math.abs(next.x - p.x) <= 20 && Math.abs(next.y - p.y) <= 20) route.shift();
    const w = route[0];
    if (w) {
      let b = 0;
      if (w.x - p.x > 20) b |= Button.Right;
      if (w.x - p.x < -20) b |= Button.Left;
      if (w.y - p.y > 20) b |= Button.Down;
      if (w.y - p.y < -20) b |= Button.Up;
      c.input = { buttons: b, angle: c.input.angle, weapon: RIFLE };
    }
    return false;
  };
}

/**
 * Ferme les connexions et laisse au serveur le temps de les compter parties :
 * il n'en accepte que 3 par adresse IP, et le test suivant en ouvre deux.
 */
export async function closeAll(clients: Client[]): Promise<void> {
  for (const c of clients) c.socket.close();
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? NaN;
}
