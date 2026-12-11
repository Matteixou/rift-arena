import { describe, expect, it } from 'vitest';
import { parseLeaderboard, parseServerMetrics } from './api';

describe('parseServerMetrics', () => {
  it('accepte la réponse du serveur et refuse le reste', () => {
    const ok = {
      rooms: 1,
      players: 2,
      lastTickMicros: 30,
      maxTickMicros: 400,
      bytesOut: 9,
      heap: 1,
    };
    expect(parseServerMetrics(ok)).toEqual({
      rooms: 1,
      players: 2,
      lastTickMicros: 30,
      maxTickMicros: 400,
      bytesOut: 9,
    });
    expect(parseServerMetrics({ ...ok, rooms: '1' })).toBeNull();
    expect(parseServerMetrics({ ...ok, players: Number.NaN })).toBeNull();
    expect(parseServerMetrics(null)).toBeNull();
    expect(parseServerMetrics('ok')).toBeNull();
  });
});

describe('parseLeaderboard', () => {
  const ok = {
    period: 'week',
    from: '2026-12-10',
    to: '2026-12-16',
    entries: [{ rank: 1, nickname: '<b>Alice</b>', kills: 7, deaths: 2, day: '2026-12-14' }],
  };

  it('accepte la réponse du serveur, pseudo compris tel quel', () => {
    expect(parseLeaderboard(ok)).toEqual(ok);
    expect(parseLeaderboard({ ...ok, entries: [] })).toEqual({ ...ok, entries: [] });
  });

  it('refuse une réponse mal formée', () => {
    const entry = ok.entries[0];
    for (const bad of [
      null,
      'ok',
      { ...ok, period: 'year' },
      { ...ok, from: '10/12/2026' },
      { ...ok, to: 3 },
      { ...ok, entries: 'aucune' },
      { ...ok, entries: [null] },
      { ...ok, entries: [{ ...entry, kills: -1 }] },
      { ...ok, entries: [{ ...entry, rank: 1.5 }] },
      { ...ok, entries: [{ ...entry, nickname: 42 }] },
      { ...ok, entries: [{ ...entry, deaths: '2' }] },
      { ...ok, entries: [{ ...entry, day: 'hier' }] },
    ]) {
      expect(parseLeaderboard(bad)).toBeNull();
    }
  });
});
