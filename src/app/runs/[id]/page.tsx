import type { Metadata } from "next";
import { RunView } from "@/components/runs/run-view";
import { prisma } from "@/lib/db";

export const metadata: Metadata = { title: "Suivi Claude" };

export default async function RunPage({ params }: PageProps<"/runs/[id]">) {
  const { id } = await params;
  // Une analyse SEO ne connaît que l'identifiant Umami du site : on retrouve ici le site du module SEO pour les liens de retour.
  let seoSiteId: string | null = null;
  try {
    const run = await prisma.claudeRun.findUnique({ where: { id }, select: { kind: true, siteId: true } });
    if (run?.kind === "SEO_AUDIT" && run.siteId) {
      const site = await prisma.site.findUnique({ where: { umamiWebsiteId: run.siteId }, select: { id: true } });
      seoSiteId = site?.id ?? null;
    }
  } catch (error) {
    // Le suivi du run reste utilisable sans ces liens.
    console.error("[runs] page : site SEO introuvable pour le lien de retour", error);
  }
  return <RunView id={id} seoSiteId={seoSiteId} />;
}
