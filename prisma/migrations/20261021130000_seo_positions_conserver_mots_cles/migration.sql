-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_SeoKeyword" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "siteDomain" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "reason" TEXT,
    "page" TEXT,
    "auditId" TEXT,
    "seoSiteId" TEXT,
    "tags" TEXT NOT NULL DEFAULT '[]',
    "locationCode" INTEGER,
    "locationLabel" TEXT,
    "languageCode" TEXT,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoKeyword_seoSiteId_fkey" FOREIGN KEY ("seoSiteId") REFERENCES "Site" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_SeoKeyword" ("auditId", "createdAt", "id", "languageCode", "locationCode", "locationLabel", "page", "query", "reason", "seoSiteId", "siteDomain", "siteId", "source", "status", "tags", "updatedAt") SELECT "auditId", "createdAt", "id", "languageCode", "locationCode", "locationLabel", "page", "query", "reason", "seoSiteId", "siteDomain", "siteId", "source", "status", "tags", "updatedAt" FROM "SeoKeyword";
DROP TABLE "SeoKeyword";
ALTER TABLE "new_SeoKeyword" RENAME TO "SeoKeyword";
CREATE INDEX "SeoKeyword_siteId_status_idx" ON "SeoKeyword"("siteId", "status");
CREATE INDEX "SeoKeyword_seoSiteId_status_idx" ON "SeoKeyword"("seoSiteId", "status");
CREATE UNIQUE INDEX "SeoKeyword_siteId_query_key" ON "SeoKeyword"("siteId", "query");
CREATE UNIQUE INDEX "SeoKeyword_seoSiteId_query_key" ON "SeoKeyword"("seoSiteId", "query");
CREATE TABLE "new_SeoRankCheck" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT,
    "keywordId" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "locationCode" INTEGER NOT NULL,
    "languageCode" TEXT NOT NULL,
    "weekStart" TEXT NOT NULL,
    "checkedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "position" INTEGER,
    "url" TEXT,
    "features" TEXT NOT NULL DEFAULT '[]',
    "ownFeatures" TEXT NOT NULL DEFAULT '[]',
    "featureHolders" TEXT NOT NULL DEFAULT '{}',
    "source" TEXT NOT NULL DEFAULT 'dataforseo',
    "taskId" TEXT,
    "results" TEXT NOT NULL DEFAULT '[]',
    CONSTRAINT "SeoRankCheck_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "SeoRankCheck_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "SeoKeyword" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_SeoRankCheck" ("checkedAt", "device", "featureHolders", "features", "id", "keywordId", "languageCode", "locationCode", "ownFeatures", "position", "results", "siteId", "source", "taskId", "url", "weekStart") SELECT "checkedAt", "device", "featureHolders", "features", "id", "keywordId", "languageCode", "locationCode", "ownFeatures", "position", "results", "siteId", "source", "taskId", "url", "weekStart" FROM "SeoRankCheck";
DROP TABLE "SeoRankCheck";
ALTER TABLE "new_SeoRankCheck" RENAME TO "SeoRankCheck";
CREATE INDEX "SeoRankCheck_siteId_weekStart_device_idx" ON "SeoRankCheck"("siteId", "weekStart", "device");
CREATE INDEX "SeoRankCheck_siteId_device_weekStart_keywordId_position_idx" ON "SeoRankCheck"("siteId", "device", "weekStart", "keywordId", "position");
CREATE UNIQUE INDEX "SeoRankCheck_keywordId_device_locationCode_weekStart_key" ON "SeoRankCheck"("keywordId", "device", "locationCode", "weekStart");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
