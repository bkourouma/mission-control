import type { Metadata } from "next";
import { PageOriginalityScreen } from "@/components/seo/page-originality/originality-screen";

export const metadata: Metadata = { title: "Originalité" };

export default async function SeoPageOriginalityPage({ params }: PageProps<"/seo/[siteId]/originalite">) {
  const { siteId } = await params;
  return <PageOriginalityScreen siteId={siteId} />;
}
