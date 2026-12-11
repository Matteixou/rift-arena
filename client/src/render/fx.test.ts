import { describe, expect, it } from 'vitest';
import {
  damp,
  easeOutBack,
  easeOutCubic,
  Floaters,
  ParticleShape,
  Particles,
  shade,
  Shake,
} from './fx';

const spark = {
  shape: ParticleShape.Spark,
  x: 0,
  y: 0,
  vx: 100,
  vy: 0,
  size: 2,
  color: 1,
  life: 1,
};

describe('courbes', () => {
  it('partent de 0 et arrivent à 1', () => {
    for (const ease of [easeOutCubic, easeOutBack]) {
      expect(ease(0)).toBeCloseTo(0);
      expect(ease(1)).toBeCloseTo(1);
      expect(ease(-3)).toBeCloseTo(0);
      expect(ease(7)).toBeCloseTo(1);
    }
    // easeOutBack dépasse la cible avant de s'y poser.
    expect(Math.max(...[0.6, 0.7, 0.8].map(easeOutBack))).toBeGreaterThan(1);
  });

  it('amortit de la même façon quelle que soit la fréquence d’images', () => {
    let a = 0;
    for (let i = 0; i < 60; i++) a = damp(a, 100, 8, 1 / 60);
    let b = 0;
    for (let i = 0; i < 144; i++) b = damp(b, 100, 8, 1 / 144);
    expect(a).toBeCloseTo(b, 6);
    expect(a).toBeCloseTo(100 * (1 - Math.exp(-8)), 6);
  });

  it('assombrit et éclaircit une couleur', () => {
    expect(shade(0x808080, -1)).toBe(0x000000);
    expect(shade(0x808080, 1)).toBe(0xffffff);
    expect(shade(0x804020, 0)).toBe(0x804020);
    expect(shade(0x804020, -0.5)).toBe(0x402010);
  });
});

describe('Particles', () => {
  it('fait vivre, freine puis éteint une particule', () => {
    const ps = new Particles(4);
    ps.spawn({ ...spark, drag: Math.log(2) });
    ps.update(1 / 2);
    const p = ps.items[0];
    expect(p?.alive).toBe(true);
    expect(p?.vx).toBeCloseTo(100 / Math.SQRT2);
    expect(p?.x).toBeCloseTo(50 / Math.SQRT2);
    ps.update(1 / 2);
    expect(ps.count).toBe(0);
  });

  it('remplace les plus anciennes quand le tableau est plein, sans grandir', () => {
    const ps = new Particles(3);
    for (let i = 0; i < 5; i++) ps.spawn({ ...spark, color: i });
    expect(ps.items).toHaveLength(3);
    expect(ps.items.map((p) => p.color).sort()).toEqual([2, 3, 4]);
    ps.clear();
    expect(ps.count).toBe(0);
  });
});

describe('Shake', () => {
  it('suit le carré du traumatisme et retombe à zéro', () => {
    const s = new Shake(10, 1);
    expect(s.offset()).toEqual({ x: 0, y: 0 });
    s.add(0.5);
    s.add(0.7);
    expect(s.trauma).toBe(1);
    s.update(0.1);
    const o = s.offset();
    expect(Math.hypot(o.x, o.y)).toBeLessThanOrEqual(10 * 0.9 * 0.9 * Math.SQRT2);
    s.update(2);
    expect(s.trauma).toBe(0);
    expect(s.offset()).toEqual({ x: 0, y: 0 });
  });
});

describe('Floaters', () => {
  it('monte, s’efface et se borne', () => {
    const f = new Floaters(2);
    f.spawn('20', 0xffffff, 100, 100, 6);
    const first = f.items[0];
    if (!first) throw new Error('texte absent');
    expect(Floaters.pose(first).alpha).toBe(1);
    f.update(0.4);
    expect(Floaters.pose(first).y).toBeLessThan(100);
    f.spawn('12', 0xffffff, 0, 0, 0);
    f.spawn('8', 0xffffff, 0, 0, 0);
    expect(f.items.map((x) => x.text)).toEqual(['12', '8']);
    f.update(1);
    expect(f.items).toHaveLength(0);
  });
});
