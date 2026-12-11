import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYS,
  DEFAULT_SETTINGS,
  isBindable,
  loadSettings,
  parseSettings,
  rebind,
  saveSettings,
  SETTINGS_KEY,
} from './settings';

function memoryStore() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    data,
  };
}

describe('réglages du joueur', () => {
  it('prend les valeurs par défaut sans rien d’enregistré', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('ignore un enregistrement abîmé ou hors limites', () => {
    expect(parseSettings('{pas du json')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('"texte"')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"volume": 3}')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"volume": -0.1}')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"volume": "0.5"}')).toEqual(DEFAULT_SETTINGS);
  });

  it('garde un volume valide, muet compris', () => {
    expect(parseSettings('{"volume": 0}').volume).toBe(0);
    expect(parseSettings('{"volume": 0.25}').volume).toBe(0.25);
  });

  it('relit ce qu’il a enregistré', () => {
    const store = memoryStore();
    const keys = { ...DEFAULT_KEYS, up: 'KeyI', reload: 'Space' };
    saveSettings({ volume: 0.3, keys }, store);
    expect(store.data.has(SETTINGS_KEY)).toBe(true);
    expect(loadSettings(store)).toEqual({ volume: 0.3, keys });
  });

  it('tient sans stockage, ou avec un stockage qui refuse', () => {
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
    const broken = {
      getItem: () => {
        throw new Error('interdit');
      },
      setItem: () => {
        throw new Error('plein');
      },
    };
    expect(loadSettings(broken)).toEqual(DEFAULT_SETTINGS);
    expect(() => {
      saveSettings(DEFAULT_SETTINGS, broken);
    }).not.toThrow();
  });
});

describe('touches', () => {
  it('garde au jeu ses propres touches', () => {
    for (const code of [
      'Tab',
      'Escape',
      'Digit1',
      'Numpad3',
      'ArrowUp',
      'ControlLeft',
      'F5',
      'MetaRight',
    ]) {
      expect(isBindable(code), code).toBe(false);
    }
    for (const code of ['KeyZ', 'Space', 'ShiftLeft', 'Digit0', 'Semicolon', 'KeyR']) {
      expect(isBindable(code), code).toBe(true);
    }
  });

  it('échange deux touches au lieu de les doubler', () => {
    const keys = rebind(DEFAULT_KEYS, 'up', 'KeyR');
    expect(keys.up).toBe('KeyR');
    expect(keys.reload).toBe('KeyW');
    expect(rebind(DEFAULT_KEYS, 'left', 'KeyJ')).toEqual({ ...DEFAULT_KEYS, left: 'KeyJ' });
  });

  it('relit des touches enregistrées seulement si elles sont valides et distinctes', () => {
    const custom = { ...DEFAULT_KEYS, up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL' };
    expect(parseSettings(JSON.stringify({ keys: custom })).keys).toEqual(custom);
    const twice = { ...DEFAULT_KEYS, up: 'KeyS' };
    expect(parseSettings(JSON.stringify({ keys: twice })).keys).toEqual(DEFAULT_KEYS);
    const reserved = { ...DEFAULT_KEYS, reload: 'Tab' };
    expect(parseSettings(JSON.stringify({ keys: reserved })).keys).toEqual(DEFAULT_KEYS);
    const missing = { up: 'KeyI' };
    expect(parseSettings(JSON.stringify({ keys: missing })).keys).toEqual(DEFAULT_KEYS);
  });
});
