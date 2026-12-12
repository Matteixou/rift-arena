import { Application, Container, Graphics, Sprite, Text } from 'pixi.js';
import { type GameMap, mapSizeUnits } from '../game/map';
import { RULES } from '../game/rules';
import type { Tracer } from '../local/localGame';
import { cameraOffset, lookOffset, viewZoom } from './camera';
import { PALETTE, playerColor } from './colors';
import { Crosshair } from './crosshair';
import { damp, easeOutCubic, Floaters, ParticleShape, Particles, shade, Shake } from './fx';
import { Glows, lightSprite } from './lightLayer';
import { mapLights, RIFT_COLOR, riftPath } from './lighting';
import { drawMap } from './mapArt';
import { ParticleView } from './particleView';
import { gunShape, PlayerSprite } from './playerSprite';
import { createTextures, type FxTextures, TEXT_RESOLUTION } from './textures';

/** Ce que la scène affiche d'un joueur, en unités. */
export interface PlayerView {
  id: number;
  x: number;
  y: number;
  /** Visée, en radians. */
  angle: number;
  name: string;
  colorIndex: number;
  /** Points de vie, barre masquée si absent. */
  health?: number;
  /** Mort : l'avatar disparaît en attendant la réapparition. */
  dead?: boolean;
  /** Invulnérable après l'apparition : un bouclier pulse autour de lui. */
  shielded?: boolean;
  /** Arme en main (indice dans la config), pour sa silhouette. */
  weapon?: number;
  reloading?: boolean;
  /** Le joueur local : la caméra, le viseur et les secousses le suivent. */
  self?: boolean;
}

/** Impact confirmé par le serveur sur un adversaire, en unités. */
export interface Marker {
  x: number;
  y: number;
  /** Secondes depuis l'impact. */
  age: number;
  /** Dégâts infligés, affichés au-dessus de la cible. */
  damage?: number;
  /** Le tir a éliminé la cible. */
  kill?: boolean;
}

/** Position d'un joueur selon le serveur (page de debug), en unités. */
export interface Ghost {
  x: number;
  y: number;
  colorIndex: number;
}

/** Vitesse d'affichage des balles : le tir est instantané, la traînée le montre. */
const BULLET_SPEED = 5200;
const BULLET_TAIL = 120;
/** Par arme : écart du viseur, recul de la caméra et secousse au tir du joueur local. */
const SELF_FIRE = [
  { spread: 7, kick: 3, trauma: 0 },
  { spread: 3.2, kick: 2, trauma: 0 },
  { spread: 13, kick: 7, trauma: 0.32 },
] as const;
const DECALS = 96;
const FLOATERS = 16;

interface Bullet {
  x: number;
  y: number;
  dx: number;
  dy: number;
  length: number;
  age: number;
  wall: boolean;
  landed: boolean;
}

interface Ring {
  x: number;
  y: number;
  color: number;
  age: number;
  life: number;
  r0: number;
  r1: number;
  width: number;
}

interface Decal {
  sprite: Sprite;
  age: number;
  life: number;
  alpha: number;
}

/** Ce que la scène retient d'un joueur pour repérer morts, dégâts et réapparitions. */
interface Tracked {
  sprite: PlayerSprite;
  dead: boolean;
  health: number | undefined;
  reloadFor: number;
  dust: number;
}

const rand = (min: number, max: number): number => min + Math.random() * (max - min);

/**
 * Rendu PixiJS : la carte, les joueurs, les tirs et tous les effets. Une
 * unité de jeu vaut un pixel CSS. La caméra suit le joueur local, regarde un
 * peu vers sa visée et encaisse secousses et reculs.
 *
 * Les effets tournent sur l'horloge d'affichage (deltaMS de PixiJS) : ils ne
 * touchent jamais à la simulation, et ?slowmo=0.2 les ralentit pour les régler.
 */
export class Scene {
  private readonly shaker = new Container();
  private readonly world = new Container();
  private readonly decalLayer = new Container();
  private readonly ghosts = new Graphics();
  private readonly playerLayer = new Container();
  private readonly bulletGlow = new Graphics();
  private readonly bulletCore = new Graphics();
  private readonly rings = new Graphics();
  private readonly overheadLayer = new Container();
  private readonly floatLayer = new Container();
  private readonly overlay = new Container();
  private readonly vignette: Sprite;
  private readonly crosshair = new Crosshair();
  private readonly tex: FxTextures;
  private readonly glows: Glows;
  /** Tracé principal de la faille, d'où montent les braises. */
  private readonly riftLine: readonly number[];
  private ember = 0;

