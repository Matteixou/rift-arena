# Crédits et licences

Rift Arena n'embarque aucune image, aucun son ni aucune police de tiers. La
carte, les joueurs et les tirs sont tracés avec les formes de PixiJS
(`client/src/render/`), les lueurs et éclairs sont dessinés au démarrage dans un
canvas (`client/src/render/textures.ts`), et le HUD utilise les polices du
système. Les bruitages sont synthétisés par le jeu lui-même
(`client/src/audio/`), avec un synthétiseur écrit pour le projet dans l'esprit
de jsfxr, sans en reprendre le code. La carte (`shared/maps/arena.json`) est générée par
`scripts/gen-map.mjs` et s'édite avec [Tiled](https://www.mapeditor.org/).

## Bibliothèques livrées avec le jeu

| Bibliothèque                                          | Rôle                    | Licence |
| ----------------------------------------------------- | ----------------------- | ------- |
| [PixiJS](https://pixijs.com/) 8                       | rendu WebGL du client   | MIT     |
| [coder/websocket](https://github.com/coder/websocket) | WebSocket du serveur Go | ISC     |
| [pgx](https://github.com/jackc/pgx) 5                 | accès PostgreSQL        | MIT     |
| [goose](https://github.com/pressly/goose) 3           | migrations de la base   | MIT     |

## Outils de développement (non livrés)

| Outil                                                                                                               | Licence    |
| ------------------------------------------------------------------------------------------------------------------- | ---------- |
| [Go](https://go.dev/)                                                                                               | BSD-3      |
| [TypeScript](https://www.typescriptlang.org/)                                                                       | Apache-2.0 |
| [Vite](https://vite.dev/), [Vitest](https://vitest.dev/)                                                            | MIT        |
| [Playwright](https://playwright.dev/)                                                                               | Apache-2.0 |
| [ESLint](https://eslint.org/), [typescript-eslint](https://typescript-eslint.io/), [Prettier](https://prettier.io/) | MIT        |
| [sqlc](https://sqlc.dev/)                                                                                           | MIT        |
| [staticcheck](https://staticcheck.dev/)                                                                             | MIT        |

Les licences complètes sont dans le dossier de chaque paquet
(`client/node_modules/<paquet>/LICENSE`, cache des modules Go).
