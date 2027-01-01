-- Positions de référence à la mise en ligne d'une pull request et points à J+7 / J+28 (`SeoReleaseCheckup`), avec la date
-- d'activation du suivi (`SeoReleaseActivation`). Strictement additive : deux nouvelles tables, aucune table existante modifiée.
--
-- SQL DE RETOUR (à lancer à la main, après sauvegarde, une fois le code précédent redéployé) :
--   DROP TABLE IF EXISTS "SeoReleaseCheckup";
--   DROP TABLE IF EXISTS "SeoReleaseActivation";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20270101090000_seo_release_checkup';

-- CreateTable
CREATE TABLE "SeoReleaseCheckup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "repo" TEXT NOT NULL,
    "prNumber" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "prUrl" TEXT,
    "pages" TEXT NOT NULL DEFAULT '[]',
    "releasedAt" DATETIME NOT NULL,
    "baseline" TEXT NOT NULL,
    "due7At" DATETIME NOT NULL,
    "status7" TEXT NOT NULL DEFAULT 'PENDING',
    "result7" TEXT,
    "evaluated7At" DATETIME,
    "notified7At" DATETIME,
    "due28At" DATETIME NOT NULL,
    "status28" TEXT NOT NULL DEFAULT 'PENDING',
    "result28" TEXT,
    "evaluated28At" DATETIME,
    "notified28At" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoReleaseCheckup_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoReleaseActivation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "activatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "SeoReleaseCheckup_siteId_releasedAt_idx" ON "SeoReleaseCheckup"("siteId", "releasedAt");

-- CreateIndex
CREATE INDEX "SeoReleaseCheckup_status7_due7At_idx" ON "SeoReleaseCheckup"("status7", "due7At");

-- CreateIndex
CREATE INDEX "SeoReleaseCheckup_status28_due28At_idx" ON "SeoReleaseCheckup"("status28", "due28At");

-- CreateIndex
CREATE UNIQUE INDEX "SeoReleaseCheckup_siteId_ref_key" ON "SeoReleaseCheckup"("siteId", "ref");

