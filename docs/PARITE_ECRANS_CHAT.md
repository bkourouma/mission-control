# Parité écrans / outils du chat superviseur

Date de l'audit : 2026-12-14. Branche : `orch/2026-12-14-chat-parite`. Audit initial en lecture seule du code (aucune donnée réelle lue). Les statuts ci-dessous sont à l'état APRÈS le lot : les outils `lire_indice_visibilite`, `lire_vue_ensemble_site`, `lire_plafonds` et `lire_audit_technique` ont été comparés à l'écran par des tests automatiques sur base temporaire (`indice-visibilite.test.ts`, `sites.test.ts`, `depenses.test.ts`, `audit.test.ts`) ; les autres statuts viennent de la lecture du code, sans test de cohérence avec l'écran.

Mise à jour du 2026-12-14 (lot D) : alerte « Cannibalisation possible » et relevé quotidien optionnel (lignes dans Positions > relevés et Alertes).
Mise à jour du 2026-12-15 (branche `orch/2026-12-14-top10-serp-lot-1`) : onglet « Top 10 » de Positions (section 7 bis), outils `lire_serp_mot_cle` et `relever_top10_mot_cle`.
Mise à jour du 2026-12-14 (branche `orch/2026-12-14-pages-pr-lot-c`) : ligne « Qui a fusionné et quand » de Superviseur > Boîte (section 18) et outil `lire_pull_request` ; voir « Corrections livrées dans ce lot ».

## But

Le chat « superviseur » (`src/lib/seo/chat/**`) doit pouvoir lire toute information visible sur les écrans du dashboard, avec les mêmes chiffres, pour répondre à des questions comme « pourquoi telle métrique baisse ? ». Ce document dresse, écran par écran, la correspondance entre chaque indicateur affiché, la fonction serveur qui le calcule et l'outil du chat qui le renvoie (ou `AUCUN`).

## Légende

- Statut `OK` : le chiffre est présent et calculé par la même fonction ou la même règle que l'écran.
- Statut `PARTIEL` : le chiffre est présent mais la règle diffère (période, appareil, lieu, arrondi, filtre), ou un champ manque, ou la liste est tronquée sans moyen de tout lire.
- Statut `ABSENT` : aucun outil ne renvoie ce chiffre (`AUCUN`). Les tables brutes lisibles par `interroger_donnees` sont mentionnées quand elles permettent de reconstituer le chiffre à la main, mais cela ne compte pas comme parité (50 lignes au plus, aucune règle d'écran appliquée).
- Classe `FACILE` : ajouter un champ à un outil existant ou corriger une règle (moins d'environ 1 h, un fichier d'outil et son test). Classe `GROS` : nouvel outil complexe, refonte, ou fournisseur externe.
- Les identifiants `F1`, `F2`... et `G1`, `G2`... renvoient à la section « Correctifs proposés » en fin de document.

## Hypothèses et contraintes

- L'indice de visibilité (Positions > Paysage, `rank-metrics.ts`) est couvert par `lire_indice_visibilite` (groupe `positions-mots-cles`, livré dans ce lot) : visibilité actuelle, précédente, variation, historique hebdomadaire, trafic estimé, position moyenne, répartition, mouvements, variations 7/30/90 jours, et par mot-clé volume, CTR, contribution. Test de cohérence avec les fonctions de l'écran : `indice-visibilite.test.ts`. Statut `OK` sous réserve des cas PARTIEL signalés ligne par ligne.
- Les écrans qui lisent des données personnelles de tiers (boîte mail, WhatsApp, CRM, événements, invités) sont volontairement hors périmètre (`EXCLU` dans `outils/lecture/classement.ts`) : ils figurent en fin de document, hors comptage.
- Règle structurelle repérée : les écrans appellent des chargeurs qui utilisent le client Prisma global (`@/lib/db`), alors que les outils du chat utilisent `ctx.prisma` et recalculent les chiffres (voir l'en-tête de `outils/lecture/sites.ts`). Les écrans Positions (Paysage, Vue d'ensemble, Pages, Cannibalisation, Éléments SERP) passent tous par `loadRankDataset` (`src/lib/seo/rank-queries.ts:285`), jamais appelé par le chat : le chat ne reproduit donc aucune de leurs vues.
- Dans une conversation rattachée à un site, `SeoKeywordMetric.query` est un champ « discussion générale seulement » (`outils/lecture/classement.ts`, modèle `SeoKeywordMetric`) : les volumes, difficultés, intentions et CPC par mot-clé sont inaccessibles par `interroger_donnees` dans ce contexte. Seul un outil dédié peut les donner.

---

## 1. Projets (liste des sites) : `/seo`

Page : `src/app/seo/page.tsx` ; calcul : `loadProjectsDashboard` (`src/lib/seo/dashboard.ts`, option `alignTrafficToDataEnd`) et `loadSiteRankBlocks` (`src/lib/seo/rank-queries.ts:606`).

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Projets | Nombre de sites actifs / archivés | `dashboard.ts` (`activeCount`, `archivedCount`) | `lister_sites` (`outils/lecture/sites.ts:51`) | OK | `inclureArchives` pour les archivés. |
| Projets | Services reliés (Search Console, GA4, Umami) et dépôt GitHub (CI, PR ouvertes) | `dashboard.ts`, `lib/repos` | `lister_sites` | OK | |
| Projets | Alertes ouvertes par site | `dashboard.ts` (`loadOpenAlertsBlock`) | `lister_sites` (`alertesSeoOuvertes`) | OK | Statut `OPEN`, comme l'écran. |
| Projets | Trafic organique 28 jours : clics, variation, jours couverts, période partielle | `dashboard.ts` (`TrafficBlock`) | `lire_vue_ensemble_site` (`sites.ts:172`, bloc `searchConsole`) | OK | Même période alignée sur le dernier jour livré (`preparerGsc`, `communs.ts`). |
| Projets | Visibilité (%) et variation en points, courbe 12 semaines | `rank-queries.ts:606` `loadSiteRankBlocks`, `rank-metrics-core.ts:118` `computeIndicators` | `lire_indice_visibilite` | OK | Même calcul que la carte de l'écran Paysage (poids = volume, courbe CTR du site) ; le bloc Projets lit 14 semaines et la courbe enregistrée sans recalcul, comme l'outil. `lire_vue_ensemble_site` ne renvoie pas la visibilité : il appelle `computeIndicators` avec `volume: null` (`sites.ts`) et renvoie la position moyenne, top 3 / top 10 et la position précédente. |
| Projets | Top 3 / Top 10 (nombre de mots-clés) | `loadSiteRankBlocks` (`top3`, `top10`) | `lire_vue_ensemble_site` calcule `top3`/`top10` (`sites.ts:359`) mais ne les expose pas | ABSENT | FACILE (F4) : ajouter `indicateurs.top3` et `indicateurs.top10` au retour de `lirePositionsEcran` (`sites.ts:363-372`). |
| Projets | Position moyenne, position moyenne des classés, non classés | `computeIndicators` (`rank-metrics-core.ts:118`) | `lire_vue_ensemble_site` (`positions.positionMoyenne`, `positionMoyenneAvecNonClasses`, `nonClasses`) | OK | Même fonction, même règle d'appareil (le plus récent) et de lieu (pays du site) que `loadSiteRankBlocks`. Pas de position moyenne de la semaine précédente (voir F4). |
| Projets | Trafic estimé mensuel (visites) | `loadSiteRankBlocks` : demande x CTR calibré (`rank-metrics-core.ts:160`, `rank-ctr-store.ts`) | AUCUN | ABSENT | GROS (G1) : exige volumes, impressions GSC en repli (`loadImpressionDemand`, `rank-queries.ts:377`) et courbe de CTR du site (`SeoCtrCurve`). Sinon le chiffre diverge de l'écran. |
| Projets | Santé du site : score du dernier audit réussi | `dashboard-health.ts` `loadHealthBlocks` | `lire_vue_ensemble_site` (`dernierAudit.scoreSante`) | OK | Bande de santé (`HealthBand`) non fournie, déductible du score. |
| Projets | Vitesse : note de l'accueil mobile (CrUX sinon labo), LCP, INP, CLS | `speed/read.ts:250` `getHomeSpeedCompact` | `lire_vitesse_pagespeed` (`audit.ts:269`) | PARTIEL | L'outil ne sépare pas l'accueil, ne donne pas la note CrUX/labo de l'écran (F7), fenêtre de 30 jours (l'écran lit la dernière mesure sans fenêtre). |
| Projets | Indexation de l'accueil (bandeau « exclue de l'index Google ») | `indexation/read.ts:52` `getHomeIndexationBatch` | AUCUN (`lire_indexation` dit ne pas contenir le verdict Google) | ABSENT | FACILE (F8). |
| Projets | Compteur de dépense DataForSEO du mois, plafond, prévisionnel | `spend-summary.ts` `loadSpendSummary` | `lire_depenses`, `lire_plafonds` | PARTIEL | Plafond DataForSEO = valeur par défaut du code (`depenses.ts:330`) et non la variable d'environnement lue par l'écran ; prévisionnel et ventilation par service absents (F10). |
| Projets | Bandeau du superviseur : compteurs par statut de recommandation | `superviseur/store.ts` `countByStatus` | `lire_recommandations` (`comptes.parEtape`), `lire_vue_ensemble_site` | OK | Étapes identiques à l'écran. |

## 2. Vue d'ensemble d'un site : `/seo/[siteId]`

Page : `src/app/seo/[siteId]/page.tsx` ; calculs : `getGscOverview` (`gsc-queries.ts:342`), `resolveMixedSourcePeriod` (`data-end.ts`), blocs de `components/seo/dashboard/overview-sections.tsx`.

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Vue d'ensemble | Clics et impressions, variation vs période précédente | `gsc-queries.ts:342` `getGscOverview` | `lire_vue_ensemble_site` (`searchConsole`), `lire_search_console` | OK | Même période (dernier jour importé), même portée par pages. |
| Vue d'ensemble | CTR et position moyenne Search Console (cartes) | `gsc-queries.ts:75` `totalsFromSums` | `lire_search_console` (`totaux`) ; absents de `lire_vue_ensemble_site` | OK | Disponible via `lire_search_console`. Ajout facultatif de `ctrPct` et `position` à la vue d'ensemble (F13). |
| Vue d'ensemble | Sessions organiques GA4 (carte) | `traffic.ts` / `SessionsKpiSection` | `lire_trafic_site` (`outils/lecture/trafic.ts`) | OK | Même période mixte GA4 / Search Console. |
| Vue d'ensemble | Visiteurs Umami (carte) | `components/seo/trafic/umami-section.tsx` (appel Umami en direct) | AUCUN | ABSENT | GROS (G2) : lu en direct auprès d'Umami, non stocké (`trafic.ts:245` le reconnaît). |
| Vue d'ensemble | Courbe de tendance par indicateur, repères des tâches faites | `fillDays` (`gsc-queries.ts:128`), `safeTaskMarkers` | `lire_trafic_site` (`visitesParJour` GA4) ; GSC par jour : `interroger_donnees` (`GscDay`) | PARTIEL | Pas de série quotidienne GSC dans `lire_search_console`. FACILE : ajouter `parJour` (clics, impressions) au mode `resume`. |
| Vue d'ensemble | Meilleures pages / meilleures requêtes (clics) | `getGscDimension` (`gsc-queries.ts:423`) | `lire_search_console` (`resume`, 5 lignes, `pages`/`requetes` jusqu'à 25) | OK | |
| Vue d'ensemble | Hausses et baisses de clics (requêtes, pages) | `getGscMovers` (`gsc-queries.ts:497`) | AUCUN | ABSENT | FACILE (F5) : le chat ne peut pas classer par variation (la liste est triée par clics, `search-console.ts:~200`). Question type « quelles requêtes ont perdu des clics ». |
| Vue d'ensemble | Estimation des clics hebdomadaires (prévision 12 semaines) | `forecast/service.ts:27` `loadWeeklyForecast`, `holt.ts:90` | AUCUN | ABSENT | FACILE (F12) : fonctions pures (`holtForecast`) + une lecture `GscDay`. |
| Vue d'ensemble | Constats automatiques (baisse de marque, pages sorties du top, pages sans clic) | `insights/service.ts` `computeInsights`, règles `insights/rules.ts` | AUCUN | ABSENT | GROS (G3) : six chargeurs sur le Prisma global (`insights/loader.ts`). Utile pour « pourquoi ça baisse ». |
| Vue d'ensemble | Bloc Positions (visibilité, position moyenne, top 3 / top 10) | `loadSiteRankBlocks` | `lire_vue_ensemble_site` (position moyenne, top 3, top 10, position précédente) + `lire_indice_visibilite` (visibilité) | OK | `top3`, `top10`, `positionMoyennePrecedente` ajoutés dans ce lot (F4). Appareil et lieu choisis par la règle de l'écran. |
| Vue d'ensemble | Bloc Agent SEO (dernier rapport de l'agent) | `dashboard-overview.ts:196` `loadAgentBlock` | `lire_runs_claude`, `lire_run_claude` | PARTIEL | Métadonnées du run seulement ; le contenu du rapport est exclu par choix (`ClaudeRun.report`, `classement.ts`). |
| Vue d'ensemble | Bloc Santé (score d'audit, erreurs, avertissements) | `dashboard-health.ts` | `lire_vue_ensemble_site` (`dernierAudit`) | OK | |
| Vue d'ensemble | Bloc Vitesse (accueil mobile) | `speed/read.ts:250` | `lire_vitesse_pagespeed` | PARTIEL | Voir « Projets » (F7). |
| Vue d'ensemble | Alertes ouvertes (compteur et 5 principales) | `dashboard.ts` `loadOpenAlertsBlock` | `lire_alertes_seo`, `lire_vue_ensemble_site` (`alertesSeoOuvertes`) | OK | |
| Vue d'ensemble | Bandeau « accueil exclu de l'index Google » | `indexation/read.ts:26` `getSiteIndexationStatus` | AUCUN | ABSENT | FACILE (F8). |
| Vue d'ensemble | État de la collecte Search Console / GA4 (bandeau de synchronisation) | `gsc-queries.ts:643` `getGscSyncState` | `lire_vue_ensemble_site` (`collectes`) | OK | |

