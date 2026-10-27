-- Superviseur SEO, lot 7a : suivi des pull requests et exécutions SUPERVISEUR / PR_FIX.
-- Migration ADDITIVE : colonnes facultatives sur ClaudeRun et SeoRecommendation, un index. Aucune ligne existante n'est modifiée.
-- Les nouvelles valeurs de l'énumération RunKind (SUPERVISEUR, PR_FIX) n'exigent aucun SQL : SQLite stocke l'énumération en texte.

-- AlterTable
ALTER TABLE "ClaudeRun" ADD COLUMN "fixAttempt" INTEGER;
ALTER TABLE "ClaudeRun" ADD COLUMN "fixFailures" TEXT;
ALTER TABLE "ClaudeRun" ADD COLUMN "fixMaxAttempts" INTEGER;
ALTER TABLE "ClaudeRun" ADD COLUMN "prNumber" INTEGER;

-- AlterTable
ALTER TABLE "SeoRecommendation" ADD COLUMN "fixState" TEXT;
ALTER TABLE "SeoRecommendation" ADD COLUMN "hasConflicts" BOOLEAN;
ALTER TABLE "SeoRecommendation" ADD COLUMN "reviewState" TEXT;

-- CreateIndex
CREATE INDEX "ClaudeRun_repo_prNumber_idx" ON "ClaudeRun"("repo", "prNumber");
