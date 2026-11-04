# Mission Control : état du dépôt et plan d'action

Date : 4 novembre 2026, heure d'Abidjan / UTC. Référence principale de l'analyse : `dc69f6a9ff80c5c5b65e91fe52444a4f8ba1e4bd`.

> Rapport de l'audit initial. La mise en œuvre a ensuite commencé sur `codex/fiabilisation-autopilote`, basée sur cette référence. Les vérifications du VPS, les corrections et les résultats plus récents sont consignés dans [le suivi d'implémentation](docs/superviseur/SUIVI-2026-11-04.md). Les mentions « non contrôlé » ci-dessous décrivent le périmètre initial.

## 1. Conclusion

Mission Control est devenu un centre de pilotage avec un module SEO étendu et une chaîne d'automatisation déjà développée. La priorité recommandée est de fiabiliser son exploitation sur les quatre sites, puis de consolider sa documentation et sa recette. Le handoff décrit surtout des travaux de mise en service et de diagnostic, pas un autopilote restant à construire.

Le dossier ouvert donne une image trompeuse de cet avancement : il est resté sur `feat/seo-analyse-sans-gsc`, commit `ff80d42` du 17 octobre. La version récente est dans `origin/master`, commit `dc69f6a` du 3 novembre. Le checkout ouvert est un ancêtre de cette version : **0 commit propre en avance, 281 commits en retard**. La branche locale `master` est également ancienne.

Le commit de `master` a été confirmé directement sur GitHub pendant cette analyse. Les PR #21 et #22 sont fusionnées. La [CI/CD 41738544129](https://github.com/bkourouma/mission-control/actions/runs/41738544129) de ce commit a terminé avec succès : installation, lint, génération des types Next, typecheck, tests, déploiement et contrôle du conteneur sain, terminé le 3 novembre vers 23:42 UTC. Cela confirme ce déploiement ; cela ne remplace pas un contrôle actuel du VPS et de sa réinstallation du 4 novembre.

## 2. Ce qui a été examiné

- État Git, historique, références et worktrees existants ; aucune branche n'a été changée.
- Inventaire et analyse statique de l'ensemble du code suivi dans `src` et `scripts`, pour les deux commits.
- Relecture des parcours et services structurants : authentification, mail, projets, sources SEO, worker, audits, rédaction IA, rapports, WordPress, superviseur, politique d'autonomie, vérificateur, fusion, déploiement, contrôles en ligne, retour arrière, relais et intégration Linux.
- Modèle Prisma, migrations, dépendances, scripts d'installation, conteneurs, workflow CI/CD et documentation.
- Handoff fourni, confronté au code récent et aux preuves GitHub disponibles.
- Contrôles locaux et tests ciblés décrits plus bas.

Il s'agit d'une cartographie complète et d'une relecture des flux critiques. Ce rapport ne prétend pas à une inspection humaine ligne par ligne de plus de 335 000 lignes de code et de tests, ni à une recette exhaustive de toutes les pages et intégrations.

N'ont pas été contrôlés en direct : connexion au dashboard, contenu de la base de production, journaux du superviseur, protections des quatre sites, PR des autres dépôts, secrets/configuration effective du VPS, appel payant aux API, parcours utilisateur dans le navigateur et essais Linux des sites. Leurs états ci-dessous sont donc attribués au handoff lorsqu'ils en proviennent.

## 3. Cartographie installée et conservée

**dependency-cruiser 18.7.2** est installé dans un dossier d'outillage indépendant. Le catalogue des plugins consulté n'a pas fourni d'analyseur de code local plus adapté. Aucun plugin externe n'a été connecté et aucun code n'a été envoyé à un service de cartographie.

L'outil est réutilisable : [guide et commandes](docs/code-map/README.md), [script](scripts/map-repository.mjs), [dépendance épinglée](tools/repository-map/package.json).

