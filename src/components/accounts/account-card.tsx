"use client";

import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Mail, RefreshCw, Send, Server, Settings, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { AccountSettingsDialog } from "@/components/accounts/account-settings-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api-client";
import { ago } from "@/lib/format";
import { STATS_KEY, useSyncAccounts } from "@/lib/hooks";
import type { AccountDto, AccountStatusDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS: Record<AccountStatusDto, { label: string; cls: string }> = {
  ACTIVE: { label: "Connecté", cls: "bg-ok/12 text-ok ring-ok/30" },
  ERROR: { label: "Erreur", cls: "bg-urgent/12 text-urgent ring-urgent/30" },
  NEEDS_REAUTH: { label: "Reconnexion requise", cls: "bg-high/12 text-high ring-high/30" },
  PAUSED: { label: "En pause", cls: "bg-muted text-muted-foreground ring-border" },
};

export function AccountCard({ account, onReconnect }: { account: AccountDto; onReconnect: (a: AccountDto) => void }) {
  const qc = useQueryClient();
  const sync = useSyncAccounts();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const st = STATUS[account.status];
  const broken = account.status === "ERROR" || account.status === "NEEDS_REAUTH";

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
  const remove = async () => {
    setBusy(true);
    try {
      await api(`/api/accounts/${account.id}`, { method: "DELETE" });
      toast.success(`Compte « ${account.label} » supprimé.`);
      setConfirmDelete(false);
      void qc.invalidateQueries({ queryKey: ["emails"] });
      await refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={cn("rounded-xl border bg-card p-4", broken ? "border-urgent/30" : "border-border", !account.enabled && "opacity-70")}>
      <div className="flex items-start gap-3">
        <span className="mt-1 size-3 shrink-0 rounded-full" style={{ backgroundColor: account.color }} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 max-w-full truncate font-semibold">{account.label}</h3>
            <span className={cn("shrink-0 rounded-md px-1.5 py-0.5 text-[11px] leading-none font-semibold ring-1", st.cls)}>{st.label}</span>
            {account.demo && <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] leading-none font-medium text-muted-foreground ring-1 ring-border">Démo</span>}
          </div>
          <p className="mt-0.5 truncate text-sm text-muted-foreground" title={account.email}>{account.email}</p>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex min-w-0 max-w-full items-center gap-1">
              {account.provider === "GMAIL" ? <Mail className="size-3.5 shrink-0" /> : <Server className="size-3.5 shrink-0" />}
              {account.provider === "GMAIL" ? "Gmail · OAuth2" : (account.imap?.host ?? "IMAP")}
            </span>
            <span>
              <strong className="font-semibold tabular-nums text-foreground">{account.unreadCount}</strong> non lu{account.unreadCount > 1 ? "s" : ""}
            </span>
            <span>Synchro : {ago(account.lastSyncAt)}</span>
            <span className={cn("inline-flex items-center gap-1", !account.canSend && "text-high")}>
              <Send className="size-3.5" />
              {account.canSend ? (account.signature ? "Envoi prêt · signature définie" : "Envoi prêt · sans signature") : "Envoi non configuré"}
            </span>
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Synchroniser ${account.label}`}
            title="Synchroniser maintenant"
            disabled={sync.isPending || !account.enabled}
            onClick={() => sync.mutate([account.id])}
          >
            <RefreshCw className={cn(sync.isPending && "animate-spin")} />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Réglages de ${account.label}`} title="Réglages : signature, envoi" onClick={() => setSettingsOpen(true)}>
            <Settings />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Supprimer ${account.label}`} title="Supprimer" className="hover:text-urgent" onClick={() => setConfirmDelete(true)}>
            <Trash2 />
          </Button>
        </div>
      </div>

      {broken && (
        <div className="mt-3 flex items-start gap-2 rounded-lg bg-urgent/8 p-3 text-sm ring-1 ring-urgent/20">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-urgent" aria-hidden />
          <div className="min-w-0 flex-1 space-y-2">
            <p role="alert" className="break-words text-foreground/90">{account.lastError ?? "La dernière synchronisation a échoué."}</p>
            <div className="flex flex-wrap gap-2">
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
                <Button size="sm" variant="ghost" disabled={sync.isPending} onClick={() => sync.mutate([account.id])}>
                  Réessayer
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="mt-3 flex items-center gap-2 border-t border-border/60 pt-3">
        <Switch id={`en-${account.id}`} size="sm" checked={account.enabled} disabled={busy} onCheckedChange={toggle} />
        <label htmlFor={`en-${account.id}`} className="py-2 text-xs text-muted-foreground">
          Synchronisation {account.enabled ? "active" : "désactivée"}
        </label>
      </div>

      <AccountSettingsDialog account={account} open={settingsOpen} onOpenChange={setSettingsOpen} />

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Supprimer « {account.label} » ?</DialogTitle>
            <DialogDescription>
              Cette action est irréversible. Le compte, ses identifiants chiffrés et ses emails enregistrés ici seront effacés de Mission Control. Tes messages restent intacts chez {account.provider === "GMAIL" ? "Gmail" : "ton fournisseur"}.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)} disabled={busy}>
              Annuler
            </Button>
            <Button variant="destructive" onClick={remove} disabled={busy}>
              {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} {busy ? "Suppression…" : "Supprimer définitivement"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}
