"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ProjectColorPicker } from "@/components/projects/project-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api-client";
import { withSignature } from "@/lib/email/reply-text";
import { STATS_KEY } from "@/lib/hooks";
import { IMAP_PRESETS } from "@/lib/presets";
import type { AccountDto } from "@/lib/types";

/** Réglages d'un compte : identité d'envoi (nom + signature), serveur d'envoi (SMTP), nom et couleur. */
export function AccountSettingsDialog({ account, open, onOpenChange }: { account: AccountDto; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <SettingsForm account={account} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function SettingsForm({ account, onClose }: { account: AccountDto; onClose: () => void }) {
  const qc = useQueryClient();
  const isImap = account.provider === "IMAP";
  const [label, setLabel] = useState(account.label);
  const [color, setColor] = useState(account.color);
  const [senderName, setSenderName] = useState(account.senderName ?? "");
  const [signature, setSignature] = useState(account.signature ?? "");
  const [smtpOn, setSmtpOn] = useState(!!account.smtp);
  const [host, setHost] = useState(account.smtp?.host ?? "");
  const [port, setPort] = useState(String(account.smtp?.port ?? 465));
  const [secure, setSecure] = useState(account.smtp?.secure ?? true);
  const [username, setUsername] = useState(account.smtp?.username ?? "");
  const [password, setPassword] = useState("");
  const [saveToSent, setSaveToSent] = useState(account.smtp?.saveToSent ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyPreset = (id: string) => {
    const p = IMAP_PRESETS.find((x) => x.id === id);
    if (!p?.smtp) return;
    setHost(p.smtp.host);
    setPort(String(p.smtp.port));
    setSecure(p.smtp.secure);
    setSaveToSent(!p.savesSent);
  };

  const save = async () => {
    if (!label.trim()) return setError("Le nom du compte est vide");
    if (isImap && smtpOn) {
      const p = Number(port);
      if (!host.trim()) return setError("Indique le serveur d'envoi (SMTP)");
      if (!Number.isInteger(p) || p < 1 || p > 65535) return setError("Le port doit être un nombre entre 1 et 65535 (ex. 465 ou 587)");
    }
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { label, color, senderName: senderName.trim() || null, signature: signature.trim() || null };
      if (isImap) {
        body.smtp = smtpOn
          ? { host, port: Number(port), secure, saveToSent, ...(username.trim() ? { username: username.trim() } : {}), ...(password ? { password } : {}) }
          : null;
      }
      await api<AccountDto>(`/api/accounts/${account.id}`, { method: "PATCH", body });
      await qc.invalidateQueries({ queryKey: STATS_KEY });
      toast.success("Réglages enregistrés");
      onClose();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Échec de l'enregistrement.";
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const displayFrom = senderName.trim() ? `${senderName.trim()} <${account.email}>` : account.email;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Réglages · {account.label}</DialogTitle>
        <DialogDescription>{account.email}</DialogDescription>
      </DialogHeader>
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
          <div className="space-y-1.5">
            <Label htmlFor="s-label">Nom du compte</Label>
            <Input id="s-label" required value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} aria-invalid={!!error && !label.trim()} aria-describedby={error ? "s-error" : undefined} />
          </div>
          <div className="space-y-1.5">
            <Label>Couleur</Label>
            <ProjectColorPicker value={color} onChange={setColor} />
          </div>
        </div>

        <fieldset className="space-y-3 rounded-lg border border-border p-3">
          <legend className="px-1 text-xs font-medium text-muted-foreground">Identité d&apos;envoi</legend>
          <div className="space-y-1.5">
            <Label htmlFor="s-name">Nom affiché dans « De : »</Label>
            <Input id="s-name" value={senderName} onChange={(e) => setSenderName(e.target.value)} maxLength={80} placeholder="Baba Kourouma" />
            <p className="text-xs text-muted-foreground">
              Tes destinataires verront : <span className="font-medium text-foreground/90">{displayFrom}</span>
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="s-sig">Signature</Label>
            <Textarea id="s-sig" value={signature} onChange={(e) => setSignature(e.target.value)} rows={5} maxLength={2000} placeholder={"Baba Kourouma\nEnvol IA — vulgarisation de l'IA\n+224 6xx xx xx xx"} />
            <p className="text-xs text-muted-foreground">Ajoutée automatiquement sous chaque réponse envoyée depuis ce compte ; tu peux la modifier ou l&apos;enlever message par message.</p>
          </div>
          {signature.trim() && (
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">Aperçu sous une réponse</p>
              <pre className="max-h-40 overflow-auto rounded-lg bg-muted/50 p-3 font-[inherit] text-[13px] leading-relaxed whitespace-pre-wrap">{`Merci pour ton message, je reviens vers toi demain.${withSignature("", signature)}`}</pre>
            </div>
          )}
        </fieldset>

        {isImap ? (
          <fieldset className="space-y-3 rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-medium text-muted-foreground">Serveur d&apos;envoi (SMTP)</legend>
            <div className="flex items-center gap-2">
              <Switch id="smtp-on" size="sm" checked={smtpOn} onCheckedChange={setSmtpOn} />
              <Label htmlFor="smtp-on" className="text-xs font-normal">
                Autoriser les réponses depuis ce compte
              </Label>
            </div>
            {smtpOn && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="smtp-preset">Préréglage</Label>
                  <NativeSelect id="smtp-preset" defaultValue="" onChange={(e) => applyPreset(e.target.value)}>
                    <option value="" disabled>
                      Remplir depuis un fournisseur…
                    </option>
                    {IMAP_PRESETS.filter((p) => p.smtp).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <div className="grid grid-cols-[1fr_5.5rem] gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="smtp-host">Serveur</Label>
                    <Input id="smtp-host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="smtp.exemple.com" autoComplete="off" aria-invalid={!!error && !host.trim()} aria-describedby={error ? "s-error" : undefined} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="smtp-port">Port</Label>
                    <Input id="smtp-port" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} aria-invalid={!!error && !(Number.isInteger(Number(port)) && Number(port) >= 1 && Number(port) <= 65535)} aria-describedby={error ? "s-error" : undefined} />
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Switch id="smtp-secure" size="sm" checked={secure} onCheckedChange={setSecure} />
                  <Label htmlFor="smtp-secure" className="text-xs font-normal">
                    SSL/TLS direct (465) — désactivé = STARTTLS (587)
                  </Label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="smtp-user">Identifiant</Label>
                    <Input id="smtp-user" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="comme la réception" autoComplete="off" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="smtp-pass">Mot de passe</Label>
                    <Input id="smtp-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={account.smtp ? "inchangé" : "comme la réception"} autoComplete="new-password" />
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Switch id="smtp-sent" size="sm" checked={saveToSent} onCheckedChange={setSaveToSent} />
                  <Label htmlFor="smtp-sent" className="text-xs font-normal">
                    Ranger une copie dans « Envoyés » (à désactiver chez Gmail, Outlook, Yahoo : ils le font déjà)
                  </Label>
                </div>
                <p className="text-xs text-muted-foreground">La connexion est testée avant l&apos;enregistrement.</p>
              </>
            )}
          </fieldset>
        ) : (
          <p className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
            Les réponses de ce compte Gmail partent via l&apos;API Gmail (elles apparaissent dans tes « Envoyés »). Si l&apos;envoi est refusé, l&apos;autorisation d&apos;envoi n&apos;a pas encore été accordée :{" "}
            <a href={`/api/oauth/google/start?label=${encodeURIComponent(account.label)}`} className={buttonVariants({ variant: "link", size: "xs", className: "h-auto p-0 text-xs" })}>
              reconnecter avec Google
            </a>
            .
          </p>
        )}

        {error && (
          <p id="s-error" role="alert" className="rounded-lg bg-urgent/10 p-3 text-sm text-urgent ring-1 ring-urgent/25">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button type="submit" disabled={busy}>
            {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} {busy ? "Enregistrement…" : "Enregistrer"}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
