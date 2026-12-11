/**
 * Synthétiseur de bruitages dans l'esprit de jsfxr : chaque son est décrit par
 * quelques paramètres (forme d'onde, glissando, enveloppe, filtre) et rendu en
 * échantillons au démarrage. Aucun fichier audio à télécharger ni à créditer.
 *
 * Le rendu est une fonction pure : mêmes paramètres et même graine, mêmes
 * échantillons. Il se teste donc sans navigateur.
 */

export type Wave = 'square' | 'saw' | 'triangle' | 'sine' | 'noise';

/** Une couche de son. Un bruitage peut en superposer plusieurs. */
export interface Layer {
  wave: Wave;
  /** Fréquence de départ, en Hz. Pour le bruit : cadence de tirage, donc sa brillance. */
  freq: number;
  /** Fréquence d'arrivée à la fin de la couche (glissando exponentiel). Par défaut : freq. */
  freqEnd?: number;
  /** Début de la couche après le début du son, en secondes. */
  delay?: number;
  /** Montée, palier et chute de l'enveloppe, en secondes. */
  attack: number;
  sustain: number;
  decay: number;
  /** Rapport cyclique du signal carré, entre 0 et 1. Par défaut 0,5. */
  duty?: number;
  /** Fréquence de coupure d'un filtre passe-bas, en Hz. Par défaut : aucun filtre. */
  lowpass?: number;
  /** Vibrato : profondeur (fraction de la fréquence) et vitesse (Hz). */
  vibrato?: { depth: number; rate: number };
  /** Volume de la couche, entre 0 et 1. */
  gain: number;
}

export type SoundDef = readonly Layer[];

/** Durée totale d'un son, en secondes. */
export function soundDuration(def: SoundDef): number {
  return Math.max(0, ...def.map((l) => (l.delay ?? 0) + l.attack + l.sustain + l.decay));
}

/** Rend un son en échantillons mono, entre -1 et 1. */
export function renderSound(
  def: SoundDef,
  sampleRate: number,
  seed = 1,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.ceil(soundDuration(def) * sampleRate));
  def.forEach((layer, i) => {
    addLayer(out, layer, sampleRate, mulberry32(seed + i * 7919));
  });
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.max(-1, Math.min(1, out[i] ?? 0));
  }
  return out;
}

function addLayer(out: Float32Array, l: Layer, sampleRate: number, random: () => number): void {
  const start = Math.round((l.delay ?? 0) * sampleRate);
  const length = l.attack + l.sustain + l.decay;
  const n = Math.min(out.length - start, Math.ceil(length * sampleRate));
  const ratio = (l.freqEnd ?? l.freq) / l.freq;
  const duty = l.duty ?? 0.5;
  const alpha = l.lowpass === undefined ? 1 : 1 - Math.exp((-2 * Math.PI * l.lowpass) / sampleRate);
  let phase = 0;
  let noise = random() * 2 - 1;
  let filtered = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    let f = l.freq * ratio ** (t / length);
    if (l.vibrato) f *= 1 + l.vibrato.depth * Math.sin(2 * Math.PI * l.vibrato.rate * t);
    phase += f / sampleRate;
    if (phase >= 1) {
      phase -= Math.floor(phase);
      noise = random() * 2 - 1;
    }
    const raw = oscillator(l.wave, phase, duty, noise);
    filtered += alpha * (raw - filtered);
    const idx = start + i;
    out[idx] = (out[idx] ?? 0) + filtered * envelope(t, l) * l.gain;
  }
}

function oscillator(wave: Wave, phase: number, duty: number, noise: number): number {
  switch (wave) {
    case 'square':
      return phase < duty ? 1 : -1;
    case 'saw':
      return 2 * phase - 1;
    case 'triangle':
      return 1 - 4 * Math.abs(phase - 0.5);
    case 'sine':
      return Math.sin(2 * Math.PI * phase);
    case 'noise':
      return noise;
  }
}

/** Enveloppe : montée linéaire, palier, chute en carré (un son sec qui claque). */
function envelope(t: number, l: Layer): number {
  if (t < l.attack) return t / l.attack;
  const afterAttack = t - l.attack;
  if (afterAttack < l.sustain) return 1;
  if (l.decay <= 0) return 0;
  const x = (afterAttack - l.sustain) / l.decay;
  return x >= 1 ? 0 : (1 - x) ** 2;
}

/** Générateur pseudo-aléatoire à graine : le même bruit à chaque chargement. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
