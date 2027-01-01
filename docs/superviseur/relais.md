# Relais multi-agents : contrat et exploitation

Ce document décrit le relais « Claude sur les dépôts » tel qu'il est écrit dans le code du lot 4 (le code fait foi) :
`scripts/relay-claude.mjs`, `scripts/relay/*.mjs` (dont l'étape d'intégration `integration-follow.mjs`, lot 7c), `deploy/run-job.sh`,
`deploy/install-claude-relay.sh` et, pour le conteneur du superviseur, `deploy/superviseur/bin/{planificateur,lancer-tache}.sh`.
Il s'adresse à deux lecteurs : celui qui câblera plus tard le dashboard sur le relais (sections 5, 8 et 9) et celui qui
exploite le relais sur le VPS (sections 2 à 4, 10 et 11). Le vocabulaire (run, relais, PR) est celui de la section
« Claude sur les dépôts » de `docs/ARCHITECTURE.md`, qui décrit encore l'ancien fonctionnement (un seul run à la fois,
clone partagé) et devra être alignée.

## 1. Vue d'ensemble

Avant le lot 4 : un seul run à la fois, un clone partagé remis à zéro (`reset --hard`) à chaque run. Désormais : jusqu'à
N runs en parallèle (défaut 2, maximum 8), chacun dans son propre worktree, avec un seul run à la fois par dépôt.

```text
cron hôte (chaque minute)
  └─ deploy/run-job.sh claude
       ├─ flock sur /tmp/mission-control-claude-slot-<i>.lock  (premier emplacement libre, sinon on sort)
       └─ docker exec -u node <conteneur OpenClaw> node /home/node/mc-claude/relay-claude.mjs   (MC_SLOT=<i>)
            ├─ nettoyage au démarrage : worktrees orphelins, dossiers seo-* orphelins
            ├─ boucle (10 runs au plus par invocation) : POST /api/ingest/runs/claim
            │    ├─ ISSUE / SUPERVISEUR : verrou repo-… → cache git (--bare) → worktree wt/<dépôt>/<clé> → claude -p
            │    │       → commit du reste → git push origin HEAD:refs/heads/claude/… → gh pr create → fiche prs/<…>.json
            │    ├─ PR_FIX              : verrou repo-… → worktree sur la branche claude/… de la PR → claude -p → push (sans --force)
            │    └─ SEO_AUDIT           : dossier seo-<id> (sans dépôt) → claude -p (lecture + web) → rapport ; puis, si le site
            │                              a un dépôt, PR du rapport .md (cache + worktree, branche claude/seo-rapport-…)
            ├─ puis demandes locales : <MC_STATE_DIR>/fix-requests/*.json  → PR_FIX sans dashboard
            └─ nettoyage garanti du worktree et des verrous (finally)

cron hôte (toutes les 5 min, si MC_PR_FOLLOW_CRON=1)
  └─ deploy/run-job.sh pr-follow  → node /home/node/mc-claude/relay/pr-follow.mjs
       ├─ gh pr list (PR claude/*)  → fiches prs/ mises à jour
       ├─ CI rouge ? → demande dans fix-requests/ (2 tentatives au plus par PR)
       └─ POST {DASHBOARD_URL}/api/seo/superviseur/pr-status  (Bearer AGENT_TOKEN ; corps = PR + champ `integrations`)

cron hôte (toutes les 10 min, si MC_INTEGRATE_CRON=1) OU planificateur du conteneur (toutes les SUP_INTEGRATE_MINUTES min)
  └─ deploy/run-job.sh integrate  → node …/relay/integration-follow.mjs                    (lot 7c, section 8bis)
       ├─ gh pr list → les PR claude/* du dépôt sont-elles TOUTES vertes ? (CI OK, pas de conflit, pas de changements demandés)
       ├─ oui → verrou repo-… → cache git → node …/integration/integrate.mjs (fusion dans claude/integration, build, démarrage local, test de fumée)
       ├─ fiche <MC_STATE_DIR>/integrations/<owner>__<repo>.json  (lue ensuite par pr-follow → champ `integrations` de pr-status)
       └─ verdict NEEDS_FIX → demande de correction PR_FIX (fix-requests/, context "integration"), dans la limite des tentatives
```

Tout le travail git passe par un cache `--bare` par dépôt et un worktree par run. Le relais ne pousse jamais la branche
par défaut, jamais en `--force`, et seulement une branche `claude/...`.

## 2. Emplacements

- Les emplacements sont des verrous `flock` posés **sur l'hôte** par `deploy/run-job.sh` : `/tmp/mission-control-claude-slot-<i>.lock`,
  pour `i` de 1 à N.
- N = `MC_CLAUDE_MAX_PARALLEL` : entier de 1 à 8. Vide, non numérique ou < 1 : **2**. Plus de 8 : **8**
  (même règle dans `run-job.sh` et dans `scripts/relay/slots.mjs` : `parseMaxParallel`).
- Chaque invocation de `run-job.sh claude` prend le **premier** emplacement libre et le garde jusqu'à la fin du relais (le
  descripteur 9 reste ouvert pendant le `exec docker exec`). Si tous sont pris, elle écrit
  « claude : N run(s) déjà en cours (tous les emplacements sont pris), on saute » et sort avec le code 0.
- Elle passe au conteneur `MC_SLOT=<i>` et `MC_CLAUDE_MAX_PARALLEL=<N normalisé>`. Dans le relais, si `MC_SLOT` est absent
  (lancement hors `run-job.sh`), le relais applique lui-même la limite via `takeSlot` : il prend le premier verrou libre
  parmi `slot-1` … `slot-N` dans `<MC_STATE_DIR>/locks/`, gardé pendant toute l'invocation. Si `MC_SLOT` est fourni, c'est
  lui qui désigne l'emplacement (ligne « Emplacement i/N » dans le journal du run et dans `--check`).
- Une invocation traite ses runs **l'un après l'autre** (jusqu'à 10 par invocation) : elle occupe donc son emplacement pendant
  toute la série. Le parallélisme vient des invocations lancées chaque minute par cron, pas de threads dans le relais.
- `claude-check` ne prend aucun emplacement. `pr-follow` non plus (il a son propre verrou hôte
  `/tmp/mission-control-pr-follow.lock`, un seul suivi à la fois).
- **Verrou interne aligné (lot 7c).** Quand `MC_SLOT` est fourni, le relais prend AUSSI le verrou `slot-<MC_SLOT>` de `<MC_STATE_DIR>/locks/`
  (staleMs 0 : seule la mort du processus le libère). S'il est déjà tenu par un processus vivant : « emplacement <i> déjà tenu par le pid <n>, on saute »,
  code 0. Un lancement manuel (sans `MC_SLOT`, donc via `takeSlot`) et le planificateur s'excluent ainsi sur les mêmes `slot-1` … `slot-N`.
- **Dans le conteneur du superviseur** (`deploy/superviseur`), ni cron ni `run-job.sh` : chaque minute, `planificateur.sh` lance en arrière-plan
  `lancer-tache.sh claude <i>` pour i = 1…N (N = `MC_CLAUDE_MAX_PARALLEL`, même normalisation que `run-job.sh` : vide, invalide ou < 1 → 2 ; > 8 → 8 ; zéros de tête
  lus en décimal). Chacun prend un `flock -n` sur `/tmp/superviseur-verrous/claude-slot-<i>.lock` (pris : sortie 0 sans bruit), exporte `MC_SLOT=<i>` et
  `MC_CLAUDE_MAX_PARALLEL=<N>` puis lance le relais (journal `/work/logs/claude.log`, ligne « emplacement i/N »). Sans numéro, `lancer-tache.sh claude` prend le premier
  emplacement libre. `claude-check` n'a ni verrou de run ni `MC_SLOT`. Au SIGTERM, tous les relais lancés reçoivent le signal (attente de 50 s au plus).

## 3. Verrous

Les verrous fichiers du relais sont dans `<MC_STATE_DIR>/locks/` (défaut `/home/node/mc-claude/state/locks/`). Un fichier
`<nom>.lock` contient du JSON : `pid`, `startedAt` (ms), `token`, plus `kind`, `runId`, `repo`, `staleMs`. Création atomique
(flag `wx`) ; libération seulement si le fichier porte encore notre `token`.

| Verrou | Nom du fichier | Rôle | Durée de tenue | Attente | Périmé après (en plus d'un pid mort) |
|---|---|---|---|---|---|
| Dépôt | `repo-<owner>__<repo>.lock` | un seul run (ou une seule intégration, lot 7c) à la fois par dépôt | tout le run | jusqu'à `MC_REPO_LOCK_WAIT_MIN` min (défaut 60), avec battement au dashboard toutes les 5 s | limite du type de run + 10 min |
| Cache | `cache-<owner>__<repo>.lock` | `clone` / `fetch` / `worktree add` / `remove` / `prune` du cache git | quelques secondes | 2 min (30 s à la fermeture) | 15 min |
| Worktree | `wt-<owner>__<repo>-<clé>.lock` | worktree vivant (protège contre le nettoyage des orphelins) | tout le run | aucune (échec immédiat si pris) | limite du type + 10 min |
| SEO | `seo-<id>.lock` | analyse SEO en cours (dossier `WORK_ROOT/seo-<id>`) | toute l'analyse | aucune | limite SEO + 10 min |

Un verrou est **périmé** si : son processus n'existe plus (`kill(pid, 0)` : ESRCH), ou s'il dépasse sa durée de vie déclarée
(`staleMs`), ou si le fichier est illisible depuis plus de 60 s. La reprise d'un verrou périmé est atomique (renommage vers un
nom unique, puis nouvelle création) : un seul gagnant. Un verrou dont le run a dépassé « limite + 10 min » est donc repris
même si son processus vit encore.

**Dans le conteneur du superviseur**, `MC_STATE_DIR=/work/state` : volume nommé `superviseur-seo-etat` (le système de fichiers racine est en lecture seule ; sans ce
volume, le relais ne pourrait ni poser de verrous ni suivre les PR). L'entrypoint vide `$MC_STATE_DIR/locks` à chaque démarrage du conteneur (mode `planificateur`,
processus 1 seulement) : aucun processus ne survit à un redémarrage, tous les verrous sont périmés, et un pid réutilisé ne peut plus bloquer un emplacement.

**DÉCISION : jamais deux runs sur le même dépôt, même avec des worktrees distincts.** Techniquement, deux worktrees d'un même
cache pourraient coexister ; on ne le fait pas, par prudence :

1. le serveur impose déjà un seul run `RUNNING` par dépôt (`claimNextRun`, clé `repoKey`) : le verrou du relais n'ajoute
   aucune contrainte nouvelle au dashboard, il protège les cas hors dashboard (demandes locales de correction, deux relais) ;
2. deux PR du même dépôt en parallèle se marcheraient dessus : mêmes fichiers touchés, conflits de fusion à la chaîne, CI qui
   se télescopent, `npm ci` simultanés qui saturent la machine ;
3. un seul run par dépôt garde le diagnostic simple (une branche, un journal, un verrou à regarder).

Conséquence : pour avoir plusieurs PR en parallèle sur un dépôt, il faut un seul run `SUPERVISEUR` qui orchestre des
sous-agents (section 7) ; pour plusieurs dépôts, plusieurs runs sont possibles en parallèle.

## 4. Cache git et worktrees

Arborescence sous `WORK_ROOT` (défaut `~/mc-claude/work`, soit `/home/node/mc-claude/work`, hors de `~/.openclaw`) :

