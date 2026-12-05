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

## Résultats

### Conditions d'exécution

Le scénario n'a pas été joué en production : aucun navigateur relié n'avait de session ouverte, et la connexion du propriétaire est requise. À la place, une répétition a été faite en local le 5 décembre 2026, sur la branche d'intégration (commit 32a2b0d). Le serveur était neutralisé (clés vides, sorties vers Internet coupées) et le jeu de démonstration chargé : un site riche « Démo Immobilier » et un site vide « Démo Vide ». Trois passes ont été faites à l'écran : la première a trouvé les défauts E1 à E12, la deuxième E13 à E15, la troisième a confirmé les corrections. Tout ce qui lit des données a donc été vu à l'écran. Tout ce qui lance un appel externe (DataForSEO, IA, Google, WordPress, IndexNow, e-mail) n'a pas été joué. Dépense : 0 $. Aucune publication, aucune fusion, aucun envoi, pilote automatique non touché.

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

### Reste à jouer en production

- Étapes non jouées : 10 (recherche de mots-clés), 11 (stratégie), 12 (relevé de positions), 17 (brief), 20 (originalité) et 28 (clôture), avec création du site de test.
- Étapes jouées en partie, dont la partie externe reste à faire : 1, 2, 3, 5, 6, 8, 9, 14, 15, 18, 19, 21, 22, 24, 25 et 26. Y compris les liaisons réelles des sources, l'audit lancé, la vitesse mesurée, l'inspection d'URL, les relevés payants, les générations par l'IA, le PDF du rapport et l'écran Trafic côté Google Analytics.
- Dépense : plafond de 5 $ pour l'ensemble, avec un devis affiché avant chaque appel payant, le coût réel noté après, et arrêt avant tout dépassement.
- Interdits toujours valables : aucune publication WordPress, aucune fusion de PR, aucun e-mail ni WhatsApp vers un tiers, aucun changement des réglages du pilote automatique.
- Connexion du propriétaire requise pour ouvrir la session en production.
