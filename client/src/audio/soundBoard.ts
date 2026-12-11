import { SOUNDS, spatialMix, type SoundName } from './sounds';
import { renderSound } from './synth';

/**
 * Ce dont le jeu a besoin pour faire du bruit. La partie en ligne ne connaît
 * que cette interface : elle tourne aussi sous Node, dans les tests de bout en
 * bout, où il n'y a pas de WebAudio.
 */
export interface SoundSink {
  /**
   * Joue un son. `at` : position de la source par rapport au joueur, en unités
   * de la carte, pour régler volume et stéréo ; absent, le son est au centre.
   */
  play(name: SoundName, at?: { dx: number; dy: number }): void;
}

/** Sons superposés au plus : au-delà, les nouveaux sont ignorés. */
const MAX_VOICES = 24;

/**
 * Lecteur WebAudio. Les navigateurs refusent le son avant un geste de
 * l'utilisateur : rien n'est créé avant unlock(), appelé sur le premier clic
 * ou la première touche. Toute erreur rend le jeu muet, jamais bloqué.
 */
export class SoundBoard implements SoundSink {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<SoundName, AudioBuffer>();
  private voices = 0;
  private broken = false;

  constructor(private volume: number) {}

  /** Crée le contexte audio et rend les sons. Sans effet après le premier appel réussi. */
  unlock(): void {
    if (this.broken) return;
    try {
      if (!this.ctx) {
        const Ctor = globalThis.AudioContext as typeof AudioContext | undefined;
        if (!Ctor) {
          this.broken = true;
          return;
        }
        const ctx = new Ctor();
        const master = ctx.createGain();
        master.gain.value = this.volume;
        master.connect(ctx.destination);
        for (const name of Object.keys(SOUNDS) as SoundName[]) {
          const samples = renderSound(SOUNDS[name], ctx.sampleRate);
          const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
          buffer.copyToChannel(samples, 0);
          this.buffers.set(name, buffer);
        }
        this.ctx = ctx;
        this.master = master;
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => undefined);
      }
    } catch {
      this.broken = true;
    }
  }

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.master) this.master.gain.value = volume;
  }

  play(name: SoundName, at?: { dx: number; dy: number }): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || ctx.state !== 'running' || this.volume === 0) return;
    if (this.voices >= MAX_VOICES) return;
    const buffer = this.buffers.get(name);
    if (!buffer) return;
    const mix = at ? spatialMix(at.dx, at.dy) : { gain: 1, pan: 0 };
    if (mix.gain <= 0.01) return;
    try {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = mix.gain;
      const panner = ctx.createStereoPanner();
      panner.pan.value = mix.pan;
      source.connect(gain).connect(panner).connect(master);
      this.voices++;
      source.onended = () => {
        this.voices--;
        source.disconnect();
        gain.disconnect();
        panner.disconnect();
      };
      source.start();
    } catch {
      // Un son raté ne doit pas interrompre la partie.
    }
  }
}
