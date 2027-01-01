"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Mail } from "lucide-react";
import { cloneElement, useState } from "react";
import { toast } from "sonner";
import { fieldErrorsFrom, type FieldErrors } from "@/components/accounts/form-logic";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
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

/** Champ du formulaire : libellé visible, aide, erreur reliée au champ (`aria-invalid` et `aria-describedby`). */
function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: React.ReactElement<React.AriaAttributes> }) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-err` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {cloneElement(children, { "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      <FieldError id={`${id}-err`}>{error}</FieldError>
    </div>
  );
}

/** Interrupteur avec son libellé cliquable. */
function Toggle({ id, checked, onChange, children }: { id: string; checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 pointer-coarse:min-h-11">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id} className="py-2 text-xs leading-snug font-normal">
        {children}
      </Label>
    </div>
  );
}

/** Champ à corriger en premier : clé d'erreur → identifiant du champ. */
const FIELD_IDS: Record<string, string> = {
  label: "i-label",
  email: "i-email",
  username: "i-user",
  password: "i-pass",
  "imap.host": "i-host",
  "imap.port": "i-port",
  "smtp.host": "s-host",
  "smtp.port": "s-port",
};

type TestState = { kind: "idle" } | { kind: "testing" } | { kind: "ok"; unseen: number } | { kind: "error"; message: string };

/**
 * Ajout (ou reconnexion) d'un compte.
 *  - Gmail : redirection vers l'écran de consentement Google (OAuth2) — aucun mot de passe ne transite par nous.
 *  - IMAP/SMTP : formulaire avec test de connexion AVANT enregistrement ; le mot de passe est chiffré côté serveur.
 */
export function AddAccountDialog({ open, onOpenChange, reconnect }: { open: boolean; onOpenChange: (o: boolean) => void; reconnect?: AccountDto | null }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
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
  const [errors, setErrors] = useState<FieldErrors>({});
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setF((cur) => ({ ...cur, [key]: value }));
    setTest({ kind: "idle" }); // toute modification invalide le test précédent
    setErrors({});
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
    setErrors({});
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

  /** Formulaire validé, ou `null` après avoir signalé chaque champ à corriger. */
  const validate = () => {
    const parsed = buildPayload();
    if (parsed.success) {
      setErrors({});
      return parsed.data;
    }
    const next = fieldErrorsFrom(parsed.error.issues);
    setErrors(next);
    setTest({ kind: "idle" });
    const first = Object.keys(next).find((key) => FIELD_IDS[key]);
    if (first) document.getElementById(FIELD_IDS[first])?.focus();
    return null;
  };

  const runTest = async () => {
    const data = validate();
    if (!data) return;
    setTest({ kind: "testing" });
    try {
      const res = await api<{ unseen: number }>("/api/accounts/test", { method: "POST", body: data });
      setTest({ kind: "ok", unseen: res.unseen });
      toast.success("Connexion réussie.");
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Échec du test.";
      setTest({ kind: "error", message });
      toast.error(`Test de connexion échoué : ${message}`);
    }
  };

  const save = async () => {
    const data = validate();
    if (!data) return;
    setSaving(true);
    try {
      await api<AccountDto>("/api/accounts", { method: "POST", body: data });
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
          <DialogDescription>Vos identifiants sont chiffrés avant d&apos;être enregistrés. Mission Control ne les affiche jamais.</DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as "gmail" | "imap")}>
          <TabsList className="w-full">
            <TabsTrigger value="gmail">Gmail</TabsTrigger>
            <TabsTrigger value="imap">Autre (IMAP / SMTP)</TabsTrigger>
          </TabsList>

          {/* ── Gmail ── */}
          <TabsContent value="gmail" className="space-y-4 pt-3">
            <Field id="g-label" label="Nom du compte" hint="Ex. « Gmail Pro » — sert à le repérer dans la boîte globale.">
              <Input id="g-label" value={f.label} onChange={(e) => set("label", e.target.value)} placeholder="Gmail Pro" maxLength={60} />
            </Field>
            <p className="rounded-lg bg-surface-sunken p-3 text-xs text-muted-foreground">
              Vous serez redirigé vers Google pour autoriser la lecture et le classement de vos emails. Aucun mot de passe ne passe par Mission Control, et vous pouvez révoquer l&apos;accès à tout moment depuis votre compte Google.
            </p>
            <a href={googleHref} className={buttonVariants({ className: "w-full", size: "lg" })}>
              <Mail data-icon="inline-start" /> Se connecter avec Google
            </a>
          </TabsContent>

          {/* ── IMAP / SMTP ── */}
          <TabsContent value="imap" className="pt-3">
            <form
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!saving && test.kind !== "testing") void save();
              }}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="i-label" error={errors.label} label="Nom du compte">
                  <Input id="i-label" value={f.label} onChange={(e) => set("label", e.target.value)} placeholder="IMAP Entreprise" maxLength={60} />
                </Field>
                <Field id="i-email" error={errors.email} label="Adresse email">
                  <Input id="i-email" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} placeholder="moi@entreprise.com" autoComplete="off" />
                </Field>
              </div>

              <Field id="i-preset" label="Fournisseur" hint={preset?.hint}>
                <NativeSelect id="i-preset" value={f.preset} onChange={(e) => applyPreset(e.target.value)}>
                  <option value="" disabled>
                    Choisir pour préremplir les serveurs…
                  </option>
                  {IMAP_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="i-user" error={errors.username} label="Identifiant" hint="Laissez vide si c'est l'adresse email.">
                  <Input id="i-user" value={f.username} onChange={(e) => set("username", e.target.value)} placeholder={f.email || "identique à l'adresse"} autoComplete="off" />
                </Field>
                <Field id="i-pass" error={errors.password} label={reconnect ? "Nouveau mot de passe" : "Mot de passe"}>
                  <Input id="i-pass" type="password" value={f.password} onChange={(e) => set("password", e.target.value)} autoComplete="new-password" />
                </Field>
              </div>

              <fieldset className="space-y-3 rounded-lg border border-border p-3">
                <legend className="px-1 text-xs font-medium text-muted-foreground">Réception (IMAP)</legend>
                <div className="grid grid-cols-[1fr_5.5rem] gap-3">
                  <Field id="i-host" error={errors["imap.host"]} label="Serveur">
                    <Input id="i-host" value={f.imapHost} onChange={(e) => set("imapHost", e.target.value)} placeholder="imap.exemple.com" autoComplete="off" />
                  </Field>
                  <Field id="i-port" error={errors["imap.port"]} label="Port">
                    <Input id="i-port" inputMode="numeric" value={f.imapPort} onChange={(e) => set("imapPort", e.target.value)} />
                  </Field>
                </div>
                <Toggle id="i-secure" checked={f.imapSecure} onChange={(v) => set("imapSecure", v)}>
                  Connexion chiffrée directe (SSL/TLS, port 993)
                </Toggle>
              </fieldset>

              <fieldset className="space-y-3 rounded-lg border border-border p-3">
                <legend className="px-1 text-xs font-medium text-muted-foreground">Envoi (SMTP) — optionnel</legend>
                <Toggle id="s-on" checked={f.smtpEnabled} onChange={(v) => set("smtpEnabled", v)}>
                  Configurer l&apos;envoi (pour répondre plus tard depuis le dashboard)
                </Toggle>
                {f.smtpEnabled && (
                  <>
                    <div className="grid grid-cols-[1fr_5.5rem] gap-3">
                      <Field id="s-host" error={errors["smtp.host"]} label="Serveur">
                        <Input id="s-host" value={f.smtpHost} onChange={(e) => set("smtpHost", e.target.value)} placeholder="smtp.exemple.com" autoComplete="off" />
                      </Field>
                      <Field id="s-port" error={errors["smtp.port"]} label="Port">
                        <Input id="s-port" inputMode="numeric" value={f.smtpPort} onChange={(e) => set("smtpPort", e.target.value)} />
                      </Field>
                    </div>
                    <Toggle id="s-secure" checked={f.smtpSecure} onChange={(v) => set("smtpSecure", v)}>
                      Connexion chiffrée directe (SSL/TLS, port 465). Désactivé : STARTTLS (port 587)
                    </Toggle>
                    <Toggle id="s-sent" checked={f.smtpSaveToSent} onChange={(v) => set("smtpSaveToSent", v)}>
                      Ranger une copie dans « Envoyés » (inutile chez Gmail, Outlook, Yahoo)
                    </Toggle>
                  </>
                )}
              </fieldset>

              {test.kind === "testing" && (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Spinner label="Connexion au serveur" /> Connexion au serveur…
                  </p>
                )}
              {test.kind === "ok" && (
                  <Alert variant="success" className="p-3">
                    Connexion réussie — {test.unseen} message{test.unseen > 1 ? "s" : ""} non lu{test.unseen > 1 ? "s" : ""}.
                  </Alert>
                )}
              {test.kind === "error" && (
                  <Alert variant="error" className="p-3" title="La connexion n'a pas abouti">
                    <span className="[overflow-wrap:anywhere]">{test.message}</span>
                  </Alert>
                )}

              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => onDone()} disabled={saving}>
                  Annuler
                </Button>
                <Button type="button" variant="outline" onClick={runTest} loading={test.kind === "testing"} disabled={saving}>
                  Tester la connexion
                </Button>
                <Button type="submit" loading={saving} disabled={test.kind === "testing"}>
                  {saving ? "Enregistrement…" : reconnect ? "Enregistrer" : "Ajouter le compte"}
                </Button>
              </DialogFooter>
            </form>
          </TabsContent>
        </Tabs>
    </>
  );
}
