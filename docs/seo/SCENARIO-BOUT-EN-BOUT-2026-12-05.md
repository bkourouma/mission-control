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

À remplir à l'exécution : une ligne par étape (statut, coût réel, regard d'expert), puis la liste des défauts trouvés.
