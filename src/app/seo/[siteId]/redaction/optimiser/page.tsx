import type { Metadata } from "next";
import { optimizePrefill } from "@/components/seo/writing/optimize-logic";
import { OptimizeScreen } from "@/components/seo/writing/optimize-screen";
import { loadWritingContext } from "../writing-context";

export const metadata: Metadata = { title: "Optimiser une page" };

/** `?url=…&motcle=…` (liens « Optimiser cette page ») préremplit le formulaire ; l'analyse n'est jamais lancée seule. */
export default async function SeoWritingOptimizePage({ params, searchParams }: PageProps<"/seo/[siteId]/redaction/optimiser">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const context = await loadWritingContext(siteId);
  const prefill = optimizePrefill(search);
  return <OptimizeScreen context={context} initialUrl={prefill.url} initialKeyword={prefill.keyword} />;
}
