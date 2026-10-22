import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UnderConstruction } from "@/components/seo/shell/under-construction";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { prisma } from "@/lib/db";

export const metadata: Metadata = { title: "Document de rédaction" };
// Le document change à chaque enregistrement : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoWritingDocumentPage({ params }: PageProps<"/seo/[siteId]/redaction/[docId]">) {
  const { siteId, docId } = await params;
  // Isolation par site : un document d'un autre site est traité comme absent.
  const document = await prisma.seoWritingDocument.findFirst({
    where: { id: docId, siteId },
    select: { id: true, title: true, keyword: true },
  });
  if (!document) notFound();

  return (
    <div className="min-w-0 space-y-6">
      <SectionHeader as="h2" title={document.title.trim() || "Document sans titre"} description={`Mot-clé visé : ${document.keyword}`} />
      <UnderConstruction description="L'éditeur de texte avec notes en direct : l'IA évalue votre texte pendant que vous l'écrivez et vous indique quoi améliorer." />
    </div>
  );
}
