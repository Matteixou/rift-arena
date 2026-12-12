# Rift Arena — Cahier des charges

11 déc. 2026 · @Mathsuo

> Copie de travail du cahier des charges, gardée dans le dépôt pour référence.
> Le tableau de planning de la section 12 manquait dans la version reçue : il
> reste à compléter.

## 1. Présentation du projet

Rift Arena est un jeu de tir multijoueur en vue de dessus, jouable dans le
navigateur, avec un serveur de jeu en Go et un client TypeScript. Le MVP se
livre en 5 semaines pour un coût de 0 €.

### Contexte

C'est un projet portfolio qui complète Lineup (tactique 1v1 en tour par tour,
100 % TypeScript). Rift Arena couvre ce que Lineup évite volontairement : le
temps réel et le netcode. Il ajoute aussi un deuxième langage back-end, Go.

### Objectifs

| Type      | Objectif                                             | Indicateur de réussite                                              |
| --------- | ---------------------------------------------------- | ------------------------------------------------------------------- |
| Produit   | Une manche de 3 min jouable à 2 à 10 joueurs, en ligne | 10 manches de test terminées sans crash serveur                     |
| Netcode   | Déplacements fluides malgré la latence               | Jouable avec 150 ms de latence simulée et 2 % de perte de paquets   |
| Technique | Serveur autoritaire à tick fixe                      | 30 ticks/s tenus avec 10 joueurs sur l'instance gratuite            |
| Qualité   | Simulation couverte par des tests                    | Couverture ≥ 80 % sur le paquet game                                |
| Portfolio | Démo en ligne + README illustré                      | Page itch.io, GIF de partie, schéma d'architecture, page de debug réseau |
| Coût      | Aucune dépense                                       | 0 € du développement à l'hébergement, sans abonnement               |

### Public cible

- **Joueurs** : amis et communauté (serveur Discord, abonnés Shorts) qui veulent
  des parties courtes, sans installation ni compte obligatoire.
- **Lecteurs du portfolio** : recruteurs, jurys de formation et clients
  techniques qui lisent le code, le README et testent la démo.

### Périmètre

**Inclus dans le MVP** : connexion en invité avec pseudo, salons par lien, une
carte, 3 armes, manches avec score, classement, page de debug réseau,
déploiement gratuit.

**Hors périmètre MVP** : comptes avec mot de passe, plusieurs cartes, modes
d'équipe, mobile tactile, matchmaking par niveau, boutique ou cosmétiques
(prévus en V2 si le projet décolle).

### Contrainte de coût : 0 €

Chaque choix technique de ce cahier des charges doit être gratuit et sans
abonnement. Un service qui exige une carte bancaire n'est retenu que s'il existe
une alternative sans carte documentée (section 11).

## 2. Game design

Chaque joueur est seul contre tous : le plus d'éliminations en 3 minutes gagne
la manche. Les règles restent volontairement simples pour garder le temps sur le
netcode.

### Boucle de jeu

1. Le joueur ouvre un lien de salon, choisit un pseudo et apparaît sur la carte.
2. Il se déplace, vise à la souris et tire. Une élimination rapporte 1 point.
3. Un joueur éliminé réapparaît après 3 s à un point d'apparition éloigné des
   ennemis, avec 1 s d'invulnérabilité.
4. Au bout de 3 min, l'écran de fin affiche le classement de la manche. Une
   nouvelle manche démarre 10 s plus tard.

### Contrôles

| Action             | Clavier / souris                                               |
| ------------------ | -------------------------------------------------------------- |
| Se déplacer        | ZQSD ou flèches (WASD détecté selon la disposition du clavier) |
| Viser              | Souris                                                         |
| Tirer              | Clic gauche (maintenu pour les armes automatiques)             |
| Changer d'arme     | 1, 2, 3 ou molette                                             |
| Recharger          | R                                                              |
| Tableau des scores | Tab (maintenu)                                                 |

### Armes

Les valeurs ci-dessous sont un point de départ à équilibrer en jeu. Elles vivent
dans un seul fichier de configuration partagé par le serveur.

| Arme           | Dégâts     | Cadence    | Chargeur | Portée  | Rôle                               |
| -------------- | ---------- | ---------- | -------- | ------- | ---------------------------------- |
| Pistolet       | 20         | 3 tirs/s   | 12       | Moyenne | Arme de base, toujours disponible  |
| Fusil d'assaut | 12         | 8 tirs/s   | 30       | Moyenne | Combat continu                     |
| Fusil à pompe  | 8 × 6 plombs | 1 tir/s  | 6        | Courte  | Gros dégâts au corps à corps       |

