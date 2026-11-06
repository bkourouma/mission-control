# Matrice des Tests et Preuves de Non-Régression

**Date :** 6 novembre 2026  
**Branche testée :** `fix/seo-site-profiles-routing`  
**SHA de base :** `c563c563b2ae0450c713b519b81ab75fd8bcb1a7`  
**Environnement de test :** Node.js v24.12.0, Vitest v5.0.2, Windows 11 & VPS Debian 12 (en lecture de production)

---

## 1. Synthèse des suites de tests exécutées

| Suite / Fichier | Nombre de tests | Résultat | Périmètre / Objectif vérifié |
|---|---:|:---:|---|
| `site-profiles.test.ts` | 7 | **PASS** | Routage exact des domaines, normalisation d'URL, non-contamination des sous-domaines (`cliniquepro-web`, `ecoledigitale`), profil tech/GED/IA pour Alliance, profil générique non publiable pour domaine inconnu. |
| `dashboard.test.ts` | 29 | **PASS** | Découpage des périodes de trafic 28j, blocage du calcul de variation si période précédente incomplète (< 28j), détection de couverture partielle (`isPartial: true`), propagation de `observedAveragePosition` et `unrankedCount`. |
| `dashboard-health.test.ts` | 12 | **PASS** | Score de santé technique, conservation de l'audit réussi précédent et signalement explicite d'un échec plus récent (`recentFailureMessage`). |
| `traffic-umami.test.ts` | 20 | **PASS** | Bornes de dates Umami, sessions journalières, calcul exact des sources via le bucket direct réel sans fausse attribution par soustraction, gestion de 11 référents et échec API. |
| `gsc-import.integration.test.ts` | 32 | **PASS** | Backfill 16 mois, import quotidien DAILY 4 jours, reprise sans doublon, normalisation, pas de régression de fenêtre sur les imports quotidiens. |
| `ga4-import.integration.test.ts` | 18 | **PASS** | Backfill GA4 16 mois par tranches, import quotidien 4 jours, reprise sans régression de fenêtre lors des syncs successives. |
| `health/route.test.ts` | 4 | **PASS** | Endpoint `/api/health` : vérification nominale (200 OK + `commitSha` attesté, worker `ONLINE`, base `CONNECTED`), mode dégradé (200 DEGRADED quand worker `STALE`/`ABSENT`) et panne base (503 UNHEALTHY). |
| `project-card.test.ts` | 7 | **PASS** | Tests de chargement et d'affichage composant : badge `partiel` et nombre de jours réels sur le trafic, position moyenne observée `pos. obs.` et comptage des non-classés, bandeau d'échec récent d'audit. |
| `overview-positions.test.ts` | 4 | **PASS** | Tests de rendu de la vue d'ensemble : position moyenne observée, mention explicite « X hors top 100 », gestion des états vides. |
| `health-block.test.ts` | 15 | **PASS** | Tests d'affichage du bloc santé : score, tranches, explication score null, nouvel audit en cours et signalement d'échec récent. |
| `rank-metrics.test.ts` | 53 | **PASS** | Calcul des indicateurs de positionnement SERP : séparation de la position moyenne pénalisée (100) et de la position moyenne observée (`observedAveragePosition`), comptage des non-classés (`unrankedCount`). |

---

## 2. Commandes de reproduction déterministes

```bash
# 1. Vérification des profils éditoriaux et du routage
npx vitest run src/lib/seo/superviseur/blog/site-profiles.test.ts

# 2. Vérification des métriques de trafic, couverture, santé et positions
npx vitest run src/lib/seo/dashboard.test.ts src/lib/seo/dashboard-health.test.ts src/lib/seo/rank-metrics.test.ts

# 3. Vérification des sources Umami et de l'attribution sans artefact
npx vitest run src/lib/seo/traffic-umami.test.ts

# 4. Vérification des imports d'intégration GSC et GA4
npx vitest run src/lib/seo/gsc-import.integration.test.ts src/lib/seo/ga4-import.integration.test.ts

# 5. Vérification de la sonde d'état applicatif et preuve du SHA (/api/health)
npx vitest run src/app/api/health/route.test.ts

# 6. Vérification des tests de rendu d'affichage des composants
npx vitest run src/components/seo/dashboard/project-card.test.ts src/components/seo/dashboard/health-block.test.ts src/components/seo/dashboard/overview-positions.test.ts

# 7. Contrôle de typage complet
npm run typecheck
```

---

## 3. Limites constatées et validations restant nécessaires

1. **Isolation locale vs Production :**
   - Les tests d'intégration Vitest s'exécutent sur des bases SQLite temporaires créées dans le dossier temp de l'OS.
   - Les données réelles du VPS (117 Mo, 29 migrations) ont fait l'objet de requêtes en lecture seule `sqlite3 -readonly` confirmant l'exactitude des hypothèses.
2. **Dépendances réseau externes :**
   - Les tests mockent les appels externes à Google Search Console, Google Analytics 4, Umami et DataForSEO pour garantir un comportement déterministe hors ligne.
3. **Déploiement en production :**
   - Aucun déploiement ni fusion n'a été effectué sur la production. La PR reste en statut Draft (brouillon).
