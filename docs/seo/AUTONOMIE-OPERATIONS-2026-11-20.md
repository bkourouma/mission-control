# Autonomie SEO et opérations — 20 novembre 2026

La livraison initiale e73c483 ne couvrait pas entièrement la découverte, le diagnostic multi-sources, les correcteurs Next.js, la surveillance adaptative et les événements métier segmentés. Leurs critères contractuels sont détaillés dans `ACCEPTATION-AUTONOMIE-2026-11-20.md` ; ce tableau décrit les chemins du module et ne remplace pas les preuves de livraison par exigence.

Le module réutilise les collectes, audits, recommandations, exécuteurs, vérificateur indépendant et protections de fusion de Mission Control. Le point d'entrée est **SEO → Projets → Opérations SEO**, également accessible depuis le journal de l'autopilote.

## Couverture des 14 recommandations

| N° | Chemin exécuté et surface | Validation et limite des observations |
|---|---|---|
| 1 | Qualification GitHub/CMS, scripts, langues et connexions dans `operations/qualification.ts`. Rafraîchissement automatique via file persistante et bouton de qualification. Activation par capacité dans l'écran Opérations. | Chaîne de contrôles et déploiement réussis sur le même SHA. Une connexion déclarée sans relevé récent reste distincte d'une connexion vérifiée. Un dépôt sans chaîne démontrable est bloqué avec son motif. |
| 2 | Dossiers `SeoEvidence`, dossiers versionnés dans `operations/preuves.ts`, garde avant approbation. Provenance audit, alerte, Search Console, positions, idée, agent, backlinks et IA. | Identifiants des observations, dates réelles, fraîcheur, faits, hypothèse, confiance, risque et critères de réussite. Une source vague ou périmée ne permet pas une décision autonome. POSITIONS garde sa prudence d'approbation existante. |
| 3 | `SeoCollectionJob`, `SeoCollectionSchedule`, `queue.ts` et `collectes.ts`. Planification depuis Opérations et prise en charge par le worker. | Tests concurrents des baux CAS, réservation atomique, reprises bornées et ancien propriétaire refusé. Les appels payants ambigus sont suspendus avec réservation conservée plutôt que facturés à nouveau sans preuve. |
| 4 | Exécuteur EXTERNAL_AUTO relié à la file et réconciliation de son action après résultat. | Audit jusqu'à SUCCESS, vitesse jusqu'à mesure enregistrée, positions jusqu'aux résultats. Une demande en file n'est plus une correction vérifiée. Le tableau compte séparément les mesures obtenues. |
| 5 | Baseline immuable avant exécution manuelle ou autonome, `SeoOutcome` et `runOutcomeMeasurements`. | Horizons 7/28/56 jours, plus délai de disponibilité GSC de 3 jours. Clics, CTR, positions, conversions et coûts, témoins quand disponibles. Aucun résultat historique reconstruit après correction. Fenêtres hebdomadaires comparables, saisonnalité annuelle non corrigée, causalité non revendiquée. |
| 6 | Diagnostic croisé GSC/GA4 et classement intégré à l'approbation dans `diagnostic.ts` et `approbation.ts`. | Valeur métier configurée, confiance de la preuve, effort, coût, risque et conflit avec une action active sur la même page. Les prérequis de sources/capacité constituent les dépendances. Une baisse isolée conserve plusieurs hypothèses. |
| 7 | Capacités CODE, WORDPRESS_PUBLISH et DETERMINISTIC_METADATA. Limites de fichiers et de lignes recontrôlées avant revue et fusion. | Correcteurs bornés de lang HTML statique et métadonnées/liens Next.js analysés par AST : contenu déjà présent, destination permanente prouvée, source figée, branche isolée et chemins protégés. Les cas dynamiques ou ambigus passent à l’agent. Repli vers l'agent pour les autres cas. Sa PR reçoit CI, intégration et revue indépendante au SHA exact, comme les autres corrections. |
| 8 | PAGE_PROBE sur cinq pages par passage dans une file durable par URL : rotation, espacement des pages stables, urgence des changements et erreurs, quota quotidien atomique, robots.txt et garde SSRF. | Contrôle HTML et DOM Chromium, canoniques, hreflang, lang, noindex, titres et H1. Mesure du débordement à 390 pixels et présence des cibles/formulaires sans envoi de données. Vitesse mesurée par le service PageSpeed existant. |
| 9 | Stratégie enrichir/fusionner/mailler/créer/attendre raccordée au planificateur éditorial quand la capacité CODE est active. Circuit publication WordPress dans `publication.ts`. | Document VALIDATED déjà envoyé, originalité récente sur le contenu exact, faits métier validés et droits publish_posts. Relecture du contenu distant, contrôle public et retour au brouillon si sûr. Aucun texte non validé n'est présenté comme publiable. |
| 10 | `SeoBusinessFact`, formulaire de base métier et sources figées transmises à la rédaction et au vérificateur. | Provenance, validation, date de révision, offres/prix/fonctions/marchés/références/interdictions. Un fait révoqué ou expiré utilisé par un verdict invalide celui-ci avant fusion. Le texte des sources reste traité comme donnée non fiable. |
| 11 | Inspection URL officielle en file persistante et écran Indexation. Ingestion authentifiée et dédupliquée des journaux Googlebot, adaptateur serveur JSONL. | Inspection de la version dans l'index Google, pas un test d'indexabilité en direct. Identité Googlebot par DNS inverse puis direct, rétention 30 jours, aucun IP/UA/query conservé dans les agrégats. L'hôte doit fournir le fichier de journaux et son association aux sites. |
| 12 | Objectifs métier configurables, pays/appareil/page figés dans les baselines. Filtres réellement appliqués aux lignes GSC. | Les événements métier proviennent de rapports GA4 segmentés, changements CRM explicitement qualifiés ou envois authentifiés et dédupliqués. Les dimensions non capturées restent indisponibles ; langue du navigateur et langue du contenu restent distinctes. Les sources absentes, périodes non couvertes et zéros observés restent séparés. Visibilité IA comparée à prompts/modèles identiques et étiquetée comme observation API. |
| 13 | Surveillance des workflows de la branche publiée, y compris déploiements hors autopilote, `SeoDeploymentObservation`. Diff des routes, métadonnées et parcours, sondes ciblées et vitesse en file. | Un succès de workflow seul n'atteste pas la version. SHA public complet par en-tête ou meta requis. Les contrôles HTML et les résultats Chromium/PageSpeed sont consultables séparément. Le succès réel d'un parcours de vente exige sa mesure métier configurée. |
| 14 | Écran et API Opérations, formulaires de qualification/capacités/faits/objectifs/collectes/inspection/publication, résultats détaillés persistés. | Compteurs de corrections CODE avec post-déploiement PASSED, part autonome, mesures obtenues, échecs, retours arrière, réouvertures en attente et coût attribué aux actions vérifiées. États incomplets et blocages consultables. |

