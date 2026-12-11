/**
 * Moteur d'effets visuels, sans PixiJS : particules, secousse d'écran,
 * amortissements et courbes d'animation. La scène s'en sert pour dessiner ;
 * ici, tout se teste sans navigateur.
 *
 * Ces effets sont purement visuels : ils tournent sur l'horloge d'affichage
 * et n'influencent jamais la simulation ni le réseau.
 */

/** Ramène t entre 0 et 1. */
export function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Démarrage vif, arrivée douce. */
export function easeOutCubic(t: number): number {
  return 1 - (1 - clamp01(t)) ** 3;
}

/** Dépasse un peu la cible avant de s'y poser (apparition « qui claque »). */
export function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const x = clamp01(t) - 1;
  return 1 + (c1 + 1) * x ** 3 + c1 * x ** 2;
}

/**
 * Rapproche current de target, indépendamment de la fréquence d'images :
 * rate est l'inverse du temps de réponse, en 1/s.
 */
export function damp(current: number, target: number, rate: number, dt: number): number {
  return target + (current - target) * Math.exp(-rate * dt);
}

/** Mélange une couleur avec du noir (f < 0) ou du blanc (f > 0), f entre -1 et 1. */
export function shade(color: number, f: number): number {
  const mix = (c: number): number =>
    Math.round(f < 0 ? c * (1 + f) : c + (255 - c) * Math.min(f, 1));
  const r = mix((color >> 16) & 0xff);
  const g = mix((color >> 8) & 0xff);
  const b = mix(color & 0xff);
  return (r << 16) | (g << 8) | b;
}

/** Formes de particules, dessinées différemment par la scène. */
export const ParticleShape = {
  /** Point lumineux qui s'étire dans le sens de sa vitesse. */
  Spark: 0,
  /** Bouffée qui grossit et s'efface. */
  Smoke: 1,
  /** Éclat plein qui rapetisse. */
  Chunk: 2,
  /** Douille éjectée, qui tourne sur elle-même. */
  Shell: 3,
  /** Lueur brève qui s'étend et s'éteint (éclair, explosion). */
  Glow: 4,
} as const;
export type ParticleShape = (typeof ParticleShape)[keyof typeof ParticleShape];

export interface Particle {
  alive: boolean;
  shape: ParticleShape;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Freinage, en 1/s. */
  drag: number;
  rotation: number;
  spin: number;
  size: number;
  color: number;
  /** Opacité de départ, entre 0 et 1. */
  alpha: number;
  age: number;
  life: number;
}

export type ParticleInit = Pick<
  Particle,
  'shape' | 'x' | 'y' | 'vx' | 'vy' | 'size' | 'color' | 'life'
> &
  Partial<Pick<Particle, 'drag' | 'rotation' | 'spin' | 'alpha'>>;

/**
 * Particules dans un tableau de taille fixe : rien n'est alloué pendant la
 * partie, et un trop-plein remplace les plus anciennes au lieu de ralentir.
 */
export class Particles {
  readonly items: Particle[];
  private cursor = 0;

  constructor(capacity = 512) {
    this.items = Array.from({ length: capacity }, () => ({
      alive: false,
      shape: ParticleShape.Spark,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      drag: 0,
      rotation: 0,
      spin: 0,
      size: 0,
      color: 0,
      alpha: 1,
      age: 0,
      life: 0,
    }));
  }

  get count(): number {
    let n = 0;
    for (const p of this.items) if (p.alive) n++;
    return n;
  }

  spawn(init: ParticleInit): void {
    const p = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    if (!p) return;
    p.alive = true;
    p.shape = init.shape;
    p.x = init.x;
    p.y = init.y;
    p.vx = init.vx;
    p.vy = init.vy;
    p.size = init.size;
    p.color = init.color;
    p.life = init.life;
    p.drag = init.drag ?? 0;
    p.rotation = init.rotation ?? 0;
    p.spin = init.spin ?? 0;
    p.alpha = init.alpha ?? 1;
    p.age = 0;
  }

  update(dt: number): void {
    for (const p of this.items) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        continue;
      }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vy *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.spin * dt;
    }
  }

  clear(): void {
    for (const p of this.items) p.alive = false;
  }
}

/**
 * Secousse d'écran à « traumatisme » : chaque choc ajoute du traumatisme,
 * qui retombe tout seul ; l'amplitude suit son carré, pour que les petits
 * chocs restent discrets et les gros se sentent.
 */
export class Shake {
  trauma = 0;
  private time = 0;

  constructor(
    /** Amplitude maximale, en pixels. */
    private readonly maxOffset = 14,
    /** Traumatisme perdu par seconde. */
    private readonly decay = 1.6,
  ) {}

  add(amount: number): void {
    this.trauma = clamp01(this.trauma + amount);
  }

  update(dt: number): void {
    this.time += dt;
    this.trauma = Math.max(0, this.trauma - this.decay * dt);
  }

  /** Décalage de la caméra : un bruit lisse (somme de sinus), pas un tremblement aléatoire. */
  offset(): { x: number; y: number } {
    const a = this.maxOffset * this.trauma * this.trauma;
    if (a === 0) return { x: 0, y: 0 };
    const t = this.time;
    return {
      x: a * (Math.sin(t * 47.3) * 0.6 + Math.sin(t * 91.7 + 1.3) * 0.4),
      y: a * (Math.sin(t * 53.9 + 2.1) * 0.6 + Math.sin(t * 79.1 + 0.4) * 0.4),
    };
  }
}

/** Texte flottant (dégâts infligés), en unités du monde. */
export interface Floater {
  text: string;
  color: number;
  x: number;
  y: number;
  age: number;
  life: number;
  /** Dérive horizontale, pour que deux nombres successifs ne se superposent pas. */
  drift: number;
}

/** Textes qui montent et s'effacent ; au plus capacity à la fois. */
export class Floaters {
  readonly items: Floater[] = [];

  constructor(private readonly capacity = 16) {}

  spawn(text: string, color: number, x: number, y: number, drift: number, life = 0.8): void {
    if (this.items.length >= this.capacity) this.items.shift();
    this.items.push({ text, color, x, y, age: 0, life, drift });
  }

  update(dt: number): void {
    for (const f of this.items) f.age += dt;
    let keep = 0;
    for (const f of this.items) if (f.age < f.life) this.items[keep++] = f;
    this.items.length = keep;
  }

  /** Position et opacité d'un texte : il saute, monte en ralentissant, puis s'efface. */
  static pose(f: Floater): { x: number; y: number; alpha: number; scale: number } {
    const t = clamp01(f.age / f.life);
    return {
      x: f.x + f.drift * easeOutCubic(t),
      y: f.y - 28 * easeOutCubic(t),
      alpha: t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4,
      scale: 0.7 + 0.5 * easeOutBack(Math.min(1, t * 5)) - 0.2 * t,
    };
  }
}
