/**
 * Codec du protocole binaire (spécification : shared/protocol.md). Port de
 * server/internal/protocol ; le fichier shared/testdata/protocol.golden.json,
 * écrit par le Go, vérifie que les deux versions restent alignées.
 */

export const Msg = {
  Join: 0x01,
  Input: 0x02,
  Ping: 0x03,
  Welcome: 0x10,
  Snapshot: 0x11,
  Pong: 0x12,
  Score: 0x13,
} as const;

/**
 * Codes de fermeture WebSocket. Abnormal (1006) n'est jamais envoyé : c'est le
 * code que le navigateur donne à une connexion coupée sans fermeture. Silence
 * est envoyé par le client qui abandonne une connexion muette.
 */
export const CloseCode = {
  Normal: 1000,
  GoingAway: 1001,
  NoStatus: 1005,
  Abnormal: 1006,
  BadPacket: 4000,
  RoomFull: 4001,
  BadName: 4002,
  RoomUnknown: 4004,
  TooSlow: 4005,
  JoinTimeout: 4008,
  Flood: 4009,
  Replaced: 4010,
  TooMany: 4029,
  Silence: 4100,
} as const;

/** Taille du jeton de reprise, en octets. */
export const TOKEN_SIZE = 16;

/** Drapeaux d'un joueur dans le snapshot. */
export const Flag = {
  Firing: 1 << 0,
  Reloading: 1 << 1,
  Dead: 1 << 2,
  Protected: 1 << 3,
} as const;

export const EventKind = {
  Shot: 1,
  Hit: 2,
  Kill: 3,
  Spawn: 4,
  RoundEnd: 5,
  RoundStart: 6,
} as const;

export const Phase = { Playing: 0, Intermission: 1 } as const;

/** Pseudo autorisé : 3 à 16 lettres ASCII, chiffres, « _ » ou « - ». */
export const NAME_PATTERN = /^[A-Za-z0-9_-]{3,16}$/;

export interface InputMessage {
  seq: number;
  buttons: number;
  /** Visée sur 65 536 directions, 0 = vers la droite, sens horaire. */
  angle: number;
  weapon: number;
  /**
   * Instant que le joueur voyait à l'écran : tick des autres joueurs affiché,
   * plus une fraction en 256es. Le serveur y juge ses tirs (compensation de
   * lag) ; 0 les juge au présent.
   */
  viewTick: number;
  viewFrac: number;
}

export interface Welcome {
  type: 'welcome';
  playerId: number;
  seed: number;
  tick: number;
  /** Jeton de reprise : renvoyé dans Join pour reprendre sa place après une coupure. */
  token: Uint8Array;
}

export interface Pong {
  type: 'pong';
  clientTime: number;
  tick: number;
}

export interface ScoreEntry {
  id: number;
  kills: number;
  deaths: number;
  name: string;
}

export interface Score {
  type: 'score';
  entries: ScoreEntry[];
}

export interface PlayerState {
  id: number;
  /** Position en dixièmes d'unité, sans perte : c'est l'état exact du serveur. */
  x: number;
  y: number;
  /** Visée sur 256 directions. */
  angle: number;
  health: number;
  weapon: number;
  flags: number;
}

export interface GameEvent {
  kind: number;
  actor: number;
  target: number;
  /** Tir : angle moyen des plombs, sur 65 536 directions. */
  angle: number;
  weapon: number;
  /** Tir : longueur de la plus longue traînée, en unités. */
  distance: number;
  /** Impact : dégâts cumulés du tireur sur la cible pendant le tick. */
  damage: number;
}

export interface Snapshot {
  type: 'snapshot';
  tick: number;
  /** Dernier input du destinataire appliqué par le serveur. */
  lastSeq: number;
  phase: number;
  /** Temps restant de la phase, en dixièmes de seconde. */
  timeLeft: number;
  /** Balles dans le chargeur de l'arme du destinataire. */
  ammo: number;
  players: PlayerState[];
  events: GameEvent[];
}

export type ServerMessage = Welcome | Pong | Score | Snapshot;

