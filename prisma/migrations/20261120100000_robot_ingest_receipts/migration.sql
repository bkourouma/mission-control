CREATE TABLE "SeoCollectionRobotReceipt" (
 "id" TEXT NOT NULL PRIMARY KEY, "siteId" TEXT NOT NULL, "batchId" TEXT NOT NULL,
 "accepted" INTEGER NOT NULL, "rejected" INTEGER NOT NULL,
 "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SeoCollectionRobotReceipt_siteId_batchId_key" ON "SeoCollectionRobotReceipt"("siteId","batchId");
CREATE INDEX "SeoCollectionRobotReceipt_receivedAt_idx" ON "SeoCollectionRobotReceipt"("receivedAt");
