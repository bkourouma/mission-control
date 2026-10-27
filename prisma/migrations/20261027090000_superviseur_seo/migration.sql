-- Superviseur SEO : boîte de réception unique des recommandations, journal des exécutions et des passages.
-- Migration ADDITIVE : trois nouvelles tables, cinq colonnes facultatives ajoutées à ProjectRepo (intégration et prévisualisation).
-- Aucune ligne existante n'est modifiée.

-- AlterTable
ALTER TABLE "ProjectRepo" ADD COLUMN "buildCommand" TEXT;
ALTER TABLE "ProjectRepo" ADD COLUMN "installCommand" TEXT;
ALTER TABLE "ProjectRepo" ADD COLUMN "integrationBranch" TEXT;
ALTER TABLE "ProjectRepo" ADD COLUMN "previewPort" INTEGER;
ALTER TABLE "ProjectRepo" ADD COLUMN "startCommand" TEXT;

-- CreateTable
CREATE TABLE "SeoRecommendation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceRef" TEXT,
    "fingerprint" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "rationale" TEXT NOT NULL DEFAULT '',
    "pageUrl" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "effort" TEXT NOT NULL DEFAULT 'MEDIUM',
    "kind" TEXT NOT NULL DEFAULT 'CODE',
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "claudeRunId" TEXT,
    "prUrl" TEXT,
    "prNumber" INTEGER,
    "prState" TEXT,
    "ciState" TEXT,
    "integrationState" TEXT,
    "previewUrl" TEXT,
    "integrationBranch" TEXT,
    "lastError" TEXT,
    "dismissReason" TEXT,
    "seenCount" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoRecommendation_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoRecommendation_claudeRunId_fkey" FOREIGN KEY ("claudeRunId") REFERENCES "ClaudeRun" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoActionRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "recommendationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    "log" TEXT NOT NULL DEFAULT '',
    "costUsd" REAL,
    CONSTRAINT "SeoActionRun_recommendationId_fkey" FOREIGN KEY ("recommendationId") REFERENCES "SeoRecommendation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoSupervisorPass" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    "sitesChecked" INTEGER NOT NULL DEFAULT 0,
    "newRecommendations" INTEGER NOT NULL DEFAULT 0,
    "updatedRecommendations" INTEGER NOT NULL DEFAULT 0,
    "errors" TEXT NOT NULL DEFAULT '',
    "trigger" TEXT NOT NULL DEFAULT 'AUTO'
);

-- CreateIndex
CREATE INDEX "SeoRecommendation_siteId_status_idx" ON "SeoRecommendation"("siteId", "status");

-- CreateIndex
CREATE INDEX "SeoRecommendation_status_priority_idx" ON "SeoRecommendation"("status", "priority");

-- CreateIndex
CREATE INDEX "SeoRecommendation_claudeRunId_idx" ON "SeoRecommendation"("claudeRunId");

-- CreateIndex
CREATE UNIQUE INDEX "SeoRecommendation_siteId_fingerprint_key" ON "SeoRecommendation"("siteId", "fingerprint");

-- CreateIndex
CREATE INDEX "SeoActionRun_recommendationId_startedAt_idx" ON "SeoActionRun"("recommendationId", "startedAt");

-- CreateIndex
CREATE INDEX "SeoActionRun_status_idx" ON "SeoActionRun"("status");

-- CreateIndex
CREATE INDEX "SeoSupervisorPass_startedAt_idx" ON "SeoSupervisorPass"("startedAt");
