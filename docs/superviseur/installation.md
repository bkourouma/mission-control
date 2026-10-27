# Installer le superviseur SEO (conteneur cloisonné)

> **À lire d'abord.** Ce document décrit une installation **à faire plus tard**, par toi, sur le VPS « CGCI ». **Rien n'a été exécuté sur le VPS** pour l'écrire. Tu peux le suivre pas à pas : chaque commande est à copier-coller dans un terminal connecté au VPS, sauf mention contraire. Une commande « sur ton PC » se tape sur ton ordinateur, pas sur le VPS.
>
> **Ordre à respecter** : l'installation ne peut se faire qu'**après** la fusion de ce lot sur `master` **et** le déploiement automatique qui suit. Avant cela, le dossier `deploy/superviseur/` n'existe pas sur le VPS. Installe seulement après le premier déploiement qui contient ce lot : sinon l'ancienne version de `deploy/deploy.sh` pourrait remettre en route l'ancien relais OpenClaw.
>
> **Le superviseur est actif dès l'installation** (sauf si tu demandes l'inverse, voir l'étape 8). Pour qu'il n'y ait **jamais deux relais actifs**, `./install.sh` désactive tout seul l'ancien relais OpenClaw avant de démarrer le conteneur. Lis l'étape 8 avant de lancer l'installation.

## 1. Vue d'ensemble

Le superviseur SEO est un programme qui confie du travail à plusieurs agents Claude en parallèle : il clone les dépôts des sites, les construit, les teste, puis propose les changements sous forme de pull requests (PR). Comme il lance du code venu des sites, on l'enferme dans **son propre conteneur**, séparé de Mission Control. Un conteneur est une petite machine isolée, qui tourne sur le VPS sans voir le reste.

```text
 VPS « CGCI »
┌──────────────────────────────────────┬───────────────────────────────────────┐
│ PRODUCTION (inchangée)               │ CONTENEUR CLOISONNÉ « superviseur-seo »│
│  - Mission Control (dashboard)       │  - Node 24, git, gh (GitHub CLI)       │
│  - base SQLite, Umami, PostgreSQL    │  - Claude Code (version épinglée)      │
│  - OpenClaw (relais actuel)          │  - Chromium (en option)                │
│  réseau Docker de production         │  réseau Docker dédié, volumes dédiés   │
└──────────────────────────────────────┴───────────────────────────────────────┘
                 │                                        │          │
                 │  adresse PUBLIQUE du dashboard + jeton │          │ branches claude/...
                 └───────────────◄────────────────────────┘          │ + pull requests
                                                                       ▼
                                                                    GitHub
```

