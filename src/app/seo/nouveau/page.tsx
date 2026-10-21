import type { Metadata } from "next";
import { DatabaseZap } from "lucide-react";
import { SiteForm, UmamiImportButton } from "@/components/seo/sites";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { listFolders } from "@/lib/seo/sites";

export const metadata: Metadata = { title: "Nouveau site" };
export const dynamic = "force-dynamic";

export default async function SeoNouveauPage() {
  const folders = await listFolders();

  return (
    <div className="space-y-6 p-4 md:p-6">
      <SectionHeader title="Nouveau site" description="Ajoutez un site à suivre." actions={<UmamiImportButton />} />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="creation-titre" className="rounded-xl border border-border bg-card p-4 text-card-foreground md:p-5">
          <h2 id="creation-titre" className="mb-4 text-lg font-semibold tracking-tight">
            Créer un site à la main
          </h2>
          <SiteForm folders={folders} />
        </section>

        <aside aria-labelledby="import-titre" className="space-y-3 rounded-xl border border-border bg-muted/30 p-4 md:p-5">
          <span className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <DatabaseZap className="size-4" aria-hidden />
          </span>
          <h2 id="import-titre" className="text-base font-semibold tracking-tight">
            Vous suivez déjà des sites dans Umami ?
          </h2>
          <p className="text-sm text-muted-foreground">Importez-les en un clic : nom et domaine sont repris, sans doublon.</p>
          <p className="text-sm text-muted-foreground">Un site créé à la main avec le même domaine est simplement rattaché à Umami, il n&apos;est pas dupliqué.</p>
          <UmamiImportButton variant="default" className="w-full" />
        </aside>
      </div>
    </div>
  );
}
