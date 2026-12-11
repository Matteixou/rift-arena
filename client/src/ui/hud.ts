import type { WeaponRules } from '../game/rules';

/**
 * Interface par-dessus le canevas, en DOM. Les textes passent par textContent :
 * aucun pseudo ni aucune donnée ne peut injecter de HTML.
 */
export class Hud {
  private readonly weaponItems: HTMLElement[] = [];
  private readonly stats: HTMLElement;
  private readonly help: HTMLElement;
  private frames = 0;
  private elapsed = 0;
  private fps = 0;
  private activeWeapon = -1;

  constructor(host: HTMLElement, weapons: readonly WeaponRules[]) {
    const root = el('div', 'hud');
    const banner = el('p', 'hud-banner', 'Aperçu local, sans réseau : le déplacement est le vrai');
    this.stats = el('p', 'hud-stats');
    this.help = el('p', 'hud-help');
    const list = el('ol', 'hud-weapons');
    list.setAttribute('aria-label', 'Armes');
    weapons.forEach((w, i) => {
      const item = el('li', 'hud-weapon', `${i + 1}  ${w.name}`);
      this.weaponItems.push(item);
      list.appendChild(item);
    });
    root.append(banner, this.stats, list, this.help);
    host.appendChild(root);
    this.setMovementKeys('ZQSD / WASD');
  }

  setMovementKeys(label: string): void {
    this.help.textContent = `${label} ou flèches : se déplacer · souris : viser · clic : tirer · 1, 2, 3 ou molette : arme`;
  }

  update(elapsedMs: number, weapon: number, x: number, y: number): void {
    this.frames++;
    this.elapsed += elapsedMs;
    if (this.elapsed >= 500) {
      this.fps = Math.round((this.frames * 1000) / this.elapsed);
      this.frames = 0;
      this.elapsed = 0;
      this.stats.textContent = `${this.fps} FPS · x ${x.toFixed(1)} · y ${y.toFixed(1)}`;
    }
    if (weapon !== this.activeWeapon) {
      this.weaponItems.forEach((item, i) => item.classList.toggle('active', i === weapon));
      this.activeWeapon = weapon;
    }
  }
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
