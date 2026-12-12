/**
 * Couleurs des joueurs : palette Okabe-Ito, conçue pour rester distinguable
 * par les personnes daltoniennes, complétée de deux teintes neutres.
 */
export const PLAYER_COLORS = [
  0xe69f00, // orange
  0x56b4e9, // bleu ciel
  0x009e73, // vert bleuté
  0xf0e442, // jaune
  0x0072b2, // bleu
  0xd55e00, // vermillon
  0xcc79a7, // rose pourpre
  0xffffff, // blanc
  0x999999, // gris
  0x8c564b, // brun
] as const;

export function playerColor(index: number): number {
  return PLAYER_COLORS[index % PLAYER_COLORS.length] ?? 0xffffff;
}

export const PALETTE = {
  background: 0x0b0d11,
  // Sol : béton bleuté froid, pour que les joueurs et les tirs ressortent. Ces
  // couleurs sont celles d'un sol en pleine lumière : l'éclairage (lighting.ts)
  // les assombrit loin des lampes.
  floor: 0x2c3440,
  floorAlt: 0x2f3743,
  floorDark: 0x29303b,
  wallTop: 0x4f5b72,
  wallFront: 0x2d3443,
  wallLight: 0x7988a8,
  crate: 0x9c6b37,
  crateDark: 0x5a3a1c,
  crateLight: 0xd6a15f,
  spawn: 0x56b4e9,
  // Tirs : cœur presque blanc, halo chaud.
  tracer: 0xfff5dc,
  tracerGlow: 0xffaa45,
  spark: 0xffcf73,
  smoke: 0x8d97a8,
  brass: 0xd9b04c,
  shotgunShell: 0xc0412f,
  hit: 0xffffff,
  kill: 0xff5a36,
  // Barre de vie : la longueur porte l'information, la couleur ne fait qu'appuyer.
  healthHigh: 0x56b4e9,
  healthMid: 0xf0e442,
  healthLow: 0xd55e00,
} as const;
