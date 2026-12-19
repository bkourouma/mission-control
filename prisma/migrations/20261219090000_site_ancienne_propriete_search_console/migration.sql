-- Ancienne propriété Search Console d'un site qui a changé de domaine. L'import la lit en complément de la propriété en
-- vigueur, pour que les chiffres restent complets pendant que Google passe d'une adresse à l'autre.
-- Et premier jour à relire à la prochaine collecte quotidienne, posé au moment du changement de propriété pour que les jours
-- écoulés depuis la mise en ligne du nouveau domaine soient relus dans les deux propriétés ; vidé une fois relu.
-- Strictement additive : deux colonnes facultatives, vides pour tous les sites existants.
--
-- SQL DE RETOUR (à lancer à la main, après sauvegarde, une fois le code précédent redéployé) :
--   ALTER TABLE "Site" DROP COLUMN "gscFormerProperty";
--   ALTER TABLE "Site" DROP COLUMN "gscCatchupFrom";

-- AlterTable
ALTER TABLE "Site" ADD COLUMN "gscFormerProperty" TEXT;
ALTER TABLE "Site" ADD COLUMN "gscCatchupFrom" TEXT;
