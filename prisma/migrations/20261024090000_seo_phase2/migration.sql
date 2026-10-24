-- AlterTable
ALTER TABLE "AuditPage" ADD COLUMN "schemaItems" TEXT;

-- AlterTable
ALTER TABLE "SeoWritingDocument" ADD COLUMN "wpPostId" INTEGER;
ALTER TABLE "SeoWritingDocument" ADD COLUMN "wpPostUrl" TEXT;
ALTER TABLE "SeoWritingDocument" ADD COLUMN "wpSentAt" DATETIME;
ALTER TABLE "SeoWritingDocument" ADD COLUMN "wpStatus" TEXT;

-- CreateTable
CREATE TABLE "AuditStructuredIssue" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "auditId" TEXT NOT NULL,
    "pageId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "property" TEXT,
    "severity" TEXT NOT NULL,
    "code" TEXT NOT NULL DEFAULT '',
    "syntax" TEXT,
    "message" TEXT NOT NULL,
    "value" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditStructuredIssue_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "SiteAudit" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AuditStructuredIssue_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "AuditPage" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoBacklinkSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "totalBacklinks" INTEGER NOT NULL DEFAULT 0,
    "referringDomains" INTEGER NOT NULL DEFAULT 0,
    "dofollow" INTEGER NOT NULL DEFAULT 0,
    "nofollow" INTEGER NOT NULL DEFAULT 0,
    "domainRank" INTEGER,
    "breakdown" TEXT NOT NULL DEFAULT '{}',
    "costUsd" REAL NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoBacklinkSnapshot_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoBacklink" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "snapshotId" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "targetUrl" TEXT NOT NULL,
    "anchor" TEXT,
    "dofollow" BOOLEAN NOT NULL DEFAULT true,
    "firstSeen" TEXT,
    "lastSeen" TEXT,
    "sourceRank" INTEGER,
    CONSTRAINT "SeoBacklink_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "SeoBacklinkSnapshot" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoReferringDomain" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "snapshotId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "rank" INTEGER,
    "backlinks" INTEGER NOT NULL DEFAULT 0,
    "firstSeen" TEXT,
    "country" TEXT,
    CONSTRAINT "SeoReferringDomain_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "SeoBacklinkSnapshot" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoAiPrompt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "origin" TEXT NOT NULL DEFAULT 'manual',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoAiPrompt_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoAiVisibilityRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    "models" TEXT NOT NULL DEFAULT '[]',
    "promptCount" INTEGER NOT NULL DEFAULT 0,
    "promptsSnapshot" TEXT,
    "estimatedCostUsd" REAL NOT NULL DEFAULT 0,
    "costUsd" REAL NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'RUNNING',
    "error" TEXT,
    CONSTRAINT "SeoAiVisibilityRun_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoAiVisibilityResult" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "runId" TEXT NOT NULL,
    "promptId" TEXT,
    "promptText" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "cited" BOOLEAN NOT NULL DEFAULT false,
    "mentioned" BOOLEAN NOT NULL DEFAULT false,
    "sourceRank" INTEGER,
    "excerpt" TEXT,
    "sources" TEXT NOT NULL DEFAULT '[]',
    "competitors" TEXT NOT NULL DEFAULT '[]',
    "costUsd" REAL NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'OK',
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoAiVisibilityResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "SeoAiVisibilityRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoAiVisibilityResult_promptId_fkey" FOREIGN KEY ("promptId") REFERENCES "SeoAiPrompt" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoWordPressConnection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "credentialsEnc" TEXT NOT NULL,
    "defaultCategoryId" INTEGER,
    "lastTestAt" DATETIME,
    "lastTestOk" BOOLEAN,
    "lastTestMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoWordPressConnection_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "AuditStructuredIssue_auditId_severity_idx" ON "AuditStructuredIssue"("auditId", "severity");

-- CreateIndex
CREATE INDEX "AuditStructuredIssue_auditId_type_idx" ON "AuditStructuredIssue"("auditId", "type");

-- CreateIndex
CREATE INDEX "AuditStructuredIssue_pageId_idx" ON "AuditStructuredIssue"("pageId");

-- CreateIndex
CREATE INDEX "SeoBacklinkSnapshot_siteId_date_idx" ON "SeoBacklinkSnapshot"("siteId", "date");

-- CreateIndex
CREATE INDEX "SeoBacklink_snapshotId_sourceRank_idx" ON "SeoBacklink"("snapshotId", "sourceRank");

-- CreateIndex
CREATE INDEX "SeoReferringDomain_snapshotId_rank_idx" ON "SeoReferringDomain"("snapshotId", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "SeoReferringDomain_snapshotId_domain_key" ON "SeoReferringDomain"("snapshotId", "domain");

-- CreateIndex
CREATE INDEX "SeoAiPrompt_siteId_active_idx" ON "SeoAiPrompt"("siteId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "SeoAiPrompt_siteId_text_key" ON "SeoAiPrompt"("siteId", "text");

-- CreateIndex
CREATE INDEX "SeoAiVisibilityRun_siteId_startedAt_idx" ON "SeoAiVisibilityRun"("siteId", "startedAt");

-- CreateIndex
CREATE INDEX "SeoAiVisibilityRun_state_idx" ON "SeoAiVisibilityRun"("state");

-- CreateIndex
CREATE INDEX "SeoAiVisibilityResult_runId_idx" ON "SeoAiVisibilityResult"("runId");

-- CreateIndex
CREATE INDEX "SeoAiVisibilityResult_promptId_createdAt_idx" ON "SeoAiVisibilityResult"("promptId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoAiVisibilityResult_runId_promptId_model_key" ON "SeoAiVisibilityResult"("runId", "promptId", "model");

-- CreateIndex
CREATE UNIQUE INDEX "SeoWordPressConnection_siteId_key" ON "SeoWordPressConnection"("siteId");

