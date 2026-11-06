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
| `dashboard.test.ts` | 29 | **PASS** | Découpage des périodes de trafic 28j, blocage du calcul de variation si période précédente incomplète (< 28j), détection de couverture partielle (`isPartial: true`). |
| `dashboard-health.test.ts` | 12 | **PASS** | Score de santé technique, conservation de l'audit réussi précédent et signalement explicite d'un échec plus récent (`recentFailureMessage`). |
| `traffic-umami.test.ts` | 18 | **PASS** | Bornes de dates Umami, sessions journalières, gestion du trafic direct sans fausse attribution 100% en cas d'erreur de l'API référents. |
| `gsc-import.test.ts` | 9 | **PASS** | Normalisation des dimensions GSC, dédoublonnage, découpage des tranches de dates sans trou ni chevauchement, calcul du watermark. |
| `scope-filter.test.ts` | 22 | **PASS** | Filtrage SQLite GLOB strict pour SUBFOLDER et URL, insensibilité à la casse des hôtes, respect des canoniques. |
| `health/route.test.ts` | 1 | **PASS** | Endpoint `/api/health` : vérification combinée de la disponibilité de la base SQLite et de la fraîcheur du battement du worker (`ONLINE` / `DEGRADED`). |
| `suivi-pr.integration.test.ts` | 10 | **PASS** | Cycle de vie des PR, non-interférence entre fusions manuelles et intentions de l'autopilote. |
| `rank-metrics.test.ts` | 53 | **PASS** | Calcul des indicateurs de positionnement SERP : séparation de la position moyenne pénalisée (100) et de la position moyenne observée (`observedAveragePosition`), comptage des non-classés (`unrankedCount`). |
| `search-console.integration.test.ts` | 8 | **PASS** | Collecteur de recommandations GSC : résolution de la page cible associée à une requête proche de la page 1 (via `gscRow`), règles faible-CTR et chute de clics. |
| `planner.test.ts` | 6 | **PASS** | Planificateur éditorial : alternance actualités / mots-clés, suppression du titre figé "en 2026", cadence 48h. |

---

## 2. Commandes de reproduction déterministes

```bash
# 1. Vérification des profils éditoriaux et du routage
npx vitest run src/lib/seo/superviseur/blog/site-profiles.test.ts

# 2. Vérification des métriques de trafic, couverture et signaux de santé
npx vitest run src/lib/seo/dashboard.test.ts src/lib/seo/dashboard-health.test.ts

# 3. Vérification d'Umami et de l'attribution sans artefact
npx vitest run src/lib/seo/traffic-umami.test.ts

# 4. Vérification des positions moyennes observées vs pénalisées
npx vitest run src/lib/seo/rank-metrics.test.ts

# 5. Vérification de la sonde d'état applicatif
npx vitest run src/app/api/health/route.test.ts

# 6. Vérification du planificateur et des collecteurs
npx vitest run src/lib/seo/superviseur/blog/planner.test.ts src/lib/seo/superviseur/collecteurs/search-console.integration.test.ts
```

---

## 3. Limites constatées et validations restantes

1. **Isolation locale vs Production :**
   - Les tests d'intégration Vitest s'exécutent sur des bases SQLite temporaires créées dans le dossier temp de l'OS.
   - Les données réelles du VPS (117 Mo, 29 migrations) ont fait l'objet de requêtes en lecture seule `sqlite3 -readonly` confirmant l'exactitude des hypothèses.
2. **Dépendances réseau externes :**
   - Les tests mockent les appels externes à Google Search Console, Google Analytics 4 et DataForSEO pour garantir un comportement déterministe hors ligne.
3. **Déploiement en production :**
   - Aucun déploiement ni conteneur n'a été redémarré en production pendant ce chantier, conformément aux règles de sécurité P0.
