# Événements métier et diagnostic croisé

Ce document décrit les chemins exécutables du lot, leurs preuves et leurs limites. Il ne remplace pas les preuves de déploiement du SHA final.

## Mesures et sources

`business-core.ts` et `business.ts` permettent des sources GA4, CRM et serveur WEBHOOK. Une source porte une définition explicite, une provenance, une date de validation et une date de révision. L'authentification du dashboard protège leur configuration et leur désactivation. La définition, la métrique et le nom d'événement ne sont pas modifiés silencieusement sur une source existante.

- GA4 : rapport complet, borné à 5 pages de 1 000 lignes, filtré sur le domaine exact et Organic Search. Dimensions stockées : date, page d'arrivée sans paramètres, pays ISO alpha-2, langue du navigateur et appareil. L'activation automatique exige un flux web confirmé par la qualification, ou des événements effectivement reçus au domaine exact pour une propriété déjà déclarée ; un rapport vide ne prouve pas le rattachement. La métrique générale `keyEvents` reste `ORGANIC_CONVERSIONS` et ne devient jamais un lead qualifié. Un nom d'événement précis peut être associé à une autre métrique uniquement avec sa définition/provenance validée. Un rapport tronqué ou soumis aux seuils ne produit pas de zéro. Une erreur conserve les observations antérieures et un état d'échec.
- CRM : `Product.siteId` fournit le rattachement prouvé. `ContactStatus.QUALIFIED` signifie « besoin et budget confirmés » dans le modèle existant. La création d'un contact déjà qualifié et les transitions futures vers ce statut enregistrent l'événement atomiquement avec la modification CRM. Ni nom, ni adresse, ni téléphone, ni identifiant de contact en clair ne sont copiés dans les mesures SEO. Il s'agit de transitions explicites, pas d'une reconstruction des qualifications historiques ni d'un comptage de personnes uniques.
- WEBHOOK : un secret serveur de 256 bits est propre à chaque source, renvoyé une seule fois à sa création, conservé uniquement sous forme de hash dans Mission Control. Le relais publie des événements dont la réussite est confirmée par le serveur d'origine. `FORM_SUBMISSIONS` est distinct de `QUALIFIED_LEADS`, `SALES` et `REGISTRATIONS`.

Chaque objectif choisit une source explicite, sauf le total organique GA4 dont le sens est déjà fixé. Deux fournisseurs ne sont jamais additionnés implicitement pour le même résultat.

## Contrat d'ingestion serveur

`POST /api/ingest/seo-business/{sourceId}`, en HTTPS, en-tête `Authorization: Bearer <secret de la source>`.

```json
{
  "events": [{
    "eventId": "identifiant-opaque-stable-du-succes",
    "at": "2026-11-20T10:00:00Z",
    "pagePath": "/contact",
    "language": "fr",
    "device": "MOBILE"
  }],
  "coverage": {"from": "2026-11-19", "to": "2026-11-19"}
}
```

L'exemple est illustratif, jamais envoyé en production. Les dimensions sont facultatives et restent absentes lorsqu'elles sont inconnues. Les valeurs monétaires nécessitent une devise ; des devises différentes ne sont pas additionnées. Le pays n'est pas déduit de la langue. La langue GA4 est celle du navigateur ; une langue de formulaire doit être déclarée comme telle dans la définition de sa source.

Le batch accepte 100 événements au plus et 64 KiB. Le reçu et l'agrégat sont écrits dans une même transaction, avec une contrainte unique sur le hash de `(sourceId,eventId)`. Une répétition, y compris à la même milliseconde, ne compte pas deux fois. Le quota est de 10 000 nouveaux reçus par source et jour. Les reçus sont retenus 90 jours, les agrégats 400 jours ; aucun événement de plus de 90 jours n'est admis. Les agrégats de test sont séparés des agrégats réels et exclus des objectifs/priorités ; l'ingestion d'un test est refusée en production.

`coverage` est facultatif. Il affirme que le relais a transmis **tous** les succès des journées terminées indiquées. Il exige donc un envoi durable avec accusé de réception, et non un simple fetch en mémoire. Une absence de message ne prouve jamais une absence de conversion. Deux couvertures séparées par un trou ne sont pas fusionnées en un intervalle artificiellement complet.

