import Link from "next/link";
import { ArrowLeft, Ban, CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { InfoTip, formatCount } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { AUDIT_SEVERITIES, AUDIT_SEVERITY_LABELS, type AuditReportId, type AuditSeverity } from "@/lib/seo/audit/types";
import { CheckExplainerCompact } from "../check-explainer";
import { DistributionBars } from "../distribution-bars";
import { NoAuditState, PurgedAuditState } from "../empty-states";
import { newCountText, pagesText } from "../issues-logic";
import { ReportCards } from "../report-cards";
import { SeverityBadge } from "../severity-badge";
import { SEVERITY_BADGE } from "../tones";
import type { ReportSummaryView } from "../types";
import type { ReportDetailView, ReportsData } from "./reports-data";
import { CheckPagesToggle } from "./reports-containers";
import {
  LINKS_TRUNCATED_TEXT,
  checkProblemsHref,
  countChecksByState,
  reportsHref,
  schemaBarWidth,
  showLinksCaution,
  type ReportCheckView,
  type SchemaTypesView,
} from "./reports-logic";

const PLURIEL: Record<AuditSeverity, string> = { ERROR: "Erreurs", WARNING: "Avertissements", NOTICE: "Remarques" };

/** Mise en garde : le robot a plafonné les liens de certaines pages. */
export function LinksCaution({ className }: { className?: string }) {
  return (
    <p role="note" className={cn("flex items-start gap-2 rounded-xl border border-high/40 bg-high/5 p-3 text-sm", className)}>
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-high" aria-hidden />
      <span>{LINKS_TRUNCATED_TEXT}</span>
    </p>
  );
}

/** Pastilles Erreurs / Avertissements / Remarques d'un rapport (nombre d'occurrences). */
export function SeverityPills({ summary }: { summary: Pick<ReportSummaryView, "errors" | "warnings" | "notices"> }) {
  const counts: Record<AuditSeverity, number> = { ERROR: summary.errors, WARNING: summary.warnings, NOTICE: summary.notices };
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Problèmes par niveau">
      {AUDIT_SEVERITIES.map((sev) => (
        <li key={sev} className={cn("inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium", SEVERITY_BADGE[sev])}>
          <span title={AUDIT_SEVERITY_LABELS[sev]}>{PLURIEL[sev]}</span>
          <span className="tabular-nums">{formatCount(counts[sev])}</span>
        </li>
      ))}
    </ul>
  );
}

