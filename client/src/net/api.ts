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
