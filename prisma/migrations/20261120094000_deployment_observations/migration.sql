CREATE TABLE "SeoDeploymentObservation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "siteId" TEXT NOT NULL,
  "repo" TEXT NOT NULL,
  "commitSha" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "runUrl" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'WAITING',
  "baseline" TEXT,
  "report" TEXT,
  "checkedAt" DATETIME,
  "nextCheckAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "leaseToken" TEXT,
  "leaseUntil" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "SeoDeploymentObservation_siteId_runId_key" ON "SeoDeploymentObservation"("siteId","runId");
CREATE INDEX "SeoDeploymentObservation_state_nextCheckAt_idx" ON "SeoDeploymentObservation"("state","nextCheckAt");