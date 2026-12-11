import { Button } from '../game/movement';
import { DEFAULT_KEYS, type KeyBindings } from '../settings';

/**
 * Touches par code physique (KeyboardEvent.code) : la touche en haut à gauche
 * du pavé de déplacement est « KeyW » sur un clavier QWERTY comme sur un AZERTY
 * (où elle porte la lettre Z). ZQSD et WASD marchent donc sans détection. Les
 * flèches déplacent toujours, quelles que soient les touches choisies.
 */
export function buttonMap(keys: KeyBindings): Readonly<Record<string, number>> {
  return {
    ArrowUp: Button.Up,
    ArrowDown: Button.Down,
    ArrowLeft: Button.Left,
    ArrowRight: Button.Right,
    [keys.up]: Button.Up,
    [keys.down]: Button.Down,
    [keys.left]: Button.Left,
    [keys.right]: Button.Right,
    [keys.reload]: Button.Reload,
  };
}

const DEFAULT_MAP = buttonMap(DEFAULT_KEYS);

/** Octet « touches » d'un input à partir des touches enfoncées et du clic. */
export function buttonsFor(
  keys: ReadonlySet<string>,
  firing: boolean,
  map: Readonly<Record<string, number>> = DEFAULT_MAP,
): number {
  let b = firing ? Button.Fire : 0;
  for (const code of keys) b |= map[code] ?? 0;
  return b;
}

/** Arme choisie par une touche 1, 2, 3… (rangée du haut ou pavé numérique), sinon null. */
export function weaponForKey(code: string, weaponCount: number): number | null {
  const match = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  if (!match) return null;
  const index = Number(match[1]) - 1;
  return index < weaponCount ? index : null;
}

/** Arme suivante ou précédente à la molette, en boucle. */
export function cycleWeapon(current: number, deltaY: number, weaponCount: number): number {
  const dir = deltaY > 0 ? 1 : -1;
  return (current + dir + weaponCount) % weaponCount;
}

export interface ControlState {
  buttons: number;
  weapon: number;
  /** Position de la souris dans le canevas, en pixels CSS. */
  pointerX: number;
  pointerY: number;
  /** Tab maintenu : tableau des scores. */
  scores: boolean;
}

/** Écoute clavier et souris, et rend l'état des commandes à chaque input. */
export class Controls {
  private readonly keys = new Set<string>();
  private firing = false;
  /**
   * Clic gauche reçu depuis le dernier input. Un clic plus court que l'écart
   * entre deux inputs (tap de pavé tactile, image lente) tire quand même.
   */
  private clicked = false;
  private scores = false;
  private weapon = 0;
  private pointerX = 0;
  private pointerY = 0;
  private readonly abort = new AbortController();
  private mapFor: KeyBindings = DEFAULT_KEYS;
  private map = DEFAULT_MAP;

  /** bindings : touches choisies, relues à chaque touche pour suivre les réglages. */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly weaponCount: number,
    private readonly bindings: () => KeyBindings = () => DEFAULT_KEYS,
  ) {
    const opts = { signal: this.abort.signal };
    window.addEventListener(
      'keydown',
      (e) => {
        this.onKey(e, true);
      },
      opts,
    );
    window.addEventListener(
      'keyup',
      (e) => {
        this.onKey(e, false);
      },
      opts,
    );
    window.addEventListener(
      'blur',
      () => {
        this.release();
      },
      opts,
    );
    canvas.addEventListener(
      'pointermove',
      (e) => {
        this.onPointer(e);
      },
      opts,
    );
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        this.onPointer(e);
        if (e.button === 0) {
          this.firing = true;
          this.clicked = true;
        }
      },
      opts,
    );
    window.addEventListener(
      'pointerup',
      (e) => {
        if (e.button === 0) this.firing = false;
      },
      opts,
    );
    canvas.addEventListener(
      'contextmenu',
      (e) => {
        e.preventDefault();
      },
      opts,
    );
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.weapon = cycleWeapon(this.weapon, e.deltaY, this.weaponCount);
      },
      { ...opts, passive: false },
    );
  }

  /** État des commandes pour le prochain input : consomme les clics reçus depuis le précédent. */
  sample(): ControlState {
    const state = this.peek();
    this.clicked = false;
    return state;
  }

  /** État des commandes sans rien consommer, pour l'affichage. */
  peek(): ControlState {
    return {
      buttons: buttonsFor(this.keys, this.firing || this.clicked, this.currentMap()),
      weapon: this.weapon,
      pointerX: this.pointerX,
      pointerY: this.pointerY,
      scores: this.scores,
    };
  }

  dispose(): void {
    this.abort.abort();
  }

  private onKey(e: KeyboardEvent, down: boolean): void {
    // Les raccourcis du navigateur (Ctrl+R, Cmd+W…) et la saisie dans un champ
    // (curseurs de la page de debug) ne font pas bouger le joueur. On relâche
    // quand même la touche, pour ne pas rester bloqué en marche.
    if (down && (e.ctrlKey || e.metaKey || e.altKey || isFormField(e.target))) return;
    if (e.code === 'Tab') {
      e.preventDefault(); // pas de changement de focus
      this.scores = down;
      return;
    }
    if (e.code in this.currentMap()) {
      e.preventDefault(); // pas de défilement de la page avec les flèches
      if (down) this.keys.add(e.code);
      else this.keys.delete(e.code);
      return;
    }
    const weapon = down ? weaponForKey(e.code, this.weaponCount) : null;
    if (weapon !== null) this.weapon = weapon;
  }

  private currentMap(): Readonly<Record<string, number>> {
    const keys = this.bindings();
    if (keys !== this.mapFor) {
      this.mapFor = keys;
      this.map = buttonMap(keys);
    }
    return this.map;
  }

  private onPointer(e: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerX = e.clientX - rect.left;
    this.pointerY = e.clientY - rect.top;
  }

  /** Relâche tout quand la fenêtre perd le focus, pour ne pas rester bloqué en marche. */
  private release(): void {
    this.keys.clear();
    this.firing = false;
    this.clicked = false;
    this.scores = false;
  }
}

