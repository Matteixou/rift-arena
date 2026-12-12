/**
 * Copie un texte, à appeler depuis un clic. Rend false si rien n'a marché.
 *
 * L'iframe d'itch.io n'a pas le droit d'utiliser navigator.clipboard : on
 * passe alors par l'ancienne commande « copy », qui n'a besoin que du clic.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyWithSelection(text);
  }
}

function copyWithSelection(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(field);
  field.select();
  try {
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- seul moyen dans une iframe sans permission
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}
