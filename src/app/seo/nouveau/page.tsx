import type { Metadata } from "next";
import { DatabaseZap } from "lucide-react";
import { SiteForm, UmamiImportButton } from "@/components/seo/sites";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Alert } from "@/components/ui/alert";
import { PageShell } from "@/components/ui/page-shell";
import { listFolders } from "@/lib/seo/sites";

export const metadata: Metadata = { title: "Nouveau site" };
export const dynamic = "force-dynamic";

export default async function SeoNouveauPage() {
  const folders = await listFolders();

  return (
    <PageShell size="narrow">
      <SectionHeader title="Nouveau site" description="Ajoutez un site à suivre. Seule son adresse est obligatoire." />

      <Alert variant="info" role="none" icon={<DatabaseZap />} title="Vous suivez déjà des sites dans Umami ?" action={<UmamiImportButton />}>
        Importez-les en un clic : nom et domaine sont repris, sans doublon. Un site créé à la main avec le même domaine est simplement rattaché à Umami, il n&apos;est pas dupliqué.
      </Alert>

      <section aria-labelledby="creation-titre" className="rounded-xl border border-border bg-card p-4 text-card-foreground md:p-6">
        <h2 id="creation-titre" className="type-section-title mb-4">
          Créer un site à la main
        </h2>
        <SiteForm folders={folders} />
      </section>

      <section aria-labelledby="apres-titre" className="space-y-2">
        <h2 id="apres-titre" className="type-card-title">
          Ce qui se passe après la création
        </h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>La vue d&apos;ensemble du site s&apos;ouvre.</li>
          <li>Un audit technique chaque semaine est programmé d&apos;office ; vous pouvez changer ce rythme dans les paramètres.</li>
          <li>Les chiffres de Google arrivent après la prochaine collecte, si la propriété Search Console est renseignée.</li>
          <li>Il vous reste à choisir les mots-clés à suivre, dans l&apos;onglet Positions.</li>
        </ol>
      </section>
    </PageShell>
  );
}
