# Installer le superviseur SEO (conteneur cloisonné)

> **À lire d'abord.** Ce document décrit une installation **à faire plus tard**, par toi, sur le VPS « CGCI ». **Rien n'a été exécuté sur le VPS** pour l'écrire. Tu peux le suivre pas à pas : chaque commande est à copier-coller dans un terminal connecté au VPS, sauf mention contraire. Une commande « sur ton PC » se tape sur ton ordinateur, pas sur le VPS.
>
> **Ordre à respecter** : l'installation ne peut se faire qu'**après** la fusion de cette version du superviseur sur `master` **et** le déploiement automatique qui suit. Avant cela, le dossier `deploy/superviseur/` n'existe pas sur le VPS. Installe seulement après le premier déploiement qui contient ce lot : sinon l'ancienne version de `deploy/deploy.sh` pourrait remettre en route l'ancien relais OpenClaw.
>
> **Le superviseur est actif dès l'installation** (sauf si tu demandes l'inverse, voir l'étape 8). Pour qu'il n'y ait **jamais deux relais actifs**, `./install.sh` désactive tout seul l'ancien relais OpenClaw avant de démarrer le conteneur. Lis l'étape 8 avant de lancer l'installation.
>
> **Autopilote (fusion automatique).** Ce document couvre aussi la mise en service de l'autopilote SEO, qui fusionne **tout seul** les pull requests, mais seulement après une CI verte et une vérification par un second agent. Cette fusion est faite par le **dashboard**, jamais par le conteneur. L'autopilote reste **éteint** tant que tu n'as pas posé la variable `MC_SEO_AUTONOMY_ENABLED` (étape 13), qui se pose **en dernier**. Le fonctionnement des deux modes d'authentification de Claude (clé API puis abonnement) est expliqué dans `docs/superviseur/authentification.md`.

## Parcours en bref

Si tu n'es pas développeur, suis les étapes **dans cet ordre**. Les lettres (a) à (j) se retrouvent dans les titres des étapes détaillées plus bas (les étapes 5 et 6 portent les lettres (a), (d), (e) et (f), l'étape 4 les lettres (b) et (c), l'étape 7 la lettre (g)). Chaque ligne renvoie à l'étape détaillée.

| # | Ce que tu fais | Où | Étape |
|---|---|---|---|
| a | Créer une clé API Anthropic dédiée | Navigateur (console Anthropic) | 5 |
| b | Créer le jeton GitHub du conteneur **et** le jeton de fusion du dashboard | Navigateur (GitHub) | 4 |
| c | Poser la protection de branche sur chaque dépôt de site, en commençant par un site de test | Navigateur (GitHub) | 4 |
| d | Préparer le jeton d'abonnement (`claude setup-token`), **avant le 16/11/2026** | Ton PC | 5 |
| e | Saisir les secrets sans les afficher (`saisir-secret.sh`) | VPS | 6 |
| f | Installer le conteneur (`./install.sh`) | VPS | 6 |
| g | Vérifier (`./verifier.sh`) | VPS | 7 |
| h | Poser `MC_SERVE_PR_REVIEW=1`, puis `MC_SEO_AUTONOMY_ENABLED=1` **en dernier**, et redémarrer le dashboard | VPS | 13 |
| i | Le 16/11/2026 : poser `MC_CLAUDE_SUBSCRIPTION_READY=1` après avoir saisi et **testé** le jeton d'abonnement | VPS | 14 |
| j | Savoir tout arrêter en cas de doute (coupe-circuit) | VPS | 15 |

