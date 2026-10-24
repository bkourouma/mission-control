import type { Metadata } from "next";
import { BacklinksScreen } from "@/components/seo/backlinks/backlinks-screen";

export const metadata: Metadata = { title: "Backlinks" };

export default async function SeoBacklinksPage({ params }: PageProps<"/seo/[siteId]/backlinks">) {
  const { siteId } = await params;
  return <BacklinksScreen siteId={siteId} />;
}
