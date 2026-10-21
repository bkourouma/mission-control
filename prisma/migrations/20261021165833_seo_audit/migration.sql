-- CreateTable
CREATE TABLE "SiteAuditSettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "frequency" TEXT NOT NULL DEFAULT 'DAILY',
    "hour" INTEGER NOT NULL DEFAULT 2,
    "minute" INTEGER NOT NULL DEFAULT 0,
    "weekday" INTEGER NOT NULL DEFAULT 1,
    "bot" TEXT NOT NULL DEFAULT 'MOBILE',
    "requestsPerSecond" INTEGER NOT NULL DEFAULT 2,
    "maxPages" INTEGER NOT NULL DEFAULT 5000,
    "renderJs" BOOLEAN NOT NULL DEFAULT false,
    "sourceSite" BOOLEAN NOT NULL DEFAULT true,
    "sourceSitemap" BOOLEAN NOT NULL DEFAULT true,
    "sourceUrlList" BOOLEAN NOT NULL DEFAULT false,
    "urlList" TEXT NOT NULL DEFAULT '',
    "includeRules" TEXT NOT NULL DEFAULT '[]',
    "excludeRules" TEXT NOT NULL DEFAULT '[]',
    "stripParams" TEXT NOT NULL DEFAULT '[]',
    "httpCredentials" TEXT,
    "respectRobots" BOOLEAN NOT NULL DEFAULT true,
    "speedPages" TEXT NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SiteAuditSettings_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SiteAudit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "trigger" TEXT NOT NULL,
    "queuedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "heartbeatAt" DATETIME,
    "pagesDiscovered" INTEGER NOT NULL DEFAULT 0,
    "pagesCrawled" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "warningCount" INTEGER NOT NULL DEFAULT 0,
    "noticeCount" INTEGER NOT NULL DEFAULT 0,
    "healthScore" REAL,
    "settingsSnapshot" TEXT NOT NULL DEFAULT '{}',
    "siteFacts" TEXT NOT NULL DEFAULT '{}',
    "error" TEXT,
    "detailsPurgedAt" DATETIME,
    CONSTRAINT "SiteAudit_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditPage" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "auditId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "finalUrl" TEXT,
    "statusCode" INTEGER,
    "redirectChain" TEXT NOT NULL DEFAULT '[]',
    "depth" INTEGER,
    "responseMs" INTEGER,
    "htmlBytes" INTEGER,
    "cssBytes" INTEGER,
    "jsBytes" INTEGER,
    "imageBytes" INTEGER,
    "contentType" TEXT,
    "title" TEXT,
    "titleLength" INTEGER,
    "metaDescription" TEXT,
    "metaDescriptionLength" INTEGER,
    "h1" TEXT,
    "h1Count" INTEGER NOT NULL DEFAULT 0,
    "canonical" TEXT,
    "robotsMeta" TEXT,
    "xRobotsTag" TEXT,
    "indexable" BOOLEAN NOT NULL DEFAULT true,
    "blockedByRobots" BOOLEAN NOT NULL DEFAULT false,
    "hreflang" TEXT NOT NULL DEFAULT '[]',
    "lang" TEXT,
    "internalLinksOut" INTEGER NOT NULL DEFAULT 0,
    "externalLinksOut" INTEGER NOT NULL DEFAULT 0,
    "brokenLinksOut" INTEGER NOT NULL DEFAULT 0,
    "inlinks" INTEGER NOT NULL DEFAULT 0,
    "imagesCount" INTEGER NOT NULL DEFAULT 0,
    "imagesWithoutAlt" INTEGER NOT NULL DEFAULT 0,
    "schemaTypes" TEXT NOT NULL DEFAULT '[]',
    "mixedContentCount" INTEGER NOT NULL DEFAULT 0,
    "schemaInvalidCount" INTEGER NOT NULL DEFAULT 0,
    "inSitemap" BOOLEAN NOT NULL DEFAULT false,
    "linkRank" REAL,
    "wordCount" INTEGER,
    "contentHash" TEXT,
    "rendered" BOOLEAN NOT NULL DEFAULT false,
    "fetchError" TEXT,
    "crawledAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditPage_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "SiteAudit" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditLink" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "auditId" TEXT NOT NULL,
    "fromPageId" INTEGER NOT NULL,
    "toUrl" TEXT NOT NULL,
    "toPageId" INTEGER,
    "isInternal" BOOLEAN NOT NULL,
    "nofollow" BOOLEAN NOT NULL DEFAULT false,
    "anchor" TEXT,
    "toStatus" INTEGER,
    CONSTRAINT "AuditLink_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "SiteAudit" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AuditLink_fromPageId_fkey" FOREIGN KEY ("fromPageId") REFERENCES "AuditPage" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AuditLink_toPageId_fkey" FOREIGN KEY ("toPageId") REFERENCES "AuditPage" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditIssue" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "auditId" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "pageId" INTEGER,
    "severity" TEXT NOT NULL,
    "detail" TEXT,
    CONSTRAINT "AuditIssue_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "SiteAudit" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AuditIssue_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "AuditPage" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SiteCheckOverride" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "severity" TEXT,
    CONSTRAINT "SiteCheckOverride_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SiteCustomCheck" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "report" TEXT,
    "filter" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SiteCustomCheck_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PageSpeedMeasure" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "auditId" TEXT,
    "url" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "fetchedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cruxLcpMs" INTEGER,
    "cruxInpMs" INTEGER,
    "cruxCls" REAL,
    "cruxScope" TEXT,
    "labScore" INTEGER,
    "labLcpMs" INTEGER,
    "labCls" REAL,
    "labTbtMs" INTEGER,
    "recommendations" TEXT NOT NULL DEFAULT '[]',
    "error" TEXT,
    CONSTRAINT "PageSpeedMeasure_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PageSpeedMeasure_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "SiteAudit" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "SiteAuditSettings_siteId_key" ON "SiteAuditSettings"("siteId");

