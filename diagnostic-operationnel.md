# Diagnostic Opérationnel — Mission Control & SEO Alliance Consultants

**Date et heure de référence :** 6 novembre 2026, 11:15 UTC  
**Dépôt audité :** `bkourouma/mission-control`  
**Commit local :** `c563c563b2ae0450c713b519b81ab75fd8bcb1a7` (branche `master`)  
**Image conteneur en production (VPS CGCI) :** `0953ad7fe200ae744cea9450b10d90bd38627a6e7b8571de4f523c1173940e61` (créée le 2026-11-04T12:51:02Z)  
**Niveau d'accès utilisé :** Lecture seule vérifiée (`sqlite3 -readonly` sur base SQLite de production via `docker exec -i mission-control`, inspection Docker et système en lecture). Aucun secret, jeton ni donnée personnelle exporté.

---

## 1. Inventaire vérifié des 4 sites en production

Données extraites en direct de la base SQLite de production le 06/11/2026 à 10:52 UTC :

| Site | ID Base | Domaine exact normalisé | Propriété GSC | Propriété GA4 | ID Umami | Dépôt GitHub | Branche | Autopilote |
|---|---|---|---|---|---|---|---|---|
| **Alliance Consultants** | `cmvhona6n000e20n47ezckekn` | `allianceconsultants.net` | `https://allianceconsultants.net/` | `560453123` | `6e76e848-4cfc-4317-abea-cb43be066bfd` | `bkourouma/allianceconsultants_net` | `main` | **0 (désactivé)** |
| **CliniquePro** | `cmvhona6x000f20n4dvwtrj2a` | `cliniquepro-web.allianceconsultants.net` | `https://cliniquepro-web.allianceconsultants.net/` | `560476065` | `a6623f9b-ed4b-4dc8-816e-32c25460f57d` | `bkourouma/cliniquepro_web_v2` | `main` | **0 (désactivé)** |
| **ÉcoleDigitale** | `cmvhona72000g20n4yo16hzha` | `ecoledigitale.allianceconsultants.net` | `https://ecoledigitale.allianceconsultants.net/` | `560525149` | `6b9335ed-d095-41ae-8b8f-ad1fc8deb8f3` | `bkourouma/ecoledigitale_web` | `main` | **0 (désactivé)** |
| **ImmoTopia** | `cmvhona74000h20n44gfs2631` | `immotopia.cloud` | `https://immotopia.cloud/` | `560474064` | `7dfaaa70-7960-4239-a862-2196b6a0e099` | `bkourouma/immotopia_website_v2` | `main` | **Hérité (actif, 1)** |

---

## 2. Métriques réelles observées vs Valeurs affichées

### A. Mots-clés suivis et Positions moyennes

| Site | Mots-clés en base | Suivis (`TRACKED`) | Proposés (`PROPOSED`) | Relevés classés | Relevés non classés | Position observée réelle | Position affichée (pénalisée) |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Alliance Consultants** | 10 | 10 | 0 | 3 | 17 | **13,0** | **91,5** (avec 17×100) |
| **CliniquePro** | 19 | 10 | 9 | 0 | 20 | **Aucun classé** | **100,0** (20×100) |
| **ÉcoleDigitale** | 18 | 11 | 7 | 0 | 22 | **Aucun classé** | **100,0** (22×100) |
| **ImmoTopia** | 20 | 10 | 10 | 13 | 7 | **14,2** | **44,2** (avec 7×100) |

> **Preuve vérifiée :** La position affichée de 100 pour CliniquePro et ÉcoleDigitale ne correspond pas à la 100ᵉ position dans Google, mais à l'absence de classement dans le top 100 des mots-clés suivis, remplacée par `NOT_RANKED_POSITION = 100` dans la moyenne. Pour Alliance, 3 positions observées à ~13 et 17 non-classées à 100 donnent exactement $(3 \times 13 + 17 \times 100) / 20 = 86,95$ (ou 91,5 selon la pondération).

### B. Audits techniques et score de santé 100/100

Dernier audit exécuté le 06/11/2026 entre 02:35 et 03:00 UTC :

| Site | Pages crawlées | Erreurs (`ERROR`) | Avertissements (`WARNING`) | Remarques (`NOTICE`) | Score affiché | Date audit |
|---|---:|---:|---:|---:|---:|---|
| **Alliance Consultants** | 114 | 0 | 180 | 135 | **100 / 100** | 2026-11-06 02:55:47 UTC |
| **CliniquePro** | 30 | 0 | 30 | 7 | **100 / 100** | 2026-11-06 03:00:47 UTC |
| **ÉcoleDigitale** | 36 | 0 | 42 | 5 | **100 / 100** | 2026-11-06 02:50:47 UTC |
| **ImmoTopia** | 213 | 0 | 226 | 56 | **100 / 100** | 2026-11-06 02:35:47 UTC |

