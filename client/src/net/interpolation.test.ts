import rewind from '@shared/testdata/rewind.golden.json';
import { describe, expect, it } from 'vitest';
import { Interpolator } from './interpolation';
import { EventKind, Flag, type PlayerState, type Snapshot } from './protocol';

function player(id: number, x: number, extra: Partial<PlayerState> = {}): PlayerState {
  return { id, x, y: 0, angle: 0, health: 100, weapon: 0, flags: 0, ...extra };
}

function snap(tick: number, players: PlayerState[], events: Snapshot['events'] = []): Snapshot {
  return { type: 'snapshot', tick, lastSeq: 0, phase: 0, timeLeft: 0, ammo: 0, players, events };
}

const TICK_MS = 1000 / 30;

describe('Interpolator', () => {
  it('affiche 3 ticks dans le passé, entre les deux snapshots qui encadrent ce temps', () => {
    const it = new Interpolator(30, 3);
    for (let t = 10; t <= 20; t++) it.push(snap(t, [player(1, t * 100)]));
    it.advance(0);
    expect(it.renderTick).toBe(17);
    expect(it.sample()[0]?.x).toBe(1700);
    it.advance(TICK_MS / 2);
    expect(it.renderTick).toBeCloseTo(17.5, 1);
    expect(it.sample()[0]?.x).toBeCloseTo(1750, -1);
  });

  it('s’arrête au dernier snapshot reçu, sans extrapoler', () => {
    const it = new Interpolator(30, 3);
    it.push(snap(10, [player(1, 0)]));
    it.advance(0);
    for (let i = 0; i < 10; i++) it.advance(TICK_MS);
    expect(it.renderTick).toBe(10);
    expect(it.sample()[0]?.x).toBe(0);
  });

  it('rattrape doucement un retard, saute un trop grand écart', () => {
    const it = new Interpolator(30, 3);
    it.push(snap(10, [player(1, 0)]));
    it.advance(0);
    it.push(snap(14, [player(1, 0)]));
    it.advance(TICK_MS);
    // 1 tick d'écart à la cible : 10 % plus vite.
    expect(it.renderTick).toBeCloseTo(8.1, 5);
    it.push(snap(100, [player(1, 0)]));
    it.advance(TICK_MS);
    expect(it.renderTick).toBe(97);
  });

  it('n’interpole ni une réapparition ni une mort', () => {
    const it = new Interpolator(30, 0);
    it.push(snap(1, [player(1, 0), player(2, 0)]));
    it.advance(0);
    it.push(snap(2, [player(1, 5000), player(2, 40, { flags: Flag.Dead })]));
    it.advance(TICK_MS / 2);
    const [a, b] = it.sample();
    expect(a?.x).toBe(0);
    expect(b?.x).toBe(0);
    expect(b?.flags).toBe(0);
  });

  it('tourne par le plus court chemin', () => {
    const it = new Interpolator(30, 0);
    it.push(snap(1, [player(1, 0, { angle: 250 })]));
    it.advance(0);
    it.push(snap(2, [player(1, 0, { angle: 6 })]));
    it.advance(TICK_MS / 2);
    const f = (it.renderTick ?? NaN) - 1;
    const angle = it.sample()[0]?.angle ?? NaN;
    // De 250 à 262 (= 6 + 256) en passant par 0, pas de 250 à 6 à rebours.
    expect((angle / (2 * Math.PI)) * 256).toBeCloseTo(250 + 12 * f, 5);
  });

  it('fait apparaître et disparaître les joueurs à leur tick', () => {
    const it = new Interpolator(30, 0);
    it.push(snap(1, [player(1, 0), player(2, 0)]));
    it.advance(0);
    it.push(snap(2, [player(1, 0), player(3, 0)]));
    it.advance(TICK_MS / 2);
    expect(it.sample().map((p) => p.id)).toEqual([1, 2]);
    it.advance(TICK_MS);
    expect(it.sample().map((p) => p.id)).toEqual([1, 3]);
  });

  it('rend chaque snapshot franchi une seule fois, avec ses événements', () => {
    const it = new Interpolator(30, 3);
    const shot = {
      kind: EventKind.Shot,
      actor: 2,
      target: 0,
      angle: 0,
      weapon: 0,
      distance: 10,
      damage: 0,
    };
    it.push(snap(10, []));
    it.advance(0);
    const crossed: number[] = [];
    for (let t = 11; t <= 30; t++) {
      it.push(snap(t, [], [shot]));
      for (const s of it.advance(TICK_MS)) crossed.push(s.tick);
    }
    expect(crossed.length).toBeGreaterThan(14);
    expect(new Set(crossed).size).toBe(crossed.length);
    expect(crossed).toEqual([...crossed].sort((a, b) => a - b));
  });

  it('ignore les snapshots anciens et borne sa mémoire', () => {
    const it = new Interpolator(30, 3);
    it.push(snap(5, [player(1, 500)]));
    it.push(snap(4, [player(1, 400)]));
    it.advance(0);
    expect(it.sample()[0]?.x).toBe(500);
    for (let t = 6; t < 300; t++) it.push(snap(t, []));
    expect(it.sample()).toEqual([]); // le snapshot 5 est sorti du tampon
  });
});

/**
 * Test croisé avec server/internal/game/rewind_test.go : aux instants que le
 * client envoie dans ses inputs, le serveur doit rembobiner les cibles là où
 * l'interpolation du client les dessinait.
 */
describe('compensation de lag', () => {
  it('le serveur rembobine les cibles là où le client les affichait', () => {
    const interp = new Interpolator(30, 3);
    for (const [tick = 0, ...rest] of rewind.snapshots) {
      const players: PlayerState[] = [];
      for (let i = 0; i + 3 < rest.length; i += 4) {
        const [id = 0, x = 0, y = 0, dead = 0] = rest.slice(i, i + 4);
        players.push({ ...player(id, x), y, flags: dead ? Flag.Dead : 0 });
      }
      interp.push(snap(tick, players));
    }
    let checked = 0;
    rewind.views.forEach(([viewTick = 0, viewFrac = 0, ...ids], v) => {
      interp.renderTick = viewTick + viewFrac / 256;
      const shown = new Map(interp.sample().map((p) => [p.id, p]));
      const positions = rewind.positions[v] ?? [];
      ids.forEach((id, i) => {
        const p = shown.get(id);
        expect(p, `joueur ${String(id)} au tick ${String(viewTick)}`).toBeDefined();
        expect((p?.flags ?? 0) & Flag.Dead).toBe(0);
        expect(Math.abs((p?.x ?? NaN) - (positions[2 * i] ?? NaN))).toBeLessThan(0.1);
        expect(Math.abs((p?.y ?? NaN) - (positions[2 * i + 1] ?? NaN))).toBeLessThan(0.1);
        checked++;
      });
      // Aucun instant de cette partie ne précède une réapparition : les joueurs
      // affichés vivants, hors tireur (joueur 1), sont exactement les cibles.
      const alive = [...shown.values()]
        .filter((p) => p.id !== 1 && (p.flags & Flag.Dead) === 0)
        .map((p) => p.id);
      expect(alive.sort()).toEqual([...ids].sort());
    });
    expect(checked).toBeGreaterThan(100);
  });
});
