import { describe, expect, it } from 'vitest';
import { cameraOffset, LOOK_MAX, lookOffset, VIEW_HEIGHT, VIEW_WIDTH, viewZoom } from './camera';

describe('viewZoom', () => {
  it('montre à peu près la même surface de jeu sur tous les écrans', () => {
    for (const [w, h] of [
      [1280, 720],
      [1920, 1080],
      [1366, 768],
      [2560, 1080],
    ] as const) {
      const z = viewZoom(w, h);
      const shown = Math.min(w / z / VIEW_WIDTH, h / z / VIEW_HEIGHT);
      expect(shown).toBeGreaterThan(0.97);
      expect(shown).toBeLessThan(1.03);
    }
  });

  it('donne un nombre entier de pixels physiques par tuile', () => {
    for (const dpr of [1, 1.25, 1.5, 2]) {
      for (const [w, h] of [
        [1280, 720],
        [1440, 900],
        [960, 540],
      ] as const) {
        const tile = 48 * viewZoom(w, h, dpr) * dpr;
        expect(Math.abs(tile - Math.round(tile))).toBeLessThan(1e-9);
      }
    }
  });

  it('reste borné sur les très petits et très grands écrans', () => {
    expect(viewZoom(320, 200)).toBeGreaterThanOrEqual(0.69);
    expect(viewZoom(7680, 4320)).toBeLessThanOrEqual(2.5);
  });
});

describe('cameraOffset avec zoom', () => {
  it('centre la cible quand la carte dépasse de l’écran', () => {
    const z = 1.5;
    const o = cameraOffset(1200, 1280, 2400, z);
    expect(1200 * z + o).toBeCloseTo(640);
  });

  it('ne montre pas le vide au bord de la carte', () => {
    const z = 1.5;
    expect(cameraOffset(10, 1280, 2400, z)).toBe(0);
    expect(cameraOffset(2390, 1280, 2400, z)).toBe(1280 - 2400 * z);
  });

  it('centre une carte plus petite que l’écran', () => {
    expect(cameraOffset(0, 3000, 1000, 2)).toBe(500);
  });

  it('aller-retour monde → écran → monde', () => {
    const z = viewZoom(1280, 720, 1.5);
    const ox = cameraOffset(700, 1280, 2400, z);
    const sx = 700 * z + ox;
    expect((sx - ox) / z).toBeCloseTo(700, 9);
  });
});

describe('lookOffset', () => {
  it('regarde vers le pointeur, plafonné en unités', () => {
    expect(lookOffset(640, 1280, 1.33)).toBe(0);
    expect(lookOffset(1280, 1280, 1)).toBeCloseTo(128);
    expect(lookOffset(1280, 1280, 0.5)).toBe(LOOK_MAX);
    expect(lookOffset(0, 1280, 0.5)).toBe(-LOOK_MAX);
  });
});
