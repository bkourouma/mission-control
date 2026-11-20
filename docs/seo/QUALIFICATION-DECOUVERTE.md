# Qualification et découverte des sites

La qualification est appelée depuis l'écran Opérations et par les tâches persistantes `SITE_QUALIFICATION`. Elle ne déclenche aucun déploiement et ne lance aucun appel fournisseur payant.

`SeoSiteReadiness.connections.discovery` conserve un dossier versionné : dates de collecte et d'expiration, candidats, source reproductible, confiance, état déclaré/détecté/confirmé/ambigu, choix retenus, réconciliations et limites. Les déclarations seules ne sont pas des preuves.

La page publique passe par le fetcher protégé contre les domaines étrangers, les adresses privées, les redirections dangereuses et les réponses trop volumineuses. `html.lang` confirme une langue servie ; un `hreflang` non visité n'est qu'une détection. WordPress peut être découvert par son HTML et son endpoint REST public, sans jamais en déduire un droit de publication. Les dépendances du dépôt sont lues au SHA immuable pour confirmer la technologie et les scripts.

Pour un site sans dépôt associé, l'inventaire GitHub accessible est examiné. Le domaine doit apparaître dans la homepage du dépôt, dans une configuration comprise (CNAME, homepage de package.json, alias Vercel), ou dans un lien GitHub de la page publique. Le SHA de la branche publiée doit aussi correspondre au SHA complet attesté par la page publique. Un nom ou une description ressemblante ne suffit jamais. Plusieurs candidats confirmés ou un ensemble de candidats tronqué empêchent l'association automatique.

L'inventaire est borné à deux pages de 100 dépôts ; la recherche de configuration complémentaire concerne au plus douze dépôts et la vérification de candidats au plus dix. Les limites sont exposées, pas présentées comme une recherche exhaustive. Un inventaire GitHub incomplet ou plus de dix candidats empêchent la sélection automatique. Une recherche complémentaire limitée reste explicitement signalée.

Un candidat fortement confirmé peut créer un projet minimal et son association de dépôt, dans une transaction idempotente. Les associations existantes et les déclarations de propriétés ne sont pas écrasées. Les collisions et changements de site interrompent la réconciliation. Le mécanisme ne crée ni serveur, ni abonnement, ni secret.

Les propriétés Search Console et les flux web GA4 sont lus dans les comptes accessibles. Une propriété GSC de préfixe d'URL exige l'origin exact de la page servie ; un nom, l'alias www ou un autre protocole ne l'élargit pas. Les propriétés de domaine conservent leur portée explicite. Les flux GA4 sont rapprochés de leur URI de domaine et, si observable, de leur identifiant de mesure dans le HTML. Un flux ambigu n'est pas choisi. Une API Admin Google désactivée ou inaccessible est distinguée d'un compte sans propriété. Les sites Umami sont rapprochés par domaine exact et ne doivent pas être liés ailleurs.

La réception de données reste distincte de l'association d'une propriété : les dernières collectes réussies conservent leurs dates propres. Une contradiction avec le flux GA4 configuré bloque la préparation et ne remplace pas silencieusement l'identifiant.

L'activation CODE exige la preuve d'une suite de tests effectivement exécutée et d'un déploiement réussi au SHA courant, ainsi que l'attestation publique du même SHA. La méthode de déploiement est sourcée par le workflow exécuté et sa configuration au SHA exact. Une simple étiquette « CI/CD » ou une sonde de santé ne prouve pas l'exécution des tests. Un site sans chaîne vérifiable reste bloqué avec sa raison ; aucun workflow de production arbitraire n'est lancé pour essayer de le qualifier.

Validations : `qualification-discovery.test.ts`, `qualification-google.test.ts`, `qualification-discovery.integration.test.ts` et les régressions de qualification dans `capacites-metier.test.ts`. Le scénario intégré crée un nouveau site dans une base isolée, découvre ses sources, réconcilie le dépôt/projet, vérifie la chaîne, puis vérifie l'autorisation ou le refus de capacité. Il ne crée aucun événement analytique dans la production.

Références des API utilisées : [Google Analytics Admin accountSummaries](https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1beta/accountSummaries/list), [flux web GA4](https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1beta/properties.dataStreams), [recherche et pagination GitHub](https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api).
