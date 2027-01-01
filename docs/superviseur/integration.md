# Intégration des PR et prévisualisation hors production

Outil autonome `scripts/integration/integrate.mjs` (Node ≥ 20, ESM, **aucune dépendance**), appelable par le relais
(`scripts/relay-claude.mjs`) ou à la main. Pour **un** dépôt de site, il :

1. recrée la branche d'intégration (`claude/integration` par défaut) à partir de la branche par défaut à jour ;
2. y fusionne, dans l'ordre donné, les branches de PR (celles dont la CI est verte : le choix est fait par l'appelant) ;
   un conflit annule la fusion de **cette** branche, la note « conflit » et continue avec les suivantes ;
3. installe, construit et démarre le site dans un worktree git isolé, sur `127.0.0.1` uniquement ;
4. lance un test de fumée SEO sur la prévisualisation, comparé à la branche par défaut (avant/après) ;
5. pousse la seule branche d'intégration, arrête le site, nettoie ;
6. écrit un résultat JSON (sortie standard + fichier) avec un verdict `READY_TO_MERGE | NEEDS_FIX | FAILED` et un résumé
   Markdown en français prêt à être posté en commentaire de PR.

L'utilisateur ne fait que fusionner sur la branche principale et déployer : **l'outil ne fusionne jamais sur la branche
par défaut et ne la pousse jamais.**

## Modules

| Fichier | Rôle |
|---|---|
| `integrate.mjs` | Orchestrateur et ligne de commande (`runIntegration(opts)` exporté). |
| `core.mjs` | Logique pure : options, garde-fous sur les noms de branches, arguments du `git push`, verdict, résumé Markdown. |
| `git.mjs` | Opérations git (worktrees détachés, fusion avec annulation sur conflit, poussée gardée). |
| `preview.mjs` | Détection des commandes, plage de ports, environnement filtré, installation/construction/démarrage, arrêt de l'arbre de processus. |
| `smoke.mjs` | Test de fumée SEO : analyse HTML, anomalies, comparaison avant/après, pages déduites des fichiers modifiés. |
| `static-server.mjs` | Mini serveur statique (127.0.0.1) pour les sites sans serveur propre. |

Tests : `integration-core.test.mjs`, `integration-preview.test.mjs`, `integration-smoke.test.mjs`, `integration-smoke-jugement.test.mjs` (logique pure et petits
processus) et `integration-e2e.test.mjs` (dépôt factice : dépôt distant nu local, site statique, trois branches dont deux en
conflit, sans réseau).

## Ligne de commande

```bash
node scripts/integration/integrate.mjs --repo-dir /home/node/mc-claude/work/org__site \
  --branches claude/issue-12,claude/issue-14 --pages /,/tarifs --out /tmp/resultat.json
```

