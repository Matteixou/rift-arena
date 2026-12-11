import { describe, expect, it } from 'vitest';
import { volumeLabel } from './settings';

describe('fenêtre des réglages', () => {
  it('affiche le volume en pourcentage, et « Muet » à zéro', () => {
    expect(volumeLabel(0)).toBe('Muet');
    expect(volumeLabel(0.05)).toBe('5 %');
    expect(volumeLabel(0.6)).toBe('60 %');
    expect(volumeLabel(1)).toBe('100 %');
  });
});
