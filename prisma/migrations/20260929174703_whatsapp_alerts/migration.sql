-- CreateTable
CREATE TABLE "AlertSettings" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "recipient" TEXT,
    "enabledSince" DATETIME,
    "alertEmail" BOOLEAN NOT NULL DEFAULT true,
    "emailMinPriority" TEXT NOT NULL DEFAULT 'URGENT',
    "alertBlocked" BOOLEAN NOT NULL DEFAULT true,
    "alertOverdue" BOOLEAN NOT NULL DEFAULT true,
    "alertTaskError" BOOLEAN NOT NULL DEFAULT true,
    "alertVpsOffline" BOOLEAN NOT NULL DEFAULT true,
    "quietEnabled" BOOLEAN NOT NULL DEFAULT true,
    "quietStart" TEXT NOT NULL DEFAULT '22:00',
    "quietEnd" TEXT NOT NULL DEFAULT '07:00',
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "AlertLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dedupKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "AlertLog_dedupKey_key" ON "AlertLog"("dedupKey");

-- CreateIndex
CREATE INDEX "AlertLog_createdAt_idx" ON "AlertLog"("createdAt");

-- CreateIndex
CREATE INDEX "AlertLog_status_updatedAt_idx" ON "AlertLog"("status", "updatedAt");
