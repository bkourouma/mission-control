-- CreateTable
CREATE TABLE "YoutubeChannel" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "handle" TEXT,
    "thumbnailUrl" TEXT,
    "country" TEXT,
    "publishedAt" DATETIME,
    "uploadsPlaylistId" TEXT,
    "subscriberCount" INTEGER NOT NULL DEFAULT 0,
    "viewCount" BIGINT NOT NULL DEFAULT 0,
    "videoCount" INTEGER NOT NULL DEFAULT 0,
    "credentialsEnc" TEXT,
    "scopes" TEXT,
    "reportingJobId" TEXT,
    "competitorOfId" TEXT,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "lastError" TEXT,
    "failCount" INTEGER NOT NULL DEFAULT 0,
    "lastSyncAt" DATETIME,
    "lastAnalyticsAt" DATETIME,
    "lastReachAt" DATETIME,
    "syncLeaseUntil" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "YoutubeChannelDay" (
    "channelRef" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "minutesWatched" INTEGER NOT NULL DEFAULT 0,
    "subscribersGained" INTEGER NOT NULL DEFAULT 0,
    "subscribersLost" INTEGER NOT NULL DEFAULT 0,
    "likes" INTEGER NOT NULL DEFAULT 0,
    "comments" INTEGER NOT NULL DEFAULT 0,
    "shares" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("channelRef", "day", "contentType"),
    CONSTRAINT "YoutubeChannelDay_channelRef_fkey" FOREIGN KEY ("channelRef") REFERENCES "YoutubeChannel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "YoutubeChannelSnapshot" (
    "channelRef" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "subscribers" INTEGER NOT NULL,
    "views" BIGINT NOT NULL,
    "videos" INTEGER NOT NULL,

    PRIMARY KEY ("channelRef", "day"),
    CONSTRAINT "YoutubeChannelSnapshot_channelRef_fkey" FOREIGN KEY ("channelRef") REFERENCES "YoutubeChannel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "YoutubeVideo" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "videoId" TEXT NOT NULL,
    "channelRef" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "publishedAt" DATETIME NOT NULL,
    "durationSec" INTEGER NOT NULL DEFAULT 0,
    "format" TEXT NOT NULL DEFAULT 'VIDEO',
    "thumbnailUrl" TEXT,
    "views" BIGINT NOT NULL DEFAULT 0,
    "likes" INTEGER NOT NULL DEFAULT 0,
    "comments" INTEGER NOT NULL DEFAULT 0,
    "statsAt" DATETIME,
    "minutesWatched" INTEGER,
    "avgViewDurationSec" REAL,
    "avgViewPercent" REAL,
    "subscribersGained" INTEGER,
    "shares" INTEGER,
    "analyticsAt" DATETIME,
    "retentionJson" TEXT,
    "retentionAt" DATETIME,
    "transcript" TEXT,
    "dubbedLanguages" TEXT,
    "defaultLanguage" TEXT,
    "localizationsJson" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "YoutubeVideo_channelRef_fkey" FOREIGN KEY ("channelRef") REFERENCES "YoutubeChannel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "YoutubeVideoSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "videoRef" TEXT NOT NULL,
    "at" DATETIME NOT NULL,
    "views" BIGINT NOT NULL,
    "likes" INTEGER NOT NULL,
    "comments" INTEGER NOT NULL,
    CONSTRAINT "YoutubeVideoSnapshot_videoRef_fkey" FOREIGN KEY ("videoRef") REFERENCES "YoutubeVideo" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "YoutubeReachDay" (
    "channelRef" TEXT NOT NULL,
    "videoId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "impressions" INTEGER NOT NULL,
    "ctr" REAL NOT NULL,

    PRIMARY KEY ("channelRef", "videoId", "day"),
    CONSTRAINT "YoutubeReachDay_channelRef_fkey" FOREIGN KEY ("channelRef") REFERENCES "YoutubeChannel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "YoutubeIdea" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "channelRef" TEXT,
    "dedupKey" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "url" TEXT,
    "score" REAL NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "cardId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "YoutubeIdea_channelRef_fkey" FOREIGN KEY ("channelRef") REFERENCES "YoutubeChannel" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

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
    "alertYoutube" BOOLEAN NOT NULL DEFAULT true,
    "youtubeWeekly" BOOLEAN NOT NULL DEFAULT true,
    "digestTime" TEXT NOT NULL DEFAULT '08:00',
    "quietEnabled" BOOLEAN NOT NULL DEFAULT true,
    "quietStart" TEXT NOT NULL DEFAULT '22:00',
    "quietEnd" TEXT NOT NULL DEFAULT '07:00',
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_AlertSettings" ("alertBlocked", "alertCiFailed", "alertDueSoon", "alertEmail", "alertOverdue", "alertStale", "alertTaskError", "alertVpsOffline", "digestTime", "emailMinPriority", "enabled", "enabledSince", "id", "morningDigest", "quietEnabled", "quietEnd", "quietStart", "recipient", "updatedAt") SELECT "alertBlocked", "alertCiFailed", "alertDueSoon", "alertEmail", "alertOverdue", "alertStale", "alertTaskError", "alertVpsOffline", "digestTime", "emailMinPriority", "enabled", "enabledSince", "id", "morningDigest", "quietEnabled", "quietEnd", "quietStart", "recipient", "updatedAt" FROM "AlertSettings";
DROP TABLE "AlertSettings";
ALTER TABLE "new_AlertSettings" RENAME TO "AlertSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "YoutubeChannel_kind_channelId_key" ON "YoutubeChannel"("kind", "channelId");

-- CreateIndex
CREATE UNIQUE INDEX "YoutubeVideo_videoId_key" ON "YoutubeVideo"("videoId");

-- CreateIndex
CREATE INDEX "YoutubeVideo_channelRef_publishedAt_idx" ON "YoutubeVideo"("channelRef", "publishedAt");

-- CreateIndex
CREATE INDEX "YoutubeVideoSnapshot_videoRef_at_idx" ON "YoutubeVideoSnapshot"("videoRef", "at");

-- CreateIndex
CREATE INDEX "YoutubeReachDay_videoId_idx" ON "YoutubeReachDay"("videoId");

-- CreateIndex
CREATE UNIQUE INDEX "YoutubeIdea_dedupKey_key" ON "YoutubeIdea"("dedupKey");

-- CreateIndex
CREATE INDEX "YoutubeIdea_status_score_idx" ON "YoutubeIdea"("status", "score");
