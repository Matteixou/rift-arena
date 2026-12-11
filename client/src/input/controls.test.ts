import { describe, expect, it } from 'vitest';
import { Button } from '../game/movement';
import { buttonsFor, Controls, cycleWeapon, labelFromLayout, weaponForKey } from './controls';

describe('labelFromLayout', () => {
  const layout = (letters: Record<string, string>) => new Map(Object.entries(letters));

  it('affiche les lettres réelles du clavier', () => {
    expect(labelFromLayout(layout({ KeyW: 'z', KeyA: 'q', KeyS: 's', KeyD: 'd' }))).toBe('ZQSD');
    expect(labelFromLayout(layout({ KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd' }))).toBe('WASD');
  });

  it('revient au libellé générique si une lettre manque', () => {
    expect(labelFromLayout(layout({}))).toBe('ZQSD / WASD');
    expect(labelFromLayout(layout({ KeyW: 'z', KeyA: 'q', KeyS: 's' }))).toBe('ZQSD / WASD');
  });
});

describe('buttonsFor', () => {
  it('lit les touches par position physique, donc ZQSD comme WASD', () => {
    // Sur un AZERTY, Z, Q, S, D envoient les codes KeyW, KeyA, KeyS, KeyD.
    expect(buttonsFor(new Set(['KeyW', 'KeyA']), false)).toBe(Button.Up | Button.Left);
    expect(buttonsFor(new Set(['ArrowDown', 'ArrowRight']), false)).toBe(
      Button.Down | Button.Right,
    );
    expect(buttonsFor(new Set(['KeyR']), true)).toBe(Button.Reload | Button.Fire);
    expect(buttonsFor(new Set(['KeyX', 'Space']), false)).toBe(0);
  });
});

describe('choix de l’arme', () => {
  it('associe 1, 2, 3 aux armes existantes', () => {
    expect(weaponForKey('Digit1', 3)).toBe(0);
    expect(weaponForKey('Numpad3', 3)).toBe(2);
    expect(weaponForKey('Digit4', 3)).toBeNull();
    expect(weaponForKey('KeyA', 3)).toBeNull();
  });

  it('fait défiler les armes en boucle à la molette', () => {
    expect(cycleWeapon(0, 100, 3)).toBe(1);
    expect(cycleWeapon(2, 100, 3)).toBe(0);
    expect(cycleWeapon(0, -100, 3)).toBe(2);
  });
});

describe('Controls', () => {
  // Pas de DOM dans les tests : la fenêtre et le canevas sont de simples
  // cibles d'événements.
  function setup() {
    const win = new EventTarget();
    Object.assign(globalThis, { window: win });
    const canvas = Object.assign(new EventTarget(), {
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
    }) as unknown as HTMLCanvasElement;
    const controls = new Controls(canvas, 3);
    const pointer = (target: EventTarget, type: string) =>
      target.dispatchEvent(Object.assign(new Event(type), { button: 0, clientX: 5, clientY: 7 }));
    return { win, canvas, controls, pointer };
  }

  it('un clic plus court que l’écart entre deux inputs tire quand même, une fois', () => {
    const { win, canvas, controls, pointer } = setup();
    pointer(canvas, 'pointerdown');
    pointer(win, 'pointerup');
    expect(controls.peek().buttons & Button.Fire).toBe(Button.Fire); // l’affichage ne consomme rien
    expect(controls.sample().buttons & Button.Fire).toBe(Button.Fire);
    expect(controls.sample().buttons & Button.Fire).toBe(0);
    controls.dispose();
  });

  it('ignore les touches tapées dans un champ, mais les relâche toujours', () => {
    const { win, controls } = setup();
    const key = (type: string, code: string, tagName?: string) => {
      const e = Object.assign(new Event(type), { code });
      if (tagName) Object.defineProperty(e, 'target', { value: { tagName } });
      win.dispatchEvent(e);
    };
    key('keydown', 'ArrowRight', 'INPUT'); // flèche sur un curseur de la page de debug
    expect(controls.sample().buttons).toBe(0);
    key('keydown', 'KeyW');
    key('keyup', 'KeyW', 'INPUT'); // relâchée après avoir cliqué sur un curseur
    expect(controls.sample().buttons).toBe(0);
    controls.dispose();
  });

  it('un clic maintenu tire à chaque input jusqu’au relâchement', () => {
    const { win, canvas, controls, pointer } = setup();
    pointer(canvas, 'pointerdown');
    expect(controls.sample()).toMatchObject({ pointerX: 5, pointerY: 7 });
    expect(controls.sample().buttons & Button.Fire).toBe(Button.Fire);
    pointer(win, 'pointerup');
    expect(controls.sample().buttons & Button.Fire).toBe(0);
    pointer(canvas, 'pointerdown');
    win.dispatchEvent(new Event('blur'));
    expect(controls.sample().buttons).toBe(0);
    controls.dispose();
  });
});
