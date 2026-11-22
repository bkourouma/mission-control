import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { NoAuditState } from "../empty-states";
import { IsolateShell } from "./isolate-shell";
import { PrintButton } from "./print-button";
import { PrintStyles } from "./print-styles";
import { SyntheseSheet } from "./synthese-sheet";
import type { SyntheseView } from "./synthese-logic";

/** Ce que la page peut montrer : la synthèse, l'absence d'audit, ou un message du moteur (audit purgé, non terminé). */
export type SyntheseState = { kind: "ok"; view: SyntheseView; recalculating?: boolean } | { kind: "empty" } | { kind: "message"; text: string };

/**
 * Document plein écran : recouvre la coquille du module (barre latérale, onglets) à l'écran et seul s'imprime (voir print-styles.tsx).
 * Barre d'outils (retour, impression) masquée à l'impression.
 */
export function SyntheseDocument({ siteId, state }: { siteId: string; state: SyntheseState }) {
  return (
    <div data-synthese-root="" className="fixed inset-0 z-50 overflow-auto bg-background text-foreground print:bg-white print:text-black">
      <PrintStyles />
      <IsolateShell />
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-border bg-background/95 px-4 py-2 backdrop-blur print:hidden">
        <Link href={`/seo/${encodeURIComponent(siteId)}/audit`} className={cn(buttonVariants({ variant: "ghost" }), "h-8 pointer-coarse:h-10")}>
          <ArrowLeft aria-hidden />
          Retour à l&apos;audit
        </Link>
        {state.kind === "ok" && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="hidden text-xs text-muted-foreground sm:block">Dans la fenêtre d&apos;impression, choisissez « Enregistrer au format PDF ».</p>
            <PrintButton />
          </div>
        )}
      </div>
      <div className="p-4 md:p-8 print:p-0">
        {state.kind === "ok" ? (
          <>
            {state.recalculating && (
              <p role="status" className="mx-auto mb-4 max-w-4xl rounded-lg border border-high/40 bg-high/5 p-3 text-xs print:hidden">
                Un recalcul des problèmes est en cours : les chiffres ci-dessous peuvent encore changer. Rechargez la page dans une minute avant d&apos;imprimer.
              </p>
            )}
            <SyntheseSheet view={state.view} />
          </>
        ) : (
          // Sans feuille (qui porte son propre h1), le document isolé garde un titre : IsolateShell rend le h1 du
          // layout (« Audit technique ») inerte et invisible aux lecteurs d'écran.
          <div className="mx-auto max-w-xl space-y-4">
            <h1 className="text-xl font-semibold tracking-tight">Synthèse de l&apos;audit</h1>
            {state.kind === "empty" ? (
              <NoAuditState />
            ) : (
              <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm">
                {state.text}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
