import { SearchX } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Site SEO introuvable (identifiant inconnu ou supprimé) : message en français et retour à la liste des projets. */
export default function SeoNotFound() {
  return (
    <div className="p-4 md:p-6">
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-6 py-12 text-center">
        <SearchX className="size-6 text-muted-foreground" aria-hidden />
        <h1 className="text-base font-semibold">Ce site est introuvable</h1>
        <p className="max-w-md text-sm text-muted-foreground">Il a peut-être été supprimé, ou l&apos;adresse est incorrecte. Retournez à la liste de vos projets pour le retrouver.</p>
        <Link href="/seo" className={cn(buttonVariants({ variant: "outline" }), "pointer-coarse:h-10")}>
          Voir les projets
        </Link>
      </div>
    </div>
  );
}