  private readonly sparks = new Particles(384);
  private readonly debris = new Particles(320);
  private readonly sparkView: ParticleView;
  private readonly debrisView: ParticleView;
  private readonly floaters = new Floaters(FLOATERS);
  private readonly floatTexts: Text[] = [];
  private readonly shake = new Shake(14, 1.8);
  private kickX = 0;
  private kickY = 0;
  private readonly bullets: Bullet[] = [];
  private readonly ringFx: Ring[] = [];
  private readonly decals: Decal[] = [];
  private decalCursor = 0;
  private readonly seen = new WeakSet();
  private readonly players = new Map<number, Tracked>();
  private readonly present = new Set<number>();

  private time = 0;
  private selfId: number | null = null;
  /** Dernier instant où le joueur local était à l'écran. */
  private selfAt = Number.NEGATIVE_INFINITY;
  private selfReload: number | null = null;
  private pointer: { x: number; y: number } | null = null;
  private lookX = 0;
  private lookY = 0;
  /** Pixels CSS par unité : voir camera.ts. */
  private zoom = 1;
  /** Coup de zoom d'une élimination : 0 au repos, 1 au moment du coup. */
  private punch = 0;
  private cursorHidden = false;
  private readonly calm: boolean;
  private readonly maxHealth: number;
  private readonly mapWidth: number;
  private readonly mapHeight: number;

  private constructor(
    readonly app: Application,
    map: GameMap,
    maxHealth: number,
  ) {
    const size = mapSizeUnits(map);
    this.mapWidth = size.width;
    this.mapHeight = size.height;
    this.maxHealth = maxHealth;
    this.calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.tex = createTextures();
    const lights = mapLights(map);
    this.glows = new Glows(map, lights, this.tex);
    this.riftLine = riftPath(map)[0] ?? [];

    this.sparkView = new ParticleView(this.sparks, this.tex, true);
    this.debrisView = new ParticleView(this.debris, this.tex, false);
    this.bulletGlow.blendMode = 'add';
    this.bulletCore.blendMode = 'add';
    for (let i = 0; i < DECALS; i++) {
      const s = new Sprite(this.tex.glow);
      s.anchor.set(0.5);
      s.visible = false;
      this.decalLayer.addChild(s);
      this.decals.push({ sprite: s, age: 0, life: 1, alpha: 0 });
    }
    for (let i = 0; i < FLOATERS; i++) {
      const t = new Text({
        text: '',
        resolution: TEXT_RESOLUTION,
        style: {
          fontFamily: 'system-ui, sans-serif',
          fontSize: 16,
          fontWeight: '800',
          fill: 0xffffff,
          stroke: { color: 0x0b0d10, width: 4, join: 'round' },
        },
      });
      t.anchor.set(0.5);
      t.visible = false;
      this.floatTexts.push(t);
      this.floatLayer.addChild(t);
    }

    this.world.addChild(
      drawMap(map),
      this.decalLayer,
      lightSprite(map, lights),
      this.glows.layer,
      this.ghosts,
      this.debrisView.layer,
      this.playerLayer,
      this.bulletGlow,
      this.bulletCore,
      this.sparkView.layer,
      this.rings,
      this.overheadLayer,
      this.floatLayer,
    );
    this.shaker.addChild(this.world);
    this.vignette = new Sprite(this.tex.vignette);
    this.overlay.addChild(this.vignette, this.crosshair.g);
    app.stage.addChild(this.shaker, this.overlay);

    // Après la boucle de jeu (priorité 0), avant le rendu (-25).
    app.ticker.add(
      () => {
        this.animate();
      },
      undefined,
      -10,
    );
  }

  static async create(host: HTMLElement, map: GameMap, maxHealth = 100): Promise<Scene> {
    const app = new Application();
    await app.init({
      resizeTo: window,
      background: PALETTE.background,
      antialias: true,
      resolution: window.devicePixelRatio,
      autoDensity: true,
    });
    app.canvas.setAttribute('aria-label', 'Arène de jeu');
    // Réglage des effets : ?slowmo=0.2 les passe au ralenti (le réseau garde le temps réel).
    const slowmo = Number(new URLSearchParams(location.search).get('slowmo'));
    if (slowmo > 0 && slowmo < 1) app.ticker.speed = slowmo;
    host.appendChild(app.canvas);
    return new Scene(app, map, maxHealth);
  }

