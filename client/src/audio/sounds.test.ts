import { describe, expect, it } from 'vitest';
import { RULES } from '../game/rules';
import { HEARING_RANGE, SOUNDS, spatialMix, WEAPON_SOUNDS, type SoundName } from './sounds';
import { renderSound, soundDuration, type SoundDef } from './synth';

const RATE = 48000;

function peak(samples: Float32Array): number {
  let p = 0;
  for (const s of samples) p = Math.max(p, Math.abs(s));
  return p;
}

function rms(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / samples.length);
}

describe('synthèse des bruitages', () => {
  it('rend la durée prévue, délais compris', () => {
    const def: SoundDef = [
      { wave: 'sine', freq: 440, attack: 0.01, sustain: 0.05, decay: 0.1, gain: 1 },
      { wave: 'square', freq: 220, attack: 0, sustain: 0.1, decay: 0.1, gain: 0.5, delay: 0.3 },
    ];
    expect(soundDuration(def)).toBeCloseTo(0.5);
    expect(renderSound(def, RATE)).toHaveLength(Math.ceil(0.5 * RATE));
  });

  it('donne les mêmes échantillons pour la même graine', () => {
    const def = SOUNDS.shotgun;
    expect(renderSound(def, RATE, 3)).toEqual(renderSound(def, RATE, 3));
    expect(renderSound(def, RATE, 3)).not.toEqual(renderSound(def, RATE, 4));
  });

  it('finit en silence, sans clic à la coupure', () => {
    for (const name of Object.keys(SOUNDS) as SoundName[]) {
      const samples = renderSound(SOUNDS[name], RATE);
      const tail = samples.subarray(samples.length - 32);
      expect(peak(tail), name).toBeLessThan(0.01);
    }
  });

  it('ne sature pas et ne reste pas muet', () => {
    for (const name of Object.keys(SOUNDS) as SoundName[]) {
      const samples = renderSound(SOUNDS[name], RATE);
      expect(samples.every(Number.isFinite), name).toBe(true);
      expect(peak(samples), name).toBeLessThanOrEqual(1);
      expect(rms(samples), name).toBeGreaterThan(0.01);
    }
  });

  it('garde des sons courts, pour ne pas s’empiler pendant une rafale', () => {
    const fastest = Math.max(...RULES.weapons.map((w) => w.fireRate));
    expect(soundDuration(SOUNDS.rifle)).toBeLessThan(1 / fastest);
    for (const name of Object.keys(SOUNDS) as SoundName[]) {
      expect(soundDuration(SOUNDS[name]), name).toBeLessThan(1);
    }
  });

  it('a un son de tir par arme', () => {
    expect(WEAPON_SOUNDS).toHaveLength(RULES.weapons.length);
  });
});

describe('position des sons', () => {
  it('joue à plein volume au centre, sans décalage', () => {
    expect(spatialMix(0, 0)).toEqual({ gain: 1, pan: 0 });
  });

  it('baisse avec la distance et se tait hors de portée', () => {
    const near = spatialMix(200, 0).gain;
    const far = spatialMix(800, 0).gain;
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
    expect(spatialMix(HEARING_RANGE, 0).gain).toBe(0);
    expect(spatialMix(0, HEARING_RANGE * 2).gain).toBe(0);
  });

  it('place le son du côté du tireur', () => {
    expect(spatialMix(-300, 0).pan).toBeLessThan(0);
    expect(spatialMix(300, 0).pan).toBeGreaterThan(0);
    expect(spatialMix(0, 300).pan).toBe(0);
    expect(Math.abs(spatialMix(5000, 0).pan)).toBeLessThanOrEqual(0.8);
  });
});
