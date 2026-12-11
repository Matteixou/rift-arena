/**
 * Calculs de la page de debug, sans DOM : débits sur une fenêtre glissante
 * et mise en forme des valeurs.
 */

/** Débits par seconde, à partir de compteurs cumulés relevés au fil du temps. */
export class RateMeter {
  private readonly samples: { t: number; values: readonly number[] }[] = [];

  constructor(private readonly windowMs = 1000) {}

  /**
   * Ajoute un relevé des compteurs cumulés à l'instant t (ms) et rend leurs
   * débits par seconde sur la dernière fenêtre. Le premier relevé rend des zéros.
   */
  sample(t: number, values: readonly number[]): number[] {
    this.samples.push({ t, values: [...values] });
    // On garde un relevé au moins aussi vieux que la fenêtre, pour la couvrir.
    while (this.samples.length > 2 && (this.samples[1]?.t ?? t) <= t - this.windowMs) {
      this.samples.shift();
    }
    const first = this.samples[0];
    const dt = first ? t - first.t : 0;
    return values.map((v, i) => (first && dt > 0 ? ((v - (first.values[i] ?? v)) * 1000) / dt : 0));
  }
}

const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

/** Nombre à la française, une décimale au plus. */
export function formatNumber(v: number): string {
  return number.format(v);
}

/** Débit en Ko/s (1 Ko = 1 024 octets). */
export function formatKilobytes(bytesPerSecond: number): string {
  return `${formatNumber(bytesPerSecond / 1024)} Ko/s`;
}

/** Durée donnée en microsecondes : en µs sous la milliseconde, en ms au-delà. */
export function formatMicros(us: number): string {
  return us < 1000 ? `${Math.round(us)} µs` : `${formatNumber(us / 1000)} ms`;
}

/**
 * Retard d'affichage des autres joueurs : écart entre le dernier tick reçu
 * et le tick affiché, en millisecondes.
 */
export function renderDelayMs(
  latestTick: number | null,
  renderTick: number | null,
  tickRate: number,
): number | null {
  if (latestTick === null || renderTick === null) return null;
  return Math.max(0, ((latestTick - renderTick) * 1000) / tickRate);
}

/**
 * Rembobinage demandé au serveur par le dernier input appliqué, avec le
 * plafond au-delà duquel le serveur le borne.
 */
export function describeRewind(rewindMs: number | null, maxMs: number, enabled: boolean): string {
  if (!enabled) return 'coupée : tirs jugés au présent';
  if (rewindMs === null) return '…';
  const ms = Math.round(Math.max(rewindMs, 0));
  return ms > maxMs ? `${ms} ms, borné à ${maxMs} ms` : `${ms} ms (plafond ${maxMs} ms)`;
}
