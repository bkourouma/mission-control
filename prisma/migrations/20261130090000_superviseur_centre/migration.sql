-- CreateTable
CREATE TABLE "SeoCentreRegle" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "actionId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "intervalHours" INTEGER NOT NULL,
    "maxCostUsd" REAL,
    "autoRetry" BOOLEAN NOT NULL DEFAULT true,
    "maxRetries" INTEGER NOT NULL DEFAULT 2,
    "nextRunAt" DATETIME,
    "lastRunAt" DATETIME,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SeoCentreExecution" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "actionId" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'EN_FILE',
    "refId" TEXT,
    "costUsd" REAL,
    "message" TEXT,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    CONSTRAINT "SeoCentreExecution_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "SeoCentreRegle_active_nextRunAt_idx" ON "SeoCentreRegle"("active", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoCentreRegle_siteId_actionId_key" ON "SeoCentreRegle"("siteId", "actionId");

-- CreateIndex
CREATE INDEX "SeoCentreExecution_siteId_actionId_startedAt_idx" ON "SeoCentreExecution"("siteId", "actionId", "startedAt");

-- CreateIndex
CREATE INDEX "SeoCentreExecution_status_startedAt_idx" ON "SeoCentreExecution"("status", "startedAt");
