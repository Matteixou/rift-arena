/**
 * Crée un élément. Le texte passe par textContent : aucun pseudo ni aucune
 * donnée venue du réseau ne peut injecter de HTML.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Change le texte seulement s'il a changé, pour ne pas toucher au DOM à chaque image. */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}
