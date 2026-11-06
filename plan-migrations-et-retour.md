# Plan de Migrations, Sécurité des Données et Procédure de Retour

**Date :** 6 novembre 2026  
**Cible :** `bkourouma/mission-control`

---

## 1. Analyse d'impact sur le schéma et les données

### A. État du schéma Prisma
- Le schéma de production actuel sur le VPS comporte **29 migrations appliquées** (de `20260929155056_init` à `20261031090000_autopilote_seo`).
- Les tables `SystemHeartbeat`, `SiteAudit`, `GscDay`, `Ga4DailyPage`, `SeoKeyword`, `SeoRankCheck`, `AutopilotRecState` et `Site` sont déjà en place et exploitées.
- **Aucune migration DDL destructive (`prisma migrate deploy`) n'a été ajoutée ni n'est requise** pour les correctifs applicatifs des lots 1 à 5 (routage de profil, calcul de couverture, battement worker, décomposition de santé, etc.).
- Les modifications de code sont 100 % compatibles avec la structure de base existante.

### B. Risque identifié : Purge silencieuse lors du changement de propriété
Dans `src/lib/seo/sites.ts` :
```ts
// Tout changement de gscProperty ou ga4PropertyId déclenche une purge immédiate
// de tout l'historique GscDay, GscRow, Ga4DailyPage pour le site concerné !
```
> **Règle absolue :** Ne jamais modifier manuellement ou via script les champs `gscProperty` ou `ga4PropertyId` en base sans un export préalable des agrégats et l'autorisation explicite du propriétaire.

---

## 2. Procédure de Sauvegarde préalable (Obligatoire)

Avant toute intervention sur le VPS ou mise à jour de conteneur :

```bash
# 1. Connexion SSH au serveur
ssh CGCI

# 2. Déclenchement manuel d'une sauvegarde à chaud (SQLite + Umami PostgreSQL)
cd /home/deployer/mission-control
./deploy/backup.sh

# 3. Vérification de l'intégrité du fichier généré
ls -lh /home/deployer/backups/mission-control-$(date +%F).db
ls -lh /home/deployer/backups/umami-$(date +%F).sql.gz

# 4. Test d'intégrité SQLite en lecture seule
sqlite3 -readonly /home/deployer/backups/mission-control-$(date +%F).db "PRAGMA integrity_check;"
# Attendu : ok
```

---

## 3. Procédure de Déploiement contrôlé

Le déploiement ne doit être lancé que sur ordre formel du propriétaire :

```bash
# Exécution depuis l'environnement local (Git Bash / PowerShell)
bash deploy/deploy.sh
```

Étapes exécutées par le script :
1. Envoi des sources propres (hors `.env`, données, logs).
2. Construction de l'image Docker locale `mission-control:latest`.
3. Application idempotente des migrations (`prisma migrate deploy`).
4. Démarrage du conteneur et sonde de disponibilité `/api/health`.
5. Mise à jour sécurisée de la crontab de l'hôte.

---

## 4. Procédure de Retour Arrière (Rollback)

Si une anomalie est détectée après mise en ligne :

### A. Retour au code / conteneur précédent
```bash
ssh CGCI
cd /home/deployer/mission-control

# Identifier l'ID de l'image Docker précédente
docker images mission-control --format "table {{.ID}}\t{{.CreatedAt}}\t{{.Tag}}"

# Redémarrer sur l'image antérieure (ex. 0953ad7fe200)
docker tag 0953ad7fe200 mission-control:latest
docker compose up -d app

# Vérification de santé
docker inspect --format '{{.State.Health.Status}}' mission-control
curl -s http://127.0.0.1:3200/api/health
```

### B. Restauration de la base de données SQLite (en cas de corruption)
> **Attention :** Ne restaurer une base que si la corruption est avérée.

```bash
ssh CGCI
cd /home/deployer/mission-control

# 1. Arrêter le conteneur applicatif
docker compose stop app

# 2. Copier la sauvegarde validée du jour
STAMP=$(date +%F)
docker cp /home/deployer/backups/mission-control-$STAMP.db mission-control:/app/data/mission-control.db

# 3. Redémarrer le conteneur
docker compose start app

# 4. Contrôler les logs
docker logs --tail 50 mission-control
```
