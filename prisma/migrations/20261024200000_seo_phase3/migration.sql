-- Phase 3 SEO : originalité des pages publiées d'un site.
-- Migration ADDITIVE : deux nouvelles tables et leurs deux index. Aucune table existante n'est modifiée, aucune donnée touchée.

-- CreateTable
CREATE TABLE "SeoPageOriginalityScan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "pagesPlanned" INTEGER NOT NULL DEFAULT 0,
    "pagesRead" INTEGER NOT NULL DEFAULT 0,
    "pagesScored" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    CONSTRAINT "SeoPageOriginalityScan_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoPageOriginality" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT,
    "wordCount" INTEGER NOT NULL DEFAULT 0,
    "score" INTEGER,
    "level" TEXT,
    "contentHash" TEXT,
    "duplicates" TEXT NOT NULL DEFAULT '[]',
    "readError" TEXT,
    CONSTRAINT "SeoPageOriginality_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "SeoPageOriginalityScan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "SeoPageOriginalityScan_siteId_startedAt_idx" ON "SeoPageOriginalityScan"("siteId", "startedAt");

-- CreateIndex
CREATE INDEX "SeoPageOriginality_scanId_score_idx" ON "SeoPageOriginality"("scanId", "score");
