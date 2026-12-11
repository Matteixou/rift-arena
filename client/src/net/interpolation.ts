import { Flag, type PlayerState, type Snapshot } from './protocol';

/** Joueur distant tel qu'on l'affiche, entre deux snapshots. */
export interface RemotePlayer {
  id: number;
  /** En dixièmes d'unité, non entiers entre deux snapshots. */
  x: number;
  y: number;
  /** Visée, en radians. */
  angle: number;
  health: number;
  weapon: number;
  flags: number;
}

/** Au-delà de cet écart (en dixièmes), c'est une réapparition : pas d'interpolation. */
const TELEPORT = 1000;

/** Écart à la cible (en ticks) au-delà duquel le temps d'affichage saute au lieu de rattraper. */
const MAX_DRIFT_TICKS = 30;

/** Snapshots gardés au plus (3 s à 30 Hz). */
const MAX_BUFFER = 90;

/** Joueur d'un snapshot, visée convertie en radians. */
export function toRemote(p: PlayerState): RemotePlayer {
  return { ...p, angle: (p.angle / 256) * Math.PI * 2 };
}

/**
 * Interpolation des joueurs distants : on les affiche un peu dans le passé
 * (delayTicks), entre les deux snapshots qui encadrent cet instant. Un paquet
 * en retard ne fait donc pas sauter l'affichage.
 *
 * Le temps d'affichage avance avec l'horloge locale et rattrape doucement sa
 * cible (dernier tick reçu moins le retard), à ±10 % de vitesse. S'il n'y a
 * plus de snapshot, il s'arrête au dernier reçu : on n'extrapole jamais.
 */
export class Interpolator {
  /** Tick affiché, fractionnaire ; null avant le premier snapshot. */
  renderTick: number | null = null;
  private readonly buffer: Snapshot[] = [];

  constructor(
    private readonly tickRate: number,
    private readonly delayTicks: number,
  ) {}

  push(snap: Snapshot): void {
    const last = this.buffer.at(-1);
    if (last && snap.tick <= last.tick) return;
    this.buffer.push(snap);
    // On ne garde qu'un snapshot antérieur au temps d'affichage.
    const t = this.renderTick ?? -Infinity;
    while (this.buffer.length > 2 && (this.buffer[1]?.tick ?? Infinity) <= t) this.buffer.shift();
    if (this.buffer.length > MAX_BUFFER) this.buffer.splice(0, this.buffer.length - MAX_BUFFER);
  }

  /**
   * Avance le temps d'affichage de dtMs. Rend les snapshots franchis, dont les
   * événements (tirs des autres) sont à montrer maintenant.
   */
  advance(dtMs: number): Snapshot[] {
    const last = this.buffer.at(-1);
    if (!last) return [];
    const target = last.tick - this.delayTicks;
    const before = this.renderTick;
    if (before === null || Math.abs(target - before) > MAX_DRIFT_TICKS) {
      this.renderTick = target;
      return [];
    }
    const rate = 1 + Math.max(-0.1, Math.min(0.1, (target - before) * 0.1));
    const now = Math.min(before + ((dtMs * this.tickRate) / 1000) * rate, last.tick);
    this.renderTick = now;
    return this.buffer.filter((s) => s.tick > before && s.tick <= now);
  }

  /** Joueurs au temps d'affichage. */
  sample(): RemotePlayer[] {
    const t = this.renderTick;
    if (t === null) return [];
    let i = 0;
    while (i + 1 < this.buffer.length && (this.buffer[i + 1]?.tick ?? Infinity) <= t) i++;
    const a = this.buffer[i];
    const b = this.buffer[i + 1];
    if (!a) return [];
    if (!b || t <= a.tick) return a.players.map(toRemote);
    const f = (t - a.tick) / (b.tick - a.tick);
    const next = new Map(b.players.map((p) => [p.id, p]));
    return a.players.map((pa) => {
      const pb = next.get(pa.id);
      const jumped =
        !pb ||
        Math.abs(pb.x - pa.x) + Math.abs(pb.y - pa.y) > TELEPORT ||
        ((pa.flags ^ pb.flags) & Flag.Dead) !== 0;
      if (jumped) return toRemote(pa);
      const turn = ((pb.angle - pa.angle + 384) % 256) - 128; // plus court chemin
      return {
        ...pa,
        x: pa.x + (pb.x - pa.x) * f,
        y: pa.y + (pb.y - pa.y) * f,
        angle: ((pa.angle + turn * f) / 256) * Math.PI * 2,
      };
    });
  }
}
