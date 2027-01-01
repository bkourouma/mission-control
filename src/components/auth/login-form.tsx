"use client";

import { hardNavigate } from "@/lib/navigate";
import { Eye, EyeOff, LogIn } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LOGIN_OFFLINE, loginFailure, type Failure } from "./auth-messages";

type LoginReply = { ok?: boolean; needCode?: boolean; setup?: boolean; next?: string; error?: string };
export function LoginForm({ next }: { next: string }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const [showPassword, setShowPassword] = useState(false);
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
        setError(loginFailure(res.status, data.error, needCode));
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
      setError(LOGIN_OFFLINE);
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
        <div className="relative">
          <Input
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            required
            aria-invalid={error && !needCode ? true : undefined}
            aria-describedby={error && !needCode ? "login-error" : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            readOnly={needCode}
            className="h-11 pr-12"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute top-0 right-0 size-11 text-muted-foreground"
            aria-label={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
            aria-controls="password"
            onClick={() => setShowPassword((v) => !v)}
          >
            {showPassword ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </Button>
        </div>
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
            className="h-14 text-center font-mono text-2xl tracking-widest tabular-nums pointer-coarse:h-14 pointer-coarse:text-2xl md:pointer-fine:text-2xl"
          />
          <p id="code-help" className="type-caption text-muted-foreground">
            Code à 6 chiffres, ou un de vos codes de secours (xxxxx-xxxxx).
          </p>
        </div>
      )}

      {error && (
        <Alert id="login-error" variant="error" title={error.title}>
          {error.hint}
        </Alert>
      )}

      <Button type="submit" size="lg" className="h-11 w-full" loading={busy} disabled={!password || (needCode && !code.trim())}>
        <LogIn aria-hidden />
        {busy ? "Connexion…" : needCode ? "Se connecter" : "Continuer"}
      </Button>
    </form>
  );
}
