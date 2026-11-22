import Link from "next/link";
import { FolderKanban } from "lucide-react";
import { UmamiImportButton } from "@/components/seo/sites";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Accueil quand aucun site n'existe : un clic pour importer depuis Umami, ou création à la main. */
export function ProjectEmpty() {
  return (
    <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed border-border px-6 py-14 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <FolderKanban className="size-6" aria-hidden />
      </span>
      <div className="space-y-1.5">
        <h2 className="text-lg font-semibold tracking-tight">Bienvenue dans votre espace SEO</h2>
        <p className="mx-auto max-w-md text-sm text-muted-foreground">
          Chaque site que vous suivez apparaîtra ici sous forme de carte : trafic organique, visibilité sur Google et positions. Commencez par ajouter vos sites.
        </p>
      </div>
      <UmamiImportButton variant="default" className="h-11 px-5 text-base pointer-coarse:h-12" />
      <p className="max-w-sm text-xs text-muted-foreground">Umami est l&apos;outil qui mesure les visites de vos sites. Nom et domaine sont repris de là, sans doublon.</p>
      <Link href="/seo/nouveau" className={cn(buttonVariants({ variant: "outline" }), "h-10")}>
        Créer un site à la main
      </Link>
    </div>
  );
}
