"use client";

import { failureMessage } from "@/components/ui/failure-message";
import { useQueryClient } from "@tanstack/react-query";
import { Mail, RefreshCw, Send, Server, Settings, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { AccountSettingsDialog } from "@/components/accounts/account-settings-dialog";
import { describeAccountError } from "@/components/accounts/form-logic";
import { TechnicalHelp } from "@/components/accounts/technical-help";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api-client";
import { ago } from "@/lib/format";
import { STATS_KEY, useSyncAccounts } from "@/lib/hooks";
import type { AccountDto, AccountStatusDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS = {
  ACTIVE: { label: "Connecté", variant: "success" },
  ERROR: { label: "Erreur", variant: "urgent" },
  NEEDS_REAUTH: { label: "Reconnexion requise", variant: "warning" },
  PAUSED: { label: "En pause", variant: "secondary" },
} as const satisfies Record<AccountStatusDto, { label: string; variant: string }>;

export function AccountCard({ account, onReconnect }: { account: AccountDto; onReconnect: (a: AccountDto) => void }) {
  const qc = useQueryClient();
  const sync = useSyncAccounts();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const st = STATUS[account.status];
  const broken = account.status === "ERROR" || account.status === "NEEDS_REAUTH";
  const problem = broken ? describeAccountError(account.lastError) : null;

  const refresh = () => qc.invalidateQueries({ queryKey: STATS_KEY });
  const toggle = async (enabled: boolean) => {
    setBusy(true);
    try {
      await api(`/api/accounts/${account.id}`, { method: "PATCH", body: { enabled } });
      await refresh();
      toast.success(enabled ? `Synchronisation de « ${account.label} » activée.` : `Synchronisation de « ${account.label} » désactivée.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // Un échec est relancé : le dialogue de confirmation reste ouvert avec le message.
  const remove = async () => {
    await api(`/api/accounts/${account.id}`, { method: "DELETE" });
    toast.success(`Compte « ${account.label} » supprimé.`);
    void qc.invalidateQueries({ queryKey: ["emails"] });
    await refresh();
  };

  return (
    <li className={cn("space-y-3 rounded-xl border bg-card p-4 shadow-xs", broken ? "border-destructive/30" : "border-border")}>
      <div className="flex items-start gap-3">
        <span className="mt-1.5 size-3 shrink-0 rounded-full" style={{ backgroundColor: account.color }} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="type-card-title min-w-0 [overflow-wrap:anywhere]">{account.label}</h2>
            <Badge variant={st.variant}>{st.label}</Badge>
            {account.demo && <Badge variant="outline">Démo</Badge>}
          </div>
          {account.email !== account.label && <p className="mt-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">{account.email}</p>}
          <p className="type-caption mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
            <span className="inline-flex min-w-0 max-w-full items-center gap-1">
              {account.provider === "GMAIL" ? <Mail aria-hidden className="size-3.5 shrink-0" /> : <Server aria-hidden className="size-3.5 shrink-0" />}
              <span className="min-w-0 [overflow-wrap:anywhere]">{account.provider === "GMAIL" ? "Gmail" : (account.imap?.host ?? "IMAP")}</span>
            </span>
            <span>
              <strong className="font-semibold tabular-nums text-foreground">{account.unreadCount.toLocaleString("fr-FR")}</strong> non lu{account.unreadCount > 1 ? "s" : ""}
            </span>
            <span>Synchro : {ago(account.lastSyncAt)}</span>
            <span className={cn("inline-flex items-center gap-1", !account.canSend && "text-warning")}>
              <Send aria-hidden className="size-3.5 shrink-0" />
              {account.canSend ? (account.signature ? "Envoi prêt · signature définie" : "Envoi prêt · sans signature") : "Envoi non configuré"}
            </span>
          </p>
        </div>
      </div>

      {problem && (
        <Alert
          variant={account.status === "ERROR" ? "error" : "warning"}
          className="p-3"
          action={
            <>
              {account.provider === "GMAIL" ? (
                <Link href={`/api/oauth/google/start?label=${encodeURIComponent(account.label)}`} className={buttonVariants({ size: "sm", variant: "outline" })} prefetch={false}>
                  Reconnecter avec Google
                </Link>
              ) : (
                <Button size="sm" variant="outline" onClick={() => onReconnect(account)}>
                  Mettre à jour le mot de passe
                </Button>
              )}
              {account.status === "ERROR" && (
                <Button size="sm" variant="ghost" loading={sync.isPending} onClick={() => sync.mutate([account.id])}>
                  Réessayer
                </Button>
              )}
            </>
          }
        >
          <p className="[overflow-wrap:anywhere]">{problem.message}</p>
          {problem.detail && (
            <TechnicalHelp summary="Détail technique">
              <p>{problem.detail}</p>
            </TechnicalHelp>
          )}
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-3">
        <div className="flex items-center gap-3 pointer-coarse:min-h-11">
          <Switch id={`en-${account.id}`} checked={account.enabled} disabled={busy} onCheckedChange={toggle} />
          <label htmlFor={`en-${account.id}`} className="type-caption py-2 text-muted-foreground pointer-coarse:py-3.5">
            Synchronisation {account.enabled ? "active" : "désactivée"}
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Synchroniser ${account.label}`}
            title="Synchroniser maintenant"
            loading={sync.isPending}
            disabled={!account.enabled}
            onClick={() => sync.mutate([account.id])}
          >
            <RefreshCw data-icon="inline-start" /> Synchroniser
          </Button>
          <Button variant="ghost" size="sm" aria-label={`Réglages de ${account.label}`} title="Réglages : signature, envoi" onClick={() => setSettingsOpen(true)}>
            <Settings data-icon="inline-start" /> Réglages
          </Button>
          <ConfirmDialog
            destructive
            trigger={
              <Button variant="ghost" size="sm" aria-label={`Supprimer ${account.label}`} className="hover:text-destructive">
                <Trash2 data-icon="inline-start" /> Supprimer
              </Button>
            }
            title={`Supprimer « ${account.label} » ?`}
            description={`Cette action est irréversible. Le compte, ses identifiants chiffrés et ses emails enregistrés ici seront effacés de Mission Control. Vos messages restent intacts chez ${account.provider === "GMAIL" ? "Gmail" : "votre fournisseur"}.`}
            confirmLabel="Supprimer définitivement"
            errorMessage={failureMessage(`La suppression du compte « ${account.label} » a échoué.`)}
            onConfirm={remove}
          />
        </div>
      </div>

      <AccountSettingsDialog account={account} open={settingsOpen} onOpenChange={setSettingsOpen} />
    </li>
  );
}
