CREATE TABLE "SeoEvidence" (
 "id" TEXT NOT NULL PRIMARY KEY, "recommendationId" TEXT NOT NULL, "siteId" TEXT NOT NULL,
 "fingerprint" TEXT NOT NULL, "source" TEXT NOT NULL, "observedAt" DATETIME NOT NULL,
 "expiresAt" DATETIME NOT NULL, "capturedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "sourceRef" TEXT, "facts" TEXT NOT NULL, "hypothesis" TEXT NOT NULL, "confidence" REAL NOT NULL,
 "risk" TEXT NOT NULL, "expectedImpact" TEXT NOT NULL, "successCriterion" TEXT NOT NULL,
 "eligible" BOOLEAN NOT NULL, "blockers" TEXT NOT NULL
);
CREATE UNIQUE INDEX "SeoEvidence_recommendationId_fingerprint_key" ON "SeoEvidence"("recommendationId","fingerprint");
CREATE INDEX "SeoEvidence_siteId_capturedAt_idx" ON "SeoEvidence"("siteId","capturedAt");
CREATE INDEX "SeoEvidence_recommendationId_capturedAt_idx" ON "SeoEvidence"("recommendationId","capturedAt");
CREATE TABLE "SeoOutcome" (
 "id" TEXT NOT NULL PRIMARY KEY, "recommendationId" TEXT NOT NULL, "siteId" TEXT NOT NULL,
 "horizonDays" INTEGER NOT NULL, "state" TEXT NOT NULL DEFAULT 'WAITING', "baselineAt" DATETIME NOT NULL,
 "appliedAt" DATETIME, "dueAt" DATETIME, "measuredAt" DATETIME, "leaseUntil" DATETIME,
 "snapshot" TEXT NOT NULL, "assessment" TEXT, "costUsd" REAL,
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SeoOutcome_recommendationId_horizonDays_key" ON "SeoOutcome"("recommendationId","horizonDays");
CREATE INDEX "SeoOutcome_state_dueAt_idx" ON "SeoOutcome"("state","dueAt");
CREATE INDEX "SeoOutcome_siteId_createdAt_idx" ON "SeoOutcome"("siteId","createdAt");
CREATE TABLE "SeoBusinessGoal" (
 "id" TEXT NOT NULL PRIMARY KEY, "siteId" TEXT NOT NULL, "name" TEXT NOT NULL, "metric" TEXT NOT NULL,
 "targetValue" REAL, "currency" TEXT, "country" TEXT, "language" TEXT, "device" TEXT, "pagePath" TEXT,
 "valuePerResult" REAL, "enabled" BOOLEAN NOT NULL DEFAULT true,
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL
);
CREATE INDEX "SeoBusinessGoal_siteId_enabled_idx" ON "SeoBusinessGoal"("siteId","enabled");