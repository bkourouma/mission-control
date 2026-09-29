-- AlterTable
ALTER TABLE "Account" ADD COLUMN "senderName" TEXT;
ALTER TABLE "Account" ADD COLUMN "signature" TEXT;

-- AlterTable
ALTER TABLE "Email" ADD COLUMN "attachments" JSONB;
ALTER TABLE "Email" ADD COLUMN "bodyHtml" TEXT;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Milestone" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "blocker" TEXT,
    "dueDate" DATETIME,
    "position" INTEGER NOT NULL DEFAULT 0,
    "emailId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Milestone_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Milestone_emailId_fkey" FOREIGN KEY ("emailId") REFERENCES "Email" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Milestone" ("blocker", "dueDate", "id", "position", "projectId", "status", "title") SELECT "blocker", "dueDate", "id", "position", "projectId", "status", "title" FROM "Milestone";
DROP TABLE "Milestone";
ALTER TABLE "new_Milestone" RENAME TO "Milestone";
CREATE INDEX "Milestone_projectId_status_position_idx" ON "Milestone"("projectId", "status", "position");
CREATE INDEX "Milestone_emailId_idx" ON "Milestone"("emailId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
