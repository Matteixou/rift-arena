import golden from '@shared/testdata/protocol.golden.json';
import { describe, expect, it } from 'vitest';
import {
  decodeServer,
  encodeInput,
  encodeInputs,
  encodeJoin,
  encodePing,
  Msg,
  NAME_PATTERN,
  ProtocolError,
} from './protocol';

function hex(s: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

describe('codec, contre le fichier de référence écrit par le Go', () => {
  it('encode les messages client à l’octet près', () => {
    expect(toHex(encodeJoin(golden.join.name))).toBe(golden.join.hex);
    expect(toHex(encodeJoin(golden.rejoin.name, hex(golden.rejoin.token)))).toBe(golden.rejoin.hex);
    const { hex: inputHex, ...input } = golden.input;
    expect(toHex(encodeInput(input))).toBe(inputHex);
    const pair = golden.inputs.inputs.map((i) => ({
      seq: i.seq,
      buttons: i.buttons,
      angle: i.angle,
      weapon: i.weapon,
      viewTick: i.viewTick,
      viewFrac: i.viewFrac,
    }));
    expect(toHex(encodeInputs(pair))).toBe(golden.inputs.hex);
    expect(toHex(encodePing(golden.ping.clientTime))).toBe(golden.ping.hex);
  });

  it('décode les messages serveur', () => {
    const { hex: welcomeHex, token, ...welcome } = golden.welcome;
    expect(decodeServer(hex(welcomeHex))).toEqual({
      type: 'welcome',
      ...welcome,
      token: hex(token),
    });
    const { hex: pongHex, ...pong } = golden.pong;
    expect(decodeServer(hex(pongHex))).toEqual({ type: 'pong', ...pong });
    expect(decodeServer(hex(golden.score.hex))).toEqual({
      type: 'score',
      entries: golden.score.entries,
    });
    const { hex: snapHex, ...snap } = golden.snapshot;
    expect(decodeServer(hex(snapHex).buffer)).toEqual({ type: 'snapshot', ...snap });
  });
});

describe('decodeServer', () => {
  it('refuse les messages invalides', () => {
    const snap = hex(golden.snapshot.hex);
    const badEvent = snap.slice();
    badEvent[badEvent.length - 1] = 99;
    const cases = [
      new Uint8Array(0),
      new Uint8Array([0x7f]),
      encodePing(1),
      hex(golden.welcome.hex).subarray(0, 5),
      hex(golden.welcome.hex).subarray(0, 11), // sans jeton
      new Uint8Array([...hex(golden.pong.hex), 0]),
      snap.subarray(0, snap.length - 3),
      badEvent,
    ];
    for (const c of cases) expect(() => decodeServer(c)).toThrow(ProtocolError);
  });

  it('lit un message au milieu d’un tampon plus grand', () => {
    const pong = hex(golden.pong.hex);
    const big = new Uint8Array(pong.length + 8);
    big.set(pong, 4);
    expect(decodeServer(big.subarray(4, 4 + pong.length))).toMatchObject({ type: 'pong' });
  });
});

describe('messages client', () => {
  it('un input fait 14 octets, deux 27, un Join 18 au plus, 34 avec jeton', () => {
    const input = { seq: 1, buttons: 0, angle: 0, weapon: 0, viewTick: 0, viewFrac: 0 };
    expect(encodeInput(input)).toHaveLength(14);
    expect(encodeInputs([input, { ...input, seq: 2 }])).toHaveLength(27);
    expect(() => encodeInputs([])).toThrow(ProtocolError);
    expect(() => encodeInputs([input, input, input])).toThrow(ProtocolError);
    expect(encodeJoin('seize_caracteres')).toHaveLength(18);
    expect(encodeJoin('seize_caracteres', new Uint8Array(16))).toHaveLength(34);
    expect(encodeJoin('abc')[0]).toBe(Msg.Join);
  });

  it('refuse un jeton qui n’a pas 16 octets', () => {
    expect(() => encodeJoin('abc', new Uint8Array(15))).toThrow(ProtocolError);
  });

  it('valide les pseudos comme le serveur', () => {
    expect(NAME_PATTERN.test('Rift_Runner-7')).toBe(true);
    for (const bad of ['ab', 'dix-sept_lettres_', 'Éloïse', 'a b c', '<b>x</b>']) {
      expect(NAME_PATTERN.test(bad)).toBe(false);
    }
  });
});
