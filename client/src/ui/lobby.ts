import { NAME_PATTERN } from '../net/protocol';
import { el } from './dom';

/** Ce que l'écran titre affiche du jeu : version, format des manches, lien vers le code. */
export interface LobbyInfo {
  version: string;
  /** Durée d'une manche, en secondes. */
  roundSeconds: number;
  /** Nombre d'armes. */
  weapons: number;
  /** Joueurs au plus par salon. */
  maxPlayers: number;
  /** Adresse du code source, ou null pour ne pas l'afficher. */
  sourceUrl: string | null;
}

type ServerState = 'connecting' | 'waking' | 'online';

const SERVER_LABELS: Readonly<Record<ServerState, string>> = {
  connecting: 'Connexion au serveur',
  waking: 'Réveil du serveur',
  online: 'Serveur en ligne',
};

/**
 * Écran titre : logo, réveil du serveur, choix du pseudo, création ou entrée
 * dans un salon, commandes, classement et messages d'erreur. La carte défile
 * derrière (render/attract.ts).
 */
export class Lobby {
  /** Appelé avec le pseudo validé quand le joueur clique sur Jouer. */
  onPlay: (name: string) => void = () => undefined;
  /** Appelé quand le joueur demande un nouveau salon. */
  onNewRoom: () => void = () => undefined;
  /** Appelé quand le joueur ouvre les réglages. */
  onSettings: () => void = () => undefined;

  private readonly root: HTMLElement;
  private readonly side: HTMLElement;
  private readonly serverText: HTMLElement;
  private readonly serverTime: HTMLElement;
  private readonly status: HTMLElement;
  private readonly progress: HTMLElement;
  private readonly form: HTMLFormElement;
  private readonly input: HTMLInputElement;
  private readonly play: HTMLButtonElement;
  private readonly error: HTMLElement;
  private readonly newRoom: HTMLButtonElement;
  private readonly moveKeys: HTMLElement;
  private readonly reloadKey: HTMLElement;
  /** Début de l'attente du serveur, pour le chrono du réveil. */
  private waitingSince = performance.now();
  private clock: ReturnType<typeof setInterval> | null = null;

  constructor(host: HTMLElement, defaultName: string, info: LobbyInfo) {
    this.root = el('section', 'lobby');
    this.root.setAttribute('aria-labelledby', 'lobby-title');
    const main = el('div', 'lobby-main');

    const kicker = el('p', 'lobby-kicker', 'Alpha ouverte · gratuit, sans compte');
    const title = el('h1', 'lobby-title');
    title.id = 'lobby-title';
    title.append(
      el('span', 'lobby-title-rift', 'Rift'),
      ' ',
      el('span', 'lobby-title-arena', 'Arena'),
    );
    const tagline = el(
      'p',
      'lobby-tagline',
      `Tir en vue de dessus, chacun pour soi : le plus d’éliminations en ${roundLabel(info.roundSeconds)} gagne la manche.`,
    );
    const modes = el('ul', 'lobby-modes');
    modes.setAttribute('aria-label', 'Format de la partie');
    for (const text of [
      'Chacun pour soi',
      `${info.maxPlayers} joueurs max`,
      `Manches de ${roundLabel(info.roundSeconds)}`,
      `${info.weapons} armes`,
    ]) {
      modes.append(el('li', '', text));
    }

    // État du serveur : la page attend parfois une minute qu'il se réveille.
    const connection = el('div', 'lobby-connection');
    const server = el('p', 'lobby-server');
    this.serverText = el('span', 'lobby-server-text');
    this.serverTime = el('span', 'lobby-server-time');
    server.append(el('span', 'lobby-server-dot'), this.serverText, this.serverTime);
    this.progress = el('div', 'lobby-progress');
    this.status = el('p', 'lobby-status');
    this.status.setAttribute('role', 'status');
    connection.append(server, this.progress, this.status);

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

    const menu = el('div', 'lobby-menu');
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
    menu.append(this.newRoom, settings);

    main.append(kicker, title, tagline, modes, connection, this.form, this.error, menu);
    stagger(main);

    // Colonne de droite : classement (ajouté par attach) puis commandes.
    this.side = el('aside', 'lobby-side');
    this.side.setAttribute('aria-label', 'Commandes et classement');
    const keysCard = el('section', 'lobby-card');
    keysCard.setAttribute('aria-labelledby', 'lobby-keys-title');
    const keysTitle = el('h2', 'lobby-card-title', 'Commandes');
    keysTitle.id = 'lobby-keys-title';
    const keys = el('dl', 'lobby-keys');
    this.moveKeys = el('dt', '');
    this.reloadKey = el('dt', '');
    const row = (term: HTMLElement, text: string): void => {
      keys.append(term, el('dd', '', text));
    };
    row(this.moveKeys, 'Se déplacer');
    row(caps(['Souris']), 'Viser');
    row(caps(['Clic']), 'Tirer');
    row(caps(['1', '2', '3']), 'Changer d’arme');
    row(this.reloadKey, 'Recharger');
    row(caps(['Tab']), 'Scores');
    row(caps(['Échap']), 'Réglages');
    keysCard.append(keysTitle, keys);
    this.side.append(keysCard);
    this.setKeys(['Z', 'Q', 'S', 'D'], 'R');
    stagger(this.side, 6);

    const footer = el('footer', 'lobby-footer');
    const credits = el('p', '', `Rift Arena v${info.version} · serveur Go, 30 ticks par seconde`);
    footer.append(credits);
    if (info.sourceUrl) {
      const link = el('a', '', 'Code source');
      link.href = info.sourceUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const source = el('p', '');
      source.append(link);
      footer.append(source);
    }

    this.root.append(main, this.side, footer);
    host.appendChild(this.root);
    this.setWaking(false);
  }

