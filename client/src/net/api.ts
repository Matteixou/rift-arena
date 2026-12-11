/** Adresse HTTP du serveur : VITE_SERVER_URL, ou la page elle-même (proxy Vite en dev). */
export function serverUrl(): string {
  const configured = import.meta.env.VITE_SERVER_URL;
  return (configured && configured.length > 0 ? configured : location.origin).replace(/\/$/, '');
}

/** Adresse WebSocket d'un salon. */
export function roomSocketUrl(server: string, code: string): string {
  return `${server.replace(/^http/, 'ws')}/ws?room=${encodeURIComponent(code)}`;
}

/** Codes de salon : 6 caractères sans ambiguïté de lecture (pas de 0, o, 1, l, i). */
export const ROOM_CODE_PATTERN = /^[abcdefghjkmnpqrstuvwxyz23456789]{6}$/;

/**
 * Attend que le serveur réponde à /healthz. L'offre gratuite s'endort après
 * 15 min sans trafic et met environ une minute à se réveiller : onSlow est
 * appelé si la première réponse tarde.
 */
export async function waitForServer(server: string, onSlow: () => void): Promise<void> {
  const slowTimer = setTimeout(onSlow, 3000);
  try {
    for (;;) {
      try {
        const res = await fetch(`${server}/healthz`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) return;
      } catch {
        // serveur endormi ou injoignable : on réessaie
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  } finally {
    clearTimeout(slowTimer);
  }
}

export class ApiError extends Error {
  override name = 'ApiError';
}

/** Crée un salon et rend son code. */
export async function createRoom(server: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${server}/api/rooms`, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ApiError('Serveur injoignable.');
  }
  if (res.status === 429) throw new ApiError('Trop de salons créés : réessaie dans une minute.');
  if (!res.ok) throw new ApiError('Le serveur est complet : réessaie plus tard.');
  const body = (await res.json()) as { code?: unknown };
  if (typeof body.code !== 'string' || !ROOM_CODE_PATTERN.test(body.code)) {
    throw new ApiError('Réponse inattendue du serveur.');
  }
  return body.code;
}

/** Mesures du serveur, lues sur /debug/metrics. */
export interface ServerMetrics {
  rooms: number;
  players: number;
  lastTickMicros: number;
  maxTickMicros: number;
  bytesOut: number;
}

/** Vérifie la forme de la réponse de /debug/metrics. */
export function parseServerMetrics(data: unknown): ServerMetrics | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  const keys = ['rooms', 'players', 'lastTickMicros', 'maxTickMicros', 'bytesOut'] as const;
  if (!keys.every((k) => typeof d[k] === 'number' && Number.isFinite(d[k]))) return null;
  return {
    rooms: d.rooms as number,
    players: d.players as number,
    lastTickMicros: d.lastTickMicros as number,
    maxTickMicros: d.maxTickMicros as number,
    bytesOut: d.bytesOut as number,
  };
}

/** Mesures du serveur (/debug/metrics), ou null s'il ne répond pas. */
export async function fetchServerMetrics(
  server: string,
  signal?: AbortSignal,
): Promise<ServerMetrics | null> {
  try {
    const res = await fetch(`${server}/debug/metrics`, { signal, cache: 'no-store' });
    return res.ok ? parseServerMetrics(await res.json()) : null;
  } catch {
    return null;
  }
}

/** Période du classement global : le jour (UTC) ou les 7 derniers jours. */
export type LeaderboardPeriod = 'day' | 'week';

/** Une ligne du classement : la meilleure manche d'un pseudo sur la période. */
export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  kills: number;
  deaths: number;
  /** Jour de cette manche, AAAA-MM-JJ (UTC). */
  day: string;
}

/** Réponse de GET /api/leaderboard. */
export interface Leaderboard {
  period: LeaderboardPeriod;
  from: string;
  to: string;
  entries: LeaderboardEntry[];
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** Vérifie la forme de la réponse de /api/leaderboard. */
export function parseLeaderboard(data: unknown): Leaderboard | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.period !== 'day' && d.period !== 'week') return null;
  if (typeof d.from !== 'string' || !DAY_PATTERN.test(d.from)) return null;
  if (typeof d.to !== 'string' || !DAY_PATTERN.test(d.to)) return null;
  if (!Array.isArray(d.entries)) return null;
  const entries: LeaderboardEntry[] = [];
  for (const raw of d.entries as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const e = raw as Record<string, unknown>;
    if (
      !isCount(e.rank) ||
      typeof e.nickname !== 'string' ||
      !isCount(e.kills) ||
      !isCount(e.deaths) ||
      typeof e.day !== 'string' ||
      !DAY_PATTERN.test(e.day)
    ) {
      return null;
    }
    entries.push({
      rank: e.rank,
      nickname: e.nickname,
      kills: e.kills,
      deaths: e.deaths,
      day: e.day,
    });
  }
  return { period: d.period, from: d.from, to: d.to, entries };
}

/**
 * Classement global, ou null si le serveur n'en a pas (lancé sans base) ou
 * ne répond pas : l'accueil le cache alors.
 */
export async function fetchLeaderboard(
  server: string,
  period: LeaderboardPeriod,
  signal?: AbortSignal,
): Promise<Leaderboard | null> {
  try {
    const res = await fetch(`${server}/api/leaderboard?period=${period}`, {
      signal: signal ?? AbortSignal.timeout(10_000),
    });
    return res.ok ? parseLeaderboard(await res.json()) : null;
  } catch {
    return null;
  }
}
