-- Score d'originalité des textes de rédaction.
-- Migration ADDITIVE : une seule nouvelle table et son index. Aucune table existante n'est modifiée, aucune donnée touchée.

-- CreateTable
CREATE TABLE "SeoOriginalityRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "documentId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "level" TEXT NOT NULL,
    "costUsd" REAL NOT NULL DEFAULT 0,
    "fromCache" BOOLEAN NOT NULL DEFAULT false,
    "report" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoOriginalityRun_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "SeoWritingDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "SeoOriginalityRun_documentId_createdAt_idx" ON "SeoOriginalityRun"("documentId", "createdAt");
