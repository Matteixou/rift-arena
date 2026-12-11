import { Graphics } from 'pixi.js';
import { PALETTE } from './colors';
import { clamp01, damp, easeOutBack } from './fx';

const OUTLINE = 0x0b0d10;

/**
 * Viseur dessiné à la position exacte du pointeur, sans lissage : la visée
 * envoyée au serveur part de là. Il s'écarte à chaque tir, affiche une croix
 * quand un tir touche (rouge pour une élimination) et un arc de rechargement.
 */
export class Crosshair {
  readonly g = new Graphics();
  private spread = 0;
  private hitT = 0;
  private killT = 0;

  /** Écart ajouté par un tir, en pixels. */
  kick(amount: number): void {
    this.spread = Math.min(this.spread + amount, 20);
  }

  hit(kill: boolean): void {
    if (kill) this.killT = 1;
    else this.hitT = 1;
  }

  /** reload : avancement du rechargement entre 0 et 1, ou null. */
  update(dt: number, x: number, y: number, visible: boolean, reload: number | null): void {
    this.spread = damp(this.spread, 0, 10, dt);
    this.hitT = Math.max(0, this.hitT - dt / 0.22);
    this.killT = Math.max(0, this.killT - dt / 0.5);
    const g = this.g.clear();
    g.visible = visible;
    if (!visible) return;
    g.position.set(Math.round(x), Math.round(y));

    const gap = 5 + this.spread;
    const len = 7;
    const arms: [number, number, number, number][] = [
      [gap, 0, gap + len, 0],
      [-gap, 0, -gap - len, 0],
      [0, gap, 0, gap + len],
      [0, -gap, 0, -gap - len],
    ];
    for (const [ax, ay, bx, by] of arms) g.moveTo(ax, ay).lineTo(bx, by);
    g.stroke({ width: 4, color: OUTLINE, alpha: 0.6, cap: 'round' });
    for (const [ax, ay, bx, by] of arms) g.moveTo(ax, ay).lineTo(bx, by);
    g.stroke({ width: 2, color: 0xffffff, cap: 'round' });
    g.circle(0, 0, 1.6).fill(0xffffff);

    const marker = Math.max(this.hitT, this.killT);
    if (marker > 0) {
      const kill = this.killT > 0;
      const pop = easeOutBack(clamp01((1 - marker) * 4));
      const r0 = (kill ? 8 : 6) * (0.6 + 0.4 * pop);
      const r1 = r0 + (kill ? 9 : 6);
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0).lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      }
      g.stroke({
        width: kill ? 3 : 2.2,
        color: kill ? PALETTE.kill : PALETTE.hit,
        alpha: clamp01(marker * 1.5),
        cap: 'round',
      });
    }

    if (reload !== null) {
      const r = 17;
      const start = -Math.PI / 2;
      g.circle(0, 0, r).stroke({ width: 3, color: OUTLINE, alpha: 0.45 });
      g.moveTo(0, -r)
        .arc(0, 0, r, start, start + Math.PI * 2 * clamp01(reload))
        .stroke({
          width: 3,
          color: 0xe69f00,
          cap: 'round',
        });
    }
  }
}
