import { describe, expect, it } from 'vitest';
import { parseServerMetrics } from './api';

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