- Le conteneur parle au dashboard **comme n'importe quel visiteur**, par son adresse publique (`DASHBOARD_URL`) et avec un jeton. Il n'entre jamais par l'intérieur du VPS.
- Il parle à GitHub avec **un jeton à droits minimaux** que tu crées à l'étape 4.
- Ce qu'il contient : Node 24, git, gh, Claude Code (version fixée, pas de mise à jour surprise), les outils de compilation pour les sites, et Chromium si tu le demandes (étape 12).
- Il est **actif dès l'installation** : le planificateur lance le relais chaque minute. Pour l'essayer sans risque, `./install.sh --garder-ancien-relais` l'installe **inactif**, sans toucher à l'ancien relais (étape 8).
- **Comportement par défaut : actif.** L'état inactif (`MC_SEO_SUPERVISOR_ENABLED=0`) ne s'obtient qu'avec `./install.sh --garder-ancien-relais`. Si le superviseur doit être actif, `./install.sh` refuse (avant de couper l'ancien relais) un `INGEST_TOKEN` vide ou l'absence d'authentification Claude (`CLAUDE_CODE_OAUTH_TOKEN` ou `ANTHROPIC_API_KEY`) ; et si le démarrage ou l'état « healthy » échoue après la coupure, il remet automatiquement l'ancien relais dans la crontab.
- **Garde-fou de `deploy/deploy.sh`** : il ne retire la ligne `run-job.sh claude` de la crontab que si le fichier de réglages existe, que `MC_SEO_SUPERVISOR_ENABLED` n'est pas à 0/false/no/non/off **et** que le conteneur `superviseur-seo` existe. Sinon l'ancienne ligne est conservée (ou remise). Quand le superviseur est actif, la ligne est écrite **en commentaire avec la marque `#superviseur-seo#`** (désactivation durable, et `desinstaller.sh --retour-ancien-relais` la retrouve) ; les crons `pr-follow` et `integrate` de l'hôte ne sont ni posés ni actifs (le conteneur a les siens). `deploy.sh` ne réécrit jamais la crontab s'il n'a pas pu la lire (`crontab -l` en erreur autre que « no crontab »).
- **Ordre de déploiement (à respecter)** : 1) déployer d'abord la production avec la nouvelle version de `deploy.sh` (rien ne change tant que le superviseur n'est pas installé) ; 2) ensuite seulement `./install.sh` (il refuse de couper l'ancien relais si le `deploy.sh` du VPS ne contient pas `deploy/superviseur-actif.sh`, donc s'il est ancien). Redéployer depuis une ancienne copie de `deploy.sh` après l'installation remettrait l'ancienne ligne : `./verifier.sh` signalerait « DEUX RELAIS ACTIFS ».
- **Planificateur multi-relais.** Chaque minute, le planificateur lance jusqu'à N relais (`MC_CLAUDE_MAX_PARALLEL`, défaut 2, plafond 8), chacun avec `MC_SLOT=1…N` et son verrou `claude-slot-<i>` ; le relais tient aussi son verrou interne `slot-<i>`. Il lance aussi, toutes les `SUP_INTEGRATE_MINUTES` minutes (défaut 10), l'étape d'intégration des PR vertes (`MC_INTEGRATION_ENABLED=0` la coupe). Détail : `docs/superviseur/relais.md` §§ 2 et 8bis.
- **Jetons par tâche** (le conteneur retire les autres de l'environnement de chaque tâche) : `claude` → `INGEST_TOKEN` ; `pr-follow` → `AGENT_TOKEN` (+ `INGEST_TOKEN` facultatif) ; `integrate` → `INGEST_TOKEN` (facultatif) ; jetons Claude → seulement le wrapper `CLAUDE_CMD`. `GH_TOKEN` reste visible de toutes les tâches.
- Il ne doit **jamais** y avoir deux relais actifs : `./install.sh` coupe l'ancien relais OpenClaw avant de démarrer le conteneur, et `./verifier.sh` signale un échec si les deux tournent.

## 2. Ce que le superviseur ne fait JAMAIS

> **Jamais, garanti côté GitHub (règle de branche, étape 4) et par le conteneur :**
> - **fusionner** sur la branche par défaut (`master`/`main`) : il pousse des branches `claude/...` et ouvre des PR ; **c'est toi qui fusionnes**. Un merge sur `master` déclenche un déploiement en production ;
> - **déployer** quoi que ce soit ;
> - **accéder aux données de production** : pas de socket Docker, pas de volume de production, pas la base SQLite du dashboard, pas Umami ni PostgreSQL, pas le réseau interne ;
> - **publier un port ailleurs que sur `127.0.0.1`** (la machine VPS elle-même, invisible d'Internet) ;
> - **garder un secret dans l'image** : les jetons arrivent au démarrage, par `.env.superviseur`.

Comment c'est garanti, et par quoi c'est vérifié (`./verifier.sh`, étape 7) :

| Garantie | Mécanisme (fichier `docker-compose.superviseur.yml`) | Vérifié par `verifier.sh` |
|---|---|---|
| Jamais administrateur dans le conteneur | `user: "1000:1000"` | utilisateur 1000:1000 ; contrôle interne « non root » |
| Impossible de modifier le système du conteneur | `read_only: true` + écriture seulement dans des volumes et dossiers temporaires | système de fichiers en lecture seule |
| Aucun pouvoir spécial | `cap_drop: [ALL]`, `no-new-privileges`, `privileged: false` | CapDrop ALL, CapAdd vide, no-new-privileges, non privilégié |
| Pas de pilotage de Docker, pas de dossier du VPS | aucun `docker.sock`, aucun montage de dossier de l'hôte | aucun montage « bind », aucun `docker.sock` |
| Pas de données de production | seulement 6 volumes nommés `superviseur-seo-*` (dont `superviseur-seo-etat`, état du relais monté sur `/work/state`) | tous les volumes préfixés `superviseur-seo-`, aucun `mission-control-data` ni `umami-db-data` |
| Production injoignable par le réseau interne | réseau dédié `superviseur-seo-net` ; les services de production n'écoutent que sur `127.0.0.1` de l'hôte | réseau unique ; le contrôle interne essaie les ports 3200 et 3300 de l'hôte (ECHEC si ouverts), puis 5432 et 22 (AVERT), et les noms de la production |
| Ports non exposés à Internet | `127.0.0.1:4100-4199` | tous les ports publiés sur `127.0.0.1` |
| Pas de voisin gourmand | `cpus`, `mem_limit`, `pids_limit` | les trois limites sont définies |
| Aucun secret dans l'image | le contexte de construction exclut tout `.env*` | image sans variable de type TOKEN/KEY/PASSWORD |
| Aucune variable de production | `install.sh` et le contrôle interne refusent `ENCRYPTION_KEY`, `UMAMI_*`, etc. | ECHEC si présente |
| Pas de fusion sur la branche par défaut | **côté GitHub** : jeton sans droit d'administration + règle de protection de branche (étape 4) ; le relais ne pousse que `claude/...` | AVERT si la branche n'est pas protégée ou si le jeton est administrateur |
| Jamais deux relais actifs (l'ancien OpenClaw et le nouveau) | `install.sh` met en commentaire la ligne `run-job.sh claude` de la crontab avant de démarrer le conteneur, après en avoir fait une sauvegarde ; `deploy/deploy.sh` ne la remet pas tant que le superviseur est actif | ECHEC « deux relais actifs » si le conteneur est actif et que la ligne n'est pas en commentaire |

### Limites résiduelles, en toute honnêteté

Ce cloisonnement protège la production. Il ne rend **pas** le conteneur étanche pour autant :

- **(a) Le code des sites tourne dans ce conteneur.** C'est le but (`npm install`, `npm test`, `node`...). Un site malveillant ou piégé pourrait donc **lire les variables d'environnement du conteneur**, dont `GH_TOKEN` (même utilisateur, lisible via `/proc`). Réponse : un jeton GitHub **à droits minimaux, limité aux dépôts des sites, à durée courte**, plus la protection de branche (étape 4). `AGENT_TOKEN` et `INGEST_TOKEN` du dashboard sont exposés de la même façon : surveille l'activité du dashboard et renouvelle-les en cas de doute.
- **(b) La sortie vers Internet est ouverte** : le conteneur doit joindre GitHub, npm et Anthropic. Un code malveillant pourrait envoyer ce qu'il a vu vers l'extérieur.
- **(c) Des services de l'hôte à l'écoute sur toutes les adresses** (`0.0.0.0`, par exemple SSH sur le port 22) peuvent être atteignables depuis le conteneur, via la passerelle du réseau Docker. Le contrôle interne le signale (AVERT). Voir « Durcissement facultatif » ci-dessous.

### Durcissement facultatif (pare-feu), non exécuté par les scripts

Les scripts n'ajoutent **aucune règle de pare-feu**. Si tu veux fermer le point (c), voici un exemple à adapter, **à n'appliquer qu'avec ton accord, après l'avoir compris**. Le réseau dédié a un nom stable (`br-superviseur`) et un sous-réseau connu (`172.29.77.0/24` par défaut, `SUP_SUBNET`).

```bash
# Exemple, NON testé sur ce VPS : refuse toute NOUVELLE connexion venant du conteneur vers la machine hôte elle-même.
sudo iptables -I INPUT -i br-superviseur -m conntrack --ctstate NEW -j DROP
```

Pourquoi cette règle-là : le trafic qui vise l'hôte lui-même (SSH, par exemple) passe par la chaîne `INPUT`. La chaîne `DOCKER-USER`, souvent citée, ne concerne que le trafic *transitant* vers d'autres machines ou conteneurs : une règle comme `iptables -I DOCKER-USER -s 172.29.77.0/24 -d <IP de l'hôte> -j DROP` ne bloquerait donc **pas** l'accès à l'hôte. `DOCKER-USER` reste utile pour interdire au conteneur de joindre d'autres machines précises.

Avertissements :
- **Ne te coupe pas l'accès SSH** : n'applique jamais une règle sur l'interface publique du VPS, et garde une deuxième session SSH ouverte pendant le test.
- Teste avec `./verifier.sh` (la ligne « le SSH de l'hôte répond » doit disparaître) puis vérifie que le superviseur travaille toujours.
- La règle disparaît au redémarrage du VPS. La rendre persistante dépend du système (ufw, nftables, `iptables-persistent`) : c'est un sujet à part, à traiter avec la personne qui administre le VPS.

## 3. Prérequis

| Il faut | Comment le vérifier |
|---|---|
| Un VPS avec Docker et Docker Compose v2 (déjà présents pour la production) | `docker compose version` |
| De la mémoire : prévoir environ **6 Go** pour le conteneur (réglable) en plus de la production | `free -h` (colonne « available ») |
| De l'espace disque : l'image pèse environ 1,5 Go (+ 400 Mo avec Chromium) ; les clones des sites et le cache npm grossissent : prévoir **10 Go libres** au minimum | `df -h` |
| Un compte GitHub qui possède (ou administre) les dépôts des sites | -- |
| Un abonnement Claude (ou une clé API Anthropic) | -- |
| Ton accès SSH habituel au VPS | `ssh CGCI` depuis ton PC |
| Le dossier du dépôt sur le VPS : `/home/deployer/mission-control`, qui contient `deploy/superviseur/` **après le déploiement automatique suivant la fusion de ce lot** | `ls /home/deployer/mission-control/deploy/superviseur` |

Les chiffres sont des ordres de grandeur : si `free -h` indique moins de 8 Go de mémoire disponible, baisse `SUP_MEM` (étape 6).

**Piège évité d'avance.** Chaque déploiement de la production (`deploy/deploy.sh`) efface puis recopie le dossier `deploy/` du VPS. C'est pourquoi le fichier de réglages secrets (`.env.superviseur`) et les sauvegardes du superviseur vivent **hors du dépôt**, dans `/home/deployer/superviseur-seo/` : un déploiement de la production n'y touche pas.

## 4. Créer le jeton GitHub à droits minimaux

Pourquoi : le superviseur a besoin d'un jeton pour cloner, pousser ses branches et ouvrir des PR. Plus ce jeton est limité, moins il peut faire de dégâts s'il fuit (limite (a) ci-dessus).

Sur github.com, avec ton compte :

1. Photo de profil -> **Settings** -> en bas à gauche **Developer settings** -> **Personal access tokens** -> **Fine-grained tokens** -> **Generate new token**.
2. **Token name** : `superviseur-seo`. **Resource owner** : le compte ou l'organisation qui possède les dépôts des sites.
3. **Expiration** : **90 jours** (pas « jamais »).
4. **Repository access** : **Only select repositories**, puis coche **uniquement les dépôts des sites** (pas « All repositories »).
5. **Permissions** -> **Repository permissions**, uniquement :
   - **Contents** : Read and write ;
   - **Pull requests** : Read and write ;
   - **Metadata** : Read-only (cochée d'office).
   Ne coche **rien d'autre** : ni Administration, ni Workflows, ni Actions, ni Secrets.
6. **Generate token**. GitHub affiche le jeton **une seule fois** : copie-le directement dans ton fichier de réglages (étape 6), pas dans un chat ni un e-mail.

Ensuite, **sur chacun de ces dépôts** : *Settings* -> **Branches** (ou **Rules** -> **Rulesets**) -> ajouter une règle sur la branche par défaut :

- **Require a pull request before merging** ;
- **aucun contournement** (ne te donne pas, ni au jeton, le droit de passer outre) ;
- **interdire les push forcés** (*Block force pushes*) ;
- **exiger au moins 1 approbation de revue**, ou utiliser un **compte machine distinct** pour le jeton : sinon un jeton Contents + Pull requests en écriture pourrait faire `gh pr merge` sur ses propres PR.

Pourquoi : sans cette règle, un jeton qui peut écrire dans le dépôt pourrait pousser directement sur `master`, ce qui déclencherait un déploiement en production. Avec la règle, le seul chemin est la PR, que tu relis et que tu fusionnes toi-même.

**Renouvellement** : note la date d'expiration dans ton agenda. Quelques jours avant, crée un nouveau jeton avec les mêmes réglages, remplace `GH_TOKEN` dans ton fichier de réglages, lance `./install.sh` (étape 9), puis supprime l'ancien jeton sur GitHub.

## 5. Comment Claude se connecte

Claude Code a besoin d'une identité pour travailler. Trois méthodes, de la plus recommandée à la moins pratique. Dans tous les cas, ne recopie jamais la valeur dans un message.

| Méthode | Principe | Quand |
|---|---|---|
| **Jeton longue durée** (recommandé) | Sur **ton PC**, lance `claude setup-token` : le navigateur s'ouvre, tu te connectes, un jeton lié à ton abonnement s'affiche. Tu le colles dans `CLAUDE_CODE_OAUTH_TOKEN` de ton fichier de réglages. | Cas normal : fonctionne sans écran, utilise ton abonnement |
| **Clé API** | Tu colles une clé Anthropic dans `ANTHROPIC_API_KEY`. Facturation **à l'usage**, séparée de l'abonnement. | Si tu préfères payer à l'usage |
| **Connexion interactive** | Tu laisses les deux vides, puis `docker exec -it superviseur-seo claude` et, dans Claude, la commande `/login`. La connexion est conservée dans le volume `claude-state`. | Dépannage, ou si tu ne veux pas de jeton dans un fichier |

Commande à taper sur ton PC pour la première méthode :

```bash
claude setup-token
```

**Pourquoi le jeton passe par un fichier de session.** Le relais lance Claude avec un environnement volontairement filtré (il ne lui transmet que quelques variables, pour ne pas lui confier les jetons du dashboard). Un jeton placé dans une variable d'environnement n'arriverait donc pas jusqu'à Claude. Au démarrage, le conteneur l'écrit dans un petit fichier temporaire (en mémoire, effacé à chaque redémarrage, jamais dans un volume ni dans l'image), et le script `claude-wrapper.sh` le relit avant de lancer Claude.

## 6. Installation

Connecte-toi au VPS, puis place-toi dans le dossier du superviseur :

```bash
ssh CGCI
cd /home/deployer/mission-control/deploy/superviseur
```

Rends les scripts exécutables (le déploiement ne le fait que pour `deploy/*.sh`, pas pour ce sous-dossier) :

```bash
chmod +x install.sh verifier.sh sauvegarder.sh desinstaller.sh
```

Crée ton fichier de réglages. Il se place **hors du dépôt** (`/home/deployer/superviseur-seo/.env.superviseur`, dossier en droits 700, fichier en 600) ; le script le fait pour toi :

```bash
./install.sh
```

Au premier lancement, `install.sh` crée ce fichier à partir de `.env.superviseur.example`, t'affiche son chemin exact et **s'arrête** : c'est normal, il faut le remplir. Ouvre-le et remplis-le (`nano /home/deployer/superviseur-seo/.env.superviseur`, enregistre avec Ctrl+O puis Entrée, quitte avec Ctrl+X). Pour un autre emplacement, définis la variable `SUP_ENV_FILE` (à redéfinir pour chaque commande suivante). Dans la suite, « ton fichier de réglages » désigne ce fichier.

| Variable | Rôle | Valeur à mettre |
|---|---|---|
| `MC_SEO_SUPERVISOR_ENABLED` | Interrupteur général | `1` (actif, défaut) ; `0` pour installer sans activer |
| `DASHBOARD_URL` | Adresse du dashboard | L'adresse **publique**, avec `https://` et sans `/` final |
| `AGENT_TOKEN` | Jeton de l'API de l'agent | La même valeur que dans le `.env` du dashboard (voir ci-dessous) |
| `INGEST_TOKEN` | Jeton de relève des demandes (le relais actuel l'exige) | Idem ; ne le laisse pas vide |
| `GH_TOKEN` | Accès GitHub | Le jeton de l'étape 4 |
| `CLAUDE_CODE_OAUTH_TOKEN` ou `ANTHROPIC_API_KEY` | Connexion de Claude | Voir l'étape 5 (un seul des deux) |
| `MC_CLAUDE_MAX_PARALLEL` | Sous-agents Claude en même temps | 2 par défaut |
| `MC_CLAUDE_MAX_BUDGET_USD` | Plafond de dépense par run | 5 par défaut |
| `MC_CLAUDE_MAX_MINUTES`, `MC_SEO_MAX_MINUTES` | Durée maximale d'un run, d'une analyse SEO | 45 et 30 |
| `MC_CLAUDE_MODEL` | Modèle de Claude | Vide = le défaut du relais |
| `MC_TRUSTED_AUTHORS` | Auteurs d'issues acceptés | Vide = le compte GitHub du jeton |
| `SUP_CPUS`, `SUP_MEM`, `SUP_PIDS` | Plafonds du conteneur | 3, `6g`, 1024 |
| `CLAUDE_CODE_VERSION`, `INSTALL_CHROMIUM` | Version de Claude Code, Chromium | Voir étapes 9 et 12 |

`AGENT_TOKEN` et `INGEST_TOKEN` existent déjà dans le `.env` du dashboard (à la racine du dépôt sur le VPS). Pour les retrouver **sans les afficher à l'écran**, ajoute-les directement à ton fichier (la dernière ligne d'un nom l'emporte, tu peux ensuite supprimer à la main les lignes vides en double) :

```bash
grep '^AGENT_TOKEN=' ../../.env >> /home/deployer/superviseur-seo/.env.superviseur
grep '^INGEST_TOKEN=' ../../.env >> /home/deployer/superviseur-seo/.env.superviseur
```

Si tu préfères les voir pour les recopier : `grep ^AGENT_TOKEN= ../../.env`. **Ne partage jamais cette sortie** (ni dans un chat, ni dans une capture d'écran).

Maintenant que le fichier est rempli, fais un essai à blanc : le script **affiche** ce qu'il ferait, sans rien modifier.

```bash
./install.sh --dry-run
```

Si les lignes te semblent normales, installe pour de bon (la construction de l'image prend quelques minutes) :

```bash
./install.sh
```

Le script contrôle tes réglages (il avertit, `AVERT`, si `INGEST_TOKEN` est vide), prépare un dossier de construction **sans aucun secret**, construit l'image, **coupe l'ancien relais OpenClaw s'il existe** (étape 8), puis démarre le conteneur et attend qu'il soit « healthy » (en bonne santé, 120 secondes au plus). Le superviseur est **actif** (`MC_SEO_SUPERVISOR_ENABLED=1`, valeur par défaut).

Pour installer **sans activer** et sans toucher à l'ancien relais (essai sans risque) :

```bash
./install.sh --garder-ancien-relais
```

Cette option écrit `MC_SEO_SUPERVISOR_ENABLED=0` dans ton fichier de réglages : le conteneur tourne mais ne lance aucune tâche. Pour l'activer ensuite, passe la valeur à `1` dans ton fichier de réglages et relance `./install.sh` (sans l'option) : il coupera alors l'ancien relais.

Autre option du script : `./install.sh --aide` (liste des options).

## 7. Vérification et premier run de test

```bash
./verifier.sh
```

Le script contrôle le conteneur vu de l'extérieur, puis les vérifications faites à l'intérieur (outils, connexions, isolation). Chaque ligne commence par :

| Début de ligne | Sens | Que faire |
|---|---|---|
| `OK` | Contrôle réussi | Rien |
| `AVERT` | À lire, non bloquant | Comprendre, corriger si possible (ex. branche non protégée) |
| `ECHEC` | Bloquant | Corriger avant de laisser travailler le superviseur |

La dernière ligne résume : « N échec(s), M avertissement(s) ». Le code de sortie n'est non nul que s'il y a au moins un `ECHEC`.

Erreurs courantes :

| Symptôme | Remède |
|---|---|
| `GH_TOKEN absent` ou `gh n'arrive pas à s'authentifier` | Jeton absent, expiré ou mal copié : en recréer un (étape 4), le coller dans ton fichier de réglages, relancer `./install.sh` |
| `le jeton ne voit aucun dépôt` | Dépôts non cochés dans « Only select repositories » |
| `AVERT ... le droit ADMIN` | Retirer la permission « Administration » du jeton |
| `AVERT ... branche ... NON protégée` | Ajouter la règle de protection (étape 4) |
| `Claude n'est pas authentifié` | Renseigner `CLAUDE_CODE_OAUTH_TOKEN` ou `ANTHROPIC_API_KEY` (étape 5), puis `./install.sh` |
| `dashboard injoignable` | `DASHBOARD_URL` mal écrite ; tester dans un navigateur |
| `AGENT_TOKEN refusé (HTTP 401/403)` | Valeur différente de celle du dashboard : la recopier |
| `variables de production présentes` | Retirer ces lignes de ton fichier de réglages |
| `le sous-réseau ... chevauche` (pendant `install.sh`) | Changer `SUP_SUBNET` (ex. `172.29.78.0/24`) |
| `santé : unhealthy` ou « pas healthy après 120 s » | Lire les journaux (ci-dessous) |
| `AVERT ... le SSH de l'hôte répond` | Attendu sans pare-feu : voir « Durcissement facultatif » |
| `AVERT INGEST_TOKEN vide` | Le relais actuel exige ce jeton : le recopier depuis le `.env` du dashboard dans ton fichier de réglages (voir étape 6), puis `./install.sh` |
| `ECHEC ... deux relais actifs` | Le conteneur est actif et l'ancienne ligne `run-job.sh claude` n'est pas en commentaire : la désactiver avec `EDITOR=nano crontab -e` (mettre `#superviseur-seo# ` devant), ou relancer `./install.sh` |

Journaux :

```bash
docker logs --tail 50 superviseur-seo
```

```bash
docker exec superviseur-seo tail -n 50 /work/logs/claude.log
```

**Premier run de test** : voir l'étape 8, point 4.

## 8. Migration depuis le relais OpenClaw

Aujourd'hui, l'agent Claude tourne dans le conteneur OpenClaw, lancé chaque minute par une tâche planifiée du VPS (`deploy/run-job.sh claude`, dans la « crontab » de l'utilisateur). **Un seul relais est actif à la fois, jamais deux.** C'est `./install.sh` qui garantit cela, dans cet ordre.

**Avant tout** : installe seulement après le premier déploiement de la production qui contient ce lot. Ce déploiement apporte la modification de `deploy/deploy.sh` qui ne remet plus la ligne de l'ancien relais tant que le superviseur est actif (si le fichier `~/superviseur-seo/.env.superviseur` existe et que `MC_SEO_SUPERVISOR_ENABLED` n'y vaut pas `0` ; l'absence de la variable compte comme actif). Sans cela, l'ancienne version de `deploy.sh` pourrait remettre la ligne.

### 1. Ce que fait `./install.sh` automatiquement

Après la construction de l'image et **avant** de démarrer le conteneur :

1. il cherche l'ancien relais dans la crontab de l'utilisateur qui lance le script (une ligne non commentée contenant `run-job.sh claude`) ;
2. s'il la trouve, il **sauvegarde la crontab** dans `~/superviseur-seo/sauvegardes/crontab-AAAAMMJJ-HHMM` (droits 600) ;
3. il **met la ligne en commentaire** en la préfixant de `#superviseur-seo# ` ;
4. il **attend** qu'un run éventuel de l'ancien relais se termine (verrou `/tmp/mission-control-claude.lock`), 5 minutes au plus (réglable en secondes avec la variable `SUP_ATTENTE_ANCIEN_RELAIS`) ;
5. si le délai est dépassé : il **remet la crontab d'origine telle quelle**, **ne démarre pas** le conteneur et s'arrête avec un message. Relance-le plus tard ;
6. sinon, il démarre le conteneur, **actif**.

Il ne touche **jamais** aux autres lignes du cron (collecte GitHub, relais WhatsApp, sauvegarde). Pour voir tout cela sans rien faire : `./install.sh --dry-run`.

### 2. Contrôler la crontab

```bash
crontab -l | grep run-job.sh
```

La ligne `claude` doit apparaître précédée de `#superviseur-seo#`, ou ne pas apparaître du tout. Pour éditer à la main si besoin :

```bash
EDITOR=nano crontab -e
```

(Enregistre avec Ctrl+O puis Entrée, quitte avec Ctrl+X.)

### 3. Vérifier

```bash
./verifier.sh
```

Si le conteneur est actif et qu'une ligne `run-job.sh claude` non commentée existe encore, le script affiche un `ECHEC` (deux relais actifs).

### 4. Run de test

Crée une issue sur un **dépôt de TEST** (pas un vrai site), confie-la à Claude depuis le dashboard, puis vérifie qu'une PR apparaît et que le journal ne montre pas d'erreur :

```bash
docker exec superviseur-seo tail -n 50 /work/logs/claude.log
```

### 5. Retour arrière

Pour revenir à l'ancien relais et retirer le conteneur :

```bash
./desinstaller.sh --retour-ancien-relais
```

Après le retrait du conteneur, le script réactive l'ancien relais : il retire le préfixe `#superviseur-seo# ` ou, à défaut, relit la dernière sauvegarde `crontab-*`. Cette option fonctionne aussi seule, même si le conteneur est déjà retiré. **Sans cette option**, une désinstallation laisse l'ancien relais désactivé, et le script le dit en toutes lettres.

Pour garder le conteneur mais **inactif** : passe `MC_SEO_SUPERVISOR_ENABLED=0` dans ton fichier de réglages, lance `./install.sh`, puis réactive la ligne avec `EDITOR=nano crontab -e` en retirant `#superviseur-seo# ` devant `run-job.sh claude`.

### 6. Essayer d'abord sans risque

```bash
./install.sh --garder-ancien-relais
```

Le conteneur est installé **inactif** (`MC_SEO_SUPERVISOR_ENABLED=0`) et la crontab n'est pas touchée : l'ancien relais continue de travailler. Quand tu es prêt, passe la valeur à `1` dans ton fichier de réglages et relance `./install.sh` : il coupera alors l'ancien relais comme décrit au point 1.

### Arrêt propre

`docker stop` envoie le signal SIGTERM au relais en cours, qui rapporte « Relais interrompu » dans le dashboard. Il attend jusqu'à 50 secondes (le délai d'arrêt du conteneur est de 60 secondes).

## 9. Mise à jour

| Je veux... | Commandes |
|---|---|
| Prendre en compte un nouveau déploiement du dépôt (scripts du relais mis à jour) | `./install.sh` : reconstruit l'image avec les scripts à jour, **sans perdre les volumes** (il crée aussi le volume `superviseur-seo-etat` s'il manque : à lancer avant `./verifier.sh` sur un conteneur installé avant le lot 7c) |
| Changer la version de Claude Code | Modifier `CLAUDE_CODE_VERSION` dans ton fichier de réglages, puis `./install.sh --reconstruire` |
| Renouveler un jeton (GitHub, Claude, dashboard) | Remplacer la valeur dans ton fichier de réglages, puis `./install.sh` |
| Revenir à la version précédente de Claude Code | Remettre l'ancienne valeur de `CLAUDE_CODE_VERSION`, puis `./install.sh --reconstruire` |

À savoir : `--reconstruire` refait l'image de zéro (plus long, mais récupère aussi les mises à jour de Node et de gh). Tes volumes (connexion Claude, clones, journaux) sont conservés. Ton fichier de réglages, situé hors du dépôt, n'est pas touché par un déploiement de la production.

## 10. Sauvegarde et restauration

```bash
./sauvegarder.sh
```

Le script crée un dossier daté `superviseur-seo-AAAAMMJJ-HHMMSS/` contenant une archive `.tar.gz` par volume : **`claude-state`** (la connexion à Claude), **`journaux`** et **`etat`** (verrous, fiches de PR avec leurs compteurs de tentatives, résultats d'intégration : petit). Avec `--avec-worktrees`, les clones de travail sont ajoutés (gros, et refaisables). Le cache git et le cache npm ne sont jamais sauvegardés ; `.env.superviseur` non plus.

- **Cette archive est sensible** : elle contient la connexion à Claude. Droits restreints (le script les applique), jamais dans un dépôt, jamais envoyée par messagerie.
- **Rotation** : les 7 plus récentes sont gardées ; change avec `--garder 3`. Aperçu sans rien écrire : `./sauvegarder.sh --dry-run`.
- Sans `--destination`, la sauvegarde va dans `/home/deployer/superviseur-seo/sauvegardes/` (hors du dépôt, donc épargnée par les déploiements de la production). Copie de temps en temps une archive ailleurs que sur le VPS (rappel : elle est sensible).

**Restaurer un volume** (cas rare ; prudence, car cela remplace le contenu). Le principe : arrêter le conteneur, vider le volume visé, y déballer l'archive avec un conteneur éphémère, redémarrer. Exemple pour `claude-state` (remplace `DATE` par le nom du dossier de sauvegarde) :

```bash
cd /home/deployer/mission-control/deploy/superviseur
docker stop superviseur-seo
docker run --rm --network none -u 1000:1000 -v superviseur-seo-claude-state:/dest \
  -v /home/deployer/superviseur-seo/sauvegardes/DATE:/sauvegarde:ro --entrypoint sh superviseur-seo:local \
  -c 'rm -rf /dest/* /dest/.[!.]* 2>/dev/null; tar -xzf /sauvegarde/claude-state.tar.gz -C /dest'
./install.sh
```

Relis la commande avant de l'exécuter : `superviseur-seo-claude-state` doit être le **seul** volume cité, et l'image `superviseur-seo:local` (ou la valeur de `SUP_IMAGE`) doit exister. Même démarche pour `journaux` avec `superviseur-seo-journaux` et `journaux.tar.gz`.

## 11. Désinstallation

```bash
./desinstaller.sh
```

Par défaut : retire le conteneur et le réseau dédié, et **conserve les volumes** (une réinstallation retrouve ta connexion Claude et les caches). Options :

| Option | Effet |
|---|---|
| `--dry-run` | Affiche ce qui serait fait, sans rien modifier |
| `--supprimer-image` | Retire aussi l'image Docker |
| `--purger` | Supprime aussi les 6 volumes (**définitif** : connexion Claude, clones, journaux, état du relais). Une sauvegarde est proposée d'abord, puis il faut taper `PURGER` |
| `--oui` | Pas de question de confirmation (et sauvegarde sans demander) |
| `--sans-sauvegarde` | Avec `--purger`, ne propose pas de sauvegarde |
| `--retour-ancien-relais` | Après le retrait du conteneur, réactive l'ancien relais OpenClaw (voir l'étape 8). Utilisable seul |

Exemple complet, avec aperçu d'abord :

```bash
./desinstaller.sh --purger --supprimer-image --dry-run
```

```bash
./desinstaller.sh --purger --supprimer-image
```

**Jamais supprimés** par ces scripts : ton fichier `.env.superviseur` (dans `/home/deployer/superviseur-seo/`, avec tes sauvegardes : supprime-les toi-même si tu le souhaites) et **toute la production** (le script refuse de toucher à une ressource qui ne commence pas par `superviseur-seo`). Sans `--retour-ancien-relais`, l'ancien relais reste désactivé et le script te le signale : à toi de le réactiver (étape 8, point 5). Pense aussi à révoquer le jeton GitHub sur github.com.

## 12. Pour aller plus loin

- **Journaux** : `docker logs superviseur-seo` (démarrage, planificateur) ; dans le volume `journaux`, `/work/logs/claude.log` (relais), `/work/logs/pr-follow.log` (suivi des PR) et `/work/logs/integrate.log` (intégration des PR vertes). Chaque fichier est tronqué automatiquement au-delà de 5 Mo.
- **Ressources** : `SUP_CPUS`, `SUP_MEM`, `SUP_PIDS` dans ton fichier de réglages, puis `./install.sh`. Laisse de la marge à la production (`free -h`).
- **Voir un site en cours de test depuis ton PC** : les ports `4100` à `4199` du conteneur sont publiés **uniquement** sur `127.0.0.1` du VPS. Pour les voir, ouvre un tunnel SSH depuis ton PC (exemple, à adapter au port voulu) :

  ```bash
  ssh -N -L 4100:127.0.0.1:4100 CGCI
  ```

  Puis ouvre `http://localhost:4100` dans ton navigateur. Ctrl+C ferme le tunnel.
- **Chromium (tests de fumée des sites)** : dans ton fichier de réglages, `INSTALL_CHROMIUM=1`, puis `./install.sh --reconstruire` (image plus lourde d'environ 400 Mo).
- **Contrôle du fichier Compose avant de modifier ce dossier** : `bash controle-statique.sh` (lecture seule, aucun Docker).
- **Comprendre le fonctionnement des runs** : `docs/ARCHITECTURE.md`, section « Claude sur les dépôts ».

## Questions ouvertes pour le superviseur du projet

1. **(Traité aux lots 4 et 7c, conservé pour mémoire)** Relais du lot 4 : parallélisme réel (`MC_CLAUDE_MAX_PARALLEL` n'a d'effet qu'avec lui), suivi des PR (`scripts/relay/pr-follow.mjs`, absent tant qu'il n'est pas livré : la tâche est alors ignorée), jetons dont il a besoin (`INGEST_TOKEN` reste-t-il nécessaire ?), et **filtrage de l'environnement** de Claude (liste blanche) à confirmer avec le nouveau relais.
2. **`deploy/deploy.sh` efface `deploy/`** (ligne 15, `rm -rf ... deploy`) : traité dans ce lot en plaçant le fichier de secrets et les sauvegardes hors du dépôt (`/home/deployer/superviseur-seo/`, variables `SUP_ENV_FILE` et `SUP_BACKUP_DIR`). Rien à faire, sauf pour un autre emplacement.
3. **Pare-feu** : confirmer la règle `INPUT` proposée (la chaîne `DOCKER-USER` ne protège pas l'hôte lui-même) et décider si on l'automatise.
4. **Ordre de déploiement** : confirmer que le déploiement de la production qui contient ce lot (dont la modification de `deploy/deploy.sh` sur la ligne cron `run-job.sh claude`) passe **avant** l'installation.
