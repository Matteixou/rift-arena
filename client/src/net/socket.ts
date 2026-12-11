import { CloseCode, decodeServer, ProtocolError, type ServerMessage } from './protocol';

/** Mauvaise connexion simulée côté client (page de debug, paramètres d'URL). */
export interface LinkConditions {
  /** Latence ajoutée à l'aller-retour, en millisecondes (la moitié dans chaque sens). */
  latency: number;
  /** Retard aléatoire supplémentaire, de 0 à jitter ms, dans chaque sens. */
  jitter: number;
  /** Probabilité de perte d'un message, de 0 à 1. */
  loss: number;
}

export const PERFECT_LINK: LinkConditions = { latency: 0, jitter: 0, loss: 0 };

/** Délai minimal de retransmission TCP, en millisecondes. */
const RETRANSMIT_MS = 200;

/**
 * Sans aucune trame reçue pendant ce temps, la connexion est jugée muette et
 * abandonnée. Le serveur envoie 30 snapshots par seconde : 3 s de silence
 * veulent dire un réseau coupé, que le navigateur ne signale pas tout de suite.
 */
export const SILENCE_MS = 3000;
const WATCH_EVERY_MS = 500;

/** Repère une connexion muette : aucune trame reçue depuis limitMs. */
export class Watchdog {
  private last: number;

  constructor(
    private readonly limitMs: number,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.last = now();
  }

  /** Une trame vient d'arriver. */
  heard(): void {
    this.last = this.now();
  }

  silent(): boolean {
    return this.now() - this.last > this.limitMs;
  }
}

/**
 * File d'attente qui retarde des messages en gardant leur ordre, comme TCP :
 * un WebSocket ne perd jamais un message, une perte de paquet se traduit par
 * une retransmission qui bloque aussi les messages suivants. Une « perte »
 * ajoute donc max(200 ms, latence) à ce message et, par l'ordre, aux suivants.
 *
 * Les messages attendent dans une seule file, avec un seul minuteur : un
 * minuteur par message ne garantit pas l'ordre, car les navigateurs arrondissent
 * les délais à la milliseconde.
 */
export class DelayLine {
  private lastRelease = 0;
  private readonly queue: { release: number; deliver: () => void }[] = [];
  private armed = false;

  constructor(
    private readonly conditions: () => LinkConditions,
    private readonly now: () => number = () => performance.now(),
    private readonly random: () => number = Math.random,
    private readonly schedule: (fn: () => void, ms: number) => void = (fn, ms) => {
      setTimeout(fn, ms);
    },
  ) {}

  push(deliver: () => void): void {
    const c = this.conditions();
    const now = this.now();
    let delay = c.latency / 2 + this.random() * c.jitter;
    if (c.loss > 0 && this.random() < c.loss) delay += Math.max(RETRANSMIT_MS, c.latency);
    const release = Math.max(this.lastRelease, now + delay);
    this.lastRelease = release;
    if (release <= now && this.queue.length === 0) {
      deliver();
      return;
    }
    this.queue.push({ release, deliver });
    this.arm();
  }

  private arm(): void {
    const head = this.queue[0];
    if (this.armed || !head) return;
    this.armed = true;
    this.schedule(
      () => {
        this.flush();
      },
      Math.max(0, head.release - this.now()),
    );
  }

  private flush(): void {
    this.armed = false;
    // 1 ms de tolérance : un minuteur arrondi peut partir un peu en avance.
    const now = this.now() + 1;
    while (this.queue[0] && this.queue[0].release <= now) this.queue.shift()?.deliver();
    this.arm();
  }
}

/** Compteurs de trafic, lus par la page de debug. */
export interface TrafficStats {
  bytesIn: number;
  bytesOut: number;
  messagesIn: number;
  messagesOut: number;
}

/**
 * Connexion WebSocket au serveur de jeu : messages binaires, décodage, et
 * mauvaise connexion simulée dans les deux sens.
 */
export class GameSocket {
  conditions: LinkConditions = PERFECT_LINK;
  readonly stats: TrafficStats = { bytesIn: 0, bytesOut: 0, messagesIn: 0, messagesOut: 0 };
  onOpen: () => void = () => undefined;
  onMessage: (msg: ServerMessage) => void = () => undefined;
  onClose: (code: number, reason: string) => void = () => undefined;

  private readonly ws: WebSocket;
  private readonly up = new DelayLine(() => this.conditions);
  private readonly down = new DelayLine(() => this.conditions);
  private closed = false;
  // Mesuré à l'arrivée réelle des trames, avant la latence simulée.
  private readonly watchdog = new Watchdog(SILENCE_MS);
  private readonly watch: ReturnType<typeof setInterval>;

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.binaryType = 'arraybuffer';
    this.watch = setInterval(() => {
      if (!this.closed && this.watchdog.silent()) this.abandon('aucune nouvelle du serveur');
    }, WATCH_EVERY_MS);
    this.ws.addEventListener('open', () => {
      this.onOpen();
    });
    this.ws.addEventListener('message', (e: MessageEvent<unknown>) => {
      this.watchdog.heard();
      const data = e.data;
      if (!(data instanceof ArrayBuffer)) {
        this.fail('message texte inattendu');
        return;
      }
      this.stats.bytesIn += data.byteLength;
      this.stats.messagesIn++;
      this.down.push(() => {
        if (this.closed) return;
        let msg: ServerMessage;
        try {
          msg = decodeServer(data);
        } catch (err) {
          this.fail(err instanceof ProtocolError ? err.message : 'message invalide');
          return;
        }
        this.onMessage(msg);
      });
    });
    this.ws.addEventListener('close', (e) => {
      // La fermeture passe derrière les messages encore retardés.
      this.down.push(() => {
        this.finish(e.code, e.reason);
      });
    });
  }

  send(bytes: Uint8Array<ArrayBuffer>): void {
    this.stats.bytesOut += bytes.byteLength;
    this.stats.messagesOut++;
    this.up.push(() => {
      if (this.ws.readyState === WebSocket.OPEN) this.ws.send(bytes);
    });
  }

  close(): void {
    this.ws.close(1000);
    this.finish(1000, '');
  }

  /**
   * Abandonne la connexion sans dire au revoir (code Silence) : le serveur
   * garde la place du joueur, qui peut la reprendre avec son jeton.
   */
  abandon(reason = 'connexion abandonnée'): void {
    this.ws.close(CloseCode.Silence, 'silence');
    this.finish(CloseCode.Silence, reason);
  }

  private fail(reason: string): void {
    this.ws.close(4000, 'message serveur invalide');
    this.finish(4000, reason);
  }

  private finish(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.watch);
    this.onClose(code, reason);
  }
}

/** Conditions lues dans l'URL : ?lag=150&jitter=20&loss=2 (pourcentage). */
export function conditionsFromQuery(params: URLSearchParams): LinkConditions {
  const read = (name: string, max: number): number => {
    const v = Number(params.get(name) ?? 0);
    return Number.isFinite(v) ? Math.min(Math.max(v, 0), max) : 0;
  };
  return { latency: read('lag', 1000), jitter: read('jitter', 500), loss: read('loss', 50) / 100 };
}