| Option | Rôle |
|---|---|
| `--repo-dir <dossier>` | **Obligatoire.** Clone local du dépôt. Son dossier de travail n'est jamais modifié (tout se passe dans des worktrees détachés ; aucune branche locale créée). |
| `--branch <nom>` / `--branches a,b` | **Au moins une.** Branches de PR à fusionner, dans l'ordre. Répétable. Toutes sous `claude/`. |
| `--remote <nom>` | Dépôt distant (défaut `origin`). |
| `--default-branch <nom>` | Branche par défaut ; sinon `refs/remotes/<remote>/HEAD`, puis `main`, puis `master`. |
| `--integration-branch <nom>` | Branche d'intégration (défaut `claude/integration`). **Toujours sous `claude/`**, jamais la branche par défaut : sinon erreur (verdict `FAILED`, rien n'est écrit). |
| `--page <chemin>` / `--pages a,b` | Pages du test de fumée. Défaut : `/` + les pages modifiées déductibles des fichiers changés (HTML statique, Next.js `app/` et `pages/`, Astro `src/pages/`), 20 au plus. |
| `--install-cmd` / `--build-cmd` / `--start-cmd` | Commandes (chaînes exécutées par un shell dans le worktree) ; `{port}` est remplacé dans la commande de démarrage. Chaque commande absente est détectée (voir plus bas). Correspondent à `ProjectRepo.installCommand/buildCommand/startCommand`. |
| `--preview-port <n>` | Port fixe, **qui doit appartenir à `MC_PREVIEW_PORT_RANGE` (défaut 4100-4199) et être libre** : sinon verdict `FAILED` avec un message clair (jamais un faux « prêt » dû à un autre service). Défaut : un port libre de la plage. Correspond à `ProjectRepo.previewPort`. |
| `--keep-running` | Laisse le site tourner après le test (PID noté dans `preview.pid`, `preview.keptRunning` du résultat) et conserve le worktree. |
| `--no-push` | Ne pousse pas la branche d'intégration. |
| `--no-baseline` | Pas de comparaison avec la branche par défaut (économise une installation et une construction). |
| `--out <fichier>` | Fichier du résultat JSON (défaut : `<work-root>/<dépôt>-<date>/resultat-integration.json`). |
| `--site-origin <adresse>` | Adresse publique du site (`https://exemple.fr`), pour juger les canonical. Défaut : déduite du dépôt distant s'il est l'un des sites suivis (`SITE_ORIGINS` dans `core.mjs`, copie du champ `origin` de [sites.json](sites.json)), sinon de l'hôte unique du sitemap. |
| `--work-root <dossier>` | Dossier de travail (défaut `MC_INTEGRATION_WORK_ROOT` ou `<temp>/mc-integration`). |
| `--help` | Affiche l'aide. |

Options acceptées sous la forme `--option valeur` ou `--option=valeur`.

**Codes de sortie** : `0` = résultat produit (lire `verdict`, même `FAILED` ou `NEEDS_FIX`) ; `1` = plantage inattendu ;
`2` = mauvais usage (message sur l'erreur standard) ; `130` / `143` = interrompu par `SIGINT` / `SIGTERM` (le résultat JSON, verdict `FAILED`
« Interrompu », est tout de même écrit et affiché). La sortie standard ne contient que le JSON ; les journaux vont sur l'erreur standard.

## Variables d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `MC_PREVIEW_PORT_RANGE` | `4100-4199` | Plage des ports de prévisualisation (1024–65535, 1000 ports au plus ; valeur invalide → défaut). |
| `MC_INTEGRATION_WORK_ROOT` | `<temp>/mc-integration` | Dossier de travail. Les dossiers `<dépôt>-<date>` (résultat, journaux) ne sont pas purgés par l'outil. |
| `GIT_CMD` | `git` | Commande git (découpée comme `OPENCLAW_CMD`, ex. `docker exec c git`). |
| `MC_INTEGRATION_INSTALL_TIMEOUT_MIN` | 10 | Délai de l'installation (minutes). |
| `MC_INTEGRATION_BUILD_TIMEOUT_MIN` | 10 | Délai de la construction (minutes). |
| `MC_INTEGRATION_START_TIMEOUT_S` | 60 | Délai pour que le site réponde (secondes). |
| `MC_INTEGRATION_PAGE_TIMEOUT_S` | 8 | Délai par page du test de fumée (secondes). |
| `MC_INTEGRATION_TOTAL_MIN` | 30 | Plafond global ; les délais d'étape sont réduits au temps restant. |
| `MC_INTEGRATION_LOG_CHARS` | 4000 | Taille maximale d'un extrait de journal dans le résultat. |

Aucun secret n'est lu : ni `INGEST_TOKEN`, ni jeton GitHub ne sont utilisés par l'outil. L'authentification de git (poussée)
est celle du compte déjà connecté dans l'environnement du relais.

## Détection des commandes

Dans le worktree, `package.json` et les fichiers de la racine déterminent :

| Type | Condition | Démarrage |
|---|---|---|
| `next` | dépendance `next` | `npx next start -H 127.0.0.1 -p {port}` |
| `astro` | dépendance `astro` | `npx astro preview --host 127.0.0.1 --port {port}` |
| `vite` | dépendance `vite` | `npx vite preview --host 127.0.0.1 --port {port} --strictPort` |
| `node` | script `start` | `npm start` (port transmis par `PORT` et `HOST`) |
| `static` | sinon | serveur statique inclus (`static-server.mjs`) : premier dossier parmi `dist`, `build`, `out`, `public`, `_site` qui contient un `index.html`, sinon la racine |

