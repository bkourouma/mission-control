/**
 * Écran « Comparaison » (composant serveur-compatible) : ne reçoit que des données sérialisables ; la navigation et les
 * listes à la demande vivent dans les conteneurs client.
 */
import Link from "next/link";
import { SectionHeader } from "@/components/seo/ui";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { countsDelta, scoreDelta } from "../compare-logic";
import { CompareHeader } from "../compare-table";
import { NoAuditState } from "../empty-states";
import { ScoreTrend } from "../score-trend";
import { ChangedPages, ChecksComparison, ComparisonPicker, HistoryTable } from "./comparison-containers";
import { LOAD_FAILED_MESSAGE, SINGLE_AUDIT_MESSAGE, SITE_NOT_FOUND_MESSAGE, comparisonSummary, type ComparisonBody, type ComparisonLoad } from "./comparison-logic";

const auditHref = (siteId: string) => `/seo/${encodeURIComponent(siteId)}/audit`;

function AuditLink({ siteId }: { siteId: string }) {
  return (
    <Link href={auditHref(siteId)} className={buttonVariants({ variant: "outline" })}>
      Aller à l&apos;audit
    </Link>
  );
}

function Result({ siteId, body }: { siteId: string; body: ComparisonBody }) {
  if (body.kind === "single")
    return <EmptyState bordered title="Il faut deux audits pour comparer" description={SINGLE_AUDIT_MESSAGE} action={<AuditLink siteId={siteId} />} />;
  if (body.kind === "unavailable") return <EmptyState bordered title="Comparaison indisponible" description={body.message} />;
  const { data } = body;
  return (
    <div className="space-y-6">
      <Alert variant="info" role="none" title="En clair">
        {comparisonSummary(scoreDelta(data.from, data.to), countsDelta(data.from, data.to)).join(" ")}
      </Alert>
      <CompareHeader from={data.from} to={data.to} />
      <section className="space-y-3" aria-label="Problèmes par contrôle">
        <SectionHeader
          as="h2"
          title="Problèmes par contrôle"
          description="Pages où chaque problème est apparu, a été corrigé ou est resté. Un clic sur les nouveaux ou les corrigés affiche les pages concernées."
        />
        <ChecksComparison siteId={siteId} fromId={data.from.id} toId={data.to.id} rows={data.checks} />
      </section>
      <section className="space-y-3" aria-label="Pages">
        <SectionHeader as="h2" title="Pages" description="Pages présentes dans un seul des deux audits." />
        <ChangedPages siteId={siteId} fromId={data.from.id} toId={data.to.id} added={data.pagesAdded} removed={data.pagesRemoved} />
      </section>
    </div>
  );
}

export function ComparisonScreen({ siteId, load }: { siteId: string; load: ComparisonLoad }) {
  if (load.kind === "no-audit") {
    return <NoAuditState action={<AuditLink siteId={siteId} />} />;
  }
  if (load.kind === "not-found") return <ErrorState title="Site introuvable" description={SITE_NOT_FOUND_MESSAGE} />;
  if (load.kind === "failed")
    return (
      <ErrorState
        title="Comparaison illisible"
        description={LOAD_FAILED_MESSAGE}
        action={
          <Link href={`${auditHref(siteId)}/comparaison`} className={buttonVariants({ variant: "outline" })}>
            Réessayer
          </Link>
        }
      />
    );

  const { history, scores, selection, notice, body } = load;
  return (
    <div className="min-w-0 space-y-6">
      <section className="space-y-3" aria-label="Audits à comparer">
        <SectionHeader as="h2" title="Audits à comparer" description="Par défaut, les deux derniers audits dont le détail est conservé." />
        {notice && (
          <p role="status" className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
            {notice}
          </p>
        )}
        <ComparisonPicker siteId={siteId} audits={history} selection={selection} />
      </section>

      <Result siteId={siteId} body={body} />

      <section className="space-y-3" aria-label="Évolution du score">
        <SectionHeader as="h2" title="Évolution du score" description="Score de santé de votre site, audit après audit." />
        <ScoreTrend points={scores} />
      </section>

      <section className="space-y-3" aria-label="Historique des audits">
        <SectionHeader
          as="h2"
          title="Historique des audits"
          description="Les 10 derniers audits terminés. Choisissez une date : elle devient l'audit comparé, ou l'audit de départ si elle est plus ancienne que lui."
        />
        <HistoryTable siteId={siteId} audits={history} selection={selection} />
      </section>
    </div>
  );
}
