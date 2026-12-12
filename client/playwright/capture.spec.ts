/**
 * Captures du README et de la page itch.io : une vidéo de partie (à couper en
 * GIF), une image en jeu, une de la page de debug réseau et une de l'accueil.
 * Ne tourne qu'avec RIFT_CAPTURE=1 : la CI l'ignore.
 *
 *   docker run -d --name rift-capture -p 8086:8080 -e MAX_CONNS_PER_IP=30 rift-arena-server
 *   RIFT_CAPTURE=1 RIFT_E2E_SERVER=http://localhost:8086 pnpm exec playwright test capture
 *
 * Le serveur de capture n'a pas de base : les manches filmées restent hors du
 * classement. Trois clients sans rendu (src/e2e/harness.ts) jouent les
 * adversaires et donnent à Node la position de chacun ; le joueur du
 * navigateur est piloté au clavier et à la souris, comme une personne.
 *
 * Les images vont dans docs/media/. La vidéo et les instants des éliminations
 * (kills.json, en secondes depuis le début de la vidéo) restent dans
 * test-results/. Pour le GIF, environ 7 s autour de deux éliminations
 * rapprochées (560 px, 12 images/s, 48 couleurs : 3,5 Mo). Les instants de
 * kills.json arrivent environ 1 s après l'élimination à l'écran : commencer
 * le GIF 2 à 2,5 s avant le premier.
 *
 *   ffmpeg -ss <début> -t 7.2 -i video.webm -vf "fps=12,scale=560:-1:flags=lanczos,
 *     split[a][b];[a]palettegen=max_colors=48:stats_mode=diff[p];
 *     [b][p]paletteuse=dither=none:diff_mode=rectangle" ../docs/media/partie.gif
 *
 * RIFT_CAPTURE_HEADED=1 ouvre une vraie fenêtre si le rendu sans fenêtre est
 * trop lent (compteur d'images en haut à gauche).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import arena from '@shared/maps/arena.json' with { type: 'json' };
import { expect, type Page, test } from '@playwright/test';
import { chaser, Client, closeAll, play } from '../src/e2e/harness';
import { mapSizeUnits, parseTiledMap } from '../src/game/map';
import { Button } from '../src/game/movement';
import { raycastWalls } from '../src/game/raycast';
import { FIXED_SCALE } from '../src/game/rules';
import { roomSocketUrl } from '../src/net/api';
import { Flag } from '../src/net/protocol';
import { PERFECT_LINK } from '../src/net/socket';
import { cameraOffset, lookOffset, viewZoom } from '../src/render/camera';

const gameServer = process.env.RIFT_E2E_SERVER ?? 'http://localhost:8080';
const map = parseTiledMap(arena);
const { width: MAP_W, height: MAP_H } = mapSizeUnits(map);
interface View {
  width: number;
  height: number;
}
/** La vidéo, en 16:9 ; les captures fixes, plus grandes pour la page de debug. */
const VIEW: View = { width: 960, height: 540 };
const STILL: View = { width: 1280, height: 720 };
const MEDIA = fileURLToPath(new URL('../../docs/media/', import.meta.url));
const RIVALS = ['Lynx', 'Orion', 'Nova'];

