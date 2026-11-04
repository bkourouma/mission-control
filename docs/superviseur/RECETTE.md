# Recette et exploitation du superviseur SEO

Le contrat de chaque dépôt est dans [sites.json](sites.json). Les noms des contrôles viennent des PR et des protections GitHub ; les commandes et versions de paquets viennent du code. Un état observé le 4 novembre 2026 ne dispense pas de le rafraîchir avant une mise en service.

## 1. Vérifier la référence

Relever `git status`, le SHA de travail et celui du dernier déploiement GitHub. Utiliser un checkout sans modification étrangère, puis `npm ci`, `npx next typegen` et `npm run typecheck`. Les types `.next` et le client Prisma doivent correspondre à ce checkout.

## 2. Tester un site dans Linux

`scripts/integration/check-site.mjs` teste l'installation, le build, le démarrage et les pages/robots/sitemap à l'aide du moteur existant. Il ne crée aucune branche et ne pousse ni ne déploie rien. Exemple dans un conteneur sans secrets, avec le dépôt sur `/site`, les scripts d'intégration sur `/mc/integration` et un dossier de résultats writable sur `/results` :

```sh
node /mc/integration/check-site.mjs --dir /site --out /results/site.json --pages /,/tarifs
```

Les dépendances restent dans un volume Linux propre au site. Ne pas monter le Docker socket, le dossier utilisateur, les secrets du superviseur ou des volumes de production. Garder le journal JSON, le SHA, la version Node et le gestionnaire de paquets ; distinguer un échec d'installation, de build, de démarrage et de sonde.

L'image embarque pnpm **9.12.0**, version déclarée par EcoleDigitale. `PNPM_VERSION` est un argument de construction épinglé, configurable avec le même nom dans Compose. Le moteur contrôle le binaire et sa version avant une installation détectée : un autre `packageManager` nécessite une image adaptée. Une commande d'installation explicitement imposée par l'opérateur garde la priorité et prend en charge ses propres prérequis.

