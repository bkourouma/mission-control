"use client";

/** Aperçu du rapport ENREGISTRÉ sur une période au choix, dans un cadre isolé (aucun script). */
import { useEffect, useId, useRef, useState } from "react";
import { Panel } from "@/components/seo/rank/panel";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { isAbortError } from "@/components/seo/writing/service-error";
import { PERIOD_PRESETS, PERIOD_PRESET_LABELS, periodFor, type PeriodPreset, type SeoReportDto } from "@/lib/seo/reports/types";
import type { ReportsPreviewApi } from "./api-types";

export function ReportPreviewPanel({ report, api }: { report: SeoReportDto; api: ReportsPreviewApi }) {
  const uid = useId();
  const [preset, setPreset] = useState<PeriodPreset>(report.periodPreset);
  const [html, setHtml] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Seule la dernière demande compte : une réponse tardive d'une demande précédente est ignorée.
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current = -1;
    },
    [],
  );

  const show = async () => {
    const mine = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const preview = await api.getPreview(report.id, periodFor(preset, new Date()));
      if (request.current === mine) setHtml(preview.html);
    } catch (e) {
      if (isAbortError(e) || request.current !== mine) return;
      setHtml(null);
      setError(e instanceof Error && e.message ? e.message : "L'aperçu n'a pas pu être affiché. Réessayez dans un instant.");
    } finally {
      if (request.current === mine) setLoading(false);
    }
  };

  return (
    <Panel title="Aperçu" description="L'aperçu montre le rapport enregistré : enregistrez vos modifications avant de l'afficher.">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-sm">
          <Label htmlFor={`${uid}-period`}>Période de l&apos;aperçu</Label>
          <NativeSelect id={`${uid}-period`} value={preset} onChange={(e) => setPreset(e.target.value as PeriodPreset)}>
            {PERIOD_PRESETS.map((p) => (
              <option key={p} value={p}>
                {PERIOD_PRESET_LABELS[p]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button type="button" onClick={show} disabled={loading}>
          {loading ? "Chargement…" : "Afficher l'aperçu"}
        </Button>
      </div>
      {loading ? (
        <div role="status" aria-label="Chargement de l'aperçu" className="space-y-2">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-[60vh] w-full" />
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-urgent">
          {error}
        </p>
      ) : null}
      {html !== null && !loading ? (
        <iframe title={`Aperçu du rapport « ${report.name} »`} sandbox="" srcDoc={html} className="block min-h-[70vh] w-full rounded-lg border border-border bg-white" />
      ) : null}
    </Panel>
  );
}
