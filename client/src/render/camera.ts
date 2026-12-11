/** Décalage de la caméra sur un axe : centrée sur le joueur, sans montrer le vide. */
export function cameraOffset(target: number, viewport: number, mapSize: number): number {
  if (mapSize <= viewport) return (viewport - mapSize) / 2;
  const centered = viewport / 2 - target;
  return Math.min(0, Math.max(viewport - mapSize, centered));
}