  get canvas(): HTMLCanvasElement {
    return this.app.canvas;
  }

  private get dt(): number {
    return this.app.ticker.deltaMS / 1000;
  }

  private get playing(): boolean {
    return this.time - this.selfAt < 0.3;
  }

  /**
   * Centre la caméra sur (x, y) unités, décalée vers la visée, sans sortir de
   * la carte. Le joueur reste net : seul le regard vers la visée est lissé.
   */
  follow(x: number, y: number): void {
    const { width, height } = this.app.screen;
    const dpr = this.app.renderer.resolution;
    this.zoom = viewZoom(width, height, dpr) * (1 + 0.045 * easeOutCubic(this.punch));
    let tx = 0;
    let ty = 0;
    if (this.pointer && this.playing && !this.calm) {
      tx = lookOffset(this.pointer.x, width, this.zoom);
      ty = lookOffset(this.pointer.y, height, this.zoom);
    }
    this.lookX = damp(this.lookX, tx, 5, this.dt);
    this.lookY = damp(this.lookY, ty, 5, this.dt);
    // Calé sur les pixels physiques : la carte reste nette en mouvement.
    const snap = (v: number): number => Math.round(v * dpr) / dpr;
    this.world.scale.set(this.zoom);
    this.world.position.set(
      snap(cameraOffset(x + this.lookX, width, this.mapWidth, this.zoom)),
      snap(cameraOffset(y + this.lookY, height, this.mapHeight, this.zoom)),
    );
  }

  /**
   * Position du pointeur sur le canevas, celle que les commandes utilisent
   * pour viser : le viseur est dessiné exactement là.
   */
  aimAt(x: number, y: number): void {
    if (this.pointer) {
      this.pointer.x = x;
      this.pointer.y = y;
    } else {
      this.pointer = { x, y };
    }
  }

  /** Position à l'écran (pixels CSS) d'un point du monde, hors secousse. */
  toScreen(x: number, y: number): { x: number; y: number } {
    return {
      x: x * this.zoom + this.world.position.x,
      y: y * this.zoom + this.world.position.y,
    };
  }

  drawPlayers(views: readonly PlayerView[]): void {
    const dt = this.dt;
    this.present.clear();
    this.selfReload = null;
    for (const v of views) {
      this.present.add(v.id);
      const dead = v.dead === true;
      const self = v.self === true;
      let p = this.players.get(v.id);
      if (!p) {
        const sprite = new PlayerSprite(v.name, playerColor(v.colorIndex), this.tex);
        p = { sprite, dead, health: v.health, reloadFor: 0, dust: 0 };
        this.players.set(v.id, p);
        this.playerLayer.addChild(sprite.root);
        this.overheadLayer.addChild(sprite.overhead);
        if (!dead) {
          sprite.spawn();
          this.spawnFx(v.x, v.y, sprite.color);
        }
      } else if (!p.dead && dead) {
        p.sprite.die();
        this.deathFx(v.x, v.y, p.sprite.color, self);
      } else if (p.dead && !dead) {
        p.sprite.spawn();
        this.spawnFx(v.x, v.y, p.sprite.color);
      } else if (!dead && v.health !== undefined && p.health !== undefined && v.health < p.health) {
        p.sprite.hit();
        this.hitFx(v.x, v.y, p.sprite.color, p.health - v.health, self);
      }
      p.dead = dead;
      p.health = v.health;
      p.reloadFor = v.reloading === true ? p.reloadFor + dt : 0;

      const moved = p.sprite.update(
        {
          x: v.x,
          y: v.y,
          angle: v.angle,
          weapon: v.weapon,
          dead,
          shielded: v.shielded === true,
          reloading: v.reloading === true,
          health: v.health,
          maxHealth: this.maxHealth,
          self,
        },
        dt,
        this.time,
      );
      p.dust += moved;
      if (p.dust > 40) {
        p.dust = 0;
        this.debris.spawn({
          shape: ParticleShape.Smoke,
          x: v.x + rand(-6, 6),
          y: v.y + rand(4, 10),
          vx: rand(-10, 10),
          vy: rand(-8, 2),
          size: rand(3.5, 5.5),
          color: 0x6b7486,
          alpha: 0.5,
          drag: 3,
          life: 0.55,
        });
      }

      if (self) {
        this.selfId = v.id;
        this.selfAt = this.time;
        if (v.reloading === true) {
          const reload = RULES.weapons[v.weapon ?? 0]?.reloadTime ?? 1;
          this.selfReload = p.reloadFor / reload;
        }
      }
    }
    for (const [id, p] of this.players) {
      if (!this.present.has(id)) {
        p.sprite.destroy();
        this.players.delete(id);
      }
    }
  }

