# Netcode de Rift Arena

Ce document explique comment le jeu reste jouable malgré la latence : serveur
autoritaire à tick fixe, prédiction du joueur local, interpolation des autres,
compensation de lag pour les tirs. Il donne les mesures obtenues et ce que je
changerais en V2. Le format des messages est dans
[`shared/protocol.md`](../shared/protocol.md).

## Le principe

Le serveur Go est le seul juge. Le client n'envoie que des intentions (touches,
visée, arme, et l'instant qu'il voyait) ; il ne déclare jamais une position, des
dégâts ou une élimination. Le serveur avance la simulation 30 fois par seconde
et renvoie à chaque joueur un snapshot de l'état du monde. Le client masque
ensuite la latence de trois façons, une par problème :

| Problème                                               | Technique                           | Où                                |
| ------------------------------------------------------ | ----------------------------------- | --------------------------------- |
| Son propre personnage répond en retard                 | prédiction et réconciliation        | `client/src/net/prediction.ts`    |
| Les autres avancent par saccades                       | interpolation, 100 ms dans le passé | `client/src/net/interpolation.ts` |
| On vise un adversaire qui n'est plus là sur le serveur | compensation de lag                 | `server/internal/game/rewind.go`  |

## 1. Tick fixe et serveur autoritaire

- **Un salon = une goroutine** (`server/internal/room/room.go`). Les connexions
  lui passent leurs inputs par un canal : l'état du monde n'a qu'un seul
  propriétaire, sans mutex.
- **30 ticks/s fixes.** À chaque tick, le salon applique les inputs en attente
  par id de joueur croissant, puis dans l'ordre de leur numéro ; il avance la
  simulation d'un pas ; il envoie un snapshot par joueur, avec le numéro du
  dernier input qu'il a appliqué pour lui.