| Mesure | Checkout `ff80d42` | Version récente `dc69f6a` |
|---|---:|---:|
| Fichiers suivis | 339 | 2 308 |
| Fichiers de code `src/scripts`, hors tests | 240 | 1 450 |
| Lignes de code, commentaires et blancs compris | 27 086 | 189 007 |
| Fichiers de tests `src/scripts` | 37 | 748 |
| Lignes de tests, commentaires et blancs compris | 6 586 | 146 378 |
| Pages Next.js | 17 | 58 |
| Route Handlers | 63 | 210 |
| Méthodes HTTP explicitement exportées | 82 | 288 |
| Modèles Prisma | 24 | 84 |
| Migrations | 12 | 29 |

Cartes : [version récente](docs/code-map/dc69f6a/MAP.md) et [checkout ouvert](docs/code-map/ff80d42/MAP.md). Les cartes comportent routes, modèles, exports, dépendances et points de couplage. Aucun cycle d'imports n'a été signalé sur le périmètre analysé ; cette observation ne vaut pas validation fonctionnelle.

## 4. Architecture réelle

Stack déclarée : Next.js **16.3.7**, React **19.2.8**, TypeScript, Tailwind 4, composants Base UI / shadcn, React Query, Prisma **7.10** avec SQLite. Umami dispose de sa propre base PostgreSQL. Les guides Next.js installés sur la structure du projet et les Route Handlers ont été consultés.

```mermaid
flowchart TD
  UI[Interface Next.js : mails, projets, SEO, YouTube] --> API[Route Handlers et garde de session / CSRF]
  API <--> DB[(SQLite / Prisma)]
  WK[Worker : synchronisation et tâches planifiées] <--> DB
  DATA[Gmail, IMAP, Umami, GSC, GA4, DataForSEO, PageSpeed] --> WK
  API --> IA[OpenRouter : rédaction et analyses de contenu]
  DB --> RUN[File de runs Claude]
  RUN <--> REL[Superviseur isolé : Claude Code, git, gh]
  REL --> PR[Branches et pull requests GitHub]
  REL --> LOT[Intégration Linux et prévisualisation]
  LOT --> DB
  PR --> AUTO[Autopilote du worker : vérification puis fusion]
  AUTO --> CD[CI/CD du site]
  CD --> WEB[Site publié]
  WEB --> CHECK[Contrôles en ligne et retour arrière]
  CHECK --> DB
```

Ce schéma représente les responsabilités, pas toutes les requêtes réseau. Le superviseur accède au dashboard par son API publique avec jeton ; il n'accède pas à SQLite directement.

Les responsabilités se répartissent entre :

- **Web** : pages React, authentification et actions utilisateur via les routes. Certaines opérations longues de contenu/visibilité IA sont lancées dans le processus web et proposent une reprise ; elles ne sont pas toutes dans le worker.
- **Worker** : mails, imports SEO, positions, files d'audit, alertes, rapports, passages du superviseur, suivi des PR et cycle d'autonomie.
- **Superviseur isolé** : exécution de Claude Code, worktrees, suivi/correction des PR et essais d'intégration. Conteneur non root, racine en lecture seule, réseau et volumes propres, sans socket Docker ni volumes de production.
- **GitHub et CI/CD** : hébergement des branches/PR, contrôles et déploiements. Le jeton de fusion du dashboard est distinct du jeton de travail du superviseur.

Deux couches d'IA sont présentes : **OpenRouter** pour les outils de contenu du dashboard ; **Claude Code via le relais** pour les analyses confiées à un agent et les modifications de dépôts. L'analyse d'urgence des mails reste principalement heuristique.

## 5. Fonctionnalités présentes dans le code récent

