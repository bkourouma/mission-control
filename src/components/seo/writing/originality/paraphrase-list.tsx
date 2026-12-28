import type { OriginalityReport, ParaphrasedPassage } from "@/lib/seo/originality/types";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { cn } from "@/lib/utils";
import { readableMessage } from "../service-error";
import { ellipsize, formatCostUsd, sortParaphrases, sourceOfPassage } from "./logic";

const buttonClass =
  "block w-full min-w-0 rounded-lg border border-border bg-card px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11";

function textOf(plainText: string | null, start: number, end: number): string | null {
  if (plainText === null) return null;
  const t = plainText.slice(start, end).replace(/\s+/g, " ").trim();
  return t || null;
}

const UNAVAILABLE_DEFAULT = "La recherche de reformulations n'a pas pu être faite.";

/**
 * Reformulations probables (option « Chercher aussi les reformulations »), triées par position. `activeIndex` est l'index
 * dans cet ordre trié (ou null). Rien n'est affiché si l'analyse n'a pas été demandée (ancien relevé, option décochée).
 * Les extraits de source sont du texte brut (jamais du HTML) et présentés comme une citation, pas comme une consigne.
 */
export function ParaphraseList({
  report,
  plainText,
  onSelect,
  activeIndex,
}: {
  report: OriginalityReport;
  plainText: string | null;
  onSelect: (paraphrase: ParaphrasedPassage) => void;
  activeIndex: number | null;
}) {
  const analysis = report.paraphraseAnalysis;
  const paraphrases = sortParaphrases(report.paraphrases ?? []);
  if (!analysis && paraphrases.length === 0) return null;

  const rawMessage = analysis?.message?.trim();
  const message = rawMessage ? readableMessage(rawMessage, "ai") : null;
  const unavailable = analysis ? !analysis.checked : false;
  const info =
    analysis?.checked === true
      ? `${analysis.pairsJudged} ${analysis.pairsJudged > 1 ? "phrases examinées" : "phrase examinée"} par l'IA · ${
          analysis.costUsd > 0 ? `coût ${formatCostUsd(analysis.costUsd)}` : "sans coût"
        }`
      : null;

  return (
    <section aria-labelledby="originality-paraphrases-title" className="relative min-w-0 space-y-2">
      <h3 id="originality-paraphrases-title" className="flex items-center gap-1 text-sm font-medium">
        Reformulations probables ({paraphrases.length})
        <InfoTip
          label="reformulations probables"
          text="Paraphrase : une phrase qui dit la même chose qu'une source avec d'autres mots. Une IA les repère ; le pourcentage de confiance indique à quel point elle est sûre. À vérifier par vous-même."
        />
      </h3>
      <p className="break-words text-xs text-muted-foreground">Repérées par une IA : elles n&apos;abaissent pas la note.</p>
      {(unavailable || message) && (
        <p role="status" className="break-words rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          {message ?? UNAVAILABLE_DEFAULT}
          {unavailable && " L'analyse exacte est conservée."}
        </p>
      )}
      {paraphrases.length === 0 && analysis?.checked === true && (
        <p className="break-words text-sm text-muted-foreground">Aucune reformulation probable repérée.</p>
      )}
      {paraphrases.length > 0 && (
        <ul className="space-y-2">
          {paraphrases.map((paraphrase, i) => {
            const source = sourceOfPassage(report, paraphrase);
            const own = textOf(plainText, paraphrase.start, paraphrase.end);
            const shown = own ?? paraphrase.excerpt;
            const sourceTitle = source ? source.label.trim() || "Source sans titre" : "Source inconnue";
            const active = activeIndex === i;
            return (
              <li key={`${paraphrase.start}-${paraphrase.end}-${paraphrase.sourceId}`} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onSelect(paraphrase)}
                  aria-current={active ? "true" : undefined}
                  aria-label={`Aller à la reformulation n° ${i + 1} : ${ellipsize(shown, 80)}. Confiance ${paraphrase.confidence} pour cent. Source : ${sourceTitle}`}
                  className={cn(buttonClass, active && "border-primary bg-muted")}
                >
                  <span className="block break-words">« {ellipsize(shown, 160)} »</span>
                  {own !== null && (
                    <span className="mt-1.5 block border-l-2 border-border pl-2 text-xs text-muted-foreground">
                      <span className="font-medium">source</span>{" "}
                      <span className="break-words italic">« {ellipsize(paraphrase.excerpt, 200)} »</span>
                    </span>
                  )}
                  <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span className="min-w-0 break-words">{sourceTitle}</span>
                    <span className="rounded-full border border-info/40 bg-info/10 px-2 py-0.5 text-info">
                      <span aria-hidden="true">Confiance {paraphrase.confidence} %</span>
                      <span className="sr-only">Confiance de {paraphrase.confidence} pour cent</span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {info && <p className="break-words text-xs text-muted-foreground">{info}</p>}
    </section>
  );
}
