import { describe, expect, it } from 'vitest';
import { angleToRadians, radiansToAngle } from './angle';
import { moveParams, RULES } from './rules';

describe('moveParams', () => {
  it('dérive les mêmes valeurs entières que le serveur', () => {
    expect(moveParams(RULES)).toEqual({ step: 40, diag: 28, half: 140 });
  });

  it('refuse une vitesse qui ne tombe pas sur un dixième d’unité', () => {
    const rules = { ...RULES, player: { ...RULES.player, speed: 250 } };
    expect(() => moveParams(rules)).toThrow(/règles/);
  });
});

describe('angles du protocole', () => {
  it('convertit dans les deux sens comme le serveur', () => {
    expect(angleToRadians(16384)).toBeCloseTo(Math.PI / 2, 12);
    expect(radiansToAngle(Math.PI)).toBe(32768);
    expect(radiansToAngle(-Math.PI / 2)).toBe(49152);
    expect(radiansToAngle(2 * Math.PI)).toBe(0);
    for (const a of [0, 1, 12345, 65535]) expect(radiansToAngle(angleToRadians(a))).toBe(a);
  });
});
