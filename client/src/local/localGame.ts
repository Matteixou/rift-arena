import { angleToRadians } from '../game/angle';
import type { GameMap } from '../game/map';
import { Button, move } from '../game/movement';
import { raycastWalls } from '../game/raycast';
import { FIXED_SCALE, type MoveParams, type Rules } from '../game/rules';

/** Ce que le joueur demande pour un pas d'input. */
export interface LocalInput {
  buttons: number;
  angle: number;
  weapon: number;
}

/** Traînée de tir à dessiner, en unités. */
export interface Tracer {
  x: number;
  y: number;
  angle: number;
  length: number;
  /** Secondes depuis le tir. */
  age: number;
  /** Joueur qui a tiré, pour l'éclair et le recul de son arme. */
  shooter?: number;
  /** Arme (indice dans la config). */
  weapon?: number;
  /** La balle s'arrête sur un mur : étincelles et trou d'impact. */
  wall?: boolean;
}

/** Durée d'affichage d'une traînée de tir, en secondes. */
export const TRACER_LIFETIME = 0.12;

/** Identifiant du joueur de l'aperçu local, pour la scène. */
export const LOCAL_PLAYER_ID = 1;

/**
 * Partie locale, sans serveur : le déplacement est le vrai (le même code que la
 * prédiction réseau utilisera), le tir n'est qu'un aperçu visuel. Les dégâts,
 * les munitions et les éliminations sont calculés par le serveur Go et
 * arriveront avec le réseau.
 */
export class LocalGame {
  /** Position courante et précédente, en dixièmes d'unité (pour l'interpolation). */
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  angle = 0;
  weapon = 0;
  readonly tracers: Tracer[] = [];
  /** Nombre total d'inputs simulés. */
  inputs = 0;

  private readonly stepMs: number;
  private accumulator = 0;
  private cooldown = 0;
  private trigger = false;

  constructor(
    private readonly map: GameMap,
    private readonly rules: Rules,
    private readonly params: MoveParams,
    private readonly random: () => number = Math.random,
  ) {
    const spawn = map.spawns[0];
    if (!spawn) throw new Error('carte sans point d’apparition');
    this.x = this.prevX = spawn.x;
    this.y = this.prevY = spawn.y;
    this.stepMs = 1000 / rules.inputRate;
  }

  /**
   * Avance de elapsedMs en pas d'input fixes (1/inputRate s), quel que soit le
   * nombre d'images par seconde. sample est appelé une fois par pas.
   */
  update(elapsedMs: number, sample: () => LocalInput): void {
    // Au-delà de 250 ms (onglet en arrière-plan), on ne rattrape pas.
    this.accumulator = Math.min(this.accumulator + elapsedMs, 250);
    while (this.accumulator >= this.stepMs) {
      this.accumulator -= this.stepMs;
      this.step(sample());
    }
    const dt = elapsedMs / 1000;
    for (const t of this.tracers) t.age += dt;
    while (this.tracers.length > 0 && (this.tracers[0]?.age ?? 0) > TRACER_LIFETIME) {
      this.tracers.shift();
    }
  }

  /** Fraction du pas en cours, pour interpoler l'affichage entre deux pas. */
  get alpha(): number {
    return this.accumulator / this.stepMs;
  }

  private step(input: LocalInput): void {
    this.inputs++;
    this.prevX = this.x;
    this.prevY = this.y;
    this.angle = input.angle;
    if (input.weapon !== this.weapon && input.weapon < this.rules.weapons.length) {
      this.weapon = input.weapon;
    }
    const next = move(this.map, this.params, this.x, this.y, input.buttons);
    this.x = next.x;
    this.y = next.y;

    const weapon = this.rules.weapons[this.weapon];
    if (!weapon) return;
    this.cooldown = Math.max(this.cooldown - 1 / this.rules.inputRate, 0);
    const held = (input.buttons & Button.Fire) !== 0;
    const pressed = held && (weapon.automatic || !this.trigger);
    this.trigger = held;
    if (!pressed || this.cooldown > 0) return;
    this.cooldown = 1 / weapon.fireRate;
    const ox = this.x / FIXED_SCALE;
    const oy = this.y / FIXED_SCALE;
    for (let i = 0; i < weapon.pellets; i++) {
      const a = angleToRadians(input.angle) + (this.random() * 2 - 1) * weapon.spread;
      const length = raycastWalls(this.map, ox, oy, Math.cos(a), Math.sin(a), weapon.range);
      this.tracers.push({
        x: ox,
        y: oy,
        angle: a,
        length,
        age: 0,
        shooter: LOCAL_PLAYER_ID,
        weapon: this.weapon,
        wall: length < weapon.range,
      });
    }
  }
}
