import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createWritingApi } from "@/components/seo/writing/api-source";
import { EditorScreen } from "@/components/seo/writing/editor-screen";
import { documentAccess } from "@/components/seo/writing/editor-screen-logic";
import { prisma } from "@/lib/db";
import { loadWritingContext } from "../writing-context";

export const metadata: Metadata = { title: "Document de rédaction" };
// Le document change à chaque enregistrement : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoWritingDocumentPage({ params }: PageProps<"/seo/[siteId]/redaction/[docId]">) {
  const { siteId, docId } = await params;
  const context = await loadWritingContext(siteId);
  // Isolation par site : un document d'un autre site est traité comme absent.
  // Les identifiants de démonstration (« demo-… ») n'existent pas en base : ils passent tant que la démonstration est active.
  const existing = await prisma.seoWritingDocument.findFirst({ where: { id: docId, siteId }, select: { id: true } });
  const access = documentAccess({ documentId: docId, belongsToSite: existing !== null, demoActive: createWritingApi(siteId).demo });
  if (access === "not_found") notFound();

  return <EditorScreen context={context} documentId={docId} />;
}