test.skip(process.env.RIFT_CAPTURE !== '1', 'captures : lancer avec RIFT_CAPTURE=1');
test.use({
  headless: process.env.RIFT_CAPTURE_HEADED !== '1',
  // Le rendu par la carte graphique, pas SwiftShader comme dans la CI : la
  // vidéo doit tourner à 60 images par seconde.
  launchOptions: { args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu'] },
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Où placer le pointeur pour viser dans la direction angle depuis le joueur en
 * (sx, sy) unités. La caméra suit le joueur, zoomée, décalée vers le pointeur
 * et arrêtée aux bords de la carte (render/camera.ts) : le calcul le refait,
 * en quelques passes.
 */
function pointerFor(view: View, sx: number, sy: number, angle: number, reach = 160) {
  const zoom = viewZoom(view.width, view.height);
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  let px = view.width / 2 + ux * reach;
  let py = view.height / 2 + uy * reach;
  let ox = 0;
  let oy = 0;
  for (let i = 0; i < 4; i++) {
    const lx = lookOffset(px, view.width, zoom);
    const ly = lookOffset(py, view.height, zoom);
    ox = Math.round(cameraOffset(sx + lx, view.width, MAP_W, zoom));
    oy = Math.round(cameraOffset(sy + ly, view.height, MAP_H, zoom));
    px = sx * zoom + ox + ux * reach;
    py = sy * zoom + oy + uy * reach;
  }
  return {
    x: Math.max(4, Math.min(view.width - 4, px)),
    y: Math.max(4, Math.min(view.height - 4, py)),
    /** Caméra : position à l'écran d'un point = point × zoom + décalage. */
    ox,
    oy,
    zoom,
  };
}

/** Le point (x, y) du monde est-il bien visible avec cette caméra ? */
function onScreen(view: View, x: number, y: number, cam: Camera): boolean {
  const ex = x * cam.zoom + cam.ox;
  const ey = y * cam.zoom + cam.oy;
  return ex > 50 && ex < view.width - 50 && ey > 40 && ey < view.height - 80;
}

interface Camera {
  ox: number;
  oy: number;
  zoom: number;
}

/** Positions passées d'un adversaire, pour le voir comme le navigateur le montre. */
class Trail {
  private readonly points: { t: number; x: number; y: number }[] = [];

  push(t: number, x: number, y: number): void {
    this.points.push({ t, x, y });
    while (this.points.length > 0 && (this.points[0]?.t ?? t) < t - 1000) this.points.shift();
  }

  /** Position il y a ms millisecondes (la plus ancienne connue à défaut). */
  at(t: number): { x: number; y: number } | null {
    let found: { x: number; y: number } | null = null;
    for (const p of this.points) {
      if (p.t > t) break;
      found = p;
    }
    return found ?? this.points[0] ?? null;
  }
}

/** Entre dans le salon (ou en crée un) sous ce pseudo et prend le fusil d'assaut. */
async function join(page: Page, url: string, name: string, button: string): Promise<void> {
  await page.goto(url);
  await expect(page.getByRole('button', { name: button })).toBeEnabled({ timeout: 30_000 });
  await page.getByLabel('Pseudo').fill(name);
  await page.getByRole('button', { name: button }).click();
  await expect(page.getByLabel('Points de vie')).toContainText('100');
  await page.keyboard.press('Digit2');
}

/**
 * La partie : les adversaires vont vers le joueur du navigateur, tournent
 * autour et tirent par rafales courtes ; le joueur vise le plus proche, tire
 * quand il le voit et se décale de côté. Rend quand stop() est vrai.
 */
async function fight(
  page: Page,
  rivals: Client[],
  name: string,
  stop: (kills: number) => boolean,
  onKill: () => void,
  onFiring?: () => Promise<void>,
  log?: string[],
): Promise<void> {
  const view = page.viewportSize() ?? VIEW;
  const chase = rivals.map((r) => chaser(r));
  const trails = rivals.map(() => new Trail());
  const seen = new WeakSet();
  const me = () => rivals[0]?.game.scores.find((s) => s.name === name)?.id ?? null;
  let kills = 0;
  let done = false;
  let frame = 0;
  const loop = play(rivals, 600_000, () => {
    frame++;
    const id = me();
    rivals.forEach((r, i) => {
      const target = r.game.remotePlayers().find((p) => p.id === id);
      // Rafales courtes, et plus rien quand le joueur est bas : il doit
      // gagner ses duels à l'écran.
      const fire = target !== undefined && target.health > 70 && (frame + i * 50) % 200 < 20;
      if (chase[i]?.(id, 170 + i * 40, fire)) {
        const side = Math.floor((frame + i * 25) / 55) % 2 === 0 ? Button.Left : Button.Right;
        r.input = { ...r.input, buttons: r.input.buttons | side };
      }
    });
    const now = Date.now();
    rivals.forEach((r, i) => {
      trails[i]?.push(now, r.game.predictor.x / FIXED_SCALE, r.game.predictor.y / FIXED_SCALE);
    });
    for (const k of rivals[0]?.game.feed ?? []) {
      if (seen.has(k)) continue;
      seen.add(k);
      if (id !== null && k.killerId === id) {
        kills++;
        onKill();
      }
    }
    return done;
  });

  const held = new Set<string>();
  const hold = async (codes: string[]) => {
    for (const c of [...held]) {
      if (!codes.includes(c)) {
        held.delete(c);
        await page.keyboard.up(c);
      }
    }
    for (const c of codes) {
      if (!held.has(c)) {
        held.add(c);
        await page.keyboard.down(c);
      }
    }
  };
  const gun = { on: false, since: 0 };
  const trigger = async (on: boolean) => {
    if (on === gun.on) return;
    gun.on = on;
    gun.since = Date.now();
    if (on) await page.mouse.down();
    else await page.mouse.up();
  };
  let bias = 0;
  let lastWant = 0;
  let cam: Camera = { ox: 0, oy: 0, zoom: 1 };
  let lastLog = 0;
  let prevSelf: { t: number; x: number; y: number } | null = null;
  let vel = { x: 0, y: 0 };
  try {
    while (!stop(kills)) {
      await sleep(30);
      const id = me();
      const self = rivals[0]?.game.remotePlayers().find((p) => p.id === id);
      if (!self || (self.flags & Flag.Dead) !== 0) {
        await trigger(false);
        await hold([]);
        continue;
      }
      // Le joueur vu par un adversaire a 100 ms de retard (interpolation) ; le
      // navigateur, lui, le montre au présent : on prolonge son mouvement.
      const now = Date.now();
      const ix = self.x / FIXED_SCALE;
      const iy = self.y / FIXED_SCALE;
      if (prevSelf && now > prevSelf.t) {
        const k = Math.min(1, (now - prevSelf.t) / 150);
        vel = {
          x: vel.x + k * ((ix - prevSelf.x) / (now - prevSelf.t) - vel.x),
          y: vel.y + k * ((iy - prevSelf.y) / (now - prevSelf.t) - vel.y),
        };
      }
      prevSelf = { t: now, x: ix, y: iy };
      const sx = ix + vel.x * 110;
      const sy = iy + vel.y * 110;
      // Le plus proche à l'écran d'abord : un tir sur un adversaire hors
      // champ ne se voit pas dans la vidéo.
      let best: { x: number; y: number; d: number; seen: boolean } | null = null;
      for (const [i, r] of rivals.entries()) {
        if (!r.game.alive) continue;
        // Les adversaires tels que le navigateur les affiche, 100 ms dans le
        // passé : c'est là que le serveur juge le tir (compensation de lag).
        const shown = trails[i]?.at(now - 100);
        if (!shown) continue;
        const { x, y } = shown;
        const d = Math.hypot(x - sx, y - sy);
        const seen = onScreen(view, x, y, cam);
        if (!best || (seen && !best.seen) || (seen === best.seen && d < best.d)) {
          best = { x, y, d, seen };
        }
      }
      if (!best) {
        await trigger(false);
        await hold([]);
        continue;
      }
      const dx = best.x - sx;
      const dy = best.y - sy;
      const want = Math.atan2(dy, dx);
      // Le serveur renvoie l'angle réellement visé : on corrige le modèle de
      // la caméra par petites touches, quand la cible ne tourne pas vite.
      if (Math.abs(wrap(want - lastWant)) < 0.05) {
        bias = clamp(bias + 0.15 * wrap(want - self.angle), 0.4);
      }
      lastWant = want;
      const p = pointerFor(view, sx, sy, want + bias);
      cam = p;
      await page.mouse.move(p.x, p.y, { steps: 3 });

      const clear = raycastWalls(map, sx, sy, dx / best.d, dy / best.d, best.d) >= best.d - 1;
      await trigger(clear && best.seen && best.d < 520);
      if (log && Date.now() - lastLog > 500) {
        lastLog = Date.now();
        const deg = (a: number) => Math.round((a * 180) / Math.PI);
        log.push(
          `voulu ${deg(want)}° vu ${deg(self.angle)}° biais ${deg(bias)}° ` +
            `joueur (${Math.round(sx)}, ${Math.round(sy)}) écran (${Math.round(sx * p.zoom + p.ox)}, ` +
            `${Math.round(sy * p.zoom + p.oy)}) pointeur (${Math.round(p.x)}, ${Math.round(p.y)}) ` +
            `cible ${Math.round(best.d)} ${best.seen ? 'visible' : 'hors champ'} tir ${gun.on}`,
        );
      }
      const strafe = Math.floor(Date.now() / 900) % 2 === 0;
      if (best.d > 430 || !clear) {
        const keys: string[] = [];
        if (dx > 40) keys.push('KeyD');
        if (dx < -40) keys.push('KeyA');
        if (dy > 40) keys.push('KeyS');
        if (dy < -40) keys.push('KeyW');
        await hold(keys);
      } else if (Math.abs(dx) > Math.abs(dy)) {
        await hold([strafe ? 'KeyW' : 'KeyS']);
      } else {
        await hold([strafe ? 'KeyA' : 'KeyD']);
      }
      if (gun.on && onFiring && Date.now() - gun.since > 400) await onFiring();
    }
  } finally {
    await trigger(false);
    await hold([]);
    done = true;
    await loop;
  }
}

test('partie filmée, captures du jeu, du debug et de l’accueil', async ({ browser }, testInfo) => {
  test.setTimeout(300_000);
  mkdirSync(MEDIA, { recursive: true });
  const errors: string[] = [];

  // 1. La partie filmée, jusqu'à 4 éliminations ou 90 s.
  const filmed = await browser.newContext({
    viewport: VIEW,
    recordVideo: { dir: testInfo.outputPath('video'), size: VIEW },
  });
  const t0 = Date.now();
  const page = await filmed.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await join(page, '/', 'Vega', 'Créer un salon');
  const code = new URL(page.url()).searchParams.get('salon') ?? '';
  const rivals = RIVALS.map((n) => new Client(roomSocketUrl(gameServer, code), n, PERFECT_LINK));
  const kills: number[] = [];
  const aimLog: string[] = [];
  let shot = false;
  try {
    await play(rivals, 10_000, () => rivals.every((r) => r.game.alive));
    const end = Date.now() + Number(process.env.RIFT_CAPTURE_SECONDS ?? 90) * 1000;
    await fight(
      page,
      rivals,
      'Vega',
      (n) => n >= 4 || Date.now() > end,
      () => kills.push((Date.now() - t0) / 1000),
      async () => {
        if (shot || kills.length === 0) return;
        shot = true;
        await page.screenshot({ path: `${MEDIA}partie.png` });
      },
      aimLog,
    );
    writeFileSync(testInfo.outputPath('visee.log'), aimLog.join('\n'));
    await filmed.close();
    const video = await page.video()?.path();
    writeFileSync(testInfo.outputPath('kills.json'), JSON.stringify({ video, kills }, null, 2));
    console.log(`vidéo : ${video ?? '?'}\néliminations (s) : ${kills.join(', ')}`);

    // 2. La page de debug, avec 150 ms de latence et 2 % de perte simulées.
    const debug = await browser.newContext({ viewport: STILL });
    const dpage = await debug.newPage();
    dpage.on('pageerror', (e) => errors.push(e.message));
    await join(dpage, `/?salon=${code}&debug=1&lag=150&jitter=20&loss=2`, 'Altair', 'Rejoindre');
    const until = Date.now() + 12_000;
    await fight(
      dpage,
      rivals,
      'Altair',
      () => Date.now() > until,
      () => undefined,
    );
    await dpage.screenshot({ path: `${MEDIA}debug.png` });
    await debug.close();

    // 3. L'accueil.
    const home = await browser.newContext({ viewport: STILL });
    const hpage = await home.newPage();
    hpage.on('pageerror', (e) => errors.push(e.message));
    await hpage.goto('/');
    await expect(hpage.getByRole('button', { name: 'Créer un salon' })).toBeEnabled({
      timeout: 30_000,
    });
    await hpage.waitForTimeout(2_000);
    await hpage.screenshot({ path: `${MEDIA}accueil.png` });
    await home.close();
  } finally {
    await closeAll(rivals);
  }

  expect(kills.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
