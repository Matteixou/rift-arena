import { describe, expect, it } from 'vitest';
import { closeMessage, formatElapsed, roundLabel } from './lobby';

describe('écran titre', () => {
  it('écrit la durée des manches en minutes quand elle tombe juste', () => {
    expect(roundLabel(180)).toBe('3 min');
    expect(roundLabel(90)).toBe('90 s');
  });

  it('affiche le temps d’attente du serveur en minutes et secondes', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(7.9)).toBe('0:07');
    expect(formatElapsed(72)).toBe('1:12');
    expect(formatElapsed(-3)).toBe('0:00');
  });

  it('propose un autre salon seulement quand le salon est plein ou fermé', () => {
    expect(closeMessage(4001).offerNewRoom).toBe(true);
    expect(closeMessage(4004).offerNewRoom).toBe(true);
    expect(closeMessage(4029).offerNewRoom).toBe(false);
    expect(closeMessage(1006).text).toBe('Connexion au serveur perdue.');
  });

  it('revérifie le serveur après un redémarrage ou une coupure, pas après un refus', () => {
    expect(closeMessage(1001).serverLost).toBe(true);
    expect(closeMessage(1006).serverLost).toBe(true);
    expect(closeMessage(4001).serverLost).toBeFalsy();
    expect(closeMessage(4005).serverLost).toBeFalsy();
  });
});
