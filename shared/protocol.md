# Protocole de Rift Arena

Spécification des échanges entre le client TypeScript et le serveur Go. Les deux
codecs décodent les mêmes fichiers de référence, dans `shared/testdata/` :
`protocol.golden.json` donne, pour chaque type de message, ses octets et ses
champs.

| Codec      | Fichier                      | Test croisé                                     |
| ---------- | ---------------------------- | ----------------------------------------------- |
| Go         | `server/internal/protocol/`  | écrit le fichier de référence (`-update`)       |
| TypeScript | `client/src/net/protocol.ts` | encode et décode chaque message du même fichier |

Après un changement voulu du format, modifier les deux codecs, puis :

```sh
cd server && go test ./internal/protocol -run Golden -update
```

## Principes

- Trames WebSocket **binaires**, entiers en **little-endian**.
- Le premier octet de chaque message donne son type.
- Le client n'envoie que des intentions (touches, visée, arme). Positions,
  dégâts et éliminations sont calculés par le serveur.
- Le serveur vérifie la taille exacte et le type de chaque message avant de le
  décoder ; un message invalide ferme la connexion (code 4000).

## Connexion

1. `POST /api/rooms` crée un salon et répond `201 {"code":"ab3k7z"}` (6
   caractères parmi `abcdefghjkmnpqrstuvwxyz23456789`). Au-delà de 5 créations
   par minute et par adresse IP : `429` avec `Retry-After: 60`.
2. Le client ouvre `GET /ws?room=<code>` et envoie **Join** dans les 5 s.
3. Le serveur répond **Welcome**, puis **Score** à tout le salon, puis un
   **Snapshot** par tick.

Un navigateur ne voit pas le statut HTTP d'une poignée de main refusée : tout
refus passe par une fermeture WebSocket avec un code propre au jeu.

| Code | Sens                                                       |
| ---- | ---------------------------------------------------------- |
| 1000 | départ normal                                              |
| 1001 | arrêt du serveur                                           |
| 4000 | message malformé ou inattendu                              |
| 4001 | salon plein (10 joueurs)                                   |
| 4002 | pseudo refusé (forme ou liste de mots interdits)           |
| 4004 | salon introuvable ou fermé                                 |
| 4005 | le client ne lit pas assez vite (file d'envoi pleine)      |
| 4008 | pas de Join dans les 5 s                                   |
| 4009 | inputs en rafale pendant 5 s                               |
| 4010 | place reprise par une autre connexion (même jeton)         |
| 4029 | trop de connexions depuis la même adresse (3 par défaut)   |
| 4100 | connexion muette, abandonnée par le client (voir plus bas) |

Le serveur n'accepte que les origines listées dans `ALLOWED_ORIGINS` (par
défaut `localhost:*` et `127.0.0.1:*`).

## Reprise après une coupure

Welcome donne au joueur un **jeton de reprise** : 16 octets aléatoires, jamais
nuls, qui ne servent qu'à reprendre sa place. Le client le garde en mémoire
seulement (ni URL, ni stockage, ni journal) ; le serveur le compare en temps
constant.

- **Côté serveur.** Une connexion perdue sans fermeture propre (réseau coupé, ou
  aucune réponse à un ping WebSocket : un toutes les 2 s, 3 s pour répondre)
  laisse le personnage dans le monde, immobile, pendant **15 s**. Il compte dans
  les 10 places du salon et ne reçoit rien. Une fermeture propre (1000, 1001)
  ou un message malformé libère la place tout de suite.
- **Côté client.** Sans aucune trame pendant 3 s (le serveur en envoie 30 par
  seconde), le client abandonne la connexion avec le code 4100. Après une
  coupure (1005, 1006 ou 4100) en pleine partie, il rouvre une connexion et
  envoie Join avec le jeton : tout de suite, après 0,5 s, puis toutes les
  secondes, pendant 20 s. Il retente aussi 4029 (l'ancienne connexion n'est pas
  encore libérée) ; tout autre refus est définitif.
- **Reprise.** Un Join dont le jeton correspond à une place du salon rend cette
  place : même id, même position, même vie, mêmes munitions, même score. Le
  serveur répond Welcome (avec le même jeton) et repart sur une nouvelle
  connexion : les numéros d'input recommencent à 1. Si l'ancienne connexion
  était encore ouverte, elle est fermée avec 4010. Un jeton inconnu ou expiré
  donne une nouvelle place, comme un Join sans jeton.

