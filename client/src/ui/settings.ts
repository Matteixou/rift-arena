import { keyboardLayout, keyName, type KeyboardLayoutMap } from '../input/controls';
import {
  DEFAULT_KEYS,
  isBindable,
  KEY_ACTIONS,
  type KeyAction,
  rebind,
  type Settings,
} from '../settings';
import { el, setText } from './dom';

const ACTION_LABELS: Readonly<Record<KeyAction, string>> = {
  up: 'Avancer',
  down: 'Reculer',
  left: 'Aller à gauche',
  right: 'Aller à droite',
  reload: 'Recharger',
};

const KEYS_HINT = 'Les flèches déplacent aussi. Tab, Échap, 1 à 9 et les touches F restent au jeu.';

/** Texte affiché à côté du curseur de volume. */
export function volumeLabel(volume: number): string {
  return volume <= 0 ? 'Muet' : `${String(Math.round(volume * 100))} %`;
}

/**
 * Fenêtre des réglages, ouverte depuis l'accueil ou par Échap en partie.
 * Chaque changement s'applique tout de suite ; l'appelant l'enregistre.
 */
export class SettingsPanel {
  readonly root: HTMLElement;
  /** Appelé à chaque changement, pour l'appliquer et l'enregistrer. */
  onChange: ((s: Settings) => void) | null = null;
  /** Appelé quand on lâche le curseur de volume : fait entendre le résultat. */
  onPreview: (() => void) | null = null;
  /** Appelé à la fermeture, pour rendre la main au jeu ou à l'accueil. */
  onClose: (() => void) | null = null;

  private settings: Settings;
  private readonly volume: HTMLInputElement;
  private readonly volumeValue: HTMLOutputElement;
  private readonly keyButtons = new Map<KeyAction, HTMLButtonElement>();
  private readonly keysHint: HTMLElement;
  private layout: KeyboardLayoutMap | null = null;
  /** Fin de l'attente d'une touche en cours, s'il y en a une. */
  private stopCapture: (() => void) | null = null;

  constructor(initial: Settings) {
    this.settings = { ...initial };
    this.root = el('section', 'settings');
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-labelledby', 'settings-title');

    const title = el('h2', 'settings-title', 'Réglages');
    title.id = 'settings-title';

    const row = el('label', 'settings-row');
    const name = el('span', 'settings-name', 'Volume des bruitages');
    this.volume = el('input', 'settings-range');
    this.volume.type = 'range';
    this.volume.min = '0';
    this.volume.max = '100';
    this.volume.step = '5';
    this.volume.value = String(Math.round(this.settings.volume * 100));
    this.volumeValue = el('output', 'settings-value', volumeLabel(this.settings.volume));
    row.append(name, this.volume, this.volumeValue);

    const note = el(
      'p',
      'settings-note',
      'La visée suit le curseur de la souris : sa vitesse se règle dans les paramètres du système.',
    );

    const keysTitle = el('h3', 'settings-subtitle', 'Touches');
    const keys = el('div', 'settings-keys');
    for (const action of KEY_ACTIONS) {
      const button = el('button', 'settings-key');
      button.type = 'button';
      button.addEventListener('click', () => {
        this.capture(action);
      });
      this.keyButtons.set(action, button);
      keys.append(el('span', 'settings-key-name', ACTION_LABELS[action]), button);
    }
    this.keysHint = el('p', 'settings-note', KEYS_HINT);
    this.keysHint.setAttribute('aria-live', 'polite');
    const resetKeys = el('button', 'lobby-secondary settings-reset', 'Touches par défaut');
    resetKeys.type = 'button';
    resetKeys.addEventListener('click', () => {
      this.stopCapture?.();
      setText(this.keysHint, KEYS_HINT);
      this.update({ keys: DEFAULT_KEYS });
    });

    const close = el('button', 'lobby-secondary settings-close', 'Fermer');
    close.type = 'button';

    this.volume.addEventListener('input', () => {
      this.update({ volume: Number(this.volume.value) / 100 });
    });
    this.volume.addEventListener('change', () => {
      this.onPreview?.();
    });
    close.addEventListener('click', () => {
      this.close();
    });
    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });

    this.root.append(title, row, note, keysTitle, keys, this.keysHint, resetKeys, close);
    this.renderKeys();
  }

  /** Disposition du clavier, pour afficher Z au lieu de W sur un AZERTY. */
  setLayout(layout: KeyboardLayoutMap | null): void {
    this.layout = layout;
    this.renderKeys();
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(): void {
    this.root.hidden = false;
    this.volume.focus();
    // Le navigateur ne donne la disposition qu'à une page active : nouvel
    // essai si elle manquait au chargement.
    if (!this.layout) {
      void keyboardLayout().then((layout) => {
        if (layout) this.setLayout(layout);
      });
    }
  }

  close(): void {
    this.stopCapture?.();
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.onClose?.();
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  private update(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch };
    setText(this.volumeValue, volumeLabel(this.settings.volume));
    this.renderKeys();
    this.onChange?.({ ...this.settings });
  }

  /**
   * Attend la prochaine touche pour l'action. Elle est prise avant le jeu et
   * avant la fenêtre : Échap annule sans fermer, une touche réservée est
   * refusée, une touche déjà prise est échangée.
   */
  private capture(action: KeyAction): void {
    this.stopCapture?.();
    const button = this.keyButtons.get(action);
    if (!button) return;
    setText(button, 'Appuie sur une touche…');
    button.classList.add('settings-key-waiting');
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopImmediatePropagation();
      stop();
      if (e.code === 'Escape') return;
      if (!isBindable(e.code)) {
        setText(
          this.keysHint,
          `${keyName(e.code, this.layout)} reste au jeu : choisis une autre touche.`,
        );
        return;
      }
      setText(this.keysHint, KEYS_HINT);
      this.update({ keys: rebind(this.settings.keys, action, e.code) });
    };
    const stop = (): void => {
      window.removeEventListener('keydown', onKey, true);
      button.classList.remove('settings-key-waiting');
      this.stopCapture = null;
      this.renderKeys();
    };
    window.addEventListener('keydown', onKey, true);
    this.stopCapture = stop;
  }

  private renderKeys(): void {
    for (const [action, button] of this.keyButtons) {
      if (button.classList.contains('settings-key-waiting')) continue;
      const name = keyName(this.settings.keys[action], this.layout);
      setText(button, name);
      button.setAttribute('aria-label', `${ACTION_LABELS[action]} : ${name}. Changer la touche`);
    }
  }
}
