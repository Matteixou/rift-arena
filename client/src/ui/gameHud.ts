import type { WeaponRules } from '../game/rules';
import { FEED_LIFETIME, type KillNotice } from '../online/onlineGame';
import type { ScoreEntry } from '../net/protocol';
import { playerColor } from '../render/colors';
import { shade } from '../render/fx';
import { copyText } from './clipboard';
import { el, setText } from './dom';
import { ranks, roundResult } from './roundResult';

/** Ce que le HUD affiche à chaque image. */
export interface HudState {
  fps: number;
  ping: number | null;
  /** Manche en cours (true) ou écran de fin. */
  playing: boolean;
  /** Temps restant de la phase, en secondes. */
  timeLeft: number;
  health: number;
  maxHealth: number;
  weapon: number;
  ammo: number;
  reloading: boolean;
  /** Secondes depuis la mort, null en vie. */
  deadFor: number | null;
  respawnDelay: number;
  killerName: string | null;
  feed: readonly KillNotice[];
  scores: readonly ScoreEntry[];
  selfId: number | null;
  showScores: boolean;
  /** Effet « touché », de 0 à 1. */
  damage: number;
}

/** Les dernières secondes de la manche passent en rouge. */
const URGENT_SECONDS = 10;
/** Durée pendant laquelle la vie perdue reste visible avant de fondre. */
const TRAIL_HOLD_MS = 350;

/**
 * Interface de la partie en ligne, en DOM par-dessus le canevas : temps,
 * vie, munitions, fil des éliminations, tableau des scores et lien du salon.
 * Les animations sont en CSS ; le code ne fait que poser des classes et des
 * variables, et relance une animation en retirant puis remettant sa classe.
 */
export class GameHud {
  private readonly root: HTMLElement;
  private readonly stats: HTMLElement;
  private readonly timer: HTMLElement;
  private readonly feed: HTMLOListElement;
  private readonly center: HTMLElement;
  private readonly centerTitle: HTMLElement;
  private readonly centerDetail: HTMLElement;
  private readonly respawnFill: HTMLElement;
  private readonly toast: HTMLElement;
  private readonly connectionDetail: HTMLElement;
  private readonly health: HTMLElement;
  private readonly healthFill: HTMLElement;
  private readonly healthTrail: HTMLElement;
  private readonly healthText: HTMLElement;
  private readonly ammoPanel: HTMLElement;
  private readonly ammoCount: HTMLElement;
  private readonly ammoMax: HTMLElement;
  private readonly ammoName: HTMLElement;
  private readonly reloadFill: HTMLElement;
  private readonly weaponItems: HTMLElement[] = [];
  private readonly scoresPanel: HTMLElement;
  private readonly scoresTitle: HTMLElement;
  private readonly scoresDetail: HTMLElement;
  private readonly podium: HTMLOListElement;
  private readonly scoresBody: HTMLTableSectionElement;
  private readonly damage: HTMLElement;
  private readonly help: HTMLElement;
  private readonly feedItems = new Map<KillNotice, HTMLElement>();
  private scoresKey = '';
  private podiumKey = '';

  private lastHealth = -1;
  private trail = 1;
  private trailSince = 0;
  private lastAmmo = -1;
  private lastWeapon = -1;
  private lastSecond = -1;
  private reloadStart: number | null = null;
  private lastFrame = performance.now();