- **Simulation pure** (`server/internal/game`) : aucune I/O, ni horloge ni
  hasard global. La graine est injectée et les positions sont entières (en
  dixièmes d'unité). Même graine et mêmes inputs donnent le même état, bit pour
  bit : c'est testé sur 3 min de partie à 6 joueurs.
- **Débit contrôlé** : chaque joueur gagne 2 crédits par tick (un par input
  honnête), plafonnés à 20. Un speedhack ne va pas plus vite qu'un client
  honnête, mais un client qui a pris du retard après un à-coup du réseau le
  rattrape aussitôt.

## 2. Un input = un pas fixe

Le client produit **60 inputs par seconde**, quelle que soit sa fréquence
d'images, et les envoie par deux : 30 messages par seconde. Chaque input
déplace le joueur d'un pas fixe de 1/60 s (4 unités).
La distance parcourue ne dépend que du nombre d'inputs, jamais du temps
écoulé. Le client et le serveur font donc exactement le même calcul.

## 3. Prédiction et réconciliation

Le client applique chaque input à son joueur dès qu'il le produit, avec la même
fonction de déplacement que le serveur, portée en TypeScript. Il garde les
inputs envoyés. À chaque snapshot, il repart de la position du serveur, oublie
les inputs déjà appliqués et rejoue les autres.

Le déplacement est entier et ne fait aucune trigonométrie : Go et TypeScript
tombent sur la même position au dixième près. Un fichier de référence
(`shared/testdata/movement.golden.json`, 1 000 inputs aléatoires sur la vraie
carte) le vérifie des deux côtés. Une prédiction juste ne produit donc **aucune
correction**. Le test de bout en bout le confirme : 0 correction à 150 ms de
latence et 2 % de perte. Le client n'est corrigé que si le serveur a déplacé le
joueur lui-même (mort, réapparition, nouvelle manche) ou a ignoré des inputs.

## 4. Interpolation des autres joueurs

Les autres joueurs sont affichés **3 ticks (100 ms) dans le passé**, entre les
deux snapshots qui encadrent cet instant. Un snapshot en retard ne fait donc pas
sauter l'affichage.

- Le temps d'affichage avance avec l'horloge locale et rattrape sa cible
  (dernier tick reçu moins 3) en allant jusqu'à 10 % plus vite ou plus
  lentement. Au-delà de 30 ticks d'écart, il saute.
- Il n'extrapole jamais : sans nouveau snapshot, il s'arrête au dernier reçu.
- On n'interpole pas à travers une mort, une réapparition ou un saut de plus de
  100 unités : le joueur reste à sa dernière position, puis apparaît à la
  nouvelle.
- Les tirs des autres sont dessinés quand leur snapshot passe à l'affichage, en
  même temps que le tireur.

## 5. Compensation de lag

Sans compensation, viser un adversaire qui bouge ne marche pas. Le joueur le
voit 100 ms dans le passé (interpolation). Son tir met encore une demi-latence à
arriver. Sur le serveur, la cible est déjà ailleurs.

**Ce que fait le client.** Chaque input porte l'instant que le joueur avait sous
les yeux : le temps d'affichage de l'interpolation, en tick plus une fraction en
256es (5 octets de plus par input). Les inputs partent avant que ce temps
n'avance dans l'image : c'est bien l'image que le joueur voyait.

**Ce que fait le serveur** (`server/internal/game/rewind.go`) :

1. À la fin de chaque tick, il garde la position, l'état (vivant ou mort) et le
   numéro de vie de chaque joueur, sur **1 s** (historique circulaire de
   31 cases, réutilisées sans allocation).
2. Quand un input tire, il reconstitue les cibles à l'instant vu, avec les
   **mêmes règles que l'interpolation du client** : interpolation entre les deux
   ticks qui l'encadrent, rien à travers une mort ou une téléportation.
3. Il trace le tir depuis la position **actuelle** du tireur, contre ces cibles
   rembobinées, puis inflige les dégâts aux joueurs actuels.

Les garde-fous :

- **Plafond de 400 ms** (`maxRewind` dans `shared/config.json`). Un instant plus
  ancien est ramené à cette limite, pour ne pas trop avantager les connexions
  très lentes aux dépens de leurs cibles. Le cahier des charges disait 200 ms :
  les mesures ci-dessous expliquent pourquoi il a été relevé.
- **Instant futur ou absent** : le tir est jugé au présent. Un client ne peut
  pas se donner d'avance en mentant sur l'instant vu, seulement demander au plus
  400 ms de retard.
- **Une seule vie** : une cible n'est touchable que vivante maintenant et dans
  la même vie qu'à l'instant vu. Un joueur mort puis réapparu ne reçoit pas une
  balle tirée sur son ancien corps.
- Les dégâts, la protection d'apparition et la fin de manche se jugent au
  présent.

**Vérification.** Un test croisé (`shared/testdata/rewind.golden.json`) fait
jouer 40 ticks à quatre joueurs, avec une mort, une réapparition et une arrivée
en cours de partie. Le serveur donne les positions rembobinées à 60 instants. Le
client les compare à ce que son `Interpolator` affiche aux mêmes instants :
l'écart est inférieur à un centième d'unité. Des tests Go vérifient aussi qu'un
tir rembobiné de 5 ticks touche, et qu'un témoin jugé au présent rate.

### Mesures

Le test de bout en bout (`client/src/e2e/online.test.ts`) joue contre le vrai
serveur. Le rembobinage demandé est l'écart entre le tick où le serveur
applique l'input et l'instant vu :

| Tireur               | Rembobinage demandé (médiane)                   |
| -------------------- | ----------------------------------------------- |
| Sans latence ajoutée | 132 à 134 ms                                    |
| +150 ms de latence   | 290 ms (322 à 361 ms avec 2 % de perte en plus) |

On retrouve les 100 ms d'interpolation, plus la latence aller-retour, plus
l'attente du prochain tick. **À 150 ms de ping, le client demande donc plus
que les 200 ms du cahier des charges.** Avec ce plafond, le serveur bornerait :
la cible serait jugée environ 90 ms plus tard que ce que le joueur voyait, soit
22 unités pour un joueur qui court, plus que le rayon touchable (16 unités).

Sur une cible qui fait des allers-retours de 0,4 s en travers de la ligne de
tir, avec un tireur à +150 ms : 50 balles de fusil d'assaut par réglage et par
partie, trois parties par plafond (`RIFT_E2E_MEASURE=1`, hors CI) :

| Réglage du serveur                                | Balles qui touchent, par partie | Moyenne |
| ------------------------------------------------- | ------------------------------- | ------- |
| Sans compensation                                 | 9 à 10 sur 50 (6 parties)       | 19 %    |
| Compensation, plafond 200 ms (cahier des charges) | 13, 21 et 27 sur 50             | 41 %    |
| Compensation, plafond 400 ms (retenu)             | 35, 36 et 36 sur 50             | 71 %    |

Avec le plafond du cahier des charges, la compensation double à peu près le
taux de touche, mais le résultat varie beaucoup d'une partie à l'autre et plus
d'une balle sur deux rate encore : le plafond coupe dans le rembobinage
demandé à la latence même que vise le cahier des charges. Avec 400 ms, qui
couvre tout le rembobinage demandé, sept balles sur dix touchent, de façon
régulière. Trois parties par réglage donnent un ordre de grandeur, pas une
précision : c'est pourquoi cette mesure n'est pas un test de la CI.

Le plafond a donc été relevé à 400 ms. C'est un choix de game design : il aide
le joueur lent, mais sa cible peut encore être touchée jusqu'à 400 ms après
s'être mise à couvert. Le réglage est une seule valeur dans
`shared/config.json`, et le serveur la refuse au-delà d'une seconde (la durée
de l'historique).

## 6. Mauvaise connexion simulée et page de debug

Tout se teste en local, sans vraie mauvaise connexion
(`client/src/net/socket.ts`) :

- **Latence** : les messages attendent dans une seule file, avec un seul
  minuteur, pour qu'aucun arrondi ne les fasse passer dans le désordre (un
  premier essai avec un minuteur par message inversait des snapshots).
