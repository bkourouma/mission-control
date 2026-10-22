import type { Metadata } from "next";
import { DocumentsScreen } from "@/components/seo/writing/documents-screen";
import { loadWritingContext } from "./writing-context";

export const metadata: Metadata = { title: "Documents de rédaction" };

export default async function SeoWritingDocumentsPage({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  const context = await loadWritingContext(siteId);
  return <DocumentsScreen context={context} />;
}
