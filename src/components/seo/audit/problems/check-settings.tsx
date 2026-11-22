"use client";

/**
 * Réglages d'un contrôle du catalogue : interrupteur Activé / Désactivé et niveau (Erreur, Avertissement, Remarque).
 * Chaque changement part tout de suite (PATCH) ; la réponse 202 annonce un recalcul : toast, puis `router.refresh()`
 * (le bandeau de recalcul de la page prend le relais). Les erreurs s'affichent près du contrôle, en français.
 */
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { AUDIT_SEVERITIES, AUDIT_SEVERITY_LABELS } from "@/lib/seo/audit/types";
import { cn } from "@/lib/utils";
import {
  buildPatchBody,
  checkStatusText,
  defaultSeverityText,
  isSeverityOverridden,
  MSG_INFORMATIONAL,
  parseSeverity,
  patchCheckSetting,
  patchErrorMessage,
  patchSuccessMessage,
  type CheckChange,
  type CheckView,
} from "./check-settings-logic";

/** Enregistre un réglage : état occupé, erreur française, toast et rafraîchissement de la page. */
export function useCheckPatch(siteId: string, check: CheckView) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback(
    async (change: CheckChange) => {
      setBusy(true);
      setError(null);
      try {
        const { recalculating } = await patchCheckSetting(siteId, check.id, buildPatchBody(check, change));
        toast.success(patchSuccessMessage(recalculating));
        router.refresh();
      } catch (e) {
        setError(patchErrorMessage(e));
      } finally {
        setBusy(false);
      }
    },
    [siteId, check, router],
  );

  return { busy, error, apply };
}

function ErrorLine({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="text-xs text-urgent">
      {message}
    </p>
  ) : null;
}

/**
 * Réglages d'un contrôle. `compact` : une ligne par contrôle (libellé + interrupteur + niveau) pour la liste « Gérer les
 * contrôles » ; sinon, bloc complet du détail d'un contrôle (avec « Niveau par défaut » et « Rétablir »).
 */
export function CheckSettings({ siteId, check, compact = false, className }: { siteId: string; check: CheckView; compact?: boolean; className?: string }) {
  const { busy, error, apply } = useCheckPatch(siteId, check);
  const uid = useId();
  const switchId = `${uid}-actif`;
  const levelId = `${uid}-niveau`;

  if (check.informational) {
    return (
      <p className={cn("text-sm text-muted-foreground", className)} role="note">
        {MSG_INFORMATIONAL}
      </p>
    );
  }

  const overridden = isSeverityOverridden(check);
  const select = (
    <NativeSelect
      id={levelId}
      value={check.severity}
      disabled={busy}
      aria-label={compact ? `Niveau de « ${check.label} »` : undefined}
      onChange={(e) => {
        const severity = parseSeverity(e.target.value);
        if (severity) void apply({ kind: "severity", severity });
      }}
      className="w-auto min-w-0"
    >
      {AUDIT_SEVERITIES.map((s) => (
        <option key={s} value={s}>
          {AUDIT_SEVERITY_LABELS[s]}
        </option>
      ))}
    </NativeSelect>
  );
  const toggle = (
    <Switch
      id={switchId}
      checked={check.enabled}
      disabled={busy}
      aria-label={compact ? `${check.enabled ? "Désactiver" : "Activer"} « ${check.label} »` : undefined}
      onCheckedChange={(enabled) => void apply({ kind: "enabled", enabled })}
    />
  );
  const spinner = busy ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Enregistrement en cours" role="status" /> : null;

  if (compact) {
    return (
      <div className={cn("flex min-w-0 flex-col gap-1", className)}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <span className="min-w-0 flex-1 basis-48 text-sm font-medium">{check.label}</span>
          <span className="flex items-center gap-2">
            {toggle}
            <span className="w-20 text-xs text-muted-foreground">{check.enabled ? "Activé" : "Désactivé"}</span>
          </span>
          {select}
          {overridden && (
            <Button type="button" variant="ghost" size="sm" className="pointer-coarse:min-h-10" disabled={busy} onClick={() => void apply({ kind: "reset" })}>
              Rétablir
            </Button>
          )}
          {spinner}
        </div>
        <ErrorLine message={error} />
      </div>
    );
  }

  return (
    <section className={cn("flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4", className)} aria-label={`Réglages : ${check.label}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">Réglages du contrôle</h3>
        <p className="text-xs text-muted-foreground">{checkStatusText(check)}</p>
      </div>
      <div className="flex min-w-0 items-center gap-3 pointer-coarse:min-h-10">
        {toggle}
        <label htmlFor={switchId} className="text-sm">
          {check.enabled ? "Activé : ce contrôle est évalué à chaque audit" : "Désactivé : ce contrôle n'est plus évalué"}
        </label>
        {spinner}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <label htmlFor={levelId} className="text-sm">
          Niveau
        </label>
        {select}
        <span className="text-xs text-muted-foreground">{defaultSeverityText(check)}</span>
        {overridden && (
          <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-10" disabled={busy} onClick={() => void apply({ kind: "reset" })}>
            Rétablir
          </Button>
        )}
      </div>
      <ErrorLine message={error} />
    </section>
  );
}

/** Ligne d'un contrôle désactivé : libellé, bouton « Réactiver » (état occupé, erreur près du contrôle). */
export function DisabledCheckRow({ siteId, check, onOpen }: { siteId: string; check: CheckView; onOpen?: (checkId: string) => void }) {
  const { busy, error, apply } = useCheckPatch(siteId, check);
  return (
    <li className="flex min-w-0 flex-col gap-1 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        {onOpen ? (
          <button
            type="button"
            onClick={() => onOpen(check.id)}
            className="min-w-0 flex-1 basis-48 text-left text-sm font-medium outline-none hover:underline focus-visible:underline pointer-coarse:py-2"
          >
            {check.label}
          </button>
        ) : (
          <span className="min-w-0 flex-1 basis-48 text-sm font-medium">{check.label}</span>
        )}
        <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-10" disabled={busy} onClick={() => void apply({ kind: "enabled", enabled: true })}>
          {busy && <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden />}
          Réactiver
        </Button>
      </div>
      <ErrorLine message={error} />
    </li>
  );
}