| Domaine | Ce qui existe | Points d'entrée principaux |
|---|---|---|
| Accueil | Santé VPS, activités OpenClaw, mails importants, projets, messages et alertes | `/`, `src/lib/dashboard.ts` |
| Messagerie | Comptes Gmail OAuth et IMAP/SMTP, boîte unifiée, filtres, urgence, synchronisation/IDLE, lecture HTML nettoyée, pièces jointes, réponses et signatures | `/inbox`, `/accounts`, `src/lib/email/` |
| Projets | Kanban accessible, échéances, blocages, tâches depuis un mail, dépôts liés, suivi commits/PR/CI | `/projects`, `src/lib/projects.ts`, `src/lib/repos.ts` |
| Agents et sessions | Demandes Claude, file d'attente, journal d'outils/coûts, arrêt, PR ; sessions PC/cloud | `/runs/[id]`, `/sessions`, `src/lib/claude-runs.ts`, `scripts/relay-claude.mjs` |
| YouTube | Chaînes propres et concurrentes, synchronisation, statistiques, vidéos, alertes, idées et traductions de métadonnées sur chaîne autorisée | `/youtube`, `src/lib/youtube/` |
| Référentiel SEO | Sites, dossiers, périmètre/domaine, pays/langue, concurrents, sources associées, archivage et purge | `/seo`, `src/lib/seo/sites.ts` |
| Mesure SEO | Tableaux de bord, Search Console par dimensions, trafic GA4/Umami, périodes et comparaisons | `src/lib/seo/dashboard*`, `gsc-*`, `traffic*`, `ga4*` |
| Positions et concurrence | DataForSEO, relevés planifiés, visibilité estimée, pages, cannibalisation, éléments SERP, comparaison de domaines et écarts | `/seo/[siteId]/positions`, `/concurrents`, `src/lib/dataforseo/` |
| Audit technique | Exploration HTML/JavaScript, robots, HTTPS, liens, balises, contenu, données structurées, problèmes, historique/comparaison, PageSpeed | `/seo/[siteId]/audit`, `src/lib/seo/audit/`, `speed/` |
| Recherche de mots-clés | Exploration, idées, listes, métriques et stratégie de contenu | `/seo/[siteId]/mots-cles`, `src/lib/seo/keywords-research/` |
| Rédaction | Profil du site, brief, article, optimisation d'une page, éditeur, versions et notes de qualité | `/seo/[siteId]/redaction`, `src/lib/seo/writing/` |
| Originalité | Comparaison des reprises, analyse des reformulations, réécriture et contrôle de pages publiées, exports | `/seo/[siteId]/originalite`, `originality/`, `page-originality/` |
| Backlinks et visibilité IA | Relevés DataForSEO de liens/domaines référents ; campagnes d'invites par modèle, mentions/citations et évolution | `/backlinks`, `/visibilite-ia`, `backlinks/`, `ai-visibility/` |
| WordPress | Connexion chiffrée, test, catégories/étiquettes, envoi en brouillon d'un texte validé | `src/lib/seo/wordpress/` |
| Actions et restitution | Alertes SEO, idées et tâches, rappels, marqueurs, rapports personnalisés, PDF Chromium et envoi mail | `/actions`, `/alertes`, `/rapports`, `src/lib/seo/reports/` |
| Superviseur SEO | Collecte multi-sites, dédoublonnage, propositions, application selon type, résolution et suivi des PR | `/seo/superviseur`, `src/lib/seo/superviseur/` |
| Autopilote | Politique globale/par site, événements, approbation, second agent, fusion, déploiement, contrôle en ligne, retour arrière, notifications et état des lieux | `/seo/autopilote`, `src/lib/seo/autopilote/` |

« Présent » signifie implémenté dans le code ; la connexion réelle et la qualité des données de chaque service n'ont pas été certifiées ici. Les scores de visibilité ou de qualité ne sont pas des mesures de visites, et la présence d'un écran ne prouve pas sa configuration effective.

Le module récent possède un modèle `Site` autonome, avec sources facultatives. L'ancien parcours `/sites` et certains identifiants historiques Umami restent présents : le code de rattachement des dépôts/mots-clés assure la transition. Il faut distinguer ces deux familles lors d'un diagnostic.

## 6. Autopilote : ce qui est effectivement construit

