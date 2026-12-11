# Architecture de Rift Arena

Le serveur Go est la seule source de vérité. Le navigateur envoie des
intentions (touches, visée, arme) et reçoit l'état du monde 30 fois par seconde.
La base ne garde que les manches terminées, jamais une partie en cours.

## Vue d'ensemble

```mermaid
flowchart TB
  subgraph NAV["Navigateur : client TypeScript (Vite, PixiJS)"]
    direction LR
    UI["ui : accueil, classement,<br/>HUD, page de debug"]
    IN["input : clavier, souris"]
    OG["online : prédiction,<br/>réconciliation, interpolation"]
    NET["net : codec binaire,<br/>socket, latence simulée"]
    RD["render : PixiJS, caméra,<br/>textures dessinées en code"]
    IN --> OG
    OG --> RD
    OG --> UI
    OG <--> NET
  end

  subgraph SRV["Serveur Go : un binaire"]
    direction LR
    HTTP["HTTP : /healthz, POST /api/rooms,<br/>GET /api/leaderboard (30 s en mémoire),<br/>/debug/metrics"]
    WS["/ws : par connexion, une boucle<br/>de lecture et une d'écriture"]
    ROOM["room : une goroutine par salon,<br/>tick fixe à 30 Hz, possède le monde"]
    GAME["game : simulation pure,<br/>sans I/O ni horloge"]
    STORE["store : file d'écriture<br/>en arrière-plan, pgx"]
    WS -- "canal du salon" --> ROOM
    ROOM -- "file bornée par joueur" --> WS
    ROOM -- "ApplyInput, Step" --> GAME
    ROOM -- "fin de manche" --> STORE
    HTTP --> STORE
  end

  DB[("PostgreSQL (Neon)<br/>match, match_score")]
  SH["shared/ : règles, carte,<br/>fichiers de référence"]

  NET -- "Join, Input x30/s (2 inputs chacun), Ping" --> WS
  WS -- "Welcome, Snapshot x30/s, Score, Pong" --> NET
  UI -- "fetch JSON" --> HTTP
  STORE -- "une transaction par manche" --> DB
  SH -. "lu au démarrage" .-> SRV
  SH -. "importé au build" .-> NAV
```

- **Un salon, une goroutine.** Les connexions déposent leurs messages dans le
  canal du salon ; seul le salon touche au monde, sans mutex. Chaque joueur a
  une file d'envoi bornée : un client lent perd des snapshots au lieu de
  ralentir les autres.
- **Simulation pure.** Le paquet `game` prend un état et des inputs et rend le
  nouvel état. Pas d'horloge ni de hasard global : la graine de chaque manche
  est dans l'état, ce qui rend une manche rejouable bit pour bit.
- **Mêmes règles des deux côtés.** `shared/config.json` et la carte sont lus par
  le serveur au démarrage et importés par le client au build. Le déplacement
  existe en Go et en TypeScript ; des fichiers de référence communs vérifient
  qu'ils donnent les mêmes positions, et que les deux codecs lisent les mêmes
  octets.
- **La base reste à l'écart du jeu.** Une manche terminée part dans une file
  d'écriture : une base lente ou absente ne fait jamais attendre un salon. Le
  classement est lu par un endpoint en lecture seule, gardé 30 s en mémoire.

## Un tick (33,3 ms)

```mermaid
sequenceDiagram
  participant C as Client
  participant W as Connexion (/ws)
  participant R as Salon
  participant G as game
  C->>W: Input : 2 inputs (touches, visée, arme, instant affiché)
  W->>R: canal du salon
  Note over R: toutes les 33,3 ms
  R->>G: ApplyInput (2 inputs au plus par joueur), puis Step
  G-->>R: nouvel état, événements (tirs, impacts, éliminations)
  R->>W: Snapshot : état, événements, dernier input traité
  W->>C: trame binaire, environ 150 octets à 10 joueurs
  Note over C: repart de la position du serveur,<br/>rejoue les inputs non confirmés
```

Le détail du netcode (prédiction, interpolation, compensation de lag) est dans
[`netcode.md`](netcode.md), le format des messages dans
[`../shared/protocol.md`](../shared/protocol.md).

## Mise en ligne

```mermaid
flowchart LR
  GH["GitHub : dépôt public,<br/>CI GitHub Actions"]
  ITCH["itch.io ou Vercel :<br/>client construit (fichiers statiques)"]
  RENDER["Render, offre gratuite :<br/>image Docker du serveur"]
  NEON[("Neon, offre gratuite :<br/>PostgreSQL")]
  J["Joueur"]
  GH -- "CI verte : butler" --> ITCH
  GH -- "CI verte : redéploiement" --> RENDER
  J -- "page du jeu" --> ITCH
  J -- "WebSocket, API" --> RENDER
  RENDER -- "DATABASE_URL" --> NEON
```

Tout est gratuit et sans carte bancaire. Le pas à pas est dans
[`deploiement.md`](deploiement.md).