Les joueurs ont 100 points de vie, sans régénération pendant 4 s après un dégât,
puis 10 PV/s.

### Carte

- Une arène de 2 400 × 2 400 unités, en tuiles de 48 unités.
- Des murs qui bloquent le déplacement et les tirs, des caisses basses qui
  bloquent seulement le déplacement.
- 8 points d'apparition répartis sur les bords.
- Carte définie dans un fichier JSON partagé client/serveur (éditable avec
  Tiled, gratuit).

### Direction artistique

Style top-down simple et lisible, avec les packs CC0 de Kenney.nl (personnages,
tuiles, effets) et des bruitages générés avec jsfxr. Chaque joueur a une couleur
distincte et son pseudo au-dessus de la tête.

## 3. Exigences fonctionnelles

Le MVP compte 14 user stories. Les priorités suivent la méthode MoSCoW : les
« Must » sont obligatoires pour la démo, les « Should » se font si le planning
tient.

| ID    | En tant que… | Je veux…                                                              | Priorité |
| ----- | ------------ | --------------------------------------------------------------------- | -------- |
| US-01 | Joueur       | Rejoindre une partie en un clic depuis un lien, avec un simple pseudo | Must     |
| US-02 | Joueur       | Créer un salon privé et partager son lien                             | Must     |
| US-03 | Joueur       | Me déplacer, viser et tirer sans ressentir de latence                 | Must     |
| US-04 | Joueur       | Voir les autres joueurs bouger de façon fluide                        | Must     |
| US-05 | Joueur       | Changer d'arme et recharger                                           | Must     |
| US-06 | Joueur       | Réapparaître après une élimination                                    | Must     |
| US-07 | Joueur       | Voir le score en direct et le classement de fin de manche             | Must     |
| US-08 | Joueur       | Être reconnecté automatiquement après une coupure de moins de 10 s    | Should   |
| US-09 | Joueur       | Voir un classement global des meilleurs scores                        | Should   |
| US-10 | Joueur       | Régler le volume et la sensibilité de visée                           | Should   |
| US-11 | Développeur  | Afficher une page de debug réseau (ping, tick, paquets/s, octets/s)   | Must     |
| US-12 | Développeur  | Simuler latence et perte de paquets depuis la page de debug           | Must     |
| US-13 | Développeur  | Rejouer une manche à partir de ses inputs enregistrés                 | Could    |
| US-14 | Visiteur     | Comprendre le projet en 5 min grâce au README et à la page itch.io    | Must     |

### Règles de gestion

- Un salon accueille 10 joueurs maximum. Au-delà, le lien affiche « salon
  plein » et propose d'en créer un nouveau.
- Un pseudo fait 3 à 16 caractères (lettres, chiffres, \_, -). Les doublons dans
  un même salon reçoivent un suffixe numérique.
- Un salon vide pendant 5 min est fermé et sa mémoire libérée.
- Le classement global n'enregistre qu'un score par pseudo et par jour, pour
  éviter le spam.

## 4. Architecture technique et stack

Le serveur Go est la seule source de vérité : le client envoie des inputs et
reçoit l'état du monde 30 fois par seconde. La base ne stocke que les scores,
jamais l'état des parties en cours.

Le client prédit ses propres déplacements pour supprimer la latence ressentie,
mais le serveur tranche toujours en cas de désaccord.

### Stack retenue (100 % gratuite)

| Couche            | Choix                                       | Pourquoi                                         | Alternative écartée                                     |
| ----------------- | ------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------- |
| Serveur de jeu    | Go (dernière version stable)                | Goroutines, boucle à tick fixe, binaire unique léger | Node.js : déjà couvert par Lineup                   |
| WebSocket serveur | github.com/coder/websocket                  | Maintenu, API simple, compatible context         | gorilla/websocket : fonctionne aussi, à garder en plan B |
| Client            | TypeScript strict + Vite                    | Ta stack, build rapide                           | Phaser : plus lourd, impose sa structure                |
| Rendu             | PixiJS (WebGL)                              | Sprites, 60 FPS, léger                           | Canvas 2D brut : plus de code pour les effets           |
| Protocole         | Binaire maison (DataView / encoding/binary) | Paquets 5 à 10 fois plus petits que du JSON      | JSON : trop lourd à 30 envois/s                         |
| Base de données   | PostgreSQL sur Neon (offre gratuite)        | Sans carte bancaire, 1 Go par projet             | Supabase : projet mis en pause après une semaine d'inactivité |
| Accès base (Go)   | pgx + sqlc                                  | SQL typé, pas d'ORM                              | GORM : magie inutile pour 2 tables                      |
| Migrations        | goose                                       | Fichiers SQL versionnés                          | Migrations à la main                                    |
| Tests             | go test, Vitest, Playwright                 | Gratuit, standard                                | —                                                       |
| CI                | GitHub Actions                              | Gratuit pour les dépôts publics                  | —                                                       |
| Assets            | Kenney.nl (CC0), jsfxr, Tiled               | Gratuits et libres de droits                     | Assets payants                                          |

