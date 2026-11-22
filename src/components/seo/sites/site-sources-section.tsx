"use client";

import { BarChart3, Check, Loader2, Minus, Search, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import type { LinkedRepoDto, SiteDto, SiteFormValues } from "@/lib/seo/sites-types";
import { LinkedRepo } from "./linked-repo";
import { buildPatchBody, guessErrorField, siteToFormValues, SOURCE_KEYS, sourceIsSet, type SiteFormKey } from "./site-form-logic";
import { Ga4Field, GscPropertyField, UmamiWebsiteField } from "./sources-fields";

function SourceCard({ icon: Icon, title, help, connected, children }: { icon: LucideIcon; title: string; help: string; connected: boolean; children: ReactNode }) {
  return (
    <div className="space-y-3 rounded-lg border border-border bg-background p-3 md:p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">{title}</span>
        </h3>
        <Badge variant={connected ? "secondary" : "outline"}>
          {connected ? <Check aria-hidden /> : <Minus aria-hidden />}
          {connected ? "Connecté" : "Non renseigné"}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">{help}</p>
      {children}
    </div>
  );
}

/** Section « Sources de données » : Search Console, GA4 et Umami (un seul bouton « Enregistrer »), puis le dépôt lié en lecture seule. */
export function SiteSourcesSection({ site, repo }: { site: SiteDto; repo: LinkedRepoDto | null }) {
  const router = useRouter();
  const [baseline, setBaseline] = useState<SiteFormValues>(() => siteToFormValues(site));
  const [values, setValues] = useState<SiteFormValues>(baseline);
  const [busy, setBusy] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [problem, setProblem] = useState<{ field: SiteFormKey | null; message: string } | null>(null);

  const set = (key: (typeof SOURCE_KEYS)[number], value: string) => {
    setValues((v) => ({ ...v, [key]: value }));
    setProblem(null);
  };
  const fieldError = (key: SiteFormKey) => (problem?.field === key ? problem.message : null);
  const patch = buildPatchBody(baseline, values, SOURCE_KEYS);
  const dirty = Object.keys(patch).length > 0;

  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const saved = await api<SiteDto & { warnings?: string[] }>(`/api/seo/sites/${site.id}`, { method: "PATCH", body: patch });
      const next = siteToFormValues(saved);
      setBaseline((b) => ({ ...b, gscProperty: next.gscProperty, ga4PropertyId: next.ga4PropertyId, umamiWebsiteId: next.umamiWebsiteId }));
      setValues((v) => ({ ...v, gscProperty: next.gscProperty, ga4PropertyId: next.ga4PropertyId, umamiWebsiteId: next.umamiWebsiteId }));
      setWarnings(saved.warnings ?? []);
      toast.success("Modifications enregistrées");
      router.refresh();
    } catch (err) {
      const message = (err as Error).message;
      setProblem({ field: guessErrorField(message), message });
    } finally {
      setBusy(false);
    }
  };

  const globalError = problem && !problem.field ? problem.message : null;

  return (
    <form
      className="space-y-4"
      noValidate
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-3 2xl:grid-cols-3">
        <SourceCard icon={Search} title="Search Console" help="Les données de Google : requêtes tapées, impressions (affichages dans les résultats) et clics." connected={sourceIsSet(baseline.gscProperty)}>
          <GscPropertyField id="source-gsc" value={values.gscProperty} onChange={(v) => set("gscProperty", v)} domain={site.domain} error={fieldError("gscProperty")} disabled={busy} />
        </SourceCard>
        <SourceCard icon={BarChart3} title="Google Analytics 4" help="Le suivi des visites par Google (GA4) : visiteurs, pages vues et conversions." connected={sourceIsSet(baseline.ga4PropertyId)}>
          <Ga4Field id="source-ga4" value={values.ga4PropertyId} onChange={(v) => set("ga4PropertyId", v)} error={fieldError("ga4PropertyId")} disabled={busy} />
        </SourceCard>
        <SourceCard icon={Users} title="Umami" help="Notre outil de mesure des visites, sans cookie : visiteurs et pages les plus vues." connected={sourceIsSet(baseline.umamiWebsiteId)}>
          <UmamiWebsiteField
            id="source-umami"
            value={values.umamiWebsiteId}
            onChange={(v) => set("umamiWebsiteId", v)}
            domain={site.domain}
            currentSiteId={site.id}
            error={fieldError("umamiWebsiteId")}
            disabled={busy}
          />
        </SourceCard>
      </div>

      <LinkedRepo repo={repo} />

      {warnings.length > 0 && (
        <div role="status" className="space-y-1 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          {warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}
      {globalError && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {globalError}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || !dirty}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          Enregistrer
        </Button>
        {!dirty && <span className="text-xs text-muted-foreground">Aucune modification à enregistrer.</span>}
      </div>
    </form>
  );
}