- **Perte** : WebSocket passe par TCP, donc un paquet perdu n'est pas perdu
  pour le jeu. Il est retransmis au moins 200 ms plus tard, et retient tous ceux
  qui le suivent. La simulation reproduit ce blocage, plus réaliste qu'un
  paquet qui disparaît.
- **Gigue** : un délai aléatoire en plus, sans dépasser l'ordre d'envoi.

La page de debug (`?debug=1`) affiche :

- côté client : images/s, ping, dernier tick, retard d'affichage, inputs en
  attente, corrections, paquets et octets par seconde, rembobinage demandé ;
- côté serveur, relevés sur `/debug/metrics` : temps de tick et trafic.

Elle règle en direct la latence, la gigue et la perte. Elle coupe ou rétablit la
prédiction, l'interpolation et la compensation de lag. Elle peut aussi dessiner
la position du dernier snapshot sous chaque joueur, ce qui montre l'écart entre
le serveur et ce que le client affiche.

## 7. Budget de bande passante

- **Snapshot** : en-tête de 14 octets, 10 octets par joueur, 1 à 8 octets par
  événement. Les plombs du fusil à pompe sont fusionnés en un seul tir, et les
  impacts d'un tick sur une même cible sont additionnés.
- **À 10 joueurs** : 3,7 Ko/s de charge utile par joueur, environ 5,3 Ko/s avec
  les en-têtes TCP/IP. Le budget du cahier des charges est de 6 Ko/s.
- **Inputs** : 60 × 14 octets par seconde et par joueur. C'est du trafic
  entrant, qui ne compte pas dans le quota sortant de Render.

## 8. Reprise après une coupure

Un réseau qui tombe ne ferme pas la connexion : le navigateur peut mettre une
minute à s'en rendre compte. Les deux côtés surveillent donc le silence. Le
client abandonne la connexion après 3 s sans aucun snapshot, le serveur après
un ping WebSocket resté sans réponse (un toutes les 2 s, 3 s pour répondre).

