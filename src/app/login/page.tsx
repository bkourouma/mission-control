import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { LoginForm } from "@/components/auth/login-form";
import { safeNext } from "@/lib/auth-session";
import { sessionSecret } from "@/lib/session";

export const metadata: Metadata = { title: "Connexion" };
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  // Pas de mot de passe configuré (développement local) : rien à saisir.
  if (!sessionSecret()) redirect("/");
  const sp = await searchParams;
  const next = safeNext(Array.isArray(sp.next) ? sp.next[0] : sp.next);
  return (
    <AuthCard title="Mission Control" subtitle="Connectez-vous pour accéder à votre tableau de bord.">
      <LoginForm next={next} />
    </AuthCard>
  );
}