Les états distinguent `NOT_CONFIGURED`, `MISSING`, `PARTIAL`, `ZERO_OBSERVED` et `OBSERVED`. Une attribution manquante (pays, langue, appareil ou page) empêche d'annoncer un zéro sur ce segment. Le CRM fournit le pays explicitement déclaré sur le contact, normalisé seulement depuis un code ISO reconnu ou un libellé exact connu : `CI`, `CIV` et `Côte d'Ivoire` deviennent `ci`, mais une ville ou un libellé ambigu restent inconnus. Ce pays est étiqueté comme déclaration CRM, jamais comme géolocalisation d'une visite organique. Le filtre pays est utilisable lorsque l'attribution est complète ; langue, appareil et page d'arrivée restent indisponibles pour le CRM actuel.

## Points d'instrumentation vérifiés dans les dépôts

Lecture GitHub du 20 novembre 2026 :

| Site | Chemin | Succès à compter | Cas exclus |
|---|---|---|---|
| Alliance | `src/app/api/lead/route.ts` | `prisma.lead.create` réussi, avec son `leadId` persistant | Honeypot, validation refusée, échec de persistance. L'e-mail est secondaire. |
| Clinique | `src/app/api/lead/route.ts` | Webhook configuré ayant répondu avec succès | Honeypot, 503 sans configuration, 502 après échec. |
| ImmoTopia | `src/app/api/lead/route.ts` | n8n a confirmé la réception, branche `forwarded:true` | Honeypot et faux succès `forwarded:false`. |
| École | `lib/leads/handler.ts` | `handleLead` termine sans échec de sink critique, `correlationId` stable | Échec d'un sink critique ; aucune qualification commerciale implicite. |

L'état réellement déployé de l'instrumentation de ces sites doit être attesté dans le dossier de livraison global. Le présent document identifie les flux et les conditions, pas leur statut de publication.

## Diagnostic exécuté

`buildRecommendationPriorities` lit GSC, GA4, les inspections d'URL, l'audit interne, les passages Googlebot vérifiés et deux relevés SERP comparables par mot-clé, appareil, lieu et langue. Les inspections/audits doivent dater de moins de 7 jours, le dernier relevé SERP de moins de 14 jours et son précédent de moins de 35 jours. Les fenêtres GSC/GA4 exigent au moins 20 jours observés sur 28 avant de comparer leurs totaux.

Le diagnostic expose des hypothèses distinctes d'indexation, demande, position, concurrence, CTR/présentation SERP et conversion, ou plusieurs/inconnues. Une exclusion de l'index n'est pas déduite de l'absence de journal robot. Une concurrence observée exige des domaines ayant réellement dépassé le site dans des relevés comparables. Les sources gardent leurs références, dates et fraîcheur ; le résultat ne revendique aucune causalité.

Les observations métier/segments réellement couverts entrent dans le classement des recommandations. Une valeur configurée par résultat reste distincte d'un montant effectivement mesuré. Les résultats détaillés sont renvoyés pour l'interface Opérations.

## Validation et état constaté

Le 20 novembre 2026 à 18:23 UTC, une lecture seule de l'API GA4 a accepté les cinq dimensions du nouveau connecteur sur les quatre propriétés existantes, sans seuil ni perte `other row`. Fenêtre du 10 au 17 novembre : Alliance 2 lignes, Clinique 0, École 0, ImmoTopia 18 ; total des événements clés égal à zéro dans chaque réponse. Cela décrit les observations GA4, pas l'absence de demandes commerciales réelles. Aucune conversion n'a été envoyée à Google.

La lecture du CRM a trouvé zéro contact `QUALIFIED` et un produit non encore rattaché à un site, dont `Product.url=https://immotopia.cloud` prouve le domaine exact. La découverte expose ce candidat et l'activation peut réconcilier ce lien nul si le domaine désigne un site unique et si l'URL n'a pas changé. Un rattachement existant n'est jamais écrasé. Aucun rattachement n'est inféré du seul nom du produit ; aucun historique de qualification n'est fabriqué.

Les suites `business-core.test.ts`, `business.integration.test.ts`, `diagnostic-sources.test.ts`, `preuves-effets.test.ts`, `preuves-effets.integration.test.ts` et `crm.integration.test.ts` couvrent 64 tests. Le lot de 63 tests a réussi, puis les deux suites métier/CRM ont été rejouées après l'ajout de la régression de concurrence : 37 tests réussis. Elles couvrent notamment le flux DB vers la priorité, les contradictions, les données périmées, la déduplication à milliseconde identique, l'authentification par source, la minimisation, les tests séparés, le zéro et l'attribution manquante, les devises mixtes et la révocation pendant une lecture GA4, le refus d'un site archivé, la reprise après pause CRM et la transition CRM atomique. Deux demandes simultanées de qualification produisent une seule transition et un seul événement. Le fichier SQLite de la fixture CRM est précréé pour son exécution Windows ; aucune assertion fonctionnelle n'a été retirée.

Références officielles : [schéma de l'API Data GA4](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema), [runReport et couverture des lignes](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport).
