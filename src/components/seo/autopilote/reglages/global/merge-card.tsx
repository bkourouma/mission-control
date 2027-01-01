import { CirclePause, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MERGE_STATE_HINTS, MERGE_STATE_LABELS, mergeTechnicalDetail } from "../labels";
import { TechnicalDetail } from "../technical-detail";
import { PendingNote } from "./pending-note";
import type { GlobalPolicyDto, MergeState } from "../types";
import { mergeControl, type ImmediateAction } from "./logic";

/** Carte « Fusions automatiques » : état, explication, et bouton pour suspendre ou reprendre. */
export function MergeCard({
  policy,
  mergeState,
  busy = false,
  blocked = false,
  onAction,
}: {
  policy: Pick<GlobalPolicyDto, "mergeEnabled">;
  mergeState: MergeState;
  /** « Suspendre » ou « Reprendre les fusions » est parti et attend sa réponse. */
  busy?: boolean;
  /** « Tout couper » ou « Rallumer » attend sa réponse. */
  blocked?: boolean;
  onAction: (action: ImmediateAction) => void;
}) {
  const control = mergeControl(policy, mergeState);
  const merging = mergeState === "ACTIVE";
  return (
    <section aria-labelledby="fusions-titre" className={cn("space-y-3 rounded-xl border bg-card p-4 md:p-5", merging && "border-2 border-warning/60")}>
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="fusions-titre" className="type-section-title">
            Fusions automatiques
          </h2>
          <Badge variant={merging ? "warning" : "secondary"}>
            {merging ? <TriangleAlert aria-hidden /> : <CirclePause aria-hidden />}
            {merging ? "En marche" : "À l'arrêt"}
          </Badge>
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground">Fusionner, c&apos;est mettre en ligne une modification déjà vérifiée.</p>
      </div>
      <div role="status" aria-label="État des fusions automatiques">
        <p className="font-medium">{MERGE_STATE_LABELS[mergeState]}</p>
        <p className="mt-1 max-w-prose break-words text-sm text-muted-foreground">{MERGE_STATE_HINTS[mergeState]}</p>
        <TechnicalDetail text={mergeTechnicalDetail(mergeState)} />
      </div>
      {(control.action !== null || merging) && (
        <div className="max-w-prose rounded-lg bg-surface-sunken px-3 py-2 text-sm">
          <p className="font-medium">{merging ? "Ce qui se passe tant qu'elles sont en marche" : "Ce qui se passera si vous les reprenez"}</p>
          <p className="mt-1">
            Sur tous les sites où l&apos;autopilote travaille et où les fusions sont autorisées, une modification vérifiée, dont les contrôles sont verts, est
            mise en ligne sur le site public sans vous demander, dans la limite des plafonds par jour. Une fois en ligne, elle n&apos;est retirée que par un
            retour arrière.
          </p>
        </div>
      )}
      {control.action === "suspendMerge" && (
        <Button type="button" variant="destructive" className="w-full sm:w-auto" loading={busy} disabled={blocked} onClick={() => onAction("suspendMerge")}>
          Suspendre toutes les fusions
        </Button>
      )}
      {control.action === "resumeMerge" && (
        <Button type="button" className="w-full sm:w-auto" loading={busy} disabled={blocked} onClick={() => onAction("resumeMerge")}>
          Reprendre les fusions
        </Button>
      )}
      <div role="status">
        <PendingNote active={(busy || blocked) && control.action !== null} />
      </div>
      {control.note && <p className="text-sm text-muted-foreground">{control.note}</p>}
    </section>
  );
}
