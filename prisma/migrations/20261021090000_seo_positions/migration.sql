-- CreateTable
CREATE TABLE "SeoRankCheck" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "keywordId" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "locationCode" INTEGER NOT NULL,
    "languageCode" TEXT NOT NULL,
    "weekStart" TEXT NOT NULL,
    "checkedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "position" INTEGER,
    "url" TEXT,
    "features" TEXT NOT NULL DEFAULT '[]',
    "ownFeatures" TEXT NOT NULL DEFAULT '[]',
    "source" TEXT NOT NULL DEFAULT 'dataforseo',
    "taskId" TEXT,
    "results" TEXT NOT NULL DEFAULT '[]',
    CONSTRAINT "SeoRankCheck_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoRankCheck_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "SeoKeyword" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoKeywordMetric" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "query" TEXT NOT NULL,
    "locationCode" INTEGER NOT NULL,
    "languageCode" TEXT NOT NULL,
    "volume" INTEGER,
    "difficulty" INTEGER,
    "intent" TEXT,
    "cpc" REAL,
    "competition" REAL,
    "trend" TEXT NOT NULL DEFAULT '[]',
    "collectedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "DataForSeoSpend" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "month" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "service" TEXT NOT NULL,
    "costUsd" REAL NOT NULL,
    "taskId" TEXT
);

-- CreateTable
CREATE TABLE "SeoLabsCache" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "kind" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "locationCode" INTEGER NOT NULL,
    "languageCode" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "collectedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_SeoKeyword" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "siteDomain" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "reason" TEXT,
    "page" TEXT,
    "auditId" TEXT,
    "seoSiteId" TEXT,
    "tags" TEXT NOT NULL DEFAULT '[]',
    "locationCode" INTEGER,
    "locationLabel" TEXT,
    "languageCode" TEXT,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoKeyword_seoSiteId_fkey" FOREIGN KEY ("seoSiteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_SeoKeyword" ("auditId", "createdAt", "id", "page", "query", "reason", "siteDomain", "siteId", "status", "updatedAt") SELECT "auditId", "createdAt", "id", "page", "query", "reason", "siteDomain", "siteId", "status", "updatedAt" FROM "SeoKeyword";
DROP TABLE "SeoKeyword";
ALTER TABLE "new_SeoKeyword" RENAME TO "SeoKeyword";
CREATE INDEX "SeoKeyword_siteId_status_idx" ON "SeoKeyword"("siteId", "status");
CREATE INDEX "SeoKeyword_seoSiteId_status_idx" ON "SeoKeyword"("seoSiteId", "status");
CREATE UNIQUE INDEX "SeoKeyword_siteId_query_key" ON "SeoKeyword"("siteId", "query");
CREATE UNIQUE INDEX "SeoKeyword_seoSiteId_query_key" ON "SeoKeyword"("seoSiteId", "query");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "SeoRankCheck_siteId_weekStart_device_idx" ON "SeoRankCheck"("siteId", "weekStart", "device");