Installation : `package-lock.json` → `npm ci`, `pnpm-lock.yaml` → `pnpm install --frozen-lockfile`, `yarn.lock` → `yarn install --frozen-lockfile`,
sinon `npm install` ; sans `package.json`, pas d'installation. Construction : script `build` s'il existe. Les commandes passées en paramètre
l'emportent (`source: "parametre"`).

**Environnement des commandes** : liste blanche (`PATH`, `TEMP`…) plus `CI=1`, `HOST=127.0.0.1`, `PORT`, `NEXT_TELEMETRY_DISABLED`.
**`HOME` (et `USERPROFILE` sous Windows) est un dossier jetable** du passage, supprimé à la fin (sauf `--keep-running`) : le code du dépôt ne voit ni `~/.ssh`, ni `~/.config/gh`, ni `~/.npmrc`. Le cache npm du compte réel est conservé (`npm_config_cache`).
Toute variable dont le nom contient `TOKEN`, `SECRET`, `PASSWORD`, `KEY` est exclue. `NODE_ENV=development` pendant l'installation (pour les
outils de construction), `production` ensuite. `VERCEL_ENV` suit les mêmes valeurs imposées : le build et les sondes testent le contenu de production (robots indexable, brouillons masqués), même hors Vercel. Le serveur reste limité à la boucle locale ; cette valeur ne réalise aucun déploiement. Par exemple, EcoleDigitale impose aussi `VERCEL_ENV=production` dans son Dockerfile de production ; son mode preview interdit volontairement toute indexation.

Le choix automatique écarte les [ports interdits par Fetch](https://fetch.spec.whatwg.org/#port-blocking), dont **4190** dans la plage par défaut. Un port explicitement imposé et interdit est refusé avant le lancement du serveur : une écoute HTTP réussie ne suffit pas à le rendre utilisable par les sondes Fetch.

## Test de fumée SEO

**Règle de jugement** : une erreur exige une preuve. La prévisualisation tourne sans base de données ni secret : une page qui lit la base y
répond 500 sans que la PR y soit pour quelque chose. Pour un lien ou une cible (canonical, hreflang), ce qui n'a pas pu être vérifié (5xx,
accès refusé, délai, réseau) est donc un **avertissement**, sauf deux cas : la cible répond 200 sur la branche par défaut et 5xx sur la
branche (`target_server_error`, erreur), ou une cible **nouvelle** n'a pas été sondée faute de temps (contrôle incomplet, `FAILED`).
Une page **sondée** qui ne répond pas 200 reste une erreur ; elle n'est ignorée que si la branche par défaut rend le **même** statut, et
si ce n'est ni 404 ni 410, ou si la page est indisponible des deux côtés (5xx ou délai dépassé) (une page neuve en 500 est donc un défaut de la PR ; seule la page `/404` du site peut répondre 404).

Sur chaque page demandée (`GET`, 8 s, 2 Mo ; redirections suivies sur le serveur sondé, y compris vers la boucle locale ou un hôte du site, dont seul le chemin est repris) :

