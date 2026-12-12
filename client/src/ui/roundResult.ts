import type { ScoreEntry } from '../net/protocol';

/** Ce que l'écran de fin annonce au-dessus du classement. */
export interface RoundResult {
  title: string;
  detail: string;
  /** Le joueur local a gagné : l'écran prend la couleur d'accent. */
  won: boolean;
}

/**
 * Rang affiché de chaque ligne du classement, déjà trié par le serveur : mêmes
 * éliminations et mêmes morts donnent le même rang (1, 2, 2, 4…).
 */
export function ranks(scores: readonly ScoreEntry[]): number[] {
  const out: number[] = [];
  scores.forEach((s, i) => {
    const prev = scores[i - 1];
    const tied = prev !== undefined && prev.kills === s.kills && prev.deaths === s.deaths;
    out.push(tied ? (out[i - 1] ?? i + 1) : i + 1);
  });
  return out;
}

/** Résultat de la manche, vu par le joueur local. */
export function roundResult(scores: readonly ScoreEntry[], selfId: number | null): RoundResult {
  const best = scores[0];
  if (!best || best.kills === 0) {
    return { title: 'Fin de manche', detail: 'Aucune élimination', won: false };
  }
  const rank = ranks(scores);
  const winners = scores.filter((_, i) => rank[i] === 1);
  const own = scores.findIndex((s) => s.id === selfId);
  const won = own >= 0 && rank[own] === 1;
  const count = `${best.kills} élimination${best.kills > 1 ? 's' : ''}`;

  if (winners.length > 1) {
    return { title: 'Égalité', detail: `${winners.map((w) => w.name).join(', ')} : ${count}`, won };
  }
  if (won) return { title: 'Victoire', detail: `Tu gagnes la manche avec ${count}`, won };
  return {
    title: own >= 0 ? `${rank[own]}e place` : 'Fin de manche',
    detail: `${best.name} gagne la manche avec ${count}`,
    won,
  };
}
