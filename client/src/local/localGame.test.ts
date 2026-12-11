import { describe, expect, it } from 'vitest';
import { Button } from '../game/movement';
import { moveParams, RULES } from '../game/rules';
import { asciiMap } from '../game/testMap';
import { cameraOffset } from '../render/camera';
import { LocalGame, TRACER_LIFETIME } from './localGame';

const map = asciiMap(
  '####################',
  '#S.................#',
  '#..................#',
  '####################',
);
const params = moveParams(RULES);

function game() {
  return new LocalGame(map, RULES, params, () => 0.5);
}

describe('LocalGame', () => {
  it('simule 60 inputs par seconde, quel que soit le nombre d’images', () => {
    for (const fps of [30, 60, 144]) {
      const g = game();
      for (let i = 0; i < fps; i++)
        g.update(1000 / fps, () => ({ buttons: 0, angle: 0, weapon: 0 }));
      expect(Math.abs(g.inputs - RULES.inputRate)).toBeLessThanOrEqual(1);
    }
  });

  it('déplace le joueur avec le vrai code de déplacement', () => {
    const g = game();
    const startX = g.x;
    g.update(1000, () => ({ buttons: Button.Right, angle: 0, weapon: 0 }));
    expect(g.x).toBe(startX + g.inputs * params.step);
    expect(g.prevX).toBe(g.x - params.step);
    expect(g.alpha).toBeGreaterThanOrEqual(0);
    expect(g.alpha).toBeLessThan(1);
  });

  it('ne rattrape pas plus de 250 ms après une pause', () => {
    const g = game();
    g.update(5000, () => ({ buttons: 0, angle: 0, weapon: 0 }));
    expect(g.inputs).toBe(15);
  });

  it('dessine une traînée par plomb, à la cadence de l’arme', () => {
    const g = game();
    let fired = 0;
    for (let frame = 0; frame < 60; frame++) {
      const before = g.tracers.length;
      g.update(1000 / 60, () => ({ buttons: Button.Fire, angle: 0, weapon: 1 }));
      fired += Math.max(0, g.tracers.length - before);
    }
    expect(g.weapon).toBe(1);
    // Fusil d'assaut : 8 tirs/s ; les traînées ne vivent que 0,12 s.
    expect(fired).toBeGreaterThanOrEqual(7);
    expect(fired).toBeLessThanOrEqual(9);
    expect(g.tracers.length).toBeGreaterThan(0);
    expect(g.tracers.every((t) => t.age <= TRACER_LIFETIME)).toBe(true);
    // La traînée s'arrête sur le mur de droite (x = 912).
    expect(g.tracers.at(-1)?.length).toBeCloseTo(
      Math.min(912 - g.x / 10, RULES.weapons[1]?.range ?? 0),
      6,
    );

    const shotgun = game();
    shotgun.update(20, () => ({ buttons: Button.Fire, angle: 0, weapon: 2 }));
    expect(shotgun.tracers).toHaveLength(6);
  });

  it('demande de relâcher la gâchette avec une arme semi-automatique', () => {
    const g = game();
    let shots = 0;
    g.update(17, () => ({ buttons: Button.Fire, angle: 0, weapon: 0 }));
    shots += g.tracers.length;
    g.update(900, () => ({ buttons: Button.Fire, angle: 0, weapon: 0 }));
    expect(shots).toBe(1);
    expect(g.tracers).toHaveLength(0);
  });
});

describe('cameraOffset', () => {
  it('suit le joueur sans montrer l’extérieur de la carte', () => {
    expect(cameraOffset(1200, 800, 2400)).toBe(-800);
    expect(cameraOffset(100, 800, 2400)).toBe(0);
    expect(cameraOffset(2350, 800, 2400)).toBe(-1600);
    expect(cameraOffset(500, 3000, 2400)).toBe(300);
  });
});
