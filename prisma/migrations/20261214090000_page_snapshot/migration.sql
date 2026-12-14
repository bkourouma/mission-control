-- AlterTable
ALTER TABLE "SeoChartAnnotation" ADD COLUMN "detail" TEXT;
ALTER TABLE "SeoChartAnnotation" ADD COLUMN "ref" TEXT;

-- CreateTable
CREATE TABLE "PageSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "takenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "status" INTEGER,
    "title" TEXT,
    "metaDescription" TEXT,
    "h1" TEXT,
    "wordCount" INTEGER,
    "text" TEXT NOT NULL,
    CONSTRAINT "PageSnapshot_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "PageSnapshot_siteId_url_takenAt_idx" ON "PageSnapshot"("siteId", "url", "takenAt");

-- CreateIndex
CREATE INDEX "PageSnapshot_takenAt_idx" ON "PageSnapshot"("takenAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoChartAnnotation_siteId_ref_key" ON "SeoChartAnnotation"("siteId", "ref");