### Structure du dépôt

```
rift-arena/
├── server/                 # Go
│   ├── cmd/server/         # point d'entrée (main.go)
│   ├── internal/game/      # simulation pure : monde, physique, armes (aucune I/O)
│   ├── internal/room/      # salon : boucle à tick fixe, joueurs connectés
│   ├── internal/net/       # WebSocket, codec binaire
│   ├── internal/store/     # Postgres (sqlc), classement
│   └── migrations/
├── client/                 # TypeScript + Vite + PixiJS
│   ├── src/net/            # socket, codec, prédiction, interpolation
│   ├── src/render/         # PixiJS, caméra, effets
│   ├── src/ui/             # menus, HUD, page de debug
│   └── public/assets/      # Kenney, sons jsfxr
├── shared/                 # carte JSON, config des armes, spec du protocole
├── docker/Dockerfile       # image du serveur
└── .github/workflows/      # CI
```

### Principes de conception

- **Simulation pure** : le paquet game ne fait aucune I/O. Il prend un état et
  des inputs, et rend un nouvel état. Il est donc testable seul et rejouable.
- **Un salon = une goroutine** qui possède son état. Les connexions lui envoient
  leurs inputs par un canal : pas de mutex sur l'état du monde.
- **Config partagée** : armes et carte vivent dans shared/ et sont lues par le
  serveur et le client, pour ne jamais avoir deux valeurs différentes.
- **Déterminisme** : pas de time.Now() ni de rand global dans la simulation.
  L'horloge et le générateur aléatoire sont injectés avec une graine par manche.

## 5. Netcode

Le joueur voit son personnage bouger sans délai grâce à la prédiction, et les
autres joueurs bougent de façon fluide grâce à l'interpolation, avec environ
100 ms de retard. Le serveur reste seul juge des positions et des touches.

### Paramètres

| Paramètre                             | Valeur de départ | Commentaire                                         |
| ------------------------------------- | ---------------- | --------------------------------------------------- |
| Tick serveur (simulation)             | 30 Hz            | Pas de 33,3 ms, fixe                                |
| Envoi des snapshots                   | 30 Hz            | Peut descendre à 20 Hz si la bande passante l'impose |
| Envoi des inputs client               | 60 Hz max        | Un input par frame, regroupés si besoin             |
| Retard d'interpolation                | 100 ms           | Environ 3 snapshots de marge                        |
| Historique serveur (lag compensation) | 1 s              | 30 états gardés en mémoire                          |
| Rembobinage max                       | 200 ms           | Au-delà, le tir est jugé au présent                 |

### 1. Boucle serveur à tick fixe

```go
// internal/room/room.go
const tickRate = 30

func (r *Room) Run(ctx context.Context) {
    ticker := time.NewTicker(time.Second / tickRate)
    defer ticker.Stop()

    for {
        select {
        case <-ctx.Done():
            return
        case in := <-r.inputs: // inputs reçus entre deux ticks
            r.queue[in.PlayerID] = append(r.queue[in.PlayerID], in)
        case <-ticker.C:
            // 1. Appliquer les inputs en attente, dans l'ordre de leur numéro
            for id, list := range r.queue {
                for _, in := range list {
                    r.world.ApplyInput(id, in) // validé : vitesse max, cadence de tir
                    r.lastSeq[id] = in.Seq
                }
                r.queue[id] = r.queue[id][:0]
            }
            // 2. Avancer la simulation pure
            r.world.Step(1.0 / tickRate)
            r.history.Push(r.world.Clone()) // pour la compensation de lag
            // 3. Un snapshot par joueur, avec son dernier input traité
            for id, p := range r.players {
                p.Send(r.codec.EncodeSnapshot(r.world, id, r.lastSeq[id]))
            }
        }
    }
}
```

### 2. Prédiction et réconciliation côté client

