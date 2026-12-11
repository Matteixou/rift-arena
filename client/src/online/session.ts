import type { Ticker } from 'pixi.js';
import type { SoundSink } from '../audio/soundBoard';
import { DEFAULT_KEYS, type KeyBindings } from '../settings';
import { radiansToAngle } from '../game/angle';
import type { GameMap } from '../game/map';
import { FIXED_SCALE, moveParams, RULES } from '../game/rules';
import { Controls, keyboardLayout, keyHelp, type KeyboardLayoutMap } from '../input/controls';
import { fetchServerMetrics, roomSocketUrl } from '../net/api';
import { encodeJoin, Flag, Phase, type ServerMessage } from '../net/protocol';
import { GameSocket, type LinkConditions, type TrafficStats } from '../net/socket';
import type { PlayerView, Scene } from '../render/scene';
import { DebugPanel, type DebugSettings } from '../ui/debugPanel';
import { GameHud } from '../ui/gameHud';
import { renderDelayMs } from './debugStats';
import { OnlineGame } from './onlineGame';
import { connectionLost, RECONNECT_WINDOW_MS, retryable, retryDelay } from './reconnect';

/** Relevé des mesures du serveur par la page de debug. */
const METRICS_INTERVAL_MS = 2000;

export interface SessionOptions {
  server: string;
  code: string;
  name: string;
  map: GameMap;
  scene: Scene;
  host: HTMLElement;
  conditions: LinkConditions;
  predict: boolean;
  /** Page de debug réseau (?debug=1). */
  debug: boolean;
  roomLink: string;
  /** Bruitages de la partie. */
  sounds?: SoundSink;
  /** Touches choisies dans les réglages, relues en cours de partie. */
  keys?: () => KeyBindings;
  /** Fenêtre des réglages, ouverte et fermée par Échap pendant la partie. */
  settings?: { toggle(): void };
  /** Appelé quand le serveur a accepté le joueur. */
  onStart: () => void;
  /** Appelé à la fin de la connexion, avec le code de fermeture. */
  onEnd: (code: number, started: boolean) => void;
}

/**
 * Une partie dans un salon : socket, partie, commandes, HUD et rendu. Après une
 * coupure, la session se reconnecte seule avec le jeton de reprise ; HUD,
 * commandes et rendu restent, seule la connexion (et la partie, qui repart des
 * snapshots) change.
 */
