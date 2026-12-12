/**
 * Caméra : quelle part de la carte l'écran montre, et où.
 *
 * Tous les écrans voient à peu près la même surface de jeu (VIEW_WIDTH ×
 * VIEW_HEIGHT unités) : un grand écran grossit l'image au lieu d'en montrer
 * plus, ce qui garde les personnages lisibles et la partie équitable.
 */

/** Surface visible, en unités. Le pistolet porte à 700 : un demi-écran plus le regard. */
export const VIEW_WIDTH = 960;
export const VIEW_HEIGHT = 540;
const MIN_ZOOM = 0.7;
const MAX_ZOOM = 2.5;
/** Côté d'une tuile, en unités : le zoom en fait un nombre entier de pixels. */
const TILE = 48;

/** Regard vers la visée : part de l'écart pointeur-centre, et plafond, en unités. */
export const LOOK_FACTOR = 0.2;
export const LOOK_MAX = 170;

/**
 * Zoom (pixels CSS par unité) pour un écran de width × height pixels CSS.
 * Arrondi pour qu'une tuile couvre un nombre entier de pixels physiques : les
 * joints du sol ne scintillent pas quand la caméra bouge.
 */
export function viewZoom(width: number, height: number, dpr = 1): number {
  const fit = Math.min(width / VIEW_WIDTH, height / VIEW_HEIGHT);
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, fit));
  const tilePixels = Math.max(1, Math.round(TILE * zoom * dpr));
  return tilePixels / (TILE * dpr);
}

/**
 * Position à l'écran (pixels) de l'origine du monde sur un axe, pour centrer
 * target (unités) sans montrer le vide au-delà du bord de la carte.
 */
export function cameraOffset(target: number, viewport: number, mapSize: number, zoom = 1): number {
  const size = mapSize * zoom;
  if (size <= viewport) return (viewport - size) / 2;
  const centered = viewport / 2 - target * zoom;
  return Math.min(0, Math.max(viewport - size, centered));
}

/**
 * Décalage de la caméra vers la visée sur un axe, en unités : pointer et
 * viewport en pixels, la caméra regarde un peu devant le joueur.
 */
export function lookOffset(pointer: number, viewport: number, zoom: number): number {
  const v = ((pointer - viewport / 2) / zoom) * LOOK_FACTOR;
  return Math.max(-LOOK_MAX, Math.min(LOOK_MAX, v));
}