Le serveur garde alors le personnage dans le monde, immobile, 15 s. Le client
rouvre une connexion et présente le jeton de reprise reçu dans Welcome : il
retrouve son id, sa position, sa vie, ses munitions et son score. La reprise
ne change que la connexion : la simulation (`internal/game`) n'en sait rien,
et le client repart d'une partie neuve, que le premier snapshot remet à jour.
Les numéros d'input recommencent à 1 sur la nouvelle connexion.

Le détail des délais, et pourquoi une coupure de 10 s laisse toujours le temps
de revenir, est dans [`shared/protocol.md`](../shared/protocol.md#reprise-après-une-coupure).

## 9. Charge et instance gratuite de Render

L'offre gratuite de Render donne 0,1 vCPU et 512 Mo ; le tableau de bord du
service affiche, lui, une limite de 0,15 CPU. Mesuré le 2026-12-11 sur
le commit `ddf6e24`, sur un PC de développement : le serveur dans Docker,
bridé avec `--cpus=0.1 --memory=512m`, et les bots Go (`cmd/bot`, 60 inputs/s
comme un vrai client) dans un autre conteneur. Critère fixé avant les essais :
chaque bot reçoit au moins 98 % des 30 snapshots/s, sans déconnexion. Les
derniers essais relèvent aussi les ticks du serveur par seconde (d'après les
snapshots reçus) et l'écart entre deux snapshots, qui montrent les à-coups
qu'un simple compte cache.

**Ce que coûtent 10 joueurs**, sans bridage, selon le nombre de fils que Go
s'autorise (`GOMAXPROCS`) :

| `GOMAXPROCS`                           | CPU du conteneur (médiane) |
| -------------------------------------- | -------------------------- |
| 1                                      | 7,8 % d'un cœur            |
| 2 (ce que Go choisit sous 0,1 vCPU)    | 9,5 %                      |
| 16 (par défaut sur la machine de test) | 13,7 %                     |

Le profil (pprof, `GOMAXPROCS=1`) répartit ce temps ainsi : lecture des inputs
51 %, envoi des snapshots 28 %, ordonnanceur de Go 15 %, le tick du salon
environ 2 %. Un tick prend 0,09 ms en médiane : le CPU part dans les 600
messages reçus et les 300 envoyés chaque seconde, pas dans la simulation.
Depuis que les inputs partent par deux, le serveur n'en reçoit plus que 300.

**Sous 0,1 vCPU, premier passage** (2 minutes par essai, un essai chacun,
avant l'ajout des écarts et des ticks/s) : indicatif seulement, la mesure
varie d'un essai à l'autre près de la limite.

| Joueurs | Snapshots/s par bot | CPU                |
| ------- | ------------------- | ------------------ |
| 4       | 29,9                | 5,3 %              |
| 6       | 29,9                | 8,1 %              |
| 8       | 29,4                | 8,1 %              |
| 10      | 29,3                | 10,2 %, au plafond |

**Sous 0,1 vCPU, second passage** (10 joueurs, 3 minutes par essai, réglages
alternés) :

| Essai                     | Snapshots/s par bot | Ticks/s | Écart entre snapshots (99e centile, pire) | CPU               |
| ------------------------- | ------------------- | ------- | ----------------------------------------- | ----------------- |
| Par défaut, essai a       | 30,0                | 29,96   | 55 ms, 92 ms                              | 9,9 %, au plafond |
| Par défaut, essai b       | 29,9                | 29,91   | 52 ms, 103 ms                             | 9,9 %, au plafond |
| `GOMAXPROCS=1`, essai a   | 30,0                | 29,99   | 36 ms, 98 ms                              | 7,9 %             |
| `GOMAXPROCS=1`, essai b   | 30,0                | 30,00   | 36 ms, 82 ms                              | 6,5 %             |
| 30 messages d'input/s (1) | 29,9                | 29,96   | 37 ms, 158 ms                             | 6,9 %             |

(1) Les bots envoient 30 messages par seconde au lieu de 60, ce que donnerait
deux inputs par message ; `GOMAXPROCS` par défaut ; un seul essai.

**Sous 0,1 vCPU, troisième passage**, sur le commit `410e7cd` qui envoie les
inputs par deux (10 joueurs, 3 minutes par essai, même méthode) :

| Essai                                     | Snapshots/s par bot | Écart entre snapshots (99e centile, pire) | CPU   |
| ----------------------------------------- | ------------------- | ----------------------------------------- | ----- |
| 1 input par message, `GOMAXPROCS=1`       | 29,9                | 50 ms, 109 ms                             | 7,8 % |
| 2 inputs par message, `GOMAXPROCS=1`      | 29,8                | 41 ms, 118 ms                             | 5,9 % |
| 2 inputs par message, par défaut, essai a | 29,9                | 40 ms, 161 ms                             | 6,3 % |
| 2 inputs par message, par défaut, essai b | 29,9                | 49 ms, 908 ms                             | 7,5 % |

Le second essai de chaque réglage `GOMAXPROCS=1` a été écarté : la machine de
test s'y est figée 1,7 et 2,7 s, quel que soit le réglage. L'arrêt de 908 ms
de l'essai b n'a pas été expliqué (machine ou serveur). Le même réglage donne
des écarts plus longs qu'au passage précédent (50 ms contre 36 ms au 99e
centile) : la machine de test n'était pas dans le même état, et seules les
lignes d'un même passage se comparent.

- **Un input par message, réglage par défaut : 10 joueurs sont à la limite**.
  Le CPU reste collé au plafond,
  le premier passage était sous le seuil, et un tick a mis jusqu'à 52 ms quand
  le quota était épuisé (le budget est de 33 ms).
- **`GOMAXPROCS=1` rend de la marge sans toucher au code** : un seul fil évite
  les réveils entre fils de l'ordonnanceur de Go. La consommation baisse
  d'environ 20 à 35 % et les snapshots arrivent plus régulièrement.
- **Deux inputs par message** : avec `GOMAXPROCS=1`, 5,9 % d'un cœur au lieu
  de 7,8 %, et 41 ms au 99e centile au lieu de 50 ms (un essai chacun). Le
  serveur lit moitié moins de messages, le premier poste du profil. Même le
  réglage par défaut quitte alors le plafond (6,3 et 7,5 %), mais c'est lui qui
  a les arrêts les plus longs (161 ms, et 908 ms une fois).
- **Le pire écart reste long partout** : de 82 à 118 ms dans les essais bridés
  avec `GOMAXPROCS=1`, soit autant que le retard d'interpolation de 100 ms. Les
  autres joueurs peuvent alors marquer un court arrêt à l'écran.
- **Retenu** : `GOMAXPROCS=1`, réglé dans [`render.yaml`](../render.yaml), et
  deux inputs par message. Ensemble : 5,9 % d'un cœur pour 10 joueurs, sous un
  plafond de 10 % (un essai).
- **Mémoire** : 9 à 11 Mio pour le conteneur. Sur 10 minutes à 20 joueurs
  (2 salons de 10, sans bridage), Go réserve 23,5 puis 23,8 Mio : loin des
  100 Mio du cahier des charges, sans fuite visible. Les 20 bots ont reçu
  30,0 snapshots/s, pour 30 % d'un cœur avec `GOMAXPROCS=16`.
- **Repli** prévu par le cahier des charges si l'instance réelle est plus
  lente : 6 joueurs par salon.
- **Limites de la mesure** : le quota de Docker approche celui de Render sans
  l'égaler (0,1 vCPU, plus strict que les 0,15 affichés par Render). L'instance
  réelle a été mesurée ensuite : voir
  [Sur la vraie instance de Render](#sur-la-vraie-instance-de-render).

### Sur la vraie instance de Render

Mesuré le 2026-12-11 sur le service en ligne (offre gratuite, région de
Francfort, commit `b1f4aa9`) : 10 bots dans un même salon pendant 5 minutes,
lancés depuis un PC de développement, à travers internet. Pour l'essai, la
limite de 3 connexions par adresse IP a été levée (`MAX_CONNS_PER_IP=10`),
puis remise. Render réserve son graphique du CPU aux offres payantes : les
chiffres viennent de `/debug/metrics`, relevé toutes les 5 s, et de ce que
reçoivent les bots. Un bot seul, pendant 2 minutes juste après, sert de
comparaison sans charge.

| Mesure                                                      | 10 bots, 5 min                             | 1 bot, 2 min      |
| ----------------------------------------------------------- | ------------------------------------------ | ----------------- |
| Ticks du serveur par seconde                                | 30,00 pour chaque bot                      | 30,00             |
| Temps de tick (médiane, plus long)                          | 0,03 ms, 1,3 ms (budget : 5 ms)            | 0,01 ms, 0,19 ms  |
| Snapshots reçus par bot (médiane, pire)                     | 29,95/s, 29,3/s                            | 29,5/s            |
| Erreurs, déconnexions                                       | 0                                          | 0                 |
| Écart entre snapshots, 99e centile (médiane des bots, pire) | 108 ms, 113 ms                             | 91 ms             |
| Écarts de plus de 100 ms                                    | 1,2 % des snapshots                        | 0,7 %             |
| Plus long arrêt                                             | 2,7 à 6,5 s selon le bot                   | 4,0 s             |
| Mémoire de Go (tas au plus, réservée)                       | 3,5 Mio, 12,6 Mio                          | 3,5 Mio, 12,6 Mio |
| Trafic sortant (charge utile WebSocket)                     | 36 Ko/s pour le salon, 3,6 Ko/s par joueur | 0,7 Ko/s          |

- **Le critère du cahier des charges est tenu** : 30 ticks/s avec 10 joueurs
  sur l'instance gratuite, sans déconnexion. Le tick le plus long (1,3 ms)
  reste près de 4 fois sous le budget de 5 ms.
- **Les longs arrêts ne viennent pas de la charge** : le bot seul en subit
  aussi un de 4 s, et le serveur n'a perdu aucun tick. Ils se produisent sur le
  trajet entre le PC de test et Render (internet ou proxy de Render).
- **La charge pèse peu sur la régularité** : 108 ms au 99e centile contre
  91 ms pour le bot seul, et 1,2 % d'écarts de plus de 100 ms contre 0,7 %. Un
  essai chacun, à quelques minutes d'écart : le réseau peut expliquer une
  partie de la différence.

## 10. En V2

- **Plafond de rembobinage** : vérifier les 400 ms en partie réelle, avec des
  joueurs à 100–200 ms, ou lier le plafond au ping mesuré du tireur.
- **Retard d'interpolation adaptatif** : le régler selon la gigue mesurée
  plutôt qu'à 100 ms fixes. Une bonne connexion gagnerait 30 à 60 ms
  d'affichage et autant de rembobinage.
- **Transport non fiable** (WebTransport, datagrammes) : un snapshot perdu
  serait simplement remplacé par le suivant, au lieu de bloquer tous les autres
  le temps de la retransmission TCP.
- **Snapshots par différence** et **joueurs visibles seulement** : moins de
  bande passante, et la fin du wallhack.
- **Rejeu dans le navigateur** : `cmd/replay` rejoue déjà une partie
  enregistrée (graine, entrées, sorties et inputs, instant vu compris) et
  vérifie son état bit pour bit. Reste à la montrer dans le client, avec la
  caméra sur le joueur de son choix.
- **Reprise après un rechargement de la page** : garder le jeton dans
  `sessionStorage` pour qu'un F5 rende la même place. Il reste en mémoire
  seulement pour l'instant, le plus prudent.
- **Joueur coupé visible** : marquer le personnage immobile d'un joueur en
  cours de reconnexion (drapeau dans le snapshot), et le rendre invulnérable
  ou non selon ce que les tests entre amis montreront.
