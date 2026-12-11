import { Container, Graphics, Sprite, Text } from 'pixi.js';
import { clamp01, damp, easeOutBack, easeOutCubic, shade } from './fx';
import { FLASH_ANCHOR_X, type FxTextures } from './textures';

/** Silhouette d'une arme, dans le repère du joueur, qui regarde vers +x. */
export interface GunShape {
  /** Distance du centre du joueur au bout du canon. */
  muzzle: number;
  /** Recul de l'arme au tir, en unités. */
  recoil: number;
  /** Taille de l'éclair de bouche. */
  flash: number;
  /** Mains : arrière (x, y) puis avant (x, y). */
  hands: readonly [number, number, number, number];
  draw: (g: Graphics) => void;
}

const METAL = 0x22262d;
const METAL_LIGHT = 0x535b6b;
const OUTLINE = 0x0b0d10;

/** Armes dans l'ordre de la config : pistolet, fusil d'assaut, fusil à pompe. */
export const GUNS: readonly GunShape[] = [
  {
    muzzle: 30,
    recoil: 5,
    flash: 0.55,
    hands: [16, 4, 18, -3.5],
    draw: (g) => {
      g.roundRect(14, -2.6, 15, 5.2, 1.5).fill(METAL).stroke({ width: 1, color: OUTLINE });
      g.rect(16, -1.2, 11, 1.2).fill(METAL_LIGHT);
    },
  },
  {
    muzzle: 41,
    recoil: 3.5,
    flash: 0.7,
    hands: [12, 5, 27, 1],
    draw: (g) => {
      g.roundRect(4, -3.2, 9, 6.4, 1.5).fill(0x3a3129).stroke({ width: 1, color: OUTLINE });
      g.rect(17, 2, 4.5, 7).fill(0x2a2e35).stroke({ width: 1, color: OUTLINE });
      g.roundRect(11, -3.2, 26, 6.4, 1.5).fill(METAL).stroke({ width: 1, color: OUTLINE });
      g.rect(36, -1.4, 5, 2.8).fill(METAL);
      g.rect(13, -1.3, 21, 1.2).fill(METAL_LIGHT);
    },
  },
  {
    muzzle: 38,
    recoil: 8,
    flash: 1,
    hands: [12, 5, 25, 0],
    draw: (g) => {
      g.roundRect(4, -3.6, 9, 7.2, 2).fill(0x4d3523).stroke({ width: 1, color: OUTLINE });
      g.roundRect(11, -3.6, 27, 7.2, 2).fill(METAL).stroke({ width: 1, color: OUTLINE });
      g.roundRect(21, -4.6, 9, 9.2, 2).fill(0x6e4b2b).stroke({ width: 1, color: OUTLINE });
      g.rect(13, -1.6, 7, 1.3).fill(METAL_LIGHT);
      g.rect(31, -1.6, 6, 1.3).fill(METAL_LIGHT);
    },
  },
];

export function gunShape(weapon: number | undefined): GunShape {
  return GUNS[weapon ?? 0] ?? GUNS[0] ?? fallbackGun;
}

const fallbackGun: GunShape = {
  muzzle: 28,
  recoil: 4,
  flash: 0.6,
  hands: [16, 4, 16, -4],
  draw: () => undefined,
};

/** Ce que l'animation d'un joueur doit savoir à chaque image. */
export interface PlayerPose {
  x: number;
  y: number;
  angle: number;
  weapon: number | undefined;
  dead: boolean;
  shielded: boolean;
  reloading: boolean;
  health: number | undefined;
  maxHealth: number;
  /** Le joueur local : pas de pseudo ni de barre au-dessus de lui. */
  self: boolean;
}

/**
 * Un joueur vu de dessus : ombre, halo à sa couleur, épaules, tête, mains et
 * arme, avec recul, éclair de bouche, flash de dégâts, apparition, mort et
 * balancement de marche. Le pseudo et la barre de vie vivent dans un calque
 * à part (overhead), pour passer au-dessus des autres joueurs.
 */
export class PlayerSprite {
  readonly root = new Container();
  readonly overhead = new Container();
  readonly color: number;

  private readonly body = new Container();
  private readonly torso = new Graphics();
  private readonly gunHolder = new Container();
  private readonly gun = new Graphics();
  private readonly hands = new Graphics();
  private readonly muzzle: Sprite;
  private readonly muzzleGlow: Sprite;
  private readonly floorLight: Sprite;
  private readonly shadow: Sprite;
  private readonly aura: Sprite;
  private readonly shine: Sprite;
  private readonly hitGlow: Sprite;
  private readonly shield = new Graphics();
  private readonly label: Text;
  private readonly bar = new Graphics();

