-- CreateTable
CREATE TABLE "ClaudeSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "projectId" TEXT,
    "repo" TEXT,
    "title" TEXT NOT NULL,
    "branch" TEXT,
    "cwd" TEXT,
    "host" TEXT,
    "entrypoint" TEXT,
    "model" TEXT,
    "live" BOOLEAN NOT NULL DEFAULT false,
    "cursor" INTEGER NOT NULL DEFAULT 0,
    "eventCount" INTEGER NOT NULL DEFAULT 0,
    "lastText" TEXT,
    "startedAt" DATETIME,
    "lastSeenAt" DATETIME,
    "prNumber" INTEGER,
    "prState" TEXT,
    "prUrl" TEXT,
    "sessionUrl" TEXT,
    "lastActivityAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ClaudeSession_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ClaudeSessionEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "tool" TEXT,
    "toolUseId" TEXT,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "isError" BOOLEAN NOT NULL DEFAULT false,
    "at" DATETIME NOT NULL,
    CONSTRAINT "ClaudeSessionEvent_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClaudeSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ClaudeSession_source_lastActivityAt_idx" ON "ClaudeSession"("source", "lastActivityAt");

-- CreateIndex
CREATE INDEX "ClaudeSession_projectId_idx" ON "ClaudeSession"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ClaudeSession_source_externalId_key" ON "ClaudeSession"("source", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "ClaudeSessionEvent_sessionId_seq_key" ON "ClaudeSessionEvent"("sessionId", "seq");

