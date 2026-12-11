/**
 * Test de bout en bout : deux clients (le vrai code du client, sans rendu)
 * jouent contre un vrai serveur. Ignoré sauf si RIFT_E2E_SERVER donne son
 * adresse :
 *
 *   RIFT_E2E_SERVER=http://localhost:8080 pnpm exec vitest run src/e2e --silent=false
 *
 * La mesure du taux de touche sur une cible mobile (environ 1 min, résultat
 * bruité d'une partie à l'autre) ne tourne qu'avec RIFT_E2E_MEASURE=1.
 */
import arena from '@shared/maps/arena.json';
import { describe, expect, it } from 'vitest';
import { radiansToAngle } from '../game/angle';
import { blocksMove, parseTiledMap } from '../game/map';
import { Button } from '../game/movement';
import { raycastWalls } from '../game/raycast';
import { FIXED_SCALE, moveParams, RULES } from '../game/rules';
import { createRoom, roomSocketUrl } from '../net/api';
import { encodeJoin, EventKind, Flag } from '../net/protocol';
import { GameSocket, type LinkConditions, PERFECT_LINK } from '../net/socket';
import { OnlineGame } from '../online/onlineGame';

const server = process.env.RIFT_E2E_SERVER;
const measure = process.env.RIFT_E2E_MEASURE === '1';
const map = parseTiledMap(arena);
const params = moveParams(RULES);
const RIFLE = 1;

class Client {
  readonly socket: GameSocket;
  readonly game: OnlineGame;
  closed: number | null = null;
  input = { buttons: 0, angle: 0, weapon: 0 };
  /** Tirs du joueur et impacts qu'il a portés, d'après les snapshots. */
  shots = 0;
  hits = 0;
  /** Rembobinages demandés, en ms, relevés à chaque image. */
  readonly rewinds: number[] = [];

