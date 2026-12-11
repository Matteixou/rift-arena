import type { Leaderboard, LeaderboardPeriod } from '../net/api';
import { el } from './dom';

const PERIODS: { period: LeaderboardPeriod; label: string; empty: string }[] = [
  {
    period: 'day',
    label: 'Aujourd’hui',
    empty: 'Aucune élimination aujourd’hui : à toi de jouer.',
  },
  { period: 'week', label: '7 jours', empty: 'Aucune élimination ces 7 derniers jours.' },
];

/** Texte affiché quand la période n'a encore aucun score. */
export function emptyLeaderboardText(period: LeaderboardPeriod): string {
  return PERIODS.find((p) => p.period === period)?.empty ?? '';
}

/** Légende lisible par un lecteur d'écran : la période et ses jours (UTC). */
export function leaderboardCaption(board: Leaderboard): string {
  return board.from === board.to
    ? `Meilleure manche de chaque joueur le ${board.from} (UTC)`
    : `Meilleure manche de chaque joueur du ${board.from} au ${board.to} (UTC)`;
}

/**
 * Classement global sur l'écran d'accueil : la meilleure manche de chaque
 * pseudo, du jour ou des 7 derniers jours. Caché si le serveur n'a pas de
 * classement. Les pseudos passent par textContent (el), jamais par du HTML.
 */
export class LeaderboardPanel {
  readonly root: HTMLElement;
  private period: LeaderboardPeriod = 'day';
  private request = 0;
  private readonly tabs = new Map<LeaderboardPeriod, HTMLButtonElement>();
  private readonly table: HTMLTableElement;
  private readonly caption: HTMLTableCaptionElement;
  private readonly body: HTMLTableSectionElement;
  private readonly empty: HTMLElement;

  constructor(private readonly load: (period: LeaderboardPeriod) => Promise<Leaderboard | null>) {
    this.root = el('section', 'leaderboard');
    this.root.setAttribute('aria-labelledby', 'leaderboard-title');
    this.root.hidden = true;
    const head = el('div', 'leaderboard-head');
    const title = el('h2', 'leaderboard-title', 'Meilleurs scores');
    title.id = 'leaderboard-title';
    const tabs = el('div', 'leaderboard-tabs');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Période');
    for (const { period, label } of PERIODS) {
      const tab = el('button', 'leaderboard-tab', label);
      tab.type = 'button';
      tab.addEventListener('click', () => {
        this.period = period;
        void this.refresh();
      });
      this.tabs.set(period, tab);
      tabs.append(tab);
    }
    head.append(title, tabs);

    this.table = el('table', 'leaderboard-table');
    this.caption = el('caption', 'leaderboard-caption');
    const thead = el('thead', '');
    const row = el('tr', '');
    for (const [text, cls] of [
      ['#', 'leaderboard-rank'],
      ['Pseudo', 'leaderboard-name'],
      ['Élim.', 'leaderboard-kills'],
    ]) {
      const th = el('th', cls ?? '', text);
      th.scope = 'col';
      row.append(th);
    }
    thead.append(row);
    this.body = el('tbody', '');
    this.table.append(this.caption, thead, this.body);
    this.empty = el('p', 'leaderboard-empty');
    this.root.append(head, this.table, this.empty);
    this.markTabs();
  }

  /** Recharge la période choisie ; une réponse arrivée trop tard est ignorée. */
  async refresh(): Promise<void> {
    const id = ++this.request;
    const period = this.period;
    this.markTabs();
    const board = await this.load(period);
    if (id !== this.request) return;
    if (!board) {
      this.root.hidden = true;
      return;
    }
    this.root.hidden = false;
    this.caption.textContent = leaderboardCaption(board);
    this.body.replaceChildren(
      ...board.entries.map((e) => {
        const tr = el('tr', '');
        tr.append(
          el('td', 'leaderboard-rank', String(e.rank)),
          el('td', 'leaderboard-name', e.nickname),
          el('td', 'leaderboard-kills', String(e.kills)),
        );
        return tr;
      }),
    );
    this.table.hidden = board.entries.length === 0;
    this.empty.textContent = board.entries.length === 0 ? emptyLeaderboardText(period) : '';
    this.empty.hidden = board.entries.length > 0;
  }

  private markTabs(): void {
    for (const [period, tab] of this.tabs) {
      tab.setAttribute('aria-pressed', String(period === this.period));
    }
  }
}
