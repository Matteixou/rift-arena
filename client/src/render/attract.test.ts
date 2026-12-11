import { describe, expect, it } from 'vitest';
import { AttractCamera, type AttractTarget, attractPoint } from './attract';

const SIZE = 2400;

/** Scène factice : garde les fonctions branchées sur l'horloge et la dernière vue. */
function fakeScene(): AttractTarget & {
  callbacks: Set<(t: { deltaMS: number }) => void>;
  views: { x: number; y: number }[];
  advance(ms: number): void;
} {
  const callbacks = new Set<(t: { deltaMS: number }) => void>();
  const views: { x: number; y: number }[] = [];
  return {
    callbacks,
    views,
    app: {
      ticker: {
        add: (fn) => callbacks.add(fn),
        remove: (fn) => callbacks.delete(fn),
      },
    },
    follow: (x, y) => {
      views.push({ x, y });
    },
    advance(ms) {
      for (const fn of callbacks) fn({ deltaMS: ms });
    },
  };
}

describe("caméra de l'écran titre", () => {
  it('reste dans la moitié centrale de la carte', () => {
    for (let t = 0; t < 3600; t += 0.5) {
      const p = attractPoint(t, SIZE, SIZE);
      expect(p.x).toBeGreaterThanOrEqual(SIZE / 4);
      expect(p.x).toBeLessThanOrEqual((SIZE * 3) / 4);
      expect(p.y).toBeGreaterThanOrEqual(SIZE / 4);
      expect(p.y).toBeLessThanOrEqual((SIZE * 3) / 4);
    }
  });

  it('avance lentement, sans saut', () => {
    let prev = attractPoint(0, SIZE, SIZE);
    for (let t = 1 / 60; t < 600; t += 1 / 60) {
      const p = attractPoint(t, SIZE, SIZE);
      // 36 unités par seconde au plus sur chaque axe.
      expect(Math.abs(p.x - prev.x)).toBeLessThanOrEqual(36 / 60 + 1e-9);
      expect(Math.abs(p.y - prev.y)).toBeLessThanOrEqual(36 / 60 + 1e-9);
      prev = p;
    }
  });

  it("se branche sur l'horloge au départ et s'en retire à l'arrêt", () => {
    const scene = fakeScene();
    const camera = new AttractCamera(scene, SIZE, SIZE, false);
    camera.start();
    camera.start();
    expect(scene.callbacks.size).toBe(1);
    scene.advance(80);
    expect(scene.views.at(-1)).toEqual(attractPoint(0.08, SIZE, SIZE));
    camera.stop();
    expect(scene.callbacks.size).toBe(0);
  });

  it('reprend là où elle s’était arrêtée', () => {
    const scene = fakeScene();
    const camera = new AttractCamera(scene, SIZE, SIZE, false);
    camera.start();
    scene.advance(50);
    scene.advance(50);
    camera.stop();
    camera.start();
    expect(scene.views.at(-1)).toEqual(attractPoint(0.1, SIZE, SIZE));
  });

  it("borne le pas d'un onglet resté en arrière-plan", () => {
    const scene = fakeScene();
    const camera = new AttractCamera(scene, SIZE, SIZE, false);
    camera.start();
    scene.advance(60_000);
    expect(scene.views.at(-1)).toEqual(attractPoint(0.1, SIZE, SIZE));
  });

  it('reste fixe quand les animations sont réduites', () => {
    const scene = fakeScene();
    const camera = new AttractCamera(scene, SIZE, SIZE, true);
    camera.start();
    expect(scene.callbacks.size).toBe(0);
    expect(scene.views).toEqual([attractPoint(0, SIZE, SIZE)]);
  });
});