  /** Nouveaux tirs : éclair, douille, recul et balle lumineuse jusqu'à l'impact. */
  drawTracers(tracers: readonly Tracer[]): void {
    let fired: Set<number> | null = null;
    for (const t of tracers) {
      if (this.seen.has(t)) continue;
      this.seen.add(t);
      const id = t.shooter ?? this.nearest(t.x, t.y);
      const shooter = id === undefined ? undefined : this.players.get(id);
      const weapon = t.weapon ?? shooter?.sprite.currentWeapon ?? 0;
      const start = Math.min(shooter ? gunShape(weapon).muzzle : 0, t.length);
      const dx = Math.cos(t.angle);
      const dy = Math.sin(t.angle);
      this.bullets.push({
        x: t.x + dx * start,
        y: t.y + dy * start,
        dx,
        dy,
        length: t.length - start,
        age: 0,
        wall: t.wall === true,
        landed: false,
      });
      // Une décharge de fusil à pompe compte plusieurs plombs : un seul éclair.
      if (id === undefined || !shooter) continue;
      fired ??= new Set();
      if (fired.has(id)) continue;
      fired.add(id);
      this.fireFx(id, shooter.sprite, t.angle, weapon);
    }
  }

  /** Impacts confirmés de ses propres tirs : chiffre de dégâts et croix au viseur. */
  drawMarkers(markers: readonly Marker[]): void {
    for (const m of markers) {
      if (this.seen.has(m)) continue;
      this.seen.add(m);
      const kill = m.kill === true;
      this.crosshair.hit(kill);
      if (m.damage !== undefined) {
        this.floaters.spawn(
          String(m.damage),
          kill ? PALETTE.kill : PALETTE.hit,
          m.x + rand(-6, 6),
          m.y - 20,
          rand(-14, 14),
          kill ? 1 : 0.75,
        );
      }
      for (let i = 0; i < 3; i++) {
        const a = rand(0, Math.PI * 2);
        const speed = rand(120, 260);
        this.sparks.spawn({
          shape: ParticleShape.Spark,
          x: m.x,
          y: m.y,
          vx: Math.cos(a) * speed,
          vy: Math.sin(a) * speed,
          size: 2,
          color: 0xffffff,
          drag: 8,
          life: 0.16,
        });
      }
      if (kill && !this.calm) {
        this.shake.add(0.22);
        this.punch = 1;
      }
    }
  }

  /** Cercles à la position du dernier snapshot, de la taille de la zone touchable. */
  drawGhosts(ghosts: readonly Ghost[], radius: number): void {
    const g = this.ghosts;
    g.clear();
    for (const p of ghosts) {
      g.circle(p.x, p.y, radius).stroke({ width: 2, color: playerColor(p.colorIndex), alpha: 0.9 });
    }
  }

  /** Une image d'effets : particules, balles, anneaux, textes, caméra et viseur. */
  private animate(): void {
    const dt = this.dt;
    this.time += dt;

    this.sparks.update(dt);
    this.debris.update(dt);
    this.updateBullets(dt);
    this.sparkView.render();
    this.debrisView.render();
    this.updateRings(dt);
    this.updateDecals(dt);
    this.updateFloaters(dt);
    this.glows.update(this.time, this.calm);
    this.updateEmbers(dt);
    this.punch = Math.max(0, this.punch - dt / 0.35);

    this.shake.update(dt);
    this.kickX = damp(this.kickX, 0, 16, dt);
    this.kickY = damp(this.kickY, 0, 16, dt);
    if (this.calm) {
      this.shaker.position.set(0, 0);
    } else {
      const o = this.shake.offset();
      this.shaker.position.set(o.x + this.kickX, o.y + this.kickY);
    }

    const { width, height } = this.app.screen;
    this.vignette.width = width;
    this.vignette.height = height;
    const playing = this.playing && this.pointer !== null;
    this.crosshair.update(
      dt,
      this.pointer?.x ?? 0,
      this.pointer?.y ?? 0,
      playing,
      playing ? this.selfReload : null,
    );
    if (playing !== this.cursorHidden) {
      this.cursorHidden = playing;
      this.canvas.style.cursor = playing ? 'none' : '';
    }
  }

