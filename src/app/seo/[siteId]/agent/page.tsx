import type { Metadata } from "next";
import { Bot } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AgentPanel } from "@/components/seo/agent/agent-panel";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { buttonVariants } from "@/components/ui/button";
import { HttpError } from "@/lib/http";
import { listAudits } from "@/lib/seo-audits";
import { getSite } from "@/lib/seo/sites";
import type { SiteDetailDto } from "@/lib/seo/sites-types";
import type { RunDto } from "@/lib/types";
import { cn } from "@/lib/utils";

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
      <div className="space-y-6 p-4 md:p-6">
        <SectionHeader title="Agent SEO" description="Des analyses rédigées par Claude." />
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Bot className="size-5" aria-hidden />
          </span>
          <p className="text-sm font-medium">Reliez ce site à Umami pour confier une analyse à Claude</p>
          <p className="max-w-sm text-sm text-muted-foreground">Les analyses s&apos;appuient sur la liaison Umami du site. Renseignez-la dans les paramètres, rubrique « Sources de données ».</p>
          <Link href={`/seo/${encodeURIComponent(site.id)}/parametres#sources`} className={cn(buttonVariants(), "min-h-10")}>
            Ouvrir les paramètres
          </Link>
        </div>
      </div>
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
    <div className="p-4 md:p-6">
      <AgentPanel siteId={site.id} umamiId={umamiId} archived={site.archived} initialAudits={initialAudits} />
    </div>
  );
}
