"use client";

import { Loader2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { patchKeyword } from "./keywords-api";
import { quotedQueryWithPlace } from "./logic";
import { useKeywordRunner } from "./use-keyword-runner";

/**
 * Mots-clés retirés du suivi (leur historique de relevés est conservé) : « Suivre à nouveau » les remet en suivi.
 * Au plafond, le bouton est désactivé ; si le serveur refuse quand même (409), son message s'affiche. Masqué s'il n'y en a pas.
 */
export function RetiredPanel({ siteId, retired, tracked, maxKeywords, readOnly }: { siteId: string; retired: { id: string; query: string; place?: string | null }[]; tracked: number; maxKeywords: number; readOnly: boolean }) {
  const { busy, run } = useKeywordRunner();
  if (retired.length === 0) return null;
  const full = tracked >= maxKeywords;

  return (
    <section aria-label="Mots-clés retirés du suivi" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
      <details>
        <summary className="cursor-pointer py-1 text-lg font-semibold tracking-tight pointer-coarse:py-2.5">Mots-clés retirés du suivi ({retired.length})</summary>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          {readOnly
            ? "Ce site est archivé : ces mots-clés ne peuvent plus être remis en suivi."
            : full
              ? `Le plafond de ${maxKeywords} mots-clés est atteint : retirez-en un autre avant d'en suivre à nouveau.`
              : "Ils ne sont plus relevés, mais leur historique est conservé."}
        </p>
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {retired.map((k) => (
            <li key={k.id} className="inline-flex min-h-8 items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2.5 text-xs pointer-coarse:min-h-10">
              <span className="break-words">
                {k.query}
                {k.place ? <span className="text-muted-foreground"> · {k.place}</span> : null}
              </span>
              {!readOnly ? (
                <Button
                  size="xs"
                  variant="ghost"
                  className="pointer-coarse:h-9"
                  disabled={full || busy !== null}
                  onClick={() => void run(k.id, () => patchKeyword(siteId, k.id, { status: "TRACKED" }), `${quotedQueryWithPlace(k.query, k.place)} est de nouveau suivi`)}
                  aria-label={`Suivre à nouveau ${quotedQueryWithPlace(k.query, k.place)}`}
                >
                  {busy === k.id ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Undo2 data-icon="inline-start" />} Suivre à nouveau
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