Le cycle principal comporte neuf étapes : événements, approbation, lancement et collecte de vérification, fusion, suivi du déploiement, contrôle après déploiement, retour arrière, états des lieux. Le worker le sollicite toutes les deux minutes lorsque les interrupteurs d'environnement l'autorisent.

Garde-fous lus dans le code :

- Politique et budgets globaux/par site ; approbations, PR et fusions plafonnées.
- Valeurs livrées : 5 approbations/jour et 3 fusions/jour par site, surchargeables. Ce sont des défauts du code, pas un relevé des réglages actuels.
- Vérification des chemins protégés, refus des listes de fichiers incomplètes, liens symboliques/sous-modules et provenance de PR non admise.
- Verdict favorable du second agent lié au **SHA exact** ; un verdict ancien ne valide pas une nouvelle version de la PR.
- Lecture de l'état actuel de GitHub, CI verte, absence de conflit, état antérieur sain, une fusion/déploiement en cours à la fois pour le site.
- Intention de fusion enregistrée puis réconciliation en cas de réponse perdue ou de redémarrage.
- Contrôles après mise en ligne en plusieurs passages, puis PR de retour arrière si la régression persiste. Une fusion humaine n'est pas annulée automatiquement.
- Jetons séparés, secrets masqués et journaux d'événements.

