-- AlterTable
ALTER TABLE "SeoAiSettings" ADD COLUMN "chatMonthlyCapUsd" REAL;

-- CreateTable
CREATE TABLE "SeoChatConversation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL DEFAULT 'Nouvelle discussion',
    "siteId" TEXT,
    "archivedAt" DATETIME,
    "lastMessageAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoChatConversation_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoChatMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'TERMINE',
    "model" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" REAL NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    CONSTRAINT "SeoChatMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SeoChatConversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoChatToolCall" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "messageId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL DEFAULT 0,
    "toolName" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "inputsJson" TEXT NOT NULL DEFAULT '{}',
    "summary" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL,
    "resultJson" TEXT,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "estimatedCostUsd" REAL,
    "confirmedCostCapUsd" REAL,
    "actualCostUsd" REAL,
    "siteId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" DATETIME,
    "finishedAt" DATETIME,
    CONSTRAINT "SeoChatToolCall_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "SeoChatMessage" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoChatToolCall_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SeoChatConversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "SeoChatConversation_archivedAt_lastMessageAt_idx" ON "SeoChatConversation"("archivedAt", "lastMessageAt");

-- CreateIndex
CREATE INDEX "SeoChatConversation_siteId_idx" ON "SeoChatConversation"("siteId");

-- CreateIndex
CREATE INDEX "SeoChatMessage_conversationId_createdAt_id_idx" ON "SeoChatMessage"("conversationId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "SeoChatToolCall_conversationId_createdAt_idx" ON "SeoChatToolCall"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "SeoChatToolCall_status_createdAt_idx" ON "SeoChatToolCall"("status", "createdAt");

-- CreateIndex
CREATE INDEX "SeoChatToolCall_siteId_createdAt_idx" ON "SeoChatToolCall"("siteId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoChatToolCall_messageId_callId_key" ON "SeoChatToolCall"("messageId", "callId");