  private weapon = -1;
  private recoil = 0;
  private flash = 0;
  private hitFlash = 0;
  private spawnT = 1;
  private deathT = 1;
  private reloadPose = 0;
  private shieldAlpha = 0;
  private walk = 0;
  private walkPhase = 0;
  private lastX = Number.NaN;
  private lastY = Number.NaN;
  private trail = -1;
  private trailHold = 0;
  private barKey = '';

  constructor(name: string, color: number, tex: FxTextures) {
    this.color = color;

    this.shadow = glowSprite(tex, 0x000000, 0.5, 21, 3, 6);
    this.shadow.scale.y *= 0.8;
    this.aura = glowSprite(tex, color, 0.2, 34);
    this.aura.blendMode = 'add';
    this.floorLight = glowSprite(tex, 0xffb257, 0, 110);
    this.floorLight.blendMode = 'add';

    this.torso
      .ellipse(-1, 0, 10, 15)
      .fill(shade(color, -0.25))
      .stroke({ width: 2, color: shade(color, -0.7) })
      .circle(2, 0, 8.5)
      .fill(color)
      .stroke({ width: 2, color: shade(color, -0.6) });

    this.muzzle = new Sprite(tex.flash);
    this.muzzle.anchor.set(FLASH_ANCHOR_X, 0.5);
    this.muzzle.blendMode = 'add';
    this.muzzle.tint = 0xffd88a;
    this.muzzle.alpha = 0;
    this.muzzleGlow = glowSprite(tex, 0xffa63d, 0, 26);
    this.muzzleGlow.blendMode = 'add';

    this.gunHolder.addChild(this.gun, this.hands, this.muzzleGlow, this.muzzle);
    this.body.addChild(this.torso, this.gunHolder);

    this.shine = glowSprite(tex, 0xffffff, 0.22, 7, -3, -5);
    this.hitGlow = glowSprite(tex, 0xffffff, 0, 22);
    this.hitGlow.blendMode = 'add';

    this.shield.circle(0, 0, 23).stroke({ width: 2, color: shade(color, 0.5) });
    this.shield.alpha = 0;

    this.root.addChild(
      this.shadow,
      this.aura,
      this.floorLight,
      this.shield,
      this.body,
      this.shine,
      this.hitGlow,
    );

    this.label = new Text({
      text: name,
      style: {
        fontFamily: 'system-ui, sans-serif',
        fontSize: 12,
        fontWeight: '700',
        fill: shade(color, 0.6),
        stroke: { color: OUTLINE, width: 3, join: 'round' },
        letterSpacing: 0.3,
      },
    });
    this.label.anchor.set(0.5, 1);
    this.label.position.set(0, -30);
    this.overhead.addChild(this.label, this.bar);
  }

  /** Coup de feu : recul, éclair et lumière au sol. */
  fire(): void {
    this.recoil = 1;
    this.flash = 1;
    this.muzzle.scale.y = Math.random() < 0.5 ? -1 : 1;
  }

  hit(): void {
    this.hitFlash = 1;
  }

  spawn(): void {
    this.spawnT = 0;
    this.deathT = 1;
  }

  die(): void {
    this.deathT = 0;
  }

  /** Bout du canon, en unités du monde. */
  muzzlePoint(angle: number): { x: number; y: number; distance: number } {
    const d = gunShape(this.weapon).muzzle;
    return {
      x: this.root.x + Math.cos(angle) * d,
      y: this.root.y + Math.sin(angle) * d,
      distance: d,
    };
  }

  get currentWeapon(): number {
    return this.weapon;
  }