  /** Touches de déplacement (haut, gauche, bas, droite) et de rechargement, déjà nommées. */
  setKeys(move: readonly string[], reload: string): void {
    this.moveKeys.replaceChildren(...caps(move).childNodes);
    this.reloadKey.replaceChildren(...caps([reload]).childNodes);
  }

  /** Attente du serveur ; slow quand il se réveille (offre gratuite en veille). */
  setWaking(slow: boolean): void {
    this.root.hidden = false;
    this.setServer(slow ? 'waking' : 'connecting');
    this.status.textContent = slow
      ? 'Le serveur gratuit dormait : il lui faut environ une minute.'
      : 'Connexion au serveur…';
    this.progress.hidden = false;
    this.form.hidden = false;
    this.play.disabled = true;
  }

  /** Serveur prêt : le joueur peut choisir son pseudo et jouer. */
  setReady(roomCode: string | null): void {
    this.root.hidden = false;
    this.setServer('online');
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

  /** Efface l'erreur affichée et l'offre d'un autre salon. */
  clearError(): void {
    this.error.textContent = '';
    this.newRoom.hidden = true;
  }

  /** Ajoute un bloc en tête de la colonne de droite (le classement global). */
  attach(node: HTMLElement): void {
    node.style.setProperty('--i', '5');
    this.side.prepend(node);
  }

  hide(): void {
    this.root.hidden = true;
    this.error.textContent = '';
    this.newRoom.hidden = true;
    this.input.blur();
    this.stopClock();
  }

  private setServer(state: ServerState): void {
    // Le chrono repart quand le serveur, joignable jusque-là, ne l'est plus.
    if (state !== 'online' && this.root.dataset.server === 'online') {
      this.waitingSince = performance.now();
    }
    this.root.dataset.server = state;
    this.serverText.textContent = SERVER_LABELS[state];
    if (state === 'waking') {
      const update = (): void => {
        this.serverTime.textContent = formatElapsed((performance.now() - this.waitingSince) / 1000);
      };
      update();
      this.clock ??= setInterval(update, 1000);
    } else {
      this.stopClock();
      this.serverTime.textContent = '';
    }
  }

  private stopClock(): void {
    if (this.clock !== null) clearInterval(this.clock);
    this.clock = null;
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

/** Touches dessinées comme des touches de clavier. */
function caps(labels: readonly string[]): HTMLElement {
  const term = el('dt', '');
  for (const label of labels) term.append(el('kbd', 'lobby-kbd', label));
  return term;
}

/** Numérote les enfants pour que leur entrée à l'écran s'enchaîne (style.css, --i). */
function stagger(parent: HTMLElement, from = 0): void {
  [...parent.children].forEach((child, i) => {
    (child as HTMLElement).style.setProperty('--i', String(from + i));
  });
}

/** Durée d'une manche en clair : « 3 min », « 90 s ». */
export function roundLabel(seconds: number): string {
  return seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`;
}

/** Temps écoulé, « 0:07 » ou « 1:12 ». */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Message affiché pour un code de fermeture du serveur, s'il faut proposer un
 * autre salon, et si le serveur a pu tomber (il faut alors vérifier qu'il
 * répond avant de rouvrir le jeu).
 */
export function closeMessage(code: number): {
  text: string;
  offerNewRoom: boolean;
  serverLost?: boolean;
} {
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
      return {
        text: 'Le serveur redémarre : réessaie dans un instant.',
        offerNewRoom: false,
        serverLost: true,
      };
    case 4000:
    case 4008:
      return { text: 'Erreur de communication avec le serveur.', offerNewRoom: false };
    default:
      return { text: 'Connexion au serveur perdue.', offerNewRoom: false, serverLost: true };
  }
}