## 3. Positions > Paysage : `/seo/[siteId]/positions`

Page : `positions/page.tsx` ; écran : `components/seo/positions/landscape/landscape-screen.tsx` ; calcul : `buildLandscapeView` (`src/lib/seo/rank-metrics.ts:423`) via `loadLandscapeView` (`rank-queries.ts:524`). Réglages de l'écran : un seul appareil (le plus récent, mobile en cas d'égalité, `rank-queries.ts:179`), un seul lieu (pays du site, `rank-queries.ts:186`), période 28 jours (`period.ts:14`), étiquettes facultatives.

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Paysage | KPI Visibilité (%), variation, courbe | `buildLandscapeView` / `kpi("visibilityPct")` (`rank-metrics.ts:423`) | `lire_indice_visibilite` | OK | Test de cohérence avec `loadLandscapeView` (valeur, précédente, variation, courbes). Réserve : courbe CTR lue telle qu'enregistrée (l'écran la recalcule au-delà de 7 jours ; signalé par `courbe.ancienneDeJours`). |
| Paysage | KPI Trafic estimé (visites / mois), variation | `computeIndicators` + `demandOf` (`rank-metrics-core.ts:76,118`) | `lire_indice_visibilite` (`autresIndicateursEcran.traficEstimeParMois`) | OK | Valeur et précédente égales à l'écran (test). Pas de trafic estimé par mot-clé : PARTIEL sur ce point seulement. |
| Paysage | KPI Position moyenne (des classés), variation en places, base (classés / relevés) | `computeIndicators.observedAveragePosition`, `observedAverageKpi` (`rank-metrics.ts`) | `lire_indice_visibilite` (`positionMoyenneDesClasses` : valeur, précédente, classés, relevés) ; `lire_vue_ensemble_site` | OK | Mêmes réglages que l'écran (appareil, lieu, période). Valeur et précédente testées. |
| Paysage | KPI Part de voix (%), nombre de concurrents | `shareOfVoicePct` (`rank-share-of-voice.ts:42`), `selectionShare` | AUCUN | ABSENT | GROS (G4) : dépend du top 100 stocké dans `SeoRankCheck.results` (champ long tronqué à 300 caractères par `interroger_donnees`). |
| Paysage | « Série affichée » : appareil, fraîcheur du relevé, nombre de relevés hebdomadaires dans la période | `viewFreshness` (`rank-metrics-freshness.ts`), `RankContext.freshness` (`rank-queries.ts:132`) | `lire_positions` (`semaineCourante`, `enRetard`) | PARTIEL | Semaine courante par appareil donnée ; pas la date réelle ni l'âge en jours du relevé. |
| Paysage | En bref (résumé écrit) | `buildLandscapeSummary` (`rank-metrics.ts:512`) | AUCUN | ABSENT | Dérivé des autres indicateurs, pas de besoin propre. |
| Paysage | Répartition des positions par tranches (1-3, 4-10, 11-20, 21-50, 51-100, hors top 100) | `distributionOf` (`rank-metrics.ts:275`) | `lire_indice_visibilite` (`autresIndicateursEcran.repartition`, `nonClasses`) | OK | Tranches non vides seulement ; vient de `buildLandscapeView`. |
| Paysage | Gains et pertes depuis le relevé précédent (entrés, sortis, en hausse, en baisse, stables, nouveaux) | `moveOf`, `summarizeMoves` (`rank-metrics-core.ts:300,322`) | `lire_indice_visibilite` (`autresIndicateursEcran.mouvements`, comptes de l'écran, test d'égalité) ; `lire_positions` (comptes sur début de période) | PARTIEL | Les comptes entered / left / up / down / same / new sont ceux de l'écran. Le mouvement PAR mot-clé (entré, sorti) n'est pas donné ; `lire_positions` garde sa règle propre (début de période contre dernier relevé). FACILE (F3). |
| Paysage | Variations 7 / 30 / 90 jours (visibilité, position moyenne, trafic) | `computeVariation` (`rank-metrics-core.ts:364`), `referenceWeekFor` (`:348`) | `lire_indice_visibilite` (`autresIndicateursEcran.variations`) | OK | Visibilité (points), trafic, places gagnées, compteurs ; test d'égalité sur les points de visibilité. |
| Paysage | Meilleurs mots-clés (position, volume, trafic estimé, position et clics Google Search Console) | `bestKeywordsOf` (`rank-metrics.ts:392`), `loadGscPositionsForQueries` (`rank-queries.ts:499`) | `lire_positions` (tri `position`) ; `lire_indice_visibilite` (tri `poids`, volume) | PARTIEL | Positions et volume disponibles ; trafic estimé par mot-clé et position / clics Search Console par mot-clé absents. |
| Paysage | Plus forts gains / plus fortes pertes (visites mensuelles) | `topMovers` (`rank-metrics-core.ts:329`) | `lire_indice_visibilite` (tri `baisses` / `hausses`, en points de visibilité) ; `lire_positions` (en places) | PARTIEL | Classement par contribution à la visibilité, pas par visites estimées comme l'écran. |
| Paysage | Pages d'arrivée (meilleur mot-clé, position moyenne, trafic estimé) | `landingPagesOf` (`rank-metrics.ts:371`) | AUCUN (page classée par série dans `lire_positions`) | ABSENT | FACILE : regrouper par page classée dans `lire_positions`. Le trafic estimé reste G1. |
| Paysage | Note d'estimation (courbe CTR calibrée ou standard, couverture de la demande) | `estimationFields` (`rank-metrics.ts`), `rank-ctr-store.ts` | `lire_indice_visibilite` (`courbe` : source, échantillon, date, ancienneté) | PARTIEL | Source et date de la courbe données ; couverture de la demande (volume contre impressions) absente. |