```text
/home/node/mc-claude/
├── relay-claude.mjs            relais
├── relay/                      modules (proc, locks, slots, worktrees, tools, prompts, state, pr-follow*.mjs)
├── work/
│   ├── cache/<owner>__<repo>.git     cache git --bare, un par dépôt
│   ├── wt/<owner>__<repo>/<clé>      un worktree par run
│   ├── seo-<id>/                     dossier d'une analyse SEO (supprimé à la fin)
│   └── <owner>__<repo>/              ANCIEN clone partagé : plus utilisé, NON supprimé
└── state/
    ├── locks/                  verrous (section 3)
    ├── prs/<owner>__<repo>-<n>.json         une fiche par PR suivie
    └── fix-requests/<owner>__<repo>-<n>-<tentative>.json   demandes de correction en attente
```

- **Cache** : créé la première fois par `gh repo clone <repo> <dir> -- --bare`, puis à chaque run : identité git
  (`Claude (Mission Control)` / `noreply@anthropic.com`), refspec `+refs/heads/*:refs/remotes/origin/*`, `git fetch --prune origin`.
  Le point de départ d'une branche est `refs/remotes/origin/<branche par défaut>` (jamais une branche locale).
- **Branche par défaut** : lue avec `gh repo view --json defaultBranchRef` ; à défaut `defaultBranch` du run, puis `main`.
- **Worktree** : `git -C <cache> worktree add -B <branche> <WORK_ROOT>/wt/<owner>__<repo>/<clé> <point de départ>`. La clé vient
  de l'identifiant du run (caractères hors `[A-Za-z0-9_-]` retirés, 40 au plus). Un dossier déjà présent est d'abord supprimé
  (reste d'une exécution interrompue, nous tenons le verrou `wt-…`).
- **Noms de branches** : `claude/issue-<N>` (ISSUE, N = numéro d'issue) ; `claude/superviseur-<6 derniers caractères
  alphanumériques de l'id du run>` ; `claude/seo-rapport-<AAAA-MM-JJ>-<6 derniers caractères de l'id>` ; PR_FIX : la branche
  existante de la PR. Si `claude/issue-N` ou `claude/superviseur-…` existe déjà sur GitHub (`git ls-remote`), on suffixe avec
  les 4 derniers caractères alphanumériques de l'id du run (`claude/issue-7-e53e`) ; l'ancienne branche n'est jamais touchée.
- **Nettoyage garanti** : le `finally` de chaque run appelle `close()` : `worktree remove --force`, suppression du dossier,
  `worktree prune`, `branch -D` de la branche locale du cache, puis libération des verrous `wt-` et `repo-`. Ne lève jamais.
  Cela couvre succès, échec, arrêt demandé, délai dépassé et signal SIGTERM/SIGINT (Claude est tué, le relais termine proprement).
- **Orphelins** : au démarrage de chaque invocation (`startupCleanup`), tout worktree de `wt/*/*` dont le verrou `wt-…` est
  absent, de pid mort ou périmé est supprimé (la branche locale `claude/…` aussi), les caches sont `prune`s, les dossiers vides
  retirés ; idem pour les dossiers `WORK_ROOT/seo-*` sans verrou vivant. Journal : « Worktree orphelin supprimé : … ».
- **Ancien clone partagé** : `WORK_ROOT/<owner>__<repo>/` (sans suffixe `.git`, ni `cache/` ni `wt/` devant) n'est plus lu ni
  écrit et **n'est pas supprimé** automatiquement. À effacer à la main une fois le relais validé (section 11).

## 5. Types de runs

Le relais prend une demande avec `POST {DASHBOARD_URL}/api/ingest/runs/claim` (Bearer `INGEST_TOKEN`, sans corps) ; la réponse est
`{ "run": null }` (silence) ou `{ "run": { id, kind?, … } }`. Un `kind` absent vaut `ISSUE`. Aiguillage dans `main` : `SEO_AUDIT` →
analyse SEO ; `PR_FIX` → correction de CI ; `PR_REVIEW` → vérification d'une pull request ; `ISSUE`, `SUPERVISEUR` ou `kind` absent →
`processRun`. **Tout autre type est refusé (fail-closed)** : le relais rapporte au dashboard `status: "FAILED"` et
`error: "Type de run inconnu : <valeur assainie, 40 caractères au plus>"`, sans lancer Claude ni appeler `gh` ou `git` (avant, un type
inconnu était traité comme une issue).

| Type | Champs reçus de `claim` (lus par le relais) | Comportement | Branche | Durée max | Budget |
|---|---|---|---|---|---|
| `ISSUE` (défaut) | `id`, `repo`, `title`, `body`, `issueNumber` (nul : le relais crée l'issue), `defaultBranch` | lit/crée l'issue, vérifie l'auteur (`MC_TRUSTED_AUTHORS`, issue ouverte), worktree, Claude, commit du reste, contrôle des secrets, push, `gh pr create`, fiche de suivi. Sans commit : pas de PR, réponse publiée en commentaire de l'issue | `claude/issue-<N>` | `MC_CLAUDE_MAX_MINUTES` (45) | `MC_CLAUDE_MAX_BUDGET_USD` (5) |
| `SEO_AUDIT` | `id`, `title`, `siteDomain`, `prompt`, `files` (`dossier.json`, `pages/NN.md`) | pas de dépôt : écrit les fichiers dans `WORK_ROOT/seo-<id>`, Claude en lecture + recherche web, dernier message = rapport JSON renvoyé dans `report` ; puis, si `GET /api/ingest/runs/:id/publication` donne un dépôt, PR du rapport `.md` dans `docs/seo/rapports/` | `claude/seo-rapport-<jour>-<id6>` | `MC_SEO_MAX_MINUTES` (30) | `MC_CLAUDE_MAX_BUDGET_USD` (5) |
| `SUPERVISEUR` | mêmes champs que `ISSUE` (`id`, `kind:"SUPERVISEUR"`, `repo`, `title`, `body`, `issueNumber`, `defaultBranch`) | comme `ISSUE` (même issue, même PR « Résout #N », même fiche de suivi), mais Claude est l'orchestrateur : outils `Task`/`Agent` en plus, consigne `buildSupervisorPrompt`, sous-agents en `MC_CLAUDE_MODEL` | `claude/superviseur-<id6>` | `MC_SUPERVISOR_MAX_MINUTES` (45) | `MC_SUPERVISOR_MAX_BUDGET_USD` (5) |
| `PR_FIX` | `id`, `kind:"PR_FIX"`, `repo`, `branch` (`claude/…`), `prNumber`, `prUrl`, `defaultBranch`, `attempt`, `maxAttempts`, `failures` (`[{name, url, logTail}]`), `title` | corrige la CI d'une PR existante : worktree sur `origin/<branch>`, Claude (`buildFixPrompt`), commit du reste, contrôle des secrets, push sur la **même** branche sans `--force`, jamais de nouvelle PR. Échec si la branche a disparu, si Claude ne commit rien (« Claude n'a rien corrigé ») ou si le distant a avancé (le push est refusé) | branche de la PR | `MC_PR_FIX_MAX_MINUTES` (30) | `MC_PR_FIX_MAX_BUDGET_USD` (3) |
| `PR_REVIEW` | `id`, `kind:"PR_REVIEW"`, `repo`, `title`, `prNumber`, `prUrl`, `branch` (peut être vide), `defaultBranch`, `headSha`, `prompt`, `auth` | vérification **indépendante et en lecture seule** d'une PR par un second agent (autopilote SEO). Le relais valide `repo`, `prNumber` (entier > 0), `headSha` (40 ou 64 hexadécimaux minuscules) et `prompt` (non vide), sinon échec « paramètres invalides » sans rien lancer. Puis : verrou de dépôt, cache à jour, `refs/pull/<n>/head` récupéré dans `refs/review/<id>` du cache ; si ce n'est pas EXACTEMENT `headSha`, le run **échoue** (« le commit demandé n'est plus la tête de la pull request » ou « commit introuvable ») et Claude n'est jamais lancé. Sinon, dossier `WORK_ROOT/rev-<id>/` (voir ci-dessous), Claude (cwd = ce dossier) avec `prompt` **tel quel** sur l'entrée standard, dernier message dans `report` (chaîne, 100 000 caractères au plus ; vide : échec « Claude n'a rendu aucun message »). Arrêt demandé : `STOPPED`, sans rapport. Aucun commit, aucune poussée, aucune PR, aucun appel `gh` autre que `repo view` ; ni `prUrl` ni `branch` dans le rapport | aucune | `MC_VERIFIER_MAX_MINUTES` (10) | `MC_VERIFIER_MAX_BUDGET_USD` (1) |

**Dossier d'un run `PR_REVIEW`** (`WORK_ROOT/rev-<id assaini>/`, protégé par le verrou `rev-<id>`, supprimé à la fin avec la référence
`refs/review/<id>` du cache ; aucun worktree git n'est créé, l'export se fait avec un index temporaire hors du dossier) :

| Élément | Contenu |
|---|---|
| `pr/` | le dépôt EXACTEMENT au commit `headSha` |
| `base/` | le dépôt tel qu'il est sur la branche par défaut (`refs/remotes/origin/<défaut>`) : c'est là que Claude lit les règles éditoriales et les sources, jamais dans `pr/` |
| `diff.patch` | `git diff -M --no-color --no-ext-diff --no-textconv origin/<défaut>...<headSha>`, tronqué à 300 000 caractères avec une ligne finale `[diff tronqué]` |
| `fichiers.txt` | sortie `--name-status` du même diff, une ligne par fichier |

Dans `pr/` et `base/`, le relais supprime avant le lancement TOUS les liens symboliques (un lien vers `~/.config/gh` ou `~/.claude-env` ne
doit jamais être lisible), tout dossier `.claude`, tout `.claude.json` et tout `.mcp.json` (Claude ne doit pas charger une configuration
venue de la PR). Selon le rôle du dossier (`sanitizeTree(dir, { role })`, défaut sûr = `pr`) :

- `pr/` (arbre non fiable) : en plus, tout fichier `CLAUDE.md`, `CLAUDE*.md` et `AGENTS*.md`, à tous les niveaux et sans tenir compte de la casse.
  Claude Code ne doit pas les charger comme consignes depuis un arbre non fiable ; leur contenu reste visible comme DONNÉE dans `diff.patch`.
- `base/` (branche par défaut, source des règles lue volontairement) : `CLAUDE.md` et `AGENTS.md` sont conservés, mais `CLAUDE.local.md` est retiré.

Le journal du run indique le nombre d'éléments retirés. Le nom du dépôt, le numéro de PR, `headSha` et le nom du dossier sont validés avant tout appel à git.

**Références orphelines** : au démarrage (`startupCleanup`), pour chaque cache `WORK_ROOT/cache/*.git` (sous le verrou court du cache, sauté s'il est tenu),
le relais liste `refs/review/*` et supprime (`git update-ref -d`) celles dont le verrou `rev-<clé>` n'est pas tenu par un processus vivant (run interrompu avant
son nettoyage). Chaque suppression est journalisée (« Référence de vérification orpheline supprimée : … ») ; une référence dont le verrou est tenu est conservée.

Points communs : `--max-budget-usd` est transmis à Claude ; au-delà de la durée maximale, Claude et son groupe de processus sont
arrêtés (SIGTERM puis SIGKILL après 8 s) et le run échoue (« délai de N min dépassé »). Le modèle est `MC_CLAUDE_MODEL`
(défaut `claude-sonnet-5-5`) pour tous les types. Le claim peut porter `auth` (`"API"` | `"SUBSCRIPTION"`, absent toléré), valable pour **tous**
les types : le relais ajoute alors `MC_CLAUDE_AUTH=<valeur>` à l'environnement de Claude, donc de la commande `CLAUDE_CMD` (le wrapper
qui choisit la clé API ou l'abonnement) ; toute autre valeur est ignorée. Le relais ne lit ni ne transmet jamais `ANTHROPIC_API_KEY` ni
`CLAUDE_CODE_OAUTH_TOKEN` : le wrapper les gère. Les demandes locales de correction n'ont pas d'`auth`. Un run rapporte son état final au dashboard avec
`POST /api/ingest/runs/:id` : `status` `SUCCESS` | `FAILED` | `STOPPED`, `error`, `branch`, `prUrl`, `issueNumber`, `issueUrl`, `report`.

**Demandes locales de correction.** En plus des runs du dashboard, le relais traite, **après** eux, les demandes déposées par
`pr-follow` dans `<MC_STATE_DIR>/fix-requests/` (section 8). Une demande devient un run `PR_FIX` d'identifiant
`fix-pr<N>-a<tentative>` ; l'envoi au dashboard est neutre (aucun appel), le journal part sur la sortie standard. Elles sont
traitées une à la fois, les plus anciennes d'abord, au plus 10 runs au total par invocation. Si le dépôt est occupé, la demande
reste en place pour la prochaine invocation ; sinon elle est **supprimée une fois traitée, succès ou échec** (ou si elle est invalide).
`MC_PR_FIX_MAX_ATTEMPTS=0` : aucune demande locale n'est traitée.

## 6. Outils autorisés et interdits

Source : `scripts/relay/tools.mjs` (`toolsFor`, `claudeArgsFor`, `assertSafeToolLists`). Claude est lancé avec
`-p --output-format stream-json --verbose --permission-mode acceptEdits` (`default` pour `SEO_AUDIT` et `PR_REVIEW`), `--allowedTools`,
`--disallowedTools`, `--max-budget-usd` et `--model`. La consigne passe sur l'entrée standard. Avant chaque lancement,
`assertSafeToolLists` refuse (erreur, run non lancé) toute entrée autorisée qui contient `push`, `docker`, `ssh`, `scp`, `sudo`,
`curl`, `wget`, `gh`, `--force`, `--no-verify`, `.env` ou `openclaw` (et WebFetch/WebSearch hors SEO), ou une liste d'interdits qui
ne contient plus les interdits de base (`Bash(git push:*)`, `Bash(docker:*)`, `Bash(ssh:*)`, `Read(//home/node/.openclaw/**)`). Pour `PR_REVIEW`,
il lève en plus si l'autorisé contient autre chose que `Read`, `Glob`, `Grep`, ou si l'interdit ne contient pas `Bash`, `Edit`, `Write`,
`WebFetch`, `WebSearch` et `Bash(git push:*)`.

| Type | Outils autorisés | Interdits |
|---|---|---|
| `ISSUE`, `PR_FIX` | `Read`, `Glob`, `Grep`, `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `TodoWrite`, `Bash(git status\|diff\|log\|show\|add\|commit:*)`, `Bash(npm\|npx\|node\|pnpm\|yarn:*)`, `Bash(ls:*)`, `Bash(mkdir:*)` | liste commune ci-dessous |
| `SUPERVISEUR` | ceux d'`ISSUE` + `Task`, `Agent` | liste commune ci-dessous |
| `SEO_AUDIT` | `Read`, `Glob`, `Grep`, `TodoWrite`, `WebSearch`, `WebFetch` | `Bash`, `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, et `Read`/`Glob`/`Grep` sur `//home/node/.openclaw/**` |
| `PR_REVIEW` | `Read`, `Glob`, `Grep` (rien d'autre) | `Bash`, `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `Task`, `Agent`, `TodoWrite`, `WebFetch`, `WebSearch`, la liste commune ci-dessous, et `Read`/`Glob`/`Grep` sur les chemins bornés ci-dessous (OpenClaw, secrets, système, HOME, dossiers internes du relais) ; lancé avec `--strict-mcp-config` |

Le vérificateur (`PR_REVIEW`) n'a ni `Bash` ni `Edit` : il ne peut ni exécuter de commande (donc ni git, ni gh, ni npm), ni modifier un fichier,
ni joindre le réseau, ni lancer de sous-agent ; il lit seulement le dossier `rev-<id>/` préparé par le relais.

**Lectures bornées du vérificateur** (`VERIFIER_DISALLOWED_TOOLS` et `claudeArgsFor("PR_REVIEW", { …, workRoot })`), interdites en `Read`, `Glob` et `Grep` :

- système : `//proc/**`, `//sys/**`, `//etc/**`, `//root/**` ;
- HOME (formes `~/…` et `//home/node/…`) : `.claude/**`, `.claude.json`, `.claude-env*` et `.claude-env*/**` (donc aussi `.claude-env-api` et
  `.claude-env-abonnement`), `.config/**`, `.ssh/**`, `.gitconfig`, `.git-credentials`, `.npmrc`, `.openclaw/**` ;
- dossiers internes du relais, ajoutés quand `workRoot` est transmis (`cfg.workRoot`, forme absolue `//…`) : `<WORK_ROOT>/cache/**`, `<WORK_ROOT>/wt/**`,
  `<WORK_ROOT>/state/**`, `<WORK_ROOT>/seo-*/**`. Jamais le dossier `rev-<id>` lui-même, que Claude doit lire.

`--strict-mcp-config` est ajouté aux arguments de `PR_REVIEW` UNIQUEMENT : aucun serveur MCP n'est chargé. `assertSafeToolLists` reste cohérent : les
outils autorisés restent exactement `Read`, `Glob`, `Grep`.

(La notation `git status\|diff\|…` abrège une entrée par commande dans le code : `Bash(git status:*)`, `Bash(git diff:*)`, etc.)

Liste commune d'interdits (`ISSUE`, `PR_FIX`, `SUPERVISEUR`) :

| Catégorie | Entrées |
|---|---|
| Réseau | `WebFetch`, `WebSearch`, `Bash(curl:*)`, `Bash(wget:*)`, `Bash(gh:*)` |
| Poussée et historique | `Bash(git push:*)` (le push est fait par le relais, avec `pushArgs`), `Bash(git * --force*)`, `Bash(git * -f *)`, `Bash(*--force*)`, `Bash(*--no-verify*)` |
| Conteneurs, accès distant, droits | `Bash(docker:*)`, `Bash(ssh:*)`, `Bash(scp:*)`, `Bash(sudo:*)`, `Bash(rm -rf /*)` |
| Secrets | `Read`/`Edit`/`Write` sur `**/.env` et `**/.env.*` (y compris `.env.example`, par prudence), `Bash(cat *.env*)` |
| OpenClaw | `Read`/`Edit`/`Write` sur `//home/node/.openclaw/**` (jetons WhatsApp, identifiants GitHub et Claude) |

Interdits absolus du relais lui-même (pas seulement de Claude) : pas de push sur la branche par défaut (`pushArgs` lève une erreur
si la branche ne commence pas par `claude/` ou égale la base), jamais `--force`, jamais `--no-verify`, jamais d'écriture de `.env`
(les fichiers sensibles `.env*` hors `.env.example`, `*.pem`, `*.key`, `id_rsa`, `credentials.json`, `.npmrc`… sont écartés du commit ;
s'ils sont déjà commités par Claude, le run échoue et rien n'est poussé). Les fichiers de verrouillage (`package-lock.json`,
`pnpm-lock.yaml`, `yarn.lock`, `bun.lock*`) réécrits par l'installation des dépendances sans changement de `package.json` sont remis
dans leur état de départ par un commit de plus (`restoreLockfiles`), même si Claude les a commités : sinon la PR toucherait un chemin
protégé et attendrait une validation humaine. Si plus rien ne diffère ensuite, le run ne pousse rien (« rien modifié » / « rien corrigé »). L'environnement de Claude est une liste blanche
(`PATH`, `HOME`, `LANG`, `LC_ALL`, `TERM`, `TZ`, `CLAUDE_CONFIG_DIR`, `NODE_OPTIONS`, `npm_config_cache`, `NPM_CONFIG_CACHE`, `CI=1`,
et, ajoutées par le relais, `CLAUDE_CODE_SUBAGENT_MODEL` pour `SUPERVISEUR` et `MC_CLAUDE_AUTH` quand le run demande `API` ou `SUBSCRIPTION`) :
ni `INGEST_TOKEN`, ni `AGENT_TOKEN`, ni jeton de la passerelle, ni `ANTHROPIC_API_KEY`, ni `CLAUDE_CODE_OAUTH_TOKEN` (même si le relais les a).

**Limite connue** : `node`, `npm`, `npx`, `pnpm` et `yarn` exécutent du code du dépôt (indispensable pour les tests). Ce code n'est
pas confiné par les listes d'outils : il tourne dans le conteneur OpenClaw et pourrait en principe lire `/home/node/.openclaw`
ou accéder au réseau. La protection repose sur l'approbation des auteurs d'issues (`MC_TRUSTED_AUTHORS`) et sur la relecture de
chaque PR avant fusion (c'est l'humain qui fusionne). Piste : un conteneur dédié sans le volume d'OpenClaw. La vraie garantie contre une fusion sur main/master est la protection de branche GitHub sur les dépôts des sites (exiger une PR et au moins une approbation, ou un jeton de compte machine distinct). Les outils `Bash(node:*)`, `Bash(npx:*)` et `Bash(npm:*)` autorisés ne peuvent pas empêcher un sous-processus d'appeler git : limite préexistante.

## 7. Mode orchestrateur

Un run `SUPERVISEUR` est un run `ISSUE` dont Claude peut lancer des sous-agents avec l'outil `Task` (alias `Agent`).

- **Consigne** (`buildSupervisorPrompt`) : Claude découpe le travail en sous-tâches sur des **fichiers disjoints**, lance au plus
  `maxSubagents` sous-agents à la fois (`MC_SUPERVISOR_MAX_SUBAGENTS`, défaut 3, borné de 1 à 3), donne à chacun la liste de ses
  fichiers, son objectif, ses critères de réussite et la commande de test, puis vérifie leur travail (diff, lint, tests) avant de conclure.
- **Partage du worktree** : les sous-agents travaillent dans **le même dossier** que l'orchestrateur, sans isolation entre eux. D'où
  la règle de fichiers disjoints : deux sous-agents sur le même fichier s'écraseraient. La limite `maxSubagents` n'est qu'une
  consigne donnée à Claude, pas un mécanisme du relais.
- **Modèle des sous-agents** : le relais définit `CLAUDE_CODE_SUBAGENT_MODEL` = `MC_CLAUDE_MODEL` (défaut `claude-sonnet-5-5`) dans
  l'environnement de Claude ; la consigne demande aussi « sonnet » aux sous-agents.
- **Budget et durée** : un seul plafond pour l'ensemble (orchestrateur et sous-agents) : `MC_SUPERVISOR_MAX_BUDGET_USD` (5 $) et
  `MC_SUPERVISOR_MAX_MINUTES` (45 min), identique à ISSUE. Le verrou de dépôt dure autant que le run.
- **Résultat** : une seule branche `claude/superviseur-<id6>` et **une seule PR** par run. Le suivi de la PR est identique à celui d'une
  issue (fiche `prs/…`, correction de CI possible).
- **Plusieurs PR en parallèle = plusieurs runs.** Le relais n'ouvre jamais plus d'une PR par run. Pour obtenir plusieurs PR en même
  temps, le dashboard doit créer plusieurs runs (un par PR voulue), sur des **dépôts différents** s'ils doivent tourner ensemble :
  sur un même dépôt, ils passent l'un après l'autre (décision de la section 3). Chaque run occupe un emplacement.

## 8. Suivi des PR (pr-follow)

`scripts/relay/pr-follow.mjs`, lancé toutes les 5 minutes par `deploy/run-job.sh pr-follow` (si `MC_PR_FOLLOW_CRON=1` à l'installation),
dans le conteneur. Il n'occupe aucun emplacement de run.

1. **Dépôts suivis** : union de `MC_PR_FOLLOW_REPOS` (liste séparée par des virgules), des dépôts des fiches `prs/` et de
   `GET /api/ingest/repos` (Bearer `INGEST_TOKEN`, facultatif, erreur ignorée). `--repo owner/name` limite à un dépôt.
2. **Relevé** : `gh pr list --repo <repo> --state all --limit 100 --json number,url,title,headRefName,baseRefName,headRefOid,state,isDraft,mergedAt,closedAt,createdAt,updatedAt,mergeable,mergeStateStatus,reviewDecision,reviews,comments,statusCheckRollup,isCrossRepository,author`.
3. **Fenêtre** : PR ouvertes + PR fermées ou fusionnées depuis moins de `MC_PR_FOLLOW_DAYS` jours (défaut 14).
4. **Détection** : seules les PR dont la branche commence par `claude/` et qui ne viennent pas d'un fork (`isCrossRepository`) sont
   retenues (`normalizePr`). Les commentaires ne sont comptés que (nombre, date du dernier), jamais transmis : donnée non fiable.
5. **CI** (`summarizeChecks`) : `FAILURE` si un contrôle a échoué (FAILURE, TIMED_OUT, STARTUP_FAILURE, ACTION_REQUIRED, ou état
   FAILURE/ERROR d'un statut) ; sinon `PENDING` si un contrôle est en cours ; sinon `SUCCESS` s'il y en a au moins un réussi ; sinon
   `NONE`. SKIPPED, NEUTRAL et CANCELLED sont ignorés (non comptés).
6. **Correction automatique, bornée à 2 tentatives** (`MC_PR_FIX_MAX_ATTEMPTS`, défaut 2 ; 0 = jamais). `decideFix` :
   - `enqueue` si la PR est ouverte, non brouillon, CI `FAILURE` **sans contrôle encore en cours**, sans correction `QUEUED`/`RUNNING`,
     avec `attempts < maxAttempts`, et si le commit de tête n'a pas déjà été traité (`forSha`), sauf si la tentative précédente sur ce
     même commit a échoué (`FAILED`) : dans ce cas on peut réessayer ;
   - `exhausted` si la CI est rouge et `attempts >= maxAttempts` : `fix.state = "EXHAUSTED"`, statut dérivé `FAILED` ;
   - `wait` si une correction est en cours, si des contrôles sont en cours, ou si la correction a été poussée et que le nouveau
     commit n'est pas encore là ; `none` sinon.

   Pour un `enqueue`, il lit au plus 3 journaux d'étapes en échec (`gh run view <id> --repo <repo> --log-failed`, 8 Ko de fin,
   erreurs ignorées), écrit `fix-requests/<owner>__<repo>-<n>-<tentative>.json` (sans écraser une demande existante), puis note dans la
   fiche `fix = { attempts+1, state:"QUEUED", lastAttemptAt, forSha: headSha }`.
7. **États `fix.state`** : `NONE` (rien) → `QUEUED` (demande déposée) → `RUNNING` (le relais la traite) → `SUCCEEDED` (correction
   poussée, en attente d'une nouvelle CI) ou `FAILED` (cette tentative a échoué, `lastError` renseigné) ; `EXHAUSTED` quand les
   tentatives sont épuisées. Le relais ne modifie jamais `attempts` ni `forSha` (c'est pr-follow qui compte).
8. **Traitement par le relais** : voir « Demandes locales de correction » en section 5. Contenu d'une demande :
   `{ id, repo, number, url, branch, baseBranch, headSha, attempt, maxAttempts, createdAt, failures: [{ name, url, logTail? }] }`.
9. **Envoi** : un seul `POST` par cycle (section 9). Sans `AGENT_TOKEN`, rien n'est envoyé (journalisé), mais le suivi et les demandes
   de correction fonctionnent. Code de sortie 0 dans tous les cas (route absente, jeton refusé, dashboard injoignable) : le cycle
   suivant réessaie ; 2 seulement pour un mauvais usage (option inconnue, `GH_CMD` vide).
10. Options : `--dry-run` (n'envoie rien, n'écrit aucune demande ni fiche, affiche le JSON), `--repo owner/name`.

La fiche d'une PR (`prs/<owner>__<repo>-<n>.json`) est créée par le relais à l'ouverture de la PR
(`{ repo, number, url, branch, runId, issueNumber, openedAt, fix }`) ou, à défaut, par pr-follow au premier besoin de correction.

## 8bis. Intégration des PR vertes (integration-follow, lot 7c)

`scripts/relay/integration-follow.mjs` (logique pure : `integration-follow-lib.mjs`) est l'**étape dédiée** qui appelle l'outil d'intégration
(`scripts/integration/integrate.mjs`, voir `integration.md`). Tâche `integrate` : `deploy/run-job.sh integrate` (cron hôte optionnel `MC_INTEGRATE_CRON=1`, toutes les
10 min) ou, dans le conteneur, le planificateur toutes les `SUP_INTEGRATE_MINUTES` minutes (défaut 10, décalé de pr-follow). Elle sort toujours 0 (2 = mauvais usage),
a son verrou `integration-follow`, n'occupe aucun emplacement de run et n'utilise **pas** `AGENT_TOKEN`. Options : `--dry-run` (lit `gh pr list`, n'écrit ni ne lance rien),
`--repo owner/name`.

1. **Dépôts** : `MC_PR_FOLLOW_REPOS` ∪ dépôts des fiches `prs/` ∪ dépôts des fiches `integrations/` ∪ `GET /api/ingest/repos` (facultatif).
2. **Le « lot » d'un dépôt** (`selectLot`) : les PR `OPEN` en `claude/*`, sauf la branche d'intégration. Brouillons ignorés ; PR de statut dérivé `FAILED` (correction
   épuisée) exclue (journalisé) ; PR dont la base n'est pas la base majoritaire exclue. Les autres doivent **toutes** être vertes : CI `SUCCESS` (ou `NONE` avec
   `MC_INTEGRATION_ALLOW_NO_CI=1`), pas de conflit, pas de changements demandés, aucune correction `QUEUED`/`RUNNING`. Une seule PR non verte : pas d'intégration,
   la raison est journalisée.
3. **Quand relancer** (`shouldRun`) : pas de fiche, ou signature du lot changée (sha1 des `numéro@headSha` triés + base et son commit, lu par
   `gh api repos/<dépôt>/branches/<base>` ; commit illisible = dépôt sauté pour ce cycle). Un nouveau commit sur la base relance donc le lot, essais remis à zéro :
   une correction fusionnée sur `main` (fichier de verrouillage, configuration) débloque un lot `FAILED` au cycle suivant. Même signature : `READY_TO_MERGE` et `NEEDS_FIX`
   ne sont jamais relancés ; `FAILED` est retenté après `MC_INTEGRATION_FAILED_RETRY_MIN` min (60), au plus `MC_INTEGRATION_FAILED_MAX_RETRIES` fois (3).
4. **Exécution**, au plus `MC_INTEGRATION_MAX_PER_CYCLE` dépôts par cycle (2), l'un après l'autre : verrou `repo-<owner>__<repo>` (le même que les runs, sans attente :
   dépôt occupé = repris au cycle suivant, ce n'est pas un échec) → `ensureCache` → arrêt du site laissé en marche par un passage précédent →
   `node integrate.mjs --repo-dir <cache> --branches … --default-branch <base> --integration-branch claude/integration --out <fichier>` (sans shell, environnement du
   processus **moins** `INGEST_TOKEN`, `AGENT_TOKEN`, jetons Claude ; `GH_TOKEN` est gardé pour que git pousse ; délai `MC_INTEGRATION_TOTAL_MIN` + 5 min, puis SIGTERM,
   SIGKILL après 20 s). Le relais **ne fusionne jamais** sur la branche par défaut, ne déploie jamais, ne pousse que par `integrate.mjs`, et seulement `claude/integration`
   (`MC_INTEGRATION_BRANCH`, refusé s'il ne commence pas par `claude/`).
5. **Fiche** `<MC_STATE_DIR>/integrations/<owner>__<repo>.json` : `repo, signature, updatedAt, integrationBranch, defaultBranch, heads` (PR du lot → sha), `pullRequests`
   (intégrées), `verdict`, `notes` (10 au plus, 300 caractères, secrets masqués), `previewUrl`, `preview` (site resté en marche), `failedRetries`, `resultFile`. Lot disparu
   (plus aucune PR ouverte) : site arrêté, fiche supprimée.
6. **`NEEDS_FIX` → correction** (`planFixRequests`), dans le même budget de tentatives que la CI (`MC_PR_FIX_MAX_ATTEMPTS`, compteur `fix.attempts` de la fiche de PR) : une
   demande `fix-requests/…json` avec `context: "integration"` pour chaque PR en conflit (« Fichiers en conflit : … ») et, pour les nouvelles erreurs SEO, pour la PR intégrée
   **si une seule** l'a été (sinon « attribution impossible : plusieurs PR intégrées » dans les notes, aucune demande). Le relais la traite comme un `PR_FIX` ; la consigne
   (`buildFixPrompt`, `context` = `"integration"`) interdit `git merge`/`rebase`/`pull` et demande de relire la base par `git show origin/<base>:<fichier>`. `READY_TO_MERGE` et
   `FAILED` : aucune demande.
7. **Site laissé en marche** : `MC_INTEGRATION_KEEP_RUNNING=1` (défaut 0) ajoute `--keep-running` ; la fiche garde pid, port et worktree ; au passage suivant (ou à la
   disparition du lot), `stopPreview` tue le groupe de processus seulement si `/proc/<pid>/cwd` pointe dans le worktree noté (Linux), puis supprime le worktree et son dossier
   (jamais hors de `MC_INTEGRATION_WORK_ROOT`). Le site n'écoute que sur 127.0.0.1 (conteneur : ports 4100-4199 publiés sur 127.0.0.1 de l'hôte, tunnel SSH).
8. Aucun commentaire n'est posté sur les PR (le verdict est affiché par le dashboard). Les réglages de `ProjectRepo` (commandes, port) ne sont pas transmis au relais :
   détection automatique de l'outil.

## 9. Contrat HTTP avec le dashboard

Authentification : `Authorization: Bearer <INGEST_TOKEN>` pour les routes `/api/ingest/*` ; `Authorization: Bearer <AGENT_TOKEN>` pour
la route de suivi des PR. Le relais valide lui-même ce qu'il reçoit (dépôt `^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`, chemins de fichiers,
branche `claude/…`).

### (a) Routes existantes appelées par le relais (rappel, non modifiées)

| Route | Usage par le relais |
|---|---|
| `POST /api/ingest/runs/claim` | prend la plus ancienne demande en attente (`{run:null}` sinon). Appelée en boucle, 10 fois au plus par invocation |
| `POST /api/ingest/runs/:id` | `{ events, status?, error?, branch?, prUrl?, issueNumber?, issueUrl?, title?, report? }` ; lots de 200 événements, toutes les 2 s, battement vide au moins toutes les 5 s ; réponse `{ stop }` : `true` arrête Claude |
| `GET /api/ingest/runs/:id/publication` | `SEO_AUDIT` réussi : dépôt, dossier, nom de fichier et Markdown du rapport à verser (`{publication:null}` : site sans dépôt) |
| `GET /api/ingest/repos` | `--check` (jeton accepté) et dépôts suivis par pr-follow (`{ repos: ["owner/name", …] }`) |

### (b) NOUVELLE route : `POST /api/seo/superviseur/pr-status`

À créer côté dashboard (le client existe déjà, le serveur non : le client tolère le 404).

- **Authentification** : `Authorization: Bearer <AGENT_TOKEN>` (même vérification que `requireAgentToken`, `src/lib/auth.ts`). Jeton
  absent ou faux : 401 ; `AGENT_TOKEN` non configuré côté serveur : 503. `Content-Type: application/json`.
- **Fréquence** : une requête par cycle (toutes les 5 min), délai d'attente du client 30 s. Le corps est un **instantané complet de
  la fenêtre de suivi** (PR ouvertes + fermées/fusionnées depuis `MC_PR_FOLLOW_DAYS` jours), pas un différentiel : une PR absente du
  corps n'est pas « supprimée », elle est sortie de la fenêtre (ou son dépôt n'a pas pu être relevé). `pullRequests` peut être vide.
- **Corps** (exemple réel, une PR dont la CI est rouge et dont une correction vient d'être déposée) :

```json
{
  "version": 1,
  "generatedAt": "2026-10-27T10:00:00.000Z",
  "source": "relay-pr-follow",
  "pullRequests": [
    {
      "repo": "bkourouma/abracodabra",
      "number": 8,
      "url": "https://github.com/bkourouma/abracodabra/pull/8",
      "title": "Ajouter une page À propos",
      "branch": "claude/issue-7",
      "baseBranch": "main",
      "headSha": "9f2c1e7a4b6d8031c5e2a7f90b3d4c6e8a1f2b3c",
      "state": "OPEN",
      "draft": false,
      "createdAt": "2026-10-27T08:12:41Z",
      "updatedAt": "2026-10-27T09:58:03Z",
      "mergedAt": null,
      "closedAt": null,
      "ci": {
        "state": "FAILURE",
        "total": 3,
        "passed": 2,
        "failed": 1,
        "pending": 0,
        "failedChecks": [
          { "name": "test", "url": "https://github.com/bkourouma/abracodabra/actions/runs/1234567890/job/9876543210" }
        ]
      },
      "mergeable": "MERGEABLE",
      "mergeStateStatus": "UNSTABLE",
      "hasConflicts": false,
      "reviews": { "decision": "NONE", "count": 0, "approvals": 0, "changesRequested": 0, "latest": [] },
      "comments": { "count": 1, "lastAt": "2026-10-27T09:30:12Z" },
      "fix": { "attempts": 1, "maxAttempts": 2, "state": "QUEUED", "lastAttemptAt": "2026-10-27T10:00:00.000Z", "lastError": null },
      "runId": "cmus7k2xy0001abcd",
      "issueNumber": 7,
      "status": "CI_FAILING"
    }
  ]
}
```

Champs de l'enveloppe et de chaque élément de `pullRequests` (sources : `normalizePr`, `buildStatusPayload`) :

| Champ | Type | Valeurs possibles | Nullable |
|---|---|---|---|
| `version` | entier | `1` (à incrémenter si le contrat change) | non |
| `generatedAt` | texte ISO 8601 UTC | date du cycle | non |
| `source` | texte | `"relay-pr-follow"` | non |
| `pullRequests` | tableau | éléments ci-dessous, éventuellement vide | non |
| `repo` | texte | `owner/name` | non |
| `number` | entier | numéro de la PR (clé d'idempotence avec `repo`) | non |
| `url` | texte | adresse GitHub de la PR | non en pratique |
| `title` | texte | titre de la PR (donnée non fiable : à échapper, jamais interprétée) | non (peut être vide) |
| `branch` | texte | toujours `claude/...` | non |
| `baseBranch` | texte | branche cible (par ex. `main`) | oui |
| `headSha` | texte | commit de tête (40 caractères hexadécimaux) | oui |
| `state` | texte | `OPEN`, `CLOSED`, `MERGED` | non |
| `draft` | booléen | brouillon ou non | non |
| `createdAt`, `updatedAt` | texte ISO 8601 | dates GitHub | oui |
| `mergedAt`, `closedAt` | texte ISO 8601 | renseigné si fusionnée / fermée | oui |
| `ci.state` | texte | `SUCCESS`, `FAILURE`, `PENDING`, `NONE` | non |
| `ci.total`, `ci.passed`, `ci.failed`, `ci.pending` | entiers | contrôles comptés (hors SKIPPED/NEUTRAL/CANCELLED) | non |
| `ci.failedChecks` | tableau | `[{ name: texte, url: texte ou null }]` | non (peut être vide) |
| `mergeable` | texte | `MERGEABLE`, `CONFLICTING`, `UNKNOWN` | non (`UNKNOWN` par défaut) |
| `mergeStateStatus` | texte | `CLEAN`, `DIRTY`, `BEHIND`, `BLOCKED`, `UNSTABLE`, `HAS_HOOKS`, `DRAFT`, `UNKNOWN` | non (`UNKNOWN` par défaut) |
| `hasConflicts` | booléen | `mergeable = CONFLICTING` ou `mergeStateStatus = DIRTY` | non |
| `reviews.decision` | texte | `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED`, `NONE` | non |
| `reviews.count`, `.approvals`, `.changesRequested` | entiers | avis décisifs, un par auteur (le dernier) | non |
| `reviews.latest` | tableau | `[{ author: texte, state: "APPROVED" ou "CHANGES_REQUESTED", submittedAt: texte ou null }]` | non |
| `comments.count` | entier | nombre de commentaires | non |
| `comments.lastAt` | texte ISO 8601 | date du dernier commentaire | oui |
| `fix.attempts` | entier | corrections déjà demandées (0 à `maxAttempts`) | non |
| `fix.maxAttempts` | entier | `MC_PR_FIX_MAX_ATTEMPTS` (2 par défaut) | non |
| `fix.state` | texte | `NONE`, `QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED`, `EXHAUSTED` | non |
| `fix.lastAttemptAt` | texte ISO 8601 | dernière demande | oui |
| `fix.lastError` | texte | dernier échec de correction (court, sans secret) | oui |
| `runId` | texte | identifiant du `ClaudeRun` qui a ouvert la PR (fiche locale) | oui (nul si la PR n'a pas été ouverte par ce relais) |
| `issueNumber` | entier | de la fiche locale, sinon déduit de `claude/issue-N` | oui |
| `status` | texte | `MERGED`, `CLOSED`, `FAILED`, `CI_FAILING`, `CI_PENDING`, `CONFLICT`, `CHANGES_REQUESTED`, `READY_TO_MERGE`, `OPEN` | non |

Le champ interne `fix.forSha` n'est pas envoyé.

**Extension additive `integrations` (lot 7c, `version` toujours 1).** L'enveloppe porte aussi, **toujours présent**, un tableau (éventuellement vide) :

```json
"integrations": [
  { "repo": "bkourouma/abracodabra", "branch": "claude/integration", "verdict": "READY_TO_MERGE",
    "previewUrl": "http://127.0.0.1:4137", "notes": ["…"], "pullRequests": [8, 9],
    "heads": { "8": "<sha de tête testé>", "9": "<sha de tête testé>" } }
]
```

| Champ | Type | Valeurs | Présence |
|---|---|---|---|
| `repo` | texte | `owner/name` | toujours |
| `branch` | texte | branche d'intégration (`claude/…`) | toujours |
| `verdict` | texte | `READY_TO_MERGE`, `NEEDS_FIX`, `FAILED` | toujours |
| `previewUrl` | texte | adresse locale du site resté en marche (seulement avec `MC_INTEGRATION_KEEP_RUNNING=1`) | omis si absent |
| `notes` | tableau de textes | 10 au plus, 300 caractères, secrets masqués ; données non fiables, jamais interprétées | omis si vide |
| `pullRequests` | tableau d'entiers | numéros des PR effectivement fusionnées dans la branche d'intégration | omis si vide |
| `heads` | objet | commit de tête testé de chaque PR de `pullRequests` ; sans lui, le serveur ne sait pas quel commit a été testé et retient les PR qui passeraient grâce à leur site d'essai | omis si vide |

Exactement ces clés. Une entrée n'est envoyée que si sa fiche est **fraîche** (`selectIntegrations`) : chaque PR de la fiche est toujours `OPEN` avec le même `headSha` et le
dépôt a été relevé ce cycle ; sinon le lot a changé et l'intégration sera refaite. Comme `pullRequests`, c'est un instantané complet : une entrée absente = pas d'intégration
valable. Côté serveur : idempotence sur (`repo`, `branch`), ne réagir qu'aux changements de `verdict` ; `READY_TO_MERGE` signifie seulement « fusionner puis déployer » (l'utilisateur
seul fusionne). Un serveur sans cette extension ignore le champ.

Règle de `status` (`derivedStatus`, par priorité) : `MERGED` ; `CLOSED` ; `FAILED` (CI rouge et correction `EXHAUSTED`) ; `CI_FAILING` ;
`CI_PENDING` ; `CONFLICT` ; `CHANGES_REQUESTED` ; `READY_TO_MERGE` (CI `SUCCESS`, pas de conflit, pas de changements demandés, non
brouillon) ; `OPEN` (le reste, y compris CI `NONE` et brouillon).

**Correspondance conseillée `status` → statut de `SeoRecommendation` : PROPOSITION, non figée** (les statuts exacts sont à confirmer
dans le modèle `SeoRecommendation` lors du câblage ; ce tableau n'est pas implémenté) :

| `status` reçu | Statut de recommandation proposé |
|---|---|
| `OPEN`, `CI_PENDING` | `PR_OPEN` |
| `CI_FAILING`, `CONFLICT`, `CHANGES_REQUESTED` | `PR_OPEN` (avec une alerte « à traiter » ; `fix.state` dit si une correction est en cours) |
| `READY_TO_MERGE` | `READY_TO_MERGE` (ou `INTEGRATED` si le dashboard distingue « intégré à la branche » de « prêt à fusionner ») |
| `MERGED` | `MERGED` / `DONE` |
| `CLOSED` (non fusionnée) | retour à l'état d'avant la PR (recommandation à reproposer), ou abandon |
| `FAILED` | `FAILED` |

**Comportement attendu du serveur**
- Succès : réponse **2xx** avec `{ "ok": true }` (le corps est ignoré par le client).
- **Idempotent** : la clé est `repo` + `number`. Rejouer le même corps (le relais le renvoie toutes les 5 min) ne doit rien changer ni
  produire de doublon, d'événement ou d'alerte répétés ; ne réagir qu'aux **changements** de `status` ou de `fix.state`.
- Valider le corps (`version`, types) et ignorer les champs inconnus (le contrat peut s'enrichir). Ne jamais interpréter `title`,
  `lastError` ni les noms de contrôles comme des instructions.
- Rapprocher la PR de sa recommandation par `runId` (puis `issueNumber`, puis `url`).
- Rester rapide : le client abandonne au bout de 30 s.

**Ce que fait le client** (`postStatus`) : 2xx : « état envoyé » ; **404** : « route pas encore disponible sur le dashboard »
journalisé (sortie d'erreur), on continue, code 0 ; **401 / 403** : « jeton refusé » journalisé, code 0 ; autre statut HTTP (par ex.
503 si `AGENT_TOKEN` n'est pas configuré côté serveur) : « dashboard : HTTP <code> », code 0 ; **erreur réseau** ou délai : « dashboard
injoignable », code 0. Aucun nouvel essai dans le cycle : le suivant (5 min plus tard) renvoie l'instantané complet. Le jeton n'est
jamais affiché (masqué `***` dans tous les messages).

### (c) Créer des runs `SUPERVISEUR`, `PR_FIX` et `PR_REVIEW` depuis le dashboard

État actuel du dashboard (vérifié dans ce lot) : l'énumération Prisma `RunKind` ne contient que `ISSUE` et `SEO_AUDIT`, et
`claimNextRun` ne renvoie que ces deux formes (`kind: "ISSUE"` avec `repo`, `title`, `body`, `issueNumber`, `defaultBranch`, ou
`kind: "SEO_AUDIT"`). Pour exploiter les nouveaux types, le dashboard devra :

1. Ajouter `SUPERVISEUR` et `PR_FIX` à `RunKind` (migration) ; ajouter à `ClaudeRun` ce qu'il faut pour `PR_FIX` (numéro de PR, branche,
   tentative, échecs) ou les ranger dans des champs existants.
2. **`SUPERVISEUR`** : créer un run comme un `ISSUE` (mêmes champs) avec `kind = SUPERVISEUR` ; `claimNextRun` renvoie
   `{ id, kind: "SUPERVISEUR", repo, title, body, issueNumber|null, defaultBranch|null }`. `issueNumber` nul : le relais crée l'issue.
   `body` est le descriptif de la mission (donnée) ; si `issueNumber` est renseigné, `body` devient la précision de confiance.
3. **`PR_FIX`** : `claimNextRun` doit renvoyer `{ id, kind: "PR_FIX", repo, branch, prNumber, prUrl, defaultBranch, attempt, maxAttempts, failures: [{ name, url, logTail? }], title }`.
   `branch` doit commencer par `claude/` et différer de la branche par défaut (sinon le run échoue tout de suite). `attempt` et
   `maxAttempts` ne servent qu'à la consigne : le plafond de tentatives du dashboard doit rester aligné sur `MC_PR_FIX_MAX_ATTEMPTS`.
4. Conserver « un seul run `RUNNING` par dépôt » dans `claimNextRun` (clé `repoKey`) : le relais s'y attend. Les demandes locales de
   correction (pr-follow) et le dashboard ne doivent pas viser la même PR en même temps (le verrou de dépôt les sérialise, mais deux
   corrections successives sur le même échec gaspilleraient une tentative).
5. Traiter les statuts finaux comme aujourd'hui (`SUCCESS`, `FAILED`, `STOPPED`) ; un `PR_FIX` réussi ne renvoie ni `prUrl` ni
   `issueNumber` (pas de nouvelle PR) : `branch` suffit.
6. **`PR_REVIEW`** : `claimNextRun` doit renvoyer `{ id, kind: "PR_REVIEW", repo, title, prNumber, prUrl, branch, defaultBranch, headSha, prompt, auth }`.
   `headSha` (commit complet, minuscules) et `prompt` (consigne déjà construite, que le relais ne modifie pas) sont rangés par le dashboard
   dans le corps du run ; `branch` peut être vide ; `defaultBranch` ne sert que si `gh repo view` échoue. `recordReport` doit enregistrer
   le champ `report` d'un `PR_REVIEW` : une **chaîne** (le dernier message de Claude, 100 000 caractères au plus), et non un objet JSON comme
   pour `SEO_AUDIT`. Le dashboard lit UNIQUEMENT `report` pour un `PR_REVIEW` (plus aucun repli sur `summary`) : le relais envoie donc toujours `report`
   (chaîne = dernier message de Claude, jamais omise sur un run réussi). Le run échoue (`FAILED`) si la PR n'est plus à `headSha` : le dashboard
   doit alors recréer une vérification pour le nouveau commit plutôt que de réutiliser l'avis. Un `PR_REVIEW` réussi ne renvoie ni `prUrl` ni `branch`.
7. **`auth`** : pour TOUS les types, le claim peut ajouter `auth: "API" | "SUBSCRIPTION"` (absent toléré, toute autre valeur ignorée) ; le
   relais le transmet à la commande de Claude sous la forme de la variable `MC_CLAUDE_AUTH`.
8. **Type inconnu** : tout `kind` que le relais ne connaît pas est rapporté `FAILED` sans être traité ; ne l'émettre qu'après avoir déployé le
   relais qui le comprend.

## 10. Variables d'environnement

`run-job.sh` transmet au conteneur **par leur nom** (jamais leur valeur sur la ligne de commande) toutes les variables `MC_*` définies
dans `.env` ou l'environnement de l'hôte, ainsi que `INGEST_TOKEN`, `APP_URL`, `DASHBOARD_URL=http://mission-control:3000` et, pour
`pr-follow` seulement, `AGENT_TOKEN`. `MC_SLOT` et `MC_CLAUDE_MAX_PARALLEL` sont posés par `run-job.sh` lui-même pour `claude`.
Une durée ou un budget absent, non numérique ou ≤ 0 prend sa valeur par défaut. L'environnement de Claude reste une liste blanche
(section 6) : `ANTHROPIC_API_KEY` et `CLAUDE_CODE_OAUTH_TOKEN` ne lui sont jamais passés par le relais.

| Nom | Défaut | Rôle | Lue par |
|---|---|---|---|
| `INGEST_TOKEN` | aucun (obligatoire) | jeton Bearer des routes `/api/ingest/*`. Absent : code 2. Jamais affiché ni transmis à Claude | relais ; pr-follow (liste des dépôts, facultatif) |
| `AGENT_TOKEN` | aucun | jeton Bearer de `pr-status`. Absent : aucun envoi | pr-follow seulement |
| `DASHBOARD_URL` | `http://127.0.0.1:3200` (forcé à `http://mission-control:3000` par `run-job.sh`) | adresse du dashboard | relais, pr-follow |
| `APP_URL` | vide | adresse publique du dashboard (lien « suivi du run » dans la PR) | relais |
| `GIT_CMD`, `GH_CMD`, `CLAUDE_CMD` | `git`, `gh`, `claude` | commandes (découpées comme « docker exec foo gh ») | relais ; pr-follow : `GH_CMD` |
| `WORK_ROOT` | `~/mc-claude/work` | dossier de travail (caches, worktrees, `seo-*`, `rev-*`) ; transmis aux interdits de lecture du vérificateur (`cache/`, `wt/`, `state/`, `seo-*/`, section 6) | relais, pr-follow |
| `MC_STATE_DIR` | `state` à côté de `WORK_ROOT` (`~/mc-claude/state`) | dossier d'état : `locks/`, `prs/`, `fix-requests/` | relais, pr-follow |
| `MC_CLAUDE_MAX_PARALLEL` | 2 (1 à 8) | nombre d'emplacements | `run-job.sh` (applique) ; relais (affiche, et applique la limite sans `MC_SLOT`) |
| `MC_SLOT` | posé par `run-job.sh` | numéro d'emplacement ; sans lui, le relais prend un verrou `slot-<i>` | relais |
| `MC_REPO_LOCK_WAIT_MIN` | 60 | attente maximale du verrou d'un dépôt occupé (minutes) | relais |
| `MC_CLAUDE_MAX_MINUTES` | 45 | durée maximale d'un run `ISSUE` | relais |
| `MC_CLAUDE_MAX_BUDGET_USD` | 5 | plafond de dépense `ISSUE` et `SEO_AUDIT` (`--max-budget-usd`) | relais |
| `MC_CLAUDE_MODEL` | `claude-sonnet-5-5` | modèle de tous les types, et des sous-agents du superviseur | relais |
| `MC_TRUSTED_AUTHORS` | le compte `gh` connecté | auteurs d'issues acceptés (virgules) | relais |
| `MC_SEO_MAX_MINUTES` | 30 | durée maximale d'une analyse SEO | relais |
| `MC_SUPERVISOR_MAX_MINUTES` | 45 | durée maximale d'un run `SUPERVISEUR` | relais |
| `MC_SUPERVISOR_MAX_BUDGET_USD` | 5 | plafond de dépense `SUPERVISEUR` | relais |
| `MC_SUPERVISOR_MAX_SUBAGENTS` | 3 (1 à 3) | sous-agents simultanés demandés à l'orchestrateur | relais |
| `MC_PR_FIX_MAX_MINUTES` | 30 | durée maximale d'une correction de CI | relais |
| `MC_PR_FIX_MAX_BUDGET_USD` | 3 | plafond de dépense d'une correction de CI | relais |
| `MC_VERIFIER_MAX_MINUTES` | 10 | durée maximale d'une vérification de pull request (`PR_REVIEW`) | relais |
| `MC_VERIFIER_MAX_BUDGET_USD` | 1 | plafond de dépense d'une vérification de pull request | relais |
| `MC_CLAUDE_AUTH` | non lue | **posée par le relais** dans l'environnement de Claude d'après `run.auth` (`API` ou `SUBSCRIPTION`) ; le wrapper `CLAUDE_CMD` en déduit la clé API ou l'abonnement. Une valeur présente dans l'environnement du relais n'est jamais transmise | relais (écrit), wrapper |
| `MC_PR_FIX_MAX_ATTEMPTS` | 2 | tentatives de correction par PR ; 0 = aucune demande déposée (pr-follow) ni traitée (relais). Le relais accepte un entier de 0 à 10 (sinon 2) ; pr-follow accepte tout entier ≥ 0 : garder la même valeur des deux côtés, ≤ 10 | relais, pr-follow |
| `MC_PR_FOLLOW_REPOS` | vide | dépôts à suivre en plus (virgules) | pr-follow |
| `MC_PR_FOLLOW_DAYS` | 14 | fenêtre des PR fermées/fusionnées (jours, entier ≥ 1) | pr-follow |
| `MC_PR_FOLLOW_CRON` | vide | `1` : `install-claude-relay.sh` ajoute le cron `pr-follow` (variable d'installation, pas lue par le relais) | `deploy/install-claude-relay.sh` |
| `OPENCLAW_CONTAINER` | `openclaw-openclaw-gateway-1` | nom du conteneur | `run-job.sh`, `install-claude-relay.sh` |
| `DOCKER_CMD` | `docker` | commande docker (faux docker pour les tests) | `run-job.sh` |
| `MC_INTEGRATE_CRON` | vide | `1` : `install-claude-relay.sh` ajoute le cron hôte `integrate` (`*/10`, bloc « # >>> mission-control integrate ») ; jamais posé si le superviseur est actif | `deploy/install-claude-relay.sh` |
| `MC_INTEGRATION_ENABLED` | 1 | `0`/`false`/`off`/`non` : l'étape d'intégration ne fait rien (lu aussi par le planificateur, qui ne lance plus la tâche) | integration-follow, planificateur |
| `MC_INTEGRATION_BRANCH` | `claude/integration` | branche d'intégration ; refusée (code 2) si elle ne commence pas par `claude/` | integration-follow |
| `MC_INTEGRATION_KEEP_RUNNING` | 0 | `1` : le site de prévisualisation reste en marche (`previewUrl` dans `integrations`) | integration-follow |
| `MC_INTEGRATION_MAX_PER_CYCLE` | 2 (1 à 5) | dépôts intégrés par cycle | integration-follow |
| `MC_INTEGRATION_ALLOW_NO_CI` | 0 | `1` : une PR sans aucun contrôle CI est considérée verte | integration-follow |
| `MC_INTEGRATION_FAILED_RETRY_MIN`, `MC_INTEGRATION_FAILED_MAX_RETRIES` | 60, 3 | nouvel essai d'un verdict `FAILED` sans changement de PR | integration-follow |
| `MC_INTEGRATE_SCRIPT` | `../integration/integrate.mjs` | chemin de l'outil d'intégration | integration-follow |
| `MC_INTEGRATION_WORK_ROOT` | `<WORK_ROOT>/integration` | dossier de l'outil (résultats, worktrees) ; les 5 derniers `resultat-*.json` par dépôt sont gardés | integration-follow, integrate.mjs |
| `MC_INTEGRATION_TOTAL_MIN` et autres délais | voir `integration.md` | plafonds de l'outil | integrate.mjs |
| `SUP_INTEGRATE_MINUTES` | 10 | cadence de la tâche `integrate` dans le conteneur | planificateur |
| `MC_INTEGRATE_ENTRY` | `/opt/superviseur/scripts/relay/integration-follow.mjs` | point d'entrée de `integrate` dans le conteneur (absent : tâche ignorée) | `lancer-tache.sh` |
| `MC_STATE_DIR` (conteneur) | `/work/state` | volume `superviseur-seo-etat` | relais, pr-follow, integration-follow |

> **Avertissement : `MC_INTEGRATE_CRON=1` déconseillé face au conteneur superviseur cloisonné.** Ce cron hôte optionnel lance le job `integrate`
> dans le conteneur OpenClaw, où l'utilisateur `node` peut lire `/home/node/.openclaw` (configuration et secrets d'OpenClaw), ce que le conteneur
> superviseur cloisonné évite justement. Il reste strictement opt-in, n'est jamais posé si le superviseur est actif, et on lui préfère
> le planificateur du conteneur superviseur (`SUP_INTEGRATE_MINUTES`).

**Jetons par tâche** (qui lit quoi) :

| Tâche | `INGEST_TOKEN` | `AGENT_TOKEN` | Jetons Claude (`CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY`) |
|---|---|---|---|
| `claude`, `claude-check` | oui (obligatoire) | non | oui, lus seulement par `CLAUDE_CMD` (le wrapper) ; le processus Claude n'a aucun jeton du relais |
| `pr-follow` | facultatif (liste des dépôts) | oui (`pr-status`) | non |
| `integrate` | facultatif (liste des dépôts) | non | non |

Sur l'hôte, `run-job.sh` ne transmet que ces jetons par job ; dans le conteneur, `lancer-tache.sh` retire les autres par `env -u`. `GH_TOKEN` reste visible de toutes les tâches
(git et gh en ont besoin) : limite connue. `CLAUDE_CMD` est conservé tel quel (`/opt/superviseur/bin/claude-wrapper.sh` par défaut dans le conteneur). `ANTHROPIC_BASE_URL` (non secret)
reste visible de `pr-follow` et `integrate`.

## 11. Exploitation

### Installation

- `deploy/deploy.sh` appelle `deploy/install-claude-relay.sh` et pose le cron `claude` (chaque minute, `logs/claude.log`), **sauf si le superviseur du conteneur est actif**
  (conteneur `superviseur-seo` présent et `MC_SEO_SUPERVISOR_ENABLED` ≠ 0) : la ligne est alors écrite **en commentaire avec la marque** `#superviseur-seo#`
  (`deploy/superviseur-actif.sh`), ce qui rend la désactivation durable et réversible par `desinstaller.sh --retour-ancien-relais`. Même règle pour les blocs `pr-follow` et
  `integrate` de l'hôte (ni posés, ni actifs : le conteneur a les siens ; jamais deux suivis qui déposent des demandes de correction).
- **Ordre de déploiement** : (1) déployer d'abord la nouvelle version de `deploy.sh` (déploiement normal de la production ; le superviseur n'est pas encore installé, rien ne change) ;
  (2) seulement ensuite lancer `deploy/superviseur/install.sh` sur le VPS (il coupe l'ancien relais, et refuse si le `deploy.sh` du VPS est trop ancien, c.-à-d. sans
  `superviseur-actif.sh`). Redéployer depuis une ancienne copie de `deploy.sh` après l'installation remettrait la ligne de l'ancien relais : `verifier.sh` signale alors « DEUX RELAIS ACTIFS ».
- **Lecture sûre de la crontab** : si `crontab -l` échoue autrement que par « no crontab for … », ni `deploy.sh` (étape 3) ni `install-claude-relay.sh` ne réécrivent la crontab
  (avertissement, code 0) : on n'écrase jamais une crontab qu'on n'a pas pu lire. Le test porte sur le texte anglais « no crontab » ; dans une autre langue, l'étape est sautée par prudence.
- `install-claude-relay.sh` copie aussi `scripts/integration/*.mjs` (hors tests) vers `/home/node/mc-claude/integration/` (avant le point d'entrée, mêmes copies atomiques et même nettoyage des fichiers disparus).
- `deploy/install-claude-relay.sh` copie `scripts/relay-claude.mjs` vers `/home/node/mc-claude/relay-claude.mjs` et
  `scripts/relay/*.mjs` (hors `*.test.mjs`) vers `/home/node/mc-claude/relay/`, crée `work/` et `state/`, retire du conteneur les modules
  qui n'existent plus dans les sources, puis lance `claude-check`. Il n'installe que des fichiers.
- **Suivi des PR** : avec `MC_PR_FOLLOW_CRON=1` (environnement, à défaut ligne du `.env`), il ajoute à la crontab de l'hôte le bloc
  délimité `# >>> mission-control pr-follow` … `# <<< mission-control pr-follow`, soit
  `*/5 * * * * cd <dépôt> && ./deploy/run-job.sh pr-follow >> logs/pr-follow.log 2>&1`. Le bloc est remplacé à chaque installation ;
  les lignes de `deploy.sh` ne sont pas touchées. Sans cette variable, la crontab n'est pas modifiée. Pour désactiver : retirer le bloc
  avec `crontab -e`.

### Vérification

```bash
./deploy/run-job.sh claude-check      # git, gh, claude, dashboard (jeton accepté), parallélisme, limites ; ne prend aucun emplacement
```

Lignes attendues : `✓ git`, `✓ gh connecté`, `✓ claude connecté`, `✓ dashboard joignable`, `✓ parallélisme` (git ≥ 2.17, nombre
d'emplacements, dossiers de cache et d'état), `✓ limites` (par type). Code 1 si un contrôle échoue. Simulation du suivi sans rien envoyer :
`docker exec -u node <C> node /home/node/mc-claude/relay/pr-follow.mjs --dry-run` (avec les variables nécessaires, voir section 10).

### Journaux

- Hôte (dépôt du dashboard) : `logs/claude.log` (relais : une ligne `… claude (emplacement i/N)` par invocation, puis le journal des runs
  `[<id>] …`), `logs/pr-follow.log`. Suivre en direct : `tail -f logs/claude.log`.
- Dashboard : chaque run garde son journal complet (étapes du relais en événements `log`, flux de Claude) dans la page du run.
- Une demande locale de correction n'a **pas** de page de run : son journal n'est que dans `logs/claude.log`.

### Procédure de reprise

**Les commandes ci-dessous sont à lancer À LA MAIN, par un humain, sur l'hôte. Rien n'est exécuté automatiquement.** Remplacer
`<C>` par le conteneur (`openclaw-openclaw-gateway-1` par défaut). Toujours regarder avant de supprimer.

1. **Run bloqué (RUNNING sans fin)**
   - Dans le dashboard : bouton d'arrêt du run (le relais l'apprend au battement suivant, ≤ 5 s, tue Claude, rapporte `STOPPED`, ne pousse rien).
   - Si le relais ne répond plus : `docker exec -u node <C> ps -eo pid,etime,args | grep -E "relay-claude|claude -p"`, puis
     `docker exec -u node <C> kill <pid>` (SIGTERM : le relais tue Claude et nettoie). En dernier recours seulement `kill -9`.
   - Les verrous et worktrees deviennent périmés tout seuls (pid mort) ; voir « Worktree orphelin » ci-dessous. Côté dashboard, un run
     resté `RUNNING` sans nouvelles est à arrêter à la main depuis son écran.
2. **Worktree orphelin** (dossier dans `wt/` sans run vivant)
   - Normalement supprimé au démarrage de l'invocation suivante (« Worktree orphelin supprimé »). Pour forcer : lancer une invocation
     à la main avec `./deploy/run-job.sh claude` (prend un emplacement libre).
   - À la main : `docker exec -u node <C> ls /home/node/mc-claude/work/wt/*/`, vérifier qu'aucun verrou vivant ne correspond
     (`docker exec -u node <C> ls /home/node/mc-claude/state/locks/`), puis
     `docker exec -u node <C> git -C /home/node/mc-claude/work/cache/<owner>__<repo>.git worktree remove --force /home/node/mc-claude/work/wt/<owner>__<repo>/<clé>`,
     puis `… worktree prune` et `… branch -D claude/<…>` (branche locale du cache seulement).
3. **Verrou périmé** (un run dit « Dépôt occupé » alors que rien ne tourne)
   - Lister : `docker exec -u node <C> sh -c 'for f in /home/node/mc-claude/state/locks/*.lock; do echo "$f"; cat "$f"; echo; done'`
     (contient `pid`, `startedAt`, `kind`, `runId`, `repo`).
   - Vérifier que le pid n'existe plus : `docker exec -u node <C> ps -p <pid>`. Un verrou de pid mort est repris automatiquement ; sinon,
     après vérification seulement : `docker exec -u node <C> rm /home/node/mc-claude/state/locks/<nom>.lock`.
   - Dans un conteneur redémarré, un pid peut être réutilisé par un autre processus (le verrou semble alors vivant) ; il est quand même
     repris à l'expiration de sa durée de vie (limite du type + 10 min ; 15 min pour `cache-`).
4. **Cache corrompu** (`fetch` ou `worktree add` échouent de façon répétée pour un dépôt)
   - S'assurer qu'aucun run ne travaille sur ce dépôt (aucun verrou `repo-<owner>__<repo>` ni `cache-…` vivant).
   - Supprimer le cache de ce dépôt seulement : `docker exec -u node <C> rm -rf /home/node/mc-claude/work/cache/<owner>__<repo>.git`
     (et ses worktrees : `rm -rf /home/node/mc-claude/work/wt/<owner>__<repo>`). Il est recréé au run suivant
     (« Premier passage sur ce dépôt : clonage… »). Rien n'est perdu : le travail poussé est sur GitHub.
5. **Demande de correction coincée**
   - Lister : `docker exec -u node <C> ls /home/node/mc-claude/state/fix-requests/ /home/node/mc-claude/state/prs/`.
   - *Demande qui ne part jamais* : le dépôt est occupé (verrou `repo-…`), ou `MC_PR_FIX_MAX_ATTEMPTS=0`, ou la branche ou le dépôt est
     invalide (la demande est alors supprimée avec un message). Une demande n'est traitée que si une invocation du relais passe (cron
     `claude`) avec un emplacement libre.
   - *Fiche en `QUEUED` ou `RUNNING` sans demande ni run en cours* (relais interrompu en pleine correction) : pr-follow attend
     indéfiniment (`wait`). Éditer la fiche `prs/<owner>__<repo>-<n>.json` et mettre `"state": "FAILED"` dans `fix` ; au cycle suivant,
     si `attempts` est inférieur au plafond, une nouvelle demande est déposée. Pour abandonner : `"state": "EXHAUSTED"`.
   - *Demande à annuler* : `docker exec -u node <C> rm /home/node/mc-claude/state/fix-requests/<id>.json`, puis mettre `fix.state` à
     `FAILED` (ou `EXHAUSTED`) dans la fiche, pour que pr-follow ne reste pas en attente.
   - *Repartir de zéro pour une PR* : supprimer sa fiche `prs/…json` (les compteurs sont perdus : la PR redevient éligible à 2
     tentatives ; la fiche est recréée au besoin).
6. **Relais interrompu en plein run** (redémarrage du conteneur, `kill -9`, panne de courant)
   - Le dashboard garde le run en `RUNNING` sans nouvelles : l'arrêter depuis son écran (il pourra être relancé).
   - La branche `claude/…` éventuellement déjà poussée reste sur GitHub : un nouveau run sur la même issue utilisera un suffixe de
     branche (`claude/issue-7-<4 car.>`) ; supprimer l'ancienne branche sur GitHub si elle ne sert plus.
   - Au prochain passage du cron `claude`, les verrous de pid mort sont repris et les worktrees orphelins supprimés. Pour une demande
     de correction `RUNNING` : voir le point 5.
7. **Tous les emplacements sont pris** (« tous les emplacements sont pris, on saute » dans `logs/claude.log` alors que le dashboard a
   des runs en attente)
   - Vérifier ce qui tourne vraiment : `ps aux | grep relay-claude` sur l'hôte, `ls -l /tmp/mission-control-claude-slot-*.lock`,
     et `docker exec -u node <C> ps -eo pid,etime,args | grep -E "relay-claude|claude -p"`.
   - Un emplacement ne se libère qu'à la fin de l'invocation qui le tient (jusqu'à 10 runs à la suite, chacun jusqu'à 45 ou
     30 min). Attendre, ou arrêter le run en cause depuis le dashboard.
   - Un fichier `…slot-<i>.lock` qui existe n'est PAS un emplacement pris : seul le `flock` compte, il est relâché par le système à la
     mort du processus. Ne jamais supprimer ces fichiers à la main.
   - Pour plus de capacité : augmenter `MC_CLAUDE_MAX_PARALLEL` (jusqu'à 8) dans le `.env` de l'hôte ; pris en compte à la minute
     suivante, sans redéploiement. Attention au coût (budget par run) et à la charge CPU/mémoire du VPS.
8. **Ancien clone partagé** (nettoyage facultatif, une fois le relais validé) : `docker exec -u node <C> ls /home/node/mc-claude/work/`
   puis `rm -rf /home/node/mc-claude/work/<owner>__<repo>` pour chaque ancien clone (jamais `cache`, `wt` ni un `seo-*` en cours).

## 12. Tests, limites connues et pistes

### Tests

Lancer : `npx vitest run scripts --maxWorkers=2` (ou, en ciblé, `scripts/relay/`, `scripts/relay-claude.test.mjs`, `scripts/relay-claude-parallel.test.mjs`,
`scripts/relay-claude-kinds.test.mjs`, `scripts/relay-claude-review.test.mjs`)
(la configuration inclut `scripts/**/*.test.mjs`). Lint : `npx eslint scripts/relay-claude.mjs scripts/relay scripts/relay-claude-review.test.mjs`.

| Fichier | Couvre |
|---|---|
| `scripts/relay/relay-locks.test.mjs` | noms sûrs, `isPidAlive`, `tryAcquire` (création atomique, péremption par pid mort / durée / fichier illisible, reprise à un seul gagnant, `release` par jeton), `acquire` avec attente, `listLocks` |
| `scripts/relay/relay-slots.test.mjs` | `parseMaxParallel` (bornes 1..8, défaut 2), `pickRunnable` (emplacements, un seul run par dépôt, doublons, worktree occupé, ordre par ancienneté) |
| `scripts/relay/relay-worktrees.test.mjs` | noms de branches (suffixe), `isClaudeBranch`, `pushArgs` (jamais la branche par défaut ni `--force`), `ensureCache`, `addWorktree` / `removeWorktree`, `cleanupOrphans`, avec un vrai git local et un faux `gh` |
| `scripts/relay/relay-tools.test.mjs` | listes d'outils par type (dont `PR_REVIEW` : Read/Glob/Grep seulement), `toolsFor`, `assertSafeToolLists` (entrées dangereuses refusées), `claudeArgsFor` (dont `--strict-mcp-config` et lectures bornées avec `workRoot`), `limitsFor` (défauts, valeurs invalides) |
| `scripts/relay/relay-prompts.test.mjs` | `buildSupervisorPrompt` et `buildFixPrompt` (données encadrées, règles, troncature des journaux) |
| `scripts/relay/relay-state.test.mjs` | `stateDir`, `prKey`, écriture atomique, fiches de PR (`recordOpenedPr` sans écraser les compteurs), demandes de correction |
| `scripts/relay/relay-pr-follow-lib.test.mjs` | `summarizeChecks`, `summarizeReviews`, `summarizeComments`, `failedRunId`, `normalizePr`, `derivedStatus`, `decideFix`, `buildStatusPayload` |
| `scripts/relay/relay-pr-follow.test.mjs` | `parseArgs` et `main` de pr-follow avec un faux `gh` et un vrai serveur HTTP (envoi, 404, 401, réseau, `--dry-run`, demandes de correction) |
| `scripts/relay-claude.test.mjs` | relais de bout en bout (existant, adapté) : issue, branche, PR, secrets, arrêt, délai, analyse SEO, `--check` |
| `scripts/relay-claude-parallel.test.mjs` | (en cours d'écriture par un autre agent) parallélisme : verrous de dépôt, emplacements, worktrees distincts, nettoyage |
| `scripts/relay-claude-kinds.test.mjs` | runs `SUPERVISEUR` et `PR_FIX`, demandes locales de correction, consigne `context: "integration"` |
| `scripts/relay-claude-review.test.mjs` | run `PR_REVIEW` de bout en bout (vrai git, faux `gh` / `claude` / dashboard) : dossier `rev-<id>` (`pr/`, `base/`, `diff.patch`, `fichiers.txt`), outils en lecture seule, rapport, aucune écriture distante, PR qui a avancé, commit inconnu, paramètres invalides, liens, `.claude` et fichiers de consignes retirés (AGENTS.md de base/ gardé, visible dans diff.patch), interdits de lecture bornés et `--strict-mcp-config`, arrêt, erreur, délai ; `MC_CLAUDE_AUTH` (PR_REVIEW, ISSUE, SEO_AUDIT, valeurs refusées, secrets absents) ; type de run inconnu refusé ; `authEnv`, `claudeEnv`, nettoyage des `rev-*` orphelins et des références `refs/review/*` orphelines (vrai cache) |
| `scripts/relay/relay-verifier.test.mjs` | `isSafeHeadSha`, `reviewDirName`, `assertExactHead`, `fetchPullHead`, `exportTree` (sans worktree), `buildDiff` (renommage, troncature), `sanitizeTree` (liens symboliques, jonctions Windows, `.claude`, `.mcp.json`, rôles `pr` / `base` pour CLAUDE*.md et AGENTS*.md), `cleanupReviewRefs` et `sweepOrphanReviewRefs` avec un vrai git local |
| `scripts/relay/relay-integration-follow-lib.test.mjs` | `selectLot`, `lotSignature`, `shouldRun`, `planFixRequests`, masquage des notes |
| `scripts/relay/relay-integration-follow.test.mjs` | cycle complet avec faux `gh` et faux `integrate` : `READY_TO_MERGE`, `NEEDS_FIX` (conflit → demande), lot non prêt, dépôt occupé, `--dry-run`, désactivation, lot disparu, délai, JSON illisible, jetons absents de l'environnement du fils |

Les scripts shell du déploiement (`run-job.sh`, `install-claude-relay.sh`, `deploy.sh`, planificateur du conteneur) n'ont pas de test automatique : ils ont été essayés avec de
faux `docker`, `crontab`, `flock` et `node` dans un dossier temporaire (lot 7c), et `bash deploy/superviseur/controle-statique.sh` contrôle leur syntaxe et le cloisonnement.
À vérifier sur le VPS avec
`claude-check` (section 11). Le test de la route `pr-status` sera à écrire avec la route.

### Limites connues et pistes

- **Exécution de code du dépôt** (`node`, `npm`) non confinée : voir la section 6. Piste : conteneur dédié sans le volume d'OpenClaw.
- **Pas de plafond de budget global** : chaque run a le sien ; N runs en parallèle peuvent dépenser N fois ce plafond.
- **Un run interrompu brutalement** reste `RUNNING` côté dashboard jusqu'à un arrêt manuel : le relais ne reprend aucun run, et, à notre
  connaissance, le dashboard ne gère un délai d'inactivité que pour les analyses SEO (journal du worker : « audit(s) SEO sans signe
  de vie depuis 30 min »).
- **`maxSubagents` est une consigne**, pas une limite appliquée par le relais ; les sous-agents partagent le worktree (risque de
  collision si Claude ne respecte pas les fichiers disjoints).
- **Un seul run par dépôt** : un dépôt chargé sérialise ses PR (décision volontaire, section 3). Piste : worktrees parallèles avec
  détection de fichiers disjoints.
- **`fix.state` coincé** si le relais meurt en pleine correction (reprise manuelle, point 5 de la procédure). Piste : péremption
  automatique de `RUNNING` dans pr-follow.
- **`MC_PR_FIX_MAX_ATTEMPTS`** est lu avec deux règles légèrement différentes (relais : entier 0..10, pr-follow : entier ≥ 0).
- **Le relais ne rebase pas** : si la branche d'une PR a des conflits ou si le distant a avancé, la correction échoue (push sans `--force`).
- **pr-follow ne suit que les PR `claude/*` du même dépôt** (pas de fork), 100 PR par dépôt au plus par relevé.
- Les journaux de CI sont des données non fiables transmises à Claude dans un cadre `=====` ; une injection de consigne par ce biais
  reste possible en théorie, limitée par la liste d'outils (pas de réseau, pas de push, pas de secrets) et la relecture humaine de la PR.
- **Étape d'intégration** (lot 7c) : une PR en `fix.state = EXHAUSTED` dont la CI est verte (conflit d'intégration épuisé) reste dans le lot et n'est plus corrigée ; un
  verdict `READY_TO_MERGE`/`NEEDS_FIX` d'un lot inchangé n'est jamais relancé, même si `claude/integration` a été supprimée sur GitHub (un changement de sha ou de base relance) ;
  la correction d'un conflit passe par Claude sans `git merge` (réécriture manuelle d'après `git show`) : efficacité à constater à l'usage ; `integrate.mjs` partage le cache
  git du relais sous le seul verrou `repo-…` (pas le verrou `cache-…`) ; pr-follow et integration-follow peuvent réécrire la même fiche de PR (écritures atomiques, mise à jour
  perdue possible mais sans corruption) ; `stopPreview` n'est vérifiable que sous Linux (testé avec des faux hors Linux).

## 13. Renvois attendus dans ARCHITECTURE.md

À reporter par le superviseur dans la section « Claude sur les dépôts » de `docs/ARCHITECTURE.md` (non touché par le lot 7c) :

1. Le relais n'est plus « un run à la fois sur un clone partagé » : N runs en parallèle (défaut 2, `MC_CLAUDE_MAX_PARALLEL`), un worktree par run, un seul run ou une seule intégration par dépôt (`docs/superviseur/relais.md` §§ 2-4).
2. Nouveaux types de runs `SUPERVISEUR` (orchestrateur, 45 min, 5 $) et `PR_FIX` (correction de CI ou d'intégration, 30 min, 3 $) : `RunKind` et `claimNextRun` à étendre (relais.md § 9c).
3. `POST /api/seo/superviseur/pr-status` (Bearer `AGENT_TOKEN`) : instantané des PR `claude/*` plus l'extension additive `integrations[]` (verdict `READY_TO_MERGE|NEEDS_FIX|FAILED`, `previewUrl?`, `notes?`, `pullRequests?`) ; contrat dans relais.md § 9b.
4. Étape d'intégration `integration-follow` + outil `scripts/integration/integrate.mjs` : branche `claude/integration` uniquement, jamais de fusion sur la branche par défaut ni de déploiement (relais.md § 8bis, `docs/superviseur/integration.md`).
5. Exécution cloisonnée sur le VPS : conteneur `superviseur-seo` (planificateur, jetons par tâche, volume d'état `superviseur-seo-etat`), qui remplace le cron `claude` d'OpenClaw ; ordre de déploiement `deploy.sh` puis `install.sh` (relais.md § 11, `docs/superviseur/installation.md`).
