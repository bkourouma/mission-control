import Link from "next/link";
import { FolderKanban } from "lucide-react";
import { UmamiImportButton } from "@/components/seo/sites";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

/** Accueil quand aucun site n'existe : un clic pour importer depuis Umami, ou création à la main. */
export function ProjectEmpty() {
  return (
    <EmptyState
      bordered
      headingLevel={2}
      icon={<FolderKanban />}
      title="Bienvenue dans votre espace SEO"
      description="Chaque site que vous suivez apparaîtra ici sous forme de carte : trafic organique, visibilité sur Google et positions. Commencez par ajouter vos sites."
      action={<UmamiImportButton variant="default" />}
      secondaryAction={
        <Link href="/seo/nouveau" className={buttonVariants({ variant: "outline" })}>
          Créer un site à la main
        </Link>
      }
    >
      <p className="max-w-sm text-xs text-muted-foreground">Umami est l&apos;outil qui mesure les visites de vos sites. Nom et domaine sont repris de là, sans doublon.</p>
    </EmptyState>
  );
}
