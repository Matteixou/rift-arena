# Mettre Rift Arena en ligne, à 0 €

Le client va sur Vercel, sur itch.io, ou les deux ; le serveur va sur l'offre
gratuite de Render ; le code et la CI sur GitHub. Vercel ne peut pas héberger le
serveur : il coupe les connexions au bout de 5 minutes et ne garde pas un salon
en mémoire pour tous ses joueurs. La base Neon garde le classement global ; elle
est facultative et peut s'ajouter plus tard (étape 7) : sans elle, le jeu marche
et l'accueil n'affiche pas de classement. Compter environ une heure la première
fois.

Ce qui est prêt dans le dépôt :

- [`render.yaml`](../render.yaml) décrit le serveur pour Render : offre
  gratuite, image Docker, contrôle de santé sur `/healthz`, redéploiement
  seulement quand toute la CI est passée.
- La CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) construit le
  client avec l'adresse du serveur et l'envoie sur itch.io avec butler, l'outil
  officiel d'itch.io. Cette étape reste inactive tant que l'étape 4 n'est pas
  faite.
- Le serveur applique lui-même les migrations de la base à son démarrage : il
  n'y a rien à lancer à la main chez Neon.
- [`client/vercel.json`](../client/vercel.json) décrit le client pour Vercel :
  version de pnpm, construction et cache longue durée des fichiers.

## La règle des 0 €

- **Ne jamais enregistrer de carte bancaire chez Render.** Sans carte, un
  dépassement suspend le service jusqu'à la fin du mois. Avec une carte, il est
  facturé (0,15 $ par Go de trafic en plus).
- **Limites gratuites de Render :** 5 Go de trafic sortant et 500 minutes de
  construction par mois, 750 h de serveur (assez pour un mois entier), mise en
  veille après 15 min sans trafic et environ 1 min de réveil.
- **Ce que ça représente :** un joueur coûte environ 5,3 Ko/s. 5 Go font
  environ 26 h de parties à 10 joueurs par mois, ou 65 h à 4 joueurs.