La liste de toutes les variables (nom, où la poser, obligatoire ou non) est à l'étape 16.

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
- Il parle à GitHub avec **un jeton à droits minimaux** (`GH_TOKEN`) que tu crées à l'étape 4. Ce jeton ne sert qu'à pousser des branches `claude/...`, à lire, créer et commenter les issues confiées à Claude, et à ouvrir des pull requests.
- **Il ne fusionne pas.** La fusion automatique, si tu l'actives, est faite par le **dashboard**, avec un **autre** jeton (`GITHUB_MERGE_TOKEN`, étape 4) qui n'entre jamais dans le conteneur.
- Ce qu'il contient : Node 24, git, gh, Claude Code (version fixée, pas de mise à jour surprise), les outils de compilation pour les sites, et Chromium si tu le demandes (étape 12).
- Il est **actif dès l'installation** : le planificateur lance le relais chaque minute. Pour l'essayer sans risque, `./install.sh --garder-ancien-relais` l'installe **inactif**, sans toucher à l'ancien relais (étape 8).
- **Comportement par défaut : actif.** L'état inactif (`MC_SEO_SUPERVISOR_ENABLED=0`) ne s'obtient qu'avec `./install.sh --garder-ancien-relais`. Si le superviseur doit être actif, `./install.sh` refuse (avant de couper l'ancien relais) un `INGEST_TOKEN` vide ou l'absence totale d'authentification Claude (il faut **au moins un** des deux : `ANTHROPIC_API_KEY` ou `CLAUDE_CODE_OAUTH_TOKEN` ; il avertit s'il en manque un) ; et si le démarrage ou l'état « healthy » échoue après la coupure, il remet automatiquement l'ancien relais dans la crontab.
- **Garde-fou de `deploy/deploy.sh`** : il ne retire la ligne `run-job.sh claude` de la crontab que si le fichier de réglages existe, que `MC_SEO_SUPERVISOR_ENABLED` n'est pas à 0/false/no/non/off **et** que le conteneur `superviseur-seo` existe. Sinon l'ancienne ligne est conservée (ou remise). Quand le superviseur est actif, la ligne est écrite **en commentaire avec la marque `#superviseur-seo#`** (désactivation durable, et `desinstaller.sh --retour-ancien-relais` la retrouve) ; les crons `pr-follow` et `integrate` de l'hôte ne sont ni posés ni actifs (le conteneur a les siens). `deploy.sh` ne réécrit jamais la crontab s'il n'a pas pu la lire (`crontab -l` en erreur autre que « no crontab »).
- **Ordre de déploiement (à respecter)** : 1) déployer d'abord la production avec la nouvelle version de `deploy.sh` (rien ne change tant que le superviseur n'est pas installé) ; 2) ensuite seulement `./install.sh` (il refuse de couper l'ancien relais si le `deploy.sh` du VPS ne contient pas `deploy/superviseur-actif.sh`, donc s'il est ancien). Redéployer depuis une ancienne copie de `deploy.sh` après l'installation remettrait l'ancienne ligne : `./verifier.sh` signalerait « DEUX RELAIS ACTIFS ».
- **Planificateur multi-relais.** Chaque minute, le planificateur lance jusqu'à N relais (`MC_CLAUDE_MAX_PARALLEL`, défaut 2, plafond 8), chacun avec `MC_SLOT=1…N` et son verrou `claude-slot-<i>` ; le relais tient aussi son verrou interne `slot-<i>`. Il lance aussi, toutes les `SUP_INTEGRATE_MINUTES` minutes (défaut 10), l'étape d'intégration des PR vertes (`MC_INTEGRATION_ENABLED=0` la coupe). Détail : `docs/superviseur/relais.md` §§ 2 et 8bis.
- **Jetons par tâche** (le conteneur retire les autres de l'environnement de chaque tâche) : `claude` → `INGEST_TOKEN` ; `pr-follow` → `AGENT_TOKEN` (+ `INGEST_TOKEN` facultatif) ; `integrate` → `INGEST_TOKEN` (facultatif) ; les deux secrets Claude (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`) → seulement le wrapper `CLAUDE_CMD`, qui n'en expose **qu'un** à Claude à chaque run (voir `docs/superviseur/authentification.md`). `GH_TOKEN` reste visible de toutes les tâches.
- Il ne doit **jamais** y avoir deux relais actifs : `./install.sh` coupe l'ancien relais OpenClaw avant de démarrer le conteneur, et `./verifier.sh` signale un échec si les deux tournent.

## 2. Ce que le conteneur ne fait JAMAIS (et qui fusionne)

> **Jamais, pour le conteneur « superviseur-seo » (garanti par le conteneur et par la protection de branche, étape 4) :**
> - **fusionner** sur la branche par défaut (`master`/`main`) : il pousse des branches `claude/...` et ouvre des PR, c'est tout. Il n'a jamais le jeton de fusion ;
> - **déployer** quoi que ce soit ;
> - **accéder aux données de production** : pas de socket Docker, pas de volume de production, pas la base SQLite du dashboard, pas Umami ni PostgreSQL, pas le réseau interne ;
> - **publier un port ailleurs que sur `127.0.0.1`** (la machine VPS elle-même, invisible d'Internet) ;
> - **garder un secret dans l'image** : les jetons arrivent au démarrage, par `.env.superviseur`.

**Qui fusionne alors ?** Cela dépend de l'autopilote :

- **Autopilote éteint** (cas par défaut tant que tu n'as pas posé `MC_SEO_AUTONOMY_ENABLED`, étape 13) : personne ne fusionne à ta place. C'est toi qui relis et fusionnes les PR sur GitHub, comme avant. Un merge sur `master` déclenche le déploiement du site.
- **Autopilote en service** : c'est le **dashboard** (pas le conteneur) qui fusionne, avec son propre jeton `GITHUB_MERGE_TOKEN`, **uniquement** quand : la CI du site est verte, un second agent a vérifié le travail **pour le commit exact**, aucun fichier sensible n'est touché et les plafonds du jour sont respectés. Le dashboard n'exécute jamais le code des sites : le droit de fusion reste donc hors de portée du code qui tourne dans le conteneur.
- **Dans les deux cas, le déploiement du site reste fait par le workflow GitHub Actions du site**, déclenché par la fusion. Ni le conteneur ni le dashboard ne déploient quoi que ce soit eux-mêmes. L'autopilote se contente d'observer ce déploiement et peut proposer une PR de retour arrière s'il échoue.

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
| Le conteneur ne fusionne pas | il n'a pas `GITHUB_MERGE_TOKEN` (`install.sh` et le contrôle interne le refusent dans `.env.superviseur`) ; son `GH_TOKEN` n'a que Contents, Issues et Pull requests ; le relais ne pousse que `claude/...` | ECHEC si `GITHUB_MERGE_TOKEN` (ou une autre variable du dashboard) est présent dans le conteneur |
| Protection de la branche par défaut de chaque site | **côté GitHub** : pull request obligatoire, contrôles requis, administrateurs inclus, aucun contournement, poussées forcées interdites (étape 4) | ECHEC si la branche n'est pas protégée ou n'a aucun contrôle requis ; AVERT si le détail n'est pas lisible (normal, voir étape 7) |
| Jamais deux relais actifs (l'ancien OpenClaw et le nouveau) | `install.sh` met en commentaire la ligne `run-job.sh claude` de la crontab avant de démarrer le conteneur, après en avoir fait une sauvegarde ; `deploy/deploy.sh` ne la remet pas tant que le superviseur est actif | ECHEC « deux relais actifs » si le conteneur est actif et que la ligne n'est pas en commentaire |

### Limites résiduelles, en toute honnêteté

Ce cloisonnement protège la production. Il ne rend **pas** le conteneur étanche pour autant :

- **(a) Le code des sites tourne dans ce conteneur.** C'est le but (`npm install`, `npm test`, `node`...). Un site malveillant ou piégé pourrait donc **lire les variables d'environnement du conteneur**, dont `GH_TOKEN` (même utilisateur, lisible via `/proc`), et aussi les deux fichiers de session des secrets Claude (`~/.claude-env-api` et `~/.claude-env-abonnement`), pas seulement celui du mode en cours. Réponse : un jeton GitHub **à droits minimaux, limité aux dépôts des sites, à durée courte**, plus la protection de branche (étape 4) qui exige une PR et une CI verte. Le droit de **fusionner** n'est volontairement **pas** dans le conteneur (`GITHUB_MERGE_TOKEN` reste chez le dashboard) : un `GH_TOKEN` volé permettrait au pire d'ouvrir des PR, qui devraient encore passer la CI et la vérification du second agent. `AGENT_TOKEN` et `INGEST_TOKEN` du dashboard sont exposés de la même façon : surveille l'activité du dashboard et renouvelle-les en cas de doute.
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
| Un compte sur la console Anthropic (clé API) **et** un abonnement Claude (jeton d'abonnement, à prévoir avant le 16/11/2026) | -- |
| Ton accès SSH habituel au VPS | `ssh CGCI` depuis ton PC |
| Le dossier du dépôt sur le VPS : `/home/deployer/mission-control`, qui contient `deploy/superviseur/` **après le déploiement automatique suivant la fusion de cette version** | `ls /home/deployer/mission-control/deploy/superviseur` |

Les chiffres sont des ordres de grandeur : si `free -h` indique moins de 8 Go de mémoire disponible, baisse `SUP_MEM` (étape 6).

**Piège évité d'avance.** Chaque déploiement de la production (`deploy/deploy.sh`) efface puis recopie le dossier `deploy/` du VPS. C'est pourquoi le fichier de réglages secrets (`.env.superviseur`) et les sauvegardes du superviseur vivent **hors du dépôt**, dans `/home/deployer/superviseur-seo/` : un déploiement de la production n'y touche pas.

## 4. Les jetons GitHub et la protection de branche

Il y a **deux jetons GitHub différents**, à ne **jamais** confondre ni mélanger :

| Jeton | Qui l'utilise | Où il se pose | Rôle |
|---|---|---|---|
| `GH_TOKEN` | le conteneur | `.env.superviseur` (VPS) | pousser des branches `claude/...`, créer et commenter les issues, ouvrir des PR |
| `GITHUB_MERGE_TOKEN` | le dashboard | `.env` du dashboard (VPS) | fusionner les PR, **seulement si l'autopilote est en service** |

Le dashboard a déjà un `GITHUB_TOKEN` (fermeture des PR rejetées) : il reste **distinct et inchangé**. Ne le réutilise pas pour la fusion.

Dans les deux cas, tu crées un jeton « fine-grained » (à granularité fine) sur github.com, avec ton compte :

1. Photo de profil -> **Settings** -> en bas à gauche **Developer settings** -> **Personal access tokens** -> **Fine-grained tokens** -> **Generate new token**.
2. **Resource owner** : le compte ou l'organisation qui possède les dépôts des sites. **Expiration** : **90 jours** (pas « jamais »).
3. **Repository access** : **Only select repositories**, puis coche **uniquement les dépôts des sites** (pas « All repositories »).
4. **Permissions** -> **Repository permissions**, comme indiqué ci-dessous selon le jeton.
5. **Generate token**. GitHub affiche le jeton **une seule fois**. Ne le copie ni dans un chat ni dans un e-mail : tu le colleras à l'étape 6 avec `saisir-secret.sh`, qui ne l'affiche pas.

### (b) Jeton 1 : `GH_TOKEN` (conteneur)

Nom : `superviseur-seo`. Permissions, uniquement :
- **Contents** : Read and write ;
- **Issues** : Read and write ;
- **Pull requests** : Read and write ;
- **Metadata** : Read-only (cochée d'office).

Ne coche **rien d'autre** : ni Administration, ni Workflows, ni Actions, ni Checks, ni Secrets. Pourquoi **Issues** : une demande « Nouvelle issue » du dashboard, une mission du superviseur ou de l'autopilote arrive sans issue, et le relais la crée lui-même (`gh issue create`) ; il lit aussi l'issue d'une demande existante et la commente quand Claude n'a rien modifié. Sans ce droit, le run échoue tout de suite avec « création de l'issue : GraphQL: Resource not accessible by personal access token (createIssue) ».

### (b) Jeton 2 : `GITHUB_MERGE_TOKEN` (dashboard)

Nom : `mission-control-fusion`. Dépôts : les mêmes dépôts de sites (et eux seuls). Permissions, uniquement :
- **Contents** : Read and write ;
- **Pull requests** : Read and write ;
- **Actions** : Read-only ;
- **Checks** : Read-only ;
- **Commit statuses** : Read-only ;
- **Metadata** : Read-only (cochée d'office).

Ne coche **ni Administration, ni Workflows, ni Secrets**. Pourquoi ces droits : le dashboard lit l'état de la CI (Actions, Checks, Commit statuses), puis fusionne la PR (Contents, Pull requests).

> Un jeton fine-grained ne couvre qu'**un seul propriétaire** (un compte ou une organisation). Si tes sites sont répartis sur plusieurs propriétaires, le dashboard ne pourra fusionner que ceux du propriétaire du jeton : à vérifier avant de lancer.

**Renouvellement des deux jetons** : note leur date d'expiration (90 jours) dans ton agenda. Quelques jours avant, crée un nouveau jeton avec les mêmes réglages, remplace-le avec `saisir-secret.sh` (étape 6), relance `./install.sh` pour `GH_TOKEN` ou redémarre le dashboard pour `GITHUB_MERGE_TOKEN` (étape 13), puis supprime l'ancien jeton sur GitHub. Un jeton de fusion expiré n'est pas dangereux : l'autopilote ne fusionne plus et te le signale (« jeton de fusion absent »).

### (c) La protection de branche (obligatoire avant de mettre l'autopilote en service)

La protection de branche est la **barrière** que respecte la fusion automatique : sans contrôles requis, l'autopilote ne fusionne **rien** (la PR reste « prête à fusionner » et c'est toi qui décides). **Commence par un site de test**, vérifie que tout se passe bien, puis reprends les mêmes réglages pour chaque vrai site.

Sur GitHub, dans le dépôt : **Settings** -> **Branches** -> **Add branch protection rule** (ou « Add classic branch protection rule »). Remplis ainsi :

| Case ou champ | Réglage |
|---|---|
| **Branch name pattern** | le nom de la branche par défaut (`master` ou `main`) |
| **Require a pull request before merging** | **cochée** |
| -- Require approvals | **non cochée** : personne ne pourrait approuver (l'autopilote fusionne ses propres PR, et la vérification est faite par un second agent) |
| -- Allow specified actors to bypass required pull requests | **non cochée**, aucune liste de contournement |
| **Require status checks to pass before merging** | **cochée** |
| -- Status checks that are required | **ajoute le ou les jobs de CI du site** (zone de recherche ; un job n'apparaît dans la liste que s'il a tourné récemment : lance la CI une fois avant) |
| -- Require branches to be up to date before merging | **non cochée** (l'autopilote ne fait qu'une fusion à la fois par dépôt ; le contrôle après mise en ligne et le retour arrière couvrent le reste) |
| **Do not allow bypassing the above settings** (aussi appelée « Include administrators ») | **cochée** : les administrateurs, toi compris, sont soumis aux mêmes règles |
| **Allow force pushes** | **non cochée** (poussées forcées interdites) |
| **Allow deletions** | **non cochée** (suppression de la branche interdite) |

Puis **Create** (ou **Save changes**).

À savoir : une fois la règle posée, **toi non plus tu ne peux plus pousser directement** sur la branche par défaut : tout passe par une PR. C'est voulu.

Si GitHub te propose des « Rulesets » à la place des règles classiques, la règle classique ci-dessus reste la variante retenue : c'est celle que `verifier.sh` sait contrôler.

Pour un dépôt dont la CI n'est pas encore en place, ne mets pas l'autopilote sur ce site : sans contrôle requis, la PR reste en « prêt à fusionner » et `verifier.sh` affiche un `ECHEC`.

## 5. Comment Claude se connecte (clé API puis abonnement)

Claude Code a besoin d'une identité pour travailler. L'autopilote utilise **deux** identités, dans cet ordre :

1. **Maintenant et jusqu'au 16/11/2026 : une clé API Anthropic** (facturation à l'usage, avec le crédit offert de 200 $ par mois qui expire le 16/11/2026) ;
2. **À partir du 16/11/2026 : ton abonnement Claude**, par un jeton longue durée.

Le **dashboard** choisit le mode pour chaque run, et le conteneur n'expose à Claude qu'**un seul** des deux secrets à la fois. Tu fournis donc **les deux** au conteneur. Tout le détail (pourquoi deux modes, plafonds, bascule) est dans `docs/superviseur/authentification.md`. Dans tous les cas, ne recopie jamais une valeur dans un message.

### (a) Créer la clé API Anthropic

1. Va sur la console Anthropic (console.anthropic.com) et connecte-toi (c'est un espace différent de l'abonnement Claude).
2. Dans **API keys** (clés API), clique **Create key**.
3. Donne-lui un nom clair : `mission-control`. Utilise une clé **dédiée** à ce projet, pas une clé que tu utilises déjà ailleurs : tu pourras la supprimer d'un clic sans rien casser d'autre.
4. Copie-la tout de suite (elle ne s'affiche qu'une fois) : elle commence par `sk-ant-...`. Tu la saisiras à l'étape 6.
5. Si la console te le permet (rubrique **Limits** ou **Billing**, selon la version), fixe une **limite de dépense mensuelle** à un montant que tu acceptes de perdre. C'est un filet de sécurité en plus du plafond de 150 $ que le dashboard applique de son côté.

Les noms exacts des menus de la console peuvent changer : si tu ne trouves pas un réglage, cherche « API keys » ou « Limits » dans la console.

### (d) Préparer le jeton d'abonnement (avant le 16/11/2026)

À faire **avant le 16/11/2026**, sans attendre le dernier jour. Sur **ton PC** (pas sur le VPS), dans un terminal où Claude Code est installé :

```bash
claude setup-token
```

Le navigateur s'ouvre, tu te connectes à ton compte Claude, et un jeton lié à ton abonnement s'affiche. **Copie-le dans un endroit sûr tout de suite** (gestionnaire de mots de passe) : il ne s'affiche qu'une fois. Ensuite :

1. Tu le saisis sur le VPS à l'étape 6, avec `./saisir-secret.sh CLAUDE_CODE_OAUTH_TOKEN` (sans l'afficher).
2. Tu relances `./install.sh` pour que le conteneur le prenne.
3. Tu le **testes** (voir l'étape 14).
4. Seulement ensuite, le jour de la bascule, tu poses `MC_CLAUDE_SUBSCRIPTION_READY=1` sur le **dashboard** (étape 14).

Le jeton d'abonnement ne remplace pas la clé API : les deux restent dans le conteneur, et le dashboard choisit lequel est utilisé pour chaque run.

**Pourquoi des fichiers de session.** Le relais lance Claude avec un environnement volontairement filtré (il ne lui transmet que quelques variables, pour ne pas lui confier les jetons du dashboard). Un secret placé dans une variable d'environnement n'arriverait donc pas jusqu'à Claude. Au démarrage, le conteneur écrit chacun des deux secrets dans **son propre petit fichier temporaire** (`~/.claude-env-api` et `~/.claude-env-abonnement`, en mémoire, effacés à chaque redémarrage, jamais dans un volume ni dans l'image). Le script `claude-wrapper.sh` lit **un seul** de ces fichiers, celui du mode choisi par le dashboard (variable `MC_CLAUDE_AUTH`, valeur `API` ou `SUBSCRIPTION`). Le processus Claude lancé par ce script ne reçoit donc jamais les deux ensemble.

**À savoir, honnêtement.** Les deux fichiers de session restent **lisibles par tout programme qui tourne dans le conteneur**, y compris le code des sites testés (même utilisateur). Seul le processus Claude n'en reçoit qu'un. Ce n'est pas une étanchéité : voir « Limites résiduelles », point (a). Limiter ce que l'agent vérificateur peut lire (outils en lecture seule, pas de lecture de `~/.claude-env-*`) est traité **côté relais**. Et la variable `MC_CLAUDE_AUTH` n'est transmise au wrapper que par le **relais à jour** : tant que l'ancien relais tourne, elle est absente et le wrapper refuse de choisir quand les deux secrets sont présents.

### Autre méthode (dépannage)

**Connexion interactive** : tu laisses les deux secrets vides, puis `docker exec -it superviseur-seo claude` et, dans Claude, la commande `/login`. La connexion est conservée dans le volume `claude-state`. C'est un dépannage seulement : le dashboard ne peut alors pas piloter le mode, et `install.sh` refuse de couper l'ancien relais sans aucun des deux secrets.

## 6. Installation

Connecte-toi au VPS, puis place-toi dans le dossier du superviseur :

```bash
ssh CGCI
cd /home/deployer/mission-control/deploy/superviseur
```

Rends les scripts exécutables (le déploiement ne le fait que pour `deploy/*.sh`, pas pour ce sous-dossier) :

```bash
chmod +x install.sh verifier.sh sauvegarder.sh desinstaller.sh saisir-secret.sh
```

Crée ton fichier de réglages. Il se place **hors du dépôt** (`/home/deployer/superviseur-seo/.env.superviseur`, dossier en droits 700, fichier en 600) ; le script le fait pour toi :

```bash
./install.sh
```

Au premier lancement, `install.sh` crée ce fichier à partir de `.env.superviseur.example`, t'affiche son chemin exact et **s'arrête** : c'est normal, il faut le remplir. Pour un autre emplacement, définis la variable `SUP_ENV_FILE` (à redéfinir pour chaque commande suivante). Dans la suite, « ton fichier de réglages » désigne ce fichier.

### (e) Saisir les secrets sans les afficher

Les secrets (jetons, clé API) se saisissent avec le script `saisir-secret.sh`. Il demande la valeur par une **saisie masquée** (rien ne s'affiche à l'écran, rien dans l'historique du terminal), te la fait **ressaisir une seconde fois** pour confirmer, puis l'écrit dans le bon fichier. Règles d'or :

- **jamais** dans un chat, un e-mail ou une capture d'écran ;
- **jamais** en argument d'une commande (pas de `./commande MON_SECRET`) : le script refuse d'ailleurs ce mode et ne prend que le **nom** de la variable ;
- pour coller dans le terminal, clic droit ou Ctrl+Maj+V selon ton terminal (rien ne s'affichera, c'est normal) ;
- la valeur ne doit contenir ni espace, ni guillemet, ni `#`, ni `$`, ni barre oblique inverse.

Dans le dossier `deploy/superviseur`, pour le **conteneur** (le script écrit dans ton fichier de réglages) :

```bash
./saisir-secret.sh GH_TOKEN
./saisir-secret.sh ANTHROPIC_API_KEY
./saisir-secret.sh CLAUDE_CODE_OAUTH_TOKEN
```

Les noms acceptés sont `GH_TOKEN`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `AGENT_TOKEN`, `INGEST_TOKEN` et `GITHUB_MERGE_TOKEN`. Pour un autre fichier que celui du conteneur, ajoute `--fichier CHEMIN` avant le nom. Voir `./saisir-secret.sh --aide`.

**Le jeton de fusion se saisit autrement : il va dans le `.env` du dashboard, jamais dans le fichier du conteneur** (`install.sh` le refuse). Il se saisit à l'étape 13, au moment de la mise en service.

Tu peux ne saisir que la clé API maintenant et le jeton d'abonnement plus tard (avant le 16/11/2026) : `install.sh` n'exige qu'**un seul** des deux, et affiche un `AVERT` pour celui qui manque. Après chaque modification du fichier du conteneur, relance `./install.sh` pour que le conteneur la prenne en compte.

`AGENT_TOKEN` et `INGEST_TOKEN` existent déjà dans le `.env` du dashboard (à la racine du dépôt sur le VPS, `/home/deployer/mission-control/.env`). Pour les copier **sans les afficher à l'écran**, ajoute-les directement à ton fichier de réglages (la dernière ligne d'un nom l'emporte, tu peux ensuite supprimer à la main les lignes vides en double) :

```bash
grep '^AGENT_TOKEN=' ../../.env >> /home/deployer/superviseur-seo/.env.superviseur
grep '^INGEST_TOKEN=' ../../.env >> /home/deployer/superviseur-seo/.env.superviseur
```

Si tu préfères les voir pour les recopier : `grep ^AGENT_TOKEN= ../../.env`. **Ne partage jamais cette sortie** (ni dans un chat, ni dans une capture d'écran).

Les réglages qui ne sont pas des secrets s'éditent avec `nano /home/deployer/superviseur-seo/.env.superviseur` (enregistre avec Ctrl+O puis Entrée, quitte avec Ctrl+X) :

| Variable | Rôle | Valeur à mettre |
|---|---|---|
| `MC_SEO_SUPERVISOR_ENABLED` | Interrupteur général | `1` (actif, défaut) ; `0` pour installer sans activer |
| `DASHBOARD_URL` | Adresse du dashboard | L'adresse **publique**, avec `https://` et sans `/` final |
| `AGENT_TOKEN` | Jeton de l'API de l'agent | La même valeur que dans le `.env` du dashboard (voir ci-dessus) |
| `INGEST_TOKEN` | Jeton de relève des demandes (le relais actuel l'exige) | Idem ; ne le laisse pas vide |
| `GH_TOKEN` | Accès GitHub (droits minimaux) | Le jeton 1 de l'étape 4 |
| `ANTHROPIC_API_KEY` | Clé API Anthropic (mode API) | La clé de l'étape 5 (a) |
| `CLAUDE_CODE_OAUTH_TOKEN` | Jeton d'abonnement (mode abonnement) | Le jeton de l'étape 5 (d) ; au moins un des deux secrets Claude est exigé, les deux sont conseillés |
| `MC_CLAUDE_MAX_PARALLEL` | Sous-agents Claude en même temps | 2 par défaut |
| `MC_CLAUDE_MAX_BUDGET_USD` | Plafond de dépense par run | 5 par défaut |
| `MC_CLAUDE_MAX_MINUTES`, `MC_SEO_MAX_MINUTES` | Durée maximale d'un run, d'une analyse SEO | 45 et 30 |
| `MC_VERIFIER_MAX_BUDGET_USD`, `MC_VERIFIER_MAX_MINUTES` | Plafonds du vérificateur (second agent qui relit un travail terminé) | 1 ($) et 10 (minutes) |
| `MC_CLAUDE_MODEL` | Modèle de Claude | Vide = le défaut du relais |
| `MC_TRUSTED_AUTHORS` | Auteurs d'issues acceptés | Vide = le compte GitHub du jeton |
| `SUP_DEPOTS_SITES` | Dépôts des sites à contrôler par `verifier.sh` | Les dépôts cochés dans `GH_TOKEN`, séparés par des espaces (ex. `moncompte/site-a moncompte/site-b`). Conseillé : un jeton à granularité fine voit aussi tous les dépôts **publics** du compte, que `verifier.sh` contrôlerait sinon |
| `SUP_CPUS`, `SUP_MEM`, `SUP_PIDS` | Plafonds du conteneur | 3, `6g`, 1024 ; sur un VPS de 8 Go, `2`, `3g` et un seul agent (`MC_CLAUDE_MAX_PARALLEL=1`) |
| `CLAUDE_CODE_VERSION`, `INSTALL_CHROMIUM` | Version de Claude Code, Chromium | Voir étapes 9 et 12 |

**N'écris dans ce fichier aucune variable du dashboard** : ni `GITHUB_MERGE_TOKEN`, ni `MC_SEO_AUTONOMY_ENABLED`, ni `MC_SEO_AUTONOMY_MERGE_ENABLED`, ni `MC_CLAUDE_SUBSCRIPTION_READY`. `install.sh` les refuse et `verifier.sh` échoue s'il les trouve.

### (f) Installer le conteneur

Maintenant que le fichier est rempli, fais un essai à blanc : le script **affiche** ce qu'il ferait, sans rien modifier.

```bash
./install.sh --dry-run
```

Si les lignes te semblent normales, installe pour de bon (la construction de l'image prend quelques minutes) :

```bash
./install.sh
```

Le script contrôle tes réglages (il avertit, `AVERT`, si `INGEST_TOKEN` est vide, si la clé API manque ou si le jeton d'abonnement manque), prépare un dossier de construction **sans aucun secret**, construit l'image, **coupe l'ancien relais OpenClaw s'il existe** (étape 8), puis démarre le conteneur et attend qu'il soit « healthy » (en bonne santé, 120 secondes au plus). Le superviseur est **actif** (`MC_SEO_SUPERVISOR_ENABLED=1`, valeur par défaut). L'autopilote, lui, **reste éteint** : il se met en service à l'étape 13.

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
| `AVERT` | À lire, non bloquant | Comprendre, corriger si possible (ex. secret Claude manquant) |
| `ECHEC` | Bloquant | Corriger avant de laisser travailler le superviseur |

La dernière ligne résume : « N échec(s), M avertissement(s) ». Le code de sortie n'est non nul que s'il y a au moins un `ECHEC`.

### (g) Que doivent dire les lignes sur les protections et les secrets

Un jeton à granularité fine voit aussi tous les dépôts **publics** de ton compte (en lecture seule), et l'API de GitHub indique les droits de ton **compte** sur chaque dépôt (dont « admin »), pas ceux du jeton. Renseigne donc `SUP_DEPOTS_SITES` (étape 6) : `verifier.sh` ne contrôle alors que ces dépôts, échoue si l'un d'eux n'est pas coché dans le jeton, et avertit si le jeton voit un dépôt **privé** qui n'est pas un site (à décocher). Les droits du jeton lui-même (Contents et Pull requests seulement) se contrôlent sur la page du jeton, sur GitHub.

Pour **chaque dépôt de site** (ou, sans `SUP_DEPOTS_SITES`, chaque dépôt vu par `GH_TOKEN`), tu dois voir (avec `OK` devant) :

- `<dépôt> : branche par défaut « master » protégée` ;
- `<dépôt> : N contrôle(s) requis avant fusion` (N au moins 1).

Puis, **normalement**, un `AVERT` par dépôt : `<dépôt> : détail de la protection illisible avec ce jeton (normal : droits minimaux) : contrôlez à la main sur GitHub ...`. **Cet avertissement est attendu** : lire le détail d'une protection exige le droit Administration, que le jeton du conteneur n'a volontairement pas. Il te demande simplement de contrôler **toi-même, à la main**, sur GitHub, que le tableau de l'étape 4 est respecté (contrôles requis, administrateurs inclus, aucun contournement, poussées forcées interdites). Si un jour le détail est lisible, tu verras à la place des lignes `OK` (pull request obligatoire, administrateurs inclus, aucun contournement, poussées forcées interdites), ou un `ECHEC` précis à corriger.

Pour les secrets, tu dois voir :

- `OK Claude : clé API fournie` et `OK Claude : jeton d'abonnement fourni` ;
- si un seul est présent, un `AVERT` : `clé API manquante : le mode API du dashboard ne fonctionnera pas` ou `authentification d'abonnement manquante : la bascule du 16/11/2026 n'aura pas de repli`. Avant le 16/11/2026, le second est acceptable ; il doit être réglé avant cette date ;
- `OK aucune variable de production` : aucun secret du dashboard (dont `GITHUB_MERGE_TOKEN`) ne s'est glissé dans le conteneur.

Le `verifier.sh` doit se terminer par `0 échec(s)` avant de passer à l'étape 13. Les avertissements « détail illisible » (un par dépôt) et « le SSH de l'hôte répond » sont attendus.

### Erreurs courantes

| Symptôme | Remède |
|---|---|
| `GH_TOKEN absent` ou `gh n'arrive pas à s'authentifier` | Jeton absent, expiré ou mal copié : en recréer un (étape 4), le saisir avec `./saisir-secret.sh GH_TOKEN`, relancer `./install.sh` |
| `le jeton ne voit aucun dépôt` | Dépôts non cochés dans « Only select repositories » |
| `AVERT ... le droit ADMIN` | Jeton classique seulement : retirer la permission « Administration » du jeton |
| `AVERT N dépôts visibles` ou `ECHEC` sur des dépôts qui ne sont pas des sites | Renseigner `SUP_DEPOTS_SITES` (étape 6), puis `./install.sh` |
| Run en échec : `création de l'issue : GraphQL: Resource not accessible by personal access token (createIssue)` | Soit le jeton n'a pas **Issues : Read and write** (page du jeton → **Edit** → **Permissions**, la valeur du jeton ne change pas), soit le dépôt du run n'est pas coché dans le jeton (le projet du dashboard est relié à un autre dépôt que celui du site) |
| `AVERT ... dépôt privé accessible au jeton mais absent de SUP_DEPOTS_SITES` | Décocher ce dépôt du jeton sur GitHub (page du jeton, **Edit**) s'il n'est pas un site |
| `ECHEC ... dépôt de site introuvable avec ce jeton` | Cocher ce dépôt dans « Only select repositories » du jeton, ou corriger son nom dans `SUP_DEPOTS_SITES` |
| `ECHEC ... branche par défaut ... non protégée` | Ajouter la règle de protection (étape 4) |
| `ECHEC ... aucun contrôle requis` | Cocher « Require status checks to pass before merging » et choisir le ou les jobs de CI du site (étape 4) |
| `ECHEC ... pull request non obligatoire`, `administrateurs non inclus`, `contournement(s) ... autorisé(s)`, `poussées forcées autorisées` | Ces lignes n'apparaissent que si le détail est lisible : corriger la règle de branche comme dans le tableau de l'étape 4 |
| `AVERT ... le jeton ne peut pas pousser` | Permission « Contents : Read and write » manquante sur ce dépôt |
| `Claude n'est pas authentifié` | Saisir `ANTHROPIC_API_KEY` ou `CLAUDE_CODE_OAUTH_TOKEN` (étape 6), puis `./install.sh` |
| `AVERT clé API manquante` / `AVERT authentification d'abonnement manquante` | Saisir le secret manquant avec `./saisir-secret.sh`, puis `./install.sh` |
| `dashboard injoignable` | `DASHBOARD_URL` mal écrite ; tester dans un navigateur |
| `AGENT_TOKEN refusé (HTTP 401/403)` | Valeur différente de celle du dashboard : la recopier |
| `variables de production présentes` | Retirer ces lignes de ton fichier de réglages (surtout `GITHUB_MERGE_TOKEN`, `MC_SEO_AUTONOMY_*`, `MC_CLAUDE_SUBSCRIPTION_READY` : elles vont dans le `.env` du dashboard) |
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

**Premier run de test** : voir l'étape 8.4.

## 8. Migration depuis le relais OpenClaw

Aujourd'hui, l'agent Claude tourne dans le conteneur OpenClaw, lancé chaque minute par une tâche planifiée du VPS (`deploy/run-job.sh claude`, dans la « crontab » de l'utilisateur). **Un seul relais est actif à la fois, jamais deux.** C'est `./install.sh` qui garantit cela, dans cet ordre.

**Avant tout** : installe seulement après le premier déploiement de la production qui contient cette version. Ce déploiement apporte la modification de `deploy/deploy.sh` qui ne remet plus la ligne de l'ancien relais tant que le superviseur est actif (si le fichier `~/superviseur-seo/.env.superviseur` existe et que `MC_SEO_SUPERVISOR_ENABLED` n'y vaut pas `0` ; l'absence de la variable compte comme actif). Sans cela, l'ancienne version de `deploy.sh` pourrait remettre la ligne.

### 8.1 Ce que fait `./install.sh` automatiquement

Après la construction de l'image et **avant** de démarrer le conteneur :

1. il cherche l'ancien relais dans la crontab de l'utilisateur qui lance le script (une ligne non commentée contenant `run-job.sh claude`) ;
2. s'il la trouve, il **sauvegarde la crontab** dans `~/superviseur-seo/sauvegardes/crontab-AAAAMMJJ-HHMM` (droits 600) ;
3. il **met la ligne en commentaire** en la préfixant de `#superviseur-seo# ` ;
4. il **attend** qu'un run éventuel de l'ancien relais se termine (verrou `/tmp/mission-control-claude.lock`), 5 minutes au plus (réglable en secondes avec la variable `SUP_ATTENTE_ANCIEN_RELAIS`) ;
5. si le délai est dépassé : il **remet la crontab d'origine telle quelle**, **ne démarre pas** le conteneur et s'arrête avec un message. Relance-le plus tard ;
6. sinon, il démarre le conteneur, **actif**.

Il ne touche **jamais** aux autres lignes du cron (collecte GitHub, relais WhatsApp, sauvegarde). Pour voir tout cela sans rien faire : `./install.sh --dry-run`.

### 8.2 Contrôler la crontab

```bash
crontab -l | grep run-job.sh
```

La ligne `claude` doit apparaître précédée de `#superviseur-seo#`, ou ne pas apparaître du tout. Pour éditer à la main si besoin :

```bash
EDITOR=nano crontab -e
```

(Enregistre avec Ctrl+O puis Entrée, quitte avec Ctrl+X.)

### 8.3 Vérifier

```bash
./verifier.sh
```

Si le conteneur est actif et qu'une ligne `run-job.sh claude` non commentée existe encore, le script affiche un `ECHEC` (deux relais actifs).

### 8.4 Run de test

Crée une issue sur un **dépôt de TEST** (pas un vrai site), confie-la à Claude depuis le dashboard, puis vérifie qu'une PR apparaît et que le journal ne montre pas d'erreur :

```bash
docker exec superviseur-seo tail -n 50 /work/logs/claude.log
```

### 8.5 Retour arrière

Pour revenir à l'ancien relais et retirer le conteneur :

```bash
./desinstaller.sh --retour-ancien-relais
```

Après le retrait du conteneur, le script réactive l'ancien relais : il retire le préfixe `#superviseur-seo# ` ou, à défaut, relit la dernière sauvegarde `crontab-*`. Cette option fonctionne aussi seule, même si le conteneur est déjà retiré. **Sans cette option**, une désinstallation laisse l'ancien relais désactivé, et le script le dit en toutes lettres.

Pour garder le conteneur mais **inactif** : passe `MC_SEO_SUPERVISOR_ENABLED=0` dans ton fichier de réglages, lance `./install.sh`, puis réactive la ligne avec `EDITOR=nano crontab -e` en retirant `#superviseur-seo# ` devant `run-job.sh claude`.

### 8.6 Essayer d'abord sans risque

```bash
./install.sh --garder-ancien-relais
```

Le conteneur est installé **inactif** (`MC_SEO_SUPERVISOR_ENABLED=0`) et la crontab n'est pas touchée : l'ancien relais continue de travailler. Quand tu es prêt, passe la valeur à `1` dans ton fichier de réglages et relance `./install.sh` : il coupera alors l'ancien relais comme décrit au point 1.

### Arrêt propre

`docker stop` envoie le signal SIGTERM au relais en cours, qui rapporte « Relais interrompu » dans le dashboard. Il attend jusqu'à 50 secondes (le délai d'arrêt du conteneur est de 60 secondes).

## 9. Mise à jour

| Je veux... | Commandes |
|---|---|
| Prendre en compte un nouveau déploiement du dépôt (scripts du relais mis à jour) | `./install.sh` : reconstruit l'image avec les scripts à jour, **sans perdre les volumes** (il crée aussi le volume `superviseur-seo-etat` s'il manque : à lancer avant `./verifier.sh` sur un conteneur installé avant l'ajout de ce volume) |
| Changer la version de Claude Code | Modifier `CLAUDE_CODE_VERSION` dans ton fichier de réglages, puis `./install.sh --reconstruire` |
| Renouveler un secret du conteneur (`GH_TOKEN`, clé API, jeton d'abonnement, `AGENT_TOKEN`, `INGEST_TOKEN`) | `./saisir-secret.sh NOM`, puis `./install.sh` |
| Renouveler `GITHUB_MERGE_TOKEN` (dashboard) | `./saisir-secret.sh --fichier /home/deployer/mission-control/.env GITHUB_MERGE_TOKEN`, puis redémarrer le dashboard (étape 13) |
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

**Jamais supprimés** par ces scripts : ton fichier `.env.superviseur` (dans `/home/deployer/superviseur-seo/`, avec tes sauvegardes : supprime-les toi-même si tu le souhaites) et **toute la production** (le script refuse de toucher à une ressource qui ne commence pas par `superviseur-seo`). Sans `--retour-ancien-relais`, l'ancien relais reste désactivé et le script te le signale : à toi de le réactiver (étape 8.5). Pense aussi à révoquer sur leurs sites respectifs le `GH_TOKEN` (GitHub), la clé API (console Anthropic) et le jeton d'abonnement si tu ne t'en sers plus. Le `GITHUB_MERGE_TOKEN` du dashboard n'est pas concerné par ce script : il reste dans le `.env` du dashboard.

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
- **Comprendre les deux modes d'authentification, les plafonds et la bascule du 16/11/2026** : `docs/superviseur/authentification.md`.
- **Comprendre l'autopilote (fusion, déploiement observé, retour arrière)** : `docs/ARCHITECTURE.md`, section « Autopilote SEO (autonomie complète) ».

## 13. (h) Mettre l'autopilote en service (en dernier)

L'autopilote est une **mise en service volontaire** : tant que la variable `MC_SEO_AUTONOMY_ENABLED` n'est pas posée dans l'environnement du dashboard, **rien ne tourne** (ni approbation, ni fusion, ni surveillance). Elle se pose **en dernier**, quand tout le reste est prêt.

**Avant de commencer, vérifie :**
- `./verifier.sh` se termine par `0 échec(s)` (étape 7) ;
- la protection de branche est posée **et testée sur le site de test** (étape 4) ;
- la clé API est saisie dans le conteneur (étape 6) ;
- tu as créé le jeton de fusion (étape 4, jeton 2) ;
- le conteneur du superviseur est **installé avec la version à jour du relais** (étapes 6 et 7). Un ancien relais traite un type de tâche inconnu comme une simple issue : il ne doit donc **jamais** recevoir les vérifications du second agent (voir `MC_SERVE_PR_REVIEW` ci-dessous).

Tout se passe **sur le VPS**, pour le **dashboard** (pas pour le conteneur du superviseur). Le dashboard et son worker (le programme qui tourne en tâche de fond) sont dans le même conteneur Docker, `mission-control`, et lisent le même fichier `.env` : une seule modification, un seul redémarrage.

### 13.1 Saisir le jeton de fusion (sans l'afficher)

```bash
cd /home/deployer/mission-control/deploy/superviseur
./saisir-secret.sh --fichier /home/deployer/mission-control/.env GITHUB_MERGE_TOKEN
```

Le fichier `.env` du dashboard existe déjà : le script le modifie sans élargir ses droits. Ne mets **jamais** ce jeton dans le fichier du conteneur.

### 13.2 Autoriser les vérifications, puis mettre en service (dans cet ordre)

**Ordre à respecter : le conteneur à jour est installé (étapes 6 et 7), puis tu poses `MC_SERVE_PR_REVIEW`, puis `MC_SEO_AUTONOMY_ENABLED` en toute dernière.** Les trois commandes ci-dessous se tapent l'une après l'autre, dans le dossier du dashboard.

**a) Autoriser les vérifications.** `MC_SERVE_PR_REVIEW` est une sécurité : **absente, les vérifications restent en attente** et ne sont servies à aucun relais (un ancien relais les traiterait comme de simples issues). Sans vérification, rien n'est fusionné : rien n'est perdu. Elle ne fait rien tant que l'autopilote est éteint.

```bash
cd /home/deployer/mission-control
sed -i '/^MC_SERVE_PR_REVIEW=/d' .env
echo 'MC_SERVE_PR_REVIEW=1' >> .env
```

Pour la couper en urgence : retire la ligne et recrée le dashboard (13.3).

**b) Facultatif, pour commencer plus prudemment.** Ajoute `MC_SEO_AUTONOMY_MERGE_ENABLED=0`. L'autopilote travaille (approbation, vérification) mais **ne fusionne pas** : les PR restent « prêtes à fusionner » et tu fusionnes toi-même. Quand tu es à l'aise, retire cette ligne (ou mets `1`) et redémarre : les fusions seront permises.

```bash
echo 'MC_SEO_AUTONOMY_MERGE_ENABLED=0' >> .env
```

**c) En dernier : la mise en service.** Les valeurs reconnues comme « vraies » sont `1`, `true`, `oui`, `on` et quelques équivalents. **Toute autre valeur, ou l'absence de la variable, laisse l'autopilote éteint** (une faute de frappe est donc sans danger).

```bash
sed -i '/^MC_SEO_AUTONOMY_ENABLED=/d' .env
echo 'MC_SEO_AUTONOMY_ENABLED=1' >> .env
```

### 13.3 Redémarrer le dashboard

Un simple `docker restart` ne relit **pas** le fichier `.env`. Il faut recréer le conteneur :

```bash
cd /home/deployer/mission-control
docker compose up -d --force-recreate app
```

Le dashboard est indisponible une ou deux minutes. Attends que l'état passe à « healthy » :

```bash
docker ps --filter name=mission-control --format '{{.Names}} {{.Status}}'
```

### 13.4 Vérifier que l'autopilote est bien activé

Sans afficher de secret :

```bash
docker exec mission-control printenv MC_SEO_AUTONOMY_ENABLED
docker exec mission-control sh -c 'test -n "$GITHUB_MERGE_TOKEN" && echo "jeton de fusion : présent" || echo "jeton de fusion : ABSENT"'
```

La première commande doit répondre `1`, la seconde « présent ».

Puis, pour voir que l'autopilote **travaille** :
- le cycle de l'autopilote tourne toutes les 2 minutes, dans le worker du dashboard ;
- ses décisions sont écrites dans le **journal des actions** du dashboard (page « Journal des actions », adresse `/seo/autopilote`, filtres par site, type et gravité) : approbations, vérifications, fusions, blocages (avec la règle appliquée), alertes. **Cette page est disponible quand l'écran du journal des actions sera livré** ; tant qu'elle n'existe pas, ces événements sont enregistrés dans la base du dashboard mais ne se lisent pas à l'écran ;
- sur GitHub, une PR du **site de test** doit être fusionnée toute seule (squash) après CI verte et vérification, par le compte propriétaire de `GITHUB_MERGE_TOKEN`. C'est le test le plus parlant : fais-le sur le site de test **avant** de laisser l'autopilote agir sur les vrais sites.

Si une PR reste « prête à fusionner » sans être fusionnée, les causes habituelles sont : contrôles requis absents sur le dépôt (étape 4), jeton de fusion absent ou expiré, CI pas encore verte, vérification du second agent pas encore faite, ou fusions coupées (`MC_SEO_AUTONOMY_MERGE_ENABLED=0`).

## 14. (i) Le jour de la bascule (16/11/2026) : l'abonnement

Le 16/11/2026 à 00:00 (UTC), le dashboard passe de la clé API à l'abonnement (voir `docs/superviseur/authentification.md`). Il passe aussi à l'abonnement plus tôt si la dépense API du mois atteint le plafond (150 $ par défaut). Pour que cela se passe bien, le dashboard doit **savoir** que l'abonnement est prêt : c'est le rôle de la variable `MC_CLAUDE_SUBSCRIPTION_READY`, à poser **après** avoir saisi et **testé** le jeton.

**Si cette variable n'est pas posée quand le mode abonnement est requis, AUCUN run n'est lancé** : le dashboard préfère ne rien faire plutôt que de dépenser en API au-delà du plafond. Une alerte critique est écrite dans le journal des actions (une fois par jour) et les runs restent en file. Rien n'est perdu : il suffit de terminer les étapes ci-dessous.

Fais ces étapes **avant** le 16/11/2026, de préférence plusieurs jours avant :

1. **Saisir le jeton** (sur le VPS, jeton préparé à l'étape 5 (d)) :

   ```bash
   cd /home/deployer/mission-control/deploy/superviseur
   ./saisir-secret.sh CLAUDE_CODE_OAUTH_TOKEN
   ./install.sh
   ```

2. **Vérifier** que le conteneur voit les deux secrets : `./verifier.sh` doit afficher `OK Claude : jeton d'abonnement fourni`, sans l'avertissement « authentification d'abonnement manquante ».

3. **Tester** l'abonnement avec une toute petite demande, en forçant le mode abonnement :

   ```bash
   docker exec -e MC_CLAUDE_AUTH=SUBSCRIPTION superviseur-seo /opt/superviseur/bin/claude-wrapper.sh -p "Réponds uniquement par le mot OK"
   ```

   Le test est réussi si Claude répond `OK` **sans** que le message `AVERTISSEMENT : aucun jeton d'abonnement fourni` apparaisse. Si ce message apparaît, le jeton n'est pas arrivé dans le conteneur : reprends l'étape 1. Pour tester aussi la clé API : même commande avec `MC_CLAUDE_AUTH=API`. Chaque test consomme une quantité minime.

4. **Dire au dashboard que l'abonnement est prêt** :

   ```bash
   cd /home/deployer/mission-control
   sed -i '/^MC_CLAUDE_SUBSCRIPTION_READY=/d' .env
   printf '\nMC_CLAUDE_SUBSCRIPTION_READY=1\n' >> .env
   docker compose up -d --force-recreate app
   ```

   Tu peux poser cette variable **dès que le test réussit**, sans attendre le 16/11 : elle ne fait rien tant que le mode abonnement n'est pas requis, et elle évite un blocage si le plafond API est atteint avant la date.

5. **Après la bascule**, contrôle dans le journal des actions (page `/seo/autopilote`, disponible quand l'écran du journal sera livré) qu'une ligne « Mode d'authentification de l'IA changé » est apparue (son type s'affiche « Mode d'authentification changé ») et que les runs repartent. Ne retire pas la clé API du conteneur : elle sert encore si tu repasses en mode API.

Cette variable appartient au **dashboard** (son `.env`) : elle n'a pas sa place dans `.env.superviseur` (`install.sh` la refuse).

## 15. (j) Retour arrière et coupe-circuit

Du plus léger au plus radical. Toutes les commandes se tapent sur le VPS, dans `/home/deployer/mission-control`. Après toute modification du `.env`, recrée le conteneur : `docker compose up -d --force-recreate app`.

| Je veux... | Action |
|---|---|
| **Tout arrêter, tout de suite** (coupe-circuit) | Retirer la variable : `sed -i '/^MC_SEO_AUTONOMY_ENABLED=/d' .env`, puis recréer le dashboard. Équivalent : mettre `MC_SEO_AUTONOMY_ENABLED=0`. L'autopilote ne fait alors **plus rien**, y compris la surveillance des fusions déjà faites et le retour arrière |
| Arrêter **seulement les fusions** (l'autopilote continue de proposer et de vérifier) | `MC_SEO_AUTONOMY_MERGE_ENABLED=0` dans le `.env`, puis recréer le dashboard |
| Couper le droit de fusion à la source | Supprimer (révoquer) le jeton `mission-control-fusion` sur GitHub (Settings -> Developer settings). Au pire, l'autopilote signale « jeton de fusion absent » et ne fusionne plus |
| Couper les tâches IA | Soit arrêter l'autopilote (première ligne), soit mettre `MC_SEO_SUPERVISOR_ENABLED=0` dans `.env.superviseur` puis `./install.sh` (le superviseur n'exécute plus aucune tâche, voir étape 8) |
| Défaire une fusion déjà faite | Si le déploiement ou le contrôle en ligne échoue, l'autopilote prépare **lui-même** une PR de retour arrière, fusionnée dans les mêmes conditions. À la main : sur la PR fusionnée, sur GitHub, bouton **Revert** : il crée une PR d'annulation, que tu relis et fusionnes |
| Reprendre un site dont les fusions ont été suspendues après un retour arrière | Réglage disponible quand l'écran des réglages de l'autopilote sera livré |
| Désactiver l'autopilote d'un seul site ou régler les plafonds | Réglage disponible quand l'écran des réglages de l'autopilote sera livré |

Remarque : un site dont le dépôt n'a pas de contrôles requis n'est jamais fusionné automatiquement, quoi qu'il arrive.

## 16. Récapitulatif des variables

Deux endroits, à ne pas mélanger :

- **Conteneur** = le fichier de réglages `.env.superviseur` (`/home/deployer/superviseur-seo/.env.superviseur`), modifié avec `./saisir-secret.sh NOM` (secrets) ou `nano`, puis `./install.sh`.
- **Dashboard** = le fichier `.env` à la racine du dépôt sur le VPS (`/home/deployer/mission-control/.env`), lu par le conteneur `mission-control` (site et worker), modifié avec `./saisir-secret.sh --fichier /home/deployer/mission-control/.env NOM` (secrets) ou les commandes de l'étape 13, puis `docker compose up -d --force-recreate app`.

| Variable | Où | Obligatoire | Rôle |
|---|---|---|---|
| `DASHBOARD_URL` | Conteneur | Oui | Adresse publique du dashboard |
| `AGENT_TOKEN` | Conteneur (copie de celui du dashboard) | Oui | Suivi des PR |
| `INGEST_TOKEN` | Conteneur (copie de celui du dashboard) | Oui | Prise des demandes par le relais |
| `GH_TOKEN` | Conteneur | Oui | Pousser des branches `claude/...`, créer et commenter les issues, ouvrir des PR (droits minimaux) |
| `ANTHROPIC_API_KEY` | Conteneur | Au moins l'un des deux ; les deux sont conseillés | Clé API : mode API, jusqu'au 16/11/2026 |
| `CLAUDE_CODE_OAUTH_TOKEN` | Conteneur | (idem) | Jeton d'abonnement : mode abonnement, à partir du 16/11/2026 |
| `MC_SEO_SUPERVISOR_ENABLED` | Conteneur | Non (défaut 1) | Interrupteur général du superviseur |
| `MC_CLAUDE_MAX_PARALLEL`, `MC_CLAUDE_MAX_BUDGET_USD`, `MC_CLAUDE_MAX_MINUTES`, `MC_SEO_MAX_MINUTES` | Conteneur | Non | Parallélisme, plafond par run, durées |
| `MC_VERIFIER_MAX_BUDGET_USD`, `MC_VERIFIER_MAX_MINUTES` | Conteneur | Non (1 et 10) | Plafonds du vérificateur (second agent) |
| `GITHUB_MERGE_TOKEN` | **Dashboard** | Oui, pour la fusion automatique | Fusionner les PR ; **jamais** dans le conteneur |
| `MC_SEO_AUTONOMY_ENABLED` | **Dashboard** | Oui, pour mettre l'autopilote en service ; absente = éteint | Mise en service volontaire, **posée en dernier** |
| `MC_CLAUDE_MAX_BUDGET_USD`, `MC_VERIFIER_MAX_BUDGET_USD` | **Dashboard** (facultatif, mêmes valeurs que dans le conteneur) | Non (5 et 1 par défaut) | Le dashboard réserve ces plafonds par run avant de lancer une tâche automatique en mode API (voir `docs/superviseur/authentification.md`) |
| `MC_SERVE_PR_REVIEW` | **Dashboard** | Oui, pour les vérifications ; absente = vérifications non servies | Autorise le dashboard à confier les vérifications au relais ; à poser **après** l'installation du conteneur à jour |
| `MC_SEO_AUTONOMY_MERGE_ENABLED` | **Dashboard** | Non (absente = fusions permises une fois l'autopilote en service) | Coupe seulement les fusions (`0`) |
| `MC_CLAUDE_SUBSCRIPTION_READY` | **Dashboard** | Oui, à partir de la bascule (absente = abonnement non configuré, aucun run) | Dit au dashboard que le jeton d'abonnement est saisi et testé |
| `GITHUB_TOKEN` | **Dashboard** | Existant, inchangé | Fermeture des PR rejetées (distinct du jeton de fusion) |

`verifier.sh` et `install.sh` **refusent** dans le conteneur : `GITHUB_MERGE_TOKEN`, `MC_SEO_AUTONOMY_ENABLED`, `MC_SEO_AUTONOMY_MERGE_ENABLED`, `MC_CLAUDE_SUBSCRIPTION_READY` et les autres variables de la production. `MC_SERVE_PR_REVIEW` est elle aussi une variable du dashboard : ne la mets pas dans le fichier du conteneur.

## Questions ouvertes pour le superviseur du projet

1. **(Traité, conservé pour mémoire)** Relais multi-emplacements : parallélisme réel (`MC_CLAUDE_MAX_PARALLEL` n'a d'effet qu'avec lui), suivi des PR (`scripts/relay/pr-follow.mjs`, absent tant qu'il n'est pas livré : la tâche est alors ignorée), jetons dont il a besoin (`INGEST_TOKEN` reste-t-il nécessaire ?), et **filtrage de l'environnement** de Claude (liste blanche) à confirmer avec le nouveau relais.
2. **`deploy/deploy.sh` efface `deploy/`** (ligne 15, `rm -rf ... deploy`) : traité en plaçant le fichier de secrets et les sauvegardes hors du dépôt (`/home/deployer/superviseur-seo/`, variables `SUP_ENV_FILE` et `SUP_BACKUP_DIR`). Rien à faire, sauf pour un autre emplacement.
3. **Pare-feu** : confirmer la règle `INPUT` proposée (la chaîne `DOCKER-USER` ne protège pas l'hôte lui-même) et décider si on l'automatise.
4. **Ordre de déploiement** : confirmer que le déploiement de la production qui contient cette version (dont la modification de `deploy/deploy.sh` sur la ligne cron `run-job.sh claude`) passe **avant** l'installation.
5. **Autopilote : relais et propriétaires.** Confirmer que le relais transmet bien le mode choisi par le dashboard (`auth` dans la réponse de `claim`) au wrapper sous la forme `MC_CLAUDE_AUTH` (sans cela, avec les deux secrets présents, le wrapper refuse de lancer Claude) ; confirmer que tous les dépôts de sites ont le même propriétaire (un seul `GITHUB_MERGE_TOKEN` fine-grained ne couvre qu'un propriétaire).