Deux corrections du handoff sont présentes : `restoreLockfiles` dans le relais (#21), et signature d'intégration incluant le commit de la branche de base via `baseCommit` / `lotSignature` (#22). Cette dernière remet à zéro les reprises lorsque la base change ; sans changement, un échec est retenté après 60 minutes, au plus trois fois par défaut.

La préparation d'un lot d'intégration et l'éligibilité d'une PR à la fusion automatique sont deux décisions distinctes. Un lot « prêt à fusionner » ne garantit donc pas que chaque PR sera fusionnée par l'autopilote.

L'interrupteur de politique et l'interrupteur d'environnement n'ont pas exactement la même portée : certaines étapes de surveillance continuent lorsque la politique est coupée ; `MC_SEO_AUTONOMY_ENABLED` coupé empêche le worker d'entrer dans le cycle. Cette distinction doit être conservée dans la procédure d'arrêt.

## 7. Confrontation avec le handoff

| Sujet | Résultat de cette analyse | Suite |
|---|---|---|
| Mission Control #21 / #22 | Fusions et code confirmés ; CI/CD de `dc69f6a` réussie sur GitHub | Pas de réimplémentation de ces corrections |
| Réinstallation du superviseur le 04/11, `verifier.sh` sans échec | Rapportée par le handoff, non relancée ici | Recontrôle VPS lors de la prochaine intervention d'exploitation |
| ImmoTopia actif | Rapporté par le handoff ; moteur présent | Confirmer politiques, événements et dernier cycle sur le serveur |
| ImmoTopia #44 / #47 | Le handoff les dit prêtes ; motif réel d'attente non établi ici | Diagnostic des recommandations, verdicts SHA, attentions, plafonds et déploiements en cours |
| ImmoTopia #39 | CI rouge et corrections épuisées selon le handoff | Intervention ciblée, distincte de la politique d'approbation |
| ImmoTopia #32 | Rapport à fusion manuelle selon le handoff | Décision humaine ; ne pas l'assimiler à une PR de recommandation CODE |
| Alliance | Lockfile divergent et build `next/font` en échec selon l'essai du handoff | Corriger le lock sous Linux, reproduire le build dans l'environnement du superviseur, puis test complet |
| EcoleDigitale | Le détecteur commande bien `pnpm install --frozen-lockfile`, mais l'image du superviseur n'installe ni pnpm ni Corepack explicitement | Ajouter une version de pnpm adaptée au dépôt, puis tester l'image et le site |
| CliniquePro | Règles éditoriales et essai Linux encore requis selon le handoff | Préparer ces éléments et vérifier le contrôle `Vérifications` sur une PR |
| API puis abonnement | Date et contrôle de disponibilité implémentés ; secret effectif non inspecté | Préparer la bascule avant le 16/11/2026 |

Les six avertissements de `verifier.sh` restent un relevé du handoff, pas une mesure actuelle. La joignabilité SSH et les sauvegardes `.env.bak-*` n'ont été ni inspectées ni modifiées.

## 8. Constats de maintenance

1. **Le checkout principal et ses artefacts étaient désynchronisés.** Les anciens fichiers sources cohabitaient avec des validateurs `.next/types` référençant les nouvelles routes SEO. Après `next typegen`, le typecheck local passe. Il faut vérifier la branche avant de lancer le développement, puis régénérer les types lors d'un changement de version.
2. **La documentation de pilotage dérive.** `docs/ROADMAP.md` conserve des éléments déjà développés comme le résumé du matin, la sauvegarde ou des fonctions Search Console en « à faire », et un ancien statut de non-déploiement du relais. `docs/ARCHITECTURE.md` dit encore « pas de plan d'actions » dans ses limites d'audit alors que le module Actions existe. Un backlog nouveau ne doit pas reprendre ces cases sans les confronter au code.
3. **L'exploitation multi-sites demande un contrat par dépôt.** Le moteur détecte npm/pnpm/yarn/bun à partir des lockfiles ; l'image ne fournit pas automatiquement tous ces outils. Le gestionnaire/version, la commande d'installation, les variables de build, les contrôles obligatoires et les pages de fumée doivent être connus pour chaque site.
4. **Le produit reste conçu pour un propriétaire unique.** Le schéma n'apporte pas une séparation par utilisateurs/organisations. Le Kanban, la gestion des mails et les sessions suivent ce choix.
5. **Certaines opérations longues et protections de concurrence restent locales au processus.** C'est documenté notamment pour la visibilité IA et PageSpeed. Une mise à l'échelle sur plusieurs processus web demanderait de les reprendre avec une file et des verrous partagés.
6. **Des limites de capacité sont assumées.** Un audit technique à la fois pour l'instance ; rétention des détails et liens ; SQLite pour le dashboard ; Chromium requis pour rendu JavaScript et PDF. Aucun test de charge n'a été réalisé ici.
7. **Les améliorations générales sont un second chantier.** OAuth Microsoft 365, Gmail push, brouillons de mails, dossiers multiples, fonctions d'équipe du Kanban, passkeys et recette navigateur complète restent des sujets distincts de la mise en service de l'autopilote.

## 9. Vérifications et limites des preuves

| Contrôle | Version | Résultat |
|---|---|---|
| Cartographie dependency-cruiser et inventaire TypeScript | `ff80d42` et `dc69f6a` | Générés ; tous les modules de production suivis `src/scripts` cartographiés |
| Lint et syntaxe du script de cartographie | Nouveau script | Réussis |
| `npm run lint` | Checkout `ff80d42` avec l'outillage ajouté | Réussi |
| `next typegen` puis `npm run typecheck` | Checkout `ff80d42` | Réussis ; échec initial expliqué par les validateurs `.next` d'une autre version |
| Tests ciblés autopilote et relais d'intégration/vérification | Archive exacte `dc69f6a`, runner et dépendances disponibles localement | **676 réussis, 2 ignorés, 0 échec ; 21 fichiers** |
| Tests Umami | Archive exacte `dc69f6a`, même environnement | **22 réussis, 0 échec ; 1 fichier** |
| CI/CD GitHub | `dc69f6a`, exécution 41738544129 | Contrôles, tests, déploiement et healthcheck réussis le 03/11 |
| Premier essai de suite locale complète | Checkout `ff80d42`, bac à sable | Non validant : accès HTTP local/dépôts Git temporaires bloqués et erreurs de cache temporaire |
| Suite locale complète relancée hors restrictions du bac à sable, 2 workers | Checkout `ff80d42`, 37 fichiers | **548 réussis, 3 échecs, 48 non exécutés ; 4 suites échouent à l'initialisation Prisma** |

Les tests ciblés utilisent des services simulés ; ils ne consomment aucun crédit IA et ne fusionnent aucune PR réelle. Ils ne remplacent ni la suite complète récente ni un build propre depuis `npm ci` dans l'image Linux.

La suite de l'ancienne branche n'est donc pas verte localement. Les trois échecs sont un délai de 30 s et un décompte d'appels dans `collect-github.test.mjs`, puis une fenêtre datée dans `umami.test.ts`. Les quatre erreurs d'initialisation sont des échecs du moteur de migration Prisma sur bases temporaires ; leur cause détaillée n'a pas été établie ici. Le test Umami récent fixe explicitement l'horloge, et sa suite passe avec 22 tests : ne pas recréer ce correctif dans l'ancien checkout. Le collecteur et l'environnement de migration doivent être repris seulement si ces échecs se reproduisent sur la version récente dans un environnement propre. La CI Linux récente est verte ; elle ne suffit pas à qualifier ces résultats Windows de résolus.

Synthèse des tests locaux de la version récente : **698 réussis, 2 ignorés, aucun échec sur 22 fichiers sélectionnés**. Le détail compact est conservé dans [verification-2026-11-04.json](docs/code-map/verification-2026-11-04.json).

## 10. Plan d'action recommandé

### Lot 0 — Fixer la référence de travail

**Objectif :** travailler sur le code effectivement livré.

- Conserver les fichiers non suivis existants ; ne pas les inclure par erreur dans une livraison.
- Partir de `origin/master` confirmé sur GitHub, dans un checkout approprié, sans recycler le vieux `master` local comme s'il était à jour.
- Régénérer Prisma et les types Next sur cette version, puis disposer d'une installation et de contrôles reproductibles.
- Conserver la carte à jour par SHA et distinguer application, worker et image du superviseur.

**Terminé quand :** source, dépendances, génération, tests et référence de déploiement désignent le même commit.

### Lot 1 — Expliquer et débloquer ImmoTopia

**Objectif :** rendre le site déjà actif prévisible avant d'étendre l'autonomie.

- Lire le dernier cycle, les politiques effectives et les événements d'autopilote ; rapprocher les PR #44/#47 des `SeoRecommendation` correspondantes.
- Contrôler `kind`, statut, dépôt lié, `attentionReason`, verdict/SHA, CI, compteur de fusions, fusion/déploiement/retour arrière en attente et jeton disponible, sans afficher de secret.
- Vérifier si ces PR sont réellement candidates : `listCandidates()` ne prend que les recommandations `CODE`, `READY_TO_MERGE`, avec numéro de PR et dépôt relié. Des PR ouvertes intégrées à un lot peuvent ne pas satisfaire ce filtre.
- Produire un motif documenté pour chacune ; corriger le défaut uniquement s'il est démontré.
- Traiter #39 séparément ; laisser #32 à la décision manuelle prévue.
- Conserver provisoirement le plafond de 5 approbations/jour : son relèvement ne résout pas une attente de vérification ou de fusion.

**Terminé quand :** chaque attente a une cause explicite et un parcours approuvé peut être suivi de la recommandation au contrôle après déploiement, avec preuves.

### Lot 2 — Préparer le moteur d'intégration pour tous les sites

**Objectif :** éliminer les incompatibilités connues de l'environnement Linux.

- Préparer une PR Mission Control apportant pnpm/Corepack ou une installation épinglée équivalente, selon la version attendue par EcoleDigitale.
- Ajouter un contrôle local de l'image sur `npm ci` et `pnpm install --frozen-lockfile`, et vérifier la disponibilité des commandes avant de démarrer un lot.
- Formaliser par dépôt : version Node, gestionnaire et version, commande d'installation, commande de build/démarrage, variables nécessaires sans secrets, pages à tester et nom exact des contrôles de PR.
- Construire et tester l'image localement ; sa fusion puis sa réinstallation VPS constituent des étapes distinctes d'approbation prévues dans le handoff.

**Terminé quand :** l'image candidate sait installer et construire les types de dépôts réellement suivis, sans contournement silencieux des lockfiles.

### Lot 3 — Préparer les autres sites, un à la fois

Ordre proposé : **Alliance → CliniquePro → EcoleDigitale**, avec la préparation pnpm du lot 2 menée en amont dès que nécessaire.

| Site | Travaux | Critère avant activation |
|---|---|---|
| Alliance | Réparer le lockfile dans une PR ; reproduire et expliquer l'échec `next/font` depuis le superviseur ; installation/build/démarrage/accueil ; trancher les faits éditoriaux de #36 | Chaîne Linux verte, règles approuvées, contrôle `ci` observé et protection confirmée |
| CliniquePro | Règles éditoriales fondées sur des sources validées ; essai Linux complet ; contrôle de PR | Chaîne Linux verte, contrôle `Vérifications` effectivement observé, règles approuvées |
| EcoleDigitale | pnpm disponible et version adaptée ; règles éditoriales ; essai Linux complet | Installation figée et build réussis, contrôles Lint/TypeCheck, Vitest et Build observés sur une PR |

Pour Alliance #36, les arbitrages du handoff restent : Mobile Money des loyers, badges d'hébergement/certification, trois titres de formation. Ne pas les transformer en affirmations commerciales sans décision de l'équipe.

**Terminé quand :** un site a passé tous ses contrôles, puis son activation est décidée explicitement et un premier cycle est observé avant de passer au suivant.

### Lot 4 — Préparer la continuité avant le 16 novembre

- Prévoir la génération/saisie du jeton d'abonnement par l'utilisateur ; aucun secret ne doit être versé au dépôt ou au rapport.
- Vérifier la cohérence du jeton du conteneur et de `MC_CLAUDE_SUBSCRIPTION_READY` côté dashboard.
- Tester la décision de bascule et le cas « abonnement indisponible » ; le code refuse alors de servir les tâches IA, y compris manuelles, au lieu d'un repli silencieux sur l'API.
- Vérifier journaux, disponibilité du relais et budgets dans le mode choisi.

**Terminé quand :** la configuration est prête avant la date de bascule et le mode réellement servi est identifiable. Ce lot est calendaire : ne pas attendre la fin de tous les essais des autres sites.

### Lot 5 — Consolider recette, documentation et maintenance

- Remplacer le backlog obsolète par une matrice « développé / configuré / testé / déployé » par fonctionnalité.
- Préparer une recette de bout en bout : recommandation → approbation → run → PR → intégration → vérificateur → fusion → déploiement → contrôle, plus arrêt et retour arrière simulé.
- Faire apparaître la raison d'attente des PR sur l'écran d'autopilote si le diagnostic du lot 1 révèle un manque d'explication.
- Tester la restauration des sauvegardes du dashboard et de l'état du superviseur. Traiter les `.env.bak-*` et le pare-feu dans une intervention serveur explicitement délimitée.
- Actualiser la carte et les procédures à chaque évolution importante ; automatiser la génération en CI seulement après décision sur le format à conserver.

**Terminé quand :** la situation d'un site est compréhensible depuis le dashboard et une autre session peut reproduire diagnostic, arrêt, reprise et restauration à partir de la documentation.

## 11. Décisions qui restent humaines

- Fusionner ou non Alliance #36 et valider ses faits éditoriaux.
- Fusionner le rapport ImmoTopia #32 selon le circuit prévu.
- Modifier ou conserver les plafonds ; recommandation actuelle : conserver 5 approbations/jour jusqu'au diagnostic d'ImmoTopia.
- Autoriser ensuite chaque fusion/installation/activation de production selon les garde-fous du handoff.
- Saisir les secrets d'abonnement.

Le présent travail prépare ces décisions. Aucune fusion, aucun push, aucune réinstallation du serveur ni aucune activation de site n'a été effectué. Les seules additions au dépôt concernent cette analyse et l'outillage de cartographie ; les fichiers non suivis préexistants ont été conservés.
