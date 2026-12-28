"use client";

import { failureMessage } from "@/components/ui/failure-message";
import { Rocket } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api-client";
import { ago } from "@/lib/format";
import { useAutopilot, useInvalidateSeo } from "@/lib/seo-hooks";
import type { AutopilotDto } from "@/lib/types";

const INTERVALS = [
  [3, "tous les 3 jours"],
  [7, "chaque semaine"],
  [14, "toutes les 2 semaines"],
  [30, "chaque mois"],
] as const;
const PER_ANALYSIS = [
  [0, "aucune (rapport seulement)"],
  [1, "1 proposition de modification (PR)"],
  [2, "2 propositions de modification (PR)"],
  [3, "3 propositions de modification (PR)"],
  [5, "5 propositions de modification (PR)"],
] as const;
const OPEN_PRS = [3, 5, 10, 20] as const;
const BUDGETS = [5, 10, 15, 30, 60] as const;

/** Une valeur déjà enregistrée mais absente de la liste proposée reste choisissable. */
const withCurrent = <T extends number>(values: readonly T[], current: number): number[] => (values.includes(current as T) ? [...values] : [...values, current].sort((a, b) => a - b));

/**
 * Pilote automatique : Claude analyse le site à intervalle régulier puis ouvre des pull requests pour ses meilleures
 * recommandations, sans clic. Le pilote ne fusionne jamais lui-même (le dépôt du site peut toutefois le faire). Désactivé tant qu'on ne l'allume pas.
 */
export function SeoAutopilotPanel({ siteId }: { siteId: string }) {
  const { data, isPending, isFetching, refetch } = useAutopilot(siteId);
  const invalidate = useInvalidateSeo();
  const [saving, setSaving] = useState(false);
  const [confirmPause, setConfirmPause] = useState(false);

  /** Laisse remonter l'échec : la confirmation de mise en pause l'affiche elle-même. */
  const apply = async (patch: Partial<Pick<AutopilotDto, "enabled" | "intervalDays" | "maxPerAnalysis" | "maxOpenPrs" | "monthlyBudgetUsd">>) => {
    setSaving(true);
    try {
      await api<AutopilotDto>(`/api/analytics/${siteId}/autopilot`, { method: "PUT", body: patch });
      invalidate(siteId);
      if (patch.enabled !== undefined) toast.success(patch.enabled ? "Pilote automatique activé" : "Pilote automatique en pause");
    } finally {
      setSaving(false);
    }
  };
  const save = (patch: Parameters<typeof apply>[0]) => apply(patch).catch((err) => void toast.error((err as Error).message));

  if (isPending) {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Chargement du pilote automatique">
        <Skeleton className="h-5 w-56" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  if (!data) return <ErrorState title="Impossible de charger le pilote automatique" onRetry={() => void refetch()} retrying={isFetching} />;
  const blocked = !data.repo && !data.enabled;

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <Label htmlFor="autopilot-on" className="flex items-center gap-1.5 text-sm font-medium">
            <Rocket className="size-4 text-muted-foreground" aria-hidden /> Activer le pilote automatique
          </Label>
          <p id="autopilot-help" className="text-xs text-muted-foreground">
            Claude analyse ce site à intervalle régulier, puis ouvre des propositions de modification (PR) pour ses meilleures recommandations. Rien n&apos;est fusionné ni mis en ligne sans votre relecture, sauf si le dépôt du site fusionne automatiquement.
          </p>
        </div>
        <Switch id="autopilot-on" aria-describedby="autopilot-help" checked={data.enabled} disabled={saving || blocked} onCheckedChange={(enabled) => (enabled ? void save({ enabled }) : setConfirmPause(true))} />
      </div>

      <ConfirmDialog
        open={confirmPause}
        onOpenChange={setConfirmPause}
        title="Mettre le pilote automatique en pause ?"
        description="Claude n'analysera plus ce site tout seul. Vous pourrez réactiver le pilote à tout moment."
        confirmLabel="Mettre en pause"
        errorMessage={failureMessage("La mise en pause du pilote automatique a échoué.")}
        onConfirm={() => apply({ enabled: false })}
      />

      {blocked && <Alert variant="info">Choisissez d&apos;abord le dépôt du code de ce site ci-dessus : c&apos;est là que les propositions de modification (PR) seront ouvertes.</Alert>}

      {data.enabled && (
        <>
          <dl className="grid gap-3 sm:grid-cols-2" aria-busy={saving}>
            <Field label="Délai entre deux analyses" htmlFor="autopilot-interval">
              <NativeSelect id="autopilot-interval" value={data.intervalDays} disabled={saving} onChange={(e) => void save({ intervalDays: Number(e.target.value) })}>
                {[...INTERVALS, ...(INTERVALS.some(([d]) => d === data.intervalDays) ? [] : ([[data.intervalDays, `tous les ${data.intervalDays} jours`]] as const))].map(([d, label]) => (
                  <option key={d} value={d}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Confié à Claude par analyse" htmlFor="autopilot-per">
              <NativeSelect id="autopilot-per" value={data.maxPerAnalysis} disabled={saving} onChange={(e) => void save({ maxPerAnalysis: Number(e.target.value) })}>
                {PER_ANALYSIS.map(([n, label]) => (
                  <option key={n} value={n}>
                    {label}
                  </option>
                ))}
                {!PER_ANALYSIS.some(([n]) => n === data.maxPerAnalysis) && <option value={data.maxPerAnalysis}>{data.maxPerAnalysis} propositions de modification (PR)</option>}
              </NativeSelect>
            </Field>
            <Field label="Propositions de modification (PR) ouvertes au maximum" htmlFor="autopilot-open">
              <NativeSelect id="autopilot-open" value={data.maxOpenPrs} disabled={saving} onChange={(e) => void save({ maxOpenPrs: Number(e.target.value) })}>
                {withCurrent(OPEN_PRS, data.maxOpenPrs).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Budget du mois (Claude)" htmlFor="autopilot-budget">
              <NativeSelect id="autopilot-budget" value={data.monthlyBudgetUsd} disabled={saving} onChange={(e) => void save({ monthlyBudgetUsd: Number(e.target.value) })}>
                {withCurrent(BUDGETS, data.monthlyBudgetUsd).map((n) => (
                  <option key={n} value={n}>
                    {n} $
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </dl>
          <p className="text-xs text-muted-foreground">
            {data.repo && <>Propositions de modification (PR) sur {data.repo}. </>}
            Dépensé ce mois : {data.spentThisMonthUsd.toFixed(2).replace(".", ",")} $ sur {data.monthlyBudgetUsd} $.
            {data.lastRunAt ? ` Dernière analyse ${ago(data.lastRunAt)}.` : ""}
            {data.nextRunAt && !data.due ? ` Prochaine le ${new Date(data.nextRunAt).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}.` : " Prochaine analyse dans les minutes qui viennent."}
          </p>
        </>
      )}

      {data.lastNote && (
        <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground [overflow-wrap:anywhere]" role="status">
          {data.lastNote}
        </p>
      )}
    </div>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt>
        <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">
          {label}
        </label>
      </dt>
      <dd>{children}</dd>
    </div>
  );
}
