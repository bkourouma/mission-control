-- Lot « top 10 Google des mots-clés suivis » : 4 colonnes sur SerpCheck (appareil, codeLieu, siteId, blocs) et le réglage par site
-- de l'enregistrement du top 10 (SeoSerpTop10Settings).
-- Strictement additive : Prisma proposerait de reconstruire SerpCheck (DROP + RENAME) ; quatre ALTER TABLE ADD COLUMN écrits à la
-- main donnent le même état sans toucher aux lignes existantes (elles reçoivent appareil « desktop », codeLieu 0, blocs « [] »).
--
-- SQL DE RETOUR (à lancer à la main, après sauvegarde, une fois le code précédent redéployé ; les lignes écrites par ce lot
-- seraient alors perdues ou confondues avec l'historique Serper, supprimer d'abord celles de codeLieu > 0 si on veut les écarter) :
--   DELETE FROM "SerpCheck" WHERE "codeLieu" > 0;
--   DROP INDEX "SerpCheck_keywordId_appareil_codeLieu_checkedAt_idx";
--   DROP INDEX "SerpCheck_siteId_checkedAt_idx";
--   DROP INDEX "SerpCheck_checkedAt_idx";
--   ALTER TABLE "SerpCheck" DROP COLUMN "blocs";
--   ALTER TABLE "SerpCheck" DROP COLUMN "siteId";
--   ALTER TABLE "SerpCheck" DROP COLUMN "codeLieu";
--   ALTER TABLE "SerpCheck" DROP COLUMN "appareil";
--   DROP TABLE "SeoSerpTop10Settings";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261214200000_serp_top10';

-- AlterTable
ALTER TABLE "SerpCheck" ADD COLUMN "appareil" TEXT NOT NULL DEFAULT 'desktop';
ALTER TABLE "SerpCheck" ADD COLUMN "codeLieu" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SerpCheck" ADD COLUMN "siteId" TEXT;
ALTER TABLE "SerpCheck" ADD COLUMN "blocs" TEXT NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "SeoSerpTop10Settings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'tous',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoSerpTop10Settings_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "SerpCheck_keywordId_appareil_codeLieu_checkedAt_idx" ON "SerpCheck"("keywordId", "appareil", "codeLieu", "checkedAt");

-- CreateIndex
CREATE INDEX "SerpCheck_siteId_checkedAt_idx" ON "SerpCheck"("siteId", "checkedAt");

-- CreateIndex
CREATE INDEX "SerpCheck_checkedAt_idx" ON "SerpCheck"("checkedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoSerpTop10Settings_siteId_key" ON "SeoSerpTop10Settings"("siteId");
