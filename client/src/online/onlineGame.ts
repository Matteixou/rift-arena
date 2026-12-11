import type { SoundSink } from '../audio/soundBoard';
import { type SoundName, WEAPON_SOUNDS } from '../audio/sounds';
import { angleToRadians } from '../game/angle';
import type { GameMap } from '../game/map';
import { Button } from '../game/movement';
import { raycastWalls } from '../game/raycast';
import { FIXED_SCALE, type MoveParams, type Rules } from '../game/rules';
import { type LocalInput, TRACER_LIFETIME, type Tracer } from '../local/localGame';
import { Interpolator, type RemotePlayer, toRemote } from '../net/interpolation';
import { Predictor } from '../net/prediction';
import {
  encodeInputs,
  encodePing,
  EventKind,
  type InputMessage,
  MAX_INPUTS_PER_MESSAGE,
  Flag,
  type GameEvent,
  Phase,
  type PlayerState,
  type ScoreEntry,
  type ServerMessage,
  type Snapshot,
} from '../net/protocol';

/** Aucun son : tests et harnais de bout en bout, sans WebAudio. */
const SILENT: SoundSink = { play: () => undefined };

/** Son de tir d'une arme, le pistolet à défaut. */
function shotSound(weapon: number): SoundName {
  return WEAPON_SOUNDS[weapon] ?? 'pistol';
}

/** Retard d'affichage des autres joueurs (cahier des charges, section 5). */
export const INTERPOLATION_DELAY_MS = 100;

/** Au-delà, un retard d'images n'est pas rattrapé (onglet en arrière-plan). */
const MAX_INPUTS_PER_FRAME = 6;
const PING_INTERVAL_MS = 1000;
const FEED_SIZE = 5;
export const FEED_LIFETIME = 6;
export const MARKER_LIFETIME = 0.25;

/** Élimination à afficher dans le fil. */
export interface KillNotice {
  killerId: number;
  victimId: number;
  killer: string;
  victim: string;
  /** Secondes depuis l'élimination. */
  age: number;
}

/** Marque d'impact sur un adversaire touché, en unités. */
export interface HitMarker {
  x: number;
  y: number;
  age: number;
  /** Joueur touché. */
  target: number;
  /** Dégâts du tick (plombs additionnés). */
  damage: number;
  /** Le coup a éliminé la cible. */
  kill: boolean;
}

/**
 * Partie en ligne, sans DOM ni socket : elle produit les inputs à cadence
 * fixe (60 par seconde), prédit le joueur local, interpole les autres et tient
 * l'état affiché (scores, fil des éliminations, effets). Les messages du
 * serveur arrivent par handle, les octets à envoyer partent par send.
 */
export class OnlineGame {
  selfId: number | null = null;
  readonly predictor: Predictor;
  readonly interpolator: Interpolator;
  /** Dernier snapshot reçu : état de référence pour le HUD. */
  latest: Snapshot | null = null;
  scores: ScoreEntry[] = [];
  readonly tracers: Tracer[] = [];
  readonly markers: HitMarker[] = [];
  readonly feed: KillNotice[] = [];
  /** Aller-retour mesuré, en millisecondes. */
  ping: number | null = null;
  /** Visée et arme du dernier input. */
  aim = 0;
  weapon = 0;
  /** Secondes depuis la mort du joueur local, null s'il est en vie. */
  deadFor: number | null = null;
  killerName: string | null = null;
  /** Secondes restantes de l'effet « touché ». */
  damageFlash = 0;
  inputsSent = 0;
  /**
   * Désactivée (page de debug), les autres joueurs sont affichés au dernier
   * snapshot reçu : sans retard ajouté, mais par saccades.
   */
  interpolate = true;
  /**
   * Désactivée (page de debug), les inputs ne disent pas quel instant le
   * joueur voyait : le serveur juge ses tirs au présent.
   */
  lagCompensation = true;
  /**
   * Inputs par message : 2 par défaut, soit 30 messages par seconde au lieu de
   * 60, deux fois moins à lire pour le serveur. 1 envoie chaque input seul.
   * Un input mis de côté part avec le suivant, produit au plus un pas d'input
   * (16,7 ms de jeu) plus tard : il ne peut pas rester en attente.
   */
  inputsPerMessage: 1 | 2 = MAX_INPUTS_PER_MESSAGE;

