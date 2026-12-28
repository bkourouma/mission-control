"use client";

/**
 * Conteneur client de l'écran « Problèmes » : compteurs, tableau de tous les problèmes, détail d'un contrôle sous le
 * tableau (explication, pages concernées, réglages), contrôles désactivés, gestion de tous les contrôles, contrôles
 * personnalisés. Les données arrivent du serveur sans fonction ; tout ce qui a des fonctions vit ici.
 * `?controle=<checkId>` ouvre le détail ; la sélection met l'adresse à jour par `router.replace` (sans rechargement complet).
 */
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { InfoTip, SectionHeader } from "@/components/seo/ui";
import { NativeSelect } from "@/components/ui/native-select";
import { CheckExplainer } from "../check-explainer";
import { ProblemsCsvLink } from "../export-links";
import { CreateTaskButton } from "../create-task-button";
import { impactWindowText, sortRuleText, staleGscText, type IssuesSortMode } from "../issues-logic";
import { IssuesTable } from "../issues-table";
import { SeverityCounters } from "../severity-counters";
import { CheckSettings, DisabledCheckRow } from "./check-settings";
import { disabledChecks, groupChecksByReport } from "./check-settings-logic";
import { CustomChecksPanel } from "./custom-checks-panel";
import { IssuePagesPanel } from "./issue-pages-panel";
import {
  activeFilterText,
  effectiveSort,
  LINKS_TRUNCATED_NOTE,
  OCCURRENCES_NOTE,
  problemsHref,
  resolveDetail,
  totalsToCounts,
  visibleIssues,
  noIssueText,
  type ProblemsScreenData,
  type ProblemsSearch,
} from "./problems-logic";
import type { AuditSeverity } from "@/lib/seo/audit/types";

const CARD = "rounded-xl border border-border bg-card";

/** Contenu du détail d'un contrôle (affiché dans le panneau) : action, explication, pages concernées, réglages. */
export function ProblemDetail({ data, checkId }: { data: ProblemsScreenData; checkId: string }) {
  const target = resolveDetail(checkId, data.issues, data.checks);
  const issue = target.issue;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {issue && <CreateTaskButton label={issue.label} siteId={data.siteId} issueId={issue.sampleIssueId} className="self-start" />}
      <CheckExplainer checkId={checkId} />
      {issue ? (
        <IssuePagesPanel siteId={data.siteId} checkId={checkId} label={issue.label} auditId={data.auditId} siteLevel={issue.scope === "site"} />
      ) : target.kind === "catalog" ? (
        <p className={`${CARD} p-4 text-sm text-muted-foreground`} role="status">
          {noIssueText(target.check)}
        </p>
      ) : null}
      {target.kind === "catalog" && <CheckSettings siteId={data.siteId} check={target.check} />}
      {target.kind === "custom" && (
        <p className={`${CARD} p-4 text-sm text-muted-foreground`}>Ce contrôle personnalisé se règle dans la section « Contrôles personnalisés » de la page.</p>
      )}
    </div>
  );
}

