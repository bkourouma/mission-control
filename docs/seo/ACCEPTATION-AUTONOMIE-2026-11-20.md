# Autonomie SEO — critères d'acceptation contractuels (20 novembre 2026)

Base auditée : e73c48314fe92b8187bbc4cd21283cee8a802b6d. Ce tableau fixe les comportements attendus avant les corrections. Il ne constitue pas une preuve de livraison. Les preuves de code, tests et production seront ajoutées après validation.

| # | Amélioration | Critère d'acceptation | Preuve attendue |
|---|---|---|---|
| 1 | Qualification automatique | Découverte de candidats dépôt/CMS/langues/propriétés depuis GitHub, HTML et comptes accessibles ; provenance/confiance et distinction déclaré/détecté/confirmé ; aucun rattachement ambigu ; chaîne CI et méthode de déploiement vérifiées avant capacité. | Tests positifs/négatifs, nouveau site isolé, qualification réelle des 4 sites sans mutation arbitraire de leur déploiement. |
| 2 | Dossier de preuve | Source datée, pages, constat reproductible, hypothèse, confiance, risque et critère de réussite ; fraîcheur et révocation contrôlées avant décision/fusion. Anciennes décisions distinguées. | Régressions des gardes et dossier consultable. |
| 3 | Collectes durables | Jobs persistants, baux atomiques, reprise après arrêt, retries bornés, plafonds et réservations conservés si facturation ambiguë ; erreurs visibles. | Tests concurrence/reprise/ambiguïté et cycle réel sans replay payant incertain. |
| 4 | Mesure après action | Contrôle technique immédiat puis baseline immuable avant action et horizons J7/J28/J56 programmés pour les nouvelles actions ; visibilité des états et insuffisances. | E2E isolé application→baseline→DONE→horizons→mesure ; pas de fausse conversion ou baseline rétroactive en production. |
| 5 | Diagnostic multi-sources | Départager demande, position, CTR, indexation, concurrence et conversion avec GSC/GA4 + inspections/robots/concurrence frais ; hypothèses multiples/inconnu si insuffisant ; diagnostic exploité par priorisation/UI. | Scénarios contradictoires et données manquantes ; état réel visible. |
| 6 | Correcteurs déterministes | Métadonnées et liens internes utiles aux sites Next.js, adaptateurs analysables, destination/intention prouvée, préconditions, diff borné et idempotent ; PR/CI/revue SHA/rollback ; ambiguïté→agent. | Fixtures Next.js réelles, refus des cas ambigus, PR de test isolée sans modification forcée des sites. |
| 7 | Surveillance adaptative | État durable par URL ; priorité modifications/pages stratégiques, rotation au-delà de 5 pages, espacement des stables, urgence erreurs ; limites, robots, concurrence, rétention. | Tests d'ordonnancement et cycle réel couvrant plus de 5 URLs sans surcharge. |
| 8 | Stratégie éditoriale | Enrichir/fusionner/mailler/créer/attendre entraîne un plan et une exécution adaptés ; fusion requiert cible et redirection prouvées ; cadence seule ne force pas création ; prévention cannibalisation. | Tests par décision et passage intégré du planner vers la recommandation/exécuteur. |
| 9 | Indexation et logs | Croisement crawl interne, Googlebot vérifié et version indexée ; dates/confiance explicites ; ingestion sécurisée/minimisée ; aucune visite inventée. | Tests de croisement, usurpation et déduplication, données réelles du relais. |
| 10 | Métier et local | Ingestion d'événements et segments depuis sources accessibles, déduplication, qualification sourcée, valeurs mesurées, pays/langue/appareil ; priorité et mesure raccordées ; zéro distinct de non configuré/absent/test. | Tests isolés connecteurs et segments, configurations et événements réellement disponibles ; aucune fausse vente/qualification en production. |

## Contraintes de livraison

Budgets et protections existants conservés. Aucun appel payant ambigu rejoué. Aucun secret ou donnée personnelle inclus dans les preuves. Fichiers personnels préexistants préservés. Les observations futures ne seront pas annoncées comme obtenues. Revue indépendante, contrôles sur le SHA final, PR/fusion puis déploiement et vérification runtime obligatoires.

## Traçabilité de l'implémentation du lot

Les trois lots ont été relus par un agent indépendant et par le coordinateur. Les défauts constatés en revue ont des régressions (ambiguïtés de qualification/AST, source éditoriale modifiée depuis le snapshot, lacune non prouvée, famine de surveillance, faux cache, devises mixtes, couverture interrompue, concurrence CRM et pays déclaré).