  /** Bruitages de la partie ; la session branche le vrai lecteur. */
  sounds: SoundSink = SILENT;

  private accumulator = 0;
  /** Drapeaux du joueur au snapshot précédent : réapparition et rechargement. */
  private prevFlags: number | null = null;
  /** Sons déjà joués pour le snapshot en cours : chacun une fois au plus. */
  private readonly heard = new Set<SoundName>();
  /** Inputs prêts, pas encore envoyés. */
  private readonly outbox: InputMessage[] = [];
  private pingClock = PING_INTERVAL_MS;
  private cooldown = 0;
  private trigger = false;
  private readonly stepMs: number;

  constructor(
    private readonly map: GameMap,
    private readonly rules: Rules,
    params: MoveParams,
    private readonly send: (bytes: Uint8Array<ArrayBuffer>) => void,
    private readonly now: () => number = () => performance.now(),
    private readonly random: () => number = Math.random,
  ) {
    this.predictor = new Predictor(map, params);
    this.interpolator = new Interpolator(
      rules.tickRate,
      Math.round((INTERPOLATION_DELAY_MS * rules.tickRate) / 1000),
    );
    this.stepMs = 1000 / rules.inputRate;
  }

  /** État du joueur local dans le dernier snapshot. */
  get self(): PlayerState | undefined {
    return this.latest?.players.find((p) => p.id === this.selfId);
  }

  get alive(): boolean {
    const self = this.self;
    return self !== undefined && (self.flags & Flag.Dead) === 0;
  }

  /** Fraction du pas d'input en cours, pour afficher le joueur local entre deux pas. */
  get alpha(): number {
    return this.accumulator / this.stepMs;
  }

  nameOf(id: number): string {
    return this.scores.find((s) => s.id === id)?.name ?? `#${id}`;
  }

  /** Autres joueurs, au temps d'affichage (100 ms dans le passé). */
  remotePlayers(): RemotePlayer[] {
    const players = this.interpolate
      ? this.interpolator.sample()
      : (this.latest?.players.map(toRemote) ?? []);
    return players.filter((p) => p.id !== this.selfId);
  }

  /**
   * Instant où les autres joueurs sont affichés, en ticks fractionnaires, à
   * joindre aux inputs pour la compensation de lag ; 0 pour le présent.
   */
  viewTime(): number {
    if (!this.lagCompensation) return 0;
    if (!this.interpolate) return this.latest?.tick ?? 0;
    return this.interpolator.renderTick ?? 0;
  }

  /** Tous les joueurs à leur position du dernier snapshot, en dixièmes (page de debug). */
  serverPositions(): readonly PlayerState[] {
    return this.latest?.players ?? [];
  }

  handle(msg: ServerMessage): void {
    switch (msg.type) {
      case 'welcome':
        this.selfId = msg.playerId;
        break;
      case 'pong':
        this.ping = (clock32(this.now()) - msg.clientTime) >>> 0;
        break;
      case 'score':
        this.scores = msg.entries;
        break;
      case 'snapshot':
        this.onSnapshot(msg);
        break;
    }
  }

  /**
   * Avance de dtMs : inputs à cadence fixe, temps d'affichage des autres,
   * ping, effets. sample est appelé une fois par input.
   */
  update(dtMs: number, sample: () => LocalInput): void {
    this.accumulator += dtMs;
    for (let n = 0; this.accumulator >= this.stepMs; n++) {
      if (n === MAX_INPUTS_PER_FRAME) {
        this.accumulator = 0;
        break;
      }
      this.accumulator -= this.stepMs;
      this.step(sample());
    }

    const crossed = this.interpolator.advance(dtMs);
    if (crossed.length > 0) this.showRemoteShots(crossed);

    this.pingClock += dtMs;
    if (this.pingClock >= PING_INTERVAL_MS && this.selfId !== null) {
      this.pingClock = 0;
      this.send(encodePing(clock32(this.now())));
    }

    const dt = dtMs / 1000;
    age(this.tracers, dt, TRACER_LIFETIME);
    age(this.markers, dt, MARKER_LIFETIME);
    age(this.feed, dt, FEED_LIFETIME);
    if (this.deadFor !== null) this.deadFor += dt;
    this.damageFlash = Math.max(0, this.damageFlash - dt);
  }

