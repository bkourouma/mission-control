# Jeu de démonstration SEO

Un jeu de données fictif et complet pour voir tous les écrans du module SEO remplis, sans compte Google, sans DataForSEO,
sans OpenRouter et sans aucun appel réseau. Chantier « seo-rivaliser », lot 9.

## Commandes

```bash
# Créer (ou recréer à l'identique) le jeu de démonstration
npx tsx scripts/seed-seo-demo.ts

# Retirer uniquement ce que le script a créé
npx tsx scripts/seed-seo-demo.ts --clear
```

Raccourcis prévus (à ajouter dans `package.json`, hors lot 9) : `npm run db:seed-seo` et `npm run db:seed-seo -- --clear`.

- La base visée est celle de `DATABASE_URL` (par défaut `data/mission-control.db`) ; le script l'affiche avant d'écrire.
- Le script **refuse de tourner avec `NODE_ENV=production`** (code de sortie 1, rien n'est écrit, la base n'est même pas ouverte).
- Durée : de 30 secondes à 1 minute 30 selon la machine (environ 97 000 lignes Search Console).
- Idempotent : chaque passage retire d'abord l'ancien jeu puis le recrée. Deux passages donnent exactement les mêmes compteurs.
- Déterministe : toutes les valeurs viennent d'un générateur pseudo-aléatoire à graine fixe ; seules les dates bougent, car elles
  sont calculées par rapport au jour du lancement (relancer le script un autre jour « rajeunit » les données).

## Ce qui est créé

Un dossier **« Démonstration »** contenant deux sites :