  constructor(url: string, name: string, conditions: LinkConditions) {
    this.socket = new GameSocket(url);
    this.socket.conditions = conditions;
    this.game = new OnlineGame(map, RULES, params, (b) => {
      this.socket.send(b);
    });
    this.socket.onOpen = () => {
      this.socket.send(encodeJoin(name));
    };
    this.socket.onMessage = (m) => {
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
async function play(clients: Client[], timeoutMs: number, frame: () => boolean): Promise<void> {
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
function chaser(c: Client): (targetId: number | null, range: number, fire?: boolean) => boolean {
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
async function closeAll(clients: Client[]): Promise<void> {
  for (const c of clients) c.socket.close();
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? NaN;
}

describe.skipIf(!server)('partie en ligne contre un vrai serveur', () => {
  it('un joueur à 150 ms de latence en élimine un autre, sans correction de sa prédiction', async () => {
    const base = server ?? '';
    const code = await createRoom(base);
    const url = roomSocketUrl(base, code);
    const alice = new Client(url, 'Alice', { latency: 150, jitter: 0, loss: 0.02 });
    const bruno = new Client(url, 'Bruno', PERFECT_LINK);

    // Les deux joueurs sont en jeu.
    await play([alice, bruno], 5000, () => alice.game.alive && bruno.game.alive);
    const brunoId = bruno.game.selfId;
    expect(alice.game.selfId).not.toBe(brunoId);

    // Alice va vers Bruno et tire dès qu'elle le voit ; Bruno ne bouge pas.
    let brunoDied = false;
    let brunoRespawned = false;
    const chase = chaser(alice);
    await play([alice, bruno], 45_000, () => {
      chase(brunoId, 600);
      if (bruno.game.deadFor !== null) brunoDied = true;
      if (brunoDied && bruno.game.alive) brunoRespawned = true;
      return brunoRespawned;
    });

    const aliceScore = alice.game.scores.find((s) => s.id === alice.game.selfId);
    const brunoScore = bruno.game.scores.find((s) => s.id === brunoId);
    expect(aliceScore?.kills).toBeGreaterThanOrEqual(1);
    expect(brunoScore?.deaths).toBeGreaterThanOrEqual(1);
    expect(bruno.game.killerName).toBeNull(); // remis à zéro à la réapparition
    expect(alice.game.inputsSent).toBeGreaterThan(100);
    expect(alice.game.predictor.corrections).toBe(0);
    // DelayLine livre chaque message jusqu'à 1 ms en avance (tolérance des
    // minuteurs), soit 2 ms sur un aller-retour : 149 ms vus sur la CI GitHub.
    expect(alice.game.ping).toBeGreaterThanOrEqual(150 - 2);

    // Rembobinage demandé : retard d'interpolation (100 ms), plus la latence.
    const fast = median(bruno.rewinds);
    const slow = median(alice.rewinds);
    console.info(
      `Rembobinage demandé (médiane) : ${Math.round(fast)} ms sans latence ajoutée, ` +
        `${Math.round(slow)} ms à +150 ms (plafond serveur ${RULES.maxRewind * 1000} ms)`,
    );
    // Le serveur compte en ticks : selon le moment où l'input arrive dans le
    // tick, la mesure peut tomber jusqu'à un tick sous les 100 ms (92 ms vus
    // sur la CI GitHub).
    expect(fast).toBeGreaterThanOrEqual(100 - 1000 / RULES.tickRate);
    expect(fast).toBeLessThan(200);
    expect(slow - fast).toBeGreaterThan(100);
    await closeAll([alice, bruno]);
  }, 60_000);

  it.skipIf(!measure)(
    'mesure : balles qui touchent une cible mobile, avec et sans compensation',
    async () => {
      const base = server ?? '';
      const url = roomSocketUrl(base, await createRoom(base));
      const alice = new Client(url, 'Alice', { latency: 150, jitter: 0, loss: 0 });
      const bruno = new Client(url, 'Bruno', PERFECT_LINK);
      await play([alice, bruno], 5000, () => alice.game.alive && bruno.game.alive);
      const aliceId = alice.game.selfId;
      const brunoId = bruno.game.selfId;

      // Bruno fait des allers-retours de 0,4 s en travers de la ligne de tir ;
      // Alice tire 50 balles sur sa position affichée, compensation coupée puis
      // activée. Après chaque élimination, ils se cherchent l'un l'autre.
      const chase = chaser(alice);
      const flee = chaser(bruno);
      const fire = async (compensated: boolean) => {
        alice.game.lagCompensation = compensated;
        const shots = alice.shots;
        const hits = alice.hits;
        const start = performance.now();
        await play([alice, bruno], 60_000, () => {
          chase(brunoId, 450);
          if (flee(aliceId, 400, false)) {
            const me = bruno.game.predictor;
            const foe = bruno.game.remotePlayers().find((r) => r.id === aliceId);
            const flip = Math.floor((performance.now() - start) / 400) % 2 === 0;
            let b = 0;
            if (foe && Math.abs(foe.x - me.x) >= Math.abs(foe.y - me.y)) {
              b = flip ? Button.Up : Button.Down;
            } else if (foe) {
              b = flip ? Button.Left : Button.Right;
            }
            bruno.input = { buttons: b, angle: 0, weapon: 0 };
          }
          return alice.shots - shots >= 50;
        });
        return { shots: alice.shots - shots, hits: alice.hits - hits };
      };
      const off = await fire(false);
      const on = await fire(true);
      console.info(
        `Cible mobile à +150 ms : ${on.hits}/${on.shots} balles touchent avec compensation, ` +
          `${off.hits}/${off.shots} sans (rembobinage médian ${Math.round(median(alice.rewinds))} ms)`,
      );
      // Une mesure, pas un critère : 50 balles par réglage laissent trop de bruit
      // pour comparer deux parties (voir docs/netcode.md).
      expect(on.shots + off.shots).toBeGreaterThanOrEqual(100);
      await closeAll([alice, bruno]);
    },
    150_000,
  );
});
