import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SyntheseDocument } from "@/components/seo/audit/synthese/synthese-document";
import { loadSynthese } from "./synthese-data";

export const metadata: Metadata = { title: "Synthèse de l'audit" };
// Les audits changent à chaque exécution : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

/**
 * Synthèse imprimable de l'audit (« PDF » par impression du navigateur : page imprimable, pas un vrai PDF).
 * `?audit=<id>` optionnel, sinon le dernier audit réussi.
 */
export default async function SeoAuditSummaryPage({ params, searchParams }: PageProps<"/seo/[siteId]/audit/synthese">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const raw = search.audit;
  const auditId = (Array.isArray(raw) ? raw[0] : raw)?.trim() || undefined;

  const result = await loadSynthese(siteId, auditId);
  if (result.kind === "not-found") notFound();
  return <SyntheseDocument siteId={siteId} state={result.state} />;
}
