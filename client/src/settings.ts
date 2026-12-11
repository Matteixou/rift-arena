/**
 * Réglages du joueur, gardés dans le navigateur (localStorage). Une valeur
 * absente, abîmée ou hors limites reprend sa valeur par défaut : un réglage
 * corrompu ne peut pas empêcher le jeu de démarrer.
 */
export interface Settings {
  /** Volume des bruitages, de 0 (muet) à 1. */
  volume: number;
  /** Touches choisies par le joueur, par code physique (KeyboardEvent.code). */
  keys: KeyBindings;
}

/** Actions dont la touche se change. Les flèches déplacent toujours, en plus. */
export const KEY_ACTIONS = ['up', 'down', 'left', 'right', 'reload'] as const;
export type KeyAction = (typeof KEY_ACTIONS)[number];
export type KeyBindings = Readonly<Record<KeyAction, string>>;

/** « KeyW » est la touche Z d'un AZERTY comme la W d'un QWERTY : ZQSD et WASD d'office. */
export const DEFAULT_KEYS: KeyBindings = {
  up: 'KeyW',
  down: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  reload: 'KeyR',
};

export const DEFAULT_SETTINGS: Readonly<Settings> = { volume: 0.6, keys: DEFAULT_KEYS };

/**
 * Touches que le jeu garde : Tab (scores), Échap (réglages), 1 à 9 (armes),
 * flèches, touches de fonction (F5, F12…) et modificateurs (Ctrl+R…).
 */
const RESERVED_KEY =
  /^(?:Tab|Escape|Digit[1-9]|Numpad[1-9]|Arrow(?:Up|Down|Left|Right)|(?:Control|Alt|Meta|OS)(?:Left|Right)?|ContextMenu|F\d+)$/;

export function isBindable(code: string): boolean {
  return /^[A-Za-z0-9]+$/.test(code) && !RESERVED_KEY.test(code);
}

/**
 * Donne une touche à une action. Si une autre action l'avait, elle reprend
 * l'ancienne touche de celle-ci : deux actions n'ont jamais la même touche.
 */
export function rebind(keys: KeyBindings, action: KeyAction, code: string): KeyBindings {
  const next: Record<KeyAction, string> = { ...keys, [action]: code };
  for (const other of KEY_ACTIONS) {
    if (other !== action && keys[other] === code) next[other] = keys[action];
  }
  return next;
}

export const SETTINGS_KEY = 'rift-arena:settings';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Lit des réglages enregistrés en JSON, valeur par valeur. */
export function parseSettings(raw: string | null): Settings {
  let data: unknown;
  try {
    data = raw === null ? null : JSON.parse(raw);
  } catch {
    data = null;
  }
  const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  return { volume: unitOr(obj.volume, DEFAULT_SETTINGS.volume), keys: keysOr(obj.keys) };
}

/** Touches enregistrées si elles sont toutes valides et distinctes, sinon celles par défaut. */
function keysOr(value: unknown): KeyBindings {
  if (typeof value !== 'object' || value === null) return DEFAULT_KEYS;
  const obj = value as Record<string, unknown>;
  const keys: Partial<Record<KeyAction, string>> = {};
  for (const action of KEY_ACTIONS) {
    const code = obj[action];
    if (typeof code !== 'string' || !isBindable(code)) return DEFAULT_KEYS;
    keys[action] = code;
  }
  const codes = Object.values(keys);
  return new Set(codes).size === KEY_ACTIONS.length ? (keys as KeyBindings) : DEFAULT_KEYS;
}

export function loadSettings(store: Store | null = safeStorage()): Settings {
  try {
    return parseSettings(store?.getItem(SETTINGS_KEY) ?? null);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Enregistre les réglages ; sans stockage (navigation privée stricte), ils valent pour la session. */
export function saveSettings(s: Settings, store: Store | null = safeStorage()): void {
  try {
    store?.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Stockage plein ou interdit : le réglage reste actif jusqu'au rechargement.
  }
}

function unitOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : fallback;
}

function safeStorage(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