| Site | Domaine | Contenu |
|---|---|---|
| Démo Immobilier | `demo-immobilier.example` (Côte d'Ivoire, français, Abidjan) | tout le module rempli (ci-dessous) |
| Démo Vide | `demo-vide.example` | presque vide : deux mots-clés seulement proposés, réglages prudents |

### Démo Immobilier

**Audit technique** : 2 audits terminés à une semaine d'écart (environ 85 pages chacun), passés par le vrai moteur
(`createPrismaAuditStore`, `finalizeAudit`) : liens internes, profondeur jusqu'à une chaîne de 4 annonces, page orpheline,
3 pages en 404 (dont 2 qui répondaient 200 à l'audit précédent), 3 redirections (301 et 302), un doublon exact
(`/annonces/ref-1012-bis`), deux pages quasi identiques (empreinte `simhash` à 2 bits d'écart : Riviera et Angré), problèmes de
tous niveaux, en-têtes de sécurité variés, images au format ancien et sans dimensions, données structurées (Organization,
WebSite, Product, Article, FAQPage, BreadcrumbList) avec des erreurs volontaires, score de santé et score d'optimisation.
Vitesse : 30 jours de mesures PageSpeed sur 4 pages, mobile et ordinateur.

**Search Console** : 16 mois de données quotidiennes (lignes fines, agrégats reconstruits par `rebuildGscAggregates`, totaux
par appareil), requêtes de marque (`demo immobilier`, termes dans `Site.brandTerms`), positions surtout entre 4 et 20, deux
requêtes cannibalisées (`appartement à louer cocody`, `terrain à vendre bingerville`), trois pages en déclin sur 90 jours,
une page en position 1 à 3 sans aucun clic (`/blog/acd-titre-foncier-explication`), saisonnalité de la semaine, une baisse
brutale il y a 4 jours, une page boostée il y a 34 jours. **GA4** : sessions organiques et conversions par page d'arrivée.
Courbes de taux de clic par position (`SeoCtrCurve`, tous appareils, ordinateur, mobile).

**Mots-clés** : 25 mots-clés suivis (dont 3 avec la ville d'Abidjan, 2 sans volume et 1 sans métrique), étiquettes, 12 semaines
de relevés mobile et ordinateur au format réel (top 100 compact, URL du site, éléments de la page de résultats dont AI Overview
et « Autres questions posées », détenteurs), une liste enregistrée, une stratégie de contenu, des questions « Autres questions
posées », 5 annotations de courbes (mise en ligne, mise à jour Google saisie à la main, contenus, panne).

**Concurrence** : 3 concurrents (sitemap trouvé, sitemap introuvable), 6 mois d'instantanés, pages repérées dont 4 publiées
depuis moins de 30 jours. **L'historique du site lui-même** (Concurrents › Historique, ligne « le site » en tête) porte aussi
6 mois : trafic estimé d'environ 3 300 à 4 300 visites par mois, 310 mots-clés positionnés au mois courant, autorité de 18 à 21,
44 domaines référents (le trafic progresse d'environ 5 % par mois, les domaines référents d'environ 4 %). Le site reste
au-dessous des deux premiers concurrents sur tous les indicateurs ; face au troisième (Cocody Immo), il est au-dessus pour le
trafic (4 300 contre 3 200) et l'autorité (21 contre 19), au-dessous pour les mots-clés (310 contre 340) et les domaines
référents (44 contre 95). **Liens entrants** : un instantané complet et un plus ancien (domaines perdus et nouveaux, liens vers
des pages en 404), 2 désaveux (un domaine, une URL). Le relevé le plus récent est aussi écrit dans le cache des relevés (comme le fait
un vrai relevé), ce qui remplit la colonne « Score de spam » : 24 domaines, tous notés, dont 3 « À surveiller » (scores 34, 78 et 85, seuil
de 30) et 21 sains, et leurs 68 liens, tous notés.

**Rédaction** : fiche du site avec auteur par défaut, 3 documents (validé et complet : brief, texte, auteur, sources, titre SEO,
méta-description, slug, JSON-LD ; en relecture ; brouillon d'optimisation de page), 4 versions.

**Visibilité IA** : 8 invites (2 avec persona), 3 relevés terminés (16 réponses chacun : citations, sources, concurrents cités,
tonalité, rang de la marque), planification hebdomadaire **sans plafond de coût** (donc aucun relevé automatique, règle prudente
du contrat). La tonalité (positive, neutre ou négative) et le rang de la marque ne sont renseignés que sur les réponses qui nomment
la marque dans le texte, comme l'analyse réelle ; les autres réponses n'ont aucune tonalité. Écran : Visibilité IA. **Terrain** : 30 jours de passages de robots (Googlebot, Bingbot, GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot),
60 jours de visites venues des assistants IA, 30 jours de vitesse réelle (LCP, INP, CLS, FCP, TTFB ; mobile et ordinateur ;
clé `Site.webVitalsKey`), clé IndexNow et 3 envois (2 acceptés, 1 refusé en 403).

**Pilotage** : réglages d'alertes (désactivés, e-mail désactivé), 2 règles personnalisées, 11 alertes (ouvertes, vues, résolues
à la main ou automatiquement ; tous les types), dont une alerte ouverte « Variation inhabituelle du trafic » (`traffic_anomaly`,
baisse, critique) datée du 1er décembre quand le jeu est créé le 5 décembre : 34 clics contre environ 90 un mardi habituel,
jour de la « Panne de l'hébergeur (6 h) » annotée sur les courbes (écran : Alertes ; son titre et ses valeurs sont calculés à partir
des clics semés, avec les fonctions du vrai détecteur ; une seule alerte même après deux passages), idées calculées par le vrai moteur `refreshIdeas`, dont le score d'opportunité est celui de la vraie formule
(aucune valeur ajoutée par le jeu : de 0,9 à 158 pour les 42 idées chiffrées ; les idées d'audit affichent « Gain non chiffré » et
certains mots-clés sans volume « Score non calculé »), avec les titres et priorités des règles actuelles (« Optimiser la page … »
quand le mot-clé a une page cible, priorité d'audit plafonnée par la gravité), 2 idées écrites à la main (transformée en tâche, écartée ;
leur règle n'existe pas dans le moteur, leur score est donc « non calculé »), 4 tâches, un rapport mensuel et une
production prête, 4 recommandations (proposées, écartée, en échec) et 2 actions terminées dont l'effet est mesuré par le moteur
des effets (`captureOutcomeBaseline`, `scheduleOutcomeMeasurements`, `assessOutcome`) : J+7 et J+28 mesurés pour la première,
J+7 mesuré pour la seconde, les fenêtres suivantes en attente.

## Ce qui n'est jamais déclenché

Le jeu est conçu pour ne rien envoyer et ne rien payer, même si le worker tourne :

- audits « à la demande » seulement (aucun robot vers les domaines fictifs), sur les deux sites ;
- réglages d'alertes désactivés sur les deux sites (ni sonde des pages, ni WhatsApp, ni rappel de tâche, ni e-mail) et toutes les
  alertes déjà marquées « notifiées » ;
- rapport sans planification ni compte d'envoi ; sa production porte une clé « manuelle » que le tick n'envoie jamais ;
- aucune recommandation dans un état qui lance un agent ou une pull request ;
- pas d'identifiant GA4 sur le site (l'import GA4 l'ignore ; les données GA4 du jeu restent affichées) ;
- aucune ligne de dépense (IA ou DataForSEO) : les plafonds mensuels réels ne sont pas entamés.

Deux points restent à connaître :

- la propriété Search Console `sc-domain:demo-immobilier.example` est renseignée (sans elle, les écrans Search Console
  affichent « aucune propriété ») : si l'import Search Console tourne avec un compte Google relié, il tentera cette propriété et
  échouera (accès refusé) sans effacer les données du jeu ;
- les 25 mots-clés sont « suivis » : la semaine en cours a déjà son relevé, mais la semaine suivante, si DataForSEO est configuré,
  la collecte hebdomadaire les relèvera (payant). Retirer le jeu (`--clear`) avant, ou archiver le site, l'évite.

## Retrait

`npx tsx scripts/seed-seo-demo.ts --clear` retire :

- les deux sites aux identifiants fixes `cseodemoimmobilier000001` et `cseodemovide000000000001` (via `deleteSite`, avec
  tout ce qui leur est rattaché en cascade) ;
- avant eux, ce qui ne part pas en cascade : mots-clés et relevés, listes de mots-clés, documents de rédaction, mesures d'effet
  (`SeoOutcome`, `SeoEvidence`) de ces deux sites ;
- les métriques de mots-clés en cache créées par le jeu, reconnues à leur horodatage (secondes `07`, millisecondes `777`) : une
  métrique réelle déjà présente n'est jamais remplacée ni retirée ;
- le dossier « Démonstration » (identifiant fixe `cseodemodossier000000001`), seulement s'il est vide.

Rien d'autre n'est touché : un test (`scripts/seed-seo-demo/seed-seo-demo.test.mjs`) vérifie que toutes les tables de la base
reviennent à leurs compteurs de départ et qu'un site réel préexistant reste intact.

## Fichiers

- `scripts/seed-seo-demo.ts` : point d'entrée (contrôle de production, base visée, `--clear`).
- `scripts/seed-seo-demo/seed.ts` : orchestration, création et retrait.
- `scripts/seed-seo-demo/catalogue.ts` : le site fictif (pages, requêtes, mots-clés, concurrents).
- `scripts/seed-seo-demo/audit.ts`, `search-console.ts`, `mots-cles.ts`, `concurrence.ts`, `redaction.ts`, `ia-terrain.ts`,
  `pilotage.ts` : une famille de données par fichier.
- `scripts/seed-seo-demo/outils.ts` : générateur à graine fixe et dates.
- `scripts/seed-seo-demo/seed-seo-demo.test.mjs` : test sur base temporaire.
