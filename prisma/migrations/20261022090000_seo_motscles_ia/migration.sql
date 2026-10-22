-- Recherche de mots-clés (listes, stratégies de contenu) et assistant de rédaction par IA.
-- Migration ADDITIVE : uniquement des CREATE TABLE / CREATE INDEX pour 8 nouvelles tables. Aucune table existante n'est modifiée
-- et aucune donnée n'est reprise ni déplacée. Les seules références à l'existant sont les clés étrangères vers « Site ».
-- Le cache des recherches Labs réutilise la table SeoLabsCache existante (aucune nouvelle table pour cela).
-- Suppression d'un site :
--   - SetNull : listes de mots-clés, documents de rédaction et lignes de dépense IA sont conservés (siteId remis à null) ;
--   - Cascade : stratégies de contenu et fiche du site sont supprimées avec lui.
-- Suppression d'une liste : ses éléments partent (Cascade). Suppression d'un document : ses versions partent (Cascade) et ses
-- lignes de dépense IA sont conservées (documentId remis à null).
CREATE TABLE "SeoKeywordList" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT,
    "name" TEXT NOT NULL,
    "tags" TEXT NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoKeywordList_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoKeywordListItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "listId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "locationCode" INTEGER NOT NULL,
    "locationLabel" TEXT,
    "languageCode" TEXT NOT NULL,
    "data" TEXT NOT NULL DEFAULT '{}',
    "dataAt" DATETIME,
    "tags" TEXT NOT NULL DEFAULT '[]',
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoKeywordListItem_listId_fkey" FOREIGN KEY ("listId") REFERENCES "SeoKeywordList" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoContentStrategy" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "seeds" TEXT NOT NULL,
    "locationCode" INTEGER NOT NULL,
    "languageCode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "result" TEXT,
    "costUsd" REAL NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    CONSTRAINT "SeoContentStrategy_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoWritingProfile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "activity" TEXT NOT NULL DEFAULT '',
    "audience" TEXT NOT NULL DEFAULT '',
    "tone" INTEGER NOT NULL DEFAULT 3,
    "avoidWords" TEXT NOT NULL DEFAULT '[]',
    "instructions" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoWritingProfile_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoWritingDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT,
    "siteDomain" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "locationCode" INTEGER,
    "languageCode" TEXT NOT NULL DEFAULT 'fr',
    "title" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL DEFAULT 'ARTICLE',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "brief" TEXT NOT NULL DEFAULT '{}',
    "content" TEXT NOT NULL DEFAULT '',
    "sourceUrl" TEXT,
    "author" TEXT NOT NULL DEFAULT 'vous',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SeoWritingDocument_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoWritingVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "documentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "content" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoWritingVersion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "SeoWritingDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoAiSpend" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "month" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usage" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "cachedTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" REAL NOT NULL,
    "costSource" TEXT NOT NULL DEFAULT 'reported',
    "generationId" TEXT,
    "documentId" TEXT,
    "siteId" TEXT,
    CONSTRAINT "SeoAiSpend_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "SeoWritingDocument" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "SeoAiSpend_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SeoAiSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "monthlyCapUsd" REAL NOT NULL DEFAULT 30,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "SeoKeywordList_siteId_idx" ON "SeoKeywordList"("siteId");

-- CreateIndex
CREATE UNIQUE INDEX "SeoKeywordList_siteId_name_key" ON "SeoKeywordList"("siteId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "SeoKeywordListItem_listId_keyword_locationCode_languageCode_key" ON "SeoKeywordListItem"("listId", "keyword", "locationCode", "languageCode");

-- CreateIndex
CREATE INDEX "SeoContentStrategy_siteId_createdAt_idx" ON "SeoContentStrategy"("siteId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SeoWritingProfile_siteId_key" ON "SeoWritingProfile"("siteId");

-- CreateIndex
CREATE INDEX "SeoWritingDocument_siteId_updatedAt_idx" ON "SeoWritingDocument"("siteId", "updatedAt");

-- CreateIndex
CREATE INDEX "SeoWritingDocument_siteId_keyword_idx" ON "SeoWritingDocument"("siteId", "keyword");

-- CreateIndex
CREATE INDEX "SeoWritingVersion_documentId_createdAt_idx" ON "SeoWritingVersion"("documentId", "createdAt");

-- CreateIndex
CREATE INDEX "SeoAiSpend_month_idx" ON "SeoAiSpend"("month");

-- CreateIndex
CREATE INDEX "SeoAiSpend_createdAt_idx" ON "SeoAiSpend"("createdAt");

-- CreateIndex
CREATE INDEX "SeoAiSpend_documentId_idx" ON "SeoAiSpend"("documentId");

-- CreateIndex
CREATE INDEX "SeoAiSpend_siteId_idx" ON "SeoAiSpend"("siteId");