  private step(input: LocalInput): void {
    if (this.selfId === null) return;
    this.aim = input.angle;
    this.weapon = input.weapon;
    // Les inputs partent avant que le temps d'affichage n'avance dans update :
    // l'instant joint est celui de l'image que le joueur avait sous les yeux.
    const view = this.viewTime();
    this.outbox.push(this.predictor.next(input.buttons, input.angle, input.weapon, view));
    if (this.outbox.length >= this.inputsPerMessage) this.flushInputs();
    this.inputsSent++;
    this.predictFire(input);
  }

  private flushInputs(): void {
    this.send(encodeInputs(this.outbox));
    this.outbox.length = 0;
  }

  /**
   * Traînées de ses propres tirs, tout de suite : le serveur décide des dégâts,
   * mais le joueur voit son tir sans attendre l'aller-retour.
   */
  private predictFire(input: LocalInput): void {
    const weapon = this.rules.weapons[input.weapon];
    this.cooldown = Math.max(this.cooldown - 1 / this.rules.inputRate, 0);
    const held = (input.buttons & Button.Fire) !== 0;
    const pressed = held && (weapon?.automatic === true || !this.trigger);
    const justPressed = held && !this.trigger;
    this.trigger = held;
    const self = this.self;
    const snap = this.latest;
    if (!weapon || !self || !snap) return;
    const ready =
      (self.flags & (Flag.Dead | Flag.Reloading)) === 0 &&
      snap.phase === Phase.Playing &&
      self.weapon === input.weapon;
    if (ready && snap.ammo === 0) {
      // Gâchette pressée chargeur vide : un clic, une fois par pression.
      if (justPressed) this.sounds.play('empty');
      return;
    }
    if (!ready || !pressed || this.cooldown > 1e-9) return;
    this.cooldown = 1 / weapon.fireRate;
    const ox = this.predictor.x / FIXED_SCALE;
    const oy = this.predictor.y / FIXED_SCALE;
    this.addTracers(self.id, input.weapon, ox, oy, angleToRadians(input.angle), weapon.range);
    this.sounds.play(shotSound(input.weapon));
  }

  private onSnapshot(snap: Snapshot): void {
    this.heard.clear();
    this.latest = snap;
    this.interpolator.push(snap);
    const self = this.self;
    if (self) {
      const alive = (self.flags & Flag.Dead) === 0;
      this.predictor.reconcile(self.x, self.y, snap.lastSeq, alive, snap.tick);
      if (alive) {
        this.deadFor = null;
        this.killerName = null;
      } else {
        this.deadFor ??= 0;
      }
      this.flagSounds(self.flags, snap);
    }
    for (const e of snap.events) this.onEvent(e, snap);
  }

  /**
   * Son d'un événement, une fois par snapshot : trois tireurs qui touchent le
   * joueur dans le même tick donnent un seul « aïe », pas trois sons
   * identiques superposés qui saturent.
   */
  private playOnce(name: SoundName): void {
    if (this.heard.has(name)) return;
    this.heard.add(name);
    this.sounds.play(name);
  }

  /** Sons tirés des drapeaux du joueur : réapparition, début de rechargement. */
  private flagSounds(flags: number, snap: Snapshot): void {
    const prev = this.prevFlags;
    this.prevFlags = flags;
    if (prev === null) return;
    const roundStart = snap.events.some((e) => e.kind === EventKind.RoundStart);
    if ((prev & Flag.Dead) !== 0 && (flags & Flag.Dead) === 0 && !roundStart) {
      this.playOnce('respawn');
    }
    if ((prev & Flag.Reloading) === 0 && (flags & Flag.Reloading) !== 0) {
      this.playOnce('reload');
    }
  }