/** Sélecteur de rapport : liens compacts pour passer d'un rapport à l'autre sans repasser par la grille. */
export function ReportSelector({ siteId, reports, current }: { siteId: string; reports: ReportSummaryView[]; current: AuditReportId }) {
  return (
    <nav aria-label="Rapports thématiques">
      <ul className="flex flex-wrap gap-2">
        {reports.map((r) => {
          const total = r.errors + r.warnings + r.notices;
          const active = r.id === current;
          return (
            <li key={r.id}>
              <Link
                href={reportsHref(siteId, r.id)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10",
                  active ? "border-primary bg-primary/10 font-medium" : "border-border bg-card hover:bg-muted/40",
                )}
              >
                {r.label}
                <span className={cn("rounded px-1.5 text-xs tabular-nums", total > 0 ? "bg-muted text-foreground" : "bg-ok/10 text-ok")}>
                  {total > 0 ? formatCount(total) : "0"}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function CheckRow({ siteId, auditId, check, linksTruncated }: { siteId: string; auditId: string; check: ReportCheckView; linksTruncated: boolean }) {
  const caution = linksTruncated && check.usesLinks;
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <h3 className="min-w-0 flex-1 basis-56 text-sm font-medium">{check.label}</h3>
        {check.state === "problem" && check.severity && <SeverityBadge severity={check.severity} />}
        {check.state === "ok" && (
          <span className="inline-flex items-center gap-1 rounded-md bg-ok/10 px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-ok">
            <CircleCheck className="size-3.5 shrink-0" aria-hidden />
            Aucun problème
          </span>
        )}
        {check.state === "disabled" && (
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground">
            <Ban className="size-3.5 shrink-0" aria-hidden />
            Désactivé
          </span>
        )}
      </div>

      {check.state === "disabled" && <p className="text-xs text-muted-foreground">Ce contrôle est désactivé pour votre site : il n&apos;est pas évalué.</p>}

      {check.state === "problem" && (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:max-w-md">
            <div>
              <dt className="text-xs text-muted-foreground">Concerne</dt>
              <dd className="tabular-nums">{pagesText(check)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Nouveaux</dt>
              <dd className="tabular-nums">{newCountText(check)}</dd>
            </div>
          </dl>
          {caution && <p className="text-xs text-high">Contrôle de liens à lire avec prudence : le robot n&apos;a pas conservé tous les liens.</p>}
          <CheckExplainerCompact checkId={check.checkId} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <CheckPagesToggle siteId={siteId} checkId={check.checkId} label={check.label} auditId={auditId} siteLevel={check.scope === "site"} />
            <Link
              href={checkProblemsHref(siteId, check.checkId)}
              className="inline-flex items-center text-xs font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10"
            >
              Voir dans les problèmes
            </Link>
          </div>
        </>
      )}
    </li>
  );
}

/** Types de données structurées détectés : liste avec barre relative et nombre de pages (un type par ligne). */
export function SchemaTypesList({ view }: { view: SchemaTypesView }) {
  return (
    <section className="relative min-w-0 rounded-xl border border-border bg-card p-4" aria-label="Types de données structurées">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-medium">Types de données structurées détectés</h3>
        <InfoTip label="Données structurées" text="Informations cachées dans une page (produit, avis, adresse, article…) qui permettent à Google d'afficher des résultats enrichis, par exemple avec des étoiles ou un prix." />
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">Nombre de pages qui déclarent chaque type (une page peut en déclarer plusieurs).</p>
      {view.rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">Aucune donnée structurée détectée sur les pages explorées.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2 text-sm">
          {view.rows.map((r) => (
            <li key={r.type} className="flex min-w-0 flex-col gap-1">
              <div className="flex min-w-0 items-baseline justify-between gap-2">
                <span className="min-w-0 truncate">{r.type}</span>
                <span className="tabular-nums font-medium">{formatCount(r.count)}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div className="h-full rounded-full bg-info" style={{ width: `${schemaBarWidth(r.count, view.max)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {view.hiddenTypes > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          Et {formatCount(view.hiddenTypes)} {view.hiddenTypes > 1 ? "autres types moins fréquents" : "autre type moins fréquent"}.
        </p>
      )}
    </section>
  );
}

/** Vue d'un rapport : en-tête, contrôles, répartitions. */
export function ReportView({
  siteId,
  auditId,
  detail,
  linksTruncated,
}: {
  siteId: string;
  auditId: string;
  detail: ReportDetailView;
  linksTruncated: boolean;
}) {
  const { summary, checks, distributions, schemaTypes } = detail;
  const byState = countChecksByState(checks);
  const caution = showLinksCaution(summary.id, checks, linksTruncated);
  return (
    <div className="min-w-0 space-y-6">
      <header className="flex min-w-0 flex-col gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">{summary.label}</h2>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">{summary.description}</p>
        </div>
        <SeverityPills summary={summary} />
        <p className="text-xs text-muted-foreground">
          {formatCount(byState.problem)} {byState.problem > 1 ? "contrôles en problème" : "contrôle en problème"}, {formatCount(byState.ok)} sans problème
          {byState.disabled > 0 && `, ${formatCount(byState.disabled)} ${byState.disabled > 1 ? "désactivés" : "désactivé"}`}.
        </p>
      </header>

      {caution && <LinksCaution />}

      {(distributions.length > 0 || schemaTypes) && (
        <section className="grid min-w-0 gap-3 lg:grid-cols-2" aria-label="Répartitions du rapport">
          {distributions.map((d) => (
            <DistributionBars key={d.id} distribution={d} />
          ))}
          {schemaTypes && <SchemaTypesList view={schemaTypes} />}
        </section>
      )}

      <section className="space-y-3" aria-label="Contrôles du rapport">
        <h3 className="text-sm font-semibold">Contrôles du rapport</h3>
        {checks.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Ce rapport ne comporte aucun contrôle.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {checks.map((c) => (
              <CheckRow key={c.checkId} siteId={siteId} auditId={auditId} check={c} linksTruncated={linksTruncated} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Échec de LECTURE des rapports (technique ou 4xx) : distinct de « Audit en échec », réservé à un audit dont l'exécution a échoué. */
export function ReportsReadError({ message }: { message: string }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-2 rounded-xl border border-urgent/40 bg-urgent/5 px-6 py-10 text-center">
      <CircleAlert className="size-5 text-urgent" aria-hidden />
      <p className="text-sm font-medium">Lecture impossible</p>
      <p className="max-w-sm text-sm text-muted-foreground">{message}</p>
    </div>
  );
}

/** Écran complet : états vides, erreur, grille des huit rapports ou vue d'un rapport. `report` vient de `?rapport=`. */
export function ReportsScreen({ siteId, data, report }: { siteId: string; data: ReportsData; report: AuditReportId | null }) {
  if (data.status === "error") {
    return <ReportsReadError message={data.message} />;
  }
  if (data.status === "none") return <NoAuditState />;
  if (data.status === "purged") return <PurgedAuditState />;

  if (report && data.detail) {
    return (
      <div className="min-w-0 space-y-6">
        <Link
          href={reportsHref(siteId, null)}
          className="inline-flex items-center gap-1.5 text-sm font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Tous les rapports
        </Link>
        <ReportSelector siteId={siteId} reports={data.reports} current={report} />
        <ReportView siteId={siteId} auditId={data.auditId} detail={data.detail} linksTruncated={data.linksTruncated} />
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">Choisissez un rapport pour lire l&apos;audit par sujet et voir le détail de ses contrôles.</p>
      {data.linksTruncated && <LinksCaution />}
      <ReportGrid siteId={siteId} reports={data.reports} />
    </div>
  );
}

/** Grille des huit cartes, chacune est un lien vers `?rapport=<id>`. */
export function ReportGrid({ siteId, reports }: { siteId: string; reports: ReportSummaryView[] }) {
  return <ReportCards reports={reports} hrefFor={(id) => reportsHref(siteId, id)} />;
}
