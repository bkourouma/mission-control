CREATE TABLE "SeoCollectionJob" (
 "id" TEXT NOT NULL PRIMARY KEY, "siteId" TEXT NOT NULL, "kind" TEXT NOT NULL,
 "activeKey" TEXT, "payload" TEXT NOT NULL DEFAULT '{}', "result" TEXT,
 "status" TEXT NOT NULL DEFAULT 'QUEUED', "stage" TEXT NOT NULL DEFAULT 'REQUESTED',
 "attempts" INTEGER NOT NULL DEFAULT 0, "maxAttempts" INTEGER NOT NULL DEFAULT 3,
 "availableAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "leaseToken" TEXT,
 "leaseUntil" DATETIME, "heartbeatAt" DATETIME, "reservationUsd" REAL NOT NULL DEFAULT 0,
 "budgetPool" TEXT, "budgetMonth" TEXT, "actionRunId" TEXT, "recommendationId" TEXT,
 "error" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" DATETIME NOT NULL, "finishedAt" DATETIME
);
CREATE UNIQUE INDEX "SeoCollectionJob_activeKey_key" ON "SeoCollectionJob"("activeKey");
CREATE INDEX "SeoCollectionJob_status_availableAt_idx" ON "SeoCollectionJob"("status","availableAt");
CREATE INDEX "SeoCollectionJob_siteId_kind_createdAt_idx" ON "SeoCollectionJob"("siteId","kind","createdAt");
CREATE INDEX "SeoCollectionJob_budgetPool_budgetMonth_status_idx" ON "SeoCollectionJob"("budgetPool","budgetMonth","status");
CREATE TABLE "SeoCollectionSchedule" (
 "id" TEXT NOT NULL PRIMARY KEY, "siteId" TEXT NOT NULL, "kind" TEXT NOT NULL,
 "enabled" BOOLEAN NOT NULL DEFAULT false, "intervalHours" INTEGER NOT NULL DEFAULT 168,
 "maxCostUsd" REAL NOT NULL DEFAULT 0, "nextRunAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "payload" TEXT NOT NULL DEFAULT '{}', "lastJobId" TEXT, "lastError" TEXT, "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "SeoCollectionSchedule_siteId_kind_key" ON "SeoCollectionSchedule"("siteId","kind");
CREATE INDEX "SeoCollectionSchedule_enabled_nextRunAt_idx" ON "SeoCollectionSchedule"("enabled","nextRunAt");
CREATE TABLE "SeoCollectionRobotDay" (
 "id" TEXT NOT NULL PRIMARY KEY, "siteId" TEXT NOT NULL, "day" TEXT NOT NULL,
 "path" TEXT NOT NULL, "bot" TEXT NOT NULL, "status" INTEGER NOT NULL,
 "count" INTEGER NOT NULL DEFAULT 1, "lastAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "SeoCollectionRobotDay_siteId_day_path_bot_status_key" ON "SeoCollectionRobotDay"("siteId","day","path","bot","status");
CREATE INDEX "SeoCollectionRobotDay_siteId_day_idx" ON "SeoCollectionRobotDay"("siteId","day");