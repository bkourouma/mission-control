"use client";

import { useQuery } from "@tanstack/react-query";
import { Mail } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EmailRow } from "@/components/email/email-row";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { useStats } from "@/lib/hooks";
import type { EmailPage } from "@/lib/types";

/** Les 10 derniers emails importants (priorité élevée/urgente ou marqués « nécessite action »), tous comptes confondus. */
export function HomeEmailFeed() {
  const router = useRouter();
  const { data: stats } = useStats();
  const { data, isLoading, error } = useQuery({
    queryKey: ["emails", "home-feed"],
    queryFn: () => api<EmailPage>("/api/emails?important=1&limit=10&status=all"),
    refetchInterval: 20_000,
  });

  if (isLoading) {
    return (
      <div className="space-y-px">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="space-y-2 border-b border-border/60 p-3 pl-4">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3.5 w-4/5" />
          </div>
        ))}
      </div>
    );
  }
  if (error) return <p className="p-4 text-sm text-muted-foreground">{error.message}</p>;

  if (!data?.items.length) {
    const none = stats && stats.accounts.length === 0;
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
        <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Mail className="size-5" />
        </span>
        <p className="text-sm font-medium">{none ? "Aucun compte connecté" : "Rien d'important pour le moment"}</p>
        <p className="max-w-xs text-xs text-muted-foreground">
          {none ? "Connecte Gmail ou une boîte IMAP pour voir ici les messages qui comptent." : "Les emails urgents ou à traiter apparaîtront ici dès leur arrivée."}
        </p>
        {none && (
          <Link href="/accounts" className={buttonVariants({ size: "sm" })}>
            Ajouter un compte
          </Link>
        )}
      </div>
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
