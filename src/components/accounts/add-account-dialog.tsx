"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Mail, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, ApiError } from "@/lib/api-client";
import { STATS_KEY } from "@/lib/hooks";
import { IMAP_PRESETS } from "@/lib/presets";
import { imapAccountSchema } from "@/lib/schemas";
import type { AccountDto } from "@/lib/types";

interface FormState {
  label: string;
  email: string;
  username: string;
  password: string;
  preset: string;
  imapHost: string;
  imapPort: string;
  imapSecure: boolean;
  smtpEnabled: boolean;
  smtpHost: string;
  smtpPort: string;
  smtpSecure: boolean;
  smtpSaveToSent: boolean;
}

const EMPTY: FormState = {
  label: "",
  email: "",
  username: "",
  password: "",
  preset: "",
  imapHost: "",
  imapPort: "993",
  imapSecure: true,
  smtpEnabled: false,
  smtpHost: "",
  smtpPort: "465",
  smtpSecure: true,
  smtpSaveToSent: true,
};

const MSG_ID = "acc-form-msg";

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

type TestState = { kind: "idle" } | { kind: "testing" } | { kind: "ok"; unseen: number } | { kind: "error"; message: string };

/**
 * Ajout (ou reconnexion) d'un compte.
 *  - Gmail : redirection vers l'écran de consentement Google (OAuth2) — aucun mot de passe ne transite par nous.
 *  - IMAP/SMTP : formulaire avec test de connexion AVANT enregistrement ; le mot de passe est chiffré côté serveur.
 */
