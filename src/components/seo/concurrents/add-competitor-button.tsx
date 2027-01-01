"use client";

import { Check, Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";

/**
 * Ajoute un domaine aux concurrents suivis du site. Désactivé, avec explication, quand la limite est atteinte.
 * Après succès : l'état « Ajouté » reste affiché et la page est rafraîchie (le domaine apparaît alors comme « suivi »).
 */
export function AddCompetitorButton({ siteId, domain, full, maxTracked }: { siteId: string; domain: string; full: boolean; maxTracked: number }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "loading" | "added">("idle");

  async function add() {
    setState("loading");
    try {
      await api(`/api/seo/sites/${encodeURIComponent(siteId)}/concurrents`, { method: "POST", body: { domain } });
      setState("added");
      toast.success(`${domain} ajouté aux concurrents suivis`);
      router.refresh();
    } catch (err) {
      setState("idle");
      toast.error(err instanceof Error && err.message ? readableMessage("concurrents", null, err.message) : "L'ajout du concurrent a échoué. Réessayez dans un instant.");
    }
  }

  if (state === "added") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-ok" role="status">
        <Check className="size-3.5" aria-hidden /> Ajouté
      </span>
    );
  }

  const fullText = `${maxTracked} concurrents au plus : retirez-en un dans les réglages pour en ajouter`;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={full || state === "loading"}
      aria-label={full ? `Ajouter ${domain} aux concurrents suivis : ${fullText}` : `Ajouter ${domain} aux concurrents suivis`}
      title={full ? fullText : "Ajouter aux concurrents suivis"}
      onClick={() => void add()}
    >
      {state === "loading" ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
      <span className="hidden 2xl:inline">Ajouter aux concurrents suivis</span>
      <span className="2xl:hidden">Ajouter</span>
    </Button>
  );
}