## 4. Positions > Vue d'ensemble : `/seo/[siteId]/positions/vue-ensemble`

Page : `positions/vue-ensemble/page.tsx` ; calcul : `buildOverviewView` (`rank-metrics.ts:558`) via `loadOverviewView` (`rank-queries.ts:541`) et `loadKeywordAdmin` (`rank-keyword-admin.ts`).

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Vue d'ensemble Positions | Courbe hebdomadaire des indicateurs (visibilité, trafic, position, part de voix, top 3, top 10, classés) | `weeklyIndicators` (`rank-metrics.ts:129`) | `lire_indice_visibilite` (`historiqueHebdomadaire` : visibilité, trafic estimé, mots-clés relevés, classés) | PARTIEL | Visibilité, trafic estimé, relevés et classés par semaine ; position moyenne, top 3 / top 10 et part de voix par semaine absents (part de voix : GROS, G4). |
| Vue d'ensemble Positions | Tableau des mots-clés : position actuelle, position précédente, places gagnées | `OverviewRow` (`rank-metrics-types.ts:535`), `moveOf` | `lire_positions` (`position`, `positionDepart`, `evolutionPlaces`) | PARTIEL | Base de comparaison différente (début de période contre relevé précédent, voir Paysage). Liste limitée à 15 mots-clés par appel, sans décalage (F1). |
| Vue d'ensemble Positions | Colonnes volume, difficulté, intention, CPC | `loadRankDataset` (`rank-queries.ts:312-326`, `SeoKeywordMetric`) | `lire_indice_visibilite` (volume, poids) | PARTIEL | Volume OK ; difficulté, intention, CPC absents et inaccessibles par `interroger_donnees` en conversation de site (`SeoKeywordMetric.query` masqué). FACILE (F2). |
| Vue d'ensemble Positions | Éléments SERP présents / possédés par mot-clé | `OverviewRow.features`, `ownFeatures` | AUCUN | ABSENT | `SeoRankCheck.features` lisible mais champ long tronqué à 300 caractères. FACILE (F2 bis) : parser `features` / `ownFeatures` (`parseSerpFeatures`) dans `lire_positions`. |
| Vue d'ensemble Positions | Positions des concurrents par mot-clé (dernière semaine) | `loadCompetitorRanks` (`rank-queries.ts:469`), `bestRanksByDomain` (`rank-share-of-voice.ts:30`) | AUCUN | ABSENT | GROS (G4). |
| Vue d'ensemble Positions | Page classée contre page cible (mots-clés) | `OverviewRow.url`, `targetPage` | `lire_positions` (`page`, `pageCible`) | OK | |
| Vue d'ensemble Positions | Position sur l'autre appareil | `OverviewRow.otherDevice` | `lire_positions` (2 séries appareil par mot-clé) | OK | `SERIES_PAR_MOT_CLE` = 2 (`positions.ts:~40`). |
| Vue d'ensemble Positions | Date réelle du relevé et âge, « relevé ancien » | `OverviewRow.checkedAt`, `ageDays`, `stale` | `lire_positions` (`semaine`, `enRetard`) | PARTIEL | Semaine du relevé, sans l'âge en jours (`checkedAt` non lu). FACILE : sélectionner `checkedAt` dans `lireReleves`. |
| Vue d'ensemble Positions | Propositions de mots-clés (statut PROPOSED), mots-clés écartés ou retirés | `loadOverviewView`, `loadKeywordAdmin` | `lire_positions` (`statut` PROPOSED / REJECTED, `motsClesSansReleveListe`) | OK | Motif (`reason`) non renvoyé : FACILE (ajouter `reason`). |
| Vue d'ensemble Positions | Mots-clés orphelins (sans page cible valide) | `rank-keyword-admin.ts` (`orphans`) | `interroger_donnees` (`SeoKeyword`) | PARTIEL | Pas de règle d'« orphelin » dans le chat. |
| Vue d'ensemble Positions | Annotations et repères de tâches sur la courbe | `loadChartAnnotations` (`annotations`), `safeTaskMarkers` | `interroger_donnees` (`SeoChartAnnotation`), `lire_taches_seo` | OK | Lisible ; non fusionné en repères, sans perte de chiffres. |
| Vue d'ensemble Positions | Coût d'ajout d'un mot-clé / état du relevé en cours (`releve-now`, `rank-cost`) | `rank-cost.ts`, `rank-collect.ts` `getCollectionStatus` | `devis_action` (`actions/centre.ts:80`), `lire_publications_seo` (vue `collectes`) | PARTIEL | Coût du relevé de positions par centre de pilotage ; coût d'ajout d'un mot-clé précis non fourni. |

## 5. Positions > Pages : `/seo/[siteId]/positions/pages`

Calcul : `buildPagesView` (`rank-metrics.ts:654`), types `PagesView` (`rank-metrics-types.ts:663`).

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Pages | Pages classées : position moyenne, trafic estimé, top 3, top 10, mots-clés par page | `buildPagesView` / `PageRow` | AUCUN | ABSENT | FACILE pour position moyenne, top 3, top 10 (regroupement de `lire_positions` par page classée) ; trafic estimé : G1. |
| Pages | Page cible contre page classée (correspond, autre page, sans cible, non classé) et compteurs par état | `TargetRow`, `states` (`rank-metrics-types.ts:650,663`), `urlMatchesTarget` (`rank-metrics-core.ts:445`) | AUCUN (`pageCible` et `page` fournis séparément) | ABSENT | FACILE : ajouter `etatCible` à `lire_positions` avec `urlMatchesTarget` (fonction pure déjà exportée). |
| Positions (page classée par mot-clé) | La page classée par Google s'affiche ; le chat peut en plus dater un changement de page classée | Table `RankedPageChange` (`ranked-page-change.ts`, alimentée à chaque relevé) | `lire_changements_page_classee` ; `lire_historique_mot_cle` (`points`, `changementsPage`) | PARTIEL | L'écran n'affiche pas la date d'un changement, que le chat donne à la semaine (relevés hebdomadaires : changement entre le relevé précédent et celui-ci). Seul le relevé immédiatement précédent est comparé. Pas de test de cohérence avec un écran. |

## 6. Positions > Cannibalisation : `/seo/[siteId]/positions/cannibalisation`

Calcul : `buildCannibalizationView` (`rank-metrics.ts:705`).

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Cannibalisation | Score de santé (% de mots-clés sans cannibalisation) | `CannibalizationView.healthPct` | AUCUN | ABSENT | FACILE à moyen (F3 ter) : une URL classée différente d'une semaine à l'autre sur la période ; règle à reprendre de `buildCannibalizationView` (fonction pure sur le jeu de données). |
| Cannibalisation | Mots-clés cannibalisés : URL concurrentes, meilleure position, semaines, trafic estimé | `CannibalizedKeyword` | `lire_historique_mot_cle` (`pagesClassees`, 5 au plus) | PARTIEL | Les pages successives d'un mot-clé sont lisibles une par une, sans détection ni liste d'ensemble. |
| Cannibalisation (Search Console) | Pages qui se disputent une même requête (onglet « À traiter » de Search Console) | `gsc-opportunities-queries.ts:126` `getCannibalization` | AUCUN | ABSENT | Voir écran Search Console. |

## 7. Positions > Éléments SERP : `/seo/[siteId]/positions/elements-serp`

Calcul : `buildSerpFeaturesView` (`rank-metrics.ts:773`), détenteurs : `rank-feature-holders.ts`.

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Éléments SERP | Matrice mots-clés x éléments (extraits, People Also Ask, vidéos, aperçu IA...), possédés ou non | `SerpFeaturesView` (`rank-metrics-types.ts:769`) | AUCUN | ABSENT | FACILE (F2 bis) pour la liste par mot-clé ; GROS pour les détenteurs (`featureHolders`, JSON long). |
| Éléments SERP | Détenteurs de chaque élément (domaines) | `rank-feature-holders.ts` | AUCUN | ABSENT | G4. |
| Éléments SERP | Questions « Autres questions posées » (PAA) | `rank-paa.ts`, table `SeoPaaQuestion` | `interroger_donnees` (`SeoPaaQuestion`) | PARTIEL | Table lisible, pas de règle d'écran. |

## 7 bis. Positions > Top 10 (onglet « Top 10 », lot 2 du top 10)

**Dépendance au lot 2 :** les colonnes « Écran » et « Indicateur affiché » de cette section décrivent l'onglet « Top 10 » et son bouton « Relever le top 10 maintenant », livrés par le LOT 2 (en parallèle, non fusionné ici). Ces lignes dépendent de ce lot et sont à vérifier à l'intégration ; seuls les outils du chat (colonne « Outil du chat ») sont livrés par le lot 1.