| # | Code et raccordement | Régressions principales |
|---|---|---|
| 1 | operations/qualification-discovery.ts, qualification-google.ts, qualification-reconcile.ts, qualification.ts → refreshSiteReadiness/capacités | qualification-discovery.integration.test.ts : nouveau site sans liens, découverte, association atomique, chaîne exacte, refus des ambiguïtés ; qualification-google.test.ts ; capacites-metier.test.ts (tous workflows, inventaire incomplet). |
| 2 | operations/preuves.ts → approbation, vérificateur et fusion ; nouveaux plans éditoriaux liés aux observations relues | preuves-effets.integration.test.ts ; editorial-plan.integration.test.ts (révocation, source actuelle, manifeste et contenu réellement modifié). |
| 3 | operations/queue.ts, collectes.ts, business.ts ; worker existant | queue.integration.test.ts ; collectes-review.integration.test.ts ; business.integration.test.ts ; 4 outboxes serveur avec tests de reprise/ACK/déduplication. |
| 4 | executeurs/appliquer.ts → captureOutcomeBaseline ; controle-en-ligne.ts → DONE ; effets.ts → worker | outcome-application.integration.test.ts : vrais services applicatifs/persistance/contrôle HTTP/horizons/mesure, frontière GitHub simulée, DB isolée, baseline immuable. |
| 5 | operations/diagnostic-sources.ts + diagnostic.ts → priorités et tableau Opérations | diagnostic-sources.test.ts ; business.integration.test.ts : GSC, inspection, SERP et résultat métier réellement consommés par le classement. |
| 6 | operations/metadata-next.ts et metadata.ts → branche GitHub isolée, CI/revue/merge habituels | metadata-next.test.ts et metadata-github.test.ts : titre depuis H1 exact, description existante, lien vers redirection prouvée ; idempotence et refus de réexports, bindings masqués, spreads, sources changées, révocation. |
| 7 | operations/page-watch.ts → probeTrackedPages/collectes ; déclenchement déploiement et contrôle après fusion | page-watch.integration.test.ts : 13 URL en 3 passages, stables espacées, priorité, fairness des 3 classes, bail, quota, reprise, robots ; aucune mesure absente appelée cache. |
| 8 | operations/editorial.ts + editorial-plan.ts → tous planners (news/mot-clé/manuel), exécuteur, vérificateur et fusion | editorial-plan.integration.test.ts et editorial-links.test.ts ; suites planner/collecteur/code/issue/verifier/fusion. Source/cible/manifeste/contenu/redirections contrôlés ; CREATE exige une lacune qualifiée, pas la seule cadence. |
| 9 | operations/collectes-indexation.ts et indexation-coverage.ts ; relais serveur robots existant | collectes-indexation.test.ts ; indexation-coverage.test.ts ; relais réel sans faux passage de robot. |
| 10 | operations/business-core.ts, business.ts, objectifs.ts, effets.ts, contacts.ts ; routes protégées et BUSINESS_EVENTS | business.integration.test.ts, business-core.test.ts, crm.integration.test.ts : événements, couverture, marchés/langue/appareil, pays déclaré CRM, duplication/concurrence, tests exclus, qualifications sourcées et états insuffisants. |

### Limites conservées explicitement

- Métadonnées dynamiques ou intentions de redirection ambiguës : analyse agent ou attente d'une preuve, pas de remplacement regex du code.
- Une lacune éditoriale ou une fusion n'est pas déduite de la seule absence de correspondance exacte du titre.
- Les événements FORM_SUBMISSIONS comptent les succès réels des handlers. Ils ne sont pas des leads qualifiés ; l'outbox ne prétend pas assurer une couverture journalière complète du traitement externe.
- Les propriétés GA4 sont attestées avant activation ; leur zéro d'événements clés ne prouve pas zéro demande commerciale. Le pays CRM est celui déclaré par le contact, et la langue GA4 celle du navigateur.
- Aucun effet futur J+7/J+28/J+56, aucune visite de robot ni conversion de test n'est annoncé comme observé en production. Les preuves runtime seront séparées des résultats isolés.

## Validation locale du lot stabilisé

Le 20 novembre 2026 : groupe de régression intégré de 34 fichiers et 527 tests réussi ; génération des types Next et vérification TypeScript réussies ; lint global sans erreur (62 avertissements existants), puis lint ciblé des derniers fichiers modifiés réussi. Recette navigateur de l'écran Opérations sur base isolée : création d'une source serveur, états incomplets explicites et largeurs document/viewport égales à 320, 390, 768 et 1440 pixels. Aucun événement synthétique envoyé en production. La CI Linux complète et le déploiement du SHA fusionné restent les portes de livraison.
