/**
 * Parcours d'un joueur dans un vrai navigateur (cahier des charges, section 10) :
 * ouvrir le jeu, choisir un pseudo, créer un salon, le rejoindre par son lien,
 * tirer, puis voir une élimination arriver dans le HUD et le tableau des scores.
 *
 * Alice et Bruno sont deux onglets du client construit. Le tireur qui élimine
 * Alice est un client sans rendu piloté par le test (src/e2e/harness.ts) : il
 * va vers elle et tire, ce qu'un clic de souris ne sait pas viser. Cela fait
 * 3 connexions, la limite du serveur par adresse IP.
 */
import { expect, type Page, test } from '@playwright/test';
import { chaser, Client, closeAll, play } from '../src/e2e/harness';
import { roomSocketUrl } from '../src/net/api';
import { PERFECT_LINK } from '../src/net/socket';

const gameServer = process.env.RIFT_E2E_SERVER ?? 'http://localhost:8080';

/** Ouvre le jeu, attend le réveil du serveur et entre dans la partie sous ce pseudo. */
async function join(page: Page, url: string, name: string, button: string): Promise<void> {
  await page.goto(url);
  const input = page.getByLabel('Pseudo');
  await expect(page.getByRole('button', { name: button })).toBeEnabled({ timeout: 30_000 });
  await input.fill(name);
  await page.getByRole('button', { name: button }).click();
  // En jeu : le HUD affiche la vie pleine.
  await expect(page.getByLabel('Points de vie')).toContainText('100');
}

/** Lignes du tableau des scores (Tab maintenu), en texte : « 1 Tireur 1 0 ». */
async function scoreRows(page: Page): Promise<string[]> {
  await page.keyboard.down('Tab');
  const panel = page.locator('.hud-scores');
  await expect(panel).toBeVisible();
  const rows = await panel.locator('tbody tr').evaluateAll((trs) =>
    trs.map((tr) =>
      Array.from(tr.querySelectorAll('td'))
        .map((td) => td.textContent)
        .join(' '),
    ),
  );
  await page.keyboard.up('Tab');
  return rows;
}

test('créer un salon, le rejoindre par lien, tirer et voir le score', async ({ browser }) => {
  const errors: string[] = [];
  const open = async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    return page;
  };

  // Alice ouvre le jeu et crée un salon : son lien porte le code du salon.
  const alice = await open();
  await join(alice, '/', 'Alice', 'Créer un salon');
  const link = alice.url();
  const code = new URL(link).searchParams.get('salon');
  expect(code).toMatch(/^[a-z2-9]{6}$/);

  // Sur itch.io, l'iframe interdit navigator.clipboard : l'invitation se copie quand même.
  const copied = alice.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('interdit'));
    return new Promise<string | null>((resolve) => {
      document.addEventListener(
        'copy',
        () => {
          const field = document.activeElement;
          resolve(field instanceof HTMLTextAreaElement ? field.value : null);
        },
        { once: true },
      );
    });
  });
  await alice.getByRole('button', { name: 'Inviter' }).click();
  await expect(alice.getByRole('button', { name: 'Lien copié' })).toBeVisible();
  expect(await copied).toBe(link);

  // Bruno ouvre le lien dans un autre navigateur : le bouton devient « Rejoindre ».
  const bruno = await open();
  await join(bruno, link, 'Bruno', 'Rejoindre');
  expect(await scoreRows(bruno)).toEqual(
    expect.arrayContaining([expect.stringContaining('Alice'), expect.stringContaining('Bruno')]),
  );

  // Alice tire une balle de pistolet : le serveur la compte, le chargeur baisse.
  const ammo = alice.getByLabel('Munitions').locator('.hud-ammo-value');
  await expect(ammo).toHaveText('12');
  const canvas = alice.locator('canvas');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('canvas sans dimensions');
  await alice.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2);
  await alice.mouse.down();
  await alice.waitForTimeout(100);
  await alice.mouse.up();
  await expect(ammo).not.toHaveText('12');
  expect(Number(await ammo.textContent())).toBeLessThan(12);

  // Le tireur rejoint le salon, va vers Alice et l'élimine.
  const hunter = new Client(roomSocketUrl(gameServer, code ?? ''), 'Tireur', PERFECT_LINK);
  try {
    await play([hunter], 10_000, () => hunter.game.alive);
    const aliceId = hunter.game.scores.find((s) => s.name === 'Alice')?.id ?? null;
    expect(aliceId).not.toBeNull();
    const chase = chaser(hunter);
    await play([hunter], 60_000, () => {
      chase(aliceId, 600);
      return (hunter.game.scores.find((s) => s.id === aliceId)?.deaths ?? 0) >= 1;
    });
    hunter.input = { buttons: 0, angle: 0, weapon: 0 };

    // Alice le voit : écran d'élimination (3 s), fil des éliminations, et
    // Bruno aussi, en direct ; puis le tableau des scores, qui lui reste.
    await expect(alice.getByText('Éliminé par Tireur')).toBeVisible();
    await expect(alice.getByLabel('Éliminations')).toContainText('Tireur');
    await expect(bruno.getByLabel('Éliminations')).toContainText('Alice');
    expect(await scoreRows(alice)).toEqual(
      expect.arrayContaining(['1 Tireur 1 0', expect.stringMatching(/^\d Alice 0 1$/)]),
    );
  } finally {
    await closeAll([hunter]);
    await alice.context().close();
    await bruno.context().close();
  }

  expect(errors).toEqual([]);
});
