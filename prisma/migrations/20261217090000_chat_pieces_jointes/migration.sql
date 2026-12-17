-- Lot « documents du chat », étape 1 : pièces jointes du chat avec le superviseur SEO (table SeoChatAttachment).
-- Strictement additive : une table et trois index, aucune ligne existante touchée.
--
-- SQL DE RETOUR (après sauvegarde, une fois le code précédent redéployé ; les fichiers du dossier CHAT_ATTACH_DIR resteraient sur
-- le disque : les supprimer à la main si on veut les écarter) :
--   DROP TABLE "SeoChatAttachment";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261217090000_chat_pieces_jointes';

-- CreateTable
CREATE TABLE "SeoChatAttachment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT,
    "siteId" TEXT,
    "nomOriginal" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "taille" INTEGER NOT NULL,
    "hashSha256" TEXT NOT NULL,
    "cheminStockage" TEXT NOT NULL,
    "texteExtrait" TEXT,
    "statutExtraction" TEXT NOT NULL DEFAULT 'EN_ATTENTE',
    "erreurExtraction" TEXT,
    "statutAntivirus" TEXT NOT NULL DEFAULT 'NON_ANALYSE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoChatAttachment_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SeoChatConversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoChatAttachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "SeoChatMessage" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "SeoChatAttachment_conversationId_createdAt_idx" ON "SeoChatAttachment"("conversationId", "createdAt");
CREATE INDEX "SeoChatAttachment_messageId_idx" ON "SeoChatAttachment"("messageId");
CREATE INDEX "SeoChatAttachment_siteId_createdAt_idx" ON "SeoChatAttachment"("siteId", "createdAt");
