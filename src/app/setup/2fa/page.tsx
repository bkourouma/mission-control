import type { Metadata } from "next";
import { AuthCard } from "@/components/auth/auth-card";
import { Setup2fa } from "@/components/auth/setup-2fa";
import { setupNext } from "@/lib/auth-session";

export const metadata: Metadata = { title: "Double authentification" };
export const dynamic = "force-dynamic";

export default async function Setup2faPage({ searchParams }: PageProps<"/setup/2fa">) {
  // Adresse demandée avant la connexion (ex. /seo) : on y va une fois la double authentification activée
  // (jamais /setup/2fa elle-même : retour à « / », sinon rechargements imbriqués).
  const sp = await searchParams;
  const next = setupNext(Array.isArray(sp.next) ? sp.next[0] : sp.next);
  return (
    <AuthCard title="Protège ton accès" subtitle="Dernière étape : un code à 6 chiffres en plus du mot de passe.">
      <Setup2fa next={next} />
    </AuthCard>
  );
}
