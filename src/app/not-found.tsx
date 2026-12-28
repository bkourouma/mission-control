import { SearchX } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageShell } from "@/components/ui/page-shell";

/** Adresse inconnue : message en français et deux chemins pour repartir. */
export default function NotFound() {
  return (
    <PageShell size="narrow">
      <h1 className="sr-only">Page introuvable</h1>
      <EmptyState
        bordered
        headingLevel={2}
        icon={<SearchX />}
        title="Cette page n'existe pas"
        description="L'adresse est peut-être incorrecte, ou l'élément a été supprimé."
        action={
          <Link href="/" className={buttonVariants()}>
            Aller à l&apos;accueil
          </Link>
        }
        secondaryAction={
          <Link href="/seo" className={buttonVariants({ variant: "outline" })}>
            Voir le SEO
          </Link>
        }
      />
    </PageShell>
  );
}
