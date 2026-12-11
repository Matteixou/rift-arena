import { describe, expect, it } from 'vitest';
import { Button } from '../game/movement';
import { moveParams, RULES } from '../game/rules';
import { asciiMap } from '../game/testMap';
import {
  EventKind,
  Flag,
  type GameEvent,
  Msg,
  Phase,
  type PlayerState,
  type Snapshot,
} from '../net/protocol';
import type { SoundName } from '../audio/sounds';
import { OnlineGame } from './onlineGame';

const map = asciiMap(
  '####################',
  '#S.................#',
  '#..................#',
  '#..................#',
  '####################',
);
const params = moveParams(RULES);
const FRAME = 1000 / 60;
const TOKEN = new Uint8Array(16);

function setup() {
  const sent: Uint8Array[] = [];
  let now = 0;
  const game = new OnlineGame(
    map,
    RULES,
    params,
    (b) => sent.push(b),
    () => now,
    () => 0.5,
  );
  return {
    game,
    sent,
    setNow: (ms: number) => {
      now = ms;
    },
    /** Messages Input envoyés, tels quels (un ou deux inputs chacun). */
    messages: () => sent.filter((b) => b[0] === Msg.Input),
    /** Chaque input envoyé, remis seul dans un message de 14 octets. */
    inputs: () =>
      sent
        .filter((b) => b[0] === Msg.Input)
        .flatMap((b) => {
          const out: Uint8Array[] = [];
          for (let o = 1; o < b.length; o += 13)
            out.push(Uint8Array.of(Msg.Input, ...b.slice(o, o + 13)));
          return out;
        }),
  };
}

const seqOf = (input: Uint8Array) => new DataView(input.buffer).getUint32(1, true);

function player(id: number, extra: Partial<PlayerState> = {}): PlayerState {
  return { id, x: 720, y: 720, angle: 0, health: 100, weapon: 0, flags: 0, ...extra };
}

function event(kind: number, extra: Partial<GameEvent> = {}): GameEvent {
  return { kind, actor: 0, target: 0, angle: 0, weapon: 0, distance: 0, damage: 0, ...extra };
}

function snapshot(tick: number, extra: Partial<Snapshot> = {}): Snapshot {
  return {
    type: 'snapshot',
    tick,
    lastSeq: 0,
    phase: Phase.Playing,
    timeLeft: 1800,
    ammo: 12,
    players: [player(1), player(2, { x: 2400 })],
    events: [],
    ...extra,
  };
}

const idle = () => ({ buttons: 0, angle: 0, weapon: 0 });

/** Lecteur qui note les sons demandés, sans WebAudio. */
function listen(game: OnlineGame) {
  const played: { name: SoundName; at?: { dx: number; dy: number } }[] = [];
  game.sounds = {
    play: (name, at) => {
      played.push(at ? { name, at } : { name });
    },
  };
  return {
    played,
    names: () => played.map((p) => p.name),
    clear: () => {
      played.length = 0;
    },
  };
}

