-- Lot D : alerte « cannibalisation » (2 colonnes sur les réglages d'alertes) et relevé quotidien optionnel (2 tables).
-- Strictement additive : Prisma proposerait de reconstruire SeoSiteAlertSettings (DROP + RENAME) ; deux ALTER TABLE ADD COLUMN
-- écrits à la main donnent le même état sans toucher aux lignes existantes.

-- AlterTable
ALTER TABLE "SeoSiteAlertSettings" ADD COLUMN "cannibalisation" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SeoSiteAlertSettings" ADD COLUMN "cannibalisationPlaces" INTEGER NOT NULL DEFAULT 10;

-- CreateTable
CREATE TABLE "SeoRankDailySettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "monthlyCapUsd" REAL NOT NULL DEFAULT 2,
    "acceptedQuoteUsd" REAL,
    "acceptedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoRankDailySettings_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoRankDailyTask" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "keywordId" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "locationCode" INTEGER NOT NULL,
    "day" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "costUsd" REAL NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoRankDailyTask_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoRankDailyTask_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "SeoKeyword" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "SeoRankDailySettings_siteId_key" ON "SeoRankDailySettings"("siteId");

-- CreateIndex
CREATE INDEX "SeoRankDailyTask_siteId_month_idx" ON "SeoRankDailyTask"("siteId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "SeoRankDailyTask_keywordId_device_locationCode_day_key" ON "SeoRankDailyTask"("keywordId", "device", "locationCode", "day");
