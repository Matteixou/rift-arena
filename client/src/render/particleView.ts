import { Container, Sprite, Texture } from 'pixi.js';
import { clamp01, easeOutCubic, type Particle, ParticleShape, type Particles } from './fx';
import type { FxTextures } from './textures';

/**
 * Affiche un réservoir de particules : un sprite par case, créé une fois.
 * Les sprites partagent quelques textures, donc PixiJS les dessine en un
 * seul lot par calque.
 */
export class ParticleView {
  readonly layer = new Container();
  private readonly sprites: Sprite[];

  constructor(
    private readonly pool: Particles,
    private readonly tex: FxTextures,
    additive: boolean,
  ) {
    this.sprites = pool.items.map(() => {
      const s = new Sprite(tex.glow);
      s.anchor.set(0.5);
      s.visible = false;
      if (additive) s.blendMode = 'add';
      this.layer.addChild(s);
      return s;
    });
  }

  render(): void {
    const items = this.pool.items;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      const s = this.sprites[i];
      if (!p || !s) continue;
      if (!p.alive) {
        s.visible = false;
        continue;
      }
      s.visible = true;
      s.position.set(p.x, p.y);
      s.tint = p.color;
      pose(s, p, this.tex);
    }
  }
}

function pose(s: Sprite, p: Particle, tex: FxTextures): void {
  const t = clamp01(p.age / p.life);
  // Les éclats et les douilles restent nets puis s'effacent sur la fin.
  const late = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
  switch (p.shape) {
    case ParticleShape.Spark: {
      const speed = Math.hypot(p.vx, p.vy);
      s.texture = tex.streak;
      s.rotation = Math.atan2(p.vy, p.vx);
      s.scale.set((p.size * 1.5 + speed * 0.03) / 32, p.size / 8);
      s.alpha = p.alpha * (1 - t * t);
      break;
    }
    case ParticleShape.Smoke: {
      const r = p.size * (1 + 1.6 * easeOutCubic(t));
      s.texture = tex.glow;
      s.rotation = 0;
      s.scale.set(r / 32);
      s.alpha = p.alpha * 0.4 * (1 - t);
      break;
    }
    case ParticleShape.Glow: {
      const r = p.size * (0.7 + 0.5 * easeOutCubic(t));
      s.texture = tex.glow;
      s.rotation = 0;
      s.scale.set(r / 32);
      s.alpha = p.alpha * (1 - t) * (1 - t);
      break;
    }
    case ParticleShape.Chunk:
      s.texture = Texture.WHITE;
      s.rotation = p.rotation;
      s.scale.set(p.size * (1 - 0.4 * t));
      s.alpha = p.alpha * late;
      break;
    case ParticleShape.Shell:
      s.texture = Texture.WHITE;
      s.rotation = p.rotation;
      s.scale.set(p.size * 1.8, p.size * 0.8);
      s.alpha = p.alpha * late;
      break;
  }
}
