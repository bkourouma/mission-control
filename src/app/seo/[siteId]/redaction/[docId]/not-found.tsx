"use client";

import { FileX } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Document de rédaction introuvable (identifiant inconnu, supprimé ou d'un autre site). Sans ce fichier, le
 * notFound() de la page remontait jusqu'à « Ce site est introuvable », faux puisque le site existe.
 * Rendu sous le layout Rédaction (qui porte déjà le h1) : titre en h2.
 */
export default function WritingDocumentNotFound() {
  const { siteId } = useParams<{ siteId: string }>();
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-6 py-12 text-center">
      <FileX className="size-6 text-muted-foreground" aria-hidden />
      <h2 className="text-base font-semibold">Ce document est introuvable</h2>
      <p className="max-w-md text-sm text-muted-foreground">Il a peut-être été supprimé, ou l&apos;adresse est incorrecte. Retrouvez vos textes dans la liste de la rédaction.</p>
      <Link href={`/seo/${encodeURIComponent(siteId)}/redaction`} className={cn(buttonVariants({ variant: "outline" }))}>
        Retour à la rédaction
      </Link>
    </div>
  );
}