Le serveur constate une coupure au plus 5 s après qu'elle a commencé et garde la
place 15 s à partir de là : la place est gardée au moins 15 s après la coupure.
Un joueur coupé moins de 10 s la reprend, même si une tentative lancée pendant
la coupure reste bloquée 3 s avant d'être abandonnée.

## Unités

| Grandeur | Représentation                                                                                                         |
| -------- | ---------------------------------------------------------------------------------------------------------------------- |
| Position | entier en **dixièmes d'unité** (`FIXED_SCALE = 10`), en `i16` sur le réseau : la carte de 2 400 unités tient en 24 000 |
| Angle    | `u16`, 65 536 directions, 0 vers la droite, sens horaire (y vers le bas) ; `u8` (256 directions) dans le snapshot      |
| Vie      | `u8`, vie arrondie à l'entier supérieur (un joueur vivant n'affiche jamais 0)                                          |
| Arme     | `u8`, index dans `weapons` de `shared/config.json` (0 pistolet, 1 fusil d'assaut, 2 fusil à pompe)                     |
| Durée    | `u16`, en dixièmes de seconde                                                                                          |

Le serveur stocke les positions directement en dixièmes d'unité : le snapshot
les transmet sans perte, et la prédiction du client part de la position exacte
du serveur.

## Modèle d'input

**Un input = un pas de déplacement fixe de `1 / inputRate` seconde** (1/60 s),
soit `speed / inputRate` = 4 unités (40 dixièmes), et 28 dixièmes par axe en
diagonale (`floor(40 × 0,7071067811865476 + 0,5)`).

- Le client produit ses inputs à **60 Hz fixes**, avec un accumulateur
  indépendant de la fréquence d'affichage (30, 60 ou 144 images/s donnent
  toujours 60 inputs/s). Après un gel de l'onglet, il rattrape au plus 6 inputs
  par image.
- Il les **envoie par deux** : 30 messages Input par seconde au lieu de 60. Un
  input attend le suivant au plus un pas (16,7 ms de jeu). Le serveur lit deux
  fois moins de messages, et il applique plus souvent exactement 2 inputs par
  tick : mesuré avec 10 ms de gigue, 93 à 97 % des ticks, contre 32 à 44 % avec
  un input par message (le reste à 1 ou 3). Un message de 3 inputs ou plus est
  malformé (4000) ; un input seul (14 o) reste accepté.
- La distance parcourue ne dépend que du nombre d'inputs, jamais du temps :
  la réconciliation rejoue les inputs non confirmés et retombe exactement sur
  la position du serveur.
- Le déplacement est **entier** et ne fait aucune trigonométrie. Go
  (`server/internal/game/movement.go`) et TypeScript
  (`client/src/game/movement.ts`) le calculent opération par opération de la même
  façon ; `shared/testdata/movement.golden.json` (1 000 inputs aléatoires sur la
  vraie carte) vérifie les deux.
- Le tir, le rechargement et la cadence sont jugés par le serveur ; la cadence
  dépend de l'horloge de simulation, pas du nombre d'inputs reçus.

### Débit accepté par le serveur

Le cahier des charges fixe « au plus 2 inputs par frame client ». Appliqué à la
lettre (2 inputs par tick, pas un de plus), un client honnête prendrait du
retard pour de bon après chaque à-coup du réseau. Le serveur utilise donc un
**budget à crédits** :

- chaque joueur gagne `inputRate / tickRate` = **2 crédits par tick**, plafonnés
  à **20** ; appliquer un input coûte un crédit ;
- les inputs en attente forment une file de **30** (500 ms) ; au-delà, les
  inputs reçus sont ignorés ;
- une file qui déborde **150 ticks d'affilée (5 s)** coupe la connexion (4009).

En moyenne, personne ne va plus vite qu'un client honnête : le speedhack reste
impossible. Mais après un blocage de 333 ms au plus (retransmission TCP), le
retard se résorbe dès le tick suivant.

`seq` est strictement croissant par joueur ; un input qui ne l'est pas est
ignoré.

### Ordre de traitement

Pour que la simulation reste rejouable, le salon applique les inputs d'un tick
**par id de joueur croissant**, puis dans l'ordre de leur `seq`. (L'exemple de
boucle du cahier des charges parcourt une `map` Go, dont l'ordre est aléatoire.)

### Instant vu (compensation de lag)