| Code | Niveau | Condition |
|---|---|---|
| `http_status` / `fetch_error` | erreur | statut ≠ 200, réseau ou délai |
| `page_empty` / `page_not_html` | erreur | réponse 200 sans contenu / qui n'est pas du HTML |
| `content_collapsed` | erreur | avant/après seulement : moins de 20 % du texte de la référence, si elle en avait au moins 500 caractères (texte de `<main>`, sinon de la page hors menu, en-tête et pied de page du site) |
| `title_missing` / `title_length` | erreur / avertissement | absent / hors 20–60 caractères |
| `description_missing` / `description_length` | erreur / avertissement | absente / hors 70–160 caractères |
| `h1_missing` / `h1_multiple` | erreur | aucun H1 / plus d'un H1 |
| `canonical_missing` / `canonical_invalid` | erreur | absente / non absolue |
| `canonical_out_of_origin` / `canonical_origin_unverified` | erreur / avertissement | vers un autre hôte que celui du site / domaine public du site inconnu |
| `canonical_target_error` / `canonical_target_unverified` / `canonical_target_noindex` | erreur / avertissement / erreur | cible locale en 404, 410 ou boucle de redirections / non vérifiable / en noindex |
| `noindex` / `noindex_header` | erreur | `noindex` (ou `none`) dans la balise robots/googlebot / dans l'en-tête `X-Robots-Tag` |
| `sitemap_page_missing` | avertissement | page absente du sitemap (Google n'exige pas d'y figurer) ; sans objet pour une page noindex ou si le sitemap n'a pas été lu en entier |
| `internal_link_broken` / `internal_link_unverified` | erreur / avertissement | lien interne en 404, 410 ou boucle de redirections / autre échec (un lien qui redirige vers un autre site est valide) |
| `internal_links_truncated` | avertissement | plus de 500 liens internes sur la page : le reste n'est pas vérifié par ce relevé |
| `target_server_error` | erreur | avant/après seulement : lien, canonical ou hreflang en 5xx alors que la cible répond 200 sur la branche par défaut |
| `hreflang_invalid_code` / `hreflang_duplicate` / `hreflang_invalid_url` | erreur | code de langue invalide / en double / adresse invalide |
| `hreflang_target_error` / `hreflang_target_unverified` / `hreflang_target_noindex` | erreur / avertissement / erreur | cible locale en 404, 410 ou boucle de redirections / non vérifiable / en noindex (10 cibles par page) |
| `hreflang_no_return` | erreur | la cible ne renvoie pas vers la page ; sans objet pour une page noindex |
| `robots_missing` / `robots_disallow_all` | erreur | `robots.txt` inaccessible / `Disallow: /` pour `*` |
| `sitemap_missing` / `sitemap_empty` | erreur / avertissement | `sitemap.xml` inaccessible / sans `<loc>` |
| `sitemap_other_host` | avertissement | le sitemap annonce un autre domaine que celui du site |
| `probe_budget_exceeded` | avertissement | temps épuisé : le message donne le nombre de liens et cibles non vérifiés ; toujours affiché, même si la référence est lente aussi |

Les valeurs reprises d'une page (canonical, liens) sont tronquées à 200 caractères ; dans le Markdown, aucune ne devient un lien cliquable.

**Hôtes du site** : la boucle locale (tout port : un site construit sans `NEXT_PUBLIC_SITE_URL` annonce `localhost`) et l'adresse publique
fournie ou déduite du dépôt. L'hôte du sitemap, s'il est unique, ne sert qu'à défaut d'adresse publique : une canonical et un sitemap partis
ensemble vers un autre domaine ne se valident pas l'un l'autre.

**Durée** : liens, cibles et sitemaps enfants partagent un budget de 3 minutes par relevé, qui démarre une fois les pages chargées, réduit au
temps restant de l'intégration. Les cibles nouvelles ne sont connues qu'après le relevé de la référence : s'il en reste de non vérifiées,
le site de la branche est redémarré (sans reconstruction) pour un **second passage** qui commence par elles, puis sonde les cibles connues
restantes, et reprend les liens déjà vérifiés. Ce passage n'a lieu que s'il reste plus de 60 s. S'il reste encore des cibles nouvelles, le verdict est `FAILED` ; s'il ne reste que des cibles déjà citées par la référence, c'est un avertissement.

Le test ne sonde que `127.0.0.1`, `localhost` ou `[::1]`.

