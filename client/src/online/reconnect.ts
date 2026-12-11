import { CloseCode } from '../net/protocol';

/**
 * Reconnexion automatique (US-08). Les délais tiennent ensemble, avec ceux du
 * serveur (shared/protocol.md, « Reprise après une coupure ») :
 *
 * - le client juge la connexion muette après 3 s sans trame (SILENCE_MS) ;
 * - le serveur la juge morte au plus tard 5 s après la coupure (un ping
 *   toutes les 2 s, 3 s pour répondre) et garde la place 15 s à partir de là ;
 * - le client réessaie pendant 20 s, toutes les secondes au plus.
 *
 * La place est donc gardée au moins 15 s après la coupure : un joueur coupé
 * moins de 10 s la reprend, même si une tentative lancée pendant la coupure
 * reste bloquée 3 s avant d'être abandonnée.
 */
export const RECONNECT_WINDOW_MS = 20_000;

/** Délai avant la tentative n (1 = la première) : tout de suite, 0,5 s, puis 1 s. */
export function retryDelay(attempt: number): number {
  if (attempt <= 1) return 0;
  return attempt === 2 ? 500 : 1000;
}

/**
 * La connexion d'une partie en cours s'est perdue sans que le serveur l'ait
 * fermée : réseau coupé (1006), fermeture sans code (1005), ou connexion
 * muette abandonnée par le client (Silence). Le joueur tente de reprendre sa
 * place. Toute fermeture décidée par le serveur (salon fermé, joueur trop
 * lent, place reprise ailleurs) est définitive.
 */
export function connectionLost(code: number): boolean {
  return code === CloseCode.Abnormal || code === CloseCode.NoStatus || code === CloseCode.Silence;
}

/**
 * Pendant la reconnexion, une tentative ratée est retentée si le réseau est
 * encore coupé, ou si le serveur n'a pas encore libéré l'ancienne connexion
 * (trop de connexions depuis cette adresse).
 */
export function retryable(code: number): boolean {
  return connectionLost(code) || code === CloseCode.TooMany;
}
