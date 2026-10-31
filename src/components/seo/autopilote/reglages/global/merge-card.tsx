import { Button } from "@/components/ui/button";
import { MERGE_STATE_HINTS, MERGE_STATE_LABELS, mergeTechnicalDetail } from "../labels";
import { TechnicalDetail } from "../technical-detail";
import type { GlobalPolicyDto, MergeState } from "../types";
import { mergeControl, type ImmediateAction } from "./logic";

/** Carte « Fusions automatiques » : état, explication, et bouton pour suspendre ou reprendre. */
export function MergeCard({
  policy,
  mergeState,
  busy = false,
  onAction,
}: {
  policy: Pick<GlobalPolicyDto, "mergeEnabled">;
  mergeState: MergeState;
  busy?: boolean;
  onAction: (action: ImmediateAction) => void;
}) {
  const control = mergeControl(policy, mergeState);
  return (
    <section aria-labelledby="fusions-titre" className="space-y-3 rounded-xl border bg-card p-4">
      <div>
        <h2 id="fusions-titre" className="text-base font-semibold">
          Fusions automatiques
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">Fusionner, c&apos;est mettre en ligne une modification déjà vérifiée.</p>
      </div>
      <div role="status" aria-label="État des fusions automatiques">
        <p className="font-medium">{MERGE_STATE_LABELS[mergeState]}</p>
        <p className="mt-1 max-w-prose break-words text-sm text-muted-foreground">{MERGE_STATE_HINTS[mergeState]}</p>
        <TechnicalDetail text={mergeTechnicalDetail(mergeState)} />
      </div>
      {control.action === "suspendMerge" && (
        <Button type="button" variant="destructive" className="h-10 w-full sm:w-auto" disabled={busy} onClick={() => onAction("suspendMerge")}>
          Suspendre toutes les fusions
        </Button>
      )}
      {control.action === "resumeMerge" && (
        <Button type="button" className="h-10 w-full sm:w-auto" disabled={busy} onClick={() => onAction("resumeMerge")}>
          Reprendre les fusions
        </Button>
      )}
      {control.note && <p className="text-sm text-muted-foreground">{control.note}</p>}
    </section>
  );
}
