import { describe, expect, it } from 'vitest';
import { emptyLeaderboardText, leaderboardCaption } from './leaderboard';

describe('classement de l’accueil', () => {
  it('décrit la période', () => {
    const day = { period: 'day' as const, from: '2026-12-16', to: '2026-12-16', entries: [] };
    expect(leaderboardCaption(day)).toBe('Meilleure manche de chaque joueur le 2026-12-16 (UTC)');
    expect(leaderboardCaption({ ...day, period: 'week', from: '2026-12-10' })).toBe(
      'Meilleure manche de chaque joueur du 2026-12-10 au 2026-12-16 (UTC)',
    );
  });

  it('a un message pour chaque période vide', () => {
    expect(emptyLeaderboardText('day')).toContain('aujourd’hui');
    expect(emptyLeaderboardText('week')).toContain('7 derniers jours');
  });
});
