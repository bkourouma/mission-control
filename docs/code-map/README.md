# Cartographie réutilisable du dépôt

L'outil local utilise **dependency-cruiser 18.7.2** pour les dépendances et le compilateur TypeScript déjà installé dans l'application pour l'inventaire des exports et des routes. Il est isolé dans `tools/repository-map` : les dépendances et le lockfile de l'application ne changent pas.

## Installation et régénération

Depuis la racine du dépôt, avec Node 24 et `git`/`tar` disponibles :

```powershell
npm ci --prefix tools/repository-map --ignore-scripts --no-audit --no-fund
node scripts/map-repository.mjs --ref origin/master
node scripts/map-repository.mjs --ref HEAD
```

`origin/master` désigne la référence connue localement : la comparer au serveur ou la rafraîchir avant de la qualifier de dernière version. Le script ne fait aucun fetch, checkout, commit, push, migration de base ou déploiement.

Pour choisir un autre dossier de sortie :

```powershell
node scripts/map-repository.mjs --ref dc69f6a --out docs/code-map/dc69f6a
```

Une archive exacte du commit est préparée dans `node_modules/.cache/repository-audit/`. Elle ne contient ni `.env` local ni base SQLite locale. Ce cache est supprimable et peut disparaître lors d'un `npm ci` de l'application ; la commande le recrée. L'installation de l'outil est indépendante.

## Résultats du 4 novembre 2026

| Version | Carte | Signification |
|---|---|---|
| `dc69f6a` | [Carte récente](dc69f6a/MAP.md) | `origin/master`, également confirmé sur GitHub pendant l'audit |
| `ff80d42` | [Carte de l'ancien checkout](ff80d42/MAP.md) | Branche ouverte au début de l'audit, `feat/seo-analyse-sans-gsc` |

Chaque dossier contient :

- `MAP.md` : volumes, domaines, points de couplage, routes et modèles Prisma.
- `index.json` : inventaire de tous les fichiers de code et de tests suivis dans `src` et `scripts`, exports publics, routes, modèles, migrations, scripts npm et noms de variables d'environnement documentés.
- `dependencies.json` : graphe brut des imports entre modules de production, imports de types inclus.
- `domains.mmd` : 55 liaisons de dossiers les plus fréquentes, à ouvrir dans un lecteur Mermaid. C'est un graphe d'imports filtré, pas le flux d'exécution.

## Usage lors des prochaines interventions

1. Identifier la branche et le SHA réellement utilisés ; choisir la carte correspondante.
2. Rechercher le parcours dans la table des routes de `MAP.md`.
3. Lire ses exports et dépendances dans les JSON, puis le code du service et les tests correspondants.
4. Refaire la carte après une intégration importante ; conserver le SHA dans tout rapport.

## Portée et limites

La cartographie parcourt tous les fichiers suivis de `src` et `scripts`. Les autres fichiers suivis sont comptés, et les modèles/migrations/configurations principales sont inventoriés séparément. Les dépendances tierces, les fichiers générés Prisma, les secrets, les bases, les dossiers non suivis et les autres worktrees ne sont pas analysés comme code applicatif.

La résolution statique ne prouve ni l'exécution des routes, ni la configuration des services, ni l'état du serveur. Les dépendances calculées dynamiquement et les interactions HTTP, SQLite, cron et conteneurs demandent une lecture des flux et des vérifications complémentaires. L'absence de cycle dans ce graphe ne constitue pas une certification de l'architecture.
