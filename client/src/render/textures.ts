import { Texture } from 'pixi.js';

/**
 * Textures des effets, dessinées une fois au démarrage avec le canvas 2D :
 * aucun fichier à télécharger. Elles sont blanches et prennent leur couleur
 * par teinte (tint), pour servir à tous les joueurs.
 */
export interface FxTextures {
  /** Disque au bord adouci : lueurs, fumée, ombres, taches. */
  glow: Texture;
  /** Trait effilé, plus lumineux à l'avant : étincelles. */
  streak: Texture;
  /** Éclair de bouche, tourné vers +x, sa base au tiers gauche. */
  flash: Texture;
  /** Bords de l'écran assombris. */
  vignette: Texture;
  /** Tache de peinture avec ses gouttes : ce que laisse un joueur éliminé. */
  splat: Texture;
}

/**
 * Résolution des textes du monde (pseudos, dégâts) : la caméra les grossit
 * jusqu'à 2,5 fois, ils sont donc dessinés plus fin que l'écran.
 */
export const TEXT_RESOLUTION = Math.min(
  4,
  Math.ceil((typeof window === 'undefined' ? 1 : window.devicePixelRatio) * 2),
);

/** Abscisse de la base de l'éclair dans sa texture, en fraction de la largeur. */
export const FLASH_ANCHOR_X = 0.28;

function canvas2d(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2D indisponible');
  return { canvas, ctx };
}

function glowTexture(): Texture {
  const { canvas, ctx } = canvas2d(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.6)');
  g.addColorStop(0.65, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return Texture.from(canvas);
}

function streakTexture(): Texture {
  const { canvas, ctx } = canvas2d(32, 8);
  const g = ctx.createLinearGradient(0, 0, 32, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.75, 'rgba(255,255,255,1)');
  g.addColorStop(1, 'rgba(255,255,255,0.7)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(16, 4, 16, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();
  return Texture.from(canvas);
}

function flashTexture(): Texture {
  const { canvas, ctx } = canvas2d(64, 48);
  const bx = 64 * FLASH_ANCHOR_X;
  ctx.shadowColor = 'white';
  ctx.shadowBlur = 5;
  ctx.fillStyle = 'white';
  // Langue de feu vers l'avant, deux pointes sur les côtés.
  ctx.beginPath();
  ctx.moveTo(bx - 4, 24);
  ctx.lineTo(bx + 6, 17);
  ctx.lineTo(62, 24);
  ctx.lineTo(bx + 6, 31);
  ctx.closePath();
  ctx.moveTo(bx + 2, 22);
  ctx.lineTo(bx + 12, 3);
  ctx.lineTo(bx + 9, 22);
  ctx.closePath();
  ctx.moveTo(bx + 2, 26);
  ctx.lineTo(bx + 12, 45);
  ctx.lineTo(bx + 9, 26);
  ctx.closePath();
  ctx.fill();
  const core = ctx.createRadialGradient(bx + 6, 24, 0, bx + 6, 24, 12);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.shadowBlur = 0;
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, 64, 48);
  return Texture.from(canvas);
}

function vignetteTexture(): Texture {
  const { canvas, ctx } = canvas2d(256, 256);
  const g = ctx.createRadialGradient(128, 128, 70, 128, 128, 182);
  g.addColorStop(0, 'rgba(4,6,10,0)');
  g.addColorStop(0.5, 'rgba(4,6,10,0.2)');
  g.addColorStop(1, 'rgba(4,6,10,0.7)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return Texture.from(canvas);
}

/** Hasard fixe : la tache a toujours la même forme. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function splatTexture(): Texture {
  const { canvas, ctx } = canvas2d(128, 128);
  const rnd = seeded(7);
  ctx.fillStyle = 'white';
  // Un corps irrégulier fait de disques qui se chevauchent…
  for (let i = 0; i < 14; i++) {
    const a = rnd() * Math.PI * 2;
    const d = rnd() * 18;
    ctx.beginPath();
    ctx.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 12 + rnd() * 12, 0, Math.PI * 2);
    ctx.fill();
  }
  // … des coulures vers l'extérieur, et des gouttes plus loin.
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2;
    const len = 30 + rnd() * 26;
    const w = 3 + rnd() * 4;
    ctx.beginPath();
    ctx.moveTo(64 + Math.cos(a + 0.15) * 20, 64 + Math.sin(a + 0.15) * 20);
    ctx.lineTo(64 + Math.cos(a) * len, 64 + Math.sin(a) * len);
    ctx.lineTo(64 + Math.cos(a - 0.15) * 20, 64 + Math.sin(a - 0.15) * 20);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(64 + Math.cos(a) * len, 64 + Math.sin(a) * len, w, 0, Math.PI * 2);
    ctx.fill();
    const far = len + 6 + rnd() * 10;
    ctx.beginPath();
    ctx.arc(64 + Math.cos(a) * far, 64 + Math.sin(a) * far, 1.5 + rnd() * 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  return Texture.from(canvas);
}

export function createTextures(): FxTextures {
  return {
    glow: glowTexture(),
    streak: streakTexture(),
    flash: flashTexture(),
    vignette: vignetteTexture(),
    splat: splatTexture(),
  };
}
