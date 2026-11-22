"use client";

import { useQuery } from "@tanstack/react-query";
import { Mail, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EmailRow } from "@/components/email/email-row";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { useStats } from "@/lib/hooks";
import type { EmailPage } from "@/lib/types";

/** Les 10 derniers emails importants (priorité élevée/urgente ou marqués « nécessite action »), tous comptes confondus. */
export function HomeEmailFeed() {
  const router = useRouter();
  const { data: stats } = useStats();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["emails", "home-feed"],
    queryFn: () => api<EmailPage>("/api/emails?important=1&limit=10&status=all"),
    refetchInterval: 20_000,
  });

  if (isLoading) {
    return (
      <div className="space-y-px" role="status" aria-busy="true" aria-label="Chargement des emails importants">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="space-y-2 border-b border-border/60 p-3 pl-4">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3.5 w-4/5" />
          </div>
        ))}
      </div>
    );
  }
  if (error)
    return (
      <EmptyState
        icon={<TriangleAlert />}
        title="Impossible de charger les emails"
        description={error.message || "Une erreur est survenue. Vérifie ta connexion puis réessaie."}
        action={
          <Button type="button" variant="outline" size="sm" className="min-h-10 md:min-h-8" onClick={() => void refetch()}>
            Réessayer
          </Button>
        }
      />
    );

  if (!data?.items.length) {
    const none = stats && stats.accounts.length === 0;
    return (
      <EmptyState
        icon={<Mail />}
        title={none ? "Aucun compte connecté" : "Rien d'important pour le moment"}
        description={none ? "Connecte Gmail ou une boîte IMAP pour voir ici les messages qui comptent." : "Les emails urgents ou à traiter apparaîtront ici dès leur arrivée."}
        action={
          none ? (
            <Link href="/accounts" className={buttonVariants({ size: "sm" }) + " min-h-10 md:min-h-8"}>
              Ajouter un compte
            </Link>
          ) : undefined
        }
        className="py-12"
      />
    );
  }

  return (
    <div>
      {data.items.map((e) => (
        <EmailRow key={e.id} email={e} variant="feed" onSelect={(id) => router.push(`/inbox?open=${id}`)} />
      ))}
    </div>
  );
}
