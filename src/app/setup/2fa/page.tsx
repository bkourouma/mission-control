import type { Metadata } from "next";
import { AuthCard } from "@/components/auth/auth-card";
import { Setup2fa } from "@/components/auth/setup-2fa";

export const metadata: Metadata = { title: "Double authentification" };
export const dynamic = "force-dynamic";

export default function Setup2faPage() {
  return (
    <AuthCard title="Protégez votre accès" subtitle="Dernière étape : un code à 6 chiffres en plus du mot de passe.">
      <Setup2fa />
    </AuthCard>
  );
}