```ts
// client/src/net/prediction.ts
const pending: Input[] = [];
let seq = 0;

export function onLocalInput(input: Omit<Input, 'seq'>) {
  const full = { ...input, seq: ++seq };
  pending.push(full);
  applyInput(localPlayer, full); // même fonction que le serveur, portée en TS
  socket.send(encodeInput(full));
}

export function onSnapshot(snap: Snapshot) {
  // Repartir de la vérité serveur
  localPlayer.pos = snap.self.pos;
  // Oublier les inputs déjà traités, rejouer les autres
  while (pending.length && pending[0].seq <= snap.lastProcessedSeq) pending.shift();
  for (const input of pending) applyInput(localPlayer, input);
}
```

La fonction de déplacement existe en deux versions (Go et TypeScript). Un test
croisé vérifie qu'elles donnent la même position sur 1 000 inputs aléatoires,
sinon le client se fait corriger en permanence.

### 3. Interpolation des autres joueurs

Le client garde les snapshots reçus dans un tampon et affiche les autres joueurs
100 ms dans le passé, entre les deux snapshots qui encadrent cet instant. Leur
mouvement est fluide même si un paquet arrive en retard.

### 4. Compensation de lag pour les tirs

Quand un tir arrive, le serveur rembobine les autres joueurs à l'instant que le
tireur voyait à l'écran (son temps moins le retard d'interpolation), teste
l'impact, puis revient au présent. C'est ce qui donne un tir juste même avec
100 ms de ping. Le rembobinage est plafonné à 200 ms pour ne pas avantager les
connexions très lentes.

### 5. Latence simulée

La page de debug permet d'ajouter côté client un délai (0 à 300 ms), de la gigue
et une perte de paquets (0 à 10 %). Tout le netcode se teste en local, sans
dépendre d'une vraie mauvaise connexion.

## 6. Protocole binaire et budget bande passante

Un snapshot pour 10 joueurs doit peser moins de 200 octets. Avec ce poids, les
5 Go mensuels gratuits de Render couvrent environ 23 heures de parties pleines
par mois.

### Format des messages

Tous les messages sont des trames WebSocket binaires, en little-endian. Le
premier octet donne le type.

| Type          | Sens             | Contenu                                         | Taille   |
| ------------- | ---------------- | ----------------------------------------------- | -------- |
| 0x01 Join     | Client → serveur | pseudo (u8 longueur + UTF-8)                    | ≤ 18 o   |
| 0x02 Input    | Client → serveur | seq u32, touches u8 (bits), angle u16, arme u8  | 9 o      |
| 0x03 Ping     | Client → serveur | horodatage client u32                           | 5 o      |
| 0x10 Welcome  | Serveur → client | id joueur u16, graine u32, tick u32             | 11 o     |
| 0x11 Snapshot | Serveur → client | en-tête + entités + événements                  | ~150 o   |
| 0x12 Pong     | Serveur → client | horodatage client u32, tick serveur u32         | 9 o      |
| 0x13 Score    | Serveur → client | liste id + kills, à chaque changement           | variable |

### Snapshot en détail

- **En-tête (9 o)** : type u8, tick u32, dernier input traité u32.
- **Par joueur visible (10 o)** : id u16, x et y quantifiés en i16 (précision
  1/10 d'unité), angle u8 (256 directions), PV u8, arme u8, drapeaux u8 (tire,
  recharge, mort).
- **Événements du tick** : tirs et impacts, 6 à 8 o chacun. Les balles ne sont
  pas envoyées une par une : le client les dessine à partir des événements de
  tir.

```ts
// client/src/net/codec.ts — lecture d'un snapshot
export function decodeSnapshot(buf: ArrayBuffer): Snapshot {
  const v = new DataView(buf);
  let o = 1; // octet 0 = type
  const tick = v.getUint32(o, true); o += 4;
  const lastSeq = v.getUint32(o, true); o += 4;
  const count = v.getUint8(o); o += 1;
  const players: PlayerState[] = [];
  for (let i = 0; i < count; i++) {
    players.push({
      id: v.getUint16(o, true),
      x: v.getInt16(o + 2, true) / 10, // déquantification
      y: v.getInt16(o + 4, true) / 10,
      angle: (v.getUint8(o + 6) / 256) * Math.PI * 2,
      hp: v.getUint8(o + 7),
      weapon: v.getUint8(o + 8),
      flags: v.getUint8(o + 9),
    });
    o += 10;
  }
  return { tick, lastSeq, players /* + événements */ };
}
```

La spécification vit dans shared/protocol.md. Le codec Go et le codec TypeScript
ont chacun un test qui décode les mêmes fichiers de référence (golden files),
pour garantir qu'ils restent alignés.

### Budget bande passante (sortant serveur)

