import type { Metadata } from "next";
import { JournalScreen } from "@/components/seo/autopilote/journal/journal-screen";
import { filtersFromSearch } from "@/components/seo/autopilote/journal/logic";

export const metadata: Metadata = { title: "Journal des actions" };
// Le journal change à chaque passage : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

/** Journal des actions de l'autopilote SEO, tous sites. Les filtres viennent de l'adresse (`?site=&type=&gravite=&periode=&du=&au=`). */
export default async function JournalAutopilotePage({ searchParams }: PageProps<"/seo/autopilote">) {
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") params.set(key, first);
  }
  return <JournalScreen initialFilters={filtersFromSearch(params)} />;
}
