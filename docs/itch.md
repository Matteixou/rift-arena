# Page itch.io : textes de la page

Textes de **Edit game** sur itch.io.
Les images sont dans [`media/`](media/) : `couverture.png` (Cover image),
puis les captures `partie.png`, `fin.png`, `accueil.png` et `debug.png`. Le GIF
`partie.gif` (3,5 Mo) dépasse la limite d'itch.io, 3 Mo par image : il ne sert
que dans le README. La partie filmée et les captures se refont avec
`client/playwright/capture.spec.ts` (commande dans le README).
Le réglage du projet est décrit dans [`deploiement.md`](deploiement.md).

## Champs courts

- **Title** : Rift Arena
- **Short description or tagline** : Shooter en vue de dessus, chacun pour soi,
  manches de 3 minutes. Jouable à plusieurs dans le navigateur, sans compte.
- **Classification** : Games · **Kind of project** : HTML
- **Genre** : Shooter
- **Tags** : multiplayer, online-multiplayer, top-down-shooter, arena-shooter,
  pvp, 2d, open-source
- **Pricing** : No payments (gratuit)

## Description

> **Rift Arena** est un shooter multijoueur en vue de dessus, jouable
> directement dans le navigateur. Choisis un pseudo, crée un salon, envoie le
> lien à tes amis : jusqu'à 10 joueurs, chacun pour soi, et le plus
> d'éliminations en 3 minutes gagne la manche.
>
> **Comment jouer**
>
> - Se déplacer : ZQSD ou WASD (selon ton clavier), ou les flèches
> - Viser : souris · Tirer : clic gauche (maintenu pour le fusil d'assaut)
> - Changer d'arme : 1, 2, 3 ou molette · Recharger : R
> - Tableau des scores : Tab (maintenu) · Réglages : Échap
>
> Les touches de déplacement et de rechargement se changent dans les réglages,
> avec le volume des bruitages.
>
> Trois armes : pistolet, fusil d'assaut, fusil à pompe. Après une
> élimination, tu réapparais 3 secondes plus tard, loin des ennemis.
>
> **Sous le capot**
>
> Le jeu est un projet portfolio centré sur le netcode : serveur Go
> autoritaire à 30 ticks par seconde, protocole binaire maison, prédiction et
> réconciliation côté client, interpolation des autres joueurs et compensation
> de lag pour les tirs. Ajoute `?debug=1` à l'adresse du jeu pour ouvrir la
> page de debug réseau : ping, paquets par seconde, latence et pertes
> simulées, prédiction activable.
>
> Code source, schéma d'architecture et explications :
> https://github.com/Matteixou/rift-arena
>
> Le premier chargement peut prendre une minute : le serveur gratuit se met en
> veille quand personne ne joue.

## État

La page est publique depuis le 2026-12-12 : <https://matteixou.itch.io/rift-arena>.
Vérifié ce jour-là sans compte itch.io : le jeu se lance depuis la page, se
connecte au serveur, et le lien du salon copié depuis le jeu s'ouvre chez un
autre joueur.

Ce lien porte le numéro de la version publiée : il peut cesser de marcher après
une nouvelle publication. En créer un nouveau suffit.