| Hypothèse                         | Valeur                          |
| --------------------------------- | ------------------------------- |
| Snapshot, en-têtes réseau compris | ~200 o                          |
| Par joueur                        | 200 o × 30/s = 6 Ko/s           |
| Partie pleine (10 joueurs)        | 60 Ko/s, soit ~216 Mo/h         |
| Quota gratuit Render              | 5 Go/mois                       |
| Autonomie                         | ~23 h de partie pleine par mois |

### Leviers si le quota est trop juste

1. Passer les snapshots à 20 Hz en gardant la simulation à 30 Hz (-33 %).
2. N'envoyer que les joueurs dans le champ de vision du destinataire.
3. Envoyer des deltas : seulement les champs qui ont changé depuis le dernier
   snapshot confirmé.
4. Basculer sur le plan B (serveur sur ton PC via tunnel Cloudflare), sans
   limite de quota.

## 7. Données

Deux tables suffisent : les manches terminées et les scores de chaque joueur.
L'état des parties en cours reste en mémoire dans le serveur Go et n'est jamais
écrit en base.

```sql
-- migrations/0001_init.sql (goose)
CREATE TABLE match (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    room_code    TEXT        NOT NULL,
    map          TEXT        NOT NULL,
    started_at   TIMESTAMPTZ NOT NULL,
    ended_at     TIMESTAMPTZ NOT NULL,
    player_count SMALLINT    NOT NULL CHECK (player_count BETWEEN 1 AND 10),
    seed         BIGINT      NOT NULL          -- pour rejouer la manche (US-13)
);

CREATE TABLE match_score (
    match_id  UUID     NOT NULL REFERENCES match(id) ON DELETE CASCADE,
    nickname  TEXT     NOT NULL CHECK (char_length(nickname) BETWEEN 3 AND 16),
    kills     SMALLINT NOT NULL CHECK (kills >= 0),
    deaths    SMALLINT NOT NULL CHECK (deaths >= 0),
    played_on DATE     NOT NULL,
    PRIMARY KEY (match_id, nickname)
);

-- Classement : un meilleur score par pseudo et par jour
CREATE INDEX idx_score_leaderboard ON match_score (played_on, kills DESC);
```

### Volume et quota

Une manche de 10 joueurs écrit environ 1 Ko. Même à 1 000 manches par mois, la
base reste sous 1 Mo de données par mois, très loin du 1 Go de l'offre gratuite
de Neon.

### Règles d'accès

- Le serveur écrit les scores une seule fois, à la fin de la manche, dans une
  transaction.
- Le classement est lu par un endpoint HTTP en lecture seule
  (`GET /api/leaderboard?period=day|week`), mis en cache 30 s en mémoire pour ne
  pas réveiller la base à chaque visite.
- Aucune donnée personnelle : seulement des pseudos, pas d'email ni d'IP stockée.

## 8. Sécurité et anti-triche

Le client n'envoie que des intentions (touches, angle, arme). Il ne peut donc
pas déclarer une position, des dégâts ou un kill. Tout ce qui compte est
recalculé par le serveur.

| Menace                            | Parade                                                                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Speedhack / téléportation         | Le serveur applique la vitesse max lui-même. Un input ne fait jamais avancer de plus d'un pas de simulation |
| Tir trop rapide (macro)           | Cadence de chaque arme vérifiée côté serveur, avec horodatage du dernier tir par joueur                     |
| Inputs en rafale                  | Au plus 2 inputs par frame client acceptés : au-delà, les inputs sont ignorés, et la connexion est coupée si ça dure 5 s |
| Faux numéros de séquence          | Séquence strictement croissante par joueur, sinon l'input est rejeté                                       |
| Paquet malformé                   | Taille et type vérifiés avant décodage. Tout paquet invalide ferme la connexion                            |
| Wallhack (voir à travers les murs) | V2 : le serveur n'envoie que les joueurs visibles. Au MVP, la carte est assez ouverte pour que l'impact reste faible |
| Flood de connexions               | Max 3 connexions par IP, limite de 5 créations de salon par minute et par IP (en mémoire)                  |
| Pseudos injurieux                 | Liste de mots interdits côté serveur. Le pseudo est échappé à l'affichage (pas de HTML dans PixiJS)        |
| Origine du WebSocket              | Vérification de l'en-tête Origin : seuls le domaine itch.io du jeu et localhost en dev sont acceptés       |
| Spam du classement                | Un seul score par pseudo et par jour, écrit par le serveur uniquement. Aucun endpoint public en écriture   |

### Secrets