export function startSession(o: SessionOptions): void {
  // Réglages de la page de debug, gardés d'une connexion à l'autre.
  let conditions = o.conditions;
  const settings = { predict: o.predict, interpolate: true, lagCompensation: true };
  let socket!: GameSocket;
  const newGame = (): OnlineGame => {
    const g = new OnlineGame(o.map, RULES, moveParams(RULES), (b) => {
      socket.send(b);
    });
    g.predictor.enabled = settings.predict;
    g.interpolate = settings.interpolate;
    g.lagCompensation = settings.lagCompensation;
    if (o.sounds) g.sounds = o.sounds;
    return g;
  };
  let game = newGame();

  // Reconnexion : jeton reçu dans Welcome, état de la connexion.
  let token: Uint8Array | undefined;
  let link: 'joining' | 'playing' | 'reconnecting' = 'joining';
  let lostAt = 0;
  let lostCode = 0;
  let attempt = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  // Trafic des connexions précédentes : la page de debug montre le cumul, sans
  // retomber à zéro à chaque reconnexion.
  const pastTraffic: TrafficStats = { bytesIn: 0, bytesOut: 0, messagesIn: 0, messagesOut: 0 };
  const traffic = (): TrafficStats => ({
    bytesIn: pastTraffic.bytesIn + socket.stats.bytesIn,
    bytesOut: pastTraffic.bytesOut + socket.stats.bytesOut,
    messagesIn: pastTraffic.messagesIn + socket.stats.messagesIn,
    messagesOut: pastTraffic.messagesOut + socket.stats.messagesOut,
  });

  let controls: Controls | null = null;
  let hud: GameHud | null = null;
  let debug: DebugPanel | null = null;
  let ghosts = false;
  let metricsTimer: ReturnType<typeof setInterval> | undefined;
  const metricsAbort = new AbortController();
  let frames = 0;
  let elapsed = 0;
  let fps = 0;
  const keysAbort = new AbortController();
  // Aide du HUD : refaite quand les touches changent dans les réglages.
  let layout: KeyboardLayoutMap | null = null;
  let helpFor: KeyBindings | null = null;

  const tick = (ticker: Ticker): void => {
    if (!controls || !hud) return;
    if (link === 'reconnecting') {
      // Partie figée : aucun input envoyé, la dernière image reste affichée.
      const left = RECONNECT_WINDOW_MS - (performance.now() - lostAt);
      hud.setReconnecting(Math.max(0, Math.ceil(left / 1000)));
      return;
    }
    const c = controls;
    // Position du joueur local : prédite, interpolée entre deux pas d'input.
    const a = game.alpha;
    const p = game.predictor;
    const x = (p.prevX + (p.x - p.prevX) * a) / FIXED_SCALE;
    const y = (p.prevY + (p.y - p.prevY) * a) / FIXED_SCALE;

    // Temps réel écoulé : deltaMS de Pixi est plafonné à 100 ms, et une image
    // lente ferait prendre du retard à l'horloge du réseau.
    game.update(ticker.elapsedMS, () => {
      const s = c.sample();
      const self = o.scene.toScreen(game.predictor.x / FIXED_SCALE, game.predictor.y / FIXED_SCALE);
      const angle = radiansToAngle(Math.atan2(s.pointerY - self.y, s.pointerX - self.x));
      return { buttons: s.buttons, weapon: s.weapon, angle };
    });

    o.scene.follow(x, y);
    const views: PlayerView[] = game.remotePlayers().map((r) => ({
      id: r.id,
      x: r.x / FIXED_SCALE,
      y: r.y / FIXED_SCALE,
      angle: r.angle,
      name: game.nameOf(r.id),
      colorIndex: r.id - 1,
      health: r.health,
      dead: (r.flags & Flag.Dead) !== 0,
      shielded: (r.flags & Flag.Protected) !== 0,
      weapon: r.weapon,
      reloading: (r.flags & Flag.Reloading) !== 0,
    }));
    const self = game.self;
    const state = c.peek();
    o.scene.aimAt(state.pointerX, state.pointerY);
    if (self && game.selfId !== null) {
      const screen = o.scene.toScreen(x, y);
      views.push({
        id: self.id,
        x,
        y,
        angle: Math.atan2(state.pointerY - screen.y, state.pointerX - screen.x),
        name: game.nameOf(self.id),
        colorIndex: self.id - 1,
        health: self.health,
        dead: (self.flags & Flag.Dead) !== 0,
        shielded: (self.flags & Flag.Protected) !== 0,
        weapon: self.weapon,
        reloading: (self.flags & Flag.Reloading) !== 0,
        self: true,
      });
    }
    o.scene.drawPlayers(views);
    o.scene.drawTracers(game.tracers);
    o.scene.drawMarkers(game.markers);
    o.scene.drawGhosts(
      ghosts
        ? game.serverPositions().map((s) => ({
            x: s.x / FIXED_SCALE,
            y: s.y / FIXED_SCALE,
            colorIndex: s.id - 1,
          }))
        : [],
      RULES.player.hitRadius,
    );

    frames++;
    elapsed += ticker.elapsedMS;
    if (elapsed >= 500) {
      fps = Math.round((frames * 1000) / elapsed);
      frames = 0;
      elapsed = 0;
    }
    const keys = o.keys?.() ?? DEFAULT_KEYS;
    if (keys !== helpFor) {
      helpFor = keys;
      const help = keyHelp(keys, layout);
      hud.setMovementKeys(help.move, help.reload);
    }
    const snap = game.latest;
    hud.update({
      fps,
      ping: game.ping,
      playing: snap?.phase !== Phase.Intermission,
      timeLeft: (snap?.timeLeft ?? 0) / 10,
      health: self?.health ?? 0,
      maxHealth: RULES.player.maxHealth,
      weapon: self?.weapon ?? game.weapon,
      ammo: snap?.ammo ?? 0,
      reloading: self ? (self.flags & Flag.Reloading) !== 0 : false,
      deadFor: game.deadFor,
      respawnDelay: RULES.player.respawnDelay,
      killerName: game.killerName,
      feed: game.feed,
      scores: game.scores,
      selfId: game.selfId,
      showScores: state.scores,
      damage: game.damageFlash / 0.3,
    });
    debug?.update(ticker.lastTime, {
      fps,
      ping: game.ping,
      serverTick: snap?.tick ?? null,
      renderDelayMs: renderDelayMs(
        snap?.tick ?? null,
        game.interpolate ? game.interpolator.renderTick : (snap?.tick ?? null),
        RULES.tickRate,
      ),
      pendingInputs: p.pendingCount,
      corrections: p.corrections,
      lastCorrection: p.lastCorrection / FIXED_SCALE,
      rewindMs: p.rewindTicks === null ? null : (p.rewindTicks * 1000) / RULES.tickRate,
      maxRewindMs: RULES.maxRewind * 1000,
      traffic: traffic(),
    });
  };

  const applyDebug = (s: DebugSettings): void => {
    conditions = { latency: s.latency, jitter: s.jitter, loss: s.loss / 100 };
    socket.conditions = conditions;
    settings.predict = s.predict;
    settings.interpolate = s.interpolate;
    settings.lagCompensation = s.lagCompensation;
    game.predictor.enabled = s.predict;
    game.interpolate = s.interpolate;
    ghosts = s.ghosts;
    game.lagCompensation = s.lagCompensation;
  };

  const startDebug = (): void => {
    const panel = new DebugPanel(o.host, {
      latency: o.conditions.latency,
      jitter: o.conditions.jitter,
      loss: o.conditions.loss * 100,
      predict: o.predict,
      interpolate: true,
      ghosts: false,
      lagCompensation: true,
    });
    panel.onChange = applyDebug;
    debug = panel;
    const poll = (): void => {
      void fetchServerMetrics(o.server, metricsAbort.signal).then((m) => {
        if (debug === panel) panel.setServer(performance.now(), m);
      });
    };
    poll();
    metricsTimer = setInterval(poll, METRICS_INTERVAL_MS);
  };

  // Avec la page de debug, les réglages changent en direct : elle les affiche.
  const notice = o.debug ? null : describeConditions(o.conditions, o.predict);
  const onMessage = (msg: ServerMessage): void => {
    if (msg.type === 'welcome') {
      token = msg.token;
      if (link === 'reconnecting') {
        // Nouvelle connexion, numéros d'input repartis de zéro : une partie
        // neuve, que le Welcome et les snapshots remettent aussitôt à jour.
        const resumed = msg.playerId === game.selfId;
        clearTimeout(retryTimer);
        game = newGame();
        hud?.setReconnecting(null);
        hud?.notify('Connexion', resumed ? 'rétablie' : 'rétablie, nouvelle place');
      }
      link = 'playing';
    }
    game.handle(msg);
    if (msg.type === 'welcome' && !hud) {
      controls = new Controls(o.scene.canvas, RULES.weapons.length, o.keys);
      hud = new GameHud(o.host, RULES.weapons, o.roomLink, notice);
      void keyboardLayout().then((l) => {
        layout = l;
        helpFor = null;
      });
      if (o.debug) startDebug();
      const settingsPanel = o.settings;
      if (settingsPanel) {
        window.addEventListener(
          'keydown',
          (e) => {
            if (e.key === 'Escape' && !e.repeat) settingsPanel.toggle();
          },
          { signal: keysAbort.signal },
        );
      }
      o.scene.app.ticker.add(tick);
      o.onStart();
    }
  };

  const end = (code: number): void => {
    clearTimeout(retryTimer);
    const started = hud !== null;
    o.scene.app.ticker.remove(tick);
    controls?.dispose();
    keysAbort.abort();
    hud?.destroy();
    debug?.destroy();
    clearInterval(metricsTimer);
    metricsAbort.abort();
    controls = null;
    hud = null;
    debug = null;
    o.scene.drawPlayers([]);
    o.scene.drawGhosts([], 0);
    o.onEnd(code, started);
  };

  const onClose = (code: number): void => {
    if (link === 'playing' && connectionLost(code)) {
      link = 'reconnecting';
      lostAt = performance.now();
      lostCode = code;
      attempt = 0;
      retry();
      return;
    }
    if (link === 'reconnecting') {
      if (retryable(code) && performance.now() - lostAt < RECONNECT_WINDOW_MS) {
        retry();
        return;
      }
      // Abandon : le message parle de la coupure, pas de la dernière tentative.
      end(retryable(code) ? lostCode : code);
      return;
    }
    end(code);
  };

  const connect = (): void => {
    if (socket as GameSocket | undefined) {
      pastTraffic.bytesIn += socket.stats.bytesIn;
      pastTraffic.bytesOut += socket.stats.bytesOut;
      pastTraffic.messagesIn += socket.stats.messagesIn;
      pastTraffic.messagesOut += socket.stats.messagesOut;
    }
    const s = new GameSocket(roomSocketUrl(o.server, o.code));
    s.conditions = conditions;
    s.onOpen = () => {
      s.send(encodeJoin(o.name, token));
    };
    s.onMessage = onMessage;
    s.onClose = onClose;
    socket = s;
  };

  const retry = (): void => {
    attempt++;
    retryTimer = setTimeout(connect, retryDelay(attempt));
  };

  connect();
}

function describeConditions(c: LinkConditions, predict: boolean): string | null {
  const parts: string[] = [];
  if (c.latency > 0) parts.push(`latence +${c.latency} ms`);
  if (c.jitter > 0) parts.push(`gigue ${c.jitter} ms`);
  if (c.loss > 0) parts.push(`perte ${Math.round(c.loss * 100)} %`);
  if (!predict) parts.push('prédiction désactivée');
  return parts.length > 0 ? `Simulation : ${parts.join(', ')}` : null;
}
