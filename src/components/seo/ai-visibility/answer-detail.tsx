"use client";

import { AlertTriangle, ExternalLink, X } from "lucide-react";
import { useId, useState } from "react";
import { InfoTip } from "../ui/info-tip";
import { Button } from "@/components/ui/button";
import type { VisibilityModelDto, VisibilityResultDetailDto } from "@/lib/seo/ai-visibility/api-types";
import { cn } from "@/lib/utils";
import { effectiveSentiment } from "@/lib/seo/ai-visibility/brand-insights";
import { brandRankLabel, formatRunDate, mentionLabel, modelLabelOf, safeHttpUrl, sentimentLabel, sourceRankLabel } from "./logic";
import { plainMessage } from "./masked-message";

export const ANSWER_WARNING = "Réponse d'un modèle d'IA : à vérifier, elle peut être inexacte.";

/**
 * Détail d'une réponse. Le contenu du modèle est une donnée NON FIABLE : rendu uniquement comme texte (jamais en HTML ni en
 * Markdown), tronqué visuellement mais complet dans la page pour les lecteurs d'écran. Les liens n'acceptent que http(s).
 */
export function AnswerDetail({
  detail,
  models,
  siteDomain,
  onClose,
}: {
  detail: VisibilityResultDetailDto;
  models: VisibilityModelDto[];
  siteDomain: string;
  onClose?: () => void;
}) {
  const uid = useId();
  const [expanded, setExpanded] = useState(false);
  const { result, runDate } = detail;
  const failed = result.state === "FAILED";
  const rank = sourceRankLabel(result.sourceRank);
  const site = siteDomain.toLowerCase().replace(/^www\./, "");

  return (
    <section aria-labelledby={`${uid}-title`} className="relative rounded-xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${uid}-title`} className="text-base font-semibold">
            Détail de la réponse
          </h2>
          <p className="mt-1 break-words text-sm">{result.promptText}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {modelLabelOf(models, result.model)} · relevé du {formatRunDate(runDate)}
          </p>
        </div>
        {onClose && (
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Fermer le détail de la réponse">
            <X aria-hidden />
          </Button>
        )}
      </div>

      {failed ? (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>Échec : {plainMessage(result.error) ?? "le modèle n'a pas pu répondre."} Cette réponse ne compte pas dans le score.</span>
        </p>
      ) : (
        <>
          <p className="mt-3 text-sm font-medium">
            {mentionLabel(result.kind)}
            {rank && result.kind !== "text" && result.kind !== "none" ? ` (${rank})` : ""}
          </p>

          <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <div>
              <dt className="inline text-muted-foreground">Rang de la marque dans le texte : </dt>
              <dd className="inline font-medium">
                {brandRankLabel(result.brandRank) ?? (result.kind === "text" || result.kind === "both" ? "non évalué" : "non nommée dans le texte")}
              </dd>
            </div>
            <div>
              <dt className="inline text-muted-foreground">
                Tonalité estimée
                <InfoTip label="tonalité estimée" text="Estimation automatique à partir des mots des phrases qui parlent de votre site (lexique simple, sans appel supplémentaire à l'IA). Elle peut se tromper, notamment en cas d'ironie : lisez la réponse pour en juger." />
                {" : "}
              </dt>
              <dd className="inline font-medium">{effectiveSentiment(result.brandRank, result.sentiment)
                  ? sentimentLabel(result.sentiment)
                  : result.kind === "none" || result.kind === "source"
                    ? "non évaluée (marque non nommée dans le texte)"
                    : "non évaluée"}</dd>
            </div>
          </dl>

          <p className="mt-3 flex items-start gap-2 rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {ANSWER_WARNING}
          </p>
          <blockquote className="mt-2 rounded-md border-l-2 border-border pl-3">
            {/* Texte brut : React échappe tout. line-clamp coupe l'affichage seulement, le texte entier reste dans la page. */}
            <p className={cn("whitespace-pre-line break-words text-sm", !expanded && "line-clamp-5")}>{result.excerpt || "Aucun extrait disponible."}</p>
            {result.excerpt.length > 240 && (
              <button
                type="button"
                onClick={() => setExpanded((e) => !e)}
                aria-expanded={expanded}
                className="mt-1 rounded text-xs text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
              >
                {expanded ? "Réduire l'extrait" : "Afficher tout l'extrait"}
              </button>
            )}
          </blockquote>

          <h3 className="mt-4 flex items-center gap-1 text-sm font-semibold">
            Sources citées ({result.sources.length})
            <InfoTip label="sources citées" text="Les pages web que le modèle indique avoir consultées pour répondre. Être cité dans ces sources, c'est apparaître comme référence derrière la réponse, même si le texte ne vous nomme pas." />
          </h3>
          {result.sources.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">Le modèle n&apos;a cité aucune source.</p>
          ) : (
            <ol className="mt-2 space-y-1.5 text-sm">
              {result.sources.map((s) => {
                const href = safeHttpUrl(s.url);
                const mine = s.host === site || s.host.endsWith(`.${site}`);
                const label = s.title || s.host;
                return (
                  <li key={`${s.rank}-${s.url}`} className="flex min-w-0 items-baseline gap-2">
                    <span className="w-5 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{s.rank}.</span>
                    <span className="min-w-0 break-words">
                      {href ? (
                        <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-baseline gap-1 text-primary underline-offset-4 hover:underline">
                          {label}
                          <ExternalLink className="size-3 shrink-0 self-center" aria-hidden />
                          <span className="sr-only">(s&apos;ouvre dans un nouvel onglet)</span>
                        </a>
                      ) : (
                        <span>{label}</span>
                      )}
                      <span className="text-xs text-muted-foreground"> · {s.host}</span>
                      {mine && <span className="ml-1.5 rounded-md bg-muted px-1.5 py-0.5 text-xs">Votre site</span>}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}

          <h3 className="mt-4 text-sm font-semibold">Concurrents cités</h3>
          {result.competitors.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">Aucun concurrent suivi n&apos;est cité dans cette réponse.</p>
          ) : (
            <ul className="mt-2 space-y-1 text-sm">
              {result.competitors.map((c) => {
                const rankLabel = sourceRankLabel(c.sourceRank);
                return (
                  <li key={c.domain} className="break-words">
                    <span className="font-medium">{c.domain}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {mentionLabel(c.kind)}
                      {rankLabel && c.kind !== "text" ? ` (${rankLabel})` : ""}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