- **Si Render demande une carte** pour créer le service, s'arrêter là et passer
  au [plan B](#plan-b--le-serveur-sur-ton-pc).
- **itch.io et GitHub :** gratuits pour un jeu gratuit et un dépôt public.
- **Neon :** l'offre Free n'a pas de coût mensuel. Par projet : 1 Go de
  stockage, 100 heures de calcul et 5 Go de transfert par mois. Un dépassement
  suspend la base jusqu'au mois suivant, sans effacer les données ; le jeu
  continue sans classement. Une manche de 10 joueurs pèse environ 1 Ko, et la
  base s'endort après 5 min sans requête. Ne pas y ajouter de carte : si Neon
  en demande une à l'inscription, s'arrêter là, le jeu n'a pas besoin du
  classement. Ne pas utiliser la base Postgres gratuite de Render à la place :
  elle expire au bout de 30 jours.
- **Vercel :** l'offre Hobby est gratuite. Ne pas y ajouter de carte non plus.
  Elle inclut 100 Go de transfert par mois, soit des centaines de milliers de
  chargements du jeu (environ 120 Ko compressés). D'après sa documentation, un
  dépassement oblige à attendre 30 jours ; elle ne parle pas de facturation.

## 0. Avant le premier push

Le dépôt sera public, avec tout son historique. Avant le premier `git push` :

- relire `docs/` et retirer ce que tu ne veux pas rendre public ;
- choisir l'adresse email qui apparaîtra dans les commits. GitHub fournit une
  adresse `noreply` (Settings → Emails).

Modifier un fichier après coup ne l'efface pas des commits déjà faits. Tant que
rien n'est poussé, on peut réunir les commits locaux en un seul, avec l'état
actuel des fichiers et la nouvelle adresse :

```powershell
git config user.email "<adresse noreply GitHub>"
```

```powershell
git reset --soft (git rev-list --max-parents=0 HEAD)
```

```powershell
git commit --amend --reset-author --no-edit
```

## 1. GitHub

1. Créer un dépôt **public** et vide nommé `rift-arena` (sans README).
2. Le relier et pousser, en remplaçant `<toi>` par ton nom GitHub :

   ```powershell
   git remote add origin https://github.com/<toi>/rift-arena.git
   ```

   ```powershell
   git push -u origin main
   ```

3. Onglet **Actions** : la CI doit passer au vert (Serveur Go, Code SQL
   généré à jour, Client TypeScript, Bout en bout, Image Docker, Secrets).
   « Publication sur itch.io » apparaît comme ignorée : c'est normal à ce stade.

## 2. Render : le serveur

1. S'inscrire sur [render.com](https://render.com) avec le compte GitHub.
   Ne pas ajouter de moyen de paiement.
2. **New → Blueprint**, choisir le dépôt `rift-arena`. Render lit `render.yaml`.
3. Vérifier que le service `rift-arena` est indiqué **Free**, puis
   **Deploy Blueprint**.
4. Attendre la construction (quelques minutes), puis noter l'adresse du service,
   du type `https://rift-arena-xxxx.onrender.com`.
5. Ouvrir cette adresse suivie de `/healthz` : la page doit répondre.

## Le client sur Vercel

À faire après l'étape 2, quand l'adresse Render est connue. Les étapes 3 à 5
(itch.io) deviennent alors facultatives.

1. S'inscrire sur [vercel.com](https://vercel.com) avec le compte GitHub, sur
   l'offre **Hobby**. Ne pas ajouter de moyen de paiement.
2. **Add New → Project**, importer le dépôt `rift-arena`.
3. **Root Directory** : `client`. Laisser activé « Include files outside the
   root directory in the Build Step » : le jeu lit la carte et les armes dans
   `shared/`. Les commandes de construction viennent de `client/vercel.json`.
4. **Environment Variables** : `VITE_SERVER_URL` = l'adresse Render, en
   `https://`, sans `/` à la fin, pour Production et Preview.
5. **Deploy**, puis relever l'adresse de production dans **Settings →
   Domains**. Vercel ajoute un suffixe quand le nom est déjà pris : pour ce
   projet, c'est `https://rift-arena-gamma.vercel.app`, `rift-arena.vercel.app`
   appartenant à un autre site. Recopier l'adresse exacte dans
   `ALLOWED_ORIGINS` ([`render.yaml`](../render.yaml)) et pousser.
6. Ouvrir cette adresse : le jeu doit se charger et créer un salon. Les tests de
   l'étape 6 s'y font de la même façon, avec un lien de salon direct et
   `?debug=1` ajouté à l'adresse.

À savoir :

- Chaque push sur `main` redéploie le client. Vercel n'attend pas la CI,
  contrairement à Render : pendant quelques minutes, le client peut être plus
  récent que le serveur. Quand le protocole change (par exemple Welcome, passé
  de 11 à 27 octets avec la reconnexion), ce client refuse l'ancien serveur
  avec « Erreur de communication » : il suffit de recharger la page une fois
  Render redéployé. Le redéploiement de Render coupe de toute façon les
  parties en cours, la reprise ne survit pas à un redémarrage du serveur.
- Vercel ajoute son propre statut à chaque commit sur GitHub. S'il échoue,
  Render pourrait refuser de redéployer le serveur, puisqu'il attend que tous
  les contrôles passent. Dans ce cas, réparer la construction Vercel, ou mettre
  `autoDeployTrigger: commit` dans `render.yaml`.
- Si l'installation échoue chez Vercel à cause de la version de pnpm, ajouter
  la variable `ENABLE_EXPERIMENTAL_COREPACK` = `1` au projet.
- Les versions de prévisualisation (branches, pull requests) ont d'autres
  adresses : le serveur de production les refuse, c'est voulu.
- `VITE_SERVER_URL` est lue à la construction. Après l'avoir changée, relancer
  un déploiement (**Deployments → Redeploy**).

## 3. itch.io : la page du jeu

1. Sur [itch.io](https://itch.io), **Upload new project** :
   - Title : Rift Arena ;
   - Kind of project : **HTML** ;
   - Pricing : **No payments** ;
   - Visibility : **Draft** pour l'instant.
2. Enregistrer, puis noter l'adresse de la page, `https://<utilisateur>.itch.io/<jeu>`.
3. Créer une clé API sur la page
   [API keys](https://itch.io/user/settings/api-keys). Elle ne doit aller que
   dans le secret GitHub de l'étape 4. Si elle apparaît un jour dans un journal
   public, la révoquer. Si la CI la refuse : installer
   [butler](https://itch.io/docs/butler/installing.html), lancer `butler login`,
   puis reprendre sur la même page la clé dont la source est `wharf`.

## 4. Relier GitHub à Render et à itch.io

Dans le dépôt GitHub : **Settings → Secrets and variables → Actions**.

| Où                   | Nom               | Valeur                                              |
| -------------------- | ----------------- | --------------------------------------------------- |
| onglet **Secrets**   | `BUTLER_API_KEY`  | la clé API itch.io                                  |
| onglet **Variables** | `VITE_SERVER_URL` | l'adresse Render, en `https://`, sans `/` à la fin  |
| onglet **Variables** | `ITCH_USER`       | `<utilisateur>` de l'adresse itch.io, en minuscules |
| onglet **Variables** | `ITCH_GAME`       | `<jeu>` de l'adresse itch.io                        |

Puis **Actions → CI → Run workflow**, sur la branche `main`. « Publication sur
itch.io » envoie alors le client sur le canal `html5`.

## 5. Régler la page itch.io

Dans **Edit game**, une fois le premier envoi arrivé :

1. Dans **Uploads**, cocher « This file will be played in the browser » sur le
   fichier `html5`.
2. **Embed options** : « Click to launch in fullscreen » (le jeu s'adapte à la
   taille de l'écran), avec le bouton plein écran.
3. Enregistrer, ouvrir la page (visible par toi seul en brouillon) et lancer le
   jeu. Si Render dormait, « Connexion au serveur… » dure environ une minute.

## 6. Tester en ligne

1. **Partie à deux.** Créer un salon, copier le lien et l'ouvrir dans un autre
   navigateur : les deux joueurs doivent se voir. Si le bouton affiche le lien
   au lieu de « Lien copié », l'iframe d'itch.io refuse le presse-papiers :
   recopier le lien à la main. Ce lien ouvre le jeu sur itch.zone, sans la page
   itch.io autour.
2. **Origine.** Si le jeu reste bloqué sur la connexion, ouvrir la console
   (F12) : une erreur CORS ou WebSocket indique l'origine réelle de l'iframe.
   La recopier dans `ALLOWED_ORIGINS` (voir « Changer un réglage du serveur »).
3. **Adresse des joueurs (important).** Ouvrir 3 onglets du jeu sur le PC, dans
   le même salon, puis le rejoindre depuis un téléphone en données mobiles
   (Wi-Fi coupé). Le téléphone doit entrer, et un 4e onglet sur le PC doit être
   refusé (« trop de connexions »). Si le téléphone est refusé, le serveur voit
   tous les joueurs comme une seule adresse :
   - essayer `CLIENT_IP_HEADER=CF-Connecting-IP` ;
   - en dernier recours, ajouter `MAX_CONNS_PER_IP` avec une valeur plus haute
     (par exemple 20).
4. **Charge.** L'instance gratuite n'a que 0,1 CPU. Pendant une partie à 4 ou
   plus, la page de debug du client doit montrer environ 30 paquets reçus par
   seconde. S'ils chutent, limiter le nombre de joueurs. Pour ouvrir la page de
   debug, ouvrir le cadre du jeu dans un nouvel onglet et ajouter `debug=1` à
   son adresse.

## 7. Neon : le classement global (facultatif)

1. S'inscrire sur [neon.com](https://neon.com), par exemple avec le compte
   GitHub. Ne pas ajouter de moyen de paiement.
2. Créer un projet `rift-arena`, dans la région **AWS Europe Central
   (Frankfurt)**, la même que le serveur Render.
3. **Connect** : copier la chaîne de connexion **directe**, celle dont l'hôte ne
   contient pas `-pooler`. Le serveur prend un verrou de session pour appliquer
   les migrations, ce que le pooler de Neon ne permet pas. La chaîne se colle
   telle que Neon la donne, avec `sslmode=require&channel_binding=require`.
4. Dans Render, service `rift-arena` → **Environment** : coller la chaîne dans
   `DATABASE_URL`, puis enregistrer. Render redéploie. Render ne demande cette
   variable qu'à la création du Blueprint : s'il a été créé avant, ou si elle
   a été laissée vide, l'ajouter à la main (**Add Environment Variable**, clé
   `DATABASE_URL`). Cette valeur ne va jamais dans le dépôt.
5. Vérifier :
   - les journaux Render montrent « base du classement prête » avec
     `0001_init.sql` au premier démarrage, puis « serveur prêt » ;
   - `https://rift-arena-xxxx.onrender.com/api/leaderboard` répond du JSON ;
   - après une manche de 3 min avec au moins une élimination, l'accueil du jeu
     affiche « Meilleurs scores ».
6. Si le serveur ne démarre plus, les journaux disent « base du classement
   injoignable » : vérifier la chaîne. Pour retirer le classement, supprimer
   `DATABASE_URL` dans Render.

## Changer un réglage du serveur

Pour un essai rapide, modifier la variable dans Render (**Environment**). Pour
la garder, la modifier dans [`render.yaml`](../render.yaml) et pousser : Render
réapplique sans doute ce fichier à chaque push, ce qui écraserait une valeur
changée seulement dans le tableau de bord.

Exception : `DATABASE_URL`, secrète, n'a pas de valeur dans `render.yaml`
(`sync: false`). Elle se règle et se change uniquement dans **Environment**.

## Ensuite, à chaque mise à jour

Chaque push sur `main` relance la CI. Si tout passe, itch.io reçoit le nouveau
client et Render redéploie le serveur. Un échec de la publication sur itch.io
bloque aussi ce redéploiement.

Ne pas garder le serveur éveillé avec un ping permanent : ça consommerait le
quota pour rien.

## Plan B : le serveur sur ton PC

Gratuit et sans compte, mais seulement quand ton PC est allumé, et l'adresse
change à chaque lancement du tunnel.

1. Installer cloudflared :

   ```powershell
   winget install --id Cloudflare.cloudflared
   ```

2. Construire l'image du serveur, depuis la racine du dépôt :

   ```powershell
   docker build -f docker/Dockerfile -t rift-arena-server .
   ```

3. Lancer le serveur :

   ```powershell
   docker run --rm -p 8080:8080 -e "ALLOWED_ORIGINS=https://*.itch.zone,localhost:*" -e TRUST_PROXY=1 -e CLIENT_IP_HEADER=Cf-Connecting-Ip rift-arena-server
   ```

4. Dans un autre terminal, ouvrir le tunnel :

   ```powershell
   cloudflared tunnel --url http://localhost:8080
   ```

   Pour garder le classement, ajouter `-e "DATABASE_URL=<chaîne Neon>"`.

5. Mettre l'adresse `https://xxxx.trycloudflare.com` affichée dans la variable
   GitHub `VITE_SERVER_URL`, puis **Actions → CI → Run workflow** pour
   republier le client.

## Pas encore vérifié

- Le test Playwright sur la CI GitHub (job « Bout en bout ») : il passe en
  local, y compris sans carte graphique, mais n'a pas encore tourné sur GitHub.
  Il bloque la publication et le redéploiement comme les autres tests ; en cas
  d'échec, ses traces sont dans l'artefact `playwright-report` du run.
- L'en-tête qui porte l'adresse des joueurs chez Render : Render ne le documente
  pas, d'où le test 3.
- L'origine exacte de l'iframe d'itch.io : sa documentation ne la donne pas,
  d'où le test 2.
- La tenue à 10 joueurs sur 0,1 CPU.
- Si Render demande une carte à l'inscription.
- La clé API créée depuis la page web d'itch.io : la documentation de butler
  parle de celle que crée `butler login`.
- Le classement contre Neon : il a été testé avec PostgreSQL 17 dans Docker,
  pas encore avec une vraie base Neon. Si Neon demande une carte à
  l'inscription.
- Si Render accepte `DATABASE_URL` vide à la création du Blueprint, et s'il
  garde la valeur réglée dans **Environment** à chaque push : sa documentation
  dit seulement qu'il ne demande ces variables qu'à la création.
- Le gain de `GOMAXPROCS=1` sur la vraie instance : il a été mesuré sous un
  quota Docker de 0,1 vCPU, qui approche celui de Render sans l'égaler. Une
  fois en ligne, comparer le temps de tick de `/debug/metrics` avec et sans.

## Sources

- [Vercel : configurer une construction](https://vercel.com/docs/builds/configure-a-build)
- [Vercel : gestionnaires de paquets](https://vercel.com/docs/package-managers)
- [Vercel : offre Hobby](https://vercel.com/docs/plans/hobby)
- [Vercel : WebSockets et leurs limites](https://vercel.com/docs/functions/websockets)

- [Neon : offres et limites](https://neon.com/docs/introduction/plans)
- [Neon : connexion directe ou pooler](https://neon.com/docs/connect/connection-pooling)
- [Neon : mise en veille](https://neon.com/docs/introduction/scale-to-zero)
- [Neon : connexion chiffrée](https://neon.com/docs/connect/connect-securely)
- [Render : variables d'un Blueprint](https://render.com/docs/infrastructure-as-code)

- [Render : offre gratuite](https://render.com/docs/free)
- [Render : format de render.yaml](https://render.com/docs/blueprint-spec)
- [itch.io : jeux HTML5](https://itch.io/docs/creators/html5)
- [butler : envoyer un build](https://itch.io/docs/butler/pushing.html)