/** Élément de formulaire qui a besoin du clavier (flèches d'un curseur, saisie). */
function isFormField(target: EventTarget | null): boolean {
  const tag = (target as { tagName?: unknown } | null)?.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
}

export interface KeyboardLayoutMap {
  get(code: string): string | undefined;
}

const DEFAULT_MOVEMENT_LABEL = 'ZQSD / WASD';

/**
 * Libellé des touches de déplacement d'après la disposition du clavier
 * (« ZQSD » en AZERTY), ou le libellé générique si une lettre manque.
 */
export function labelFromLayout(layout: KeyboardLayoutMap): string {
  const letters = ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((code) => layout.get(code) ?? '');
  if (letters.some((l) => !/^\p{L}$/u.test(l))) return DEFAULT_MOVEMENT_LABEL;
  return letters.join('').toUpperCase();
}

/** Disposition du clavier, quand le navigateur expose l'API Keyboard (Chrome, Edge). */
export async function keyboardLayout(): Promise<KeyboardLayoutMap | null> {
  const keyboard = (navigator as { keyboard?: { getLayoutMap(): Promise<KeyboardLayoutMap> } })
    .keyboard;
  if (!keyboard) return null;
  try {
    return await keyboard.getLayoutMap();
  } catch {
    return null;
  }
}

/** Libellé des touches de déplacement par défaut, d'après la disposition du clavier. */
export async function movementKeyLabels(): Promise<string> {
  const layout = await keyboardLayout();
  return layout ? labelFromLayout(layout) : DEFAULT_MOVEMENT_LABEL;
}

const KEY_NAMES: Readonly<Record<string, string>> = {
  Space: 'Espace',
  ShiftLeft: 'Maj',
  ShiftRight: 'Maj droite',
  Enter: 'Entrée',
  NumpadEnter: 'Entrée',
  Backspace: 'Retour',
  CapsLock: 'Verr. maj',
  Delete: 'Suppr',
  Insert: 'Inser',
  Home: 'Début',
  End: 'Fin',
  PageUp: 'Page préc.',
  PageDown: 'Page suiv.',
};

/**
 * Nom d'une touche pour l'affichage : la lettre réelle du clavier quand le
 * navigateur la donne, sinon un nom lisible tiré du code.
 */
/** Lettres des touches qui diffèrent entre AZERTY et QWERTY, AZERTY d'abord. */
const AZERTY_QWERTY: Readonly<Record<string, string>> = {
  KeyW: 'Z/W',
  KeyA: 'Q/A',
  KeyQ: 'A/Q',
  KeyZ: 'W/Z',
};

export function keyName(code: string, layout: KeyboardLayoutMap | null): string {
  const real = layout?.get(code);
  if (real && /^\S$/u.test(real)) return real.toUpperCase();
  // Disposition inconnue (navigateur sans l'API, ou jeu dans une iframe comme
  // sur itch.io) : ces touches changent de lettre entre AZERTY et QWERTY.
  if (!layout) {
    const both = AZERTY_QWERTY[code];
    if (both) return both;
  }
  const named = KEY_NAMES[code];
  if (named) return named;
  const match = /^(?:Key|Digit)(.)$/.exec(code) ?? /^Numpad(.+)$/.exec(code);
  if (match?.[1]) return code.startsWith('Numpad') ? `Pavé ${match[1]}` : match[1];
  return code;
}

/**
 * Libellés de l'aide du HUD : touches de déplacement (« ZQSD ») et de
 * rechargement, d'après les touches choisies.
 */
export function keyHelp(
  keys: KeyBindings,
  layout: KeyboardLayoutMap | null,
): { move: string; reload: string } {
  const reload = keyName(keys.reload, layout);
  const isDefault =
    keys.up === DEFAULT_KEYS.up &&
    keys.left === DEFAULT_KEYS.left &&
    keys.down === DEFAULT_KEYS.down &&
    keys.right === DEFAULT_KEYS.right;
  if (isDefault) {
    return { move: layout ? labelFromLayout(layout) : DEFAULT_MOVEMENT_LABEL, reload };
  }
  const names = [keys.up, keys.left, keys.down, keys.right].map((c) => keyName(c, layout));
  return { move: names.every((n) => n.length === 1) ? names.join('') : names.join(' '), reload };
}
