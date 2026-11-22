"use client";

import { hardNavigate } from "@/lib/navigate";
import { Loader2, LogIn } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type LoginReply = { ok?: boolean; needCode?: boolean; setup?: boolean; next?: string; error?: string };

export function LoginForm({ next }: { next: string }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, code: needCode ? code : undefined, next }),
      });
      const data = (await res.json().catch(() => ({}))) as LoginReply;
      if (!res.ok) {
        setError(data.error ?? `Erreur ${res.status}`);
        if (needCode) setCode("");
        return;
      }
      if (data.needCode) {
        setNeedCode(true);
        setTimeout(() => codeRef.current?.focus(), 50);
        return;
      }
      // Navigation complète : le cookie de session vient d'être posé, on repart d'un chargement propre.
      hardNavigate(data.next ?? "/");
    } catch {
      setError("Impossible de joindre le serveur. Vérifie ta connexion.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate aria-busy={busy}>
      {/* Champ d'identifiant caché : aide les gestionnaires de mots de passe (compte unique). */}
      <input type="text" name="username" autoComplete="username" defaultValue="mission-control" hidden readOnly aria-hidden tabIndex={-1} />
      <div className="space-y-1.5">
        <Label htmlFor="password">Mot de passe</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          aria-invalid={error && !needCode ? true : undefined}
          aria-describedby={error && !needCode ? "login-error" : undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          readOnly={needCode}
          className="h-10"
        />
      </div>

      {needCode && (
        <div className="space-y-1.5">
          <Label htmlFor="code">Code de l&apos;application d&apos;authentification</Label>
          <Input
            id="code"
            ref={codeRef}
            name="code"
            inputMode="text"
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="123456"
            required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "code-help login-error" : "code-help"}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="h-10 text-center font-mono text-lg tracking-widest"
          />
          <p id="code-help" className="text-xs text-muted-foreground">Code à 6 chiffres, ou un de tes codes de secours (xxxxx-xxxxx).</p>
        </div>
      )}

      {error && (
        <p id="login-error" role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive ring-1 ring-destructive/25">
          {error}
        </p>
      )}

      <Button type="submit" size="lg" className="h-10 w-full" disabled={busy || !password || (needCode && !code.trim())}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <LogIn className="size-4" aria-hidden />}
        {busy ? "Connexion…" : needCode ? "Se connecter" : "Continuer"}
      </Button>
    </form>
  );
}
