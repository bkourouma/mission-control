import type { Metadata } from "next";
import { DisavowScreen } from "@/components/seo/backlinks/disavow-screen";

export const metadata: Metadata = { title: "Désaveu de liens" };

export default async function SeoDisavowPage({ params }: PageProps<"/seo/[siteId]/backlinks/desaveu">) {
  const { siteId } = await params;
  return <DisavowScreen siteId={siteId} />;
}