- La chaîne de connexion Neon vit dans une variable d'environnement Render,
  jamais dans le dépôt.
- Un `.env.example` documente les variables sans valeur réelle, et `.env` est
  dans `.gitignore`.
- Les pull requests passent par gitleaks dans la CI (gratuit) pour bloquer un
  secret commité par erreur.

### Limite assumée

Aucun anti-triche ne rend un jeu navigateur inviolable : un bot peut toujours
viser à ta place. Le but du MVP est de rendre impossibles les triches triviales
(position, dégâts, cadence). C'est ce qu'un recruteur attend d'un projet
portfolio.

## 9. Exigences non fonctionnelles

Le jeu tient 60 FPS sur un portable courant et le serveur tient 30 ticks/s avec
10 joueurs, sur l'instance gratuite de Render (0,1 vCPU, 512 Mo de RAM).

| Domaine            | Exigence                                                        | Comment la vérifier                                                   |
| ------------------ | --------------------------------------------------------------- | --------------------------------------------------------------------- |
| Performance client | 60 FPS stables, 10 joueurs à l'écran                            | Compteur FPS de la page de debug, sur un portable avec carte graphique intégrée |
| Performance serveur | Un tick calculé en moins de 5 ms (15 % du budget de 33 ms)     | Mesure intégrée, exposée sur /debug/metrics                           |
| Mémoire serveur    | Moins de 100 Mo avec 2 salons pleins                            | Métriques runtime de Go                                               |
| Latence            | Jouable jusqu'à 150 ms de ping et 2 % de perte                  | Latence simulée (section 5)                                           |
| Poids du client    | Moins de 2 Mo au premier chargement (gzip, assets compris)      | Rapport de build Vite                                                 |
| Temps de chargement | Jeu affiché en moins de 3 s hors réveil du serveur             | Lighthouse en navigation privée                                       |
| Réveil serveur     | Un écran « connexion au serveur » s'affiche pendant le réveil (~1 min) | Test manuel après 20 min d'inactivité                          |
| Compatibilité      | Chrome, Firefox, Edge, Safari récents, sur ordinateur           | Test manuel sur chaque navigateur avant la démo                       |
| Accessibilité      | Touches reconfigurables, couleurs des joueurs distinguables par les daltoniens, volume réglable | Revue manuelle            |
| Maintenabilité     | go vet, staticcheck, ESLint et tsc --noEmit sans erreur         | CI bloquante                                                          |

## 10. Tests et qualité

La simulation pure est le cœur du projet et le plus facile à tester : elle vise
80 % de couverture. Le reste est couvert par des tests d'intégration et quelques
tests de bout en bout.

| Niveau              | Outil                              | Ce qui est testé                                                              |
| ------------------- | ---------------------------------- | ----------------------------------------------------------------------------- |
| Unitaire Go         | go test                            | Mouvement, collisions avec les murs, dégâts, cadence, réapparition, fin de manche |
| Unitaire TS         | Vitest                             | Codec, tampon d'interpolation, réconciliation                                 |
| Tests croisés       | Golden files partagés              | Codec Go = codec TS, mouvement Go = mouvement TS                              |
| Déterminisme        | go test                            | Même graine + mêmes inputs = même état final, bit pour bit                    |
| Concurrence         | go test -race                      | Aucune course de données entre connexions et salon                            |
| Intégration serveur | go test + httptest                 | Vrai serveur WebSocket en mémoire, 10 bots qui jouent une manche complète     |
| Base de données     | Postgres dans un service GitHub Actions | Migrations, écriture des scores, requête du classement                   |
| Bout en bout        | Playwright                         | Ouvrir le jeu, choisir un pseudo, rejoindre, tirer, voir le score             |
| Charge              | Bots Go maison                     | 2 salons de 10 bots pendant 10 min : ticks tenus, mémoire stable              |

### Exemple : test de déterminisme

```go
// internal/game/world_test.go
func TestReplayIsDeterministic(t *testing.T) {
    inputs := loadFixture(t, "testdata/match_inputs.bin") // 3 min de partie enregistrée

    run := func() []byte {
        w := NewWorld(Config{Seed: 42, Map: testMap})
        for _, tick := range inputs {
            for _, in := range tick.Inputs {
                w.ApplyInput(in.PlayerID, in)
            }
            w.Step(1.0 / 30)
        }
        return w.Hash() // empreinte de tout l'état
    }

    if a, b := run(), run(); !bytes.Equal(a, b) {
        t.Fatalf("replay non déterministe : %x != %x", a, b)
    }
}
```

