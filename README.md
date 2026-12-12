# Rift Arena

Tir multijoueur en vue de dessus, jouable dans le navigateur : serveur de jeu
autoritaire en **Go**, client **TypeScript + PixiJS**. Projet portfolio centré sur
le temps réel et le netcode (prédiction, interpolation, compensation de lag).

![Une manche filmée : Vega élimine Lynx puis Orion au fusil d'assaut](docs/media/partie.gif)

## État

**Jouer :** [rift-arena-gamma.vercel.app](https://rift-arena-gamma.vercel.app) ou
[sur itch.io](https://matteixou.itch.io/rift-arena).
Le serveur gratuit se met en veille quand personne ne joue : le premier
chargement peut prendre une minute.

**Les 14 user stories du cahier des charges sont codées**, avec une réserve : pas
de sensibilité de visée (US-10, [pourquoi](#choix-techniques)). Le serveur Go fait
tourner les salons à 30 ticks/s ; le client se connecte en WebSocket, prédit ses
propres déplacements, interpole les autres joueurs, et le serveur juge chaque tir
sur ce que le tireur voyait. On peut créer un salon, partager son lien, jouer une
manche de 3 min avec score et réapparition, et tout observer avec `?debug=1`.
Chaque manche terminée est enregistrée dans PostgreSQL (Neon en ligne) et
l'accueil affiche les meilleurs scores du jour et de la semaine. Un test
Playwright joue une partie dans Chromium à chaque passage de la CI.
Les choix du netcode sont expliqués dans [`docs/netcode.md`](docs/netcode.md), les schémas
d'architecture sont dans [`docs/architecture.md`](docs/architecture.md) et les licences dans
[`CREDITS.md`](CREDITS.md). Le cahier des charges est dans
[`docs/cahier-des-charges.md`](docs/cahier-des-charges.md).

- [x] Simulation pure en Go (`server/internal/game`) : déplacement, collisions,
      3 armes, cadence, rechargement, dégâts, régénération, réapparition, manches.
- [x] Déterminisme : même graine + mêmes inputs = même état, bit pour bit.
- [x] Protocole binaire ([`shared/protocol.md`](shared/protocol.md)), codecs Go et
      TypeScript vérifiés sur les mêmes fichiers de référence.
- [x] Salon : une goroutine par salon, tick fixe, 10 joueurs max, fermeture après
      5 min vide, pseudos uniques et filtrés.
- [x] Serveur HTTP : `/healthz`, `POST /api/rooms`, `GET /api/leaderboard`, `/ws`, `/debug/metrics`
      (temps de tick, octets envoyés, mémoire). Origine vérifiée, 3 connexions et
      5 créations de salon par minute et par IP.
- [x] Client : salon par lien, pseudo, prédiction et réconciliation,
      interpolation à 100 ms, HUD (vie, arme, chargeur, chrono, fil des
      éliminations, tableau des scores sur Tab), écran de réveil du serveur.
- [x] Latence simulée dans l'URL : `?lag=150&jitter=20&loss=2`, et `?predict=0`
      pour couper la prédiction.
- [x] Page de debug réseau (`?debug=1`) : images/s, ping, tick, retard
      d'affichage, inputs en attente, corrections, paquets et octets par seconde,
      rembobinage des tirs, temps de tick et trafic du serveur ; curseurs de
      latence, gigue et perte ; prédiction, interpolation et compensation de lag
      activables ; positions du serveur dessinées sous les joueurs.
- [x] Compensation de lag : chaque input dit quel instant le joueur voyait, le
      serveur rembobine les cibles à cet instant (1 s d'historique, plafond de
      400 ms), au dixième près de ce que le client affichait.
- [x] Bots Go (`cmd/bot`) : adversaires pour tester seul, et test de charge.
- [x] Test Playwright (`client/playwright`) : dans Chromium, contre le client
      construit et un vrai serveur, Alice crée un salon, Bruno le rejoint par
      son lien, Alice tire (le serveur décompte la balle), puis un tireur
      piloté par le test l'élimine : écran d'élimination, fil des éliminations
      et tableau des scores sont vérifiés. Sans carte graphique, WebGL passe par
      SwiftShader ; 5 passages sur 5 en local.
- [x] Classement global (cahier des charges, section 7) : à la fin de chaque
      manche, le serveur écrit la manche et les scores dans une transaction,
      depuis une file d'arrière-plan qui ne fait jamais attendre le salon.
      `GET /api/leaderboard?period=day|week` en lecture seule, gardé 30 s en
      mémoire ; l'accueil affiche la meilleure manche de chaque pseudo.
      Migrations goose appliquées au démarrage, requêtes typées par sqlc, pgx.
      Facultatif : sans `DATABASE_URL`, le jeu tourne sans classement.
- [x] Image Docker du serveur : 24 Mo.
- [x] En ligne : le client sur Vercel
      ([rift-arena-gamma.vercel.app](https://rift-arena-gamma.vercel.app),
      [`client/vercel.json`](client/vercel.json)), le serveur sur l'offre
      gratuite de Render ([`render.yaml`](render.yaml)), publication sur
      itch.io dans la CI, guide pas à pas dans
      [`docs/deploiement.md`](docs/deploiement.md).
- [x] Reconnexion automatique (US-08) : après une coupure de moins de 10 s, le
      joueur reprend sa place (position, vie, munitions, score) grâce à un
      jeton de reprise reçu à l'entrée. Le serveur garde la place 15 s, le
      client réessaie pendant 20 s derrière un bandeau « Connexion perdue ».
      Détails dans [`shared/protocol.md`](shared/protocol.md).
- [x] Bruitages et réglages (US-10) : 12 sons synthétisés dans le code (tirs
      des 3 armes, touche, élimination, dégâts, mort, rechargement, chargeur
      vide, réapparition, début et fin de manche). Les tirs des autres joueurs
      sont plus ou moins forts et placés à gauche ou à droite selon la distance.
      Bouton « Réglages » à l'accueil, Échap en partie : volume, touches de
      déplacement et de rechargement reconfigurables, gardés dans le navigateur.
- [x] Rejeu des manches (US-13) : avec `REPLAY_DIR`, le serveur enregistre ce
      qui entre dans la simulation de chaque salon ; `cmd/replay` rejoue la
      partie et vérifie, par des empreintes SHA-256, qu'elle est identique bit
      pour bit. Le fichier pèse environ 2 Ko par seconde à 10 bots.
- [x] Rendu : caméra rapprochée, lampes et ombres portées par les murs, soldats
      animés (pas, recul, rechargement, chute à la mort), particules, écran de
      fin avec podium. Les mouvements se réduisent avec le réglage « réduire les
      animations » du système.
- [x] Mesure sur la vraie instance gratuite de Render : 30 ticks/s tenus avec
      10 joueurs pendant 5 minutes (détails plus bas).
- [x] [Page itch.io](https://matteixou.itch.io/rift-arena) publique (textes,
      captures, contrôles), jeu testé depuis cette page avec un second joueur
      ([`docs/itch.md`](docs/itch.md)).
- [x] Classement en ligne : base Neon gratuite à Francfort, testée avec une
      manche complète sur le vrai serveur.
- [ ] Reste : publier la vidéo du devlog.

### Mesures

| Mesure                                                       | Résultat                                                                                                                                                  |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Couverture `internal/game`                                   | 100 % (objectif ≥ 80 %)                                                                                                                                   |
| Manche complète à 10 joueurs (9 bots + un navigateur, 215 s) | 30 snapshots/s tenus, fin de manche, classement et nouvelle manche, 0 déconnexion                                                                         |
| Temps de tick à 10 joueurs                                   | 0,02 à 0,07 ms d'ordinaire, 3,4 ms au pire (budget : 5 ms)                                                                                                |
| Trafic sortant à 10 joueurs                                  | 3,7 Ko/s par joueur de charge utile WebSocket ; environ 5,3 Ko/s avec les en-têtes TCP/IP, estimés à 55 o par snapshot (budget : 6 Ko/s en-têtes compris) |
| Mémoire du serveur à 10 joueurs                              | 10 Mo                                                                                                                                                     |
| Client à 150 ms de latence et 2 % de perte                   | 0 correction de prédiction (test de bout en bout)                                                                                                         |
| Rembobinage demandé par le client (médiane)                  | 133 ms sans latence ajoutée, 290 ms à +150 ms : plus que les 200 ms du cahier des charges, d'où le plafond relevé à 400 ms                                |
| Cible qui se déplace, tireur à +150 ms                       | 71 % des balles touchent avec la compensation (plafond 400 ms), 41 % avec le plafond de 200 ms du cahier des charges, 19 % sans                           |

Ces mesures viennent d'un PC de développement, avec le serveur dans Docker.
L'instance gratuite de Render (0,1 vCPU) a été simulée avec un quota Docker
(détails dans [`docs/netcode.md`](docs/netcode.md#9-charge-et-instance-gratuite-de-render)) :

- avec un input par message et le réglage par défaut, 6 joueurs tiennent et
  10 sont à la limite, le CPU collé au plafond ;
- le CPU part dans les messages (lire les inputs : la moitié du temps), pas
  dans la simulation (0,09 ms par tick) ;
- avec `GOMAXPROCS=1`, réglé dans [`render.yaml`](render.yaml), 10 joueurs
  tiennent avec de la marge : 6,5 à 7,9 % d'un cœur au lieu de 9,9 %, et des
  snapshots plus réguliers ;
- les inputs envoyés par deux ajoutent de la marge : avec `GOMAXPROCS=1`,
  5,9 % d'un cœur au lieu de 7,8 % (un essai chacun) ;
- sur la vraie instance (10 bots pendant 5 minutes, à travers internet), le
  serveur tient 30 ticks/s sans déconnexion : tick de 1,3 ms au pire,
  3,6 Ko/s par joueur, 13 Mo de mémoire
  ([détails](docs/netcode.md#sur-la-vraie-instance-de-render)).

## Prérequis

- Go 1.27 ou plus : `winget install GoLang.Go` (ou Docker, voir plus bas)
- Node.js 22.12+ (ou 24) et pnpm 12

## Jouer en local

```sh
# Terminal 1 : le serveur, sur http://localhost:8080
cd server && go run ./cmd/server

# Terminal 2 : le client, sur http://localhost:5173 (Vite relaie /api et /ws vers :8080)
cd client && pnpm install && pnpm dev
```

Ouvrir http://localhost:5173, choisir un pseudo : un salon est créé et son lien
s'affiche dans la barre d'adresse (`?salon=ab3k7z`). Un second onglet sur le
même lien rejoint la partie.

Sans Go installé, le serveur tourne dans Docker :

```sh
docker build -f docker/Dockerfile -t rift-arena-server .
docker run --rm -p 8080:8080 rift-arena-server
```

Pour enregistrer les parties d'un serveur de développement, puis les rejouer et
vérifier qu'elles sont identiques (sous PowerShell :
`$env:REPLAY_DIR="../replays"; go run ./cmd/server`) :

```sh
cd server
REPLAY_DIR=../replays go run ./cmd/server
go run ./cmd/replay ../replays/<fichier>.rift            # éliminations et classement de chaque manche
go run ./cmd/replay -round 2 ../replays/<fichier>.rift   # une seule manche
```

Pour jouer contre des bots (il faut relever la limite de connexions par IP du
serveur, de 3 par défaut, pour en lancer plus de deux ; sous PowerShell :
`$env:MAX_CONNS_PER_IP=30; go run ./cmd/server`) :

```sh
cd server
go run ./cmd/bot -room ab3k7z            # un bot dans ton salon
MAX_CONNS_PER_IP=30 go run ./cmd/server  # puis, pour un test de charge :
go run ./cmd/bot -n 10 -duration 10m
```

Sans Go installé, les bots tournent aussi dans Docker (depuis la racine du dépôt) :

```sh
docker run --rm -v "${PWD}:/repo" -w /repo/server golang:1 \
  go run ./cmd/bot -server http://host.docker.internal:8080 -shared ../shared -room ab3k7z
```

| Paramètre d'URL | Effet                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `?salon=code`   | rejoindre ce salon                                                                                        |
| `?lag=150`      | latence aller-retour simulée, en ms (0 à 1 000)                                                           |
| `?jitter=20`    | gigue simulée, en ms                                                                                      |
| `?loss=2`       | perte de paquets simulée, en % (retransmission façon TCP)                                                 |
| `?predict=0`    | couper la prédiction (pour la démo)                                                                       |
| `?debug=1`      | page de debug réseau, réglages en direct                                                                  |
| `?slowmo=0.2`   | effets visuels au ralenti (entre 0 et 1), pour les régler image par image ; le réseau garde le temps réel |
| `?local=1`      | aperçu local sans serveur (étape 1)                                                                       |

## Commandes

```sh
# Serveur
cd server
go test -race -cover ./...                         # tous les tests, dont 10 bots sur une manche
go test -run XXX -bench Tick ./internal/game       # coût d'un tick à 10 joueurs
go test ./internal/game -run Golden -update        # régénérer les références du déplacement et du rembobinage
go test ./internal/protocol -run Golden -update    # régénérer la référence du protocole

# Tests du classement : ignorés sans base de test. Base jetable dans Docker :
docker run -d --name rift-pg -p 5440:5432 -e POSTGRES_USER=rift -e POSTGRES_PASSWORD=rift -e POSTGRES_DB=rift postgres:17-alpine
RIFT_TEST_DATABASE_URL="postgres://rift:rift@localhost:5440/rift?sslmode=disable" go test ./internal/store
# Après une modification de internal/store/queries.sql ou de migrations/ (cgo requis)
go run github.com/sqlc-dev/sqlc/cmd/sqlc@v1.31.1 generate

# Client
cd client
pnpm test                                          # Vitest, dont les tests croisés Go = TS
pnpm lint && pnpm typecheck && pnpm build

# Test de bout en bout : deux clients contre un vrai serveur lancé sur :8080
# (--silent=false affiche le rembobinage mesuré). Il ouvre 2 connexions sur les
# 3 permises par IP : fermer les onglets du jeu et les bots avant.
RIFT_E2E_SERVER=http://localhost:8080 pnpm exec vitest run src/e2e --silent=false
# Plus la mesure des balles qui touchent une cible mobile (1 min de plus)
RIFT_E2E_SERVER=http://localhost:8080 RIFT_E2E_MEASURE=1 pnpm exec vitest run src/e2e --silent=false

# Parcours d'un joueur dans Chromium (Playwright), 3 connexions : construit le client,
# le sert sur :4173 avec « vite preview » et joue contre le serveur de :8080.
pnpm exec playwright install --only-shell chromium   # une fois, environ 300 Mo
RIFT_E2E_SERVER=http://localhost:8080 pnpm e2e:browser

# Captures du README et d'itch.io (docs/media/) : une partie filmée contre 3
# adversaires pilotés par le test, sur un serveur sans base. Le GIF se coupe
# ensuite avec ffmpeg (commande en tête de client/playwright/capture.spec.ts).
docker run -d --name rift-capture -p 8086:8080 -e MAX_CONNS_PER_IP=30 rift-arena-server
RIFT_CAPTURE=1 RIFT_E2E_SERVER=http://localhost:8086 pnpm exec playwright test capture

# Carte : repartir d'une base générée (ensuite, éditer shared/maps/arena.json dans Tiled)
node scripts/gen-map.mjs
```

### Variables d'environnement du serveur

Documentées dans [`.env.example`](.env.example) : `PORT`, `SHARED_DIR`,
`DATABASE_URL`, `ALLOWED_ORIGINS`, `TRUST_PROXY`, `CLIENT_IP_HEADER`,
`MAX_CONNS_PER_IP`, `MAX_ROOMS`, `REPLAY_DIR`. Les valeurs de production sont dans
[`render.yaml`](render.yaml), sauf `DATABASE_URL`, secrète, réglée dans Render.

## Structure

```
server/                 Go
  cmd/server/           point d'entrée du serveur
  cmd/bot/              bots de test et de charge
  cmd/replay/           rejeu d'une partie enregistrée
  internal/game/        simulation pure : monde, déplacement, armes, rembobinage (aucune I/O)
  internal/protocol/    codec binaire (aucune I/O)
  internal/replay/      enregistrement et rejeu d'un salon
  internal/room/        salon : boucle à tick fixe, joueurs connectés, gestion des salons
  internal/server/      HTTP et WebSocket, limites par IP, classement en lecture seule
  internal/store/       PostgreSQL : écriture des manches, classement (requêtes sqlc dans db/)
  internal/assets/      lecture des fichiers partagés
  migrations/           schéma de la base (goose), embarqué dans le binaire
client/                 TypeScript + Vite + PixiJS
  src/game/             port TS du déplacement, carte, règles (sans hasard ni horloge)
  src/net/              codec, socket et latence simulée, prédiction, interpolation, API
  src/online/           partie en ligne : état du client, session, mesures de debug
  src/input/            clavier et souris, touches reconfigurables
  src/audio/            bruitages synthétisés et lecteur WebAudio
  src/local/            boucle à pas fixe de l'aperçu local
  src/render/           PixiJS : carte, éclairage, joueurs, effets, caméra
  src/ui/               salon, classement, HUD, réglages, page de debug
  src/e2e/              test de bout en bout contre un vrai serveur, client sans rendu
  playwright/           parcours d'un joueur dans Chromium, captures du README
shared/                 partagé client/serveur
  config.json           règles : joueur, manche, armes, plafond de rembobinage
  maps/arena.json       carte (format JSON de Tiled)
  protocol.md           spécification du protocole binaire
  testdata/             fichiers de référence des tests croisés
docker/Dockerfile       image du serveur
scripts/gen-map.mjs     générateur de la carte de départ
docs/netcode.md         choix du netcode, mesures et pistes de V2
docs/architecture.md    schémas d'architecture (Mermaid)
docs/itch.md            textes de la page itch.io, prêts à coller
docs/media/             GIF de partie et captures (README, itch.io)
```

Le cahier des charges prévoyait `internal/net` pour le WebSocket et le codec.
Un paquet Go nommé `net` masquerait celui de la bibliothèque standard : le code
est réparti entre `internal/server` (WebSocket) et `internal/protocol` (codec).

## Netcode en bref

Le serveur est seul juge : le client n'envoie que ses touches, sa visée et son
arme, 60 fois par seconde, numérotées et envoyées par deux. Le serveur les applique à 30 ticks/s et
renvoie à chaque tick un snapshot qui dit quel input il a traité en dernier. Le
client déplace son joueur tout de suite avec la même fonction que le serveur
(prédiction) ; à chaque snapshot, il repart de la position du serveur et rejoue
les inputs pas encore confirmés (réconciliation). Comme le déplacement est
entier et identique au bit près des deux côtés, la prédiction ne se trompe que
si le serveur a déplacé le joueur lui-même (mort, réapparition, nouvelle manche)
ou ignoré des inputs (file pleine). Les joueurs ne se bloquent pas entre eux :
seuls les murs et les caisses arrêtent un déplacement. Les
autres joueurs sont affichés 100 ms dans le passé, entre les deux snapshots qui
encadrent cet instant (interpolation). Les tirs du joueur sont dessinés tout de
suite, mais les dégâts restent décidés par le serveur. Chaque input dit quel
instant le joueur voyait à l'écran : le serveur, qui garde une seconde de
positions, juge le tir contre les cibles reconstituées à cet instant
(compensation de lag), dans la limite de 400 ms. Le détail, les mesures et ce
que je changerais en V2 sont dans [`docs/netcode.md`](docs/netcode.md).

## Choix techniques

- **Positions entières en dixièmes d'unité.** C'est la précision du snapshot :
  le serveur stocke exactement ce qu'il envoie, et le déplacement, entier, donne
  le même résultat en Go et en TypeScript, au bit près.
- **Un input = un pas fixe de 1/60 s.** Le client produit 60 inputs/s quel que
  soit son nombre d'images par seconde, et les envoie par deux (30 messages/s,
  moitié moins de travail pour le serveur) ; le serveur en consomme 2 par tick à
  30 Hz, avec un budget à crédits qui absorbe les à-coups du réseau sans
  permettre d'aller plus vite. Détails dans [`shared/protocol.md`](shared/protocol.md).
- **Une goroutine par salon, sans mutex sur le monde.** Les connexions envoient
  leurs messages au salon par un canal ; le salon envoie à chaque joueur par une
  file bornée, et un client trop lent perd des snapshots plutôt que de ralentir
  les autres.
- **Latence simulée côté client, façon TCP.** Un WebSocket ne perd jamais de
  message : une « perte » retarde le message et ceux qui le suivent, comme une
  retransmission.
- **Hasard à graine dans l'état.** Le générateur (SplitMix64) est copié avec le
  monde. Avec la graine du salon, les entrées et sorties des joueurs et leurs
  inputs, une partie se rejoue à l'identique (`cmd/replay`).
- **Plafond de rembobinage relevé à 400 ms** (200 ms dans le cahier des
  charges). À 150 ms de ping, le client demande environ 290 ms : avec 200 ms,
  41 % des balles touchaient une cible mobile, 71 % avec 400 ms. Mesures dans
  [`docs/netcode.md`](docs/netcode.md).
- **Classement : la meilleure manche de chaque pseudo.** Le cahier des charges
  veut « un score par pseudo et par jour », mais son schéma garde une ligne par
  manche (clé `match_id, nickname`). Toutes les manches sont donc enregistrées
  (avec leur graine, pour les rejouer), et c'est la requête du classement qui
  ne retient que la meilleure de chaque pseudo sur la période : le plus
  d'éliminations, puis le moins de morts. Les manches sans élimination n'y
  figurent pas. Les jours sont en UTC.
- **Une base mal réglée arrête le serveur.** Sans `DATABASE_URL`, le jeu tourne
  sans classement. Avec une `DATABASE_URL` injoignable pendant 30 s, le serveur
  refuse de démarrer : un mauvais réglage se voit au déploiement au lieu de
  perdre les scores en silence. Une coupure de la base pendant une partie ne
  gêne pas le jeu : les manches sont réessayées puis perdues, et l'accueil
  cache le classement.
- **Tir instantané (hitscan).** Les balles ne sont pas des entités ; le client
  dessine les traînées à partir des événements de tir. Les caisses arrêtent les
  joueurs mais pas les balles.
- **Couleurs des joueurs** tirées de la palette Okabe-Ito, lisible par les
  personnes daltoniennes.
- **Bruitages synthétisés dans le code** plutôt que des fichiers faits avec
  jsfxr : un petit synthétiseur maison, dans le même esprit (formes d'onde,
  glissement de fréquence, enveloppe, bruit à graine), fabrique les 12 sons au
  premier clic. Aucun fichier à charger ni à créditer, et chaque son se règle
  dans [`client/src/audio/sounds.ts`](client/src/audio/sounds.ts).
- **Pas de sensibilité de visée** (US-10). La visée suit le curseur de la
  souris, sans capture du pointeur : il n'y a pas de mouvement relatif à
  multiplier, et la vitesse du curseur se règle dans le système. Le panneau
  des réglages le dit. Une sensibilité aurait un sens avec une visée capturée
  (Pointer Lock), à envisager en V2.

## Valeurs fixées faute de précision dans le cahier des charges

À équilibrer en jeu, dans `shared/config.json` :

| Valeur                          | Choix                                             |
| ------------------------------- | ------------------------------------------------- |
| Vitesse de déplacement          | 240 unités/s                                      |
| Portées « moyenne », « courte » | 700 et 750 unités (pistolet, fusil), 320 (pompe)  |
| Temps de rechargement           | 1,2 s, 1,8 s, 2,2 s                               |
| Dispersion (demi-angle)         | 0,02, 0,05, 0,3 radian                            |
| Taille du joueur                | boîte de 28 unités, zone touchable de 16 de rayon |
