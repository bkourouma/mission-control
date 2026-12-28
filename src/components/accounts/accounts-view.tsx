"use client";

import { Mail, Plus, ShieldCheck } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AccountCard } from "@/components/accounts/account-card";
import { AddAccountDialog } from "@/components/accounts/add-account-dialog";
import { describeAccountError } from "@/components/accounts/form-logic";
import { TechnicalHelp } from "@/components/accounts/technical-help";
import { LogoutButton } from "@/components/auth/logout-button";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { useStats } from "@/lib/hooks";
import type { AccountDto } from "@/lib/types";

export function AccountsView() {
  const { data: stats, isLoading, isError, isFetching, refetch } = useStats();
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
    if (error) toast.error(describeAccountError(error).message, { duration: 10_000 });
    router.replace("/accounts");
  }, [params, router]);

  const openAdd = (acc: AccountDto | null = null) => {
    setReconnect(acc);
    setDialogOpen(true);
  };
  const accounts = stats?.accounts ?? [];
  const empty = !isLoading && !!stats && accounts.length === 0;

  return (
    <PageShell size="narrow">
      <PageHeader
        title="Comptes email"
        description="Gmail, messagerie professionnelle ou personnelle : tout arrive dans la même boîte globale."
        actions={
          // Sur l'écran vide, l'action principale est celle de l'état vide : un seul bouton principal.
          empty ? undefined : (
            <Button onClick={() => openAdd()}>
              <Plus data-icon="inline-start" /> Ajouter un compte
            </Button>
          )
        }
      />

      {isLoading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Chargement des comptes">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-3 rounded-xl border border-border bg-card p-4">
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ))}
        </div>
      ) : isError && !stats ? (
        <ErrorState title="Impossible de charger les comptes" description="Vérifiez votre connexion, puis réessayez." onRetry={() => void refetch()} retrying={isFetching} />
      ) : accounts.length === 0 ? (
        <EmptyState
          bordered
          headingLevel={2}
          icon={<Mail />}
          title="Connectez votre premier compte"
          description="Ajoutez autant de comptes que vous voulez. Les messages sont analysés sur votre installation pour repérer les urgences et résumés en une ligne."
          action={
            <Button onClick={() => openAdd()}>
              <Plus data-icon="inline-start" /> Ajouter un compte
            </Button>
          }
        >
          <p className="type-caption flex max-w-md items-start gap-2 text-left text-muted-foreground">
            <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
            <span>Les mots de passe et accès sont chiffrés avant d&apos;être enregistrés dans votre base.</span>
          </p>
          <TechnicalHelp>
            <p>Chiffrement AES-256-GCM, base locale.</p>
            <p>
              Pour tester sans compte réel : <code className="font-mono">npm run db:seed</code>.
            </p>
          </TechnicalHelp>
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {accounts.map((a) => (
            <AccountCard key={a.id} account={a} onReconnect={openAdd} />
          ))}
        </ul>
      )}

      <div className="space-y-1">
        <p className="type-caption text-muted-foreground">Les comptes se synchronisent en arrière-plan, tant que le service de synchronisation tourne.</p>
        <TechnicalHelp>
          <p>
            La synchronisation continue (et l&apos;écoute temps réel IMAP) est assurée par le worker, qui tourne en permanence avec le dashboard (en local :{" "}
            <code className="font-mono">npm run dev:all</code>).
          </p>
        </TechnicalHelp>
      </div>

      {/* Sur téléphone la barre latérale (et son bouton de déconnexion) est masquée. */}
      <div className="md:hidden">
        <LogoutButton variant="outline" className="w-full justify-center pointer-coarse:min-h-11" />
      </div>

      <AddAccountDialog open={dialogOpen} onOpenChange={setDialogOpen} reconnect={reconnect} />
    </PageShell>
  );
}
