# Scénario de bout en bout : un consultant SEO prend un site en charge

Date : 5 décembre 2026. But : vérifier à l'écran que l'application permet de faire, seule, tout le travail d'un consultant SEO sur un site, de la prise en charge au rapport client, et noter ce qu'un expert y trouverait insuffisant.

## Cadre

- **Où** : en production (`dashboard.allianceconsultants.net`), dans le navigateur, session ouverte par le propriétaire. Les clés DataForSEO, IA et Search Console n'existent qu'en production. Une répétition sans service externe se fait en local (base de test, sorties vers Internet coupées).
- **Site** : un site de test temporaire créé pour l'occasion. Si l'application refuse un domaine déjà suivi, le scénario se déroule sur EcoleDigitale (le site où l'enjeu est le plus faible, pilote automatique coupé) avec des éléments nommés « TEST », retirés à la fin.
- **Dépense** : 5 $ au plus pour tout le scénario. Chaque appel payant passe par un devis affiché avant de lancer ; on note le coût réel après. On s'arrête avant de dépasser.
- **Interdits** : aucune publication WordPress, aucune fusion de PR, aucun e-mail ni WhatsApp vers un tiers, aucun changement des réglages du pilote automatique.
- **Notation de chaque étape** : Réussi / Réussi avec réserve / Échec, plus une ligne « regard d'expert » (ce qui manque pour décider).

## Étapes

| N° | Étape | Action à l'écran | Résultat attendu | Coût |
| --- | --- | --- | --- | --- |
| 1 | Prise en charge | SEO → Nouveau site : nom, domaine, pays Côte d'Ivoire, langue français | Site créé, écran d'accueil du site, sources à relier listées | 0 |
| 2 | Sources | Paramètres : relier Search Console, GA4, Umami ; termes de marque (nouveau) | État de chaque source lisible, erreurs expliquées | 0 |
| 3 | Audit technique | Audit → lancer un audit (liens depuis l'accueil + sitemap) | Avancement visible, audit terminé, score, nombre de pages | 0 |
| 4 | Lecture de l'audit | Problèmes triés par impact réel (nouveau), pages, comparaison | Les problèmes qui touchent les pages vues dans Google sont en tête | 0 |
| 5 | Tâche depuis un problème | Bouton « Créer une tâche » sur un problème (nouveau) | Tâche visible dans Actions avec le lien vers le problème | 0 |
| 6 | Vitesse | Audit → Vitesse : mesure mobile et ordinateur | Note labo, données terrain si Google en a, sinon vitesse réelle (nouveau) | 0 |
| 7 | Données structurées | Audit → Données structurées | Types détectés, erreurs par page | 0 |
| 8 | Indexation | Collectes → inspection d'URL ; IndexNow (nouveau) | Statut d'indexation par URL, envoi journalisé | 0 |
| 9 | Mots-clés à suivre | Mots-clés : ajout de 10 mots-clés, dont 2 avec une ville (nouveau) | Mots-clés listés avec lieu, appareil, étiquettes | 0 |
| 10 | Recherche de mots-clés | Mots-clés → Idées : une graine, modes « associés » et « questions » | Volumes, difficulté, intention ; questions PAA réelles (nouveau) | ≈ 0,10 $ |
| 11 | Stratégie | Mots-clés → Stratégie : 1 graine | Sujets regroupés par ressemblance des résultats Google, page pilier | ≈ 0,40 $ |
| 12 | Relevé de positions | Positions → relevé à la demande (10 mots-clés) | Positions, URL classée, éléments de la page de résultats | ≈ 0,05 $ |
| 13 | Lecture des positions | Vue d'ensemble, pages, cannibalisation, éléments SERP, annotations (nouveau) | Visibilité, trafic estimé non nul même sans volume (nouveau), courbe de clics calibrée (nouveau) | 0 |
| 14 | Concurrents | Concurrents : découverte, ajout de 3, écart de mots-clés, historique (nouveau), nouvelles pages (nouveau) | Mots-clés manquants classés par intérêt | ≈ 0,30 $ |
| 15 | Backlinks | Backlinks : relevé avec devis | Domaines référents, ancres, nouveaux et perdus, score de spam et liens à récupérer (nouveau), désaveu (nouveau) | ≈ 0,30 $ |
| 16 | Search Console | Requêtes, pages, pays, appareils ; marque / hors marque (nouveau) ; contenus en déclin (nouveau) | Chiffres cohérents avec Google, export CSV | 0 |
| 17 | Brief | Rédaction → nouveau document sur un mot-clé → brief | Plan, questions, termes, longueur cible, concurrents lus | ≈ 0,05 $ |
| 18 | Article | Générer l'article, lire les notes en direct, corriger jusqu'à 80 | Texte en français correct, note qui réagit à la frappe, aucun chiffre inventé | ≈ 0,20 $ |
| 19 | Maillage et balisage | Liens internes proposés depuis les pages du site (nouveau), JSON-LD Article et FAQ (nouveau), auteur et sources (nouveau) | Liens vers de vraies pages, JSON-LD valide | 0 |
| 20 | Originalité | Contrôle d'originalité du document | Note, passages repris surlignés, rapport PDF | ≈ 0,05 $ |
| 21 | Export | Export Word et HTML ; WordPress : brouillon seulement si un site de test est relié | Fichiers lisibles ; aucune publication | 0 |
| 22 | Visibilité IA | 5 invites, relevé avec devis ; AI Overviews des mots-clés suivis (nouveau) ; robots IA et visites IA (nouveau) | Taux de citation, sources citées, part de voix | ≈ 0,30 $ |
| 23 | Plan d'actions | Actions → idées actualisées, score d'opportunité (nouveau), 2 tâches créées | Idées triées par priorité, puis par score d'opportunité | 0 |
| 24 | Alertes | Règle « chute de position » sur une étiquette ; anomalie de trafic (nouveau) | Règle enregistrée, alerte de démonstration lisible | 0 |
| 25 | Rapport client | Rapports → modèle mensuel → produire le PDF (envoi coupé) | PDF propre, chiffres identiques aux écrans | 0 |
| 26 | Superviseur | Recommandations issues des étapes précédentes | Chaque constat important devient une recommandation ; rien n'est appliqué | 0 |
| 27 | Mesure d'effet | Opérations → effets ; « ce qui a marché » (nouveau) | Référence avant action enregistrée | 0 |
| 28 | Clôture | Archivage du site de test, relevé des dépenses du mois | Site archivé, dépense totale ≤ 5 $ | 0 |

## Grille du regard d'expert

Pour chaque écran, cinq questions :

1. **Vrai** : le chiffre affiché est-il juste et daté (source, période, fraîcheur) ?
2. **Utile** : l'écran dit-il quoi faire, ou seulement ce qui est ?
3. **Priorisé** : ce qui rapporte le plus est-il en haut ?
4. **Relié** : peut-on passer du constat à l'action (tâche, recommandation, document) sans ressaisie ?
5. **Honnête** : les limites sont-elles dites (donnée partielle, estimation, absence de volume) ?

## Résultats de la répétition en local

### Conditions d'exécution

Avant la mise en ligne, le scénario n'a pas pu être joué en production : aucun navigateur relié n'avait de session ouverte, et la connexion du propriétaire est requise. À la place, une répétition a été faite en local le 5 décembre 2026, sur la branche d'intégration (commit 32a2b0d). Le serveur était neutralisé (clés vides, sorties vers Internet coupées) et le jeu de démonstration chargé : un site riche « Démo Immobilier » et un site vide « Démo Vide ». Trois passes ont été faites à l'écran : la première a trouvé les défauts E1 à E12, la deuxième E13 à E15, la troisième a confirmé les corrections. Tout ce qui lit des données a donc été vu à l'écran. Tout ce qui lance un appel externe (DataForSEO, IA, Google, WordPress, IndexNow, e-mail) n'a pas été joué. Dépense : 0 $. Aucune publication, aucune fusion, aucun envoi, pilote automatique non touché.

### Résultat par étape

| N° | Statut | Coût réel | Constat et regard d'expert |
| --- | --- | --- | --- |
| 1 | Réussi avec réserve | 0 | Création d'un site non jouée. Les 36 écrans du site riche et les 21 du site vide répondent. Le site vide montre des états de départ guidés (« Aucune propriété Search Console n'est reliée à ce site », bouton « Configurer dans les paramètres »). |
| 2 | Réussi avec réserve | 0 | Paramètres ouverts, section « Termes de marque » présente avec le terme « demo immobilier ». La liaison réelle de Search Console, GA4 et Umami n'a pas été jouée (clés vides). |
| 3 | Réussi avec réserve | 0 | Lancement d'audit non joué (sorties coupées). L'audit du jeu est lu : santé 81,2 / 100, optimisation 30,6 / 100, 85 pages explorées. |
| 4 | Réussi | 0 | Tri par « Impact » par défaut, avec la phrase « Impact : impressions concernées pondérées par la gravité (une erreur compte pleinement, un avertissement pour 30 %, une remarque pour 5 %) ». 17 erreurs, 169 avertissements, 75 remarques. « Liens internes cassés » en tête (4 pages, 9 429 impressions concernées, 107 clics). |
| 5 | Réussi avec réserve | 0 | Bouton « Créer une tâche » présent sur chaque ligne. La création est couverte par les tests, non rejouée à la dernière passe. |
| 6 | Réussi avec réserve | 0 | Écran ouvert. Valeurs du jeu : LCP 2,8 s (à améliorer), INP 247 ms, CLS 0,07, note labo 61, « visiteurs réels · mesuré le 5 déc. ». Mesure réelle non jouée. |
| 7 | Réussi | 0 | Écran ouvert. L'audit remonte « Propriété recommandée absente des données structurées » (43 pages), « Valeur invalide dans les données structurées » (1 page) et « JSON-LD invalide » (1 page). |
| 8 | Réussi avec réserve | 0 | L'écran Opérations liste l'état par URL (« index Google : non observé · audit HTTP 200 · 0 passages vérifiés »). Inspection réelle et envoi IndexNow non joués. |
| 9 | Réussi avec réserve | 0 | 25 mots-clés suivis dans le jeu. Ajout avec ville non joué (la liste des lieux vient de DataForSEO). |
| 10 | Non joué | 0 | Appel payant non lancé. L'écran Explorer propose des exemples tirés des requêtes du site (« location appartement abidjan », « prix loyer abidjan », « appartement à louer cocody »). |
| 11 | Non joué | 0 | Appel payant non lancé. |
| 12 | Non joué | 0 | Appel payant non lancé. Les relevés du jeu sont lus à l'étape 13. |
| 13 | Réussi | 0 | Vue d'ensemble avec « Visibilité (%) par semaine », « Trafic estimé par semaine », « Position moyenne par semaine ». 25 mots-clés, position observée 11,7, 3 dans les 3 premiers, 10 dans les 10 premiers, visibilité 1,9 %. |
| 14 | Réussi avec réserve | 0 | Phrase de périmètre sur la comparaison, courbe « par semaine », historique « 6 mois relevés » avec le site lui-même, « par mois ». Découverte et relevés réels non joués. |
| 15 | Réussi avec réserve | 0 | Colonne « Score de spam » remplie, courbe « Autorité (0-100) par relevé ». Relevé réel non joué. |
| 16 | Réussi | 0 | Période « 5 nov. – 2 déc. 2026 (28 jours) » avec la phrase « Données jusqu'au 2 déc. 2026 : Google livre ses chiffres avec quelques jours de retard. ». Même période et même phrase sur la vue d'ensemble et Trafic. Modes Marque et Hors marque, onglets « À portée de main », « Cannibalisation », « Contenus en déclin ». Export CSV non cliqué. |
| 17 | Non joué | 0 | Génération non jouée (clé IA vide). L'onglet Brief d'un document du jeu s'ouvre. |
| 18 | Réussi avec réserve | 0 | Génération non jouée. Le document « Prix des loyers à Abidjan en 2026 : le guide par quartier » s'ouvre (236 mots, score de contenu 100, SEO 72 / 100, 7 contrôles validés sur 10). |
| 19 | Réussi avec réserve | 0 | Onglets Liens et Publication présents, aucun lien proposé dans un titre. Propositions de liens et JSON-LD couverts par les tests. |
| 20 | Non joué | 0 | Appel payant non lancé. L'écran dit « Rapport d'originalité (PDF) : disponible après une analyse d'originalité du texte ». |
| 21 | Réussi avec réserve | 0 | Boutons « Exporter en Word (.docx) » et « Exporter en HTML » présents, fichiers non ouverts. « WordPress n'est pas relié à ce site ». Aucune publication. |
| 22 | Réussi avec réserve | 0 | Lecture du jeu : 56 % des réponses citent le site (+6,0 points), Perplexity Sonar 63 %, Gemini 2.5 Flash 50 %, courbe « par relevé ». La tonalité n'est affichée que si le site a un rang. L'écran dit « L'IA n'est pas configurée » et ne lance rien. Robots : 1 296 passages sur 28 jours, 6 robots (Googlebot 581, GPTBot 208, Bingbot 195, ClaudeBot 124, PerplexityBot 104, OAI-SearchBot 84), 3,2 % de réponses en erreur. Relevé réel non joué. |
| 23 | Réussi | 0 | 113 idées. En-tête : « Les idées sont classées par priorité (haute, moyenne, basse), puis par score d'opportunité, de la plus rentable à la moins rentable. » Scores de 178,7 à moins de 1, plus aucune carte « Score d'opportunité : 0 ». Quand rien n'est chiffrable, la carte dit pourquoi (par exemple « Gain non chiffré (la page est déjà en première position) »). 4 tâches dans le jeu. Création de 2 tâches non rejouée. |
| 24 | Réussi avec réserve | 0 | 6 alertes ouvertes, dont « Variation inhabituelle du trafic : 62 % de clics en moins qu'un mardi habituel (1er décembre) » et une règle personnalisée déclenchée (« Guide des loyers : perte de 3 places »). Création d'une règle non jouée. Aucun envoi. |
| 25 | Réussi avec réserve | 0 | Un rapport « Rapport mensuel Démo Immobilier » (20 blocs, pas d'envoi planifié). Production du PDF non jouée à l'écran. L'alignement des périodes du rapport sur le dernier jour livré est couvert par les tests (lot 16). |
| 26 | Réussi avec réserve | 0 | La page Projets annonce « 2 à décider ». L'écran du superviseur s'ouvre. Rien n'est appliqué. |
| 27 | Réussi | 0 | Écran Opérations, « Effets observés » pour « Enrichir le guide des loyers 2026 (tableau par quartier) » : J+7, 89 → 150 clics (+69 %, autres pages +6 %) ; J+28, 349 → 688 clics (+97 %, autres pages +2 %) ; J+56 attendue le 30 décembre 2026. Verdict « Effet positif probable », avec la mention que ces comparaisons ne prouvent pas la cause. |
| 28 | Non joué | 0 | Sans objet en local (aucun site de test créé). La page Projets affiche « 0,000 $ dépensés sur 50 $ ce mois-ci ». |

### Défauts trouvés et corrigés

- **E1** : la page d'un document de rédaction tombait en erreur 500 en développement (lot 11).
- **E2** : un jour pas encore livré par Google était compté comme 0 dans Search Console, la vue d'ensemble et Trafic (lot 14, étendu aux rapports et aux lectures automatiques au lot 16).
- **E3** : Concurrents et Positions donnaient des chiffres différents sans le dire (lot 13b).
- **E4** : la colonne « Score de spam » était vide (lot 13b).
- **E5** : « Créer un contenu pour … » s'affichait alors que la page existe, les scores étaient tassés, et « Titres trop longs » passait devant des erreurs (lots 13b et 15).
- **E6** : les tonalités étaient comptées sur des réponses qui ne nomment pas le site (lot 13a).
- **E7** : une Remarque passait devant les Erreurs dans le tri par impact (lot 13a).
- **E8** : les exemples de mots-clés étaient génériques (lot 13a).
- **E9** : le jeu n'avait aucune alerte d'anomalie de trafic (lot 13a).
- **E10** : des codes internes bruts apparaissaient sur l'écran Opérations (lot 13a).
- **E11** : le site lui-même était absent de l'historique des concurrents (lot 13b).
- **E12** : un lien interne était proposé dans le titre H1 (lot 13a).
- **E13** : des courbes hebdomadaires, mensuelles ou par relevé étaient libellées « par jour » (lot 17).
- **E14** : l'en-tête des Actions annonçait un tri par score seul (lot 17).
- **E15** : des cartes d'idées montraient deux gains contradictoires, et aucune estimation pour une page déjà dans les 10 premiers (lot 17).

### Regard d'expert, vue d'ensemble

- **Vrai** : les périodes finissent au dernier jour réellement livré et l'écran le dit. La même période est affichée sur Search Console, la vue d'ensemble et Trafic. Les chiffres de Positions et de Concurrents diffèrent encore, mais l'écran explique pourquoi. Non vu à l'écran : l'écran Trafic côté Google Analytics, car le jeu n'a pas de propriété GA4.
- **Utile** : chaque problème d'audit et chaque alerte porte un bouton « Créer une tâche ». Les idées disent quoi faire sur quelle page.
- **Priorisé** : l'audit est trié par impressions touchées, les idées par priorité puis par gain de clics chiffré. Limite : sur un petit site, la courbe de clics peut être plate en haut de classement, et le gain d'une page déjà bien placée n'est alors pas chiffré (la carte le dit).
- **Relié** : on passe du problème à la tâche, de l'idée à la tâche, puis de la tâche à l'effet mesuré (J+7, J+28, J+56).
- **Honnête** : les estimations sont nommées comme telles (« tonalité estimée », « Robot déclaré », « Effet positif probable ») et les données partielles sont signalées.

## Résultats en production (5 décembre 2026)

### Conditions d'exécution

Le scénario a été joué en production le 5 décembre 2026, après la mise en ligne de la PR #38, dans le navigateur du propriétaire (connexion faite par lui). Un site de test « TEST scénario 2026-12-05 » a été créé sur le domaine `ecoledigitale.allianceconsultants.net` (portée « Sous-domaine », Côte d'Ivoire, second lieu Abidjan), puis archivé à la fin. Dépense réelle : 0,528 $ chez DataForSEO (total du mois, tous sites) et environ 0,015 $ d'IA, pour un plafond de 5 $. Aucune publication, aucune fusion faite par le scénario, aucun e-mail ni WhatsApp vers un tiers, pilote automatique non touché. Les alertes du site de test, actives par défaut, ont été coupées avant la fin.

### Résultat par étape

| N° | Statut | Coût réel | Constat |
| --- | --- | --- | --- |
| 1 | Réussi avec réserve | 0 | Site créé. Le domaine était déjà suivi par un autre site : accepté sans avertissement (P13). |
| 2 | Réussi avec réserve | 0 | Search Console reliée, terme de marque enregistré. GA4 non relié (identifiant inconnu), Umami impossible (chaque site Umami est déjà lié). Audit « Quotidien » par défaut (P16). |
| 3 | Réussi | 0 | Audit en 45 s : 41 pages, santé 100, optimisation 71, 0 erreur, 46 avertissements, 5 remarques. |
| 4 | Réussi | 0 | Tri par impact vérifié sur Alliance Consultants (impressions et clics concernés). Sur un site sans données Search Console, la colonne n'apparaît pas. |
| 5 | Réussi avec réserve | 0 | Tâche créée depuis l'audit, sans confirmation visible ; l'idée équivalente reste « Nouvelle » (P14). |
| 6 | Réussi | 0 | Labo mobile 98, LCP 1,2 s, CLS 0,00. Pas de données terrain, dit clairement. |
| 7 | Réussi | 0 | 41 pages avec données structurées, 13 types, 0 erreur. |
| 8 | Réussi, constat métier | 0 | Inspection de l'accueil : « Exclue de l'index », « Explorée, actuellement non indexée », dernier passage de Google le 16 octobre 2026. Même état pour l'accueil de CliniquePro ; l'accueil d'Alliance Consultants est indexé. Résultat lisible seulement en JSON brut, aucune alerte (P5, P15). |
| 9 | Réussi avec réserve | 0,132 $ | 11 mots-clés suivis. Un même mot-clé ne peut pas être suivi dans deux lieux (P12). L'ajout lance un relevé payant sans devis (P9). |
| 10 | Réussi avec réserve | 0,024 $ | Devis 0,096 $. Une seule idée par mode en Côte d'Ivoire (P11). |
| 11 | Réussi avec réserve | 0,370 $ | Devis 0,4204 $. 23 « sujets » d'un seul mot-clé, plusieurs hors sujet, tous « page pilier » (P10). |
| 12 | Réussi | compris en 9 | 22 relevés reçus sur 22 en une trentaine de minutes. Tous hors top 100, ce qui concorde avec l'étape 8. |
| 13 | Réussi avec réserve | 0 | Annotation ajoutée, éléments de la page de résultats lisibles (aperçu IA sur 5 mots-clés sur 5). Cannibalisation : « Continuez ainsi » alors qu'aucun mot-clé n'est classé (P17). |
| 14 | Échec partiel | 0 | Découverte, ajout de 3 concurrents et comparaison réussis. Écart de mots-clés (devis 0,072 $) : « DataForSEO a refusé un paramètre de la requête » (P3). Une ligne « google play » à la place d'un domaine. |
| 15 | Réussi | 0,021 $ au plus | Devis détaillé, cache de 30 jours. Autorité 0, 1 domaine référent. |
| 16 | Réussi avec réserve | 0 | Import réussi. 28 jours : 0 clic, 0 impression. Plus aucune impression depuis le 27 octobre, alors que l'écran annonce « Données du 4 août 2025 au 3 déc. 2026 » (P7). |
| 17 | Échec de qualité | 0,002 $ | Brief lancé sans devis (P8), « Pages lues : 1 », plan hors sujet, 30 termes tirés d'une seule page concurrente, triés par ordre alphabétique, tous à 100 %, marque du concurrent comprise (P2). |
| 18 | Échec | 0,005 $ | « Article généré : 0 mot », deux fois, facturé, annoncé comme un succès (P1). Lancé sans devis (P8). |
| 19 à 21 | Non joué | 0 | Liens, JSON-LD, originalité et exports dépendent de l'article (étape 18). |
| 22 | Échec partiel | 0,006 $ | Devis « au plus 0,05 $ ». Perplexity répond (site non cité, 12 sources concurrentes listées). Gemini en échec, comme sur les quatre autres sites (P4). |
| 23 | Réussi avec réserve | 0 | 17 idées, 2 tâches. Idée « Créer un contenu » pour le terme de marque et pour un sujet qui a déjà sa page ; aucune idée sur l'indexation (P18, P5). |
| 24 | Réussi | 0 | Règle personnalisée créée sur une étiquette. Alertes actives par défaut sur un site neuf. |
| 25 | Réussi avec réserve | 0 | Rapport « Audit complet » créé, sans envoi. Aperçu vide : l'audit du jour est hors période. Libellé « Notices » au lieu de « Remarques » (P6). |
| 26 | Réussi | 0 | Grille du superviseur lue, rien appliqué. |
| 27 | Réussi | 0 | Aucun effet mesuré sur un site neuf, expliqué par l'écran. |
| 28 | Réussi | 0 | Site de test archivé. |

### Constat métier à traiter hors de l'application

Les pages d'accueil d'EcoleDigitale et de CliniquePro ne sont plus dans l'index de Google (« Explorée, actuellement non indexée »). Google peut les lire (robots.txt et balises l'autorisent, la page répond 200, la canonique est la bonne) mais a choisi de ne pas les garder. Dernier passage le 16 octobre 2026, dernière impression le 26 octobre. Tant que cela dure, la page d'accueil ne peut apparaître sur aucune recherche ; et comme la propriété Search Console n'enregistre plus aucune impression depuis le 27 octobre, aucune autre page ne compense. Aucun travail de contenu ou de mots-clés ne produira d'effet avant que ce point soit réglé. C'est le premier sujet à traiter pour ces deux sites.

Premières vérifications, dans l'ordre : demander l'indexation dans Search Console (outil « Inspection de l'URL ») ; comparer le contenu de l'accueil avec celui d'autres sites (Google écarte les pages qu'il juge en double ou trop proches d'une autre) ; ajouter des liens vers l'accueil depuis d'autres sites.

### Défauts trouvés en production

Les corrections sont sur la branche `orch/2026-12-05-seo-scenario-prod`. Elles sont couvertes par des tests automatiques ; aucune n'a encore été rejouée en production (elles ne sont pas déployées).

| Id | Défaut | Lot | Ce qui a été fait |
| --- | --- | --- | --- |
| P1 | Article vide annoncé comme un succès | 1 | Un article sans aucun mot est une erreur, avec le coût déjà facturé. Le raisonnement du modèle reçoit un budget à part, et une relance unique sans raisonnement part si la première réponse est vide. Un article coupé est annoncé « incomplet ». La cause exacte en production (raisonnement qui épuise la limite) reste à confirmer au premier essai réel. |
| P2 | Brief construit sur une seule page lue, hors sujet, sans avertissement | 2 | Chaque adresse garde son état et la cause de l'échec de lecture. Sous 3 pages retenues, le brief est annoncé « fragile ». Une page qui ne traite pas le mot-clé est écartée ; si toutes le sont, le brief n'est pas créé. Termes triés par importance, sans marque concurrente. La raison pour laquelle 8 pages sur 9 n'ont pas été lues n'est pas établie : le bilan par adresse la donnera au prochain essai. |
| P3 | Écart de mots-clés refusé par DataForSEO | 3 | La requête n'était pas conforme à la documentation (elle ne pouvait réussir dans aucun pays). L'écart lit maintenant les mots-clés classés de chaque domaine : un appel par domaine, devis affiché par domaine. Repli gratuit sur les relevés de positions quand l'écart payant est impossible. Les erreurs nomment le paramètre refusé. |
| P4 | Visibilité IA : modèle Gemini refusé sur tous les sites | 9 | Modèle remplacé par un modèle disponible ; un modèle refusé est écarté 6 heures et le relevé partiel est dit partiel. |
| P5 | Page d'accueil exclue de l'index : aucune alerte, aucun bandeau, aucune idée | 5 et 6 | Bandeau en tête de la vue d'ensemble et sur la carte Projets, alerte critique « page importante non indexée », idée prioritaire en tête du plan d'actions. L'accueil et les pages importantes sont réinspectés automatiquement chaque semaine. L'alerte est critique pour l'accueil et en avertissement pour les autres pages ; elle donne la cause et la première vérification à faire. Une adresse qui n'est qu'une variante de la page (avec ou sans « www », redirection) n'est jamais comptée comme exclue : c'est son adresse de référence qui est inspectée. |
| P6 | Rapport d'audit vide juste après un audit ; « Notices » | 7 | Le rapport reprend le dernier audit avec la mention « hors période » ; « Remarques ». |
| P7 | Mention de fraîcheur trompeuse quand il n'y a plus d'impressions | 5 | « Dernière impression enregistrée : … (il y a N jours) », avec un lien vers la vérification de l'indexation. |
| P8 | Pas de devis avant le brief ni avant l'article | 1 et 2 | Devis « au plus X $ » et confirmation avant chaque lancement ; le serveur refuse si le coût a augmenté depuis le devis. |
| P9 | Relevé payant lancé à l'ajout de mots-clés sans annonce de coût | 8 | Coût annoncé avant l'ajout, alerte si le plafond serait dépassé. |
| P10 | Stratégie sans regroupement ni filtre de pertinence | 4 | Regroupement par proximité des mots, hors-sujet écartés avec leur raison, « page pilier » à partir de 3 mots-clés. |
| P11 | Idées de mots-clés presque vides en Côte d'Ivoire | 4 | L'écran l'explique et propose d'élargir à la France, avec devis, sur un clic ; les idées élargies sont étiquetées. |
| P12 | Même mot-clé impossible dans deux lieux | 8 | En partie : le message explique la limite. Le suivi dans deux lieux demande une évolution de la base de données, à décider. |
| P13 | Domaine en double accepté sans avertissement | 7 | Avertissement avec le site existant, confirmation demandée. |
| P14 | Pas de confirmation après « Créer une tâche » ; idée en double | 6 | Confirmation avec lien vers la tâche, pas de doublon, l'idée équivalente passe à « Transformée en tâche ». |
| P15 | JSON brut sur l'écran Opérations | 5 | Résultat d'inspection en lignes françaises ; données brutes repliées. |
| P16 | Audit quotidien par défaut pour un nouveau site | 7 | Hebdomadaire pour un nouveau site. |
| P17 | « Continuez ainsi » quand aucun mot-clé n'est classé | 7 | Message adapté quand aucun mot-clé n'est classé. |
| P18 | Idées de contenu pour le terme de marque ou une page qui existe | 6 | Une requête de marque mène à la page d'accueil ; une page existante donne « Optimiser la page existante ». |

### Ce qui reste à faire après ces corrections

- Rejouer en production, une fois la branche déployée, les étapes 14 (écart), 17 (brief), 18 (article) puis 19 à 21, jamais jouées.
- Décider du suivi d'un même mot-clé dans deux lieux (P12).
- Lecture des pages concurrentes : si le bilan par adresse montre des refus de robot ou des délais, décider d'un autre moyen de lecture.
- Devis d'IA : le tarif retenu pour le modèle par défaut est celui de sa variante la plus chère ; les devis sont des majorants larges.
- Alerte « page non indexée » : une page exclue une seconde fois, après un retour dans l'index, ne déclenche pas de second message WhatsApp ou e-mail (l'alerte se rouvre dans l'application seulement). À décider.
- Écran Opérations : une inspection d'adresse « alias » s'y lit encore « Exclue de l'index » (sans bandeau ni alerte). Libellé à reprendre.
- Superviseur : un article incomplet n'est plus envoyé en brouillon WordPress ; il repasse par le repli existant.

### Regard d'expert après la production

- **Vrai** : les chiffres lus sont justes, mais deux écrans induisent en erreur. Search Console annonce des données « jusqu'au 3 déc. » alors que la dernière impression date du 26 octobre, et l'article vide est annoncé comme généré.
- **Utile** : l'information la plus importante du jour (accueil exclu de l'index) était dans l'application, au bas d'un écran, en JSON. Un outil du marché l'aurait mise en tête.
- **Priorisé** : sans données de recherche pour la Côte d'Ivoire (ni volume, ni difficulté), tous les scores d'opportunité des idées de contenu sont « non calculés ». La priorisation ne repose alors que sur l'audit.
- **Relié** : le passage du problème à la tâche fonctionne, mais l'idée et la tâche font double emploi.
- **Honnête** : les devis précèdent presque tous les appels payants et sont des majorants fiables (0,096 $ annoncé pour 0,012 $ réel). Trois exceptions : brief, article et relevé déclenché par l'ajout de mots-clés.

## Rejeu après la mise en ligne des corrections (5 décembre 2026, après-midi)

Les corrections P1 à P18 ont été mises en ligne à 14:43 UTC (PR #40). Les étapes payantes ont été rejouées sur le site de test, désarchivé pour l'occasion puis réarchivé, avec un plafond de 1 $. Dépense réelle : 0,049 $ chez DataForSEO et environ 0,03 $ d'IA.

### Vu en production sans rien lancer

- Cartes Projets d'EcoleDigitale et de CliniquePro : « Accueil exclu de Google » et « 1 alerte ouverte ». Rien sur les deux autres sites.
- Vue d'ensemble : bandeau « La page d'accueil est exclue de Google » avec la raison et les premières vérifications.
- Alertes : alerte critique « Page importante non indexée », créée au démarrage.
- Search Console : « Dernière impression enregistrée : 26 oct. 2026 (il y a 40 jours) ».
- Opérations : texte lisible, prochaine vérification automatique de l'accueil annoncée.

### Résultat par étape

| N° | Statut | Coût réel | Constat |
| --- | --- | --- | --- |
| 14 | Réussi avec réserve | 0,048 $ (devis 0,144 $) | La requête passe. Le fournisseur ne connaît aucun mot-clé classé pour le site ni pour 2 concurrents sur 3 en Côte d'Ivoire : 1 seul mot-clé comparé, et le repli gratuit n'était pas proposé (R3). |
| 17 | Échec | ≈ 0,01 $ (devis 0,03 $ au plus) | Le devis s'affiche avant l'appel. Puis « La réponse de l'IA a été tronquée » (R1). L'ancien brief reste affiché sans explication et les pages lues n'apparaissent pas (R5). Ligne à 0,024 $ et bouton à 0,03 $ (R4). |
| 18 | Réussi avec réserve | ≤ 0,03 $ (devis 0,03 $ au plus) | Le devis s'affiche. 40 secondes sans texte, puis 982 mots et « Article incomplet » : plus de faux succès, mais l'article ne va pas au bout (R2). |
| 19 | Réussi | 0 | Liens proposés vers de vraies pages du site, avec le passage et l'ancre (ancre parfois faible). Données structurées Article et FAQPage, propriétés manquantes signalées. |
| 20 | Réussi | 0 | Devis affiché (gratuit, relevé en cache). Note 98 sur 100, 2 passages repris avec leur source, rapport PDF disponible. |
| 21 | Réussi | 0 | Export Word et export HTML valides ; le HTML porte le balisage Article et FAQPage. WordPress non relié : rien envoyé. |

### Cause de R1 et R2

Le modèle par défaut (`deepseek/deepseek-v4.1-flash-1017`) n'accepte que les niveaux de raisonnement « max », « high », « low » et « none », et il ne sait pas limiter son raisonnement en nombre de jetons. L'application lui envoyait « medium » ou un budget en jetons : ni l'un ni l'autre n'est pris en charge, le modèle raisonnait donc à son niveau par défaut, et ce raisonnement compte dans la limite de longueur de la réponse. Source : la liste publique des modèles d'OpenRouter, lue le 5 décembre.

### Corrections

| Id | Défaut | Ce qui a été fait |
| --- | --- | --- |
| R1 | Brief tronqué | Le brief est demandé sans raisonnement, avec une marge dans la limite. Pour tous les appels structurés, une réponse tronquée est redemandée une fois sans raisonnement (2 appels au plus, comptés dans les devis du brief). |
| R2 | Article coupé avant la fin | Première tentative sans raisonnement ; la relance, seulement si aucun texte n'arrive, utilise le plus bas niveau de raisonnement avec une marge doublée. Le réglage envoyé dépend d'une table des capacités de chaque modèle : plus jamais un niveau ou un budget que le modèle ne prend pas en charge. |
| R3 | Écart presque vide sans repli | Le repli gratuit sur les mots-clés suivis est proposé sous le résultat quand moins de 10 mots-clés sont comparés ou que le fournisseur ne connaît pas le site. |
| R4 | Devis du brief : ligne et bouton différents | Même arrondi des deux côtés : chaque ligne au centime supérieur, total égal à la somme. |
| R5 | Échec du brief peu clair | Le message dit que le brief précédent est conservé tel quel, et les pages lues pendant la tentative s'affichent avec leur état. |
| R6 | Ancre de lien interne faible (« Côte d'Ivoire » vers une page produit) | Une ancre faite seulement de noms propres n'est proposée que si elle désigne la page cible : tout un mot-clé suivi, tout le titre ou le H1, ou au moins la moitié de leurs mots porteurs. Sinon le moteur prend la variante suivante de la même page. |
| R7 | Devis des reformulations et de la réécriture trop bas d'un appel au pire | Un appel à l'IA peut partir deux fois (format inattendu ou réponse tronquée). Ces deux devis comptent maintenant les deux tentatives, comme celui du brief ; le client et les devis lisent le même nombre. |

Ces corrections sont couvertes par des tests automatiques. R6 et R7 ont été ajoutées le 6 décembre. Elles ne sont pas encore rejouées en production : c'est le premier essai réel qui dira si le modèle applique bien la coupure du raisonnement.
