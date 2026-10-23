-- AlterTable
ALTER TABLE "ClaudeRun" ADD COLUMN "auto" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ClaudeRun" ADD COLUMN "autoDelegatedAt" DATETIME;
ALTER TABLE "ClaudeRun" ADD COLUMN "auditId" TEXT;

-- CreateTable
CREATE TABLE "SeoAutopilot" (
    "siteId" TEXT NOT NULL PRIMARY KEY,
    "siteDomain" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "intervalDays" INTEGER NOT NULL DEFAULT 3,
    "maxPerAnalysis" INTEGER NOT NULL DEFAULT 3,
    "maxOpenPrs" INTEGER NOT NULL DEFAULT 5,
    "monthlyBudgetUsd" REAL NOT NULL DEFAULT 15,
    "lastRunAt" DATETIME,
    "lastNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
