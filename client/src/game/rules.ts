// « with { type: 'json' } » : exigé par Node, qui charge ce fichier dans le
// test Playwright ; Vite l'accepte aussi.
import config from '@shared/config.json' with { type: 'json' };

/** Subdivisions d'une unité : les positions sont des entiers en dixièmes d'unité. */
export const FIXED_SCALE = 10;

/** 1/√2 écrit en dur, comme côté Go (server/internal/game/rules.go). */
const DIAGONAL_FACTOR = 0.7071067811865476;

export interface WeaponRules {
  name: string;
  damage: number;
  pellets: number;
  fireRate: number;
  magazine: number;
  reloadTime: number;
  range: number;
  /** Demi-angle maximal de dispersion, en radians. */
  spread: number;
  automatic: boolean;
}

export interface Rules {
  tickRate: number;
  inputRate: number;
  /** Rembobinage maximal de la compensation de lag, en secondes. */
  maxRewind: number;
  player: {
    maxHealth: number;
    speed: number;
    halfSize: number;
    hitRadius: number;
    regenDelay: number;
    regenPerSecond: number;
    respawnDelay: number;
    spawnProtection: number;
  };
  round: { duration: number; intermission: number };
  weapons: WeaponRules[];
}

/** Valeurs entières du déplacement, dérivées des règles exactement comme en Go. */
export interface MoveParams {
  /** Pas d'un input en ligne droite, en dixièmes d'unité. */
  step: number;
  /** Pas d'un input en diagonale, par axe. */
  diag: number;
  /** Demi-côté de la boîte de collision, en dixièmes d'unité. */
  half: number;
}

/** Règles partagées avec le serveur (shared/config.json), validées par le serveur. */
export const RULES: Rules = config;

export function moveParams(rules: Rules): MoveParams {
  const step = (rules.player.speed * FIXED_SCALE) / rules.inputRate;
  const half = rules.player.halfSize * FIXED_SCALE;
  if (!Number.isInteger(step) || !Number.isInteger(half)) {
    throw new Error('règles : vitesse et taille doivent tomber sur des dixièmes d’unité entiers');
  }
  return { step, diag: Math.floor(step * DIAGONAL_FACTOR + 0.5), half };
}
