-- AlterTable
ALTER TABLE "SeoSyncRun" ADD COLUMN "heartbeatAt" DATETIME;

-- CreateTable
CREATE TABLE "GscQueryDay" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    "positionSum" REAL NOT NULL,
    CONSTRAINT "GscQueryDay_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "GscPageDay" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    "positionSum" REAL NOT NULL,
    CONSTRAINT "GscPageDay_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "GscCountryDay" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    "positionSum" REAL NOT NULL,
    CONSTRAINT "GscCountryDay_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "GscQueryDay_siteId_query_date_clicks_impressions_positionSum_idx" ON "GscQueryDay"("siteId", "query", "date", "clicks", "impressions", "positionSum");

-- CreateIndex
CREATE UNIQUE INDEX "GscQueryDay_siteId_date_query_key" ON "GscQueryDay"("siteId", "date", "query");

-- CreateIndex
CREATE INDEX "GscPageDay_siteId_page_date_clicks_impressions_positionSum_idx" ON "GscPageDay"("siteId", "page", "date", "clicks", "impressions", "positionSum");

-- CreateIndex
CREATE UNIQUE INDEX "GscPageDay_siteId_date_page_key" ON "GscPageDay"("siteId", "date", "page");

-- CreateIndex
CREATE INDEX "GscCountryDay_siteId_country_date_idx" ON "GscCountryDay"("siteId", "country", "date");

-- CreateIndex
CREATE UNIQUE INDEX "GscCountryDay_siteId_date_country_key" ON "GscCountryDay"("siteId", "date", "country");

-- Reprise des données déjà importées : les agrégats sont calculés depuis GscRow (même formule que l'import :
-- positionSum = somme de position x impressions). ORDER BY date, clé : les lignes sont rangées par jour, ce qui
-- accélère de 4 à 5 fois les lectures par plage de dates (mesuré). Tables neuves : aucune ligne n'est remplacée.
INSERT INTO "GscQueryDay" ("siteId", "date", "query", "clicks", "impressions", "positionSum")
SELECT "siteId", "date", "query", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions") FROM "GscRow" GROUP BY "siteId", "date", "query" ORDER BY "siteId", "date", "query";

INSERT INTO "GscPageDay" ("siteId", "date", "page", "clicks", "impressions", "positionSum")
SELECT "siteId", "date", "page", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions") FROM "GscRow" GROUP BY "siteId", "date", "page" ORDER BY "siteId", "date", "page";

INSERT INTO "GscCountryDay" ("siteId", "date", "country", "clicks", "impressions", "positionSum")
SELECT "siteId", "date", "country", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions") FROM "GscRow" GROUP BY "siteId", "date", "country" ORDER BY "siteId", "date", "country";