  /** Braises qui s'échappent de la faille et dérivent avant de s'éteindre. */
  private updateEmbers(dt: number): void {
    if (this.calm) return;
    const line = this.riftLine;
    const segments = line.length / 2 - 1;
    if (segments < 1) return;
    this.ember += dt;
    while (this.ember > 0.06) {
      this.ember -= 0.06;
      const i = Math.floor(Math.random() * segments) * 2;
      const t = Math.random();
      const x = (line[i] ?? 0) + ((line[i + 2] ?? 0) - (line[i] ?? 0)) * t;
      const y = (line[i + 1] ?? 0) + ((line[i + 3] ?? 0) - (line[i + 1] ?? 0)) * t;
      this.sparks.spawn({
        shape: ParticleShape.Glow,
        x: x + rand(-3, 3),
        y: y + rand(-3, 3),
        vx: rand(-14, 14),
        vy: rand(-34, -8),
        size: rand(2.5, 5),
        color: Math.random() < 0.6 ? RIFT_COLOR : 0xffd98a,
        alpha: rand(0.5, 0.9),
        drag: 0.4,
        life: rand(1, 2.2),
      });
    }
  }

  private updateBullets(dt: number): void {
    const glow = this.bulletGlow.clear();
    const core = this.bulletCore.clear();
    let keep = 0;
    for (const b of this.bullets) {
      b.age += dt;
      const travel = BULLET_SPEED * b.age;
      const head = Math.min(b.length, travel);
      const tail = Math.min(b.length, Math.max(0, travel - BULLET_TAIL));
      if (!b.landed && travel >= b.length) {
        b.landed = true;
        if (b.wall) this.wallImpactFx(b.x + b.dx * b.length, b.y + b.dy * b.length, b.dx, b.dy);
      }
      if (tail >= b.length) continue;
      this.bullets[keep++] = b;
      const mid = tail + (head - tail) * 0.55;
      glow
        .moveTo(b.x + b.dx * tail, b.y + b.dy * tail)
        .lineTo(b.x + b.dx * head, b.y + b.dy * head)
        .stroke({ width: 7, color: PALETTE.tracerGlow, alpha: 0.2, cap: 'round' });
      core
        .moveTo(b.x + b.dx * tail, b.y + b.dy * tail)
        .lineTo(b.x + b.dx * mid, b.y + b.dy * mid)
        .stroke({ width: 1.4, color: PALETTE.tracer, alpha: 0.35 })
        .moveTo(b.x + b.dx * mid, b.y + b.dy * mid)
        .lineTo(b.x + b.dx * head, b.y + b.dy * head)
        .stroke({ width: 2, color: PALETTE.tracer, alpha: 1, cap: 'round' });
    }
    this.bullets.length = keep;
  }

  private updateRings(dt: number): void {
    const g = this.rings.clear();
    let keep = 0;
    for (const r of this.ringFx) {
      r.age += dt;
      if (r.age >= r.life) continue;
      this.ringFx[keep++] = r;
      const t = r.age / r.life;
      const radius = r.r0 + (r.r1 - r.r0) * easeOutCubic(t);
      g.circle(r.x, r.y, radius).stroke({ width: r.width * (1 - t), color: r.color, alpha: 1 - t });
    }
    this.ringFx.length = keep;
  }

  private updateDecals(dt: number): void {
    for (const d of this.decals) {
      if (!d.sprite.visible) continue;
      d.age += dt;
      if (d.age >= d.life) {
        d.sprite.visible = false;
        continue;
      }
      // Pleine opacité, puis effacement sur le dernier quart de vie.
      const t = d.age / d.life;
      d.sprite.alpha = d.alpha * (t < 0.75 ? 1 : 1 - (t - 0.75) / 0.25);
    }
  }

