import { describe, expect, it } from 'vitest';
import { CloseCode } from '../net/protocol';
import { SILENCE_MS } from '../net/socket';
import { connectionLost, RECONNECT_WINDOW_MS, retryable, retryDelay } from './reconnect';

describe('reconnexion', () => {
  it('ne reprend la place qu’après une coupure, jamais après une fermeture du serveur', () => {
    for (const code of [CloseCode.Abnormal, CloseCode.NoStatus, CloseCode.Silence]) {
      expect(connectionLost(code)).toBe(true);
    }
    const final = [
      CloseCode.Normal,
      CloseCode.GoingAway,
      CloseCode.BadPacket,
      CloseCode.RoomFull,
      CloseCode.BadName,
      CloseCode.RoomUnknown,
      CloseCode.TooSlow,
      CloseCode.Flood,
      CloseCode.Replaced,
      CloseCode.TooMany,
    ];
    for (const code of final) expect(connectionLost(code)).toBe(false);
  });

  it('pendant la reconnexion, retente aussi « trop de connexions », pas le reste', () => {
    expect(retryable(CloseCode.TooMany)).toBe(true);
    expect(retryable(CloseCode.Abnormal)).toBe(true);
    expect(retryable(CloseCode.RoomUnknown)).toBe(false);
    expect(retryable(CloseCode.RoomFull)).toBe(false);
    expect(retryable(CloseCode.Replaced)).toBe(false);
  });

  it('réessaie tout de suite, puis au plus toutes les secondes', () => {
    expect([1, 2, 3, 10].map(retryDelay)).toEqual([0, 500, 1000, 1000]);
  });

  it('une coupure de 10 s laisse le temps de revenir avant la fin du délai du serveur', () => {
    const outage = 10_000;
    const serverGrace = 15_000; // room.Config.ReconnectGrace, compté dès la coupure au pire
    // Pire cas : une tentative lancée juste avant le retour du réseau reste
    // bloquée jusqu'au chien de garde, puis la suivante attend 1 s.
    const back = outage + SILENCE_MS + retryDelay(99);
    expect(back).toBeLessThan(serverGrace);
    // Et le client essaie encore à ce moment-là.
    expect(back - SILENCE_MS).toBeLessThan(RECONNECT_WINDOW_MS);
  });
});
