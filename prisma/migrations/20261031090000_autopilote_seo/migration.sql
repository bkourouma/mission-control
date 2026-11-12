-- Autopilote SEO (autonomie complète) : politique globale et par site, curseurs d'événements, suivi automatique de chaque
-- recommandation, journal des actions, état des lieux hebdomadaire.
-- Migration STRICTEMENT ADDITIVE : six nouvelles tables (CREATE TABLE) et leurs index, trois colonnes facultatives ou à valeur par défaut
-- sur des tables existantes (ClaudeRun.authMode, AlertSettings.alertAutopilot, AlertSettings.autopilotWeekly). Aucune ligne existante
-- n'est modifiée. La nouvelle valeur PR_REVIEW de l'énumération RunKind n'exige aucun SQL : SQLite stocke l'énumération en texte.

-- AlterTable
ALTER TABLE "ClaudeRun" ADD COLUMN "authMode" TEXT;

-- CreateTable
CREATE TABLE "AutopilotPolicy" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "mergeEnabled" BOOLEAN NOT NULL DEFAULT true,
    "autoApproveKinds" TEXT NOT NULL DEFAULT '["CODE","WORDPRESS_DRAFT","EXTERNAL_AUTO"]',
    "autoApproveSources" TEXT NOT NULL DEFAULT '["AUDIT","ALERT","IDEA","AGENT","SEARCH_CONSOLE","POSITIONS","SUPERVISOR"]',
    "autoApprovePriorities" TEXT NOT NULL DEFAULT '["HIGH","MEDIUM"]',
    "autoApproveEfforts" TEXT NOT NULL DEFAULT '["SMALL","MEDIUM"]',
    "maxApprovalsPerDay" INTEGER NOT NULL DEFAULT 5,
    "maxOpenPrs" INTEGER NOT NULL DEFAULT 5,
    "maxMergesPerDay" INTEGER NOT NULL DEFAULT 3,
    "siteMonthlyBudgetUsd" REAL NOT NULL DEFAULT 30,
    "monthlyBudgetUsd" REAL NOT NULL DEFAULT 150,
    "subscriptionMonthlyBudgetUsd" REAL NOT NULL DEFAULT 300,
    "authMode" TEXT NOT NULL DEFAULT 'API_THEN_SUBSCRIPTION',
    "apiUntil" TEXT NOT NULL DEFAULT '2026-11-16',
    "currentAuthMode" TEXT,
    "authSwitchedAt" DATETIME,
    "weeklyAnalysis" BOOLEAN NOT NULL DEFAULT true,
    "weeklyAnalysisIntervalDays" INTEGER NOT NULL DEFAULT 7,
    "protectedPaths" TEXT NOT NULL DEFAULT '[]',
    "deployTimeoutMinutes" INTEGER NOT NULL DEFAULT 30,
    "postDeploySettleSeconds" INTEGER NOT NULL DEFAULT 60,
    "eventMinIntervalMinutes" INTEGER NOT NULL DEFAULT 10,
    "updatedBy" TEXT,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "AutopilotSitePolicy" (
    "siteId" TEXT NOT NULL PRIMARY KEY,
    "enabled" BOOLEAN,
    "mergeEnabled" BOOLEAN,
    "autoApproveKinds" TEXT,
    "autoApproveSources" TEXT,
    "autoApprovePriorities" TEXT,
    "autoApproveEfforts" TEXT,
    "maxApprovalsPerDay" INTEGER,
    "maxOpenPrs" INTEGER,
    "maxMergesPerDay" INTEGER,
    "monthlyBudgetUsd" REAL,
    "weeklyAnalysis" BOOLEAN,
    "protectedPaths" TEXT,
    "editorialRulesPaths" TEXT,
    "keyPages" TEXT,
    "deployWorkflow" TEXT,
    "pausedAt" DATETIME,
    "pauseReason" TEXT,
    "updatedBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AutopilotSitePolicy_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AutopilotSiteState" (
    "siteId" TEXT NOT NULL PRIMARY KEY,
    "lastRankWeek" TEXT,
    "lastAuditId" TEXT,
    "lastGscDate" TEXT,
    "lastAgentRunId" TEXT,
    "lastCriticalAlertAt" DATETIME,
    "lastEventPassAt" DATETIME,
    "lastWeeklyReportWeek" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AutopilotSiteState_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AutopilotRecState" (
    "recommendationId" TEXT NOT NULL PRIMARY KEY,
    "approvedBy" TEXT,
    "approvalRule" TEXT,
    "verifyState" TEXT,
    "verifyVerdict" TEXT,
    "verifyReasons" TEXT,
    "verifyRunId" TEXT,
    "verifyAttempts" INTEGER NOT NULL DEFAULT 0,
    "verifyCostUsd" REAL,
    "verifiedHeadSha" TEXT,
    "verifiedAt" DATETIME,
    "baselineSnapshot" TEXT,
    "mergedBy" TEXT,
    "mergedAt" DATETIME,
    "mergeCommitSha" TEXT,
    "deployState" TEXT,
    "deployStartedAt" DATETIME,
    "deployFinishedAt" DATETIME,
    "deployRunUrl" TEXT,
    "postDeployState" TEXT,
    "postDeployResult" TEXT,
    "postDeployAt" DATETIME,
    "rollbackState" TEXT,
    "rollbackPrNumber" INTEGER,
    "rollbackPrUrl" TEXT,
    "rollbackAt" DATETIME,
    "attentionReason" TEXT,
    "attentionAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AutopilotRecState_recommendationId_fkey" FOREIGN KEY ("recommendationId") REFERENCES "SeoRecommendation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AutopilotEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "siteId" TEXT,
    "recommendationId" TEXT,
    "type" TEXT NOT NULL,
    "actor" TEXT NOT NULL DEFAULT 'AUTOPILOT',
    "rule" TEXT,
    "severity" TEXT NOT NULL DEFAULT 'INFO',
    "message" TEXT NOT NULL,
    "detail" TEXT,
    "costUsd" REAL,
    "prUrl" TEXT,
    CONSTRAINT "AutopilotEvent_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AutopilotEvent_recommendationId_fkey" FOREIGN KEY ("recommendationId") REFERENCES "SeoRecommendation" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AutopilotStatusReport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "weekKey" TEXT NOT NULL,
    "generatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "data" TEXT NOT NULL,
    "markdown" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "publishState" TEXT NOT NULL DEFAULT 'NONE',
    "publishPrUrl" TEXT,
    "publishError" TEXT,
    "publishedAt" DATETIME,
    CONSTRAINT "AutopilotStatusReport_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- AlterTable (valeurs par défaut : les lignes existantes prennent « true », aucune n'est réécrite)
ALTER TABLE "AlertSettings" ADD COLUMN "alertAutopilot" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "AlertSettings" ADD COLUMN "autopilotWeekly" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX "AutopilotRecState_attentionReason_attentionAt_idx" ON "AutopilotRecState"("attentionReason", "attentionAt");

-- CreateIndex
CREATE INDEX "AutopilotRecState_verifyState_idx" ON "AutopilotRecState"("verifyState");

-- CreateIndex
CREATE INDEX "AutopilotRecState_deployState_idx" ON "AutopilotRecState"("deployState");

-- CreateIndex
CREATE INDEX "AutopilotRecState_mergedAt_idx" ON "AutopilotRecState"("mergedAt");

-- CreateIndex
CREATE INDEX "AutopilotEvent_siteId_createdAt_idx" ON "AutopilotEvent"("siteId", "createdAt");

-- CreateIndex
CREATE INDEX "AutopilotEvent_recommendationId_createdAt_idx" ON "AutopilotEvent"("recommendationId", "createdAt");

-- CreateIndex
CREATE INDEX "AutopilotEvent_type_createdAt_idx" ON "AutopilotEvent"("type", "createdAt");

-- CreateIndex
CREATE INDEX "AutopilotEvent_createdAt_idx" ON "AutopilotEvent"("createdAt");

-- CreateIndex
CREATE INDEX "AutopilotStatusReport_siteId_generatedAt_idx" ON "AutopilotStatusReport"("siteId", "generatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AutopilotStatusReport_siteId_weekKey_key" ON "AutopilotStatusReport"("siteId", "weekKey");

