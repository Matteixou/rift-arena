/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Adresse du serveur de jeu en production (Render), par exemple https://rift-arena.onrender.com. */
  readonly VITE_SERVER_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
