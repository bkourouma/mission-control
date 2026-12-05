-- Chantier « seo-rivaliser », lot 0 : fondations communes aux lots 1 à 7.
-- Strictement additive : CREATE TABLE, CREATE INDEX et ALTER TABLE … ADD COLUMN (colonne facultative ou défaut constant).
-- Aucun DROP, aucune table recréée, aucun index existant modifié. Contrat : docs/seo/CONTRAT-DONNEES-2026-12-05.md

-- AlterTable
ALTER TABLE "AuditPage" ADD COLUMN "imagesLegacyFormat" INTEGER;
ALTER TABLE "AuditPage" ADD COLUMN "imagesWithoutSize" INTEGER;
ALTER TABLE "AuditPage" ADD COLUMN "securityHeaders" TEXT;
ALTER TABLE "AuditPage" ADD COLUMN "simhash" TEXT;

-- AlterTable
ALTER TABLE "SeoAiPrompt" ADD COLUMN "persona" TEXT;

-- AlterTable
ALTER TABLE "SeoAiVisibilityResult" ADD COLUMN "brandRank" INTEGER;
ALTER TABLE "SeoAiVisibilityResult" ADD COLUMN "sentiment" TEXT;

-- AlterTable
ALTER TABLE "SeoIdea" ADD COLUMN "opportunityScore" REAL;

-- AlterTable
ALTER TABLE "SeoWritingDocument" ADD COLUMN "authorBio" TEXT;
ALTER TABLE "SeoWritingDocument" ADD COLUMN "authorName" TEXT;
ALTER TABLE "SeoWritingDocument" ADD COLUMN "metaDescription" TEXT;
ALTER TABLE "SeoWritingDocument" ADD COLUMN "seoTitle" TEXT;
ALTER TABLE "SeoWritingDocument" ADD COLUMN "slug" TEXT;
ALTER TABLE "SeoWritingDocument" ADD COLUMN "sources" TEXT;
ALTER TABLE "SeoWritingDocument" ADD COLUMN "structuredData" TEXT;

-- AlterTable
ALTER TABLE "SeoWritingProfile" ADD COLUMN "authorBio" TEXT;
ALTER TABLE "SeoWritingProfile" ADD COLUMN "authorName" TEXT;

-- AlterTable
ALTER TABLE "Site" ADD COLUMN "brandTerms" TEXT;
ALTER TABLE "Site" ADD COLUMN "indexNowKey" TEXT;
ALTER TABLE "Site" ADD COLUMN "webVitalsKey" TEXT;

-- AlterTable
-- Écrit à la main (Prisma proposait de recréer la table) : ADD COLUMN avec défaut constant, même résultat, sans recopie.
ALTER TABLE "SeoSiteAlertSettings" ADD COLUMN "emailEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SeoSiteAlertSettings" ADD COLUMN "emailTo" TEXT;

-- AlterTable
ALTER TABLE "SiteAudit" ADD COLUMN "optimizationScore" REAL;

-- AlterTable
ALTER TABLE "SiteCompetitor" ADD COLUMN "sitemapCheckedAt" DATETIME;
ALTER TABLE "SiteCompetitor" ADD COLUMN "sitemapStatus" TEXT;
ALTER TABLE "SiteCompetitor" ADD COLUMN "sitemapUrl" TEXT;