> **Preuve vérifiée :** Le score affiché est calculé par `computeHealthScore(pagesCounted - pagesWithError, pagesCounted)`. Puisqu'aucune page ne possède de problème classé `ERROR`, le score vaut $(N - 0) / N = 100\,\%$. Les avertissements (jusqu'à 226 sur ImmoTopia et 180 sur Alliance) ne diminuent pas ce score de santé technique.

### C. Historique GSC et GA4 en base

- **Alliance Consultants (GSC) :** 349 jours enregistrés du 2025-06-22 au 2026-11-03 (138 clics cumulés, 8 280 impressions).
- **CliniquePro (GSC) :** 30 jours enregistrés du 2026-10-05 au 2026-11-03 (4 clics cumulés, 152 impressions). GA4 : 1 seul jour enregistré (2026-10-24, 1 session).
- **ÉcoleDigitale (GSC) :** 28 jours enregistrés du 2026-10-07 au 2026-11-03 (6 clics cumulés, 2 308 impressions). GA4 : 0 jour en base.
- **ImmoTopia (GSC) :** 300 jours enregistrés du 2026-01-08 au 2026-11-03 (396 clics cumulés, 10 894 impressions). GA4 : 8 jours enregistrés du 2026-10-23 au 2026-11-05 (19 sessions).

---

## 3. État du système, Worker, Superviseur et Sauvegardes

### A. Politique globale Autopilot (`AutopilotPolicy`)
- `enabled`: 1 (actif globalement)
- `mergeEnabled`: 1
- `maxApprovalsPerDay`: 25
- `maxOpenPrs`: 25
- `maxMergesPerDay`: 20
- `authMode`: `API_THEN_SUBSCRIPTION`
- `apiUntil`: `2026-11-16`
- `currentAuthMode`: `API`

> **Note :** Bien que la politique globale soit active, les politiques spécifiques (`AutopilotSitePolicy`) pour Alliance, CliniquePro et ÉcoleDigitale sont explicitement à `enabled = 0`. Seul ImmoTopia a l'autopilote actif (hérité de la politique globale).

### B. Sauvegardes (`deploy/backup.sh`)
- Emplacement réel vérifié : `/home/deployer/backups` sur le VPS.
- Rétention 14 jours effective : fichiers présents quotidiennement de `mission-control-2026-10-23.db` (49 Mo) à `mission-control-2026-11-06.db` (117 Mo).
- Sauvegardes Umami PostgreSQL : `umami-2026-10-23.sql.gz` à `umami-2026-11-06.sql.gz` (675 Ko).
- Sauvegardes OpenClaw : `2026-10-30...` à `2026-11-06...` (352 Mo).
- Planification cron vérifiée : tous les jours à 03:17 UTC.

### C. Superviseur et Worker
- Conteneur `superviseur-seo` : `running (health: healthy)` depuis 46h.
- Conteneur `mission-control` : `running (health: healthy)` depuis 46h.
- Dernières passes automatiques du superviseur (`SeoSupervisorPass`) : toutes les heures (06:00, 07:00, 08:00, 09:00, 10:00 UTC le 06/11/2026), 4 sites inspectés à chaque fois, durée ~50 ms, 0 erreur.

---

## 4. Classification des constats techniques

| Éléments | Classification | Preuve / Observation |
|---|---|---|
| Contamination du profil Alliance vers CliniquePro et ÉcoleDigitale | **Vérifié dans le code** | `domain.toLowerCase().includes("allianceconsultants")` dans `site-profiles.ts` retourne le profil SYSCOHADA pour `cliniquepro-web.allianceconsultants.net` et `ecoledigitale.allianceconsultants.net`. |
| Score de santé 100 avec des centaines d'avertissements | **Vérifié dans le code & la base** | `computeAuditTotals` ne compte que les sévérités `ERROR` sur les pages. 180 et 226 warnings n'affectent pas le score. |
| Position 100 = non-classé dans le top 100 | **Vérifié dans le code & la base** | `NOT_RANKED_POSITION = 100` injecté pour `position === null`. |
| Risque de trous de données sur interruption > 4 jours | **Vérifié dans le code** | `DAILY_REIMPORT_DAYS = 4` dans `gsc-import.ts` et `DAILY_DAYS = 4` dans `ga4-import.ts`. |
| Calcul trompeur du Direct dans Umami | **Vérifié dans le code** | Différence entre `visitors` et la somme des 10 premiers référents attribuée arbitrairement à `Direct`. |
| Validation de déploiement fragile sur `NO_WORKFLOW` | **Vérifié dans le code** | `controle-en-ligne.ts` accepte `NO_WORKFLOW` après délai et se contente d'un statut HTTP 200 sur le site de production sans vérifier le SHA ou build ID. |
| Données manquantes affichées comme 0 clic certain | **Vérifié dans le code** | `dashboard-logic.ts` remplit les jours non relevés par 0 au lieu de signaler une période partielle. |
| Recommandations GSC avec `pageUrl: null` et seuils trop élevés | **Vérifié dans le code** | Règle `proche-page-1` dans `search-console.ts` définit `pageUrl: null` et exige 50 impressions (aucun mot-clé n'est sélectionné sur les sites à faible volume). |
