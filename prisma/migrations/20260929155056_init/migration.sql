-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "label" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#6366f1',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "settings" JSONB NOT NULL,
    "credentialsEnc" TEXT NOT NULL,
    "syncCursor" TEXT,
    "lastSyncAt" DATETIME,
    "lastAttemptAt" DATETIME,
    "lastError" TEXT,
    "failCount" INTEGER NOT NULL DEFAULT 0,
    "syncLeaseUntil" DATETIME,
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Email" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "remoteId" TEXT NOT NULL,
    "folder" TEXT NOT NULL DEFAULT 'INBOX',
    "threadId" TEXT,
    "messageId" TEXT,
    "fromName" TEXT,
    "fromAddress" TEXT NOT NULL,
    "toAddresses" JSONB,
    "subject" TEXT NOT NULL,
    "snippet" TEXT NOT NULL DEFAULT '',
    "summary" TEXT NOT NULL DEFAULT '',
    "bodyText" TEXT,
    "hasAttachments" BOOLEAN NOT NULL DEFAULT false,
    "labels" JSONB,
    "receivedAt" DATETIME NOT NULL,
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "isStarred" BOOLEAN NOT NULL DEFAULT false,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "urgencyScore" INTEGER NOT NULL DEFAULT 0,
    "urgencyReasons" JSONB,
    "workflow" TEXT NOT NULL DEFAULT 'NONE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Email_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "OpenClawTask" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "externalId" TEXT,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'task',
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "message" TEXT,
    "logTail" TEXT,
    "exitCode" INTEGER,
    "durationMs" INTEGER,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SystemHeartbeat" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL DEFAULT 'openclaw',
    "status" TEXT NOT NULL DEFAULT 'ONLINE',
    "cpuPercent" REAL,
    "memPercent" REAL,
    "diskPercent" REAL,
    "message" TEXT,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "WhatsAppMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "externalId" TEXT,
    "direction" TEXT NOT NULL DEFAULT 'INBOUND',
    "contact" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "isAlert" BOOLEAN NOT NULL DEFAULT false,
    "handled" BOOLEAN NOT NULL DEFAULT false,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "color" TEXT NOT NULL DEFAULT '#22c55e',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Milestone" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "blocker" TEXT,
    "dueDate" DATETIME,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "Milestone_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Account_provider_email_key" ON "Account"("provider", "email");

-- CreateIndex
CREATE INDEX "Email_receivedAt_idx" ON "Email"("receivedAt");

-- CreateIndex
CREATE INDEX "Email_accountId_isRead_isArchived_idx" ON "Email"("accountId", "isRead", "isArchived");

-- CreateIndex
CREATE INDEX "Email_priority_isArchived_idx" ON "Email"("priority", "isArchived");

-- CreateIndex
CREATE INDEX "Email_workflow_idx" ON "Email"("workflow");

-- CreateIndex
CREATE UNIQUE INDEX "Email_accountId_folder_remoteId_key" ON "Email"("accountId", "folder", "remoteId");

-- CreateIndex
CREATE UNIQUE INDEX "OpenClawTask_externalId_key" ON "OpenClawTask"("externalId");

-- CreateIndex
CREATE INDEX "OpenClawTask_createdAt_idx" ON "OpenClawTask"("createdAt");

-- CreateIndex
CREATE INDEX "OpenClawTask_status_idx" ON "OpenClawTask"("status");

-- CreateIndex
CREATE INDEX "SystemHeartbeat_source_receivedAt_idx" ON "SystemHeartbeat"("source", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppMessage_externalId_key" ON "WhatsAppMessage"("externalId");

-- CreateIndex
CREATE INDEX "WhatsAppMessage_receivedAt_idx" ON "WhatsAppMessage"("receivedAt");

-- CreateIndex
CREATE INDEX "Milestone_projectId_position_idx" ON "Milestone"("projectId", "position");