### Pipeline CI (GitHub Actions, gratuit)

1. Lint : go vet, staticcheck, ESLint, tsc --noEmit.
2. Tests Go avec -race et couverture, tests Vitest.
3. Tests croisés avec les golden files.
4. Build du client (Vite) et de l'image Docker du serveur.
5. Sur main : tests Playwright, puis déploiement automatique (section 11).

## 11. Hébergement et déploiement à 0 €

Le client va sur itch.io, le serveur sur l'offre gratuite de Render, la base sur
l'offre gratuite de Neon. Si Render ne convient plus, le plan B fait tourner le
serveur sur ton PC derrière un tunnel Cloudflare gratuit.

| Brique         | Service                              | Coût | Limites à connaître                                                                 |
| -------------- | ------------------------------------ | ---- | ----------------------------------------------------------------------------------- |
| Client         | itch.io (projet HTML5)               | 0 €  | Partage de revenus sur les ventes uniquement. Jeu gratuit = aucun frais             |
| Serveur        | Render, web service gratuit          | 0 €  | Veille après 15 min sans trafic, réveil d'environ 1 min, 5 Go de bande passante sortante par mois |
| Base           | Neon, offre Free                     | 0 €  | 1 Go de stockage par projet, sans carte bancaire                                    |
| Code et CI     | GitHub (dépôt public) + Actions      | 0 €  | Minutes de CI illimitées pour un dépôt public                                       |
| Plan B serveur | Ton PC + cloudflared (tunnel rapide) | 0 €  | Disponible seulement quand ton PC est allumé, URL qui change à chaque lancement     |

**À éviter pour rester sans carte** : Koyeb bloque 29 $ sur la carte depuis
février 2026, et Oracle, Google Cloud, AWS et Azure demandent tous un moyen de
paiement. Les sources ne s'accordent pas sur la carte bancaire chez Render : à
vérifier au moment de l'inscription. S'il en demande une, le plan B suffit pour
la démo.

### Dockerfile du serveur

```dockerfile
# docker/Dockerfile — build en deux étapes, image finale d'environ 15 Mo
FROM golang:1-alpine AS build
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
COPY shared/ /shared/
RUN CGO_ENABLED=0 go build -ldflags="-s -w" -o /rift ./cmd/server

FROM gcr.io/distroless/static
COPY --from=build /rift /rift
COPY --from=build /shared /shared
USER nonroot
# Render fournit le port dans la variable PORT
ENTRYPOINT ["/rift"]
```

### Chaîne de déploiement

1. **Serveur** : Render est relié au dépôt GitHub et redéploie l'image Docker à
   chaque push sur main, une fois la CI passée.
2. **Client** : la CI construit le client avec l'URL du serveur en variable
   (`VITE_SERVER_URL`), puis l'envoie sur itch.io avec butler, l'outil officiel
   et gratuit d'itch.io. La clé API butler est un secret GitHub.
3. **Base** : les migrations goose tournent au démarrage du serveur, avant
   d'accepter des connexions.

### Réveil du serveur

Au chargement de la page, le client appelle `GET /healthz` et affiche
« Connexion au serveur… » avec une barre d'attente. Le bouton « Jouer » ne
s'active qu'une fois le serveur réveillé. Ne pas maintenir le serveur éveillé
artificiellement avec un ping permanent : ça consommerait le quota pour rien.

### Plan B : serveur sur ton PC

```sh
# Terminal 1 : le serveur (base locale via Docker, ou Neon)
cd server && go run ./cmd/server          # écoute sur :8080

# Terminal 2 : tunnel Cloudflare temporaire, gratuit et sans compte
cloudflared tunnel --url http://localhost:8080
# → affiche une URL https://xxxx.trycloudflare.com à coller dans le client
```

Le tunnel évite d'ouvrir un port sur ta box et ne révèle pas ton adresse IP aux
joueurs. Il convient pour les soirées de test et les tournages de Shorts.

## 12. Planning sur 5 semaines

Le MVP se livre en 5 semaines, à raison d'environ 10 à 12 h par semaine. Chaque
semaine se termine par une porte : on ne passe à la suivante que si elle est
franchie.

> Tableau des semaines et de leurs portes : absent de la version reçue, à
> compléter.

Si une semaine déborde, on coupe dans les « Should » (section 3) et la
compensation de lag, jamais dans les tests ni dans la mise en ligne.

## 13. Risques et parades

Le plus gros risque est de s'enliser dans le netcode avant d'avoir un jeu
amusant. Le planning protège contre ça : le jeu se joue en local avant qu'une
seule ligne réseau soit écrite.

