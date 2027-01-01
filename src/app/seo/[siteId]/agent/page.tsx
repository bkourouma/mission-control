import type { Metadata } from "next";
import { Bot } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AgentPanel } from "@/components/seo/agent/agent-panel";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { HttpError } from "@/lib/http";
import { listAudits } from "@/lib/seo-audits";
import { getSite } from "@/lib/seo/sites";
import type { SiteDetailDto } from "@/lib/seo/sites-types";
import type { RunDto } from "@/lib/types";

export const metadata: Metadata = { title: "Agent SEO" };
export const dynamic = "force-dynamic";

export default async function SeoAgentPage({ params }: PageProps<"/seo/[siteId]/agent">) {
  const { siteId } = await params;
  let site: SiteDetailDto;
  try {
    site = await getSite(siteId);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) notFound();
    throw err;
  }

  const umamiId = site.umamiWebsiteId;
  if (!umamiId) {
    return (
      <PageShell>
        <PageHeader title="Agent SEO" description="Des analyses rédigées par Claude." />
        <EmptyState
          bordered
          icon={<Bot />}
          title="Reliez ce site à Umami pour confier une analyse à Claude"
          description="Claude a besoin de la liaison avec Umami (l'outil qui mesure les visites). Renseignez-la dans les paramètres du site, rubrique « Sources de données »."
          action={
            <Link href={`/seo/${encodeURIComponent(site.id)}/parametres#sources`} className={buttonVariants()}>
              Ouvrir les paramètres
            </Link>
          }
        />
      </PageShell>
    );
  }

  // Préchargement : un échec ici n'empêche pas l'écran, le client recharge la liste.
  let initialAudits: RunDto[] | undefined;
  try {
    initialAudits = await listAudits(umamiId);
  } catch {
    initialAudits = undefined;
  }

  return (
    <PageShell>
      <AgentPanel siteId={site.id} umamiId={umamiId} archived={site.archived} initialAudits={initialAudits} />
    </PageShell>
  );
}
