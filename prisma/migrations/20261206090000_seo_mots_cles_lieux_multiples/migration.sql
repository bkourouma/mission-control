-- Lot 18 (décision H70) : le même mot-clé peut être suivi dans plusieurs lieux d'un site (ville et pays, ou deux pays).
-- Chaque lieu est une ligne SeoKeyword (ses relevés, ses alertes, ses métriques). L'unicité passe de (site, requête) à
-- (site, requête, lieu), pour les deux clés (`siteId` et `seoSiteId`).
--
-- Écrite à la main : Prisma proposait de RECRÉER la table SeoKeyword (copie, DROP TABLE, RENAME). Ici, aucune table recréée,
-- aucune ligne supprimée ni recopiée, aucune clé étrangère touchée (SerpCheck, SeoRankCheck, SeoPaaQuestion, SeoAlertRule…
-- pointent toujours sur les mêmes identifiants). Même schéma final que celui de Prisma (vérifié par `prisma migrate diff`).
--
-- Pourquoi une colonne `placeKey` non nulle : SQLite tient deux NULL pour distincts dans un index unique ; un index sur
-- `locationCode` (nul = lieu du site) laisserait donc passer deux lignes « lieu du site » pour la même requête.
-- `placeKey` = `locationCode` si le mot-clé a son propre lieu, 0 sinon (0 = lieu du site ; aucun code de lieu DataForSEO ne vaut 0).
--
-- Données existantes : l'ancienne unicité (site, requête) garantit la nouvelle (site, requête, lieu) ; le remplissage ne peut
-- donc pas créer de doublon et la création des index uniques ne peut pas échouer.

-- 1. Nouvelle colonne, défaut constant (opération instantanée sous SQLite, sans recopie de la table).
ALTER TABLE "SeoKeyword" ADD COLUMN "placeKey" INTEGER NOT NULL DEFAULT 0;

-- 2. Remplissage : le lieu propre des mots-clés qui en ont un (les autres gardent 0 = lieu du site).
UPDATE "SeoKeyword" SET "placeKey" = "locationCode" WHERE "locationCode" IS NOT NULL;

-- 3. Unicités : (site, requête) -> (site, requête, lieu), pour `siteId` et pour `seoSiteId`.
--    IF EXISTS : si un ancien index portait un autre nom sur une base, la migration passe quand même (l'ancienne unicité
--    resterait alors en place et un second lieu serait refusé par un 409 lisible) plutôt que de bloquer le démarrage.
DROP INDEX IF EXISTS "SeoKeyword_siteId_query_key";
DROP INDEX IF EXISTS "SeoKeyword_seoSiteId_query_key";
CREATE UNIQUE INDEX "SeoKeyword_siteId_query_placeKey_key" ON "SeoKeyword"("siteId", "query", "placeKey");
CREATE UNIQUE INDEX "SeoKeyword_seoSiteId_query_placeKey_key" ON "SeoKeyword"("seoSiteId", "query", "placeKey");

-- 4. Garde-fous : `placeKey` suit TOUJOURS `locationCode`, même si une écriture l'oublie (ancienne version de l'application
--    remise en service sur cette base, script, requête SQL à la main). Le code actuel écrit déjà la bonne valeur : ces
--    déclencheurs ne font alors rien (condition WHEN fausse). Prisma ne les gère pas : une future migration qui recréerait la
--    table SeoKeyword doit les recréer (voir src/lib/seo/lieux-multiples-migration.integration.test.ts).
CREATE TRIGGER "SeoKeyword_placeKey_after_insert" AFTER INSERT ON "SeoKeyword"
WHEN NEW."placeKey" IS NOT COALESCE(NEW."locationCode", 0)
BEGIN
  UPDATE "SeoKeyword" SET "placeKey" = COALESCE(NEW."locationCode", 0) WHERE "id" = NEW."id";
END;

CREATE TRIGGER "SeoKeyword_placeKey_after_update" AFTER UPDATE OF "locationCode", "placeKey" ON "SeoKeyword"
WHEN NEW."placeKey" IS NOT COALESCE(NEW."locationCode", 0)
BEGIN
  UPDATE "SeoKeyword" SET "placeKey" = COALESCE(NEW."locationCode", 0) WHERE "id" = NEW."id";
END;