  /** Avance l'animation ; rend la distance parcourue depuis l'image précédente. */
  update(p: PlayerPose, dt: number, time: number): number {
    if (p.weapon !== undefined && p.weapon !== this.weapon) this.setWeapon(p.weapon);
    const gun = gunShape(this.weapon);

    let moved = Number.isNaN(this.lastX) ? 0 : Math.hypot(p.x - this.lastX, p.y - this.lastY);
    if (moved > 60) moved = 0; // réapparition : pas un pas de marche
    this.lastX = p.x;
    this.lastY = p.y;
    this.root.position.set(p.x, p.y);
    this.overhead.position.set(p.x, p.y);

    // Marche : balancement des épaules, proportionnel à la vitesse.
    const speed = dt > 0 ? moved / dt : 0;
    this.walk = damp(this.walk, !p.dead && speed > 30 ? 1 : 0, 10, dt);
    this.walkPhase += moved * 0.11;
    const sway = Math.sin(this.walkPhase) * this.walk;

    this.recoil = damp(this.recoil, 0, 18, dt);
    this.flash = Math.max(0, this.flash - dt / 0.07);
    this.hitFlash = Math.max(0, this.hitFlash - dt / 0.12);
    this.reloadPose = damp(this.reloadPose, p.reloading && !p.dead ? 1 : 0, 12, dt);
    this.spawnT = Math.min(1, this.spawnT + dt / 0.4);
    if (p.dead) this.deathT = Math.min(1, this.deathT + dt / 0.22);

    this.body.rotation = p.angle;
    this.torso.rotation = sway * 0.08;
    this.torso.x = -this.recoil * 1.5;
    this.gunHolder.x = -this.recoil * gun.recoil - this.reloadPose * 5;
    this.gunHolder.y = sway * 0.8;
    this.gunHolder.rotation = this.reloadPose * 0.6;

    const f = clamp01(this.flash * 1.6);
    this.muzzle.alpha = f;
    this.muzzle.scale.x = gun.flash * (0.8 + 0.4 * f);
    this.muzzle.scale.y = Math.sign(this.muzzle.scale.y) * gun.flash * (0.7 + 0.3 * f);
    this.muzzleGlow.alpha = f * 0.9;
    this.floorLight.alpha = this.flash * 0.28;
    this.floorLight.position.set(Math.cos(p.angle) * gun.muzzle, Math.sin(p.angle) * gun.muzzle);

    // Apparition : l'avatar « claque » en place ; mort : il se ratatine et disparaît.
    const pop = this.spawnT < 1 ? easeOutBack(this.spawnT) : 1;
    const gone = p.dead ? easeOutCubic(this.deathT) : 0;
    const squash = 1 - 0.1 * this.hitFlash;
    this.body.scale.set(pop * squash * (1 - 0.5 * gone) * (1 + 0.025 * Math.abs(sway)));
    this.root.alpha = 1 - gone;
    this.overhead.alpha = p.dead ? 0 : Math.min(1, this.spawnT * 2);
    this.hitGlow.alpha = this.hitFlash * 0.9;
    this.aura.alpha = 0.2 * pop;
    this.shine.alpha = 0.22 * pop;

    this.shieldAlpha = damp(this.shieldAlpha, p.shielded && !p.dead ? 1 : 0, 14, dt);
    const pulse = 0.5 + 0.5 * Math.sin(time * 11);
    this.shield.alpha = this.shieldAlpha * (0.35 + 0.4 * pulse);
    this.shield.scale.set(1 + 0.05 * pulse);

    this.label.visible = !p.self;
    this.updateBar(p, dt);
    return p.dead ? 0 : moved;
  }

  destroy(): void {
    this.root.destroy({ children: true });
    this.overhead.destroy({ children: true });
  }

  private setWeapon(weapon: number): void {
    this.weapon = weapon;
    const gun = gunShape(weapon);
    this.gun.clear();
    gun.draw(this.gun);
    const [bx, by, fx, fy] = gun.hands;
    const skin = shade(this.color, -0.1);
    const edge = shade(this.color, -0.65);
    this.hands
      .clear()
      .circle(bx, by, 3.6)
      .fill(skin)
      .stroke({ width: 1.5, color: edge })
      .circle(fx, fy, 3.6)
      .fill(skin)
      .stroke({ width: 1.5, color: edge });
    this.muzzle.x = gun.muzzle;
    this.muzzleGlow.x = gun.muzzle + 4;
  }

  /** Barre de vie, avec la part perdue qui reste visible un instant. */
  private updateBar(p: PlayerPose, dt: number): void {
    if (p.health === undefined || p.self) {
      this.bar.visible = false;
      return;
    }
    this.bar.visible = true;
    const health = Math.max(0, p.health);
    if (this.trail < health) {
      this.trail = health;
      this.trailHold = 0;
    } else if (this.trail > health) {
      this.trailHold += dt;
      if (this.trailHold > 0.35) this.trail = damp(this.trail, health, 7, dt);
      if (this.trail - health < 0.5) this.trail = health;
    } else {
      this.trailHold = 0;
    }
    const key = `${String(health)}:${this.trail.toFixed(1)}`;
    if (key === this.barKey) return;
    this.barKey = key;
    const w = 34;
    const r = clamp01(health / p.maxHealth);
    const t = clamp01(this.trail / p.maxHealth);
    const fill = r > 0.5 ? 0x56b4e9 : r > 0.25 ? 0xf0e442 : 0xd55e00;
    this.bar
      .clear()
      .roundRect(-w / 2 - 1, -26, w + 2, 6, 3)
      .fill({ color: OUTLINE, alpha: 0.8 });
    if (t > 0) this.bar.roundRect(-w / 2, -25, w * t, 4, 2).fill({ color: 0xffffff, alpha: 0.85 });
    if (r > 0) this.bar.roundRect(-w / 2, -25, w * r, 4, 2).fill(fill);
  }
}

/** Disque doux teinté, de rayon radius, décalé de (dx, dy). */
function glowSprite(
  tex: FxTextures,
  color: number,
  alpha: number,
  radius: number,
  dx = 0,
  dy = 0,
): Sprite {
  const s = new Sprite(tex.glow);
  s.anchor.set(0.5);
  s.tint = color;
  s.alpha = alpha;
  s.scale.set(radius / 32);
  s.position.set(dx, dy);
  return s;
}
