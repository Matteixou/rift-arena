import type { SoundDef } from './synth';

/**
 * Les bruitages du jeu. Chaque arme a un son qui la reconnaît à l'oreille :
 * le pistolet claque, le fusil d'assaut est court et sec, le fusil à pompe
 * gronde. Les sons d'information (touche, élimination) sont tonals, pour se
 * détacher des tirs.
 */
export const SOUNDS = {
  pistol: [
    {
      wave: 'noise',
      freq: 9000,
      freqEnd: 1800,
      attack: 0,
      sustain: 0.01,
      decay: 0.13,
      lowpass: 5200,
      gain: 0.55,
    },
    {
      wave: 'square',
      freq: 240,
      freqEnd: 70,
      attack: 0,
      sustain: 0.005,
      decay: 0.1,
      lowpass: 1800,
      gain: 0.35,
    },
  ],
  rifle: [
    {
      wave: 'noise',
      freq: 10000,
      freqEnd: 2500,
      attack: 0,
      sustain: 0.005,
      decay: 0.075,
      lowpass: 6500,
      gain: 0.45,
    },
    {
      wave: 'square',
      freq: 190,
      freqEnd: 85,
      attack: 0,
      sustain: 0.004,
      decay: 0.06,
      lowpass: 1500,
      gain: 0.3,
    },
  ],
  shotgun: [
    {
      wave: 'noise',
      freq: 4500,
      freqEnd: 500,
      attack: 0,
      sustain: 0.02,
      decay: 0.32,
      lowpass: 3200,
      gain: 0.6,
    },
    { wave: 'sine', freq: 120, freqEnd: 38, attack: 0, sustain: 0.02, decay: 0.26, gain: 0.55 },
    {
      wave: 'noise',
      freq: 2500,
      attack: 0.002,
      sustain: 0,
      decay: 0.03,
      lowpass: 2500,
      gain: 0.2,
      delay: 0.42,
    },
  ],
  /** Un de vos tirs touche. */
  hit: [
    {
      wave: 'sine',
      freq: 1900,
      freqEnd: 1500,
      attack: 0.001,
      sustain: 0.01,
      decay: 0.05,
      gain: 0.3,
    },
  ],
  /** Vous avez éliminé quelqu'un : deux notes qui montent. */
  kill: [
    {
      wave: 'square',
      freq: 740,
      attack: 0.002,
      sustain: 0.05,
      decay: 0.05,
      duty: 0.25,
      lowpass: 4000,
      gain: 0.22,
    },
    {
      wave: 'square',
      freq: 1109,
      attack: 0.002,
      sustain: 0.08,
      decay: 0.16,
      duty: 0.25,
      lowpass: 4000,
      gain: 0.22,
      delay: 0.08,
    },
  ],
  /** Vous êtes touché. */
  hurt: [
    {
      wave: 'saw',
      freq: 320,
      freqEnd: 110,
      attack: 0,
      sustain: 0.02,
      decay: 0.12,
      lowpass: 1800,
      gain: 0.35,
    },
    {
      wave: 'noise',
      freq: 1600,
      freqEnd: 500,
      attack: 0,
      sustain: 0.01,
      decay: 0.08,
      lowpass: 2000,
      gain: 0.2,
    },
  ],
  /** Vous êtes éliminé. */
  death: [
    {
      wave: 'saw',
      freq: 420,
      freqEnd: 55,
      attack: 0,
      sustain: 0.08,
      decay: 0.55,
      lowpass: 1400,
      vibrato: { depth: 0.06, rate: 11 },
      gain: 0.4,
    },
  ],
  /** Début et fin du rechargement : chargeur qui sort, chargeur qui rentre. */
  reload: [
    { wave: 'noise', freq: 5000, attack: 0, sustain: 0.005, decay: 0.03, lowpass: 4500, gain: 0.3 },
    {
      wave: 'square',
      freq: 520,
      freqEnd: 430,
      attack: 0,
      sustain: 0.01,
      decay: 0.03,
      lowpass: 3000,
      gain: 0.12,
      delay: 0.01,
    },
    {
      wave: 'noise',
      freq: 6500,
      attack: 0,
      sustain: 0.008,
      decay: 0.04,
      lowpass: 5000,
      gain: 0.35,
      delay: 0.24,
    },
  ],
  /** Gâchette pressée chargeur vide. */
  empty: [
    {
      wave: 'square',
      freq: 2200,
      attack: 0,
      sustain: 0.004,
      decay: 0.02,
      lowpass: 4500,
      gain: 0.16,
    },
  ],
  /** Réapparition. */
  respawn: [
    {
      wave: 'triangle',
      freq: 330,
      freqEnd: 990,
      attack: 0.02,
      sustain: 0.1,
      decay: 0.22,
      vibrato: { depth: 0.02, rate: 7 },
      gain: 0.3,
    },
  ],
  /** Début de manche : arpège montant. */
  roundStart: [
    {
      wave: 'square',
      freq: 523,
      attack: 0.002,
      sustain: 0.08,
      decay: 0.05,
      duty: 0.25,
      lowpass: 3500,
      gain: 0.2,
    },
    {
      wave: 'square',
      freq: 659,
      attack: 0.002,
      sustain: 0.08,
      decay: 0.05,
      duty: 0.25,
      lowpass: 3500,
      gain: 0.2,
      delay: 0.12,
    },
    {
      wave: 'square',
      freq: 784,
      attack: 0.002,
      sustain: 0.14,
      decay: 0.25,
      duty: 0.25,
      lowpass: 3500,
      gain: 0.2,
      delay: 0.24,
    },
  ],
  /** Fin de manche : arpège descendant. */
  roundEnd: [
    {
      wave: 'square',
      freq: 784,
      attack: 0.002,
      sustain: 0.1,
      decay: 0.05,
      duty: 0.25,
      lowpass: 3500,
      gain: 0.2,
    },
    {
      wave: 'square',
      freq: 659,
      attack: 0.002,
      sustain: 0.1,
      decay: 0.05,
      duty: 0.25,
      lowpass: 3500,
      gain: 0.2,
      delay: 0.15,
    },
    {
      wave: 'square',
      freq: 523,
      attack: 0.002,
      sustain: 0.2,
      decay: 0.4,
      duty: 0.25,
      lowpass: 3500,
      gain: 0.2,
      delay: 0.3,
    },
  ],
} as const satisfies Record<string, SoundDef>;

export type SoundName = keyof typeof SOUNDS;

/** Son de tir de chaque arme, dans l'ordre de shared/config.json. */
export const WEAPON_SOUNDS: readonly SoundName[] = ['pistol', 'rifle', 'shotgun'];

/** Distance (unités de la carte) au-delà de laquelle un tir ne s'entend plus. */
export const HEARING_RANGE = 1400;

/**
 * Volume et position stéréo d'un son émis à (dx, dy) du joueur, en unités de
 * la carte. Le volume baisse avec la distance, le son vient de gauche ou de
 * droite selon le côté de l'écran.
 */
export function spatialMix(
  dx: number,
  dy: number,
  range = HEARING_RANGE,
): { gain: number; pan: number } {
  const distance = Math.hypot(dx, dy);
  const near = Math.max(0, 1 - distance / range);
  return { gain: near * near, pan: Math.max(-1, Math.min(1, dx / (range / 2))) * 0.8 };
}
