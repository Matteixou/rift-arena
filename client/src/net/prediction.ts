import type { GameMap } from '../game/map';
import { move } from '../game/movement';
import type { MoveParams } from '../game/rules';
import type { InputMessage } from './protocol';

/** Inputs gardés au plus en attente de confirmation (2 s à 60 inputs/s). */
const MAX_PENDING = 120;

/**
 * Prédiction du joueur local. Chaque input est appliqué tout de suite avec la
 * même fonction de déplacement que le serveur, puis, à chaque snapshot, on
 * repart de la position du serveur et on rejoue les inputs qu'il n'a pas
 * encore appliqués (réconciliation). Le calcul étant entier et identique des
 * deux côtés, une prédiction juste ne produit aucune correction.
 */
export class Predictor {
  /** Position prédite et position au pas précédent, en dixièmes d'unité. */
  x = 0;
  y = 0;
  prevX = 0;
  prevY = 0;
  /** Écart corrigé au dernier snapshot, en dixièmes d'unité. */
  lastCorrection = 0;
  /** Snapshots qui ont corrigé la prédiction d'un joueur en vie (prédiction active). */
  corrections = 0;
  /** Désactivée, la position affichée est celle du serveur, en retard (démo). */
  enabled = true;
  /**
   * Rembobinage demandé au serveur par le dernier input qu'il a appliqué, en
   * ticks : écart entre le tick où il l'a appliqué et l'instant vu. null si
   * cet input ne demandait pas de compensation de lag.
   */
  rewindTicks: number | null = null;

  private pending: InputMessage[] = [];
  private seq = 0;
  private alive = false;

  constructor(
    private readonly map: GameMap,
    private readonly params: MoveParams,
  ) {}

  /** Inputs envoyés que le serveur n'a pas encore appliqués. */
  get pendingCount(): number {
    return this.pending.length;
  }

  /**
   * Numérote un input et l'applique localement si le joueur est en vie. view
   * est l'instant affiché des autres joueurs, en ticks fractionnaires ; 0 (ou
   * moins d'un tick) fait juger les tirs au présent.
   */
  next(buttons: number, angle: number, weapon: number, view = 0): InputMessage {
    const viewTick = view >= 1 ? Math.floor(view) : 0;
    const viewFrac = viewTick > 0 ? Math.min(255, Math.floor((view - viewTick) * 256)) : 0;
    const input: InputMessage = { seq: ++this.seq, buttons, angle, weapon, viewTick, viewFrac };
    this.pending.push(input);
    if (this.pending.length > MAX_PENDING) this.pending.shift();
    this.prevX = this.x;
    this.prevY = this.y;
    if (this.alive && this.enabled) {
      const p = move(this.map, this.params, this.x, this.y, buttons);
      this.x = p.x;
      this.y = p.y;
    }
    return input;
  }

  /**
   * Repart de l'état du serveur et rejoue les inputs qu'il n'a pas encore
   * appliqués. tick est celui du snapshot : le serveur a appliqué l'input
   * lastSeq juste avant de l'avancer, au tick précédent.
   */
  reconcile(serverX: number, serverY: number, lastSeq: number, alive: boolean, tick = 0): void {
    while (this.pending.length > 0 && (this.pending[0]?.seq ?? Infinity) <= lastSeq) {
      const done = this.pending.shift();
      if (done?.seq === lastSeq && tick > 0) {
        this.rewindTicks =
          done.viewTick > 0 ? tick - 1 - (done.viewTick + done.viewFrac / 256) : null;
      }
    }
    let x = serverX;
    let y = serverY;
    // Mort, le serveur ignore les inputs : on ne prédit rien.
    if (alive && this.enabled) {
      for (const input of this.pending)
        ({ x, y } = move(this.map, this.params, x, y, input.buttons));
    }
    const dx = x - this.x;
    const dy = y - this.y;
    this.lastCorrection = Math.hypot(dx, dy);
    if (!this.enabled) this.lastCorrection = 0;
    if (this.enabled && this.alive && alive && this.lastCorrection > 0) this.corrections++;
    this.alive = alive;
    this.x = x;
    this.y = y;
    // Le pas précédent suit la correction : pas de traînée à l'écran.
    this.prevX += dx;
    this.prevY += dy;
  }
}
