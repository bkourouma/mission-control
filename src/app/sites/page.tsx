import type { Metadata } from "next";
import { SitesOverview } from "@/components/sites/sites-overview";
import { parseRange } from "@/lib/analytics";

export const metadata: Metadata = { title: "Sites" };

export default async function SitesPage(props: PageProps<"/sites">) {
  const range = parseRange((await props.searchParams).range);
  return <SitesOverview range={range} />;
}