  constructor(
    host: HTMLElement,
    private readonly weapons: readonly WeaponRules[],
    roomLink: string,
    notice: string | null,
  ) {
    this.root = el('div', 'hud');
    this.damage = el('div', 'hud-damage');
    this.stats = el('p', 'hud-stats');
    this.timer = el('p', 'hud-timer');
    this.timer.setAttribute('role', 'timer');
    this.feed = el('ol', 'hud-feed');
    this.feed.setAttribute('aria-label', 'Éliminations');

    this.center = el('div', 'hud-center');
    this.center.setAttribute('aria-live', 'polite');
    this.centerTitle = el('p', 'hud-center-title');
    this.centerDetail = el('p', 'hud-center-detail');
    const respawn = el('div', 'hud-respawn');
    this.respawnFill = el('div', 'hud-respawn-fill');
    respawn.appendChild(this.respawnFill);
    this.center.append(this.centerTitle, this.centerDetail, respawn);

    this.toast = el('p', 'hud-toast');
    this.toast.setAttribute('aria-live', 'polite');

    const connection = el('div', 'hud-connection');
    connection.setAttribute('role', 'status');
    this.connectionDetail = el('p', 'hud-connection-detail');
    connection.append(el('p', 'hud-connection-title', 'Connexion perdue'), this.connectionDetail);

    this.health = el('div', 'hud-health');
    this.health.setAttribute('aria-label', 'Points de vie');
    this.healthText = el('span', 'hud-health-text');
    const bar = el('div', 'hud-health-bar');
    this.healthTrail = el('div', 'hud-health-trail');
    this.healthFill = el('div', 'hud-health-fill');
    bar.append(this.healthTrail, this.healthFill);
    this.health.append(this.healthText, bar);

    this.ammoPanel = el('div', 'hud-ammo-panel');
    this.ammoPanel.setAttribute('aria-label', 'Munitions');
    this.ammoName = el('span', 'hud-ammo-name');
    const count = el('span', 'hud-ammo-count');
    this.ammoCount = el('span', 'hud-ammo-value');
    this.ammoMax = el('span', 'hud-ammo-max');
    count.append(this.ammoCount, this.ammoMax);
    const reload = el('div', 'hud-reload');
    this.reloadFill = el('div', 'hud-reload-fill');
    reload.appendChild(this.reloadFill);
    this.ammoPanel.append(this.ammoName, count, reload);

    const list = el('ol', 'hud-weapons');
    list.setAttribute('aria-label', 'Armes');
    weapons.forEach((w, i) => {
      const item = el('li', 'hud-weapon');
      item.append(el('span', 'hud-weapon-key', String(i + 1)), el('span', '', w.name));
      this.weaponItems.push(item);
      list.appendChild(item);
    });

    const invite = el('div', 'hud-invite');
    const copy = el('button', 'hud-button', 'Inviter : copier le lien');
    copy.type = 'button';
    copy.addEventListener('click', () => {
      void copyText(roomLink).then((copied) => {
        if (copied) {
          copy.textContent = 'Lien copié';
          return;
        }
        // Copie refusée : le lien s'affiche, déjà sélectionné, à copier à la main.
        const link = el('input', 'hud-link');
        link.readOnly = true;
        link.value = roomLink;
        link.setAttribute('aria-label', 'Lien du salon');
        copy.replaceWith(link);
        link.select();
      });
    });
    invite.appendChild(copy);
    if (notice) invite.appendChild(el('p', 'hud-notice', notice));

    this.scoresPanel = el('section', 'hud-scores');
    this.scoresPanel.hidden = true;
    this.scoresTitle = el('h2', 'hud-scores-title');
    this.scoresDetail = el('p', 'hud-scores-detail');
    this.podium = el('ol', 'hud-podium');
    this.podium.setAttribute('aria-label', 'Podium');
    const table = el('table', 'hud-scores-table');
    const head = el('thead', '');
    const headRow = el('tr', '');
    for (const label of ['#', 'Joueur', 'Éliminations', 'Morts']) {
      const th = el('th', '', label);
      th.scope = 'col';
      headRow.appendChild(th);
    }
    head.appendChild(headRow);
    this.scoresBody = el('tbody', '');
    table.append(head, this.scoresBody);
    this.scoresPanel.append(this.scoresTitle, this.scoresDetail, this.podium, table);

    this.help = el('p', 'hud-help');
    this.setMovementKeys('ZQSD / WASD');
    this.root.append(
      this.damage,
      this.stats,
      this.timer,
      invite,
      this.feed,
      this.center,
      this.toast,
      connection,
      this.health,
      this.ammoPanel,
      list,
      this.scoresPanel,
      this.help,
    );
    host.appendChild(this.root);
  }

  setMovementKeys(label: string, reload = 'R'): void {
    this.help.textContent = `${label} : se déplacer · souris : viser · clic : tirer · 1, 2, 3 ou molette : arme · ${reload} : recharger · Tab : scores · Échap : réglages`;
  }

  destroy(): void {
    this.root.remove();
  }

  /**
   * Bandeau de reconnexion : secondes avant que le client abandonne, ou null
   * pour le cacher. La partie reste figée derrière.
   */
  setReconnecting(secondsLeft: number | null): void {
    this.root.classList.toggle('reconnecting', secondsLeft !== null);
    if (secondsLeft !== null) {
      setText(this.connectionDetail, `Reconnexion en cours… (${secondsLeft} s)`);
    }
  }