Chaque input dit **quel instant le joueur voyait** quand il l'a produit : le
tick auquel il affichait les autres joueurs (`tick vu`, `u32`), plus une
fraction en 256es (`u8`). Le client y met le temps d'affichage de son
interpolation (environ 100 ms dans le passé), ou le dernier tick reçu quand
l'interpolation est coupée ; les bots y mettent le tick du dernier snapshot.
**0 fait juger les tirs au présent** (pas encore de snapshot affiché, ou
compensation coupée dans la page de debug).

Le serveur garde la fin de chaque tick pendant **1 s** (positions, vivant ou
mort, numéro de vie de chaque joueur). Un tir est jugé contre les positions de
l'instant vu, reconstituées exactement comme `Interpolator.sample()` les
dessinait côté client : interpolation entre les deux ticks qui l'encadrent,
sans interpolation à une mort, une réapparition ou un saut de plus de
100 unités. (Si un snapshot s'est perdu, le client interpole entre deux ticks
plus éloignés : l'écart ne dépasse pas un tick de déplacement, et seulement
quand la cible change de direction.) Le tireur part, lui, de sa position
actuelle. Les règles :

- un instant vu **futur ou égal au tick courant** est jugé au présent ;
- un instant plus ancien que **`maxRewind`** (`shared/config.json`, 0,4 s) est
  **ramené à cette limite**, pas jugé au présent ;
- une cible n'est touchable que **vivante maintenant et dans la même vie qu'à
  l'instant vu** : un joueur mort et réapparu depuis ne reçoit pas la balle ;
- les dégâts, la protection d'apparition et la fin de manche se jugent au
  présent.

`shared/testdata/rewind.golden.json` vérifie que les positions rembobinées par
le serveur (Go) sont celles que l'interpolation du client (TypeScript)
affichait aux mêmes instants.

Écarts avec le cahier des charges : l'input passe de 9 à 14 octets (840 o/s
par joueur vers le serveur, qui n'entrent pas dans le quota sortant) ; le
serveur garde un historique de positions plutôt que des copies du monde ; et
au-delà du plafond, le tir est jugé à la limite plutôt qu'au présent, ce qui
garde une compensation partielle aux joueurs lents au lieu de leur retirer
toute compensation d'un coup. Le plafond lui-même passe de 200 à 400 ms : à
150 ms de ping, le client demande environ 290 ms (mesures dans
[`docs/netcode.md`](../docs/netcode.md)).

## Octet « touches »

| Bit | Valeur | Action       |
| --- | ------ | ------------ |
| 0   | 1      | haut         |
| 1   | 2      | bas          |
| 2   | 4      | gauche       |
| 3   | 8      | droite       |
| 4   | 16     | tir          |
| 5   | 32     | rechargement |

Haut + bas (ou gauche + droite) s'annulent.

## Messages

| Type | Nom      | Sens             | Contenu                                                                                               | Taille     |
| ---- | -------- | ---------------- | ----------------------------------------------------------------------------------------------------- | ---------- |
| 0x01 | Join     | client → serveur | pseudo : `u8` longueur + ASCII (3 à 16 caractères), jeton facultatif (16 o)                           | 5 à 34 o   |
| 0x02 | Input    | client → serveur | 1 ou 2 inputs de 13 o : `seq u32`, touches `u8`, angle `u16`, arme `u8`, tick vu `u32`, fraction `u8` | 14 ou 27 o |
| 0x03 | Ping     | client → serveur | horodatage client `u32` (ms)                                                                          | 5 o        |
| 0x10 | Welcome  | serveur → client | id joueur `u16`, graine `u32`, tick `u32`, jeton de reprise (16 o)                                    | 27 o       |
| 0x11 | Snapshot | serveur → client | en-tête + joueurs + événements                                                                        | 115 o + év |
| 0x12 | Pong     | serveur → client | horodatage client `u32` (renvoyé tel quel), tick `u32`                                                | 9 o        |
| 0x13 | Score    | serveur → client | joueurs avec éliminations, morts et pseudo                                                            | variable   |

Le pseudo suit `^[A-Za-z0-9_-]{3,16}$`. Un pseudo déjà pris dans le salon reçoit
un suffixe numérique (`Alice2`), en restant sous 16 caractères. La graine du
Welcome est les 32 bits bas de la graine de la manche en cours. Après le pseudo,
Join porte soit rien, soit exactement 16 octets de jeton : toute autre longueur
est un message malformé (4000).

### Snapshot

**En-tête : 14 octets.**

