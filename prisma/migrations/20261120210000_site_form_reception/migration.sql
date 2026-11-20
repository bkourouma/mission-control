CREATE TABLE "SiteFormSource" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "testTokenHash" TEXT,
    "testEnabledUntil" DATETIME,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SiteFormSource_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "SiteFormRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceId" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "locale" TEXT NOT NULL,
    "lead" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "submittedAt" DATETIME NOT NULL,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "workflowId" TEXT NOT NULL,
    "workflowExecutionId" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SiteFormRequest_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "SiteFormSource" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "SiteFormSource_siteId_key" ON "SiteFormSource"("siteId");
CREATE UNIQUE INDEX "SiteFormSource_sourceKey_key" ON "SiteFormSource"("sourceKey");
CREATE UNIQUE INDEX "SiteFormRequest_sourceId_submissionId_isTest_key" ON "SiteFormRequest"("sourceId", "submissionId", "isTest");
CREATE INDEX "SiteFormRequest_isTest_status_receivedAt_idx" ON "SiteFormRequest"("isTest", "status", "receivedAt");
CREATE INDEX "SiteFormRequest_sourceId_receivedAt_idx" ON "SiteFormRequest"("sourceId", "receivedAt");
