-- AlterTable
ALTER TABLE "ProjectRepo" ADD COLUMN "siteId" TEXT;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ClaudeRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL DEFAULT 'ISSUE',
    "projectId" TEXT,
    "repo" TEXT,
    "siteId" TEXT,
    "siteDomain" TEXT,
    "dossier" TEXT,
    "report" TEXT,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "issueNumber" INTEGER,
    "issueUrl" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "stopRequested" BOOLEAN NOT NULL DEFAULT false,
    "branch" TEXT,
    "prUrl" TEXT,
    "summary" TEXT,
    "error" TEXT,
    "costUsd" REAL,
    "turns" INTEGER,
    "model" TEXT,
    "eventCount" INTEGER NOT NULL DEFAULT 0,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ClaudeRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ClaudeRun" ("body", "branch", "costUsd", "createdAt", "error", "eventCount", "finishedAt", "id", "issueNumber", "issueUrl", "model", "prUrl", "projectId", "repo", "startedAt", "status", "stopRequested", "summary", "title", "turns", "updatedAt") SELECT "body", "branch", "costUsd", "createdAt", "error", "eventCount", "finishedAt", "id", "issueNumber", "issueUrl", "model", "prUrl", "projectId", "repo", "startedAt", "status", "stopRequested", "summary", "title", "turns", "updatedAt" FROM "ClaudeRun";
DROP TABLE "ClaudeRun";
ALTER TABLE "new_ClaudeRun" RENAME TO "ClaudeRun";
CREATE INDEX "ClaudeRun_projectId_createdAt_idx" ON "ClaudeRun"("projectId", "createdAt");
CREATE INDEX "ClaudeRun_siteId_createdAt_idx" ON "ClaudeRun"("siteId", "createdAt");
CREATE INDEX "ClaudeRun_status_createdAt_idx" ON "ClaudeRun"("status", "createdAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "ProjectRepo_siteId_key" ON "ProjectRepo"("siteId");

