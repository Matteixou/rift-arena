import { defineConfig, devices } from '@playwright/test';

/**
 * Test de bout en bout dans un vrai navigateur (Chromium), contre un serveur Go
 * déjà lancé :
 *
 *   RIFT_E2E_SERVER=http://localhost:8080 pnpm exec playwright test
 *
 * Le client testé est celui qui part en ligne : construit par Vite, servi par
 * « vite preview », qui relaie l'API et le WebSocket vers RIFT_E2E_SERVER.
 */
const gameServer = process.env.RIFT_E2E_SERVER ?? 'http://localhost:8080';
const port = 4173;
const ci = process.env.CI !== undefined;

export default defineConfig({
  testDir: 'playwright',
  // Un seul salon à la fois : le serveur limite les connexions (3) et les
  // créations de salon (5 par minute) par adresse IP.
  workers: 1,
  fullyParallel: false,
  forbidOnly: ci,
  retries: ci ? 2 : 0,
  timeout: 120_000,
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
    launchOptions: {
      // Les machines de CI n'ont pas de carte graphique : WebGL (PixiJS) passe
      // par SwiftShader, le rendu logiciel de Chromium, qui ne s'active plus
      // tout seul.
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  webServer: {
    command: `pnpm exec vite build && pnpm exec vite preview --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !ci,
    env: { RIFT_SERVER: gameServer },
    timeout: 120_000,
  },
});