  private onEvent(e: GameEvent, snap: Snapshot): void {
    switch (e.kind) {
      case EventKind.Hit:
        if (e.target === this.selfId) {
          this.damageFlash = 0.3;
          this.playOnce('hurt');
        }
        if (e.actor === this.selfId && e.target !== this.selfId) this.playOnce('hit');
        if (e.actor === this.selfId) {
          const target =
            this.interpolator.sample().find((p) => p.id === e.target) ??
            snap.players.find((p) => p.id === e.target);
          if (target) {
            this.markers.push({
              x: target.x / FIXED_SCALE,
              y: target.y / FIXED_SCALE,
              age: 0,
              target: e.target,
              damage: e.damage,
              kill: false,
            });
          }
        }
        break;
      case EventKind.Kill:
        this.feed.push({
          killerId: e.actor,
          victimId: e.target,
          killer: this.nameOf(e.actor),
          victim: this.nameOf(e.target),
          age: 0,
        });
        if (this.feed.length > FEED_SIZE) this.feed.shift();
        if (e.target === this.selfId) {
          this.killerName = this.nameOf(e.actor);
          this.playOnce('death');
        }
        if (e.actor === this.selfId) {
          this.markKill(e.target);
          if (e.target !== this.selfId) this.playOnce('kill');
        }
        break;
      case EventKind.RoundStart:
        this.feed.length = 0;
        this.playOnce('roundStart');
        break;
      case EventKind.RoundEnd:
        this.playOnce('roundEnd');
        break;
    }
  }

  /** Tirs des autres joueurs, montrés quand l'affichage atteint leur tick. */
  private showRemoteShots(crossed: readonly Snapshot[]): void {
    const shown = new Map(this.interpolator.sample().map((p) => [p.id, p]));
    for (const snap of crossed) {
      for (const e of snap.events) {
        if (e.kind !== EventKind.Shot || e.actor === this.selfId) continue;
        const shooter = shown.get(e.actor);
        const weapon = this.rules.weapons[e.weapon];
        if (!shooter || !weapon) continue;
        const sx = shooter.x / FIXED_SCALE;
        const sy = shooter.y / FIXED_SCALE;
        this.addTracers(e.actor, e.weapon, sx, sy, angleToRadians(e.angle), e.distance);
        this.sounds.play(shotSound(e.weapon), {
          dx: sx - this.predictor.x / FIXED_SCALE,
          dy: sy - this.predictor.y / FIXED_SCALE,
        });
      }
    }
  }

  /** La marque du dernier coup porté à target devient une élimination. */
  private markKill(target: number): void {
    for (let i = this.markers.length - 1; i >= 0; i--) {
      const m = this.markers[i];
      if (m?.target === target) {
        m.kill = true;
        return;
      }
    }
  }

  private addTracers(
    shooter: number,
    weaponIndex: number,
    ox: number,
    oy: number,
    angle: number,
    maxLength: number,
  ): void {
    const weapon = this.rules.weapons[weaponIndex];
    if (!weapon) return;
    const { pellets, spread } = weapon;
    for (let i = 0; i < pellets; i++) {
      const a = angle + (pellets > 1 || spread > 0 ? (this.random() * 2 - 1) * spread : 0);
      const length = raycastWalls(this.map, ox, oy, Math.cos(a), Math.sin(a), maxLength);
      // Arrêtée avant sa distance : la balle a heurté un mur.
      const wall = length < maxLength - 0.01;
      this.tracers.push({
        x: ox,
        y: oy,
        angle: a,
        length,
        age: 0,
        shooter,
        weapon: weaponIndex,
        wall,
      });
    }
  }
}

/** Horloge en millisecondes sur 32 bits, pour Ping et Pong. */
function clock32(ms: number): number {
  return Math.round(ms) >>> 0;
}

/** Vieillit des effets et retire ceux qui ont dépassé leur durée de vie. */
function age(items: { age: number }[], dt: number, lifetime: number): void {
  for (const item of items) item.age += dt;
  let keep = 0;
  for (const item of items) if (item.age <= lifetime) items[keep++] = item;
  items.length = keep;
}
