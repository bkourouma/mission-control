import type { Metadata } from "next";
import { FoldersManager } from "@/components/seo/sites/folders-manager";
import { Alert } from "@/components/ui/alert";
import { PageShell } from "@/components/ui/page-shell";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { listFolders, listSites } from "@/lib/seo/sites";
import type { FolderDto, SiteDto } from "@/lib/seo/sites-types";

export const metadata: Metadata = { title: "Dossiers" };
export const dynamic = "force-dynamic";

export default async function SeoDossiersPage() {
  // Base vide ou illisible : l'écran s'affiche quand même (état vide), sans casser la navigation.
  let folders: FolderDto[] = [];
  let sites: SiteDto[] = [];
  let loadFailed = false;
  try {
    const [f, s] = await Promise.all([listFolders(), listSites({ includeArchived: true })]);
    folders = f;
    sites = s.sites;
  } catch (err) {
    console.error("[seo/dossiers]", err);
    loadFailed = true;
  }
  return (
    <PageShell size="narrow">
      <SectionHeader title="Dossiers" description="Rangez vos sites par activité ou par marque." />
      {loadFailed ? (
        <Alert variant="error">
          Les dossiers n&apos;ont pas pu être lus : la liste ci-dessous est peut-être incomplète. Rechargez la page avant de créer ou de supprimer un dossier.
        </Alert>
      ) : null}
      <FoldersManager initialFolders={folders} sites={sites} />
    </PageShell>
  );
}
