import Link from "next/link";
import { ArrowRight, Inbox } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { stageTotals } from "./logic";
import type { RecommendationStatus } from "@/lib/seo/superviseur/types";

/** Texte du bandeau : ce qui attend l'utilisateur (null quand les compteurs ne sont pas disponibles). */
export function bannerText(counts: Partial<Record<RecommendationStatus, number>> | null): string {
  if (!counts) return "Toutes les recommandations de tous vos sites au même endroit, avec l'état de chacune et la raison quand l'une attend.";
  const t = stageTotals(counts);
  const parts: string[] = [];
  if (t.ready > 0) parts.push(`${t.ready} ${t.ready > 1 ? "prêtes à fusionner" : "prête à fusionner"}`);
  if (t.decide > 0) parts.push(`${t.decide} à décider`);
  const approved = Math.max(0, counts.APPROVED ?? 0);
  if (approved > 0) parts.push(`${approved} ${approved > 1 ? "approuvées" : "approuvée"} en attente de lancement`);
  // `running` inclut les approuvées : on ne les présente pas comme « en cours ».
  const running = Math.max(0, t.running - approved);
  if (running > 0) parts.push(`${running} en cours`);
  return parts.length ? parts.join(" · ") : "Aucune recommandation pour l'instant : lancez un passage pour rassembler celles de vos sites.";
}

/**
 * Bandeau d'accueil du module SEO : met le superviseur en avant. Composant serveur ; `counts` null (lecture en échec)
 * affiche le bandeau sans chiffres, il ne casse jamais la page.
 */
export function SupervisorBanner({ counts }: { counts: Partial<Record<RecommendationStatus, number>> | null }) {
  const ready = counts ? stageTotals(counts).ready : 0;
  return (
    <section
      aria-label="Superviseur SEO"
      className={cn(
        "flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between",
        ready > 0 ? "border-success/50 bg-success/5" : "border-border bg-card",
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        <Inbox className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0">
          <h2 className="type-card-title">Superviseur : vos recommandations au même endroit</h2>
          <p className="type-body break-words text-muted-foreground">{bannerText(counts)}</p>
        </div>
      </div>
      <Link href="/seo/superviseur" className={cn(buttonVariants({ variant: "default" }), "shrink-0 self-start sm:self-auto")}>
        Ouvrir le superviseur
        <ArrowRight aria-hidden />
      </Link>
    </section>
  );
}
