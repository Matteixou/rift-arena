import { Container, Graphics, Sprite, Text } from 'pixi.js';
import { clamp01, damp, easeOutBack, easeOutCubic, shade } from './fx';
import { FLASH_ANCHOR_X, type FxTextures, TEXT_RESOLUTION } from './textures';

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

/** Épaules, dans le repère du joueur (qui regarde vers +x) : d'où partent les bras. */
const SHOULDER_X = 1;
const SHOULDER_Y = 10;
const GEAR = 0x2a2e35;
/** Chute à la mort : durée, puis attente au sol avant de disparaître. */
const FALL = 0.32;
const LIE = 0.75;
const FADE = 0.45;

/**
 * Un joueur vu de dessus, comme un soldat : ombre, pieds qui marchent, sac,
 * gilet à sa couleur avec épaulières, bras qui tiennent l'arme, casque. Avec
 * recul, éclair de bouche, flash de dégâts, apparition, chute à la mort et
 * balancement de marche. Le pseudo et la barre de vie vivent dans un calque
 * à part (overhead), pour passer au-dessus des autres joueurs.
 */
export class PlayerSprite {
  readonly root = new Container();
  readonly overhead = new Container();
  readonly color: number;

  private readonly body = new Container();
  private readonly footL = new Graphics();
  private readonly footR = new Graphics();
  private readonly torso = new Graphics();
  private readonly arms = new Graphics();
  private readonly head = new Graphics();
  private readonly gunHolder = new Container();
  private readonly gun = new Graphics();
  private readonly hands = new Graphics();
  private readonly muzzle: Sprite;
  private readonly muzzleGlow: Sprite;
  private readonly floorLight: Sprite;
  private readonly shadow: Sprite;
  private readonly aura: Sprite;
  private readonly hitGlow: Sprite;
  private readonly shield = new Graphics();
  private readonly label: Text;
  private readonly bar = new Graphics();
  private readonly armColor: number;
  private readonly edge: number;

  private weapon = -1;
  private recoil = 0;
  private flash = 0;
  private hitFlash = 0;
  private spawnT = 1;
  /** Secondes depuis la mort ; négatif : en vie. */
  private deadFor = -1;
  private fallSide = 1;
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
    this.edge = shade(color, -0.75);
    this.armColor = shade(color, -0.22);

    this.shadow = glowSprite(tex, 0x000000, 0.55, 22, 4, 6);
    this.shadow.scale.y *= 0.85;
    this.aura = glowSprite(tex, color, 0.18, 34);
    this.aura.blendMode = 'add';
    this.floorLight = glowSprite(tex, 0xffb257, 0, 120);
    this.floorLight.blendMode = 'add';

    for (const foot of [this.footL, this.footR]) {
      foot.ellipse(0, 0, 5, 3.4).fill(0x1b1e23).stroke({ width: 1.5, color: OUTLINE });
    }

    // Liseré clair autour de la silhouette : lisible même sur un sol sombre.
    // Puis sac à dos, gilet, épaulières.
    this.torso
      .roundRect(-15.5, -9.5, 12, 19, 4.5)
      .stroke({ width: 1.5, color: 0xffffff, alpha: 0.16 })
      .roundRect(-9.6, -15.1, 18.2, 30.2, 8.6)
      .stroke({ width: 1.5, color: 0xffffff, alpha: 0.2 })
      .roundRect(-14, -8, 9, 16, 3)
      .fill(GEAR)
      .stroke({ width: 1.5, color: OUTLINE })
      .rect(-12, -5.5, 5, 1.2)
      .fill({ color: 0xffffff, alpha: 0.12 })
      .roundRect(-8, -13.5, 15, 27, 7)
      .fill(color)
      .stroke({ width: 2, color: this.edge })
      .roundRect(-6, -4, 9, 8, 2)
      .fill(shade(color, -0.3))
      .circle(SHOULDER_X - 1, -SHOULDER_Y, 5)
      .fill(shade(color, 0.18))
      .stroke({ width: 1.5, color: this.edge })
      .circle(SHOULDER_X - 1, SHOULDER_Y, 5)
      .fill(shade(color, 0.18))
      .stroke({ width: 1.5, color: this.edge });

    // Casque : plus sombre que le gilet, un reflet et la visière vers l'avant.
    this.head
      .circle(1, 0, 7.6)
      .fill(shade(color, -0.45))
      .stroke({ width: 2, color: OUTLINE })
      .roundRect(4.5, -4.2, 3.2, 8.4, 1.6)
      .fill(0x0f1216)
      .circle(-1, -2.6, 2.6)
      .fill({ color: 0xffffff, alpha: 0.28 });

    this.muzzle = new Sprite(tex.flash);
    this.muzzle.anchor.set(FLASH_ANCHOR_X, 0.5);
    this.muzzle.blendMode = 'add';
    this.muzzle.tint = 0xffd88a;
    this.muzzle.alpha = 0;
    this.muzzleGlow = glowSprite(tex, 0xffa63d, 0, 26);
    this.muzzleGlow.blendMode = 'add';

    this.gunHolder.addChild(this.gun, this.hands, this.muzzleGlow, this.muzzle);
    this.body.addChild(this.footL, this.footR, this.torso, this.arms, this.gunHolder, this.head);

    this.hitGlow = glowSprite(tex, 0xffffff, 0, 24);
    this.hitGlow.blendMode = 'add';

    this.shield.circle(0, 0, 24).stroke({ width: 2, color: shade(color, 0.5) });
    this.shield.alpha = 0;

    this.root.addChild(
      this.shadow,
      this.aura,
      this.floorLight,
      this.shield,
      this.body,
      this.hitGlow,
    );