## Exploitation

- Les nouvelles planifications sont explicites, bornées par les budgets existants et désactivables. Les clés fournisseurs et secrets restent dans l'environnement du serveur.
- Les tâches sont prises en charge toutes les minutes. La qualification est rafraîchie toutes les six heures par site avec un bail de tâche. Preuves, effets et surveillance des publications sont réévalués par le worker.
- Le coupe-circuit et les limites existantes continuent de régir les décisions de correction. La surveillance et la lecture de résultats déjà demandés continuent indépendamment.
- Les données anciennes ne deviennent pas automatiquement des preuves fraîches. Une ancienne exécution IA sans preuve d'acquittement est arrêtée comme ambiguë.
- Les routes de configuration et de publication passent par le proxy de session MFA et de protection CSRF. L'ingestion de journaux exige le jeton d'ingestion du serveur.
- En cas d'absence de SHA public, exposer `x-commit-sha`, `x-build-sha` ou une balise `meta name="commit-sha"` contenant le SHA complet. Un identifiant court ou un nom de branche est refusé.

## Validation et revue

Les sous-agents ont produit leurs lots puis relu les autres lots. Les revues ont notamment corrigé les doubles appels payants possibles après timeout, la libération prématurée d'une réservation à l'annulation ou à l'épuisement des reprises, les changements de contenu WordPress après validation et la validité des sources métier au moment de fusionner.

Avant une nouvelle publication WordPress autonome, les pauses et autorisations sont relues avec le contenu, l'originalité et les faits métier. Une reprise de recommandation approuvée réévalue la politique courante. La fusion recontrôle les preuves et les interdictions métier ; les anciens dossiers approuvés manuellement sans preuve structurée conservent leurs contrôles historiques, tandis qu'un dossier existant est recontrôlé même après une approbation humaine.

Les tests d'intégration Windows de ce lot précréent le fichier SQLite avant `prisma migrate deploy`. Les anciennes suites qui n'appliquent pas cette préparation peuvent échouer avec `Schema engine error` avant leur scénario. La CI Linux reste requise pour valider la suite complète, et son résultat doit être vérifié avant fusion.

La recette navigateur de l'écran a couvert la qualification incomplète, le refus de capacité non qualifiée, l'enregistrement d'un fait, d'un objectif et d'une planification. Les largeurs 320, 390, 768 et 1440 pixels ont un document de la même largeur, sans débordement horizontal.

## Dépendances externes

- Les observations J+7/J+28/J+56 exigent le temps écoulé et des collectes comparables. Elles ne peuvent pas être annoncées comme obtenues au moment de livrer ce module.
- WordPress nécessite une connexion effectivement configurée, des droits de publication et un document validé. Les faits et objectifs métier doivent provenir de sources validées, sans valeurs commerciales inventées.
- Backlinks et visibilité IA nécessitent des comptes fournisseurs déjà disponibles, prompts/modèles et budgets. Aucun abonnement nouveau n'est acheté.
- Le relais de journaux a besoin d'un fichier JSONL configuré sur l'hôte qui voit les requêtes. L'API ne fabrique pas des visites de robot en son absence.
- Les événements de leads qualifiés, ventes ou inscriptions nécessitent un instrument de mesure connecté. Les sessions ou conversions globales ne remplacent pas ces événements.
- IndexNow n'est pas activé sans moteur et infrastructure pertinents. L'Indexing API Google n'est pas utilisée pour publier des articles généraux.

Références des interfaces externes utilisées : [URL Inspection](https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect), [vérification Googlebot](https://developers.google.com/crawling/docs/crawlers-fetchers/verify-google-requests).
