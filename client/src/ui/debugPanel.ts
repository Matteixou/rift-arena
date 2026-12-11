import type { ServerMetrics } from '../net/api';
import {
  describeRewind,
  formatKilobytes,
  formatMicros,
  formatNumber,
  RateMeter,
} from '../online/debugStats';
import type { TrafficStats } from '../net/socket';
import { el, setText } from './dom';

/** Réglages de la page de debug, appliqués en direct. */
export interface DebugSettings {
  /** Latence ajoutée à l'aller-retour, en ms. */
  latency: number;
  /** Gigue, en ms. */
  jitter: number;
  /** Perte de paquets, en %. */
  loss: number;
  predict: boolean;
  interpolate: boolean;
  /** Afficher les positions du dernier snapshot (« fantômes »). */
  ghosts: boolean;
  /** Joindre aux inputs l'instant vu, pour que le serveur rembobine les tirs. */
  lagCompensation: boolean;
}

/** Mesures du client, relevées à chaque image. */
export interface DebugReadout {
  fps: number;
  ping: number | null;
  serverTick: number | null;
  renderDelayMs: number | null;
  pendingInputs: number;
  corrections: number;
  /** Écart de la dernière correction, en unités. */
  lastCorrection: number;
  /** Rembobinage demandé par le dernier input appliqué, en ms. */
  rewindMs: number | null;
  /** Plafond du rembobinage côté serveur, en ms. */
  maxRewindMs: number;
  traffic: TrafficStats;
}

/** Rafraîchissement du texte : 4 fois par seconde suffit à le lire. */
const REFRESH_MS = 250;

/**
 * Page de debug réseau (?debug=1), en DOM par-dessus le jeu : mesures du
 * client et du serveur, et réglages de la mauvaise connexion simulée, de la
 * prédiction, de l'interpolation et de la compensation de lag.
 */
export class DebugPanel {
  onChange: (settings: DebugSettings) => void = () => undefined;

  private readonly root: HTMLElement;
  private readonly body: HTMLElement;
  private readonly values = new Map<string, HTMLElement>();
  private readonly traffic = new RateMeter();
  private readonly serverTraffic = new RateMeter(4000);
  private readonly settings: DebugSettings;
  private lastRefresh = -Infinity;

  constructor(host: HTMLElement, initial: DebugSettings) {
    this.settings = { ...initial };
    this.root = el('section', 'debug-panel');
    this.root.setAttribute('aria-label', 'Debug réseau');

    const header = el('div', 'debug-header');
    const title = el('h2', 'debug-title', 'Debug réseau');
    const toggle = el('button', 'hud-button debug-toggle', 'Masquer');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'true');
    header.append(title, toggle);

    this.body = el('div', 'debug-body');
    toggle.addEventListener('click', () => {
      this.body.hidden = !this.body.hidden;
      toggle.textContent = this.body.hidden ? 'Afficher' : 'Masquer';
      toggle.setAttribute('aria-expanded', String(!this.body.hidden));
    });

    const list = el('dl', 'debug-values');
    for (const [key, label] of [
      ['fps', 'Images/s'],
      ['ping', 'Ping'],
      ['tick', 'Dernier tick'],
      ['delay', 'Retard des autres'],
      ['pending', 'Inputs en attente'],
      ['corrections', 'Corrections'],
      ['rewind', 'Rembobinage des tirs'],
      ['in', 'Reçu'],
      ['out', 'Envoyé'],
      ['serverTick', 'Temps de tick'],
      ['server', 'Serveur'],
    ] as const) {
      const value = el('dd', '', '…');
      list.append(el('dt', '', label), value);
      this.values.set(key, value);
    }

    const controls = el('form', 'debug-controls');
    controls.addEventListener('submit', (e) => {
      e.preventDefault();
    });
    controls.append(
      this.slider('Latence ajoutée', 'latency', 0, 300, 10, (v) => `${v} ms`),
      this.slider('Gigue', 'jitter', 0, 100, 5, (v) => `${v} ms`),
      this.slider('Perte de paquets', 'loss', 0, 10, 0.5, (v) => `${formatNumber(v)} %`),
      this.checkbox('Prédiction', 'predict'),
      this.checkbox('Interpolation', 'interpolate'),
      this.checkbox('Positions serveur', 'ghosts'),
      this.checkbox('Compensation de lag', 'lagCompensation'),
    );

