import type { Metadata } from "next";
import { SiteDetail } from "@/components/sites/site-detail";
import { parseRange } from "@/lib/analytics";

export const metadata: Metadata = { title: "Statistiques du site" };

export default async function SitePage(props: PageProps<"/sites/[id]">) {
  const [{ id }, search] = await Promise.all([props.params, props.searchParams]);
  return <SiteDetail id={id} range={parseRange(search.range)} />;
}
