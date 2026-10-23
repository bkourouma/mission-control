-- Alertes SEO (F8), plan d'actions (F9) et rapports (F10).
-- Migration ADDITIVE : 9 CREATE TABLE, leurs CREATE INDEX, et une seule colonne ajoutée à une table existante
-- (AlertSettings.alertSeo, avec une valeur par défaut : les lignes existantes prennent « true », aucune n'est réécrite).
-- Prisma proposait de reconstruire AlertSettings (DROP + RENAME) ; l'ALTER TABLE ... ADD COLUMN ci-dessous donne le même schéma
-- sans toucher aux données (« prisma migrate diff --exit-code » ne voit aucune dérive).
-- Suppression d'un site : alertes, règles, réglages, sondes, idées, tâches, rapports et rapports produits partent avec lui (Cascade).
-- Suppression d'un compte e-mail : le rapport reste, son compte d'envoi est remis à null (SetNull).
-- Suppression d'une règle personnalisée : ses alertes restent, leur ruleId est remis à null (SetNull).
-- CreateTable
CREATE TABLE "SeoAlert" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '{}',
    "severity" TEXT NOT NULL DEFAULT 'warning',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "firstSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" DATETIME,
    "notifiedAt" DATETIME,
    "autoResolved" BOOLEAN NOT NULL DEFAULT false,
    "ruleId" TEXT,
    CONSTRAINT "SeoAlert_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoAlert_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "SeoAlertRule" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoAlertRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "keywordId" TEXT,
    "tag" TEXT,
    "condition" TEXT NOT NULL,
    "threshold" INTEGER NOT NULL,
    "device" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoAlertRule_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoSiteAlertSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "pageError" BOOLEAN NOT NULL DEFAULT true,
    "positionDrop" BOOLEAN NOT NULL DEFAULT true,
    "leaveTop10" BOOLEAN NOT NULL DEFAULT true,
    "newKeywords" BOOLEAN NOT NULL DEFAULT true,
    "trafficDrop" BOOLEAN NOT NULL DEFAULT true,
    "newBlockingIssue" BOOLEAN NOT NULL DEFAULT true,
    "competitorAhead" BOOLEAN NOT NULL DEFAULT true,
    "weeklyDigest" BOOLEAN NOT NULL DEFAULT true,
    "taskReminders" BOOLEAN NOT NULL DEFAULT true,
    "positionDropPlaces" INTEGER NOT NULL DEFAULT 5,
    "trafficDropPct" INTEGER NOT NULL DEFAULT 30,
    "trafficMinClicks" INTEGER NOT NULL DEFAULT 20,
    "newKeywordMinImpressions" INTEGER NOT NULL DEFAULT 10,
    "priorityTag" TEXT NOT NULL DEFAULT 'prioritaire',
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoSiteAlertSettings_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoPageProbe" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "lastStatus" INTEGER,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "lastCheckedAt" DATETIME,
    "lastError" TEXT,
    CONSTRAINT "SeoPageProbe_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoIdea" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "page" TEXT,
    "keyword" TEXT,
    "title" TEXT NOT NULL,
    "rationale" TEXT NOT NULL DEFAULT '{}',
    "priority" TEXT NOT NULL DEFAULT 'medium',
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoIdea_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoTask" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "type" TEXT NOT NULL DEFAULT 'other',
    "assignee" TEXT,
    "dueDate" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "completedAt" DATETIME,
    "sourceKind" TEXT NOT NULL DEFAULT 'manual',
    "sourceId" TEXT,
    "page" TEXT,
    "keyword" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoTask_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoReport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "template" TEXT NOT NULL DEFAULT 'custom',
    "blocks" TEXT NOT NULL DEFAULT '[]',
    "schedule" TEXT NOT NULL DEFAULT 'none',
    "recipients" TEXT NOT NULL DEFAULT '[]',
    "senderAccountId" TEXT,
    "autoSend" BOOLEAN NOT NULL DEFAULT true,
    "periodPreset" TEXT NOT NULL DEFAULT 'last_month',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoReport_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoReport_senderAccountId_fkey" FOREIGN KEY ("senderAccountId") REFERENCES "Account" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoReportRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reportId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "periodStart" TEXT NOT NULL,
    "periodEnd" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "summary" TEXT,
    "summaryEditedAt" DATETIME,
    "pdfPath" TEXT,
    "pdfBytes" INTEGER,
    "error" TEXT,
    "sentAt" DATETIME,
    "dedupKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoReportRun_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "SeoReport" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoReportRun_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoBranding" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "name" TEXT NOT NULL DEFAULT '',
    "logoMime" TEXT,
    "logoData" TEXT,
    "primaryColor" TEXT NOT NULL DEFAULT '#1d4ed8',
    "accentColor" TEXT NOT NULL DEFAULT '#f59e0b',
    "updatedAt" DATETIME NOT NULL
);

-- AlterTable
ALTER TABLE "AlertSettings" ADD COLUMN "alertSeo" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE UNIQUE INDEX "SeoAlert_dedupKey_key" ON "SeoAlert"("dedupKey");

-- CreateIndex
CREATE INDEX "SeoAlert_siteId_status_idx" ON "SeoAlert"("siteId", "status");

-- CreateIndex
CREATE INDEX "SeoAlert_siteId_kind_idx" ON "SeoAlert"("siteId", "kind");

-- CreateIndex
CREATE INDEX "SeoAlert_ruleId_idx" ON "SeoAlert"("ruleId");

-- CreateIndex
CREATE INDEX "SeoAlertRule_siteId_idx" ON "SeoAlertRule"("siteId");

-- CreateIndex
CREATE UNIQUE INDEX "SeoSiteAlertSettings_siteId_key" ON "SeoSiteAlertSettings"("siteId");

-- CreateIndex
CREATE UNIQUE INDEX "SeoPageProbe_siteId_url_key" ON "SeoPageProbe"("siteId", "url");

-- CreateIndex
CREATE UNIQUE INDEX "SeoIdea_dedupKey_key" ON "SeoIdea"("dedupKey");

-- CreateIndex
CREATE INDEX "SeoIdea_siteId_status_idx" ON "SeoIdea"("siteId", "status");

-- CreateIndex
CREATE INDEX "SeoIdea_siteId_type_idx" ON "SeoIdea"("siteId", "type");

-- CreateIndex
CREATE INDEX "SeoTask_siteId_status_idx" ON "SeoTask"("siteId", "status");

-- CreateIndex
CREATE INDEX "SeoTask_siteId_completedAt_idx" ON "SeoTask"("siteId", "completedAt");

-- CreateIndex
CREATE INDEX "SeoReport_siteId_idx" ON "SeoReport"("siteId");

-- CreateIndex
CREATE INDEX "SeoReport_schedule_idx" ON "SeoReport"("schedule");

-- CreateIndex
CREATE INDEX "SeoReport_senderAccountId_idx" ON "SeoReport"("senderAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "SeoReportRun_dedupKey_key" ON "SeoReportRun"("dedupKey");

-- CreateIndex
CREATE INDEX "SeoReportRun_reportId_createdAt_idx" ON "SeoReportRun"("reportId", "createdAt");

-- CreateIndex
CREATE INDEX "SeoReportRun_siteId_createdAt_idx" ON "SeoReportRun"("siteId", "createdAt");

