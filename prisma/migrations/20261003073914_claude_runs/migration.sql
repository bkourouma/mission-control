-- CreateTable
CREATE TABLE "ClaudeRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "repo" TEXT NOT NULL,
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

-- CreateTable
CREATE TABLE "ClaudeRunEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "runId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "tool" TEXT,
    "toolUseId" TEXT,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "isError" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClaudeRunEvent_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ClaudeRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ClaudeRun_projectId_createdAt_idx" ON "ClaudeRun"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "ClaudeRun_status_createdAt_idx" ON "ClaudeRun"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClaudeRunEvent_runId_seq_key" ON "ClaudeRunEvent"("runId", "seq");