    this.label = new Text({
      text: name,
      resolution: TEXT_RESOLUTION,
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
    this.label.position.set(0, -31);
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
    this.deadFor = -1;
  }

  die(): void {
    this.deadFor = 0;
    this.fallSide = Math.random() < 0.5 ? -1 : 1;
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

    // Marche : les pieds avancent tour à tour, les épaules balancent.
    const speed = dt > 0 ? moved / dt : 0;
    this.walk = damp(this.walk, !p.dead && speed > 30 ? 1 : 0, 10, dt);
    this.walkPhase += moved * 0.1;
    const stride = Math.sin(this.walkPhase) * this.walk;
    const sway = stride;
    this.footL.position.set(-1 + stride * 7, -6);
    this.footR.position.set(-1 - stride * 7, 6);

    this.recoil = damp(this.recoil, 0, 18, dt);
    this.flash = Math.max(0, this.flash - dt / 0.07);
    this.hitFlash = Math.max(0, this.hitFlash - dt / 0.12);
    this.reloadPose = damp(this.reloadPose, p.reloading && !p.dead ? 1 : 0, 12, dt);
    this.spawnT = Math.min(1, this.spawnT + dt / 0.4);
    if (p.dead && this.deadFor < 0) this.die();
    if (p.dead) this.deadFor += dt;
    else this.deadFor = -1; // revenu en vie sans spawn() : pas de chute en retard

    this.torso.rotation = sway * 0.07;
    this.torso.x = -this.recoil * 1.5;
    this.head.x = -this.recoil * 1.2;
    this.gunHolder.x = -this.recoil * gun.recoil - this.reloadPose * 5;
    this.gunHolder.y = sway * 0.8;
    this.gunHolder.rotation = this.reloadPose * 0.6;
    this.drawArms(gun);

    const f = clamp01(this.flash * 1.6);
    this.muzzle.alpha = f;
    this.muzzle.scale.x = gun.flash * (0.8 + 0.4 * f);
    this.muzzle.scale.y = Math.sign(this.muzzle.scale.y) * gun.flash * (0.7 + 0.3 * f);
    this.muzzleGlow.alpha = f * 0.9;
    this.floorLight.alpha = this.flash * 0.3;
    this.floorLight.position.set(Math.cos(p.angle) * gun.muzzle, Math.sin(p.angle) * gun.muzzle);

    // Apparition : l'avatar « claque » en place.
    const pop = this.spawnT < 1 ? easeOutBack(this.spawnT) : 1;
    const squash = 1 - 0.1 * this.hitFlash;
    let scale = pop * squash * (1 + 0.02 * Math.abs(sway));
    let alpha = 1;
    let rotation = p.angle;
    if (p.dead) {
      // Mort : il bascule sur le côté, reste au sol un instant, puis s'efface.
      const fall = easeOutCubic(clamp01(this.deadFor / FALL));
      rotation += this.fallSide * 1.35 * fall;
      scale *= 1 - 0.12 * fall;
      alpha = 1 - clamp01((this.deadFor - FALL - LIE) / FADE);
      this.body.tint = fall > 0.5 ? 0x8d8d8d : 0xffffff;
      this.body.x = -Math.cos(p.angle) * 9 * fall;
      this.body.y = -Math.sin(p.angle) * 9 * fall;
    } else {
      this.body.tint = 0xffffff;
      this.body.position.set(0, 0);
    }
    this.body.rotation = rotation;
    this.body.scale.set(scale);
    this.root.alpha = alpha;
    this.overhead.alpha = p.dead ? 0 : Math.min(1, this.spawnT * 2);
    this.hitGlow.alpha = this.hitFlash * 0.9;
    this.aura.alpha = p.dead ? 0 : 0.18 * pop;
    this.shadow.alpha = 0.55 * pop;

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

  /** Bras : des épaules jusqu'aux mains, qui suivent le recul et le rechargement. */
  private drawArms(gun: GunShape): void {
    const [bx, by, fx, fy] = gun.hands;
    const cos = Math.cos(this.gunHolder.rotation);
    const sin = Math.sin(this.gunHolder.rotation);
    const hand = (x: number, y: number): [number, number] => [
      this.gunHolder.x + x * cos - y * sin,
      this.gunHolder.y + x * sin + y * cos,
    ];
    const [bhx, bhy] = hand(bx, by);
    const [fhx, fhy] = hand(fx, fy);
    const sx = SHOULDER_X + this.torso.x;
    this.arms
      .clear()
      .moveTo(sx, SHOULDER_Y)
      .lineTo(bhx, bhy)
      .moveTo(sx, -SHOULDER_Y)
      .lineTo(fhx, fhy)
      .stroke({ width: 7, color: this.edge, cap: 'round', join: 'round' })
      .moveTo(sx, SHOULDER_Y)
      .lineTo(bhx, bhy)
      .moveTo(sx, -SHOULDER_Y)
      .lineTo(fhx, fhy)
      .stroke({ width: 4, color: this.armColor, cap: 'round', join: 'round' });
  }

  private setWeapon(weapon: number): void {
    this.weapon = weapon;
    const gun = gunShape(weapon);
    this.gun.clear();
    gun.draw(this.gun);
    const [bx, by, fx, fy] = gun.hands;
    // Gants sombres : la couleur du joueur reste sur le gilet.
    this.hands
      .clear()
      .circle(bx, by, 3.6)
      .fill(GEAR)
      .stroke({ width: 1.5, color: OUTLINE })
      .circle(fx, fy, 3.6)
      .fill(GEAR)
      .stroke({ width: 1.5, color: OUTLINE });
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