Calcul : `lireTop10MotCle`, `comparerTop10`, `comparerAvecPrecedent` (`src/lib/seo/serp-historique/`). Le chat appelle les mêmes fonctions (aucune règle recalculée) ; les données viennent des mêmes lignes `SerpCheck` et `SeoRankCheck`.

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Top 10 | Top 10 Google de chaque relevé d'un mot-clé (position, domaine, adresse, titre, extrait), appareil, lieu, position et page du site, blocs de la page | `lireTop10MotCle` (`serp-historique/lecture.ts`) | `lire_serp_mot_cle` (groupe `positions-mots-cles`) | OK | Mêmes relevés, même fusion des deux sources. Le chat renvoie le détail complet pour le relevé le plus récent de chaque série (appareil x lieu) et une version réduite (position, domaine) pour les plus anciens, 12 relevés au plus. Pas de test automatique de cohérence avec l'écran. |
| Top 10 | Ce qui a changé depuis le relevé précédent : entrées, sorties, gagnantes, perdantes, blocs nouveaux ou disparus | `comparerTop10`, `comparerAvecPrecedent`, `resumerComparaison` (`serp-historique/comparaison.ts`, `lecture.ts`) | `lire_serp_mot_cle` (`differences` par série) | OK | Comparaison au relevé précédent de MÊME appareil et MÊME lieu. Au-delà : deux dates au choix (`dateAvant`, `dateApres`, 26 semaines au plus). |
| Top 10 | Comparaison de deux dates | `comparerTop10` | `lire_serp_mot_cle` (`comparaisonDates`) | PARTIEL | Le relevé utilisé est le plus récent daté au plus tard du jour demandé (dates réelles indiquées) ; l'écran peut proposer d'autres choix de relevés. À vérifier avec le lot 2. |
| Top 10 | Réglage de l'enregistrement du top 10 par site (tous, prioritaires et chutes, désactivé) | `lireReglageTop10` (`serp-historique/reglage.ts`) | `lire_serp_mot_cle` (`reglageCollecte`, lecture seule) | PARTIEL | Le chat lit le réglage, il ne le modifie pas (aucun outil d'écriture). |
| Top 10 | Bouton « Relever le top 10 maintenant » (devis puis confirmation du coût) | `releverTop10Maintenant` (`serp-historique/releve-maintenant.ts`) | `relever_top10_mot_cle` (action payante, confirmation obligatoire de la carte) | OK | Deux appareils par défaut, 0,006 $ la tâche, plafond mensuel et anti-doublon du service. Sans confirmation du coût, rien n'est envoyé. |

## 8. Mots-clés : `/seo/[siteId]/mots-cles` (explorateur, idées, listes, stratégie)

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Explorateur | Volume, difficulté, intention, CPC, tendance d'une requête, éléments SERP | `keywords-research/service.ts` (appel DataForSEO payant à la demande), cache `SeoKeywordMetric` | AUCUN | ABSENT | GROS (G5) : appel de fournisseur payant ; seul le cache est lisible (et masqué en site, voir contraintes). |
| Idées | Idées de mots-clés (Labs), regroupements | `keywords-research/labs-ideas.ts`, `SeoLabsCache` | AUCUN | ABSENT | G5 (`SeoLabsCache` est `NON_RESTREIGNABLE` : refusé en conversation de site). |
| Listes | Listes enregistrées : nom, nombre d'éléments, dernière modification | `keywords-research/lists.ts` | `lister_listes_mots_cles` (`outils/taches/suppressions-divers.ts:57`) | OK | |
| Listes | Éléments d'une liste : volume, difficulté, intention, CPC, date des chiffres, note, étiquettes | `list-detail.tsx:368-375` (`item.data`), `SeoKeywordListItem.data` | `lister_elements_liste_mots_cles` (`suppressions-divers.ts:88`) | PARTIEL | Ne renvoie que mot-clé, lieu, langue : `data`, `dataAt`, `tags`, `note` non sélectionnés (select de la requête). FACILE (F11). |
| Stratégie | Plan de contenu : thèmes, mots-clés, volumes, statut, coût | `keywords-research/strategy-run.ts`, `SeoContentStrategy` | `lire_documents_redaction` (synthèse des stratégies : sujets, mots-clés, statut, coût) | PARTIEL | Synthèse sans le détail des regroupements ni les volumes ; table `SeoContentStrategy` lisible. |

## 9. Trafic organique : `/seo/[siteId]/trafic`

Page : `trafic/page.tsx` ; calcul : `loadTrafficReport` (`src/lib/seo/traffic.ts:766`).

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Trafic | Sessions organiques GA4, variation, courbe | `traffic.ts:840` (`kpis.sessions`) | `lire_trafic_site` (`sessionsOrganiques`, `variationSessionsPct`, `visitesParJour`) | OK | Période unique GA4 + GSC identique à l'écran (`periode`, `sourceFin`). |
| Trafic | Conversions, variation | `traffic.ts:840` | `lire_trafic_site` (`conversions`) | OK | |
| Trafic | Taux de conversion (conversions / sessions), variation | `traffic.ts:237,851` | AUCUN (non calculé) | ABSENT | FACILE (F9) : ajouter `tauxConversionPct` et sa période précédente (`outils/lecture/trafic.ts`, bloc GA4 ~`:170`). |
| Trafic | Clics Search Console (KPI) | `traffic.ts` (`kpis.clicks`) | `lire_trafic_site` (`searchConsole`) | OK | |
| Trafic | Analyse par page d'arrivée : clics, impressions, position, requêtes principales, sessions, conversions, taux | `traffic.ts:200-240` (`LandingRow`) | `lire_trafic_site` (`pagesArrivee`) | PARTIEL | Sessions, part, conversions seulement ; jointure Search Console par page (clics, impressions, position, `topQueries`) absente. FACILE à moyen (F9). |
| Trafic | Visites Umami : visiteurs, visites, pages vues, sources, pays, appareils | `components/seo/trafic/umami-section.tsx` (appel Umami en direct) | AUCUN | ABSENT | GROS (G2). |
| Trafic | Statut GA4 (bandeau : non relié, identifiants, dernière synchro) | `Ga4StatusBanner` | `lire_vue_ensemble_site` (`collectes.ga4`) | OK | |

## 10. Search Console : `/seo/[siteId]/search-console`

Page : `search-console/page.tsx` ; calculs : `gsc-queries.ts`, `gsc-opportunities-queries.ts`, `gsc-brand-*.ts`.

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Search Console | Clics, impressions, CTR, position moyenne et variations | `gsc-queries.ts:75,342` | `lire_search_console` (`totaux`, `variations`) | OK | Période, portée par pages et alignement sur le dernier jour importé identiques. |
| Search Console | Part de marque (clics de marque / total), filtre marque / hors marque, termes de marque | `getGscBrandShare` (`gsc-queries.ts:568`), `gsc-brand-sql.ts`, `getBrandTerms` | AUCUN (termes de marque : `interroger_donnees` sur le champ du site) | ABSENT | GROS (G6) : filtrage SQL par termes de marque (`gsc-brand-sql.ts`). |
| Search Console | Tendance (série jour par jour de chaque indicateur) | `fillDays` (`gsc-queries.ts:128`) | `interroger_donnees` (`GscDay`, mode agréger) | PARTIEL | Voir F-GSC (ajouter `parJour` à `lire_search_console`). |
| Search Console | À traiter : requêtes à portée de main (positions 4-20 à fortes impressions) | `gsc-opportunities-queries.ts:91` `getStrikingDistance`, règle `gsc-opportunities.ts` | AUCUN | ABSENT | GROS (G6) ou FACILE si limité à un filtre position 4 à 20 sur `requetes` ; règle exacte à reprendre. |
| Search Console | À traiter : pages qui perdent des clics | `getDecliningPages` (`gsc-opportunities-queries.ts:259`), `gsc-decline-rule.ts` | AUCUN | ABSENT | FACILE à moyen (F5) avec les fonctions pures de `gsc-decline-rule.ts`. |
| Search Console | À traiter : cannibalisation (une requête, plusieurs pages) | `getCannibalization` (`gsc-opportunities-queries.ts:126`) | AUCUN | ABSENT | G6. |
| Search Console | Détail : requêtes, pages, pays | `getGscDimension` | `lire_search_console` (`requetes`, `pages`, `pays`) | OK | 25 lignes au plus, sans décalage (liste tronquée, `tronque: true`). |
| Search Console | Détail : appareils | `getGscDimension` (onglet Appareils) | `interroger_donnees` (`GscDay`, filtre `device`) | PARTIEL | Pas de dimension `appareils` dans `lire_search_console`. FACILE (F-GSC) : la table `GscDay` porte `device`. |
| Search Console | CTR par position | `getGscCtrByPosition` (`gsc-queries.ts:467`) | AUCUN | ABSENT | FACILE à moyen : agrégat sur `GscQueryDay`. |
| Search Console | Hausses et baisses de clics | `getGscMovers` (`gsc-queries.ts:497`) | AUCUN | ABSENT | FACILE (F5). |
| Search Console | « Aucune impression depuis le… » (dernier jour avec impressions) | `getLastImpressionDay` (`indexation/read.ts:83`) | AUCUN | ABSENT | FACILE : une requête `GscDay` max(date) avec impressions > 0. |

## 11. Audit technique : `/seo/[siteId]/audit/**`

