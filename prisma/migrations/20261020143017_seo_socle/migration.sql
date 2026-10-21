-- CreateTable
CREATE TABLE "SiteFolder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Site" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'DOMAIN',
    "scopeValue" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT 'ci',
    "language" TEXT NOT NULL DEFAULT 'fr',
    "city" TEXT,
    "gscProperty" TEXT,
    "ga4PropertyId" TEXT,
    "umamiWebsiteId" TEXT,
    "folderId" TEXT,
    "archivedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Site_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "SiteFolder" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SiteCompetitor" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SiteCompetitor_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "GscRow" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    "ctr" REAL NOT NULL,
    "position" REAL NOT NULL,
    CONSTRAINT "GscRow_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "GscDay" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "device" TEXT NOT NULL DEFAULT 'ALL',
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    "ctr" REAL NOT NULL,
    "position" REAL NOT NULL,
    CONSTRAINT "GscDay_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Ga4DailyPage" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "landingPage" TEXT NOT NULL,
    "sessions" INTEGER NOT NULL,
    "conversions" REAL NOT NULL,
    CONSTRAINT "Ga4DailyPage_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoSyncRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "rangeFrom" TEXT,
    "rangeTo" TEXT,
    "error" TEXT,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    CONSTRAINT "SeoSyncRun_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Site_umamiWebsiteId_key" ON "Site"("umamiWebsiteId");

-- CreateIndex
CREATE INDEX "Site_folderId_idx" ON "Site"("folderId");

-- CreateIndex
CREATE INDEX "Site_archivedAt_idx" ON "Site"("archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SiteCompetitor_siteId_domain_key" ON "SiteCompetitor"("siteId", "domain");

-- CreateIndex
CREATE INDEX "GscRow_siteId_query_date_idx" ON "GscRow"("siteId", "query", "date");

-- CreateIndex
CREATE INDEX "GscRow_siteId_page_date_idx" ON "GscRow"("siteId", "page", "date");

-- CreateIndex
CREATE UNIQUE INDEX "GscRow_siteId_date_query_page_country_device_key" ON "GscRow"("siteId", "date", "query", "page", "country", "device");

-- CreateIndex
CREATE UNIQUE INDEX "GscDay_siteId_date_device_key" ON "GscDay"("siteId", "date", "device");

-- CreateIndex
CREATE INDEX "Ga4DailyPage_siteId_landingPage_date_idx" ON "Ga4DailyPage"("siteId", "landingPage", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Ga4DailyPage_siteId_date_landingPage_key" ON "Ga4DailyPage"("siteId", "date", "landingPage");

-- CreateIndex
CREATE INDEX "SeoSyncRun_siteId_source_startedAt_idx" ON "SeoSyncRun"("siteId", "source", "startedAt");

-- CreateIndex
CREATE INDEX "SeoSyncRun_status_idx" ON "SeoSyncRun"("status");
