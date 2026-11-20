CREATE TABLE "SeoSiteReadiness" (
 "siteId" TEXT NOT NULL PRIMARY KEY, "checkedAt" DATETIME NOT NULL, "repository" TEXT, "headSha" TEXT,
 "technology" TEXT NOT NULL, "languages" TEXT NOT NULL DEFAULT '[]', "connections" TEXT NOT NULL DEFAULT '{}',
 "scripts" TEXT NOT NULL DEFAULT '{}', "workflows" TEXT NOT NULL DEFAULT '[]', "blockers" TEXT NOT NULL DEFAULT '[]',
 "chainVerifiedAt" DATETIME, "chainSha" TEXT
);
CREATE TABLE "SeoCapability" (
 "id" TEXT NOT NULL PRIMARY KEY, "siteId" TEXT NOT NULL, "capability" TEXT NOT NULL,
 "enabled" BOOLEAN NOT NULL DEFAULT false, "maxFiles" INTEGER NOT NULL DEFAULT 5,
 "maxChangedLines" INTEGER NOT NULL DEFAULT 150, "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "SeoCapability_siteId_capability_key" ON "SeoCapability"("siteId", "capability");
CREATE TABLE "SeoBusinessFact" (
 "id" TEXT NOT NULL PRIMARY KEY, "siteId" TEXT NOT NULL, "kind" TEXT NOT NULL, "statement" TEXT NOT NULL,
 "source" TEXT NOT NULL, "validatedAt" DATETIME, "reviewAt" DATETIME NOT NULL, "updatedAt" DATETIME NOT NULL
);
CREATE INDEX "SeoBusinessFact_siteId_reviewAt_idx" ON "SeoBusinessFact"("siteId", "reviewAt");
CREATE TABLE "SeoPublication" (
 "id" TEXT NOT NULL PRIMARY KEY, "siteId" TEXT NOT NULL, "documentId" TEXT NOT NULL,
 "postId" INTEGER NOT NULL, "contentHash" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'PREPARED',
 "previousStatus" TEXT NOT NULL DEFAULT 'draft', "publishedAt" DATETIME, "verifiedAt" DATETIME,
 "error" TEXT, "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "SeoPublication_documentId_key" ON "SeoPublication"("documentId");
CREATE INDEX "SeoPublication_siteId_status_idx" ON "SeoPublication"("siteId", "status");
