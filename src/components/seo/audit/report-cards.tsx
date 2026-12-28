import Link from "next/link";
import { InfoTip, formatCount } from "@/components/seo/ui";
import { AUDIT_SEVERITY_LABELS, type AuditReportId, type AuditSeverity } from "@/lib/seo/audit/types";
import { cn } from "@/lib/utils";
import { SEVERITY_BADGE } from "./tones";
import type { ReportSummaryView } from "./types";

const PLURIEL: Record<AuditSeverity, string> = { ERROR: "Erreurs", WARNING: "Avertissements", NOTICE: "Remarques" };

/** Termes techniques des descriptions de rapports, expliqués en une phrase. */
const HELP: Partial<Record<AuditReportId, string>> = {
  international: "Les balises hreflang indiquent à Google quelle version d'une page montrer selon la langue ou le pays du visiteur.",
  contenu: "H1 : le titre principal affiché dans la page. Canonique : l'adresse désignée comme version officielle d'une page.",
};

/** Grille des cartes de rapports thématiques. Avec `hrefFor`, chaque carte entière est un lien (le titre porte le lien). */
export function ReportCards({
  reports,
  hrefFor,
  showTip = true,
  checksMeaning = "actifs",
  className,
}: {
  reports: ReportSummaryView[];
  hrefFor?: (id: AuditReportId) => string;
  /** Aide sur les termes techniques (à retirer sur le document imprimé). */
  showTip?: boolean;
  /**
   * Sens de `checksCount`, qui dépend de la source des données : contrôles « actifs » du rapport (0 = non vérifié),
   * ou contrôles « avec-problemes » (0 = rien trouvé).
   */
  checksMeaning?: "actifs" | "avec-problemes";
  className?: string;
}) {
  return (
    <ul className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-4", className)}>
      {reports.map((r) => {
        const counts: Record<AuditSeverity, number> = { ERROR: r.errors, WARNING: r.warnings, NOTICE: r.notices };
        const aucun = r.errors + r.warnings + r.notices === 0;
        const actifs = checksMeaning === "actifs";
        const nonVerifie = actifs && r.checksCount === 0;
        const href = hrefFor?.(r.id);
        return (
          <li
            key={r.id}
            className={cn(
              "relative flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-4",
              href && "transition-colors hover:bg-muted/40 has-[a:focus-visible]:ring-3 has-[a:focus-visible]:ring-ring/50",
            )}
          >
            <h3 className="flex items-center gap-1 text-sm font-semibold">
              {href ? (
                <Link href={href} className="outline-none after:absolute after:inset-0 after:rounded-xl">
                  {r.label}
                </Link>
              ) : (
                r.label
              )}
              {showTip && HELP[r.id] && <InfoTip label={r.label} text={HELP[r.id]!} />}
            </h3>
            <p className="text-xs text-muted-foreground">{r.description}</p>
            <div className="mt-auto pt-1">
              {nonVerifie ? (
                <p className="inline-flex rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Non vérifié</p>
              ) : aucun ? (
                <p className="inline-flex rounded-md bg-ok/10 px-2 py-0.5 text-xs font-medium text-ok">Aucun problème</p>
              ) : (
                <ul className="flex flex-wrap gap-1.5" aria-label="Problèmes par niveau">
                  {(["ERROR", "WARNING", "NOTICE"] as const).map((sev) => (
                    <li key={sev} className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium", counts[sev] > 0 ? SEVERITY_BADGE[sev] : "bg-muted text-muted-foreground")}>
                      <span title={AUDIT_SEVERITY_LABELS[sev]}>{PLURIEL[sev]}</span>
                      <span className="tabular-nums">{formatCount(counts[sev])}</span>
                    </li>
                  ))}
                </ul>
              )}
              {(actifs || r.checksCount > 0) && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {formatCount(r.checksCount)} {r.checksCount > 1 ? "contrôles" : "contrôle"}{" "}
                  {actifs ? (r.checksCount > 1 ? "actifs" : "actif") : "avec problème"}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
