import { SearchX } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageShell } from "@/components/ui/page-shell";

/** Site SEO introuvable (identifiant inconnu ou supprimé) : message en français et retour à la liste des projets. */
export default function SeoNotFound() {
  return (
    <PageShell size="narrow">
      <h1 className="sr-only">Site introuvable</h1>
      <EmptyState
        bordered
        headingLevel={2}
        icon={<SearchX />}
        title="Ce site est introuvable"
        description="Il a peut-être été supprimé, ou l'adresse est incorrecte. Retrouvez-le dans la liste de vos projets."
        action={
          <Link href="/seo" className={buttonVariants({ variant: "outline" })}>
            Voir les projets
          </Link>
        }
      />
    </PageShell>
  );
}