export function AddAccountDialog({ open, onOpenChange, reconnect }: { open: boolean; onOpenChange: (o: boolean) => void; reconnect?: AccountDto | null }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {/* Le contenu du dialogue est démonté à la fermeture : le formulaire repart donc vierge (ou prérempli) à chaque ouverture. */}
        <AccountForm reconnect={reconnect ?? null} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function initialForm(reconnect?: AccountDto | null): FormState {
  if (!reconnect) return EMPTY;
  return {
    ...EMPTY,
    label: reconnect.label,
    email: reconnect.email,
    username: reconnect.username && reconnect.username !== reconnect.email ? reconnect.username : "",
    imapHost: reconnect.imap?.host ?? "",
    imapPort: String(reconnect.imap?.port ?? 993),
    imapSecure: reconnect.imap?.secure ?? true,
    preset: "custom",
  };
}

function AccountForm({ reconnect, onDone }: { reconnect: AccountDto | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"gmail" | "imap">(reconnect?.provider === "IMAP" ? "imap" : "gmail");
  const [f, setF] = useState<FormState>(() => initialForm(reconnect));
  const [test, setTest] = useState<TestState>({ kind: "idle" });
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setF((cur) => ({ ...cur, [key]: value }));
    setTest({ kind: "idle" }); // toute modification invalide le test précédent
  };

  const preset = IMAP_PRESETS.find((p) => p.id === f.preset);
  const applyPreset = (id: string) => {
    const p = IMAP_PRESETS.find((x) => x.id === id);
    setF((cur) => ({
      ...cur,
      preset: id,
      imapHost: p?.imap?.host ?? cur.imapHost,
      imapPort: String(p?.imap?.port ?? cur.imapPort),
      imapSecure: p?.imap?.secure ?? cur.imapSecure,
      smtpEnabled: p?.smtp ? true : cur.smtpEnabled,
      smtpHost: p?.smtp?.host ?? cur.smtpHost,
      smtpPort: String(p?.smtp?.port ?? cur.smtpPort),
      smtpSecure: p?.smtp?.secure ?? cur.smtpSecure,
      smtpSaveToSent: p ? !p.savesSent : cur.smtpSaveToSent,
    }));
    setTest({ kind: "idle" });
  };

  const buildPayload = () =>
    imapAccountSchema.safeParse({
      label: f.label,
      email: f.email,
      username: f.username.trim() || undefined,
      password: f.password,
      imap: { host: f.imapHost, port: f.imapPort, secure: f.imapSecure },
      smtp: f.smtpEnabled ? { host: f.smtpHost, port: f.smtpPort, secure: f.smtpSecure, saveToSent: f.smtpSaveToSent } : undefined,
    });

  const runTest = async () => {
    const parsed = buildPayload();
    if (!parsed.success) return setTest({ kind: "error", message: parsed.error.issues[0]?.message ?? "Formulaire incomplet." });
    setTest({ kind: "testing" });
    try {
      const res = await api<{ unseen: number }>("/api/accounts/test", { method: "POST", body: parsed.data });
      setTest({ kind: "ok", unseen: res.unseen });
      toast.success("Connexion réussie.");
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Échec du test.";
      setTest({ kind: "error", message });
      toast.error(`Test de connexion échoué : ${message}`);
    }
  };

  const save = async () => {
    const parsed = buildPayload();
    if (!parsed.success) return setTest({ kind: "error", message: parsed.error.issues[0]?.message ?? "Formulaire incomplet." });
    setSaving(true);
    try {
      await api<AccountDto>("/api/accounts", { method: "POST", body: parsed.data });
      toast.success(`Compte « ${f.label} » ajouté — première synchronisation en cours…`);
      void qc.invalidateQueries({ queryKey: STATS_KEY });
      onDone();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Échec de l'ajout.";
      setTest({ kind: "error", message });
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const googleHref = `/api/oauth/google/start?label=${encodeURIComponent(f.label.trim())}`;

  return (
    <>
        <DialogHeader>
          <DialogTitle>{reconnect ? `Reconnecter « ${reconnect.label} »` : "Ajouter un compte email"}</DialogTitle>
          <DialogDescription>Tes identifiants sont chiffrés (AES-256) avant d&apos;être enregistrés. Mission Control ne les affiche jamais.</DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as "gmail" | "imap")}>
          <TabsList className="w-full">
            <TabsTrigger value="gmail">Gmail (OAuth)</TabsTrigger>
            <TabsTrigger value="imap">IMAP / SMTP</TabsTrigger>
          </TabsList>

          {/* ── Gmail ── */}
          <TabsContent value="gmail" className="space-y-4 pt-3">
            <Field id="g-label" label="Nom du compte" hint="Ex. « Gmail Pro » — sert à le repérer dans la boîte globale.">
              <Input id="g-label" value={f.label} onChange={(e) => set("label", e.target.value)} placeholder="Gmail Pro" maxLength={60} />
            </Field>
            <p className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
              Tu seras redirigé vers Google pour autoriser la lecture et le classement de tes emails. Aucun mot de passe ne passe par Mission Control, et tu peux révoquer l&apos;accès à tout moment depuis ton compte Google.
            </p>
            <a href={googleHref} className={buttonVariants({ className: "w-full", size: "lg" })}>
              <Mail data-icon="inline-start" /> Se connecter avec Google
            </a>
          </TabsContent>

          {/* ── IMAP / SMTP ── */}
          <TabsContent value="imap" className="space-y-4 pt-3">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="i-label" label="Nom du compte">
                <Input id="i-label" value={f.label} onChange={(e) => set("label", e.target.value)} placeholder="IMAP Entreprise" maxLength={60} />
              </Field>
              <Field id="i-email" label="Adresse email">
                <Input id="i-email" aria-describedby={test.kind === "error" ? MSG_ID : undefined} aria-invalid={test.kind === "error" ? true : undefined} type="email" value={f.email} onChange={(e) => set("email", e.target.value)} placeholder="moi@entreprise.com" autoComplete="off" />
              </Field>
            </div>

            <Field id="i-preset" label="Fournisseur" hint={preset?.hint}>
              <select
                id="i-preset"
                value={f.preset}
                onChange={(e) => applyPreset(e.target.value)}
                className="h-8 pointer-coarse:h-10 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30 [&>option]:bg-popover"
              >
                <option value="" disabled>
                  Choisir pour préremplir les serveurs…
                </option>
                {IMAP_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="i-user" label="Identifiant" hint="Laisse vide si c'est l'adresse email.">
                <Input id="i-user" value={f.username} onChange={(e) => set("username", e.target.value)} placeholder={f.email || "identique à l'adresse"} autoComplete="off" />
              </Field>
              <Field id="i-pass" label={reconnect ? "Nouveau mot de passe" : "Mot de passe"}>
                <Input id="i-pass" aria-describedby={test.kind === "error" ? MSG_ID : undefined} aria-invalid={test.kind === "error" ? true : undefined} type="password" value={f.password} onChange={(e) => set("password", e.target.value)} autoComplete="new-password" />
              </Field>
            </div>

            <fieldset className="space-y-3 rounded-lg border border-border p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">Réception (IMAP)</legend>
              <div className="grid grid-cols-[1fr_5.5rem] gap-3">
                <Field id="i-host" label="Serveur">
                  <Input id="i-host" aria-describedby={test.kind === "error" ? MSG_ID : undefined} aria-invalid={test.kind === "error" ? true : undefined} value={f.imapHost} onChange={(e) => set("imapHost", e.target.value)} placeholder="imap.exemple.com" autoComplete="off" />
                </Field>
                <Field id="i-port" label="Port">
                  <Input id="i-port" inputMode="numeric" value={f.imapPort} onChange={(e) => set("imapPort", e.target.value)} />
                </Field>
              </div>
              <div className="flex items-center gap-2">
                <Switch id="i-secure" size="sm" checked={f.imapSecure} onCheckedChange={(v) => set("imapSecure", v)} />
                <Label htmlFor="i-secure" className="text-xs font-normal">
                  SSL/TLS direct (port 993)
                </Label>
              </div>
            </fieldset>

            <fieldset className="space-y-3 rounded-lg border border-border p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">Envoi (SMTP) — optionnel</legend>
              <div className="flex items-center gap-2">
                <Switch id="s-on" size="sm" checked={f.smtpEnabled} onCheckedChange={(v) => set("smtpEnabled", v)} />
                <Label htmlFor="s-on" className="text-xs font-normal">
                  Configurer l&apos;envoi (pour répondre plus tard depuis le dashboard)
                </Label>
              </div>
              {f.smtpEnabled && (
                <>
                  <div className="grid grid-cols-[1fr_5.5rem] gap-3">
                    <Field id="s-host" label="Serveur">
                      <Input id="s-host" aria-describedby={test.kind === "error" ? MSG_ID : undefined} aria-invalid={test.kind === "error" ? true : undefined} value={f.smtpHost} onChange={(e) => set("smtpHost", e.target.value)} placeholder="smtp.exemple.com" autoComplete="off" />
                    </Field>
                    <Field id="s-port" label="Port">
                      <Input id="s-port" inputMode="numeric" value={f.smtpPort} onChange={(e) => set("smtpPort", e.target.value)} />
                    </Field>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch id="s-secure" size="sm" checked={f.smtpSecure} onCheckedChange={(v) => set("smtpSecure", v)} />
                    <Label htmlFor="s-secure" className="text-xs font-normal">
                      SSL/TLS direct (465) — désactivé = STARTTLS (587)
                    </Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch id="s-sent" size="sm" checked={f.smtpSaveToSent} onCheckedChange={(v) => set("smtpSaveToSent", v)} />
                    <Label htmlFor="s-sent" className="text-xs font-normal">
                      Ranger une copie dans « Envoyés » (inutile chez Gmail, Outlook, Yahoo)
                    </Label>
                  </div>
                </>
              )}
            </fieldset>

            {test.kind !== "idle" && (
              <p
                id={MSG_ID}
                role={test.kind === "error" ? "alert" : "status"}
                className={
                  test.kind === "ok"
                    ? "flex items-start gap-2 rounded-lg bg-ok/10 p-3 text-sm text-ok ring-1 ring-ok/25"
                    : test.kind === "error"
                      ? "flex items-start gap-2 rounded-lg bg-urgent/10 p-3 text-sm text-urgent ring-1 ring-urgent/25"
                      : "flex items-center gap-2 text-sm text-muted-foreground"
                }
              >
                {test.kind === "testing" && (
                  <>
                    <Loader2 className="size-4 animate-spin" /> Connexion au serveur…
                  </>
                )}
                {test.kind === "ok" && (
                  <>
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> Connexion réussie — {test.unseen} message{test.unseen > 1 ? "s" : ""} non lu{test.unseen > 1 ? "s" : ""}.
                  </>
                )}
                {test.kind === "error" && (
                  <>
                    <XCircle className="mt-0.5 size-4 shrink-0" /> {test.message}
                  </>
                )}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => onDone()} disabled={saving}>
                Annuler
              </Button>
              <Button type="button" variant="outline" onClick={runTest} disabled={test.kind === "testing" || saving}>
                {test.kind === "testing" && <Loader2 className="animate-spin" data-icon="inline-start" />}
                Tester la connexion
              </Button>
              <Button type="button" onClick={save} disabled={saving || test.kind === "testing"}>
                {saving && <Loader2 className="animate-spin" data-icon="inline-start" />}
                {saving ? "Enregistrement…" : reconnect ? "Enregistrer" : "Ajouter le compte"}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
    </>
  );
}
