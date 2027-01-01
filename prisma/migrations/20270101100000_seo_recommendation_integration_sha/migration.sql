-- Commit de tête de la PR testé sur le site d'essai (`integrationSha`) : un verdict ne vaut que pour ce commit.
-- NULL = inconnu (ancien relais, ou verdict d'avant cette migration) : le site d'essai est alors tenu pour périmé.
-- Additive : une colonne nullable, aucune table reconstruite, aucune donnée modifiée.
--
-- SQL DE RETOUR (à lancer à la main, après sauvegarde, une fois le code précédent redéployé) :
--   ALTER TABLE "SeoRecommendation" DROP COLUMN "integrationSha";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20270101100000_seo_recommendation_integration_sha';

-- AlterTable
ALTER TABLE "SeoRecommendation" ADD COLUMN "integrationSha" TEXT;
