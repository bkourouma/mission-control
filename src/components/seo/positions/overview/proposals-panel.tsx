"use client";

import { Check, Loader2, RotateCcw } from "lucide-react";
import { pageLabel } from "@/components/seo/rank/url-text";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Button } from "@/components/ui/button";
import type { ProposedKeyword } from "@/lib/seo/rank-metrics-types";
import { patchKeyword, type KeywordStatus } from "./keywords-api";
import { quotedQueryWithPlace } from "./logic";
import { useKeywordRunner } from "./use-keyword-runner";

/** `q` : requête entre guillemets, avec son lieu propre s'il en a un (`quotedQueryWithPlace`). */
const MESSAGES: Record<KeywordStatus, (q: string) => string> = {
  TRACKED: (q) => `${q} est suivi`,
  REJECTED: (q) => `${q} est écarté : Claude ne le proposera plus`,
  PROPOSED: (q) => `${q} est de nouveau proposé`,
};

/** Propositions de l'Agent SEO (Suivre / Écarter) et mots-clés écartés (Remettre en proposition). Masqué s'il n'y a rien. */
export function ProposalsPanel({
  siteId,
  proposals,
  rejected,
  tracked,
  maxKeywords,
  readOnly,
}: {
  siteId: string;
  proposals: ProposedKeyword[];
  rejected: { id: string; query: string; place?: string | null }[];
  tracked: number;
  /** Plafond réel de mots-clés suivis, reçu du serveur. */
  maxKeywords: number;
  readOnly: boolean;
}) {
  const { busy, run } = useKeywordRunner();
  if (proposals.length === 0 && rejected.length === 0) return null;
  const full = tracked >= maxKeywords;
  const decide = (k: { id: string; query: string; place?: string | null }, status: KeywordStatus) =>
    run(k.id, () => patchKeyword(siteId, k.id, { status }), MESSAGES[status](quotedQueryWithPlace(k.query, k.place)));

  return (
    <section aria-label="Propositions de l'Agent SEO" className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-3 sm:p-4">
      <SectionHeader
        as="h2"
        title="Proposés par Claude"
        description={
          readOnly
            ? "Ce site est archivé : les propositions ne peuvent plus être suivies ni écartées."
            : full
              ? `Le plafond de ${maxKeywords} mots-clés est atteint : retirez-en un avant d'en suivre un nouveau.`
              : "Choisissez ceux qui deviennent des mots-clés suivis : ils seront relevés chaque semaine."
        }
      />
      {proposals.length > 0 ? (
        <ul className="space-y-2">
          {proposals.map((k) => (
            <li key={k.id} className="flex flex-wrap items-start gap-3 rounded-lg border border-border bg-background/60 p-3">
              <div className="min-w-0 flex-1 basis-60 space-y-1">
                <p className="text-sm font-medium break-words">
                  {k.query}
                  {k.place ? <span className="font-normal text-muted-foreground"> · {k.place}</span> : null}
                </p>
                {k.reason ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    <span className="font-medium text-foreground">Pourquoi Claude le propose : </span>
                    {k.reason}
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  {k.page ? (
                    <>
                      Page : <span className="font-mono break-all">{pageLabel(k.page)}</span>
                    </>
                  ) : (
                    "Page à créer"
                  )}
                </p>
              </div>
              {!readOnly ? (
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" className="pointer-coarse:h-10" aria-label={`Suivre ${quotedQueryWithPlace(k.query, k.place)}`} disabled={full || busy !== null} onClick={() => void decide(k, "TRACKED")}>
                    {busy === k.id ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Check data-icon="inline-start" />} Suivre
                  </Button>
                  <Button size="sm" variant="ghost" className="pointer-coarse:h-10" aria-label={`Écarter ${quotedQueryWithPlace(k.query, k.place)}`} disabled={busy !== null} onClick={() => void decide(k, "REJECTED")}>
                    Écarter
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Aucune proposition en attente.</p>
      )}
      {rejected.length > 0 ? (
        <details className="text-sm">
          <summary className="cursor-pointer py-1 text-muted-foreground pointer-coarse:py-2.5">Mots-clés écartés ({rejected.length})</summary>
          <p className="my-2 text-xs text-muted-foreground">Claude ne repropose plus ces mots-clés.{readOnly ? "" : " Remettez-en un en proposition si vous changez d'avis."}</p>
          <ul className="flex flex-wrap gap-1.5">
            {rejected.map((k) => (
              <li key={k.id} className="inline-flex min-h-8 items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2.5 text-xs pointer-coarse:min-h-10">
                <span className="break-words">
                  {k.query}
                  {k.place ? <span className="text-muted-foreground"> · {k.place}</span> : null}
                </span>
                {!readOnly ? (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    className="pointer-coarse:size-9"
                    disabled={busy !== null}
                    onClick={() => void decide(k, "PROPOSED")}
                    title={`Remettre ${quotedQueryWithPlace(k.query, k.place)} dans les propositions`}
                    aria-label={`Remettre ${quotedQueryWithPlace(k.query, k.place)} dans les propositions`}
                  >
                    {busy === k.id ? <Loader2 className="animate-spin" /> : <RotateCcw />}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
