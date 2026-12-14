-- CreateTable
CREATE TABLE "RankedPageChange" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "motCleId" TEXT NOT NULL,
    "appareil" TEXT NOT NULL,
    "codeLieu" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "pageAvant" TEXT NOT NULL,
    "pageApres" TEXT NOT NULL,
    "positionAvant" INTEGER,
    "positionApres" INTEGER,
    "detecteLe" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RankedPageChange_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RankedPageChange_motCleId_fkey" FOREIGN KEY ("motCleId") REFERENCES "SeoKeyword" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "RankedPageChange_siteId_date_idx" ON "RankedPageChange"("siteId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "RankedPageChange_motCleId_appareil_codeLieu_date_key" ON "RankedPageChange"("motCleId", "appareil", "codeLieu", "date");