Pages : `audit/page.tsx` (vue d'ensemble, `components/seo/audit/overview/overview-data.ts:134`), `audit/problemes`, `audit/pages`, `audit/comparaison`, `audit/rapports`, `audit/synthese`, `audit/vitesse`, `audit/donnees-structurees`. Calcul des problèmes : `score-issues.ts` (`resolveAudit` l.107, `loadSummaries` l.241).

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Audit > Vue d'ensemble | Score de santé, score d'optimisation, précédent, évolution | `overview-data.ts` (`ref.healthScore`, `previousScore`) | `lire_audit_technique` (`outils/lecture/audit.ts:73`, `scoreSante`, `evolution.deltaScoreSante`) | PARTIEL | Audit retenu différemment : l'écran prend le dernier audit `SUCCESS` non purgé trié par `startedAt` (`score-issues.ts:107-112`), l'outil le dernier `SUCCESS` trié par `queuedAt`, purgé ou non (`audit.ts:57-62`). Score d'optimisation précédent absent. FACILE (F14). |
| Audit > Vue d'ensemble | Compteurs erreurs / avertissements / remarques et leur évolution | `buildSeverityCounts` (`overview-logic.ts`) | `lire_audit_technique` (`erreurs`, `avertissements`, `remarques`) | PARTIEL | Pas d'évolution des compteurs par rapport à l'audit précédent. FACILE (F6). |
| Audit > Vue d'ensemble | Pages explorées, durée de l'audit | `elapsedText`, `pagesCrawled` | `lire_audit_technique` (`pagesExplorees`, `misEnFileLe`, `termineLe`) | OK | |
| Audit > Vue d'ensemble | Courbe de score sur 365 jours | `scoreEvolution` (`audit/compare.ts`) | `lire_audit_technique` (`historique`, 5 audits) | PARTIEL | 5 derniers audits seulement. FACILE : relever `take` ou ajouter `jours`. |
| Audit > Vue d'ensemble | Problèmes principaux (10) : gravité, occurrences, pages concernées, nouveaux depuis l'audit précédent, impact Search Console | `getTopIssues` / `loadSummaries` (`score-issues.ts:241`) | `lire_audit_technique` (`problemesParControle`) | PARTIEL | Occurrences et gravité présentes ; `pageCount`, `newCount`, impressions / clics des pages touchées absents ; contrôles `informational` non exclus (`score-issues.ts:278`) donc totaux différents ; contrôles personnalisés pris tels quels. FACILE (F6). |
| Audit > Vue d'ensemble | Répartitions : temps de réponse, profondeur de clic, codes HTTP | `loadResponseTimeDistribution`, `groupedValues` (`overview-data.ts`) | AUCUN (`interroger_donnees` sur `AuditPage` : `compter` / `agréger` par `statusCode`, `depth`) | PARTIEL | Possible à la main sur `AuditPage` ; pas de règle de tranches. FACILE : ajouter `repartitions` à `lire_audit_technique`. |
| Audit > Problèmes | Liste des contrôles avec pages touchées, réglages de contrôle, contrôles personnalisés | `getAuditIssues`, `listIssuePages`, `custom-checks.ts` | `lire_audit_technique`, `lister_controles_audit_personnalises` (`suppressions-divers.ts:301`) | PARTIEL | Pas de liste de pages touchées par contrôle ; lecture libre de `AuditIssue` par `interroger_donnees`. FACILE : paramètre `controle` renvoyant 20 pages. |
| Audit > Pages (explorateur) | Tableau des pages : statut HTTP, titre, profondeur, mots, liens entrants, temps de réponse, indexable... | `explorer-data.ts:69` `loadExplorer` | `interroger_donnees` (`AuditPage`) | PARTIEL | Table lisible, 50 lignes au plus, filtres libres ; pas de filtres d'écran. |
| Audit > Comparaison | Écart entre deux audits (problèmes nouveaux, résolus, persistants) | `audit/compare.ts`, `comparison-data.ts:50` | AUCUN | ABSENT | FACILE à moyen (F6) : second `groupBy` sur l'audit précédent, déjà lu à `audit.ts:~120`. |
| Audit > Rapports | Compteurs par rapport (performance, contenu, liens...) | `getIssueCountsByReport` (`score-issues.ts:405`) | `lire_audit_technique` (`rapport` par contrôle, pas d'agrégat) | PARTIEL | FACILE (F6) : somme par `rapport`. |
| Audit > Synthèse | Document de synthèse imprimable | `synthese-build.ts` | `lire_audit_technique` | PARTIEL | Mêmes chiffres que ci-dessus. |
| Audit > Vitesse | Distribution des pages bonnes / à améliorer / mauvaises, part de bonnes pages | `speed-logic.ts:96-118` (`ratePageReading`, `distributionOf`, `goodShareOf`), `speed/read.ts:32-51` | `lire_vitesse_pagespeed` (`repartitionScores`, `audit.ts:229`) | PARTIEL | L'écran note chaque page par la pire des mesures CrUX (LCP, INP, CLS) puis, à défaut, par le labo ; l'outil note par le score labo seul (seuils 90 / 50). Chiffres différents dès qu'une page a des mesures CrUX. FACILE (F7). |
| Audit > Vitesse | Score moyen, LCP moyen, tendance | `speed-data.ts` / `getSpeedSummary` (dernière mesure de chaque page, sans fenêtre) | `lire_vitesse_pagespeed` (`scoreMoyen`, `scoreMoyenLcpMs`, `tendance`) | PARTIEL | L'outil lit une fenêtre de 30 jours par défaut (`JOURS_VITESSE_DEFAUT`) : une page non mesurée depuis plus de 30 jours disparaît de la moyenne. FACILE (F7). |
| Audit > Vitesse | Détail d'une page : métriques labo et CrUX, historique 90 jours, recommandations | `getSpeedDetail`, `getSpeedHistory` (`speed/read.ts`) | `lire_vitesse_pagespeed` (`piresPages`, jusqu'à 15) | PARTIEL | Pas de détail par page ni de recommandations Lighthouse (`PageSpeedMeasure` lisible). FACILE (F7) : paramètre `page`. |
| Audit > Vitesse | Vitesse réelle des visiteurs (Web Vitals, p75, part de mesures bonnes) | `components/seo/web-vitals`, `SeoWebVitalDay` | `lire_vitesse_pagespeed` (synthèse Web Vitals) | OK | |
| Audit > Données structurées | Problèmes par gravité, type schema.org, règle, exemples | `structured-run.ts`, `AuditStructuredIssue` | `lire_donnees_structurees` (`audit.ts:347`) | OK | |
| Indexation (bandeaux, Opérations) | Verdict Google par page (indexée, exclue, raison), pages importantes | `indexation/read.ts:26` `getSiteIndexationStatus`, `indexation/status.ts` `summarizeIndexation` | `lire_indexation` (`audit.ts:420`) : sondes, surveillance de pages, IndexNow | ABSENT | FACILE (F8) : l'outil précise lui-même ne pas contenir le verdict Google. `SeoCollectionJob` (type `URL_INSPECTION`) est lisible. |
| Indexation | Sondes de disponibilité, pages surveillées, soumissions IndexNow | `alerts/probe.ts`, `indexnow` | `lire_indexation` | OK | |

## 12. Concurrents : `/seo/[siteId]/concurrents`

Page : `concurrents/page.tsx` ; calculs : `competitors-data.ts`, `competitors-history.ts`, `competitors-pages.ts`, `competitors-rank.ts`, `competitors-gap.ts`.

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Concurrents > Comparaison | Visibilité, position moyenne, top 3 / 10 du site et de chaque concurrent, courbe par semaine | `competitors-data.ts:228` `loadComparison`, `competitors-rank.ts` | AUCUN | ABSENT | GROS (G4) : dépend de `SeoRankCheck.results`. |
| Concurrents > Variations | Variation de visibilité par concurrent (7 / 30 / 90 jours) | `competitors-rank.ts:433` `computeVariations` | AUCUN | ABSENT | G4. |
| Concurrents > Découverte | Domaines qui occupent les mêmes résultats (top 3, 10, 20, visibilité) | `competitors-data.ts` `loadDiscovery` | AUCUN | ABSENT | G4. |
| Concurrents > Historique | Instantanés mensuels : trafic estimé, mots-clés, top 3 / 10, autorité, domaines référents | `competitors-history.ts`, `SeoCompetitorSnapshot` | `lire_concurrents` (`vue` resume / historique) | OK | |
| Concurrents > Pages | Pages nouvelles dans le sitemap des concurrents | `competitors-pages.ts`, `SeoCompetitorPage` | `lire_concurrents` (`vue` pages) | OK | |
| Concurrents > Domaine, Écart de mots-clés | Vue d'un domaine, écart de mots-clés (appel Labs payant) | `competitors-labs.ts`, `competitors-gap.ts` | AUCUN (l'outil le dit) | ABSENT | GROS (G5) : fournisseur payant. |
| Concurrents | Liste des concurrents suivis (id, domaine, nom) | `Site.competitors` | `lire_concurrents` | OK | |

## 13. Backlinks : `/seo/[siteId]/backlinks` et `/desaveu`

