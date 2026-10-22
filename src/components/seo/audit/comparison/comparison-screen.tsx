/**
 * Écran « Comparaison » (composant serveur-compatible) : ne reçoit que des données sérialisables ; la navigation et les
 * listes à la demande vivent dans les conteneurs client.
 */
import Link from "next/link";
import { SectionHeader } from "@/components/seo/ui";
import { CompareHeader } from "../compare-table";
import { NoAuditState } from "../empty-states";
import { ScoreTrend } from "../score-trend";
import { ChangedPages, ChecksComparison, ComparisonPicker, HistoryTable } from "./comparison-containers";
import { LOAD_FAILED_MESSAGE, SINGLE_AUDIT_MESSAGE, SITE_NOT_FOUND_MESSAGE, type ComparisonBody, type ComparisonLoad } from "./comparison-logic";

function MessageCard({ message, alert }: { message: string; alert?: boolean }) {
  return (
    <p role={alert ? "alert" : "note"} className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
      {message}
    </p>
  );
}

function Result({ siteId, body }: { siteId: string; body: ComparisonBody }) {
  if (body.kind === "single") return <MessageCard message={SINGLE_AUDIT_MESSAGE} />;
  if (body.kind === "unavailable") return <MessageCard message={body.message} />;
  const { data } = body;
  return (
    <div className="space-y-6">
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
    return (
      <NoAuditState
        action={
          <Link
            href={`/seo/${encodeURIComponent(siteId)}/audit`}
            className="inline-flex min-h-8 items-center rounded-lg border border-border bg-card px-3 text-sm font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10"
          >
            Aller à l&apos;audit
          </Link>
        }
      />
    );
  }
  if (load.kind === "not-found") return <MessageCard message={SITE_NOT_FOUND_MESSAGE} alert />;
  if (load.kind === "failed") return <MessageCard message={LOAD_FAILED_MESSAGE} alert />;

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
          description="Les 10 derniers audits terminés. Cliquez sur une date pour la comparer : elle devient l'audit comparé, ou l'audit de départ si elle est plus ancienne que lui."
        />
        <HistoryTable siteId={siteId} audits={history} selection={selection} />
      </section>
    </div>
  );
}
