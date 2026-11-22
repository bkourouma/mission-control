"use client";

import { Loader2, Pencil, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { SectionHeader } from "@/components/seo/ui";
import { api } from "@/lib/api-client";
import { AUDIT_REPORT_LABELS, AUDIT_SEVERITIES, AUDIT_SEVERITY_LABELS } from "@/lib/seo/audit/types";
import { SeverityBadge } from "../severity-badge";
import {
  buildEnabledPatch,
  buildRenamePatch,
  buildSeverityPatch,
  counterText,
  customCheckPagesHref,
  customCheckUrl,
  CUSTOM_CHECK_NAME_LIMIT,
  explorerHref,
  updatedLabel,
  type CustomCheckView,
  type PatchBodyResult,
} from "./custom-checks-logic";

const FILTER_ERROR_TEXT = "Le filtre de ce contrôle est devenu illisible : il ne s'applique plus. Supprimez-le puis recréez-le depuis l'explorateur.";
const SAVED_TEXT = "Contrôle enregistré : recalcul de l'audit en cours";

function CheckRow({ siteId, check }: { siteId: string; check: CustomCheckView }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(check.name);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const broken = check.filterError !== null;

  async function run(call: () => Promise<unknown>, message: string): Promise<void> {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await call();
      toast.success(message);
      setDone(message);
      setRenaming(false);
      setConfirming(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "L'opération a échoué.");
    } finally {
      setBusy(false);
    }
  }

  function patch(r: PatchBodyResult): Promise<void> {
    if (!r.ok) {
      setError(r.error);
      return Promise.resolve();
    }
    return run(() => api(customCheckUrl(siteId, check.id), { method: "PATCH", body: r.body }), SAVED_TEXT);
  }
  const remove = (): Promise<void> => run(() => api(customCheckUrl(siteId, check.id), { method: "DELETE" }), "Contrôle supprimé : recalcul de l'audit en cours");

  return (
    <li className="space-y-2 px-4 py-3" aria-busy={busy}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {renaming ? (
          <form
            className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void patch(buildRenamePatch(name));
            }}
          >
            <Input aria-label="Nom du contrôle" value={name} maxLength={CUSTOM_CHECK_NAME_LIMIT} disabled={busy} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 basis-48" />
            <Button type="submit" size="sm" className="pointer-coarse:min-h-10" disabled={busy}>
              Enregistrer
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="pointer-coarse:min-h-10"
              disabled={busy}
              onClick={() => {
                setRenaming(false);
                setName(check.name);
                setError(null);
              }}
            >
              Annuler
            </Button>
          </form>
        ) : (
          <>
            <h3 className="min-w-0 break-words text-sm font-medium">{check.name}</h3>
            <SeverityBadge severity={check.severity} />
            <span className={check.enabled && !broken ? "text-xs font-medium text-ok" : "text-xs text-muted-foreground"}>{broken ? "Inactif (filtre illisible)" : check.enabled ? "Actif" : "Inactif"}</span>
          </>
        )}
        {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" role="status" aria-label="Enregistrement en cours" />}
      </div>

      {broken ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-high/40 bg-high/10 px-3 py-2 text-xs text-foreground">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-high" aria-hidden />
          <span>
            {FILTER_ERROR_TEXT}
            {check.filterError ? <span className="mt-1 block break-words text-muted-foreground">Cause : {check.filterError}</span> : null}
          </span>
        </p>
      ) : (
        <p className="break-words text-xs text-muted-foreground">{check.filterSummary ?? "Filtre vide."}</p>
      )}

      <p className="text-xs text-muted-foreground">
        {check.report ? `Rapport : ${AUDIT_REPORT_LABELS[check.report]}` : "Sans rapport"} · Modifié le {updatedLabel(check.updatedAt)}
      </p>

      {error && (
        <p role="alert" className="text-xs text-urgent">
          {error}
        </p>
      )}
      {done && !error && (
        <p role="status" className="text-xs text-ok">
          {done}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {!broken && (
          <>
            <label className="flex min-h-6 items-center gap-2 pointer-coarse:min-h-10">
              <Switch size="sm" checked={check.enabled} disabled={busy} onCheckedChange={(v) => void patch(buildEnabledPatch(v))} />
              <span className="text-xs">{check.enabled ? "Désactiver" : "Activer"}</span>
            </label>
            <NativeSelect aria-label="Niveau" value={check.severity} disabled={busy} onChange={(e) => void patch(buildSeverityPatch(e.target.value))} className="w-auto">
              {AUDIT_SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {AUDIT_SEVERITY_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
            {!renaming && (
              <Button type="button" size="sm" variant="outline" className="pointer-coarse:min-h-10" disabled={busy} onClick={() => setRenaming(true)}>
                <Pencil aria-hidden /> Renommer
              </Button>
            )}
            <Link href={customCheckPagesHref(siteId, check.checkId)} className="inline-flex min-h-6 items-center text-xs text-primary underline-offset-4 hover:underline pointer-coarse:min-h-10">
              Voir les pages concernées
            </Link>
          </>
        )}
        {confirming ? (
          <>
            <span role="status" className="text-xs text-muted-foreground">
              La suppression est définitive.
            </span>
            <Button type="button" size="sm" variant="destructive" className="pointer-coarse:min-h-10" disabled={busy} onClick={() => void remove()}>
              Confirmer la suppression
            </Button>
            <Button type="button" size="sm" variant="outline" className="pointer-coarse:min-h-10" disabled={busy} onClick={() => setConfirming(false)}>
              Annuler
            </Button>
          </>
        ) : (
          <Button type="button" size="sm" variant="destructive" className="pointer-coarse:min-h-10" disabled={busy} onClick={() => setConfirming(true)}>
            Supprimer
          </Button>
        )}
      </div>
    </li>
  );
}

/** Section « Contrôles personnalisés » : liste et gestion des filtres enregistrés de l'explorateur. */
export function CustomChecksPanel({ siteId, checks, actions }: { siteId: string; checks: CustomCheckView[]; actions?: ReactNode }) {
  return (
    <section aria-label="Contrôles personnalisés" className="space-y-3">
      <SectionHeader as="h2" title="Contrôles personnalisés" description={counterText(checks.length)} actions={actions} />
      {checks.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          <p>Vous n&apos;avez pas encore de contrôle personnalisé.</p>
          <p className="mt-1">Créez un contrôle depuis l&apos;explorateur de pages : filtrez, puis « Enregistrer comme contrôle ».</p>
          <Link href={explorerHref(siteId)} className="mt-2 inline-flex min-h-6 items-center text-primary underline-offset-4 hover:underline pointer-coarse:min-h-10">
            Ouvrir l&apos;explorateur de pages
          </Link>
        </div>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {checks.map((c) => (
            <CheckRow key={c.id} siteId={siteId} check={c} />
          ))}
        </ul>
      )}
    </section>
  );
}
