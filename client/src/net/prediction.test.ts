import { describe, expect, it } from 'vitest';
import { Button, move } from '../game/movement';
import { moveParams, RULES } from '../game/rules';
import { asciiMap } from '../game/testMap';
import { Predictor } from './prediction';
import type { InputMessage } from './protocol';

const map = asciiMap(
  '############',
  '#S.........#',
  '#...+......#',
  '#..........#',
  '############',
);
const params = moveParams(RULES);
const spawn = { x: 720, y: 720 };

/**
 * Faux serveur : applique les inputs reçus, 2 par tick, avec le même code de
 * déplacement, et rend un snapshot qui arrive au client `delay` ticks plus tard.
 */
function play(opts: { delayTicks: number; ticks: number; dropSeq?: number }) {
  const predictor = new Predictor(map, params);
  predictor.reconcile(spawn.x, spawn.y, 0, true);
  const server = { ...spawn, lastSeq: 0 };
  const inFlight: InputMessage[] = [];
  const snapshots: { at: number; x: number; y: number; lastSeq: number }[] = [];
  const pattern = [Button.Right, Button.Right | Button.Down, Button.Up, Button.Left, Button.Down];
  for (let tick = 0; tick < opts.ticks; tick++) {
    for (let i = 0; i < 2; i++) {
      const buttons = pattern[Math.floor(tick / 15) % pattern.length] ?? 0;
      inFlight.push(predictor.next(buttons, 0, 0));
    }
    for (const input of inFlight.splice(0, 2)) {
      if (input.seq !== opts.dropSeq)
        ({ x: server.x, y: server.y } = move(map, params, server.x, server.y, input.buttons));
      server.lastSeq = input.seq;
    }
    snapshots.push({ at: tick + opts.delayTicks, ...server });
    for (const s of snapshots.filter((s) => s.at === tick)) {
      predictor.reconcile(s.x, s.y, s.lastSeq, true);
    }
  }
  return predictor;
}

describe('Predictor', () => {
  it('ne corrige jamais une prédiction juste, même avec de la latence et des murs', () => {
    for (const delayTicks of [0, 3, 9]) {
      const p = play({ delayTicks, ticks: 300 });
      expect(p.corrections).toBe(0);
      expect(p.pendingCount).toBeLessThanOrEqual(2 * (delayTicks + 1));
    }
  });

  it('corrige quand le serveur n’a pas appliqué un input', () => {
    const p = play({ delayTicks: 3, ticks: 60, dropSeq: 10 });
    expect(p.corrections).toBe(1);
  });

  it('applique chaque input tout de suite', () => {
    const p = new Predictor(map, params);
    p.reconcile(spawn.x, spawn.y, 0, true);
    const input = p.next(Button.Right, 123, 1);
    expect(input).toEqual({
      seq: 1,
      buttons: Button.Right,
      angle: 123,
      weapon: 1,
      viewTick: 0,
      viewFrac: 0,
    });
    expect(p.x).toBe(spawn.x + params.step);
    expect(p.prevX).toBe(spawn.x);
  });

  it('ne prédit rien mort, et repart du point d’apparition sans traînée', () => {
    const p = new Predictor(map, params);
    p.reconcile(spawn.x, spawn.y, 0, false);
    p.next(Button.Right, 0, 0);
    expect(p.x).toBe(spawn.x);
    // Réapparition loin : la position saute, le pas précédent aussi.
    p.next(Button.Down, 0, 0);
    p.reconcile(1680, 1200, 1, true);
    expect(p.x).toBe(1680);
    expect(p.y).toBe(1200 + params.step); // l'input 2 est rejoué
    expect(p.prevY).toBe(p.y); // pas de traînée depuis le lieu de la mort
    expect(p.corrections).toBe(0);
  });

  it('désactivée, affiche la position du serveur', () => {
    const p = new Predictor(map, params);
    p.enabled = false;
    p.reconcile(spawn.x, spawn.y, 0, true);
    p.next(Button.Right, 0, 0);
    expect(p.x).toBe(spawn.x);
    p.reconcile(spawn.x + 40, spawn.y, 1, true);
    expect(p.x).toBe(spawn.x + 40);
    // Sans prédiction, suivre le serveur n'est pas une correction.
    expect(p.corrections).toBe(0);
    expect(p.lastCorrection).toBe(0);
  });

  it('donne l’instant vu et mesure le rembobinage demandé', () => {
    const p = new Predictor(map, params);
    expect(p.next(0, 0, 0, 100.5)).toMatchObject({ viewTick: 100, viewFrac: 128 });
    expect(p.next(0, 0, 0, 101.999)).toMatchObject({ viewTick: 101, viewFrac: 255 });
    expect(p.next(0, 0, 0, 0.7)).toMatchObject({ viewTick: 0, viewFrac: 0 });
    expect(p.rewindTicks).toBeNull();
    // Inputs 1 et 2 appliqués pendant le tick 106 → 107 : 107 - 1 - 101,99…
    p.reconcile(spawn.x, spawn.y, 2, true, 107);
    expect(p.rewindTicks).toBeCloseTo(4 + 1 / 256, 9);
    // Rien de nouveau appliqué : la mesure ne bouge pas.
    p.reconcile(spawn.x, spawn.y, 2, true, 108);
    expect(p.rewindTicks).toBeCloseTo(4 + 1 / 256, 9);
    // L'input 3 ne demandait pas de compensation.
    p.reconcile(spawn.x, spawn.y, 3, true, 109);
    expect(p.rewindTicks).toBeNull();
  });

  it('borne les inputs en attente', () => {
    const p = new Predictor(map, params);
    for (let i = 0; i < 500; i++) p.next(0, 0, 0);
    expect(p.pendingCount).toBe(120);
  });
});