  private updateFloaters(dt: number): void {
    this.floaters.update(dt);
    for (let i = 0; i < this.floatTexts.length; i++) {
      const t = this.floatTexts[i];
      if (!t) continue;
      const f = this.floaters.items[i];
      if (!f) {
        t.visible = false;
        continue;
      }
      const pose = Floaters.pose(f);
      t.visible = true;
      if (t.text !== f.text) t.text = f.text;
      t.tint = f.color;
      t.position.set(pose.x, pose.y);
      t.alpha = pose.alpha;
      t.scale.set(pose.scale * (f.color === PALETTE.kill ? 1.3 : 1));
    }
  }

  /** Joueur dont le centre est à moins de 8 unités, pour un tir sans tireur connu. */
  private nearest(x: number, y: number): number | undefined {
    let best: number | undefined;
    let bestD = 8;
    for (const [id, p] of this.players) {
      const d = Math.hypot(p.sprite.root.x - x, p.sprite.root.y - y);
      if (d < bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  }

  private addRing(
    x: number,
    y: number,
    color: number,
    r0: number,
    r1: number,
    life: number,
    width: number,
  ): void {
    if (this.ringFx.length >= 24) this.ringFx.shift();
    this.ringFx.push({ x, y, color, age: 0, life, r0, r1, width });
  }

  private addDecal(
    x: number,
    y: number,
    radius: number,
    color: number,
    alpha: number,
    life: number,
    texture = this.tex.glow,
  ): void {
    const d = this.decals[this.decalCursor];
    this.decalCursor = (this.decalCursor + 1) % this.decals.length;
    if (!d) return;
    d.sprite.visible = true;
    d.sprite.texture = texture;
    d.sprite.position.set(x, y);
    d.sprite.rotation = texture === this.tex.glow ? 0 : rand(0, Math.PI * 2);
    d.sprite.scale.set((radius * 2) / texture.width);
    d.sprite.tint = color;
    d.sprite.alpha = alpha;
    d.age = 0;
    d.life = life;
    d.alpha = alpha;
  }

  private fireFx(id: number, sprite: PlayerSprite, angle: number, weapon: number): void {
    sprite.fire();
    const m = sprite.muzzlePoint(angle);
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const shotgun = weapon === 2;
    for (let i = 0; i < (shotgun ? 7 : 3); i++) {
      const a = angle + rand(-0.35, 0.35);
      const speed = rand(380, 720);
      this.sparks.spawn({
        shape: ParticleShape.Spark,
        x: m.x,
        y: m.y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        size: rand(1.6, 2.4),
        color: PALETTE.spark,
        drag: 10,
        life: rand(0.06, 0.13),
      });
    }
    for (let i = 0; i < (shotgun ? 3 : 1); i++) {
      this.debris.spawn({
        shape: ParticleShape.Smoke,
        x: m.x + dx * 4,
        y: m.y + dy * 4,
        vx: dx * rand(30, 80) + rand(-10, 10),
        vy: dy * rand(30, 80) + rand(-10, 10),
        size: rand(4, shotgun ? 9 : 6),
        color: PALETTE.smoke,
        alpha: 0.6,
        drag: 3,
        life: rand(0.4, 0.6),
      });
    }
    // Douille éjectée sur la droite de l'arme, qui roule puis s'arrête.
    const side = angle + Math.PI / 2 + rand(-0.4, 0.4);
    const speed = rand(110, 170);
    this.debris.spawn({
      shape: ParticleShape.Shell,
      x: sprite.root.x + dx * 12,
      y: sprite.root.y + dy * 12,
      vx: Math.cos(side) * speed - dx * 30,
      vy: Math.sin(side) * speed - dy * 30,
      size: shotgun ? 2.8 : 2.2,
      color: shotgun ? PALETTE.shotgunShell : PALETTE.brass,
      drag: 4.5,
      rotation: angle,
      spin: rand(18, 28) * (Math.random() < 0.5 ? -1 : 1),
      life: 1.6,
    });

    if (id === this.selfId) {
      const f = SELF_FIRE[weapon] ?? SELF_FIRE[0];
      this.crosshair.kick(f.spread);
      if (!this.calm) {
        this.kickX -= dx * f.kick;
        this.kickY -= dy * f.kick;
        if (f.trauma > 0) this.shake.add(f.trauma);
      }
    }
  }

  private wallImpactFx(x: number, y: number, dx: number, dy: number): void {
    const back = Math.atan2(-dy, -dx);
    for (let i = 0; i < 5; i++) {
      const a = back + rand(-1.1, 1.1);
      const speed = rand(150, 420);
      this.sparks.spawn({
        shape: ParticleShape.Spark,
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        size: rand(1.4, 2.2),
        color: PALETTE.spark,
        drag: 8,
        life: rand(0.1, 0.22),
      });
    }
    this.sparks.spawn({
      shape: ParticleShape.Glow,
      x,
      y,
      vx: 0,
      vy: 0,
      size: 16,
      color: PALETTE.tracerGlow,
      alpha: 0.7,
      life: 0.12,
    });
    this.debris.spawn({
      shape: ParticleShape.Smoke,
      x: x - dx * 3,
      y: y - dy * 3,
      vx: -dx * 25 + rand(-8, 8),
      vy: -dy * 25 + rand(-8, 8),
      size: rand(4, 6),
      color: PALETTE.smoke,
      alpha: 0.55,
      drag: 3,
      life: 0.5,
    });
    this.addDecal(x - dx * 2, y - dy * 2, 3.5, 0x07090c, 0.75, 14);
  }

  private hitFx(x: number, y: number, color: number, damage: number, self: boolean): void {
    for (let i = 0; i < 5; i++) {
      const a = rand(0, Math.PI * 2);
      const speed = rand(100, 240);
      this.debris.spawn({
        shape: ParticleShape.Chunk,
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        size: rand(2, 3.2),
        color: i % 2 === 0 ? color : shade(color, -0.4),
        drag: 7,
        rotation: rand(0, Math.PI),
        spin: rand(-12, 12),
        life: rand(0.35, 0.55),
      });
    }
    if (self && !this.calm) this.shake.add(0.3 + Math.min(0.3, damage * 0.012));
  }

  private deathFx(x: number, y: number, color: number, self: boolean): void {
    for (let i = 0; i < 16; i++) {
      const a = rand(0, Math.PI * 2);
      const speed = rand(140, 360);
      this.debris.spawn({
        shape: ParticleShape.Chunk,
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        size: rand(2.5, 4.8),
        color: shade(color, rand(-0.5, 0.15)),
        drag: 5,
        rotation: rand(0, Math.PI),
        spin: rand(-14, 14),
        life: rand(0.6, 1.1),
      });
    }
    for (let i = 0; i < 6; i++) {
      const a = rand(0, Math.PI * 2);
      this.debris.spawn({
        shape: ParticleShape.Smoke,
        x: x + Math.cos(a) * 6,
        y: y + Math.sin(a) * 6,
        vx: Math.cos(a) * rand(15, 60),
        vy: Math.sin(a) * rand(15, 60),
        size: rand(10, 17),
        color: 0x5d6573,
        alpha: 0.8,
        drag: 2,
        life: rand(0.8, 1.3),
      });
    }
    for (let i = 0; i < 10; i++) {
      const a = rand(0, Math.PI * 2);
      const speed = rand(220, 520);
      this.sparks.spawn({
        shape: ParticleShape.Spark,
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        size: rand(2, 3),
        color: PALETTE.spark,
        drag: 7,
        life: rand(0.2, 0.35),
      });
    }
    this.sparks.spawn({
      shape: ParticleShape.Glow,
      x,
      y,
      vx: 0,
      vy: 0,
      size: 70,
      color: shade(color, 0.3),
      alpha: 0.9,
      life: 0.35,
    });
    this.addRing(x, y, color, 12, 72, 0.45, 5);
    // Une tache de peinture à sa couleur, qui reste un moment au sol.
    this.addDecal(x, y, 26, shade(color, -0.65), 0.5, 14);
    this.addDecal(x, y, 40, shade(color, -0.15), 0.62, 14, this.tex.splat);
    if (self && !this.calm) this.shake.add(0.8);
  }

  private spawnFx(x: number, y: number, color: number): void {
    this.addRing(x, y, shade(color, 0.3), 56, 16, 0.4, 3);
    this.sparks.spawn({
      shape: ParticleShape.Glow,
      x,
      y,
      vx: 0,
      vy: 0,
      size: 60,
      color,
      alpha: 0.8,
      life: 0.45,
    });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      this.sparks.spawn({
        shape: ParticleShape.Spark,
        x: x + Math.cos(a) * 10,
        y: y + Math.sin(a) * 10,
        vx: Math.cos(a) * 140,
        vy: Math.sin(a) * 140,
        size: 2,
        color: shade(color, 0.45),
        drag: 6,
        life: 0.3,
      });
    }
  }
}