    this.body.append(list, controls);
    this.root.append(header, this.body);
    host.appendChild(this.root);
  }

  /** Met à jour les mesures du client, au plus 4 fois par seconde. */
  update(nowMs: number, r: DebugReadout): void {
    const t = r.traffic;
    const [msgIn = 0, bytesIn = 0, msgOut = 0, bytesOut = 0] = this.traffic.sample(nowMs, [
      t.messagesIn,
      t.bytesIn,
      t.messagesOut,
      t.bytesOut,
    ]);
    if (nowMs - this.lastRefresh < REFRESH_MS) return;
    this.lastRefresh = nowMs;
    this.set('fps', String(r.fps));
    this.set('ping', r.ping === null ? '…' : `${r.ping} ms aller-retour`);
    this.set('tick', r.serverTick === null ? '…' : String(r.serverTick));
    const mode = this.settings.interpolate ? 'interpolation' : 'dernier snapshot';
    this.set(
      'delay',
      r.renderDelayMs === null ? '…' : `${Math.round(r.renderDelayMs)} ms (${mode})`,
    );
    this.set('pending', String(r.pendingInputs));
    this.set(
      'corrections',
      `${r.corrections} (dernière : ${formatNumber(r.lastCorrection)} unités)`,
    );
    this.set('rewind', describeRewind(r.rewindMs, r.maxRewindMs, this.settings.lagCompensation));
    this.set('in', `${Math.round(msgIn)} paquets/s · ${formatKilobytes(bytesIn)}`);
    this.set('out', `${Math.round(msgOut)} paquets/s · ${formatKilobytes(bytesOut)}`);
  }

  /** Affiche les mesures du serveur, ou null s'il ne répond pas. */
  setServer(nowMs: number, m: ServerMetrics | null): void {
    if (!m) {
      this.set('serverTick', 'indisponible');
      this.set('server', 'indisponible');
      return;
    }
    const [out = 0] = this.serverTraffic.sample(nowMs, [m.bytesOut]);
    this.set(
      'serverTick',
      `${formatMicros(m.lastTickMicros)} · max ${formatMicros(m.maxTickMicros)} (budget 5 ms)`,
    );
    this.set(
      'server',
      `${m.rooms} salon${m.rooms > 1 ? 's' : ''} · ${m.players} joueur${m.players > 1 ? 's' : ''} · ${formatKilobytes(out)} sortants`,
    );
  }

  destroy(): void {
    this.root.remove();
  }

  private set(key: string, text: string): void {
    const node = this.values.get(key);
    if (node) setText(node, text);
  }

  private slider(
    label: string,
    key: 'latency' | 'jitter' | 'loss',
    min: number,
    max: number,
    step: number,
    format: (v: number) => string,
  ): HTMLElement {
    const field = el('label', 'debug-field');
    const name = el('span', 'debug-label', label);
    const output = el('output', 'debug-output', format(this.settings[key]));
    const input = el('input', 'debug-range');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(Math.min(Math.max(this.settings[key], min), max));
    input.addEventListener('input', () => {
      this.settings[key] = Number(input.value);
      output.textContent = format(this.settings[key]);
      this.onChange({ ...this.settings });
    });
    field.append(name, output, input);
    return field;
  }

  private checkbox(
    label: string,
    key: 'predict' | 'interpolate' | 'ghosts' | 'lagCompensation',
  ): HTMLElement {
    const field = el('label', 'debug-check');
    const input = el('input', '');
    input.type = 'checkbox';
    input.checked = this.settings[key];
    input.addEventListener('change', () => {
      this.settings[key] = input.checked;
      this.onChange({ ...this.settings });
    });
    field.append(input, el('span', '', label));
    return field;
  }
}
