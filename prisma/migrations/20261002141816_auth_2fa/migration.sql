-- CreateTable
CREATE TABLE "AuthConfig" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'default',
    "totpSecretEnc" TEXT,
    "totpEnrolledAt" DATETIME,
    "lastTotpStep" INTEGER,
    "recoveryHashes" TEXT,
    "updatedAt" DATETIME NOT NULL
);