-- CreateTable
CREATE TABLE "SeoChartAnnotation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT,
    "date" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "url" TEXT,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoChartAnnotation_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoPaaQuestion" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "keywordId" TEXT,
    "keyword" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "locationCode" INTEGER,
    "languageCode" TEXT,
    "firstSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seenCount" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "SeoPaaQuestion_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoPaaQuestion_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "SeoKeyword" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoCtrCurve" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "points" TEXT NOT NULL,
    "sampleImpressions" INTEGER NOT NULL DEFAULT 0,
    "computedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoCtrCurve_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoCompetitorSnapshot" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "organicTraffic" REAL,
    "keywordsCount" INTEGER,
    "top3" INTEGER,
    "top10" INTEGER,
    "authority" INTEGER,
    "referringDomains" INTEGER,
    "capturedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoCompetitorSnapshot_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoCompetitorPage" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT,
    "firstSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoCompetitorPage_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoDisavow" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoDisavow_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoAiVisibilitySchedule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "frequency" TEXT NOT NULL DEFAULT 'none',
    "day" INTEGER NOT NULL DEFAULT 1,
    "maxCostUsd" REAL,
    "lastRunAt" DATETIME,
    "nextRunAt" DATETIME,
    "lastRunId" TEXT,
    "lastError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoAiVisibilitySchedule_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoBotVisitDay" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "bot" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "hits" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "SeoBotVisitDay_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoAiReferralDay" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "visits" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "SeoAiReferralDay_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoIndexNowSubmission" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "urlCount" INTEGER NOT NULL,
    "urlsSample" TEXT NOT NULL DEFAULT '[]',
    "httpStatus" INTEGER,
    "ok" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoIndexNowSubmission_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoWebVitalDay" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "p75" REAL NOT NULL,
    "goodCount" INTEGER NOT NULL DEFAULT 0,
    "needsImprovementCount" INTEGER NOT NULL DEFAULT 0,
    "poorCount" INTEGER NOT NULL DEFAULT 0,
    "samples" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "SeoWebVitalDay_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "SeoChartAnnotation_siteId_date_idx" ON "SeoChartAnnotation"("siteId", "date");

-- CreateIndex
CREATE INDEX "SeoPaaQuestion_keywordId_idx" ON "SeoPaaQuestion"("keywordId");

-- CreateIndex
CREATE UNIQUE INDEX "SeoPaaQuestion_siteId_keyword_question_key" ON "SeoPaaQuestion"("siteId", "keyword", "question");

-- CreateIndex
CREATE UNIQUE INDEX "SeoCtrCurve_siteId_device_key" ON "SeoCtrCurve"("siteId", "device");

-- CreateIndex
CREATE UNIQUE INDEX "SeoCompetitorSnapshot_siteId_domain_month_key" ON "SeoCompetitorSnapshot"("siteId", "domain", "month");

-- CreateIndex
CREATE INDEX "SeoCompetitorPage_siteId_domain_firstSeenAt_idx" ON "SeoCompetitorPage"("siteId", "domain", "firstSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoCompetitorPage_siteId_url_key" ON "SeoCompetitorPage"("siteId", "url");

-- CreateIndex
CREATE UNIQUE INDEX "SeoDisavow_siteId_type_value_key" ON "SeoDisavow"("siteId", "type", "value");

-- CreateIndex
CREATE UNIQUE INDEX "SeoAiVisibilitySchedule_siteId_key" ON "SeoAiVisibilitySchedule"("siteId");

-- CreateIndex
CREATE INDEX "SeoAiVisibilitySchedule_nextRunAt_idx" ON "SeoAiVisibilitySchedule"("nextRunAt");

-- CreateIndex
CREATE INDEX "SeoBotVisitDay_siteId_bot_day_idx" ON "SeoBotVisitDay"("siteId", "bot", "day");

-- CreateIndex
CREATE UNIQUE INDEX "SeoBotVisitDay_siteId_day_bot_path_status_key" ON "SeoBotVisitDay"("siteId", "day", "bot", "path", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SeoAiReferralDay_siteId_day_source_key" ON "SeoAiReferralDay"("siteId", "day", "source");

-- CreateIndex
CREATE INDEX "SeoIndexNowSubmission_siteId_createdAt_idx" ON "SeoIndexNowSubmission"("siteId", "createdAt");

-- CreateIndex
CREATE INDEX "SeoWebVitalDay_siteId_metric_day_idx" ON "SeoWebVitalDay"("siteId", "metric", "day");

-- CreateIndex
CREATE UNIQUE INDEX "SeoWebVitalDay_siteId_day_path_device_metric_key" ON "SeoWebVitalDay"("siteId", "day", "path", "device", "metric");

-- CreateIndex
CREATE UNIQUE INDEX "Site_webVitalsKey_key" ON "Site"("webVitalsKey");
