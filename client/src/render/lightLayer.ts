import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { GameMap } from '../game/map';
import { bakeLight, type Light, RIFT_COLOR, riftCenter, riftPath } from './lighting';
import type { FxTextures } from './textures';

/**
 * Lumière du décor, calculée une fois (lighting.ts) : une image à basse
 * résolution, étirée sur la carte et multipliée au sol, aux murs et aux caisses.
 */
export function lightSprite(map: GameMap, lights: readonly Light[]): Sprite {
  const light = bakeLight(map, lights, 4);
  const canvas = document.createElement('canvas');
  canvas.width = light.cols;
  canvas.height = light.rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2D indisponible');
  const image = ctx.createImageData(light.cols, light.rows);
  const n = light.cols * light.rows;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) {
      image.data[i * 4 + k] = Math.min(255, Math.round((light.data[i * 3 + k] ?? 0) * 255));
    }
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  const sprite = new Sprite(Texture.from(canvas));
  sprite.scale.set(light.cell);
  sprite.blendMode = 'multiply';
  return sprite;
}

/**
 * Halo des lampes et lueur de la faille, ajoutés par-dessus la lumière : l'air
 * semble éclairé, et la faille respire (update).
 */
export class Glows {
  readonly layer = new Container();
  private readonly rift: Sprite;
  private readonly crack = new Graphics();

  constructor(map: GameMap, lights: readonly Light[], tex: FxTextures) {
    this.layer.blendMode = 'add';
    for (const l of lights) {
      if (l.color === RIFT_COLOR) continue;
      const s = new Sprite(tex.glow);
      s.anchor.set(0.5);
      s.tint = l.color;
      s.alpha = 0.05;
      s.blendMode = 'add';
      s.position.set(l.x, l.y);
      s.scale.set((l.radius * 0.55) / 32);
      this.layer.addChild(s);
    }
    const c = riftCenter(map);
    this.rift = new Sprite(tex.glow);
    this.rift.anchor.set(0.5);
    this.rift.tint = RIFT_COLOR;
    this.rift.position.set(c.x, c.y);
    this.rift.blendMode = 'add';
    this.crack.blendMode = 'add';
    this.rift.scale.set(200 / 32, 120 / 32);
    for (const line of riftPath(map)) {
      this.crack
        .poly(line, false)
        .stroke({ width: 7, color: RIFT_COLOR, cap: 'round', join: 'round' });
    }
    this.layer.addChild(this.rift, this.crack);
  }

  /** time en secondes. calm : la faille brille sans palpiter. */
  update(time: number, calm: boolean): void {
    const beat = calm ? 0.5 : 0.5 + 0.5 * Math.sin(time * 2.1) * (0.8 + 0.2 * Math.sin(time * 7.3));
    this.rift.alpha = 0.22 + 0.16 * beat;
    this.crack.alpha = 0.35 + 0.35 * beat;
  }
}
