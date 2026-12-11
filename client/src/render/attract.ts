/**
 * Caméra de l'écran titre : pendant que l'accueil est affiché, la carte défile
 * lentement derrière lui, comme le mode démo d'un jeu d'arcade.
 */

/** Vitesses angulaires des deux axes (rad/s), différentes pour un trajet qui varie. */
const SPEED_X = 0.06;
const SPEED_Y = 0.043;

/**
 * Point visé par la caméra au temps t (secondes) : une courbe de Lissajous
 * autour du centre de la carte, à au plus un quart de la carte du centre.
 * Vitesse maximale : 0,06 × largeur / 4 unités par seconde (36 pour 2 400).
 */
export function attractPoint(t: number, width: number, height: number): { x: number; y: number } {
  return {
    x: width / 2 + (width / 4) * Math.sin(t * SPEED_X),
    y: height / 2 + (height / 4) * Math.sin(t * SPEED_Y + 1),
  };
}

/** Ce dont la caméra a besoin de la scène : son horloge et le placement de la vue. */
export interface AttractTarget {
  readonly app: {
    readonly ticker: {
      add(fn: (ticker: { deltaMS: number }) => void): unknown;
      remove(fn: (ticker: { deltaMS: number }) => void): unknown;
    };
  };
  follow(x: number, y: number): void;
}

export class AttractCamera {
  private t = 0;
  private running = false;

  private readonly tick = (ticker: { deltaMS: number }): void => {
    // Un onglet resté en arrière-plan rend un grand pas : on le borne.
    this.t += Math.min(ticker.deltaMS, 100) / 1000;
    this.place();
  };

  /**
   * width et height : taille de la carte en unités. still : pas de défilement
   * (préférence « réduire les animations »), la vue reste fixe.
   */
  constructor(
    private readonly scene: AttractTarget,
    private readonly width: number,
    private readonly height: number,
    private readonly still = prefersReducedMotion(),
  ) {}

  /** Lance le défilement, repris là où il s'était arrêté. */
  start(): void {
    this.place();
    if (this.running || this.still) return;
    this.running = true;
    this.scene.app.ticker.add(this.tick);
  }

  /** Arrête le défilement : la partie reprend la main sur la caméra. */
  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.scene.app.ticker.remove(this.tick);
  }

  private place(): void {
    const p = attractPoint(this.t, this.width, this.height);
    this.scene.follow(p.x, p.y);
  }
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