| Champ                     | Type  | Note                                              |
| ------------------------- | ----- | ------------------------------------------------- |
| type                      | `u8`  | 0x11                                              |
| tick                      | `u32` |                                                   |
| dernier input traité      | `u32` | `seq` du destinataire, pour la réconciliation     |
| phase                     | `u8`  | 0 manche en cours, 1 écran de fin                 |
| temps restant de la phase | `u16` | dixièmes de seconde, arrondi au-dessus            |
| munitions                 | `u8`  | balles dans le chargeur de l'arme du destinataire |
| nombre de joueurs         | `u8`  |                                                   |

Le cahier des charges annonce un en-tête de 9 octets, mais son décodeur lit
aussi le nombre de joueurs (10 octets). Phase, temps restant et munitions
ajoutent 4 octets : sans eux, le client ne peut afficher ni le chronomètre ni
son chargeur.

**Par joueur : 10 octets.** Id `u16`, x `i16`, y `i16`, angle `u8`, vie `u8`,
arme `u8`, drapeaux `u8`.

| Bit du drapeau | Sens                       |
| -------------- | -------------------------- |
| 0              | a tiré pendant ce tick     |
| 1              | recharge                   |
| 2              | mort                       |
| 3              | protégé (après apparition) |

**Événements du tick** : nombre `u8`, puis chaque événement préfixé de son type
(`u8`).

| Type | Événement       | Contenu                                                       | Taille |
| ---- | --------------- | ------------------------------------------------------------- | ------ |
| 1    | tir             | tireur `u16`, angle `u16`, arme `u8`, longueur `u16` (unités) | 8 o    |
| 2    | impact          | tireur `u16`, cible `u16`, dégâts `u8`                        | 6 o    |
| 3    | élimination     | tueur `u16`, victime `u16`                                    | 5 o    |
| 4    | apparition      | joueur `u16`                                                  | 3 o    |
| 5    | fin de manche   | —                                                             | 1 o    |
| 6    | début de manche | —                                                             | 1 o    |

Les balles ne sont pas des entités : le serveur résout chaque tir à l'instant
(tir instantané, « hitscan ») et le client dessine la traînée à partir de
l'événement de tir. Pour tenir le budget, le serveur **fusionne** :

- les plombs d'un fusil à pompe en un seul tir : angle moyen des plombs, longueur
  du plus long ; le client redessine l'éventail à partir de la dispersion ;
- les impacts d'un même tireur sur une même cible pendant un tick : dégâts
  additionnés.

**Poids mesuré** : 115 octets pour 10 joueurs sans événement, sous les 200 octets
du cahier des charges (test `TestSnapshotBudget`). Sur une manche complète à 10
joueurs, le serveur envoie en moyenne 3,7 Ko/s de charge utile par joueur, soit
environ 124 octets par snapshot, événements compris (hors en-têtes WebSocket et
TCP/IP).

### Score

Nombre de joueurs `u8`, puis pour chacun : id `u16`, éliminations `u16`, morts
`u16`, pseudo (`u8` longueur + ASCII). Envoyé à tout le salon quand un joueur
entre ou sort, à chaque élimination et au début d'une manche (scores remis à 0).
C'est aussi par ce message que le client apprend le pseudo des autres joueurs.

## Envoi et clients lents

Chaque connexion a une file d'envoi de 64 messages. Snapshot et Pong ne sont mis
en file que si elle est à moitié vide : un client lent perd des snapshots (le
suivant les remplace) mais jamais l'ordre. Welcome et Score doivent passer : si
la file est pleine, le client est coupé (4005).

## Classement global (HTTP)

`GET /api/leaderboard?period=day|week` (`day` par défaut) rend la meilleure
manche de chaque pseudo, au plus 10 lignes, sur le jour UTC en cours ou sur les
7 derniers jours, aujourd'hui compris :

```json
{
  "period": "week",
  "from": "2026-12-05",
  "to": "2026-12-11",
  "entries": [{ "rank": 1, "nickname": "Alice", "kills": 7, "deaths": 2, "day": "2026-12-09" }]
}
```

- Ordre : le plus d'éliminations, puis le moins de morts, puis la manche la plus
  ancienne. Les manches sans élimination n'y figurent pas.
- La réponse est gardée 30 s en mémoire par le serveur, et envoyée avec
  `Cache-Control: public, max-age=30`.
- `400` pour une autre période ; `503` si le serveur tourne sans base ou si la
  base ne répond pas : le client cache alors le classement.
- Lecture seule : toute autre méthode reçoit `405`. Seul le serveur écrit les
  scores, à la fin de chaque manche.
- Les pseudos sont du texte brut, à afficher sans interpréter de HTML.