export class ProtocolError extends Error {
  override name = 'ProtocolError';
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Join : le pseudo, et le jeton de reprise reçu dans Welcome après une coupure. */
export function encodeJoin(name: string, token?: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = encoder.encode(name);
  if (bytes.length > 255) throw new ProtocolError('pseudo trop long');
  if (token && token.length !== TOKEN_SIZE) throw new ProtocolError('jeton invalide');
  const out = new Uint8Array(2 + bytes.length + (token ? TOKEN_SIZE : 0));
  out[0] = Msg.Join;
  out[1] = bytes.length;
  out.set(bytes, 2);
  if (token) out.set(token, 2 + bytes.length);
  return out;
}

/** Inputs qu'un message Input peut porter : le client les envoie par deux. */
export const MAX_INPUTS_PER_MESSAGE = 2;
const INPUT_RECORD = 13;

/** Message Input : un ou deux inputs, dans l'ordre de leurs numéros. */
export function encodeInputs(inputs: readonly InputMessage[]): Uint8Array<ArrayBuffer> {
  if (inputs.length < 1 || inputs.length > MAX_INPUTS_PER_MESSAGE) {
    throw new ProtocolError(`${inputs.length} inputs dans un message`);
  }
  const out = new Uint8Array(1 + INPUT_RECORD * inputs.length);
  const v = new DataView(out.buffer);
  v.setUint8(0, Msg.Input);
  inputs.forEach((input, i) => {
    const o = 1 + i * INPUT_RECORD;
    v.setUint32(o, input.seq, true);
    v.setUint8(o + 4, input.buttons);
    v.setUint16(o + 5, input.angle, true);
    v.setUint8(o + 7, input.weapon);
    v.setUint32(o + 8, input.viewTick, true);
    v.setUint8(o + 12, input.viewFrac);
  });
  return out;
}

export function encodeInput(input: InputMessage): Uint8Array<ArrayBuffer> {
  return encodeInputs([input]);
}

export function encodePing(clientTime: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(5);
  const v = new DataView(out.buffer);
  v.setUint8(0, Msg.Ping);
  v.setUint32(1, clientTime >>> 0, true);
  return out;
}

/** Lecteur little-endian qui lève ProtocolError au-delà de la fin. */
class Reader {
  private readonly view: DataView;
  offset = 1; // octet 0 = type

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private need(n: number): number {
    const at = this.offset;
    if (at + n > this.bytes.length) throw new ProtocolError('message tronqué');
    this.offset += n;
    return at;
  }

  u8(): number {
    return this.view.getUint8(this.need(1));
  }
  u16(): number {
    return this.view.getUint16(this.need(2), true);
  }
  i16(): number {
    return this.view.getInt16(this.need(2), true);
  }
  u32(): number {
    return this.view.getUint32(this.need(4), true);
  }
  text(n: number): string {
    const at = this.need(n);
    return decoder.decode(this.bytes.subarray(at, at + n));
  }
  /** Copie de n octets : le résultat ne retient pas le tampon reçu. */
  copy(n: number): Uint8Array {
    const at = this.need(n);
    return this.bytes.slice(at, at + n);
  }
  end(): void {
    if (this.offset !== this.bytes.length) {
      throw new ProtocolError(`${this.bytes.length - this.offset} octets en trop`);
    }
  }
}

/** Décode un message du serveur. Lève ProtocolError s'il est invalide. */
export function decodeServer(data: ArrayBuffer | Uint8Array): ServerMessage {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length === 0) throw new ProtocolError('message vide');
  const r = new Reader(bytes);
  let msg: ServerMessage;
  switch (bytes[0]) {
    case Msg.Welcome:
      msg = {
        type: 'welcome',
        playerId: r.u16(),
        seed: r.u32(),
        tick: r.u32(),
        token: r.copy(TOKEN_SIZE),
      };
      break;
    case Msg.Pong:
      msg = { type: 'pong', clientTime: r.u32(), tick: r.u32() };
      break;
    case Msg.Score: {
      const n = r.u8();
      const entries: ScoreEntry[] = [];
      for (let i = 0; i < n; i++) {
        const id = r.u16();
        const kills = r.u16();
        const deaths = r.u16();
        entries.push({ id, kills, deaths, name: r.text(r.u8()) });
      }
      msg = { type: 'score', entries };
      break;
    }
    case Msg.Snapshot:
      msg = decodeSnapshot(r);
      break;
    default:
      throw new ProtocolError(`type serveur 0x${(bytes[0] ?? 0).toString(16)} inconnu`);
  }
  r.end();
  return msg;
}

function decodeSnapshot(r: Reader): Snapshot {
  const tick = r.u32();
  const lastSeq = r.u32();
  const phase = r.u8();
  const timeLeft = r.u16();
  const ammo = r.u8();
  const players: PlayerState[] = [];
  for (let i = 0, n = r.u8(); i < n; i++) {
    players.push({
      id: r.u16(),
      x: r.i16(),
      y: r.i16(),
      angle: r.u8(),
      health: r.u8(),
      weapon: r.u8(),
      flags: r.u8(),
    });
  }
  const events: GameEvent[] = [];
  for (let i = 0, n = r.u8(); i < n; i++) {
    const e: GameEvent = {
      kind: r.u8(),
      actor: 0,
      target: 0,
      angle: 0,
      weapon: 0,
      distance: 0,
      damage: 0,
    };
    switch (e.kind) {
      case EventKind.Shot:
        e.actor = r.u16();
        e.angle = r.u16();
        e.weapon = r.u8();
        e.distance = r.u16();
        break;
      case EventKind.Hit:
        e.actor = r.u16();
        e.target = r.u16();
        e.damage = r.u8();
        break;
      case EventKind.Kill:
        e.actor = r.u16();
        e.target = r.u16();
        break;
      case EventKind.Spawn:
        e.actor = r.u16();
        break;
      case EventKind.RoundEnd:
      case EventKind.RoundStart:
        break;
      default:
        throw new ProtocolError(`événement ${e.kind} inconnu`);
    }
    events.push(e);
  }
  return { type: 'snapshot', tick, lastSeq, phase, timeLeft, ammo, players, events };
}