  /** Annonce brève au centre de l'écran, comme une élimination. */
  notify(label: string, text: string): void {
    this.toast.replaceChildren(
      el('span', 'hud-toast-label info', label),
      el('span', 'hud-toast-name', text),
    );
    restart(this.toast, 'show');
  }

  update(s: HudState): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;

    // Le ping seul, comme dans un jeu : les images par seconde sont sur la
    // page de debug (?debug=1).
    setText(this.stats, s.ping === null ? '…' : `${s.ping} ms`);
    this.stats.dataset.signal =
      s.ping === null ? '' : s.ping < 80 ? 'good' : s.ping < 160 ? 'fair' : 'poor';
    this.updateTimer(s);
    this.updateHealth(s, now, dt);
    this.updateAmmo(s, now);

    const dead = s.deadFor !== null;
    this.root.classList.toggle('dead', dead);
    if (s.deadFor !== null) {
      const left = Math.max(0, s.respawnDelay - s.deadFor);
      setText(this.centerTitle, s.killerName ? `Éliminé par ${s.killerName}` : 'Éliminé');
      setText(
        this.centerDetail,
        left > 0 ? `Réapparition dans ${Math.ceil(left)} s` : 'Réapparition…',
      );
      this.respawnFill.style.transform = `scaleX(${1 - left / s.respawnDelay})`;
    } else {
      setText(this.centerTitle, '');
      setText(this.centerDetail, '');
    }