-- CreateIndex
CREATE INDEX "SeoRankCheck_siteId_device_weekStart_keywordId_position_idx" ON "SeoRankCheck"("siteId", "device", "weekStart", "keywordId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "SeoRankCheck_keywordId_device_locationCode_weekStart_key" ON "SeoRankCheck"("keywordId", "device", "locationCode", "weekStart");

-- CreateIndex
CREATE INDEX "SeoKeywordMetric_collectedAt_idx" ON "SeoKeywordMetric"("collectedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoKeywordMetric_query_locationCode_languageCode_key" ON "SeoKeywordMetric"("query", "locationCode", "languageCode");

-- CreateIndex
CREATE INDEX "DataForSeoSpend_month_idx" ON "DataForSeoSpend"("month");

-- CreateIndex
CREATE INDEX "DataForSeoSpend_createdAt_idx" ON "DataForSeoSpend"("createdAt");

-- CreateIndex
CREATE INDEX "SeoLabsCache_collectedAt_idx" ON "SeoLabsCache"("collectedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoLabsCache_kind_target_locationCode_languageCode_key" ON "SeoLabsCache"("kind", "target", "locationCode", "languageCode");


-- ─────────────────────────────────────────────────────────────
-- Reprise des données (ajout manuel : rien n'est supprimé, SerpCheck n'est pas touchée)
-- ─────────────────────────────────────────────────────────────

-- 1. Rattachement des mots-clés hérités au Site qui porte leur UUID Umami.
--    Les mots-clés sans Site correspondant gardent seoSiteId NULL (toujours lisibles par l'ancien code).
UPDATE "SeoKeyword"
SET "seoSiteId" = (SELECT s."id" FROM "Site" s WHERE s."umamiWebsiteId" = "SeoKeyword"."siteId"),
    "source" = 'serper',
    "locationCode" = NULL
WHERE "seoSiteId" IS NULL
  AND EXISTS (SELECT 1 FROM "Site" s WHERE s."umamiWebsiteId" = "SeoKeyword"."siteId");

-- 2. Reprise de l'historique SerpCheck dans SeoRankCheck (mots-clés rattachés seulement).
--    - DateTime : texte ISO (adaptateur better-sqlite3) ou entier en millisecondes, les deux sont gérés ;
--    - semaine = lundi de la semaine de checkedAt ;
--    - une seule ligne par (mot-clé, lieu, semaine) : la plus récente ;
--    - results : ancien JSON [{position, domain, url, title}] converti en [[position, domain, url?], …],
--      ordre conservé ; JSON invalide ou non tableau => '[]'.
INSERT INTO "SeoRankCheck" ("siteId", "keywordId", "device", "locationCode", "languageCode", "weekStart", "checkedAt", "position", "url", "features", "ownFeatures", "source", "taskId", "results")
SELECT "siteId", "keywordId", 'desktop', "loc", "lang", "week", "checkedAtNorm", "ownPosition", "ownUrl", '[]', '[]', 'serper', NULL, "compact"
FROM (
  SELECT t.*,
         row_number() OVER (PARTITION BY t."keywordId", t."loc", t."week" ORDER BY t."ts" DESC, t."serpId" DESC) AS "rn"
  FROM (
    SELECT c."id" AS "serpId",
           k."seoSiteId" AS "siteId",
           c."keywordId" AS "keywordId",
           s."language" AS "lang",
           CASE lower(c."country")
             WHEN 'ci' THEN 2384 WHEN 'fr' THEN 2250 WHEN 'sn' THEN 2686 WHEN 'ma' THEN 2504
             WHEN 'tn' THEN 2788 WHEN 'dz' THEN 2012 WHEN 'cm' THEN 2120 WHEN 'be' THEN 2056
             WHEN 'ch' THEN 2756 WHEN 'ca' THEN 2124 WHEN 'us' THEN 2840 WHEN 'gb' THEN 2826
             WHEN 'de' THEN 2276 WHEN 'es' THEN 2724 WHEN 'it' THEN 2380 ELSE 0
           END AS "loc",
           date(CASE typeof(c."checkedAt") WHEN 'integer' THEN datetime(c."checkedAt" / 1000, 'unixepoch') ELSE c."checkedAt" END, 'weekday 0', '-6 days') AS "week",
           CASE typeof(c."checkedAt") WHEN 'integer' THEN strftime('%Y-%m-%d %H:%M:%f', c."checkedAt" / 1000.0, 'unixepoch') ELSE strftime('%Y-%m-%d %H:%M:%f', c."checkedAt") END AS "ts",
           CASE typeof(c."checkedAt") WHEN 'integer' THEN strftime('%Y-%m-%dT%H:%M:%f', c."checkedAt" / 1000.0, 'unixepoch') || '+00:00' ELSE c."checkedAt" END AS "checkedAtNorm",
           c."ownPosition" AS "ownPosition",
           c."ownUrl" AS "ownUrl",
           CASE WHEN json_valid(c."results") AND json_type(c."results") = 'array' THEN
             COALESCE((
               SELECT json_group_array(json("item")) FROM (
                 SELECT CASE WHEN json_type(j."value", '$.url') = 'text'
                             THEN json_array(json_extract(j."value", '$.position'), json_extract(j."value", '$.domain'), json_extract(j."value", '$.url'))
                             ELSE json_array(json_extract(j."value", '$.position'), json_extract(j."value", '$.domain')) END AS "item"
                 FROM json_each(c."results") j
                 WHERE json_type(j."value") = 'object'
                   AND json_type(j."value", '$.position') IN ('integer', 'real')
                   AND json_type(j."value", '$.domain') = 'text'
                 ORDER BY j."key"
               )
             ), '[]')
           ELSE '[]' END AS "compact"
    FROM "SerpCheck" c
    JOIN "SeoKeyword" k ON k."id" = c."keywordId"
    JOIN "Site" s ON s."id" = k."seoSiteId"
    WHERE k."seoSiteId" IS NOT NULL
  ) t
  WHERE t."week" IS NOT NULL
)
WHERE "rn" = 1;
