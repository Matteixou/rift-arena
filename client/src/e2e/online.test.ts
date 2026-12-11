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
import { describe, expect, it } from 'vitest';
import { Button } from '../game/movement';
import { RULES } from '../game/rules';
import { createRoom, roomSocketUrl } from '../net/api';
import { PERFECT_LINK } from '../net/socket';
import { chaser, Client, closeAll, median, play } from './harness';

const server = process.env.RIFT_E2E_SERVER;
const measure = process.env.RIFT_E2E_MEASURE === '1';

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

  it('un joueur coupé reprend sa place avec son jeton', async () => {
    const base = server ?? '';
    const code = await createRoom(base);
    const url = roomSocketUrl(base, code);
    const alice = new Client(url, 'Alice', PERFECT_LINK);
    const bruno = new Client(url, 'Bruno', PERFECT_LINK);
    await play([alice, bruno], 5000, () => alice.game.alive && bruno.game.alive);

    // Alice tire une balle de pistolet : son chargeur passe à 11.
    alice.input = { buttons: Button.Fire, angle: 0, weapon: 0 };
    await play([alice, bruno], 5000, () => alice.game.latest?.ammo === 11);
    alice.input = { buttons: 0, angle: 0, weapon: 0 };
    const id = alice.game.selfId;
    const token = alice.token;
    expect(token).toHaveLength(16);

    // Sa connexion est abandonnée sans au revoir, comme une coupure.
    alice.socket.abandon();
    let back = new Client(url, 'Alice', PERFECT_LINK, token);
    // Le serveur peut compter l'ancienne connexion un instant (3 par adresse).
    for (let tries = 0; ; tries++) {
      try {
        await play([back, bruno], 5000, () => back.game.latest !== null);
        break;
      } catch (err) {
        if (back.closed !== 4029 || tries >= 5) throw err;
        await new Promise((resolve) => setTimeout(resolve, 300));
        back = new Client(url, 'Alice', PERFECT_LINK, token);
      }
    }

    // Même place : même identifiant, même chargeur, et une seule Alice.
    expect(back.game.selfId).toBe(id);
    expect(back.game.latest?.ammo).toBe(11);
    expect(bruno.game.scores.filter((s) => s.name.startsWith('Alice'))).toHaveLength(1);
    await closeAll([back, bruno]);
  }, 30_000);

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

  it.skipIf(!measure)(
    'mesure : inputs appliqués par tick, envoyés un par un ou par deux',
    async () => {
      const base = server ?? '';
      // Gigue de 10 ms : les messages arrivent tantôt avant, tantôt après un tick.
      const link = { latency: 0, jitter: 10, loss: 0 };
      const measureMode = async (perMessage: 1 | 2) => {
        const url = roomSocketUrl(base, await createRoom(base));
        const alice = new Client(url, 'Alice', link);
        alice.game.inputsPerMessage = perMessage;
        const seen = new Map<number, number>(); // tick → dernier input appliqué
        const handle = alice.socket.onMessage;
        alice.socket.onMessage = (m) => {
          if (m.type === 'snapshot') seen.set(m.tick, m.lastSeq);
          handle(m);
        };
        await play([alice], 5000, () => alice.game.alive);
        seen.clear();
        const start = performance.now();
        await play([alice], 25_000, () => performance.now() - start > 20_000);
        await closeAll([alice]);
        // Inputs appliqués à chaque tick, sur les ticks consécutifs reçus.
        const counts = [0, 0, 0, 0, 0];
        for (const [tick, seq] of seen) {
          const before = seen.get(tick - 1);
          if (before === undefined) continue;
          const i = Math.min(seq - before, 4);
          counts[i] = (counts[i] ?? 0) + 1;
        }
        const total = counts.reduce((a, b) => a + b, 0);
        return counts.map((n) => Math.round((1000 * n) / total) / 10);
      };
      const one = await measureMode(1);
      const two = await measureMode(2);
      console.info(
        `Inputs appliqués par tick (% des ticks : 0 / 1 / 2 / 3 / 4+), gigue 10 ms :\n` +
          `  un par message   ${one.join(' / ')}\n  deux par message ${two.join(' / ')}`,
      );
      expect(one[2]).toBeGreaterThan(0);
      expect(two[2]).toBeGreaterThan(0);
    },
    90_000,
  );
});
