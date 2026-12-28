"use client";

import { hardNavigate } from "@/lib/navigate";
import { Check, Copy, RotateCw, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { confirmFailure, SETUP_OFFLINE } from "./auth-messages";

type Begin = { secret: string; qr: string };

const STEPS = [
  "Installez une application d'authentification (Google Authenticator, Microsoft Authenticator, Authy, 1Password…).",
  "Scannez le QR code avec cette application (ou saisissez la clé).",
  "Saisissez le code à 6 chiffres qu'elle affiche.",
];

export function Setup2fa() {
  const [begin, setBegin] = useState<Begin | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const started = useRef(false);

  const start = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/auth/2fa/begin", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as Partial<Begin> & { error?: string };
      if (res.status === 401) {
        hardNavigate("/login");
        return;
      }
      if (res.status === 409) {
        hardNavigate("/");
        return;
      }
      if (!res.ok || !data.secret || !data.qr) return setError("Impossible de préparer l'activation. Réessayez dans un instant.");
      setBegin({ secret: data.secret, qr: data.qr });
    } catch {
      setError(SETUP_OFFLINE);
    }
  }, []);

  useEffect(() => {
    // Un seul démarrage : chaque appel génère un nouveau secret (le mode strict de React exécute les effets deux fois en développement).
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setExpired(false);
    try {
      const res = await fetch("/api/auth/2fa/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const data = (await res.json().catch(() => ({}))) as { recoveryCodes?: string[]; error?: string };
      if (!res.ok || !data.recoveryCodes) {
        setError(confirmFailure(res.status, data.error));
        setExpired(res.status === 401);
        setCode("");
        return;
      }
      setRecovery(data.recoveryCodes);
    } catch {
      setError(SETUP_OFFLINE);
    } finally {
      setBusy(false);
    }
  }

  if (recovery) {
    return (
      <div className="space-y-4">
        <p role="status" className="type-card-title flex items-center gap-2 text-success">
          <ShieldCheck className="size-5 shrink-0" aria-hidden /> Double authentification activée
        </p>
        <p className="type-body text-muted-foreground">
          Voici vos <strong className="text-foreground">codes de secours</strong>. Chacun sert une seule fois si vous perdez votre téléphone. Ils ne seront{" "}
          <strong className="text-foreground">plus jamais affichés</strong> : rangez-les dans votre gestionnaire de mots de passe.
        </p>
        <ul
          className="grid grid-cols-1 gap-2 rounded-lg bg-surface-sunken p-3 font-mono text-sm tabular-nums select-all min-[360px]:grid-cols-2"
          aria-label="Codes de secours"
        >
          {recovery.map((c) => (
            <li key={c} className="text-center tracking-wider">
              {c}
            </li>
          ))}
        </ul>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-11 w-full"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(recovery.join("\n"))
              .then(() => {
                setCopied(true);
                toast.success("Codes de secours copiés");
              })
              .catch(() => toast.error("Copie impossible : sélectionnez les codes à la main."));
          }}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied ? "Copiés" : "Copier les codes"}
        </Button>
        <Label className="min-h-11 font-normal">
          <Checkbox checked={saved} onCheckedChange={(v) => setSaved(v)} />
          J&apos;ai enregistré ces codes en lieu sûr.
        </Label>
        <Button type="button" size="lg" className="h-11 w-full" disabled={!saved} onClick={() => {
            hardNavigate("/");
          }}>
          Ouvrir le tableau de bord
        </Button>
      </div>
    );
  }

  // La préparation a échoué : pas d'indicateur sans fin, une explication et un nouvel essai.
  if (!begin && error) {
    return (
      <Alert
        variant="error"
        title="Le QR code n'a pas pu être préparé"
        action={
          <Button type="button" variant="outline" size="lg" className="h-11" onClick={() => void start()}>
            <RotateCw aria-hidden />
            Réessayer
          </Button>
        }
      >
        {error}
      </Alert>
    );
  }

  return (
    <form onSubmit={confirm} className="space-y-5" noValidate aria-busy={busy}>
      <ol className="type-body space-y-2 text-muted-foreground">
        {STEPS.map((step, i) => (
          <li key={step} className="flex gap-2.5">
            <span aria-hidden className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/12 text-xs font-semibold tabular-nums text-primary">
              {i + 1}
            </span>
            <span className="min-w-0">{step}</span>
          </li>
        ))}
      </ol>

      {/* Fond blanc voulu dans les deux thèmes : sans lui le QR code ne se lit pas. */}
      <div className="flex min-h-60 items-center justify-center rounded-lg border border-border bg-white p-2">
        {begin ? (
          <div role="img" aria-label="QR code à scanner avec votre application d'authentification" className="size-56 max-w-full [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: begin.qr }} />
        ) : (
          <Spinner label="Préparation du QR code…" className="size-6 text-black/50" />
        )}
      </div>

      {begin && (
        <div className="space-y-2 rounded-lg bg-surface-sunken p-3 text-center">
          <p className="type-caption text-muted-foreground">Impossible de scanner ? Saisissez cette clé à la main :</p>
          <code className="block font-mono text-sm break-all text-foreground select-all">{begin.secret.match(/.{1,4}/g)?.join(" ")}</code>
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="h-11 w-full"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(begin.secret)
                .then(() => {
                  setKeyCopied(true);
                  toast.success("Clé copiée");
                })
                .catch(() => toast.error("Copie impossible : sélectionnez la clé à la main."));
            }}
          >
            {keyCopied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {keyCopied ? "Clé copiée" : "Copier la clé"}
          </Button>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="code">Code à 6 chiffres</Label>
        <Input
          id="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          name="code"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "setup-code-help setup-error" : "setup-code-help"}
          placeholder="123456"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ""))}
          maxLength={7}
          className="h-14 text-center font-mono text-2xl tracking-widest tabular-nums pointer-coarse:h-14 pointer-coarse:text-2xl md:pointer-fine:text-2xl"
        />
        <p id="setup-code-help" className="type-caption text-muted-foreground">
          Le code change toutes les 30 secondes.
        </p>
      </div>

      {error && (
        <Alert
          id="setup-error"
          variant="error"
          action={
            expired ? (
              <Link href="/login" className={buttonVariants({ variant: "outline" })}>
                Revenir à la connexion
              </Link>
            ) : undefined
          }
        >
          {error}
        </Alert>
      )}

      <Button type="submit" size="lg" className="h-11 w-full" loading={busy} disabled={!begin || code.replace(/\s/g, "").length !== 6}>
        <ShieldCheck aria-hidden />
        {busy ? "Vérification…" : "Activer la double authentification"}
      </Button>
    </form>
  );
}
