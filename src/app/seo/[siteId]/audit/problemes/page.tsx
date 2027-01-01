import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { RecalcWatcher } from "@/components/seo/audit/recalc-watcher";
import { NoAuditState, PurgedAuditState } from "@/components/seo/audit/empty-states";
import { loadProblems } from "@/components/seo/audit/problems/problems-data";
import { MSG_LOAD_FAILED, parseProblemsSearch } from "@/components/seo/audit/problems/problems-logic";
import { ProblemsScreen } from "@/components/seo/audit/problems/problems-screen";

export const metadata: Metadata = { title: "Problèmes d'audit" };
// Les problèmes changent à chaque audit et à chaque réglage : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoAuditProblemsPage({ params, searchParams }: PageProps<"/seo/[siteId]/audit/problemes">) {
  const [{ siteId }, rawSearch] = await Promise.all([params, searchParams]);
  const search = parseProblemsSearch(rawSearch);
  const loaded = await loadProblems(siteId);

  if (loaded.kind === "not-found") notFound();
  if (loaded.kind === "failed") {
    return (
      <Alert variant="error">{MSG_LOAD_FAILED}</Alert>
    );
  }
  if (loaded.kind === "no-audit") {
    return (
      <NoAuditState
        action={
          <Link href={`/seo/${encodeURIComponent(siteId)}/audit`} className={buttonVariants({ variant: "outline" })}>
            Aller à la vue d&apos;ensemble pour lancer un audit
          </Link>
        }
      />
    );
  }
  if (loaded.kind === "purged") return <PurgedAuditState />;
  if (loaded.kind === "unavailable") {
    return (
      <div className="space-y-3">
        <PurgedAuditState />
        <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm">
          {loaded.message}
        </p>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-6">
      <RecalcWatcher siteId={siteId} recalculating={loaded.data.recalculating} />
      <ProblemsScreen data={loaded.data} search={search} />
    </div>
  );
}
