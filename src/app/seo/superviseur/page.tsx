import type { Metadata } from "next";
import { InboxScreen } from "@/components/seo/superviseur/inbox-screen";
import { filtersFromSearch } from "@/components/seo/superviseur/logic";

export const metadata: Metadata = { title: "Superviseur" };
// La boîte de réception change à chaque passage : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

/** Point d'entrée unique : toutes les recommandations SEO de tous les sites. Les filtres viennent de l'adresse (`?site=…&etape=…`). */
export default async function SuperviseurPage({ searchParams }: PageProps<"/seo/superviseur">) {
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") params.set(key, first);
  }
  return <InboxScreen initialFilters={filtersFromSearch(params)} />;
}