    this.damage.style.opacity = String(s.damage);
    this.renderFeed(s.feed, s.selfId);
    const show = s.showScores || !s.playing;
    this.scoresPanel.hidden = !show;
    if (show) {
      const result = s.playing ? null : roundResult(s.scores, s.selfId);
      setText(this.scoresTitle, result?.title ?? 'Scores');
      setText(this.scoresDetail, result?.detail ?? '');
      this.scoresPanel.classList.toggle('end', result !== null);
      this.scoresPanel.classList.toggle('won', result?.won === true);
      if (result) this.renderPodium(s.scores);
      this.renderScores(s.scores, s.selfId);
    }
  }

  private updateTimer(s: HudState): void {
    const seconds = Math.ceil(s.timeLeft);
    setText(
      this.timer,
      s.playing
        ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
        : `Fin de manche · nouvelle manche dans ${seconds} s`,
    );
    const urgent = s.playing && seconds <= URGENT_SECONDS && seconds > 0;
    this.timer.classList.toggle('urgent', urgent);
    if (urgent && seconds !== this.lastSecond) restart(this.timer, 'tick');
    this.lastSecond = seconds;
  }

  private updateHealth(s: HudState, now: number, dt: number): void {
    const ratio = clamp01(s.health / s.maxHealth);
    if (this.lastHealth >= 0 && s.health < this.lastHealth) {
      restart(this.health, 'hit');
      this.trailSince = now;
    }
    // Vie perdue : reste affichée un instant, puis fond vers la vraie valeur.
    if (ratio >= this.trail) this.trail = ratio;
    else if (now - this.trailSince > TRAIL_HOLD_MS) {
      this.trail = Math.max(ratio, this.trail - dt * 1.2);
    }
    this.lastHealth = s.health;
    this.healthFill.style.transform = `scaleX(${ratio})`;
    this.healthTrail.style.transform = `scaleX(${this.trail})`;
    const level = ratio > 0.5 ? 'high' : ratio > 0.25 ? 'mid' : 'low';
    this.healthFill.dataset.level = level;
    this.health.classList.toggle('low', level === 'low' && s.health > 0);
    setText(this.healthText, String(Math.max(0, Math.round(s.health))));
  }

  private updateAmmo(s: HudState, now: number): void {
    const weapon = this.weapons[s.weapon];
    const magazine = weapon?.magazine ?? 0;
    if (s.weapon !== this.lastWeapon) {
      this.weaponItems.forEach((item, i) => item.classList.toggle('active', i === s.weapon));
      setText(this.ammoName, weapon?.name ?? '');
      restart(this.ammoPanel, 'swap');
      this.lastWeapon = s.weapon;
      this.lastAmmo = s.ammo;
    }
    if (s.ammo < this.lastAmmo) restart(this.ammoCount, 'bump');
    this.lastAmmo = s.ammo;

    if (s.reloading) this.reloadStart ??= now;
    else this.reloadStart = null;
    const reloadTime = (weapon?.reloadTime ?? 1) * 1000;
    const progress = this.reloadStart === null ? 0 : clamp01((now - this.reloadStart) / reloadTime);
    this.ammoPanel.classList.toggle('reloading', s.reloading);
    this.reloadFill.style.transform = `scaleX(${progress})`;

    setText(this.ammoCount, s.reloading ? '—' : String(s.ammo));
    setText(this.ammoMax, `/ ${magazine}`);
    const low = !s.reloading && magazine > 0 && s.ammo <= Math.ceil(magazine / 4);
    this.ammoPanel.classList.toggle('low', low);
    this.ammoPanel.classList.toggle('empty', !s.reloading && s.ammo === 0);
  }

  /**
   * Fil des éliminations : une ligne par élimination, créée une fois, qui
   * glisse en entrant et s'efface à la fin de sa durée de vie.
   */
  private renderFeed(feed: readonly KillNotice[], selfId: number | null): void {
    for (const [notice, item] of this.feedItems) {
      if (!feed.includes(notice)) {
        item.remove();
        this.feedItems.delete(notice);
      }
    }
    for (const k of feed) {
      if (this.feedItems.has(k)) continue;
      const mine = k.killerId === selfId || k.victimId === selfId;
      const item = el('li', mine ? 'hud-feed-item self' : 'hud-feed-item');
      item.style.setProperty('--feed-out', `${Math.max(0, FEED_LIFETIME - 0.5 - k.age)}s`);
      const killer = el('span', 'hud-name', k.killer);
      killer.style.color = nameColor(k.killerId);
      const victim = el('span', 'hud-name', k.victim);
      victim.style.color = nameColor(k.victimId);
      const icon = el('span', 'hud-feed-icon');
      icon.setAttribute('aria-label', 'a éliminé');
      item.append(killer, icon, victim);
      this.feed.appendChild(item);
      this.feedItems.set(k, item);
      if (k.killerId === selfId && k.victimId !== selfId && k.age < 0.5) {
        this.toast.replaceChildren(
          el('span', 'hud-toast-label', 'Élimination'),
          el('span', 'hud-toast-name', k.victim),
        );
        restart(this.toast, 'show');
      }
    }
  }

  /** Les trois premiers, sur des marches à leur couleur. Sans élimination, pas de marche. */
  private renderPodium(scores: readonly ScoreEntry[]): void {
    const key = scores.map((e) => `${e.id}:${e.kills}:${e.deaths}`).join(',');
    if (key === this.podiumKey) return;
    this.podiumKey = key;
    const rank = ranks(scores);
    this.podium.replaceChildren(
      ...scores.slice(0, 3).flatMap((e, i) => {
        if (e.kills === 0) return [];
        const step = el('li', 'hud-podium-step');
        step.dataset.place = String(i + 1);
        step.style.setProperty('--player', cssColor(playerColor(e.id - 1)));
        const name = el('span', 'hud-podium-name', e.name);
        name.style.color = nameColor(e.id);
        step.append(
          name,
          el('span', 'hud-podium-kills', String(e.kills)),
          el('span', 'hud-podium-block', String(rank[i] ?? i + 1)),
        );
        return [step];
      }),
    );
  }

  private renderScores(scores: readonly ScoreEntry[], selfId: number | null): void {
    const key = scores.map((e) => `${e.id}:${e.kills}:${e.deaths}`).join(',');
    if (key === this.scoresKey) return;
    this.scoresKey = key;
    const rank = ranks(scores);
    this.scoresBody.replaceChildren(
      ...scores.map((e, i) => {
        const row = el('tr', e.id === selfId ? 'self' : '');
        row.style.setProperty('--row', String(i));
        const name = el('td', 'hud-name', e.name);
        name.style.color = nameColor(e.id);
        row.append(
          el('td', 'hud-rank', String(rank[i] ?? i + 1)),
          name,
          el('td', '', String(e.kills)),
          el('td', '', String(e.deaths)),
        );
        return row;
      }),
    );
  }
}

/** Couleur d'un pseudo : celle du joueur, éclaircie pour se lire sur fond sombre. */
function nameColor(id: number): string {
  return cssColor(shade(playerColor(id - 1), 0.3));
}

/** Relance l'animation CSS portée par une classe. */
function restart(node: HTMLElement, className: string): void {
  node.classList.remove(className);
  node.getBoundingClientRect(); // force le navigateur à constater le retrait
  node.classList.add(className);
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}
