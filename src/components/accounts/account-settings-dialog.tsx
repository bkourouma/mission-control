"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { isValidPort, type FieldErrors } from "@/components/accounts/form-logic";
import { ProjectColorPicker } from "@/components/projects/project-dialog";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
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
      <DialogContent className="sm:max-w-lg">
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
  const [errors, setErrors] = useState<FieldErrors>({});
  const clearError = (key: string) => setErrors((cur) => ({ ...cur, [key]: "" }));
  const invalid = (key: string, id: string) => (errors[key] ? { "aria-invalid": true, "aria-describedby": `${id}-err` } : {});

  const applyPreset = (id: string) => {
    const p = IMAP_PRESETS.find((x) => x.id === id);
    if (!p?.smtp) return;
    setHost(p.smtp.host);
    setPort(String(p.smtp.port));
    setSecure(p.smtp.secure);
    setSaveToSent(!p.savesSent);
  };

  const save = async () => {
    const next: FieldErrors = {};
    if (!label.trim()) next.label = "Le nom du compte est vide.";
    if (isImap && smtpOn) {
      if (!host.trim()) next.host = "Indiquez le serveur d'envoi (SMTP).";
      if (!isValidPort(port)) next.port = "Le port doit être un nombre entre 1 et 65535 (ex. 465 ou 587).";
    }
    setErrors(next);
    const first = next.label ? "s-label" : next.host ? "smtp-host" : next.port ? "smtp-port" : null;
    if (first) return document.getElementById(first)?.focus();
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
        noValidate
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="s-label">Nom du compte</Label>
            <Input id="s-label" required value={label} onChange={(e) => { setLabel(e.target.value); clearError("label"); }} maxLength={60} {...invalid("label", "s-label")} />
            <FieldError id="s-label-err">{errors.label}</FieldError>
          </div>
          <div className="space-y-1.5">
            <p className="text-sm leading-none font-medium">Couleur</p>
            <ProjectColorPicker value={color} onChange={setColor} />
          </div>
        </div>

        <fieldset className="space-y-3 rounded-lg border border-border p-3">
          <legend className="px-1 text-xs font-medium text-muted-foreground">Identité d&apos;envoi</legend>
          <div className="space-y-1.5">
            <Label htmlFor="s-name">Nom affiché dans « De : »</Label>
            <Input id="s-name" value={senderName} onChange={(e) => setSenderName(e.target.value)} maxLength={80} placeholder="Baba Kourouma" />
            <p className="text-xs text-muted-foreground">
              Vos destinataires verront : <span className="font-medium text-foreground/90">{displayFrom}</span>
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="s-sig">Signature</Label>
            <Textarea id="s-sig" value={signature} onChange={(e) => setSignature(e.target.value)} rows={5} maxLength={2000} placeholder={"Baba Kourouma\nEnvol IA — vulgarisation de l'IA\n+224 6xx xx xx xx"} />
            <p className="text-xs text-muted-foreground">Ajoutée automatiquement sous chaque réponse envoyée depuis ce compte ; vous pouvez la modifier ou l&apos;enlever message par message.</p>
          </div>
          {signature.trim() && (
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">Aperçu sous une réponse</p>
              <pre className="max-h-40 overflow-auto rounded-lg bg-muted/50 p-3 font-[inherit] text-[13px] leading-relaxed whitespace-pre-wrap">{`Merci pour votre message, je reviens vers vous demain.${withSignature("", signature)}`}</pre>
            </div>
          )}
        </fieldset>

        {isImap ? (
          <fieldset className="space-y-3 rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-medium text-muted-foreground">Serveur d&apos;envoi (SMTP)</legend>
            <div className="flex items-center gap-3 pointer-coarse:min-h-11">
              <Switch id="smtp-on" checked={smtpOn} onCheckedChange={setSmtpOn} />
              <Label htmlFor="smtp-on" className="py-2 text-xs leading-snug font-normal">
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
                    <Input id="smtp-host" value={host} onChange={(e) => { setHost(e.target.value); clearError("host"); }} placeholder="smtp.exemple.com" autoComplete="off" {...invalid("host", "smtp-host")} />
                    <FieldError id="smtp-host-err">{errors.host}</FieldError>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="smtp-port">Port</Label>
                    <Input id="smtp-port" inputMode="numeric" value={port} onChange={(e) => { setPort(e.target.value); clearError("port"); }} {...invalid("port", "smtp-port")} />
                  </div>
                </div>
                <FieldError id="smtp-port-err">{errors.port}</FieldError>
                <div className="flex items-center gap-3 pointer-coarse:min-h-11">
                  <Switch id="smtp-secure" checked={secure} onCheckedChange={setSecure} />
                  <Label htmlFor="smtp-secure" className="py-2 text-xs leading-snug font-normal">
                    Connexion chiffrée directe (SSL/TLS, port 465). Désactivé : STARTTLS (port 587)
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
                <div className="flex items-center gap-3 pointer-coarse:min-h-11">
                  <Switch id="smtp-sent" checked={saveToSent} onCheckedChange={setSaveToSent} />
                  <Label htmlFor="smtp-sent" className="py-2 text-xs leading-snug font-normal">
                    Ranger une copie dans « Envoyés » (à désactiver chez Gmail, Outlook, Yahoo : ils le font déjà)
                  </Label>
                </div>
                <p className="text-xs text-muted-foreground">La connexion est testée avant l&apos;enregistrement.</p>
              </>
            )}
          </fieldset>
        ) : (
          <div className="space-y-2 rounded-lg bg-surface-sunken p-3 text-xs text-muted-foreground">
            <p>Les réponses de ce compte partent par Gmail (vous les retrouvez dans vos « Envoyés »). Si l&apos;envoi est refusé, c&apos;est que l&apos;autorisation d&apos;envoyer n&apos;a pas encore été accordée.</p>
            <a href={`/api/oauth/google/start?label=${encodeURIComponent(account.label)}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Reconnecter avec Google
            </a>
          </div>
        )}

        {error && (
          <Alert variant="error" className="p-3" title="Les réglages n'ont pas été enregistrés">
            {error}
          </Alert>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button type="submit" loading={busy}>
            {busy ? "Enregistrement…" : "Enregistrer"}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
