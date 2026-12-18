-- Bing Webmaster Tools : état de collecte par site et copie locale des statistiques (trafic, requêtes, pages, exploration,
-- adresses en erreur). Strictement additive : six nouvelles tables, aucune table existante modifiée.
--
-- SQL DE RETOUR (à lancer à la main, après sauvegarde, une fois le code précédent redéployé ; les données Bing seraient perdues,
-- elles sont relues entièrement à la collecte suivante) :
--   DROP TABLE "BingCrawlIssue";
--   DROP TABLE "BingCrawlDay";
--   DROP TABLE "BingPageStat";
--   DROP TABLE "BingQueryStat";
--   DROP TABLE "BingTrafficDay";
--   DROP TABLE "BingSiteState";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261218090000_bing_webmaster';

-- CreateTable
CREATE TABLE "BingSiteState" (
    "siteId" TEXT NOT NULL PRIMARY KEY,
    "siteUrl" TEXT,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "error" TEXT,
    "visibleSites" TEXT NOT NULL DEFAULT '[]',
    "feeds" TEXT NOT NULL DEFAULT '[]',
    "quotaDaily" INTEGER,
    "quotaMonthly" INTEGER,
    "startedAt" DATETIME,
    "lastSuccessAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BingSiteState_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BingTrafficDay" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    CONSTRAINT "BingTrafficDay_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BingQueryStat" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    "avgClickPosition" REAL NOT NULL,
    "avgImpressionPosition" REAL NOT NULL,
    CONSTRAINT "BingQueryStat_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BingPageStat" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    "avgClickPosition" REAL NOT NULL,
    "avgImpressionPosition" REAL NOT NULL,
    CONSTRAINT "BingPageStat_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BingCrawlDay" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "crawledPages" INTEGER NOT NULL,
    "crawlErrors" INTEGER NOT NULL,
    "inIndex" INTEGER NOT NULL,
    "inLinks" INTEGER NOT NULL,
    "code2xx" INTEGER NOT NULL,
    "code301" INTEGER NOT NULL,
    "code302" INTEGER NOT NULL,
    "code4xx" INTEGER NOT NULL,
    "code5xx" INTEGER NOT NULL,
    "blockedByRobotsTxt" INTEGER NOT NULL,
    "dnsFailures" INTEGER NOT NULL,
    "connectionTimeout" INTEGER NOT NULL,
    "containsMalware" INTEGER NOT NULL,
    "allOtherCodes" INTEGER NOT NULL,
    CONSTRAINT "BingCrawlDay_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BingCrawlIssue" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "httpCode" INTEGER NOT NULL,
    "issues" INTEGER NOT NULL,
    "inLinks" INTEGER NOT NULL,
    "seenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BingCrawlIssue_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "BingTrafficDay_siteId_date_key" ON "BingTrafficDay"("siteId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "BingQueryStat_siteId_date_query_key" ON "BingQueryStat"("siteId", "date", "query");

-- CreateIndex
CREATE UNIQUE INDEX "BingPageStat_siteId_date_page_key" ON "BingPageStat"("siteId", "date", "page");

-- CreateIndex
CREATE UNIQUE INDEX "BingCrawlDay_siteId_date_key" ON "BingCrawlDay"("siteId", "date");

-- CreateIndex
CREATE INDEX "BingCrawlIssue_siteId_idx" ON "BingCrawlIssue"("siteId");