/** Panneau du détail : à droite sur ordinateur, tiroir bas sur téléphone. */
function DetailSheet({ data, checkId, onClose }: { data: ProblemsScreenData; checkId: string | null; onClose: () => void }) {
  // Le dernier contrôle ouvert reste affiché pendant l'animation de fermeture.
  const [shown, setShown] = useState(checkId);
  if (checkId && checkId !== shown) setShown(checkId);
  return (
    <Sheet open={checkId !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent side="right" responsive className="md:w-[min(42rem,100%)]">
        <SheetHeader>
          <SheetTitle>Détail du contrôle</SheetTitle>
          <SheetDescription>Pourquoi c&apos;est un problème, comment le corriger et quelles pages sont touchées.</SheetDescription>
        </SheetHeader>
        <SheetBody>{shown && <ProblemDetail key={shown} data={data} checkId={shown} />}</SheetBody>
      </SheetContent>
    </Sheet>
  );
}

export function ProblemsScreen({ data, search }: { data: ProblemsScreenData; search: ProblemsSearch }) {
  const router = useRouter();
  const [selected, setSelected] = useState<string | null>(search.checkId);
  const [seenParam, setSeenParam] = useState<string | null>(search.checkId);
  // Adresse modifiée de l'extérieur (retour arrière, lien) : la sélection suit.
  if (seenParam !== search.checkId) {
    setSeenParam(search.checkId);
    setSelected(search.checkId);
  }

  const rows = useMemo(() => visibleIssues(data.issues, search), [data.issues, search]);
  const counts = useMemo(() => totalsToCounts(data.totals, data.previousCounts), [data.totals, data.previousCounts]);
  const disabled = useMemo(() => disabledChecks(data.checks), [data.checks]);
  const groups = useMemo(() => groupChecksByReport(data.checks), [data.checks]);
  const filterText = activeFilterText(search);
  const sortId = useId();
  const hasImpact = data.impact?.hasGscData === true;
  const sortMode = effectiveSort(data, search);
  const sortRule = sortRuleText(sortMode);
  const windowText = impactWindowText(data.impact);
  const staleText = hasImpact ? null : staleGscText(data.impact?.staleLastDay);

  const open = (checkId: string | null) => {
    setSelected(checkId);
    router.replace(problemsHref(data.siteId, { report: search.report, severity: search.severity, checkId, sort: search.sort }), { scroll: false });
  };
  // Le tri par défaut (impact) n'écrit rien dans l'adresse ; « Gravité » s'y inscrit pour qu'un lien le conserve.
  const chooseSort = (mode: IssuesSortMode) =>
    router.replace(problemsHref(data.siteId, { report: search.report, severity: search.severity, checkId: selected, sort: mode === "impact" ? null : mode }), { scroll: false });
  const toggleSeverity = (severity: AuditSeverity) =>
    router.replace(problemsHref(data.siteId, { report: search.report, severity: search.severity === severity ? null : severity, checkId: selected, sort: search.sort }), { scroll: false });

  return (
    <div className="min-w-0 space-y-6">
      <SectionHeader
        as="h2"
        title="Problèmes détectés"
        description="Tout ce que le dernier audit a trouvé à corriger. Touchez une ligne pour savoir pourquoi et comment."
        actions={<ProblemsCsvLink siteId={data.siteId} auditId={data.auditId} />}
      />

      <div className="space-y-2">
        <SeverityCounters counts={counts} onSelect={toggleSeverity} />
        <p className="text-xs text-muted-foreground">{OCCURRENCES_NOTE}</p>
      </div>

      {data.linksTruncated && (
        <div role="note">
          <Alert variant="info" role="none">
            {LINKS_TRUNCATED_NOTE}
          </Alert>
        </div>
      )}

      {filterText && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" role="status">
          <span>
            Filtre actif — {filterText} ({rows.length} {rows.length > 1 ? "contrôles" : "contrôle"})
          </span>
          <Link href={problemsHref(data.siteId, { checkId: selected, sort: search.sort })} replace scroll={false} className="font-medium text-primary underline-offset-2 hover:underline pointer-coarse:py-2">
            Voir tous les problèmes
          </Link>
        </p>
      )}

      {hasImpact && (
        <div className="relative flex flex-wrap items-center gap-1.5">
            <label htmlFor={sortId} className="text-sm text-muted-foreground">
              Trier par :
            </label>
            <NativeSelect id={sortId} value={sortMode} onChange={(e) => chooseSort(e.target.value as IssuesSortMode)} className="w-auto min-w-0">
              <option value="impact">Impact</option>
              <option value="severity">Gravité</option>
            </NativeSelect>
          {(windowText || sortRule) && <InfoTip label="le tri par impact" text={[windowText, sortRule].filter(Boolean).join(" ")} />}
        </div>
      )}

      {staleText && <p className="text-xs text-muted-foreground">{staleText}</p>}

      <IssuesTable
        issues={rows}
        showImpact={hasImpact}
        sortMode={sortMode}
        rowAction={(row) => <CreateTaskButton label={row.label} siteId={data.siteId} issueId={row.sampleIssueId} compact />}
        onSelect={open}
        selectedCheckId={selected ?? undefined}
        exportFileName="audit-problemes"
      />

      <DetailSheet data={data} checkId={selected} onClose={() => open(null)} />

      {disabled.length > 0 && (
        <section aria-label="Contrôles désactivés" className={`${CARD} p-4`}>
          <h2 className="type-section-title">Contrôles désactivés</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Ces contrôles ne sont plus évalués : ils n&apos;apparaissent donc pas dans le tableau. Réactivez-les pour les retrouver au prochain calcul.
          </p>
          <ul className="mt-2 divide-y divide-border">
            {disabled.map((c) => (
              <DisabledCheckRow key={c.id} siteId={data.siteId} check={c} onOpen={open} />
            ))}
          </ul>
        </section>
      )}

      <details className={`group ${CARD}`}>
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
          Gérer les contrôles
          <span className="font-normal text-muted-foreground">({data.checks.length})</span>
        </summary>
        <div className="space-y-4 border-t border-border px-4 py-3">
          <p className="text-sm text-muted-foreground">Activez ou désactivez chaque contrôle et choisissez son niveau. Chaque changement lance un recalcul de l&apos;audit.</p>
          {groups.map((g) => (
            <div key={g.report} className="space-y-2">
              <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{g.label}</h3>
              <ul className="divide-y divide-border">
                {g.checks.map((c) => (
                  <li key={c.id} className="py-2">
                    <CheckSettings siteId={data.siteId} check={c} compact />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>

      <CustomChecksPanel
        siteId={data.siteId}
        checks={data.customChecks}
        actions={
          <Link
            href={`/seo/${encodeURIComponent(data.siteId)}/audit/pages`}
            className={buttonVariants({ variant: "outline" })}
          >
            Créer depuis l&apos;explorateur
          </Link>
        }
      />
    </div>
  );
}