Calcul : `backlinks/authority.ts`, `snapshot-codec.ts`, `diff.ts`, `anchors.ts`, `disavow.ts`.

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Backlinks | Liens entrants, domaines référents, dofollow / nofollow, autorité 0-100 et évolution | `authority.ts` (`authorityFromRank`, `dofollowPercent`) | `lire_backlinks` (`outils/lecture/backlinks.ts:88`, `vue` resume) | OK | Mêmes fonctions pures que l'écran. |
| Backlinks | Courbe d'évolution de l'autorité | `authority-chart.tsx`, `SeoBacklinkSnapshot` | `lire_backlinks` (`courbe`, 6 instantanés) | PARTIEL | 6 derniers instantanés seulement. |
| Backlinks | Nouveaux et perdus (liens et domaines) | `diff.ts` | `lire_backlinks` (`vue` domaines / liens) | OK | |
| Backlinks | Ancres : répartition par catégorie, ancres principales, pays, types de lien | `anchors.ts`, `snapshot-codec.ts` | `lire_backlinks` (`repartitionDesAncres`, `ancresLesPlusFrequentes`) | PARTIEL | Pays et types de lien des domaines référents : pays par domaine seulement (`backlinks.ts:65`), pas de répartition des types de lien. |
| Backlinks | Score de spam / toxicité par domaine | `spam-scores.ts`, `toxicity.ts`, `spam-listing.ts` | AUCUN | ABSENT | GROS (G7) : non stocké en base (`SeoReferringDomain` n'a pas de colonne spam), calculé à la demande auprès du fournisseur. |
| Backlinks | Comparaison d'autorité avec les concurrents (devis et appel payant) | `comparison-panel.tsx`, `backlinks/compare.ts` | AUCUN | ABSENT | G7 (fournisseur payant). |
| Backlinks | Écart de liens (link gap), liens à récupérer (reclaim), enquête | `link-gap.ts`, `reclaim.ts`, `survey.ts` | AUCUN | ABSENT | G7. |
| Backlinks > Désaveu | Entrées de désaveu (type, valeur, note, date) | `disavow-store.ts` | `lire_backlinks` (`vue` desaveux) | OK | |

## 14. Visibilité IA : `/seo/[siteId]/visibilite-ia`

Calcul : `ai-visibility/scores.ts` (`summarize`, `scoreByModel`, `shareOfVoice`, `computeTrend`), `cited-domains.ts`, `brand-insights.ts`, `ai-overviews.ts`.

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Visibilité IA | Score global (taux de citation), tendance, par moteur | `scores.ts` | `lire_visibilite_ia` (`outils/lecture/visibilite-ia.ts:43`) | OK | Mêmes fonctions pures. |
| Visibilité IA | Part de voix face aux concurrents suivis | `scores.ts` `shareOfVoice` | `lire_visibilite_ia` | OK | |
| Visibilité IA | Historique des relevés, coût, planification | `history-chart.tsx`, `schedule.ts` | `lire_visibilite_ia` (8 relevés) | OK | |
| Visibilité IA | Questions suivies et taux de citation de chacune | `prompts.ts`, `SeoAiPrompt` | `lire_visibilite_ia` (jusqu'à 20 questions) | OK | |
| Visibilité IA | Sentiment envers la marque | `sentiment.ts` | `lire_visibilite_ia` (`sentimentSurLaMarque`) | OK | |
| Visibilité IA | Rang et tonalité par modèle | `brand-insights.ts:21` `brandInsightsByModel`, `brand-rank.ts` | AUCUN (`sourceRank` lu, non restitué par modèle) | ABSENT | FACILE (F15). |
| Visibilité IA | Sites cités par les IA (domaines les plus cités en source) | `cited-domains.ts:34` `aggregateCitedDomains` | AUCUN | ABSENT | FACILE (F15) : fonction pure ; ajouter `sources` au `select` (`visibilite-ia.ts:138`). |
| Visibilité IA | Matrice des réponses (invite x modèle) et détail d'une réponse | `matrix-table.tsx`, `answer-detail.tsx` | `lire_visibilite_ia` (`avecExtraits`, 5 extraits de 200 caractères) | PARTIEL | Pas de matrice complète ; volontaire (texte tiers). |
| Visibilité IA | Mots-clés avec un aperçu généré par l'IA (AI Overviews), site cité dans l'aperçu | `ai-overviews.ts:15` `getAiOverviews`, `ai-overviews-logic.ts:107` | AUCUN | ABSENT | FACILE à moyen (F15) : `buildAiOverviews` pure, une lecture `SeoRankCheck.features`. |
| Visibilité IA | Visites venues des assistants IA | `ai-referrals-panel`, `SeoAiReferralDay` | `lire_robots_et_referents_ia` | OK | |
| Robots | Passages des robots (IA, moteurs), erreurs 4xx / 5xx, pages les plus lues | `bots/read.ts:42` `readBots` | `lire_robots_et_referents_ia` (`visibilite-ia.ts:224`) | OK | |

## 15. Rédaction, originalité, contenus

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Rédaction | Documents : titre, type, statut, mot-clé cible, mots, dernier score d'originalité, périmé ou non | `writing` (`loadWritingContext`) | `lire_documents_redaction` (`outils/lecture/redaction.ts:38`) | OK | |
| Rédaction > document | Versions, historique des passages d'originalité | `SeoWritingVersion`, `SeoOriginalityRun` | `lire_documents_redaction` (`documentId`, extraits de 300 caractères) | OK | Texte entier volontairement non renvoyé. |
| Rédaction | Plan éditorial, stratégies de contenu | `SeoEditorialPlan`, `SeoContentStrategy` | `lire_documents_redaction` (synthèse) | OK | |
| Rédaction > Fiche du site | Profil d'écriture du site (ton, public...) | `SeoWritingProfile` | `interroger_donnees` (`SeoWritingProfile`) | PARTIEL | Table lisible, aucun outil dédié. |
| Rédaction > Optimiser | Optimisation d'une page (appel IA à la demande) | `writing/optimize` | AUCUN | ABSENT | Action payante, pas un indicateur affiché persistant. |
| Originalité | Dernier scan, score moyen, répartition par niveau, pires pages | `page-originality` | `lire_originalite` (`redaction.ts:280`) | OK | |
| Contenus (inventaire) | Pages avec statut, tendance des clics 90 jours, déclin, sessions GA4, mots, liens entrants, indexable | `content-inventory/queries.ts:100` `loadInventory`, `status.ts`, `merge.ts` | AUCUN | ABSENT | GROS (G8) : croisement audit x Search Console (`getPageWindowStats`) x GA4 x règle de statut. Utile pour « quelles pages perdent du trafic ». |

## 16. Plan d'actions, idées, alertes, rapports

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Actions | Tâches : statut, priorité, échéance, en retard, terminées 30 jours | `actions` (`SeoTask`) | `lire_taches_seo` (`outils/lecture/plan-actions.ts:26`) | OK | |
| Actions | Idées : source, priorité, score d'opportunité, statut | `SeoIdea` | `lire_idees_seo` (`plan-actions.ts:126`) | OK | |
| Actions | Repères de tâches faites sur les courbes | `safeTaskMarkers` | `lire_taches_seo` | OK | |
| Alertes | Alertes par type et gravité, liste, règles personnalisées, réglages du site | `alerts/*` | `lire_alertes_seo` (`outils/lecture/alertes.ts:19`) | OK | |
| Positions > relevés | Relevé quotidien optionnel des mots-clés prioritaires : état, devis, plafond de l'option, dépense du mois | `rank-daily/service.ts` (`getDailyStatus`, `getDailyQuote`) ; panneau `releve-quotidien.tsx` | `lire_releve_quotidien` ; `regler_releve_quotidien` (carte de confirmation avec le devis pour activer ou relever le plafond) | OK | Même service que l'écran et la route `positions/releve-quotidien`. |
| Alertes | Alerte « Cannibalisation possible » (page classée différente de la page cible, position dégradée de plus de N places sur deux relevés) et ses réglages | `alerts/cannibalisation-rules.ts`, `alerts/types.ts` | `lire_alertes_seo` (type `cannibalisation`, `reglages`) ; `regler_alertes_site` | OK | Aucune alerte sans page cible renseignée. |
| Alertes | Baisses de position à confirmer | `alerts/rank-rules.ts` (`assessDecline`) | `lire_releves_a_confirmer` (`positions.ts:539`) | OK | Mêmes règles (`assessDecline`, `lostAtLeast`, `leftTop10`). |
| Rapports | Rapports configurés, fréquence, envoi, exécutions récentes, statut, PDF | `reports/*` | `lire_rapports_seo` (`outils/lecture/rapports.ts:17`) | OK | |
| Rapports > détail | Aperçu des blocs du rapport (chiffres du rapport) | `reports/dto`, `report-preview-panel.tsx` | AUCUN | ABSENT | Le contenu chiffré d'un rapport reprend les autres écrans : pas de besoin propre tant que ces écrans sont couverts. |
| Annotations | Annotations de courbes (manuelles, tous les sites, automatiques) | `annotations/*` | `interroger_donnees` (`SeoChartAnnotation`) | PARTIEL | Lisible, sans outil dédié. Les annotations « Mise en ligne » de PR fusionnées (source `autopilot`, champs `ref` et `detail`) sont lisibles de la même façon. |

## 17. Dépenses et plafonds

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Dépenses (compteur Projets / Paramètres) | Dépense IA du mois et par usage | `ai/spend.ts` `getAiSpend` | `lire_depenses` (`outils/lecture/depenses.ts:54`), `lire_plafonds` (`:208`) | OK | |
| Dépenses | Dépense DataForSEO du mois | `spend-summary.ts` | `lire_depenses`, `lire_plafonds` | OK | |
| Dépenses | Plafond DataForSEO en vigueur et reste | `dataforseo/caps.ts:34` `readMonthlyCapUsd` (variable d'environnement), `spend-summary.ts` | `lire_plafonds` (`dataForSeo.plafondUsd`, `resteSurPlafondUsd`, `source`) | OK | Corrigé dans ce lot (F10) : lit `readMonthlyCapUsd()` ; `source` = « reglage du serveur » si la variable est présente et valide (testé, y compris réglée à 50). |
| Dépenses | Coût prévisionnel du mois, ventilation par service, état de collecte | `spend-summary.ts` (`forecast`, `breakdown`, `includeBreakdown`) | AUCUN (ventilation par service : `lire_depenses.dataForSeo.parServiceUsd`) | PARTIEL | Prévisionnel absent. FACILE (F10) : `loadSpendSummary({ prisma: ctx.prisma, siteId, includeBreakdown: true })` accepte déjà `prisma` (`spend-summary.ts:~14`). |
| Plafonds | Budget et PR de l'autopilote, budget du superviseur | `autopilote/politique.ts` | `lire_plafonds` | OK | |
| Dépenses | Dépenses Claude (API et abonnement valorisé) | `ClaudeRun` | `lire_depenses` | OK | |

## 18. Centre de pilotage, superviseur, autopilote

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Superviseur > Boîte | Recommandations par étape (à décider, en cours, prêt à fusionner, terminé, rejeté) | `superviseur/store.ts` | `lire_recommandations` (`outils/lecture/superviseur.ts:107`), `lire_recommandation` | OK | Étapes identiques à l'écran. |
| Superviseur > Boîte (détail d'une recommandation, section « Fusion ») | Qui a fusionné la PR et quand : autopilote, vous depuis le chat, ou à la main sur GitHub avec le login ; date et commit de fusion | `superviseur/fusion-auteur.ts` (`lireAuteurFusion`, `synchroniserFusionGithub`), `superviseur/verdict-fusion.ts` | `lire_recommandation` (bloc `fusion` : `origine`, `libelle`, `login`, `commit`), `lire_pull_request` (`outils/lecture/pull-request.ts`) | OK | Fusion à la main : disponible après le passage du suivi des PR (10 minutes) ; avant, l'écran et le chat disent « en cours de synchronisation ». |
| Superviseur > Pilotage | État des 11 actions par site (statut, dernière exécution, dernier succès, règle d'automatisation) | `superviseur/centre/*` | `lire_centre_pilotage` (`superviseur.ts:778`) | OK | Lu depuis le journal et les tables natives, comme l'écran. |
| Superviseur > Automatisations | Règles (intervalle, plafond, prochaine exécution, échecs consécutifs) | `centre/automatisation-logic.ts` | `lire_centre_pilotage` | OK | |
| Superviseur > Journal | Exécutions du centre (statut, coût, déclencheur) | `SeoCentreExecution` | `lire_executions_centre` (`superviseur.ts:899`) | OK | |
| Superviseur | Passages du superviseur, exécutions de recommandations, coût | `SeoSupervisorPass`, `SeoActionRun` | `lire_passages_superviseur` (`superviseur.ts:979`) | OK | |
| Superviseur | Devis d'une action avant lancement | `centre/registre.ts` `devisAction` | `devis_action` (`actions/centre.ts:80`) | OK | |
| Autopilote (journal global) | Événements (approbations, fusions, vérifications, retours arrière) | `autopilote/*`, `AutopilotEvent` | `lire_autopilote` (`outils/lecture/autopilote.ts:46`) | OK | |
| Autopilote (site) | Politique effective, budget du mois, PR ouvertes, état des lieux hebdomadaire | `politique.ts` `loadEffectivePolicy`, `SeoAutopilotStatusReport` | `lire_autopilote` | OK | Contenu Markdown de l'état des lieux : à vérifier (champ long, extrait seulement). |
| Opérations SEO | Préparation du site, capacités, objectifs, faits métier, observations de déploiement, résultats, collectes | `SeoSiteReadiness`, `SeoCapability`, `SeoBusinessGoal`, `SeoOutcome`, `SeoEvidence`, `SeoCollectionJob` | `lire_publications_seo` (vues publications, observations, resultats, objectifs, collectes) | OK | `SeoWordPressConnection` est exclu (identifiants chiffrés) : l'état de la connexion WordPress (connectée ou non) n'est pas lisible. FACILE : renvoyer un booléen. |
| Runs et sessions Claude | Runs, PR, coût, durée | `ClaudeRun`, `ClaudeSession` | `lire_runs_claude`, `lire_run_claude`, `lire_sessions_claude` (`outils/lecture/runs-claude.ts`) | OK | Contenu brut volontairement exclu. |
| Projets (Kanban, dépôts) | Cartes, projets, dépôts, CI | `lib/kanban`, `lib/repos` | `lire_projets` (`outils/lecture/projets.ts:98`) | OK | |

## 19. Sites, YouTube, alertes système

| Écran | Indicateur affiché | Fonction de calcul (fichier) | Outil du chat | Statut | Remarque |
|---|---|---|---|---|---|
| Sites (`/sites`) | Visites par site (Umami, période) | lecture directe d'Umami (`src/app/sites`, import Umami) | AUCUN (`lire_visites_sites_suivis` donne GA4, clics, IA, robots) | ABSENT | G2 : non stocké. |
| Alertes système (`/alerts`) | Alertes envoyées (type, statut d'envoi), battement du serveur | `AlertLog`, `SystemHeartbeat` | `lire_alertes_systeme` (`alertes.ts:151`) | OK | |
| Sessions (`/sessions`) | Sessions Claude (PC et cloud) | `ClaudeSession` | `lire_sessions_claude` | OK | |
| YouTube > Vue d'ensemble | Chaînes, abonnés, vues, vidéos publiées 30 jours | `youtube/queries.ts:117` `getYoutubeOverview` | `lire_youtube` (`outils/lecture/youtube.ts:84`, vue chaines) | OK | |
| YouTube > Chaîne | Performance (vues, minutes, abonnés nets, impressions, taux de clic) avec variation | `getChannelDetail` (`queries.ts:247`) | `lire_youtube` (vue performance) | OK | |
| YouTube > Chaîne | Sources de trafic, appareils, pays, public, recherches YouTube, rétention | `getBreakdowns` (`queries.ts:406`) | AUCUN | ABSENT | GROS (G9) : à vérifier si stocké ; sinon lu en direct auprès de YouTube Analytics. |
| YouTube > Vidéo | Vues, impressions, taux de clic, durée regardée, outlier | `getVideoDetail` (`queries.ts:448`) | `lire_youtube` (vue videos) | OK | |
| YouTube > Vidéo | Commentaires et questions sans réponse | `getComments` (`queries.ts:551`) | AUCUN | ABSENT | G9 (texte de tiers, appel direct). |
| YouTube > Idées | Idées de vidéos (source, score, statut) | `listIdeas` (`queries.ts:108`) | `lire_youtube` (vue idees) | OK | |
| YouTube > Chaîne | Prochains paliers, « toi face à ta veille », diagnostic, doublage | `youtube` (logique d'écran) | AUCUN | ABSENT | Dérivés des autres indicateurs ; G9 pour les non-stockés. |

---

## Écrans hors périmètre du chat (volontaire)

Écran | Raison | Source
---|---|---
Accueil (`/` : e-mails, WhatsApp, VPS) pour la partie e-mails et WhatsApp | Données personnelles de tiers, `EXCLU` | `classement.ts` : `Email`, `Account`, `WhatsAppMessage`
Comptes, CRM, événements (`/accounts`, `/crm`, `/events`, `/inbox`) | Données personnelles de tiers, `EXCLU` | `classement.ts` : `Contact`, `Campaign`, `Event`, `EventGuest`, `OutreachMessage`, `SiteFormRequest`
Connexion et double authentification | Secrets, `EXCLU` | `AuthConfig`
Connexion WordPress (identifiants) | Secrets, `EXCLU` | `SeoWordPressConnection`
Événements bruts des runs et transcriptions | Contenu brut, `EXCLU` | `ClaudeRunEvent`, `ClaudeSessionEvent`

---

## Correctifs proposés

### FACILE (classés par utilité pour « pourquoi telle métrique baisse ? »)

- F1. `lire_positions` : ajouter un paramètre `decalage` (offset) et relever la lecture de 400 mots-clés (`MOTS_CLES_LUS_MAX`, `positions.ts:~35`) vers 500 au moins (plafond de suivi par site, `dataforseo/caps.ts`). Aujourd'hui l'affichage s'arrête à 15 mots-clés (`LIMITE_MAX`) sans moyen de paginer : impossible de lister tous les mots-clés qui baissent.
- F3. `lire_positions` / `lire_historique_mot_cle` : ajouter, par série, le mouvement de l'écran entre les deux derniers relevés (`classifyMove` `rank-metrics-core.ts:289` : entered, left, up, down, same, new) et un `comptesMouvements` (`summarizeMoves` `:322`). Corrige l'écart de règle (chat = début de période, écran = relevé précédent) et rend visibles les entrées et sorties du top 100, cause directe d'une baisse de visibilité.
- F3 bis. `lire_positions` : champ `repartitionTranches` (réutiliser `distributionOf`, `rank-metrics.ts:275`, à exporter), `top3`, `top10` globaux, et regroupement par page classée (position moyenne, top 3 / top 10, `urlMatchesTarget` `rank-metrics-core.ts:445` pour l'état page cible).
- F3 ter. Cannibalisation : liste des mots-clés dont l'URL classée change sur la période (règle de `buildCannibalizationView`, `rank-metrics.ts:705`), via les relevés déjà lus par `lireReleves` (`positions.ts:~110`).
- F5. `lire_search_console` : dimension `mouvements` (hausses et baisses de clics par requête et par page). Deux `groupBy` (périodes courante et précédente) sur `GscQueryDay` / `GscPageDay`, union des clés, tri par écart de clics ; `agregatDimension` (`search-console.ts:~196`) accepte déjà `parmi`. Équivaut à `getGscMovers` (`gsc-queries.ts:497`). Ajouter aussi pages en déclin (`gsc-decline-rule.ts`).
- F4. `lire_vue_ensemble_site` : exposer `top3` et `top10` (`indicateurs.top3/top10` déjà calculés à `sites.ts:359`), ajouter `positionMoyennePrecedente` (calcul sur la carte `precedente`, `sites.ts:~345`) pour que la variation de position moyenne de l'écran soit lisible.
- F6. `lire_audit_technique` (`audit.ts:73`) : (a) ajouter par contrôle la variation d'occurrences contre l'audit précédent (second `groupBy` sur `precedent.id`, déjà lu) et `nouveaux` ; (b) exclure les contrôles `informational` (`getCheck(...).informational`, règle `score-issues.ts:278`) ; (c) ajouter `pagesConcernees` par contrôle et `parRapport` (somme par `def.report`) ; (d) comparer les compteurs d'erreurs avec l'audit précédent. Répond à « pourquoi le score d'audit baisse ».
- F7. `lire_vitesse_pagespeed` (`audit.ts:229-262`) : noter chaque page comme l'écran (pire des mesures CrUX LCP / INP / CLS, sinon labo : `ratePageReading`, `components/seo/audit/speed/speed-logic.ts:96`, `distributionOf` `:105`, `goodShareOf` `:118`), lire la dernière mesure de chaque page sans fenêtre de 30 jours (comme `getSpeedSummary`, `speed/read.ts:126`), isoler l'accueil, ajouter un paramètre `page` (historique 90 jours et mesures détaillées).
- F8. `lire_indexation` (`audit.ts:420`) : ajouter le verdict Google. Reprendre les deux requêtes de `getSiteIndexationStatus` (`indexation/read.ts:26-48`, `SeoCollectionJob` `URL_INSPECTION` `DONE` et mots-clés suivis avec page) via `ctx.prisma`, puis `selectProbePages` et `summarizeIndexation` (`indexation/status.ts`, fonctions pures). Couvre le bandeau « accueil exclu de l'index Google » de la vue d'ensemble.
- F9. `lire_trafic_site` (`trafic.ts:~170-190`) : ajouter `tauxConversionPct` (conversions / sessions, variation en points, règle `traffic.ts:237,851`) ; ajouter par page d'arrivée les clics, impressions, position et `topQueries` Search Console quand la jointure est possible.
- F10. `lire_plafonds` (`depenses.ts:330-331`) : remplacer `DEFAULT_MONTHLY_CAP_USD_VALUE` par `readMonthlyCapUsd()` (`dataforseo/caps.ts:34`, fonction pure, valeur non secrète) ; optionnel : `loadSpendSummary({ prisma: ctx.prisma, siteId, includeBreakdown: true })` (`spend-summary.ts`) pour le prévisionnel, la ventilation et le pourcentage utilisé.
- F11. `lister_elements_liste_mots_cles` (`outils/taches/suppressions-divers.ts:88-110`) : ajouter `data` (volume, difficulté, intention, CPC, parsé), `dataAt`, `tags`, `note` au `select` et à la sortie.
- F12. Prévision des clics : outil `lire_previsions_clics` (ou bloc de `lire_search_console`) avec `groupWeeklyClicks` (`forecast/weekly.ts:41`) et `holtForecast` (`forecast/holt.ts:90`) ; seule `loadWeeklyForecast` (`forecast/service.ts:27`) touche au Prisma global.
- F13. `lire_vue_ensemble_site` : ajouter `ctrPct` et `position` Search Console (déjà renvoyés par `totauxContexte`), et les sessions GA4 organiques, pour que la vue d'ensemble affiche les mêmes cartes que l'écran.
- F14. `choisirAudit` (`audit.ts:57-62`) : filtrer `detailsPurgedAt: null` et trier par `startedAt` comme `resolveAudit` (`score-issues.ts:107-112`), ou signaler l'écart (`detailsPurges` est déjà renvoyé).
- F15. `lire_visibilite_ia` : ajouter `sitesCites` (`aggregateCitedDomains`, `cited-domains.ts:34`, après sélection de `sources` à `visibilite-ia.ts:138`), `rangEtTonaliteParModele` (`brandInsightsByModel`, `brand-insights.ts:21`) et, en plus long, les aperçus IA (`buildAiOverviews`, `ai-overviews-logic.ts:107`, une lecture `SeoRankCheck`).
- F-GSC. `lire_search_console` : dimension `appareils` (table `GscDay`, `device`), série quotidienne `parJour`, dernier jour avec impressions (`getLastImpressionDay`, `indexation/read.ts:83`), CTR par position (agrégat `GscQueryDay`).
- F2. `lire_positions` : ajouter par mot-clé `difficulte`, `intention`, `cpc` (et `volume` si `lire_indice_visibilite` ne l'expose pas dans le même format), en lisant `SeoKeywordMetric` via `ctx.prisma` avec la clé (requête, langue, lieu) de `loadRankDataset` (`rank-queries.ts:312-326`). Nécessaire car `SeoKeywordMetric.query` est masqué en conversation de site.
- F2 bis. `lire_positions` : ajouter `elementsSerp` et `elementsSerpPossedes` (`parseSerpFeatures` sur `SeoRankCheck.features` / `ownFeatures`, dernier relevé), et la date réelle du relevé (`checkedAt`, âge en jours).

### GROS

- G1. Trafic estimé et variations 7 / 30 / 90 jours (Paysage, Vue d'ensemble Positions, bloc Projets) : exige la demande (volume, sinon impressions Search Console `loadImpressionDemand` `rank-queries.ts:377`), la courbe CTR calibrée (`rank-ctr-store.ts`, `SeoCtrCurve`) et les semaines de référence (`referenceWeekFor`). À traiter en étendant `lire_indice_visibilite` avec `traficEstime`, `variations7_30_90` et la note d'estimation, en reprenant `buildLandscapeView` sur un jeu de données chargé par `ctx.prisma`.
- G2. Visites Umami (Vue d'ensemble, Trafic, page Sites) : lues en direct, jamais stockées (`outils/lecture/trafic.ts:245`). Nécessite soit un accès réseau d'un outil de lecture (hors principe actuel), soit un instantané périodique stocké.
- G3. Constats automatiques (`insights/*`) : six chargeurs sur le Prisma global ; un outil `lire_constats` demande de les injecter avec `ctx.prisma`.
- G4. Part de voix, positions et visibilité des concurrents, détenteurs d'éléments SERP : dépendent du top 100 stocké dans `SeoRankCheck.results` (champ long, tronqué à 300 caractères en lecture générique). Un outil dédié doit parser le JSON (`bestRanksByDomain` `rank-share-of-voice.ts:30`, `loadCompetitorRanks` `rank-queries.ts:469`, `competitors-data.ts:228`).
- G5. Explorateur et idées de mots-clés, domaine concurrent, écart de mots-clés : appels DataForSEO Labs payants à la demande (`keywords-research/*`, `competitors-labs.ts`) ; seul le cache est stocké, et `SeoLabsCache` est refusé en conversation de site.
- G6. Search Console : filtre de marque et part de marque (`gsc-brand-sql.ts`), requêtes à portée de main (`getStrikingDistance`), cannibalisation GSC (`getCannibalization`).
- G7. Backlinks : score de spam et toxicité, comparaison d'autorité, écart de liens, liens à récupérer : calculs à la demande auprès d'un fournisseur payant, non stockés.
- G8. Inventaire des contenus (`content-inventory/queries.ts:100`) : croisement audit, Search Console 90 jours, GA4 et règle de statut ; nouvel outil.
- G9. YouTube : sources de trafic, appareils, pays, rétention, commentaires (`getBreakdowns`, `getComments`) : vérifier ce qui est stocké ; sinon appel direct à YouTube Analytics.

## Tables Prisma lues par un écran mais absentes ou restreintes dans la liste LISIBLE de `outils/lecture/classement.ts`

- Absentes (classées `EXCLU`) et lues par un écran : `SeoWordPressConnection` (écran Paramètres et Opérations : l'état de la connexion, sans les identifiants, pourrait être exposé comme booléen) ; `ClaudeRunEvent` (écran de suivi d'un run : contenu brut, exclu à dessein). Les autres exclues (`Account`, `Email`, `WhatsAppMessage`, `Contact`, `ContactProduct`, `ContactActivity`, `Campaign`, `Event`, `EventGuest`, `OutreachMessage`, `Product`, `SiteFormSource`, `SiteFormRequest`, `AuthConfig`, `ClaudeSessionEvent`) correspondent à des écrans hors périmètre (données de tiers ou secrets).
- Lisibles mais inutilisables en conversation de site : `SeoKeywordMetric` (champ `query` réservé aux discussions générales : volumes, difficultés, CPC non joignables aux mots-clés) ; `SeoLabsCache` (`NON_RESTREIGNABLE`, refusé en site).
- Lisibles mais de lecture incomplète : `SeoRankCheck` (`results`, `features`, `ownFeatures`, `featureHolders` : champs longs coupés à 300 caractères, donc positions des concurrents et éléments SERP illisibles) ; `SerpCheck.results` (idem) ; `SeoKeywordListItem.data` (JSON de chiffres figés, absent des sorties d'outil dédié).

## Corrections livrées dans ce lot (2026-12-14)

Les lignes ci-dessus décrivent l'état constaté pendant l'audit ; les écarts suivants ont ensuite été corrigés (tests de cohérence à côté de chaque outil).

- Qui a fusionné une recommandation et quand (Superviseur > Boîte) : section « Fusion » du détail, bloc `fusion` de `lire_recommandation`, et `lire_pull_request` (fusion malgré un refus du vérificateur signalée). La fusion faite à la main est lue sur GitHub par le suivi des PR (toutes les 10 minutes, lecture seule) : tant que ce n'est pas fait, l'écran et le chat disent « en cours de synchronisation ».
- Indice de visibilité, trafic estimé, position moyenne, répartition par tranches, mouvements et variations 7/30/90 jours de Positions > Paysage : `lire_indice_visibilite` (écart G1 en grande partie traité ; la part de voix reste absente).
- F4 / F13 `lire_vue_ensemble_site` : `top3`, `top10`, `positionMoyennePrecedente`, `placesGagneesPositionMoyenne`, CTR et position moyenne Search Console (avec valeurs précédentes).
- F10 `lire_plafonds` : plafond DataForSEO réel du serveur (`readMonthlyCapUsd`), avec sa source.
- F14 et F6 `lire_audit_technique` : audit non purgé trié par `startedAt` comme l'écran, signalement d'un audit plus récent purgé, contrôles informatifs exclus, variation par contrôle et `nouveauxControles` contre l'audit précédent, deltas des compteurs. `nouveauxControles` compte des contrôles absents avant, alors que l'écran compte des pages nouvelles par contrôle : les chiffres peuvent différer.

Restent ouverts : F1 (pagination de `lire_positions`), F2 (difficulté, intention, CPC par mot-clé), F3 (mouvement entre les deux derniers relevés), F5 (mouvements Search Console), F7 (vitesse CrUX), F8 (verdict d'indexation), F9, F11, F12, F15 et les écarts GROS G2 à G9.