Les versions récentes de npm exigent une autorisation pour le script d'installation global de Claude Code. Le Dockerfile passe `--allow-scripts=@anthropic-ai/claude-code`, puis vérifie le binaire et sa version ; il n'autorise pas tous les scripts globalement. Référence : [configuration officielle npm](https://docs.npmjs.com/cli/v11/using-npm/config/).

La CI [Recette superviseur](../../.github/workflows/superviseur-recette.yml) construit l'image candidate puis exécute `bash deploy/superviseur/recette-image.sh IMAGE` : UID 1000, racine en lecture seule, aucun réseau ni secret, installations npm/pnpm sur fixtures sans dépendance externe et sonde HTTP sur un site statique. Ce contrôle valide l'outillage et son cloisonnement ; il ne remplace pas la construction des quatre vrais sites.

La même CI qualifie ensuite les quatre dépôts publics aux `validationRef` exactes de `sites.json`, sans jeton transmis aux conteneurs. Installation, build, démarrage et sondes y ont accès au réseau ; l'image reste en lecture seule et seuls le checkout jetable, les résultats et le cache npm sont montés. L'artefact `recettes-sites-linux` conserve les contrats/SHA et les rapports de tous les sites, même après un échec. Mettre ces références à jour avant une nouvelle qualification.

La recette et le moteur imposent `NODE_ENV=production` et `VERCEL_ENV=production` pour le build et le démarrage, comme le Dockerfile de production d'EcoleDigitale. Sans ce second indicateur, ce site génère volontairement un `robots.txt` interdisant tout le site et sert le contenu de preview. L'installation utilise `development` pour les deux variables. Cette simulation de contenu reste sur la boucle locale, sans déploiement ni secret ; elle ne supprime pas la protection des vrais previews.

## 3. Qualifier un site avant activation

1. Installation figée réussie dans l'image candidate, sans modification inattendue du lockfile.
2. Build et démarrage réussis avec les seules variables documentées ; ne pas injecter de secrets de production pour satisfaire un build.
3. Accueil et pages cibles accessibles ; vérifier titre, description, canonical, indexabilité, robots et sitemap. Le rapport sépare erreurs et avertissements.
4. Règles éditoriales présentes et sourcées ; signaler toute décision commerciale restant ouverte dans la PR.
5. Contrôles requis observés sur une PR, protection de branche confirmée, dépôt relié au bon identifiant de site.
6. Commencer par un site, suivre le premier cycle complet, puis passer au suivant. Un échec de police réseau ne prouve pas une régression de contenu.

## 4. Expliquer une PR en attente

Le verdict du lot d'intégration est distinct de celui du second agent et de l'autorisation de fusion. Vérifier dans cet ordre :

1. La PR est-elle encore ouverte ? Une fusion humaine est suivie comme telle ; ne pas relancer une PR déjà fusionnée.
2. Existe-t-il une `SeoRecommendation` de type `CODE`, avec numéro de PR, dépôt relié et statut candidat ? Un rapport SEO seul n'est pas une telle recommandation.
3. Le site, l'environnement et la politique autorisent-ils la vérification et la fusion ? Une pause est-elle présente ?
4. Le verdict favorable porte-t-il exactement sur le SHA actuel ? Une attention `VERIFIER_REFUSED` doit être traitée sur le fond, pas effacée pour forcer une fusion.
5. CI, conflits, chemins protégés, plafond de fusions, déploiement ou retour arrière déjà en cours : relever la première cause bloquante.

Le SQL [autopilot-readonly.sql](../../tools/repository-map/autopilot-readonly.sql) est un diagnostic limité aux métadonnées SEO, sans secrets. Le transmettre à `sqlite3 -readonly -json` ; il ne remplace pas les API métier et ne doit jamais servir à modifier les statuts.

## 5. Recette du parcours et des interruptions

| Scénario | Attendu | Preuve |
|---|---|---|
| Recommandation éligible | Approbation, run, PR, intégration, vérification du SHA, fusion, déploiement, contrôle | Recommandation, événements horodatés, SHA et URL CI |
| Vérificateur refuse | Aucune fusion ; raison lisible | Verdict et attention conservés |
| Nouveau commit après verdict | Ancien verdict inutilisable | SHA vérifié différent du SHA courant |
| Plafond atteint | Attente tracée, aucun relèvement implicite | Règle CAP_* et compteur |
| Redémarrage après intention de fusion | Réconciliation avec GitHub, aucune double fusion | Intention et commit de fusion |
| Déploiement ou contrôle en ligne en échec | Pause du site et retour arrière contrôlé | PR d'annulation, contrôles, résultat |
| Fusion humaine | Statut terminé sans retour arrière autonome | Auteur de fusion et état DONE |
| Abonnement manquant à la bascule | Tâches IA refusées explicitement ; aucun faux état « prêt » | Test de décision et avertissement du vérificateur |

Jouer les pannes et retours arrière sur des dépôts factices ; les tests d'intégration existants couvrent ces transitions sans service externe. Une recette en production se limite aux actions autorisées et garde les mêmes traces.

## 6. Arrêt, abonnement et restauration

La politique globale coupée laisse certaines surveillances continuer. L'environnement `MC_SEO_AUTONOMY_ENABLED` coupé arrête l'entrée dans le cycle ; ne pas confondre ces deux niveaux.

Avant le **16 novembre 2026**, l'utilisateur génère et saisit le jeton d'abonnement via la procédure [installation](installation.md). Vérifier ensuite sa présence sans l'afficher, la cohérence de `MC_CLAUDE_SUBSCRIPTION_READY` dans le dashboard et le mode réellement servi. Ne jamais poser ce drapeau pour masquer un jeton absent.

La sauvegarde du dashboard et celle de l'état du superviseur sont deux objets distincts. Tester une restauration sur des volumes séparés, sans écraser la production, et conserver les clés de chiffrement séparément. Une existence de fichier de sauvegarde ne constitue pas un test de restauration.

Sur le VPS, `bash deploy/superviseur/verifier-restauration.sh` copie la dernière sauvegarde SQLite dans un dossier privé temporaire et en vérifie l'intégrité et les clés étrangères dans un conteneur sans réseau. Un autre conteneur UID 1000 archive, restaure et compare le volume d'état des lots, monté en lecture seule. Les copies sont supprimées à la sortie. Cette recette ne couvre pas le déchiffrement des comptes, les identifiants Claude ni la base PostgreSQL d'Umami.

Le store pnpm est placé dans `NPM_CONFIG_CACHE/pnpm-store` par l'environnement de prévisualisation. Il reste dans le volume persistant plutôt que dans le HOME jetable sur tmpfs. La recette de l'image vérifie ce chemin avec le vrai binaire pnpm avant la qualification des sites.