**Avant/après** : sauf `--no-baseline`, la branche par défaut est aussi construite et démarrée (second worktree, autre port, puis arrêtée)
avec les mêmes pages. `comparison` distingue les anomalies **nouvelles** (seules celles de niveau erreur peuvent faire passer le verdict à
`NEEDS_FIX`), **existantes** (déjà sur la branche par défaut : n'empêchent pas de fusionner), **corrigées**, et liste les champs modifiés
(title, description, nombre de H1, canonical, noindex, statut).

- Une anomalie qui vise une cible (lien, hreflang) est identifiée par cette cible (`issue.target`) **sur tout le site** : un lien
  déjà cassé du menu n'est jamais reproché à une page neuve, et un deuxième lien cassé sur une page déjà imparfaite est bien vu.
  La canonical et `hreflang_no_return` restent propres à chaque page. Les cibles en erreur ou en 5xx de la branche sont vérifiées en
  priorité sur la référence, même si aucune de ses pages sondées n'y renvoie.
- `uncheckedNew` liste les cibles nouvelles non vérifiées, `uncheckedKnown` les cibles connues. Sans référence, toutes sont réputées nouvelles.
- Une cible en erreur que la référence cite déjà, mais n'a pas eu le temps de vérifier, est un avertissement.
- Si **toutes** les pages de la référence sont déjà en noindex, c'est la prévisualisation qui l'impose : une page neuve n'est pas condamnée.
  Un noindex nouveau sur une page existante reste une erreur, comme une page neuve en noindex sur un site indexable.

Si la référence ne démarre pas, la comparaison est ignorée (note dans
`baseline.note`) et toutes les erreurs de l'intégration comptent.

## Verdict

| Verdict | Quand |
|---|---|
| `READY_TO_MERGE` | Toutes les branches sont intégrées, le site s'installe, se construit et démarre, aucune **nouvelle** erreur SEO. Les avertissements ne bloquent pas. |
| `NEEDS_FIX` | Au moins un conflit ou une branche introuvable/refusée, une nouvelle erreur SEO, ou **une poussée refusée** (la branche d'intégration n'est pas publiée : jamais « prêt à fusionner »). Les branches sans conflit sont quand même intégrées et testées. |
| `FAILED` | La prévisualisation n'a pas pu être produite : erreur git, branche d'intégration interdite, port imposé hors plage ou occupé, installation/construction/démarrage en échec ou délai dépassé, test de fumée inexécutable, rien à intégrer, **interruption par signal**. Ou contrôle incomplet : aucune page sondée n'a rendu de HTML en 200, ou des liens ou cibles nouveaux n'ont pas pu être vérifiés. `FAILED` prime sur `NEEDS_FIX`, sauf pour un contrôle incomplet accompagné d'un défaut à corriger (`NEEDS_FIX`, car relancer ne le corrigerait pas). |

## Format du résultat JSON

```jsonc
{
  "version": 1,
  "startedAt": "…", "finishedAt": "…", "durationMs": 83000,
  "repoDir": "…", "remote": "origin",
  "defaultBranch": "main", "defaultSha": "…",
  "integrationBranch": "claude/integration", "integrationSha": "…",
  "branches": [{ "name": "claude/a", "status": "integree|conflit|deja_a_jour|introuvable|erreur", "detail": "…", "sha": "…" }],
  "conflicts": [{ "branch": "claude/b", "files": ["index.html"] }],
  "detection": { "kind": "next|vite|astro|node|static", "source": { "install": "detecte|parametre|aucun", … }, "notes": ["…"] },
  "pages": ["/", "/contact.html"], "siteOrigin": "https://exemple.fr", "previewPort": 4137,   // siteOrigin : null si inconnu
  "steps": {
    "install": { "name": "installation", "command": "npm ci …", "ok": true, "skipped": false, "exitCode": 0, "timedOut": false, "durationMs": 21000, "logExcerpt": "…" },
    "build": { … }, "start": { … }
  },
  "smoke": { "baseUrl": "…", "pages": [{ "path": "/", "status": 200, "analysis": { "title": "…", "h1Count": 1, … }, "issues": [] }],
             "robots": { … }, "sitemap": { … }, "issues": [{ "path": "/", "code": "…", "level": "error|warn", "message": "…", "target": "/cible" }], "errors": 0, "warnings": 1 },
  "baseline": { "ran": true, "note": null, "steps": { … }, "smoke": { … } },
  "comparison": { "hasBaseline": true, "newIssues": [], "existingIssues": [], "fixedIssues": [], "uncheckedNew": [], "uncheckedKnown": [], "changes": [{ "path": "/", "field": "title", "before": "…", "after": "…" }] },
  "push": { "done": true, "reason": null, "branch": "claude/integration" },
  "preview": null,            // ou { "keptRunning": true, "pid": 1234, "port": 4137, "url": "http://127.0.0.1:4137", "worktree": "…", "logFile": "…" }
  "verdict": "READY_TO_MERGE", "reasons": ["…"],
  "notes": ["…"],
  "summaryMarkdown": "## Intégration et prévisualisation — PRÊT À FUSIONNER …",
  "resultFile": "…/resultat-integration.json"
}
```

Les extraits de journal sont bornés (`MC_INTEGRATION_LOG_CHARS`) et les secrets courants (jetons, clés, mots de passe) y sont masqués. Depuis le lot 7c, **toutes** les chaînes du résultat (commandes `install`/`build`/`start`, motifs, notes, détails de branches, `baseline.note`, note d'écriture du fichier) et tout ce que l'outil journalise passent par `maskSecrets` avant l'écriture du JSON et du Markdown ; `maskSecrets` couvre aussi `--token xxx` / `--password` / `--secret` / `--api-key` / `--auth` (avec espace ou `=`), `Authorization: Basic …` (en plus de `Bearer`) et les jetons `npm_…`.

## Garde-fous

| Garde-fou | Mesure | Test |
|---|---|---|
| Jamais la branche par défaut | `assertWritableBranch` : la branche d'intégration doit être valide, sous `claude/`, différente de la branche par défaut, de `main`, `master`, `develop`, `HEAD`… Les branches à fusionner subissent le même filtre (une branche par défaut dans la liste est refusée sans bloquer les autres). Aucun checkout, aucune fusion ni commit hors d'un worktree détaché. | `integration-core.test.mjs`, `integration-e2e.test.mjs` (`main` inchangée sur le dépôt distant) |
| Poussée | Une seule forme : `git push [--force-with-lease=refs/heads/<br>:<sha>] <remote> HEAD:refs/heads/<br>`. Jamais `--all`, `--mirror`, `--delete`, `+refspec`. | `integration-core.test.mjs` |
| `--force-with-lease` | **Décision** : la branche d'intégration est reconstruite à chaque passage depuis la branche par défaut, son historique diverge donc de la précédente : un push simple serait refusé. Le « bail » est limité à cette branche et à l'empreinte lue **au début du passage, avant les fusions** (si quelqu'un la modifie pendant l'installation ou la construction, la poussée est refusée et le verdict passe à `NEEDS_FIX`, sans rien écraser). | `integration-e2e.test.mjs` (deuxième passage, modification concurrente) |
| Pas de poussée inutile | Rien n'est poussé s'il n'y a aucune branche intégrée, si le site ne démarre pas, si le passage est interrompu, ou avec `--no-push`. Une poussée refusée est notée (motif masqué) et donne `NEEDS_FIX`. | `integration-e2e.test.mjs` |
| Dossier du clone intact | Worktrees détachés dans `<work-root>` ; hooks git désactivés (`core.hooksPath`) pour que les branches fusionnées n'exécutent rien via git. | `integration-e2e.test.mjs` |
| Conflit | `git merge --abort` (et retour explicite à l'état de départ si besoin) ; les fichiers en conflit sont notés. | `integration-e2e.test.mjs` |
| Local seulement | Site démarré sur `127.0.0.1` ; port libre pris dans `MC_PREVIEW_PORT_RANGE` ; le test de fumée refuse toute autre adresse. | tests `preview` et `smoke` |
| Processus | Tous les processus lancés sont suivis par PID et arrêtés (arbre entier : groupe de processus sous Linux, `taskkill /PID … /T /F` sous Windows, jamais `/IM`), y compris en cas d'erreur ; seul `--keep-running` en laisse un : son PID reste suivi (donc arrêté en cas d'erreur ou de signal) jusqu'à ce qu'il soit noté dans `preview` du résultat. PID ≤ 1 refusé. Un site ne passe pour « prêt » que si le processus lancé est encore vivant après la première réponse HTTP (un autre service sur le port ne trompe donc pas l'outil). | `integration-preview.test.mjs`, `integration-e2e.test.mjs` |
| Signaux | `SIGINT` / `SIGTERM` : arrêt **coopératif**, pas de sortie immédiate. Les processus suivis sont arrêtés, l'étape en cours se termine, le `finally` supprime les worktrees `integration` et `baseline` (et leurs entrées `.git/worktrees/*`) ainsi que le `HOME` jetable, puis le JSON est écrit (verdict `FAILED`, motif « Interrompu »). Sortie forcée après 30 s si le nettoyage ne finit pas. Rien n'est poussé. | `integration-e2e.test.mjs` (signal pendant une installation lente) |
| Délais bornés | Installation, construction, démarrage, page et total ont chacun un plafond. | `integration-preview.test.mjs` |
| Secrets | Environnement des commandes filtré, `HOME` jetable ; journaux, erreurs, motifs, notes et détails de branches passent par `maskSecrets` (jetons, `MOT_DE_PASSE=…`, `https://utilisateur:mdp@hote`). Le résumé Markdown neutralise le contenu non fiable (titres de pages, journaux) : balises `<` `>` échappées, `@` désamorcé, clôtures ``` du journal neutralisées. L'outil n'affiche et ne lit aucun `.env`. | `integration-preview.test.mjs`, `integration-core.test.mjs` |

**Limite connue** (comme pour le relais) : `npm`/`node` exécutent du code du dépôt (installation, construction, démarrage). Ce code n'est pas
confiné ; seuls la liste blanche d'environnement et le `HOME` jetable l'empêchent de lire les secrets du processus et les identifiants du compte. Les branches intégrées proviennent de PR `claude/*`
ouvertes par le relais ; la relecture de la PR reste le filet de sécurité.

## Utilisation par le relais

Depuis le lot 7c, l'appel est fait par l'étape `scripts/relay/integration-follow.mjs` (tâche `integrate`, détail dans `docs/superviseur/relais.md` § 8bis) :

- elle choisit les branches : **toutes** les PR `claude/*` ouvertes du dépôt doivent être vertes (CI `SUCCESS`, pas de conflit, pas de changements demandés) ; une seule
  intégration à la fois par dépôt (verrou `repo-<owner>__<repo>` du relais, sans attente) ;
- elle lance `node integrate.mjs --repo-dir <cache git du relais> --branches … --default-branch <base des PR> --integration-branch claude/integration --out <fichier> [--keep-running]`
  (`--keep-running` seulement avec `MC_INTEGRATION_KEEP_RUNNING=1`), avec l'environnement du processus **sans** `INGEST_TOKEN`, `AGENT_TOKEN` ni jetons Claude (`GH_TOKEN` reste
  disponible pour la poussée de `claude/integration`, qui est la seule branche poussée) ; elle lit le fichier JSON de résultat (pas la sortie standard) ;
- le verdict, les motifs (`reasons` puis `notes`, 10 au plus, 300 caractères) et l'URL de prévisualisation sont enregistrés dans la fiche `<état>/integrations/<owner>__<repo>.json`, puis
  envoyés par pr-follow dans le champ `integrations` de `POST /api/seo/superviseur/pr-status` (`READY_TO_MERGE` | `NEEDS_FIX` | `FAILED`) ;
- `NEEDS_FIX` (conflit, ou nouvelle erreur SEO attribuable à une seule PR) dépose une demande de correction `PR_FIX` (`context: "integration"`) dans la limite de `MC_PR_FIX_MAX_ATTEMPTS` ;
- aucune fusion sur la branche par défaut, aucun déploiement, aucun commentaire posté sur les PR (`summaryMarkdown` reste dans le fichier de résultat) ;
- les réglages de `ProjectRepo` (`installCommand`, `buildCommand`, `startCommand`, `previewPort`, `integrationBranch`) ne sont pas encore transmis au relais : détection automatique des commandes, port libre de la plage, branche `claude/integration`.

Le verdict `READY_TO_MERGE` signifie : « fusionner la PR sur la branche principale, puis déployer » ; l'utilisateur seul fusionne.
