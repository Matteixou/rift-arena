import { NAME_PATTERN } from '../net/protocol';
import { el } from './dom';

/**
 * Écran d'accueil : réveil du serveur, choix du pseudo, création ou entrée
 * dans un salon, et messages d'erreur.
 */
export class Lobby {
  /** Appelé avec le pseudo validé quand le joueur clique sur Jouer. */
  onPlay: (name: string) => void = () => undefined;
  /** Appelé quand le joueur demande un nouveau salon. */
  onNewRoom: () => void = () => undefined;
  /** Appelé quand le joueur ouvre les réglages. */
  onSettings: () => void = () => undefined;

  private readonly root: HTMLElement;
  private readonly status: HTMLElement;
  private readonly progress: HTMLElement;
  private readonly form: HTMLFormElement;
  private readonly input: HTMLInputElement;
  private readonly play: HTMLButtonElement;
  private readonly error: HTMLElement;
  private readonly newRoom: HTMLButtonElement;

  constructor(host: HTMLElement, defaultName: string) {
    this.root = el('section', 'lobby');
    this.root.setAttribute('aria-labelledby', 'lobby-title');
    const title = el('h1', 'lobby-title', 'Rift Arena');
    title.id = 'lobby-title';
    const tagline = el(
      'p',
      'lobby-tagline',
      'Tir en vue de dessus, chacun pour soi, manches de 3 minutes.',
    );
    this.status = el('p', 'lobby-status');
    this.status.setAttribute('role', 'status');
    this.progress = el('div', 'lobby-progress');

    this.form = el('form', 'lobby-form');
    this.form.noValidate = true;
    const label = el('label', 'lobby-label', 'Pseudo');
    label.htmlFor = 'lobby-name';
    this.input = el('input', 'lobby-input');
    this.input.id = 'lobby-name';
    this.input.name = 'pseudo';
    this.input.setAttribute('autocomplete', 'nickname');
    this.input.maxLength = 16;
    this.input.required = true;
    this.input.spellcheck = false;
    this.input.value = defaultName;
    const hint = el('p', 'lobby-hint', '3 à 16 caractères : lettres, chiffres, _ ou -');
    hint.id = 'lobby-hint';
    this.input.setAttribute('aria-describedby', 'lobby-hint');
    this.play = el('button', 'lobby-play', 'Jouer');
    this.play.type = 'submit';
    this.form.append(label, this.input, hint, this.play);
    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submit();
    });

    this.error = el('p', 'lobby-error');
    this.error.setAttribute('role', 'alert');
    this.newRoom = el('button', 'lobby-secondary', 'Créer un nouveau salon');
    this.newRoom.type = 'button';
    this.newRoom.hidden = true;
    this.newRoom.addEventListener('click', () => {
      this.onNewRoom();
    });

    const settings = el('button', 'lobby-secondary', 'Réglages');
    settings.type = 'button';
    settings.addEventListener('click', () => {
      this.onSettings();
    });

    this.root.append(
      title,
      tagline,
      this.status,
      this.progress,
      this.form,
      this.error,
      this.newRoom,
      settings,
    );
    host.appendChild(this.root);
    this.setWaking(false);
  }

  /** Attente du serveur ; slow quand il se réveille (offre gratuite en veille). */
  setWaking(slow: boolean): void {
    this.root.hidden = false;
    this.status.textContent = slow
      ? 'Réveil du serveur, ça peut prendre une minute…'
      : 'Connexion au serveur…';
    this.progress.hidden = false;
    this.form.hidden = false;
    this.play.disabled = true;
  }

  /** Serveur prêt : le joueur peut choisir son pseudo et jouer. */
  setReady(roomCode: string | null): void {
    this.root.hidden = false;
    this.status.textContent = roomCode
      ? `Salon ${roomCode} : choisis ton pseudo pour rejoindre la partie.`
      : 'Choisis ton pseudo : un salon sera créé, avec un lien à partager.';
    this.progress.hidden = true;
    this.form.hidden = false;
    this.play.disabled = false;
    this.play.textContent = roomCode ? 'Rejoindre' : 'Créer un salon';
  }

  setBusy(text: string): void {
    this.status.textContent = text;
    this.play.disabled = true;
    this.error.textContent = '';
  }

  /** Message d'erreur ; offerNewRoom propose de créer un autre salon. */
  showError(message: string, offerNewRoom = false): void {
    this.root.hidden = false;
    this.error.textContent = message;
    this.newRoom.hidden = !offerNewRoom;
    this.play.disabled = false;
  }

  /** Ajoute un bloc en bas de l'accueil (le classement global). */
  attach(node: HTMLElement): void {
    this.root.append(node);
  }

  hide(): void {
    this.root.hidden = true;
    this.error.textContent = '';
    this.newRoom.hidden = true;
    this.input.blur();
  }

  private submit(): void {
    const name = this.input.value.trim();
    if (!NAME_PATTERN.test(name)) {
      this.showError('Pseudo invalide : 3 à 16 caractères, lettres sans accent, chiffres, _ ou -.');
      this.input.focus();
      return;
    }
    this.error.textContent = '';
    this.onPlay(name);
  }
}

/** Message affiché pour un code de fermeture du serveur, et s'il faut proposer un autre salon. */
export function closeMessage(code: number): { text: string; offerNewRoom: boolean } {
  switch (code) {
    case 4001:
      return { text: 'Ce salon est plein (10 joueurs au plus).', offerNewRoom: true };
    case 4002:
      return { text: 'Ce pseudo est refusé : choisis-en un autre.', offerNewRoom: false };
    case 4004:
      return { text: 'Ce salon n’existe plus : il a été fermé.', offerNewRoom: true };
    case 4005:
      return { text: 'Connexion trop lente : le serveur t’a déconnecté.', offerNewRoom: false };
    case 4009:
      return { text: 'Trop d’actions envoyées : le serveur t’a déconnecté.', offerNewRoom: false };
    case 4010:
      return { text: 'Ta partie a été reprise dans un autre onglet.', offerNewRoom: false };
    case 4029:
      return { text: 'Trop de connexions depuis ton adresse.', offerNewRoom: false };
    case 1001:
      return { text: 'Le serveur redémarre : réessaie dans un instant.', offerNewRoom: false };
    case 4000:
    case 4008:
      return { text: 'Erreur de communication avec le serveur.', offerNewRoom: false };
    default:
      return { text: 'Connexion au serveur perdue.', offerNewRoom: false };
  }
}
