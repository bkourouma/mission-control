"use client";

import { hardNavigate } from "@/lib/navigate";
import { Check, Copy, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Begin = { secret: string; qr: string };

/** `next` : adresse de retour déjà vérifiée côté serveur (safeNext), ouverte après l'activation. */
export function Setup2fa({ next = "/" }: { next?: string }) {
  const [begin, setBegin] = useState<Begin | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const started = useRef(false);

  const start = useCallback(async () => {
    setError(null);
    const res = await fetch("/api/auth/2fa/begin", { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as Partial<Begin> & { error?: string; next?: string };
    if (res.status === 401) {
      hardNavigate("/login");
      return;
    }
    if (res.status === 409) {
      // Déjà activée. Session complète → le dashboard ; session « mot de passe seul » (effacée par le serveur) → reconnexion
      // avec le code. Aller sur « / » avec cette session renverrait ici : boucle de rechargements.
      hardNavigate(data.next === "/" ? next : "/login");
      return;
    }
    if (!res.ok || !data.secret || !data.qr) return setError(data.error ?? "Impossible de préparer l'activation.");
    setBegin({ secret: data.secret, qr: data.qr });
  }, [next]);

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
    try {
      const res = await fetch("/api/auth/2fa/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const data = (await res.json().catch(() => ({}))) as { recoveryCodes?: string[]; error?: string };
      if (!res.ok || !data.recoveryCodes) {
        setError(data.error ?? `Erreur ${res.status}`);
        setCode("");
        return;
      }
      setRecovery(data.recoveryCodes);
    } finally {
      setBusy(false);
    }
  }

  if (recovery) {
    return (
      <div className="space-y-4">
        <p className="flex items-center gap-2 text-sm font-medium text-ok">
          <ShieldCheck className="size-4" /> Double authentification activée
        </p>
        <p className="text-sm text-muted-foreground">
          Voici tes <strong className="text-foreground">codes de secours</strong>. Chacun sert une seule fois si tu perds ton téléphone. Ils ne seront{" "}
          <strong className="text-foreground">plus jamais affichés</strong> : range-les dans ton gestionnaire de mots de passe.
        </p>
        <ul className="grid grid-cols-1 gap-2 rounded-lg bg-muted/40 p-3 font-mono text-sm select-all min-[360px]:grid-cols-2" aria-label="Codes de secours">
          {recovery.map((c) => (
            <li key={c} className="text-center tracking-wider">
              {c}
            </li>
          ))}
        </ul>
        <Button
          type="button"
          variant="outline"
          className="h-10 w-full"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(recovery.join("\n"))
              .then(() => {
                setCopied(true);
                toast.success("Codes de secours copiés");
              })
              .catch(() => toast.error("Copie impossible : sélectionne les codes à la main."));
          }}
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          {copied ? "Copiés" : "Copier les codes"}
        </Button>
        <label className="flex min-h-10 items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-5" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          <span>J&apos;ai enregistré ces codes en lieu sûr.</span>
        </label>
        <Button type="button" className="h-10 w-full" disabled={!saved} onClick={() => {
            hardNavigate(next);
          }}>
          Ouvrir le dashboard
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={confirm} className="space-y-4" noValidate>
      <ol className="space-y-1 text-sm text-muted-foreground">
        <li>
          <strong className="text-foreground">1.</strong> Installe une application d&apos;authentification (Google Authenticator, Microsoft Authenticator, Authy, 1Password…).
        </li>
        <li>
          <strong className="text-foreground">2.</strong> Scanne ce QR code (ou saisis la clé ci-dessous).
        </li>
        <li>
          <strong className="text-foreground">3.</strong> Saisis le code à 6 chiffres affiché.
        </li>
      </ol>

      <div className="flex min-h-56 items-center justify-center rounded-lg bg-white p-2">
        {begin ? (
          <div role="img" aria-label="QR code à scanner avec ton application d'authentification" className="size-56 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: begin.qr }} />
        ) : (
          <Loader2 className="size-6 animate-spin text-black/50" role="status" aria-label="Préparation du QR code" />
        )}
      </div>

      {begin && (
        <p className="text-center text-xs text-muted-foreground">
          Impossible de scanner ? Saisis cette clé à la main :<br />
          <code className="font-mono text-[13px] break-all text-foreground select-all">{begin.secret.match(/.{1,4}/g)?.join(" ")}</code>
        </p>
      )}
      {begin && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-10 w-full"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(begin.secret)
              .then(() => {
                setKeyCopied(true);
                toast.success("Clé copiée");
              })
              .catch(() => toast.error("Copie impossible : sélectionne la clé à la main."));
          }}
        >
          {keyCopied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
          {keyCopied ? "Clé copiée" : "Copier la clé"}
        </Button>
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
          className="h-10 text-center font-mono text-lg tracking-widest"
        />
        <p id="setup-code-help" className="text-xs text-muted-foreground">
          Le code change toutes les 30 secondes.
        </p>
      </div>

      {error && (
        <p id="setup-error" role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive ring-1 ring-destructive/25">
          {error}
        </p>
      )}

      <Button type="submit" className="h-10 w-full" disabled={busy || !begin || code.replace(/\s/g, "").length !== 6}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
        {busy ? "Vérification…" : "Activer la double authentification"}
      </Button>
    </form>
  );
}
