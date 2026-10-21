import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Problèmes d'audit" };

export default function SeoAuditProblemsPage() {
  return <UnderConstruction description="Tous les problèmes détectés sur le site, classés par gravité, avec pour chaque contrôle la possibilité de l'activer ou de choisir son niveau." />;
}