describe('OnlineGame', () => {
  it('n’envoie rien avant Welcome, puis 60 inputs par seconde', () => {
    const { game, sent, inputs } = setup();
    game.update(1000, idle);
    expect(sent).toHaveLength(0);
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    for (let i = 0; i < 60; i++) game.update(FRAME, idle);
    expect(Math.abs(inputs().length - 60)).toBeLessThanOrEqual(1);
    expect(sent.filter((b) => b[0] === Msg.Ping)).toHaveLength(1);
  });

  it('envoie les inputs par deux, dans l’ordre', () => {
    const { game, messages, inputs } = setup();
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    for (let i = 0; i < 60; i++) game.update(FRAME, idle);
    expect(Math.abs(messages().length - 30)).toBeLessThanOrEqual(1);
    expect(messages().every((m) => m.length === 27)).toBe(true);
    expect(inputs().map(seqOf)).toEqual(inputs().map((_, i) => i + 1));
  });

  it('après des images longues, tout part dans l’ordre, deux inputs au plus par message', () => {
    const { game, messages, inputs } = setup();
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    game.update(101, idle); // 6 inputs d'un coup (100 ms n'en font que 5,99)
    expect(messages().map((m) => m.length)).toEqual([27, 27, 27]);
    for (let i = 0; i < 9; i++) game.update(50, idle); // 3 inputs par image
    expect(messages().every((m) => m.length === 14 || m.length === 27)).toBe(true);
    const seqs = inputs().map(seqOf);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    expect(seqs.length).toBeGreaterThanOrEqual(6 + 9 * 3 - 1);
  });

  it('envoie chaque input seul si on le demande', () => {
    const { game, messages } = setup();
    game.inputsPerMessage = 1;
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    for (let i = 0; i < 6; i++) game.update(FRAME, idle);
    expect(messages().length).toBeGreaterThanOrEqual(5);
    expect(messages().every((m) => m.length === 14)).toBe(true);
  });

  it('joint aux inputs l’instant où les autres joueurs sont affichés', () => {
    const { game, inputs } = setup();
    game.inputsPerMessage = 1; // pour lire chaque input dès son image
    const lastView = () => {
      const v = new DataView((inputs().at(-1) ?? new Uint8Array(14)).buffer);
      return [v.getUint32(9, true), v.getUint8(13)];
    };
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    for (let t = 1; t <= 10; t++) game.handle(snapshot(t));
    game.update(20, idle); // rien d'affiché encore : jugé au présent
    expect(lastView()).toEqual([0, 0]);
    game.update(20, idle); // l'image précédente montrait le tick 10 - 3
    expect(lastView()).toEqual([7, 0]);
    game.interpolate = false; // affichage au dernier snapshot
    game.update(20, idle);
    expect(lastView()).toEqual([10, 0]);
    game.lagCompensation = false;
    game.update(20, idle);
    expect(lastView()).toEqual([0, 0]);
  });

  it('ne rattrape pas plus de 6 inputs après une pause', () => {
    const { game, inputs } = setup();
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    game.update(2000, idle);
    expect(inputs()).toHaveLength(6);
    expect(game.alpha).toBe(0);
  });

  it('prédit le joueur local et se réconcilie avec le serveur', () => {
    const { game } = setup();
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    game.handle(snapshot(1));
    for (let i = 0; i < 3; i++) game.update(FRAME, () => ({ ...idle(), buttons: Button.Right }));
    expect(game.predictor.x).toBe(720 + 3 * params.step);
    game.handle(snapshot(2, { lastSeq: 2, players: [player(1, { x: 720 + 2 * params.step })] }));
    expect(game.predictor.x).toBe(720 + 3 * params.step);
    expect(game.predictor.corrections).toBe(0);
  });

  it('montre ses propres tirs tout de suite, si le serveur le permet', () => {
    const fire = () => ({ buttons: Button.Fire, angle: 0, weapon: 0 });
    const { game } = setup();
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    game.handle(snapshot(1));
    game.update(FRAME, fire);
    expect(game.tracers).toHaveLength(1);
    game.update(FRAME, idle);
    game.update(FRAME, fire); // pistolet : 3 tirs/s, trop tôt
    expect(game.tracers).toHaveLength(1);

    for (const blocked of [
      snapshot(2, { ammo: 0 }),
      snapshot(2, { phase: Phase.Intermission }),
      snapshot(2, { players: [player(1, { flags: Flag.Reloading })] }),
      snapshot(2, { players: [player(1, { weapon: 1 })] }),
    ]) {
      const s = setup();
      s.game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
      s.game.handle(blocked);
      s.game.update(FRAME, fire);
      expect(s.game.tracers).toHaveLength(0);
    }
  });

  it('montre les tirs des autres au moment où on les voit tirer', () => {
    const { game } = setup();
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    game.handle(snapshot(1));
    game.update(0, idle);
    const shot = event(EventKind.Shot, { actor: 2, weapon: 2, distance: 50 });
    game.handle(snapshot(2, { events: [shot] }));
    game.update(FRAME, idle);
    expect(game.tracers).toHaveLength(0); // 100 ms dans le passé : pas encore
    for (let t = 3; t <= 6; t++) {
      game.handle(snapshot(t));
      game.update(1000 / 30, idle);
    }
    expect(game.tracers).toHaveLength(RULES.weapons[2]?.pellets ?? 0);
    expect(game.tracers[0]?.x).toBe(240);
    expect(game.tracers[0]?.length).toBeLessThanOrEqual(50);
  });

  it('tient le fil des éliminations, la mort et la réapparition', () => {
    const { game } = setup();
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    game.handle({
      type: 'score',
      entries: [
        { id: 2, kills: 1, deaths: 0, name: 'Bruno' },
        { id: 1, kills: 0, deaths: 1, name: 'Alice' },
      ],
    });
    game.handle(
      snapshot(1, {
        players: [player(1, { flags: Flag.Dead, health: 0 }), player(2)],
        events: [
          event(EventKind.Hit, { actor: 2, target: 1, damage: 20 }),
          event(EventKind.Kill, { actor: 2, target: 1 }),
        ],
      }),
    );
    expect(game.feed[0]).toMatchObject({ killer: 'Bruno', victim: 'Alice' });
    expect(game.killerName).toBe('Bruno');
    expect(game.deadFor).toBe(0);
    expect(game.damageFlash).toBeGreaterThan(0);
    expect(game.alive).toBe(false);
    game.update(500, idle);
    expect(game.deadFor).toBeCloseTo(0.5);
    game.handle(snapshot(2, { players: [player(1, { flags: Flag.Protected }), player(2)] }));
    expect(game.deadFor).toBeNull();
    expect(game.alive).toBe(true);
    expect(game.nameOf(9)).toBe('#9');
    game.handle(snapshot(3, { events: [event(EventKind.RoundStart)] }));
    expect(game.feed).toHaveLength(0);
  });

  it('marque ses impacts sur l’adversaire', () => {
    const { game } = setup();
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    game.handle(
      snapshot(1, { events: [event(EventKind.Hit, { actor: 1, target: 2, damage: 12 })] }),
    );
    expect(game.markers).toEqual([{ x: 240, y: 72, age: 0, target: 2, damage: 12, kill: false }]);
    expect(game.damageFlash).toBe(0);

    // L'élimination qui suit change la marque de ce coup en élimination.
    game.handle(snapshot(2, { events: [event(EventKind.Kill, { actor: 1, target: 2 })] }));
    expect(game.markers.map((m) => m.kill)).toEqual([true]);
  });

  it('donne à chaque traînée son tireur, son arme et son arrêt sur un mur', () => {
    const { game } = setup();
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    game.handle(snapshot(1));
    game.update(1000 / 60, () => ({ buttons: Button.Fire, angle: 0, weapon: 0 }));
    expect(game.tracers.length).toBeGreaterThan(0);
    for (const t of game.tracers) {
      expect(t.shooter).toBe(1);
      expect(t.weapon).toBe(0);
      expect(t.wall).toBe(t.length < (RULES.weapons[0]?.range ?? 0));
    }
  });

  it('mesure le ping et ne liste pas le joueur local parmi les autres', () => {
    const { game, sent, setNow } = setup();
    game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
    setNow(5000);
    game.handle(snapshot(1));
    game.update(FRAME, idle);
    const ping = sent.find((b) => b[0] === Msg.Ping);
    expect(ping).toBeDefined();
    const clientTime = new DataView((ping ?? new Uint8Array(5)).buffer).getUint32(1, true);
    setNow(5042);
    game.handle({ type: 'pong', clientTime, tick: 3 });
    expect(game.ping).toBe(42);
    expect(game.remotePlayers().map((p) => p.id)).toEqual([2]);
  });

  describe('bruitages', () => {
    const fire = () => ({ buttons: Button.Fire, angle: 0, weapon: 0 });

    it('joue son propre tir au tir prédit, et un clic chargeur vide une fois par pression', () => {
      const { game } = setup();
      const sound = listen(game);
      game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
      game.handle(snapshot(1));
      game.update(FRAME, fire);
      expect(sound.names()).toEqual(['pistol']);
      // Le Shot du serveur pour son propre tir ne rejoue rien.
      game.handle(snapshot(2, { events: [event(EventKind.Shot, { actor: 1 })] }));
      for (let t = 3; t <= 6; t++) {
        game.handle(snapshot(t));
        game.update(1000 / 30, idle);
      }
      expect(sound.names()).toEqual(['pistol']);

      sound.clear();
      game.handle(snapshot(7, { ammo: 0 }));
      game.update(FRAME, fire);
      game.update(FRAME, fire); // maintenu : pas de second clic
      game.update(FRAME, idle);
      game.update(FRAME, fire);
      expect(sound.names()).toEqual(['empty', 'empty']);
    });

    it('place les tirs des autres selon leur position', () => {
      const { game } = setup();
      const sound = listen(game);
      game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
      game.handle(snapshot(1));
      game.update(0, idle);
      game.handle(snapshot(2, { events: [event(EventKind.Shot, { actor: 2, weapon: 2 })] }));
      for (let t = 3; t <= 6; t++) {
        game.handle(snapshot(t));
        game.update(1000 / 30, idle);
      }
      expect(sound.played).toHaveLength(1);
      expect(sound.played[0]?.name).toBe('shotgun');
      // Joueur 2 à x = 2400 (240 unités), joueur local à 720 (72 unités) : à droite.
      expect(sound.played[0]?.at?.dx).toBeCloseTo(240 - 72);
      expect(sound.played[0]?.at?.dy).toBeCloseTo(0);
    });

    it('suit touches, éliminations, rechargement, réapparition et manches', () => {
      const { game } = setup();
      const sound = listen(game);
      game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
      game.handle(snapshot(1));
      game.handle(
        snapshot(2, {
          events: [
            event(EventKind.Hit, { actor: 1, target: 2, damage: 20 }),
            event(EventKind.Kill, { actor: 1, target: 2 }),
          ],
        }),
      );
      expect(sound.names()).toEqual(['hit', 'kill']);

      sound.clear();
      game.handle(snapshot(3, { players: [player(1, { flags: Flag.Reloading }), player(2)] }));
      game.handle(snapshot(4, { players: [player(1, { flags: Flag.Reloading }), player(2)] }));
      expect(sound.names()).toEqual(['reload']);

      sound.clear();
      game.handle(
        snapshot(5, {
          players: [player(1, { flags: Flag.Dead, health: 0 }), player(2)],
          events: [
            event(EventKind.Hit, { actor: 2, target: 1, damage: 20 }),
            event(EventKind.Kill, { actor: 2, target: 1 }),
          ],
        }),
      );
      expect(sound.names()).toEqual(['hurt', 'death']);

      sound.clear();
      game.handle(snapshot(6, { players: [player(1, { flags: Flag.Protected }), player(2)] }));
      expect(sound.names()).toEqual(['respawn']);

      sound.clear();
      game.handle(snapshot(7, { events: [event(EventKind.RoundEnd)] }));
      game.handle(snapshot(8, { players: [player(1, { flags: Flag.Dead }), player(2)] }));
      game.handle(snapshot(9, { events: [event(EventKind.RoundStart)] }));
      // Tout le monde réapparaît au début de manche : l'arpège suffit.
      expect(sound.names()).toEqual(['roundEnd', 'roundStart']);
    });

    it('ne superpose pas le même son dans un snapshot', () => {
      const { game } = setup();
      const sound = listen(game);
      game.handle({ type: 'welcome', playerId: 1, seed: 0, tick: 0, token: TOKEN });
      game.handle(snapshot(1, { players: [player(1), player(2), player(3)] }));
      game.handle(
        snapshot(2, {
          players: [player(1), player(2), player(3)],
          events: [
            event(EventKind.Hit, { actor: 2, target: 1, damage: 20 }),
            event(EventKind.Hit, { actor: 3, target: 1, damage: 20 }),
            event(EventKind.Hit, { actor: 1, target: 2, damage: 20 }),
            event(EventKind.Hit, { actor: 1, target: 3, damage: 20 }),
          ],
        }),
      );
      expect(sound.names()).toEqual(['hurt', 'hit']);
      sound.clear();
      game.handle(
        snapshot(3, {
          players: [player(1), player(2), player(3)],
          events: [event(EventKind.Hit, { actor: 2, target: 1, damage: 20 })],
        }),
      );
      expect(sound.names()).toEqual(['hurt']); // snapshot suivant : rejoué
    });
  });
});
