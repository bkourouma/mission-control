-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_AlertSettings" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "recipient" TEXT,
    "enabledSince" DATETIME,
    "alertEmail" BOOLEAN NOT NULL DEFAULT true,
    "emailMinPriority" TEXT NOT NULL DEFAULT 'URGENT',
    "alertBlocked" BOOLEAN NOT NULL DEFAULT true,
    "alertOverdue" BOOLEAN NOT NULL DEFAULT true,
    "alertTaskError" BOOLEAN NOT NULL DEFAULT true,
    "alertVpsOffline" BOOLEAN NOT NULL DEFAULT true,
    "alertCiFailed" BOOLEAN NOT NULL DEFAULT true,
    "alertStale" BOOLEAN NOT NULL DEFAULT true,
    "alertDueSoon" BOOLEAN NOT NULL DEFAULT true,
    "morningDigest" BOOLEAN NOT NULL DEFAULT true,
    "digestTime" TEXT NOT NULL DEFAULT '08:00',
    "quietEnabled" BOOLEAN NOT NULL DEFAULT true,
    "quietStart" TEXT NOT NULL DEFAULT '22:00',
    "quietEnd" TEXT NOT NULL DEFAULT '07:00',
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_AlertSettings" ("alertBlocked", "alertEmail", "alertOverdue", "alertTaskError", "alertVpsOffline", "emailMinPriority", "enabled", "enabledSince", "id", "quietEnabled", "quietEnd", "quietStart", "recipient", "updatedAt") SELECT "alertBlocked", "alertEmail", "alertOverdue", "alertTaskError", "alertVpsOffline", "emailMinPriority", "enabled", "enabledSince", "id", "quietEnabled", "quietEnd", "quietStart", "recipient", "updatedAt" FROM "AlertSettings";
DROP TABLE "AlertSettings";
ALTER TABLE "new_AlertSettings" RENAME TO "AlertSettings";
CREATE TABLE "new_WhatsAppMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "externalId" TEXT,
    "direction" TEXT NOT NULL DEFAULT 'INBOUND',
    "contact" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "isAlert" BOOLEAN NOT NULL DEFAULT false,
    "handled" BOOLEAN NOT NULL DEFAULT false,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT
);
INSERT INTO "new_WhatsAppMessage" ("body", "contact", "direction", "externalId", "handled", "id", "isAlert", "receivedAt") SELECT "body", "contact", "direction", "externalId", "handled", "id", "isAlert", "receivedAt" FROM "WhatsAppMessage";
DROP TABLE "WhatsAppMessage";
ALTER TABLE "new_WhatsAppMessage" RENAME TO "WhatsAppMessage";
CREATE UNIQUE INDEX "WhatsAppMessage_externalId_key" ON "WhatsAppMessage"("externalId");
CREATE INDEX "WhatsAppMessage_receivedAt_idx" ON "WhatsAppMessage"("receivedAt");
CREATE INDEX "WhatsAppMessage_direction_handled_receivedAt_idx" ON "WhatsAppMessage"("direction", "handled", "receivedAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
