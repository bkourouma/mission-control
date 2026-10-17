-- CreateTable
CREATE TABLE "SeoKeyword" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "siteDomain" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "reason" TEXT,
    "page" TEXT,
    "auditId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SerpCheck" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "keywordId" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "ownPosition" INTEGER,
    "ownUrl" TEXT,
    "results" TEXT NOT NULL,
    "checkedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SerpCheck_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "SeoKeyword" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "SeoKeyword_siteId_status_idx" ON "SeoKeyword"("siteId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SeoKeyword_siteId_query_key" ON "SeoKeyword"("siteId", "query");

-- CreateIndex
CREATE INDEX "SerpCheck_keywordId_checkedAt_idx" ON "SerpCheck"("keywordId", "checkedAt");
