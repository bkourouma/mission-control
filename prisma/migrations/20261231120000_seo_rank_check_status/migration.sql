-- Statut explicite de collecte (OK / ERREUR / SUSPECT), qualité SERP, multi-URLs propres (`ownUrls`)
-- et suivi de confirmation automatique bornée (`:cf`) sur `SeoRankCheck`.
-- Strictement additive : valeurs par défaut rétrocompatibles pour toutes les lignes existantes, sans reconstruction de table.
--
-- SQL DE RETOUR (à lancer à la main, après sauvegarde, une fois le code précédent redéployé) :
--   DROP INDEX IF EXISTS "SeoRankCheck_siteId_status_weekStart_device_idx";
--   DROP INDEX IF EXISTS "SeoRankCheck_siteId_confirmStatus_weekStart_idx";
--   ALTER TABLE "SeoRankCheck" DROP COLUMN "confirmedAt";
--   ALTER TABLE "SeoRankCheck" DROP COLUMN "confirmStatus";
--   ALTER TABLE "SeoRankCheck" DROP COLUMN "ownUrls";
--   ALTER TABLE "SeoRankCheck" DROP COLUMN "organicCount";
--   ALTER TABLE "SeoRankCheck" DROP COLUMN "statusReason";
--   ALTER TABLE "SeoRankCheck" DROP COLUMN "status";

-- AlterTable
ALTER TABLE "SeoRankCheck" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'OK';
ALTER TABLE "SeoRankCheck" ADD COLUMN "statusReason" TEXT;
ALTER TABLE "SeoRankCheck" ADD COLUMN "organicCount" INTEGER;
ALTER TABLE "SeoRankCheck" ADD COLUMN "ownUrls" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "SeoRankCheck" ADD COLUMN "confirmStatus" TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE "SeoRankCheck" ADD COLUMN "confirmedAt" DATETIME;

-- CreateIndex
CREATE INDEX "SeoRankCheck_siteId_status_weekStart_device_idx" ON "SeoRankCheck"("siteId", "status", "weekStart", "device");

-- CreateIndex
CREATE INDEX "SeoRankCheck_siteId_confirmStatus_weekStart_idx" ON "SeoRankCheck"("siteId", "confirmStatus", "weekStart");
