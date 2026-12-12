import { describe, expect, it } from 'vitest';
import type { ScoreEntry } from '../net/protocol';
import { ranks, roundResult } from './roundResult';

const entry = (id: number, name: string, kills: number, deaths: number): ScoreEntry => ({
  id,
  name,
  kills,
  deaths,
});

describe('ranks', () => {
  it('donne le même rang aux ex æquo et saute les suivants', () => {
    const scores = [
      entry(1, 'Ana', 5, 1),
      entry(2, 'Bob', 3, 2),
      entry(3, 'Cleo', 3, 2),
      entry(4, 'Dan', 3, 4),
    ];
    expect(ranks(scores)).toEqual([1, 2, 2, 4]);
  });
});

describe('roundResult', () => {
  const scores = [entry(1, 'Ana', 5, 1), entry(2, 'Bob', 3, 2), entry(3, 'Cleo', 1, 4)];

  it('annonce la victoire au premier', () => {
    expect(roundResult(scores, 1)).toEqual({
      title: 'Victoire',
      detail: 'Tu gagnes la manche avec 5 éliminations',
      won: true,
    });
  });

  it('annonce sa place et le gagnant aux autres', () => {
    expect(roundResult(scores, 3)).toEqual({
      title: '3e place',
      detail: 'Ana gagne la manche avec 5 éliminations',
      won: false,
    });
  });

  it('annonce une égalité en tête', () => {
    const tied = [entry(1, 'Ana', 1, 2), entry(2, 'Bob', 1, 2), entry(3, 'Cleo', 0, 1)];
    expect(roundResult(tied, 2)).toEqual({
      title: 'Égalité',
      detail: 'Ana, Bob : 1 élimination',
      won: true,
    });
    expect(roundResult(tied, 3).won).toBe(false);
  });

  it('reste neutre sans élimination, sans score ou sans joueur local', () => {
    expect(roundResult([], null).title).toBe('Fin de manche');
    expect(roundResult([entry(1, 'Ana', 0, 0)], 1).detail).toBe('Aucune élimination');
    expect(roundResult(scores, null).title).toBe('Fin de manche');
  });
});