-- CreateIndex
CREATE INDEX "SiteAudit_siteId_startedAt_idx" ON "SiteAudit"("siteId", "startedAt");

-- CreateIndex
CREATE INDEX "SiteAudit_status_idx" ON "SiteAudit"("status");

-- CreateIndex
CREATE INDEX "AuditPage_auditId_statusCode_idx" ON "AuditPage"("auditId", "statusCode");

-- CreateIndex
CREATE INDEX "AuditPage_auditId_depth_idx" ON "AuditPage"("auditId", "depth");

-- CreateIndex
CREATE INDEX "AuditPage_auditId_indexable_idx" ON "AuditPage"("auditId", "indexable");

-- CreateIndex
CREATE INDEX "AuditPage_auditId_responseMs_idx" ON "AuditPage"("auditId", "responseMs");

-- CreateIndex
CREATE INDEX "AuditPage_auditId_linkRank_idx" ON "AuditPage"("auditId", "linkRank");

-- CreateIndex
CREATE INDEX "AuditPage_auditId_wordCount_idx" ON "AuditPage"("auditId", "wordCount");

-- CreateIndex
CREATE INDEX "AuditPage_auditId_inSitemap_idx" ON "AuditPage"("auditId", "inSitemap");

-- CreateIndex
CREATE INDEX "AuditPage_auditId_title_idx" ON "AuditPage"("auditId", "title");

-- CreateIndex
CREATE INDEX "AuditPage_auditId_contentHash_idx" ON "AuditPage"("auditId", "contentHash");

-- CreateIndex
CREATE INDEX "AuditPage_auditId_canonical_idx" ON "AuditPage"("auditId", "canonical");

-- CreateIndex
CREATE UNIQUE INDEX "AuditPage_auditId_url_key" ON "AuditPage"("auditId", "url");

-- CreateIndex
CREATE INDEX "AuditLink_auditId_toPageId_idx" ON "AuditLink"("auditId", "toPageId");

-- CreateIndex
CREATE INDEX "AuditLink_auditId_toStatus_idx" ON "AuditLink"("auditId", "toStatus");

-- CreateIndex
CREATE INDEX "AuditLink_auditId_isInternal_idx" ON "AuditLink"("auditId", "isInternal");

-- CreateIndex
CREATE INDEX "AuditLink_toPageId_idx" ON "AuditLink"("toPageId");

-- CreateIndex
CREATE UNIQUE INDEX "AuditLink_fromPageId_toUrl_key" ON "AuditLink"("fromPageId", "toUrl");

-- CreateIndex
CREATE INDEX "AuditIssue_auditId_checkId_idx" ON "AuditIssue"("auditId", "checkId");

-- CreateIndex
CREATE INDEX "AuditIssue_auditId_pageId_idx" ON "AuditIssue"("auditId", "pageId");

-- CreateIndex
CREATE INDEX "AuditIssue_auditId_severity_idx" ON "AuditIssue"("auditId", "severity");

-- CreateIndex
CREATE INDEX "AuditIssue_pageId_idx" ON "AuditIssue"("pageId");

-- CreateIndex
CREATE UNIQUE INDEX "SiteCheckOverride_siteId_checkId_key" ON "SiteCheckOverride"("siteId", "checkId");

-- CreateIndex
CREATE INDEX "SiteCustomCheck_siteId_idx" ON "SiteCustomCheck"("siteId");

-- CreateIndex
CREATE INDEX "PageSpeedMeasure_siteId_date_idx" ON "PageSpeedMeasure"("siteId", "date");

-- CreateIndex
CREATE INDEX "PageSpeedMeasure_auditId_idx" ON "PageSpeedMeasure"("auditId");

-- CreateIndex
CREATE UNIQUE INDEX "PageSpeedMeasure_siteId_url_device_date_key" ON "PageSpeedMeasure"("siteId", "url", "device", "date");