| Risque                                  | Probabilité | Impact | Parade                                                                                     |
| --------------------------------------- | ----------- | ------ | ------------------------------------------------------------------------------------------ |
| Netcode plus long que prévu             | Élevée      | Élevé  | Ordre strict : prédiction d'abord, interpolation ensuite, compensation de lag en dernier (coupable si besoin) |
| Apprentissage de Go                     | Moyenne     | Moyen  | Semaine 1 en local, petits paquets. Le tour de Go officiel (go.dev/tour, gratuit) avant de commencer |
| Mouvement Go et TS qui divergent        | Moyenne     | Élevé  | Tests croisés avec golden files dès la semaine 2                                           |
| Offre gratuite modifiée ou supprimée    | Moyenne     | Moyen  | Serveur dans un Dockerfile, déplacé en 10 min. Plan B tunnel toujours prêt                 |
| Quota de bande passante dépassé         | Faible      | Moyen  | Compteur d'octets envoyés sur la page de debug, leviers de la section 6                    |
| Instance gratuite trop lente (0,1 vCPU) | Moyenne     | Moyen  | Mesure du temps de tick dès la semaine 3. Si ça dépasse, snapshots à 20 Hz ou 6 joueurs max |
| Jeu pas amusant                         | Moyenne     | Élevé  | Tests avec tes amis dès la fin de la semaine 1, en local                                   |
| Scope qui gonfle                        | Élevée      | Élevé  | Toute idée nouvelle va dans une liste V2, pas dans le MVP                                  |
| Assets ou sons non libres               | Faible      | Élevé  | Uniquement Kenney (CC0) et jsfxr, licences listées dans CREDITS.md                         |

## 14. Critères d'acceptation et démo portfolio

Le MVP est livré quand toutes les cases ci-dessous sont cochées et que la démo
tient en 5 minutes.

### Critères d'acceptation

- [x] Une manche de 3 min se joue en ligne à 4 joueurs minimum, de bout en bout,
      sans erreur. *(10 bots pendant 5 min sur Render, 0 erreur ; pas encore à
      4 humains.)*
- [x] Le déplacement reste fluide avec 150 ms de latence et 2 % de perte
      simulées.
- [x] Un client modifié qui envoie une fausse position ou un tir trop rapide n'a
      aucun effet.
- [x] Le serveur tient 30 ticks/s avec 10 joueurs sur l'instance gratuite.
- [ ] Le classement s'affiche et n'accepte que les scores écrits par le serveur.
      *(Fait et testé en local ; en ligne, il manque la base Neon.)*
- [x] La CI est verte : lint, tests Go (-race), Vitest, tests croisés,
      Playwright.
- [x] Couverture ≥ 80 % sur internal/game.
- [ ] Le jeu est en ligne sur itch.io et le serveur sur Render (ou le plan B est
      documenté). *(Render et Vercel en ligne ; page itch.io prête, en brouillon.)*
- [x] Le coût total du projet est de 0 €.

### Livrables portfolio

- [x] README avec GIF de partie, schéma d'architecture, explication du netcode en
      10 lignes et lien de démo.
- [x] Page itch.io avec captures, contrôles et lien vers le dépôt GitHub. *(En
      brouillon.)*
- [x] Page de debug réseau accessible avec `?debug=1`.
- [x] `shared/protocol.md` : spécification du protocole binaire.
- [x] `docs/netcode.md` : choix de conception (tick, prédiction, compensation de
      lag) et ce que tu ferais en V2.
- [ ] Un Short ou devlog : « J'ai codé le netcode d'un shooter en Go ». *(Vidéo
      montée, à publier.)*

### Scénario de démo (5 min)

1. 30 s : lancer le jeu depuis itch.io, rejoindre un salon avec un second onglet.
2. 1 min : jouer, montrer le score et le respawn.
3. 1 min 30 : ouvrir la page de debug, monter la latence à 200 ms, activer puis
   désactiver la prédiction pour montrer la différence.
4. 1 min : montrer le schéma d'architecture et la boucle à tick fixe dans le
   code.
5. 1 min : montrer la CI verte, le test de déterminisme et le budget de bande
   passante.

## Sources

- State of Free Hosting 2026 — SnapDeploy : veille de Render, quota de bande
  passante, carte bancaire chez Koyeb, Oracle et les grands clouds.
- Neon — Free plan limits and quotas : 1 Go de stockage par projet sur l'offre
  gratuite.

Les offres gratuites changent souvent : revérifier les limites de Render et Neon
au moment de créer les comptes.
