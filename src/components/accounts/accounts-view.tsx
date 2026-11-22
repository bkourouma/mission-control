"use client";

import { LogoutButton } from "@/components/auth/logout-button";
import { AlertTriangle, Mail, Plus, Server, ShieldCheck } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AccountCard } from "@/components/accounts/account-card";
import { AddAccountDialog } from "@/components/accounts/add-account-dialog";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useStats } from "@/lib/hooks";
import type { AccountDto } from "@/lib/types";

export function AccountsView() {
  const { data: stats, isLoading, isError, refetch } = useStats();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [reconnect, setReconnect] = useState<AccountDto | null>(null);

  // Retour de l'écran Google : /accounts?connected=<email> ou /accounts?error=<message>
  const params = useSearchParams();
  const router = useRouter();
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current) return;
    const connected = params.get("connected");
    const error = params.get("error");
    if (!connected && !error) return;
    handled.current = true;
    if (connected) toast.success(`Compte ${connected} connecté — première synchronisation en cours…`);
    if (error) toast.error(error, { duration: 10_000 });
    router.replace("/accounts");
  }, [params, router]);

  const openAdd = (acc: AccountDto | null = null) => {
    setReconnect(acc);
    setDialogOpen(true);
  };
  const accounts = stats?.accounts ?? [];

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 md:p-8">
      <PageHeader
        title="Comptes email"
        description="Gmail, IMAP professionnel ou personnel : tout arrive dans la même boîte globale."
        actions={
          <Button onClick={() => openAdd()}>
            <Plus data-icon="inline-start" /> Ajouter un compte
          </Button>
        }
      />

      {isLoading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Chargement des comptes">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : isError && !stats ? (
        <EmptyState
          className="rounded-xl border border-dashed border-urgent/30"
          icon={<AlertTriangle />}
          title="Impossible de charger les comptes"
          description="Vérifie ta connexion puis réessaie."
          action={<Button variant="outline" onClick={() => void refetch()}>Réessayer</Button>}
        />
      ) : accounts.length === 0 ? (
        <section className="rounded-xl border border-dashed border-border p-8 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Mail className="size-6" />
          </span>
          <h2 className="mt-4 font-semibold">Connecte ton premier compte</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Ajoute autant de comptes que tu veux. Les messages sont analysés localement pour repérer les urgences et résumés en une ligne.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button onClick={() => openAdd()}>
              <Mail data-icon="inline-start" /> Gmail ou IMAP
            </Button>
          </div>
          <p className="mx-auto mt-6 flex max-w-md items-start gap-2 text-left text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ok" />
            <span>
              Mots de passe et tokens sont chiffrés en AES-256-GCM dans ta base locale. Pour tester sans compte réel : <code className="font-mono">npm run db:seed</code>.
            </span>
          </p>
        </section>
      ) : (
        <ul className="space-y-3">
          {accounts.map((a) => (
            <AccountCard key={a.id} account={a} onReconnect={openAdd} />
          ))}
        </ul>
      )}

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Server className="mt-0.5 size-3.5 shrink-0" />
        <span>
          La synchronisation continue (et l&apos;écoute temps réel IMAP) est assurée par le worker, qui tourne en permanence avec le dashboard (en local : <code className="font-mono">npm run dev:all</code>).
        </span>
      </p>

      {/* Sur téléphone la barre latérale (et son bouton de déconnexion) est masquée. */}
      <div className="md:hidden">
        <LogoutButton variant="outline" className="w-full justify-center" />
      </div>

      <AddAccountDialog open={dialogOpen} onOpenChange={setDialogOpen} reconnect={reconnect} />
    </div>
  );
}
