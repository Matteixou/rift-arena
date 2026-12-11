import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Fichiers partagés avec le serveur Go : règles, carte, fichiers de référence.
const shared = fileURLToPath(new URL('../shared', import.meta.url));
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
// Serveur Go local vers lequel le serveur de dev relaie l'API et le WebSocket.
const gameServer = process.env.RIFT_SERVER ?? 'http://localhost:8080';

export default defineConfig({
  resolve: {
    alias: { '@shared': shared },
  },
  server: {
    port: 5173,
    // Autorise Vite à servir ../shared, hors du dossier client.
    fs: { allow: [repoRoot] },
    // En dev, le serveur Go tourne à côté : la page et le jeu partagent une origine.
    proxy: {
      '/api': gameServer,
      '/healthz': gameServer,
      '/debug/metrics': gameServer,
      '/ws': { target: gameServer, ws: true },
    },
  },
  // Chemins relatifs : itch.io sert le jeu depuis un sous-dossier, où des
  // adresses absolues (/assets/...) ne trouveraient pas les fichiers.
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1024,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/main.ts'],
    },
  },
});
