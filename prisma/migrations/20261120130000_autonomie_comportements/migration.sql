-- CreateTable
CREATE TABLE "SeoBusinessSource" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "definition" TEXT NOT NULL,
    "provenanceUrl" TEXT NOT NULL,
    "validatedAt" DATETIME NOT NULL,
    "reviewAt" DATETIME NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "tokenHash" TEXT,
    "config" TEXT NOT NULL DEFAULT '{}',
    "lastSyncedAt" DATETIME,
    "lastError" TEXT,
    "coveredFrom" TEXT,
    "coveredTo" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoBusinessSource_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoBusinessObservation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "pagePath" TEXT NOT NULL DEFAULT '',
    "country" TEXT NOT NULL DEFAULT '',
    "language" TEXT NOT NULL DEFAULT '',
    "device" TEXT NOT NULL DEFAULT '',
    "count" REAL NOT NULL,
    "value" REAL,
    "currency" TEXT,
    "observedAt" DATETIME NOT NULL,
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "SeoBusinessObservation_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "SeoBusinessSource" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoBusinessReceipt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceId" TEXT NOT NULL,
    "eventHash" TEXT NOT NULL,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoBusinessReceipt_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "SeoBusinessSource" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoPageWatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "importance" INTEGER NOT NULL DEFAULT 10,
    "sources" TEXT NOT NULL DEFAULT '[]',
    "lastChangedAt" DATETIME,
    "lastCheckedAt" DATETIME,
    "nextCheckAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stableChecks" INTEGER NOT NULL DEFAULT 0,
    "consecutiveErrors" INTEGER NOT NULL DEFAULT 0,
    "contentFingerprint" TEXT,
    "lastStatus" INTEGER,
    "lastResult" TEXT,
    "leaseToken" TEXT,
    "leaseUntil" DATETIME,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoPageWatch_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoPageProbeDay" (
    "siteId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "claimed" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("siteId", "day"),
    CONSTRAINT "SeoPageProbeDay_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoEditorialPlan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "targetUrl" TEXT,
    "sourceUrls" TEXT NOT NULL DEFAULT '[]',
    "redirects" TEXT NOT NULL DEFAULT '[]',
    "evidence" TEXT NOT NULL DEFAULT '{}',
    "contentFiles" TEXT NOT NULL DEFAULT '[]',
    "targetFile" TEXT,
    "manifestPath" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    CONSTRAINT "SeoEditorialPlan_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_SeoBusinessGoal" (
    "sourceId" TEXT,
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "targetValue" REAL,
    "currency" TEXT,
    "country" TEXT,
    "language" TEXT,
    "device" TEXT,
    "pagePath" TEXT,
    "valuePerResult" REAL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoBusinessGoal_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "SeoBusinessSource" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_SeoBusinessGoal" ("country", "createdAt", "currency", "device", "enabled", "id", "language", "metric", "name", "pagePath", "siteId", "targetValue", "updatedAt", "valuePerResult") SELECT "country", "createdAt", "currency", "device", "enabled", "id", "language", "metric", "name", "pagePath", "siteId", "targetValue", "updatedAt", "valuePerResult" FROM "SeoBusinessGoal";
DROP TABLE "SeoBusinessGoal";
ALTER TABLE "new_SeoBusinessGoal" RENAME TO "SeoBusinessGoal";
CREATE INDEX "SeoBusinessGoal_siteId_enabled_idx" ON "SeoBusinessGoal"("siteId", "enabled");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "SeoBusinessSource_siteId_enabled_idx" ON "SeoBusinessSource"("siteId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "SeoBusinessSource_siteId_kind_eventName_key" ON "SeoBusinessSource"("siteId", "kind", "eventName");

-- CreateIndex
CREATE INDEX "SeoBusinessObservation_siteId_date_idx" ON "SeoBusinessObservation"("siteId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "SeoBusinessObservation_sourceId_date_pagePath_country_language_device_isTest_key" ON "SeoBusinessObservation"("sourceId", "date", "pagePath", "country", "language", "device", "isTest");

-- CreateIndex
CREATE INDEX "SeoBusinessReceipt_receivedAt_idx" ON "SeoBusinessReceipt"("receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoBusinessReceipt_sourceId_eventHash_key" ON "SeoBusinessReceipt"("sourceId", "eventHash");

-- CreateIndex
CREATE INDEX "SeoPageWatch_siteId_nextCheckAt_idx" ON "SeoPageWatch"("siteId", "nextCheckAt");

-- CreateIndex
CREATE INDEX "SeoPageWatch_leaseUntil_idx" ON "SeoPageWatch"("leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "SeoPageWatch_siteId_url_key" ON "SeoPageWatch"("siteId", "url");

-- CreateIndex
CREATE INDEX "SeoEditorialPlan_siteId_expiresAt_idx" ON "SeoEditorialPlan"("siteId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoEditorialPlan_siteId_fingerprint_key" ON "SeoEditorialPlan"("siteId", "fingerprint");
