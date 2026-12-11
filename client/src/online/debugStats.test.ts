import { describe, expect, it } from 'vitest';
import {
  describeRewind,
  formatKilobytes,
  formatMicros,
  RateMeter,
  renderDelayMs,
} from './debugStats';

describe('RateMeter', () => {
  it('rend les débits par seconde sur la dernière fenêtre', () => {
    const m = new RateMeter(1000);
    expect(m.sample(0, [0, 0])).toEqual([0, 0]);
    expect(m.sample(500, [15, 3000])).toEqual([30, 6000]);
    expect(m.sample(1000, [30, 6000])).toEqual([30, 6000]);
    // Le débit double : la fenêtre d'une seconde oublie l'ancien rythme.
    m.sample(1500, [60, 12000]);
    expect(m.sample(2000, [90, 18000])).toEqual([60, 12000]);
  });

  it('ne divise pas par zéro', () => {
    const m = new RateMeter();
    m.sample(10, [5]);
    expect(m.sample(10, [7])).toEqual([0]);
  });
});

describe('mise en forme', () => {
  it('écrit les nombres à la française', () => {
    expect(formatKilobytes(3788.8)).toBe('3,7 Ko/s');
    expect(formatMicros(3414)).toBe('3,4 ms');
    expect(formatMicros(21)).toBe('21 µs');
  });

  it('calcule le retard d’affichage', () => {
    expect(renderDelayMs(100, 97, 30)).toBeCloseTo(100);
    expect(renderDelayMs(100, 101, 30)).toBe(0);
    expect(renderDelayMs(null, 97, 30)).toBeNull();
    expect(renderDelayMs(100, null, 30)).toBeNull();
  });

  it('décrit le rembobinage et son plafond', () => {
    expect(describeRewind(133.4, 200, true)).toBe('133 ms (plafond 200 ms)');
    expect(describeRewind(287.6, 200, true)).toBe('288 ms, borné à 200 ms');
    expect(describeRewind(-5, 200, true)).toBe('0 ms (plafond 200 ms)');
    expect(describeRewind(null, 200, true)).toBe('…');
    expect(describeRewind(120, 200, false)).toBe('coupée : tirs jugés au présent');
  });
});
