# Mettre Rift Arena en ligne, à 0 €

Le client va sur itch.io, le serveur sur l'offre gratuite de Render, le code et
la CI sur GitHub. La base Neon n'est pas encore utile : le classement global
n'est pas construit. Compter environ une heure la première fois.

Ce qui est prêt dans le dépôt :

- [`render.yaml`](../render.yaml) décrit le serveur pour Render : offre
  gratuite, image Docker, contrôle de santé sur `/healthz`, redéploiement
  seulement quand toute la CI est passée.
- La CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) construit le
  client avec l'adresse du serveur et l'envoie sur itch.io avec butler, l'outil
  officiel d'itch.io. Cette étape reste inactive tant que l'étape 4 n'est pas
  faite.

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

## 0. Avant de publier le dépôt

Le dépôt sera public :

- relire `docs/` et retirer ce que tu ne veux pas publier, **avant** le premier
  `git push` : après, il resterait dans l'historique.
- Chaque commit contient l'adresse email de ta configuration git. Pour la
  masquer, GitHub fournit une adresse `noreply` (Settings → Emails).

## 1. GitHub

1. Créer un dépôt **public** et vide nommé `rift-arena` (sans README).
2. Le relier et pousser, en remplaçant `<toi>` par ton nom GitHub :

   ```powershell
   git remote add origin https://github.com/<toi>/rift-arena.git
   ```

   ```powershell
   git push -u origin main
   ```

3. Onglet **Actions** : la CI doit passer au vert (Serveur Go, Client
   TypeScript, Bout en bout, Image Docker, Secrets). « Publication sur itch.io »
   apparaît comme ignorée : c'est normal à ce stade.

## 2. Render : le serveur

1. S'inscrire sur [render.com](https://render.com) avec le compte GitHub.
   Ne pas ajouter de moyen de paiement.
2. **New → Blueprint**, choisir le dépôt `rift-arena`. Render lit `render.yaml`.
3. Vérifier que le service `rift-arena` est indiqué **Free**, puis
   **Deploy Blueprint**.
4. Attendre la construction (quelques minutes), puis noter l'adresse du service,
   du type `https://rift-arena-xxxx.onrender.com`.
5. Ouvrir cette adresse suivie de `/healthz` : la page doit répondre.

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
   public, la révoquer.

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
   La recopier dans `ALLOWED_ORIGINS`, dans Render (**Environment**) ou dans
   `render.yaml`.
3. **Adresse des joueurs (important).** Ouvrir 3 onglets du jeu sur le PC, dans
   le même salon, puis le rejoindre depuis un téléphone en données mobiles
   (Wi-Fi coupé). Le téléphone doit entrer, et un 4e onglet sur le PC doit être
   refusé (« trop de connexions »). Si le téléphone est refusé, le serveur voit
   tous les joueurs comme une seule adresse :
   - dans Render (**Environment**), essayer `CLIENT_IP_HEADER=CF-Connecting-IP` ;
   - en dernier recours, monter `MAX_CONNS_PER_IP` (par exemple à 20).
4. **Charge.** L'instance gratuite n'a que 0,1 CPU. Pendant une partie à 4 ou
   plus, la page de debug du client doit montrer environ 30 paquets reçus par
   seconde. S'ils chutent, limiter le nombre de joueurs. Pour ouvrir la page de
   debug, ouvrir le cadre du jeu dans un nouvel onglet et ajouter `debug=1` à
   son adresse.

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

5. Mettre l'adresse `https://xxxx.trycloudflare.com` affichée dans la variable
   GitHub `VITE_SERVER_URL`, puis **Actions → CI → Run workflow** pour
   republier le client.

## Pas encore vérifié

- La première exécution de la CI sur GitHub.
- L'en-tête qui porte l'adresse des joueurs chez Render : Render ne le documente
  pas, d'où le test 3.
- L'origine exacte de l'iframe d'itch.io : sa documentation ne la donne pas,
  d'où le test 2.
- La tenue à 10 joueurs sur 0,1 CPU.
- Si Render demande une carte à l'inscription.

## Sources

- [Render : offre gratuite](https://render.com/docs/free)
- [Render : format de render.yaml](https://render.com/docs/blueprint-spec)
- [itch.io : jeux HTML5](https://itch.io/docs/creators/html5)
- [butler : envoyer un build](https://itch.io/docs/butler/pushing.html)
