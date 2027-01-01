-- Profondeur lue d'un relevé (`depthRead`) : jusqu'à quel rang la page de résultats a réellement été lue. Une absence dans une
-- page tronquée n'est pas une sortie du top 100. NULL = profondeur inconnue (relevés d'avant), comportement inchangé.
-- Additive : une colonne nullable, aucune table reconstruite, aucune autre colonne modifiée.
--
-- Remplissage : seulement les semaines du 21/12 et du 28/12/2026, dont `results` est encore complet. La rétention réduit les
-- semaines plus anciennes au top 20 : leur profondeur réelle est perdue. Si une de ces deux semaines a déjà été réduite au moment
-- du déploiement (plus aucun relevé d'au moins 50 résultats), elle est laissée à NULL au lieu de paraître tronquée.
--
-- SQL DE RETOUR (à lancer à la main, après sauvegarde, une fois le code précédent redéployé) :
--   ALTER TABLE "SeoRankCheck" DROP COLUMN "depthRead";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20270101080000_seo_rank_check_depth';

-- AlterTable
ALTER TABLE "SeoRankCheck" ADD COLUMN "depthRead" INTEGER;

-- Remplissage
UPDATE "SeoRankCheck"
SET "depthRead" = (
  SELECT MAX(CASE WHEN je."type" = 'array' AND json_type(je."value", '$[0]') = 'integer' THEN json_extract(je."value", '$[0]') END)
  FROM json_each(CASE WHEN json_valid("SeoRankCheck"."results") THEN "SeoRankCheck"."results" ELSE '[]' END) AS je
)
WHERE "weekStart" IN ('2026-12-21', '2026-12-28')
  AND "weekStart" IN (
    SELECT s."weekStart"
    FROM "SeoRankCheck" AS s
    WHERE s."weekStart" IN ('2026-12-21', '2026-12-28')
      AND CASE WHEN json_valid(s."results") THEN json_array_length(s."results") ELSE 0 END >= 50
  );
